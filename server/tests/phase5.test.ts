import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { AppDatabase } from '../db/database.ts';
import {
  BybitPrivateClient,
  clearBybitTimeOffsetCache,
  decryptVaultSecret,
  detectAlternateBybitEnvironment,
  encryptVaultSecret,
  formatBybitApiError,
  getBybitBaseUrls,
  maskApiKey,
  sanitizeApiCredential,
  signBybitV5Request,
} from '../bybit/privateClient.ts';
import { computeMarketSentiment } from '../../src/lib/sentiment.ts';

test('AES-256-GCM credential vault encrypts, decrypts, and masks API keys safely', () => {
  const sampleKey = 'bybit_live_key_99887766';
  const sampleSecret = 'super_secret_hmac_key_abc123xyz';

  const encKey = encryptVaultSecret(sampleKey);
  const encSecret = encryptVaultSecret(sampleSecret);

  assert.notEqual(encKey, sampleKey);
  assert.notEqual(encSecret, sampleSecret);
  assert.equal(decryptVaultSecret(encKey), sampleKey);
  assert.equal(decryptVaultSecret(encSecret), sampleSecret);
  assert.equal(maskApiKey(sampleKey), 'bybi••••7766');
  assert.equal(sanitizeApiCredential('  abc 123\nxyz\t '), 'abc123xyz');
});

test('Bybit V5 Private API HMAC-SHA256 signing matches specification', () => {
  const timestamp = '1700000000000';
  const apiKey = 'TESTKEY123';
  const apiSecret = 'TESTSECRET456';
  const recvWindow = '5000';
  const payload = 'category=linear&symbol=BTCUSDT';

  const actual = signBybitV5Request({
    timestamp,
    apiKey,
    apiSecret,
    recvWindow,
    payload,
  });

  const expected = crypto
    .createHmac('sha256', apiSecret)
    .update(`${timestamp}${apiKey}${recvWindow}${payload}`)
    .digest('hex');

  assert.equal(actual, expected);
});

test('SQLite bybit_trade_credentials CRUD persists environment (mainnet/demo/testnet) per user', () => {
  const db = new AppDatabase(':memory:');
  const user = db.createUser('trader@example.com', 'Trader One', 'hash');

  const savedDemo = db.upsertTradeCredentials(user.id, {
    apiKeyEnc: encryptVaultSecret('key_1234567890'),
    apiSecretEnc: encryptVaultSecret('sec_abcdefghijkl'),
    apiKeyMask: maskApiKey('key_1234567890'),
    testnet: false,
    environment: 'demo',
  });

  assert.equal(savedDemo.environment, 'demo');
  assert.equal(savedDemo.testnet, false);
  assert.equal(savedDemo.apiKeyMask, 'key_••••7890');

  const loadedDemo = db.getTradeCredentials(user.id);
  assert.ok(loadedDemo);
  assert.equal(decryptVaultSecret(loadedDemo.apiKeyEnc), 'key_1234567890');
  assert.equal(decryptVaultSecret(loadedDemo.apiSecretEnc), 'sec_abcdefghijkl');
  assert.equal(loadedDemo.environment, 'demo');
  assert.equal(loadedDemo.testnet, false);

  const savedTestnet = db.upsertTradeCredentials(user.id, {
    apiKeyEnc: encryptVaultSecret('key_9999888877'),
    apiSecretEnc: encryptVaultSecret('sec_zzzzzzzzzzzz'),
    apiKeyMask: maskApiKey('key_9999888877'),
    testnet: true,
    environment: 'testnet',
  });
  assert.equal(savedTestnet.environment, 'testnet');
  assert.equal(savedTestnet.testnet, true);

  assert.equal(db.deleteTradeCredentials(user.id), true);
  assert.equal(db.getTradeCredentials(user.id), null);
  db.close();
});

