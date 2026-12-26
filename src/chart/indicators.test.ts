import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DRAWING_DEFAULTS,
  DEFAULT_RSI_CONFIG,
  normalizeRsiConfig,
  type BybitKline,
} from '../../shared/types.ts';
import {
  computeATR,
  computeBollingerBands,
  computeEMA,
  computeHeikinAshi,
  computeMACD,
  computeRSI,
  computeRsi1CrossSignals,
  computeRsiDivergences,
  computeSMA,
  computeVisibleVolumeProfile,
  computeVWAP,
  DEFAULT_CUSTOM_SCRIPT_CODE,
  evaluateCustomIndicator,
} from './indicators.ts';
import { computeSmcAnalysis, extractPeriodLevels, filterClosedSmcKlines } from './smc.ts';
import { findSmartMagnetSnap } from './smartMagnet.ts';
import {
  buildDualRsiLineWidths,
  buildDualRsiPriceLines,
  computeRsiCrossMarkerY,
} from './velaPlugins.ts';
import { computeSessionBoxes, getTradingSessionsSnapshot } from '../lib/sessions.ts';

function makeSyntheticCandles(prices: number[]): BybitKline[] {
  const start = 1700000000;
  return prices.map((close, idx) => {
    const open = idx === 0 ? close - 1 : prices[idx - 1];
    const high = Math.max(open, close) + 1.5;
    const low = Math.min(open, close) - 1.5;
    return {
      time: start + idx * 900,
      startTimeMs: (start + idx * 900) * 1000,
      open,
      high,
      low,
      close,
      volume: 100 + idx * 2,
      turnover: (100 + idx * 2) * close,
    };
  });
}

test('standard technical indicators compute valid series with expected invariants', () => {
  const wave: number[] = [];
  for (let i = 0; i < 80; i += 1) {
    wave.push(100 + i * 0.4 + Math.sin(i / 4) * 5);
  }
  const candles = makeSyntheticCandles(wave);

  const ha = computeHeikinAshi(candles);
  assert.equal(ha.length, candles.length);
  assert.ok(ha.every((c) => c.high >= c.low && c.high >= c.open && c.high >= c.close));

  const sma = computeSMA(candles, 20);
  const ema = computeEMA(candles, 20);
  assert.equal(sma.length, candles.length - 19);
  assert.equal(ema.length, candles.length - 19);

  const rsi = computeRSI(candles, 14);
  assert.ok(rsi.length > 50);
  assert.ok(rsi.every((pt) => pt.value >= 0 && pt.value <= 100));

  const macd = computeMACD(candles, 12, 26, 9);
  assert.ok(macd.length > 30);

  const vwap = computeVWAP(candles);
  assert.equal(vwap.length, candles.length);

  const bb = computeBollingerBands(candles, 20, 2);
  assert.ok(bb.length > 50);
  assert.ok(bb.every((b) => b.upper >= b.middle && b.middle >= b.lower));

  const atr = computeATR(candles, 14);
  assert.ok(atr.length > 50);
  assert.ok(atr.every((a) => a.value > 0));
});

