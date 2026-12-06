import test from 'node:test';
import assert from 'node:assert/strict';
import {
  intervalToSeconds,
  parseQuickIntervalInput,
  projectFutureCrosshairTime,
} from '../../src/lib/intervalParser';
import {
  cancelPaperOrder,
  closePaperPosition,
  computePaperPositionPnl,
  createDefaultPaperAccount,
  evaluatePaperAccountOnPrice,
  placePaperOrder,
} from '../../src/lib/paperTrading';

test('parseQuickIntervalInput resolves numeric minutes, hour shortcuts, and D/W/M accurately', () => {
  assert.deepEqual(parseQuickIntervalInput('15'), { interval: '15', displayLabel: '15 minutes' });
  assert.deepEqual(parseQuickIntervalInput('60'), { interval: '60', displayLabel: '1 hour' });
  assert.deepEqual(parseQuickIntervalInput('240'), { interval: '240', displayLabel: '4 hours' });
  assert.deepEqual(parseQuickIntervalInput('4h'), { interval: '240', displayLabel: '4 hours' });
  assert.deepEqual(parseQuickIntervalInput('1D'), { interval: 'D', displayLabel: '1 day' });
  assert.deepEqual(parseQuickIntervalInput('1w'), { interval: 'W', displayLabel: '1 week' });
  assert.deepEqual(parseQuickIntervalInput('1M'), { interval: 'M', displayLabel: '1 month' });
  assert.equal(parseQuickIntervalInput('999'), null);
  assert.equal(parseQuickIntervalInput(''), null);
});

test('projectFutureCrosshairTime projects timestamps aligned strictly to active timeframe', () => {
  const baseTime = 1_700_000_000;
  assert.equal(
    projectFutureCrosshairTime(baseTime, 249, 253, '15'),
    baseTime + 4 * intervalToSeconds('15')
  );
  assert.equal(
    projectFutureCrosshairTime(baseTime, 249, 251, '60'),
    baseTime + 2 * intervalToSeconds('60')
  );
  assert.equal(
    projectFutureCrosshairTime(baseTime, 249, 252, 'D'),
    baseTime + 3 * intervalToSeconds('D')
  );
  assert.equal(projectFutureCrosshairTime(baseTime, 249, 249, '15'), null);
  assert.equal(projectFutureCrosshairTime(baseTime, 249, 220, '15'), null);
});

test('Sentinel Paper Trading opens market positions and computes Buy/Sell PnL accurately', () => {
  const start = createDefaultPaperAccount(10_000);
  const afterBuy = placePaperOrder(start, {
    id: 'pos-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.5,
    entryPrice: 60_000,
    leverage: 10,
    takeProfit: 63_000,
    stopLoss: 59_000,
    nowMs: 1_000,
  });
  assert.equal(afterBuy.positions.length, 1);
  assert.ok(Math.abs(computePaperPositionPnl(afterBuy.positions[0], 62_000) - 1_000) < 1e-6);

  const closed = closePaperPosition(afterBuy, 'pos-1', 62_000, 'manual', 2_000);
  assert.equal(closed.positions.length, 0);
  assert.ok(Math.abs(closed.balanceUsd - 11_000) < 1e-6);
  assert.ok(Math.abs((closed.history[0]?.pnlUsd ?? 0) - 1_000) < 1e-6);
  assert.equal(closed.history[0]?.reason, 'manual');
});

test('Sentinel Paper Trading fills Limit orders and triggers Take Profit on live Bybit prices', () => {
  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'ord-limit-buy',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 2,
    entryPrice: 3_000,
    leverage: 5,
    takeProfit: 3_450,
    stopLoss: 2_850,
    nowMs: 1_000,
  });
  assert.equal(acc.orders.length, 1);
  assert.equal(acc.positions.length, 0);

  const step1 = evaluatePaperAccountOnPrice(acc, 'ETHUSDT', 3_050, 2_000);
  assert.equal(step1.changed, false);

  const step2 = evaluatePaperAccountOnPrice(acc, 'ETHUSDT', 2_995, 3_000);
  assert.equal(step2.changed, true);
  assert.equal(step2.next.orders.length, 0);
  assert.equal(step2.next.positions.length, 1);

  const step3 = evaluatePaperAccountOnPrice(step2.next, 'ETHUSDT', 3_460, 4_000);
  assert.equal(step3.changed, true);
  assert.equal(step3.next.positions.length, 0);
  assert.ok(Math.abs(step3.next.balanceUsd - 10_900) < 1e-6);
  assert.equal(step3.next.history[0]?.reason, 'take_profit');
});

