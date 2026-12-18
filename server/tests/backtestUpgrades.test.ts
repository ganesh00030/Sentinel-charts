import test from 'node:test';
import assert from 'node:assert/strict';
import type { BybitInterval, BybitKline } from '../../shared/types.ts';
import type { BacktestTradeRecord } from '../../src/chart/backtester.ts';
import {
  computeBacktestTradeGeometries,
  findBacktestCandle,
  hitTestBacktestTrade,
  renderBacktestTradeMarkers,
} from '../../src/chart/backtestMarkers.ts';
import {
  formatScanIntervalLabel,
  runBatchBacktestScan,
  sortBacktestScanRows,
  summarizeScanRowsBy,
  type BacktestScanRow,
} from '../../src/chart/backtestScanner.ts';

function makeSyntheticKlines(count: number, startSec = 1_700_000_000, stepSec = 900): BybitKline[] {
  const out: BybitKline[] = [];
  let price = 100;
  for (let i = 0; i < count; i += 1) {
    // Deterministic trending wave so all causal strategies produce valid OHLC bars
    const wave = Math.sin(i / 7) * 1.4 + Math.cos(i / 19) * 0.9;
    const trend = i < count / 2 ? 0.25 : -0.15;
    const open = price;
    const close = Math.max(10, open + wave + trend);
    const high = Math.max(open, close) + 0.6;
    const low = Math.max(1, Math.min(open, close) - 0.6);
    const t = startSec + i * stepSec;
    out.push({
      time: t,
      startTimeMs: t * 1000,
      open,
      high,
      low,
      close,
      volume: 1000 + (i % 25) * 50,
      turnover: close * (1000 + (i % 25) * 50),
    });
    price = close;
  }
  return out;
}

function makeMockMapper(klines: readonly BybitKline[], width = 800, height = 400) {
  const minT = klines[0].time;
  const maxT = klines[klines.length - 1].time;
  const spanT = Math.max(1, maxT - minT);
  return {
    width,
    height,
    timeToX: (t: number) => ((t - minT) / spanT) * width,
    priceToY: (p: number) => height - ((p - 50) / 150) * height,
  };
}

function makeSampleTrade(overrides?: Partial<BacktestTradeRecord>): BacktestTradeRecord {
  return {
    id: 'bt-1',
    strategyId: 'ema_rsi_trend',
    side: 'Buy',
    entryTimeSec: 1_700_000_000 + 20 * 900,
    exitTimeSec: 1_700_000_000 + 35 * 900,
    entryPrice: 105,
    exitPrice: 115,
    stopLoss: 101,
    takeProfit: 115,
    qty: 10,
    netPnlUsd: 95,
    rMultiple: 2.5,
    feesUsd: 5,
    reason: 'take_profit',
    partialTpHit: true,
    ...overrides,
  };
}

test('findBacktestCandle binary-searches exact/intra-bar timestamps and enforces range bounds', () => {
  const klines = makeSyntheticKlines(50, 1_700_000_000, 900);
  assert.equal(findBacktestCandle([], 1_700_000_000, 900), null);
  assert.equal(findBacktestCandle(klines, klines[0].time - 5000, 900), null);
  assert.equal(findBacktestCandle(klines, klines[49].time + 5000, 900), null);

  assert.equal(findBacktestCandle(klines, klines[10].time, 900)?.time, klines[10].time);
  assert.equal(findBacktestCandle(klines, klines[10].time + 450, 900)?.time, klines[10].time);
  assert.equal(findBacktestCandle(klines, klines[49].time + 300, 900)?.time, klines[49].time);
});

test('computeBacktestTradeGeometries maps visible trades, skips offscreen trades, and hit-tests accurately', () => {
  const klines = makeSyntheticKlines(100, 1_700_000_000, 900);
  const mapper = makeMockMapper(klines, 800, 400);

  const visibleTrade = makeSampleTrade({
    id: 'visible-long',
    entryTimeSec: klines[20].time,
    exitTimeSec: klines[35].time,
    entryPrice: 100,
    exitPrice: 112,
    stopLoss: 95,
    takeProfit: 112,
  });
  const offscreenTrade = makeSampleTrade({
    id: 'offscreen-short',
    side: 'Sell',
    entryTimeSec: klines[0].time - 900 * 50,
    exitTimeSec: klines[0].time - 900 * 30,
  });

  const geoms = computeBacktestTradeGeometries(
    [visibleTrade, offscreenTrade],
    klines,
    mapper,
    900,
    'visible-long'
  );
  assert.equal(geoms.length, 1);
  assert.equal(geoms[0].trade.id, 'visible-long');
  assert.equal(geoms[0].isSelected, true);
  assert.ok(geoms[0].entryX > 0 && geoms[0].entryX < 800);
  assert.ok(geoms[0].exitX > geoms[0].entryX);
  assert.ok(geoms[0].slY !== null && geoms[0].tpY !== null);
  assert.ok(geoms[0].tpY! < geoms[0].entryY, 'Buy TP Y should sit above entry Y on canvas');
  assert.ok(geoms[0].slY! > geoms[0].entryY, 'Buy SL Y should sit below entry Y on canvas');

  // Hit-testing finds entry and exit points and ignores distant clicks
  assert.equal(hitTestBacktestTrade(geoms, geoms[0].entryX + 2, geoms[0].entryY - 2)?.trade.id, 'visible-long');
  assert.equal(hitTestBacktestTrade(geoms, geoms[0].exitX - 1, geoms[0].exitY + 1)?.trade.id, 'visible-long');
  assert.equal(hitTestBacktestTrade(geoms, 780, 380), null);
});

