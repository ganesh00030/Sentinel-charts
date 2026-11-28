import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { AppDatabase } from '../db/database.ts';
import { GistSyncService, isValidGistId } from '../db/gistSync.ts';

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

test('isValidGistId enforces strict hex Gist IDs and rejects path traversal / URLs', () => {
  assert.equal(isValidGistId('a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6'), true);
  assert.equal(isValidGistId('deadbeef1234'), true);
  assert.equal(isValidGistId('../evil/path'), false);
  assert.equal(isValidGistId('https://evil.example/gist'), false);
  assert.equal(isValidGistId('short'), false);
  assert.equal(isValidGistId(''), false);
});

test('AppDatabase exportSnapshot/importSnapshot preserves accounts and user workspace across fresh restarts', () => {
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

    const snapshot = first.db.exportSnapshot();
    assert.equal(snapshot.users.length, 1);
    assert.equal(snapshot.users[0].email, 'trader@example.com');
    assert.equal(snapshot.users[0].password_hash, '$2a$10$mockhashedpasswordvalue');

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