test('Sentinel Paper Trading triggers Stop Loss on Sell positions and cancels pending orders', () => {
  let acc = createDefaultPaperAccount(5_000);
  acc = placePaperOrder(acc, {
    id: 'short-1',
    symbol: 'SOLUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 10,
    entryPrice: 150,
    leverage: 10,
    takeProfit: 120,
    stopLoss: 160,
    nowMs: 1_000,
  });
  acc = placePaperOrder(acc, {
    id: 'pending-cancel',
    symbol: 'SOLUSDT',
    side: 'Sell',
    orderType: 'Limit',
    qty: 5,
    entryPrice: 175,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
    nowMs: 1_500,
  });

  acc = cancelPaperOrder(acc, 'pending-cancel');
  assert.equal(acc.orders.length, 0);

  const stopHit = evaluatePaperAccountOnPrice(acc, 'SOLUSDT', 161, 2_000);
  assert.equal(stopHit.changed, true);
  assert.equal(stopHit.next.positions.length, 0);
  assert.ok(Math.abs(stopHit.next.balanceUsd - 4_900) < 1e-6);
  assert.equal(stopHit.next.history[0]?.reason, 'stop_loss');
});

test('resolveSyncedCrosshairTarget replicates crosshair movement across same/mixed symbols & timeframes and clears when disabled', async () => {
  const { resolveSyncedCrosshairTarget } = await import('../../src/lib/crosshairSync');
  const klines60m = [
    {
      startTimeMs: 1_700_002_800_000,
      time: 1_700_002_800,
      open: 140,
      high: 145,
      low: 138,
      close: 142.5,
      volume: 1000,
      turnover: 142500,
      confirm: true,
    },
    {
      startTimeMs: 1_700_006_400_000,
      time: 1_700_006_400,
      open: 142.5,
      high: 150,
      low: 141,
      close: 148.75,
      volume: 1200,
      turnover: 178500,
      confirm: false,
    },
  ];

  // 1. Source pane ignores its own broadcast
  const selfRes = resolveSyncedCrosshairTarget({
    event: {
      sourcePaneId: 'pane-1',
      sourceSymbol: 'BTCUSDT',
      sourceInterval: '15',
      time: 1_700_007_300,
      price: 64200,
    },
    targetPaneId: 'pane-1',
    targetSymbol: 'BTCUSDT',
    targetInterval: '15',
    targetKlines: klines60m,
    syncEnabled: true,
  });
  assert.equal(selfRes.isSelf, true);
  assert.equal(selfRes.shouldClear, false);

  // 2. Sibling pane with different symbol & 60m timeframe snaps 15m timestamp (1_700_007_300) to 60m bucket (1_700_006_400) and target candle close
  const crossSymbolRes = resolveSyncedCrosshairTarget({
    event: {
      sourcePaneId: 'pane-1',
      sourceSymbol: 'BTCUSDT',
      sourceInterval: '15',
      time: 1_700_007_300,
      price: 64200,
    },
    targetPaneId: 'pane-3',
    targetSymbol: 'SOLUSDT',
    targetInterval: '60',
    targetKlines: klines60m,
    syncEnabled: true,
  });
  assert.equal(crossSymbolRes.isSelf, false);
  assert.equal(crossSymbolRes.shouldClear, false);
  assert.equal(crossSymbolRes.timeMs, 1_700_006_400_000);
  assert.equal(crossSymbolRes.price, 148.75);
  assert.equal(crossSymbolRes.matchedCandle?.close, 148.75);

  // 3. Sibling pane with same symbol replicates exact cursor price
  const sameSymbolRes = resolveSyncedCrosshairTarget({
    event: {
      sourcePaneId: 'pane-1',
      sourceSymbol: 'SOLUSDT',
      sourceInterval: '15',
      time: 1_700_007_300,
      price: 149.2,
    },
    targetPaneId: 'pane-2',
    targetSymbol: 'SOLUSDT',
    targetInterval: '60',
    targetKlines: klines60m,
    syncEnabled: true,
  });
  assert.equal(sameSymbolRes.timeMs, 1_700_006_400_000);
  assert.equal(sameSymbolRes.price, 149.2);

  // 4. Disabling syncCrosshair immediately signals target pane to clear external crosshair
  const disabledRes = resolveSyncedCrosshairTarget({
    event: {
      sourcePaneId: 'pane-1',
      sourceSymbol: 'BTCUSDT',
      sourceInterval: '15',
      time: 1_700_007_300,
      price: 64200,
    },
    targetPaneId: 'pane-3',
    targetSymbol: 'SOLUSDT',
    targetInterval: '60',
    targetKlines: klines60m,
    syncEnabled: false,
  });
  assert.equal(disabledRes.shouldClear, true);
  assert.equal(disabledRes.timeMs, null);
});

