import assert from 'node:assert/strict';
import test from 'node:test';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { AppDatabase } from '../db/database.ts';
import {
  PropFirmGuardService,
  computeTradingDateAndCutoffMs,
  evaluateAccountGuardMetrics,
  resolveEffectiveDailyDdLimitUsdt,
  resolveEffectiveProfitTargetUsdt,
  resolveRoutingOrder,
  type PropGuardBybitClientLike,
} from '../trading/propFirmGuardService.ts';
import type {
  BybitAccountSlot,
  BybitClosedPnlRecord,
  BybitOpenOrder,
  BybitPosition,
  BybitTradeStatus,
  BybitWalletSummary,
} from '../../shared/types.ts';

function makeTempDb(): { db: AppDatabase; cleanup: () => void; userId: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prop-guard-test-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const db = new AppDatabase(dbPath);
  const user = db.createUser('trader@example.com', 'Trader', 'hash');
  return {
    db,
    userId: user.id,
    cleanup: () => {
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

interface MockBrokerState {
  wallet: BybitWalletSummary;
  positions: BybitPosition[];
  openOrders: BybitOpenOrder[];
  closedPnl: BybitClosedPnlRecord[];
  cancelledPendingCalls: number;
  closedMarketSymbols: string[];
  placedOrders: Array<{ symbol: string; side: 'Buy' | 'Sell'; qty: number }>;
}

function makeMockState(equity = 10_000): MockBrokerState {
  return {
    wallet: {
      totalEquity: equity,
      totalAvailableBalance: equity,
      totalWalletBalance: equity,
      totalPerpUPL: 0,
      accountIMRate: 0,
      accountMMRate: 0,
    },
    positions: [],
    openOrders: [],
    closedPnl: [],
    cancelledPendingCalls: 0,
    closedMarketSymbols: [],
    placedOrders: [],
  };
}

function makeMockClient(state: MockBrokerState): PropGuardBybitClientLike {
  return {
    async getWalletBalance() {
      return state.wallet;
    },
    async getPositions(symbol?: string) {
      return symbol ? state.positions.filter((p) => p.symbol === symbol) : state.positions;
    },
    async getOpenOrders(symbol?: string) {
      return symbol ? state.openOrders.filter((o) => o.symbol === symbol) : state.openOrders;
    },
    async getClosedPnl() {
      return state.closedPnl;
    },
    async cancelPendingEntryOrders() {
      state.cancelledPendingCalls += 1;
      const entries = state.openOrders.filter((o) => !o.reduceOnly);
      state.openOrders = state.openOrders.filter((o) => o.reduceOnly);
      return { cancelledOrderIds: entries.map((e) => e.orderId), failedCount: 0 };
    },
    async closePositionMarket(pos: BybitPosition) {
      state.closedMarketSymbols.push(pos.symbol);
      state.positions = state.positions.filter((p) => p.symbol !== pos.symbol);
      return { orderId: `close-${pos.symbol}`, orderLinkId: `close-${pos.symbol}` };
    },
    async placeOrder(req) {
      state.placedOrders.push({ symbol: req.symbol, side: req.side, qty: req.qty });
      return { orderId: `ord-${req.symbol}-${state.placedOrders.length}`, orderLinkId: req.orderLinkId ?? 'link' };
    },
    async setTradingStop() {
      return { ok: true };
    },
  };
}

function makeStatus(slot: BybitAccountSlot, connected = true): BybitTradeStatus {
  return {
    connected,
    source: connected ? 'user' : 'none',
    testnet: false,
    environment: 'demo',
    apiKeyMask: connected ? 'TEST••••1234' : null,
    updatedAt: null,
    accountSlot: slot,
    accountName: slot === 'bybit_1' ? 'CFT 1' : 'CFT 2',
  };
}

test('computeTradingDateAndCutoffMs aligns to CFT UTC daily reset window', () => {
  const beforeReset = Date.UTC(2026, 11, 22, 21, 30, 0);
  const resBefore = computeTradingDateAndCutoffMs(beforeReset, '22:00');
  assert.equal(resBefore.tradingDate, '2026-12-21');
  assert.equal(resBefore.nextResetAtIso, '2026-12-22T22:00:00.000Z');

  const afterReset = Date.UTC(2026, 11, 22, 22, 5, 0);
  const resAfter = computeTradingDateAndCutoffMs(afterReset, '22:00');
  assert.equal(resAfter.tradingDate, '2026-12-22');
  assert.equal(resAfter.nextResetAtIso, '2026-12-23T22:00:00.000Z');
});

test('effective daily DD limit & profit target pick stricter prop-firm boundary', () => {
  assert.equal(
    resolveEffectiveDailyDdLimitUsdt(
      { dailyDdLimitUsdt: 450, dailyDdLimitPct: 5, startingBalanceUsdt: 10_000 },
      10_000
    ),
    450
  );
  assert.equal(
    resolveEffectiveDailyDdLimitUsdt(
      { dailyDdLimitUsdt: 800, dailyDdLimitPct: 4, startingBalanceUsdt: 10_000 },
      10_000
    ),
    400
  );
  assert.equal(
    resolveEffectiveProfitTargetUsdt({
      profitTargetUsdt: 10_800,
      profitTargetPct: 10,
      startingBalanceUsdt: 10_000,
    }),
    10_800
  );
  assert.deepEqual(resolveRoutingOrder('ROTATE_ALTERNATING', 'bybit_1', null), ['bybit_1', 'bybit_2']);
  assert.deepEqual(resolveRoutingOrder('ROTATE_ALTERNATING', 'bybit_1', 'bybit_1'), ['bybit_2', 'bybit_1']);
  assert.deepEqual(resolveRoutingOrder('PRIMARY_ONLY', 'bybit_2', null), ['bybit_2']);
});

test('daily DD soft warning, hard lock, overall floor, profit target, and manual unlock work per account independently', async () => {
  const { db, userId, cleanup } = makeTempDb();
  try {
    const b1 = makeMockState(10_000);
    const b2 = makeMockState(10_000);
    const fixedNow = Date.UTC(2026, 11, 22, 12, 0, 0);

    const slotAwareGuard = new PropFirmGuardService(db, {
      nowMs: () => fixedNow,
      credentialResolver: (_u, slot) => ({
        creds: { apiKey: slot, apiSecret: 's', environment: 'demo' },
        status: makeStatus(slot, true),
      }),
      clientFactory: (creds) => makeMockClient(creds.apiKey === 'bybit_1' ? b1 : b2),
    });

    db.updateExchangeAccountConfig(userId, 'bybit_1', {
      startingBalanceUsdt: 10_000,
      dailyDdLimitUsdt: 500,
      dailyDdLimitPct: 5,
      overallDdFloorUsdt: 9_200,
      profitTargetUsdt: 10_800,
      flattenOnBreach: true,
    });
    db.updateExchangeAccountConfig(userId, 'bybit_2', {
      startingBalanceUsdt: 10_000,
      dailyDdLimitUsdt: 500,
      overallDdFloorUsdt: 9_200,
      profitTargetUsdt: 10_800,
      flattenOnBreach: false,
    });

    // Initial sync establishes S-O-D equity = 10,000 for both
    await slotAwareGuard.syncAllUserAccounts(userId);

    // 75% soft warning on bybit_1 only (equity drops $400 = 80%)
    b1.wallet.totalEquity = 9_600;
    await slotAwareGuard.syncAccount(userId, 'bybit_1');
    await slotAwareGuard.syncAccount(userId, 'bybit_1'); // repeat should NOT duplicate warning
    const warnLogs = db
      .listExecutionAuditLogs(userId, 50)
      .filter((l) => l.action === 'DAILY_DD_SOFT_WARNING');
    assert.equal(warnLogs.length, 1);

    // Hard breach Daily DD on bybit_1 ($550 drop) with one pending entry + one open pos + one reduceOnly TP
    b1.openOrders = [
      {
        orderId: 'entry-1',
        symbol: 'ETHUSDT',
        side: 'Buy',
        orderType: 'Limit',
        qty: 1,
        price: 3000,
        leavesQty: 1,
        reduceOnly: false,
        closeOnTrigger: false,
        takeProfit: null,
        stopLoss: null,
        orderStatus: 'New',
        createdTime: fixedNow,
      },
      {
        orderId: 'tp-1',
        symbol: 'BTCUSDT',
        side: 'Sell',
        orderType: 'Stop',
        stopOrderType: 'TakeProfit',
        qty: 0.1,
        price: 98000,
        leavesQty: 0.1,
        reduceOnly: true,
        closeOnTrigger: true,
        takeProfit: null,
        stopLoss: null,
        orderStatus: 'Untriggered',
        createdTime: fixedNow,
      },
    ];
    b1.positions = [
      {
        symbol: 'BTCUSDT',
        side: 'Buy',
        size: 0.1,
        avgPrice: 95000,
        markPrice: 94000,
        liqPrice: null,
        leverage: 10,
        unrealisedPnl: -100,
        positionValue: 9400,
        takeProfit: 98000,
        stopLoss: 93000,
      },
    ];
    b1.wallet.totalEquity = 9_450;
    await slotAwareGuard.syncAccount(userId, 'bybit_1');

    const statusAfterLock = slotAwareGuard.getStatus(userId);
    assert.equal(statusAfterLock.accounts.bybit_1.config.isLocked, true);
    assert.equal(statusAfterLock.accounts.bybit_1.config.lockReason, 'DAILY_DD_LIMIT');
    // Entry order cancelled, reduceOnly TP kept!
    assert.equal(b1.cancelledPendingCalls, 1);
    assert.equal(b1.openOrders.length, 1);
    assert.equal(b1.openOrders[0].orderId, 'tp-1');
    // flattenOnBreach closed BTCUSDT position on bybit_1
    assert.deepEqual(b1.closedMarketSymbols, ['BTCUSDT']);
    // bybit_2 MUST remain unlocked!
    assert.equal(statusAfterLock.accounts.bybit_2.config.isLocked, false);

    // Profit target reached on bybit_2
    b2.wallet.totalEquity = 10_900;
    await slotAwareGuard.syncAccount(userId, 'bybit_2');
    const statusTarget = slotAwareGuard.getStatus(userId);
    assert.equal(statusTarget.accounts.bybit_2.dailyState.isTargetReached, true);
    assert.equal(statusTarget.accounts.bybit_2.config.lockReason, 'PROFIT_TARGET_REACHED');

    // Manual unlock requires audit reason
    assert.throws(() =>
      slotAwareGuard.manualUnlockAccount({ userId, accountId: 'bybit_1', reason: 'ok' })
    );
    const unlocked = slotAwareGuard.manualUnlockAccount({
      userId,
      accountId: 'bybit_1',
      reason: 'Reviewed loss and reset risk for NY session',
    });
    assert.equal(unlocked.accounts.bybit_1.config.isLocked, false);
  } finally {
    cleanup();
  }
});

test('atomic cross-account ticker mutex strictly blocks simultaneous same-ticker trades on bybit_1 and bybit_2', async () => {
  const { db, userId, cleanup } = makeTempDb();
  try {
    const b1 = makeMockState(10_000);
    const b2 = makeMockState(10_000);
    const guard = new PropFirmGuardService(db, {
      credentialResolver: (_u, slot) => ({
        creds: { apiKey: slot, apiSecret: 's', environment: 'demo' },
        status: makeStatus(slot, true),
      }),
      clientFactory: (creds) => makeMockClient(creds.apiKey === 'bybit_1' ? b1 : b2),
    });

    db.setExchangeAccountRouting(userId, 'ALLOW_BOTH_COPY', 'bybit_1');

    // ALLOW_BOTH_COPY tries bybit_1 then bybit_2 — mutex MUST let bybit_1 win and block bybit_2!
    const res = await guard.executeCopiedTrade(userId, {
      symbol: 'BTCUSDT',
      side: 'Buy',
      orderType: 'Market',
      entryPrice: 95_000,
      stopLoss: 94_000,
      takeProfit: 97_000,
      globalRiskPct: 1,
      smcEventId: 'ev-1',
    });

    assert.equal(res.results.length, 2);
    assert.equal(res.results[0].accountId, 'bybit_1');
    assert.equal(res.results[0].status, 'filled');
    assert.equal(res.results[1].accountId, 'bybit_2');
    assert.equal(res.results[1].status, 'skipped');
    assert.equal(res.results[1].auditAction, 'SKIPPED_CROSS_ACCOUNT_TICKER_CONFLICT');
    assert.equal(b1.placedOrders.length, 1);
    assert.equal(b2.placedOrders.length, 0);

    // Check audit log recorded SKIPPED_CROSS_ACCOUNT_TICKER_CONFLICT
    const conflictLogs = db
      .listExecutionAuditLogs(userId, 20)
      .filter((l) => l.action === 'SKIPPED_CROSS_ACCOUNT_TICKER_CONFLICT');
    assert.equal(conflictLogs.length, 1);

    // Now test ROTATE_ALTERNATING routes next ticker (ETHUSDT) to bybit_2!
    db.setExchangeAccountRouting(userId, 'ROTATE_ALTERNATING', 'bybit_1');
    const res2 = await guard.executeCopiedTrade(userId, {
      symbol: 'ETHUSDT',
      side: 'Sell',
      orderType: 'Market',
      entryPrice: 3_500,
      stopLoss: 3_570,
      takeProfit: 3_360,
      globalRiskPct: 1,
      smcEventId: 'ev-2',
    });
    assert.equal(res2.results.length, 1);
    assert.equal(res2.results[0].accountId, 'bybit_2');
    assert.equal(res2.results[0].status, 'filled');
    assert.equal(b2.placedOrders.length, 1);
  } finally {
    cleanup();
  }
});

test('evaluateAccountGuardMetrics calculates exact distances and PAPER never appears', () => {
  const { db, userId, cleanup } = makeTempDb();
  try {
    const cfg = db.updateExchangeAccountConfig(userId, 'bybit_1', {
      startingBalanceUsdt: 50_000,
      dailyDdLimitPct: 4,
      dailyDdLimitUsdt: null,
      overallDdFloorUsdt: 46_000,
      profitTargetUsdt: 55_000,
      profitTargetPct: null,
    });
    const evaluated = evaluateAccountGuardMetrics({
      config: cfg,
      startOfDayEquity: 50_000,
      currentEquity: 48_400,
      realizedPnl: -1_200,
      unrealizedPnl: -400,
      positions: [],
      openOrders: [],
      nowMs: Date.UTC(2026, 11, 22, 10, 0, 0),
    });
    assert.equal(evaluated.metrics.effectiveDailyDdLimitUsdt, 2_000);
    assert.equal(evaluated.metrics.dailyDdUsedUsdt, 1_600);
    assert.equal(evaluated.metrics.dailyDdRemainingUsdt, 400);
    assert.equal(evaluated.shouldSoftWarn, true);
    assert.equal(evaluated.shouldDailyLock, false);
    assert.equal(evaluated.metrics.distanceToFloorUsdt, 2_400);
    assert.equal(evaluated.metrics.distanceToTargetUsdt, 6_600);
  } finally {
    cleanup();
  }
});

test('CFT Live Stage defaults & live API balance sync configure bybit_1 ($1k 2P) and bybit_2 ($10k 1P Classic)', async () => {
  const { db, userId, cleanup } = makeTempDb();
  try {
    const b1 = makeMockState(1_042.5);
    const b2 = makeMockState(10_820.0);
    const fixedNow = Date.UTC(2026, 11, 23, 8, 0, 0);

    const guard = new PropFirmGuardService(db, {
      nowMs: () => fixedNow,
      credentialResolver: (_u, slot) => ({
        creds: { apiKey: slot, apiSecret: 's', environment: 'demo' },
        status: makeStatus(slot, true),
      }),
      clientFactory: (creds) => makeMockClient(creds.apiKey === 'bybit_1' ? b1 : b2),
    });

    const synced = await guard.syncAllUserAccounts(userId);
    const c1 = synced.accounts.bybit_1.config;
    const c2 = synced.accounts.bybit_2.config;

    // bybit_1: CFT 2-Phase Live ($1,000 base, 5% daily, 10% static floor = $900, 00:05 UTC, no target lock)
    assert.equal(c1.startingBalanceUsdt, 1_000);
    assert.equal(c1.dailyDdLimitPct, 5);
    assert.equal(c1.overallDdFloorUsdt, 900);
    assert.equal(c1.profitTargetUsdt, null);
    assert.equal(c1.profitTargetPct, null);
    assert.equal(c1.dailyResetCutoffUtc, '00:05');
    assert.equal(synced.accounts.bybit_1.dailyState.currentEquity, 1_042.5);
    assert.equal(synced.accounts.bybit_1.metrics.distanceToFloorUsdt, 142.5);
    assert.equal(synced.accounts.bybit_1.metrics.effectiveProfitTargetUsdt, null);
    assert.equal(synced.accounts.bybit_1.dailyState.isTargetReached, false);
    assert.equal(c1.isLocked, false);

    // bybit_2: CFT 1-Phase Classic Live ($10,000 base, 3% daily, 6% static floor = $9,400, 00:05 UTC, no target lock)
    assert.equal(c2.startingBalanceUsdt, 10_000);
    assert.equal(c2.dailyDdLimitPct, 3);
    assert.equal(c2.overallDdFloorUsdt, 9_400);
    assert.equal(c2.profitTargetUsdt, null);
    assert.equal(c2.profitTargetPct, null);
    assert.equal(c2.dailyResetCutoffUtc, '00:05');
    assert.equal(synced.accounts.bybit_2.dailyState.currentEquity, 10_820.0);
    assert.equal(synced.accounts.bybit_2.metrics.distanceToFloorUsdt, 1_420.0);
    assert.equal(synced.accounts.bybit_2.metrics.effectiveProfitTargetUsdt, null);
    assert.equal(synced.accounts.bybit_2.dailyState.isTargetReached, false);
    assert.equal(c2.isLocked, false);

    // Live Stage profit never triggers target pause, while static $900 floor still protects bybit_1
    b1.wallet.totalEquity = 899;
    await guard.syncAccount(userId, 'bybit_1');
    const locked = guard.getStatus(userId);
    assert.equal(locked.accounts.bybit_1.dailyState.isOverallLocked, true);
    assert.equal(locked.accounts.bybit_2.config.isLocked, false);
  } finally {
    cleanup();
  }
});

test('allowedAccountIds restricts live execution strictly to the individually armed Bybit slot', async () => {
  const { db, userId, cleanup } = makeTempDb();
  try {
    const b1 = makeMockState(1_000);
    const b2 = makeMockState(10_000);
    const guard = new PropFirmGuardService(db, {
      credentialResolver: (_u, slot) => ({
        creds: { apiKey: slot, apiSecret: 's', environment: 'demo' },
        status: makeStatus(slot, true),
      }),
      clientFactory: (creds) => makeMockClient(creds.apiKey === 'bybit_1' ? b1 : b2),
    });

    db.setExchangeAccountRouting(userId, 'ALLOW_BOTH_COPY', 'bybit_1');

    // Only bybit_2 is armed -> bybit_1 MUST NOT receive an order
    const res = await guard.executeCopiedTrade(userId, {
      symbol: 'SOLUSDT',
      side: 'Buy',
      orderType: 'Market',
      entryPrice: 180,
      stopLoss: 175,
      takeProfit: 190,
      globalRiskPct: 1,
      allowedAccountIds: ['bybit_2'],
      smcEventId: 'ev-single-2',
    });

    assert.equal(res.results.length, 1);
    assert.equal(res.results[0].accountId, 'bybit_2');
    assert.equal(res.results[0].status, 'filled');
    assert.equal(b1.placedOrders.length, 0);
    assert.equal(b2.placedOrders.length, 1);
  } finally {
    cleanup();
  }
});

test('same-account duplicate ticker trade is blocked when that account already holds an open position', async () => {
  const { db, userId, cleanup } = makeTempDb();
  try {
    const b1 = makeMockState(10_000);
    const b2 = makeMockState(10_000);
    b1.positions.push({
      symbol: 'RAYDIUMUSDT',
      side: 'Sell',
      size: 100,
      avgPrice: 1.2,
      markPrice: 1.2,
      positionValue: 120,
      leverage: 10,
      unrealisedPnl: 0,
      takeProfit: 1.15,
      stopLoss: 1.23,
      liqPrice: 1.32,
      createdTime: Date.now(),
      updatedTime: Date.now(),
    });
    const guard = new PropFirmGuardService(db, {
      credentialResolver: (_u, slot) => ({
        creds: { apiKey: slot, apiSecret: 's', environment: 'demo' },
        status: makeStatus(slot, true),
      }),
      clientFactory: (creds) => makeMockClient(creds.apiKey === 'bybit_1' ? b1 : b2),
    });

    const res = await guard.executeCopiedTrade(userId, {
      symbol: 'RAYDIUMUSDT',
      side: 'Sell',
      orderType: 'Market',
      entryPrice: 1.199,
      stopLoss: 1.21,
      takeProfit: 1.175,
      globalRiskPct: 1,
      allowedAccountIds: ['bybit_1'],
      smcEventId: 'ev-dup-same-account',
    });

    assert.equal(res.results.length, 1);
    assert.equal(res.results[0].accountId, 'bybit_1');
    assert.equal(res.results[0].status, 'skipped');
    assert.equal(res.results[0].auditAction, 'SKIPPED_CROSS_ACCOUNT_TICKER_CONFLICT');
    assert.equal(b1.placedOrders.length, 0);
  } finally {
    cleanup();
  }
});

test('executeCopiedTrade applies independent per-account fixed USD risk overrides', async () => {
  const { db, userId, cleanup } = makeTempDb();
  try {
    const b1 = makeMockState(1_000);
    const b2 = makeMockState(10_000);
    const guard = new PropFirmGuardService(db, {
      credentialResolver: (_u, slot) => ({
        creds: { apiKey: slot, apiSecret: 's', environment: 'demo' },
        status: makeStatus(slot, true),
      }),
      clientFactory: (creds) => makeMockClient(creds.apiKey === 'bybit_1' ? b1 : b2),
    });

    db.setExchangeAccountRouting(userId, 'ALLOW_BOTH_COPY', 'bybit_1');
    const overrides = {
      bybit_1: { riskMode: 'risk_usd' as const, riskValue: 5, leverage: 10 },
      bybit_2: { riskMode: 'risk_usd' as const, riskValue: 50, leverage: 25 },
    };

    // Trade 1 on bybit_1: SL distance = 5 -> $5 risk => qty = 1
    const r1 = await guard.executeCopiedTrade(userId, {
      symbol: 'SOLUSDT',
      side: 'Buy',
      orderType: 'Market',
      entryPrice: 180,
      stopLoss: 175,
      takeProfit: 190.5,
      globalRiskPct: 1,
      allowedAccountIds: ['bybit_1'],
      accountRiskOverrides: overrides,
      smcEventId: 'ev-risk-1',
    });
    assert.equal(r1.results[0].accountId, 'bybit_1');
    assert.equal(r1.results[0].status, 'filled');
    assert.equal(b1.placedOrders.length, 1);
    assert.equal(b1.placedOrders[0].qty, 1);

    // Trade 2 on bybit_2: SL distance = 5 -> $50 risk => qty = 10
    const r2 = await guard.executeCopiedTrade(userId, {
      symbol: 'AVAXUSDT',
      side: 'Buy',
      orderType: 'Market',
      entryPrice: 40,
      stopLoss: 35,
      takeProfit: 50.5,
      globalRiskPct: 1,
      allowedAccountIds: ['bybit_2'],
      accountRiskOverrides: overrides,
      smcEventId: 'ev-risk-2',
    });
    assert.equal(r2.results[0].accountId, 'bybit_2');
    assert.equal(r2.results[0].status, 'filled');
    assert.equal(b2.placedOrders.length, 1);
    assert.equal(b2.placedOrders[0].qty, 10);
  } finally {
    cleanup();
  }
});


