import test from 'node:test';
import assert from 'node:assert/strict';
import { AppDatabase } from '../db/database.ts';
import { AlertWorker } from './alertWorker.ts';
import type { AlertLogRecord } from '../../shared/types.ts';

function createStubEnv() {
  const sentToUser: Array<{ userId: string; payload: { type: string; log?: AlertLogRecord } }> = [];
  const wsHub = {
    onTicker: () => () => {},
    onKline: () => () => {},
    onUpstreamReconnect: () => () => {},
    pinServerTopics: () => {},
    sendToUser: (userId: string, payload: { type: string; log?: AlertLogRecord }) => {
      sentToUser.push({ userId, payload });
    },
  };
  const bybitRest = {
    getTickers: async () => [],
    getKlines: async () => ({ klines: [] }),
  };
  const telegram = {
    isServerConfigured: () => false,
    getDefaultChatId: () => '',
    isEnvAutoTopicsEnabled: () => false,
    getTopicDiagnostics: () => ({}),
    sendAlert: async () => false,
    collectTopicSpecsFromRules: () => [],
    ensureTopics: async () => {},
    notifyStartup: async () => {},
  };
  return { sentToUser, wsHub, bybitRest, telegram };
}

test('AlertWorker auto-disarms one-time price alerts on live cross while keeping every_time armed and test non-destructive', async () => {
  const db = new AppDatabase(':memory:');
  const { sentToUser, wsHub, bybitRest, telegram } = createStubEnv();
  const worker = new AlertWorker(
    db,
    bybitRest as never,
    wsHub as never,
    telegram as never,
    { batchWindowMs: 0 }
  );

  try {
    const user = db.createUser('once@example.com', 'Once User', 'scrypt:salt:hash');
    const onceRule = db.createAlert(user.id, {
      symbol: 'BTCUSDT',
      timeframe: '15',
      conditionType: 'price_above',
      thresholdValue: 100,
      channels: ['in_app'],
      frequency: 'once',
    });
    const everyRule = db.createAlert(user.id, {
      symbol: 'ETHUSDT',
      timeframe: '15',
      conditionType: 'price_above',
      thresholdValue: 50,
      channels: ['in_app'],
      frequency: 'every_time',
    });

    worker.refresh(false);
    assert.equal(worker.getActiveCount(), 2);

    // Testing a one-time rule must NOT disarm it
    const testLog = await worker.triggerTestAlert(user.id, onceRule.id);
    assert.ok(testLog);
    assert.equal(testLog.disarmed, undefined);
    assert.equal(db.findAlertById(user.id, onceRule.id)?.active, true);

    // Seed baseline prices below thresholds
    worker.handleTicker('BTCUSDT', { lastPrice: 99 });
    worker.handleTicker('ETHUSDT', { lastPrice: 49 });

    // Trigger both crosses
    worker.handleTicker('BTCUSDT', { lastPrice: 101 });
    worker.handleTicker('ETHUSDT', { lastPrice: 51 });
    await new Promise((resolve) => setTimeout(resolve, 25));

    // One-time alert must be disarmed in DB & worker; Every-time alert remains armed
    assert.equal(db.findAlertById(user.id, onceRule.id)?.active, false);
    assert.equal(db.findAlertById(user.id, everyRule.id)?.active, true);
    assert.equal(db.listAllActiveAlerts().length, 1);

    const btcLiveMsg = sentToUser.find(
      (m) => m.payload.log?.alertId === onceRule.id && !m.payload.log.message.startsWith('[TEST]')
    );
    assert.equal(btcLiveMsg?.payload.log?.disarmed, true);

    const ethLiveMsg = sentToUser.find((m) => m.payload.log?.alertId === everyRule.id);
    assert.equal(ethLiveMsg?.payload.log?.disarmed, undefined);

    // Crossing BTC threshold again later must NOT re-trigger the disarmed one-time alert
    const countBefore = db.findAlertById(user.id, onceRule.id)?.triggeredCount ?? 0;
    worker.handleTicker('BTCUSDT', { lastPrice: 98 });
    worker.handleTicker('BTCUSDT', { lastPrice: 102 });
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(db.findAlertById(user.id, onceRule.id)?.triggeredCount, countBefore);
  } finally {
    worker.stop();
    db.close();
  }
});

