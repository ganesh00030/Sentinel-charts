import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import http from 'node:http';
import { AppDatabase } from '../db/database.ts';
import { createAuthRouter } from '../routes/authRoutes.ts';
import { verifyFirebaseIdToken } from '../auth/firebaseTokenVerifier.ts';
import {
  initAuthSigningSecret,
  signAccessToken,
  verifyAccessToken,
} from '../auth/authService.ts';
import { createUserRouter } from '../routes/userRoutes.ts';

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

test('POST /api/auth/login returns uniform INVALID_CREDENTIALS without account enumeration, and /api/auth/terminal-password unlocks Android login with recent-login & currentPassword guards', async () => {
  await withAuthServer(async (baseUrl, db) => {
    // 1. Unknown email returns generic 401 + INVALID_CREDENTIALS
    const unknownRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ganesh00030@gmail.com',
        password: 'SomePassword123!',
      }),
    });
    assert.equal(unknownRes.status, 401);
    const unknownData = (await unknownRes.json()) as { error: string; code: string };
    assert.equal(unknownData.error, 'Invalid email or password.');
    assert.equal(unknownData.code, 'INVALID_CREDENTIALS');

    // 2. Simulate Google-bridged account (oauth-only hash)
    const oauthUser = db.createUser('ganesh00030@gmail.com', 'Ganesh', 'oauth-only:google-sub');
    const oauthUserId = oauthUser.id;

    const oauthLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ganesh00030@gmail.com',
        password: 'SomePassword123!',
      }),
    });
    assert.equal(oauthLoginRes.status, 401);
    const oauthLoginData = (await oauthLoginRes.json()) as { error: string; code: string };
    assert.equal(oauthLoginData.error, 'Invalid email or password.');
    assert.equal(oauthLoginData.code, 'INVALID_CREDENTIALS');

    // 3a. Stale OAuth session cannot set a terminal password
    const staleSia = Math.floor(Date.now() / 1000) - 20 * 60;
    const staleToken = signAccessToken(
      { id: oauthUserId, email: 'ganesh00030@gmail.com' },
      'full',
      staleSia
    );
    const staleSetPwRes = await fetch(`${baseUrl}/api/auth/terminal-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${staleToken}`,
      },
      body: JSON.stringify({ password: 'AndroidTerminalPass99!' }),
    });
    assert.equal(staleSetPwRes.status, 403);
    const staleSetPwData = (await staleSetPwRes.json()) as { code: string };
    assert.equal(staleSetPwData.code, 'RECENT_LOGIN_REQUIRED');

    // 3b. Fresh OAuth session can set Terminal Password via POST /api/auth/terminal-password
    const bridgeToken = signAccessToken({ id: oauthUserId, email: 'ganesh00030@gmail.com' });
    const setPwRes = await fetch(`${baseUrl}/api/auth/terminal-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bridgeToken}`,
      },
      body: JSON.stringify({ password: 'AndroidTerminalPass99!' }),
    });
    assert.equal(setPwRes.status, 200);
    const setPwData = (await setPwRes.json()) as { token: string };

    // 3c. Changing an existing password requires currentPassword
    const noCurrentRes = await fetch(`${baseUrl}/api/auth/terminal-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${setPwData.token}`,
      },
      body: JSON.stringify({ password: 'AnotherPassword123!' }),
    });
    assert.equal(noCurrentRes.status, 403);
    const noCurrentData = (await noCurrentRes.json()) as { code: string };
    assert.equal(noCurrentData.code, 'CURRENT_PASSWORD_REQUIRED');

    // 4. Wrong password also returns generic INVALID_CREDENTIALS
    const wrongPwRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ganesh00030@gmail.com',
        password: 'WrongPassword123!',
      }),
    });
    assert.equal(wrongPwRes.status, 401);
    const wrongPwData = (await wrongPwRes.json()) as { error: string; code: string };
    assert.equal(wrongPwData.code, 'INVALID_CREDENTIALS');

    // 5. Correct Terminal Password succeeds on Android login
    const okLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ganesh00030@gmail.com',
        password: 'AndroidTerminalPass99!',
      }),
    });
    assert.equal(okLoginRes.status, 200);
    const okLoginData = (await okLoginRes.json()) as { token: string; user: { id: string; email: string } };
    assert.equal(okLoginData.user.id, oauthUserId);
    assert.equal(okLoginData.user.email, 'ganesh00030@gmail.com');
  });
});

