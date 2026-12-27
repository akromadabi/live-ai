import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'live_admin_session';
const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SHORT_TTL_MS = 12 * 60 * 60 * 1000;

function timingSafeEqualUtf8(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) {
    // Compare equal-length dummy buffer to keep timing uniform
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function computeEnvDigest(username, password) {
  return crypto
    .createHash('sha256')
    .update(`${String(username || '')}:${String(password || '')}`, 'utf8')
    .digest('hex');
}

export function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plain || ''), salt, 64).toString('hex');
  return { salt, hash: derived };
}

export function verifyScryptPassword(plain, salt, expectedHashHex) {
  try {
    const derived = crypto.scryptSync(String(plain || ''), String(salt || ''), 64);
    const expected = Buffer.from(String(expectedHashHex || ''), 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return result;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export function createSessionToken({ username, secret, remember = true }) {
  const now = Date.now();
  const ttlMs = remember ? DEFAULT_TTL_MS : SHORT_TTL_MS;
  const payloadObj = {
    u: String(username || 'admin'),
    iat: now,
    exp: now + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', String(secret))
    .update(payloadB64)
    .digest('base64url');
  return {
    token: `${payloadB64}.${sigB64}`,
    maxAgeSec: Math.floor(ttlMs / 1000),
  };
}

export function verifySessionToken(token, secret) {
  if (!token || !secret || typeof token !== 'string') return null;
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', String(secret))
    .update(payloadB64)
    .digest('base64url');

  if (!timingSafeEqualUtf8(sigB64, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.exp !== 'number' || Date.now() > parsed.exp) return null;
    return {
      username: String(parsed.u || 'admin'),
      iat: parsed.iat,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
}

export function isHttpsRequest(req) {
  const xfProto = String(req?.headers?.['x-forwarded-proto'] || '').toLowerCase();
  return Boolean(req?.secure) || xfProto.split(',')[0].trim() === 'https';
}

export function buildSessionCookieHeader({ token, maxAgeSec, secure }) {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(60, Number(maxAgeSec || 3600))}`,
  ];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

export function buildClearCookieHeader({ secure }) {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

export function parseUsernameList(raw) {
  return String(raw || '')
    .split(',')
    .map((u) => u.trim().toLowerCase())
    .filter(Boolean);
}

export function getPrimaryUsername(raw) {
  const first = String(raw || '')
    .split(',')
    .map((u) => u.trim())
    .find(Boolean);
  return first || 'akromadabi@gmail.com';
}

export function verifyAdminCredentials({
  inputUsername,
  inputPassword,
  envUsername,
  envPassword,
  overrideAuth,
}) {
  const normalizedInput = String(inputUsername || '').trim().toLowerCase();
  const envDigest = computeEnvDigest(envUsername, envPassword);
  const useOverride = Boolean(
    overrideAuth &&
    overrideAuth.envDigest === envDigest &&
    overrideAuth.salt &&
    overrideAuth.hash,
  );

  const candidates = Array.from(
    new Set([
      ...parseUsernameList(envUsername),
      ...(useOverride && overrideAuth.username ? parseUsernameList(overrideAuth.username) : []),
    ]),
  );
  let userOk = false;
  for (const candidate of candidates) {
    if (timingSafeEqualUtf8(normalizedInput, candidate)) {
      userOk = true;
    }
  }
  if (!userOk) return false;

  if (useOverride) {
    return verifyScryptPassword(inputPassword, overrideAuth.salt, overrideAuth.hash);
  }
  return timingSafeEqualUtf8(String(inputPassword || ''), String(envPassword || ''));
}

export function createLoginRateLimiter({ maxAttempts = 5, blockMs = 60_000 } = {}) {
  const attempts = new Map();

  function getClientKey(req) {
    const xf = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
    return xf || req?.ip || req?.socket?.remoteAddress || 'unknown';
  }

  return {
    check(req) {
      const key = getClientKey(req);
      const rec = attempts.get(key);
      if (!rec) return { blocked: false, retryAfterSec: 0 };
      if (rec.blockedUntil && Date.now() < rec.blockedUntil) {
        return {
          blocked: true,
          retryAfterSec: Math.max(1, Math.ceil((rec.blockedUntil - Date.now()) / 1000)),
        };
      }
      if (rec.blockedUntil && Date.now() >= rec.blockedUntil) {
        attempts.delete(key);
      }
      return { blocked: false, retryAfterSec: 0 };
    },
    recordFailure(req) {
      const key = getClientKey(req);
      const now = Date.now();
      const prev = attempts.get(key) || { count: 0, firstAt: now, blockedUntil: 0 };
      if (now - prev.firstAt > blockMs * 5) {
        prev.count = 0;
        prev.firstAt = now;
      }
      prev.count += 1;
      if (prev.count >= maxAttempts) {
        prev.blockedUntil = now + blockMs;
        prev.count = 0;
      }
      attempts.set(key, prev);
      return prev.blockedUntil ? Math.ceil(blockMs / 1000) : 0;
    },
    reset(req) {
      attempts.delete(getClientKey(req));
    },
  };
}
