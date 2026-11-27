import test from 'node:test';
import assert from 'node:assert/strict';
import type { BybitKline } from '../../shared/types.ts';
import { evaluateCandleAlert, evaluatePriceAlert } from './evaluator.ts';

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
