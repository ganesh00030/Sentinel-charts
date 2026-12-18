import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WATCHLIST_COLLECTIONS,
  DEFAULT_WATCHLIST_SYMBOLS,
  upgradeDefaultWatchlistCollectionsIfNeeded,
  upgradeDefaultWatchlistSymbolsIfNeeded,
  type BybitKline,
  type WatchlistCollection,
} from '../../shared/types.ts';
import {
  applyTrailingStopRatchet,
  canPlacePostOnlyLimitOrder,
  closePartialPaperPosition,
  createDefaultPaperAccount,
  evaluatePaperAccountOnPrice,
  placePaperOcoOrders,
  placePaperOrder,
} from '../../src/lib/paperTrading.ts';
import {
  computeCausalAtr,
  computeCausalEma,
  computeCausalWilderRsi,
  runStrategyBacktest,
} from '../../src/chart/backtester.ts';

function buildSyntheticTrendKlines(count = 140): BybitKline[] {
  const klines: BybitKline[] = [];
  const startSec = 1_700_000_000;
  let price = 100;
  for (let i = 0; i < count; i += 1) {
    // Oscillating upward wave to trigger swing breaks, pullbacks, and sweeps
    const wave = Math.sin(i * 0.42) * 2.8 + (i % 13 === 0 ? -3.4 : 0.45);
    const open = price;
    const close = Math.max(20, open + wave);
    const high = Math.max(open, close) + 1.15;
    const low = Math.min(open, close) - 1.15;
    const time = startSec + i * 900;
    klines.push({
      time,
      startTimeMs: time * 1000,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 1000 + i * 10,
      turnover: 100_000 + i * 1000,
      confirm: true,
    });
    price = close;
  }
  return klines;
}

test('closePartialPaperPosition scales out with qtyStep precision, preserves levels, and full-closes tiny remainder', () => {
  const now = 1_700_000_100_000;
  let acc = createDefaultPaperAccount(10_000, now);
  acc = placePaperOrder(acc, {
    id: 'pos-scale',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 1.0,
    entryPrice: 50_000,
    livePrice: 50_000,
    leverage: 10,
    takeProfit: 55_000,
    stopLoss: 48_000,
    trailingStop: {
      callbackDist: 500,
      activationPrice: 51_000,
      stepSize: 100,
      activated: false,
    },
    nowMs: now,
  });

  // Scale out 25% with qtyStep 0.01 at +2,000 profit per BTC -> +500 USD
  acc = closePartialPaperPosition(acc, 'pos-scale', 25, 52_000, {
    qtyStep: 0.01,
    minOrderQty: 0.01,
    nowMs: now + 5_000,
  });

  assert.equal(acc.positions.length, 1);
  assert.equal(acc.positions[0].qty, 0.75);
  assert.equal(acc.positions[0].takeProfit, 55_000);
  assert.equal(acc.positions[0].stopLoss, 48_000);
  assert.equal(acc.positions[0].trailingStop?.callbackDist, 500);
  assert.equal(acc.history.length, 1);
  assert.equal(acc.history[0].partial, true);
  assert.equal(acc.history[0].qty, 0.25);
  assert.equal(acc.history[0].pnlUsd, 500);
  assert.equal(acc.balanceUsd, 10_500);

  // Remaining is 0.75; if minOrderQty is 0.6 and we close 50% (remaining 0.37 < 0.6), must full close cleanly
  acc = closePartialPaperPosition(acc, 'pos-scale', 50, 52_000, {
    qtyStep: 0.01,
    minOrderQty: 0.6,
    nowMs: now + 10_000,
  });
  assert.equal(acc.positions.length, 0);
  assert.equal(acc.history.length, 2);
  assert.equal(acc.history[0].qty, 0.75);
  assert.equal(acc.balanceUsd, 12_000);
});

