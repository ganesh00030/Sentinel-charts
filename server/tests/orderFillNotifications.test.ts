import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AppDatabase } from '../db/database.ts';
import { AlertWorker } from '../alerts/alertWorker.ts';
import { PaperTradingWorker } from '../trading/paperTradingWorker.ts';
import {
  BybitOrderFillMonitor,
  classifyBybitExecutionOrderType,
  didUntriggeredLimitHitTp,
  isAutoTradeBybitLimitOrder,
  isBybitTpSlExecution,
  type AutoLimitCancelledEvent,
} from '../trading/bybitOrderFillMonitor.ts';
import { encryptVaultSecret } from '../bybit/privateClient.ts';
import {
  buildOrderFillAlertLog,
  buildOrderFillNotificationContent,
  extractFilledPaperOrders,
  PAPER_ACCOUNT_DISPLAY_NAME,
} from '../../shared/orderFillAlerts.ts';
import { createDefaultPaperAccount, placePaperOrder } from '../../src/lib/paperTrading.ts';
import { formatAlertToastDisplay } from '../../src/lib/alertToastFilters.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import type {
  BybitExecutionFill,
  BybitOpenOrder,
  BybitPosition,
  BybitTicker,
  OrderFillNotificationInput,
  ServerWsMessage,
} from '../../shared/types.ts';

function makeTempDb(): { db: AppDatabase; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-order-fill-test-'));
  const dbPath = path.join(dir, 'test.sqlite');
  const db = new AppDatabase(dbPath);
  return {
    db,
    cleanup: () => {
      try {
        db.close();
      } catch {
        // ignore close error
      }
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    },
  };
}

function createMockWsHub() {
  const tickerHandlers: Array<(symbol: string, delta: Partial<BybitTicker>) => void> = [];
  const sentMessages: Array<{ userId: string; payload: ServerWsMessage }> = [];

  const wsHub = {
    onTicker(handler: (symbol: string, delta: Partial<BybitTicker>) => void) {
      tickerHandlers.push(handler);
      return () => {};
    },
    onKline() {
      return () => {};
    },
    onUpstreamReconnect() {
      return () => {};
    },
    pinServerTopics() {},
    sendToUser(userId: string, payload: ServerWsMessage) {
      sentMessages.push({ userId, payload });
    },
  } as unknown as BybitWsHub;

  return {
    wsHub,
    sentMessages,
    emitTicker(symbol: string, lastPrice: number) {
      for (const h of tickerHandlers) {
        h(symbol, { lastPrice });
      }
    },
  };
}

function createStubRestClient() {
  return {
    async getKlines() {
      return { symbol: 'BTCUSDT', interval: '1', klines: [] };
    },
  } as unknown as BybitRestClient;
}

