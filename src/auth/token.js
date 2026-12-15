import { createHmac, timingSafeEqual } from 'node:crypto';

export class AuthError extends Error {
  constructor(message = 'Unauthorized', statusCode = 401) {
    super(message);
    this.name = 'AuthError';
    this.statusCode = statusCode;
  }
}

const HEADER_B64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'PGT' })).toString('base64url');

function signInput(signingInput, secret) {
  return createHmac('sha256', secret).update(signingInput).digest('base64url');
}

/**
 * Issue a signed HMAC-SHA256 bearer token with an explicit expiration timestamp.
 *
 * @param {Record<string, unknown>} payload
 * @param {string} secret
 * @param {{ ttlSeconds?: number, nowMs?: number }} [options]
 * @returns {string}
 */
export function createToken(payload, secret, { ttlSeconds = 3600, nowMs = Date.now() } = {}) {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new Error('Token secret must be at least 16 characters');
  }
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new Error('ttlSeconds must be a positive number');
  }
  const iat = Math.floor(nowMs / 1000);
  const claims = {
    ...payload,
    iat,
    exp: iat + Math.floor(ttlSeconds)
  };
  const bodyB64 = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const signingInput = `${HEADER_B64}.${bodyB64}`;
  const sig = signInput(signingInput, secret);
  return `${signingInput}.${sig}`;
}

/**
 * Verify a bearer token's HMAC signature and expiration claim.
 *
 * @param {string} token
 * @param {string} secret
 * @param {{ nowMs?: number }} [options]
 * @returns {Record<string, unknown>}
 */
export function verifyToken(token, secret, { nowMs = Date.now() } = {}) {
  if (typeof token !== 'string' || typeof secret !== 'string' || !secret) {
    throw new AuthError('Invalid token');
  }
  const segments = token.split('.');
  if (segments.length !== 3) {
    throw new AuthError('Malformed token');
  }
  const [headerB64, bodyB64, sigB64] = segments;
  if (headerB64 !== HEADER_B64 || !bodyB64 || !sigB64) {
    throw new AuthError('Malformed token');
  }

  const expectedSig = signInput(`${headerB64}.${bodyB64}`, secret);
  const actualBuf = Buffer.from(sigB64);
  const expectedBuf = Buffer.from(expectedSig);
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    throw new AuthError('Invalid token signature');
  }

  let claims;
  try {
    claims = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8'));
  } catch {
    throw new AuthError('Corrupt token payload');
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (typeof claims.exp !== 'number' || claims.exp <= nowSec) {
    throw new AuthError('Token expired');
  }
  return claims;
}
