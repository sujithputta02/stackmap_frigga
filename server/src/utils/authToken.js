import crypto from 'crypto';
import { env, isWeakJwtSecret, isWeakSessionEncryptionSecret } from '../config/env.js';
import { AppError } from './errors.js';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expected] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(derived, 'hex'), Buffer.from(expected, 'hex'));
}

function base64UrlEncode(input) {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input) {
  return Buffer.from(input, 'base64url').toString('utf8');
}

function assertProductionJwtSecret() {
  if (env.nodeEnv === 'production' && isWeakJwtSecret(env.jwtSecret)) {
    throw new AppError(
      'Server JWT_SECRET must be configured with a strong secret (>= 16 chars) in production.',
      500,
      'SERVER_MISCONFIGURED'
    );
  }
}

export function signToken(payload, expiresInSeconds = 7 * 24 * 60 * 60) {
  assertProductionJwtSecret();
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64UrlEncode(
    JSON.stringify({
      ...payload,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + expiresInSeconds
    })
  );
  const sig = crypto
    .createHmac('sha256', env.jwtSecret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  if (env.nodeEnv === 'production' && isWeakJwtSecret(env.jwtSecret)) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [header, body, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', env.jwtSecret)
    .update(`${header}.${body}`)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(base64UrlDecode(body));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

function deriveEncryptionKey() {
  if (env.nodeEnv === 'production' && isWeakSessionEncryptionSecret()) {
    throw new AppError(
      'GITHUB_SESSION_SECRET or JWT_SECRET must be a strong non-default secret (>= 16 chars) in production.',
      500,
      'SERVER_MISCONFIGURED'
    );
  }
  const secretMaterial = env.githubSessionSecret || env.jwtSecret;
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(secretMaterial, 'utf8'),
      Buffer.from('stackmap-github-session-salt-v1', 'utf8'),
      Buffer.from('aes-256-gcm', 'utf8'),
      32
    )
  );
}

export function encryptSecret(plainText) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', deriveEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptSecret(cipherText) {
  if (!cipherText || typeof cipherText !== 'string') return '';
  if (env.nodeEnv === 'production' && isWeakSessionEncryptionSecret()) return '';
  const parts = cipherText.split('.');
  if (parts.length !== 3) return '';
  try {
    const [ivB64, tagB64, dataB64] = parts;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      deriveEncryptionKey(),
      Buffer.from(ivB64, 'base64url')
    );
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final()
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}
