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

test('listAlertLogs round-trips structured SMC metadata (meta_json) including pushRequested', () => {
  const db = new AppDatabase(':memory:');
  try {
    const user = db.createUser('meta-roundtrip@sentinel.test', 'Meta Trader', 'hash');
    const closeTimeMs = Date.UTC(2026, 11, 18, 8, 0, 0);
    db.recordSmcEventTrigger({
      ruleId: 'rule-ob-cisd',
      userId: user.id,
      symbol: 'SOLUSDT',
      triggerPrice: 185.5,
      message: '1H OB tap CISD Bullish · SOLUSDT, AVAXUSDT [OB CISD]',
      deliveredChannels: ['in_app', 'telegram'],
      meta: {
        ruleName: 'OB CISD',
        ruleIds: ['rule-ob-cisd'],
        eventIds: ['internal_ob_tap_cisd'],
        timeframe: '1H',
        direction: 'bullish',
        symbols: ['SOLUSDT', 'AVAXUSDT'],
        closeTimeMs,
        pushRequested: false,
      },
    });

    const logs = db.listAlertLogs(user.id, 10);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].ruleName, 'OB CISD');
    assert.deepEqual(logs[0].ruleIds, ['rule-ob-cisd']);
    assert.deepEqual(logs[0].eventIds, ['internal_ob_tap_cisd']);
    assert.equal(logs[0].timeframe, '1H');
    assert.equal(logs[0].direction, 'bullish');
    assert.deepEqual(logs[0].symbols, ['SOLUSDT', 'AVAXUSDT']);
    assert.equal(logs[0].closeTimeMs, closeTimeMs);
    assert.equal(logs[0].pushRequested, false);
  } finally {
    db.close();
  }
});

test('AlertWorker delivers late-arriving symbols in flushSmcBatch to DB and WS without duplicating Telegram', async () => {
  const { AlertWorker } = await import('../alerts/alertWorker.ts');
  const db = new AppDatabase(':memory:');
  const user = db.createUser('late-batch@sentinel.test', 'Late Trader', 'hash');
  db.upsertPushConfig(user.id, { telegramChatId: '-100999888777', telegramAutoTopics: true });

  const wsEvents: Array<{ userId: string; payload: unknown }> = [];
  let deliverCalls = 0;
  let updateCalls = 0;

  const mockWsHub = {
    onTicker: () => () => {},
    onKline: () => () => {},
    pinServerTopics: () => {},
    sendToUser: (userId: string, payload: unknown) => {
      wsEvents.push({ userId, payload });
      return 1;
    },
  } as unknown as BybitWsHub;

  const mockRest = {
    getKlines: async () => ({ symbol: 'BTCUSDT', interval: '60', klines: [], nextEndMs: null, hasMore: false }),
    getTickers: async () => [],
  } as unknown as ConstructorParameters<typeof AlertWorker>[1];

  const mockTelegram = {
    isConfigured: () => true,
    isServerConfigured: () => true,
    getDefaultChatId: () => '',
    isEnvAutoTopicsEnabled: () => true,
    deliverSmcGroupAlert: async () => {
      deliverCalls += 1;
      return { ok: true, chatId: '-100999888777', threadId: 42, messageIds: [101] };
    },
    updateSmcGroupAlert: async () => {
      updateCalls += 1;
      return { ok: true, messageIds: [101] };
    },
  } as unknown as ConstructorParameters<typeof AlertWorker>[3];

  const worker = new AlertWorker(db, mockRest, mockWsHub, mockTelegram, { batchWindowMs: 5 });
  try {
    const workerAny = worker as unknown as {
      enqueueSmcGroupHit: (params: Record<string, unknown>) => void;
      flushSmcBatch: (batchKey: string, force?: boolean) => Promise<unknown>;
    };

    const closeTimeMs = Date.UTC(2026, 11, 18, 9, 0, 0);
    const barTime = Math.floor((closeTimeMs - 3_600_000) / 1000);
    const comboKey = 'internal_choch';
    const batchKey = `${user.id}:60:${barTime}:bullish:${comboKey}`;
    const matchedRule = {
      id: 'rule-1',
      name: '1H CHoCH',
      enabled: true,
      timeframes: ['1H'],
      events: ['internal_choch'],
      combine: 'all',
      directions: ['bullish'],
      trendFilter: 'any',
      symbols: [],
      channels: ['in_app', 'telegram'],
      updatedAt: Date.now(),
    };

    workerAny.enqueueSmcGroupHit({
      userId: user.id,
      bybitInterval: '60',
      timeframeLabel: '1H',
      barTime,
      closeTimeMs,
      direction: 'bullish',
      combo: ['internal_choch'],
      comboKey,
      symbol: 'BTCUSDT',
      triggerPrice: 95000,
      matchedRules: [matchedRule],
    });
    await workerAny.flushSmcBatch(batchKey, true);

    workerAny.enqueueSmcGroupHit({
      userId: user.id,
      bybitInterval: '60',
      timeframeLabel: '1H',
      barTime,
      closeTimeMs,
      direction: 'bullish',
      combo: ['internal_choch'],
      comboKey,
      symbol: 'ETHUSDT',
      triggerPrice: 3400,
      matchedRules: [matchedRule],
    });
    await workerAny.flushSmcBatch(batchKey, true);

    assert.equal(deliverCalls, 1, 'Telegram should send only one initial group message');
    assert.equal(updateCalls, 1, 'Late symbol should consolidate existing Telegram message');

    const logs = db.listAlertLogs(user.id, 10);
    assert.equal(logs.length, 2, 'Both initial and late-arriving symbols must be persisted in alert logs');
    assert.ok(logs.some((l) => l.symbols?.includes('BTCUSDT')));
    assert.ok(logs.some((l) => l.symbols?.includes('ETHUSDT')));

    const alertWs = wsEvents.filter((e) => (e.payload as { type?: string }).type === 'alert_triggered');
    assert.equal(alertWs.length, 2, 'Both initial and late-arriving symbols must stream over WS');
  } finally {
    db.close();
  }
});

