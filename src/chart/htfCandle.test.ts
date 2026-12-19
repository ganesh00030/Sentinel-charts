import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeHtfCloseTimeMs,
  computeLiveHtfCandleState,
  formatHtfCountdown,
  resolveAutoHtfInterval,
} from './htfCandle';

test('resolveAutoHtfInterval matches Pine Script v6 mapping', () => {
  assert.equal(resolveAutoHtfInterval('1').tf, '5');
  assert.equal(resolveAutoHtfInterval('3').tf, '15');
  assert.equal(resolveAutoHtfInterval('5').tf, '60');
  assert.equal(resolveAutoHtfInterval('15').tf, '240');
  assert.equal(resolveAutoHtfInterval('30').tf, '240');
  assert.equal(resolveAutoHtfInterval('60').tf, 'D');
  assert.equal(resolveAutoHtfInterval('120').tf, 'W');
  assert.equal(resolveAutoHtfInterval('240').tf, 'W');
  assert.equal(resolveAutoHtfInterval('360').tf, 'M');
  assert.equal(resolveAutoHtfInterval('720').tf, 'M');
  assert.equal(resolveAutoHtfInterval('D').tf, 'M');
  assert.equal(resolveAutoHtfInterval('W').tf, 'M');
  assert.equal(resolveAutoHtfInterval('M').tf, 'M');
});

test('resolveAutoHtfInterval respects manual timeframe override', () => {
  const daily = resolveAutoHtfInterval('15', 'D');
  assert.equal(daily.tf, 'D');
  assert.equal(daily.displayName, 'DAILY CANDLE');

  const auto = resolveAutoHtfInterval('15', 'auto');
  assert.equal(auto.tf, '240');
});

test('computeHtfCloseTimeMs handles UTC monthly rollover accurately', () => {
  const janStartSec = Date.UTC(2026, 0, 1, 0, 0, 0) / 1000;
  assert.equal(computeHtfCloseTimeMs(janStartSec, 'M'), Date.UTC(2026, 1, 1, 0, 0, 0));

  const febStartSec = Date.UTC(2026, 1, 1, 0, 0, 0) / 1000;
  assert.equal(computeHtfCloseTimeMs(febStartSec, 'M'), Date.UTC(2026, 2, 1, 0, 0, 0));

  const h4StartSec = Date.UTC(2026, 11, 19, 12, 0, 0) / 1000;
  assert.equal(computeHtfCloseTimeMs(h4StartSec, '240'), Date.UTC(2026, 11, 19, 16, 0, 0));
});

test('formatHtfCountdown formats HH:MM:SS and MM:SS cleanly', () => {
  assert.equal(formatHtfCountdown(0), '00:00');
  assert.equal(formatHtfCountdown(65_000), '01:05');
  assert.equal(formatHtfCountdown((3 * 3600 + 7 * 60 + 9) * 1000), '03:07:09');
  assert.equal(formatHtfCountdown(-5_000), '00:00');
});

test('computeLiveHtfCandleState merges intrabar LTF candles and live price', () => {
  const spec = resolveAutoHtfInterval('15');
  const htfOpenSec = Date.UTC(2026, 11, 19, 12, 0, 0) / 1000;
  const htfBars = [
    {
      time: htfOpenSec,
      startTimeMs: htfOpenSec * 1000,
      open: 47200,
      high: 47300,
      low: 47100,
      close: 47250,
      volume: 100,
      turnover: 4725000,
    },
  ];
  const ltfBars = [
    {
      time: htfOpenSec - 900,
      startTimeMs: (htfOpenSec - 900) * 1000,
      open: 47500,
      high: 48000,
      low: 46000,
      close: 47200,
      volume: 50,
      turnover: 2360000,
    },
    {
      time: htfOpenSec,
      startTimeMs: htfOpenSec * 1000,
      open: 47200,
      high: 47360,
      low: 47006,
      close: 47315,
      volume: 70,
      turnover: 3312050,
    },
  ];
  const nowMs = (htfOpenSec + 3600) * 1000;
  const state = computeLiveHtfCandleState(htfBars, ltfBars, spec, 47400, nowMs);
  assert.ok(state);
  assert.equal(state.displayName, '4H CANDLE');
  assert.equal(state.open, 47200);
  assert.equal(state.high, 47400);
  assert.equal(state.low, 47006);
  assert.equal(state.close, 47400);
  assert.equal(state.openAnchorTimeSec, htfOpenSec);
  assert.equal(state.isBull, true);
  assert.equal(state.range, 394);
  assert.equal(state.timerStr, '03:00:00');
});
