import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateTrendlinePriceAt, type BybitKline, type TrendlineAlertGeometry } from '../../shared/types.ts';
import {
  evaluateCandleAlert,
  evaluatePriceAlert,
  evaluatePriceAlertOnCandle,
} from './evaluator.ts';

function buildCandles(closes: number[]): BybitKline[] {
  const base = 1700000000;
  return closes.map((close, idx) => {
    const open = idx === 0 ? close - 0.5 : closes[idx - 1];
    return {
      time: base + idx * 900,
      startTimeMs: (base + idx * 900) * 1000,
      open,
      high: Math.max(open, close) + 1,
      low: Math.min(open, close) - 1,
      close,
      volume: 200,
      turnover: 200 * close,
      confirm: true,
    };
  });
}

test('evaluatePriceAlert detects upward and downward threshold crosses cleanly', () => {
  assert.equal(evaluatePriceAlert('price_above', 60000, 'BTCUSDT', 59800, 59950), null);
  const up = evaluatePriceAlert('price_above', 60000, 'BTCUSDT', 59950, 60050);
  assert.ok(up?.triggered);
  assert.match(up.message, /crossed above 60000/);

  const down = evaluatePriceAlert('price_below', 58000, 'BTCUSDT', 58100, 57900);
  assert.ok(down?.triggered);
  assert.match(down.message, /crossed below 58000/);
});

test('evaluateCandleAlert fires candle close and RSI thresholds accurately', () => {
  const uptrend = buildCandles(Array.from({ length: 30 }, (_, i) => 100 + i * 2));
  const closeUnconfirmed = evaluateCandleAlert('candle_close_above', 150, 'SOLUSDT', '15', uptrend, false);
  assert.equal(closeUnconfirmed, null);

  const closeConfirmed = evaluateCandleAlert('candle_close_above', 150, 'SOLUSDT', '15', uptrend, true);
  assert.ok(closeConfirmed?.triggered);

  const rsiHigh = evaluateCandleAlert('rsi_above', 70, 'SOLUSDT', '15', uptrend, true);
  assert.ok(rsiHigh?.triggered);
  assert.match(rsiHigh.message, /RSI-14/);
});

test('evaluateCandleAlert fires SMC BOS / CHoCH alerts on live structure break candle', () => {
  const wave = [
    100, 101, 102, 103, 104, 106, 109, 113, 117, 114, 111, 108, 105, 103, 102, 104, 106, 108,
    110, 112, 113, 114, 115,
  ];
  // 24 candles total (>=20 required); last bar breaks cleanly above swing pivot high (~118)
  const candles = buildCandles([...wave, 123]);
  const bos = evaluateCandleAlert('smc_bos_bull', 0, 'ETHUSDT', '15', candles, true);
  assert.ok(bos?.triggered, 'Expected bullish SMC BOS alert to trigger on break bar');
  assert.match(bos.message, /SMC Bullish BOS/);
});

test('evaluatePriceAlert evaluates rectangle zone conditions cleanly with bounds normalization and non-repainting guards', () => {
  // Swapped bounds (62000 as thresholdValue, 60000 as thresholdUpper) should normalize to 60000..62000
  assert.equal(evaluatePriceAlert('rect_enter', 62000, 'BTCUSDT', null, 61000, 60000), null);
  assert.equal(evaluatePriceAlert('rect_enter', 62000, 'BTCUSDT', 61200, 61500, 60000), null);
  const entered = evaluatePriceAlert('rect_enter', 62000, 'BTCUSDT', 62100, 61900, 60000);
  assert.ok(entered?.triggered);
  assert.match(entered.message, /entered rectangle 60000–62000/);

  assert.equal(evaluatePriceAlert('rect_exit', 60000, 'BTCUSDT', null, 62500, 62000), null);
  assert.equal(evaluatePriceAlert('rect_exit', 60000, 'BTCUSDT', 62200, 62500, 62000), null);
  const exited = evaluatePriceAlert('rect_exit', 60000, 'BTCUSDT', 61000, 62100, 62000);
  assert.ok(exited?.triggered);
  assert.match(exited.message, /exited rectangle 60000–62000/);

  assert.equal(evaluatePriceAlert('rect_inside', 60000, 'BTCUSDT', 61000, 62500, 62000), null);
  const inside = evaluatePriceAlert('rect_inside', 60000, 'BTCUSDT', 62500, 61000, 62000);
  assert.ok(inside?.triggered);
  assert.match(inside.message, /inside rectangle 60000–62000/);

  assert.equal(evaluatePriceAlert('rect_outside', 60000, 'BTCUSDT', 61000, 61500, 62000), null);
  const outside = evaluatePriceAlert('rect_outside', 60000, 'BTCUSDT', 61500, 59900, 62000);
  assert.ok(outside?.triggered);
  assert.match(outside.message, /outside rectangle 60000–62000/);
});

