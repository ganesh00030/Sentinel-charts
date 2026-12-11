import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  BybitClosedPnlRecord,
  BybitOpenOrder,
  BybitPosition,
  BybitTradeDashboard,
  PaperPosition,
} from '../../shared/types.ts';
import {
  computeBybitClosedPnlStats,
  computeClosedRecordRoiPct,
  computeLiveBybitPortfolioPnl,
  computeLiveBybitPositionPnl,
  computeLiveBybitWalletSummary,
  filterChartOverlayBybitOrders,
} from '../../src/lib/bybitPnl.ts';
import {
  computePaperPortfolioUnrealizedPnl,
  resolvePaperPositionMarkPrice,
} from '../../src/lib/paperTrading.ts';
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

test('paper trading unrealized PnL updates live for non-active chart pairs using currentPricesBySymbol', () => {
  const positions: PaperPosition[] = [
    {
      id: 'p-eth',
      symbol: 'ETHUSDT',
      side: 'Buy',
      qty: 2,
      entryPrice: 3_000,
      leverage: 10,
      takeProfit: 3_400,
      stopLoss: 2_850,
      openedAt: 1_700_000_000_000,
    },
    {
      id: 'p-sol',
      symbol: 'SOLUSDT',
      side: 'Sell',
      qty: 10,
      entryPrice: 150,
      leverage: 5,
      takeProfit: 130,
      stopLoss: 165,
      openedAt: 1_700_000_010_000,
    },
  ];

  // User is currently viewing BTCUSDT, NOT ETHUSDT or SOLUSDT
  const pricesBySymbol = {
    BTCUSDT: 90_000,
    ETHUSDT: 3_120, // +240 on 2 ETH long
    SOLUSDT: 145, // +50 on 10 SOL short
  };

  assert.equal(resolvePaperPositionMarkPrice(positions[0], pricesBySymbol, 'BTCUSDT', 90_000), 3_120);
  assert.equal(resolvePaperPositionMarkPrice(positions[1], pricesBySymbol, 'BTCUSDT', 90_000), 145);
  assert.equal(
    computePaperPortfolioUnrealizedPnl(positions, pricesBySymbol, 'BTCUSDT', 90_000),
    290
  );

  // When live prices tick again while still viewing BTCUSDT, unrealized PnL updates immediately
  const nextPrices = { ...pricesBySymbol, ETHUSDT: 2_950, SOLUSDT: 152 }; // -100 + -20 = -120
  assert.equal(
    computePaperPortfolioUnrealizedPnl(positions, nextPrices, 'BTCUSDT', 90_000),
    -120
  );

  // Fallback to entryPrice only when neither mapped price nor active symbol price exists
  assert.equal(resolvePaperPositionMarkPrice(positions[0], { BTCUSDT: 90_000 }, 'BTCUSDT', 90_000), 3_000);
});

test('computeLiveBybitWalletSummary updates live Open P&L and Equity for non-active pairs', () => {
  const dashboard: BybitTradeDashboard = {
    environment: 'mainnet',
    testnet: false,
    wallet: {
      totalEquity: 2_550,
      totalWalletBalance: 2_500,
      totalAvailableBalance: 2_100,
      totalPerpUPL: 50,
      accountIMRate: 0.16,
      accountMMRate: 0.01,
    },
    positions: [
      makePosition({
        symbol: 'ETHUSDT',
        side: 'Buy',
        size: 1,
        avgPrice: 3_000,
        markPrice: 3_050,
        unrealisedPnl: 50,
        leverage: 10,
      }),
      makePosition({
        symbol: 'SOLUSDT',
        side: 'Sell',
        size: 10,
        avgPrice: 150,
        markPrice: 150,
        unrealisedPnl: 0,
        leverage: 5,
      }),
    ],
    openOrders: [],
    executions: [],
    closedPnl: [],
    updatedAt: new Date(1_700_000_000_000).toISOString(),
  };

  // User is viewing BTCUSDT while ETHUSDT and SOLUSDT tick live
  const summary = computeLiveBybitWalletSummary(dashboard, {
    BTCUSDT: 90_000,
    ETHUSDT: 3_150, // live +150 (vs reported +50 -> +100 delta)
    SOLUSDT: 147, // live +30 (vs reported 0 -> +30 delta)
  });

  assert.equal(summary.liveOpenPnl, 180);
  // Reported equity 2550 + (+130 UPL delta) = 2680
  assert.equal(summary.liveEquity, 2_680);
  assert.equal(summary.walletBalance, 2_500);
  assert.equal(summary.availableBalance, 2_100);
});

