import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import type { AppDatabase } from '../db/database.ts';
import {
  createAuthMiddleware,
  dummyPasswordWork,
  hashPassword,
  isLegacyPasswordHash,
  signAccessToken,
  verifyAccessToken,
  verifyPassword,
  type AuthenticatedRequest,
} from '../auth/authService.ts';
import { verifyFirebaseIdToken } from '../auth/firebaseTokenVerifier.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 30;
const EMAIL_FAIL_MAX = 8;
const RECENT_LOGIN_WINDOW_SEC = 15 * 60;
const UNVERIFIED_PW_PREFIX = 'auth_unverified_pw_v1:';
const SESSION_COOKIE_NAME = 'sentinel_session';
const SESSION_COOKIE_MAX_AGE_SEC = 30 * 24 * 60 * 60;

const registrationOpen = (): boolean =>
  process.env.ALLOW_REGISTRATION?.trim().toLowerCase() !== 'false';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== 32 || bufB.length !== 32) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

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
  const host = req.get('host');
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

const GOOGLE_HANDOFF_TTL_MS = 10 * 60 * 1000;

interface GoogleHandoffSession {
  handoffId: string;
  secretHash: string;
  status: 'pending' | 'completed';
  createdAt: number;
  expiresAt: number;
  token?: string;
  user?: {
    id: string;
    email: string;
    displayName: string;
    createdAt: string;
  };
  googleIdToken?: string | null;
  googleAccessToken?: string | null;
}

export interface AuthRouterOptions {
  firebaseVerifyOptions?: Parameters<typeof verifyFirebaseIdToken>[1];
}