test('verifyFirebaseIdToken validates RS256 signature and claims', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const projectId = 'test-firebase-project';
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'test-kid-1', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: 'firebase-uid-123',
      iat: nowSec - 10,
      auth_time: nowSec - 10,
      exp: nowSec + 3600,
      email: 'Ganesh00030@gmail.com',
      email_verified: true,
      name: 'Ganesh Trader',
    })
  ).toString('base64url');

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  signer.end();
  const signature = signer.sign(privateKey).toString('base64url');
  const idToken = `${header}.${payload}.${signature}`;

  const claims = await verifyFirebaseIdToken(idToken, {
    projectId,
    certsOverride: { 'test-kid-1': publicKey },
  });

  assert.equal(claims.uid, 'firebase-uid-123');
  assert.equal(claims.email, 'ganesh00030@gmail.com');
  assert.equal(claims.emailVerified, true);
  assert.equal(claims.name, 'Ganesh Trader');
  assert.equal(claims.signInProvider, '');
});

test('POST /api/auth/firebase-session pins account to the first Firebase uid and rejects a different uid for the same email', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const projectId = 'test-pin-project';
  const signToken = (uid: string) => {
    const nowSec = Math.floor(Date.now() / 1000);
    const header = Buffer.from(
      JSON.stringify({ alg: 'RS256', kid: 'pin-kid-1', typ: 'JWT' })
    ).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        iss: `https://securetoken.google.com/${projectId}`,
        aud: projectId,
        sub: uid,
        iat: nowSec - 5,
        auth_time: nowSec - 5,
        exp: nowSec + 3600,
        email: 'owner@sentinel.test',
        email_verified: true,
        name: 'Owner',
      })
    ).toString('base64url');
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${header}.${payload}`);
    signer.end();
    return `${header}.${payload}.${signer.sign(privateKey).toString('base64url')}`;
  };

  const db = new AppDatabase(':memory:');
  const app = express();
  app.use(express.json());
  app.use(
    '/api/auth',
    createAuthRouter(db, {
      firebaseVerifyOptions: {
        projectId,
        certsOverride: { 'pin-kid-1': publicKey },
      },
    })
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const firstRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: signToken('firebase-uid-original') }),
    });
    assert.equal(firstRes.status, 200);
    const firstData = (await firstRes.json()) as { user: { id: string } };
    assert.equal(db.getAppSetting(`auth_firebase_uid_v1:${firstData.user.id}`), 'firebase-uid-original');

    const sameRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: signToken('firebase-uid-original') }),
    });
    assert.equal(sameRes.status, 200);

    const hijackRes = await fetch(`${baseUrl}/api/auth/firebase-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: signToken('firebase-uid-reassigned') }),
    });
    assert.equal(hijackRes.status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    db.close();
  }
});