test('SMC engine (smc.py port) detects BOS/CHoCH, Order Blocks with origin, CISD, OTE, and Period Levels', () => {
  const prices = [
    100, 102, 105, 108, 112, 115, 113, 110, 107, 104, 102, 105, 109, 114, 118, 122, 125,
    121, 117, 114, 112, 115, 119, 124, 129, 134, 130, 125, 118, 111, 105, 102, 98, 95,
    99, 103, 100, 96, 91, 88, 85, 89, 93, 97, 102, 108, 115, 122, 128, 135, 130, 124,
    120, 118, 116, 119, 123, 127, 132, 138, 142, 145,
  ];
  const candles = makeSyntheticCandles(prices);
  const periodLevels = extractPeriodLevels({
    daily: candles.slice(-3),
    weekly: candles.slice(-3),
    monthly: candles.slice(-3),
  });

  const smc = computeSmcAnalysis(candles, periodLevels, {
    swingLen: 50,
    internalLen: 5,
    fvgAuto: true,
    obCount: 5,
    obFilter: 'atr',
    obTapMode: 'hold',
  });
  assert.ok(smc.structureBreaks.length > 0, 'Expected at least one BOS/CHoCH break');
  assert.ok(smc.orderBlocks.length > 0, 'Expected at least one Order Block');
  assert.ok(
    smc.orderBlocks.every((ob) => ob.origin === 'bos' || ob.origin === 'choch'),
    'Expected smc.py order blocks to carry choch/bos origin'
  );
  assert.ok(Array.isArray(smc.fvgs));
  assert.ok(smc.cisdLevels.length > 0, 'Expected smc.py _detect_cisd to detect CISD triggers');
  assert.ok(Array.isArray(smc.threeDrives));
  assert.ok(smc.events.length > 0);
  assert.equal(smc.periodLevels.length, 6);
  assert.deepEqual(
    smc.periodLevels.map((l) => l.label),
    ['PDH', 'PDL', 'PWH', 'PWL', 'PMH', 'PML']
  );
  const expectedStart = candles[candles.length - 2].time;
  const expectedEnd = candles[candles.length - 1].time;
  assert.ok(
    smc.periodLevels.every((l) => l.startTime === expectedStart && l.endTime === expectedEnd),
    'Expected all period levels (PDH/PDL, PWH/PWL, PMH/PML) to carry startTime and endTime'
  );

  const presentTime = candles[candles.length - 1].time;
  assert.ok(
    smc.orderBlocks.every((ob) => ob.mitigatedTime === null && ob.endTime === presentTime),
    'Expected Order Blocks to remain visible strictly from creation till present candle only until mitigated'
  );
  assert.ok(smc.swingLabels.length > 0, 'Expected HH/HL/LH/LL swing labels');
  assert.ok(
    smc.swingLabels.every((l) => ['HH', 'HL', 'LH', 'LL'].includes(l.tag)),
    'Expected swing labels to use HH/HL/LH/LL tags'
  );
  assert.ok(smc.strongWeakLevels.length > 0, 'Expected Strong/Weak High/Low levels');
  assert.ok(
    smc.strongWeakLevels.every((sw) => sw.endTime === presentTime),
    'Expected Strong/Weak High/Low lines to end strictly on present candle'
  );

  // Verify FVG range is strictly capped to SMC 3.1 default fvgExtend=5 candles from creation
  const impulseCandles: BybitKline[] = Array.from({ length: 30 }, (_, idx) => {
    const t = 1700000000 + idx * 900;
    // Create a clean bullish FVG at idx = 6 (gap between idx 4 high and idx 6 low)
    const base = idx < 5 ? 100 + idx : idx === 5 ? 115 : 130 + (idx - 6) * 0.5;
    const open = idx === 5 ? 104 : base;
    const close = idx === 5 ? 128 : base + 0.4;
    const high = Math.max(open, close) + 1;
    const low = Math.min(open, close) - 1;
    return {
      time: t,
      startTimeMs: t * 1000,
      open,
      high,
      low,
      close,
      volume: 100,
      turnover: 100 * close,
    };
  });
  const fvgSmc = computeSmcAnalysis(impulseCandles, [], { fvgAuto: false, fvgExtend: 5 });
  assert.ok(fvgSmc.fvgs.length > 0, 'Expected at least one FVG to be detected');
  for (const fvg of fvgSmc.fvgs) {
    assert.ok(
      fvg.endTime - fvg.startTime <= 5 * 900,
      `Expected FVG span <= 5 candles, got ${(fvg.endTime - fvg.startTime) / 900}`
    );
    assert.ok(fvg.endTime <= impulseCandles[impulseCandles.length - 1].time + 5 * 900);
  }

  // Verify configurable smc.py CMR filter and touch mode run cleanly
  const cmrSmc = computeSmcAnalysis(candles, periodLevels, {
    swingLen: 20,
    internalLen: 3,
    fvgAuto: false,
    obCount: 3,
    obFilter: 'cmr',
    obTapMode: 'touch',
  });
  assert.ok(cmrSmc.structureBreaks.length > 0);
  assert.ok(cmrSmc.orderBlocks.length <= 3);

  // Verify SMC 3.1 present mode, Swing Order Blocks, close mitigation, EQH/EQL params, P/D zones, and barBiases
  const presentSmc = computeSmcAnalysis(candles, periodLevels, {
    mode: 'present',
    swingLen: 20,
    internalLen: 3,
    obCount: 4,
    swingObCount: 4,
    obMitigation: 'close',
    equalLen: 3,
    equalThreshold: 0.1,
  });
  assert.ok(presentSmc.structureBreaks.filter((b) => b.tier === 'swing').length <= 1);
  assert.ok(presentSmc.structureBreaks.filter((b) => b.tier === 'internal').length <= 1);
  assert.ok(presentSmc.swingLabels.length <= 1);
  assert.ok(Array.isArray(presentSmc.swingOrderBlocks));
  assert.ok(presentSmc.swingOrderBlocks.length <= 4);
  assert.equal(presentSmc.barBiases.length, candles.length);
  assert.ok(presentSmc.barBiases.every((b) => b === -1 || b === 0 || b === 1));
  if (presentSmc.premiumDiscountZones) {
    const pd = presentSmc.premiumDiscountZones;
    assert.ok(pd.premiumTop >= pd.premiumBottom);
    assert.ok(pd.premiumBottom >= pd.equilibriumTop);
    assert.ok(pd.equilibriumBottom >= pd.discountTop);
    assert.ok(pd.discountTop >= pd.discountBottom);
  }

  // Verify Drawing Settings defaults exist and are valid
  assert.equal(DEFAULT_DRAWING_DEFAULTS.trendline.lineStyle, 'solid');
  assert.equal(DEFAULT_DRAWING_DEFAULTS.hline.lineStyle, 'solid');
  assert.ok(DEFAULT_DRAWING_DEFAULTS.trendline.color.startsWith('#'));
  assert.ok(DEFAULT_DRAWING_DEFAULTS.hline.color.startsWith('#'));
});

test('Trading sessions return 2 pills during London/NY overlap and compute bounded H/L session boxes', () => {
  // 14:05 UTC is inside both London (08:00-17:00) and New York (13:00-22:00)
  const overlapMs = Date.UTC(2026, 10, 26, 14, 5, 0);
  const snap = getTradingSessionsSnapshot(overlapMs);
  assert.equal(snap.pillSessions.length, 2);
  assert.deepEqual(
    snap.pillSessions.map((p) => p.shortName),
    ['London', 'NY']
  );

  // Build 24 hours of 1H candles on a single UTC day
  const dayStart = Math.floor(Date.UTC(2026, 10, 26, 0, 0, 0) / 1000);
  const hourly: BybitKline[] = Array.from({ length: 24 }, (_, hr) => ({
    time: dayStart + hr * 3600,
    startTimeMs: (dayStart + hr * 3600) * 1000,
    open: 60000 + hr * 50,
    high: 60500 + hr * 60,
    low: 59500 + hr * 40,
    close: 60200 + hr * 50,
    volume: 100,
    turnover: 6000000,
  }));

  const boxes = computeSessionBoxes(hourly);
  assert.equal(boxes.length, 3);
  assert.deepEqual(
    boxes.map((b) => b.chartLabel),
    ['ASIA', 'LONDON', 'NEW YORK']
  );
  assert.ok(boxes.every((b) => b.high > b.low && b.rangePct > 0));
});

test('Custom JS indicator evaluator executes starter script and blocks restricted globals', () => {
  const candles = makeSyntheticCandles(Array.from({ length: 40 }, (_, i) => 50 + i * 0.8));
  const ok = evaluateCustomIndicator(DEFAULT_CUSTOM_SCRIPT_CODE, candles);
  assert.equal(ok.error, null);
  assert.ok(ok.output && ok.output.data.length > 15);

  const blocked = evaluateCustomIndicator('return { name: "x", color: "#fff", data: window.location };', candles);
  assert.equal(blocked.output, null);
  assert.match(blocked.error ?? '', /Restricted identifier/);
});

