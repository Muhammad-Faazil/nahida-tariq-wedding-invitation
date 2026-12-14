/**
 * Private Google Sheets v4 sync client using Service Account JWT (RS256).
 * Keeps Google credentials strictly server-side via environment variables and
 * never stores edit tokens, PINs, or secrets in the spreadsheet.
 *
 * Columns in target tab ("Guest List"):
 *   RSVP ID | Guest Name | Attendance | Event | Guest Count | Last Updated
 */
const crypto = require('crypto');

const SHEETS_HEADERS = [
  'RSVP ID',
  'Guest Name',
  'Attendance',
  'Event',
  'Guest Count',
  'Last Updated'
];

let _cachedAccess = null;
let _syncQueue = Promise.resolve();

function normalizePrivateKey(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  // Handle single-line env strings with escaped \n or surrounding quotes
  const unquoted =
    (s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))
      ? s.slice(1, -1)
      : s;
  return unquoted.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n');
}

function getSheetsConfig() {
  const sheetId = (process.env.GOOGLE_SHEET_ID || '').trim();
  const tabName = (process.env.GOOGLE_SHEET_TAB || 'Guest List').trim() || 'Guest List';
  const serviceEmail = (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
  const privateKey = normalizePrivateKey(process.env.GOOGLE_PRIVATE_KEY);
  return { sheetId, tabName, serviceEmail, privateKey };
}

function isSheetsConfigured() {
  const { sheetId, serviceEmail, privateKey } = getSheetsConfig();
  return Boolean(sheetId && serviceEmail && privateKey.includes('BEGIN PRIVATE KEY'));
}

function getSheetsConfigStatus() {
  const { sheetId, tabName, serviceEmail, privateKey } = getSheetsConfig();
  return {
    configured: isSheetsConfigured(),
    sheetIdSet: Boolean(sheetId),
    tabName,
    serviceAccountConfigured: Boolean(serviceEmail),
    privateKeyConfigured: Boolean(privateKey && privateKey.includes('BEGIN PRIVATE KEY'))
  };
}

function base64Url(input) {
  return Buffer.from(input).toString('base64url');
}

async function getAccessToken(cfg) {
  const cacheKey = `${cfg.serviceEmail}:${cfg.sheetId}`;
  const nowSec = Math.floor(Date.now() / 1000);
  if (_cachedAccess && _cachedAccess.cacheKey === cacheKey && _cachedAccess.expiresAt - 120 > nowSec) {
    return _cachedAccess.token;
  }

  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: cfg.serviceEmail,
      scope: 'https://www.googleapis.com/auth/spreadsheets',
      aud: 'https://oauth2.googleapis.com/token',
      exp: nowSec + 3600,
      iat: nowSec
    })
  );
  const unsigned = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(cfg.privateKey, 'base64url');
  const jwt = `${unsigned}.${signature}`;

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt
    })
  });
  const json = await resp.json().catch(() => ({}));
  if (!resp.ok || !json.access_token) {
    throw new Error(json.error_description || json.error || `Google OAuth failed (${resp.status})`);
  }

  _cachedAccess = {
    cacheKey,
    token: json.access_token,
    expiresAt: nowSec + (parseInt(json.expires_in, 10) || 3600)
  };
  return _cachedAccess.token;
}

function escapeA1Sheet(tabName) {
  return `'${String(tabName || 'Guest List').replace(/'/g, "''")}'`;
}

async function sheetsFetch(token, url, options) {
  const resp = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...((options && options.headers) || {})
    }
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const msg = (data && data.error && data.error.message) || `Google Sheets API error (${resp.status})`;
    throw new Error(msg);
  }
  return data;
}

async function ensureHeaderRow(token, sheetId, a1Tab) {
  const range = encodeURIComponent(`${a1Tab}!A1:F1`);
  const existing = await sheetsFetch(
    token,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${range}`,
    { method: 'GET' }
  );
  const firstRow = Array.isArray(existing.values) && existing.values[0];
  const matches =
    Array.isArray(firstRow) &&
    SHEETS_HEADERS.every((col, idx) => String(firstRow[idx] || '').trim() === col);
  if (!matches) {
    await sheetsFetch(
      token,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${range}?valueInputOption=RAW`,
      {
        method: 'PUT',
        body: JSON.stringify({ range: `${a1Tab}!A1:F1`, majorDimension: 'ROWS', values: [SHEETS_HEADERS] })
      }
    );
  }
}

function formatRsvpSheetRow(record) {
  const attending = Boolean(record && record.attending);
  const eventsText =
    Array.isArray(record && record.events) && record.events.length
      ? record.events.join(', ')
      : 'Nikkah';
  const count = attending ? Number(record.totalMembers || record.members || 1) : 0;
  return [
    String((record && record.id) || ''),
    String((record && record.name) || ''),
    attending ? 'Attending' : 'Unable to attend',
    eventsText,
    count,
    String((record && record.time) || '')
  ];
}

function shouldSimulateFailure(req) {
  return (
    !process.env.VERCEL &&
    process.env.NODE_ENV !== 'production' &&
    process.env.ALLOW_TEST_CLOCK === '1' &&
    Boolean(req && req.headers && req.headers['x-test-sheets-fail'] === '1')
  );
}

