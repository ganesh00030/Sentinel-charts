import test from 'node:test';
import assert from 'node:assert/strict';
import type { BybitKline } from '../../shared/types.ts';
import { DEFAULT_VOLUME_BUBBLES_CONFIG } from './volumeBubbles.ts';
import {
  VOLUME_BUBBLES_LTF_LIMIT,
  VolumeBubblesLtfDataController,
} from './volumeBubblesData.ts';

function makeBar(time: number, close = 100): BybitKline {
  return {
    time,
    startTimeMs: time * 1000,
    open: close,
    high: close + 1,
    low: close - 1,
    close,
    volume: 10,
    turnover: 1000,
  };
}

test('VolumeBubblesLtfDataController skips fetches when disabled, 1m chart, or replayActive', async () => {
  let calls = 0;
  const ctrl = new VolumeBubblesLtfDataController({
    fetchKlines: async () => {
      calls += 1;
      return { klines: [] };
    },
  });

  await ctrl.sync({
    symbol: 'BTCUSDT',
    chartInterval: '15',
    chartKlines: [makeBar(1000)],
    config: { ...DEFAULT_VOLUME_BUBBLES_CONFIG, enabled: false },
  });
  assert.equal(calls, 0);

  await ctrl.sync({
    symbol: 'BTCUSDT',
    chartInterval: '1',
    chartKlines: [makeBar(1000)],
    config: { ...DEFAULT_VOLUME_BUBBLES_CONFIG, enabled: true },
  });
  assert.equal(calls, 0);

  await ctrl.sync({
    symbol: 'BTCUSDT',
    chartInterval: '15',
    chartKlines: [makeBar(1000)],
    config: { ...DEFAULT_VOLUME_BUBBLES_CONFIG, enabled: true },
    replayActive: true,
  });
  assert.equal(calls, 0);
});

test('VolumeBubblesLtfDataController fetches 1000 LTF bars, throttles live ticks, and refreshes on rollover', async () => {
  let now = 1_000_000;
  const requests: Array<{ symbol: string; interval: string; limit?: number }> = [];
  const ctrl = new VolumeBubblesLtfDataController({
    nowMs: () => now,
    fetchKlines: async (params) => {
      requests.push(params);
      return { klines: [makeBar(1000, 101)] };
    },
  });

  const cfg = { ...DEFAULT_VOLUME_BUBBLES_CONFIG, enabled: true };
  await ctrl.sync({
    symbol: 'BTCUSDT',
    chartInterval: '15',
    chartKlines: [makeBar(1000, 100)],
    config: cfg,
  });
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], {
    symbol: 'BTCUSDT',
    interval: '1',
    limit: VOLUME_BUBBLES_LTF_LIMIT,
  });

  // Live tick inside throttle window -> skipped
  now += 5_000;
  await ctrl.sync({
    symbol: 'BTCUSDT',
    chartInterval: '15',
    chartKlines: [makeBar(1000, 101)],
    config: cfg,
  });
  assert.equal(requests.length, 1);

  // Live tick after 30s -> refreshed
  now += 30_000;
  await ctrl.sync({
    symbol: 'BTCUSDT',
    chartInterval: '15',
    chartKlines: [makeBar(1000, 102)],
    config: cfg,
  });
  assert.equal(requests.length, 2);

  // Bar rollover -> refreshed immediately
  now += 1_000;
  await ctrl.sync({
    symbol: 'BTCUSDT',
    chartInterval: '15',
    chartKlines: [makeBar(1000, 102), makeBar(1900, 103)],
    config: cfg,
  });
  assert.equal(requests.length, 3);
});

test('VolumeBubblesLtfDataController honors custom lower timeframe and discards stale responses', async () => {
  let resolveFirst!: (v: { klines: BybitKline[] }) => void;
  const intervals: string[] = [];
  const ctrl = new VolumeBubblesLtfDataController({
    fetchKlines: (params) => {
      intervals.push(params.interval);
      if (intervals.length === 1) {
        return new Promise((r) => {
          resolveFirst = r;
        });
      }
      return Promise.resolve({ klines: [makeBar(2000, 200)] });
    },
  });

  const p1 = ctrl.sync({
    symbol: 'BTCUSDT',
    chartInterval: '240',
    chartKlines: [makeBar(1000)],
    config: { ...DEFAULT_VOLUME_BUBBLES_CONFIG, enabled: true, useCustomTF: true, customTF: '15' },
  });
  const p2 = ctrl.sync({
    symbol: 'ETHUSDT',
    chartInterval: '240',
    chartKlines: [makeBar(2000)],
    config: { ...DEFAULT_VOLUME_BUBBLES_CONFIG, enabled: true, useCustomTF: false },
  });

  await p2;
  resolveFirst({ klines: [makeBar(999, 99)] });
  await p1;

  assert.deepEqual(intervals, ['15', '1']);
  assert.equal(ctrl.getSnapshot().scopeKey, 'ETHUSDT|240|1');
  assert.equal(ctrl.getSnapshot().ltfKlines[0]?.close, 200);
});

test('VolumeBubblesLtfDataController uses incremental refreshes and backs off when proxied', async () => {
  let now = 1_000_000;
  const requests: Array<{ limit?: number }> = [];
  const ctrl = new VolumeBubblesLtfDataController({
    nowMs: () => now,
    fetchKlines: async (params) => {
      requests.push({ limit: params.limit });
      if (requests.length === 1) {
        return { klines: [makeBar(940, 100), makeBar(1000, 101)], source: 'proxy' };
      }
      return { klines: [makeBar(1000, 102), makeBar(1060, 103)], source: 'proxy' };
    },
  });

  const cfg = { ...DEFAULT_VOLUME_BUBBLES_CONFIG, enabled: true };
  await ctrl.sync({
    symbol: 'BTCUSDT',
    chartInterval: '15',
    chartKlines: [makeBar(1000, 100)],
    config: cfg,
  });
  assert.equal(requests[0]?.limit, VOLUME_BUBBLES_LTF_LIMIT);

  // At +35s, direct throttle would have elapsed, but proxy backoff is 60s -> skipped
  now += 35_000;
  await ctrl.sync({
    symbol: 'BTCUSDT',
    chartInterval: '15',
    chartKlines: [makeBar(1000, 101)],
    config: cfg,
  });
  assert.equal(requests.length, 1);

  // At +65s, incremental fetch runs with a small window and merges into cached bars
  now += 30_000;
  await ctrl.sync({
    symbol: 'BTCUSDT',
    chartInterval: '15',
    chartKlines: [makeBar(1000, 102)],
    config: cfg,
  });
  assert.equal(requests.length, 2);
  assert.ok((requests[1]?.limit ?? 9999) < 20, `Expected small incremental limit, got ${requests[1]?.limit}`);
  assert.deepEqual(
    ctrl.getSnapshot().ltfKlines.map((b) => [b.time, b.close]),
    [
      [940, 100],
      [1000, 102],
      [1060, 103],
    ]
  );
});

