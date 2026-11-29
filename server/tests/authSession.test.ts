import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { AppDatabase } from '../db/database.ts';
import { createAuthRouter } from '../routes/authRoutes.ts';

async function withAuthServer(
  run: (baseUrl: string, db: AppDatabase) => Promise<void>
): Promise<void> {
  const db = new AppDatabase(':memory:');
  const app = express();
  app.use(express.json());
  app.use('/api/auth', createAuthRouter(db));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    await run(baseUrl, db);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
    db.close();
  }
}

test('Auth session persistence sets HttpOnly cookie on login and restores via Bearer or Cookie', async () => {
  await withAuthServer(async (baseUrl) => {
    const registerRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'trader@sentinel.test',
        password: 'StrongPassword123!',
        displayName: 'Sentinel Trader',
      }),
    });
    assert.equal(registerRes.status, 201);
    const registerCookie = registerRes.headers.get('set-cookie') ?? '';
    assert.match(registerCookie, /sentinel_session=/);
    assert.match(registerCookie, /HttpOnly/i);
    assert.match(registerCookie, /Path=\/api\/auth/i);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'trader@sentinel.test',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = (await loginRes.json()) as { token: string; user: { id: string; email: string } };
    assert.ok(loginData.token);
    assert.equal(loginData.user.email, 'trader@sentinel.test');

    const cookieHeader = (loginRes.headers.get('set-cookie') ?? '').split(';')[0];
    assert.ok(cookieHeader.startsWith('sentinel_session='));

    // 1. Restore session via Bearer token (Android APK path)
    const bearerSessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Authorization: `Bearer ${loginData.token}` },
    });
    assert.equal(bearerSessionRes.status, 200);
    const bearerData = (await bearerSessionRes.json()) as {
      authenticated: boolean;
      token: string | null;
      user: { email: string } | null;
    };
    assert.equal(bearerData.authenticated, true);
    assert.ok(bearerData.token);
    assert.equal(bearerData.user?.email, 'trader@sentinel.test');

    // 2. Restore session via HttpOnly cookie (Web reload path)
    const cookieSessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(cookieSessionRes.status, 200);
    const cookieData = (await cookieSessionRes.json()) as {
      authenticated: boolean;
      token: string | null;
      user: { email: string } | null;
    };
    assert.equal(cookieData.authenticated, true);
    assert.ok(cookieData.token);
    assert.equal(cookieData.user?.email, 'trader@sentinel.test');

    // 3. Invalid or missing session returns authenticated: false and clears bad cookie
    const invalidSessionRes = await fetch(`${baseUrl}/api/auth/session`, {
      headers: { Cookie: 'sentinel_session=invalid.jwt.token' },
    });
    assert.equal(invalidSessionRes.status, 200);
    const invalidData = (await invalidSessionRes.json()) as {
      authenticated: boolean;
      token: string | null;
      user: null;
    };
    assert.equal(invalidData.authenticated, false);
    assert.equal(invalidData.token, null);
    assert.equal(invalidData.user, null);
    assert.match(invalidSessionRes.headers.get('set-cookie') ?? '', /Max-Age=0/);
  });
});

test('POST /api/auth/logout enforces CSRF origin/header guard and clears session cookie', async () => {
  await withAuthServer(async (baseUrl) => {
    const blockedRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Origin: 'https://evil.example.com' },
    });
    assert.equal(blockedRes.status, 403);

    const allowedRes = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { 'X-Requested-With': 'SentinelChart' },
    });
    assert.equal(allowedRes.status, 200);
    const body = (await allowedRes.json()) as { ok: boolean };
    assert.equal(body.ok, true);
    assert.match(allowedRes.headers.get('set-cookie') ?? '', /sentinel_session=;\s*HttpOnly/i);
    assert.match(allowedRes.headers.get('set-cookie') ?? '', /Max-Age=0/);
  });
});