test('evaluateTrendlinePriceAt and evaluatePriceAlert handle diagonal trendlines across all 5 conditions accurately', () => {
  // Descending resistance line: from 62000 at t=1000s down to 60000 at t=2000s
  const trendline: TrendlineAlertGeometry = {
    t1Ms: 1_000_000,
    p1: 62000,
    t2Ms: 2_000_000,
    p2: 60000,
    extendLeft: false,
    extendRight: true,
  };

  assert.equal(evaluateTrendlinePriceAt(trendline, 500_000), null); // before start without extendLeft
  assert.equal(evaluateTrendlinePriceAt(trendline, 1_500_000), 61000);
  assert.equal(evaluateTrendlinePriceAt(trendline, 2_000_000), 60000);
  assert.equal(evaluateTrendlinePriceAt(trendline, 2_500_000), 59000); // extendRight defaults true

  // 1) Crossing Up via diagonal convergence (price stays 60500 while line slopes from 61000 -> 60000)
  assert.equal(
    evaluatePriceAlert('trendline_cross_up', 60000, 'BTCUSDT', 60500, 60500, null, trendline, 1_500_000, 1_600_000),
    null // at 1_600_000 line=60800 > 60500
  );
  const crossUp = evaluatePriceAlert(
    'trendline_cross_up',
    60000,
    'BTCUSDT',
    60500,
    60500,
    null,
    trendline,
    1_500_000, // line = 61000 (price 60500 < 61000)
    2_000_000  // line = 60000 (price 60500 >= 60000)
  );
  assert.ok(crossUp?.triggered);
  assert.match(crossUp.message, /crossed above trendline 60000/);

  // 2) Crossing Down
  const crossDown = evaluatePriceAlert(
    'trendline_cross_down',
    60000,
    'BTCUSDT',
    61500,
    59800,
    null,
    trendline,
    1_500_000, // line = 61000
    2_000_000  // line = 60000
  );
  assert.ok(crossDown?.triggered);
  assert.match(crossDown.message, /crossed below trendline 60000/);

  // 3) Crossing (bidirectional)
  const crossEither = evaluatePriceAlert(
    'trendline_cross',
    60000,
    'BTCUSDT',
    61200,
    59900,
    null,
    trendline,
    1_500_000,
    2_000_000
  );
  assert.ok(crossEither?.triggered);
  assert.match(crossEither.message, /crossed below trendline 60000/);

  // 4) Greater Than / Less Than trendline
  assert.equal(
    evaluatePriceAlert('trendline_above', 60000, 'BTCUSDT', 59500, 59900, null, trendline, 1_500_000, 2_000_000),
    null
  );
  const above = evaluatePriceAlert(
    'trendline_above',
    60000,
    'BTCUSDT',
    59900,
    60100,
    null,
    trendline,
    1_500_000,
    2_000_000
  );
  assert.ok(above?.triggered);
  assert.match(above.message, /above trendline 60000/);

  const below = evaluatePriceAlert(
    'trendline_below',
    60000,
    'BTCUSDT',
    60100,
    59500,
    null,
    trendline,
    1_500_000,
    2_000_000
  );
  assert.ok(below?.triggered);
  assert.match(below.message, /below trendline 60000/);
});

