import test from 'node:test';
import assert from 'node:assert/strict';
import type { BybitClosedPnlRecord, BybitPosition } from '../../shared/types.ts';
import {
  computeBybitClosedPnlStats,
  computeClosedRecordRoiPct,
  computeLiveBybitPortfolioPnl,
  computeLiveBybitPositionPnl,
} from '../../src/lib/bybitPnl.ts';
import { BybitPrivateClient } from '../bybit/privateClient.ts';

function makePosition(overrides?: Partial<BybitPosition>): BybitPosition {
  return {
    symbol: 'BTCUSDT',
    side: 'Buy',
    size: 0.1,
    avgPrice: 50_000,
    markPrice: 50_500,
    liqPrice: 45_000,
    leverage: 10,
    unrealisedPnl: 50,
    positionValue: 5_000,
    takeProfit: 52_000,
    stopLoss: 49_000,
    ...overrides,
  };
}

test('computeLiveBybitPositionPnl computes real-time long & short unrealized P&L and ROI%', () => {
  const longPos = makePosition({ side: 'Buy', size: 0.2, avgPrice: 50_000, leverage: 10 });
  const liveLong = computeLiveBybitPositionPnl(longPos, 51_000);
  assert.equal(liveLong.markPrice, 51_000);
  assert.equal(liveLong.pnlUsd, 200);
  assert.equal(liveLong.roiPct, 20);

  const shortPos = makePosition({
    symbol: 'ETHUSDT',
    side: 'Sell',
    size: 2,
    avgPrice: 3_000,
    leverage: 10,
  });
  const liveShort = computeLiveBybitPositionPnl(shortPos, 2_850);
  assert.equal(liveShort.pnlUsd, 300);
  assert.equal(liveShort.roiPct, 50);

  // Falls back to exchange unrealisedPnl when live price is unavailable
  const fallback = computeLiveBybitPositionPnl(longPos, undefined);
  assert.equal(fallback.markPrice, 50_500);
  assert.equal(fallback.pnlUsd, 50);
});

test('computeLiveBybitPortfolioPnl aggregates live P&L across multiple active positions', () => {
  const positions: BybitPosition[] = [
    makePosition({ symbol: 'BTCUSDT', side: 'Buy', size: 0.1, avgPrice: 50_000, leverage: 10 }),
    makePosition({ symbol: 'ETHUSDT', side: 'Sell', size: 1, avgPrice: 3_000, leverage: 10 }),
  ];
  const agg = computeLiveBybitPortfolioPnl(positions, {
    BTCUSDT: 51_500, // +150
    ETHUSDT: 3_050, // -50
  });
  assert.equal(agg.totalPnlUsd, 100);
  assert.equal(agg.totalMarginUsd, 800);
  assert.equal(agg.totalRoiPct, 12.5);
  assert.equal(agg.items.length, 2);
});

test('computeBybitClosedPnlStats builds chronological cumulative curve, win rate, and extremes', () => {
  const records: BybitClosedPnlRecord[] = [
    {
      id: '3',
      orderId: 'o-3',
      symbol: 'SOLUSDT',
      side: 'Buy',
      qty: 10,
      avgEntryPrice: 100,
      avgExitPrice: 112,
      closedPnl: 120,
      leverage: 5,
      orderType: 'Market',
      execType: 'Trade',
      createdTime: 1_700_007_200_000,
      updatedTime: 1_700_007_200_000,
    },
    {
      id: '1',
      orderId: 'o-1',
      symbol: 'BTCUSDT',
      side: 'Buy',
      qty: 0.1,
      avgEntryPrice: 50_000,
      avgExitPrice: 50_500,
      closedPnl: 50,
      leverage: 10,
      orderType: 'Market',
      execType: 'Trade',
      createdTime: 1_700_000_000_000,
      updatedTime: 1_700_000_000_000,
    },
    {
      id: '2',
      orderId: 'o-2',
      symbol: 'ETHUSDT',
      side: 'Sell',
      qty: 1,
      avgEntryPrice: 3_000,
      avgExitPrice: 3_030,
      closedPnl: -30,
      leverage: 10,
      orderType: 'Limit',
      execType: 'Trade',
      createdTime: 1_700_003_600_000,
      updatedTime: 1_700_003_600_000,
    },
  ];

  const stats = computeBybitClosedPnlStats(records);
  assert.equal(stats.totalTrades, 3);
  assert.equal(stats.wins, 2);
  assert.equal(stats.losses, 1);
  assert.ok(Math.abs(stats.winRatePct - 200 / 3) < 1e-6);
  assert.equal(stats.netPnlUsd, 140);
  assert.equal(stats.bestTradeUsd, 120);
  assert.equal(stats.worstTradeUsd, -30);
  // Cumulative curve is sorted oldest -> newest: +50, +20, +140
  assert.deepEqual(
    stats.curve.map((pt) => pt.cumulativePnlUsd),
    [50, 20, 140]
  );

  // ROI% check for BTCUSDT closed record: notional = 5000, lev = 10 -> margin = 500 -> +50 / 500 = +10%
  assert.equal(computeClosedRecordRoiPct(records[1]), 10);
});