test('extractFilledPaperOrders emits Limit/Stop fills only and ignores cancellations, Market orders, and stale restores', () => {
  const baseTime = Date.now();
  let state = createDefaultPaperAccount(10_000);
  // Resting Limit order
  state = placePaperOrder(state, {
    id: 'ord-limit-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.25,
    entryPrice: 90_000,
    leverage: 10,
    livePrice: 92_000,
    takeProfit: null,
    stopLoss: null,
    nowMs: baseTime - 10_000,
  });
  // Resting Stop order
  state = placePaperOrder(state, {
    id: 'ord-stop-1',
    symbol: 'ETHUSDT',
    side: 'Sell',
    orderType: 'Stop',
    qty: 2,
    entryPrice: 3_000,
    leverage: 10,
    livePrice: 3_150,
    takeProfit: null,
    stopLoss: null,
    nowMs: baseTime - 10_000,
  });
  // Cancelled Limit order (not in executions)
  state = placePaperOrder(state, {
    id: 'ord-cancel-1',
    symbol: 'SOLUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 10,
    entryPrice: 180,
    leverage: 10,
    livePrice: 200,
    takeProfit: null,
    stopLoss: null,
    nowMs: baseTime - 10_000,
  });

  // Market order (placed immediately, should NOT notify)
  const afterMarket = placePaperOrder(state, {
    id: 'ord-market-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.1,
    entryPrice: 92_000,
    leverage: 10,
    livePrice: 92_000,
    takeProfit: null,
    stopLoss: null,
    nowMs: baseTime - 5_000,
  });
  assert.equal(extractFilledPaperOrders(state, afterMarket, [], baseTime).length, 0);

  // Simulate Limit filled + Cancel removed without execution + Marketable Stop placed directly
  const nextState = {
    ...afterMarket,
    orders: afterMarket.orders.filter(
      (o) => o.id !== 'ord-limit-1' && o.id !== 'ord-cancel-1'
    ),
    executions: [
      {
        id: 'ord-limit-1-entry',
        broker: 'paper' as const,
        symbol: 'BTCUSDT',
        side: 'Buy' as const,
        action: 'entry' as const,
        qty: 0.25,
        price: 90_000,
        execTimeMs: baseTime,
        orderType: 'Limit' as const,
      },
      {
        id: 'ord-mkt-stop-2-entry',
        broker: 'paper' as const,
        symbol: 'SOLUSDT',
        side: 'Buy' as const,
        action: 'entry' as const,
        qty: 5,
        price: 201,
        execTimeMs: baseTime,
        orderType: 'Stop' as const,
      },
      ...(afterMarket.executions ?? []),
    ],
  };

  const fills = extractFilledPaperOrders(afterMarket, nextState, ['ord-limit-1'], baseTime);
  assert.equal(fills.length, 2);
  assert.equal(fills[0].accountName, PAPER_ACCOUNT_DISPLAY_NAME);
  assert.equal(fills[0].symbol, 'BTCUSDT');
  assert.equal(fills[0].orderType, 'Limit');
  assert.equal(fills[1].symbol, 'SOLUSDT');
  assert.equal(fills[1].orderType, 'Stop');
});

test('PaperTradingWorker notifies when resting Limit & Stop paper orders fill via live tick', async () => {
  const { db, cleanup } = makeTempDb();
  try {
    const user = db.createUser('paper@sentinel.local', 'Trader', 'hash');
    let state = createDefaultPaperAccount(10_000);
    const t0 = Date.now() - 5_000;
    state = placePaperOrder(state, {
      id: 'paper-limit-btc',
      symbol: 'BTCUSDT',
      side: 'Buy',
      orderType: 'Limit',
      qty: 0.2,
      entryPrice: 89_000,
      leverage: 10,
      livePrice: 91_000,
      takeProfit: null,
      stopLoss: null,
      nowMs: t0,
    });
    state = placePaperOrder(state, {
      id: 'paper-stop-eth',
      symbol: 'ETHUSDT',
      side: 'Sell',
      orderType: 'Stop',
      qty: 1.5,
      entryPrice: 2_900,
      leverage: 10,
      livePrice: 3_050,
      takeProfit: null,
      stopLoss: null,
      nowMs: t0,
    });
    db.savePaperAccount(user.id, state, t0);

    const { wsHub, emitTicker } = createMockWsHub();
    const received: OrderFillNotificationInput[] = [];
    const worker = new PaperTradingWorker(db, createStubRestClient(), wsHub, {
      onOrderFilled: (_userId, payload) => {
        received.push(payload);
      },
    });
    worker.start();

    emitTicker('BTCUSDT', 88_950);
    emitTicker('ETHUSDT', 2_890);

    await new Promise((r) => setTimeout(r, 20));
    worker.stop();

    assert.equal(received.length, 2);
    assert.deepEqual(
      received.map((r) => ({
        accountName: r.accountName,
        symbol: r.symbol,
        orderType: r.orderType,
        side: r.side,
      })),
      [
        { accountName: 'Sentinel Paper', symbol: 'BTCUSDT', orderType: 'Limit', side: 'Buy' },
        { accountName: 'Sentinel Paper', symbol: 'ETHUSDT', orderType: 'Stop', side: 'Sell' },
      ]
    );
  } finally {
    cleanup();
  }
});

