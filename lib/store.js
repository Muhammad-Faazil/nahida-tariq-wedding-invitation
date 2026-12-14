const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LOCAL_DIR = path.join(process.cwd(), '.local-data');
const LOCAL_DB_FILE = path.join(LOCAL_DIR, 'db.json');
const LOCAL_UPLOADS_DIR = path.join(LOCAL_DIR, 'uploads');

const DEFAULT_META = {
  filmUrl: '',
  filmLikes: 0,
  galleryLikes: {},
  texts: {},
  mediaSlots: {},
  bgmTrack: null
};

const DEFAULT_DB = {
  rsvps: [],
  wishes: [],
  videoWishes: [],
  comments: [],
  meta: { ...DEFAULT_META }
};

class StorageNotConfiguredError extends Error {
  constructor(msg) {
    super(msg);
    this.name = 'StorageNotConfiguredError';
    this.statusCode = 503;
  }
}

function stripWrappingQuotes(s) {
  const trimmed = String(s || '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function getKvConfig() {
  const url = stripWrappingQuotes(process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL);
  const token = stripWrappingQuotes(process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN);
  if (url && token) return { url: url.replace(/\/$/, ''), token };
  return null;
}

function hasBlobStorage() {
  return !!(process.env.BLOB_READ_WRITE_TOKEN || '').trim();
}

function isProductionServerless() {
  return !!process.env.VERCEL;
}

function getStorageMode() {
  if (getKvConfig()) return 'vercel-kv';
  if (isProductionServerless()) return 'unconfigured';
  return 'local-file';
}

/* ── Local JSON file persistence (atomic + serialized queue) ──────────────── */
let writeQueue = Promise.resolve();

function ensureLocalDirs() {
  if (!fs.existsSync(LOCAL_DIR)) fs.mkdirSync(LOCAL_DIR, { recursive: true });
  if (!fs.existsSync(LOCAL_UPLOADS_DIR)) fs.mkdirSync(LOCAL_UPLOADS_DIR, { recursive: true });
}

function readLocalDb() {
  ensureLocalDirs();
  if (!fs.existsSync(LOCAL_DB_FILE)) {
    return JSON.parse(JSON.stringify(DEFAULT_DB));
  }
  try {
    const raw = fs.readFileSync(LOCAL_DB_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      rsvps: Array.isArray(parsed.rsvps) ? parsed.rsvps : [],
      wishes: Array.isArray(parsed.wishes) ? parsed.wishes : [],
      videoWishes: Array.isArray(parsed.videoWishes) ? parsed.videoWishes : [],
      comments: Array.isArray(parsed.comments) ? parsed.comments : [],
      meta: { ...DEFAULT_META, ...(parsed.meta || {}) }
    };
  } catch (err) {
    console.warn('[store] Failed reading local db.json, using default:', err.message);
    return JSON.parse(JSON.stringify(DEFAULT_DB));
  }
}

function writeLocalDb(db) {
  ensureLocalDirs();
  const tmp = LOCAL_DB_FILE + '.' + process.pid + '.' + Date.now() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, LOCAL_DB_FILE);
}

/* ── Upstash / Vercel KV REST helpers ─────────────────────────────────────── */
function decodeKvValue(raw, fallback, key) {
  if (raw === null || raw === undefined) {
    return JSON.parse(JSON.stringify(fallback));
  }
  let val = raw;
  // Unwrap single or accidentally double-encoded JSON strings from earlier KV writes
  for (let depth = 0; depth < 3 && typeof val === 'string'; depth++) {
    try {
      val = JSON.parse(val);
    } catch (err) {
      console.error(`[store] Failed to decode JSON for KV key "${key}" at depth ${depth}:`, err.message);
      throw new Error(`Failed to decode stored value for "${key}".`);
    }
  }
  if (Array.isArray(fallback)) {
    if (!Array.isArray(val)) {
      console.error(`[store] Expected array for KV key "${key}", received ${typeof val}`);
      throw new Error(`Unexpected stored format for "${key}".`);
    }
    return val;
  }
  if (typeof fallback === 'object' && fallback !== null) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
      console.error(`[store] Expected object for KV key "${key}", received ${typeof val}`);
      throw new Error(`Unexpected stored format for "${key}".`);
    }
    return val;
  }
  return val;
}

async function kvGet(key, fallback) {
  const kv = getKvConfig();
  if (!kv) throw new StorageNotConfiguredError('KV_REST_API_URL / KV_REST_API_TOKEN missing.');
  const resp = await fetch(`${kv.url}/get/${encodeURIComponent(key)}`, {
    headers: { Authorization: `Bearer ${kv.token}` },
    cache: 'no-store'
  });
  const json = await resp.json().catch(() => null);
  if (!resp.ok) {
    const errMsg = (json && json.error) || `KV GET failed (${resp.status})`;
    throw new Error(errMsg);
  }
  if (!json || typeof json !== 'object') {
    throw new Error('KV GET returned invalid JSON envelope');
  }
  if (json.error) {
    throw new Error(`KV GET error: ${json.error}`);
  }
  return decodeKvValue(json.result, fallback, key);
}

