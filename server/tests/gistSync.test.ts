import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import http from 'node:http';
import { AppDatabase } from '../db/database.ts';
import { extractGistId, GistSyncService, isValidGistId } from '../db/gistSync.ts';
import { createAuthRouter } from '../routes/authRoutes.ts';

function makeTempDb(): { db: AppDatabase; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-gist-test-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const db = new AppDatabase(dbPath);
  return {
    db,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('extractGistId / isValidGistId accepts hex IDs, quoted IDs, and gist.github.com URLs while blocking untrusted hosts/paths', () => {
  assert.equal(isValidGistId('a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6'), true);
  assert.equal(isValidGistId('"deadbeef1234"'), true);
  assert.equal(
    extractGistId('https://gist.github.com/myuser/a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6'),
    'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6'
  );
  assert.equal(isValidGistId('../evil/path'), false);
  assert.equal(isValidGistId('https://evil.example/user/a1b2c3d4e5f6a7b8c9d0'), false);
  assert.equal(isValidGistId('short'), false);
  assert.equal(isValidGistId(''), false);
});

test('AppDatabase exportSnapshot/importSnapshot preserves accounts and reconciles duplicate email UUIDs cleanly', () => {
  const first = makeTempDb();
  const second = makeTempDb();

  try {
    const user = first.db.createUser(
      'trader@example.com',
      'Trader One',
      '$2a$10$mockhashedpasswordvalue'
    );
    first.db.saveWatchlist(user.id, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
    first.db.createAlert(user.id, {
      symbol: 'BTCUSDT',
      timeframe: '15',
      conditionType: 'price_above',
      thresholdValue: 100000,
      channels: ['in_app', 'telegram'],
    });
    first.db.upsertPushConfig(user.id, {
      telegramChatId: '-1001234567890',
      fcmToken: 'fcm-token-123',
      telegramAutoTopics: true,
    });

    // Pre-seed a conflicting local user with the same email under a different UUID on second DB
    second.db.createUser('trader@example.com', 'Stale Local', '$2a$10$stalehash');

    const snapshot = first.db.exportSnapshot();
    const imported = second.db.importSnapshot(snapshot);
    assert.equal(imported.usersImported, 1);

    const restoredUser = second.db.findUserByEmail('trader@example.com');
    assert.ok(restoredUser);
    assert.equal(restoredUser.id, user.id);
    assert.equal(restoredUser.password_hash, '$2a$10$mockhashedpasswordvalue');

    const restoredWl = second.db.getWatchlist(user.id);
    assert.deepEqual(restoredWl.symbols, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);

    const restoredAlerts = second.db.listAlerts(user.id);
    assert.equal(restoredAlerts.length, 1);
    assert.equal(restoredAlerts[0].thresholdValue, 100000);

    const restoredNotif = second.db.getUserPushConfig(user.id);
    assert.equal(restoredNotif.telegramChatId, '-1001234567890');
    assert.equal(restoredNotif.telegramAutoTopics, true);
  } finally {
    first.cleanup();
    second.cleanup();
  }
});

test('GistSyncService hydrates from remote Gist and refuses to push if startup fetch fails', async () => {
  const src = makeTempDb();
  const target = makeTempDb();

  try {
    const user = src.db.createUser('persist@example.com', 'Persist User', '$2a$10$savedhash');
    const serialized = JSON.stringify(src.db.exportSnapshot());

    // 1. Outage safety guard: failed startup fetch MUST disable pushes
    let patchCalled = false;
    const failingService = new GistSyncService(target.db, {
      token: 'ghp_test_token',
      gistId: 'a1b2c3d4e5f6a7b8c9d0',
      fetchImpl: (async (_url, init) => {
        if (init?.method === 'PATCH') patchCalled = true;
        return new Response('Service Unavailable', { status: 503 });
      }) as typeof fetch,
    });

    const failedHydrate = await failingService.hydrateFromGist();
    assert.equal(failedHydrate.ok, false);
    assert.equal(failingService.getStatus().canPush, false);
    assert.ok(failingService.getStatus().lastError?.includes('503'));
    await failingService.flushNow();
    assert.equal(patchCalled, false);

    // 2. Successful hydration restores accounts and enables push
    let lastPushedBody = '';
    const workingService = new GistSyncService(target.db, {
      token: 'ghp_test_token',
      gistId: 'a1b2c3d4e5f6a7b8c9d0',
      debounceMs: 10,
      fetchImpl: (async (_url, init) => {
        if (init?.method === 'PATCH') {
          lastPushedBody = String(init.body ?? '');
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            files: {
              'sentinel-charts-state.json': { content: serialized },
            },
          }),
          { status: 200 }
        );
      }) as typeof fetch,
    });

    const okHydrate = await workingService.hydrateFromGist();
    assert.equal(okHydrate.ok, true);
    assert.equal(okHydrate.usersImported, 1);
    assert.equal(workingService.getStatus().canPush, true);
    assert.equal(target.db.findUserByEmail('persist@example.com')?.id, user.id);

    await workingService.flushNow();
    assert.ok(lastPushedBody.includes('persist@example.com'));
  } finally {
    src.cleanup();
    target.cleanup();
  }
});

test('Register on mobile instance immediately persists to Gist and PC instance logs in via on-demand Gist hydration', async () => {
  const mobileDb = makeTempDb();
  const pcDb = makeTempDb();

  // Simulated shared GitHub Gist storage
  let remoteContent = '{}';
  const sharedFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body ?? '{}')) as {
        files?: Record<string, { content?: string }>;
      };
      remoteContent = body.files?.['sentinel-charts-state.json']?.content ?? remoteContent;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        files: {
          'sentinel-charts-state.json': { content: remoteContent },
        },
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const mobileGist = new GistSyncService(mobileDb.db, {
    token: 'ghp_shared_token',
    gistId: 'a1b2c3d4e5f6a7b8c9d0',
    fetchImpl: sharedFetch,
  });
  const pcGist = new GistSyncService(pcDb.db, {
    token: 'ghp_shared_token',
    gistId: 'a1b2c3d4e5f6a7b8c9d0',
    fetchImpl: sharedFetch,
  });

  await mobileGist.hydrateFromGist();
  await pcGist.hydrateFromGist();

  const app = express();
  app.use(express.json());
  app.use('/mobile/auth', createAuthRouter(mobileDb.db, mobileGist));
  app.use('/pc/auth', createAuthRouter(pcDb.db, pcGist));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    // 1. User registers on Mobile
    const regRes = await fetch(`${baseUrl}/mobile/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'MobileUser@Example.com',
        password: 'StrongPassword123!',
        displayName: 'Ganesh',
      }),
    });
    assert.equal(regRes.status, 201);

    // 2. PC instance (whose SQLite has 0 users locally) logs in with the exact same credentials
    assert.equal(pcDb.db.countUsers(), 0);
    const loginRes = await fetch(`${baseUrl}/pc/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'mobileuser@example.com',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(loginRes.status, 200);
    const loginJson = (await loginRes.json()) as { token?: string; user?: { email: string } };
    assert.ok(loginJson.token);
    assert.equal(loginJson.user?.email, 'mobileuser@example.com');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    mobileDb.cleanup();
    pcDb.cleanup();
  }
});