test('Dual RSI defaults (RSI 1=14 cyan, RSI 2=88 green/red at 50, dotted 60/40) and calculations work cleanly', () => {
  assert.equal(DEFAULT_RSI_CONFIG.rsi1Length, 14);
  assert.equal(DEFAULT_RSI_CONFIG.rsi2Length, 88);
  assert.equal(DEFAULT_RSI_CONFIG.upperLevel, 60);
  assert.equal(DEFAULT_RSI_CONFIG.lowerLevel, 40);
  assert.equal(DEFAULT_RSI_CONFIG.crossLevel, 50);
  assert.equal(DEFAULT_RSI_CONFIG.rsi1Color, '#00e0ff');
  assert.equal(DEFAULT_RSI_CONFIG.rsi2AboveColor, '#10b981');
  assert.equal(DEFAULT_RSI_CONFIG.rsi2BelowColor, '#f43f5e');

  const prices: number[] = [];
  for (let i = 0; i < 140; i += 1) {
    prices.push(100 + Math.sin(i / 6) * 8 + (i > 70 ? (i - 70) * 0.25 : -i * 0.1));
  }
  const candles = makeSyntheticCandles(prices);
  const rsi1 = computeRSI(candles, DEFAULT_RSI_CONFIG.rsi1Length, 'close');
  const rsi2 = computeRSI(candles, DEFAULT_RSI_CONFIG.rsi2Length, 'close');
  assert.equal(rsi1.length, candles.length - 14);
  assert.equal(rsi2.length, candles.length - 88);
  assert.ok(rsi1.every((p) => p.value >= 0 && p.value <= 100));
  assert.ok(rsi2.every((p) => p.value >= 0 && p.value <= 100));
});

test('Smart Magnet snaps precisely to local Highs/Lows and candle Open/Close levels within radius', () => {
  const start = 1700000000;
  const candles: BybitKline[] = [
    { time: start, startTimeMs: start * 1000, open: 100, high: 103, low: 98, close: 102, volume: 10, turnover: 1000 },
    { time: start + 900, startTimeMs: (start + 900) * 1000, open: 102, high: 112, low: 101, close: 106, volume: 10, turnover: 1000 }, // local high at 112
    { time: start + 1800, startTimeMs: (start + 1800) * 1000, open: 106, high: 108, low: 95, close: 99, volume: 10, turnover: 1000 }, // local low at 95
    { time: start + 2700, startTimeMs: (start + 2700) * 1000, open: 99, high: 104, low: 97, close: 103, volume: 10, turnover: 1000 },
  ];
  const timeToX = (t: number) => 100 + ((t - start) / 900) * 20;
  const priceToY = (p: number) => 300 - (p - 90) * 10;

  // Hover near candle 1's local high (x=120, y=80)
  const snapHigh = findSmartMagnetSnap({
    cursorX: 123,
    cursorY: 84,
    cursorTime: start + 900,
    cursorPrice: 111.6,
    klines: candles,
    timeToX,
    priceToY,
  });
  assert.ok(snapHigh);
  assert.equal(snapHigh.tag, 'SH');
  assert.equal(snapHigh.price, 112);
  assert.equal(snapHigh.isLocalPivot, true);

  // Hover near candle 3's open (x=160, y=210)
  const snapOpen = findSmartMagnetSnap({
    cursorX: 161,
    cursorY: 209,
    cursorTime: start + 2700,
    cursorPrice: 99.1,
    klines: candles,
    timeToX,
    priceToY,
  });
  assert.ok(snapOpen);
  assert.equal(snapOpen.tag, 'O');
  assert.equal(snapOpen.price, 99);

  // Hover far outside snap radius
  const snapMiss = findSmartMagnetSnap({
    cursorX: 160,
    cursorY: 10,
    cursorTime: start + 2700,
    cursorPrice: 119,
    klines: candles,
    timeToX,
    priceToY,
    maxPixelRadius: 30,
  });
  assert.equal(snapMiss, null);
});

test('RSI panel detects strictly Regular-only RSI 1 divergences and strict 1st-cross 60/40 triangle arrows', () => {
  const prices = [
    // 20 warmup candles
    100, 101, 99, 100, 102, 101, 103, 102, 104, 103, 102, 104, 105, 104, 106, 105, 107, 108, 109, 110,
    // Strong rally to first peak (high RSI)
    114, 119, 125, 132, 139, 146, 154,
    // Pullback
    149, 143, 137, 132, 128, 125,
    // Slower grind to higher high (lower RSI -> Regular Bearish Divergence)
    127, 130, 133, 136, 139, 142, 145, 148, 151, 154, 157, 159,
    // Sharp drop to deep low
    152, 144, 136, 128, 120, 112, 104, 97, 91, 86,
    // Bounce
    91, 96, 101, 105, 103, 100, 97, 94, 91, 88, 85, 83,
    // Final recovery
    87, 92, 98, 104, 110, 115, 120,
  ];
  const candles = makeSyntheticCandles(prices);
  const rsi1 = computeRSI(candles, 14, 'close');
  const divergences = computeRsiDivergences(candles, rsi1, 4, 1.0);
  assert.ok(Array.isArray(divergences));
  assert.ok(divergences.length > 0, 'Expected RSI 1 to detect at least one regular divergence');
  for (const div of divergences) {
    assert.ok(div.kind === 'regular_bull' || div.kind === 'regular_bear');
    assert.ok(div.direction === 'bull' || div.direction === 'bear');
    assert.ok(div.endTime > div.startTime);
  }

  // Test strict 1st-cross 60 from <= 40 (Up) and 1st-cross 40 from >= 60 (Down)
  const syntheticRsi = [
    { time: 100, value: 38 }, // starts <= 40 (from_lower)
    { time: 200, value: 52 },
    { time: 300, value: 62 }, // 1st cross >= 60 -> UP arrow
    { time: 400, value: 57 }, // dips below 60, NOT down to 40
    { time: 500, value: 63 }, // re-crosses 60 -> must NOT emit duplicate UP arrow
    { time: 600, value: 45 },
    { time: 700, value: 39 }, // 1st cross <= 40 -> DOWN arrow
    { time: 800, value: 44 }, // bounces above 40, NOT up to 60
    { time: 900, value: 35 }, // re-crosses 40 -> must NOT emit duplicate DOWN arrow
  ];
  const signals = computeRsi1CrossSignals(syntheticRsi, 60, 40);
  assert.deepEqual(
    signals.map((s) => ({ time: s.time, direction: s.direction })),
    [
      { time: 300, direction: 'up' },
      { time: 700, direction: 'down' },
    ]
  );
});

