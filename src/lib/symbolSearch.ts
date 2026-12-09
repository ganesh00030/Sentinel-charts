import {
  CRYPTOCAP_USDTD_INSTRUMENT,
  isCryptocapUsdtD,
  type BybitPerpInstrument,
} from '../../shared/types';

export type SymbolExchangeFilter = 'all' | 'bybit' | 'cryptocap';

/**
 * Builds minimal fallback Bybit Linear Perpetual instrument records from the user's watchlist
 * whenever the live Bybit catalog hasn't hydrated yet (e.g. cold start / transient offline),
 * ensuring USDT pairs search never renders an empty dead-end list.
 */
export function mergeInstrumentsWithWatchlistFallback(
  instruments: readonly BybitPerpInstrument[],
  watchlist: readonly string[]
): BybitPerpInstrument[] {
  if (instruments.length > 0) {
    return instruments as BybitPerpInstrument[];
  }
  const seen = new Set<string>();
  const out: BybitPerpInstrument[] = [];
  for (const rawSym of watchlist) {
    const sym = rawSym.trim().toUpperCase();
    if (!sym || seen.has(sym)) continue;
    seen.add(sym);
    if (isCryptocapUsdtD(sym)) {
      out.push(CRYPTOCAP_USDTD_INSTRUMENT);
    } else if (sym.endsWith('USDT')) {
      out.push({
        symbol: sym,
        baseCoin: sym.slice(0, -4),
        quoteCoin: 'USDT',
        settleCoin: 'USDT',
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
      });
    }
  }
  if (!seen.has(CRYPTOCAP_USDTD_INSTRUMENT.symbol)) {
    out.push(CRYPTOCAP_USDTD_INSTRUMENT);
  }
  return out;
}

function scoreInstrumentMatch(inst: BybitPerpInstrument, q: string): number {
  const sym = inst.symbol.toUpperCase();
  const base = inst.baseCoin.toUpperCase();
  const full = inst.fullName ? inst.fullName.toUpperCase() : '';

  if (sym === q || base === q) return 0;
  if (sym === `${q}USDT`) return 1;
  if (base.startsWith(q)) return 2;
  if (sym.startsWith(q)) return 3;
  if (base.includes(q)) return 4;
  if (sym.includes(q)) return 5;
  if (full.includes(q)) return 6;
  return -1;
}

/**
 * Filters and deterministically ranks Bybit USDT perpetuals & CRYPTOCAP:USDT.D.
 * Exact base/symbol matches (e.g. "OP" -> OPUSDT, "BTC" -> BTCUSDT) always appear first.
 */
export function rankAndFilterInstruments(
  instruments: readonly BybitPerpInstrument[],
  query: string,
  options?: {
    exchangeFilter?: SymbolExchangeFilter;
    limit?: number;
    watchlist?: readonly string[];
  }
): BybitPerpInstrument[] {
  const exchangeFilter = options?.exchangeFilter ?? 'all';
  const limit = options?.limit ?? 80;
  const q = query.trim().toUpperCase();
  const pool =
    options?.watchlist && instruments.length === 0
      ? mergeInstrumentsWithWatchlistFallback(instruments, options.watchlist)
      : instruments;

  const matched: Array<{ inst: BybitPerpInstrument; score: number }> = [];

  for (const inst of pool) {
    const isCryptocap = inst.exchange === 'CRYPTOCAP' || isCryptocapUsdtD(inst.symbol);
    if (exchangeFilter === 'cryptocap') {
      if (!isCryptocap) continue;
    } else if (exchangeFilter === 'bybit') {
      if (isCryptocap || inst.quoteCoin !== 'USDT') continue;
    } else {
      if (!isCryptocap && inst.quoteCoin !== 'USDT') continue;
    }

    if (!q) {
      matched.push({ inst, score: 10 });
      continue;
    }

    const score = scoreInstrumentMatch(inst, q);
    if (score >= 0) {
      matched.push({ inst, score });
    }
  }

  if (q) {
    matched.sort((a, b) => {
      if (a.score !== b.score) return a.score - b.score;
      if (a.inst.symbol.length !== b.inst.symbol.length) {
        return a.inst.symbol.length - b.inst.symbol.length;
      }
      return a.inst.symbol.localeCompare(b.inst.symbol);
    });
  }

  return matched.slice(0, limit).map((item) => item.inst);
}