test('BybitPrivateClient.getClosedPnl maps Bybit V5 closing order sides to position sides and includes closedPnl in getDashboard', async () => {
  const fakeFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/v5/position/closed-pnl')) {
      return new Response(
        JSON.stringify({
          retCode: 0,
          retMsg: 'OK',
          result: {
            list: [
              {
                orderId: 'closed-1',
                symbol: 'BTCUSDT',
                side: 'Sell', // Sell to close -> closed a LONG (Buy) position
                qty: '0.1',
                avgEntryPrice: '50000',
                avgExitPrice: '51000',
                closedPnl: '95.5',
                leverage: '10',
                orderType: 'Market',
                execType: 'Trade',
                createdTime: '1700000000000',
                updatedTime: '1700000100000',
              },
              {
                orderId: 'closed-2',
                symbol: 'ETHUSDT',
                side: 'Buy', // Buy to close -> closed a SHORT (Sell) position
                qty: '2',
                avgEntryPrice: '3000',
                avgExitPrice: '3050',
                closedPnl: '-102.4',
                leverage: '5',
                orderType: 'Market',
                execType: 'Trade',
                createdTime: '1700000200000',
                updatedTime: '1700000300000',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/v5/account/wallet-balance')) {
      return new Response(
        JSON.stringify({
          retCode: 0,
          retMsg: 'OK',
          result: {
            list: [
              {
                accountType: 'UNIFIED',
                totalEquity: '2500',
                totalWalletBalance: '2450',
                totalAvailableBalance: '2100',
                totalPerpUPL: '50',
                totalInitialMargin: '350',
                totalMaintenanceMargin: '20',
                coin: [
                  {
                    coin: 'USDT',
                    walletBalance: '2450',
                    availableToWithdraw: '2100',
                    equity: '2500',
                    unrealisedPnl: '50',
                  },
                ],
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (
      url.includes('/v5/position/list') ||
      url.includes('/v5/order/realtime') ||
      url.includes('/v5/execution/list')
    ) {
      return new Response(
        JSON.stringify({ retCode: 0, retMsg: 'OK', result: { list: [] } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', result: {} }), { status: 200 });
  };

  const client = new BybitPrivateClient(
    { apiKey: 'test-key', apiSecret: 'test-secret', testnet: true },
    fakeFetch
  );

  const closed = await client.getClosedPnl();
  assert.equal(closed.length, 2);
  assert.equal(closed[0].symbol, 'BTCUSDT');
  assert.equal(closed[0].side, 'Buy');
  assert.equal(closed[0].closedPnl, 95.5);
  assert.equal(closed[1].symbol, 'ETHUSDT');
  assert.equal(closed[1].side, 'Sell');
  assert.equal(closed[1].closedPnl, -102.4);

  const dash = await client.getDashboard('BTCUSDT');
  assert.equal(dash.closedPnl?.length, 2);
  assert.equal(dash.closedPnl?.[0].orderId, 'closed-1');
});
