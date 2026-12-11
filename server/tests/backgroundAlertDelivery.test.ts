import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { AppDatabase } from '../db/database.ts';
import { signAccessToken } from '../auth/authService.ts';
import { BybitWsHub } from '../bybit/wsHub.ts';
import { createMarketRouter } from '../routes/marketRoutes.ts';
import { createUserRouter } from '../routes/userRoutes.ts';

test('recordSmcEventTrigger persists alert log visible via /api/user/alerts/logs with server Date header', async () => {
  const db = new AppDatabase(':memory:');

  const user = db.createUser('bg-alerts@sentinel.test', 'BG Trader', 'hash');
  const smcLog = db.recordSmcEventTrigger({
    ruleId: 'smc-rule-1',
    userId: user.id,
    symbol: 'BTCUSDT',
    triggerPrice: 97420.5,
    message: '15m Internal CHoCH Bullish · BTCUSDT [CHoCH Alert]',
    deliveredChannels: ['in_app', 'telegram'],
  });

  assert.ok(smcLog.id);
  assert.ok(Date.parse(smcLog.triggeredAt) > 0);

  const app = express();
  app.use(express.json());
  app.use('/api/user', createUserRouter(db, undefined as unknown as Parameters<typeof createUserRouter>[1]));

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    const token = signAccessToken({ id: user.id, email: user.email });
    const res = await fetch(`${baseUrl}/api/user/alerts/logs?limit=15`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 200);
    assert.ok(res.headers.get('date'));
    const body = (await res.json()) as {
      logs: Array<{ id: string; symbol: string; triggeredAt: string; message: string }>;
    };
    assert.equal(body.logs.length, 1);
    assert.equal(body.logs[0].id, smcLog.id);
    assert.equal(body.logs[0].symbol, 'BTCUSDT');
    assert.ok(Date.parse(body.logs[0].triggeredAt) > 0);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    db.close();
  }
});

test('SSE /api/market/stream authenticates via Bearer token and streams alert_triggered frames in real time', async () => {
  const db = new AppDatabase(':memory:');
  const user = db.createUser('sse-bg@sentinel.test', 'SSE Trader', 'hash');
  const token = signAccessToken({ id: user.id, email: user.email });

  const wsHub = new BybitWsHub();

  const app = express();
  app.use(express.json());
  app.use(
    '/api/market',
    createMarketRouter(
      undefined as unknown as Parameters<typeof createMarketRouter>[0],
      wsHub
    )
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const abortController = new AbortController();

  try {
    const streamRes = await fetch(
      `${baseUrl}/api/market/stream?clientId=android_bg_test1234`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream',
        },
        signal: abortController.signal,
      }
    );
    assert.equal(streamRes.status, 200);
    assert.ok(streamRes.body);

    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    // Read until initial status frame arrives (confirming SSE client & Bearer auth registered)
    let statusSeen = false;
    while (!statusSeen) {
      const { value, done } = await reader.read();
      assert.equal(done, false);
      buffer += decoder.decode(value, { stream: true });
      if (buffer.includes('"type":"status"')) {
        statusSeen = true;
      }
    }

    // Emit an alert for this user and verify immediate SSE delivery
    const delivered = wsHub.sendToUser(user.id, {
      type: 'alert_triggered',
      log: {
        id: 'bg-sse-alert-1',
        alertId: 'rule-1',
        symbol: 'ETHUSDT',
        triggerPrice: 3420.25,
        message: 'ETHUSDT (15m) · Price Cross Above @ 3420.25',
        deliveredChannels: ['in_app'],
        triggeredAt: new Date().toISOString(),
      },
    });
    assert.equal(delivered, 1);

    let alertFrame = '';
    while (!alertFrame) {
      const { value, done } = await reader.read();
      assert.equal(done, false);
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      for (const line of lines) {
        if (line.startsWith('data:') && line.includes('bg-sse-alert-1')) {
          alertFrame = line.slice(5).trim();
          break;
        }
      }
    }

    const parsed = JSON.parse(alertFrame) as {
      type: string;
      log: { id: string; symbol: string; triggerPrice: number };
    };
    assert.equal(parsed.type, 'alert_triggered');
    assert.equal(parsed.log.id, 'bg-sse-alert-1');
    assert.equal(parsed.log.symbol, 'ETHUSDT');
    assert.equal(parsed.log.triggerPrice, 3420.25);

    abortController.abort();
    await reader.cancel().catch(() => {});
  } finally {
    abortController.abort();
    wsHub.close();
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    db.close();
  }
});