test('computeRsiDivergences follows TradingView official RSI-pivot consecutive Regular-only rule', () => {
  assert.equal(DEFAULT_RSI_CONFIG.divSensitivity, 0);

  // Build 40 bars with 3 consecutive RSI pivot lows (lookback = 3) at indices 8, 18, 28:
  // Pivot 1 (idx 8): low=100, rsi=28
  // Pivot 2 (idx 18): low=104 (Higher Low -> Hidden Bull candidate, MUST NOT emit!), rsi=24
  // Pivot 3 (idx 28): low=96 (Lower Low vs Pivot 2=104, and vs Pivot 1=100), rsi=34 (Higher Low vs Pivot 2=24)
  // Official TV only compares Pivot 3 vs Pivot 2 (consecutive), NEVER skipping back to Pivot 1!
  const start = 1700000000;
  const klines: BybitKline[] = Array.from({ length: 40 }, (_, i) => ({
    time: start + i * 900,
    startTimeMs: (start + i * 900) * 1000,
    open: 110,
    high: 112,
    low: i === 8 ? 100 : i === 18 ? 104 : i === 28 ? 96 : 108,
    close: 110,
    volume: 100,
    turnover: 1000,
  }));

  const rsiValues = Array.from({ length: 40 }, (_, i) => {
    // Smooth curve with distinct RSI troughs strictly at 8 (28), 18 (24), 28 (34) and high peaks between
    let val = 55;
    if (i >= 5 && i <= 11) val = 28 + Math.abs(i - 8) * 5;
    else if (i >= 15 && i <= 21) val = 24 + Math.abs(i - 18) * 5;
    else if (i >= 25 && i <= 31) val = 34 + Math.abs(i - 28) * 5;
    else if (i === 13 || i === 23) val = 68;
    return { time: start + i * 900, value: val };
  });

  const divs = computeRsiDivergences(klines, rsiValues, 3, 0);
  const bullDivs = divs.filter((d) => d.kind === 'regular_bull');
  assert.equal(bullDivs.length, 1, 'Expected exactly 1 consecutive regular bullish divergence');
  assert.equal(bullDivs[0].startTime, klines[18].time);
  assert.equal(bullDivs[0].endTime, klines[28].time);
  assert.equal(bullDivs[0].startRsi, 24);
  assert.equal(bullDivs[0].endRsi, 34);
});

test('SMC engine detects Bullish and Bearish Liquidity Sweeps (LS) on long-wick immediate reversals only', () => {
  const start = 1700000000;
  // Build candles with internalLen=3 so local high at bar 4 and local low at bar 10 confirm cleanly
  const bars: BybitKline[] = [
    { time: start + 0 * 900, startTimeMs: (start + 0 * 900) * 1000, open: 100, high: 102, low: 99, close: 101, volume: 100, turnover: 10000 },
    { time: start + 1 * 900, startTimeMs: (start + 1 * 900) * 1000, open: 101, high: 103, low: 100, close: 102, volume: 100, turnover: 10000 },
    { time: start + 2 * 900, startTimeMs: (start + 2 * 900) * 1000, open: 102, high: 104, low: 101, close: 103, volume: 100, turnover: 10000 },
    { time: start + 3 * 900, startTimeMs: (start + 3 * 900) * 1000, open: 103, high: 106, low: 102, close: 105, volume: 100, turnover: 10000 },
    // Bar 4: local high peak at 112
    { time: start + 4 * 900, startTimeMs: (start + 4 * 900) * 1000, open: 105, high: 112, low: 104, close: 110, volume: 100, turnover: 10000 },
    { time: start + 5 * 900, startTimeMs: (start + 5 * 900) * 1000, open: 110, high: 111, low: 106, close: 107, volume: 100, turnover: 10000 },
    { time: start + 6 * 900, startTimeMs: (start + 6 * 900) * 1000, open: 107, high: 108, low: 103, close: 104, volume: 100, turnover: 10000 },
    { time: start + 7 * 900, startTimeMs: (start + 7 * 900) * 1000, open: 104, high: 106, low: 101, close: 102, volume: 100, turnover: 10000 },
    // Bar 8: long upper wick breaks 112 (high=117) and immediately reverses back inside (close=109) -> Bearish LS
    { time: start + 8 * 900, startTimeMs: (start + 8 * 900) * 1000, open: 110.5, high: 117, low: 108.5, close: 109, volume: 120, turnover: 12000 },
    { time: start + 9 * 900, startTimeMs: (start + 9 * 900) * 1000, open: 109, high: 110, low: 102, close: 103, volume: 100, turnover: 10000 },
    // Bar 10: local low at 94 (bounce bars 11-13 recover above bar 10's high=104)
    { time: start + 10 * 900, startTimeMs: (start + 10 * 900) * 1000, open: 103, high: 104, low: 94, close: 96, volume: 100, turnover: 10000 },
    { time: start + 11 * 900, startTimeMs: (start + 11 * 900) * 1000, open: 96, high: 102, low: 95, close: 100, volume: 100, turnover: 10000 },
    { time: start + 12 * 900, startTimeMs: (start + 12 * 900) * 1000, open: 100, high: 105, low: 98, close: 103, volume: 100, turnover: 10000 },
    { time: start + 13 * 900, startTimeMs: (start + 13 * 900) * 1000, open: 103, high: 106, low: 99, close: 101, volume: 100, turnover: 10000 },
    // Bar 14: long lower wick breaks 94 (low=88) and immediately reverses back inside (close=97) -> Bullish LS
    { time: start + 14 * 900, startTimeMs: (start + 14 * 900) * 1000, open: 96, high: 98, low: 88, close: 97, volume: 120, turnover: 12000 },
    // Bar 15-17: follow-through consolidation
    { time: start + 15 * 900, startTimeMs: (start + 15 * 900) * 1000, open: 97, high: 101, low: 96, close: 100, volume: 100, turnover: 10000 },
    { time: start + 16 * 900, startTimeMs: (start + 16 * 900) * 1000, open: 100, high: 103, low: 99, close: 102, volume: 100, turnover: 10000 },
    { time: start + 17 * 900, startTimeMs: (start + 17 * 900) * 1000, open: 102, high: 105, low: 101, close: 104, volume: 100, turnover: 10000 },
    // Bar 18: clean body breakout above bar 17 high (close=116, small wick) -> must NOT emit LS
    { time: start + 18 * 900, startTimeMs: (start + 18 * 900) * 1000, open: 104, high: 116.5, low: 103.8, close: 116, volume: 150, turnover: 15000 },
  ];

  const smc = computeSmcAnalysis(bars, [], {
    mode: 'historical',
    swingLen: 20,
    internalLen: 3,
  });

  const bearLs = smc.liquiditySweeps.find((s) => s.direction === 'bear');
  const bullLs = smc.liquiditySweeps.find((s) => s.direction === 'bull');
  assert.ok(bearLs, 'Expected Bearish Liquidity Sweep on upper-wick raid and reversal');
  assert.equal(bearLs.price, 112);
  assert.equal(bearLs.sweepExtreme, 117);
  assert.equal(bearLs.sweepTime, start + 8 * 900);

  assert.ok(bullLs, 'Expected Bullish Liquidity Sweep on lower-wick raid and reversal');
  assert.equal(bullLs.price, 94);
  assert.equal(bullLs.sweepExtreme, 88);
  assert.equal(bullLs.sweepTime, start + 14 * 900);

  assert.ok(
    !smc.liquiditySweeps.some((s) => s.sweepTime === start + 18 * 900),
    'Clean body breakout must not be misclassified as a Liquidity Sweep'
  );
  assert.ok(
    smc.events.some((e) => e.event === 'liquidity_sweep'),
    'Expected liquidity_sweep event to be emitted for alerts'
  );
});

