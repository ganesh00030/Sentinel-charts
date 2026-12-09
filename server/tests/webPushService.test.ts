import test from 'node:test';
import assert from 'node:assert/strict';
import { AppDatabase } from '../db/database.ts';
import {
  WebPushService,
  isAllowedWebPushEndpoint,
  sanitizeWebPushSubscription,
} from '../alerts/webPushService.ts';

test('isAllowedWebPushEndpoint allows trusted browser push hosts and blocks SSRF targets', () => {
  assert.equal(
    isAllowedWebPushEndpoint('https://fcm.googleapis.com/fcm/send/abc123token'),
    true
  );
  assert.equal(
    isAllowedWebPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/xyz'),
    true
  );
  assert.equal(
    isAllowedWebPushEndpoint('https://web.push.apple.com/QABCD1234'),
    true
  );
  assert.equal(
    isAllowedWebPushEndpoint('https://wns2-bl2p.notify.windows.com/w/?token=abc'),
    true
  );

  // Blocked targets
  assert.equal(isAllowedWebPushEndpoint('http://fcm.googleapis.com/fcm/send/abc'), false);
  assert.equal(isAllowedWebPushEndpoint('https://127.0.0.1/push'), false);
  assert.equal(isAllowedWebPushEndpoint('https://localhost/push'), false);
  assert.equal(isAllowedWebPushEndpoint('https://169.254.169.254/latest/meta-data/'), false);
  assert.equal(isAllowedWebPushEndpoint('https://10.0.0.1/internal'), false);
  assert.equal(isAllowedWebPushEndpoint('https://evil.example.com/push'), false);
  assert.equal(isAllowedWebPushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc'), false);
  assert.equal(isAllowedWebPushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/abc'), false);
});

test('sanitizeWebPushSubscription validates endpoint and base64url encryption keys', () => {
  const valid = sanitizeWebPushSubscription({
    endpoint: 'https://fcm.googleapis.com/fcm/send/example-endpoint-123',
    keys: {
      p256dh: 'BOr7jK2x9sLmNpQrStUvWxYz0123456789_-ABCDEFG',
      auth: 'aBcDeFgHiJkLmNoPqRsT12',
    },
    userAgent: 'Mozilla/5.0 Chrome/130',
  });
  assert.ok(valid);
  assert.equal(valid.endpoint, 'https://fcm.googleapis.com/fcm/send/example-endpoint-123');

  assert.equal(
    sanitizeWebPushSubscription({
      endpoint: 'https://evil.example.com/push',
      keys: {
        p256dh: 'BOr7jK2x9sLmNpQrStUvWxYz0123456789_-ABCDEFG',
        auth: 'aBcDeFgHiJkLmNoPqRsT12',
      },
    }),
    null
  );

  assert.equal(
    sanitizeWebPushSubscription({
      endpoint: 'https://fcm.googleapis.com/fcm/send/example',
      keys: { p256dh: 'short', auth: 'bad!' },
    }),
    null
  );
});

test('WebPushService auto-generates persistent VAPID keys and manages user subscriptions', () => {
  const db = new AppDatabase(':memory:');
  try {
    const user = db.createUser('push@example.com', 'Push Trader', 'hashed-pw');

    const svc1 = new WebPushService(db);
    assert.equal(svc1.isConfigured(), true);
    const pub1 = svc1.getPublicKey();
    assert.ok(pub1.length > 40);

    // Re-instantiating against the same DB reuses persisted VAPID keys
    const svc2 = new WebPushService(db);
    assert.equal(svc2.getPublicKey(), pub1);

    const count1 = db.upsertWebPushSubscription(user.id, {
      endpoint: 'https://fcm.googleapis.com/fcm/send/dev-1',
      p256dh: 'BOr7jK2x9sLmNpQrStUvWxYz0123456789_-ABCDEFG',
      auth: 'aBcDeFgHiJkLmNoPqRsT12',
      userAgent: 'Android Chrome',
    });
    assert.equal(count1, 1);

    // Upserting same endpoint updates rather than duplicating
    const count2 = db.upsertWebPushSubscription(user.id, {
      endpoint: 'https://fcm.googleapis.com/fcm/send/dev-1',
      p256dh: 'BOr7jK2x9sLmNpQrStUvWxYz0123456789_-HIJKLMN',
      auth: 'zYxWvUtSrQpOnMlKjIhG34',
      userAgent: 'Android Chrome Updated',
    });
    assert.equal(count2, 1);
    assert.equal(db.listWebPushSubscriptions(user.id)[0]?.userAgent, 'Android Chrome Updated');

    assert.equal(
      db.deleteWebPushSubscription(user.id, 'https://fcm.googleapis.com/fcm/send/dev-1'),
      true
    );
    assert.equal(db.countWebPushSubscriptions(user.id), 0);
  } finally {
    db.close();
  }
});