test('renderBacktestTradeMarkers draws shaded RR box, dashed levels, markers, and pills without errors', () => {
  const klines = makeSyntheticKlines(60, 1_700_000_000, 900);
  const mapper = makeMockMapper(klines, 800, 400);
  const trades = [
    makeSampleTrade({
      id: 't1',
      side: 'Buy',
      entryTimeSec: klines[10].time,
      exitTimeSec: klines[20].time,
      reason: 'take_profit',
    }),
    makeSampleTrade({
      id: 't2',
      side: 'Sell',
      entryTimeSec: klines[30].time,
      exitTimeSec: klines[40].time,
      entryPrice: 120,
      exitPrice: 126,
      stopLoss: 126,
      takeProfit: 108,
      netPnlUsd: -100,
      rMultiple: -1,
      reason: 'stop_loss',
    }),
  ];
  const geoms = computeBacktestTradeGeometries(trades, klines, mapper, 900, 't1');

  const fillTexts: string[] = [];
  let fillRectCount = 0;
  let strokeCount = 0;

  const mockCtx = {
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    fill() {},
    stroke() {
      strokeCount += 1;
    },
    fillRect() {
      fillRectCount += 1;
    },
    setLineDash() {},
    measureText: (txt: string) => ({ width: txt.length * 6 }),
    fillText: (txt: string) => {
      fillTexts.push(txt);
    },
    lineCap: 'round',
    lineJoin: 'round',
    lineWidth: 1,
    globalAlpha: 1,
    strokeStyle: '',
    fillStyle: '',
    font: '',
    textAlign: 'left',
    textBaseline: 'middle',
  } as unknown as CanvasRenderingContext2D;

  renderBacktestTradeMarkers(mockCtx, geoms, 800, 400);

  assert.equal(fillRectCount, 2, 'Selected trade should draw shaded TP and SL zones');
  assert.ok(strokeCount >= 8, 'Should stroke SL/TP lines, connectors, entry/exit markers, and pills');
  assert.ok(fillTexts.includes('TP'), 'Selected trade should label TP endpoint');
  assert.ok(fillTexts.includes('SL'), 'Selected trade should label SL endpoint');
  assert.ok(fillTexts.some((t) => t.startsWith('TP +2.5R')));
  assert.ok(fillTexts.some((t) => t.startsWith('SL -1.0R')));
});

test('runBatchBacktestScan caches klines across strategies/modes, respects concurrency, isolates errors, and supports AbortSignal', async () => {
  const fetchCalls: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const klinesByPair = new Map<string, BybitKline[]>([
    ['BTCUSDT', makeSyntheticKlines(260, 1_700_000_000, 900)],
    ['ETHUSDT', makeSyntheticKlines(260, 1_700_000_000, 3600)],
  ]);

  const rows = await runBatchBacktestScan({
    symbols: ['BTCUSDT', 'btcUsdt', 'ETHUSDT', 'BADUSDT'], // duplicate case should deduplicate
    intervals: ['15', '60'],
    strategyIds: ['smc_choch_ob', 'ema_rsi_trend', 'fib_ote_reversal', 'liq_sweep_cisd'],
    partialTpBeModes: [true, false],
    baseConfig: {
      initialEquityUsd: 10_000,
      riskPerTradePct: 1,
      leverage: 10,
      feeBpsPerSide: 5.5,
      targetRr: 2.5,
      trailingAtrMult: 0,
    },
    candleLimit: 260,
    concurrency: 2,
    fetchKlinesFn: async ({ symbol, interval }) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      fetchCalls.push(`${symbol}:${interval}`);
      await new Promise((r) => setTimeout(r, 8));
      inFlight -= 1;
      if (symbol === 'BADUSDT') {
        throw new Error('Exchange timeout');
      }
      return { klines: klinesByPair.get(symbol) ?? [] };
    },
  });

  // 3 unique symbols × 2 intervals = EXACTLY 6 fetches (never 6 × 8 strategies/modes!)
  assert.equal(fetchCalls.length, 6);
  assert.ok(maxInFlight <= 2, `Concurrency cap exceeded: ${maxInFlight}`);
  // 3 unique symbols × 2 intervals × 4 strategies × 2 Partial+BE modes = 48 rows
  assert.equal(rows.length, 48);

  const badRows = rows.filter((r) => r.symbol === 'BADUSDT');
  assert.equal(badRows.length, 16);
  assert.ok(badRows.every((r) => r.error === 'Exchange timeout'));
  // Errored rows must always sort to the bottom
  assert.ok(rows.slice(32).every((r) => Boolean(r.error)));
  assert.ok(rows.slice(0, 32).every((r) => !r.error));

  // Verify AbortSignal stops mid-scan cleanly without throwing
  const abort = new AbortController();
  let abortedFetches = 0;
  const abortedRows = await runBatchBacktestScan({
    symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT'],
    intervals: ['15', '60'] as BybitInterval[],
    strategyIds: ['ema_rsi_trend'],
    partialTpBeModes: [true],
    baseConfig: {
      initialEquityUsd: 10_000,
      riskPerTradePct: 1,
      leverage: 10,
      feeBpsPerSide: 5.5,
      targetRr: 2.5,
      trailingAtrMult: 0,
    },
    concurrency: 1,
    signal: abort.signal,
    fetchKlinesFn: async () => {
      abortedFetches += 1;
      abort.abort();
      return { klines: makeSyntheticKlines(100) };
    },
  });
  assert.equal(abortedFetches, 1);
  assert.ok(abortedRows.length <= 1);
});