test('SMC engine marks Order Blocks Invalidated only when price closes beyond their outer boundary', () => {
  // Wave creates a Bull OB and Bear OB, wicks outer boundary without closing, then closes beyond outer boundary
  const start = 1700000000;
  const makeBar = (
    idx: number,
    open: number,
    high: number,
    low: number,
    close: number
  ): BybitKline => ({
    time: start + idx * 900,
    startTimeMs: (start + idx * 900) * 1000,
    open,
    high,
    low,
    close,
    volume: 120,
    turnover: 120 * close,
  });

  // Bars 0..15 establish Bear OB + wick above Bear OB top without closing beyond; bars 16..20 close beyond both OB outer boundaries
  const bars: BybitKline[] = [
    makeBar(0, 110, 112, 108, 109),
    makeBar(1, 109, 111, 107, 108),
    makeBar(2, 108, 110, 106, 107),
    makeBar(3, 107, 110, 106, 109),
    makeBar(4, 109, 112, 108, 111),
    makeBar(5, 111, 115, 110, 114), // local peak high at 115
    makeBar(6, 114, 114, 109, 110),
    makeBar(7, 110, 111, 105, 106),
    makeBar(8, 106, 108, 103, 104), // bearish down move
    makeBar(9, 104, 106, 98, 99),   // breaks below prior low -> creates Bear OB near bar 5
    makeBar(10, 99, 102, 97, 101),
    makeBar(11, 101, 105, 100, 104),
    // Wick up to 116 (above Bear OB top 115) while closing inside/below at 110 -> NOT invalidated by close
    makeBar(12, 104, 116, 103, 110),
    makeBar(13, 110, 112, 107, 108),
    makeBar(14, 108, 111, 106, 110),
    makeBar(15, 110, 111, 107, 109),
    // Strong close up at 120 (closed beyond Bear OB top) -> MUST invalidate Bear OB
    makeBar(16, 109, 121, 109, 120),
    makeBar(17, 120, 122, 116, 117),
    makeBar(18, 117, 119, 114, 115),
    makeBar(19, 115, 118, 113, 116),
    // Drop below Bull OB bottom with a close -> invalidates Bull OB
    makeBar(20, 116, 117, 90, 91),
    makeBar(21, 91, 93, 88, 89),
  ];

  const fullSmc = computeSmcAnalysis(bars, [], {
    mode: 'historical',
    swingLen: 20,
    internalLen: 2,
    obMitigation: 'highlow',
  });

  // Verify before bar 16 (16 bars: >= 16 threshold): Bear OB wicked at bar 12 (high=116), NOT closed beyond -> NOT invalidated yet!
  const beforeCloseBreak = computeSmcAnalysis(bars.slice(0, 16), [], {
    mode: 'historical',
    swingLen: 20,
    internalLen: 2,
    obMitigation: 'highlow',
  });
  assert.ok(beforeCloseBreak.structureBreaks.length > 0, 'Prefix slice must run full SMC loop');
  assert.ok(
    beforeCloseBreak.invalidatedOrderBlocks.every((ob) => ob.direction !== 'bear'),
    'Wick above Bear OB outer boundary without close must not mark OB as Invalidated'
  );

  assert.ok(
    fullSmc.invalidatedOrderBlocks.length > 0,
    'Closing beyond OB outer boundary must populate invalidatedOrderBlocks'
  );
  const invBear = fullSmc.invalidatedOrderBlocks.find((ob) => ob.direction === 'bear');
  assert.ok(invBear, 'Expected Bear OB to be marked Invalidated once candle closed above ob.top');
  assert.equal(invBear.invalidated, true);
  assert.ok(invBear.invalidatedTime !== null && invBear.invalidatedTime !== undefined);
  assert.equal(invBear.endTime, invBear.invalidatedTime);

  const invBull = fullSmc.invalidatedOrderBlocks.find((ob) => ob.direction === 'bull');
  assert.ok(invBull, 'Expected Bull OB to be marked Invalidated once candle closed below ob.bottom');
  assert.equal(invBull.invalidated, true);
  assert.ok(invBull.invalidatedTime !== null && invBull.invalidatedTime !== undefined);
  assert.equal(invBull.endTime, invBull.invalidatedTime);
});

