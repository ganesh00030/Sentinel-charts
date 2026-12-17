import test from 'node:test';
import assert from 'node:assert/strict';
import type { BybitTicker, WatchlistCollection } from '../../shared/types.ts';
import {
  computeTickerChange24h,
  computeTickerDayChange,
  computeTickerDayChangePcnt,
  createWatchlistSection,
  deleteWatchlistSection,
  formatPriceChange,
  getSortedWatchlistCollectionSymbols,
  getUngroupedWatchlistSymbols,
  moveSymbolToWatchlistSection,
  nextWatchlistSort,
  normalizeWatchlistCollection,
  removeSymbolFromWatchlistCollection,
  renameWatchlistSection,
  resolveAdjacentWatchlistSymbol,
  sortWatchlistSymbols,
  toggleWatchlistSectionCollapsed,
} from '../../src/lib/watchlistSort.ts';
import { shouldAllowHapticTick } from '../../src/lib/nativeBridge.ts';
import { parseFullTicker } from '../bybit/parser.ts';
import {
  getUtcDayStartMs,
  resolvePrevDayCloseFromDailyKlines,
} from '../../shared/dailyBaseline.ts';

function makeTicker(
  symbol: string,
  lastPrice: number,
  price24hPcnt: number,
  prevPrice24h?: number
): BybitTicker {
  return {
    symbol,
    lastPrice,
    markPrice: lastPrice,
    indexPrice: lastPrice,
    price24hPcnt,
    ...(prevPrice24h !== undefined ? { prevPrice24h } : {}),
    highPrice24h: lastPrice * 1.02,
    lowPrice24h: lastPrice * 0.98,
    volume24h: 1000,
    turnover24h: 100000,
    openInterest: 500,
    openInterestValue: 50000,
    fundingRate: 0.0001,
    nextFundingTime: 1700000000000,
    bid1Price: lastPrice,
    ask1Price: lastPrice,
    updatedAt: 1700000000000,
  };
}

test('computeTickerChange24h calculates exact 24h price change from prevPrice24h or price24hPcnt', () => {
  const fromPrev = makeTicker('BTCUSDT', 60493.8, 0.0086, 59978.4);
  assert.ok(Math.abs((computeTickerChange24h(fromPrev) ?? 0) - 515.4) < 1e-6);

  // Fallback derived from lastPrice and fractional 24h % change
  const fromRatio = makeTicker('ETHUSDT', 1675.97, 0.0124);
  const expected = 1675.97 - 1675.97 / 1.0124;
  assert.ok(Math.abs((computeTickerChange24h(fromRatio) ?? 0) - expected) < 1e-6);

  const negative = makeTicker('XRPUSDT', 0.495, -0.01, 0.5);
  assert.ok(Math.abs((computeTickerChange24h(negative) ?? 0) - -0.005) < 1e-9);
  assert.equal(formatPriceChange(-0.005, 3), '-0.005');
  assert.equal(formatPriceChange(515.4, 1), '515.4');
});

test('nextWatchlistSort cycles cleanly across Symbol, Last, Chg, and Chg%', () => {
  let s = nextWatchlistSort(null, 'symbol');
  assert.deepEqual(s, { key: 'symbol', dir: 'asc' });
  s = nextWatchlistSort(s, 'symbol');
  assert.deepEqual(s, { key: 'symbol', dir: 'desc' });
  s = nextWatchlistSort(s, 'symbol');
  assert.equal(s, null);

  let n = nextWatchlistSort(null, 'last');
  assert.deepEqual(n, { key: 'last', dir: 'desc' });
  n = nextWatchlistSort(n, 'last');
  assert.deepEqual(n, { key: 'last', dir: 'asc' });
  n = nextWatchlistSort(n, 'last');
  assert.equal(n, null);
});

