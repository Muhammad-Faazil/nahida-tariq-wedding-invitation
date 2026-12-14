const crypto = require('crypto');

const COOKIE_NAME = 'dw_admin_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

function getAdminPin() {
  const pin = (process.env.ADMIN_PIN || '').trim();
  if (pin) return pin;
  // In local dev only (never on Vercel), allow fallback if .env wasn't created
  if (!process.env.VERCEL && process.env.NODE_ENV !== 'production') {
    return '2027DEMO';
  }
  return '';
}

function getSessionSecret() {
  const s = (process.env.ADMIN_SESSION_SECRET || '').trim();
  if (s) return s;
  if (!process.env.VERCEL && process.env.NODE_ENV !== 'production') {
    return 'local-dev-ephemeral-secret';
  }
  return '';
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) {
    // Compare against dummy of same length to keep timing flat
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyPin(inputPin) {
  const expected = getAdminPin();
  if (!expected) return { ok: false, configured: false };
  const normalizedInput = String(inputPin || '').trim();
  const ok = safeEqual(normalizedInput.toUpperCase(), expected.toUpperCase()) ||
             safeEqual(normalizedInput, expected);
  return { ok, configured: true };
}

function signSessionToken() {
  const secret = getSessionSecret();
  if (!secret) throw new Error('ADMIN_SESSION_SECRET is not configured.');
  const payload = JSON.stringify({
    role: 'admin',
    iat: Date.now(),
    exp: Date.now() + SESSION_TTL_MS,
    nonce: crypto.randomBytes(12).toString('hex')
  });
  const b64 = Buffer.from(payload, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

function verifySessionToken(token) {
  const secret = getSessionSecret();
  if (!secret || !token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [b64, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  if (!safeEqual(sig, expectedSig)) return false;
  try {
    const data = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (!data || data.role !== 'admin') return false;
    if (!data.exp || Date.now() > data.exp) return false;
    return true;
  } catch {
    return false;
  }
}

function parseCookies(req) {
  const header = (req.headers && req.headers.cookie) || '';
  const out = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isAdminAuthenticated(req) {
  const cookies = parseCookies(req);
  return verifySessionToken(cookies[COOKIE_NAME]);
}

function makeSessionCookie(req, token, maxAgeSeconds) {
  const isHttps =
    (req.headers && req.headers['x-forwarded-proto'] === 'https') ||
    !!process.env.VERCEL;
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

module.exports = {
  COOKIE_NAME,
  getAdminPin,
  getSessionSecret,
  verifyPin,
  signSessionToken,
  verifySessionToken,
  isAdminAuthenticated,
  makeSessionCookie,
  hashToken
};
