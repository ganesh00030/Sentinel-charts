import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arePaperAccountsEquivalent,
  cancelAllPaperOrders,
  cancelPaperOrder,
  clearLegacyGlobalPaperAccount,
  clearPaperAccount,
  closeAllPaperPositionsForSymbol,
  closePaperPosition,
  createDefaultPaperAccount,
  dedupePaperExecutions,
  DEFAULT_PAPER_BALANCE_USD,
  evaluatePaperAccountOnCandles,
  evaluatePaperAccountOnPrice,
  evaluatePaperAccountOnPrices,
  getCanonicalPaperExecutionKey,
  getPaperAccountStorageKey,
  hasActivePaperSymbol,
  loadPaperAccount,
  MAX_PAPER_HISTORY,
  mergePaperExecutionsById,
  PAPER_ACCOUNT_STORAGE_KEY,
  placePaperOcoOrders,
  placePaperOrder,
  reconcilePaperAccountState,
  resolveMergedPaperAccount,
  resolvePaperAccountStorageOwner,
  reversePaperPosition,
  sanitizePaperAccountState,
  savePaperAccount,
  shouldPersistPaperToWorkspace,
  updatePaperOrderLevels,
  updatePaperPositionLevels,
} from './paperTrading.ts';

test('Market order fills immediately and sanitizes inverted stale TP/SL levels so it never instant-closes', () => {
  const acc = createDefaultPaperAccount();
  // Switching from a higher Limit drawing to Market at 59200 with stale inverted TP/SL for a Buy
  const placed = placePaperOrder(acc, {
    id: 'pp-mkt-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.1,
    entryPrice: 59200,
    livePrice: 59200,
    leverage: 10,
    takeProfit: 50000, // inverted for Buy
    stopLoss: 81000, // inverted for Buy
  });

  assert.equal(placed.positions.length, 1);
  assert.equal(placed.orders.length, 0);
  assert.equal(placed.positions[0].entryPrice, 59200);
  // Inverted TP/SL are stripped so next tick does NOT immediately close the Market entry
  assert.equal(placed.positions[0].takeProfit, null);
  assert.equal(placed.positions[0].stopLoss, null);

  const afterTick = evaluatePaperAccountOnPrices(placed, { BTCUSDT: 59210 });
  assert.equal(afterTick.changed, false);
  assert.equal(afterTick.next.positions.length, 1);
  assert.equal(afterTick.next.history.length, 0);
});

test('Marketable Limit order fills immediately, while resting Limit order waits and fills on price touch', () => {
  const acc = createDefaultPaperAccount();

  // Buy Limit at 60000 while livePrice is 59000 -> marketable -> fills immediately at 59000
  const marketable = placePaperOrder(acc, {
    id: 'pp-lim-mkt',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.1,
    entryPrice: 60000,
    livePrice: 59000,
    leverage: 5,
    takeProfit: 63000,
    stopLoss: 57500,
  });
  assert.equal(marketable.positions.length, 1);
  assert.equal(marketable.orders.length, 0);
  assert.equal(marketable.positions[0].entryPrice, 59000);

  // Resting Sell Limit at 77363 while livePrice is 59200 -> stays open order until price rises to 77363
  const resting = placePaperOrder(acc, {
    id: 'pp-lim-rest',
    symbol: 'BTCUSDT',
    side: 'Sell',
    orderType: 'Limit',
    qty: 0.05,
    entryPrice: 77363,
    livePrice: 59200,
    leverage: 5,
    takeProfit: 68000,
    stopLoss: 81000,
  });
  assert.equal(resting.orders.length, 1);
  assert.equal(resting.positions.length, 0);

  // Price rises to 77500 -> order fills into a Short position
  const filled = evaluatePaperAccountOnPrices(resting, { BTCUSDT: 77500 }).next;
  assert.equal(filled.orders.length, 0);
  assert.equal(filled.positions.length, 1);
  assert.equal(filled.positions[0].side, 'Sell');
  assert.equal(filled.positions[0].entryPrice, 77363);

  // Price drops to TP 67900 -> closes in profit
  const closedTp = evaluatePaperAccountOnPrices(filled, { BTCUSDT: 67900 }).next;
  assert.equal(closedTp.positions.length, 0);
  assert.equal(closedTp.history.length, 1);
  assert.equal(closedTp.history[0].reason, 'take_profit');
  assert.ok(closedTp.balanceUsd > DEFAULT_PAPER_BALANCE_USD);
});

test('Dragging order/position levels and reversing position work accurately across symbols', () => {
  let acc = createDefaultPaperAccount();
  acc = placePaperOrder(acc, {
    id: 'pp-eth-1',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 1,
    entryPrice: 2500,
    livePrice: 2600,
    leverage: 10,
    takeProfit: 2800,
    stopLoss: 2400,
  });

  const ordId = acc.orders[0].id;
  acc = updatePaperOrderLevels(acc, ordId, { price: 2550, takeProfit: 2900 });
  assert.equal(acc.orders[0].price, 2550);
  assert.equal(acc.orders[0].takeProfit, 2900);

  // Fill ETH order
  acc = evaluatePaperAccountOnPrices(acc, { ETHUSDT: 2540 }).next;
  assert.equal(acc.positions.length, 1);
  const posId = acc.positions[0].id;

  // Update position SL/TP via chart drag
  acc = updatePaperPositionLevels(acc, posId, { stopLoss: 2480, takeProfit: 2950 });
  assert.equal(acc.positions[0].stopLoss, 2480);
  assert.equal(acc.positions[0].takeProfit, 2950);

  // Reverse position at 2650 (+$100 realized, new Short at 2650)
  acc = reversePaperPosition(acc, posId, 2650);
  assert.equal(acc.positions.length, 1);
  assert.equal(acc.positions[0].side, 'Sell');
  assert.equal(acc.positions[0].entryPrice, 2650);
  assert.equal(acc.history.length, 1);
  assert.equal(acc.history[0].pnlUsd, 100);
  assert.equal(acc.balanceUsd, DEFAULT_PAPER_BALANCE_USD + 100);
});

test('closeAllPaperPositionsForSymbol liquidates all open positions for target symbol only', () => {
  let acc = createDefaultPaperAccount();
  acc = placePaperOrder(acc, {
    id: 'pp-btc-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.1,
    entryPrice: 60000,
    livePrice: 60000,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
  });
  acc = placePaperOrder(acc, {
    id: 'pp-btc-2',
    symbol: 'BTCUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 0.2,
    entryPrice: 61000,
    livePrice: 61000,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
  });
  acc = placePaperOrder(acc, {
    id: 'pp-eth-1',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 1,
    entryPrice: 3000,
    livePrice: 3000,
    leverage: 5,
    takeProfit: null,
    stopLoss: null,
  });

  // BTC at 61500: +150 on long 0.1, -100 on short 0.2 => +50 net
  const closed = closeAllPaperPositionsForSymbol(acc, 'BTCUSDT', 61500);
  assert.equal(closed.positions.length, 1);
  assert.equal(closed.positions[0].symbol, 'ETHUSDT');
  assert.equal(closed.history.length, 2);
  assert.equal(closed.balanceUsd, DEFAULT_PAPER_BALANCE_USD + 50);
});

test('resolveMergedPaperAccount and sanitizePaperAccountState synchronize desktop and mobile paper orders without blank-state overwrites', async () => {
  const {
    resolveMergedPaperAccount,
    sanitizePaperAccountState,
    hasPaperAccountActivity,
  } = await import('./paperTrading.ts');

  const blankMobile = createDefaultPaperAccount();
  assert.equal(hasPaperAccountActivity(blankMobile), false);

  let desktopWithOrder = createDefaultPaperAccount();
  desktopWithOrder = placePaperOrder(desktopWithOrder, {
    id: 'ord-desktop-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.25,
    entryPrice: 82500,
    livePrice: 84000,
    leverage: 10,
    takeProfit: 86000,
    stopLoss: 81000,
  });
  desktopWithOrder = { ...desktopWithOrder, updatedAt: 1_700_000_500_000 };
  assert.equal(hasPaperAccountActivity(desktopWithOrder), true);

  // 1. Mobile opens fresh (blank) while cloud has desktop order -> adopts desktop order
  const mergedOnMobile = resolveMergedPaperAccount(blankMobile, desktopWithOrder);
  assert.equal(mergedOnMobile.shouldPushLocalToCloud, false);
  assert.equal(mergedOnMobile.state.orders.length, 1);
  assert.equal(mergedOnMobile.state.orders[0].id, 'ord-desktop-1');
  assert.equal(mergedOnMobile.state.updatedAt, 1_700_000_500_000);

  // 2. Desktop has active local order not yet pushed while cloud is empty -> preserves desktop order
  const mergedOnDesktop = resolveMergedPaperAccount(desktopWithOrder, {
    ...blankMobile,
    updatedAt: 0,
  });
  assert.equal(mergedOnDesktop.shouldPushLocalToCloud, true);
  assert.equal(mergedOnDesktop.state.orders.length, 1);
  assert.equal(mergedOnDesktop.state.orders[0].id, 'ord-desktop-1');

  // 3. Both have activity -> strictly picks newer updatedAt timestamp
  const newerMobileState = {
    ...placePaperOrder(desktopWithOrder, {
      id: 'ord-mobile-2',
      symbol: 'ETHUSDT',
      side: 'Sell',
      orderType: 'Market',
      qty: 1,
      entryPrice: 3100,
      livePrice: 3100,
      leverage: 5,
      takeProfit: 2950,
      stopLoss: 3200,
    }),
    updatedAt: 1_700_000_900_000,
  };
  const resolvedNewer = resolveMergedPaperAccount(desktopWithOrder, newerMobileState);
  assert.equal(resolvedNewer.shouldPushLocalToCloud, false);
  assert.equal(resolvedNewer.state.orders.length, 1);
  assert.equal(resolvedNewer.state.positions.length, 1);
  assert.equal(resolvedNewer.state.positions[0].symbol, 'ETHUSDT');
  assert.equal(resolvedNewer.state.updatedAt, 1_700_000_900_000);

  const sanitized = sanitizePaperAccountState(resolvedNewer.state);
  assert.ok(sanitized);
  assert.equal(sanitized.orders.length, 1);
  assert.equal(sanitized.positions.length, 1);
});

test('evaluatePaperAccountOnCandles triggers SL when subsequent candle wick pierces SL after Limit fill even if close recovers', () => {
  // Exact scenario reported on SHIB1000USDT:
  // Order filled at 08:11 on 0.003281 with SL 0.003256 (-$50 on 2,000,000 units),
  // 08:00 bar had an earlier wick (ignored because barStartMs <= openedAt),
  // 08:15 bar wicked down to 0.003220 (< SL) and bounced to close at 0.003298 (> entry).
  const t0800 = Date.UTC(2026, 11, 9, 8, 0, 0);
  const t0811 = Date.UTC(2026, 11, 9, 8, 11, 0);
  const t0815 = Date.UTC(2026, 11, 9, 8, 15, 0);

  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'shib-limit-1',
    symbol: 'SHIB1000USDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 2_000_000,
    entryPrice: 0.003281,
    livePrice: 0.00331,
    leverage: 10,
    takeProfit: 0.003356,
    stopLoss: 0.003256,
    nowMs: t0800 + 30_000,
  });

  // Live tick at 08:11 fills Limit at 0.003281
  const filled = evaluatePaperAccountOnPrice(acc, 'SHIB1000USDT', 0.00328, t0811);
  assert.equal(filled.changed, true);
  assert.equal(filled.next.positions.length, 1);
  assert.equal(filled.next.positions[0].openedAt, t0811);

  // Only creation bar (08:00) present initially -> must NOT false-trigger SL
  const onCreationBarOnly = evaluatePaperAccountOnCandles(filled.next, 'SHIB1000USDT', [
    {
      time: Math.floor(t0800 / 1000),
      startTimeMs: t0800,
      open: 0.00332,
      high: 0.00333,
      low: 0.00324,
      close: 0.003298,
    },
  ]);
  assert.equal(onCreationBarOnly.changed, false);
  assert.equal(onCreationBarOnly.next.positions.length, 1);

  // Subsequent 08:15 bar wicks down to 0.003220 (below 0.003256 SL) and recovers to 0.003298 -> MUST close on SL
  const afterNextBar = evaluatePaperAccountOnCandles(filled.next, 'SHIB1000USDT', [
    {
      time: Math.floor(t0800 / 1000),
      startTimeMs: t0800,
      open: 0.00332,
      high: 0.00333,
      low: 0.00324,
      close: 0.003298,
    },
    {
      time: Math.floor(t0815 / 1000),
      startTimeMs: t0815,
      open: 0.00329,
      high: 0.003305,
      low: 0.00322,
      close: 0.003298,
    },
  ]);

  assert.equal(afterNextBar.changed, true);
  assert.equal(afterNextBar.next.positions.length, 0);
  assert.equal(afterNextBar.next.history.length, 1);
  assert.equal(afterNextBar.next.history[0].reason, 'stop_loss');
  assert.equal(afterNextBar.next.history[0].exitPrice, 0.003256);
  assert.ok(Math.abs(afterNextBar.next.history[0].pnlUsd - -50) < 1e-6);
  assert.ok(Math.abs(afterNextBar.next.balanceUsd - 9_950) < 1e-6);
});

