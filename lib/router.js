const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Busboy = require('busboy');
const {
  verifyPin,
  signSessionToken,
  isAdminAuthenticated,
  makeSessionCookie,
  hashToken
} = require('./auth');
const {
  StorageNotConfiguredError,
  getStorageMode,
  hasBlobStorage,
  getCollection,
  mutateCollection,
  saveMediaFile,
  getLocalMediaPath
} = require('./store');
const { getEmailConfigStatus, sendRsvpEmailNotification } = require('./notify');
const { getSheetsConfigStatus, upsertRsvpRow, readRsvpRowsFromSheet } = require('./sheets');

const DEFAULT_RSVP_CLOSE_ISO = '2027-03-27T00:00:00+05:30';

function getEffectiveNowMs(req) {
  if (!process.env.VERCEL && process.env.NODE_ENV !== 'production' && process.env.ALLOW_TEST_CLOCK === '1') {
    const hdr = req && req.headers && req.headers['x-test-now'];
    if (hdr) {
      const parsed = Date.parse(String(hdr));
      if (!Number.isNaN(parsed)) return parsed;
    }
  }
  return Date.now();
}

function isRsvpClosed(req) {
  const iso = (process.env.RSVP_DEADLINE_CLOSE_ISO || DEFAULT_RSVP_CLOSE_ISO).trim();
  const closeMs = Date.parse(iso);
  if (Number.isNaN(closeMs)) return false;
  return getEffectiveNowMs(req) >= closeMs;
}

const MIME_MAP = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg'
};

function getLocalCorsHeaders(req) {
  if (process.env.VERCEL || !req || !req.headers || !req.headers.origin) return {};
  const origin = String(req.headers.origin).trim();
  if (
    /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+):5500$/i.test(
      origin
    )
  ) {
    return {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-RSVP-Token, X-Test-Now, X-Test-Sheets-Fail',
      Vary: 'Origin'
    };
  }
  return {};
}

function sendJson(res, status, data, extraHeaders) {
  const body = JSON.stringify(data);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(res._localCorsHeaders || {}),
    ...(extraHeaders || {})
  };
  res.writeHead(status, headers);
  res.end(body);
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function parseMultipartSingleFile(req, maxBytes) {
  return new Promise((resolve, reject) => {
    let bb;
    try {
      bb = Busboy({
        headers: req.headers,
        limits: { files: 1, fileSize: maxBytes }
      });
    } catch (err) {
      return reject(Object.assign(new Error('Invalid multipart upload'), { statusCode: 400 }));
    }

    let found = null;
    let tooBig = false;

    bb.on('file', (_fieldname, stream, info) => {
      const chunks = [];
      stream.on('data', (d) => chunks.push(d));
      stream.on('limit', () => {
        tooBig = true;
      });
      stream.on('end', () => {
        found = {
          buffer: Buffer.concat(chunks),
          filename: info.filename || 'upload.bin',
          mimeType: info.mimeType || 'application/octet-stream'
        };
      });
    });

    bb.on('error', (err) => reject(Object.assign(err, { statusCode: 400 })));
    bb.on('finish', () => {
      if (tooBig) {
        return reject(Object.assign(new Error('File exceeds maximum allowed size'), { statusCode: 413 }));
      }
      if (!found || !found.buffer.length) {
        return reject(Object.assign(new Error('No file uploaded'), { statusCode: 400 }));
      }
      resolve(found);
    });

    req.pipe(bb);
  });
}

function sanitizeRsvp(r) {
  if (!r) return null;
  const { tokenHash, ...rest } = r;
  return rest;
}

