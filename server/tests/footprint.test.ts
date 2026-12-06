import test from 'node:test';
import assert from 'node:assert/strict';
import type { BybitKline, BybitTradePrint } from '../../shared/types.ts';
import {
  TickFootprintStore,
  buildCandleFootprintBars,
  computeFootprintHeatmapColor,
  computeFootprintRowStep,
  computeFootprintSlot,
  computeTickLevelDeltaSeries,
  estimateOhlcBarDelta,
  finalizeFootprintRows,
  formatFootprintCompactNumber,
  synthesizeOhlcFootprintLevels,
} from '../../src/chart/footprint.ts';
import { computeGrabHandlePanFraction } from '../../src/chart/velaDrawings.ts';
import { VALID_CHART_TYPES } from '../../src/lib/firebaseSyncHelpers.ts';
import {
  isValidBybitTopic,
  parseRestRecentTrades,
  parseWsTrades,
} from '../bybit/parser.ts';
import { parseDirectBybitWsFrame } from '../../src/lib/wsClient.ts';

test('Tradoor footprint row step chooses clean screen-wide tick increment', () => {
  // Simulate 1 price unit = 2px so minRowPx = 14 picks a step >= 7 -> 10 * 0.1 = 10
  const step = computeFootprintRowStep({
    baseTick: 0.1,
    referencePrice: 50000,
    priceToY: (p) => 500 - (p - 50000) * 2,
    minRowPx: 14,
  });
  assert.ok(step >= 7);
  assert.equal(step, 10);
});

test('Tradoor footprint slot geometry reserves left OHLC bar when width >= 24px', () => {
  const wide = computeFootprintSlot(200, 48);
  assert.ok(wide.slotWidth >= 24);
  assert.ok(wide.candleWidth >= 3 && wide.candleWidth <= 9);
  assert.ok(wide.cellsLeft > wide.candleLeft + wide.candleWidth);
  assert.ok(wide.cellsWidth < wide.slotWidth);

  const narrow = computeFootprintSlot(200, 16);
  assert.equal(narrow.candleWidth, 0);
  assert.equal(narrow.cellsWidth, narrow.slotWidth);
});

test('finalizeFootprintRows identifies POC, 70% Value Area, diagonal 2.5x imbalances, and 3+ stacked imbalance rails', () => {
  const rowsInput = [
    { price: 100, buy: 5, sell: 5 },
    { price: 101, buy: 10, sell: 2 },
    { price: 102, buy: 25, sell: 5 },  // buy 25 >= 2.5 * 2 (row 101 sell) -> buyImbalance #1
    { price: 103, buy: 30, sell: 4 },  // buy 30 >= 2.5 * 5 (row 102 sell) -> buyImbalance #2
    { price: 104, buy: 40, sell: 3 },  // buy 40 >= 2.5 * 4 (row 103 sell) -> buyImbalance #3 -> POC, 3x stacked!
    { price: 105, buy: 4, sell: 3 },
  ];

  const result = finalizeFootprintRows(rowsInput, 1);
  assert.equal(result.pocPrice, 104);
  assert.ok(result.valPrice !== null && result.valPrice <= 104);
  assert.ok(result.vahPrice !== null && result.vahPrice >= 104);

  const pocRow = result.rows.find((r) => r.price === 104)!;
  assert.equal(pocRow.isPoc, true);
  assert.equal(pocRow.buyImbalance, true);
  assert.equal(pocRow.stackedBuy, true);

  const row102 = result.rows.find((r) => r.price === 102)!;
  const row103 = result.rows.find((r) => r.price === 103)!;
  assert.equal(row102.stackedBuy, true);
  assert.equal(row103.stackedBuy, true);

  // Ladder cumulative delta strictly equals sum of row deltas from low -> high
  const totalDelta = result.rows.reduce((acc, r) => acc + r.delta, 0);
  assert.equal(result.rows[result.rows.length - 1].cumDelta, totalDelta);
});