test('sortWatchlistSymbols sorts by symbol, last price, 24h change, and 24h % change while keeping missing tickers at bottom', () => {
  const symbols = ['SOLUSDT', 'BTCUSDT', 'ETHUSDT', 'MISSINGUSDT'];
  const tickers: Record<string, BybitTicker> = {
    SOLUSDT: makeTicker('SOLUSDT', 72.05, 0.025, 70.29),    // chg: +1.76, %: +2.5%
    BTCUSDT: makeTicker('BTCUSDT', 60493.8, 0.0086, 59978.4), // chg: +515.4, %: +0.86%
    ETHUSDT: makeTicker('ETHUSDT', 1675.97, -0.012, 1696.33), // chg: -20.36, %: -1.2%
  };

  assert.deepEqual(
    sortWatchlistSymbols(symbols, tickers, null),
    ['SOLUSDT', 'BTCUSDT', 'ETHUSDT', 'MISSINGUSDT']
  );

  assert.deepEqual(
    sortWatchlistSymbols(symbols, tickers, { key: 'symbol', dir: 'asc' }),
    ['BTCUSDT', 'ETHUSDT', 'MISSINGUSDT', 'SOLUSDT']
  );

  assert.deepEqual(
    sortWatchlistSymbols(symbols, tickers, { key: 'symbol', dir: 'desc' }),
    ['SOLUSDT', 'MISSINGUSDT', 'ETHUSDT', 'BTCUSDT']
  );

  assert.deepEqual(
    sortWatchlistSymbols(symbols, tickers, { key: 'last', dir: 'desc' }),
    ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'MISSINGUSDT']
  );

  assert.deepEqual(
    sortWatchlistSymbols(symbols, tickers, { key: 'last', dir: 'asc' }),
    ['SOLUSDT', 'ETHUSDT', 'BTCUSDT', 'MISSINGUSDT']
  );

  assert.deepEqual(
    sortWatchlistSymbols(symbols, tickers, { key: 'chg', dir: 'desc' }),
    ['BTCUSDT', 'SOLUSDT', 'ETHUSDT', 'MISSINGUSDT']
  );

  assert.deepEqual(
    sortWatchlistSymbols(symbols, tickers, { key: 'chgPct', dir: 'desc' }),
    ['SOLUSDT', 'BTCUSDT', 'ETHUSDT', 'MISSINGUSDT']
  );

  assert.deepEqual(
    sortWatchlistSymbols(symbols, tickers, { key: 'chgPct', dir: 'asc' }),
    ['ETHUSDT', 'BTCUSDT', 'SOLUSDT', 'MISSINGUSDT']
  );
});

test('parseFullTicker parses optional prevPrice24h when present on Bybit V5 payload', () => {
  const parsed = parseFullTicker({
    symbol: 'BTCUSDT',
    lastPrice: '60493.8',
    price24hPcnt: '0.0086',
    prevPrice24h: '59978.4',
  });
  assert.ok(parsed);
  assert.equal(parsed.prevPrice24h, 59978.4);
});

test('watchlist section helpers create, rename, collapse, move symbols, and delete sections cleanly', () => {
  let col: WatchlistCollection = {
    id: 'red',
    label: 'Red',
    isRedFlag: true,
    symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'ZECUSDT'],
  };

  col = createWatchlistSection(col, 'PERP', 'sec-perp');
  col = createWatchlistSection(col, '1K POS', 'sec-1k');
  assert.equal(col.sections?.length, 2);
  assert.equal(col.sections?.[0].name, 'PERP');

  col = renameWatchlistSection(col, 'sec-1k', 'IN POS 10K');
  assert.equal(col.sections?.[1].name, 'IN POS 10K');

  col = moveSymbolToWatchlistSection(col, 'BTCUSDT', 'sec-perp');
  col = moveSymbolToWatchlistSection(col, 'ETHUSDT', 'sec-perp');
  col = moveSymbolToWatchlistSection(col, 'ZECUSDT', 'sec-1k');
  assert.deepEqual(getUngroupedWatchlistSymbols(col), ['SOLUSDT']);
  assert.deepEqual(col.sections?.[0].symbols, ['BTCUSDT', 'ETHUSDT']);
  assert.deepEqual(col.sections?.[1].symbols, ['ZECUSDT']);

  // Moving symbol from one section to another removes it from the previous section
  col = moveSymbolToWatchlistSection(col, 'ETHUSDT', 'sec-1k');
  assert.deepEqual(col.sections?.[0].symbols, ['BTCUSDT']);
  assert.deepEqual(col.sections?.[1].symbols, ['ZECUSDT', 'ETHUSDT']);

  // Collapse toggle
  col = toggleWatchlistSectionCollapsed(col, 'sec-perp');
  assert.equal(col.sections?.[0].collapsed, true);

  // Removing a symbol cleans it from both collection and sections
  col = removeSymbolFromWatchlistCollection(col, 'ZECUSDT');
  assert.deepEqual(col.sections?.[1].symbols, ['ETHUSDT']);

  // Deleting a section preserves its symbols in ungrouped top list
  col = deleteWatchlistSection(col, 'sec-perp');
  assert.equal(col.sections?.length, 1);
  assert.deepEqual(getUngroupedWatchlistSymbols(col), ['BTCUSDT', 'SOLUSDT']);

  // Normalization strips invalid/duplicate symbols across sections
  const normalized = normalizeWatchlistCollection({
    ...col,
    symbols: ['BTCUSDT', 'ETHUSDT', 'BTCUSDT'],
    sections: [
      { id: 'a', name: 'TA', symbols: ['ETHUSDT', 'GHOSTUSDT'] },
      { id: 'b', name: 'Dup', symbols: ['ETHUSDT'] },
    ],
  });
  assert.deepEqual(normalized.symbols, ['BTCUSDT', 'ETHUSDT']);
  assert.deepEqual(normalized.sections?.[0].symbols, ['ETHUSDT']);
  assert.deepEqual(normalized.sections?.[1].symbols, []);
});