function validateRsvpPayload(body) {
  const name = String((body && body.name) || '').trim().slice(0, 120);
  if (!name) return { error: 'Please enter your name.' };

  const attending = Boolean(body && body.attending);
  const requestedEvents =
    body && Array.isArray(body.events)
      ? body.events.map((e) => String(e).trim()).filter(Boolean).slice(0, 10)
      : [];
  const events = attending
    ? requestedEvents
    : (requestedEvents.length ? requestedEvents : ['Nikkah']);
  if (attending && events.length === 0) {
    return { error: 'Please select at least one ceremony.' };
  }

  const eventsDetail = {};
  let totalMembers = 0;
  let maxMembers = 0;
  if (attending) {
    for (const ev of events) {
      const rawCount = body.eventsDetail && body.eventsDetail[ev];
      const parsed = parseInt(rawCount, 10);
      if (!Number.isFinite(parsed) || parsed < 1) {
        return { error: 'Please enter a valid guest count (at least 1) when attending.' };
      }
      const count = Math.min(20, parsed);
      eventsDetail[ev] = count;
      totalMembers += count;
      if (count > maxMembers) maxMembers = count;
    }
  } else {
    for (const ev of events) {
      eventsDetail[ev] = 0;
    }
  }

  const message = String((body && body.message) || '').trim().slice(0, 500);
  return { name, attending, events, eventsDetail, totalMembers, members: maxMembers, message };
}

async function syncRsvpAndPersist(record, req) {
  const prev = record.sheetsSync || {};
  const attempts = (prev.attempts || 0) + 1;
  const attemptedAt = Date.now();
  const res = await upsertRsvpRow(record, req);
  const nextSync = {
    status: res.ok ? 'synced' : 'pending',
    attempts,
    lastAttemptAt: attemptedAt,
    syncedAt: res.ok ? res.syncedAt || attemptedAt : prev.syncedAt || null,
    lastError: res.ok ? '' : res.error || 'Sync pending'
  };
  const updatedRecord = await mutateCollection('rsvps', (list) => {
    const idx = list.findIndex((r) => r.id === record.id);
    if (idx === -1) return { __noop: true, __return: { ...record, sheetsSync: nextSync } };
    list[idx] = { ...list[idx], sheetsSync: nextSync };
    return { __return: list[idx] };
  });
  return { rsvp: updatedRecord, syncResult: res };
}

function buildAdminRsvpPayload(list) {
  const rsvps = [...list]
    .map(sanitizeRsvp)
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  const attendingCount = rsvps.filter((r) => r.attending).length;
  const declinedCount = rsvps.length - attendingCount;
  const totalGuests = rsvps.reduce((sum, r) => sum + (r.attending ? (r.totalMembers || r.members || 0) : 0), 0);
  const pendingSyncCount = rsvps.filter((r) => !r.sheetsSync || r.sheetsSync.status !== 'synced').length;
  return {
    rsvps,
    summary: {
      total: rsvps.length,
      attendingCount,
      declinedCount,
      totalGuests,
      pendingSyncCount
    },
    sheets: getSheetsConfigStatus()
  };
}