test('AlertWorker persists optional price alert note and sends FCM HTTP v1 push payload when service account JSON is configured', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

  const db = new AppDatabase(':memory:');
  const { sentToUser, wsHub, bybitRest, telegram } = createStubEnv();
  const worker = new AlertWorker(
    db,
    bybitRest as never,
    wsHub as never,
    telegram as never,
    { batchWindowMs: 0 }
  );

  const prevFetch = globalThis.fetch;
  const prevSa = process.env.FCM_SERVICE_ACCOUNT_JSON;
  const fcmRequests: Array<{ url: string; body: Record<string, unknown> }> = [];

  try {
    process.env.FCM_SERVICE_ACCOUNT_JSON = JSON.stringify({
      project_id: 'sentinel-test-proj',
      client_email: 'push@sentinel-test-proj.iam.gserviceaccount.com',
      private_key: pem,
    });

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'mock-oauth-token', expires_in: 3600 }), {
          status: 200,
        });
      }
      if (url.includes('fcm.googleapis.com/v1/projects/sentinel-test-proj/messages:send')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        fcmRequests.push({ url, body });
        return new Response(JSON.stringify({ name: 'projects/sentinel-test-proj/messages/1' }), {
          status: 200,
        });
      }
      throw new Error(`Unexpected fetch URL in test: ${url}`);
    }) as typeof fetch;

    const user = db.createUser('note@example.com', 'Note Trader', 'scrypt:salt:hash');
    db.upsertPushConfig(user.id, {
      platform: 'android',
      telegramChatId: '',
      fcmToken: 'device-fcm-token-123',
      telegramAutoTopics: false,
    });

    const notedRule = db.createAlert(user.id, {
      symbol: 'SOLUSDT',
      timeframe: '60',
      conditionType: 'price_below',
      thresholdValue: 180,
      channels: ['in_app', 'fcm'],
      frequency: 'once',
      note: 'Sweep liquidity and look for 15m reclaim',
    });

    assert.equal(notedRule.note, 'Sweep liquidity and look for 15m reclaim');
    assert.equal(db.listAlerts(user.id)[0]?.note, 'Sweep liquidity and look for 15m reclaim');

    worker.refresh(false);
    worker.handleTicker('SOLUSDT', { lastPrice: 185 });
    worker.handleTicker('SOLUSDT', { lastPrice: 179.5 });
    await new Promise((resolve) => setTimeout(resolve, 40));

    const solLog = sentToUser.find(
      (m) => m.payload.log?.alertId === notedRule.id && !m.payload.log.message.startsWith('[TEST]')
    )?.payload.log;
    assert.ok(solLog);
    assert.equal(solLog.note, 'Sweep liquidity and look for 15m reclaim');
    assert.ok(solLog.deliveredChannels.includes('fcm'));
    assert.equal(db.listAlertLogs(user.id, 10)[0]?.note, 'Sweep liquidity and look for 15m reclaim');

    assert.equal(fcmRequests.length, 1);
    const msg = fcmRequests[0].body.message as {
      token: string;
      notification: { title: string; body: string };
      data: { symbol: string; note?: string };
      android: { priority: string; notification: { channel_id: string; icon?: string; color?: string } };
    };
    assert.equal(msg.token, 'device-fcm-token-123');
    assert.equal(msg.data.symbol, 'SOLUSDT');
    assert.equal(msg.data.note, 'Sweep liquidity and look for 15m reclaim');
    assert.ok(msg.notification.body.includes('Sweep liquidity and look for 15m reclaim'));
    assert.equal(msg.android.priority, 'HIGH');
    assert.equal(msg.android.notification.channel_id, 'sentinel_alerts_high');
    assert.equal(msg.android.notification.icon, 'ic_stat_sentinel');
    assert.equal(msg.android.notification.color, '#00E5FF');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevSa === undefined) delete process.env.FCM_SERVICE_ACCOUNT_JSON;
    else process.env.FCM_SERVICE_ACCOUNT_JSON = prevSa;
    worker.stop();
    db.close();
  }
});

