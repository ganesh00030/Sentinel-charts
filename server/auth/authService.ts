import crypto from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import type { UserProfile } from '../../shared/types.ts';
import type { AppDatabase } from '../db/database.ts';

const scryptAsync = promisify(crypto.scrypt) as (
  password: string,
  salt: string,
  keylen: number,
  options: crypto.ScryptOptions
) => Promise<Buffer>;

const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_N = 2 ** 15;
const SCRYPT_R = 8;
const SCRYPT_P = 3;
const SCRYPT_OPTS: crypto.ScryptOptions = {
  N: SCRYPT_N,
  r: SCRYPT_R,
  p: SCRYPT_P,
  maxmem: 128 * SCRYPT_N * SCRYPT_R * SCRYPT_P * 2,
};

const JWT_ISSUER = 'sentinel-chart';
const JWT_FULL_EXPIRY = '12h';
const JWT_POLL_EXPIRY = '30d';
const MAX_SESSION_DAYS_RAW = Number(process.env.AUTH_MAX_SESSION_DAYS);
const MAX_SESSION_AGE_SEC =
  (Number.isFinite(MAX_SESSION_DAYS_RAW) && MAX_SESSION_DAYS_RAW > 0 ? MAX_SESSION_DAYS_RAW : 90) *
  86_400;

const JWT_FALLBACK_SETTING_KEY = 'auth_jwt_fallback_secret_v1';

// Runtime-generated fallback ensures zero hardcoded signing keys if JWT_SECRET is not set.
// When initAuthSigningSecret(db) is called on boot, it persists this fallback in SQLite app_settings
// so restarts never invalidate existing sessions when an env secret isn't supplied.
const FALLBACK_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
let persistedFallbackSecret: string | null = null;
let warnedShortJwtSecret = false;

export function assertAuthConfig(): void {
  const raw = process.env.JWT_SECRET?.trim() ?? '';
  const cleaned =
    (raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))
      ? raw.slice(1, -1).trim()
      : raw;
  if (process.env.NODE_ENV === 'production') {
    if (!cleaned) {
      console.warn(
        '[Auth] JWT_SECRET is not set in production; falling back to persistent DB secret. Set a 32+ char JWT_SECRET env var.'
      );
    } else if (cleaned.length < 32) {
      throw new Error('JWT_SECRET (>=32 chars) is required in production');
    }
  }
}

export function initAuthSigningSecret(db: AppDatabase): void {
  if (process.env.JWT_SECRET?.trim()) return;
  try {
    const existing = db.getAppSetting(JWT_FALLBACK_SETTING_KEY)?.trim();
    if (existing && existing.length >= 32) {
      persistedFallbackSecret = existing;
      return;
    }
    const nextSecret = persistedFallbackSecret ?? FALLBACK_EPHEMERAL_SECRET;
    db.setAppSetting(JWT_FALLBACK_SETTING_KEY, nextSecret);
    persistedFallbackSecret = nextSecret;
  } catch (err) {
    console.warn('[Auth] Failed to persist fallback JWT signing secret:', err);
  }
}

