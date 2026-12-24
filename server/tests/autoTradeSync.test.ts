import assert from 'node:assert/strict';
import test from 'node:test';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { AppDatabase } from '../db/database.ts';
import {
  createDefaultAutoTradeConfig,
  getArmedPlatforms,
  mergeAutoTradeLogs,
  normalizeAutoTradeConfig,
  type AutoTradeExecutionLog,
} from '../../src/lib/autoTradeEngine.ts';

function makeTempDb(): { db: AppDatabase; cleanup: () => void; userId: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-trade-sync-'));
  const db = new AppDatabase(path.join(dir, 'test.sqlite'));
  const user = db.createUser('sync@example.com', 'Sync User', 'hash');
  return {
    db,
    userId: user.id,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('auto-trade armed state syncs monotonically and rejects stale devices', () => {
  const { db, userId, cleanup } = makeTempDb();
  try {
    assert.equal(db.getAutoTradeStateSnapshot(userId), null);

    // Mobile arms bybit_1 individually at t = 2000 (paper & bybit_2 stay off)
    const mobileArmed = normalizeAutoTradeConfig({
      ...createDefaultAutoTradeConfig(),
      enabled: true,
      platform: 'bybit_1',
      armedAccounts: { paper: false, bybit_1: true, bybit_2: false },
    });
    assert.equal(mobileArmed.enabled, true);
    assert.deepEqual(getArmedPlatforms(mobileArmed), ['bybit_1']);

    const r1 = db.saveAutoTradeStateSnapshot(
      userId,
      JSON.stringify(mobileArmed),
      JSON.stringify([]),
      2000,
      'mobile-client-1'
    );
    assert.equal(r1.applied, true);
    assert.equal(r1.updatedAt, 2000);
    assert.equal(JSON.parse(r1.configJson).armedAccounts.bybit_1, true);
    assert.equal(JSON.parse(r1.configJson).armedAccounts.paper, false);

    // Stale desktop client tries to push an older disarmed state (t = 1500) -> MUST be rejected!
    const staleDesktop = { ...createDefaultAutoTradeConfig(), enabled: false };
    const r2 = db.saveAutoTradeStateSnapshot(
      userId,
      JSON.stringify(staleDesktop),
      JSON.stringify([]),
      1500,
      'desktop-client-old'
    );
    assert.equal(r2.applied, false);
    assert.equal(r2.updatedAt, 2000);
    assert.equal(JSON.parse(r2.configJson).armedAccounts.bybit_1, true);

    // Newer desktop edit arms BOTH bybit_1 and bybit_2 with COPY routing at t = 3000
    const dualBybit = normalizeAutoTradeConfig({
      ...mobileArmed,
      armedAccounts: { paper: true, bybit_1: true, bybit_2: true },
      bybitRoutingMode: 'ALLOW_BOTH_COPY',
    });
    assert.deepEqual(getArmedPlatforms(dualBybit), ['paper', 'bybit_1', 'bybit_2']);

    const r3 = db.saveAutoTradeStateSnapshot(
      userId,
      JSON.stringify(dualBybit),
      JSON.stringify([]),
      3000,
      'desktop-client-new'
    );
    assert.equal(r3.applied, true);
    assert.equal(r3.updatedAt, 3000);
    assert.equal(JSON.parse(r3.configJson).bybitRoutingMode, 'ALLOW_BOTH_COPY');
  } finally {
    cleanup();
  }
});

test('normalizeAutoTradeConfig migrates legacy single enabled/platform switch safely', () => {
  const migrated = normalizeAutoTradeConfig({
    enabled: true,
    platform: 'bybit_2',
  });
  assert.equal(migrated.enabled, true);
  assert.deepEqual(migrated.armedAccounts, {
    paper: false,
    bybit_1: false,
    bybit_2: true,
  });
  assert.deepEqual(getArmedPlatforms(migrated), ['bybit_2']);
});

test('mergeAutoTradeLogs deduplicates by id and sorts newest first', () => {
  const mk = (id: string, timestampMs: number): AutoTradeExecutionLog => ({
    id,
    timestampMs,
    symbol: 'BTCUSDT',
    side: 'Buy',
    timeframe: '1H',
    platform: 'bybit_1',
    strategyTag: 'EMA+CSD',
    status: 'filled',
    reason: 'ok',
    entryPrice: 95000,
    stopLoss: 94000,
    takeProfit: 97000,
    qty: 0.01,
    riskUsd: 10,
  });

  const merged = mergeAutoTradeLogs(
    [mk('a', 1000), mk('b', 3000)],
    [mk('b', 3000), mk('c', 2000)]
  );
  assert.deepEqual(
    merged.map((m) => m.id),
    ['b', 'c', 'a']
  );
});

test('saveAutoTradeStateSnapshot merges concurrent logs by id newest-first and skips no-op bumps', () => {
  const { db, userId, cleanup } = makeTempDb();
  try {
    const cfg = normalizeAutoTradeConfig({
      ...createDefaultAutoTradeConfig(),
      enabled: true,
      armedAccounts: { paper: true, bybit_1: false, bybit_2: false },
    });
    const logA = { id: 'log-a', timestampMs: 2000, status: 'filled', symbol: 'BTCUSDT' };
    const logB = { id: 'log-b', timestampMs: 3000, status: 'skipped', symbol: 'ETHUSDT' };

    const s1 = db.saveAutoTradeStateSnapshot(
      userId,
      JSON.stringify(cfg),
      JSON.stringify([logA]),
      2000,
      'dev-a'
    );
    assert.equal(s1.applied, true);

    // Device B pushes a newer config toggle with empty logs -> logA MUST be preserved!
    const cfg2 = { ...cfg, cooldownMinutes: 30 };
    const s2 = db.saveAutoTradeStateSnapshot(
      userId,
      JSON.stringify(cfg2),
      JSON.stringify([]),
      2100,
      'dev-b'
    );
    assert.equal(s2.applied, true);
    assert.deepEqual(
      (JSON.parse(s2.logsJson) as Array<{ id: string }>).map((l) => l.id),
      ['log-a']
    );

    // Device A pushes logB (newer timestamp) -> merged newest-first [log-b, log-a]
    const s3 = db.saveAutoTradeStateSnapshot(
      userId,
      JSON.stringify(cfg2),
      JSON.stringify([logB]),
      2200,
      'dev-a'
    );
    assert.equal(s3.applied, true);
    assert.deepEqual(
      (JSON.parse(s3.logsJson) as Array<{ id: string }>).map((l) => l.id),
      ['log-b', 'log-a']
    );

    // Exact duplicate state + logs is a strict no-op (no updatedAt bump)
    const s4 = db.saveAutoTradeStateSnapshot(
      userId,
      JSON.stringify(cfg2),
      JSON.stringify([logB, logA]),
      2500,
      'dev-b'
    );
    assert.equal(s4.applied, false);
    assert.equal(s4.updatedAt, s3.updatedAt);
  } finally {
    cleanup();
  }
});

test('PUT /api/user/auto-trade validates config shape and skips WS broadcast on no-op', async () => {
  const express = (await import('express')).default;
  const http = await import('node:http');
  const { createUserRouter } = await import('../routes/userRoutes.ts');
  const { signAccessToken } = await import('../auth/authService.ts');
  const { db, userId, cleanup } = makeTempDb();
  const user = db.findUserById(userId)!;
  const token = signAccessToken(user);
  const broadcasts: unknown[] = [];
  const mockWsHub = {
    sendToUser(_uid: string, msg: unknown) {
      broadcasts.push(msg);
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
    const badRes = await fetch(`${baseUrl}/api/user/auto-trade`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        configJson: JSON.stringify({ enabled: 'yes' }),
        logsJson: '[]',
      }),
    });
    assert.equal(badRes.status, 400);

    const badLevRes = await fetch(`${baseUrl}/api/user/auto-trade`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        configJson: JSON.stringify({ enabled: true, leverage: -5 }),
        logsJson: '[]',
      }),
    });
    assert.equal(badLevRes.status, 400);

    const validCfg = JSON.stringify({
      enabled: true,
      armedAccounts: { paper: true, bybit_1: false, bybit_2: false },
      leverage: 10,
    });
    const okRes = await fetch(`${baseUrl}/api/user/auto-trade`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ configJson: validCfg, logsJson: '[]', updatedAtMs: 5000 }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(broadcasts.length, 1);

    const noopRes = await fetch(`${baseUrl}/api/user/auto-trade`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ configJson: validCfg, logsJson: '[]', updatedAtMs: 6000 }),
    });
    assert.equal(noopRes.status, 200);
    assert.equal(((await noopRes.json()) as { applied: boolean }).applied, false);
    assert.equal(broadcasts.length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    cleanup();
  }
});