test('TickFootprintStore ingests trades with deduplication, multi-bar folding, and intrabar max/min delta', () => {
  const store = new TickFootprintStore();
  const baseSec = 1_700_000_040; // snaps to minute 1_700_000_040 % 60 === 40 -> minute 1_700_000_000? Let's align cleanly:
  const alignedBarSec = Math.floor(baseSec / 900) * 900;

  const trades: BybitTradePrint[] = [
    { symbol: 'BTCUSDT', timeMs: alignedBarSec * 1000 + 1000, price: 64100.5, qty: 2.5, side: 'Buy', tradeId: 't1' },
    { symbol: 'BTCUSDT', timeMs: alignedBarSec * 1000 + 2000, price: 64105.0, qty: 1.0, side: 'Sell', tradeId: 't2' },
    { symbol: 'BTCUSDT', timeMs: alignedBarSec * 1000 + 3000, price: 64105.0, qty: 1.0, side: 'Sell', tradeId: 't2' }, // duplicate tradeId ignored
    { symbol: 'BTCUSDT', timeMs: (alignedBarSec + 120) * 1000, price: 64110.0, qty: 4.0, side: 'Buy', tradeId: 't3' },
  ];

  const added = store.ingestTrades(trades, 0.5);
  assert.equal(added, 3);

  const agg = store.getAggregatedBarPrints('BTCUSDT', alignedBarSec, alignedBarSec + 900);
  assert.ok(agg);
  assert.equal(agg.hasPrints, true);
  assert.equal(agg.tradeCount, 3);
  assert.equal(agg.buyVolume, 6.5);
  assert.equal(agg.sellVolume, 1.0);
  assert.equal(agg.delta, 5.5);
  assert.ok(agg.maxDelta >= 5.5);
  assert.ok(agg.minDelta <= 2.5);
});

test('buildCandleFootprintBars & computeTickLevelDeltaSeries combine exact captured bars with Tradoor OHLC estimation', () => {
  const store = new TickFootprintStore();
  const t1 = 1_700_000_100;
  const alignedT1 = Math.floor(t1 / 60) * 60;
  const alignedT2 = alignedT1 + 60;

  // Only bar 2 has exact live tick prints captured; bar 1 falls back to OHLC estimation
  store.ingestTrades(
    [
      { symbol: 'ETHUSDT', timeMs: alignedT2 * 1000 + 500, price: 3205, qty: 12, side: 'Buy', tradeId: 'e1' },
      { symbol: 'ETHUSDT', timeMs: alignedT2 * 1000 + 900, price: 3202, qty: 4, side: 'Sell', tradeId: 'e2' },
    ],
    0.5
  );

  const klines: BybitKline[] = [
    { time: alignedT1, startTimeMs: alignedT1 * 1000, open: 3200, high: 3210, low: 3190, close: 3205, volume: 100, turnover: 320000 },
    { time: alignedT2, startTimeMs: alignedT2 * 1000, open: 3205, high: 3208, low: 3200, close: 3206, volume: 16, turnover: 51200 },
  ];

  const estBar1 = estimateOhlcBarDelta(klines[0]);
  assert.equal(estBar1.buyShare, 0.75); // (3205 - 3190) / (3210 - 3190) = 15 / 20
  assert.equal(estBar1.buyVolume, 75);
  assert.equal(estBar1.sellVolume, 25);
  assert.equal(estBar1.delta, 50);

  const fpBars = buildCandleFootprintBars({
    symbol: 'ETHUSDT',
    klines,
    intervalSec: 60,
    rowStep: 2,
    store,
  });
  assert.equal(fpBars[0].isTickExact, false);
  assert.equal(fpBars[1].isTickExact, true);
  assert.equal(fpBars[1].delta, 8);

  const synth = synthesizeOhlcFootprintLevels(klines[0], 2);
  const sumSynth = synth.rawLevels.reduce((s, r) => s + r.buy + r.sell, 0);
  assert.ok(Math.abs(sumSynth - 100) < 1e-6);

  const tickDelta = computeTickLevelDeltaSeries({
    symbol: 'ETHUSDT',
    klines,
    intervalSec: 60,
    store,
  });
  assert.equal(tickDelta.length, 2);
  assert.equal(tickDelta[0].isTickExact, false);
  assert.equal(tickDelta[0].delta, 50);
  assert.equal(tickDelta[1].isTickExact, true);
  assert.equal(tickDelta[1].buyVolume, 12);
  assert.equal(tickDelta[1].sellVolume, 4);
  assert.equal(tickDelta[1].delta, 8);
  assert.equal(tickDelta[1].cumDelta, 58); // running CVD = 50 + 8
});