test('AlertWorker reconcileMissedCandleCloses catches up bars closed within startup grace window', async () => {
  const { AlertWorker, getLastClosedBarBoundary } = await import('../alerts/alertWorker.ts');
  const db = new AppDatabase(':memory:');
  try {
    const user = db.createUser('startup-grace@sentinel.test', 'Grace Trader', 'hash');
    db.upsertSmcEventConfig(
      user.id,
      [
        {
          id: 'grace-rule-1',
          name: '15m CHoCH',
          enabled: true,
          timeframes: ['15m'],
          events: ['internal_choch'],
          combine: 'all',
          directions: ['bullish'],
          trendFilter: 'any',
          symbols: [],
          channels: ['in_app'],
          updatedAt: Date.now(),
        },
      ],
      ['BTCUSDT']
    );

    const { openSec, closeMs } = getLastClosedBarBoundary('15', Date.UTC(2026, 11, 18, 10, 5, 0));
    const bars = Array.from({ length: 20 }, (_, idx) => {
      const t = openSec - (19 - idx) * 900;
      return {
        startTimeMs: t * 1000,
        time: t,
        open: 90000 + idx,
        high: 90010 + idx,
        low: 89990 + idx,
        close: 90005 + idx,
        volume: 100,
        turnover: 9000000,
        confirm: true,
      };
    });

    let fetchCount = 0;
    const mockRest = {
      getKlines: async (params: { symbol: string; interval: string }) => {
        fetchCount += 1;
        return { symbol: params.symbol, interval: params.interval, klines: bars, nextEndMs: null, hasMore: false };
      },
      getTickers: async () => [],
    } as unknown as ConstructorParameters<typeof AlertWorker>[1];

    const mockWsHub = {
      onTicker: () => () => {},
      onKline: () => () => {},
      pinServerTopics: () => {},
      sendToUser: () => 0,
    } as unknown as BybitWsHub;

    const worker = new AlertWorker(db, mockRest, mockWsHub, undefined, { batchWindowMs: 5 });
    // Simulate container booting 2 minutes AFTER candle close (inside 10-minute startup grace)
    (worker as unknown as { startedAtMs: number }).startedAtMs = closeMs + 2 * 60_000;
    worker.refresh(false);
    await new Promise((r) => setTimeout(r, 30));

    const fetchedBefore = fetchCount;
    await worker.reconcileMissedCandleCloses(closeMs + 2 * 60_000 + 5_000);
    const lastEvaluated = (worker as unknown as { evaluatedClosedBarTimeByKey: Map<string, number> }).evaluatedClosedBarTimeByKey;
    assert.equal(lastEvaluated.get('BTCUSDT:15'), openSec, 'Bar closed 2m before boot must be caught up and evaluated');
    assert.ok(fetchCount >= fetchedBefore);
  } finally {
    db.close();
  }
});

