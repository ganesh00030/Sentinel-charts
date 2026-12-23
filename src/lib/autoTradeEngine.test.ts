import assert from 'node:assert/strict';
import test from 'node:test';
import type { AlertLogRecord, BybitKline } from '../../shared/types.ts';
import {
  buildAutoTradeDedupKey,
  buildAutoTradeLogSummary,
  computeAutoTradeSetup,
  createDefaultAutoTradeConfig,
  formatMatchedEventLabels,
  getClosedKlines,
  matchAlertToAutoTrade,
  quantizePriceToTick,
  quantizeQtyToStep,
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