test('evaluatePaperAccountOnCandles catches same-bar resting Limit fill + SL wick conservatively', () => {
  const t0800 = Date.UTC(2026, 11, 9, 8, 0, 0);
  const t0815 = Date.UTC(2026, 11, 9, 8, 15, 0);

  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'ord-rest-same-bar',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.1,
    entryPrice: 90_000,
    livePrice: 91_000,
    leverage: 10,
    takeProfit: 93_000,
    stopLoss: 89_000,
    nowMs: t0800 + 60_000,
  });

  // Bar 08:15 opens strictly after order creation, dips through 90k Limit AND 89k SL, closes 91.5k
  const res = evaluatePaperAccountOnCandles(acc, 'BTCUSDT', [
    {
      time: Math.floor(t0815 / 1000),
      startTimeMs: t0815,
      open: 91_000,
      high: 91_800,
      low: 88_500,
      close: 91_500,
    },
  ]);

  assert.equal(res.changed, true);
  assert.equal(res.filledOrderIds.length, 1);
  assert.equal(res.closedPositionIds.length, 1);
  assert.equal(res.next.orders.length, 0);
  assert.equal(res.next.positions.length, 0);
  assert.equal(res.next.history[0].reason, 'stop_loss');
  assert.equal(res.next.history[0].exitPrice, 89_000);
  assert.equal(res.next.balanceUsd, 9_900);
});

test('updatePaperOrderLevels updates limit order quantity (qty) alongside TP/SL and ignores invalid quantities', () => {
  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'ord-qty-edit-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.25,
    entryPrice: 88_000,
    livePrice: 90_000,
    leverage: 10,
    takeProfit: 92_000,
    stopLoss: 86_500,
  });

  // Update order quantity to 0.75 and TP to 93,500
  const updated = updatePaperOrderLevels(acc, 'ord-qty-edit-1', {
    qty: 0.75,
    takeProfit: 93_500,
    stopLoss: 86_500,
  });
  assert.equal(updated.orders.length, 1);
  assert.equal(updated.orders[0].qty, 0.75);
  assert.equal(updated.orders[0].takeProfit, 93_500);
  assert.equal(updated.orders[0].stopLoss, 86_500);

  // Invalid non-positive qty should preserve existing qty
  const invalidQtyAttempt = updatePaperOrderLevels(updated, 'ord-qty-edit-1', {
    qty: -2,
  });
  assert.equal(invalidQtyAttempt.orders[0].qty, 0.75);

  // When limit order fills, position inherits the updated qty (0.75)
  const filled = evaluatePaperAccountOnPrice(updated, 'BTCUSDT', 87_950);
  assert.equal(filled.changed, true);
  assert.equal(filled.next.positions.length, 1);
  assert.equal(filled.next.positions[0].qty, 0.75);
});

test('evaluateLivePnlPulse triggers green and red pulsing glow classes on favorable and adverse price ticks', async () => {
  const { evaluateLivePnlPulse } = await import('../components/LivePnlPulseBadge.tsx');

  // Initial positive PnL without prior tick -> ambient green glow badge
  const initialGreen = evaluateLivePnlPulse(null, 42.5);
  assert.equal(initialGreen.tone, 'green');
  assert.equal(initialGreen.favorableTick, false);
  assert.ok(initialGreen.pulseClass.includes('sentinel-pnl-badge-green'));

  // Favorable tick in profit (+42.5 -> +58.0) -> green tick burst glow
  const favorableGreen = evaluateLivePnlPulse(42.5, 58.0);
  assert.equal(favorableGreen.tone, 'green');
  assert.equal(favorableGreen.favorableTick, true);
  assert.ok(favorableGreen.pulseClass.includes('sentinel-pnl-badge-tick-green'));

  // Favorable tick while still in loss (-30.0 -> -18.5) -> red tick burst glow
  const favorableRed = evaluateLivePnlPulse(-30.0, -18.5);
  assert.equal(favorableRed.tone, 'red');
  assert.equal(favorableRed.favorableTick, true);
  assert.ok(favorableRed.pulseClass.includes('sentinel-pnl-badge-tick-red'));

  // Adverse tick in loss (-18.5 -> -25.0) -> red tick burst glow
  const adverseRed = evaluateLivePnlPulse(-18.5, -25.0);
  assert.equal(adverseRed.tone, 'red');
  assert.equal(adverseRed.adverseTick, true);
  assert.ok(adverseRed.pulseClass.includes('sentinel-pnl-badge-tick-red'));
});

test('BybitPrivateClient.amendOrder sends POST /v5/order/amend with decimal-formatted qty', async () => {
  const { BybitPrivateClient } = await import('../../server/bybit/privateClient.ts');

  let capturedUrl = '';
  let capturedBody: Record<string, unknown> = {};
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    if (init?.body) {
      capturedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
    }
    return new Response(
      JSON.stringify({
        retCode: 0,
        retMsg: 'OK',
        result: { orderId: 'bybit-ord-999' },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  }) as typeof fetch;

  const client = new BybitPrivateClient(
    {
      apiKey: 'test-key',
      apiSecret: 'test-secret',
      testnet: true,
      environment: 'testnet',
    },
    mockFetch
  );

  const res = await client.amendOrder({
    symbol: 'BTCUSDT',
    orderId: 'bybit-ord-999',
    qty: 1.25,
  });

  assert.equal(res.orderId, 'bybit-ord-999');
  assert.ok(capturedUrl.endsWith('/v5/order/amend'));
  assert.equal(capturedBody.category, 'linear');
  assert.equal(capturedBody.symbol, 'BTCUSDT');
  assert.equal(capturedBody.orderId, 'bybit-ord-999');
  assert.equal(capturedBody.qty, '1.25');
});

test('buildPaperReconcileKlinePlan, combineReconcileCandles, and same-bar Limit fill + close TP work accurately', async () => {
  const {
    buildPaperReconcileKlinePlan,
    combineReconcileCandles,
    getEarliestPaperTargetTimestamp,
  } = await import('./paperTrading.ts');

  const nowMs = Date.UTC(2026, 11, 10, 12, 0, 0);
  // 2 hours old -> single 1m fetch
  const shortPlan = buildPaperReconcileKlinePlan(nowMs - 120 * 60_000, nowMs);
  assert.equal(shortPlan.length, 1);
  assert.equal(shortPlan[0].interval, '1');
  assert.equal(shortPlan[0].limit, 123);

  // 2 days old -> 15m coarse + 1m fine tail
  const longPlan = buildPaperReconcileKlinePlan(nowMs - 48 * 3_600_000, nowMs);
  assert.equal(longPlan.length, 2);
  assert.equal(longPlan[0].interval, '15');
  assert.equal(longPlan[1].interval, '1');
  assert.equal(longPlan[1].limit, 240);

  // combineReconcileCandles drops coarse bars that overlap the fine 1m window
  const combined = combineReconcileCandles(
    [
      { time: 1000, startTimeMs: 1_000_000, open: 10, high: 11, low: 9, close: 10.5 },
      { time: 2000, startTimeMs: 2_000_000, open: 10.5, high: 12, low: 10, close: 11 },
    ],
    [{ time: 1800, startTimeMs: 1_800_000, open: 10.4, high: 11.5, low: 10.2, close: 11.2 }]
  );
  assert.equal(combined.length, 2);
  assert.equal(combined[0].startTimeMs, 1_000_000);
  assert.equal(combined[1].startTimeMs, 1_800_000);

  // Same-bar Buy Limit fill + close >= TP (without touching SL) closes cleanly in take_profit
  const t0 = Date.UTC(2026, 11, 10, 10, 0, 0);
  const t1 = Date.UTC(2026, 11, 10, 10, 1, 0);
  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'ord-same-bar-tp',
    symbol: 'AAVEUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 10,
    entryPrice: 100,
    livePrice: 102,
    leverage: 10,
    takeProfit: 104,
    stopLoss: 97,
    nowMs: t0,
  });
  assert.equal(getEarliestPaperTargetTimestamp(acc, 'AAVEUSDT'), t0);
  assert.equal(getEarliestPaperTargetTimestamp(acc, 'BTCUSDT'), null);

  const res = evaluatePaperAccountOnCandles(
    acc,
    'AAVEUSDT',
    [{ time: Math.floor(t1 / 1000), startTimeMs: t1, open: 102, high: 105, low: 99.5, close: 104.5 }],
    t1 + 60_000
  );
  assert.equal(res.changed, true);
  assert.equal(res.next.orders.length, 0);
  assert.equal(res.next.positions.length, 0);
  assert.equal(res.next.history.length, 1);
  assert.equal(res.next.history[0].reason, 'take_profit');
  assert.equal(res.next.history[0].exitPrice, 104);
  assert.equal(res.next.balanceUsd, 10_040);
});

