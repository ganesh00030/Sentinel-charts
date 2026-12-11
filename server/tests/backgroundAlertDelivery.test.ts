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