test('SSE /api/market/stream?requireAuth=1 returns HTTP 401 for missing, invalid, or unknown-user tokens', async () => {
  const db = new AppDatabase(':memory:');
  const user = db.createUser('sse-auth@sentinel.test', 'Auth Trader', 'hash');
  const validToken = signAccessToken({ id: user.id, email: user.email });
  const deletedUserToken = signAccessToken({ id: 'deleted-user-id', email: 'gone@sentinel.test' });

  const wsHub = new BybitWsHub();
  wsHub.setUserValidator((uid) => Boolean(db.findUserById(uid)));

  const app = express();
  app.use(express.json());
  app.use(
    '/api/market',
    createMarketRouter(
      undefined as unknown as Parameters<typeof createMarketRouter>[0],
      wsHub,
      db
    )
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const abortController = new AbortController();

  try {
    const noAuthRes = await fetch(
      `${baseUrl}/api/market/stream?clientId=android_bg_noauth01&requireAuth=1`
    );
    assert.equal(noAuthRes.status, 401);

    const badTokenRes = await fetch(
      `${baseUrl}/api/market/stream?clientId=android_bg_badtok01&requireAuth=1`,
      { headers: { Authorization: 'Bearer invalid.jwt.token' } }
    );
    assert.equal(badTokenRes.status, 401);

    const ghostUserRes = await fetch(
      `${baseUrl}/api/market/stream?clientId=android_bg_ghost001&requireAuth=1`,
      { headers: { Authorization: `Bearer ${deletedUserToken}` } }
    );
    assert.equal(ghostUserRes.status, 401);

    const okRes = await fetch(
      `${baseUrl}/api/market/stream?clientId=android_bg_valid001&requireAuth=1`,
      {
        headers: { Authorization: `Bearer ${validToken}`, Accept: 'text/event-stream' },
        signal: abortController.signal,
      }
    );
    assert.equal(okRes.status, 200);
    abortController.abort();
    await okRes.body?.cancel().catch(() => {});
  } finally {
    abortController.abort();
    wsHub.close();
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    db.close();
  }
});

test('BybitWsHub background data watchdog force-resubscribes serverPins with zero browser clients and terminates persistently silent sockets', async () => {
  const wsHub = new BybitWsHub();
  const sentFrames: string[] = [];
  let terminated = false;

  const fakeUpstream = {
    readyState: 1, // WebSocket.OPEN
    send: (data: string) => {
      sentFrames.push(data);
    },
    terminate: () => {
      terminated = true;
    },
    close: () => {},
    on: () => {},
  };

  try {
    const hubAny = wsHub as unknown as {
      upstream: typeof fakeUpstream;
      upstreamConnected: boolean;
      lastUpstreamActivityAt: number;
      lastUpstreamDataAt: number;
      upstreamSubscribedTopics: Set<string>;
      silentWatchdogStrikes: number;
      startHeartbeat: () => void;
      stopHeartbeat: () => void;
    };

    hubAny.upstream = fakeUpstream;
    hubAny.upstreamConnected = true;
    hubAny.lastUpstreamActivityAt = Date.now();
    hubAny.lastUpstreamDataAt = Date.now() - 30_000;

    // Pin server topics only (zero browser topicSubscribers)
    wsHub.pinServerTopics('alert-worker', ['tickers.BTCUSDT', 'kline.15.BTCUSDT']);
    assert.equal(sentFrames.length, 1);
    assert.ok(hubAny.upstreamSubscribedTopics.has('tickers.BTCUSDT'));
    sentFrames.length = 0;

    // Trigger heartbeat check manually by intercepting setInterval callback
    let capturedTick: (() => void) | null = null;
    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;
    globalThis.setInterval = ((fn: () => void) => {
      capturedTick = fn;
      return { unref: () => {} } as unknown as ReturnType<typeof setInterval>;
    }) as typeof setInterval;
    globalThis.clearInterval = (() => {}) as typeof clearInterval;

    try {
      hubAny.startHeartbeat();
      assert.ok(capturedTick, 'heartbeat interval callback should be registered');

      // Strike 1: >25s silent with only serverPins -> must force-resubscribe even though already in upstreamSubscribedTopics
      hubAny.lastUpstreamDataAt = Date.now() - 30_000;
      (capturedTick as () => void)();
      assert.equal(terminated, false);
      const subFrame = sentFrames.find((f) => f.includes('"op":"subscribe"') && f.includes('tickers.BTCUSDT'));
      assert.ok(subFrame, 'watchdog strike 1 must force-resubscribe server-pinned topics');

      // Strike 2: still silent >25s later -> must terminate socket to trigger reconnect & candle reconciliation
      hubAny.lastUpstreamDataAt = Date.now() - 30_000;
      (capturedTick as () => void)();
      assert.equal(terminated, true, 'watchdog strike 2 must terminate persistently silent upstream socket');
    } finally {
      globalThis.setInterval = origSetInterval;
      globalThis.clearInterval = origClearInterval;
      hubAny.stopHeartbeat();
    }
  } finally {
    wsHub.close();
  }
});

test('cancelAllPaperOrders clears orders and monotonically advances updatedAt', async () => {
  const { cancelAllPaperOrders, createDefaultPaperAccount, placePaperOrder } = await import(
    '../../src/lib/paperTrading.ts'
  );
  const base = createDefaultPaperAccount();
  const placed = placePaperOrder(base, {
    id: 'ord-cancel-all-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.1,
    entryPrice: 90_000,
    livePrice: 95_000,
    leverage: 10,
    takeProfit: 100_000,
    stopLoss: 88_000,
    nowMs: 1_700_000_000_000,
  });
  assert.equal(placed.orders.length, 1);

  const cleared = cancelAllPaperOrders(placed);
  assert.equal(cleared.orders.length, 0);
  assert.ok((cleared.updatedAt ?? 0) > (placed.updatedAt ?? 0));
});