test('applyTrailingStopRatchet gates on activationPrice, quantizes by stepSize, and ratchets monotonically for Long & Short', () => {
  const baseLong = {
    id: 'trail-long',
    symbol: 'ETHUSDT',
    side: 'Buy' as const,
    qty: 2,
    entryPrice: 3000,
    leverage: 10,
    takeProfit: null,
    stopLoss: 2900,
    trailingStop: {
      callbackDist: 50,
      activationPrice: 3100,
      stepSize: 25,
      activated: false,
    },
    openedAt: 1000,
  };

  // Below activation -> no ratchet
  const preAct = applyTrailingStopRatchet(baseLong, 3090, 3050, 2000);
  assert.equal(preAct.changed, false);
  assert.equal(preAct.position.stopLoss, 2900);

  // Hit activation at 3110 -> candidate SL = 3110 - 50 = 3060; stepped from 2900 by 25 -> 2900 + 6*25 = 3050
  const act = applyTrailingStopRatchet(baseLong, 3110, 3080, 3000);
  assert.equal(act.changed, true);
  assert.equal(act.position.trailingStop?.activated, true);
  assert.equal(act.position.stopLoss, 3050);

  // Small upward move that doesn't clear next step (3120 - 50 = 3070, delta = 20 < 25) -> SL holds at 3050
  const smallStep = applyTrailingStopRatchet(act.position, 3120, 3100, 4000);
  assert.equal(smallStep.changed, false);
  assert.equal(smallStep.position.stopLoss, 3050);

  // Pullback must NEVER loosen SL
  const pullback = applyTrailingStopRatchet(act.position, 3060, 3055, 5000);
  assert.equal(pullback.changed, false);
  assert.equal(pullback.position.stopLoss, 3050);

  // Short position trailing SL ratchets monotonically downward
  const baseShort = {
    id: 'trail-short',
    symbol: 'ETHUSDT',
    side: 'Sell' as const,
    qty: 2,
    entryPrice: 3000,
    leverage: 10,
    takeProfit: null,
    stopLoss: 3100,
    trailingStop: {
      callbackDist: 40,
      activationPrice: 2920,
      stepSize: 20,
      activated: false,
    },
    openedAt: 1000,
  };

  const shortAct = applyTrailingStopRatchet(baseShort, 2980, 2910, 2000);
  assert.equal(shortAct.changed, true);
  // candidate = 2910 + 40 = 2950; delta from 3100 is 150 -> floor(150/20)=7 steps -> 3100 - 140 = 2960
  assert.equal(shortAct.position.stopLoss, 2960);
  const shortBounce = applyTrailingStopRatchet(shortAct.position, 2950, 2930, 3000);
  assert.equal(shortBounce.changed, false);
  assert.equal(shortBounce.position.stopLoss, 2960);
});

test('placePaperOcoOrders links two orders and auto-cancels sibling on fill; Post-Only and Reduce-Only behave accurately', () => {
  const now = 1_700_000_200_000;
  let acc = createDefaultPaperAccount(10_000, now);

  // Post-Only helper rejects taker crossings
  assert.equal(canPlacePostOnlyLimitOrder('Buy', 105, 100), false);
  assert.equal(canPlacePostOnlyLimitOrder('Buy', 99, 100), true);
  assert.equal(canPlacePostOnlyLimitOrder('Sell', 99, 100), false);
  assert.equal(canPlacePostOnlyLimitOrder('Sell', 101, 100), true);

  // Post-Only crossing limit rejected by placePaperOrder
  const rejectedPostOnly = placePaperOrder(acc, {
    id: 'po-reject',
    symbol: 'SOLUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 10,
    entryPrice: 102,
    livePrice: 100,
    leverage: 5,
    takeProfit: null,
    stopLoss: null,
    postOnly: true,
    nowMs: now,
  });
  assert.equal(rejectedPostOnly.orders.length, 0);
  assert.equal(rejectedPostOnly.positions.length, 0);

  // Place OCO pair: Limit Buy @ 95 OR Stop Buy @ 105 when live is 100
  const ocoRes = placePaperOcoOrders(acc, {
    ocoGroupId: 'oco-1',
    symbol: 'SOLUSDT',
    leverage: 5,
    livePrice: 100,
    nowMs: now,
    primary: {
      id: 'oco-limit',
      side: 'Buy',
      orderType: 'Limit',
      qty: 10,
      entryPrice: 95,
      takeProfit: 115,
      stopLoss: 90,
      postOnly: true,
    },
    secondary: {
      id: 'oco-stop',
      side: 'Buy',
      orderType: 'Stop',
      qty: 10,
      entryPrice: 105,
      takeProfit: 120,
      stopLoss: 99,
    },
  });
  assert.equal(ocoRes.placed, true);
  acc = ocoRes.next;
  assert.equal(acc.orders.length, 2);

  // Breakout to 105 fills Stop Buy and auto-cancels Limit Buy sibling
  const evalFill = evaluatePaperAccountOnPrice(acc, 'SOLUSDT', 105.5, now + 5_000, now + 5_000);
  assert.equal(evalFill.changed, true);
  assert.deepEqual(evalFill.filledOrderIds, ['oco-stop']);
  assert.equal(evalFill.next.orders.length, 0);
  assert.equal(evalFill.next.positions.length, 1);
  assert.equal(evalFill.next.positions[0].qty, 10);

  // Reduce-Only Market Sell with oversized qty 25 clamps to open qty 10 and closes Long without flipping Short
  const afterReduceOnly = placePaperOrder(evalFill.next, {
    id: 'ro-close',
    symbol: 'SOLUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 25,
    entryPrice: 110,
    livePrice: 110,
    leverage: 5,
    takeProfit: null,
    stopLoss: null,
    reduceOnly: true,
    nowMs: now + 10_000,
  });
  assert.equal(afterReduceOnly.positions.length, 0);
  assert.equal(afterReduceOnly.history.length, 1);
  assert.equal(afterReduceOnly.history[0].qty, 10);
});