test('computeVisibleVolumeProfile computes POC, 70% Value Area, and High-Volume Nodes strictly within visible range', () => {
  const start = 1700000000;
  const bars: BybitKline[] = [
    // Outside visible range (high volume outlier around 80 should be excluded when range is filtered)
    { time: start + 0 * 900, startTimeMs: (start + 0 * 900) * 1000, open: 80, high: 82, low: 78, close: 81, volume: 99999, turnover: 99999 * 80 },
    // Inside visible range: clustered heavy volume around 105..107
    { time: start + 1 * 900, startTimeMs: (start + 1 * 900) * 1000, open: 100, high: 103, low: 99, close: 102, volume: 200, turnover: 20000 },
    { time: start + 2 * 900, startTimeMs: (start + 2 * 900) * 1000, open: 105, high: 107, low: 104.8, close: 106.5, volume: 4500, turnover: 450000 },
    { time: start + 3 * 900, startTimeMs: (start + 3 * 900) * 1000, open: 106.5, high: 107.2, low: 105, close: 105.4, volume: 4200, turnover: 420000 },
    { time: start + 4 * 900, startTimeMs: (start + 4 * 900) * 1000, open: 105.4, high: 112, low: 105, close: 111, volume: 300, turnover: 30000 },
    { time: start + 5 * 900, startTimeMs: (start + 5 * 900) * 1000, open: 111, high: 114, low: 110, close: 112, volume: 180, turnover: 18000 },
  ];

  const profile = computeVisibleVolumeProfile(
    bars,
    { fromTime: start + 1 * 900, toTime: start + 5 * 900 },
    24,
    0.7
  );
  assert.ok(profile, 'Expected visible volume profile result');
  assert.ok(profile.minPrice >= 99, 'Must exclude bar 0 outside visible range');
  assert.ok(profile.pocPrice >= 104.8 && profile.pocPrice <= 107.2, `Expected POC inside 104.8..107.2 cluster, got ${profile.pocPrice}`);
  assert.ok(profile.val <= profile.pocPrice && profile.pocPrice <= profile.vah, 'Expected POC inside [VAL, VAH]');
  assert.ok(profile.hvnIndices.includes(profile.pocIndex), 'POC must be flagged as a High-Volume Node');
  assert.ok(profile.bins.some((b) => b.isHvn && b.buyVolume > 0), 'Expected bullish HVN buyVolume attribution');
});

test('FVG visibility extends from created bar up to strictly 10 bars max by default (both unmitigated and mitigated)', () => {
  const start = 1700000000;
  const barSec = 900;
  // Create a bullish FVG at bar 6, stay well above it for 20 bars, then mitigate it at bar 27
  const bars: BybitKline[] = Array.from({ length: 35 }, (_, idx) => {
    const t = start + idx * barSec;
    let open = 100;
    let close = 101;
    let high = 102;
    let low = 99;
    if (idx < 5) {
      open = 100 + idx;
      close = open + 0.5;
      high = close + 0.8;
      low = open - 0.8;
    } else if (idx === 5) {
      // Strong displacement up creating FVG between bar 4 high (~105.3) and bar 6 low (~124)
      open = 105;
      close = 126;
      high = 127;
      low = 104.5;
    } else if (idx < 26) {
      open = 126 + (idx - 6) * 0.2;
      close = open + 0.3;
      high = close + 1;
      low = open - 1;
    } else {
      // Mitigate the FVG 21 bars after creation
      open = 104;
      close = 102;
      high = 105;
      low = 101;
    }
    return {
      time: t,
      startTimeMs: t * 1000,
      open,
      high,
      low,
      close,
      volume: 100,
      turnover: 100 * close,
    };
  });

  // Default fvgExtend is now 10 bars
  const smc = computeSmcAnalysis(bars, [], { fvgAuto: false });
  assert.ok(smc.fvgs.length > 0, 'Expected at least one FVG to be detected');
  for (const fvg of smc.fvgs) {
    const spanBars = (fvg.endTime - fvg.startTime) / barSec;
    assert.ok(
      spanBars >= 0 && spanBars <= 10,
      `Expected every FVG (mitigated or unmitigated) to extend at most 10 bars from created bar, got ${spanBars}`
    );
  }
});

test('normalizeRsiConfig migrates legacy pre-v2 saved layouts and preserves explicit v2 customizations', () => {
  const legacySaved = normalizeRsiConfig({
    rsi1Length: 14,
    rsi2Length: 88,
    divLookback: 5,
    divSensitivity: 2,
    showDivergence: false,
    showCrossSignals: false,
  });
  assert.equal(legacySaved.configVersion, 2);
  assert.equal(legacySaved.divLookback, 5);
  assert.equal(legacySaved.divSensitivity, 0);
  assert.equal(legacySaved.showDivergence, true);
  assert.equal(legacySaved.showCrossSignals, true);

  const v2Custom = normalizeRsiConfig({
    configVersion: 2,
    divLookback: 7,
    divSensitivity: 3,
    showDivergence: true,
    showCrossSignals: false,
  });
  assert.equal(v2Custom.configVersion, 2);
  assert.equal(v2Custom.divLookback, 7);
  assert.equal(v2Custom.divSensitivity, 3);
  assert.equal(v2Custom.showCrossSignals, false);
});