function getJwtSecret(): string {
  let configured = process.env.JWT_SECRET?.trim() ?? '';
  if (
    (configured.startsWith('"') && configured.endsWith('"')) ||
    (configured.startsWith("'") && configured.endsWith("'"))
  ) {
    configured = configured.slice(1, -1).trim();
  }
  if (!configured) {
    return persistedFallbackSecret ?? FALLBACK_EPHEMERAL_SECRET;
  }
  if (configured.length < 16) {
    if (!warnedShortJwtSecret) {
      warnedShortJwtSecret = true;
      console.warn(
        '[Auth] JWT_SECRET is shorter than 16 chars; deriving a 256-bit key. Recommend setting a 32+ char JWT_SECRET.'
      );
    }
    return crypto.createHash('sha256').update(configured).digest('hex');
  }
  return configured;
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length > 128) {
    throw new Error('Password exceeds maximum length of 128 characters');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, SCRYPT_KEY_LENGTH, SCRYPT_OPTS);
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt}$${derived.toString('hex')}`;
}

export function isLegacyPasswordHash(storedHash: string): boolean {
  return storedHash.startsWith('scrypt:');
}

export async function dummyPasswordWork(password: string): Promise<void> {
  const safe = password && password.length <= 128 ? password : 'dummy-password-input';
  await scryptAsync(safe, 'sentinel-dummy-salt-v1', SCRYPT_KEY_LENGTH, SCRYPT_OPTS);
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!password || password.length > 128) return false;
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 6) return false;
    const [, nStr, rStr, pStr, salt, expectedHex] = parts;
    const n = Number(nStr);
    const r = Number(rStr);
    const p = Number(pStr);
    if (
      !Number.isInteger(n) ||
      !Number.isInteger(r) ||
      !Number.isInteger(p) ||
      n < 1024 ||
      n > 2 ** 20 ||
      r < 1 ||
      r > 32 ||
      p < 1 ||
      p > 16 ||
      !salt ||
      !expectedHex
    ) {
      return false;
    }
    const opts: crypto.ScryptOptions = {
      N: n,
      r,
      p,
      maxmem: 128 * n * r * p * 2,
    };
    const derived = await scryptAsync(password, salt, SCRYPT_KEY_LENGTH, opts);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }

  // Legacy format scrypt:salt:hash (default cost) — kept for transparent upgrade on login
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = await scryptAsync(password, salt, SCRYPT_KEY_LENGTH, {});
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export type TokenScope = 'full' | 'poll';

export interface JwtClaims {
  sub: string;
  email: string;
  tv: number;
  scope: TokenScope;
  /** Epoch seconds when the original interactive sign-in occurred (preserved across refreshes). */
  sia: number;
}

export function signAccessToken(
  user: Pick<UserProfile, 'id' | 'email' | 'tokenVersion'>,
  scope: TokenScope = 'full',
  sessionStartedAt?: number
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const sia =
    typeof sessionStartedAt === 'number' && Number.isInteger(sessionStartedAt) && sessionStartedAt > 0
      ? sessionStartedAt
      : nowSec;
  const payload: JwtClaims = {
    sub: user.id,
    email: user.email,
    tv: Number(user.tokenVersion ?? 0) || 0,
    scope,
    sia,
  };
  return jwt.sign(payload, getJwtSecret(), {
    algorithm: 'HS256',
    expiresIn: scope === 'full' ? JWT_FULL_EXPIRY : JWT_POLL_EXPIRY,
    issuer: JWT_ISSUER,
  });
}

export function verifyAccessToken(token: string): JwtClaims | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER,
    });
    if (typeof decoded !== 'object' || decoded === null) return null;
    const rec = decoded as Record<string, unknown>;
    if (typeof rec.sub !== 'string' || typeof rec.email !== 'string') {
      return null;
    }
    const tv = typeof rec.tv === 'number' && Number.isInteger(rec.tv) && rec.tv >= 0 ? rec.tv : 0;
    const scope: TokenScope = rec.scope === 'poll' ? 'poll' : 'full';
    const rawSia =
      typeof rec.sia === 'number' && Number.isInteger(rec.sia) && rec.sia > 0
        ? rec.sia
        : typeof rec.iat === 'number' && Number.isInteger(rec.iat) && rec.iat > 0
          ? rec.iat
          : null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (rawSia === null || nowSec - rawSia > MAX_SESSION_AGE_SEC) {
      return null;
    }
    return {
      sub: rec.sub,
      email: rec.email,
      tv,
      scope,
      sia: rawSia,
    };
  } catch {
    return null;
  }
}

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
  claims?: JwtClaims;
}

export function createAuthMiddleware(db: AppDatabase) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      res.status(401).json({ error: 'Missing bearer token' });
      return;
    }

    const claims = verifyAccessToken(token);
    if (!claims) {
      res.status(401).json({ error: 'Invalid or expired session token' });
      return;
    }

    const user = db.findUserById(claims.sub);
    if (!user) {
      res.status(401).json({ error: 'Account no longer exists' });
      return;
    }

    if (claims.tv !== (user.tokenVersion ?? 0)) {
      res.status(401).json({ error: 'Session has been revoked. Please sign in again.' });
      return;
    }

    req.user = user;
    req.claims = claims;
    next();
  };
}