test('BybitOrderFillMonitor notifies on Bybit 1k Limit & Bybit 10k Stop fills and ignores cancellations or TP/SL closes', async () => {
  const { db, cleanup } = makeTempDb();
  try {
    const user = db.createUser('bybit@sentinel.local', 'BybitTrader', 'hash');
    db.upsertTradeCredentials(user.id, {
      apiKeyEnc: encryptVaultSecret('bybit-key-1k-placeholder'),
      apiSecretEnc: encryptVaultSecret('bybit-sec-1k-placeholder'),
      apiKeyMask: 'bybi***er',
      testnet: false,
      environment: 'demo',
      accountSlot: 'bybit_1',
    });
    db.upsertTradeCredentials(user.id, {
      apiKeyEnc: encryptVaultSecret('bybit-key-10k-placeholder'),
      apiSecretEnc: encryptVaultSecret('bybit-sec-10k-placeholder'),
      apiKeyMask: 'bybi***0k',
      testnet: false,
      environment: 'demo',
      accountSlot: 'bybit_2',
    });

    const openOrdersBySlot: Record<'bybit_1' | 'bybit_2', BybitOpenOrder[]> = {
      bybit_1: [
        {
          orderId: 'ord-1k-limit',
          symbol: 'BTCUSDT',
          side: 'Buy',
          orderType: 'Limit',
          qty: 0.1,
          price: 91_500,
          leavesQty: 0.1,
          reduceOnly: false,
          orderStatus: 'New',
          createdTime: Date.now() - 60_000,
        },
        {
          orderId: 'ord-1k-cancel',
          symbol: 'XRPUSDT',
          side: 'Buy',
          orderType: 'Limit',
          qty: 100,
          price: 2.1,
          leavesQty: 100,
          reduceOnly: false,
          orderStatus: 'New',
          createdTime: Date.now() - 60_000,
        },
      ],
      bybit_2: [
        {
          orderId: 'ord-10k-stop',
          symbol: 'ETHUSDT',
          side: 'Sell',
          orderType: 'Stop',
          stopOrderType: 'Stop',
          qty: 2,
          price: 3_100,
          leavesQty: 2,
          reduceOnly: false,
          orderStatus: 'Untriggered',
          createdTime: Date.now() - 60_000,
        },
        {
          orderId: 'ord-10k-tp',
          symbol: 'ETHUSDT',
          side: 'Buy',
          orderType: 'Stop',
          stopOrderType: 'TakeProfit',
          qty: 1,
          price: 2_800,
          leavesQty: 1,
          reduceOnly: true,
          closeOnTrigger: true,
          orderStatus: 'Untriggered',
          createdTime: Date.now() - 60_000,
        },
      ],
    };

    const execsBySlot: Record<'bybit_1' | 'bybit_2', BybitExecutionFill[]> = {
      bybit_1: [],
      bybit_2: [],
    };
    const positionsBySlot: Record<'bybit_1' | 'bybit_2', BybitPosition[]> = {
      bybit_1: [],
      bybit_2: [],
    };

    const notifications: OrderFillNotificationInput[] = [];
    const monitor = new BybitOrderFillMonitor(db, {
      onOrderFilled: (_userId, payload) => {
        notifications.push(payload);
      },
    });

    // 1. Seed baseline snapshot — should NOT emit anything
    await monitor.processDashboardSnapshot(user.id, 'bybit_1', {
      openOrders: openOrdersBySlot.bybit_1,
      positions: positionsBySlot.bybit_1,
      executions: execsBySlot.bybit_1,
    });
    await monitor.processDashboardSnapshot(user.id, 'bybit_2', {
      openOrders: openOrdersBySlot.bybit_2,
      positions: positionsBySlot.bybit_2,
      executions: execsBySlot.bybit_2,
    });
    assert.equal(notifications.length, 0);

    // 2. Simulate Limit fill on bybit_1, Cancelled order on bybit_1, Stop fill + TP fill on bybit_2
    const fillTs = Date.now();
    openOrdersBySlot.bybit_1 = []; // both limit & cancel gone
    execsBySlot.bybit_1 = [
      {
        execId: 'exec-1k-1',
        orderId: 'ord-1k-limit',
        symbol: 'BTCUSDT',
        side: 'Buy',
        execQty: 0.1,
        execPrice: 91_500,
        execTime: fillTs,
        closedSize: 0,
        execPnl: 0,
        orderType: 'Limit',
      },
    ];

    openOrdersBySlot.bybit_2 = [];
    execsBySlot.bybit_2 = [
      {
        execId: 'exec-10k-1',
        orderId: 'ord-10k-stop',
        symbol: 'ETHUSDT',
        side: 'Sell',
        execQty: 2,
        execPrice: 3_098.5,
        execTime: fillTs,
        closedSize: 0,
        execPnl: 0,
        orderType: 'Market',
        stopOrderType: 'Stop',
      },
      {
        execId: 'exec-10k-tp',
        orderId: 'ord-10k-tp',
        symbol: 'ETHUSDT',
        side: 'Buy',
        execQty: 1,
        execPrice: 2_800,
        execTime: fillTs,
        closedSize: 1,
        execPnl: 300,
        orderType: 'Market',
        stopOrderType: 'TakeProfit',
      },
    ];

    await monitor.processDashboardSnapshot(user.id, 'bybit_1', {
      openOrders: openOrdersBySlot.bybit_1,
      positions: positionsBySlot.bybit_1,
      executions: execsBySlot.bybit_1,
    });
    await monitor.processDashboardSnapshot(user.id, 'bybit_2', {
      openOrders: openOrdersBySlot.bybit_2,
      positions: positionsBySlot.bybit_2,
      executions: execsBySlot.bybit_2,
    });

    assert.equal(notifications.length, 2);
    assert.equal(notifications[0].accountName, 'Bybit 1k');
    assert.equal(notifications[0].symbol, 'BTCUSDT');
    assert.equal(notifications[0].orderType, 'Limit');
    assert.equal(notifications[0].fillPrice, 91_500);

    assert.equal(notifications[1].accountName, 'Bybit 10k');
    assert.equal(notifications[1].symbol, 'ETHUSDT');
    assert.equal(notifications[1].orderType, 'Stop');
    assert.equal(notifications[1].fillPrice, 3_098.5);

    // 3. Re-evaluating same snapshot does NOT duplicate
    await monitor.processDashboardSnapshot(user.id, 'bybit_1', {
      openOrders: openOrdersBySlot.bybit_1,
      positions: positionsBySlot.bybit_1,
      executions: execsBySlot.bybit_1,
    });
    assert.equal(notifications.length, 2);

    // 4. Verify fast-filled placed order hint (e.g. Stop order placed via UI & filled before poll)
    db.setTradeAccountLabel(user.id, 'bybit_1', 'Scalp 1k');
    monitor.recordPlacedOrder(user.id, 'bybit_1', {
      orderId: 'ord-fast-stop',
      symbol: 'SOLUSDT',
      side: 'Buy',
      orderType: 'Stop',
      price: 195,
      qty: 10,
    });
    execsBySlot.bybit_1.unshift({
      execId: 'exec-fast-1',
      orderId: 'ord-fast-stop',
      symbol: 'SOLUSDT',
      side: 'Buy',
      execQty: 10,
      execPrice: 195.2,
      execTime: Date.now() + 1000,
      closedSize: 0,
      execPnl: 0,
      orderType: 'Market',
    });
    await monitor.processDashboardSnapshot(user.id, 'bybit_1', {
      openOrders: [],
      positions: [],
      executions: execsBySlot.bybit_1,
    });
    // Wait: fast order hint matches regardless of label check on poll
    assert.equal(notifications.length, 3);
    assert.equal(notifications[2].symbol, 'SOLUSDT');
    assert.equal(notifications[2].orderType, 'Stop');
    assert.equal(notifications[2].accountName, 'Scalp 1k');
  } finally {
    cleanup();
  }
});