test('computeRsiDivergences enforces lb+1 minimum span matching TradingView barssince(plFound[1]) >= 5', () => {
  const start = 1700000000;
  // Lookback=5 requires pivots separated by at least lb+1 = 6 bars.
  // Place Pivot 1 at idx 8 (low=100, rsi=25), Pivot 2 at idx 13 (span=5 -> too close!),
  // and Pivot 3 at idx 20 (span=7 from idx 13 -> valid!)
  const klines: BybitKline[] = Array.from({ length: 32 }, (_, i) => ({
    time: start + i * 900,
    startTimeMs: (start + i * 900) * 1000,
    open: 110,
    high: 112,
    low: i === 8 ? 100 : i === 13 ? 97 : i === 20 ? 94 : 108,
    close: 110,
    volume: 100,
    turnover: 1000,
  }));

  // Smooth curve so local windows of +/-5 around 8, 13, 20 behave cleanly:
  // Actually with lb=5, idx 8 and idx 13 share overlapping windows unless idx 13 < idx 8!
  // Let's test span=5 vs span=6 directly with two clean peaks/troughs:
  // Case A (span=5, lb=5): trough at 8 (rsi=25) and trough at 13 (rsi=30) can't both be 5-bar strict minima because 25 < 30;
  // if trough at 13 has rsi=22 (lower) -> then 13 dominates 8, so 8 isn't a 5-bar minimum!
  // Instead, test two equal-distance local peaks/troughs with lb=3 (min span = lb+1 = 4):
  // idx 6 (rsi=26, low=102) and idx 10 (span=4, rsi=32, low=98) vs idx 9 (span=3, too close)
  const rsiSpan4 = Array.from({ length: 32 }, (_, i) => {
    let val = 60;
    if (i >= 3 && i <= 8) val = 24 + Math.abs(i - 6) * 8; // trough at 6 (val=24), i=9 -> 48
    if (i >= 10 && i <= 15) val = 30 + Math.abs(i - 12) * 8; // trough at 12 (val=30, span=6 >= 4)
    return { time: start + i * 900, value: val };
  });
  const klinesSpan = klines.map((k, i) => ({
    ...k,
    low: i === 6 ? 102 : i === 12 ? 96 : 108,
  }));
  const divs = computeRsiDivergences(klinesSpan, rsiSpan4, 3, 0);
  const bulls = divs.filter((d) => d.kind === 'regular_bull');
  assert.equal(bulls.length, 1);
  assert.equal(bulls[0].startTime, klinesSpan[6].time);
  assert.equal(bulls[0].endTime, klinesSpan[12].time);
});

test('Dual RSI 60/40 level lines can be disabled via showLevelLines without hiding 50 cross line', () => {
  assert.equal(DEFAULT_RSI_CONFIG.showLevelLines, true);
  assert.equal(normalizeRsiConfig({ showLevelLines: false }).showLevelLines, false);
  assert.equal(normalizeRsiConfig({}).showLevelLines, true);

  const enabledLines = buildDualRsiPriceLines('rsi-1', {
    upperLevel: 60,
    lowerLevel: 40,
    showLevelLines: true,
    crossLevel: 50,
    showCrossLevel: true,
  });
  assert.deepEqual(
    enabledLines.map((l) => l.price),
    [60, 40, 50]
  );

  const disabledLines = buildDualRsiPriceLines('rsi-1', {
    upperLevel: 60,
    lowerLevel: 40,
    showLevelLines: false,
    crossLevel: 50,
    showCrossLevel: true,
  });
  assert.deepEqual(
    disabledLines.map((l) => l.price),
    [50]
  );

  const allHidden = buildDualRsiPriceLines('rsi-1', {
    upperLevel: 60,
    lowerLevel: 40,
    showLevelLines: false,
    crossLevel: 50,
    showCrossLevel: false,
  });
  assert.equal(allHidden.length, 0);
});

test('Dual RSI 1 & 2 line thickness adjust independently and preserve fractional widths', () => {
  const legacyCfg = normalizeRsiConfig({ lineWidth: 3 });
  assert.equal(legacyCfg.rsi1LineWidth, 3);
  assert.equal(legacyCfg.rsi2LineWidth, 3);

  const customCfg = normalizeRsiConfig({ rsi1LineWidth: 2.5, rsi2LineWidth: 5 });
  assert.equal(customCfg.rsi1LineWidth, 2.5);
  assert.equal(customCfg.rsi2LineWidth, 5);

  const widths = buildDualRsiLineWidths(customCfg);
  assert.deepEqual(widths, { rsi1Width: 2.5, rsi2Width: 5 });

  const clamped = buildDualRsiLineWidths({ lineWidth: 2, rsi1LineWidth: 0.2, rsi2LineWidth: 12 });
  assert.deepEqual(clamped, { rsi1Width: 1, rsi2Width: 8 });
});

test('SMC EQH and EQL levels anchor startPrice/endPrice to exact pivot candle highs and lows', () => {
  const start = 1_700_000_000;
  // Build deterministic swings with slightly different equal high (110.0 vs 110.05) and equal low (90.0 vs 89.96)
  const highs = [
    102, 104, 106, 110.0, 105, 102, 98, 95,
    92, 94, 98, 103, 107, 110.05, 106, 101,
    97, 94, 91, 95, 99, 103, 106, 104,
  ];
  const lows = [
    98, 100, 102, 104, 99, 96, 93, 90.0,
    88, 91, 94, 99, 102, 104, 100, 96,
    92, 89.96, 87, 90, 94, 98, 101, 99,
  ];
  // Force exact pivot highs at idx 3 (110.0) and idx 13 (110.05), and exact pivot lows at idx 8 (90.0) and idx 18 (89.96)
  lows[8] = 90.0;
  lows[7] = 92;
  lows[9] = 92;
  lows[18] = 89.96;
  lows[17] = 92;
  lows[19] = 92;

  const candles: BybitKline[] = highs.map((hi, idx) => {
    const lo = lows[idx];
    const open = (hi + lo) / 2;
    return {
      time: start + idx * 900,
      startTimeMs: (start + idx * 900) * 1000,
      open,
      high: hi,
      low: lo,
      close: open,
      volume: 100,
      turnover: 10000,
    };
  });

  const smc = computeSmcAnalysis(candles, [], {
    equalLen: 3,
    equalThreshold: 0.25,
    eqTolPct: 0.01,
  });

  const eqh = smc.equalLevels.find((e) => e.kind === 'EQH');
  const eql = smc.equalLevels.find((e) => e.kind === 'EQL');
  assert.ok(eqh, 'Expected EQH to be detected');
  assert.ok(eql, 'Expected EQL to be detected');

  const startCandleH = candles.find((k) => k.time === eqh.startTime);
  const endCandleH = candles.find((k) => k.time === eqh.endTime);
  assert.ok(startCandleH && endCandleH);
  assert.equal(eqh.startPrice, startCandleH.high);
  assert.equal(eqh.endPrice, endCandleH.high);
  assert.notEqual(eqh.startPrice, eqh.endPrice);

  const startCandleL = candles.find((k) => k.time === eql.startTime);
  const endCandleL = candles.find((k) => k.time === eql.endTime);
  assert.ok(startCandleL && endCandleL);
  assert.equal(eql.startPrice, startCandleL.low);
  assert.equal(eql.endPrice, endCandleL.low);
  assert.notEqual(eql.startPrice, eql.endPrice);
});