test('evaluatePriceAlertOnCandle catches post-creation 1m wicks while ignoring pre-creation bars', () => {
  const createdMs = Date.UTC(2026, 11, 22, 10, 5, 30);

  // 1. Bar finished completely before creation -> must ignore
  const oldBar: BybitKline = {
    time: Math.floor(Date.UTC(2026, 11, 22, 10, 4, 0) / 1000),
    startTimeMs: Date.UTC(2026, 11, 22, 10, 4, 0),
    open: 99,
    high: 105,
    low: 98,
    close: 102,
    volume: 10,
    turnover: 1000,
    confirm: true,
  };
  assert.equal(
    evaluatePriceAlertOnCandle({
      conditionType: 'price_above',
      thresholdValue: 100,
      symbol: 'BTCUSDT',
      bar: oldBar,
      ruleCreatedAtMs: createdMs,
    }),
    null
  );

  // 2. Straddling bar (opened 10:05:00 < created 10:05:30): wick above 100 may have happened pre-creation
  const straddleUnclosed: BybitKline = {
    time: Math.floor(Date.UTC(2026, 11, 22, 10, 5, 0) / 1000),
    startTimeMs: Date.UTC(2026, 11, 22, 10, 5, 0),
    open: 99,
    high: 104,
    low: 98,
    close: 99.5,
    volume: 10,
    turnover: 1000,
    confirm: false,
  };
  assert.equal(
    evaluatePriceAlertOnCandle({
      conditionType: 'price_above',
      thresholdValue: 100,
      symbol: 'BTCUSDT',
      bar: straddleUnclosed,
      ruleCreatedAtMs: createdMs,
      nowMs: Date.UTC(2026, 11, 22, 10, 5, 45),
    }),
    null
  );

  // Straddling bar closed strictly above threshold after creation -> safe to trigger on close
  const straddleClosedAbove: BybitKline = {
    ...straddleUnclosed,
    close: 100.8,
    confirm: true,
  };
  const straddleHit = evaluatePriceAlertOnCandle({
    conditionType: 'price_above',
    thresholdValue: 100,
    symbol: 'BTCUSDT',
    bar: straddleClosedAbove,
    ruleCreatedAtMs: createdMs,
    nowMs: Date.UTC(2026, 11, 22, 10, 6, 5),
  });
  assert.ok(straddleHit?.triggered);
  assert.equal(straddleHit.triggerPrice, 100.8);

  // 3. Full post-creation bar (opened 10:06:00 >= created 10:05:30): fast wick hits 100.5 then closes 99
  const postBar: BybitKline = {
    time: Math.floor(Date.UTC(2026, 11, 22, 10, 6, 0) / 1000),
    startTimeMs: Date.UTC(2026, 11, 22, 10, 6, 0),
    open: 99.2,
    high: 100.5,
    low: 98.8,
    close: 99.0,
    volume: 10,
    turnover: 1000,
    confirm: true,
  };
  const wickHit = evaluatePriceAlertOnCandle({
    conditionType: 'price_above',
    thresholdValue: 100,
    symbol: 'BTCUSDT',
    bar: postBar,
    ruleCreatedAtMs: createdMs,
    nowMs: Date.UTC(2026, 11, 22, 10, 7, 5),
  });
  assert.ok(wickHit?.triggered);
  assert.equal(wickHit.triggerPrice, 100.5);

  const downHit = evaluatePriceAlertOnCandle({
    conditionType: 'price_below',
    thresholdValue: 99,
    symbol: 'BTCUSDT',
    bar: postBar,
    ruleCreatedAtMs: createdMs,
    nowMs: Date.UTC(2026, 11, 22, 10, 7, 5),
  });
  assert.ok(downHit?.triggered);
  assert.equal(downHit.triggerPrice, 98.8);
});


