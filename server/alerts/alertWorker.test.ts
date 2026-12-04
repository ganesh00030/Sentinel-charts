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