test('createCrosshairSyncBus deduplicates consecutive events, blocks re-entrant echo loops, and clears cleanly', async () => {
  const { createCrosshairSyncBus } = await import('../../src/lib/crosshairSync');
  const bus = createCrosshairSyncBus();

  const received: Array<{ sourcePaneId: string; time: number | null; price: number | null } | null> = [];
  let echoAttempts = 0;

  const unsubA = bus.subscribe((ev) => {
    received.push(
      ev ? { sourcePaneId: ev.sourcePaneId, time: ev.time, price: ev.price } : null
    );
    // Simulate a faulty sibling pane attempting to re-publish synchronously during notification
    if (ev && ev.sourcePaneId === 'pane-1') {
      echoAttempts += 1;
      bus.publish({
        sourcePaneId: 'pane-2',
        sourceSymbol: 'BTCUSDT',
        sourceInterval: '15',
        time: ev.time,
        price: ev.price,
      });
    }
  });

  const sampleEvent = {
    sourcePaneId: 'pane-1',
    sourceSymbol: 'BTCUSDT',
    sourceInterval: '15' as const,
    time: 1_700_006_400,
    price: 68_420.5,
  };

  // First publish delivers once; re-entrant echo from pane-2 is blocked
  bus.publish(sampleEvent);
  assert.equal(received.length, 1);
  assert.equal(echoAttempts, 1);
  assert.equal(bus.getLastEvent()?.sourcePaneId, 'pane-1');

  // Identical consecutive publish is deduplicated
  bus.publish({ ...sampleEvent });
  assert.equal(received.length, 1);

  // Clear notifies listeners with null and deduplicates repeated clears
  bus.clear();
  bus.clear();
  assert.equal(received.length, 2);
  assert.equal(received[1], null);
  assert.equal(bus.getLastEvent(), null);

  unsubA();
});