test('Watchlist 1 defaults to all 76 USDT pairs from Events Watchlist and auto-upgrades legacy 4-pair default', async () => {
  const {
    DEFAULT_WATCHLIST_COLLECTIONS,
    DEFAULT_WATCHLIST_SYMBOLS,
    LEGACY_DEFAULT_WATCHLIST_SYMBOLS,
    upgradeDefaultWatchlistCollectionsIfNeeded,
    upgradeDefaultWatchlistSymbolsIfNeeded,
  } = await import('../../shared/types.ts');
  const { DEFAULT_ALERTS_WATCHLIST } = await import('../../src/lib/smcSentinelConfig.ts');

  assert.equal(DEFAULT_WATCHLIST_SYMBOLS.length, 76);
  assert.deepEqual([...DEFAULT_WATCHLIST_SYMBOLS], DEFAULT_ALERTS_WATCHLIST);

  const list1 = DEFAULT_WATCHLIST_COLLECTIONS.find((c) => c.id === 'list-1');
  assert.ok(list1);
  assert.deepEqual(list1.symbols, DEFAULT_ALERTS_WATCHLIST);

  // Legacy 4-pair default upgrades automatically to all 74 USDT pairs
  const upgradedSyms = upgradeDefaultWatchlistSymbolsIfNeeded([...LEGACY_DEFAULT_WATCHLIST_SYMBOLS]);
  assert.equal(upgradedSyms.upgraded, true);
  assert.deepEqual(upgradedSyms.symbols, DEFAULT_ALERTS_WATCHLIST);

  const upgradedCols = upgradeDefaultWatchlistCollectionsIfNeeded([
    { id: 'red', label: 'Red', isRedFlag: true, symbols: ['BTCUSDT'] },
    { id: 'list-1', label: '1', symbols: [...LEGACY_DEFAULT_WATCHLIST_SYMBOLS] },
  ]);
  assert.equal(upgradedCols.upgraded, true);
  assert.deepEqual(
    upgradedCols.collections.find((c) => c.id === 'list-1')?.symbols,
    DEFAULT_ALERTS_WATCHLIST
  );

  // Custom user Watchlist 1 is never overwritten
  const customCols = upgradeDefaultWatchlistCollectionsIfNeeded([
    { id: 'list-1', label: '1', symbols: ['BTCUSDT', 'HYPEUSDT', 'CRYPTOCAP:USDT.D'] },
  ]);
  assert.equal(customCols.upgraded, false);
  assert.deepEqual(customCols.collections[0].symbols, [
    'BTCUSDT',
    'HYPEUSDT',
    'CRYPTOCAP:USDT.D',
  ]);

  // Missing Watchlist 1 (e.g. deleted or omitted in synced workspace) is automatically restored after Red Flag
  const missingList1 = upgradeDefaultWatchlistCollectionsIfNeeded([
    { id: 'red', label: 'Red', isRedFlag: true, symbols: ['BTCUSDT'] },
    { id: 'list-2', label: '2', symbols: ['XRPUSDT', 'DOGEUSDT'] },
  ]);
  assert.equal(missingList1.upgraded, true);
  assert.equal(missingList1.collections[0].id, 'red');
  assert.equal(missingList1.collections[1].id, 'list-1');
  assert.equal(missingList1.collections[1].label, '1');
  assert.deepEqual(missingList1.collections[1].symbols, DEFAULT_ALERTS_WATCHLIST);
  assert.equal(missingList1.collections[2].id, 'list-2');

  // Empty or blank-labeled Watchlist 1 restores label '1' and all 74 default pairs
  const emptyList1 = upgradeDefaultWatchlistCollectionsIfNeeded([
    { id: 'list-1', label: '', symbols: [] },
  ]);
  assert.equal(emptyList1.upgraded, true);
  assert.equal(emptyList1.collections[0].label, '1');
  assert.deepEqual(emptyList1.collections[0].symbols, DEFAULT_ALERTS_WATCHLIST);

  // Reordered legacy 4-pair default also upgrades cleanly
  const reorderedLegacy = upgradeDefaultWatchlistSymbolsIfNeeded([
    'SOLUSDT',
    'BTCUSDT',
    'BNBUSDT',
    'ETHUSDT',
  ]);
  assert.equal(reorderedLegacy.upgraded, true);
  assert.deepEqual(reorderedLegacy.symbols, DEFAULT_ALERTS_WATCHLIST);

  // Watchlist 1 corrupted by an earlier bug that saved Red List / List 2 / List 3 symbols into list-1 auto-recovers
  const redCorrupted = upgradeDefaultWatchlistCollectionsIfNeeded([
    { id: 'red', label: 'Red', isRedFlag: true, symbols: ['BTCUSDT', 'SOLUSDT'] },
    { id: 'list-1', label: '1', symbols: ['BTCUSDT', 'SOLUSDT'] },
    { id: 'list-2', label: '2', symbols: ['XRPUSDT', 'DOGEUSDT', 'SUIUSDT', 'AVAXUSDT'] },
  ]);
  assert.equal(redCorrupted.upgraded, true);
  assert.deepEqual(
    redCorrupted.collections.find((c) => c.id === 'list-1')?.symbols,
    DEFAULT_ALERTS_WATCHLIST
  );

  const list2Corrupted = upgradeDefaultWatchlistCollectionsIfNeeded([
    { id: 'red', label: 'Red', isRedFlag: true, symbols: ['BTCUSDT'] },
    { id: 'list-1', label: '1', symbols: ['PEPEUSDT', 'WIFUSDT', 'BONKUSDT'] },
    { id: 'list-2', label: '2', symbols: ['BONKUSDT', 'PEPEUSDT', 'WIFUSDT'] },
  ]);
  assert.equal(list2Corrupted.upgraded, true);
  assert.deepEqual(
    list2Corrupted.collections.find((c) => c.id === 'list-1')?.symbols,
    DEFAULT_ALERTS_WATCHLIST
  );

  const starterCorruptedStandalone = upgradeDefaultWatchlistCollectionsIfNeeded([
    { id: 'list-1', label: '1', symbols: ['XRPUSDT', 'DOGEUSDT', 'SUIUSDT', 'AVAXUSDT'] },
  ]);
  assert.equal(starterCorruptedStandalone.upgraded, true);
  assert.deepEqual(
    starterCorruptedStandalone.collections.find((c) => c.id === 'list-1')?.symbols,
    DEFAULT_ALERTS_WATCHLIST
  );
});