test('POST /api/user/layouts saves full UI layout JSON and broadcasts workspace_ui_updated to user room', async () => {
  const db = new AppDatabase(':memory:');
  const createdUser = db.createUser('ganesh00030@gmail.com', 'Ganesh', 'hash');
  const userId = createdUser.id;

  const broadcasts: Array<{ userId: string; message: unknown }> = [];
  const mockWsHub = {
    sendToUser(targetUserId: string, message: unknown) {
      broadcasts.push({ userId: targetUserId, message });
    },
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/user',
    createUserRouter(
      db,
      undefined as unknown as Parameters<typeof createUserRouter>[1],
      undefined,
      undefined,
      mockWsHub as unknown as Parameters<typeof createUserRouter>[4]
    )
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const token = signAccessToken({ id: userId, email: 'ganesh00030@gmail.com' });
    const configJson = JSON.stringify({
      version: 2,
      activeSymbol: 'ETHUSDT',
      activeTimeframe: '15',
      layoutMode: '2v',
    });

    const res = await fetch(`${baseUrl}/api/user/layouts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        id: 'live-ui-sync',
        name: 'Live Workspace Sync',
        layoutType: '1x2',
        configJson,
        sourceClientId: 'client-desktop-1',
        updatedAtMs: 1733290000000,
      }),
    });
    assert.equal(res.status, 201);
    assert.equal(broadcasts.length, 1);
    assert.equal(broadcasts[0].userId, userId);
    const msg = broadcasts[0].message as {
      type: string;
      layoutType: string;
      configJson: string;
      sourceClientId: string;
      updatedAtMs: number;
    };
    assert.equal(msg.type, 'workspace_ui_updated');
    assert.equal(msg.layoutType, '1x2');
    assert.equal(msg.configJson, configJson);
    assert.equal(msg.sourceClientId, 'client-desktop-1');
    assert.equal(msg.updatedAtMs, 1733290000000);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    db.close();
  }
});

test('Google OAuth Handoff endpoints complete passwordless Gmail login for Android APK and consume tokens once', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const projectId = 'test-firebase-project';

  const db = new AppDatabase(':memory:');
  const app = express();
  app.use(express.json());
  app.use(
    '/api/auth',
    createAuthRouter(db, {
      firebaseVerifyOptions: {
        projectId,
        certsOverride: { 'handoff-kid-1': publicKey },
      },
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. Android APK starts a Google handoff session
    const startRes = await fetch(`${baseUrl}/api/auth/google-handoff/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(startRes.status, 201);
    const { handoffId, pollSecret, expiresAt } = (await startRes.json()) as {
      handoffId: string;
      pollSecret: string;
      expiresAt: number;
    };
    assert.match(handoffId, /^[a-f0-9]{32}$/);
    assert.match(pollSecret, /^[a-f0-9]{64}$/);
    assert.ok(expiresAt > Date.now());

    // 2. Poll without or with wrong secret returns expired
    const pollNoSecretRes = await fetch(
      `${baseUrl}/api/auth/google-handoff/poll?id=${encodeURIComponent(handoffId)}`
    );
    assert.equal(pollNoSecretRes.status, 200);
    assert.equal(((await pollNoSecretRes.json()) as { status: string }).status, 'expired');

    // 2b. Poll with valid secret before completion returns pending
    const pollPendingRes = await fetch(
      `${baseUrl}/api/auth/google-handoff/poll?id=${encodeURIComponent(handoffId)}`,
      { headers: { 'X-Handoff-Secret': pollSecret } }
    );
    assert.equal(pollPendingRes.status, 200);
    const pollPendingData = (await pollPendingRes.json()) as { status: string };
    assert.equal(pollPendingData.status, 'pending');

    // 3. /google-handoff/pending no longer leaks active handoffIds
    const pendingRes = await fetch(`${baseUrl}/api/auth/google-handoff/pending`);
    assert.equal(pendingRes.status, 200);
    const pendingData = (await pendingRes.json()) as { handoffId: string | null };
    assert.equal(pendingData.handoffId, null);

    // 4. Browser completes Google Sign-In with a verified RS256 Firebase ID token
    const nowSec = Math.floor(Date.now() / 1000);
    const header = Buffer.from(
      JSON.stringify({ alg: 'RS256', kid: 'handoff-kid-1', typ: 'JWT' })
    ).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({
        iss: `https://securetoken.google.com/${projectId}`,
        aud: projectId,
        sub: 'firebase-ganesh-uid',
        iat: nowSec - 5,
        auth_time: nowSec - 5,
        exp: nowSec + 3600,
        email: 'ganesh00030@gmail.com',
        email_verified: true,
        name: 'Ganesh',
      })
    ).toString('base64url');
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${header}.${payload}`);
    signer.end();
    const signature = signer.sign(privateKey).toString('base64url');
    const firebaseIdToken = `${header}.${payload}.${signature}`;

    const completeRes = await fetch(`${baseUrl}/api/auth/google-handoff/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        handoffId,
        firebaseIdToken,
        googleIdToken: 'google-oauth-id-token-sample',
        googleAccessToken: 'google-oauth-access-token-sample',
      }),
    });
    assert.equal(completeRes.status, 200);
    const completeData = (await completeRes.json()) as {
      ok: boolean;
      user: { id: string; email: string; displayName: string };
    };
    assert.equal(completeData.ok, true);
    assert.equal(completeData.user.email, 'ganesh00030@gmail.com');

    // 5. Poll with wrong secret cannot steal the completed session
    const pollStealRes = await fetch(
      `${baseUrl}/api/auth/google-handoff/poll?id=${encodeURIComponent(handoffId)}`,
      { headers: { 'X-Handoff-Secret': '0'.repeat(64) } }
    );
    assert.equal(pollStealRes.status, 200);
    assert.equal(((await pollStealRes.json()) as { status: string }).status, 'expired');

    // 5b. Android APK poll with matching secret receives completed session token + Google credentials
    const pollDoneRes = await fetch(
      `${baseUrl}/api/auth/google-handoff/poll?id=${encodeURIComponent(handoffId)}`,
      { headers: { 'X-Handoff-Secret': pollSecret } }
    );
    assert.equal(pollDoneRes.status, 200);
    const pollDoneData = (await pollDoneRes.json()) as {
      status: string;
      token: string;
      user: { email: string };
      googleIdToken: string | null;
      googleAccessToken: string | null;
    };
    assert.equal(pollDoneData.status, 'completed');
    assert.ok(pollDoneData.token);
    assert.equal(pollDoneData.user.email, 'ganesh00030@gmail.com');
    assert.equal(pollDoneData.googleIdToken, 'google-oauth-id-token-sample');
    assert.equal(pollDoneData.googleAccessToken, 'google-oauth-access-token-sample');

    // 6. Second poll for the same handoffId returns expired (single-use consumption)
    const pollAgainRes = await fetch(
      `${baseUrl}/api/auth/google-handoff/poll?id=${encodeURIComponent(handoffId)}`,
      { headers: { 'X-Handoff-Secret': pollSecret } }
    );
    assert.equal(pollAgainRes.status, 200);
    const pollAgainData = (await pollAgainRes.json()) as { status: string };
    assert.equal(pollAgainData.status, 'expired');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    db.close();
  }
});

