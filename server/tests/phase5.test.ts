import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { AppDatabase } from '../db/database.ts';
import {
  decryptVaultSecret,
  encryptVaultSecret,
  maskApiKey,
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

test('SQLite bybit_trade_credentials CRUD persists and deletes encrypted records per user', () => {
  const db = new AppDatabase(':memory:');
  const user = db.createUser('trader@example.com', 'Trader One', 'hash');

  const saved = db.upsertTradeCredentials(user.id, {
    apiKeyEnc: encryptVaultSecret('key_1234567890'),
    apiSecretEnc: encryptVaultSecret('sec_abcdefghijkl'),
    apiKeyMask: maskApiKey('key_1234567890'),
    testnet: true,
  });

  assert.equal(saved.testnet, true);
  assert.equal(saved.apiKeyMask, 'key_••••7890');

  const loaded = db.getTradeCredentials(user.id);
  assert.ok(loaded);
  assert.equal(decryptVaultSecret(loaded.apiKeyEnc), 'key_1234567890');
  assert.equal(decryptVaultSecret(loaded.apiSecretEnc), 'sec_abcdefghijkl');
  assert.equal(loaded.testnet, true);

  assert.equal(db.deleteTradeCredentials(user.id), true);
  assert.equal(db.getTradeCredentials(user.id), null);
  db.close();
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