test('getSortedWatchlistCollectionSymbols orders ungrouped and section symbols by the last selected sort for mobile roller', () => {
  const col: WatchlistCollection = {
    id: 'list-1',
    label: '1',
    symbols: ['SOLUSDT', 'BTCUSDT', 'ETHUSDT', 'XRPUSDT'],
    sections: [{ id: 'majors', name: 'Majors', symbols: ['ETHUSDT', 'BTCUSDT'] }],
  };
  const tickers: Record<string, BybitTicker> = {
    SOLUSDT: makeTicker('SOLUSDT', 72.05, 0.05),
    XRPUSDT: makeTicker('XRPUSDT', 0.52, -0.02),
    ETHUSDT: makeTicker('ETHUSDT', 1675.97, 0.01),
    BTCUSDT: makeTicker('BTCUSDT', 60493.8, 0.03),
  };

  // Custom order (no sort): ungrouped first in original order, then sections
  assert.deepEqual(getSortedWatchlistCollectionSymbols(col, tickers, null), [
    'SOLUSDT',
    'XRPUSDT',
    'ETHUSDT',
    'BTCUSDT',
  ]);

  // Sorted by 24h % desc: applies within ungrouped and within each section
  assert.deepEqual(
    getSortedWatchlistCollectionSymbols(col, tickers, { key: 'chgPct', dir: 'desc' }),
    ['SOLUSDT', 'XRPUSDT', 'BTCUSDT', 'ETHUSDT']
  );

  // Sorted by Last asc
  assert.deepEqual(
    getSortedWatchlistCollectionSymbols(col, tickers, { key: 'last', dir: 'asc' }),
    ['XRPUSDT', 'SOLUSDT', 'ETHUSDT', 'BTCUSDT']
  );
});