export function createAuthRouter(db: AppDatabase, options?: AuthRouterOptions): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  const attemptsByIp = new Map<string, { count: number; resetAt: number }>();
  const failedLoginsByEmail = new Map<string, { count: number; resetAt: number }>();
  const googleHandoffs = new Map<string, GoogleHandoffSession>();

  const isEmailThrottled = (email: string): boolean => {
    const now = Date.now();
    const entry = failedLoginsByEmail.get(email);
    if (!entry || now >= entry.resetAt) return false;
    return entry.count >= EMAIL_FAIL_MAX;
  };

  const recordEmailFailure = (email: string): void => {
    const now = Date.now();
    const entry = failedLoginsByEmail.get(email);
    if (!entry || now >= entry.resetAt) {
      failedLoginsByEmail.set(email, { count: 1, resetAt: now + AUTH_WINDOW_MS });
      if (failedLoginsByEmail.size > 5000) {
        for (const [k, v] of failedLoginsByEmail) {
          if (now >= v.resetAt) failedLoginsByEmail.delete(k);
        }
      }
      return;
    }
    entry.count += 1;
  };

  const pruneGoogleHandoffs = (now = Date.now()): void => {
    for (const [id, entry] of googleHandoffs) {
      if (now >= entry.expiresAt) {
        googleHandoffs.delete(id);
      }
    }
  };

  // Pin each account to the Firebase uid that first claimed it, so a recycled/changed email
  // (e.g. a reassigned Workspace address) can never inherit someone else's account.
  const uidPinKey = (userId: string): string => `auth_firebase_uid_v1:${userId}`;
  const uidPinningEnabled = (): boolean =>
    process.env.FIREBASE_UID_PINNING?.trim().toLowerCase() !== 'false';

  const resolveOrCreateFirebaseUser = (claims: { email: string; name: string; uid?: string }) => {
    const existing = db.findUserByEmail(claims.email);
    if (existing) {
      if (claims.uid && uidPinningEnabled()) {
        const pinned = db.getAppSetting(uidPinKey(existing.id));
        if (pinned && pinned !== claims.uid) {
          throw new Error('Firebase identity does not match this account.');
        }
        if (!pinned) {
          db.setAppSetting(uidPinKey(existing.id), claims.uid);
        }
      }
      let tokenVersion = Number(existing.token_version ?? 0) || 0;
      const flagKey = `${UNVERIFIED_PW_PREFIX}${existing.id}`;
      // Defend against pre-hijack: if an unverified password account is later claimed via
      // verified Google Sign-In, clear the password and revoke prior sessions.
      if (!existing.password_hash.startsWith('oauth-only:') && db.getAppSetting(flagKey) === '1') {
        db.updateUserPassword(
          existing.id,
          `oauth-only:${crypto.randomBytes(24).toString('hex')}`,
          true
        );
        db.setAppSetting(flagKey, '0');
        const refreshed = db.findUserById(existing.id);
        tokenVersion = Number(refreshed?.tokenVersion ?? tokenVersion + 1) || tokenVersion + 1;
        console.warn('[auth] cleared unverified password on Google claim', { userId: existing.id });
      }
      return {
        id: existing.id,
        email: existing.email,
        displayName: existing.display_name,
        createdAt: existing.created_at,
        tokenVersion,
      };
    }

    if (!registrationOpen()) {
      const err = new Error('New account registration is closed.');
      (err as Error & { statusCode?: number; code?: string }).statusCode = 403;
      (err as Error & { statusCode?: number; code?: string }).code = 'REGISTRATION_CLOSED';
      throw err;
    }

    const created = db.createUser(
      claims.email,
      claims.name.length >= 2 ? claims.name : 'Trader',
      `oauth-only:${crypto.randomBytes(24).toString('hex')}`
    );
    if (claims.uid && uidPinningEnabled()) {
      db.setAppSetting(uidPinKey(created.id), claims.uid);
    }
    return created;
  };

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

    if (!registrationOpen()) {
      res.status(403).json({ error: 'New account registration is closed.', code: 'REGISTRATION_CLOSED' });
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
            'This email is connected via Google Sign-In. Tap Continue with Google to sign in directly.',
          code: 'OAUTH_NO_PASSWORD',
        });
        return;
      }
      res.status(409).json({ error: 'An account with this email already exists.', code: 'EMAIL_EXISTS' });
      return;
    }

    const passwordHash = await hashPassword(password);
    let user;
    try {
      user = db.createUser(email, displayName, passwordHash);
    } catch {
      res.status(409).json({ error: 'An account with this email already exists.', code: 'EMAIL_EXISTS' });
      return;
    }
    db.setAppSetting(`${UNVERIFIED_PW_PREFIX}${user.id}`, '1');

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

    if (!EMAIL_REGEX.test(email) || !password || password.length > 128) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    if (isEmailThrottled(email)) {
      res.status(429).json({
        error: 'Too many failed sign-in attempts for this account. Please try again later.',
      });
      return;
    }

    const userRow = db.findUserByEmail(email);
    if (!userRow || userRow.password_hash.startsWith('oauth-only:')) {
      await dummyPasswordWork(password);
      recordEmailFailure(email);
      res.status(401).json({ error: 'Invalid email or password.', code: 'INVALID_CREDENTIALS' });
      return;
    }
    const valid = await verifyPassword(password, userRow.password_hash);
    if (!valid) {
      recordEmailFailure(email);
      res.status(401).json({ error: 'Invalid email or password.', code: 'INVALID_CREDENTIALS' });
      return;
    }

    failedLoginsByEmail.delete(email);

    if (isLegacyPasswordHash(userRow.password_hash)) {
      const upgradedHash = await hashPassword(password);
      db.updateUserPassword(userRow.id, upgradedHash, false);
    }

    const user = {
      id: userRow.id,
      email: userRow.email,
      displayName: userRow.display_name,
      createdAt: userRow.created_at,
      tokenVersion: Number(userRow.token_version ?? 0) || 0,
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
      const claims = await verifyFirebaseIdToken(idToken, options?.firebaseVerifyOptions);
      const user = resolveOrCreateFirebaseUser(claims);

      const token = signAccessToken(user);
      setSessionCookie(req, res, token);
      res.json({ token, user });
    } catch (err) {
      const coded = err as Error & { statusCode?: number; code?: string };
      if (coded.statusCode === 403 && coded.code === 'REGISTRATION_CLOSED') {
        res.status(403).json({ error: 'New account registration is closed.', code: 'REGISTRATION_CLOSED' });
        return;
      }
      console.warn('[auth] firebase-session verification failed:', err instanceof Error ? err.message : err);
      res.status(401).json({ error: 'Invalid Firebase sign-in token.', code: 'INVALID_FIREBASE_TOKEN' });
    }
  });

  router.post('/google-handoff/start', (req, res) => {
    if (!checkRateLimit(req.ip ?? 'unknown')) {
      res.status(429).json({ error: 'Too many authentication attempts. Please try again later.' });
      return;
    }

    const now = Date.now();
    pruneGoogleHandoffs(now);
    if (googleHandoffs.size >= 500) {
      const oldestKey = googleHandoffs.keys().next().value;
      if (oldestKey) googleHandoffs.delete(oldestKey);
    }

    const handoffId = crypto.randomBytes(16).toString('hex');
    const pollSecret = crypto.randomBytes(32).toString('hex');
    const expiresAt = now + GOOGLE_HANDOFF_TTL_MS;
    googleHandoffs.set(handoffId, {
      handoffId,
      secretHash: sha256Hex(pollSecret),
      status: 'pending',
      createdAt: now,
      expiresAt,
    });

    res.status(201).json({ handoffId, pollSecret, expiresAt });
  });

  // Intentionally inert: exposing unauthenticated pending handoff IDs allowed session hijacking.
  router.get('/google-handoff/pending', (_req, res) => {
    res.json({
      handoffId: null,
      createdAt: null,
      expiresAt: null,
    });
  });

  router.post('/google-handoff/complete', async (req, res) => {
    if (!checkRateLimit(req.ip ?? 'unknown')) {
      res.status(429).json({ error: 'Too many authentication attempts. Please try again later.' });
      return;
    }

    const now = Date.now();
    pruneGoogleHandoffs(now);

    const handoffId = typeof req.body?.handoffId === 'string' ? req.body.handoffId.trim() : '';
    const firebaseIdToken =
      typeof req.body?.firebaseIdToken === 'string' ? req.body.firebaseIdToken.trim() : '';
    const googleIdToken =
      typeof req.body?.googleIdToken === 'string' && req.body.googleIdToken.trim()
        ? req.body.googleIdToken.trim()
        : null;
    const googleAccessToken =
      typeof req.body?.googleAccessToken === 'string' && req.body.googleAccessToken.trim()
        ? req.body.googleAccessToken.trim()
        : null;

    if (!handoffId || !firebaseIdToken) {
      res.status(400).json({ error: 'handoffId and firebaseIdToken are required.' });
      return;
    }

    const entry = googleHandoffs.get(handoffId);
    if (!entry || entry.status !== 'pending') {
      res.status(404).json({ error: 'Google Sign-In session expired. Please try again.' });
      return;
    }

    try {
      const claims = await verifyFirebaseIdToken(firebaseIdToken, options?.firebaseVerifyOptions);
      const user = resolveOrCreateFirebaseUser(claims);
      const token = signAccessToken(user);

      entry.status = 'completed';
      entry.token = token;
      entry.user = user;
      entry.googleIdToken = googleIdToken;
      entry.googleAccessToken = googleAccessToken;
      entry.expiresAt = now + GOOGLE_HANDOFF_TTL_MS;

      setSessionCookie(req, res, token);
      res.json({ ok: true, user });
    } catch (err) {
      const coded = err as Error & { statusCode?: number; code?: string };
      if (coded.statusCode === 403 && coded.code === 'REGISTRATION_CLOSED') {
        res.status(403).json({ error: 'New account registration is closed.', code: 'REGISTRATION_CLOSED' });
        return;
      }
      console.warn('[auth] google-handoff verification failed:', err instanceof Error ? err.message : err);
      res.status(401).json({ error: 'Invalid Firebase sign-in token.', code: 'INVALID_FIREBASE_TOKEN' });
    }
  });

  router.get('/google-handoff/poll', (req, res) => {
    const now = Date.now();
    pruneGoogleHandoffs(now);

    const handoffId = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const headerSecret = req.headers['x-handoff-secret'];
    const rawSecret =
      typeof headerSecret === 'string'
        ? headerSecret.trim()
        : typeof req.query.secret === 'string'
          ? req.query.secret.trim()
          : '';
    if (!handoffId) {
      res.status(400).json({ status: 'expired', error: 'handoff id is required.' });
      return;
    }

    const entry = googleHandoffs.get(handoffId);
    if (!entry || !rawSecret || !timingSafeHexEqual(sha256Hex(rawSecret), entry.secretHash)) {
      res.json({ status: 'expired' });
      return;
    }

    if (entry.status === 'pending' || !entry.token || !entry.user) {
      res.json({ status: 'pending' });
      return;
    }

    // Consume once so tokens are never re-read
    googleHandoffs.delete(handoffId);
    setSessionCookie(req, res, entry.token);
    res.json({
      status: 'completed',
      token: entry.token,
      user: entry.user,
      googleIdToken: entry.googleIdToken ?? null,
      googleAccessToken: entry.googleAccessToken ?? null,
    });
  });

  router.post('/terminal-password', requireAuth, async (req: AuthenticatedRequest, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const currentPassword =
      typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }

    const userRow = db.findUserById(req.user!.id);
    const fullRow = userRow ? db.findUserByEmail(userRow.email) : null;
    if (!fullRow) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    const hasExistingPassword = !fullRow.password_hash.startsWith('oauth-only:');
    if (hasExistingPassword) {
      if (!currentPassword || !(await verifyPassword(currentPassword, fullRow.password_hash))) {
        res.status(403).json({
          error: 'Current password is required to change your terminal password.',
          code: 'CURRENT_PASSWORD_REQUIRED',
        });
        return;
      }
    } else {
      const nowSec = Math.floor(Date.now() / 1000);
      const sia = req.claims?.sia ?? 0;
      if (nowSec - sia > RECENT_LOGIN_WINDOW_SEC) {
        res.status(403).json({
          error: 'Please sign in again before setting a terminal password.',
          code: 'RECENT_LOGIN_REQUIRED',
        });
        return;
      }
    }

    const newHash = await hashPassword(password);
    const updated = db.updateUserPassword(req.user!.id, newHash, true);
    if (!updated) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }
    const freshUser = db.findUserById(req.user!.id);
    if (freshUser) {
      const freshToken = signAccessToken(freshUser);
      setSessionCookie(req, res, freshToken);
      res.json({ ok: true, token: freshToken, user: freshUser });
      return;
    }
    res.json({ ok: true });
  });

  router.post('/logout-all', requireAuth, (req: AuthenticatedRequest, res) => {
    db.bumpUserTokenVersion(req.user!.id);
    clearSessionCookie(req, res);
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

    if (!user || claims.tv !== (user.tokenVersion ?? 0)) {
      if (cookieToken) clearSessionCookie(req, res);
      res.json({ authenticated: false, token: null, user: null });
      return;
    }

    const refreshedToken = signAccessToken(user, claims.scope, claims.sia);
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
