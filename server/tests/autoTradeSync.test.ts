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
