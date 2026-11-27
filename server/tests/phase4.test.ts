import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatBarCountdown, getIntervalDurationSeconds } from '../../src/lib/format';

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
});