async function performUpsertRsvpRow(record, req) {
  if (shouldSimulateFailure(req)) {
    return {
      ok: false,
      configured: true,
      status: 'pending',
      error: 'Simulated Google Sheets unavailability'
    };
  }

  if (!isSheetsConfigured()) {
    return {
      ok: false,
      configured: false,
      status: 'pending',
      error: 'Google Sheets credentials not configured yet.'
    };
  }

  const cfg = getSheetsConfig();
  try {
    const token = await getAccessToken(cfg);
    const a1Tab = escapeA1Sheet(cfg.tabName);
    await ensureHeaderRow(token, cfg.sheetId, a1Tab);

    const colARange = encodeURIComponent(`${a1Tab}!A:A`);
    const colA = await sheetsFetch(
      token,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cfg.sheetId)}/values/${colARange}`,
      { method: 'GET' }
    );
    const rows = Array.isArray(colA.values) ? colA.values : [];
    const targetId = String(record.id || '').trim();
    let foundRowNumber = 0;
    for (let i = 1; i < rows.length; i++) {
      const cell = Array.isArray(rows[i]) ? String(rows[i][0] || '').trim() : '';
      if (cell === targetId) {
        foundRowNumber = i + 1; // 1-based sheet row
        break;
      }
    }

    const rowValues = formatRsvpSheetRow(record);
    if (foundRowNumber >= 2) {
      const putRange = encodeURIComponent(`${a1Tab}!A${foundRowNumber}:F${foundRowNumber}`);
      await sheetsFetch(
        token,
        `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cfg.sheetId)}/values/${putRange}?valueInputOption=RAW`,
        {
          method: 'PUT',
          body: JSON.stringify({
            range: `${a1Tab}!A${foundRowNumber}:F${foundRowNumber}`,
            majorDimension: 'ROWS',
            values: [rowValues]
          })
        }
      );
      return {
        ok: true,
        configured: true,
        status: 'synced',
        action: 'updated',
        rowNumber: foundRowNumber,
        syncedAt: Date.now()
      };
    }

    const appendRange = encodeURIComponent(`${a1Tab}!A:F`);
    const appRes = await sheetsFetch(
      token,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cfg.sheetId)}/values/${appendRange}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({
          range: `${a1Tab}!A:F`,
          majorDimension: 'ROWS',
          values: [rowValues]
        })
      }
    );
    return {
      ok: true,
      configured: true,
      status: 'synced',
      action: 'appended',
      updatedRange: (appRes && appRes.updates && appRes.updates.updatedRange) || '',
      syncedAt: Date.now()
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      status: 'pending',
      error: (err && err.message) || 'Google Sheets sync failed'
    };
  }
}

function upsertRsvpRow(record, req) {
  const job = _syncQueue.then(() => performUpsertRsvpRow(record, req));
  _syncQueue = job.catch(() => {});
  return job;
}

async function readRsvpRowsFromSheet() {
  if (!isSheetsConfigured()) {
    throw new Error('Google Sheets credentials are not configured.');
  }
  const cfg = getSheetsConfig();
  const token = await getAccessToken(cfg);
  const a1Tab = escapeA1Sheet(cfg.tabName);
  const range = encodeURIComponent(`${a1Tab}!A:F`);
  const data = await sheetsFetch(
    token,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(cfg.sheetId)}/values/${range}`,
    { method: 'GET' }
  );
  const rows = Array.isArray(data.values) ? data.values : [];
  const parsed = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i] || [];
    const id = String(r[0] || '').trim();
    const name = String(r[1] || '').trim();
    if (!id || !name) continue;
    const attStr = String(r[2] || '').trim().toLowerCase();
    const attending = attStr === 'attending' || attStr === 'yes' || attStr === 'true';
    const rawEvents = String(r[3] || '').trim();
    const events = rawEvents && rawEvents !== '—'
      ? rawEvents.split(',').map((s) => s.trim()).filter(Boolean)
      : ['Nikkah'];
    const rawCount = parseInt(r[4], 10);
    const totalMembers = attending ? Math.max(1, Number.isFinite(rawCount) ? rawCount : 1) : 0;
    const eventsDetail = {};
    for (const ev of events) {
      eventsDetail[ev] = totalMembers;
    }
    const tsMatch = /^rsvp_(\d+)_/.exec(id);
    const createdAt = tsMatch ? parseInt(tsMatch[1], 10) : Date.now();
    parsed.push({
      id,
      name,
      attending,
      events,
      eventsDetail,
      members: totalMembers,
      totalMembers,
      message: '',
      time: String(r[5] || '').trim(),
      createdAt,
      updatedAt: createdAt,
      sheetsSync: {
        status: 'synced',
        attempts: 1,
        lastAttemptAt: Date.now(),
        syncedAt: Date.now(),
        lastError: ''
      }
    });
  }
  return parsed;
}

module.exports = {
  SHEETS_HEADERS,
  getSheetsConfigStatus,
  isSheetsConfigured,
  formatRsvpSheetRow,
  upsertRsvpRow,
  readRsvpRowsFromSheet
};