test('AlertWorker evaluates rectangle zone alerts with thresholdUpper and defaults channels to in_app + telegram + fcm', async () => {
  const db = new AppDatabase(':memory:');
  const { sentToUser, wsHub, bybitRest, telegram } = createStubEnv();
  const worker = new AlertWorker(
    db,
    bybitRest as never,
    wsHub as never,
    telegram as never,
    { batchWindowMs: 0 }
  );

  try {
    const user = db.createUser('rect@example.com', 'Rect User', 'scrypt:salt:hash');
    const rule = db.createAlert(user.id, {
      symbol: 'ETHUSDT',
      timeframe: '15',
      conditionType: 'rect_enter',
      thresholdValue: 3100,
      thresholdUpper: 3200,
      channels: ['in_app', 'telegram', 'fcm'],
      frequency: 'once',
      note: 'Demand FVG box',
    });

    assert.equal(rule.thresholdValue, 3100);
    assert.equal(rule.thresholdUpper, 3200);
    assert.deepEqual(JSON.parse(rule.channelsJson), ['in_app', 'telegram', 'fcm']);

    const testLog = await worker.triggerTestAlert(user.id, rule.id);
    assert.ok(testLog);
    assert.match(testLog.message, /Entering rectangle @ 3100–3200/);

    worker.refresh(false);
    // Seed baseline above zone, then cross into rectangle
    worker.handleTicker('ETHUSDT', { lastPrice: 3250 });
    worker.handleTicker('ETHUSDT', { lastPrice: 3150 });
    await new Promise((resolve) => setTimeout(resolve, 25));

    const liveLog = sentToUser.find(
      (m) => m.payload.log?.alertId === rule.id && !m.payload.log.message.startsWith('[TEST]')
    )?.payload.log;
    assert.ok(liveLog);
    assert.match(liveLog.message, /entered rectangle 3100–3200/);
    assert.equal(liveLog.note, 'Demand FVG box');
    assert.equal(db.findAlertById(user.id, rule.id)?.active, false);
  } finally {
    worker.stop();
    db.close();
  }
});

test('AlertWorker evaluates diagonal trendline alerts across live ticker updates and auto-disarms once rules', async () => {
  const db = new AppDatabase(':memory:');
  const { sentToUser, wsHub, bybitRest, telegram } = createStubEnv();
  const worker = new AlertWorker(
    db,
    bybitRest as never,
    wsHub as never,
    telegram as never,
    { batchWindowMs: 0 }
  );

  try {
    const now = Date.now();
    const user = db.createUser('trend@example.com', 'Trend User', 'scrypt:salt:hash');
    // Flat-to-slightly-upward diagonal trendline anchored near 60000 at `now`
    const trendline = {
      t1Ms: now - 3_600_000,
      p1: 59000,
      t2Ms: now,
      p2: 60000,
      extendLeft: false,
      extendRight: true,
    };

    const rule = db.createAlert(user.id, {
      symbol: 'BTCUSDT',
      timeframe: '5',
      conditionType: 'trendline_cross_up',
      thresholdValue: 60000,
      trendline,
      channels: ['in_app', 'telegram', 'fcm'],
      frequency: 'once',
      note: 'Descending wedge breakout',
    });

    assert.ok(rule.trendline);
    assert.equal(rule.trendline.p1, 59000);
    assert.equal(rule.trendline.p2, 60000);
    assert.deepEqual(JSON.parse(rule.channelsJson), ['in_app', 'telegram', 'fcm']);

    const testLog = await worker.triggerTestAlert(user.id, rule.id);
    assert.ok(testLog);
    assert.match(testLog.message, /Crossing Up trendline @/);

    worker.refresh(false);
    // Seed below projected line (~60000), then cross well above projected line
    worker.handleTicker('BTCUSDT', { lastPrice: 59500 });
    worker.handleTicker('BTCUSDT', { lastPrice: 60400 });
    await new Promise((resolve) => setTimeout(resolve, 25));

    const liveLog = sentToUser.find(
      (m) => m.payload.log?.alertId === rule.id && !m.payload.log.message.startsWith('[TEST]')
    )?.payload.log;
    assert.ok(liveLog);
    assert.match(liveLog.message, /crossed above trendline/);
    assert.equal(liveLog.note, 'Descending wedge breakout');
    assert.equal(db.findAlertById(user.id, rule.id)?.active, false);
  } finally {
    worker.stop();
    db.close();
  }
});