test('PaperTradingWorker fills and closes background Limit orders on any symbol and broadcasts updates without opening that chart', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { AppDatabase } = await import('../../server/db/database.ts');
  const { PaperTradingWorker } = await import('../../server/trading/paperTradingWorker.ts');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-paper-worker-'));
  const db = new AppDatabase(path.join(tmpDir, 'worker.sqlite'));
  try {
    const user = db.createUser('bg-paper@sentinel.test', 'Trader', 'hash123');
    const tCreated = Date.now() - 5 * 60_000;
    const tFillBar = tCreated + 60_000;
    const tExitBar = tCreated + 120_000;

    let initial = createDefaultPaperAccount(10_000);
    initial = placePaperOrder(initial, {
      id: 'bg-limit-aave',
      symbol: 'AAVEUSDT',
      side: 'Buy',
      orderType: 'Limit',
      qty: 10,
      entryPrice: 100,
      livePrice: 103,
      leverage: 10,
      takeProfit: 106,
      stopLoss: 97,
      nowMs: tCreated,
    });
    db.savePaperAccount(user.id, initial, tCreated);

    const pinnedTopicsHistory: string[][] = [];
    const sentMessages: Array<{ userId: string; payload: Record<string, unknown> }> = [];
    const fakeWsHub = {
      onTicker: () => () => {},
      onKline: () => () => {},
      onUpstreamReconnect: () => () => {},
      pinServerTopics: (_owner: string, topics: string[]) => {
        pinnedTopicsHistory.push([...topics]);
      },
      sendToUser: (uid: string, payload: Record<string, unknown>) => {
        sentMessages.push({ userId: uid, payload });
        return 1;
      },
    };

    const fakeRest = {
      getKlines: async ({ symbol }: { symbol: string }) => ({
        symbol,
        interval: '1' as const,
        klines: [
          {
            time: Math.floor(tFillBar / 1000),
            startTimeMs: tFillBar,
            open: 102,
            high: 103,
            low: 99.5,
            close: 101,
            volume: 100,
            turnover: 10_000,
          },
          {
            time: Math.floor(tExitBar / 1000),
            startTimeMs: tExitBar,
            open: 101,
            high: 106.5,
            low: 100.8,
            close: 103.5, // Retraced back below TP & above Limit so spot price alone would miss it!
            volume: 120,
            turnover: 12_000,
          },
        ],
        nextEndMs: null,
        hasMore: false,
      }),
    };

    const worker = new PaperTradingWorker(db, fakeRest as never, fakeWsHub as never);
    await worker.reconcileAllActiveSymbols();

    const updated = db.getPaperAccount(user.id);
    assert.ok(updated);
    assert.equal(updated.state.orders.length, 0, 'Resting Limit order must be filled in background');
    assert.equal(updated.state.positions.length, 0, 'TP exit must close position in background');
    assert.equal(updated.state.history.length, 1);
    assert.equal(updated.state.history[0].symbol, 'AAVEUSDT');
    assert.equal(updated.state.history[0].reason, 'take_profit');
    assert.equal(updated.state.balanceUsd, 10_060);

    // Server must immediately push the updated paper state to connected devices
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].userId, user.id);
    assert.equal(sentMessages[0].payload.type, 'paper_account_updated');

    // Once all orders/positions close, worker unpins the symbol cleanly
    assert.equal(worker.getActiveTrackedSymbolCount(), 0);
    assert.deepEqual(pinnedTopicsHistory[pinnedTopicsHistory.length - 1], []);
    worker.stop();
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('evaluateSymbolTaggedCandles blocks stale/cross-symbol bars from false-stopping an open position on symbol switch', async () => {
  const { evaluateSymbolTaggedCandles } = await import('./paperTrading.ts');

  const t1415 = Date.UTC(2026, 11, 10, 8, 45, 0);
  const t1430 = Date.UTC(2026, 11, 10, 9, 0, 0);

  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'near-long-1',
    symbol: 'NEARUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 377.7,
    entryPrice: 2.768,
    livePrice: 2.768,
    leverage: 10,
    takeProfit: 2.998,
    stopLoss: 2.702,
    nowMs: t1415,
  });
  assert.equal(acc.positions.length, 1);

  // Stale candles from previous chart symbol (e.g., XRPUSDT trading near 2.15 < 2.702)
  const staleOtherSymbolBars = [
    {
      time: Math.floor(t1415 / 1000),
      startTimeMs: t1415,
      open: 2.16,
      high: 2.18,
      low: 2.14,
      close: 2.15,
    },
    {
      time: Math.floor(t1430 / 1000),
      startTimeMs: t1430,
      open: 2.15,
      high: 2.17,
      low: 2.12,
      close: 2.16,
    },
  ];

  // Mismatched symbol tag must NEVER touch NEARUSDT's position or balance
  const blocked = evaluateSymbolTaggedCandles(
    acc,
    'NEARUSDT',
    'XRPUSDT',
    staleOtherSymbolBars,
    t1430 + 120_000,
    { klinesInterval: '15', targetInterval: '15' }
  );
  assert.equal(blocked.changed, false);
  assert.equal(blocked.next.positions.length, 1);
  assert.equal(blocked.next.history.length, 0);
  assert.equal(blocked.next.balanceUsd, 10_000);

  // Matching NEARUSDT candles that stay above SL keep the position cleanly open
  const nearBars = [
    {
      time: Math.floor(t1430 / 1000),
      startTimeMs: t1430,
      open: 2.769,
      high: 2.779,
      low: 2.767,
      close: 2.77,
    },
  ];
  const sameSymbol = evaluateSymbolTaggedCandles(
    acc,
    'NEARUSDT',
    'NEARUSDT',
    nearBars,
    t1430 + 120_000,
    { klinesInterval: '15', targetInterval: '15' }
  );
  assert.equal(sameSymbol.changed, false);
  assert.equal(sameSymbol.next.positions.length, 1);
});

test('evaluatePaperAccountOnLivePrices blocks stale cached prices from false take-profit exits and ignores pre-entry ticks', async () => {
  const { evaluatePaperAccountOnLivePrices } = await import('./paperTrading.ts');

  const tOrderCreated = Date.UTC(2026, 11, 10, 11, 10, 0);
  const tEntered = Date.UTC(2026, 11, 10, 11, 17, 0);
  const tNow = Date.UTC(2026, 11, 10, 11, 18, 0);

  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'near-tp-bug-repro',
    symbol: 'NEARUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 380,
    entryPrice: 2.768,
    livePrice: 2.785,
    leverage: 10,
    takeProfit: 3.04,
    stopLoss: 2.702,
    nowMs: tOrderCreated,
  });

  // Order fills on fresh live tick at 11:17 UTC
  const filled = evaluatePaperAccountOnPrice(acc, 'NEARUSDT', 2.767, tEntered, tEntered);
  assert.equal(filled.changed, true);
  assert.equal(filled.next.positions.length, 1);
  assert.equal(filled.next.positions[0].orderCreatedAt, tOrderCreated);
  assert.equal(filled.next.positions[0].openedAt, tEntered);

  // 1. Stale cached price from earlier session (3.080 > 3.040 TP) must NEVER close the open Long
  const staleCacheEval = evaluatePaperAccountOnLivePrices(
    filled.next,
    {
      NEARUSDT: {
        price: 3.08,
        receivedAtMs: tOrderCreated - 3_600_000, // 1 hour prior
      },
    },
    tNow
  );
  assert.equal(staleCacheEval.changed, false);
  assert.equal(staleCacheEval.next.positions.length, 1);
  assert.equal(staleCacheEval.next.history.length, 0);

  // 2. Price sample received BEFORE entry (even if within 120s staleness window) must NOT trigger exit
  const preEntrySampleEval = evaluatePaperAccountOnLivePrices(
    filled.next,
    {
      NEARUSDT: {
        price: 3.05,
        receivedAtMs: tEntered - 5_000,
      },
    },
    tNow
  );
  assert.equal(preEntrySampleEval.changed, false);
  assert.equal(preEntrySampleEval.next.positions.length, 1);

  // 3. Fresh live tick at 2.776 keeps position open without false TP
  const freshNeutral = evaluatePaperAccountOnLivePrices(
    filled.next,
    {
      NEARUSDT: {
        price: 2.776,
        receivedAtMs: tNow,
      },
    },
    tNow
  );
  assert.equal(freshNeutral.changed, false);
  assert.equal(freshNeutral.next.positions.length, 1);

  // 4. Genuine post-entry live tick reaching 3.042 closes at TP and preserves all 3 timestamps
  const tTpHit = tNow + 15 * 60_000;
  const genuineTp = evaluatePaperAccountOnLivePrices(
    filled.next,
    {
      NEARUSDT: {
        price: 3.042,
        receivedAtMs: tTpHit,
      },
    },
    tTpHit
  );
  assert.equal(genuineTp.changed, true);
  assert.equal(genuineTp.next.positions.length, 0);
  assert.equal(genuineTp.next.history.length, 1);
  assert.equal(genuineTp.next.history[0].reason, 'take_profit');
  assert.equal(genuineTp.next.history[0].orderCreatedAt, tOrderCreated);
  assert.equal(genuineTp.next.history[0].openedAt, tEntered);
  assert.equal(genuineTp.next.history[0].closedAt, tTpHit);
});

test('evaluatePaperAccountOnPrice never fills and closes a resting order on the exact same tick, and timing helpers format cleanly', async () => {
  const {
    formatPaperTradeTimestamp,
    getPaperExitTimingLabel,
  } = await import('./paperTrading.ts');

  const tCreated = Date.UTC(2026, 11, 10, 10, 0, 0);
  const tFill = Date.UTC(2026, 11, 10, 10, 5, 0);
  const tSl = Date.UTC(2026, 11, 10, 10, 8, 0);

  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'ord-same-tick-guard',
    symbol: 'SOLUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 10,
    entryPrice: 150,
    livePrice: 155,
    leverage: 10,
    takeProfit: 165,
    stopLoss: 145,
    nowMs: tCreated,
  });

  // Single tick drops straight to 144 (below both Limit 150 and SL 145):
  // Loop 1 runs on existing positions only; Loop 2 fills the resting order without closing it in the same 0ms call.
  const firstTick = evaluatePaperAccountOnPrice(acc, 'SOLUSDT', 144, tFill, tFill);
  assert.equal(firstTick.changed, true);
  assert.equal(firstTick.filledOrderIds.length, 1);
  assert.equal(firstTick.closedPositionIds.length, 0);
  assert.equal(firstTick.next.positions.length, 1);
  assert.equal(firstTick.next.positions[0].orderCreatedAt, tCreated);
  assert.equal(firstTick.next.positions[0].openedAt, tFill);

  // Subsequent tick after fill at 144.5 triggers SL cleanly with distinct timestamps
  const secondTick = evaluatePaperAccountOnPrice(firstTick.next, 'SOLUSDT', 144.5, tSl, tSl);
  assert.equal(secondTick.changed, true);
  assert.equal(secondTick.next.positions.length, 0);
  assert.equal(secondTick.next.history.length, 1);
  assert.equal(secondTick.next.history[0].reason, 'stop_loss');
  assert.equal(secondTick.next.history[0].orderCreatedAt, tCreated);
  assert.equal(secondTick.next.history[0].openedAt, tFill);
  assert.equal(secondTick.next.history[0].closedAt, tSl);

  assert.equal(getPaperExitTimingLabel('take_profit'), "TP'ed");
  assert.equal(getPaperExitTimingLabel('stop_loss'), "SL'ed");
  assert.equal(getPaperExitTimingLabel('manual'), 'Closed');

  const utcFormatted = formatPaperTradeTimestamp(Date.UTC(2026, 11, 10, 11, 15, 30), 'UTC');
  assert.ok(utcFormatted.includes('11:15:30'), `Expected UTC time in "${utcFormatted}"`);

  const istFormatted = formatPaperTradeTimestamp(Date.UTC(2026, 11, 10, 11, 15, 30), 'Asia/Kolkata');
  assert.ok(istFormatted.includes('16:45:30'), `Expected IST time in "${istFormatted}"`);
});

