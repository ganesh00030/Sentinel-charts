import assert from 'node:assert/strict';
import test from 'node:test';
import type { BybitKline, PaperAccountState, TradeExecutionMarker } from '../../shared/types.ts';
import {
  clusterExecutionArrows,
  derivePaperExecutionMarkers,
} from '../../src/chart/executionArrows.ts';

const CANDLE_TIME_SEC = 1_766_408_400; // 2026-12-22 13:00:00 UTC (arbitrary 1H bar)
const CANDLE_TIME_MS = CANDLE_TIME_SEC * 1000;

const SAMPLE_KLINES: BybitKline[] = [
  {
    time: CANDLE_TIME_SEC - 3600,
    startTimeMs: (CANDLE_TIME_SEC - 3600) * 1000,
    open: 8.5,
    high: 8.6,
    low: 8.48,
    close: 8.56,
    volume: 1000,
    turnover: 8550,
  },
  {
    time: CANDLE_TIME_SEC,
    startTimeMs: CANDLE_TIME_SEC * 1000,
    open: 8.56,
    high: 8.75,
    low: 8.55,
    close: 8.73,
    volume: 2500,
    turnover: 21500,
  },
];

const SAMPLE_MAPPER = {
  width: 800,
  height: 400,
  timeToX: (timeSec: number) => (timeSec === CANDLE_TIME_SEC ? 400 : 200),
  priceToY: (price: number) => 400 - (price - 8.4) * 1000,
};

test('derivePaperExecutionMarkers collapses 3 legacy full-exit markers to 1 canonical exit matching history.closedAt', () => {
  const closedAt = CANDLE_TIME_MS + 1620_001;
  const acct: PaperAccountState = {
    balanceUsd: 10_208,
    startingBalanceUsd: 10_000,
    positions: [],
    orders: [],
    history: [
      {
        id: 'nmr-pos-1',
        symbol: 'NMRUSDT',
        side: 'Buy',
        qty: 1162,
        entryPrice: 8.552,
        exitPrice: 8.731,
        leverage: 10,
        pnlUsd: 208,
        reason: 'take_profit',
        orderCreatedAt: CANDLE_TIME_MS - 3600_000,
        openedAt: CANDLE_TIME_MS - 1800_000,
        closedAt,
      },
    ],
    executions: [
      {
        id: 'nmr-pos-1-exit-1766408220001-1766408220400',
        broker: 'paper',
        symbol: 'NMRUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 1162,
        price: 8.731,
        execTimeMs: closedAt + 400,
        reason: 'take_profit',
        pnlUsd: 208,
      },
      {
        id: 'nmr-pos-1-exit-1766408220001-1766408220250',
        broker: 'paper',
        symbol: 'NMRUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 1162,
        price: 8.731,
        execTimeMs: closedAt,
        reason: 'take_profit',
        pnlUsd: 208,
      },
      {
        id: 'nmr-pos-1-exit-1766408220001-1766408220100',
        broker: 'paper',
        symbol: 'NMRUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 1162,
        price: 8.731,
        execTimeMs: closedAt + 100,
        reason: 'take_profit',
        pnlUsd: 208,
      },
      {
        id: 'nmr-pos-1-entry',
        broker: 'paper',
        symbol: 'NMRUSDT',
        side: 'Buy',
        action: 'entry',
        qty: 1162,
        price: 8.552,
        execTimeMs: CANDLE_TIME_MS - 1800_000,
      },
    ],
    updatedAt: closedAt + 500,
  };

  const markers = derivePaperExecutionMarkers(acct);
  const exits = markers.filter((m) => m.action === 'exit');
  const entries = markers.filter((m) => m.action === 'entry');
  assert.equal(entries.length, 1);
  assert.equal(exits.length, 1);
  assert.equal(exits[0].id, 'nmr-pos-1-exit');
  assert.equal(exits[0].execTimeMs, closedAt);
  assert.equal(exits[0].pnlUsd, 208);
});

