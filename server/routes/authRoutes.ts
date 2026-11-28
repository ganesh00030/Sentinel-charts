import { Router } from 'express';
import type { AppDatabase } from '../db/database.ts';
import type { GistSyncService } from '../db/gistSync.ts';
import {
  createAuthMiddleware,
  hashPassword,
  signAccessToken,
  verifyPassword,
  type AuthenticatedRequest,
} from '../auth/authService.ts';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUTH_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 30;

export function createAuthRouter(db: AppDatabase, gistSync?: GistSyncService): Router {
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

    // Pull latest remote accounts first so registrations across devices/containers never collide or overwrite
    if (gistSync?.isConfigured()) {
      await gistSync.hydrateIfStale(0);
    }

    const existing = db.findUserByEmail(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const passwordHash = hashPassword(password);
    const user = db.createUser(email, displayName, passwordHash);

    // Durably push the newly created account to GitHub Gist before returning 201
    // so logging in from another device immediately succeeds.
    if (gistSync?.isConfigured()) {
      await gistSync.pushSnapshotNow();
    }

    const token = signAccessToken(user);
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

    let userRow = db.findUserByEmail(email);
    let valid = Boolean(userRow && verifyPassword(password, userRow.password_hash));

    // If not found locally (or stale hash on another container), re-hydrate from GitHub Gist and re-check.
    // Unknown emails trigger an immediate sync so a brand-new cross-device registration works right away.
    if (!valid && gistSync?.isConfigured()) {
      const synced = await gistSync.hydrateIfStale(userRow ? 3000 : 0);
      if (synced.ok) {
        userRow = db.findUserByEmail(email);
        valid = Boolean(userRow && verifyPassword(password, userRow.password_hash));
      }
    }

    if (!userRow || !valid) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const user = {
      id: userRow.id,
      email: userRow.email,
      displayName: userRow.display_name,
      createdAt: userRow.created_at,
    };
    const token = signAccessToken(user);
    res.json({ token, user });
  });

  router.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: req.user });
  });

  return router;
}