test('initAuthSigningSecret persists fallback JWT signing secret in SQLite app_settings when JWT_SECRET is unset', () => {
  const prevJwtSecret = process.env.JWT_SECRET;
  delete process.env.JWT_SECRET;
  const db = new AppDatabase(':memory:');

  try {
    initAuthSigningSecret(db);
    const savedSecret = db.getAppSetting('auth_jwt_fallback_secret_v1');
    assert.ok(savedSecret && savedSecret.length >= 32);

    const token = signAccessToken({ id: 'user-bg-poll', email: 'bg@sentinel.test' });
    const verified = verifyAccessToken(token);
    assert.ok(verified);
    assert.equal(verified.sub, 'user-bg-poll');
    assert.equal(verified.email, 'bg@sentinel.test');
    assert.equal(verified.tv, 0);
    assert.equal(verified.scope, 'full');
    assert.equal(typeof verified.sia, 'number');
    assert.ok(verified.sia > 0);
  } finally {
    db.close();
    if (prevJwtSecret !== undefined) {
      process.env.JWT_SECRET = prevJwtSecret;
    }
  }
});

test('GET /api/auth/google-handoff/poll rejects query-string secret without X-Handoff-Secret header', async () => {
  const db = new AppDatabase(':memory:');
  const app = express();
  app.use(express.json());
  app.use('/api/auth', createAuthRouter(db));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const startRes = await fetch(`${baseUrl}/api/auth/google-handoff/start`, { method: 'POST' });
    assert.equal(startRes.status, 201);
    const { handoffId, pollSecret } = (await startRes.json()) as {
      handoffId: string;
      pollSecret: string;
    };

    const queryOnlyRes = await fetch(
      `${baseUrl}/api/auth/google-handoff/poll?id=${encodeURIComponent(handoffId)}&secret=${encodeURIComponent(pollSecret)}`
    );
    assert.equal(queryOnlyRes.status, 200);
    assert.equal(((await queryOnlyRes.json()) as { status: string }).status, 'expired');

    const headerRes = await fetch(
      `${baseUrl}/api/auth/google-handoff/poll?id=${encodeURIComponent(handoffId)}`,
      { headers: { 'X-Handoff-Secret': pollSecret } }
    );
    assert.equal(headerRes.status, 200);
    assert.equal(((await headerRes.json()) as { status: string }).status, 'pending');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    db.close();
  }
});