test('BybitPrivateClient enforces LastPrice Market TP/SL, decimal formatting, openOrder TP/SL parsing, and Hedge Mode setTradingStop retry', async () => {
  const captured: Array<{ url: string; body?: Record<string, unknown> }> = [];
  let tradingStopCalls = 0;

  const fakeFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('/v5/market/time')) {
      return new Response(
        JSON.stringify({ retCode: 0, retMsg: 'OK', time: 1_700_000_000_000 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const parsedBody =
      typeof init?.body === 'string'
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined;
    captured.push({ url, body: parsedBody });

    if (url.includes('/v5/order/create')) {
      return new Response(
        JSON.stringify({
          retCode: 0,
          retMsg: 'OK',
          result: { orderId: 'bybit-ord-1', orderLinkId: 'link-1' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/v5/order/realtime')) {
      return new Response(
        JSON.stringify({
          retCode: 0,
          retMsg: 'OK',
          result: {
            list: [
              {
                orderId: 'bybit-ord-1',
                symbol: '1000PEPEUSDT',
                side: 'Buy',
                orderType: 'Limit',
                qty: '5000',
                price: '0.00000085',
                leavesQty: '5000',
                reduceOnly: false,
                takeProfit: '0.00000095',
                stopLoss: '0.0000008',
                orderStatus: 'New',
                createdTime: '1700000000000',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/v5/position/list')) {
      return new Response(
        JSON.stringify({
          retCode: 0,
          retMsg: 'OK',
          result: {
            list: [
              {
                symbol: 'SHIB1000USDT',
                side: 'Buy',
                positionIdx: '1',
                size: '2000000',
                avgPrice: '0.003281',
                markPrice: '0.00329',
                liqPrice: '0.0029',
                leverage: '10',
                unrealisedPnl: '18',
                positionValue: '6562',
                takeProfit: '0.003356',
                stopLoss: '0.003256',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/v5/position/trading-stop')) {
      tradingStopCalls += 1;
      if (parsedBody?.positionIdx === 0) {
        return new Response(
          JSON.stringify({
            retCode: 10001,
            retMsg: 'position idx not match position mode',
            result: {},
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ retCode: 0, retMsg: 'OK', result: {} }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', result: {} }), { status: 200 });
  };

  const client = new BybitPrivateClient(
    { apiKey: 'test-key', apiSecret: 'test-secret', testnet: true },
    fakeFetch
  );

  await client.placeOrder({
    symbol: '1000PEPEUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 5000,
    price: 8.5e-7,
    takeProfit: 9.5e-7,
    stopLoss: 8e-7,
    reduceOnly: false,
  });

  const orderCreate = captured.find((c) => c.url.includes('/v5/order/create'))?.body;
  assert.ok(orderCreate);
  // Plain decimal strings (never "8e-7") + explicit Market & LastPrice SL/TP triggers
  assert.equal(orderCreate.price, '0.00000085');
  assert.equal(orderCreate.takeProfit, '0.00000095');
  assert.equal(orderCreate.stopLoss, '0.0000008');
  assert.equal(orderCreate.tpslMode, 'Full');
  assert.equal(orderCreate.tpTriggerBy, 'LastPrice');
  assert.equal(orderCreate.slTriggerBy, 'LastPrice');
  assert.equal(orderCreate.tpOrderType, 'Market');
  assert.equal(orderCreate.slOrderType, 'Market');

  const orders = await client.getOpenOrders('1000PEPEUSDT');
  assert.equal(orders.length, 1);
  assert.equal(orders[0].takeProfit, 9.5e-7);
  assert.equal(orders[0].stopLoss, 8e-7);

  // Hedge mode auto-resolves positionIdx=1 after positionIdx=0 receives retCode 10001
  const res = await client.setTradingStop({
    symbol: 'SHIB1000USDT',
    takeProfit: 0.003356,
    stopLoss: 0.003256,
  });
  assert.equal(res.ok, true);
  assert.equal(tradingStopCalls, 2);
  const lastStopCall = captured.filter((c) => c.url.includes('/v5/position/trading-stop')).at(-1)?.body;
  assert.equal(lastStopCall?.positionIdx, 1);
  assert.equal(lastStopCall?.slTriggerBy, 'LastPrice');
  assert.equal(lastStopCall?.slOrderType, 'Market');
});

test('BybitPrivateClient places conditional Stop entry orders with triggerPrice & triggerDirection and parses conditional open orders cleanly', async () => {
  const captured: Array<{ url: string; body?: Record<string, unknown> }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.toString();
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    captured.push({ url, body });

    if (url.includes('/v5/market/time')) {
      return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', time: Date.now() }), {
        status: 200,
      });
    }
    if (url.includes('/v5/order/create')) {
      return new Response(
        JSON.stringify({
          retCode: 0,
          retMsg: 'OK',
          result: { orderId: 'bybit-stop-ord-1', orderLinkId: '' },
        }),
        { status: 200 }
      );
    }
    if (url.includes('/v5/order/realtime')) {
      return new Response(
        JSON.stringify({
          retCode: 0,
          retMsg: 'OK',
          result: {
            list: [
              {
                orderId: 'bybit-stop-ord-1',
                symbol: 'BTCUSDT',
                side: 'Buy',
                orderType: 'Market',
                stopOrderType: 'Stop',
                qty: '0.1',
                price: '0',
                triggerPrice: '95250',
                leavesQty: '0.1',
                reduceOnly: false,
                takeProfit: '98000',
                stopLoss: '94000',
                orderStatus: 'Untriggered',
                createdTime: '1700000000000',
              },
            ],
          },
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', result: {} }), { status: 200 });
  };

  const client = new BybitPrivateClient(
    { apiKey: 'test-key', apiSecret: 'test-secret', testnet: true },
    fakeFetch
  );

  // Buy Stop above market -> triggerDirection: 1, Market conditional (no Limit price!)
  await client.placeOrder({
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Stop',
    qty: 0.1,
    triggerPrice: 95250,
    takeProfit: 98000,
    stopLoss: 94000,
    reduceOnly: false,
  });

  // Sell Stop below market -> triggerDirection: 2, Market conditional
  await client.placeOrder({
    symbol: 'BTCUSDT',
    side: 'Sell',
    orderType: 'Stop',
    qty: 0.2,
    triggerPrice: 88500,
    reduceOnly: false,
  });

  const creates = captured.filter((c) => c.url.includes('/v5/order/create')).map((c) => c.body!);
  assert.equal(creates.length, 2);

  const buyStop = creates[0];
  assert.equal(buyStop.orderType, 'Market');
  assert.equal(buyStop.timeInForce, 'IOC');
  assert.equal(buyStop.price, undefined);
  assert.equal(buyStop.triggerPrice, '95250');
  assert.equal(buyStop.triggerDirection, 1);
  assert.equal(buyStop.triggerBy, 'LastPrice');
  assert.equal(buyStop.takeProfit, '98000');
  assert.equal(buyStop.stopLoss, '94000');
  assert.equal(buyStop.tpslMode, 'Full');

  const sellStop = creates[1];
  assert.equal(sellStop.orderType, 'Market');
  assert.equal(sellStop.price, undefined);
  assert.equal(sellStop.triggerPrice, '88500');
  assert.equal(sellStop.triggerDirection, 2);
  assert.equal(sellStop.triggerBy, 'LastPrice');

  // Conditional open order where Bybit returns price="0" & triggerPrice="95250" must resolve price=95250 & orderType="Stop"
  const openOrders = await client.getOpenOrders('BTCUSDT');
  assert.equal(openOrders.length, 1);
  assert.equal(openOrders[0].orderType, 'Stop');
  assert.equal(openOrders[0].stopOrderType, 'Stop');
  assert.equal(openOrders[0].reduceOnly, false);
  assert.equal(openOrders[0].price, 95250);
  assert.equal(openOrders[0].takeProfit, 98000);
  assert.equal(openOrders[0].stopLoss, 94000);
});

test('filterChartOverlayBybitOrders hides attached position TP/SL triggers so only USDT TP/SL pills render, while preserving Limit & Stop entry orders', async () => {
  const fakeFetch: typeof fetch = async (input) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/v5/market/time')) {
      return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', time: Date.now() }), {
        status: 200,
      });
    }
    if (url.includes('/v5/order/realtime')) {
      return new Response(
        JSON.stringify({
          retCode: 0,
          retMsg: 'OK',
          result: {
            list: [
              // Position TP conditional order returned by Bybit for open EGLDUSDT Long
              {
                orderId: 'tp-ord-1',
                symbol: 'EGLDUSDT',
                side: 'Sell',
                orderType: 'Market',
                stopOrderType: 'TakeProfit',
                qty: '530',
                price: '0',
                triggerPrice: '2.011',
                leavesQty: '530',
                reduceOnly: true,
                closeOnTrigger: true,
                orderStatus: 'Untriggered',
                createdTime: '1700000001000',
              },
              // Position SL conditional order returned by Bybit for open EGLDUSDT Long
              {
                orderId: 'sl-ord-1',
                symbol: 'EGLDUSDT',
                side: 'Sell',
                orderType: 'Market',
                stopOrderType: 'StopLoss',
                qty: '530',
                price: '0',
                triggerPrice: '1.814',
                leavesQty: '530',
                reduceOnly: true,
                closeOnTrigger: true,
                orderStatus: 'Untriggered',
                createdTime: '1700000001001',
              },
              // Genuine resting Limit entry order
              {
                orderId: 'limit-entry-1',
                symbol: 'EGLDUSDT',
                side: 'Buy',
                orderType: 'Limit',
                stopOrderType: '',
                qty: '250',
                price: '1.780',
                triggerPrice: '0',
                leavesQty: '250',
                reduceOnly: false,
                closeOnTrigger: false,
                orderStatus: 'New',
                createdTime: '1700000001002',
              },
              // Genuine resting Stop entry order
              {
                orderId: 'stop-entry-1',
                symbol: 'EGLDUSDT',
                side: 'Buy',
                orderType: 'Market',
                stopOrderType: 'Stop',
                qty: '300',
                price: '0',
                triggerPrice: '1.940',
                leavesQty: '300',
                reduceOnly: false,
                closeOnTrigger: false,
                orderStatus: 'Untriggered',
                createdTime: '1700000001003',
              },
            ],
          },
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', result: {} }), { status: 200 });
  };

  const client = new BybitPrivateClient(
    { apiKey: 'test-key', apiSecret: 'test-secret', testnet: true },
    fakeFetch
  );
  const parsedOrders = await client.getOpenOrders('EGLDUSDT');
  assert.equal(parsedOrders.length, 4);
  assert.equal(parsedOrders[0].stopOrderType, 'TakeProfit');
  assert.equal(parsedOrders[1].stopOrderType, 'StopLoss');
  assert.equal(parsedOrders[2].stopOrderType, undefined);
  assert.equal(parsedOrders[3].stopOrderType, 'Stop');

  const activePositions: BybitPosition[] = [
    makePosition({
      symbol: 'EGLDUSDT',
      side: 'Buy',
      size: 530,
      avgPrice: 1.861,
      markPrice: 1.846,
      takeProfit: 2.032, // Even mid-drag when position TP moved from 2.011 -> 2.032!
      stopLoss: 1.814,
    }),
  ];

  // Fallback legacy/snapshot payload missing stopOrderType still gets filtered out when reduceOnly opposes active position
  const snapshotOrderWithoutStopType: BybitOpenOrder = {
    orderId: 'legacy-sl-1',
    symbol: 'EGLDUSDT',
    side: 'Sell',
    orderType: 'Stop',
    qty: 530,
    price: 1.814,
    leavesQty: 530,
    reduceOnly: true,
    orderStatus: 'Untriggered',
    createdTime: 1700000001004,
  };

  const partialTpOrder: BybitOpenOrder = {
    orderId: 'partial-tp-1',
    symbol: 'EGLDUSDT',
    side: 'Sell',
    orderType: 'Stop',
    stopOrderType: 'PartialTakeProfit',
    qty: 265,
    price: 2.05,
    leavesQty: 265,
    reduceOnly: true,
    orderStatus: 'Untriggered',
    createdTime: 1700000001005,
  };

  const visibleOverlayOrders = filterChartOverlayBybitOrders(
    [...parsedOrders, snapshotOrderWithoutStopType, partialTpOrder],
    activePositions
  );

  assert.deepEqual(
    visibleOverlayOrders.map((o) => o.orderId),
    ['limit-entry-1', 'stop-entry-1']
  );
});


