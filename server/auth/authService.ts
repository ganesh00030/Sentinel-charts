import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type { NextFunction, Request, Response } from 'express';
import type { UserProfile } from '../../shared/types.ts';
import type { AppDatabase } from '../db/database.ts';

const SCRYPT_KEY_LENGTH = 64;
const JWT_EXPIRY = '30d';

// Runtime-generated fallback ensures zero hardcoded signing keys if JWT_SECRET is not set.
const FALLBACK_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');
let warnedShortJwtSecret = false;

function getJwtSecret(): string {
  let configured = process.env.JWT_SECRET?.trim() ?? '';
  if (
    (configured.startsWith('"') && configured.endsWith('"')) ||
    (configured.startsWith("'") && configured.endsWith("'"))
  ) {
    configured = configured.slice(1, -1).trim();
  }
  if (!configured) {
    return FALLBACK_EPHEMERAL_SECRET;
  }
  if (configured.length < 16) {
    if (!warnedShortJwtSecret) {
      warnedShortJwtSecret = true;
      console.warn('[Auth] JWT_SECRET is shorter than 16 chars; deriving a 256-bit key. Recommend setting a 32+ char JWT_SECRET.');
    }
    return crypto.createHash('sha256').update(configured).digest('hex');
  }
  return configured;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface JwtClaims {
  sub: string;
  email: string;
}

export function signAccessToken(user: Pick<UserProfile, 'id' | 'email'>): string {
  const payload: JwtClaims = { sub: user.id, email: user.email };
  return jwt.sign(payload, getJwtSecret(), { algorithm: 'HS256', expiresIn: JWT_EXPIRY });
}

export function verifyAccessToken(token: string): JwtClaims | null {
  try {
    const decoded = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] });
    if (
      typeof decoded === 'object' &&
      decoded !== null &&
      typeof decoded.sub === 'string' &&
      typeof (decoded as Record<string, unknown>).email === 'string'
    ) {
      return {
        sub: decoded.sub,
        email: String((decoded as Record<string, unknown>).email),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export interface AuthenticatedRequest extends Request {
  user?: UserProfile;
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

    req.user = user;
    next();
  };
}
