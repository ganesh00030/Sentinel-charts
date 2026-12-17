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

test('readFreshCachedKlines rejects legacy and stale caches so ticker transitions never flash old candles', async () => {
  const {
    readCachedKlines,
    readFreshCachedKlines,
    writeCachedKlines,
  } = await import('../../src/lib/offlineCache.ts');

  const store = new Map<string, string>();
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    },
  };

  try {
    const nowMs = Date.now();
    const recentBars = buildSyntheticTrendKlines(60, 900).map((k, idx, arr) => {
      const t = Math.floor(nowMs / 1000) - (arr.length - 1 - idx) * 900;
      return { ...k, time: t, startTimeMs: t * 1000 };
    });

    // Legacy array cache (from earlier sessions without savedAtMs) must NOT pre-hydrate online
    store.set('sentinel_cache_klines_v1_ETHUSDT_15', JSON.stringify(recentBars));
    assert.deepEqual(
      readFreshCachedKlines('ETHUSDT', '15', 120_000, nowMs),
      [],
      'Legacy cached arrays without savedAtMs must not flash on ticker switch'
    );
    assert.equal(
      readCachedKlines('ETHUSDT', '15').length,
      60,
      'Offline fallback must still read legacy caches if network fails'
    );

    // Fresh cache written right now hydrates cleanly within TTL
    writeCachedKlines('SOLUSDT', '15', recentBars);
    assert.equal(
      readFreshCachedKlines('SOLUSDT', '15', 120_000, nowMs + 10_000).length,
      60,
      'Recently written cache within 2m TTL should hydrate cleanly'
    );

    // Same cache once older than TTL (> 2m) must NOT pre-hydrate on ticker switch
    assert.deepEqual(
      readFreshCachedKlines('SOLUSDT', '15', 120_000, nowMs + 5 * 60_000),
      [],
      'Stale cached klines older than maxAgeMs must not flash old candles'
    );

    // Cache written recently whose newest bar is from days ago must also be rejected
    const ancientBars = buildSyntheticTrendKlines(60, 900);
    store.set(
      'sentinel_cache_klines_v1_XRPUSDT_15',
      JSON.stringify({ savedAtMs: nowMs, klines: ancientBars })
    );
    assert.deepEqual(
      readFreshCachedKlines('XRPUSDT', '15', 120_000, nowMs),
      [],
      'Cache whose latest bar timestamp is days old must be rejected'
    );
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