test('shouldAllowHapticTick enforces cooldown throttling to prevent excessive mobile vibration', () => {
  assert.equal(shouldAllowHapticTick(1000, 0, 120), true);
  assert.equal(shouldAllowHapticTick(1050, 1000, 120), false);
  assert.equal(shouldAllowHapticTick(1119, 1000, 120), false);
  assert.equal(shouldAllowHapticTick(1120, 1000, 120), true);
});

test('filterWatchlistUsdtPairs keeps strictly USDT pairs from selected watchlist in sorted order', async () => {
  const { filterWatchlistUsdtPairs } = await import('../../src/lib/mobileWheel.ts');
  const mixed = [
    'BNBUSDT',
    'CRYPTOCAP:USDT.D',
    'XRPUSDT',
    'BTCUSD',
    'DOGEUSDT',
    'XRPUSDT',
    'SOLUSDC',
    'HYPEUSDT',
  ];
  assert.deepEqual(filterWatchlistUsdtPairs(mixed), [
    'BNBUSDT',
    'XRPUSDT',
    'DOGEUSDT',
    'HYPEUSDT',
  ]);
});

test('filterFavoriteTimeframes returns only favorite timeframes with full human-readable overlay labels', async () => {
  const { filterFavoriteTimeframes } = await import('../../src/lib/mobileWheel.ts');
  const { INTERVAL_LONG_LABELS } = await import('../../src/lib/format.ts');
  const { BYBIT_INTERVALS } = await import('../../shared/types.ts');

  const favorites = filterFavoriteTimeframes(['D', '15', '240', '60', '5']);
  assert.deepEqual(favorites, ['5', '15', '60', '240', 'D']);
  assert.equal(INTERVAL_LONG_LABELS['5'], '5 minutes');
  assert.equal(INTERVAL_LONG_LABELS['60'], '1 hour');
  assert.equal(INTERVAL_LONG_LABELS['240'], '4 hours');
  assert.equal(INTERVAL_LONG_LABELS['D'], '1 day');

  for (const tf of BYBIT_INTERVALS) {
    assert.ok(INTERVAL_LONG_LABELS[tf] && INTERVAL_LONG_LABELS[tf].length > 0);
  }
});