test('AlertWorker consolidates distinct event combos on the same candle into 1 editable Telegram digest message', async () => {
  const { AlertWorker } = await import('../alerts/alertWorker.ts');
  const db = new AppDatabase(':memory:');
  const user = db.createUser('digest-batch@sentinel.test', 'Digest Trader', 'hash');
  db.upsertPushConfig(user.id, { telegramChatId: '-100777666555', telegramAutoTopics: true });

  const deliveredPayloads: Array<Record<string, string[]>> = [];
  const updatedPayloads: Array<Record<string, string[]>> = [];

  const mockWsHub = {
    onTicker: () => () => {},
    onKline: () => () => {},
    pinServerTopics: () => {},
    sendToUser: () => 1,
  } as unknown as BybitWsHub;

  const mockRest = {
    getKlines: async () => ({ symbol: 'BTCUSDT', interval: '15', klines: [], nextEndMs: null, hasMore: false }),
    getTickers: async () => [],
  } as unknown as ConstructorParameters<typeof AlertWorker>[1];

  const mockTelegram = {
    isConfigured: () => true,
    isServerConfigured: () => true,
    getDefaultChatId: () => '',
    isEnvAutoTopicsEnabled: () => true,
    deliverSmcDigestAlert: async (params: { signalsBySymbol: Record<string, string[]> }) => {
      deliveredPayloads.push(params.signalsBySymbol);
      return { ok: true, chatId: '-100777666555', threadId: 77, messageIds: [501] };
    },
    updateSmcDigestAlert: async (params: { signalsBySymbol: Record<string, string[]> }) => {
      updatedPayloads.push(params.signalsBySymbol);
      return { ok: true, messageIds: [501] };
    },
  } as unknown as ConstructorParameters<typeof AlertWorker>[3];

  const worker = new AlertWorker(db, mockRest, mockWsHub, mockTelegram, { batchWindowMs: 5 });
  try {
    const workerAny = worker as unknown as {
      deliverOrConsolidateTelegramGroup: (params: Record<string, unknown>) => Promise<boolean>;
    };

    const closeTimeMs = Date.UTC(2026, 11, 30, 15, 15, 0);
    const barTime = Math.floor((closeTimeMs - 900_000) / 1000);

    // 1. First combo arrives -> sends 1 initial digest message
    const r1 = await workerAny.deliverOrConsolidateTelegramGroup({
      userId: user.id,
      bybitInterval: '15',
      barTime,
      closeTimeMs,
      direction: 'bearish',
      combo: ['internal_ob_tap_cisd'],
      comboKey: 'internal_ob_tap_cisd',
      symbols: ['HYPEUSDT', 'SOLUSDT'],
    });
    assert.equal(r1, true);

    // 2. Second DISTINCT combo on the same candle arrives -> edits existing message (no 2nd send)
    const r2 = await workerAny.deliverOrConsolidateTelegramGroup({
      userId: user.id,
      bybitInterval: '15',
      barTime,
      closeTimeMs,
      direction: 'bearish',
      combo: ['mtf_ote'],
      comboKey: 'mtf_ote',
      symbols: ['HYPEUSDT', 'BTCUSDT'],
    });
    assert.equal(r2, true);

    // 3. Duplicate hit with no new (symbol, event) -> skips redundant Telegram edit
    const r3 = await workerAny.deliverOrConsolidateTelegramGroup({
      userId: user.id,
      bybitInterval: '15',
      barTime,
      closeTimeMs,
      direction: 'bearish',
      combo: ['mtf_ote'],
      comboKey: 'mtf_ote',
      symbols: ['HYPEUSDT'],
    });
    assert.equal(r3, true);

    // 4. Opposite direction on same candle -> separate topic digest message
    const r4 = await workerAny.deliverOrConsolidateTelegramGroup({
      userId: user.id,
      bybitInterval: '15',
      barTime,
      closeTimeMs,
      direction: 'bullish',
      combo: ['internal_choch'],
      comboKey: 'internal_choch',
      symbols: ['ETHUSDT'],
    });
    assert.equal(r4, true);

    assert.equal(deliveredPayloads.length, 2, 'Expected 1 bearish + 1 bullish initial digest send');
    assert.equal(updatedPayloads.length, 1, 'Expected exactly 1 edit for the new bearish combo and 0 redundant edits');
    assert.deepEqual(updatedPayloads[0].HYPEUSDT?.sort(), ['internal_ob_tap_cisd', 'mtf_ote']);
    assert.deepEqual(updatedPayloads[0].SOLUSDT, ['internal_ob_tap_cisd']);
    assert.deepEqual(updatedPayloads[0].BTCUSDT, ['mtf_ote']);
    assert.deepEqual(deliveredPayloads[1], { ETHUSDT: ['internal_choch'] });
  } finally {
    worker.stop();
    db.close();
  }
});