test('AlertWorker and db.listAlertLogs isolate in_app-only alerts from Push/WebPush while marking pushRequested accurately', async () => {
  const db = new AppDatabase(':memory:');
  const { sentToUser, wsHub, bybitRest, telegram } = createStubEnv();
  const webPushPayloads: Array<{ userId: string; title: string }> = [];
  const worker = new AlertWorker(
    db,
    bybitRest as never,
    wsHub as never,
    telegram as never,
    { batchWindowMs: 0 }
  );
  (
    worker.webPush as unknown as {
      sendToUser: (userId: string, payload: { title: string }) => Promise<{
        attempted: number;
        delivered: number;
        removed: number;
        failed: number;
      }>;
    }
  ).sendToUser = async (userId: string, payload: { title: string }) => {
    webPushPayloads.push({ userId, title: payload.title });
    return { attempted: 1, delivered: 1, removed: 0, failed: 0 };
  };

  try {
    const user = db.createUser('inapp-only@example.com', 'InApp Trader', 'scrypt:salt:hash');
    const inAppRule = db.createAlert(user.id, {
      symbol: 'ETHUSDT',
      timeframe: '15',
      conditionType: 'price_above',
      thresholdValue: 3000,
      channels: ['in_app'],
      frequency: 'once',
    });
    const pushRule = db.createAlert(user.id, {
      symbol: 'SOLUSDT',
      timeframe: '15',
      conditionType: 'price_below',
      thresholdValue: 150,
      channels: ['in_app', 'fcm'],
      frequency: 'once',
    });

    db.upsertSmcEventConfig(
      user.id,
      [
        {
          id: 'smc-inapp-only',
          name: 'In-App Only SMC',
          enabled: true,
          timeframes: ['15m'],
          events: ['internal_choch'],
          combine: 'any',
          directions: ['bullish'],
          trendFilter: 'any',
          symbols: ['BTCUSDT'],
          channels: ['in_app'],
          updatedAt: Date.now(),
        },
      ],
      ['BTCUSDT']
    );
    db.recordSmcEventTrigger({
      ruleId: 'smc-inapp-only',
      userId: user.id,
      symbol: 'BTCUSDT',
      triggerPrice: 95000,
      message: '15m Internal CHoCH Bullish · BTCUSDT [In-App Only SMC]',
      deliveredChannels: ['in_app'],
    });

    worker.refresh(false);
    worker.handleTicker('ETHUSDT', { lastPrice: 2950 });
    worker.handleTicker('ETHUSDT', { lastPrice: 3010 });
    worker.handleTicker('SOLUSDT', { lastPrice: 155 });
    worker.handleTicker('SOLUSDT', { lastPrice: 149 });
    await new Promise((resolve) => setTimeout(resolve, 40));

    const ethLive = sentToUser.find((m) => m.payload.log?.alertId === inAppRule.id)?.payload.log;
    const solLive = sentToUser.find((m) => m.payload.log?.alertId === pushRule.id)?.payload.log;
    assert.ok(ethLive);
    assert.ok(solLive);
    assert.equal(ethLive.pushRequested, false);
    assert.equal(solLive.pushRequested, true);

    assert.equal(webPushPayloads.length, 1);
    assert.match(webPushPayloads[0].title, /SOLUSDT/);

    const dbLogs = db.listAlertLogs(user.id, 10);
    const ethDb = dbLogs.find((l) => l.alertId === inAppRule.id);
    const solDb = dbLogs.find((l) => l.alertId === pushRule.id);
    const smcDb = dbLogs.find((l) => l.alertId === 'smc-inapp-only');
    assert.equal(ethDb?.pushRequested, false);
    assert.equal(solDb?.pushRequested, true);
    assert.equal(smcDb?.pushRequested, false);
  } finally {
    worker.stop();
    db.close();
  }
});