test('moving SL to BE on a profitable position never retroactively closes on entry/historical candles, and triggers only on future ticks/bars', async () => {
  const { roundBreakevenPriceToTick, computePositionCommissionAndBreakeven } = await import(
    './positionFees.ts'
  );

  const tEntry = Date.UTC(2026, 11, 11, 14, 30, 0);
  const tDipBar = Date.UTC(2026, 11, 11, 14, 35, 0);
  const tRallyBar = Date.UTC(2026, 11, 11, 15, 15, 0);
  const tClickBe = Date.UTC(2026, 11, 11, 15, 19, 44);
  const tFutureSafeBar = Date.UTC(2026, 11, 11, 15, 20, 0);
  const tFutureBeHitBar = Date.UTC(2026, 11, 11, 15, 25, 0);

  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'ltc-be-regression',
    symbol: 'LTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 20,
    entryPrice: 36.75,
    livePrice: 36.75,
    leverage: 10,
    takeProfit: 38.05,
    stopLoss: 36.35,
    nowMs: tEntry,
  });

  // Price rallies to 37.79 (~1:3 profit). User clicks BE -> Yes.
  const feeMetrics = computePositionCommissionAndBreakeven({
    side: 'Buy',
    entryPrice: 36.75,
    qty: 20,
    markPrice: 37.79,
    commissionRatePct: 0.03,
  });
  const bePrice = roundBreakevenPriceToTick(feeMetrics.breakevenPrice, 'Buy', 0.01, 2);
  assert.equal(bePrice, 36.78);

  // Verify SHORT tick rounding rounds down conservatively to exact tickSize too
  const shortBe = roundBreakevenPriceToTick(36.728, 'Sell', 0.01, 2);
  assert.equal(shortBe, 36.72);

  acc = updatePaperPositionLevels(acc, 'ltc-be-regression', { stopLoss: bePrice }, 37.79, tClickBe);
  assert.equal(acc.positions.length, 1);
  assert.equal(acc.positions[0].stopLoss, 36.78);
  assert.equal(acc.positions[0].stopLossUpdatedAt, tClickBe);
  assert.equal(acc.positions[0].takeProfit, 38.05);
  assert.equal(acc.positions[0].takeProfitUpdatedAt, undefined);

  // Historical reconciliation runs immediately after BE click with bars from entry -> now,
  // including the post-entry dip bar (low 36.68 <= 36.78 BE) and the in-progress 15:15 bar.
  const histReconcile = evaluatePaperAccountOnCandles(
    acc,
    'LTCUSDT',
    [
      { time: tEntry / 1000, startTimeMs: tEntry, open: 36.75, high: 36.85, low: 36.70, close: 36.74 },
      { time: tDipBar / 1000, startTimeMs: tDipBar, open: 36.74, high: 37.10, low: 36.68, close: 37.05 },
      { time: tRallyBar / 1000, startTimeMs: tRallyBar, open: 37.50, high: 37.98, low: 36.76, close: 37.79 },
    ],
    tClickBe + 500
  );
  assert.equal(histReconcile.changed, false);
  assert.equal(histReconcile.next.positions.length, 1);
  assert.equal(histReconcile.next.positions[0].stopLoss, 36.78);
  assert.equal(histReconcile.next.history.length, 0);

  // A stale price tick timestamped BEFORE tClickBe cannot trigger the newly moved BE SL
  const staleTick = evaluatePaperAccountOnPrice(
    histReconcile.next,
    'LTCUSDT',
    36.76,
    tClickBe + 1000,
    tClickBe - 5000
  );
  assert.equal(staleTick.changed, false);
  assert.equal(staleTick.next.positions.length, 1);

  // Future bar after BE click stays above BE -> remains open
  const safeFuture = evaluatePaperAccountOnCandles(
    histReconcile.next,
    'LTCUSDT',
    [
      {
        time: tFutureSafeBar / 1000,
        startTimeMs: tFutureSafeBar,
        open: 37.79,
        high: 37.95,
        low: 37.40,
        close: 37.65,
      },
    ],
    tFutureSafeBar + 60_000
  );
  assert.equal(safeFuture.changed, false);
  assert.equal(safeFuture.next.positions.length, 1);

  // Future bar after BE click pulls back to BE (36.78) -> closes cleanly at BE on the future bar!
  const hitFuture = evaluatePaperAccountOnCandles(
    safeFuture.next,
    'LTCUSDT',
    [
      {
        time: tFutureBeHitBar / 1000,
        startTimeMs: tFutureBeHitBar,
        open: 37.10,
        high: 37.12,
        low: 36.74,
        close: 36.85,
      },
    ],
    tFutureBeHitBar + 60_000
  );
  assert.equal(hitFuture.changed, true);
  assert.equal(hitFuture.next.positions.length, 0);
  assert.equal(hitFuture.next.history.length, 1);
  assert.equal(hitFuture.next.history[0].reason, 'stop_loss');
  assert.equal(hitFuture.next.history[0].exitPrice, 36.78);
  assert.ok(hitFuture.next.history[0].closedAt > tFutureBeHitBar);
});