test('computeWheelDrumSlots renders 7-slot 3D perspective curve without duplicate items on short lists', async () => {
  const { computeWheelDrumSlots } = await import('../../src/lib/mobileWheel.ts');

  const pairs = ['ETHUSDT', 'SOLUSDT', 'XRPUSDT', 'BNBUSDT', 'DOGEUSDT', 'ZECUSDT', 'HYPEUSDT'];
  const slots = computeWheelDrumSlots(pairs, 3, true, 3);
  assert.equal(slots.length, 7);
  assert.deepEqual(
    slots.map((s) => s.item),
    pairs
  );

  const center = slots.find((s) => s.slotOffset === 0)!;
  const near = slots.find((s) => s.slotOffset === 1)!;
  const mid = slots.find((s) => s.slotOffset === 2)!;
  const far = slots.find((s) => s.slotOffset === 3)!;
  assert.equal(center.isCenter, true);
  assert.equal(center.scale, 1);
  assert.equal(center.opacity, 1);
  assert.ok(center.scale > near.scale && near.scale > mid.scale && mid.scale > far.scale);
  assert.ok(center.opacity > near.opacity && near.opacity > mid.opacity && mid.opacity > far.opacity);
  assert.ok(near.translateY > 0 && mid.translateY > near.translateY && far.translateY > mid.translateY);

  // Short circular favorite list (5 items) never duplicates an item in the same drum view
  const shortFavs = ['5', '15', '60', '240', 'D'];
  const shortSlots = computeWheelDrumSlots(shortFavs, 0, true, 3);
  assert.equal(shortSlots.length, 5);
  assert.equal(new Set(shortSlots.map((s) => s.item)).size, 5);
  assert.equal(shortSlots.find((s) => s.slotOffset === 0)?.item, '5');
  assert.equal(shortSlots.find((s) => s.slotOffset === -1)?.item, 'D');
});

test('resolvePrevDayCloseFromDailyKlines aligns strictly to UTC 00:00 Day candle boundary', () => {
  const nowMs = Date.UTC(2026, 11, 15, 4, 30, 0); // 2026-12-15 04:30 UTC
  const todayStart = getUtcDayStartMs(nowMs);
  assert.equal(todayStart, Date.UTC(2026, 11, 15, 0, 0, 0));

  const prevStart = todayStart - 86_400_000;
  const twoBars = [
    {
      time: prevStart / 1000,
      startTimeMs: prevStart,
      open: 1469.64,
      high: 1480,
      low: 1370,
      close: 1383.68,
      volume: 100,
      turnover: 1000,
    },
    {
      time: todayStart / 1000,
      startTimeMs: todayStart,
      open: 1383.7,
      high: 1390,
      low: 1372,
      close: 1375.84,
      volume: 50,
      turnover: 500,
    },
  ];
  assert.equal(resolvePrevDayCloseFromDailyKlines(twoBars, nowMs), 1383.68);

  // Immediately after UTC midnight before today's candle arrives: picks latest closed candle
  assert.equal(resolvePrevDayCloseFromDailyKlines([twoBars[0]], nowMs), 1383.68);

  // New listing with only today's candle: falls back to today's open
  assert.equal(resolvePrevDayCloseFromDailyKlines([twoBars[1]], nowMs), 1383.7);
});

test('computeTickerDayChange and computeTickerDayChangePcnt prefer prevDayClose over rolling 24h and drive sorting', () => {
  // ETH rolling 24h was -6.38% (prevPrice24h=1469.64), while UTC Day candle is -0.57% (prevDayClose=1383.68)
  const eth: BybitTicker = {
    ...makeTicker('ETHUSDT', 1375.84, -0.0638, 1469.64),
    prevDayClose: 1383.68,
  };
  const btc: BybitTicker = {
    ...makeTicker('BTCUSDT', 44797.2, -0.0511, 47209.16),
    prevDayClose: 45718.9,
  };
  const fallbackOnly = makeTicker('SOLUSDT', 55.01, -0.0476, 57.76);

  assert.ok(Math.abs((computeTickerDayChange(eth) ?? 0) - -7.84) < 1e-6);
  assert.ok(Math.abs(((computeTickerDayChangePcnt(eth) ?? 0) * 100) - -0.566605) < 1e-4);

  assert.ok(Math.abs((computeTickerDayChange(btc) ?? 0) - -921.7) < 1e-6);
  assert.ok(Math.abs(((computeTickerDayChangePcnt(btc) ?? 0) * 100) - -2.016015) < 1e-4);

  // Fallback when prevDayClose has not hydrated yet
  assert.ok(Math.abs((computeTickerDayChange(fallbackOnly) ?? 0) - -2.75) < 1e-6);
  assert.equal(computeTickerDayChangePcnt(fallbackOnly), -0.0476);

  // Watchlist sort by chgPct uses Day-candle % (-0.57% ETH > -2.02% BTC > -4.76% SOL)
  const tickers: Record<string, BybitTicker> = {
    BTCUSDT: btc,
    SOLUSDT: fallbackOnly,
    ETHUSDT: eth,
  };
  assert.deepEqual(
    sortWatchlistSymbols(['BTCUSDT', 'SOLUSDT', 'ETHUSDT'], tickers, { key: 'chgPct', dir: 'desc' }),
    ['ETHUSDT', 'BTCUSDT', 'SOLUSDT']
  );
  // Watchlist sort by chg uses Day-candle change (-7.84 ETH > -921.7 BTC)
  assert.deepEqual(
    sortWatchlistSymbols(['BTCUSDT', 'ETHUSDT'], tickers, { key: 'chg', dir: 'desc' }),
    ['ETHUSDT', 'BTCUSDT']
  );
});

