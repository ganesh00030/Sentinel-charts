import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import {
  decryptBybitVaultCredentials,
  encryptBybitVaultCredentials,
  maskVaultApiKey,
} from '../../src/lib/bybitVaultCrypto.ts';
import { AppDatabase } from '../db/database.ts';
import { signAccessToken } from '../auth/authService.ts';
import { createTradeRouter } from '../routes/tradeRoutes.ts';

test('encryptBybitVaultCredentials & decryptBybitVaultCredentials round-trip securely without leaking plaintext', async () => {
  const uid = 'firebase_uid_trader_123';
  const apiKey = 'BYBIT_LIVE_KEY_9876543210';
  const apiSecret = 'BYBIT_SUPER_SECRET_ABCDEF1234567890';

  const encrypted = await encryptBybitVaultCredentials(uid, {
    apiKey,
    apiSecret,
    environment: 'demo',
    testnet: false,
  });

  assert.equal(encrypted.version, 1);
  assert.equal(encrypted.environment, 'demo');
  assert.equal(encrypted.testnet, false);
  assert.equal(encrypted.apiKeyMask, maskVaultApiKey(apiKey));

  // Verify raw secrets never appear anywhere in the serialized Firestore envelope
  const serialized = JSON.stringify(encrypted);
  assert.equal(serialized.includes(apiKey), false, 'Encrypted envelope must never contain raw apiKey');
  assert.equal(
    serialized.includes(apiSecret),
    false,
    'Encrypted envelope must never contain raw apiSecret'
  );

  // Decrypting with matching UID succeeds
  const decrypted = await decryptBybitVaultCredentials(uid, encrypted);
  assert.deepEqual(decrypted, {
    apiKey,
    apiSecret,
    environment: 'demo',
    testnet: false,
  });

  // Decrypting with a different UID fails safely and returns null
  const wrongUser = await decryptBybitVaultCredentials('other_user_uid_999', encrypted);
  assert.equal(wrongUser, null);

  // Tampering with ciphertext fails AES-GCM authentication and returns null
  const tamperedCipher = {
    ...encrypted,
    ciphertextB64: `${encrypted.ciphertextB64.slice(0, -4)}AAAA`,
  };
  assert.equal(await decryptBybitVaultCredentials(uid, tamperedCipher), null);
});

test('tradeRoutes returns BYBIT_NOT_CONNECTED on a fresh deploy DB and recovers after vault re-hydration', async () => {
  const db = new AppDatabase(':memory:');
  const user = db.createUser('trader@example.com', 'Trader', 'hash-not-used');
  const token = signAccessToken(user);

  const app = express();
  app.use(express.json());
  app.use('/api/trade', createTradeRouter(db));

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}/api/trade`;

    // 1) Fresh deploy DB has no credentials -> /status is disconnected & /dashboard returns BYBIT_NOT_CONNECTED
    const statusBefore = await fetch(`${base}/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(statusBefore.status, 200);
    const statusBeforeJson = (await statusBefore.json()) as { connected: boolean };
    assert.equal(statusBeforeJson.connected, false);

    const dashBefore = await fetch(`${base}/dashboard`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(dashBefore.status, 400);
    const dashBeforeJson = (await dashBefore.json()) as { code?: string };
    assert.equal(dashBeforeJson.code, 'BYBIT_NOT_CONNECTED');

    // 2) Re-hydrate credentials from Firebase cloud vault (verify: false)
    const rehydrate = await fetch(`${base}/credentials`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        accountSlot: 'bybit_1',
        apiKey: 'RESTORED_KEY_12345678',
        apiSecret: 'RESTORED_SECRET_123456789012',
        environment: 'mainnet',
        testnet: false,
        verify: false,
      }),
    });
    assert.equal(rehydrate.status, 200);
    const rehydrateJson = (await rehydrate.json()) as {
      connected: boolean;
      environment: string;
      apiKeyMask: string;
    };
    assert.equal(rehydrateJson.connected, true);
    assert.equal(rehydrateJson.environment, 'mainnet');
    assert.equal(rehydrateJson.apiKeyMask, 'REST••••5678');

    // 3) Status is now immediately connected
    const statusAfter = await fetch(`${base}/status`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(statusAfter.status, 200);
    const statusAfterJson = (await statusAfter.json()) as { connected: boolean };
    assert.equal(statusAfterJson.connected, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