test('paper account storage isolates users, ignores legacy global orders, and stays empty when signed out', () => {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };

  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { localStorage: mockLocalStorage };
  try {
    // Seed a legacy global key with an active order (simulating pre-isolation data)
    const legacyAccount = placePaperOrder(createDefaultPaperAccount(10_000), {
      id: 'legacy-ord-1',
      symbol: 'BTCUSDT',
      side: 'Buy',
      orderType: 'Limit',
      qty: 0.1,
      entryPrice: 60_000,
      livePrice: 61_000,
      leverage: 10,
      takeProfit: 63_000,
      stopLoss: 59_000,
      nowMs: 1_700_000_000_000,
    });
    mockLocalStorage.setItem(PAPER_ACCOUNT_STORAGE_KEY, JSON.stringify(legacyAccount));

    // Signed-out visitors must see an empty default account and never inherit legacy/default orders
    const signedOut = loadPaperAccount();
    assert.equal(signedOut.orders.length, 0);
    assert.equal(signedOut.positions.length, 0);
    assert.equal(signedOut.history.length, 0);
    assert.equal(loadPaperAccount(null).orders.length, 0);
    assert.equal(loadPaperAccount('   ').orders.length, 0);

    // Saving while signed out must be a no-op
    savePaperAccount(legacyAccount, null);
    assert.equal(store.size, 1);

    // Two distinct accounts must stay strictly isolated from each other and from the legacy key
    const acctA = placePaperOrder(createDefaultPaperAccount(10_000), {
      id: 'user-a-ord',
      symbol: 'ETHUSDT',
      side: 'Buy',
      orderType: 'Market',
      qty: 1,
      entryPrice: 3_000,
      livePrice: 3_000,
      leverage: 10,
      takeProfit: 3_300,
      stopLoss: 2_900,
      nowMs: 1_700_000_010_000,
    });
    const acctB = placePaperOrder(createDefaultPaperAccount(10_000), {
      id: 'user-b-ord',
      symbol: 'SOLUSDT',
      side: 'Sell',
      orderType: 'Limit',
      qty: 5,
      entryPrice: 180,
      livePrice: 175,
      leverage: 10,
      takeProfit: 165,
      stopLoss: 188,
      nowMs: 1_700_000_020_000,
    });

    savePaperAccount(acctA, 'user-a');
    savePaperAccount(acctB, 'user-b');
    assert.notEqual(getPaperAccountStorageKey('user-a'), getPaperAccountStorageKey('user-b'));

    const loadedA = loadPaperAccount('user-a');
    const loadedB = loadPaperAccount('user-b');
    const loadedC = loadPaperAccount('user-c');

    assert.equal(loadedA.positions.length, 1);
    assert.equal(loadedA.positions[0].id, 'user-a-ord');
    assert.equal(loadedA.orders.length, 0);

    assert.equal(loadedB.positions.length, 0);
    assert.equal(loadedB.orders.length, 1);
    assert.equal(loadedB.orders[0].id, 'user-b-ord');

    assert.equal(loadedC.positions.length, 0);
    assert.equal(loadedC.orders.length, 0);

    // Clearing legacy key must leave scoped user accounts intact
    clearLegacyGlobalPaperAccount();
    assert.equal(mockLocalStorage.getItem(PAPER_ACCOUNT_STORAGE_KEY), null);
    assert.equal(loadPaperAccount('user-a').positions.length, 1);
    assert.equal(loadPaperAccount('user-b').orders.length, 1);

    // Clearing user-a must leave user-b intact
    clearPaperAccount('user-a');
    assert.equal(loadPaperAccount('user-a').positions.length, 0);
    assert.equal(loadPaperAccount('user-b').orders.length, 1);
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test('resolvePaperAccountStorageOwner prefers immutable Firebase UID across backend user UUID resets while keeping guests isolated', () => {
  assert.equal(resolvePaperAccountStorageOwner(null, null), null);
  assert.equal(resolvePaperAccountStorageOwner('  ', '  '), null);
  assert.equal(resolvePaperAccountStorageOwner('uuid-deploy-1', 'fb-uid-123'), 'fb:fb-uid-123');
  assert.equal(resolvePaperAccountStorageOwner('uuid-deploy-2', 'fb-uid-123'), 'fb:fb-uid-123');
  assert.notEqual(
    resolvePaperAccountStorageOwner('uuid-deploy-1', 'fb-uid-a'),
    resolvePaperAccountStorageOwner('uuid-deploy-1', 'fb-uid-b')
  );
  assert.equal(resolvePaperAccountStorageOwner('local-email-user', null), 'local-email-user');
});

test('shouldPersistPaperToWorkspace blocks blank unhydrated accounts from overwriting cloud history while allowing activity and explicit resets', () => {
  const blank = createDefaultPaperAccount(DEFAULT_PAPER_BALANCE_USD, 0);
  assert.equal(shouldPersistPaperToWorkspace(blank, false, false), false);
  assert.equal(shouldPersistPaperToWorkspace(blank, true, false), false);
  assert.equal(shouldPersistPaperToWorkspace(blank, true, true), true);

  const resetWithTs = createDefaultPaperAccount(DEFAULT_PAPER_BALANCE_USD, 1_700_000_000_000);
  assert.equal(shouldPersistPaperToWorkspace(resetWithTs, true, false), true);
  assert.equal(shouldPersistPaperToWorkspace(resetWithTs, false, false), false);

  const active = placePaperOrder(blank, {
    id: 'ord-deploy-keep',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.1,
    entryPrice: 60000,
    livePrice: 61000,
    leverage: 10,
    takeProfit: 65000,
    stopLoss: 59000,
    nowMs: 1_700_000_001_000,
  });
  assert.equal(shouldPersistPaperToWorkspace(active, false, false), false);
  assert.equal(shouldPersistPaperToWorkspace(active, true, false), true);
});

test('history retains up to MAX_PAPER_HISTORY (200) closed trades instead of truncating at 80', () => {
  let acc = createDefaultPaperAccount(10_000, 1_700_000_000_000);
  const seedHistory = Array.from({ length: 120 }, (_, i) => ({
    id: `hist-seed-${i}`,
    symbol: 'BTCUSDT',
    side: 'Buy' as const,
    qty: 0.01,
    entryPrice: 60000,
    exitPrice: 60500,
    leverage: 10,
    pnlUsd: 5,
    reason: 'take_profit' as const,
    openedAt: 1_700_000_000_000 - (i + 1) * 60_000,
    closedAt: 1_700_000_000_000 - i * 60_000,
  }));
  acc = { ...acc, history: seedHistory };
  acc = placePaperOrder(acc, {
    id: 'pos-new-121',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 1,
    entryPrice: 3000,
    livePrice: 3000,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
    nowMs: 1_700_000_010_000,
  });
  acc = closePaperPosition(acc, 'pos-new-121', 3100, 'manual', 1_700_000_020_000);
  assert.equal(MAX_PAPER_HISTORY, 200);
  assert.equal(acc.history.length, 121);
  assert.equal(acc.history[0].id, 'pos-new-121');
  assert.equal(acc.history[120].id, 'hist-seed-119');
});

test('reconcilePaperAccountState unions history & executions by ID, prevents closed trade resurrection, and avoids double-counting PnL', () => {
  const closedByServer = {
    id: 'pos-srv-closed',
    symbol: 'SOLUSDT',
    side: 'Buy' as const,
    qty: 10,
    entryPrice: 150,
    exitPrice: 165,
    leverage: 5,
    pnlUsd: 150,
    reason: 'take_profit' as const,
    openedAt: 1_700_000_010_000,
    closedAt: 1_700_000_050_000,
  };
  const olderTruncated = {
    id: 'hist-older-99',
    symbol: 'BTCUSDT',
    side: 'Sell' as const,
    qty: 0.1,
    entryPrice: 65000,
    exitPrice: 64000,
    leverage: 10,
    pnlUsd: 100,
    reason: 'take_profit' as const,
    openedAt: 1_699_999_000_000,
    closedAt: 1_699_999_050_000,
  };

  // Server has closed SOL position + older BTC trade that a stale/truncated client lacked
  const serverExisting = {
    ...createDefaultPaperAccount(10_000, 1_700_000_050_000),
    balanceUsd: 10_250,
    positions: [],
    orders: [],
    history: [closedByServer, olderTruncated],
    executions: [
      {
        id: 'exec-srv-exit',
        broker: 'paper' as const,
        symbol: 'SOLUSDT',
        side: 'Sell' as const,
        action: 'exit' as const,
        qty: 10,
        price: 165,
        execTimeMs: 1_700_000_050_000,
        reason: 'take_profit' as const,
        pnlUsd: 150,
      },
    ],
  };

  // Stale client still holds pos-srv-closed open, lacks olderTruncated (already reflected in client balance 10_100), and adds a new Limit order
  const staleClient = {
    ...createDefaultPaperAccount(10_000, 1_700_000_060_000),
    balanceUsd: 10_100,
    positions: [
      {
        id: 'pos-srv-closed',
        symbol: 'SOLUSDT',
        side: 'Buy' as const,
        qty: 10,
        entryPrice: 150,
        leverage: 5,
        takeProfit: 165,
        stopLoss: 145,
        openedAt: 1_700_000_010_000,
      },
    ],
    orders: [
      {
        id: 'ord-new-client',
        symbol: 'ETHUSDT',
        side: 'Buy' as const,
        orderType: 'Limit' as const,
        qty: 1,
        price: 2900,
        leverage: 10,
        takeProfit: 3200,
        stopLoss: 2800,
        createdAt: 1_700_000_060_000,
      },
    ],
    history: [],
    executions: [],
  };

  const merged = reconcilePaperAccountState(staleClient, serverExisting);
  assert.equal(merged.positions.length, 0);
  assert.equal(merged.orders.length, 1);
  assert.equal(merged.orders[0].id, 'ord-new-client');
  assert.equal(merged.history.length, 2);
  assert.equal(merged.history[0].id, 'pos-srv-closed');
  assert.equal(merged.history[1].id, 'hist-older-99');
  assert.equal(merged.executions?.length, 1);
  // Balance adds +150 for pos-srv-closed (was still open on client), NOT +100 for olderTruncated
  assert.equal(merged.balanceUsd, 10_250);

  // Explicit newer blank reset clears state cleanly
  const resetState = createDefaultPaperAccount(10_000, 1_700_000_100_000);
  const afterReset = resolveMergedPaperAccount(serverExisting, resetState);
  assert.equal(afterReset.state.history.length, 0);
  assert.equal(afterReset.state.balanceUsd, 10_000);
});

test('resolveMergedPaperAccount and reconcilePaperAccountState preserve concurrent open orders and positions across devices even with clock skew', () => {
  const base = createDefaultPaperAccount(10_000, 1_700_000_000_000);

  // Device A (server) has an open XVSUSDT limit order and an open BTC position
  let serverAcc = placePaperOrder(base, {
    id: 'ord-xvs-desktop',
    symbol: 'XVSUSDT',
    side: 'Sell',
    orderType: 'Limit',
    qty: 100,
    entryPrice: 2.27,
    livePrice: 2.13,
    leverage: 10,
    takeProfit: 2.14,
    stopLoss: 2.33,
    nowMs: 1_700_000_010_000,
  });
  serverAcc = placePaperOrder(serverAcc, {
    id: 'pos-btc-desktop',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.1,
    entryPrice: 60_000,
    livePrice: 60_000,
    leverage: 10,
    takeProfit: 63_000,
    stopLoss: 58_500,
    nowMs: 1_700_000_020_000,
  });

  // Device B (mobile with +60s clock skew) places its own ETHUSDT limit order before seeing XVSUSDT/BTCUSDT
  const mobileAcc = placePaperOrder(base, {
    id: 'ord-eth-mobile',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 2,
    entryPrice: 2_800,
    livePrice: 2_950,
    leverage: 10,
    takeProfit: 3_100,
    stopLoss: 2_700,
    nowMs: 1_700_000_080_000,
  });

  // Even though mobile updatedAt > server updatedAt, BOTH orders and the open BTC position survive
  const merged = resolveMergedPaperAccount(mobileAcc, serverAcc);
  assert.equal(merged.shouldPushLocalToCloud, true);
  assert.deepEqual(
    merged.state.orders.map((o) => o.id).sort(),
    ['ord-eth-mobile', 'ord-xvs-desktop']
  );
  assert.deepEqual(merged.state.positions.map((p) => p.id), ['pos-btc-desktop']);

  // Also test primary winning on level edits for the same order ID while preserving secondary-only orders
  const desktopEdited = updatePaperOrderLevels(serverAcc, 'ord-xvs-desktop', {
    price: 2.28,
    takeProfit: 2.12,
  });
  const mergedWithEdit = reconcilePaperAccountState(desktopEdited, mobileAcc);
  const editedOrd = mergedWithEdit.orders.find((o) => o.id === 'ord-xvs-desktop');
  assert.equal(editedOrd?.price, 2.28);
  assert.equal(editedOrd?.takeProfit, 2.12);
  assert.ok(mergedWithEdit.orders.some((o) => o.id === 'ord-eth-mobile'));
});

test('explicit cancelPaperOrder, cancelAllPaperOrders, and OCO sibling cancel never resurrect from stale snapshots', () => {
  let acc = createDefaultPaperAccount(10_000, 1_700_000_000_000);
  acc = placePaperOrder(acc, {
    id: 'ord-keep',
    symbol: 'XVSUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 50,
    entryPrice: 2.0,
    livePrice: 2.15,
    leverage: 10,
    takeProfit: 2.3,
    stopLoss: 1.9,
    nowMs: 1_700_000_010_000,
  });
  acc = placePaperOrder(acc, {
    id: 'ord-cancel-me',
    symbol: 'SOLUSDT',
    side: 'Sell',
    orderType: 'Limit',
    qty: 5,
    entryPrice: 180,
    livePrice: 160,
    leverage: 10,
    takeProfit: 150,
    stopLoss: 190,
    nowMs: 1_700_000_020_000,
  });

  // Stale desktop snapshot still has ord-cancel-me AND concurrently added ord-new-desktop
  const staleRemoteWithConcurrent = placePaperOrder(acc, {
    id: 'ord-new-desktop',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.1,
    entryPrice: 58_000,
    livePrice: 60_000,
    leverage: 10,
    takeProfit: 62_000,
    stopLoss: 57_000,
    nowMs: 1_700_000_030_000,
  });

  // Mobile cancels ord-cancel-me cleanly
  const mobileCancelled = cancelPaperOrder(acc, 'ord-cancel-me');
  assert.equal(mobileCancelled.orders.length, 1);
  assert.ok((mobileCancelled.cancelledOrderIds?.['ord-cancel-me'] ?? 0) > 0);

  // Merge: ord-cancel-me stays deleted, while ord-keep and ord-new-desktop remain active
  const mergedSingle = resolveMergedPaperAccount(mobileCancelled, staleRemoteWithConcurrent);
  assert.deepEqual(
    mergedSingle.state.orders.map((o) => o.id).sort(),
    ['ord-keep', 'ord-new-desktop']
  );

  // Bulk cancel clears all orders currently held and prevents stale resurrection
  const bulkCleared = cancelAllPaperOrders(acc);
  assert.equal(bulkCleared.orders.length, 0);
  const mergedBulk = reconcilePaperAccountState(bulkCleared, acc);
  assert.equal(mergedBulk.orders.length, 0);

  // OCO sibling cancellation records tombstone so stale snapshot cannot resurrect filled sibling
  const ocoRes = placePaperOcoOrders(createDefaultPaperAccount(10_000, 1_700_000_000_000), {
    ocoGroupId: 'oco-sync-1',
    symbol: 'BTCUSDT',
    leverage: 10,
    livePrice: 60_000,
    nowMs: 1_700_000_005_000,
    primary: {
      id: 'oco-buy',
      side: 'Buy',
      orderType: 'Limit',
      qty: 0.1,
      entryPrice: 59_000,
      takeProfit: 62_000,
      stopLoss: 58_000,
    },
    secondary: {
      id: 'oco-sell',
      side: 'Sell',
      orderType: 'Stop',
      qty: 0.1,
      entryPrice: 57_000,
      takeProfit: 54_000,
      stopLoss: 58_500,
    },
  });
  assert.equal(ocoRes.placed, true);
  const filledOco = evaluatePaperAccountOnPrice(
    ocoRes.next,
    'BTCUSDT',
    58_900,
    1_700_000_050_000,
    1_700_000_050_000
  );
  assert.equal(filledOco.changed, true);
  assert.equal(filledOco.next.positions.length, 1);
  assert.equal(filledOco.next.orders.length, 0);
  assert.ok((filledOco.next.cancelledOrderIds?.['oco-sell'] ?? 0) > 0);

  const reconciledOco = reconcilePaperAccountState(filledOco.next, ocoRes.next);
  assert.equal(reconciledOco.orders.length, 0);
  assert.equal(reconciledOco.positions.length, 1);
});

test('reconcilePaperAccountState adopts filled position from server and removes duplicate pending order even when stale client has newer updatedAt', () => {
  const placed = placePaperOrder(createDefaultPaperAccount(10_000, 1_700_000_000_000), {
    id: 'ord-fill-race',
    symbol: 'XVSUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 100,
    entryPrice: 2.1,
    livePrice: 2.2,
    leverage: 10,
    takeProfit: 2.4,
    stopLoss: 2.0,
    nowMs: 1_700_000_010_000,
  });

  // Server worker filled ord-fill-race into an open position
  const serverFilled = evaluatePaperAccountOnPrice(
    placed,
    'XVSUSDT',
    2.09,
    1_700_000_020_000,
    1_700_000_020_000
  );
  assert.equal(serverFilled.changed, true);
  assert.equal(serverFilled.next.positions.length, 1);
  assert.equal(serverFilled.next.orders.length, 0);

  // Stale client still has ord-fill-race pending with higher clock-skew updatedAt
  const staleClientWithSkew = {
    ...placed,
    updatedAt: 1_700_000_090_000,
  };

  const merged = resolveMergedPaperAccount(staleClientWithSkew, serverFilled.next);
  assert.equal(merged.state.positions.length, 1);
  assert.equal(merged.state.positions[0].id, 'ord-fill-race');
  assert.equal(merged.state.orders.length, 0);
});

test('getCanonicalPaperExecutionKey and dedupePaperExecutions collapse legacy full exits while preserving partial exits', () => {
  // Full-exit canonicalization (large and small timestamps)
  assert.equal(getCanonicalPaperExecutionKey('pp-nmr-1-exit'), 'pp-nmr-1-exit');
  assert.equal(
    getCanonicalPaperExecutionKey('pp-nmr-1-exit-1766408220001'),
    'pp-nmr-1-exit'
  );
  assert.equal(
    getCanonicalPaperExecutionKey('pp-nmr-1-exit-1766408220001-1766408225432'),
    'pp-nmr-1-exit'
  );
  assert.equal(getCanonicalPaperExecutionKey('pos-1-exit-2000'), 'pos-1-exit');
  assert.equal(getCanonicalPaperExecutionKey('pos-1-exit-2000-2005'), 'pos-1-exit');

  // Entry, partial exits, and unrelated IDs remain untouched
  assert.equal(getCanonicalPaperExecutionKey('pp-nmr-1-entry'), 'pp-nmr-1-entry');
  assert.equal(
    getCanonicalPaperExecutionKey('pp-nmr-1-part-exit-1766408000000'),
    'pp-nmr-1-part-exit-1766408000000'
  );
  assert.equal(
    getCanonicalPaperExecutionKey('pp-nmr-1-part-exit-100-200'),
    'pp-nmr-1-part-exit-100-200'
  );
  assert.equal(getCanonicalPaperExecutionKey('pp-nmr-1-part-exit'), 'pp-nmr-1-part-exit');
  assert.equal(getCanonicalPaperExecutionKey('exec-srv-exit'), 'exec-srv-exit');

  // Collapse 3 identical legacy NMRUSDT TP exits + preserve 2 distinct partial exits
  const history = [
    {
      id: 'pp-nmr-1',
      symbol: 'NMRUSDT',
      side: 'Buy' as const,
      qty: 1162,
      entryPrice: 8.552,
      exitPrice: 8.731,
      leverage: 10,
      pnlUsd: 208,
      reason: 'take_profit' as const,
      orderCreatedAt: 1_766_393_682_000,
      openedAt: 1_766_396_864_000,
      closedAt: 1_766_408_220_001,
    },
  ];
  const rawExecs = [
    {
      id: 'pp-nmr-1-exit-1766408220099',
      broker: 'paper' as const,
      symbol: 'NMRUSDT',
      side: 'Sell' as const,
      action: 'exit' as const,
      qty: 1162,
      price: 8.731,
      execTimeMs: 1_766_408_220_099,
      reason: 'take_profit' as const,
      pnlUsd: 208,
    },
    {
      id: 'pp-nmr-1-exit-1766408220001-1766408225432',
      broker: 'paper' as const,
      symbol: 'NMRUSDT',
      side: 'Sell' as const,
      action: 'exit' as const,
      qty: 1162,
      price: 8.731,
      execTimeMs: 1_766_408_220_001,
      reason: 'take_profit' as const,
      pnlUsd: 208,
    },
    {
      id: 'pp-nmr-1-exit-1766408220001-1766408226999',
      broker: 'paper' as const,
      symbol: 'NMRUSDT',
      side: 'Sell' as const,
      action: 'exit' as const,
      qty: 1162,
      price: 8.731,
      execTimeMs: 1_766_408_220_001,
      reason: 'take_profit' as const,
      pnlUsd: 208,
    },
    {
      id: 'pp-nmr-1-part-exit-1766400000000',
      broker: 'paper' as const,
      symbol: 'NMRUSDT',
      side: 'Sell' as const,
      action: 'exit' as const,
      qty: 200,
      price: 8.65,
      execTimeMs: 1_766_400_000_000,
      reason: 'manual' as const,
      pnlUsd: 19.6,
    },
    {
      id: 'pp-nmr-1-part-exit-1766403600000',
      broker: 'paper' as const,
      symbol: 'NMRUSDT',
      side: 'Sell' as const,
      action: 'exit' as const,
      qty: 150,
      price: 8.7,
      execTimeMs: 1_766_403_600_000,
      reason: 'manual' as const,
      pnlUsd: 22.2,
    },
  ];

  const deduped = dedupePaperExecutions(rawExecs, history);
  assert.equal(deduped.length, 3);
  assert.equal(deduped[0].id, 'pp-nmr-1-exit');
  // Winner matched history.closedAt (1_766_408_220_001) instead of live tick (1_766_408_220_099)
  assert.equal(deduped[0].execTimeMs, 1_766_408_220_001);
  assert.equal(deduped[1].id, 'pp-nmr-1-part-exit-1766403600000');
  assert.equal(deduped[2].id, 'pp-nmr-1-part-exit-1766400000000');

  // Without history, colliding legacy entries prefer already-canonical ID, else earliest execTimeMs
  const withCanonical = mergePaperExecutionsById(
    [
      {
        id: 'pos-a-exit-5000',
        broker: 'paper',
        symbol: 'BTCUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 1,
        price: 100,
        execTimeMs: 5000,
      },
    ],
    [
      {
        id: 'pos-a-exit',
        broker: 'paper',
        symbol: 'BTCUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 1,
        price: 101,
        execTimeMs: 5001,
      },
    ]
  );
  assert.equal(withCanonical.length, 1);
  assert.equal(withCanonical[0].id, 'pos-a-exit');
  assert.equal(withCanonical[0].price, 101);

  const primaryCanonicalWins = mergePaperExecutionsById(
    [
      {
        id: 'pos-b-exit',
        broker: 'paper',
        symbol: 'BTCUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 1,
        price: 200,
        execTimeMs: 6000,
      },
    ],
    [
      {
        id: 'pos-b-exit',
        broker: 'paper',
        symbol: 'BTCUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 1,
        price: 199,
        execTimeMs: 5999,
      },
    ]
  );
  assert.equal(primaryCanonicalWins.length, 1);
  assert.equal(primaryCanonicalWins[0].price, 200);
});

test('all full-close paths emit canonical ${id}-exit and multi-device closes never duplicate executions', () => {
  const base = createDefaultPaperAccount(10_000, 1_700_000_000_000);
  const opened = placePaperOrder(base, {
    id: 'pp-canon-1',
    symbol: 'NMRUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 100,
    entryPrice: 8.5,
    livePrice: 8.5,
    leverage: 10,
    takeProfit: 8.7,
    stopLoss: 8.3,
    nowMs: 1_700_000_001_000,
  });

  // closePaperPosition
  const closedManual = closePaperPosition(opened, 'pp-canon-1', 8.6, 'manual', 1_700_000_010_000);
  assert.equal(closedManual.executions?.find((e) => e.action === 'exit')?.id, 'pp-canon-1-exit');

  // closeAllPaperPositionsForSymbol
  const closedAll = closeAllPaperPositionsForSymbol(opened, 'NMRUSDT', 8.6, 1_700_000_010_000);
  assert.equal(closedAll.executions?.find((e) => e.action === 'exit')?.id, 'pp-canon-1-exit');

  // evaluatePaperAccountOnPrice (two devices ticking at different ms)
  const devAPrice = evaluatePaperAccountOnPrice(
    opened,
    'NMRUSDT',
    8.72,
    1_700_000_020_100,
    1_700_000_020_100
  );
  const devBPrice = evaluatePaperAccountOnPrice(
    opened,
    'NMRUSDT',
    8.73,
    1_700_000_020_950,
    1_700_000_020_950
  );
  assert.equal(devAPrice.next.executions?.find((e) => e.action === 'exit')?.id, 'pp-canon-1-exit');
  assert.equal(devBPrice.next.executions?.find((e) => e.action === 'exit')?.id, 'pp-canon-1-exit');

  // evaluatePaperAccountOnCandles (server worker + web + mobile hitting the same 1m bar at different nowMs)
  const bar = { time: 1_700_000_060, startTimeMs: 1_700_000_060_000, open: 8.55, high: 8.75, low: 8.54, close: 8.73 };
  const workerCandle = evaluatePaperAccountOnCandles(opened, 'NMRUSDT', [bar], 1_700_000_065_000);
  const webCandle = evaluatePaperAccountOnCandles(opened, 'NMRUSDT', [bar], 1_700_000_066_500);
  const mobileCandle = evaluatePaperAccountOnCandles(opened, 'NMRUSDT', [bar], 1_700_000_068_200);
  assert.equal(workerCandle.next.executions?.find((e) => e.action === 'exit')?.id, 'pp-canon-1-exit');
  assert.equal(webCandle.next.executions?.find((e) => e.action === 'exit')?.id, 'pp-canon-1-exit');
  assert.equal(mobileCandle.next.executions?.find((e) => e.action === 'exit')?.id, 'pp-canon-1-exit');

  const mergedAll = reconcilePaperAccountState(
    reconcilePaperAccountState(workerCandle.next, webCandle.next),
    mobileCandle.next
  );
  assert.equal(mergedAll.history.length, 1);
  assert.equal(mergedAll.executions?.filter((e) => e.action === 'exit').length, 1);
  assert.equal(mergedAll.executions?.filter((e) => e.action === 'entry').length, 1);

  // Same-bar Limit fill + SL / TP branches in evaluatePaperAccountOnCandles
  const restSl = placePaperOrder(base, {
    id: 'pp-sb-sl',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.1,
    entryPrice: 60_000,
    livePrice: 61_000,
    leverage: 10,
    takeProfit: 63_000,
    stopLoss: 59_000,
    nowMs: 1_700_000_001_000,
  });
  const sbSl = evaluatePaperAccountOnCandles(
    restSl,
    'BTCUSDT',
    [{ time: 1_700_000_060, startTimeMs: 1_700_000_060_000, open: 60_500, high: 60_600, low: 58_800, close: 59_200 }],
    1_700_000_070_000
  );
  assert.equal(sbSl.next.executions?.find((e) => e.action === 'exit')?.id, 'pp-sb-sl-exit');

  const restTp = placePaperOrder(base, {
    id: 'pp-sb-tp',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.1,
    entryPrice: 60_000,
    livePrice: 61_000,
    leverage: 10,
    takeProfit: 63_000,
    stopLoss: 59_000,
    nowMs: 1_700_000_001_000,
  });
  const sbTp = evaluatePaperAccountOnCandles(
    restTp,
    'BTCUSDT',
    [{ time: 1_700_000_060, startTimeMs: 1_700_000_060_000, open: 60_500, high: 63_500, low: 59_900, close: 63_200 }],
    1_700_000_070_000
  );
  assert.equal(sbTp.next.executions?.find((e) => e.action === 'exit')?.id, 'pp-sb-tp-exit');
});

test('resolveMergedPaperAccount heals legacy dirty remote once and sanitizePaperAccountState dedups arrays', () => {
  const dirtyRemote = {
    ...createDefaultPaperAccount(10_000, 1_700_000_050_000),
    balanceUsd: 10_208,
    positions: [
      {
        id: 'pos-dup',
        symbol: 'BTCUSDT',
        side: 'Buy' as const,
        qty: 1,
        entryPrice: 60_000,
        leverage: 10,
        takeProfit: 65_000,
        stopLoss: 58_000,
        openedAt: 1_700_000_010_000,
      },
      {
        id: 'pos-dup',
        symbol: 'BTCUSDT',
        side: 'Buy' as const,
        qty: 1,
        entryPrice: 60_000,
        leverage: 10,
        takeProfit: 65_000,
        stopLoss: 58_000,
        openedAt: 1_700_000_010_000,
      },
    ],
    history: [
      {
        id: 'pp-nmr-dirty',
        symbol: 'NMRUSDT',
        side: 'Buy' as const,
        qty: 1162,
        entryPrice: 8.552,
        exitPrice: 8.731,
        leverage: 10,
        pnlUsd: 208,
        reason: 'take_profit' as const,
        openedAt: 1_700_000_001_000,
        closedAt: 1_700_000_040_001,
      },
    ],
    executions: [
      {
        id: 'pp-nmr-dirty-exit-1700000040001-1700000041000',
        broker: 'paper' as const,
        symbol: 'NMRUSDT',
        side: 'Sell' as const,
        action: 'exit' as const,
        qty: 1162,
        price: 8.731,
        execTimeMs: 1_700_000_040_001,
        reason: 'take_profit' as const,
        pnlUsd: 208,
      },
      {
        id: 'pp-nmr-dirty-exit-1700000040001-1700000042000',
        broker: 'paper' as const,
        symbol: 'NMRUSDT',
        side: 'Sell' as const,
        action: 'exit' as const,
        qty: 1162,
        price: 8.731,
        execTimeMs: 1_700_000_040_001,
        reason: 'take_profit' as const,
        pnlUsd: 208,
      },
      {
        id: 'pp-nmr-dirty-exit-1700000040001-1700000043000',
        broker: 'paper' as const,
        symbol: 'NMRUSDT',
        side: 'Sell' as const,
        action: 'exit' as const,
        qty: 1162,
        price: 8.731,
        execTimeMs: 1_700_000_040_001,
        reason: 'take_profit' as const,
        pnlUsd: 208,
      },
    ],
  };

  const sanitized = sanitizePaperAccountState(dirtyRemote);
  assert.equal(sanitized.positions.length, 1);
  assert.equal(sanitized.executions?.length, 1);
  assert.equal(sanitized.executions?.[0].id, 'pp-nmr-dirty-exit');

  // Even when local is blank or older, comparing against RAW dirty remote triggers 1 healing push
  const localOlder = createDefaultPaperAccount(10_000, 1_700_000_000_000);
  const firstMerge = resolveMergedPaperAccount(localOlder, dirtyRemote);
  assert.equal(firstMerge.shouldPushLocalToCloud, true);
  assert.equal(firstMerge.state.executions?.length, 1);
  assert.equal(firstMerge.state.executions?.[0].id, 'pp-nmr-dirty-exit');
  assert.equal(firstMerge.state.updatedAt, 1_700_000_050_001);

  // Second sync against healed remote is a no-op (no ping-pong)
  const secondMerge = resolveMergedPaperAccount(firstMerge.state, firstMerge.state);
  assert.equal(secondMerge.shouldPushLocalToCloud, false);
  assert.equal(arePaperAccountsEquivalent(dirtyRemote, firstMerge.state), false);
  assert.equal(arePaperAccountsEquivalent(firstMerge.state, sanitized), true);
});

test('reconcilePaperAccountState merges open position TP/SL per-field, preserves explicit clears, and retains trailingStop activation', () => {
  const base = createDefaultPaperAccount(10_000, 1_700_000_000_000);
  const opened = placePaperOrder(base, {
    id: 'pp-pos-merge',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 1,
    entryPrice: 3_000,
    livePrice: 3_000,
    leverage: 10,
    takeProfit: 3_300,
    stopLoss: 2_800,
    trailingStop: { callbackDist: 50, activationPrice: 3_100, activated: false },
    nowMs: 1_700_000_001_000,
  });

  // Device A bumps updatedAt with an unrelated order while keeping older SL/TP & unactivated trailing stop
  const deviceA = placePaperOrder(opened, {
    id: 'ord-unrelated',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.1,
    entryPrice: 55_000,
    livePrice: 60_000,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
    nowMs: 1_700_000_050_000,
  });

  // Device B updates SL to BE (newer stopLossUpdatedAt), clears TP (newer takeProfitUpdatedAt), and activates trailing stop
  const deviceBBase = updatePaperPositionLevels(
    opened,
    'pp-pos-merge',
    { stopLoss: 3_010, takeProfit: null },
    3_120,
    1_700_000_020_000
  );
  const deviceB = {
    ...deviceBBase,
    positions: deviceBBase.positions.map((p) =>
      p.id === 'pp-pos-merge' && p.trailingStop
        ? { ...p, trailingStop: { ...p.trailingStop, activated: true } }
        : p
    ),
  };

  const merged = reconcilePaperAccountState(deviceA, deviceB);
  const pos = merged.positions.find((p) => p.id === 'pp-pos-merge');
  assert.ok(pos);
  assert.equal(pos.stopLoss, 3_010);
  assert.equal(pos.stopLossUpdatedAt, 1_700_000_020_000);
  // Explicit clear on Device B must stay null (not resurrected by Device A's stale 3_300)
  assert.equal(pos.takeProfit, null);
  assert.equal(pos.takeProfitUpdatedAt, 1_700_000_020_000);
  assert.equal(pos.trailingStop?.activated, true);
  // Unrelated order from Device A survives
  assert.ok(merged.orders.some((o) => o.id === 'ord-unrelated'));

  // Opposite direction: when Device A already cleared TP at 20_000 and Device B set TP at 10_000, clear wins
  const devASetEarlier = updatePaperPositionLevels(
    opened,
    'pp-pos-merge',
    { takeProfit: 3_400 },
    3_050,
    1_700_000_010_000
  );
  const mergedClearWins = reconcilePaperAccountState(deviceB, devASetEarlier);
  assert.equal(mergedClearWins.positions.find((p) => p.id === 'pp-pos-merge')?.takeProfit, null);
});

test('hasActivePaperSymbol and placePaperOrder auto-trade guards block duplicate ticker entries, duplicate IDs, and maxOpenPositions overflow', () => {
  const base = createDefaultPaperAccount(10_000);
  assert.equal(hasActivePaperSymbol(base, 'RAYDIUMUSDT'), false);

  const opened = placePaperOrder(base, {
    id: 'auto-paper-RAYDIUMUSDT-15m-1000',
    symbol: 'RAYDIUMUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 100,
    entryPrice: 1.2,
    livePrice: 1.2,
    leverage: 10,
    takeProfit: 1.15,
    stopLoss: 1.22,
    rejectIfSymbolOpen: true,
    maxOpenPositions: 2,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(opened.positions.length, 1);
  assert.equal(hasActivePaperSymbol(opened, 'raydiumusdt'), true);

  // Duplicate ticker with different order ID is rejected when rejectIfSymbolOpen is true
  const blockedDupSym = placePaperOrder(opened, {
    id: 'auto-paper-RAYDIUMUSDT-15m-2000',
    symbol: 'RAYDIUMUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 100,
    entryPrice: 1.199,
    livePrice: 1.199,
    leverage: 10,
    takeProfit: 1.15,
    stopLoss: 1.22,
    rejectIfSymbolOpen: true,
    maxOpenPositions: 2,
    nowMs: 1_700_000_001_000,
  });
  assert.equal(blockedDupSym.positions.length, 1);

  // Duplicate order ID is always rejected
  const blockedDupId = placePaperOrder(opened, {
    id: 'auto-paper-RAYDIUMUSDT-15m-1000',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.1,
    entryPrice: 95_000,
    livePrice: 95_000,
    leverage: 10,
    takeProfit: 97_000,
    stopLoss: 94_000,
    nowMs: 1_700_000_001_000,
  });
  assert.equal(blockedDupId.positions.length, 1);

  // Manual order without rejectIfSymbolOpen still allows stacking
  const manualStacked = placePaperOrder(opened, {
    id: 'manual-stack-1',
    symbol: 'RAYDIUMUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 50,
    entryPrice: 1.2,
    livePrice: 1.2,
    leverage: 10,
    takeProfit: 1.15,
    stopLoss: 1.22,
    nowMs: 1_700_000_002_000,
  });
  assert.equal(manualStacked.positions.length, 2);

  // maxOpenPositions blocks a third position on a different symbol
  const blockedMax = placePaperOrder(manualStacked, {
    id: 'auto-paper-ETHUSDT-15m-3000',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 1,
    entryPrice: 3_500,
    livePrice: 3_500,
    leverage: 10,
    takeProfit: 3_700,
    stopLoss: 3_400,
    rejectIfSymbolOpen: true,
    maxOpenPositions: 2,
    nowMs: 1_700_000_003_000,
  });
  assert.equal(blockedMax.positions.length, 2);

  // Working non-reduceOnly entry order also counts as active symbol
  const withPending = placePaperOrder(base, {
    id: 'pend-1',
    symbol: 'PENDLEUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 100,
    entryPrice: 0.9,
    livePrice: 1.0,
    leverage: 10,
    takeProfit: 1.1,
    stopLoss: 0.85,
    nowMs: 1_700_000_004_000,
  });
  assert.equal(hasActivePaperSymbol(withPending, 'PENDLEUSDT'), true);
});

test('placePaperOrder rejects duplicate IDs already present in closed history or cancelledOrderIds', () => {
  let acc = createDefaultPaperAccount(10_000, 1_700_000_000_000);
  acc = placePaperOrder(acc, {
    id: 'auto-paper-BTCUSDT-15m-1000',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.1,
    entryPrice: 60_000,
    livePrice: 60_000,
    leverage: 10,
    takeProfit: 63_000,
    stopLoss: 59_000,
    rejectIfSymbolOpen: true,
    nowMs: 1_700_000_001_000,
  });
  acc = closePaperPosition(acc, 'auto-paper-BTCUSDT-15m-1000', 63_000, 'take_profit', 1_700_000_005_000);
  assert.equal(acc.positions.length, 0);
  assert.equal(acc.history.length, 1);

  // Re-submitting the same closed auto-trade ID must be rejected
  const replayedClosed = placePaperOrder(acc, {
    id: 'auto-paper-BTCUSDT-15m-1000',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.1,
    entryPrice: 60_000,
    livePrice: 60_000,
    leverage: 10,
    takeProfit: 63_000,
    stopLoss: 59_000,
    rejectIfSymbolOpen: true,
    nowMs: 1_700_000_006_000,
  });
  assert.equal(replayedClosed.positions.length, 0);
  assert.equal(replayedClosed.orders.length, 0);

  // Re-submitting a cancelled order ID must also be rejected
  const withCancelled = {
    ...acc,
    cancelledOrderIds: {
      ...(acc.cancelledOrderIds ?? {}),
      'auto-paper-ETHUSDT-15m-2000': 1_700_000_005_500,
    },
  };
  const replayedCancelled = placePaperOrder(withCancelled, {
    id: 'auto-paper-ETHUSDT-15m-2000',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 1,
    entryPrice: 3_000,
    livePrice: 3_000,
    leverage: 10,
    takeProfit: 3_200,
    stopLoss: 2_900,
    rejectIfSymbolOpen: true,
    nowMs: 1_700_000_007_000,
  });
  assert.equal(replayedCancelled.positions.length, 0);
  assert.equal(replayedCancelled.orders.length, 0);
});

test('placePaperOrder with rejectInvalidBrackets refuses to open naked SL-less positions on crossed fills', () => {
  const acc = createDefaultPaperAccount(10_000, 1_700_000_000_000);

  // Exact CLANKERUSDT stale fill repro (fill 8.723 < Buy SL 8.7575)
  const rejectedStaleBuy = placePaperOrder(acc, {
    id: 'auto-paper-CLANKERUSDT-15m-stale',
    symbol: 'CLANKERUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 2032.21,
    entryPrice: 8.802,
    livePrice: 8.723,
    leverage: 10,
    takeProfit: 8.891,
    stopLoss: 8.7575,
    rejectIfSymbolOpen: true,
    rejectInvalidBrackets: true,
    nowMs: 1_700_000_001_000,
  });
  assert.equal(rejectedStaleBuy.positions.length, 0);
  assert.equal(rejectedStaleBuy.orders.length, 0);
  assert.equal(rejectedStaleBuy.executions?.length ?? 0, 0);

  // Valid fresh fill strictly inside (SL, TP) succeeds with both brackets intact
  const acceptedFreshBuy = placePaperOrder(acc, {
    id: 'auto-paper-CLANKERUSDT-15m-fresh',
    symbol: 'CLANKERUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 2032.21,
    entryPrice: 8.802,
    livePrice: 8.876,
    leverage: 10,
    takeProfit: 8.891,
    stopLoss: 8.7575,
    rejectIfSymbolOpen: true,
    rejectInvalidBrackets: true,
    nowMs: 1_700_000_002_000,
  });
  assert.equal(acceptedFreshBuy.positions.length, 1);
  assert.equal(acceptedFreshBuy.positions[0].entryPrice, 8.876);
  assert.equal(acceptedFreshBuy.positions[0].stopLoss, 8.7575);
  assert.equal(acceptedFreshBuy.positions[0].takeProfit, 8.891);
});

test('paper Limit orders auto-expire, cancel on TP-before-fill, and apply auto-breakeven (+fees)', () => {
  const base = createDefaultPaperAccount();
  const t0 = 1_700_000_000_000;

  // 1) Resting Limit order expires when nowMs >= expiresAtMs
  const expiring = placePaperOrder(base, {
    id: 'lim-exp-1',
    symbol: 'SOLUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 1,
    entryPrice: 95,
    livePrice: 100,
    leverage: 10,
    takeProfit: 110,
    stopLoss: 90,
    expiresAtMs: t0 + 60_000,
    nowMs: t0,
  });
  assert.equal(expiring.orders.length, 1);
  const afterExp = evaluatePaperAccountOnPrice(expiring, 'SOLUSDT', 100, t0 + 61_000, t0 + 61_000);
  assert.equal(afterExp.changed, true);
  assert.equal(afterExp.next.orders.length, 0);
  assert.deepEqual(afterExp.cancelledOrderIds, ['lim-exp-1']);
  assert.ok(afterExp.next.cancelledOrderIds?.['lim-exp-1']);

  // 2) Resting Limit order cancels if TP is hit before fill
  const tpCancel = placePaperOrder(base, {
    id: 'lim-tp-1',
    symbol: 'SOLUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 1,
    entryPrice: 95,
    livePrice: 100,
    leverage: 10,
    takeProfit: 110,
    stopLoss: 90,
    cancelOnTpHit: true,
    nowMs: t0,
  });
  const afterTp = evaluatePaperAccountOnPrice(tpCancel, 'SOLUSDT', 110.5, t0 + 5_000, t0 + 5_000);
  assert.equal(afterTp.changed, true);
  assert.equal(afterTp.next.orders.length, 0);
  assert.equal(afterTp.next.positions.length, 0);
  assert.deepEqual(afterTp.cancelledOrderIds, ['lim-tp-1']);

  // 3) Auto-breakeven tightens SL to breakevenStopPrice once trigger price is reached
  const filledWithBe = placePaperOrder(base, {
    id: 'pos-be-1',
    symbol: 'SOLUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 1,
    entryPrice: 100,
    livePrice: 100,
    leverage: 10,
    takeProfit: 115,
    stopLoss: 95,
    breakevenTriggerPrice: 105,
    breakevenStopPrice: 100.12,
    nowMs: t0,
  });
  const afterBe = evaluatePaperAccountOnPrice(filledWithBe, 'SOLUSDT', 105.2, t0 + 10_000, t0 + 10_000);
  assert.equal(afterBe.changed, true);
  assert.deepEqual(afterBe.breakevenPositionIds, ['pos-be-1']);
  assert.equal(afterBe.next.positions[0].stopLoss, 100.12);
  assert.equal(afterBe.next.positions[0].breakevenApplied, true);
});

test('resetAt epoch dominance prevents stale desktop pre-reset trades from resurrecting after mobile reset and new auto-trades', () => {
  const dec25 = Date.parse('2026-12-25T23:30:52Z');
  const dec27Reset = Date.parse('2026-12-27T12:00:00Z');
  const dec28Trade = Date.parse('2026-12-28T11:21:38Z');

  // Stale desktop localStorage from before mobile reset (no resetAt)
  let staleDesktop = createDefaultPaperAccount(10_000, dec25);
  for (const [id, sym, price] of [
    ['old-aster', 'ASTERUSDT', 0.4001],
    ['old-wld', 'WLDUSDT', 0.2549],
    ['old-doge', 'DOGEUSDT', 0.04978],
    ['old-render', 'RENDERUSDT', 1.045],
  ] as const) {
    staleDesktop = placePaperOrder(staleDesktop, {
      id,
      symbol: sym,
      side: 'Sell',
      orderType: 'Market',
      qty: 100,
      entryPrice: price,
      livePrice: price,
      leverage: 50,
      takeProfit: price * 0.9,
      stopLoss: price * 1.05,
      nowMs: dec25,
    });
  }
  staleDesktop = { ...staleDesktop, updatedAt: dec25 };

  // Mobile explicitly resets (stamps resetAt = dec27Reset)
  const mobileAfterReset = createDefaultPaperAccount(10_000, dec27Reset, dec27Reset);
  assert.equal(shouldPersistPaperToWorkspace(mobileAfterReset, true, false), true);
  assert.equal(arePaperAccountsEquivalent(createDefaultPaperAccount(10_000, dec25), mobileAfterReset), false);

  // Auto-trade opens fresh Dec 28 trades (including a new ASTERUSDT) — resetAt must persist
  let mobilePostReset = placePaperOrder(mobileAfterReset, {
    id: 'new-aster',
    symbol: 'ASTERUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 200,
    entryPrice: 0.3929,
    livePrice: 0.3929,
    leverage: 50,
    takeProfit: 0.3813,
    stopLoss: 0.3971,
    nowMs: dec28Trade,
  });
  mobilePostReset = placePaperOrder(mobilePostReset, {
    id: 'new-gmx',
    symbol: 'GMXUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 50,
    entryPrice: 6.657,
    livePrice: 6.657,
    leverage: 20,
    takeProfit: 6.454,
    stopLoss: 6.713,
    nowMs: dec28Trade + 1000,
  });
  assert.equal(mobilePostReset.resetAt, dec27Reset);

  // Desktop opens after long gap with stale Dec 25 cache: must adopt ONLY Dec 28 trades and NOT push stale data
  const desktopMerge = resolveMergedPaperAccount(staleDesktop, mobilePostReset);
  assert.equal(desktopMerge.shouldPushLocalToCloud, false);
  assert.equal(desktopMerge.state.resetAt, dec27Reset);
  assert.deepEqual(
    desktopMerge.state.positions.map((p) => p.id).sort(),
    ['new-aster', 'new-gmx']
  );
  assert.equal(desktopMerge.state.positions.filter((p) => p.symbol === 'ASTERUSDT').length, 1);

  // Even if stale desktop somehow calls reconcilePaperAccountState directly (primary or secondary), old trades never resurrect
  const recPrimary = reconcilePaperAccountState(staleDesktop, mobilePostReset);
  const recSecondary = reconcilePaperAccountState(mobilePostReset, staleDesktop);
  assert.deepEqual(recPrimary.positions.map((p) => p.id).sort(), ['new-aster', 'new-gmx']);
  assert.deepEqual(recSecondary.positions.map((p) => p.id).sort(), ['new-aster', 'new-gmx']);

  // Even if stale desktop has a future-skewed clock (updatedAt > mobilePostReset.updatedAt), resetAt STILL wins
  const skewedStaleDesktop = { ...staleDesktop, updatedAt: dec28Trade + 99_999_999 };
  const skewedMerge = resolveMergedPaperAccount(skewedStaleDesktop, mobilePostReset);
  assert.equal(skewedMerge.shouldPushLocalToCloud, false);
  assert.deepEqual(skewedMerge.state.positions.map((p) => p.id).sort(), ['new-aster', 'new-gmx']);

  // Second reset on mobile (even while already blank) wins over first reset epoch
  const secondResetAt = dec28Trade + 50_000;
  const secondReset = createDefaultPaperAccount(10_000, secondResetAt, secondResetAt);
  assert.equal(arePaperAccountsEquivalent(mobileAfterReset, secondReset), false);
  const afterSecondReset = resolveMergedPaperAccount(mobilePostReset, secondReset);
  assert.equal(afterSecondReset.state.positions.length, 0);
  assert.equal(afterSecondReset.state.resetAt, secondResetAt);

  // Local offline reset with newer resetAt pushes cleanly to replace older server trades
  const offlineResetMerge = resolveMergedPaperAccount(secondReset, mobilePostReset);
  assert.equal(offlineResetMerge.shouldPushLocalToCloud, true);
  assert.equal(offlineResetMerge.state.positions.length, 0);
  assert.equal(offlineResetMerge.state.resetAt, secondResetAt);

  // Same resetAt epoch still merges concurrent multi-device orders normally
  const devA = placePaperOrder(mobileAfterReset, {
    id: 'same-epoch-a',
    symbol: 'EGLDUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 10,
    entryPrice: 2.432,
    livePrice: 2.432,
    leverage: 50,
    takeProfit: 2.144,
    stopLoss: 2.54,
    nowMs: dec28Trade,
  });
  const devB = placePaperOrder(mobileAfterReset, {
    id: 'same-epoch-b',
    symbol: 'RPLUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 20,
    entryPrice: 0.967,
    livePrice: 0.967,
    leverage: 20,
    takeProfit: 0.935,
    stopLoss: 0.977,
    nowMs: dec28Trade + 500,
  });
  const sameEpochMerged = reconcilePaperAccountState(devA, devB);
  assert.equal(sameEpochMerged.resetAt, dec27Reset);
  assert.deepEqual(
    sameEpochMerged.positions.map((p) => p.id).sort(),
    ['same-epoch-a', 'same-epoch-b']
  );

  // Sanitize preserves valid resetAt and ignores invalid ones
  assert.equal(sanitizePaperAccountState({ ...mobilePostReset }).resetAt, dec27Reset);
  assert.equal(sanitizePaperAccountState({ ...mobilePostReset, resetAt: -5 }).resetAt, undefined);
});

test('reconcilePaperAccountState and resolveMergedPaperAccount preserve earlier historical exit timestamp over late stale-desktop close', () => {
  const openedAt = 1_766_800_000_000;
  const realExitBarMs = openedAt + 3_600_000; // Closed 1 hour after entry on server
  const desktopOpenNowMs = openedAt + 86_400_000; // Desktop reopened 24 hours later

  const base = createDefaultPaperAccount(10_000, openedAt);
  const opened = placePaperOrder(base, {
    id: 'pp-hist-exit-1',
    symbol: 'SOLUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 10,
    entryPrice: 100,
    livePrice: 100,
    leverage: 10,
    takeProfit: 110,
    stopLoss: 95,
    nowMs: openedAt,
  });

  // Server closed on the historical candle (1 hour after entry)
  const serverClosed = evaluatePaperAccountOnCandles(
    opened,
    'SOLUSDT',
    [
      {
        time: Math.floor(realExitBarMs / 1000),
        startTimeMs: realExitBarMs,
        open: 105,
        high: 111,
        low: 104,
        close: 110.5,
      },
    ],
    realExitBarMs + 5_000
  ).next;

  // Stale desktop reopened 24 hours later and prematurely closed via live ticker at desktopOpenNowMs
  const staleDesktopClosed = evaluatePaperAccountOnPrice(
    opened,
    'SOLUSDT',
    112,
    desktopOpenNowMs,
    desktopOpenNowMs
  ).next;

  assert.equal(serverClosed.history[0].closedAt, realExitBarMs + 1);
  assert.equal(staleDesktopClosed.history[0].closedAt, desktopOpenNowMs);
  assert.ok((staleDesktopClosed.updatedAt ?? 0) > (serverClosed.updatedAt ?? 0));

  // Even with stale desktop as primary (newer updatedAt), merge preserves the real historical exit timestamp
  const merged = resolveMergedPaperAccount(staleDesktopClosed, serverClosed);
  assert.equal(merged.state.history.length, 1);
  assert.equal(merged.state.history[0].closedAt, realExitBarMs + 1);
  const exitExec = merged.state.executions?.find((e) => e.id === 'pp-hist-exit-1-exit');
  assert.ok(exitExec);
  assert.equal(exitExec.execTimeMs, realExitBarMs + 1);
});

test('auto-paper Limit orders auto-cancel on TP-before-fill candle even if cancelOnTpHit was stripped, while respecting cancelOnTpHit: false and manual orders', () => {
  const createdAt = 1_766_900_000_000;
  let acc = createDefaultPaperAccount(10_000, createdAt);
  // Simulate an auto-trade Paper Short Limit order (ETHUSDT 3608.06 -> TP 3544.40) whose cancelOnTpHit was stripped by legacy server sanitizer
  acc = placePaperOrder(acc, {
    id: 'auto-paper-ETHUSDT-15m-1766900000000',
    symbol: 'ETHUSDT',
    side: 'Sell',
    orderType: 'Limit',
    qty: 1.699,
    entryPrice: 3608.06,
    livePrice: 3585.0,
    leverage: 10,
    takeProfit: 3544.4,
    stopLoss: 3633.52,
    nowMs: createdAt,
  });
  // Explicit cancelOnTpHit: false auto-order must NOT cancel
  acc = placePaperOrder(acc, {
    id: 'auto-paper-ETHUSDT-15m-optout',
    symbol: 'ETHUSDT',
    side: 'Sell',
    orderType: 'Limit',
    qty: 1.0,
    entryPrice: 3608.06,
    livePrice: 3585.0,
    leverage: 10,
    takeProfit: 3544.4,
    stopLoss: 3633.52,
    cancelOnTpHit: false,
    nowMs: createdAt,
  });
  // Manual Limit order must NOT cancel
  acc = placePaperOrder(acc, {
    id: 'pp-manual-eth-1',
    symbol: 'ETHUSDT',
    side: 'Sell',
    orderType: 'Limit',
    qty: 0.5,
    entryPrice: 3608.06,
    livePrice: 3585.0,
    leverage: 10,
    takeProfit: 3544.4,
    stopLoss: 3633.52,
    nowMs: createdAt,
  });

  // Candle plunges below TP (3544.40) without filling entry (3608.06), then bounces back to 3565
  const res = evaluatePaperAccountOnCandles(
    acc,
    'ETHUSDT',
    [
      {
        time: Math.floor((createdAt + 60_000) / 1000),
        startTimeMs: createdAt + 60_000,
        open: 3582,
        high: 3588,
        low: 3538,
        close: 3565,
      },
    ],
    createdAt + 120_000
  );

  assert.equal(res.changed, true);
  assert.deepEqual(
    res.next.orders.map((o) => o.id).sort(),
    ['auto-paper-ETHUSDT-15m-optout', 'pp-manual-eth-1']
  );
  assert.ok(res.next.cancelledOrderIds?.['auto-paper-ETHUSDT-15m-1766900000000']);
});











