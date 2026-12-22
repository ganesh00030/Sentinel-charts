import test from 'node:test';
import assert from 'node:assert/strict';
import { AppDatabase } from './database.ts';
import { DEFAULT_WATCHLIST_SYMBOLS } from '../../shared/types.ts';

test('AppDatabase initializes default watchlist and enforces per-user isolation', () => {
  const db = new AppDatabase(':memory:');
  try {
    const alice = db.createUser('alice@example.com', 'Alice Desk', 'scrypt:salt:hash');
    const bob = db.createUser('bob@example.com', 'Bob Desk', 'scrypt:salt:hash');

    assert.deepEqual(db.getWatchlist(alice.id).symbols, [...DEFAULT_WATCHLIST_SYMBOLS]);

    db.saveWatchlist(alice.id, ['BTCUSDT', 'SUIUSDT', 'BTCUSDT']);
    assert.deepEqual(db.getWatchlist(alice.id).symbols, ['BTCUSDT', 'SUIUSDT']);
    assert.deepEqual(db.getWatchlist(bob.id).symbols, [...DEFAULT_WATCHLIST_SYMBOLS]);

    const layout = db.upsertLayout(alice.id, {
      name: 'London Open 2x2',
      layoutType: '2x2',
      configJson: JSON.stringify({ panes: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'] }),
    });

    assert.equal(db.listLayouts(alice.id).length, 1);
    assert.equal(db.listLayouts(bob.id).length, 0);

    assert.throws(
      () =>
        db.upsertLayout(bob.id, {
          id: layout.id,
          name: 'Hijack Attempt',
          layoutType: '1x1',
          configJson: '{}',
        }),
      /FORBIDDEN_RESOURCE/
    );
  } finally {
    db.close();
  }
});

test('AppDatabase persists trigger_frequency and atomically disarms one-time alerts on trigger', () => {
  const db = new AppDatabase(':memory:');
  try {
    const user = db.createUser('alerts@example.com', 'Alerts Trader', 'scrypt:salt:hash');
    const onceRule = db.createAlert(user.id, {
      symbol: 'BTCUSDT',
      timeframe: '15',
      conditionType: 'price_above',
      thresholdValue: 100000,
      channels: ['in_app'],
      frequency: 'once',
    });
    const everyRule = db.createAlert(user.id, {
      symbol: 'ETHUSDT',
      timeframe: '15',
      conditionType: 'price_below',
      thresholdValue: 3000,
      channels: ['in_app'],
      frequency: 'every_time',
    });

    assert.equal(onceRule.frequency, 'once');
    assert.equal(everyRule.frequency, 'every_time');
    assert.equal(db.listAllActiveAlerts().length, 2);

    const logOnce = db.recordAlertTrigger({
      alertId: onceRule.id,
      userId: user.id,
      symbol: 'BTCUSDT',
      triggerPrice: 100050,
      message: 'BTC crossed above 100000',
      deliveredChannels: ['in_app'],
      disarmRule: true,
    });
    assert.equal(logOnce.disarmed, true);

    const updatedOnce = db.findAlertById(user.id, onceRule.id);
    assert.equal(updatedOnce?.active, false);
    assert.equal(updatedOnce?.triggeredCount, 1);
    assert.equal(db.listAllActiveAlerts().length, 1);
    assert.equal(db.listAllActiveAlerts()[0]?.id, everyRule.id);

    db.recordAlertTrigger({
      alertId: everyRule.id,
      userId: user.id,
      symbol: 'ETHUSDT',
      triggerPrice: 2990,
      message: 'ETH crossed below 3000',
      deliveredChannels: ['in_app'],
      disarmRule: false,
    });

    const logs = db.listAlertLogs(user.id, 10);
    const onceLogFromQuery = logs.find((l) => l.alertId === onceRule.id);
    const everyLogFromQuery = logs.find((l) => l.alertId === everyRule.id);
    assert.equal(onceLogFromQuery?.disarmed, true);
    assert.equal(everyLogFromQuery?.disarmed, undefined);
  } finally {
    db.close();
  }
});

test('AppDatabase.createAlert is idempotent for same-user client IDs and isolates cross-user collisions', () => {
  const db = new AppDatabase(':memory:');
  try {
    const userA = db.createUser('a@example.com', 'User A', 'scrypt:salt:hash');
    const userB = db.createUser('b@example.com', 'User B', 'scrypt:salt:hash');

    const created = db.createAlert(userA.id, {
      id: 'alert_sync_12345',
      symbol: 'BTCUSDT',
      timeframe: '15',
      conditionType: 'price_above',
      thresholdValue: 100000,
      channels: ['in_app'],
      frequency: 'once',
    });
    assert.equal(created.id, 'alert_sync_12345');

    // Disarm the alert, then retry createAlert with same ID -> must NOT resurrect it
    db.toggleAlert(userA.id, created.id, false);
    const reSynced = db.createAlert(userA.id, {
      id: 'alert_sync_12345',
      symbol: 'BTCUSDT',
      timeframe: '15',
      conditionType: 'price_above',
      thresholdValue: 100000,
      channels: ['in_app'],
      frequency: 'once',
    });
    assert.equal(reSynced.id, created.id);
    assert.equal(reSynced.active, false);

    // Another user attempting to claim the same ID must be rejected
    assert.throws(
      () =>
        db.createAlert(userB.id, {
          id: 'alert_sync_12345',
          symbol: 'ETHUSDT',
          timeframe: '15',
          conditionType: 'price_below',
          thresholdValue: 2000,
          channels: ['in_app'],
          frequency: 'once',
        }),
      /FORBIDDEN_RESOURCE/
    );
  } finally {
    db.close();
  }
});