test('Bybit publicTrade topic validation, WS parsing, and REST recent-trade parsing work properly', () => {
  assert.equal(isValidBybitTopic('publicTrade.BTCUSDT'), true);
  assert.equal(VALID_CHART_TYPES.has('footprint'), true);
  assert.equal(formatFootprintCompactNumber(12500), '12.5k');

  const wsTrades = parseWsTrades(
    [
      { T: 1700000001000, s: 'BTCUSDT', S: 'Buy', v: '0.25', p: '64250.5', i: 'abc1' },
      { T: 1700000002000, s: 'BTCUSDT', S: 'Sell', v: '0.10', p: '64249.0', i: 'abc2' },
    ],
    'BTCUSDT'
  );
  assert.equal(wsTrades.length, 2);
  assert.equal(wsTrades[0].side, 'Buy');
  assert.equal(wsTrades[1].qty, 0.1);

  const directFrames = parseDirectBybitWsFrame(
    JSON.stringify({
      topic: 'publicTrade.SOLUSDT',
      data: [{ T: 1700000005000, s: 'SOLUSDT', S: 'Buy', v: '14.5', p: '182.35', i: 'sol-1' }],
    })
  );
  assert.equal(directFrames.length, 1);
  assert.equal(directFrames[0].type, 'trade');
  if (directFrames[0].type === 'trade') {
    assert.equal(directFrames[0].data[0].price, 182.35);
    assert.equal(directFrames[0].data[0].qty, 14.5);
  }

  const restTrades = parseRestRecentTrades(
    [
      { execId: 'r2', symbol: 'BTCUSDT', price: '64120', size: '0.5', side: 'Sell', time: '1700000020000' },
      { execId: 'r1', symbol: 'BTCUSDT', price: '64100', size: '1.2', side: 'Buy', time: '1700000010000' },
    ],
    'BTCUSDT'
  );
  assert.equal(restTrades.length, 2);
  // Sorted chronologically ascending
  assert.equal(restTrades[0].tradeId, 'r1');
  assert.equal(restTrades[1].tradeId, 'r2');
});

test('computeGrabHandlePanFraction maps drag delta cleanly to Vela viewport fractions', () => {
  // Dragging right (+100px on 400px chart) pans left into history (negative fraction)
  assert.equal(computeGrabHandlePanFraction(100, 400), -0.25);
  // Dragging left (-80px on 400px chart) pans right toward latest bars (positive fraction)
  assert.equal(computeGrabHandlePanFraction(-80, 400), 0.2);
  assert.equal(computeGrabHandlePanFraction(0, 400), 0);
});

test('computeFootprintHeatmapColor increases saturation and opacity monotonically with volume and maintains readable peak text contrast', () => {
  for (const side of ['buy', 'sell', 'total'] as const) {
    const low = computeFootprintHeatmapColor({ intensity: 0.05, side });
    const mid = computeFootprintHeatmapColor({ intensity: 0.45, side });
    const high = computeFootprintHeatmapColor({ intensity: 0.98, side });

    assert.ok(high.saturation > mid.saturation, `${side}: high saturation should exceed mid`);
    assert.ok(mid.saturation > low.saturation, `${side}: mid saturation should exceed low`);
    assert.ok(high.alpha > mid.alpha && mid.alpha > low.alpha, `${side}: alpha should increase monotonically`);
    assert.match(high.fill, /^rgba\(\d+, \d+, \d+, [0-9.]+\)$/);
    assert.match(high.trackFill, /^rgba\(\d+, \d+, \d+, [0-9.]+\)$/);
  }

  // Peak luminous buy cell switches to dark text for crisp legibility
  const buyPeak = computeFootprintHeatmapColor({ intensity: 1.0, side: 'buy' });
  assert.equal(buyPeak.textColor, '#04060d');

  // Imbalance accent preserved on mid-intensity cells
  const buyImb = computeFootprintHeatmapColor({ intensity: 0.35, side: 'buy', isImbalance: true });
  assert.equal(buyImb.textColor, '#a7f3d0');
  const sellImb = computeFootprintHeatmapColor({ intensity: 0.35, side: 'sell', isImbalance: true });
  assert.equal(sellImb.textColor, '#fecdd3');
});

