import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CRYPTOCAP_USDTD_INSTRUMENT,
  type BybitPerpInstrument,
} from '../../shared/types.js';
import {
  mergeInstrumentsWithWatchlistFallback,
  rankAndFilterInstruments,
} from '../../src/lib/symbolSearch.js';

function makePerp(symbol: string, quoteCoin = 'USDT'): BybitPerpInstrument {
  const baseCoin = symbol.endsWith(quoteCoin) ? symbol.slice(0, -quoteCoin.length) : symbol;
  return {
    symbol,
    baseCoin,
    quoteCoin,
    settleCoin: quoteCoin,
    contractType: 'LinearPerpetual',
    status: 'Trading',
    tickSize: 0.01,
    priceScale: 2,
    qtyStep: 0.001,
    minOrderQty: 0.001,
    maxLeverage: 50,
    fundingIntervalMinutes: 480,
    launchTime: 0,
    exchange: 'BYBIT',
  };
}

test('rankAndFilterInstruments ranks exact base and symbol matches above substring matches', () => {
  const catalog: BybitPerpInstrument[] = [
    makePerp('POPCATUSDT'),
    makePerp('TOPSUSDT'),
    makePerp('OPULUSDT'),
    makePerp('OPUSDT'),
    makePerp('BTCUSDT'),
    makePerp('BTCUSDC', 'USDC'),
    CRYPTOCAP_USDTD_INSTRUMENT,
  ];

  const opResults = rankAndFilterInstruments(catalog, 'op');
  assert.equal(opResults[0]?.symbol, 'OPUSDT');
  assert.equal(opResults[1]?.symbol, 'OPULUSDT');
  assert.ok(opResults.some((i) => i.symbol === 'POPCATUSDT'));

  const btcResults = rankAndFilterInstruments(catalog, 'btc');
  assert.deepEqual(
    btcResults.map((i) => i.symbol),
    ['BTCUSDT'],
    'Excludes non-USDT quote contracts like BTCUSDC'
  );
});

test('rankAndFilterInstruments respects exchange tabs (all, bybit, cryptocap)', () => {
  const catalog: BybitPerpInstrument[] = [
    makePerp('BTCUSDT'),
    makePerp('ETHUSDT'),
    CRYPTOCAP_USDTD_INSTRUMENT,
  ];

  const bybitOnly = rankAndFilterInstruments(catalog, '', { exchangeFilter: 'bybit' });
  assert.deepEqual(
    bybitOnly.map((i) => i.symbol),
    ['BTCUSDT', 'ETHUSDT']
  );

  const cryptocapOnly = rankAndFilterInstruments(catalog, '', { exchangeFilter: 'cryptocap' });
  assert.deepEqual(
    cryptocapOnly.map((i) => i.symbol),
    ['CRYPTOCAP:USDT.D']
  );

  const usdtDQuery = rankAndFilterInstruments(catalog, 'usdt.d', { exchangeFilter: 'all' });
  assert.equal(usdtDQuery[0]?.symbol, 'CRYPTOCAP:USDT.D');
});

test('mergeInstrumentsWithWatchlistFallback keeps USDT pair search usable before Bybit catalog loads', () => {
  const watchlist = ['BTCUSDT', 'SOLUSDT', 'ETHUSDT', 'CRYPTOCAP:USDT.D'];
  const fallback = mergeInstrumentsWithWatchlistFallback([], watchlist);
  assert.equal(fallback.length, 4);

  const solSearch = rankAndFilterInstruments([], 'sol', { watchlist });
  assert.equal(solSearch[0]?.symbol, 'SOLUSDT');

  const domSearch = rankAndFilterInstruments([], 'dominance', { watchlist });
  assert.equal(domSearch[0]?.symbol, 'CRYPTOCAP:USDT.D');
});