test('sortBacktestScanRows and summarizeScanRowsBy rank results accurately across all metrics', () => {
  const sample: BacktestScanRow[] = [
    {
      id: 'r1',
      symbol: 'BTCUSDT',
      interval: '60',
      strategyId: 'ema_rsi_trend',
      strategyName: 'EMA 20/50/200 + RSI Trend',
      partialTpBeEnabled: true,
      candlesEvaluated: 500,
      totalTrades: 12,
      wins: 7,
      losses: 5,
      winRatePct: 58.3,
      netPnlUsd: 620,
      returnPct: 6.2,
      profitFactor: 2.4,
      maxDrawdownPct: 3.1,
      expectancyUsd: 51.6,
    },
    {
      id: 'r2',
      symbol: 'SOLUSDT',
      interval: '240',
      strategyId: 'smc_choch_ob',
      strategyName: 'SMC CHoCH + Order Block',
      partialTpBeEnabled: false,
      candlesEvaluated: 500,
      totalTrades: 6,
      wins: 4,
      losses: 2,
      winRatePct: 66.7,
      netPnlUsd: 950,
      returnPct: 9.5,
      profitFactor: 3.2,
      maxDrawdownPct: 1.8,
      expectancyUsd: 158.3,
    },
    {
      id: 'r3',
      symbol: 'BADUSDT',
      interval: '15',
      strategyId: 'fib_ote_reversal',
      strategyName: 'Fib OTE',
      partialTpBeEnabled: true,
      candlesEvaluated: 0,
      totalTrades: 0,
      wins: 0,
      losses: 0,
      winRatePct: 0,
      netPnlUsd: 0,
      returnPct: 0,
      profitFactor: 0,
      maxDrawdownPct: 0,
      expectancyUsd: 0,
      error: 'Timeout',
    },
  ];

  assert.equal(sortBacktestScanRows(sample, 'netPnlUsd')[0].id, 'r2');
  assert.equal(sortBacktestScanRows(sample, 'profitFactor')[0].id, 'r2');
  assert.equal(sortBacktestScanRows(sample, 'winRatePct')[0].id, 'r2');
  assert.equal(sortBacktestScanRows(sample, 'maxDrawdownPct')[0].id, 'r2'); // lowest DD wins
  assert.equal(sortBacktestScanRows(sample, 'totalTrades')[0].id, 'r1');
  assert.equal(sortBacktestScanRows(sample, 'maxDrawdownPct')[2].id, 'r3'); // error always last

  const byTf = summarizeScanRowsBy(sample, 'interval');
  assert.equal(byTf.length, 2);
  assert.equal(byTf[0].label, '4H');
  assert.equal(byTf[0].totalPnlUsd, 950);
  assert.equal(byTf[1].label, '1H');

  const byStrat = summarizeScanRowsBy(sample, 'strategyId');
  assert.equal(byStrat.length, 2);
  assert.equal(byStrat[0].key, 'smc_choch_ob');
  assert.equal(formatScanIntervalLabel('15'), '15m');
  assert.equal(formatScanIntervalLabel('60'), '1H');
  assert.equal(formatScanIntervalLabel('240'), '4H');
  assert.equal(formatScanIntervalLabel('D'), '1D');
});