test('SSE /api/market/stream?requireAuth=1 rejects revoked JWT after tokenVersion bump', async () => {
  const { createMarketRouter } = await import('../routes/marketRoutes.ts');
  const { BybitWsHub } = await import('../bybit/wsHub.ts');
  const db = new AppDatabase(':memory:');
  const user = db.createUser('sse-revoke@sentinel.test', 'SSE Trader', 'hash');
  const oldToken = signAccessToken(user);
  const wsHub = new BybitWsHub();

  const app = express();
  app.use(
    '/api/market',
    createMarketRouter(undefined as unknown as Parameters<typeof createMarketRouter>[0], wsHub, db)
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    db.bumpUserTokenVersion(user.id);
    const revokedRes = await fetch(
      `${baseUrl}/api/market/stream?clientId=client_revoke_test_1&requireAuth=1`,
      { headers: { Authorization: `Bearer ${oldToken}` } }
    );
    assert.equal(revokedRes.status, 401);
  } finally {
    wsHub.close();
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    db.close();
  }
});

test('BybitWsHub enforces Origin allowlist, tokenVersion revocation, and maxPayload limit', async () => {
  const { default: WebSocket } = await import('ws');
  const { BybitWsHub } = await import('../bybit/wsHub.ts');
  const db = new AppDatabase(':memory:');
  const user = db.createUser('ws-revoke@sentinel.test', 'WS Trader', 'hash');
  const oldToken = signAccessToken(user);
  db.bumpUserTokenVersion(user.id);
  const freshUser = db.findUserById(user.id)!;
  const freshToken = signAccessToken(freshUser);

  const wsHub = new BybitWsHub();
  wsHub.setAllowedOrigins(['https://allowed.example']);
  wsHub.setUserValidator((userId, tokenVersion) => {
    const row = db.findUserById(userId);
    if (!row) return false;
    return tokenVersion === undefined || (row.tokenVersion ?? 0) === tokenVersion;
  });

  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const wsUrl = `ws://127.0.0.1:${addr.port}/ws`;
  wsHub.attach(server);

  const waitForOpen = (ws: InstanceType<typeof WebSocket>) =>
    new Promise<void>((resolve, reject) => {
      ws.once('open', () => resolve());
      ws.once('error', (err) => reject(err));
    });

  try {
    // 1. Disallowed Origin rejected with HTTP 403
    const badOriginStatus = await new Promise<number>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { Origin: 'https://evil.example' } });
      ws.once('unexpected-response', (_req, res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      ws.once('open', () => {
        ws.close();
        reject(new Error('Expected 403 for disallowed origin'));
      });
      ws.once('error', () => {});
    });
    assert.equal(badOriginStatus, 403);

    // 2. Absent Origin allowed (native/non-browser), revoked token rejected, fresh token accepted
    const ws = new WebSocket(wsUrl);
    await waitForOpen(ws);
    const messages: Array<{ type?: string; message?: string }> = [];
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()) as { type?: string; message?: string });
    });

    ws.send(JSON.stringify({ op: 'auth', token: oldToken }));
    await new Promise((r) => setTimeout(r, 80));
    assert.ok(
      messages.some((m) => m.type === 'error' && m.message === 'Invalid WebSocket auth token'),
      'expected revoked JWT to be rejected'
    );
    assert.equal(
      wsHub.sendToUser(user.id, { type: 'pong', ts: 1 }),
      0,
      'revoked socket must not be registered in userClients'
    );

    ws.send(JSON.stringify({ op: 'auth', token: freshToken }));
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(
      wsHub.sendToUser(user.id, { type: 'pong', ts: 2 }),
      1,
      'valid current tokenVersion socket must receive user messages'
    );

    // 3. Oversized payload (>256 KiB) closes socket cleanly
    const closeCode = await new Promise<number>((resolve) => {
      ws.once('close', (code) => resolve(code));
      ws.send('x'.repeat(300 * 1024));
    });
    assert.equal(closeCode, 1009);
  } finally {
    wsHub.close();
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    db.close();
  }
});