test('BybitRestClient.getTickers with includePrevDayClose enriches and caches UTC Day baseline once per day', async () => {
  const { BybitRestClient } = await import('../bybit/restClient.ts');
  const originalFetch = globalThis.fetch;
  let klineFetchCount = 0;

  const todayStart = getUtcDayStartMs(Date.now());
  const prevStart = todayStart - 86_400_000;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/v5/market/kline')) {
      klineFetchCount += 1;
      return new Response(
        JSON.stringify({
          retCode: 0,
          retMsg: 'OK',
          time: Date.now(),
          result: {
            list: [
              [String(todayStart), '1383.68', '1390', '1370', '1375.84', '100', '137584'],
              [String(prevStart), '1469.64', '1475', '1375', '1383.68', '200', '280000'],
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        retCode: 0,
        retMsg: 'OK',
        time: Date.now(),
        result: {
          list: [
            {
              symbol: 'ETHUSDT',
              lastPrice: '1375.84',
              markPrice: '1375.84',
              indexPrice: '1375.84',
              price24hPcnt: '-0.0638',
              prevPrice24h: '1469.64',
              highPrice24h: '1475',
              lowPrice24h: '1370',
              turnover24h: '500000',
              volume24h: '350',
              openInterest: '1000',
              openInterestValue: '1375840',
              fundingRate: '0.0001',
              nextFundingTime: String(Date.now() + 3600_000),
              bid1Price: '1375.8',
              ask1Price: '1375.9',
            },
          ],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  try {
    const client = new BybitRestClient();
    const first = await client.getTickers(['ETHUSDT'], { includePrevDayClose: true });
    assert.equal(first.length, 1);
    assert.equal(first[0].prevDayClose, 1383.68);
    assert.equal(klineFetchCount, 1);

    // Subsequent call within same UTC day reuses cached prevDayClose without extra kline requests
    const second = await client.getTickers(['ETHUSDT'], { includePrevDayClose: true });
    assert.equal(second[0].prevDayClose, 1383.68);
    assert.equal(klineFetchCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('resolveAdjacentWatchlistSymbol steps down/up through present watchlist and wraps cleanly', () => {
  const ordered = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];

  // Spacebar / ArrowDown -> below ticker
  assert.equal(resolveAdjacentWatchlistSymbol(ordered, 'BTCUSDT', 'next'), 'ETHUSDT');
  assert.equal(resolveAdjacentWatchlistSymbol(ordered, 'ETHUSDT', 'next'), 'SOLUSDT');
  // Wraps from bottom back to top
  assert.equal(resolveAdjacentWatchlistSymbol(ordered, 'BNBUSDT', 'next'), 'BTCUSDT');

  // ArrowUp -> above ticker
  assert.equal(resolveAdjacentWatchlistSymbol(ordered, 'SOLUSDT', 'prev'), 'ETHUSDT');
  // Wraps from top to bottom
  assert.equal(resolveAdjacentWatchlistSymbol(ordered, 'BTCUSDT', 'prev'), 'BNBUSDT');

  // Symbol not in current watchlist jumps to top (next) or bottom (prev)
  assert.equal(resolveAdjacentWatchlistSymbol(ordered, 'XRPUSDT', 'next'), 'BTCUSDT');
  assert.equal(resolveAdjacentWatchlistSymbol(ordered, 'XRPUSDT', 'prev'), 'BNBUSDT');

  // Empty or single matching symbol returns null
  assert.equal(resolveAdjacentWatchlistSymbol([], 'BTCUSDT', 'next'), null);
  assert.equal(resolveAdjacentWatchlistSymbol(['BTCUSDT'], 'BTCUSDT', 'next'), null);
  assert.equal(resolveAdjacentWatchlistSymbol(['BTCUSDT'], 'BTCUSDT', 'prev'), null);
});

test('Watchlist 1 defaults to Symbol A-Z while preserving explicit overrides and custom order for other watchlists', async () => {
  const {
    DEFAULT_WATCHLIST_1_SORT,
    getDefaultWatchlistSortForId,
    resolveWatchlistSortForId,
  } = await import('../../src/lib/watchlistSort.ts');

  assert.deepEqual(DEFAULT_WATCHLIST_1_SORT, { key: 'symbol', dir: 'asc' });
  assert.deepEqual(getDefaultWatchlistSortForId('list-1'), { key: 'symbol', dir: 'asc' });
  assert.equal(getDefaultWatchlistSortForId('list-2'), null);
  assert.equal(getDefaultWatchlistSortForId('red'), null);

  // Unconfigured map resolves list-1 to Symbol A-Z and other lists to null
  assert.deepEqual(resolveWatchlistSortForId({}, 'list-1'), { key: 'symbol', dir: 'asc' });
  assert.equal(resolveWatchlistSortForId({}, 'list-2'), null);
  assert.equal(resolveWatchlistSortForId({}, 'red'), null);

  // Explicit user toggle to null (custom order) or chgPct desc on list-1 overrides default
  assert.equal(resolveWatchlistSortForId({ 'list-1': null }, 'list-1'), null);
  assert.deepEqual(
    resolveWatchlistSortForId({ 'list-1': { key: 'chgPct', dir: 'desc' } }, 'list-1'),
    { key: 'chgPct', dir: 'desc' }
  );
});

test('mapEpochSecToX returns null and resolveVisibleSmcResult clears stale SMC during symbol or timeframe transitions', async () => {
  const { mapEpochSecToX } = await import('../../src/chart/velaPlugins.ts');
  const { resolveVisibleSmcResult } = await import('../../src/chart/useSmcWorker.ts');

  const fakeCoords = {
    barCount: 0,
    barInterval: 900_000,
    logicalToX: () => 500,
    timeToX: () => 500,
  } as unknown as Parameters<typeof mapEpochSecToX>[0];

  // Empty klines or empty Vela CoordinateSystem must never collapse timestamps onto logical 0
  assert.equal(mapEpochSecToX(fakeCoords, 1700000000, []), null);
  const twoKlines = [
    { time: 1700000000, startTimeMs: 1700000000_000, open: 100, high: 105, low: 95, close: 102, volume: 10, turnover: 1000 },
    { time: 1700000900, startTimeMs: 1700000900_000, open: 102, high: 106, low: 101, close: 104, volume: 12, turnover: 1200 },
  ];
  assert.equal(mapEpochSecToX(fakeCoords, 1700000000, twoKlines), null);

  const readyCoords = { ...fakeCoords, barCount: 2 } as Parameters<typeof mapEpochSecToX>[0];
  assert.equal(mapEpochSecToX(readyCoords, 1700000000, twoKlines), 500);

  const { computeSmcAnalysis } = await import('../../src/chart/smc.ts');
  const fakeSmc = computeSmcAnalysis([]);

  assert.equal(
    resolveVisibleSmcResult(true, 0, 'BTCUSDT:15', { marketKey: 'BTCUSDT:15', result: fakeSmc }),
    null
  );
  assert.equal(
    resolveVisibleSmcResult(true, 500, 'ETHUSDT:60', { marketKey: 'BTCUSDT:15', result: fakeSmc }),
    null
  );
  assert.equal(
    resolveVisibleSmcResult(true, 500, 'ETHUSDT:60', { marketKey: 'ETHUSDT:60', result: fakeSmc }),
    fakeSmc
  );
});
