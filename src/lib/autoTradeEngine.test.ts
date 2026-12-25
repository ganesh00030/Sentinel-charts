import assert from 'node:assert/strict';
import test from 'node:test';
import type { AlertLogRecord, BybitKline } from '../../shared/types.ts';
import {
  areKlinesFresh,
  buildAutoTradeDedupKey,
  buildAutoTradeLogSummary,
  buildAutoTradePositionDrawing,
  buildMissingAutoTradeDrawingsFromLogs,
  computeAutoTradeSetup,
  createDefaultAutoTradeConfig,
  DEFAULT_AUTO_TRADE_FEE_RATE,
  formatMatchedEventLabels,
  getAccountRiskConfig,
  getClosedKlines,
  getSmcTimeframeDurationMs,
  hasMatchingAutoTradePositionDrawing,
  isPaperFillBracketValid,
  matchAlertToAutoTrade,
  normalizeAlertTimeframe,
  normalizeAutoTradeConfig,
  quantizePriceToTick,
  quantizeQtyToStep,
  resolveFreshPaperFillPrice,
} from './autoTradeEngine.ts';

function makeTrendingKlines(count: number, startPrice = 100, step = 0.5): BybitKline[] {
  const baseSec = 1_700_000_000;
  const klines: BybitKline[] = [];
  for (let i = 0; i < count; i += 1) {
    const wave = Math.sin(i / 2.2) * 2.5;
    const open = startPrice + i * step + wave;
    const close = open + (i % 3 === 0 ? -0.8 : 1.1);
    const high = Math.max(open, close) + 1.2;
    const low = Math.min(open, close) - 1.2;
    klines.push({
      time: baseSec + i * 900,
      startTimeMs: (baseSec + i * 900) * 1000,
      open: Number(open.toFixed(2)),
      high: Number(high.toFixed(2)),
      low: Number(low.toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 1000,
      turnover: 1000 * Number(close.toFixed(2)),
    });
  }
  return klines;
}

test('quantizePriceToTick and quantizeQtyToStep respect exact exchange precision', () => {
  assert.equal(quantizePriceToTick(100.1234, 0.05, 'floor'), 100.1);
  assert.equal(quantizePriceToTick(100.1234, 0.05, 'ceil'), 100.15);
  assert.equal(quantizePriceToTick(0.90894, 0.0001, 'round'), 0.9089);
  assert.equal(quantizeQtyToStep(1.239, 0.01, 0.1), 1.23);
  assert.equal(quantizeQtyToStep(0.05, 0.01, 0.1), 0);
});

test('getClosedKlines strictly drops the unclosed live candle', () => {
  const klines = makeTrendingKlines(5);
  const lastOpenMs = klines[klines.length - 1].time * 1000;
  const midCandleNow = lastOpenMs + 450_000;
  const closed = getClosedKlines(klines, '15', midCandleNow);
  assert.equal(closed.length, 4);
  const afterCloseNow = lastOpenMs + 901_000;
  const closedAll = getClosedKlines(klines, '15', afterCloseNow);
  assert.equal(closedAll.length, 5);
});

test('matchAlertToAutoTrade prioritizes EMA and CSD focus and filters tests/TF/direction', () => {
  const cfg = { ...createDefaultAutoTradeConfig(), enabled: true, timeframes: ['15m', '1H'] as const };
  const baseAlert: AlertLogRecord = {
    id: 'log-1',
    alertId: 'rule-ema',
    symbol: 'BTCUSDT',
    triggerPrice: 95000,
    message: 'H1 EMA 20/50/200 + RSI Trend Bullish',
    deliveredChannels: ['in_app'],
    triggeredAt: new Date().toISOString(),
    timeframe: '1H',
    direction: 'bullish',
    eventIds: ['ema_rsi_trend'],
    symbols: ['BTCUSDT'],
  };

  const emaMatch = matchAlertToAutoTrade(baseAlert, { ...cfg, timeframes: [...cfg.timeframes] });
  assert.equal(emaMatch.matched, true);
  assert.equal(emaMatch.strategyTag, 'EMA');
  assert.equal(emaMatch.side, 'Buy');

  const testIgnored = matchAlertToAutoTrade(
    { ...baseAlert, message: '[TEST] H1 EMA 20/50/200 + RSI Trend Bullish' },
    { ...cfg, timeframes: [...cfg.timeframes] }
  );
  assert.equal(testIgnored.matched, false);

  const csdAlert: AlertLogRecord = {
    ...baseAlert,
    id: 'log-2',
    ruleName: 'D41 $$$ + csd',
    message: 'M15 CISD after Liquidity Sweep Bearish',
    timeframe: '15m',
    direction: 'bearish',
    eventIds: ['cisd_after_sweep'],
    symbols: ['ETHUSDT', 'SOLUSDT'],
  };
  const csdMatch = matchAlertToAutoTrade(csdAlert, { ...cfg, strategyFocus: 'csd', timeframes: [...cfg.timeframes] });
  assert.equal(csdMatch.matched, true);
  assert.equal(csdMatch.strategyTag, 'CSD');
  assert.equal(csdMatch.side, 'Sell');
  assert.deepEqual(csdMatch.symbols, ['ETHUSDT', 'SOLUSDT']);

  const tfBlocked = matchAlertToAutoTrade(
    { ...csdAlert, timeframe: '4H' },
    { ...cfg, timeframes: [...cfg.timeframes] }
  );
  assert.equal(tfBlocked.matched, false);

  const dedupA = buildAutoTradeDedupKey({ symbol: 'btcusdt', timeframe: '1H', side: 'Buy', closeTimeMs: 123456 });
  const dedupB = buildAutoTradeDedupKey({ symbol: 'BTCUSDT', timeframe: '1H', side: 'Buy', closeTimeMs: 123456 });
  assert.equal(dedupA, dedupB);
});

test('computeAutoTradeSetup calculates candle-close entry, internal swing / ATR SL, fixed R:R, and trailing stop', () => {
  const klines = makeTrendingKlines(80, 100, 0.2);
  const afterCloseMs = (klines[klines.length - 1].time + 900) * 1000 + 2000;
  const cfg = {
    ...createDefaultAutoTradeConfig(),
    enabled: true,
    slMode: 'atr' as const,
    atrPeriod: 14,
    atrMultiplier: 1.5,
    tpMode: 'fixed_and_trailing' as const,
    fixedRrRatio: 2.5,
    trailingActivationR: 1,
    trailingCallbackMode: 'r' as const,
    trailingCallbackValue: 0.5,
    riskMode: 'risk_usd' as const,
    riskValue: 50,
    leverage: 10,
  };

  const setup = computeAutoTradeSetup({
    symbol: 'SOLUSDT',
    interval: '15',
    klines,
    side: 'Buy',
    config: cfg,
    accountBalanceUsd: 10_000,
    instrument: { priceScale: 2, tickSize: 0.01, qtyStep: 0.1, minOrderQty: 0.1, maxLeverage: 50 },
    nowMs: afterCloseMs,
  });

  assert.equal(setup.valid, true);
  assert.equal(setup.entryPrice, quantizePriceToTick(klines[klines.length - 1].close, 0.01, 'round'));
  assert.ok(setup.stopLoss < setup.entryPrice);
  assert.ok(setup.takeProfit !== null && setup.takeProfit > setup.entryPrice);
  assert.ok(setup.trailingStop !== null);
  assert.equal(setup.trailingStop?.activated, false);
  assert.ok(setup.trailingStop!.activationPrice! > setup.entryPrice);
  assert.ok(setup.riskReward !== null && Math.abs(setup.riskReward - 2.5) < 0.05);
  assert.ok(setup.riskUsd <= 51 && setup.riskUsd > 40);
  assert.ok(setup.atrValue !== null && setup.atrValue > 0);

  const swingSetup = computeAutoTradeSetup({
    symbol: 'SOLUSDT',
    interval: '15',
    klines,
    side: 'Buy',
    config: { ...cfg, slMode: 'internal_swing', swingBufferTicks: 10, swingBufferPct: 0.1 },
    accountBalanceUsd: 10_000,
    instrument: { priceScale: 2, tickSize: 0.01, qtyStep: 0.1, minOrderQty: 0.1, maxLeverage: 50 },
    nowMs: afterCloseMs,
  });
  assert.equal(swingSetup.valid, true);
  assert.ok(swingSetup.stopLoss < swingSetup.entryPrice);
  assert.match(swingSetup.slSource, /Swing|Bar/);
});

test('formatMatchedEventLabels and buildAutoTradeLogSummary explain why trades triggered', () => {
  assert.deepEqual(
    formatMatchedEventLabels(['ema_rsi_trend', 'cisd_after_sweep', 'EMA_RSI_TREND']),
    ['EMA+RSI', 'CISD+Sweep']
  );

  const filled = buildAutoTradeLogSummary({
    status: 'filled',
    strategyTag: 'EMA+CSD',
    side: 'Buy',
    timeframe: '1H',
    ruleName: 'Ema Rsi',
    matchedEvents: ['ema_rsi_trend', 'cisd'],
    slSource: 'Int. Swing Low + buf',
  });
  assert.match(filled, /1H candle close confirmed "Ema Rsi" · EMA\+RSI \+ CISD/);
  assert.match(filled, /Bullish Long entry, SL via Int\. Swing Low \+ buf/);

  const skipped = buildAutoTradeLogSummary({
    status: 'skipped',
    strategyTag: 'CSD',
    side: 'Sell',
    timeframe: '15m',
    matchedEvents: ['cisd_after_sweep'],
    reason: 'Cooldown active (15m)',
  });
  assert.match(skipped, /15m CISD\+Sweep \(Bearish Short\) skipped: Cooldown active \(15m\)/);

  const sim = buildAutoTradeLogSummary({
    status: 'filled',
    strategyTag: 'RULE',
    side: 'Buy',
    timeframe: '4H',
    slSource: '1.5× ATR(14)',
    simulated: true,
  });
  assert.match(sim, /Manual 4H Bullish Long paper test/);
});

test('buildAutoTradePositionDrawing builds 10-candle Long/Short Vela drawings with exact clamping and deterministic IDs', () => {
  assert.equal(getSmcTimeframeDurationMs('15m'), 900_000);
  assert.equal(getSmcTimeframeDurationMs('1H'), 3_600_000);
  assert.equal(getSmcTimeframeDurationMs('4H'), 14_400_000);

  const candleSec = 1_700_000_000;
  const longBox = buildAutoTradePositionDrawing({
    symbol: 'raydiumusdt',
    timeframe: '15m',
    side: 'Buy',
    entryPrice: 1.2,
    stopLoss: 1.18,
    takeProfit: 1.242,
    candleTimeSec: candleSec,
    candlesWidth: 10,
    accountBalanceUsd: 10_000,
    riskPercent: 1,
    label: 'AUTO 15m LONG · PAPER',
  });
  assert.ok(longBox);
  assert.equal(longBox.type, 'longposition');
  assert.equal(longBox.id, `auto-pos-RAYDIUMUSDT-15m-long-${candleSec * 1000}`);
  assert.equal(longBox.anchors[0].time, candleSec * 1000);
  assert.equal(longBox.anchors[1].time - longBox.anchors[0].time, 10 * 900_000);
  assert.equal(longBox.anchors[2].time - longBox.anchors[0].time, 10 * 900_000);
  assert.equal(longBox.anchors[0].price, 1.2);
  assert.equal(longBox.anchors[1].price, 1.18);
  assert.equal(longBox.anchors[2].price, 1.242);

  // Short with null TP falls back to 2R below entry and spans 10 x 4H candles
  const shortBox = buildAutoTradePositionDrawing({
    symbol: 'BTCUSDT',
    timeframe: '4H',
    side: 'Sell',
    entryPrice: 95_000,
    stopLoss: 96_000,
    takeProfit: null,
    candleTimeSec: candleSec,
    accountBalanceUsd: 1_000,
    riskPercent: 0.5,
  });
  assert.ok(shortBox);
  assert.equal(shortBox.type, 'shortposition');
  assert.equal(shortBox.anchors[1].time - shortBox.anchors[0].time, 10 * 14_400_000);
  assert.equal(shortBox.anchors[2].price, 93_000);
  assert.ok(shortBox.anchors[1].price > shortBox.anchors[0].price);
  assert.ok(shortBox.anchors[2].price < shortBox.anchors[0].price);
});

test('per-account risk configs migrate cleanly, clamp independently, and size each account separately', () => {
  // Legacy config missing accountRisks migrates top-level risk to all 3 accounts
  const migrated = normalizeAutoTradeConfig({
    enabled: true,
    platform: 'bybit_1',
    riskMode: 'risk_usd',
    riskValue: 12,
    leverage: 15,
    maxConcurrentPositions: 4,
    cooldownMinutes: 20,
  });
  assert.equal(getAccountRiskConfig(migrated, 'paper').riskValue, 12);
  assert.equal(getAccountRiskConfig(migrated, 'bybit_1').riskValue, 12);
  assert.equal(getAccountRiskConfig(migrated, 'bybit_2').riskValue, 12);
  assert.equal(getAccountRiskConfig(migrated, 'bybit_1').leverage, 15);
  assert.equal(getAccountRiskConfig(migrated, 'bybit_2').maxConcurrentPositions, 4);

  // Explicit accountRisks remain completely independent and clamp individually
  const custom = normalizeAutoTradeConfig({
    ...createDefaultAutoTradeConfig(),
    accountRisks: {
      paper: { riskMode: 'risk_usd', riskValue: 50, leverage: 20, maxConcurrentPositions: 5, cooldownMinutes: 15 },
      bybit_1: { riskMode: 'risk_usd', riskValue: 5, leverage: 10, maxConcurrentPositions: 2, cooldownMinutes: 30 },
      bybit_2: { riskMode: 'risk_usd', riskValue: 50, leverage: 25, maxConcurrentPositions: 6, cooldownMinutes: 10 },
    },
  });
  assert.equal(custom.accountRisks.bybit_1.riskValue, 5);
  assert.equal(custom.accountRisks.bybit_1.leverage, 10);
  assert.equal(custom.accountRisks.bybit_2.riskValue, 50);
  assert.equal(custom.accountRisks.bybit_2.leverage, 25);

  const klines = makeTrendingKlines(80, 100, 0.2);
  const afterCloseMs = (klines[klines.length - 1].time + 900) * 1000 + 2000;
  const setup1 = computeAutoTradeSetup({
    symbol: 'SOLUSDT',
    interval: '15',
    klines,
    side: 'Buy',
    config: { ...custom, slMode: 'atr', atrPeriod: 14, atrMultiplier: 1.5 },
    platform: 'bybit_1',
    accountBalanceUsd: 1_000,
    instrument: { priceScale: 2, tickSize: 0.01, qtyStep: 0.01, minOrderQty: 0.01, maxLeverage: 50 },
    nowMs: afterCloseMs,
  });
  const setup2 = computeAutoTradeSetup({
    symbol: 'SOLUSDT',
    interval: '15',
    klines,
    side: 'Buy',
    config: { ...custom, slMode: 'atr', atrPeriod: 14, atrMultiplier: 1.5 },
    platform: 'bybit_2',
    accountBalanceUsd: 10_000,
    instrument: { priceScale: 2, tickSize: 0.01, qtyStep: 0.01, minOrderQty: 0.01, maxLeverage: 50 },
    nowMs: afterCloseMs,
  });

  assert.equal(setup1.valid, true);
  assert.equal(setup2.valid, true);
  assert.ok(setup1.riskUsd > 4 && setup1.riskUsd <= 5.1, `Expected ~$5 risk on bybit_1, got ${setup1.riskUsd}`);
  assert.ok(setup2.riskUsd > 45 && setup2.riskUsd <= 51, `Expected ~$50 risk on bybit_2, got ${setup2.riskUsd}`);
  assert.ok(setup2.qty > setup1.qty * 9 && setup2.qty < setup1.qty * 11);
});

test('normalizeAlertTimeframe rejects 1-minute (1m) while keeping 1M and M as Monthly', () => {
  assert.equal(normalizeAlertTimeframe('1m'), null);
  assert.equal(normalizeAlertTimeframe(' 1m '), null);
  assert.equal(normalizeAlertTimeframe('1M'), 'M');
  assert.equal(normalizeAlertTimeframe('M'), 'M');
  assert.equal(normalizeAlertTimeframe('15m'), '15m');
  assert.equal(normalizeAlertTimeframe('15M'), '15m');
});

test('normalizeAutoTradeConfig preserves bybit_1 $5/3 defaults when legacy risk fields or slot entries are omitted', () => {
  const fromEmpty = normalizeAutoTradeConfig({ enabled: true });
  assert.equal(fromEmpty.accountRisks.bybit_1.riskValue, 5);
  assert.equal(fromEmpty.accountRisks.bybit_1.maxConcurrentPositions, 3);
  assert.equal(fromEmpty.accountRisks.paper.riskValue, 50);
  assert.equal(fromEmpty.accountRisks.paper.maxConcurrentPositions, 5);
  assert.equal(fromEmpty.accountRisks.bybit_2.riskValue, 50);

  // Partial modern config with accountRisks.paper and top-level riskValue must NOT inflate bybit_1
  const partialModern = normalizeAutoTradeConfig({
    platform: 'paper',
    riskValue: 80,
    maxConcurrentPositions: 8,
    accountRisks: {
      paper: { riskMode: 'risk_usd', riskValue: 80, leverage: 25, maxConcurrentPositions: 8, cooldownMinutes: 10 },
    },
  });
  assert.equal(partialModern.accountRisks.paper.riskValue, 80);
  assert.equal(partialModern.accountRisks.bybit_1.riskValue, 5);
  assert.equal(partialModern.accountRisks.bybit_1.maxConcurrentPositions, 3);
  assert.equal(partialModern.accountRisks.bybit_2.riskValue, 50);
});

test('normalizeAutoTradeConfig honors explicit enabled: false as a master disarm across armedAccounts', () => {
  const disarmed = normalizeAutoTradeConfig({
    enabled: false,
    armedAccounts: { paper: true, bybit_1: true, bybit_2: true },
  });
  assert.equal(disarmed.enabled, false);
  assert.deepEqual(disarmed.armedAccounts, {
    paper: false,
    bybit_1: false,
    bybit_2: false,
  });

  // Omitting enabled still derives enabled from armedAccounts
  const derived = normalizeAutoTradeConfig({
    armedAccounts: { paper: true, bybit_1: false, bybit_2: false },
  });
  assert.equal(derived.enabled, true);
  assert.equal(derived.armedAccounts.paper, true);
});

test('computeAutoTradeSetup includes round-trip fee buffer, clamps leverage, and checks availableMarginUsd', () => {
  const klines = makeTrendingKlines(80, 100, 0.2);
  const afterCloseMs = (klines[klines.length - 1].time + 900) * 1000 + 2000;
  const cfg = {
    ...createDefaultAutoTradeConfig(),
    slMode: 'atr' as const,
    atrPeriod: 14,
    atrMultiplier: 1.5,
    riskMode: 'risk_usd' as const,
    riskValue: 50,
    leverage: 100,
    accountRisks: {
      ...createDefaultAutoTradeConfig().accountRisks,
      paper: { riskMode: 'risk_usd' as const, riskValue: 50, leverage: 100, maxConcurrentPositions: 5, cooldownMinutes: 15 },
    },
  };
  const instrument = { priceScale: 2, tickSize: 0.01, qtyStep: 0.01, minOrderQty: 0.01, maxLeverage: 25 };

  const withFees = computeAutoTradeSetup({
    symbol: 'SOLUSDT',
    interval: '15',
    klines,
    side: 'Buy',
    config: cfg,
    platform: 'paper',
    accountBalanceUsd: 10_000,
    instrument,
    nowMs: afterCloseMs,
  });
  const zeroFees = computeAutoTradeSetup({
    symbol: 'SOLUSDT',
    interval: '15',
    klines,
    side: 'Buy',
    config: cfg,
    platform: 'paper',
    accountBalanceUsd: 10_000,
    roundTripFeeRate: 0,
    instrument,
    nowMs: afterCloseMs,
  });

  assert.equal(withFees.valid, true);
  assert.equal(withFees.leverage, 25);
  assert.ok(withFees.estimatedFeesUsd !== undefined && withFees.estimatedFeesUsd > 0);
  assert.ok(withFees.qty < zeroFees.qty);
  assert.ok(
    withFees.riskUsd + (withFees.estimatedFeesUsd ?? 0) <= 50.01,
    `Expected total risk incl. fees <= $50, got ${withFees.riskUsd + (withFees.estimatedFeesUsd ?? 0)}`
  );
  assert.equal(zeroFees.estimatedFeesUsd, 0);

  // Tight SL (~0.05%) with default fee rate (0.11%) shrinks qty so total stop-out loss incl. fees stays <= $50
  const baseSec = 1_700_000_000;
  const tightBars: BybitKline[] = Array.from({ length: 40 }, (_, i) => ({
    time: baseSec + i * 900,
    startTimeMs: (baseSec + i * 900) * 1000,
    open: 100,
    high: 100.03,
    low: 99.97,
    close: 100,
    volume: 1000,
    turnover: 100_000,
  }));
  const tightAfterCloseMs = (tightBars[tightBars.length - 1].time + 900) * 1000 + 2000;
  const tightSetup = computeAutoTradeSetup({
    symbol: 'ETHUSDT',
    interval: '15',
    klines: tightBars,
    side: 'Buy',
    config: { ...cfg, atrMultiplier: 0.5 },
    platform: 'paper',
    accountBalanceUsd: 10_000,
    roundTripFeeRate: DEFAULT_AUTO_TRADE_FEE_RATE,
    instrument: { priceScale: 2, tickSize: 0.01, qtyStep: 0.01, minOrderQty: 0.01, maxLeverage: 100 },
    nowMs: tightAfterCloseMs,
  });
  assert.equal(tightSetup.valid, true);
  assert.ok(tightSetup.riskUsd + (tightSetup.estimatedFeesUsd ?? 0) <= 50.01);

  // Insufficient availableMarginUsd rejects cleanly even when total accountBalanceUsd is large
  const lowFreeMargin = computeAutoTradeSetup({
    symbol: 'SOLUSDT',
    interval: '15',
    klines,
    side: 'Buy',
    config: cfg,
    platform: 'paper',
    accountBalanceUsd: 10_000,
    availableMarginUsd: 10,
    instrument,
    nowMs: afterCloseMs,
  });
  assert.equal(lowFreeMargin.valid, false);
  assert.match(lowFreeMargin.error ?? '', /exceeds available margin/i);
});

test('platform-scoped auto-trade drawings avoid collisions across paper, bybit_1, and bybit_2 and backfill safely', () => {
  const candleCloseMs = 1_700_000_900_000;
  const paperBox = buildAutoTradePositionDrawing({
    symbol: 'BTCUSDT',
    timeframe: '15m',
    side: 'Buy',
    entryPrice: 90_000,
    stopLoss: 89_000,
    takeProfit: 92_000,
    candleCloseMs,
    platform: 'paper',
    label: 'AUTO 15m LONG · PAPER',
  });
  const bybit1Box = buildAutoTradePositionDrawing({
    symbol: 'BTCUSDT',
    timeframe: '15m',
    side: 'Buy',
    entryPrice: 90_000,
    stopLoss: 89_000,
    takeProfit: 92_000,
    candleCloseMs,
    platform: 'bybit_1',
    label: 'AUTO 15m LONG · BYBIT_1',
  });
  const bybit2Box = buildAutoTradePositionDrawing({
    symbol: 'BTCUSDT',
    timeframe: '15m',
    side: 'Buy',
    entryPrice: 90_000,
    stopLoss: 89_000,
    takeProfit: 92_000,
    candleCloseMs,
    platform: 'bybit_2',
    label: 'AUTO 15m LONG · BYBIT_2',
  });
  assert.ok(paperBox && bybit1Box && bybit2Box);
  assert.equal(new Set([paperBox.id, bybit1Box.id, bybit2Box.id]).size, 3);
  assert.match(paperBox.id, /-paper$/);
  assert.match(bybit1Box.id, /-bybit_1$/);
  assert.match(bybit2Box.id, /-bybit_2$/);

  // Legacy un-scoped ID matches its own platform label without duplicating,
  // while allowing a different platform to keep its own drawing.
  const legacyPaperId = paperBox.id.replace(/-paper$/, '');
  const legacyDoc = [{ id: legacyPaperId, text: { value: 'AUTO 15m LONG · PAPER' } }];
  assert.equal(hasMatchingAutoTradePositionDrawing(legacyDoc, paperBox.id, 'paper'), true);
  assert.equal(hasMatchingAutoTradePositionDrawing(legacyDoc, bybit1Box.id, 'bybit_1'), false);

  // Backfill restores missing drawings for all accounts while respecting tombstones & reconciledIds.
  const backfilled = buildMissingAutoTradeDrawingsFromLogs({
    logs: [
      {
        id: 'log-paper',
        timestampMs: 5_000,
        status: 'filled',
        platform: 'paper',
        strategyTag: 'RULE',
        symbol: 'BTCUSDT',
        timeframe: '15m',
        side: 'Buy',
        entryPrice: 90_000,
        stopLoss: 89_000,
        takeProfit: 92_000,
        candleCloseMs,
        riskUsd: 100,
        reason: 'filled',
      },
      {
        id: 'log-bybit1',
        timestampMs: 5_100,
        status: 'filled',
        platform: 'bybit_1',
        strategyTag: 'RULE',
        symbol: 'BTCUSDT',
        timeframe: '15m',
        side: 'Buy',
        entryPrice: 90_000,
        stopLoss: 89_000,
        takeProfit: 92_000,
        candleCloseMs,
        riskUsd: 10,
        reason: 'filled',
      },
      {
        id: 'log-tombstoned',
        timestampMs: 4_000,
        status: 'filled',
        platform: 'bybit_2',
        strategyTag: 'RULE',
        symbol: 'ETHUSDT',
        timeframe: '15m',
        side: 'Sell',
        entryPrice: 3_000,
        stopLoss: 3_050,
        takeProfit: 2_900,
        candleCloseMs,
        reason: 'filled',
      },
    ],
    existingBySymbol: {
      BTCUSDT: { drawings: legacyDoc },
      ETHUSDT: { drawings: [], deletedAtMs: 6_000 },
    },
  });
  assert.equal(backfilled.additionsBySymbol.BTCUSDT?.length, 1);
  assert.equal(backfilled.additionsBySymbol.BTCUSDT?.[0]?.id, bybit1Box.id);
  assert.equal(backfilled.additionsBySymbol.ETHUSDT, undefined);

  // Already-reconciled ID is not resurrected after a later user deletion.
  const noResurrect = buildMissingAutoTradeDrawingsFromLogs({
    logs: [
      {
        id: 'log-bybit1',
        timestampMs: 5_100,
        status: 'filled',
        platform: 'bybit_1',
        strategyTag: 'RULE',
        symbol: 'BTCUSDT',
        timeframe: '15m',
        side: 'Buy',
        entryPrice: 90_000,
        stopLoss: 89_000,
        takeProfit: 92_000,
        candleCloseMs,
        reason: 'filled',
      },
    ],
    existingBySymbol: { BTCUSDT: { drawings: [] } },
    reconciledIds: new Set([bybit1Box.id]),
  });
  assert.equal(noResurrect.additionsBySymbol.BTCUSDT, undefined);
});

test('resolveFreshPaperFillPrice ignores stale cached ticks and prefers fresh live sample or forming kline close', () => {
  const nowMs = Date.UTC(2026, 11, 25, 7, 55, 0);
  const open15mMs = Date.UTC(2026, 11, 25, 7, 45, 0);
  const stale15mMs = nowMs - 4 * 3_600_000;

  const freshKlines: BybitKline[] = [
    {
      time: Math.floor(open15mMs / 1000),
      startTimeMs: open15mMs,
      open: 8.802,
      high: 8.903,
      low: 8.802,
      close: 8.876,
      volume: 1000,
      turnover: 8876,
    },
  ];
  const staleKlines: BybitKline[] = [
    {
      time: Math.floor(stale15mMs / 1000),
      startTimeMs: stale15mMs,
      open: 8.70,
      high: 8.75,
      low: 8.69,
      close: 8.723,
      volume: 500,
      turnover: 4361,
    },
  ];

  assert.equal(areKlinesFresh(freshKlines, '15', nowMs), true);
  assert.equal(areKlinesFresh(staleKlines, '15', nowMs), false);

  // Exact CLANKERUSDT repro: stale cached ticker 8.723 must NOT override fresh forming bar 8.876
  assert.equal(
    resolveFreshPaperFillPrice({
      liveSample: { price: 8.723, receivedAtMs: nowMs - 3_600_000 },
      klines: freshKlines,
      interval: '15',
      setupEntryPrice: 8.802,
      nowMs,
    }),
    8.876
  );

  // Both sample and klines stale -> falls back to candle-close setupEntryPrice
  assert.equal(
    resolveFreshPaperFillPrice({
      liveSample: { price: 0.04926, receivedAtMs: nowMs - 2 * 3_600_000 },
      klines: staleKlines,
      interval: '15',
      setupEntryPrice: 0.05018,
      nowMs,
    }),
    0.05018
  );

  // Fresh live sample within 15s takes precedence over forming bar close
  assert.equal(
    resolveFreshPaperFillPrice({
      liveSample: { price: 8.879, receivedAtMs: nowMs - 2_000 },
      klines: freshKlines,
      interval: '15',
      setupEntryPrice: 8.802,
      nowMs,
    }),
    8.879
  );
});

test('isPaperFillBracketValid rejects crossed or missing stop loss and allows valid trailing-only setups', () => {
  // Exact CLANKERUSDT Buy repro: stale fill 8.723 < SL 8.7575 -> invalid
  assert.equal(
    isPaperFillBracketValid({
      side: 'Buy',
      fillPrice: 8.723,
      stopLoss: 8.7575,
      takeProfit: 8.891,
    }),
    false
  );
  // Exact DOGEUSDT Buy repro: stale fill 0.04926 < SL 0.04985 -> invalid
  assert.equal(
    isPaperFillBracketValid({
      side: 'Buy',
      fillPrice: 0.04926,
      stopLoss: 0.04985,
      takeProfit: 0.05084,
    }),
    false
  );
  // Buy fill already at or above TP -> invalid
  assert.equal(
    isPaperFillBracketValid({
      side: 'Buy',
      fillPrice: 8.895,
      stopLoss: 8.7575,
      takeProfit: 8.891,
    }),
    false
  );
  // Missing SL -> invalid
  assert.equal(
    isPaperFillBracketValid({
      side: 'Sell',
      fillPrice: 100,
      stopLoss: null,
      takeProfit: 95,
    }),
    false
  );
  // Valid Buy strictly inside (SL, TP)
  assert.equal(
    isPaperFillBracketValid({
      side: 'Buy',
      fillPrice: 8.876,
      stopLoss: 8.7575,
      takeProfit: 8.891,
    }),
    true
  );
  // Valid trailing-only Sell (takeProfit null, SL above entry)
  assert.equal(
    isPaperFillBracketValid({
      side: 'Sell',
      fillPrice: 100,
      stopLoss: 102,
      takeProfit: null,
    }),
    true
  );
});




