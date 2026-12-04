import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { AppDatabase } from '../db/database.ts';
import {
  createAuthMiddleware,
  hashPassword,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
  type AuthenticatedRequest,
} from '../auth/authService.ts';
import { verifyFirebaseIdToken } from '../auth/firebaseTokenVerifier.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 30;
const SESSION_COOKIE_NAME = 'sentinel_session';
const SESSION_COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60;

const ALLOWED_COOKIE_ORIGINS = new Set(
  (process.env.CORS_ORIGINS ?? 'https://localhost,capacitor://localhost')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
);

function isSecureRequest(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const encoded = encodeURIComponent(token);
  const attrs = isSecureRequest(req)
    ? `HttpOnly; Secure; SameSite=None; Partitioned; Path=/api/auth; Max-Age=${SESSION_COOKIE_MAX_AGE_SEC}`
    : `HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=${SESSION_COOKIE_MAX_AGE_SEC}`;
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=${encoded}; ${attrs}`);
}

function clearSessionCookie(req: Request, res: Response): void {
  const attrs = isSecureRequest(req)
    ? 'HttpOnly; Secure; SameSite=None; Partitioned; Path=/api/auth; Max-Age=0'
    : 'HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=0';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; ${attrs}`);
}

function readCookieToken(req: Request): string | null {
  const raw = req.headers.cookie;
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    if (key === SESSION_COOKIE_NAME) {
      const val = part.slice(eq + 1).trim();
      if (!val) return null;
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    }
  }
  return null;
}

function isTrustedCookiePostOrigin(req: Request): boolean {
  const customHeader = req.headers['x-requested-with'];
  if (typeof customHeader === 'string' && customHeader.trim() === 'SentinelChart') {
    return true;
  }
  const origin = req.headers.origin;
  const host = req.headers['x-forwarded-host'] ?? req.headers.host;
  if (typeof origin === 'string') {
    if (typeof host === 'string' && (origin === `https://${host}` || origin === `http://${host}`)) {
      return true;
    }
    if (ALLOWED_COOKIE_ORIGINS.has(origin)) {
      return true;
    }
  }
  return false;
}

export function createAuthRouter(db: AppDatabase): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  const attemptsByIp = new Map<string, { count: number; resetAt: number }>();

  const checkRateLimit = (ip: string): boolean => {
    const now = Date.now();
    const entry = attemptsByIp.get(ip);
    if (!entry || now >= entry.resetAt) {
      attemptsByIp.set(ip, { count: 1, resetAt: now + AUTH_WINDOW_MS });
      if (attemptsByIp.size > 5000) {
        for (const [key, val] of attemptsByIp) {
          if (now >= val.resetAt) attemptsByIp.delete(key);
        }
      }
      return true;
    }
    entry.count += 1;
    return entry.count <= AUTH_MAX_ATTEMPTS;
  };

  router.post('/register', async (req, res) => {
    if (!checkRateLimit(req.ip ?? 'unknown')) {
      res.status(429).json({ error: 'Too many authentication attempts. Please try again later.' });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const displayName =
      typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';

    if (!EMAIL_REGEX.test(email)) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }
    if (displayName.length < 2 || displayName.length > 48) {
      res.status(400).json({ error: 'Display name must be between 2 and 48 characters.' });
      return;
    }

    const existing = db.findUserByEmail(email);
    if (existing) {
      if (existing.password_hash.startsWith('oauth-only:')) {
        res.status(409).json({
          error:
            'This email is connected via Google Sign-In without a Terminal Password yet. Sign in with Google on Desktop or Chrome, then set a Terminal Password in Workspace Settings.',
          code: 'OAUTH_NO_PASSWORD',
        });
        return;
      }
      res.status(409).json({ error: 'An account with this email already exists.', code: 'EMAIL_EXISTS' });
      return;
    }

    const passwordHash = hashPassword(password);
    const user = db.createUser(email, displayName, passwordHash);

    const token = signAccessToken(user);
    setSessionCookie(req, res, token);
    res.status(201).json({ token, user });
  });

  router.post('/login', async (req, res) => {
    if (!checkRateLimit(req.ip ?? 'unknown')) {
      res.status(429).json({ error: 'Too many authentication attempts. Please try again later.' });
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (!EMAIL_REGEX.test(email) || !password) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const userRow = db.findUserByEmail(email);
    if (!userRow) {
      res.status(401).json({ error: 'Invalid email or password.', code: 'ACCOUNT_NOT_FOUND' });
      return;
    }
    if (userRow.password_hash.startsWith('oauth-only:')) {
      res.status(401).json({ error: 'Invalid email or password.', code: 'OAUTH_NO_PASSWORD' });
      return;
    }
    const valid = verifyPassword(password, userRow.password_hash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password.', code: 'INVALID_PASSWORD' });
      return;
    }

    const user = {
      id: userRow.id,
      email: userRow.email,
      displayName: userRow.display_name,
      createdAt: userRow.created_at,
    };
    const token = signAccessToken(user);
    setSessionCookie(req, res, token);
    res.json({ token, user });
  });

  router.post('/firebase-session', async (req, res) => {
    if (!checkRateLimit(req.ip ?? 'unknown')) {
      res.status(429).json({ error: 'Too many authentication attempts. Please try again later.' });
      return;
    }

    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken) {
      res.status(400).json({ error: 'Firebase idToken is required.' });
      return;
    }

    try {
      const claims = await verifyFirebaseIdToken(idToken);
      const existing = db.findUserByEmail(claims.email);
      const user = existing
        ? {
            id: existing.id,
            email: existing.email,
            displayName: existing.display_name,
            createdAt: existing.created_at,
          }
        : db.createUser(
            claims.email,
            claims.name.length >= 2 ? claims.name : 'Trader',
            `oauth-only:${crypto.randomBytes(24).toString('hex')}`
          );

      const token = signAccessToken(user);
      setSessionCookie(req, res, token);
      res.json({ token, user });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Firebase token verification failed.';
      res.status(401).json({ error: message, code: 'INVALID_FIREBASE_TOKEN' });
    }
  });

  router.post('/terminal-password', requireAuth, (req: AuthenticatedRequest, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }

    const updated = db.updateUserPassword(req.user!.id, hashPassword(password));
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/session', async (req, res) => {
    const authHeader = req.headers.authorization;
    const bearer =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : '';
    const cookieToken = readCookieToken(req);
    const candidateToken = bearer || cookieToken;

    if (!candidateToken) {
      res.json({ authenticated: false, token: null, user: null });
      return;
    }

    const claims = verifyAccessToken(candidateToken);
    if (!claims) {
      if (cookieToken) clearSessionCookie(req, res);
      res.json({ authenticated: false, token: null, user: null });
      return;
    }

    const user = db.findUserById(claims.sub);

    if (!user) {
      if (cookieToken) clearSessionCookie(req, res);
      res.json({ authenticated: false, token: null, user: null });
      return;
    }

    const refreshedToken = signAccessToken(user);
    setSessionCookie(req, res, refreshedToken);
    res.json({ authenticated: true, token: refreshedToken, user });
  });

  router.post('/logout', (req, res) => {
    if (!isTrustedCookiePostOrigin(req)) {
      res.status(403).json({ error: 'Invalid logout request origin.' });
      return;
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