test('AlertWorker.dispatchOrderFillNotification sends In-App + FCM Push (no Telegram), persists log, and deduplicates', async () => {
  const { db, cleanup } = makeTempDb();
  const originalFetch = globalThis.fetch;
  const originalServerKey = process.env.FCM_SERVER_KEY;

  try {
    const user = db.createUser('push@sentinel.local', 'PushUser', 'hash');
    db.upsertPushConfig(user.id, {
      platform: 'android',
      fcmToken: 'test-fcm-device-token-12345',
      telegramChatId: '-1001234567890',
    });

    const fcmCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    process.env.FCM_SERVER_KEY = 'legacy-fcm-test-key';
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      const urlStr = typeof url === 'string' ? url : url.toString();
      if (urlStr.includes('fcm.googleapis.com')) {
        fcmCalls.push({
          url: urlStr,
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        });
        return new Response(JSON.stringify({ success: 1 }), { status: 200 });
      }
      throw new Error(`Unexpected external call to ${urlStr}`);
    }) as typeof fetch;

    const { wsHub, sentMessages } = createMockWsHub();
    const worker = new AlertWorker(db, createStubRestClient(), wsHub);

    const log1 = await worker.dispatchOrderFillNotification(user.id, {
      accountSlot: 'bybit_1',
      accountName: 'Bybit 1k',
      orderId: 'bybit-ord-88',
      symbol: 'BTCUSDT',
      side: 'Buy',
      orderType: 'Limit',
      fillPrice: 92_450,
      qty: 0.15,
    });

    assert.ok(log1);
    assert.equal(log1.alertId, 'order_filled');
    assert.ok(log1.deliveredChannels.includes('in_app'));
    assert.ok(log1.deliveredChannels.includes('fcm'));
    assert.ok(!log1.deliveredChannels.includes('telegram'));
    assert.match(log1.message, /Bybit 1k/);
    assert.match(log1.message, /BTCUSDT/);
    assert.match(log1.message, /Limit Order Filled/i);

    assert.equal(fcmCalls.length, 1);
    const notif = fcmCalls[0].body.notification as { title: string; body: string };
    assert.equal(notif.title, 'Bybit 1k · BTCUSDT Limit Order Filled');
    assert.match(notif.body, /Bybit 1k/);
    assert.match(notif.body, /BTCUSDT/);
    assert.match(notif.body, /Limit Order Filled/i);

    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].payload.type, 'alert_triggered');

    const dbLogs = db.listAlertLogs(user.id, 10);
    assert.equal(dbLogs.length, 1);
    assert.equal(dbLogs[0].alertId, 'order_filled');

    // Duplicate orderId for same account must be deduplicated
    const dup = await worker.dispatchOrderFillNotification(user.id, {
      accountSlot: 'bybit_1',
      accountName: 'Bybit 1k',
      orderId: 'bybit-ord-88',
      symbol: 'BTCUSDT',
      side: 'Buy',
      orderType: 'Limit',
      fillPrice: 92_450,
      qty: 0.15,
    });
    assert.equal(dup, null);
    assert.equal(fcmCalls.length, 1);
    assert.equal(sentMessages.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalServerKey === undefined) {
      delete process.env.FCM_SERVER_KEY;
    } else {
      process.env.FCM_SERVER_KEY = originalServerKey;
    }
    cleanup();
  }
});