test('Multiple accounts can save default workstation layouts & starter scripts without 403 collisions while custom IDs stay strictly isolated', () => {
  const { db, cleanup } = makeTempDb();
  try {
    const user1 = db.createUser('first@example.com', 'User One', '$2a$10$hash1');
    const user2 = db.createUser('second@example.com', 'User Two', '$2a$10$hash2');

    // Legacy shared 'default-workstation' ID saved by both users
    const saved1 = db.upsertLayout(user1.id, {
      id: 'default-workstation',
      name: 'SMC Sentinel Workstation',
      layoutType: '1x1',
      configJson: JSON.stringify({ owner: 'u1' }),
    });
    const saved2 = db.upsertLayout(user2.id, {
      id: 'default-workstation',
      name: 'SMC Sentinel Workstation',
      layoutType: '2x2',
      configJson: JSON.stringify({ owner: 'u2' }),
    });

    assert.notEqual(saved1.id, saved2.id);
    assert.equal(db.listLayouts(user1.id).length, 1);
    assert.equal(db.listLayouts(user2.id).length, 1);
    assert.equal(db.listLayouts(user1.id)[0].layoutType, '1x1');
    assert.equal(db.listLayouts(user2.id)[0].layoutType, '2x2');

    // Starter script ID saved by both users
    const s1 = db.upsertIndicatorScript(user1.id, {
      id: 'starter-ema-midline',
      name: 'EMA 9/21',
      sourceCode: 'return [];',
      enabled: true,
    });
    const s2 = db.upsertIndicatorScript(user2.id, {
      id: 'starter-ema-midline',
      name: 'EMA 9/21',
      sourceCode: 'return [];',
      enabled: false,
    });
    assert.notEqual(s1.id, s2.id);

    // Strict ownership enforcement: User 2 MUST still be blocked from overwriting User 1's custom layout ID
    const custom1 = db.upsertLayout(user1.id, {
      id: 'custom-private-layout-1',
      name: 'Private Setup',
      layoutType: '1x2',
      configJson: '{}',
    });
    assert.throws(
      () =>
        db.upsertLayout(user2.id, {
          id: custom1.id,
          name: 'Hijacked',
          layoutType: '1x1',
          configJson: '{}',
        }),
      /FORBIDDEN_RESOURCE/
    );
  } finally {
    cleanup();
  }
});