test('orderbookGrouping computes exact decimal tick ladders and non-overlapping bid/ask buckets', async () => {
  const {
    formatTickSizeLabel,
    getDecimalsForTickSize,
    getSelectableTickSizes,
    groupOrderbookLevels,
  } = await import('../../src/lib/orderbookGrouping');

  assert.equal(getDecimalsForTickSize(0.1), 1);
  assert.equal(getDecimalsForTickSize(0.05), 2);
  assert.equal(getDecimalsForTickSize(1), 0);
  assert.equal(getDecimalsForTickSize(5), 0);
  assert.equal(getDecimalsForTickSize(10), 0);
  assert.equal(getDecimalsForTickSize(1e-5), 5);
  assert.equal(formatTickSizeLabel(0.1), '0.1');
  assert.equal(formatTickSizeLabel(5), '5');

  const btcTicks = getSelectableTickSizes(0.1, 1, 80_000);
  assert.ok(btcTicks.includes(0.1));
  assert.ok(btcTicks.includes(1));
  assert.ok(btcTicks.includes(5));
  assert.ok(btcTicks.includes(10));

  // Even before instrument tickSize hydrates (undefined, fallback priceScale 2), high-priced pairs keep 0.1/1/5/10
  const unhydratedHighPriceTicks = getSelectableTickSizes(undefined, 2, 50_000);
  assert.ok(unhydratedHighPriceTicks.includes(0.1));
  assert.ok(unhydratedHighPriceTicks.includes(1));
  assert.ok(unhydratedHighPriceTicks.includes(5));
  assert.ok(unhydratedHighPriceTicks.includes(10));

  // Bids floor DOWN to tick multiple (sorted desc); Asks ceil UP to tick multiple (sorted asc)
  const rawBids = [
    { price: 68424.9, size: 1.2 },
    { price: 68420.1, size: 2.3 },
    { price: 68419.8, size: 0.5 },
    { price: 68415.0, size: 1.5 },
  ];
  const rawAsks = [
    { price: 68425.1, size: 0.8 },
    { price: 68429.9, size: 1.1 },
    { price: 68430.0, size: 2.0 },
    { price: 68430.2, size: 0.4 },
  ];

  const groupedBids5 = groupOrderbookLevels(rawBids, 5, 'bid', 10);
  assert.deepEqual(groupedBids5, [
    { price: 68420, size: 3.5 },
    { price: 68415, size: 2 },
  ]);

  const groupedAsks5 = groupOrderbookLevels(rawAsks, 5, 'ask', 10);
  assert.deepEqual(groupedAsks5, [
    { price: 68430, size: 3.9 },
    { price: 68435, size: 0.4 },
  ]);

  // Verify bids and asks never overlap even across boundary prices (e.g. 68424.9 vs 68425.1)
  assert.ok(groupedBids5[0].price < groupedAsks5[0].price);

  // Verify sub-dollar 0.1 tick precision without float drift (e.g., 0.1 + 0.2 !== 0.30000000000000004)
  const subDollarBids = [
    { price: 0.34, size: 10 },
    { price: 0.31, size: 5 },
    { price: 0.29, size: 8 },
  ];
  const groupedSub = groupOrderbookLevels(subDollarBids, 0.1, 'bid', 10);
  assert.deepEqual(groupedSub, [
    { price: 0.3, size: 15 },
    { price: 0.2, size: 8 },
  ]);
});

test('indicatorPresets Quick Save derives unique named presets and matches active indicator sets', async () => {
  const { DEFAULT_RSI_CONFIG, DEFAULT_SMC_CONFIG } = await import('../../shared/types');
  const {
    buildQuickSavePresetName,
    doesPresetMatchIndicators,
    summarizeEnabledIndicators,
  } = await import('../../src/lib/indicatorPresets');

  const clean = {
    ema20: false,
    ema50: false,
    ema200: false,
    sma50: false,
    vwap: false,
    bb: false,
    volume: false,
    volumeProfile: false,
    priceHeatmap: false,
    rsi: false,
    rsiConfig: { ...DEFAULT_RSI_CONFIG },
    macd: false,
    atr: false,
    smc: { ...DEFAULT_SMC_CONFIG, enabled: false },
  };
  assert.deepEqual(summarizeEnabledIndicators(clean), []);
  assert.equal(buildQuickSavePresetName(clean, []), 'Clean Chart');

  const scalping = {
    ...clean,
    ema20: true,
    rsi: true,
    smc: { ...clean.smc, enabled: true },
  };
  assert.deepEqual(summarizeEnabledIndicators(scalping), ['EMA 20', 'RSI', 'SMC']);
  const firstName = buildQuickSavePresetName(scalping, []);
  assert.equal(firstName, 'EMA 20 + RSI + SMC');

  // Deduplicates cleanly when Quick Save is clicked again with an identical set
  const secondName = buildQuickSavePresetName(scalping, [{ name: firstName }]);
  assert.equal(secondName, 'EMA 20 + RSI + SMC #2');

  // Custom name override is preserved
  assert.equal(buildQuickSavePresetName(scalping, [{ name: firstName }], '  My Scalp  '), 'My Scalp');

  // Compact naming for 4+ active indicators
  const heavy = { ...scalping, ema50: true, macd: true };
  assert.equal(buildQuickSavePresetName(heavy, []), 'EMA 20 + EMA 50 +3');

  const preset = {
    id: 'ind-1',
    name: firstName,
    indicators: scalping,
    candleStyle: { upColor: '#10b981', downColor: '#f43f5e' },
    isDefault: false,
    updatedAt: new Date().toISOString(),
  };
  assert.equal(doesPresetMatchIndicators(preset, scalping), true);
  assert.equal(doesPresetMatchIndicators(preset, heavy), false);
});

