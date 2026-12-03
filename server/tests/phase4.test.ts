import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBarCountdown,
  getIntervalDurationSeconds,
  getUtcBarCloseSeconds,
  getUtcBarStartSeconds,
} from '../../src/lib/format';

describe('Bar Countdown & Interval Duration', () => {
  it('computes accurate seconds for Bybit intervals', () => {
    assert.equal(getIntervalDurationSeconds('1'), 60);
    assert.equal(getIntervalDurationSeconds('15'), 900);
    assert.equal(getIntervalDurationSeconds('60'), 3600);
    assert.equal(getIntervalDurationSeconds('240'), 14400);
    assert.equal(getIntervalDurationSeconds('D'), 86400);
    assert.equal(getIntervalDurationSeconds('W'), 604800);
  });

  it('formats MM:SS countdown for sub-hour timeframes', () => {
    const candleStart = 1_700_000_000;
    const nowMs = (candleStart + 125) * 1000; // 2m05s elapsed in 15m (900s) bar -> 775s = 12:55 remaining
    assert.equal(formatBarCountdown(candleStart, '15', nowMs), '12:55');
  });

  it('formats HH:MM:SS countdown for multi-hour timeframes', () => {
    const candleStart = 1_700_000_000;
    const nowMs = (candleStart + 3600) * 1000; // 1h elapsed in 4H (14400s) bar -> 03:00:00 remaining
    assert.equal(formatBarCountdown(candleStart, '240', nowMs), '03:00:00');
  });

  it('formats days + hours for weekly timeframe', () => {
    const candleStart = 1_700_000_000;
    const nowMs = (candleStart + 2 * 86_400 + 3 * 3600) * 1000; // 2d 3h elapsed in 7d -> 4d 21h remaining
    assert.equal(formatBarCountdown(candleStart, 'W', nowMs), '4d 21h');
  });

  it('rolls smoothly to next interval boundary instead of stalling at 00:00', () => {
    const candleStart = 1_700_000_400; // divisible by 60
    const nowMs = (candleStart + 65) * 1000; // 5s past candle close
    const out = formatBarCountdown(candleStart, '1', nowMs);
    assert.equal(out, '00:55');
  });

  it('aligns Weekly candles strictly to Monday 00:00 UTC (never Thursday Unix epoch weeks)', () => {
    const monNov30 = Date.UTC(2026, 10, 30, 0, 0, 0) / 1000;
    const thuDec03 = Date.UTC(2026, 11, 3, 10, 0, 0) / 1000; // Thursday 10:00 UTC
    const sunDec06End = Date.UTC(2026, 11, 6, 23, 59, 59) / 1000;
    const monDec07 = Date.UTC(2026, 11, 7, 0, 0, 0) / 1000;

    assert.equal(getUtcBarStartSeconds(thuDec03, 'W'), monNov30);
    assert.equal(getUtcBarStartSeconds(sunDec06End, 'W'), monNov30);
    assert.equal(getUtcBarStartSeconds(monDec07, 'W'), monDec07);
    assert.equal(getUtcBarCloseSeconds(monNov30, 'W'), monDec07);

    // Thursday 10:00 UTC -> 3d 14h remaining until Monday 00:00 UTC (never 6d 14h to Thursday)
    assert.equal(formatBarCountdown(undefined, 'W', thuDec03 * 1000), '3d 14h');
    assert.equal(formatBarCountdown(monNov30, 'W', thuDec03 * 1000), '3d 14h');
  });

  it('aligns Monthly candles strictly to 1st of UTC month across 28/31-day months', () => {
    const feb1 = Date.UTC(2026, 1, 1, 0, 0, 0) / 1000;
    const feb18 = Date.UTC(2026, 1, 18, 12, 30, 0) / 1000;
    const mar1 = Date.UTC(2026, 2, 1, 0, 0, 0) / 1000;

    assert.equal(getUtcBarStartSeconds(feb18, 'M'), feb1);
    assert.equal(getUtcBarCloseSeconds(feb1, 'M'), mar1);
  });
});