test('AlertWorker clears stale ticker baselines after unpinning/expiry so newly armed crosses trigger reliably', async () => {
  const db = new AppDatabase(':memory:');
  const { sentToUser, wsHub, bybitRest, telegram } = createStubEnv();
  const worker = new AlertWorker(
    db,
    bybitRest as never,
    wsHub as never,
    telegram as never,
    { batchWindowMs: 0 }
  );

  try {
    const user = db.createUser('stale@example.com', 'Stale Trader', 'scrypt:salt:hash');
    const oldRule = db.createAlert(user.id, {
      symbol: 'SOLUSDT',
      timeframe: '15',
      conditionType: 'price_below',
      thresholdValue: 180,
      channels: ['in_app'],
      frequency: 'once',
    });

    worker.refresh(false);
    // Cache an old high price of 200 on SOLUSDT
    worker.handleTicker('SOLUSDT', { lastPrice: 200 });

    // Remove the old rule so SOLUSDT is unpinned -> stale baseline must be pruned on refresh
    db.deleteAlert(user.id, oldRule.id);
    worker.refresh(false);

    // Later SOLUSDT drops and user arms price_above 160; first tick arrives at 160.5
    const newRule = db.createAlert(user.id, {
      symbol: 'SOLUSDT',
      timeframe: '15',
      conditionType: 'price_above',
      thresholdValue: 160,
      channels: ['in_app'],
      frequency: 'once',
    });
    worker.refresh(false);

    worker.handleTicker('SOLUSDT', { lastPrice: 160.5 });
    await new Promise((resolve) => setTimeout(resolve, 25));

    assert.equal(db.findAlertById(user.id, newRule.id)?.active, false);
    const live = sentToUser.find((m) => m.payload.log?.alertId === newRule.id)?.payload.log;
    assert.ok(live, 'Expected alert to fire instead of being blocked by stale prev=200');
    assert.equal(live.disarmed, true);

    // Also verify TTL expiry even while symbol stays pinned
    const secondRule = db.createAlert(user.id, {
      symbol: 'AVAXUSDT',
      timeframe: '15',
      conditionType: 'price_above',
      thresholdValue: 40,
      channels: ['in_app'],
      frequency: 'once',
    });
    worker.refresh(false);
    (worker as unknown as { lastPriceBySymbol: Map<string, number> }).lastPriceBySymbol.set('AVAXUSDT', 55);
    (worker as unknown as { lastTickerAtBySymbol: Map<string, number> }).lastTickerAtBySymbol.set(
      'AVAXUSDT',
      Date.now() - 120_000
    );

    worker.handleTicker('AVAXUSDT', { lastPrice: 41 });
    await new Promise((resolve) => setTimeout(resolve, 25));

    assert.equal(db.findAlertById(user.id, secondRule.id)?.active, false);
  } finally {
    worker.stop();
    db.close();
  }
});

test('AlertWorker.reconcileActivePriceAlerts catches missed 1m wicks and disarms one-time price alerts', async () => {
  const db = new AppDatabase(':memory:');
  const { sentToUser, wsHub, telegram } = createStubEnv();

  let nowMs = Date.now();
  const createdMs = nowMs;
  const barBeforeStartMs = Math.floor(createdMs / 60_000) * 60_000 - 60_000;
  const barAfterStartMs = Math.floor(createdMs / 60_000) * 60_000 + 60_000;

  const bybitRest = {
    getTickers: async () => [],
    getKlines: async () => ({
      klines: [
        {
          time: Math.floor(barBeforeStartMs / 1000),
          startTimeMs: barBeforeStartMs,
          open: 99,
          high: 110, // pre-creation spike MUST NOT trigger
          low: 98,
          close: 99,
          volume: 100,
          turnover: 9900,
          confirm: true,
        },
        {
          time: Math.floor(barAfterStartMs / 1000),
          startTimeMs: barAfterStartMs,
          open: 99.5,
          high: 102.4, // post-creation wick skipped by throttled ticker MUST trigger
          low: 99.1,
          close: 99.4,
          volume: 100,
          turnover: 9940,
          confirm: true,
        },
      ],
    }),
  };

  const worker = new AlertWorker(
    db,
    bybitRest as never,
    wsHub as never,
    telegram as never,
    { batchWindowMs: 0 }
  );

  try {
    const user = db.createUser('wick@example.com', 'Wick Trader', 'scrypt:salt:hash');
    const rule = db.createAlert(user.id, {
      symbol: 'LINKUSDT',
      timeframe: '15',
      conditionType: 'price_above',
      thresholdValue: 101,
      channels: ['in_app'],
      frequency: 'once',
    });

    worker.refresh(false);
    nowMs = barAfterStartMs + 65_000;
    const triggeredCount = await worker.reconcileActivePriceAlerts(nowMs, { force: true });
    await new Promise((resolve) => setTimeout(resolve, 25));

    assert.equal(triggeredCount, 1);
    assert.equal(db.findAlertById(user.id, rule.id)?.active, false);
    const hitLog = sentToUser.find((m) => m.payload.log?.alertId === rule.id)?.payload.log;
    assert.ok(hitLog);
    assert.equal(hitLog.triggerPrice, 102.4);
    assert.equal(hitLog.disarmed, true);
  } finally {
    worker.stop();
    db.close();
  }
});