test('runStrategyBacktest evaluates closed candles strictly without repainting (signal i -> entry i+1 open)', () => {
  const klines = buildSyntheticTrendKlines(150);

  // Causal indicator invariants: appending future bars never alters historical values
  const prefixCloses = klines.slice(0, 80).map((k) => k.close);
  const fullCloses = klines.map((k) => k.close);
  assert.deepEqual(
    computeCausalEma(prefixCloses, 20),
    computeCausalEma(fullCloses, 20).slice(0, 80)
  );
  assert.deepEqual(
    computeCausalWilderRsi(prefixCloses, 14),
    computeCausalWilderRsi(fullCloses, 14).slice(0, 80)
  );
  assert.deepEqual(
    computeCausalAtr(klines.slice(0, 80), 14),
    computeCausalAtr(klines, 14).slice(0, 80)
  );

  // Verify every trade opens strictly on an existing bar's OPEN and after closed prior bar
  const openByTime = new Map(klines.map((k, idx) => [k.time, { open: k.open, idx }]));
  for (const strategyId of [
    'smc_choch_ob',
    'ema_rsi_trend',
    'fib_ote_reversal',
    'liq_sweep_cisd',
  ] as const) {
    const res = runStrategyBacktest(klines, {
      strategyId,
      initialEquityUsd: 10_000,
      riskPerTradePct: 1,
      leverage: 10,
      feeBpsPerSide: 5.5,
      targetRr: 2,
      partialTpBeEnabled: true,
      trailingAtrMult: 1.5,
    });

    assert.equal(res.candlesEvaluated, klines.length);
    assert.ok(res.equityCurve.length >= 2);
    for (const tr of res.trades) {
      const barInfo = openByTime.get(tr.entryTimeSec);
      assert.ok(barInfo, 'Trade entry time must match an actual candle timestamp');
      assert.equal(tr.entryPrice, barInfo.open, 'Entry price must equal next-bar open');
      assert.ok(tr.exitTimeSec >= tr.entryTimeSec);
      assert.ok(barInfo.idx >= 23);
    }
  }
});

test('upgradeDefaultWatchlistCollectionsIfNeeded preserves user deletions on list-1 while recovering tiny corrupted siblings', () => {
  // User deleted 3 symbols from full 76-symbol list-1 -> must NOT revert back to DEFAULT_WATCHLIST_SYMBOLS
  const editedList1 = DEFAULT_WATCHLIST_SYMBOLS.slice(0, DEFAULT_WATCHLIST_SYMBOLS.length - 3);
  const userEditedCollections: WatchlistCollection[] = [
    { id: 'red', label: 'Red', isRedFlag: true, symbols: ['BTCUSDT', 'SOLUSDT'] },
    { id: 'list-1', label: '1', symbols: editedList1 },
    { id: 'list-2', label: '2', symbols: ['XRPUSDT', 'DOGEUSDT', 'SUIUSDT', 'AVAXUSDT'] },
  ];

  const preserved = upgradeDefaultWatchlistCollectionsIfNeeded(userEditedCollections);
  assert.equal(preserved.upgraded, false);
  assert.equal(preserved.collections.find((c) => c.id === 'list-1')?.symbols.length, editedList1.length);

  // Corrupted list-1 overwritten by tiny sibling starter set (<= 12) -> auto-heals to defaults
  const corrupted: WatchlistCollection[] = [
    { id: 'red', label: 'Red', isRedFlag: true, symbols: ['BTCUSDT', 'SOLUSDT'] },
    { id: 'list-1', label: '1', symbols: ['BTCUSDT', 'SOLUSDT'] },
    { id: 'list-2', label: '2', symbols: ['XRPUSDT', 'DOGEUSDT', 'SUIUSDT', 'AVAXUSDT'] },
  ];
  const healed = upgradeDefaultWatchlistCollectionsIfNeeded(corrupted);
  assert.equal(healed.upgraded, true);
  assert.deepEqual(
    healed.collections.find((c) => c.id === 'list-1')?.symbols,
    DEFAULT_WATCHLIST_COLLECTIONS.find((c) => c.id === 'list-1')?.symbols
  );

  // Custom user list stays untouched by upgradeDefaultWatchlistSymbolsIfNeeded
  const customOnly = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
  const symRes = upgradeDefaultWatchlistSymbolsIfNeeded(customOnly);
  assert.equal(symRes.upgraded, false);
});