test('closeAllPaperPositionsForSymbol liquidates all open positions for the active symbol and keeps other symbols open', async () => {
  const {
    closeAllPaperPositionsForSymbol,
    createDefaultPaperAccount,
    placePaperOrder,
  } = await import('../../src/lib/paperTrading');

  let acc = createDefaultPaperAccount(10_000);
  acc = placePaperOrder(acc, {
    id: 'btc-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.5,
    entryPrice: 60_000,
    livePrice: 60_000,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
    nowMs: 1_000,
  });
  acc = placePaperOrder(acc, {
    id: 'btc-2',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.25,
    entryPrice: 61_000,
    livePrice: 61_000,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
    nowMs: 2_000,
  });
  acc = placePaperOrder(acc, {
    id: 'eth-1',
    symbol: 'ETHUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 2,
    entryPrice: 3_000,
    livePrice: 3_000,
    leverage: 5,
    takeProfit: null,
    stopLoss: null,
    nowMs: 3_000,
  });

  // Liquidate all BTCUSDT positions at 62,000 (+1,000 + +250 = +1,250 realized PnL)
  const afterCloseBtc = closeAllPaperPositionsForSymbol(acc, 'BTCUSDT', 62_000, 4_000);
  assert.equal(afterCloseBtc.positions.length, 1);
  assert.equal(afterCloseBtc.positions[0].symbol, 'ETHUSDT');
  assert.equal(afterCloseBtc.history.length, 2);
  assert.ok(Math.abs(afterCloseBtc.balanceUsd - 11_250) < 1e-6);

  // Calling again for BTCUSDT when none are open is a no-op
  const noop = closeAllPaperPositionsForSymbol(afterCloseBtc, 'BTCUSDT', 62_500, 5_000);
  assert.equal(noop, afterCloseBtc);
});

test('shouldSyncViewportOverlays keeps chart DOM overlays synced for placed paper orders/positions even without trade preview', async () => {
  const { shouldSyncViewportOverlays } = await import('../../src/chart/velaDrawings');

  assert.equal(
    shouldSyncViewportOverlays({
      hasTradePreview: false,
      priceAlertCount: 0,
      paperPositionCount: 0,
      paperOrderCount: 0,
    }),
    false
  );
  assert.equal(
    shouldSyncViewportOverlays({
      hasTradePreview: false,
      priceAlertCount: 0,
      paperPositionCount: 0,
      paperOrderCount: 1,
    }),
    true
  );
  assert.equal(
    shouldSyncViewportOverlays({
      hasTradePreview: false,
      priceAlertCount: 0,
      paperPositionCount: 1,
      paperOrderCount: 0,
    }),
    true
  );
  assert.equal(
    shouldSyncViewportOverlays({
      hasTradePreview: true,
      priceAlertCount: 0,
      paperPositionCount: 0,
      paperOrderCount: 0,
    }),
    true
  );
  assert.equal(
    shouldSyncViewportOverlays({
      hasTradePreview: false,
      priceAlertCount: 2,
      paperPositionCount: 0,
      paperOrderCount: 0,
    }),
    true
  );
});




