import test from 'node:test';
import assert from 'node:assert/strict';
import type { BybitKline } from '../../shared/types';
import {
  createSentinelBybitFeed,
  klineToOhlcv,
  klinesToOhlcv,
  toVelaTimeframe,
} from './velaBybitFeed';

function makeKline(
  sec: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume = 100
): BybitKline {
  return {
    time: sec,
    startTimeMs: sec * 1000,
    open,
    high,
    low,
    close,
    volume,
    turnover: close * volume,
  };
}

test('toVelaTimeframe maps Bybit V5 intervals to Vela canonical timeframes', () => {
  assert.equal(toVelaTimeframe('1'), '1');
  assert.equal(toVelaTimeframe('15'), '15');
  assert.equal(toVelaTimeframe('60'), '60');
  assert.equal(toVelaTimeframe('240'), '240');
  assert.equal(toVelaTimeframe('D'), '1D');
  assert.equal(toVelaTimeframe('W'), '1W');
  assert.equal(toVelaTimeframe('M'), '1M');
});

test('klineToOhlcv and klinesToOhlcv convert to sorted deduplicated epoch-ms OHLCV', () => {
  const k1 = makeKline(1700000060, 100, 105, 99, 104, 50);
  const k2 = makeKline(1700000000, 95, 101, 94, 100, 30);
  const k1Updated = makeKline(1700000060, 100, 106, 99, 105, 75);

  const single = klineToOhlcv(k2);
  assert.equal(single.time, 1700000000000);
  assert.equal(single.close, 100);
  assert.equal(single.volume, 30);

  const bars = klinesToOhlcv([k1, k2, k1Updated]);
  assert.equal(bars.length, 2);
  assert.equal(bars[0].time, 1700000000000);
  assert.equal(bars[1].time, 1700000060000);
  assert.equal(bars[1].close, 105);
  assert.equal(bars[1].volume, 75);
});

test('SentinelBybitFeed serves load, loadRange, symbolInfo, and live pushBar ticks', async () => {
  const feed = createSentinelBybitFeed({ symbol: 'APTUSDT', tickSize: 0.0001 });
  feed.setSnapshot([
    makeKline(1700000000, 10, 11, 9, 10.5, 20),
    makeKline(1700000060, 10.5, 12, 10, 11.2, 40),
    makeKline(1700000120, 11.2, 12.5, 11, 12.0, 60),
  ]);

  const all = await feed.load({ symbol: 'APTUSDT', timeframe: '1' });
  assert.equal(all.length, 3);
  assert.equal(all[2].close, 12.0);

  const ranged = await feed.loadRange(
    { symbol: 'APTUSDT', timeframe: '1' },
    { from: 1700000060000, to: 1700000120000, limit: 1 }
  );
  assert.equal(ranged.length, 1);
  assert.equal(ranged[0].time, 1700000120000);

  const info = feed.symbolInfo({ symbol: 'APTUSDT' });
  assert.equal(info.ticker, 'APTUSDT');
  assert.equal(info.pricescale, 10000);
  assert.equal(info.minmov, 1);
  assert.equal(info.ohlc, true);
  assert.equal(info.volume, true);

  const received: number[] = [];
  const unsub = feed.subscribe({ symbol: 'APTUSDT', timeframe: '1' }, (bar) => {
    received.push(bar.close);
  });

  // Update forming bar
  feed.pushBar(makeKline(1700000120, 11.2, 12.8, 11, 12.4, 80));
  // Append new bar
  feed.pushBar(makeKline(1700000180, 12.4, 13.0, 12.2, 12.9, 15));

  assert.deepEqual(received, [12.4, 12.9]);
  assert.equal(feed.getSnapshot().length, 4);
  assert.equal(feed.getSnapshot()[3].time, 1700000180000);

  unsub();
  feed.pushBar(makeKline(1700000180, 12.4, 13.2, 12.2, 13.1, 22));
  assert.deepEqual(received, [12.4, 12.9]);

  feed.destroy();
});