test('DEFAULT_SMC_CONFIG disables MTF Trend Table by default and normalizeSmcConfig migrates legacy v1', async () => {
  const { DEFAULT_SMC_CONFIG, normalizeSmcConfig } = await import('../../shared/types');
  assert.equal(DEFAULT_SMC_CONFIG.showMtfTable, false);
  assert.equal(DEFAULT_SMC_CONFIG.smcConfigVersion, 2);

  const migrated = normalizeSmcConfig({ showMtfTable: true });
  assert.equal(migrated.showMtfTable, false);
  assert.equal(migrated.smcConfigVersion, 2);

  const explicitV2 = normalizeSmcConfig({ showMtfTable: true, smcConfigVersion: 2 });
  assert.equal(explicitV2.showMtfTable, true);
  assert.equal(explicitV2.smcConfigVersion, 2);
});

test('computeRsiCrossMarkerY skips out-of-bounds/collapsed RSI cross markers instead of clamping to pane edge', () => {
  // Normal in-bounds markers stay at their exact Y coordinate
  assert.equal(computeRsiCrossMarkerY(460, 400, 150), 460);
  assert.equal(computeRsiCrossMarkerY(510, 400, 150), 510);

  // Near-edge markers within halfH of the pane border pad cleanly inside the pane
  assert.equal(computeRsiCrossMarkerY(403, 400, 150), 407);
  assert.equal(computeRsiCrossMarkerY(548, 400, 150), 543);

  // Far out-of-bounds (e.g., stale/price scale mismatch or zoomed RSI range) must return null, never clamp to top edge
  assert.equal(computeRsiCrossMarkerY(-5000, 0, 400), null);
  assert.equal(computeRsiCrossMarkerY(390, 400, 150), null);
  assert.equal(computeRsiCrossMarkerY(560, 400, 150), null);

  // Collapsed/hidden pane height or non-finite values return null
  assert.equal(computeRsiCrossMarkerY(450, 400, 0), null);
  assert.equal(computeRsiCrossMarkerY(450, 400, 12), null);
  assert.equal(computeRsiCrossMarkerY(Number.NaN, 400, 150), null);
  assert.equal(computeRsiCrossMarkerY(450, 400, Number.POSITIVE_INFINITY), null);
});

test('filterClosedSmcKlines drops unclosed/forming candles so live ticks cannot repaint SMC structure', () => {
  const intervalSec = 900;
  const baseSec = 1_700_000_400; // aligned 15m UTC boundary
  const makeBar = (i: number, close: number, high: number, low: number, confirm?: boolean): BybitKline => ({
    startTimeMs: (baseSec + i * intervalSec) * 1000,
    time: baseSec + i * intervalSec,
    open: close - 1,
    high,
    low,
    close,
    volume: 100,
    turnover: 10_000,
    ...(confirm !== undefined ? { confirm } : {}),
  });

  const closedBars: BybitKline[] = [];
  for (let i = 0; i < 30; i += 1) {
    const px = 100 + Math.sin(i * 0.6) * 8;
    closedBars.push(makeBar(i, px, px + 3, px - 3, true));
  }
  const nowAfter29Ms = (baseSec + 30 * intervalSec + 120) * 1000; // 2 min into bar 30

  const baselineSmc = computeSmcAnalysis(filterClosedSmcKlines(closedBars, '15', nowAfter29Ms));

  // Add an unclosed live spike candle (confirm: false) breaking far above every swing high
  const liveSpike = makeBar(30, 250, 260, 99, false);
  const withLiveSpike = [...closedBars, liveSpike];
  const filteredWithSpike = filterClosedSmcKlines(withLiveSpike, '15', nowAfter29Ms);
  assert.equal(filteredWithSpike.length, closedBars.length);
  const liveSmc = computeSmcAnalysis(filteredWithSpike);
  assert.equal(liveSmc.bias, baselineSmc.bias);
  assert.equal(liveSmc.internalBias, baselineSmc.internalBias);
  assert.deepEqual(
    liveSmc.structureBreaks.map((b) => b.id),
    baselineSmc.structureBreaks.map((b) => b.id)
  );
  assert.deepEqual(
    liveSmc.swingLabels.map((l) => `${l.time}:${l.tag}`),
    baselineSmc.swingLabels.map((l) => `${l.time}:${l.tag}`)
  );

  // Even without explicit confirm flag, a bar whose UTC close is in the future must be dropped
  const futureNoFlag = makeBar(30, 250, 260, 99);
  assert.equal(filterClosedSmcKlines([...closedBars, futureNoFlag], '15', nowAfter29Ms).length, closedBars.length);

  // Once bar 30 actually closes (confirm: true and close time <= nowMs), it is included
  const confirmedNowMs = (baseSec + 31 * intervalSec + 5) * 1000;
  const closedSpike = makeBar(30, 250, 260, 99, true);
  assert.equal(filterClosedSmcKlines([...closedBars, closedSpike], '15', confirmedNowMs).length, closedBars.length + 1);
});