async function kvSet(key, value) {
  const kv = getKvConfig();
  if (!kv) throw new StorageNotConfiguredError('KV_REST_API_URL / KV_REST_API_TOKEN missing.');
  const serialized = JSON.stringify(value);
  const resp = await fetch(kv.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${kv.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(['SET', key, serialized])
  });
  const json = await resp.json().catch(() => null);
  if (!resp.ok) {
    const errMsg = (json && json.error) || `KV SET failed (${resp.status})`;
    throw new Error(errMsg);
  }
  if (json && json.error) {
    throw new Error(`KV SET error: ${json.error}`);
  }
  return true;
}

const KV_KEYS = {
  rsvps: 'dw:client:rsvps',
  wishes: 'dw:client:wishes',
  videoWishes: 'dw:client:videoWishes',
  comments: 'dw:client:comments',
  meta: 'dw:client:meta'
};

/* ── Unified Collection API ───────────────────────────────────────────────── */
async function getCollection(name) {
  const fallback = name === 'meta' ? DEFAULT_META : [];
  const mode = getStorageMode();
  if (mode === 'vercel-kv') {
    const val = await kvGet(KV_KEYS[name], fallback);
    if (name === 'meta') return { ...DEFAULT_META, ...(val || {}) };
    return val;
  }
  if (mode === 'unconfigured') {
    // Allow read-only public state rendering even before KV is wired;
    // admin reads & all writes will still explicitly reject with 503.
    return JSON.parse(JSON.stringify(fallback));
  }
  const db = readLocalDb();
  return db[name];
}

async function mutateCollection(name, mutator) {
  const mode = getStorageMode();
  if (mode === 'unconfigured') {
    throw new StorageNotConfiguredError(
      'Database is not configured on Vercel. Add KV_REST_API_URL and KV_REST_API_TOKEN in Vercel Environment Variables.'
    );
  }
  if (mode === 'vercel-kv') {
    const current = await getCollection(name);
    const result = await mutator(current);
    if (result && result.__noop) {
      return result.__return;
    }
    const nextVal = result && result.__replace !== undefined ? result.__replace : current;
    await kvSet(KV_KEYS[name], nextVal);
    return result && result.__return !== undefined ? result.__return : nextVal;
  }

  // Local file serialized queue
  const task = writeQueue.then(async () => {
    const db = readLocalDb();
    const current = db[name];
    const result = await mutator(current);
    if (result && result.__noop) {
      return result.__return;
    }
    if (result && result.__replace !== undefined) {
      db[name] = result.__replace;
    }
    writeLocalDb(db);
    return result && result.__return !== undefined ? result.__return : db[name];
  });
  writeQueue = task.catch(() => {});
  return task;
}

/* ── Media Storage (Local disk or Vercel Blob) ────────────────────────────── */
async function saveMediaFile({ buffer, filename, mimeType }) {
  const safeExt = (path.extname(filename || '') || '').replace(/[^a-zA-Z0-9.]/g, '').slice(0, 10) || '.bin';
  const id = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`;

  if (hasBlobStorage()) {
    const { put } = require('@vercel/blob');
    const blob = await put(`invitation-media/${id}`, buffer, {
      access: 'public',
      contentType: mimeType || 'application/octet-stream',
      token: process.env.BLOB_READ_WRITE_TOKEN
    });
    return { url: blob.url, storage: 'vercel-blob' };
  }

  if (isProductionServerless()) {
    throw new StorageNotConfiguredError(
      'Media storage is not configured on Vercel. Add BLOB_READ_WRITE_TOKEN in Vercel Environment Variables.'
    );
  }

  ensureLocalDirs();
  const dest = path.join(LOCAL_UPLOADS_DIR, id);
  fs.writeFileSync(dest, buffer);
  return { url: `/api/media/${id}`, storage: 'local-file' };
}

function getLocalMediaPath(id) {
  const clean = path.basename(String(id || ''));
  if (!clean || clean !== id) return null;
  const full = path.join(LOCAL_UPLOADS_DIR, clean);
  if (!full.startsWith(LOCAL_UPLOADS_DIR)) return null;
  return fs.existsSync(full) ? full : null;
}

module.exports = {
  StorageNotConfiguredError,
  getStorageMode,
  hasBlobStorage,
  getCollection,
  mutateCollection,
  saveMediaFile,
  getLocalMediaPath
};