function formatNow(nowMs) {
  const dt = typeof nowMs === 'number' && !Number.isNaN(nowMs) ? new Date(nowMs) : new Date();
  return dt.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatShortNow() {
  return new Date().toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function isSafeUrl(u) {
  if (!u || typeof u !== 'string') return false;
  if (u.startsWith('/api/media/') || u.startsWith('assets/')) return true;
  try {
    const parsed = new URL(u);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function requireAdmin(req, res) {
  if (!isAdminAuthenticated(req)) {
    sendJson(res, 401, { error: 'Admin authentication required.' });
    return false;
  }
  return true;
}

function serveMediaFile(req, res, filePath) {
  const stat = fs.statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_MAP[ext] || 'application/octet-stream';
  const total = stat.size;
  const range = req.headers.range;

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      return res.end();
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
    if (start > end || start >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      return res.end();
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=31536000, immutable'
    });
    return fs.createReadStream(filePath, { start, end }).pipe(res);
  }

  res.writeHead(200, {
    'Content-Length': total,
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable'
  });
  return fs.createReadStream(filePath).pipe(res);
}

async function handleApi(req, res) {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;
  const method = (req.method || 'GET').toUpperCase();
  res._localCorsHeaders = getLocalCorsHeaders(req);

  if (method === 'OPTIONS') {
    res.writeHead(204, { ...res._localCorsHeaders });
    return res.end();
  }

  try {
    /* ── Health & Public State ──────────────────────────────────────────── */
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        storageMode: getStorageMode(),
        hasBlobStorage: hasBlobStorage(),
        directBlobUpload: hasBlobStorage(),
        googleSheets: getSheetsConfigStatus(),
        emailNotification: getEmailConfigStatus()
      });
    }

    if (pathname === '/api/public/state' && method === 'GET') {
      const [wishes, videoWishes, comments, meta] = await Promise.all([
        getCollection('wishes'),
        getCollection('videoWishes'),
        getCollection('comments'),
        getCollection('meta')
      ]);
      // NEVER include rsvps in public state!
      return sendJson(res, 200, {
        wishes: [...wishes].sort((a, b) => (b.ts || 0) - (a.ts || 0)),
        texts: meta.texts || {},
        bgmTrack: meta.bgmTrack || null,
        rsvpClosed: isRsvpClosed(req)
      });
    }

    /* ── Local Media Serving ────────────────────────────────────────────── */
    if (pathname.startsWith('/api/media/') && method === 'GET') {
      const id = decodeURIComponent(pathname.slice('/api/media/'.length));
      const fullPath = getLocalMediaPath(id);
      if (!fullPath) return sendJson(res, 404, { error: 'Media not found' });
      return serveMediaFile(req, res, fullPath);
    }

    /* ── Admin Auth ─────────────────────────────────────────────────────── */
    if (pathname === '/api/admin/session' && method === 'GET') {
      return sendJson(res, 200, { authenticated: isAdminAuthenticated(req) });
    }

    if (pathname === '/api/admin/login' && method === 'POST') {
      const body = await readJsonBody(req);
      const resCheck = verifyPin(body.pin);
      if (!resCheck.configured) {
        return sendJson(res, 503, { error: 'Admin PIN is not configured on the server.' });
      }
      if (!resCheck.ok) {
        return sendJson(res, 401, { error: 'Incorrect PIN' });
      }
      const token = signSessionToken();
      const cookie = makeSessionCookie(req, token, 12 * 60 * 60);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie });
    }

    if (pathname === '/api/admin/logout' && method === 'POST') {
      const cookie = makeSessionCookie(req, '', 0);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie });
    }

    /* ── Private Guest RSVP (Submit, Read Own, Update In Place) ─────────── */
    if (pathname === '/api/rsvp/mine' && method === 'GET') {
      const token = (req.headers['x-rsvp-token'] || '').trim();
      if (!token) return sendJson(res, 401, { error: 'Missing RSVP token' });
      const tHash = hashToken(token);
      const rsvps = await getCollection('rsvps');
      const found = rsvps.find((r) => r.tokenHash === tHash);
      if (!found) return sendJson(res, 404, { error: 'No RSVP found for this device' });
      return sendJson(res, 200, { rsvp: sanitizeRsvp(found) });
    }

    if (pathname === '/api/rsvp' && method === 'POST') {
      if (isRsvpClosed(req)) {
        return sendJson(res, 403, { error: 'RSVPs closed after Friday, 26 March 2027.' });
      }
      const body = await readJsonBody(req);
      const v = validateRsvpPayload(body);
      if (v.error) return sendJson(res, 400, { error: v.error });

      const now = getEffectiveNowMs(req);
      const id = `rsvp_${now}_${crypto.randomBytes(4).toString('hex')}`;
      const token = crypto.randomBytes(24).toString('hex');
      const record = {
        id,
        tokenHash: hashToken(token),
        name: v.name,
        attending: v.attending,
        events: v.events,
        eventsDetail: v.eventsDetail,
        members: v.members,
        totalMembers: v.totalMembers,
        message: v.message,
        time: formatNow(now),
        createdAt: now,
        updatedAt: now,
        sheetsSync: { status: 'pending', attempts: 0, lastAttemptAt: null, syncedAt: null, lastError: '' }
      };

      await mutateCollection('rsvps', (list) => {
        list.push(record);
        return { __return: record };
      });

      const { rsvp: syncedRecord, syncResult } = await syncRsvpAndPersist(record, req);
      const emailNotification = await sendRsvpEmailNotification({ rsvp: syncedRecord, isEdit: false });

      return sendJson(res, 201, {
        id,
        token,
        rsvp: sanitizeRsvp(syncedRecord),
        sheetsSync: {
          status: (syncedRecord.sheetsSync && syncedRecord.sheetsSync.status) || 'pending',
          configured: Boolean(syncResult.configured)
        },
        emailNotification: {
          attempted: emailNotification.attempted,
          sent: emailNotification.sent,
          configured: emailNotification.configured
        }
      });
    }

    if (pathname.startsWith('/api/rsvp/') && method === 'PUT') {
      if (isRsvpClosed(req)) {
        return sendJson(res, 403, { error: 'RSVPs closed after Friday, 26 March 2027.' });
      }
      const id = decodeURIComponent(pathname.slice('/api/rsvp/'.length));
      const token = (req.headers['x-rsvp-token'] || '').trim();
      if (!token) return sendJson(res, 401, { error: 'Missing RSVP token' });
      const tHash = hashToken(token);
      const body = await readJsonBody(req);
      const v = validateRsvpPayload(body);
      if (v.error) return sendJson(res, 400, { error: v.error });

      const now = getEffectiveNowMs(req);
      const updated = await mutateCollection('rsvps', (list) => {
        const idx = list.findIndex((r) => r.id === id && r.tokenHash === tHash);
        if (idx === -1) return { __return: null };
        const prev = list[idx];
        const next = {
          ...prev,
          name: v.name,
          attending: v.attending,
          events: v.events,
          eventsDetail: v.eventsDetail,
          members: v.members,
          totalMembers: v.totalMembers,
          message: v.message,
          time: formatNow(now),
          updatedAt: now,
          sheetsSync: {
            ...(prev.sheetsSync || { attempts: 0, syncedAt: null }),
            status: 'pending',
            lastError: ''
          }
        };
        list[idx] = next;
        return { __return: next };
      });

      if (!updated) return sendJson(res, 404, { error: 'RSVP not found or unauthorized.' });
      const { rsvp: syncedRecord, syncResult } = await syncRsvpAndPersist(updated, req);
      const emailNotification = await sendRsvpEmailNotification({ rsvp: syncedRecord, isEdit: true });
      return sendJson(res, 200, {
        rsvp: sanitizeRsvp(syncedRecord),
        sheetsSync: {
          status: (syncedRecord.sheetsSync && syncedRecord.sheetsSync.status) || 'pending',
          configured: Boolean(syncResult.configured)
        },
        emailNotification: {
          attempted: emailNotification.attempted,
          sent: emailNotification.sent,
          configured: emailNotification.configured
        }
      });
    }

    /* ── Public Wishes (Written only — photo/video uploads disabled) ────── */
    if (pathname === '/api/wishes' && method === 'POST') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim().slice(0, 80);
      const msg = String(body.msg || '').trim().slice(0, 800);
      if (!name || !msg) return sendJson(res, 400, { error: 'Name and wish are required.' });
      const now = Date.now();
      const wish = {
        id: `wish_${now}_${crypto.randomBytes(4).toString('hex')}`,
        name,
        msg,
        likes: 0,
        time: formatShortNow(),
        ts: now
      };
      await mutateCollection('wishes', (list) => {
        list.push(wish);
        return { __return: wish };
      });
      return sendJson(res, 201, { wish });
    }

    if (/^\/api\/wishes\/[^/]+\/like$/.test(pathname) && method === 'POST') {
      const id = decodeURIComponent(pathname.split('/')[3]);
      const likes = await mutateCollection('wishes', (list) => {
        const w = list.find((item) => item.id === id);
        if (!w) return { __return: null };
        w.likes = (w.likes || 0) + 1;
        return { __return: w.likes };
      });
      if (likes === null) return sendJson(res, 404, { error: 'Wish not found' });
      return sendJson(res, 200, { likes });
    }

    if (pathname === '/api/video-wishes' && method === 'POST') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim().slice(0, 80);
      const msg = String(body.msg || '').trim().slice(0, 400);
      const videoUrl = String(body.videoUrl || '').trim();
      if (!name) return sendJson(res, 400, { error: 'Name is required.' });
      if (!isSafeUrl(videoUrl)) return sendJson(res, 400, { error: 'Valid video URL is required.' });
      const now = Date.now();
      const vw = {
        id: `vw_${now}_${crypto.randomBytes(4).toString('hex')}`,
        name,
        msg,
        videoUrl,
        time: formatNow(),
        ts: now
      };
      await mutateCollection('videoWishes', (list) => {
        list.push(vw);
        return { __return: vw };
      });
      return sendJson(res, 201, { videoWish: vw });
    }

    /* ── Film Likes & Comments + Gallery Likes ──────────────────────────── */
    if (pathname === '/api/film/like' && method === 'POST') {
      const body = await readJsonBody(req);
      const delta = body.delta === -1 ? -1 : 1;
      const filmLikes = await mutateCollection('meta', (meta) => {
        meta.filmLikes = Math.max(0, (meta.filmLikes || 0) + delta);
        return { __return: meta.filmLikes };
      });
      return sendJson(res, 200, { filmLikes });
    }

    if (pathname === '/api/film/comments' && method === 'POST') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim().slice(0, 80);
      const msg = String(body.msg || '').trim().slice(0, 400);
      if (!name || !msg) return sendJson(res, 400, { error: 'Name and comment are required.' });
      const now = Date.now();
      const comment = {
        id: `cmt_${now}_${crypto.randomBytes(4).toString('hex')}`,
        name,
        msg,
        time: formatShortNow(),
        ts: now
      };
      await mutateCollection('comments', (list) => {
        list.push(comment);
        return { __return: comment };
      });
      return sendJson(res, 201, { comment });
    }

    if (/^\/api\/gallery\/[^/]+\/like$/.test(pathname) && method === 'POST') {
      const slot = decodeURIComponent(pathname.split('/')[3]);
      if (!/^gallery_\d{1,2}$/.test(slot)) {
        return sendJson(res, 400, { error: 'Invalid gallery slot' });
      }
      const body = await readJsonBody(req);
      const delta = body.delta === -1 ? -1 : 1;
      const count = await mutateCollection('meta', (meta) => {
        if (!meta.galleryLikes) meta.galleryLikes = {};
        meta.galleryLikes[slot] = Math.max(0, (meta.galleryLikes[slot] || 0) + delta);
        return { __return: meta.galleryLikes[slot] };
      });
      return sendJson(res, 200, { slot, count });
    }

    /* ── Media Uploads (Admin audio only on photo-free invitation) ──────── */
    if (pathname === '/api/upload' && method === 'POST') {
      const purpose = (urlObj.searchParams.get('purpose') || '').trim();
      if (purpose !== 'admin_audio') {
        return sendJson(res, 403, { error: 'Photo and video uploads are disabled for this invitation.' });
      }
      if (!requireAdmin(req, res)) return;

      const file = await parseMultipartSingleFile(req, 25 * 1024 * 1024);
      const mime = String(file.mimeType || '').toLowerCase();
      if (!mime.startsWith('audio/')) {
        return sendJson(res, 400, { error: `Expected audio/* file, got ${mime || 'unknown'}` });
      }
      const saved = await saveMediaFile(file);
      return sendJson(res, 201, saved);
    }

    if (pathname === '/api/blob-upload' && method === 'POST') {
      if (!hasBlobStorage()) {
        return sendJson(res, 404, { error: 'Direct Blob upload only used when BLOB_READ_WRITE_TOKEN is set.' });
      }
      const { handleUpload } = require('@vercel/blob/client');
      const body = await readJsonBody(req);
      const jsonResponse = await handleUpload({
        body,
        request: req,
        onBeforeGenerateToken: async (_pathname, clientPayload) => {
          let payload = {};
          try { payload = JSON.parse(clientPayload || '{}'); } catch {}
          const purpose = payload.purpose || 'wish_photo';
          if (String(purpose).startsWith('admin_') && !isAdminAuthenticated(req)) {
            throw new Error('Admin authentication required');
          }
          const allowed =
            purpose === 'video_wish' || purpose === 'admin_video'
              ? ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v']
              : purpose === 'admin_audio'
              ? ['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg']
              : ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
          return {
            allowedContentTypes: allowed,
            maximumSizeInBytes: purpose === 'admin_video' ? 150 * 1024 * 1024 : 80 * 1024 * 1024
          };
        },
        onUploadCompleted: async () => {}
      });
      return sendJson(res, 200, jsonResponse);
    }

    /* ── Protected Admin Endpoints ──────────────────────────────────────── */
    if (pathname === '/api/admin/rsvps' && method === 'GET') {
      if (!requireAdmin(req, res)) return;
      const list = await getCollection('rsvps');
      return sendJson(res, 200, buildAdminRsvpPayload(list));
    }

    if (pathname === '/api/admin/rsvps/sync-sheets' && method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const body = await readJsonBody(req);
      const forceAll = Boolean(body && body.forceAll);
      const all = await getCollection('rsvps');
      const targets = forceAll
        ? all
        : all.filter((r) => !r.sheetsSync || r.sheetsSync.status !== 'synced');

      let synced = 0;
      let failed = 0;
      let lastError = '';
      for (const rec of targets) {
        const { syncResult } = await syncRsvpAndPersist(rec, req);
        if (syncResult.ok) synced += 1;
        else {
          failed += 1;
          lastError = syncResult.error || lastError;
        }
      }
      const fresh = await getCollection('rsvps');
      return sendJson(res, 200, {
        ok: failed === 0,
        attempted: targets.length,
        synced,
        failed,
        lastError,
        ...buildAdminRsvpPayload(fresh)
      });
    }

    if (/^\/api\/admin\/rsvps\/[^/]+\/sync$/.test(pathname) && method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.split('/')[4]);
      const all = await getCollection('rsvps');
      const rec = all.find((r) => r.id === id);
      if (!rec) return sendJson(res, 404, { error: 'RSVP not found' });
      const { rsvp: syncedRecord, syncResult } = await syncRsvpAndPersist(rec, req);
      const fresh = await getCollection('rsvps');
      return sendJson(res, 200, {
        ok: syncResult.ok,
        error: syncResult.error || '',
        rsvp: sanitizeRsvp(syncedRecord),
        ...buildAdminRsvpPayload(fresh)
      });
    }

    if (pathname === '/api/admin/rsvps/restore-from-sheet' && method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const sheetRows = await readRsvpRowsFromSheet();
      const outcome = await mutateCollection('rsvps', (list) => {
        const existingIds = new Set(list.map((r) => r.id));
        const missing = sheetRows.filter((row) => row.id && !existingIds.has(row.id));
        if (!missing.length) {
          return { __noop: true, __return: { restored: 0 } };
        }
        list.push(...missing);
        return { __return: { restored: missing.length } };
      });
      const fresh = await getCollection('rsvps');
      return sendJson(res, 200, {
        ok: true,
        restored: (outcome && outcome.restored) || 0,
        ...buildAdminRsvpPayload(fresh)
      });
    }

    if (pathname.startsWith('/api/admin/rsvps/') && method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.slice('/api/admin/rsvps/'.length));
      await mutateCollection('rsvps', (list) => ({
        __replace: list.filter((r) => r.id !== id)
      }));
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/admin/texts' && method === 'PUT') {
      if (!requireAdmin(req, res)) return;
      const body = await readJsonBody(req);
      const key = String(body.key || '').trim();
      const value = String(body.value || '').trim().slice(0, 400);
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(key)) {
        return sendJson(res, 400, { error: 'Invalid text key' });
      }
      const texts = await mutateCollection('meta', (meta) => {
        if (!meta.texts) meta.texts = {};
        meta.texts[key] = value;
        return { __return: meta.texts };
      });
      return sendJson(res, 200, { texts });
    }

    if (pathname === '/api/admin/media-slots' && method === 'PUT') {
      if (!requireAdmin(req, res)) return;
      const body = await readJsonBody(req);
      const slotKey = String(body.slotKey || '').trim();
      const data = body.data;
      if (!/^[a-zA-Z0-9_-]{1,64}$/.test(slotKey) || !data || !isSafeUrl(data.url)) {
        return sendJson(res, 400, { error: 'Invalid slotKey or media URL' });
      }
      const mediaSlots = await mutateCollection('meta', (meta) => {
        if (!meta.mediaSlots) meta.mediaSlots = {};
        meta.mediaSlots[slotKey] = data;
        return { __return: meta.mediaSlots };
      });
      return sendJson(res, 200, { mediaSlots });
    }

    if (pathname === '/api/admin/film' && method === 'PUT') {
      if (!requireAdmin(req, res)) return;
      const body = await readJsonBody(req);
      const url = String(body.url || '').trim();
      if (url && !isSafeUrl(url)) {
        return sendJson(res, 400, { error: 'Invalid film URL' });
      }
      const filmUrl = await mutateCollection('meta', (meta) => {
        meta.filmUrl = url;
        return { __return: meta.filmUrl };
      });
      return sendJson(res, 200, { filmUrl });
    }

    if (pathname === '/api/admin/bgm' && method === 'PUT') {
      if (!requireAdmin(req, res)) return;
      const body = await readJsonBody(req);
      const url = String(body.url || '').trim();
      if (url && !isSafeUrl(url)) return sendJson(res, 400, { error: 'Invalid audio URL' });
      const bgmTrack = await mutateCollection('meta', (meta) => {
        meta.bgmTrack = url
          ? { url, title: String(body.title || 'Custom track').slice(0, 120), ts: Date.now() }
          : null;
        return { __return: meta.bgmTrack };
      });
      return sendJson(res, 200, { bgmTrack });
    }

    if (/^\/api\/admin\/wishes\/[^/]+\/reply$/.test(pathname)) {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.split('/')[4]);
      if (method === 'PUT') {
        const body = await readJsonBody(req);
        const msg = String(body.msg || '').trim().slice(0, 500);
        if (!msg) return sendJson(res, 400, { error: 'Reply cannot be empty' });
        const reply = await mutateCollection('wishes', (list) => {
          const w = list.find((x) => x.id === id);
          if (!w) return { __return: null };
          w.reply = { msg, ts: Date.now() };
          return { __return: w.reply };
        });
        if (!reply) return sendJson(res, 404, { error: 'Wish not found' });
        return sendJson(res, 200, { reply });
      }
      if (method === 'DELETE') {
        await mutateCollection('wishes', (list) => {
          const w = list.find((x) => x.id === id);
          if (w) delete w.reply;
          return { __return: true };
        });
        return sendJson(res, 200, { ok: true });
      }
    }

    if (/^\/api\/admin\/wishes\/([^/]+)$/.test(pathname) && method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.slice('/api/admin/wishes/'.length));
      const outcome = await mutateCollection('wishes', (list) => {
        const next = list.filter((w) => w.id !== id);
        return {
          __replace: next,
          __return: { found: next.length !== list.length, remainingCount: next.length }
        };
      });
      if (!outcome.found) return sendJson(res, 404, { error: 'Wish not found' });
      return sendJson(res, 200, { ok: true, deletedId: id, wishesCount: outcome.remainingCount });
    }

    if (pathname.startsWith('/api/admin/video-wishes/') && method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.slice('/api/admin/video-wishes/'.length));
      await mutateCollection('videoWishes', (list) => ({
        __replace: list.filter((v) => v.id !== id)
      }));
      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith('/api/admin/comments/') && method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(pathname.slice('/api/admin/comments/'.length));
      await mutateCollection('comments', (list) => ({
        __replace: list.filter((c) => c.id !== id)
      }));
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 404, { error: 'API route not found' });
  } catch (err) {
    if (err instanceof StorageNotConfiguredError || err.statusCode === 503) {
      return sendJson(res, 503, { error: err.message });
    }
    if (err && err.statusCode) {
      return sendJson(res, err.statusCode, { error: err.message });
    }
    console.error('[api] Unhandled error:', err);
    return sendJson(res, 500, { error: 'Internal server error' });
  }
}

module.exports = { handleApi, MIME_MAP };