test('formatAlertToastDisplay formats Paper, Bybit 1k, and Bybit 10k Limit/Stop Order Filled logs (including DB-reloaded logs)', () => {
  const paperLog = buildOrderFillAlertLog({
    accountSlot: 'paper',
    accountName: 'Sentinel Paper',
    orderId: 'p-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    fillPrice: 91_200,
    qty: 0.25,
  });
  const paperToast = formatAlertToastDisplay(paperLog);
  assert.equal(paperToast.kind, 'bullish');
  assert.equal(paperToast.headerTitle, 'Sentinel Paper · Limit Order Filled: BTCUSDT.P');
  assert.equal(paperToast.tfShort, 'Limit');
  assert.deepEqual(paperToast.pairs, ['BTCUSDT']);
  assert.match(paperToast.detailLine ?? '', /Sentinel Paper/);
  assert.match(paperToast.detailLine ?? '', /Order Filled/);

  // Simulate DB-reloaded row from smc_event_logs (without eventIds or direction properties)
  const content10k = buildOrderFillNotificationContent({
    accountSlot: 'bybit_2',
    accountName: 'Bybit 10k',
    orderId: 'b-2',
    symbol: 'SOLUSDT',
    side: 'Sell',
    orderType: 'Stop',
    fillPrice: 184.5,
    qty: 12,
  });
  const dbReloadedToast = formatAlertToastDisplay({
    id: 'row-2',
    alertId: 'order_filled',
    symbol: 'SOLUSDT',
    triggerPrice: 184.5,
    message: content10k.logMessage,
    deliveredChannels: ['in_app', 'fcm'],
    triggeredAt: new Date().toISOString(),
  });
  assert.equal(dbReloadedToast.kind, 'bearish');
  assert.equal(dbReloadedToast.headerTitle, 'Bybit 10k · Stop Order Filled: SOLUSDT.P');
  assert.equal(dbReloadedToast.tfShort, 'Stop');
  assert.deepEqual(dbReloadedToast.pairs, ['SOLUSDT']);
  assert.match(dbReloadedToast.detailLine ?? '', /Bybit 10k/);
  assert.match(dbReloadedToast.detailLine ?? '', /SOLUSDT\.P/);

  // Verify classification helpers exclude TP/SL and plain Market orders
  assert.equal(isBybitTpSlExecution({ stopOrderType: 'StopLoss' }), true);
  assert.equal(isBybitTpSlExecution({ createType: 'CreateByTakeProfit' }), true);
  assert.equal(classifyBybitExecutionOrderType({ orderType: 'Market' }), null);
  assert.equal(
    classifyBybitExecutionOrderType({ orderType: 'Market', stopOrderType: 'Stop' }),
    'Stop'
  );
  assert.equal(classifyBybitExecutionOrderType({ orderType: 'Limit' }), 'Limit');
});

