import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeNextScrollBackEndMs,
  isValidBybitTopic,
  isValidInterval,
  parseLinearPerpInstruments,
  parseRestKlines,
  parseTickerDelta,
} from './parser.ts';

test('parseLinearPerpInstruments strictly keeps Trading USDT/USDC LinearPerpetual contracts', () => {
  const result = parseLinearPerpInstruments([
    {
      symbol: 'BTCUSDT',
      contractType: 'LinearPerpetual',
      status: 'Trading',
      baseCoin: 'BTC',
      quoteCoin: 'USDT',
      settleCoin: 'USDT',
      priceScale: '2',
      fundingInterval: 480,
      priceFilter: { tickSize: '0.10' },
      lotSizeFilter: { minOrderQty: '0.001', qtyStep: '0.001' },
      leverageFilter: { maxLeverage: '150.00' },
    },
    {
      symbol: 'ETHPERP',
      contractType: 'LinearPerpetual',
      status: 'Trading',
      baseCoin: 'ETH',
      quoteCoin: 'USDC',
      settleCoin: 'USDC',
      priceScale: '2',
    },
    {
      symbol: 'BTCUSDT-27MAR26',
      contractType: 'LinearFutures',
      status: 'Trading',
      baseCoin: 'BTC',
      quoteCoin: 'USDT',
    },
    {
      symbol: 'DELISTEDUSDT',
      contractType: 'LinearPerpetual',
      status: 'Closed',
      baseCoin: 'DELISTED',
      quoteCoin: 'USDT',
    },
    {
      symbol: 'BTCUSD',
      contractType: 'InversePerpetual',
      status: 'Trading',
      baseCoin: 'BTC',
      quoteCoin: 'USD',
    },
  ]);

  assert.equal(result.length, 2);
  assert.deepEqual(
    result.map((r) => r.symbol),
    ['BTCUSDT', 'ETHPERP']
  );
  assert.equal(result[0].tickSize, 0.1);
  assert.equal(result[0].maxLeverage, 150);
});

test('parseRestKlines normalizes newest-first Bybit arrays into ascending candles and computes scroll-back cursor', () => {
  const klines = parseRestKlines([
    ['1700000900000', '101.5', '103.0', '100.5', '102.0', '55', '5610'],
    ['1700000000000', '100.0', '102.0', '99.0', '101.5', '40', '4040'],
  ]);

  assert.equal(klines.length, 2);
  assert.equal(klines[0].time, 1700000000);
  assert.equal(klines[1].time, 1700000900);
  assert.equal(computeNextScrollBackEndMs(klines), 1699999999999);
});

test('parseTickerDelta only includes fields present in delta payload', () => {
  const delta = parseTickerDelta({ symbol: 'SOLUSDT', lastPrice: '188.45', fundingRate: '0.0001' }, 12345);
  assert.equal(delta.symbol, 'SOLUSDT');
  assert.equal(delta.lastPrice, 188.45);
  assert.equal(delta.fundingRate, 0.0001);
  assert.equal(delta.markPrice, undefined);
  assert.equal(delta.updatedAt, 12345);
});

test('topic and interval allowlists reject malformed or unsupported values', () => {
  assert.equal(isValidInterval('15'), true);
  assert.equal(isValidInterval('D'), true);
  assert.equal(isValidInterval('4h'), false);

  assert.equal(isValidBybitTopic('kline.15.BTCUSDT'), true);
  assert.equal(isValidBybitTopic('tickers.ETHUSDT'), true);
  assert.equal(isValidBybitTopic('orderbook.50.SOLUSDT'), true);
  assert.equal(isValidBybitTopic('allLiquidation.BNBUSDT'), true);
  assert.equal(isValidBybitTopic('orderbook.500.BTCUSDT'), false);
  assert.equal(isValidBybitTopic('private.orders'), false);
  assert.equal(isValidBybitTopic('kline.15.btc;drop'), false);
});
