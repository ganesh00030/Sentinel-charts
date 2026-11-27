import test from 'node:test';
import assert from 'node:assert/strict';
import type { BybitKline } from '../../shared/types.ts';
import {
  computeCenteredPresentSwingRange,
  computePresentSwingWindow,
  computeSmcAnalysis,
} from '../../src/chart/smc.ts';

function buildSyntheticTrendKlines(count: number, barSec: number): BybitKline[] {
  const startSec = 1_700_000_000;
  const out: BybitKline[] = [];
  for (let i = 0; i < count; i += 1) {
    // Construct a clear multi-swing wave: peak around i=90, trough around i=165, rally into present i=249
    let base: number;
    if (i < 90) {
      base = 100 + i * 0.4;
    } else if (i < 165) {
      base = 136 - (i - 90) * 0.65;
    } else {
      base = 87.25 + (i - 165) * 0.55;
    }
    const wave = Math.sin(i * 0.45) * 1.4;
    const open = base + wave;
    const close = open + (i >= 165 ? 0.6 : -0.4);
    const high = Math.max(open, close) + 1.2;
    const low = Math.min(open, close) - 1.2;
    const time = startSec + i * barSec;
    out.push({
      time,
      startTimeMs: time * 1000,
      open,
      high,
      low,
      close,
      volume: 1000 + i * 5,
      turnover: 100000,
    });
  }
  return out;
}

test('computePresentSwingWindow matches SMC trailing Strong/Weak swing bounds', () => {
  const klines = buildSyntheticTrendKlines(250, 900);
  const smc = computeSmcAnalysis(klines, [], { swingLen: 50, internalLen: 5 });
  const win = computePresentSwingWindow(klines, { swingLen: 50, internalLen: 5 });

  assert.ok(win, 'Expected a valid present swing window');
  assert.ok(smc.premiumDiscountZones, 'Expected SMC premiumDiscountZones');
  assert.equal(klines[win.startIndex].time, smc.premiumDiscountZones.startTime);
  assert.equal(win.high, smc.premiumDiscountZones.trailingTop);
  assert.equal(win.low, smc.premiumDiscountZones.trailingBottom);
});

test('computeCenteredPresentSwingRange places present candle at exact 50% midpoint and frames full present swing in left half', () => {
  const barSec = 900;
  const klines = buildSyntheticTrendKlines(250, barSec);
  const win = computePresentSwingWindow(klines, { swingLen: 50, internalLen: 5 });
  const range = computeCenteredPresentSwingRange(klines, barSec, { swingLen: 50, internalLen: 5 });

  assert.ok(win);
  assert.ok(range);

  const lastMs = klines[klines.length - 1].time * 1000;
  const swingStartMs = klines[win.startIndex].time * 1000;
  const midpointMs = (range.from + range.to) / 2;

  assert.equal(
    midpointMs,
    lastMs,
    'Present candle must sit at exact 50% horizontal midpoint of visible range'
  );
  assert.ok(
    range.from < swingStartMs,
    'Full present swing origin must sit strictly inside the left half with breathing room'
  );
  assert.ok(
    range.to > lastMs,
    'Right half must provide symmetrical future projection space'
  );
});