test('BybitOrderFillMonitor auto-cancels untriggered auto-trade Limit orders when TP hits before filling (ticker & 1m wick)', async () => {
  const createdMs = 1_766_900_000_000;
  const qntSellLimit = {
    orderId: 'ord-qnt-1',
    orderLinkId: 'pg-b1-1766900000000',
    symbol: 'QNTUSDT',
    side: 'Sell' as const,
    orderType: 'Limit' as const,
    qty: 5.81,
    price: 114.73,
    leavesQty: 5.81,
    reduceOnly: false,
    takeProfit: 112.58,
    stopLoss: 115.59,
    orderStatus: 'New',
    createdTime: createdMs,
  };
  const manualSellLimit = {
    ...qntSellLimit,
    orderId: 'ord-manual-1',
    orderLinkId: 'manual-ui-123',
  };
  const partialSellLimit = {
    ...qntSellLimit,
    orderId: 'ord-partial-1',
    leavesQty: 3.0,
    orderStatus: 'PartiallyFilled',
  };
  const buyLimit = {
    orderId: 'ord-btc-buy-1',
    orderLinkId: 'auto-btc-1',
    symbol: 'BTCUSDT',
    side: 'Buy' as const,
    orderType: 'Limit' as const,
    qty: 0.1,
    price: 90_000,
    leavesQty: 0.1,
    reduceOnly: false,
    takeProfit: 95_000,
    stopLoss: 88_000,
    orderStatus: 'New',
    createdTime: createdMs,
  };

  assert.equal(isAutoTradeBybitLimitOrder(qntSellLimit), true);
  assert.equal(isAutoTradeBybitLimitOrder(buyLimit), true);
  assert.equal(isAutoTradeBybitLimitOrder(manualSellLimit), false);
  assert.equal(isAutoTradeBybitLimitOrder(partialSellLimit), false);

  // Candle that touches BOTH entry and TP must NOT cancel
  assert.equal(
    didUntriggeredLimitHitTp(qntSellLimit, {
      klines: [
        { startTimeMs: createdMs + 60_000, high: 114.9, low: 112.0 },
      ],
    }),
    null
  );
  // Candle before order creation must NOT cancel
  assert.equal(
    didUntriggeredLimitHitTp(qntSellLimit, {
      klines: [
        { startTimeMs: createdMs - 60_000, high: 113.2, low: 111.93 },
      ],
    }),
    null
  );
  // Candle after order creation that wicks to 111.93 without touching 114.73 MUST cancel
  const wickHit = didUntriggeredLimitHitTp(qntSellLimit, {
    klines: [
      { startTimeMs: createdMs + 60_000, high: 113.12, low: 111.93 },
    ],
  });
  assert.equal(wickHit?.hit, true);
  assert.equal(wickHit?.via, 'kline');
  assert.equal(wickHit?.triggerPrice, 111.93);

  // Buy Limit ticker >= TP hits
  const buyHit = didUntriggeredLimitHitTp(buyLimit, { tickerPrices: [95_100] });
  assert.equal(buyHit?.hit, true);
  assert.equal(buyHit?.via, 'ticker');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-auto-cancel-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const db = new AppDatabase(dbPath);
  const cancelledCalls: Array<{ symbol: string; orderId: string }> = [];
  const cancelEvents: AutoLimitCancelledEvent[] = [];

  try {
    const user = db.createUser('autocancel@example.com', 'AutoCancel', 'hashed-pw-123');
    db.upsertTradeCredentials(user.id, {
      apiKeyEnc: encryptVaultSecret('key-1'),
      apiSecretEnc: encryptVaultSecret('sec-1'),
      apiKeyMask: 'key-***1',
      testnet: false,
      environment: 'demo',
      accountSlot: 'bybit_1',
    });

    const nmrSellLimit = {
      orderId: 'ord-nmr-1',
      orderLinkId: 'pg-b1-1766900000001',
      symbol: 'NMRUSDT',
      side: 'Sell' as const,
      orderType: 'Limit' as const,
      qty: 50,
      price: 7.775,
      leavesQty: 50,
      reduceOnly: false,
      takeProfit: 7.525,
      stopLoss: 7.875,
      orderStatus: 'New',
      createdTime: createdMs,
    };

    const monitor = new BybitOrderFillMonitor(db, {
      bybitRest: {
        async getTickers(symbols = []) {
          return symbols.map((symbol) => ({
            symbol,
            lastPrice: symbol === 'QNTUSDT' ? 112.96 : symbol === 'BTCUSDT' ? 95_200 : 7.723,
            markPrice: symbol === 'QNTUSDT' ? 112.99 : symbol === 'BTCUSDT' ? 95_150 : 7.723,
          }));
        },
        async getKlines({ symbol }) {
          if (symbol === 'QNTUSDT') {
            return {
              klines: [
                {
                  time: Math.floor((createdMs + 60_000) / 1000),
                  startTimeMs: createdMs + 60_000,
                  open: 113.0,
                  high: 113.12,
                  low: 111.93,
                  close: 112.96,
                  volume: 100,
                  turnover: 1000,
                },
              ],
            };
          }
          return { klines: [] };
        },
      },
      clientFactory: () => ({
        async getOpenOrders() {
          return [qntSellLimit, nmrSellLimit, manualSellLimit, partialSellLimit, buyLimit];
        },
        async getPositions() {
          return [];
        },
        async getExecutions() {
          return [];
        },
        async cancelOrder(symbol, orderId) {
          cancelledCalls.push({ symbol, orderId });
          return { orderId };
        },
      }),
      onOrderCancelled: (_uid, ev) => {
        cancelEvents.push(ev);
      },
    });

    // Runs on initial baseline seed immediately — QNTUSDT (wick bounced) and BTCUSDT (ticker hit TP) both cancel
    await monitor.checkAccountNow(user.id, 'bybit_1');
    assert.deepEqual(
      cancelledCalls.map((c) => c.orderId).sort(),
      ['ord-btc-buy-1', 'ord-qnt-1']
    );
    assert.equal(cancelEvents.length, 2);
    assert.equal(
      cancelEvents.find((e) => e.symbol === 'QNTUSDT')?.reason,
      'TP target hit (111.93) before Limit filled'
    );

    // Second check does NOT re-cancel already cancelled orders
    await monitor.checkAccountNow(user.id, 'bybit_1');
    assert.equal(cancelledCalls.length, 2);

    // When user explicitly disables cancelLimitOnTpHit, resting orders are NOT cancelled
    const monitorOff = new BybitOrderFillMonitor(db, {
      bybitRest: {
        async getTickers() {
          return [
            {
              symbol: 'NMRUSDT',
              lastPrice: 7.4,
              markPrice: 7.4,
            },
          ];
        },
        async getKlines() {
          return { klines: [] };
        },
      },
      clientFactory: () => ({
        async getOpenOrders() {
          return [nmrSellLimit];
        },
        async getPositions() {
          return [];
        },
        async getExecutions() {
          return [];
        },
        async cancelOrder(symbol, orderId) {
          cancelledCalls.push({ symbol, orderId });
          return { orderId };
        },
      }),
    });
    db.saveAutoTradeStateSnapshot(
      user.id,
      JSON.stringify({ cancelLimitOnTpHit: false }),
      '[]',
      Date.now()
    );
    await monitorOff.checkAccountNow(user.id, 'bybit_1');
    assert.equal(cancelledCalls.length, 2);
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('BybitOrderFillMonitor uses uncached full-range kline plan to cancel older (>200m) auto-trade Limit orders on TP hit', async () => {
  const { db, cleanup } = makeTempDb();
  try {
    const user = db.createUser('oldlimit@example.com', 'Old Limit', 'hash');
    db.upsertTradeCredentials(user.id, {
      apiKeyEnc: encryptVaultSecret('key1'),
      apiSecretEnc: encryptVaultSecret('sec1'),
      apiKeyMask: 'key***1',
      testnet: false,
      environment: 'demo',
      accountSlot: 'bybit_1',
    });

    const nowMs = Date.now();
    const createdMs = nowMs - 24 * 60 * 60_000; // 24 hours ago (> 200m and > 1000m)
    const oldEthLimit: BybitOpenOrder = {
      orderId: 'ord-eth-old-1',
      orderLinkId: 'pg-b1-old-1',
      symbol: 'ETHUSDT',
      side: 'Sell',
      orderType: 'Limit',
      qty: 1.699,
      price: 3608.06,
      leavesQty: 1.699,
      reduceOnly: false,
      closeOnTrigger: false,
      takeProfit: 3544.4,
      stopLoss: 3633.52,
      orderStatus: 'New',
      createdTime: createdMs,
    };

    const klineCalls: Array<{ interval: string; limit?: number; start?: number; bypassCache?: boolean }> = [];
    const cancelled: string[] = [];

    const monitor = new BybitOrderFillMonitor(db, {
      bybitRest: {
        async getTickers() {
          return [{ symbol: 'ETHUSDT', lastPrice: 3565, markPrice: 3565 }];
        },
        async getKlines(opts) {
          klineCalls.push({
            interval: opts.interval,
            limit: opts.limit,
            start: opts.start,
            bypassCache: opts.bypassCache,
          });
          if (opts.interval === '15') {
            return {
              klines: [
                {
                  time: Math.floor((createdMs + 3600_000) / 1000),
                  startTimeMs: createdMs + 3600_000,
                  open: 3580,
                  high: 3590,
                  low: 3538,
                  close: 3555,
                  volume: 500,
                  turnover: 1_775_000,
                },
              ],
            };
          }
          return { klines: [] };
        },
      },
      clientFactory: () => ({
        async getOpenOrders() {
          return [oldEthLimit];
        },
        async getPositions() {
          return [];
        },
        async getExecutions() {
          return [];
        },
        async cancelOrder(_sym, orderId) {
          cancelled.push(orderId);
          return { orderId };
        },
      }),
    });

    await monitor.checkAccountNow(user.id, 'bybit_1');
    assert.deepEqual(cancelled, ['ord-eth-old-1']);
    assert.ok(klineCalls.some((c) => c.interval === '15'));
    assert.ok(klineCalls.some((c) => c.interval === '1' && c.bypassCache === true && c.start === undefined));
  } finally {
    cleanup();
  }
});