test('BybitPrivateClient resolves allowlisted endpoints, fails over on 403, retries on 10002, and falls back to CONTRACT', async () => {
  assert.deepEqual(getBybitBaseUrls('mainnet'), ['https://api.bybit.com', 'https://api.bytick.com']);
  assert.deepEqual(getBybitBaseUrls('demo'), ['https://api-demo.bybit.com']);
  assert.deepEqual(getBybitBaseUrls('testnet'), ['https://api-testnet.bybit.com']);

  clearBybitTimeOffsetCache();
  const seenUrls: string[] = [];
  let walletAttempt = 0;

  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    seenUrls.push(url);

    if (url.endsWith('/v5/market/time')) {
      return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', time: Date.now() }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    // 1st wallet request hits api.bybit.com -> simulate CloudFront 403 -> failover to api.bytick.com
    if (url.startsWith('https://api.bybit.com/v5/account/wallet-balance')) {
      return new Response('', { status: 403 });
    }

    if (url.startsWith('https://api.bytick.com/v5/account/wallet-balance')) {
      walletAttempt += 1;
      if (walletAttempt === 1) {
        // Simulate timestamp drift 10002 -> should auto-resync & retry once
        return new Response(
          JSON.stringify({ retCode: 10002, retMsg: 'invalid request, please check your server timestamp' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('accountType=UNIFIED')) {
        // Simulate Classic account rejecting UNIFIED -> should fall back to CONTRACT
        return new Response(
          JSON.stringify({ retCode: 10001, retMsg: 'accountType only support CONTRACT' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          retCode: 0,
          retMsg: 'OK',
          result: {
            list: [
              {
                coin: [{ coin: 'USDT', equity: '2500.5', walletBalance: '2400', availableToWithdraw: '2100' }],
              },
            ],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    return new Response('', { status: 404 });
  }) as typeof fetch;

  const client = new BybitPrivateClient(
    { apiKey: ' my_key_12345 ', apiSecret: ' my_secret_1234567890 ', environment: 'mainnet' },
    mockFetch
  );
  const wallet = await client.getWalletBalance();
  assert.equal(wallet.totalEquity, 2500.5);
  assert.equal(wallet.totalAvailableBalance, 2100);
  assert.ok(seenUrls.some((u) => u.startsWith('https://api.bytick.com/v5/account/wallet-balance')));
  assert.ok(seenUrls.some((u) => u.includes('accountType=CONTRACT')));
});

test('BybitPrivateClient.verifyCredentials falls back to /v5/user/query-api when wallet permission is absent and detects Demo keys', async () => {
  clearBybitTimeOffsetCache();
  const mockFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.endsWith('/v5/market/time')) {
      return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', time: Date.now() }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.startsWith('https://api-demo.bybit.com/v5/account/wallet-balance')) {
      return new Response(
        JSON.stringify({ retCode: 10005, retMsg: 'Permission denied' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.startsWith('https://api-demo.bybit.com/v5/user/query-api')) {
      return new Response(
        JSON.stringify({ retCode: 0, retMsg: 'OK', result: { id: 'demo-key-1' } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    // Mainnet and Testnet reject with HTTP 401 empty body
    return new Response('', { status: 401 });
  }) as typeof fetch;

  const detected = await detectAlternateBybitEnvironment(
    'demo_key_123456',
    'demo_secret_1234567890',
    'mainnet',
    mockFetch
  );
  assert.equal(detected, 'demo');

  assert.match(
    formatBybitApiError({ httpStatus: 401, environment: 'mainnet' }),
    /Mainnet \/ Demo \/ Testnet/
  );
  assert.match(
    formatBybitApiError({ retCode: 10004, environment: 'demo' }),
    /Invalid API secret/i
  );
  assert.match(
    formatBybitApiError({ retCode: 10010, environment: 'mainnet' }),
    /IP address not whitelisted/i
  );
});

test('Market Sentiment calculates Long/Short ratio from orderbook imbalance & open interest', () => {
  const bullish = computeMarketSentiment(
    [
      { price: 60000, size: 12 },
      { price: 59990, size: 10 },
    ],
    [
      { price: 60010, size: 2 },
      { price: 60020, size: 3 },
    ],
    {
      symbol: 'BTCUSDT',
      lastPrice: 60005,
      markPrice: 60005,
      indexPrice: 60000,
      price24hPcnt: 0.035,
      highPrice24h: 61000,
      lowPrice24h: 58000,
      volume24h: 100000,
      turnover24h: 6000000000,
      openInterest: 50000,
      openInterestValue: 3000000000,
      fundingRate: 0.0002,
      nextFundingTime: Date.now() + 3600000,
      bid1Price: 60000,
      ask1Price: 60010,
      updatedAt: Date.now(),
    }
  );

  assert.ok(bullish.longPct > 60, `Expected bullish longPct > 60, got ${bullish.longPct}`);
  assert.ok(bullish.longShortRatio > 1.5);
  assert.equal(Math.round((bullish.longPct + bullish.shortPct) * 10) / 10, 100);
});

test('SQLite supports two simultaneous Bybit accounts (bybit_1 & bybit_2) with editable custom labels', () => {
  const db = new AppDatabase(':memory:');
  const user = db.createUser('dual@example.com', 'Dual Trader', 'hash');

  // Default account names match Bybit 1k and Bybit 10k
  const defaultLabels = db.getTradeAccountLabels(user.id);
  assert.equal(defaultLabels.bybit_1, 'Bybit 1k');
  assert.equal(defaultLabels.bybit_2, 'Bybit 10k');

  // Connect both Demo accounts simultaneously
  db.upsertTradeCredentials(user.id, {
    apiKeyEnc: encryptVaultSecret('demo_1k_key_1111'),
    apiSecretEnc: encryptVaultSecret('demo_1k_secret_aaaa'),
    apiKeyMask: maskApiKey('demo_1k_key_1111'),
    testnet: false,
    environment: 'demo',
    accountSlot: 'bybit_1',
  });
  db.upsertTradeCredentials(user.id, {
    apiKeyEnc: encryptVaultSecret('demo_10k_key_2222'),
    apiSecretEnc: encryptVaultSecret('demo_10k_secret_bbbb'),
    apiKeyMask: maskApiKey('demo_10k_key_2222'),
    testnet: false,
    environment: 'demo',
    accountSlot: 'bybit_2',
  });

  const acc1 = db.getTradeCredentials(user.id, 'bybit_1');
  const acc2 = db.getTradeCredentials(user.id, 'bybit_2');
  assert.ok(acc1);
  assert.ok(acc2);
  assert.equal(decryptVaultSecret(acc1.apiKeyEnc), 'demo_1k_key_1111');
  assert.equal(decryptVaultSecret(acc2.apiKeyEnc), 'demo_10k_key_2222');
  assert.equal(acc1.environment, 'demo');
  assert.equal(acc2.environment, 'demo');

  // Rename both accounts and verify sanitization/persistence
  const renamed1 = db.setTradeAccountLabel(user.id, 'bybit_1', '  Scalp 1k Demo  ');
  const renamed2 = db.setTradeAccountLabel(user.id, 'bybit_2', 'Swing 10k\nAccount');
  assert.equal(renamed1, 'Scalp 1k Demo');
  assert.equal(renamed2, 'Swing 10k Account');

  const reloadedLabels = db.getTradeAccountLabels(user.id);
  assert.equal(reloadedLabels.bybit_1, 'Scalp 1k Demo');
  assert.equal(reloadedLabels.bybit_2, 'Swing 10k Account');

  // Blank name falls back cleanly to slot default
  const reset1 = db.setTradeAccountLabel(user.id, 'bybit_1', '   ');
  assert.equal(reset1, 'Bybit 1k');

  // Disconnecting slot 1 keeps slot 2 intact
  assert.equal(db.deleteTradeCredentials(user.id, 'bybit_1'), true);
  assert.equal(db.getTradeCredentials(user.id, 'bybit_1'), null);
  const acc2After = db.getTradeCredentials(user.id, 'bybit_2');
  assert.ok(acc2After);
  assert.equal(decryptVaultSecret(acc2After.apiKeyEnc), 'demo_10k_key_2222');

  db.close();
});