test('derivePaperExecutionMarkers preserves distinct partial exits and recognizes canonical exit in backfill (>10s skew)', () => {
  const closedAt = CANDLE_TIME_MS + 1800_000;
  const acct: PaperAccountState = {
    balanceUsd: 10_300,
    startingBalanceUsd: 10_000,
    positions: [],
    orders: [],
    history: [
      {
        id: 'nmr-pos-2',
        symbol: 'NMRUSDT',
        side: 'Buy',
        qty: 500,
        entryPrice: 8.55,
        exitPrice: 8.75,
        leverage: 10,
        pnlUsd: 100,
        reason: 'take_profit',
        openedAt: CANDLE_TIME_MS - 1800_000,
        closedAt,
      },
    ],
    executions: [
      {
        id: 'nmr-pos-2-part-exit-1001',
        broker: 'paper',
        symbol: 'NMRUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 250,
        price: 8.65,
        execTimeMs: CANDLE_TIME_MS + 300_000,
        reason: 'manual',
        pnlUsd: 25,
      },
      {
        id: 'nmr-pos-2-part-exit-2002',
        broker: 'paper',
        symbol: 'NMRUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 250,
        price: 8.7,
        execTimeMs: CANDLE_TIME_MS + 600_000,
        reason: 'manual',
        pnlUsd: 37.5,
      },
      {
        id: 'nmr-pos-2-exit',
        broker: 'paper',
        symbol: 'NMRUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 500,
        price: 8.75,
        // Intentionally >10s away from history.closedAt to verify ID-based dedup suppresses backfill
        execTimeMs: closedAt - 45_000,
        reason: 'take_profit',
        pnlUsd: 100,
      },
    ],
    updatedAt: closedAt,
  };

  const markers = derivePaperExecutionMarkers(acct);
  const exits = markers.filter((m) => m.action === 'exit');
  assert.equal(exits.length, 3);
  assert.deepEqual(
    exits.map((m) => m.id).sort(),
    ['nmr-pos-2-exit', 'nmr-pos-2-part-exit-1001', 'nmr-pos-2-part-exit-2002']
  );

  // When executions is empty, backfill emits canonical `${tr.id}-exit`
  const backfilled = derivePaperExecutionMarkers({ ...acct, executions: [] });
  const backfilledExit = backfilled.find((m) => m.action === 'exit');
  assert.ok(backfilledExit);
  assert.equal(backfilledExit.id, 'nmr-pos-2-exit');
});

test('clusterExecutionArrows deduplicates raw legacy paper full-exit markers while preserving partial exits and Bybit fills', () => {
  const baseTs = CANDLE_TIME_MS + 1620_000;
  const rawMarkers: TradeExecutionMarker[] = [
    {
      id: 'nmr-pos-3-exit-1766408220001-1766408220100',
      broker: 'paper',
      symbol: 'NMRUSDT',
      side: 'Sell',
      action: 'exit',
      qty: 1162,
      price: 8.731,
      execTimeMs: baseTs + 100,
      reason: 'take_profit',
      pnlUsd: 208,
    },
    {
      id: 'nmr-pos-3-exit-1766408220001-1766408220200',
      broker: 'paper',
      symbol: 'NMRUSDT',
      side: 'Sell',
      action: 'exit',
      qty: 1162,
      price: 8.731,
      execTimeMs: baseTs + 200,
      reason: 'take_profit',
      pnlUsd: 208,
    },
    {
      id: 'nmr-pos-3-exit-1766408220001',
      broker: 'paper',
      symbol: 'NMRUSDT',
      side: 'Sell',
      action: 'exit',
      qty: 1162,
      price: 8.731,
      execTimeMs: baseTs,
      reason: 'take_profit',
      pnlUsd: 208,
    },
  ];

  const clusters = clusterExecutionArrows(
    rawMarkers,
    'NMRUSDT',
    SAMPLE_KLINES,
    SAMPLE_MAPPER,
    3600
  );
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].fills.length, 1);
  assert.equal(clusters[0].fills[0].id, 'nmr-pos-3-exit');

  // Distinct partial exits + Bybit fills remain separate
  const mixedClusters = clusterExecutionArrows(
    [
      ...rawMarkers,
      {
        id: 'nmr-pos-3-part-exit-111',
        broker: 'paper',
        symbol: 'NMRUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 100,
        price: 8.65,
        execTimeMs: baseTs - 60_000,
        reason: 'manual',
        pnlUsd: 10,
      },
      {
        id: 'bybit-fill-1',
        broker: 'bybit',
        symbol: 'NMRUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 50,
        price: 8.72,
        execTimeMs: baseTs + 500,
      },
    ],
    'NMRUSDT',
    SAMPLE_KLINES,
    SAMPLE_MAPPER,
    3600
  );
  const paperCluster = mixedClusters.find((c) => c.broker === 'paper');
  const bybitCluster = mixedClusters.find((c) => c.broker === 'bybit');
  assert.ok(paperCluster);
  assert.ok(bybitCluster);
  assert.equal(paperCluster.fills.length, 2);
  assert.equal(bybitCluster.fills.length, 1);
});
