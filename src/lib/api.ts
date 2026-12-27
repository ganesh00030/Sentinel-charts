import {
  CRYPTOCAP_USDTD_INSTRUMENT,
  CRYPTOCAP_USDTD_SYMBOL,
  isCryptocapUsdtD,
  normalizeBybitAccountSlot,
  type AiChartBotRequest,
  type AiChartBotResponse,
  type AlertConditionType,
  type AlertLogRecord,
  type AlertRuleRecord,
  type AnalysisNoteRecord,
  type AuthResponse,
  type BybitAccountEnvironment,
  type BybitAccountSlot,
  type BybitInterval,
  type BybitKline,
  type BybitPerpInstrument,
  type BybitTicker,
  type BybitTradeDashboard,
  type BybitTradePrint,
  type BybitTradeStatus,
  type NotificationSettings,
  type TrendlineAlertGeometry,
  type PaperAccountState,
  type PlaceBybitOrderRequest,
  type SmcEventConfigPayload,
  type SmcSentinelAlertRule,
  type UserProfile,
  type WatchlistResponse,
} from '../../shared/types';

import {
  clearNativeAuthToken,
  getApiBaseUrl,
  getNativeAuthToken,
  isNativeAndroid,
  resolveApiUrl,
} from './nativeBridge';
import {
  getUtcDayStartMs,
  resolvePrevDayCloseFromDailyKlines,
} from '../../shared/dailyBaseline';
import {
  computeNextScrollBackEndMs,
  parseFullTicker,
  parseLinearPerpInstruments,
  parseRestKlines,
  parseRestRecentTrades,
  type RawBybitInstrument,
  type RawBybitTicker,
} from '../../server/bybit/parser';

// Stored strictly in memory (never localStorage/sessionStorage) for secure Bearer auth.
let accessToken: string | null = null;
let sessionRefreshHandler: (() => Promise<string | null>) | null = null;
let inFlightSessionRefresh: Promise<string | null> | null = null;
let bybitVaultRestoreHandler: ((slot: BybitAccountSlot) => Promise<boolean>) | null = null;
const inFlightBybitVaultRestoreBySlot = new Map<BybitAccountSlot, Promise<boolean>>();
const BYBIT_MARKET_FALLBACK_COOLDOWN_MS = 60_000;
let bybitMarketFallbackUntilMs = 0;

function markBybitMarketFallback(): void {
  bybitMarketFallbackUntilMs = Date.now() + BYBIT_MARKET_FALLBACK_COOLDOWN_MS;
}

function clearBybitMarketFallback(): void {
  bybitMarketFallbackUntilMs = 0;
}

export function getBybitMarketFallbackState(nowMs = Date.now()): {
  inFallback: boolean;
  fallbackUntilMs: number;
} {
  return {
    inFallback: nowMs < bybitMarketFallbackUntilMs,
    fallbackUntilMs: bybitMarketFallbackUntilMs,
  };
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function registerSessionRefreshHandler(handler: (() => Promise<string | null>) | null): void {
  sessionRefreshHandler = handler;
}

export function registerBybitVaultRestoreHandler(
  handler: ((slot: BybitAccountSlot) => Promise<boolean>) | null
): void {
  bybitVaultRestoreHandler = handler;
}

async function runSessionRefresh(): Promise<string | null> {
  if (!sessionRefreshHandler) return null;
  if (!inFlightSessionRefresh) {
    inFlightSessionRefresh = sessionRefreshHandler()
      .then((nextToken) => {
        if (nextToken) {
          accessToken = nextToken;
        }
        return nextToken;
      })
      .catch(() => null)
      .finally(() => {
        inFlightSessionRefresh = null;
      });
  }
  return inFlightSessionRefresh;
}

export async function triggerSessionRefresh(): Promise<string | null> {
  return runSessionRefresh();
}

function extractTradeSlotFromRequest(path: string, init: RequestInit): BybitAccountSlot {
  const qIdx = path.indexOf('?');
  if (qIdx >= 0) {
    const params = new URLSearchParams(path.slice(qIdx + 1));
    const qSlot = params.get('accountSlot') ?? params.get('account');
    if (qSlot) return normalizeBybitAccountSlot(qSlot);
  }
  if (typeof init.body === 'string' && init.body.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(init.body) as { accountSlot?: unknown };
      if (parsed && typeof parsed.accountSlot === 'string') {
        return normalizeBybitAccountSlot(parsed.accountSlot);
      }
    } catch {
      // ignore non-JSON bodies
    }
  }
  return 'bybit_1';
}

async function runBybitVaultRestore(slot: BybitAccountSlot): Promise<boolean> {
  if (!bybitVaultRestoreHandler) return false;
  const normSlot = normalizeBybitAccountSlot(slot);
  let job = inFlightBybitVaultRestoreBySlot.get(normSlot);
  if (!job) {
    job = bybitVaultRestoreHandler(normSlot)
      .catch(() => false)
      .finally(() => {
        inFlightBybitVaultRestoreBySlot.delete(normSlot);
      });
    inFlightBybitVaultRestoreBySlot.set(normSlot, job);
  }
  return job;
}

function isProtectedApiPath(path: string): boolean {
  return (
    path.startsWith('/api/trade') ||
    path.startsWith('/api/user') ||
    path.startsWith('/api/alerts') ||
    path.startsWith('/api/notes') ||
    path.startsWith('/api/drawings') ||
    path.startsWith('/api/smc')
  );
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly suggestedEnvironment?: BybitAccountEnvironment;

  constructor(
    message: string,
    status: number,
    code?: string,
    suggestedEnvironment?: BybitAccountEnvironment
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.suggestedEnvironment = suggestedEnvironment;
  }
}

async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
  hasRetriedAuth = false,
  hasRetriedBybitVault = false
): Promise<T> {
  if (isNativeAndroid() && !getApiBaseUrl()) {
    throw new Error('Backend server URL (VITE_API_BASE_URL) is not configured for this APK.');
  }

  if (!accessToken && !hasRetriedAuth && sessionRefreshHandler && isProtectedApiPath(path)) {
    await runSessionRefresh();
  }

  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  const response = await fetch(resolveApiUrl(path), { ...init, headers });

  if (
    response.status === 401 &&
    !hasRetriedAuth &&
    sessionRefreshHandler &&
    !path.startsWith('/api/auth/')
  ) {
    const refreshed = await runSessionRefresh();
    if (refreshed) {
      return apiFetch<T>(path, init, true, hasRetriedBybitVault);
    }
  }

  const contentType = response.headers.get('content-type') || '';
  const rawText = await response.text().catch(() => '');
  let data: Record<string, unknown> = {};
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object') {
        data = parsed as Record<string, unknown>;
      }
    } catch {
      if (response.ok && !contentType.toLowerCase().includes('application/json')) {
        throw new Error(`Unexpected non-JSON response (${response.status})`);
      }
    }
  }

  if (!response.ok) {
    const message = typeof data.error === 'string' ? data.error : `Request failed (${response.status})`;
    const code = typeof data.code === 'string' ? data.code : undefined;

    if (
      response.status === 400 &&
      code === 'BYBIT_NOT_CONNECTED' &&
      !hasRetriedBybitVault &&
      bybitVaultRestoreHandler &&
      path.startsWith('/api/trade/') &&
      !path.startsWith('/api/trade/credentials') &&
      !path.startsWith('/api/trade/status') &&
      !path.startsWith('/api/trade/accounts')
    ) {
      const slot =
        typeof data.accountSlot === 'string'
          ? normalizeBybitAccountSlot(data.accountSlot)
          : extractTradeSlotFromRequest(path, init);
      const restored = await runBybitVaultRestore(slot);
      if (restored) {
        return apiFetch<T>(path, init, hasRetriedAuth, true);
      }
    }

    const rawEnv = data.suggestedEnvironment;
    const suggestedEnvironment: BybitAccountEnvironment | undefined =
      rawEnv === 'mainnet' || rawEnv === 'demo' || rawEnv === 'testnet' ? rawEnv : undefined;
    throw new ApiError(message, response.status, code, suggestedEnvironment);
  }
  return data as T;
}

const DIRECT_BYBIT_PUBLIC_BASES = ['https://api.bybit.com', 'https://api.bytick.com'];
let preferredBybitBaseIdx = 0;
let cachedDirectInstruments: { list: BybitPerpInstrument[]; fetchedAt: number } | null = null;
const DIRECT_INSTRUMENTS_TTL_MS = 15 * 60 * 1000;

const PREV_DAY_CLOSE_STORAGE_KEY = 'sentinel_prev_day_close_v1';
const PREV_DAY_CLOSE_RETRY_COOLDOWN_MS = 60_000;
let prevDayCloseStore: { utcDayStartMs: number; baselines: Map<string, number> } | null = null;
const prevDayCloseRetryAfter = new Map<string, number>();
const prevDayCloseInFlight = new Map<string, Promise<number | null>>();

function getPrevDayCloseStore(nowMs = Date.now()): {
  utcDayStartMs: number;
  baselines: Map<string, number>;
} {
  const currentDayMs = getUtcDayStartMs(nowMs);
  if (prevDayCloseStore && prevDayCloseStore.utcDayStartMs === currentDayMs) {
    return prevDayCloseStore;
  }

  const baselines = new Map<string, number>();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(PREV_DAY_CLOSE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          utcDayStartMs?: number;
          baselines?: Record<string, unknown>;
        } | null;
        if (parsed && parsed.utcDayStartMs === currentDayMs && parsed.baselines) {
          for (const [sym, val] of Object.entries(parsed.baselines)) {
            if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
              baselines.set(sym, val);
            }
          }
        }
      }
    }
  } catch {
    // Ignore storage read errors
  }

  prevDayCloseStore = { utcDayStartMs: currentDayMs, baselines };
  prevDayCloseRetryAfter.clear();
  return prevDayCloseStore;
}

function persistPrevDayCloseStore(): void {
  if (!prevDayCloseStore) return;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(
        PREV_DAY_CLOSE_STORAGE_KEY,
        JSON.stringify({
          utcDayStartMs: prevDayCloseStore.utcDayStartMs,
          baselines: Object.fromEntries(prevDayCloseStore.baselines.entries()),
        })
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedPrevDayClose(symbol: string, nowMs = Date.now()): number | undefined {
  const norm = symbol.trim().toUpperCase();
  if (!norm || isCryptocapUsdtD(norm)) return undefined;
  return getPrevDayCloseStore(nowMs).baselines.get(norm);
}

export function cachePrevDayCloseEntries(
  entries: ReadonlyArray<readonly [string, number]>,
  nowMs = Date.now()
): void {
  if (entries.length === 0) return;
  const store = getPrevDayCloseStore(nowMs);
  let dirty = false;
  for (const [rawSym, val] of entries) {
    const sym = rawSym.trim().toUpperCase();
    if (!sym || isCryptocapUsdtD(sym)) continue;
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      if (store.baselines.get(sym) !== val) {
        store.baselines.set(sym, val);
        dirty = true;
      }
    }
  }
  if (dirty) {
    persistPrevDayCloseStore();
  }
}

async function fetchBybitPublicJson<T>(pathWithQuery: string, timeoutMs = 6_000): Promise<T> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < DIRECT_BYBIT_PUBLIC_BASES.length; attempt += 1) {
    const idx = (preferredBybitBaseIdx + attempt) % DIRECT_BYBIT_PUBLIC_BASES.length;
    const base = DIRECT_BYBIT_PUBLIC_BASES[idx];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${base}${pathWithQuery}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`Bybit direct HTTP ${res.status}`);
      }
      const json = (await res.json()) as { retCode?: number; retMsg?: string; result?: T };
      if (json.retCode !== 0 || !json.result) {
        throw new Error(`Bybit direct retCode ${json.retCode}: ${json.retMsg ?? 'error'}`);
      }
      preferredBybitBaseIdx = idx;
      clearBybitMarketFallback();
      return json.result;
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  markBybitMarketFallback();
  throw lastErr instanceof Error ? lastErr : new Error('Direct Bybit request failed');
}

export async function fetchInstruments(search = '', quote = ''): Promise<{
  exchange: string;
  count: number;
  instruments: BybitPerpInstrument[];
}> {
  const normSearch = search.trim().toUpperCase();
  const normQuote = quote.trim().toUpperCase();

  try {
    const now = Date.now();
    let allInstruments: BybitPerpInstrument[];
    if (cachedDirectInstruments && now - cachedDirectInstruments.fetchedAt < DIRECT_INSTRUMENTS_TTL_MS) {
      allInstruments = cachedDirectInstruments.list;
    } else {
      const result = await fetchBybitPublicJson<{ list?: RawBybitInstrument[] }>(
        '/v5/market/instruments-info?category=linear&limit=1000'
      );
      allInstruments = parseLinearPerpInstruments(Array.isArray(result.list) ? result.list : []);
      if (allInstruments.length > 0) {
        cachedDirectInstruments = { list: allInstruments, fetchedAt: now };
      }
    }
    let filtered = [...allInstruments, CRYPTOCAP_USDTD_INSTRUMENT];
    if (normQuote === 'USDT' || normQuote === 'USDC') {
      filtered = filtered.filter((i) => i.quoteCoin === normQuote);
    } else if (normQuote === 'CRYPTOCAP' || normQuote === '%') {
      filtered = filtered.filter((i) => i.exchange === 'CRYPTOCAP');
    }
    if (normSearch) {
      filtered = filtered.filter(
        (i) =>
          i.symbol.includes(normSearch) ||
          i.baseCoin.includes(normSearch) ||
          Boolean(i.fullName && i.fullName.toUpperCase().includes(normSearch))
      );
    }
    return {
      exchange: 'Bybit V5 Linear Perpetual',
      count: filtered.length,
      instruments: filtered,
    };
  } catch {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (quote) params.set('quote', quote);
    const query = params.toString();
    const res = await apiFetch<{
      exchange?: string;
      count?: number;
      instruments?: BybitPerpInstrument[];
    }>(`/api/market/instruments${query ? `?${query}` : ''}`);
    const instruments = Array.isArray(res?.instruments) ? res.instruments : [];
    return {
      exchange: typeof res?.exchange === 'string' ? res.exchange : 'bybit',
      count: typeof res?.count === 'number' ? res.count : instruments.length,
      instruments,
    };
  }
}

export async function fetchTickers(symbols: string[]): Promise<{
  count: number;
  tickers: BybitTicker[];
}> {
  const wantsCryptocap = symbols.length === 0 || symbols.some((s) => isCryptocapUsdtD(s));
  const onlyCryptocap =
    symbols.length > 0 && symbols.every((s) => isCryptocapUsdtD(s));

  if (onlyCryptocap) {
    const res = await apiFetch<{ count?: number; tickers?: BybitTicker[] }>(
      `/api/market/tickers?symbols=${encodeURIComponent(CRYPTOCAP_USDTD_SYMBOL)}`
    );
    const tickers = Array.isArray(res?.tickers) ? res.tickers : [];
    return {
      count: typeof res?.count === 'number' ? res.count : tickers.length,
      tickers,
    };
  }

  try {
    const [result, cryptocapRes] = await Promise.all([
      fetchBybitPublicJson<{ list?: RawBybitTicker[] }>('/v5/market/tickers?category=linear'),
      wantsCryptocap
        ? apiFetch<{ tickers?: BybitTicker[] }>(
            `/api/market/tickers?symbols=${encodeURIComponent(CRYPTOCAP_USDTD_SYMBOL)}`
          ).catch(() => ({ tickers: [] as BybitTicker[] }))
        : Promise.resolve({ tickers: [] as BybitTicker[] }),
    ]);
    const now = Date.now();
    const allowSet =
      symbols.length > 0 ? new Set(symbols.map((s) => s.trim().toUpperCase())) : null;
    const tickers: BybitTicker[] = [];
    for (const raw of Array.isArray(result.list) ? result.list : []) {
      const parsed = parseFullTicker(raw, now);
      if (!parsed) continue;
      if (!allowSet || allowSet.has(parsed.symbol)) {
        const cachedPrevDay = getCachedPrevDayClose(parsed.symbol, now);
        if (cachedPrevDay !== undefined) {
          parsed.prevDayClose = cachedPrevDay;
        }
        tickers.push(parsed);
      }
    }
    for (const extra of Array.isArray(cryptocapRes?.tickers) ? cryptocapRes.tickers : []) {
      if (extra && (!allowSet || allowSet.has(extra.symbol))) {
        tickers.push(extra);
      }
    }
    return { count: tickers.length, tickers };
  } catch {
    const query = symbols.length > 0 ? `?symbols=${encodeURIComponent(symbols.join(','))}` : '';
    const res = await apiFetch<{
      count?: number;
      tickers?: BybitTicker[];
    }>(`/api/market/tickers${query}`);
    const now = Date.now();
    const rawTickers = Array.isArray(res?.tickers) ? res.tickers : [];
    const learned: Array<[string, number]> = [];
    const tickers = rawTickers.map((t) => {
      if (!t?.symbol) return t;
      if (typeof t.prevDayClose === 'number' && Number.isFinite(t.prevDayClose) && t.prevDayClose > 0) {
        learned.push([t.symbol, t.prevDayClose]);
        return t;
      }
      const cachedPrevDay = getCachedPrevDayClose(t.symbol, now);
      return cachedPrevDay !== undefined ? { ...t, prevDayClose: cachedPrevDay } : t;
    });
    if (learned.length > 0) {
      cachePrevDayCloseEntries(learned, now);
    }
    return {
      count: typeof res?.count === 'number' ? res.count : tickers.length,
      tickers,
    };
  }
}

async function fetchSinglePrevDayClose(symbol: string): Promise<number | null> {
  const norm = symbol.trim().toUpperCase();
  if (!norm || isCryptocapUsdtD(norm)) return null;

  const now = Date.now();
  const cached = getCachedPrevDayClose(norm, now);
  if (cached !== undefined) return cached;

  const retryAt = prevDayCloseRetryAfter.get(norm);
  if (retryAt && now < retryAt) {
    return null;
  }

  const existing = prevDayCloseInFlight.get(norm);
  if (existing) return existing;

  const flight = (async (): Promise<number | null> => {
    try {
      const qs = new URLSearchParams({
        category: 'linear',
        symbol: norm,
        interval: 'D',
        limit: '2',
      });
      let klines: BybitKline[] = [];
      try {
        const result = await fetchBybitPublicJson<{ list?: string[][] }>(
          `/v5/market/kline?${qs.toString()}`,
          5_000
        );
        klines = parseRestKlines(Array.isArray(result.list) ? result.list : []);
      } catch {
        const fallback = await apiFetch<{ klines?: BybitKline[] }>(
          `/api/market/klines?symbol=${encodeURIComponent(norm)}&interval=D&limit=2`
        );
        klines = Array.isArray(fallback?.klines) ? fallback.klines : [];
      }

      const prevDayClose = resolvePrevDayCloseFromDailyKlines(klines, Date.now());
      if (typeof prevDayClose === 'number' && Number.isFinite(prevDayClose) && prevDayClose > 0) {
        prevDayCloseRetryAfter.delete(norm);
        cachePrevDayCloseEntries([[norm, prevDayClose]], Date.now());
        return prevDayClose;
      }
      prevDayCloseRetryAfter.set(norm, Date.now() + PREV_DAY_CLOSE_RETRY_COOLDOWN_MS);
      return null;
    } catch {
      prevDayCloseRetryAfter.set(norm, Date.now() + PREV_DAY_CLOSE_RETRY_COOLDOWN_MS);
      return null;
    } finally {
      prevDayCloseInFlight.delete(norm);
    }
  })();

  prevDayCloseInFlight.set(norm, flight);
  return flight;
}

/**
 * Resolves missing UTC Day-candle `prevDayClose` baselines for the requested linear symbols
 * using bounded concurrency, UTC-day localStorage caching, and progressive batch callbacks.
 */
export async function fetchMissingPrevDayCloses(
  symbols: readonly string[],
  onBatchResolved?: (updates: Record<string, number>) => void,
  signal?: AbortSignal
): Promise<Record<string, number>> {
  const now = Date.now();
  const pending: string[] = [];
  const seen = new Set<string>();
  const resolved: Record<string, number> = {};

  for (const rawSym of symbols) {
    const norm = rawSym.trim().toUpperCase();
    if (!norm || seen.has(norm) || isCryptocapUsdtD(norm)) continue;
    seen.add(norm);
    const cached = getCachedPrevDayClose(norm, now);
    if (cached !== undefined) {
      resolved[norm] = cached;
      continue;
    }
    const retryAt = prevDayCloseRetryAfter.get(norm);
    if (retryAt && now < retryAt) continue;
    pending.push(norm);
  }

  if (Object.keys(resolved).length > 0 && onBatchResolved) {
    onBatchResolved({ ...resolved });
  }

  if (pending.length === 0) {
    return resolved;
  }

  let cursor = 0;
  let staged: Record<string, number> = {};
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const flushStaged = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const keys = Object.keys(staged);
    if (keys.length === 0) return;
    const batch = staged;
    staged = {};
    if (onBatchResolved && !signal?.aborted) {
      onBatchResolved(batch);
    }
  };

  const scheduleFlush = () => {
    if (flushTimer || !onBatchResolved) return;
    flushTimer = setTimeout(flushStaged, 120);
  };

  const workerCount = Math.min(6, pending.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (cursor < pending.length && !signal?.aborted) {
      const sym = pending[cursor];
      cursor += 1;
      const val = await fetchSinglePrevDayClose(sym);
      if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
        resolved[sym] = val;
        staged[sym] = val;
        if (Object.keys(staged).length >= 6) {
          flushStaged();
        } else {
          scheduleFlush();
        }
      }
    }
  });

  await Promise.all(workers);
  flushStaged();
  return resolved;
}

export async function fetchKlines(params: {
  symbol: string;
  interval: BybitInterval;
  limit?: number;
  end?: number;
}): Promise<{
  symbol: string;
  interval: BybitInterval;
  klines: BybitKline[];
  nextEndMs: number | null;
  hasMore: boolean;
  source?: 'direct' | 'proxy';
}> {
  if (isCryptocapUsdtD(params.symbol)) {
    const qs = new URLSearchParams({
      symbol: CRYPTOCAP_USDTD_SYMBOL,
      interval: params.interval,
      limit: String(params.limit ?? 200),
    });
    if (params.end !== undefined) qs.set('end', String(Math.trunc(params.end)));
    const res = await apiFetch<{
      symbol?: string;
      interval?: BybitInterval;
      klines?: BybitKline[];
      nextEndMs?: number | null;
      hasMore?: boolean;
    }>(`/api/market/klines?${qs.toString()}`);
    const klines = Array.isArray(res?.klines) ? res.klines : [];
    return {
      symbol: typeof res?.symbol === 'string' ? res.symbol : CRYPTOCAP_USDTD_SYMBOL,
      interval: res?.interval ?? params.interval,
      klines,
      nextEndMs: typeof res?.nextEndMs === 'number' ? res.nextEndMs : null,
      hasMore: Boolean(res?.hasMore),
      source: 'proxy',
    };
  }

  const clampedLimit = Math.max(1, Math.min(1000, Math.trunc(params.limit ?? 100)));
  const qs = new URLSearchParams({
    category: 'linear',
    symbol: params.symbol,
    interval: params.interval,
    limit: String(clampedLimit),
  });
  if (params.end !== undefined) qs.set('end', String(Math.trunc(params.end)));

  try {
    const result = await fetchBybitPublicJson<{ list?: string[][] }>(
      `/v5/market/kline?${qs.toString()}`
    );
    const rawList = Array.isArray(result.list) ? result.list : [];
    const klines = parseRestKlines(rawList);
    const nextEndMs = computeNextScrollBackEndMs(klines);
    return {
      symbol: params.symbol,
      interval: params.interval,
      klines,
      nextEndMs,
      hasMore: rawList.length >= Math.min(clampedLimit, 20) && nextEndMs !== null,
      source: 'direct',
    };
  } catch {
    const fallbackQs = new URLSearchParams({
      symbol: params.symbol,
      interval: params.interval,
      limit: String(params.limit ?? 100),
    });
    if (params.end !== undefined) fallbackQs.set('end', String(params.end));
    const res = await apiFetch<{
      symbol?: string;
      interval?: BybitInterval;
      klines?: BybitKline[];
      nextEndMs?: number | null;
      hasMore?: boolean;
    }>(`/api/market/klines?${fallbackQs.toString()}`);
    const klines = Array.isArray(res?.klines) ? res.klines : [];
    return {
      symbol: typeof res?.symbol === 'string' ? res.symbol : params.symbol,
      interval: res?.interval ?? params.interval,
      klines,
      nextEndMs: typeof res?.nextEndMs === 'number' ? res.nextEndMs : null,
      hasMore: Boolean(res?.hasMore),
      source: 'proxy',
    };
  }
}

export async function fetchRecentTrades(symbol: string, limit = 1000): Promise<BybitTradePrint[]> {
  if (isCryptocapUsdtD(symbol)) return [];
  const clampedLimit = Math.max(1, Math.min(1000, Math.trunc(limit)));
  try {
    const result = await fetchBybitPublicJson<{ list?: unknown[] }>(
      `/v5/market/recent-trade?category=linear&symbol=${encodeURIComponent(symbol)}&limit=${clampedLimit}`,
      4_500
    );
    return parseRestRecentTrades(result.list ?? [], symbol);
  } catch {
    const qs = new URLSearchParams({ symbol, limit: String(clampedLimit) });
    const res = await apiFetch<{ trades?: BybitTradePrint[] }>(
      `/api/market/recent-trades?${qs.toString()}`
    );
    return Array.isArray(res?.trades) ? res.trades : [];
  }
}

export async function registerUser(input: {
  email: string;
  password: string;
  displayName: string;
}): Promise<AuthResponse> {
  return apiFetch('/api/auth/register', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'SentinelChart' },
    body: JSON.stringify(input),
  });
}

export async function loginUser(input: { email: string; password: string }): Promise<AuthResponse> {
  return apiFetch('/api/auth/login', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'SentinelChart' },
    body: JSON.stringify(input),
  });
}

export async function exchangeFirebaseSession(idToken: string): Promise<AuthResponse> {
  return apiFetch('/api/auth/firebase-session', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'SentinelChart' },
    body: JSON.stringify({ idToken }),
  });
}

export async function startGoogleHandoff(): Promise<{
  handoffId: string;
  pollSecret: string;
  expiresAt: number;
}> {
  return apiFetch('/api/auth/google-handoff/start', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'SentinelChart' },
    body: JSON.stringify({}),
  });
}

export async function fetchPendingGoogleHandoff(): Promise<{
  handoffId: string | null;
  createdAt: number | null;
  expiresAt: number | null;
}> {
  return apiFetch('/api/auth/google-handoff/pending', {
    method: 'GET',
    credentials: 'include',
    headers: { 'X-Requested-With': 'SentinelChart' },
  });
}

export async function completeGoogleHandoff(input: {
  handoffId: string;
  firebaseIdToken: string;
  googleIdToken?: string | null;
  googleAccessToken?: string | null;
}): Promise<{ ok: boolean; user: UserProfile }> {
  return apiFetch('/api/auth/google-handoff/complete', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'SentinelChart' },
    body: JSON.stringify(input),
  });
}

export async function pollGoogleHandoff(
  handoffId: string,
  pollSecret: string
): Promise<{
  status: 'pending' | 'completed' | 'expired';
  token?: string;
  user?: UserProfile;
  googleIdToken?: string | null;
  googleAccessToken?: string | null;
}> {
  return apiFetch(`/api/auth/google-handoff/poll?id=${encodeURIComponent(handoffId)}`, {
    method: 'GET',
    credentials: 'include',
    headers: {
      'X-Requested-With': 'SentinelChart',
      'X-Handoff-Secret': pollSecret,
    },
  });
}

export async function setTerminalPassword(
  password: string,
  currentPassword?: string
): Promise<{ ok: boolean; token?: string; user?: UserProfile }> {
  return apiFetch('/api/auth/terminal-password', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'SentinelChart' },
    body: JSON.stringify(
      currentPassword ? { password, currentPassword } : { password }
    ),
  });
}

export async function fetchCurrentUser(): Promise<{ user: UserProfile }> {
  return apiFetch('/api/auth/me');
}

export async function restoreAuthSession(): Promise<AuthResponse | null> {
  if (isNativeAndroid() && !getApiBaseUrl()) {
    return null;
  }

  const storedNativeToken = await getNativeAuthToken();
  const headers = new Headers();
  headers.set('X-Requested-With', 'SentinelChart');
  const candidateToken = accessToken ?? storedNativeToken;
  if (candidateToken) {
    headers.set('Authorization', `Bearer ${candidateToken}`);
  }

  const response = await fetch(resolveApiUrl('/api/auth/session'), {
    method: 'GET',
    credentials: 'include',
    headers,
  });

  if (!response.ok) {
    // Throw on 5xx / transient cold-start so callers retry without wiping native saved credentials
    throw new Error(`Session check failed (${response.status})`);
  }

  const data = (await response.json().catch(() => null)) as
    | { authenticated?: boolean; token?: string | null; user?: UserProfile | null }
    | null;

  if (data?.authenticated && data.token && data.user) {
    accessToken = data.token;
    return { token: data.token, user: data.user };
  }

  accessToken = null;
  return null;
}

export async function logoutUser(): Promise<void> {
  accessToken = null;
  await clearNativeAuthToken();
  if (isNativeAndroid() && !getApiBaseUrl()) return;
  await fetch(resolveApiUrl('/api/auth/logout'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': 'SentinelChart' },
  }).catch(() => {});
}

export async function fetchUserWatchlist(): Promise<WatchlistResponse> {
  return apiFetch('/api/user/watchlist');
}

export async function saveUserWatchlist(symbols: string[]): Promise<WatchlistResponse> {
  return apiFetch('/api/user/watchlist', {
    method: 'PUT',
    body: JSON.stringify({ symbols }),
  });
}

export async function fetchUserWorkspace(symbol?: string): Promise<{
  watchlist: WatchlistResponse;
  layouts: Array<{
    id: string;
    name: string;
    layoutType: '1x1' | '1x2' | '2x1' | '2x2';
    configJson: string;
    updatedAt: string;
    updatedAtMs?: number;
  }>;
  drawings: Array<{
    id: string;
    symbol: string;
    timeframe: string;
    toolType: string;
    payloadJson: string;
    visible: boolean;
    locked: boolean;
    updatedAt: string;
  }>;
  velaDrawings?: {
    drawingsBySymbolJson: string;
    updatedAt: number;
    sourceClientId?: string;
  } | null;
  scripts: Array<{
    id: string;
    name: string;
    sourceCode: string;
    enabled: boolean;
    updatedAt: string;
  }>;
  notes: AnalysisNoteRecord[];
  alerts: AlertRuleRecord[];
  alertLogs: AlertLogRecord[];
  smcEventConfig?: SmcEventConfigPayload | null;
  paperAccount?: PaperAccountState | null;
  autoTradeState?: {
    configJson: string;
    logsJson: string;
    updatedAt: number;
    sourceClientId?: string;
  } | null;
}> {
  const qs = symbol ? `?symbol=${encodeURIComponent(symbol)}` : '';
  return apiFetch(`/api/user/workspace${qs}`);
}

export async function fetchVelaDrawingsSnapshot(): Promise<{
  drawingsBySymbolJson: string;
  updatedAt: number;
  sourceClientId?: string;
}> {
  return apiFetch('/api/user/vela-drawings');
}

export async function saveVelaDrawingsSnapshot(
  drawingsBySymbolJson: string,
  sourceClientId?: string,
  updatedAtMs?: number
): Promise<{ drawingsBySymbolJson: string; updatedAt: number; sourceClientId?: string }> {
  return apiFetch('/api/user/vela-drawings', {
    method: 'PUT',
    body: JSON.stringify({ drawingsBySymbolJson, sourceClientId, updatedAtMs }),
  });
}

export async function fetchPaperAccount(): Promise<{
  paperAccount: PaperAccountState | null;
  updatedAt: number;
}> {
  return apiFetch('/api/user/paper-account');
}

export async function savePaperAccountCloud(
  state: PaperAccountState,
  sourceClientId?: string,
  options?: { reset?: boolean }
): Promise<{ paperAccount: PaperAccountState; updatedAt: number }> {
  return apiFetch('/api/user/paper-account', {
    method: 'PUT',
    body: JSON.stringify({
      state,
      sourceClientId,
      ...(options?.reset ? { reset: true } : {}),
    }),
  });
}

export interface AutoTradeCloudSnapshot {
  configJson: string;
  logsJson: string;
  updatedAt: number;
  sourceClientId?: string;
}

export async function fetchAutoTradeState(): Promise<{
  autoTradeState: AutoTradeCloudSnapshot | null;
}> {
  return apiFetch('/api/user/auto-trade');
}

export async function saveAutoTradeState(
  configJson: string,
  logsJson: string,
  sourceClientId?: string,
  updatedAtMs?: number
): Promise<{ autoTradeState: AutoTradeCloudSnapshot; applied: boolean }> {
  return apiFetch('/api/user/auto-trade', {
    method: 'PUT',
    body: JSON.stringify({ configJson, logsJson, sourceClientId, updatedAtMs }),
  });
}

export async function fetchUserLayouts(): Promise<{
  layouts: Array<{
    id: string;
    name: string;
    layoutType: '1x1' | '1x2' | '2x1' | '2x2';
    configJson: string;
    updatedAt: string;
    updatedAtMs?: number;
  }>;
}> {
  return apiFetch('/api/user/layouts');
}

export async function saveUserLayout(input: {
  id?: string;
  name: string;
  layoutType: '1x1' | '1x2' | '2x1' | '2x2';
  configJson: string;
  sourceClientId?: string;
  updatedAtMs?: number;
}): Promise<{
  layout: {
    id: string;
    name: string;
    layoutType: string;
    configJson: string;
    updatedAt: string;
    updatedAtMs?: number;
  };
}> {
  return apiFetch('/api/user/layouts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function saveUserDrawing(input: {
  id?: string;
  symbol: string;
  timeframe: string;
  toolType: string;
  payloadJson: string;
  visible: boolean;
  locked: boolean;
}): Promise<{ drawing: { id: string } }> {
  return apiFetch('/api/user/drawings', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function deleteUserDrawing(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/user/drawings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function saveUserScript(input: {
  id?: string;
  name: string;
  sourceCode: string;
  enabled: boolean;
}): Promise<{
  script: { id: string; name: string; sourceCode: string; enabled: boolean; updatedAt: string };
}> {
  return apiFetch('/api/user/scripts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function deleteUserScript(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/user/scripts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// --- Phase 3: Personal Analysis Notes with Chart Snapshots ---
export async function fetchUserNotes(symbol?: string): Promise<{ notes: AnalysisNoteRecord[] }> {
  const qs = symbol ? `?symbol=${encodeURIComponent(symbol)}` : '';
  return apiFetch(`/api/user/notes${qs}`);
}

export async function saveUserNote(input: {
  id?: string;
  symbol: string;
  timeframe: string;
  title: string;
  content: string;
  snapshotDataUrl: string | null;
}): Promise<{ note: AnalysisNoteRecord }> {
  return apiFetch('/api/user/notes', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function deleteUserNote(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/user/notes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

// --- Phase 3: 24/7 Server-Side SMC & Price Alerts ---
export async function fetchUserAlerts(): Promise<{ alerts: AlertRuleRecord[] }> {
  return apiFetch('/api/user/alerts');
}

export async function createUserAlert(input: {
  id?: string;
  symbol: string;
  timeframe: BybitInterval;
  conditionType: AlertConditionType;
  thresholdValue: number;
  thresholdUpper?: number | null;
  trendline?: TrendlineAlertGeometry | null;
  channels: string[];
  frequency?: 'once' | 'every_time';
  note?: string;
}): Promise<{ alert: AlertRuleRecord }> {
  return apiFetch('/api/user/alerts', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function toggleUserAlert(id: string, active: boolean): Promise<{ alert: AlertRuleRecord }> {
  return apiFetch(`/api/user/alerts/${encodeURIComponent(id)}/toggle`, {
    method: 'PATCH',
    body: JSON.stringify({ active }),
  });
}

export async function deleteUserAlert(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/user/alerts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function fetchUserAlertLogs(limit = 50): Promise<{ logs: AlertLogRecord[] }> {
  return apiFetch(`/api/user/alerts/logs?limit=${limit}`);
}

export async function testUserAlert(id: string): Promise<{ log: AlertLogRecord }> {
  return apiFetch(`/api/user/alerts/${encodeURIComponent(id)}/test`, {
    method: 'POST',
  });
}

export async function fetchSmcEventConfig(): Promise<{
  smcEventConfig: SmcEventConfigPayload | null;
}> {
  return apiFetch('/api/user/smc-alerts');
}

export async function saveSmcEventConfig(input: {
  rules: SmcSentinelAlertRule[];
  watchlist: string[];
}): Promise<{ smcEventConfig: SmcEventConfigPayload }> {
  return apiFetch('/api/user/smc-alerts', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function testSmcEventRule(input: {
  rule: SmcSentinelAlertRule;
  symbol?: string;
}): Promise<{ log: AlertLogRecord }> {
  return apiFetch('/api/user/smc-alerts/test', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function fetchNotificationSettings(): Promise<NotificationSettings> {
  return apiFetch('/api/user/notifications');
}

export async function saveNotificationSettings(input: {
  telegramChatId?: string;
  fcmToken?: string;
  telegramAutoTopics?: boolean;
  platform?: 'web' | 'android';
}): Promise<NotificationSettings> {
  return apiFetch('/api/user/notifications', {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function fetchVapidPublicKey(): Promise<{
  configured: boolean;
  publicKey: string;
}> {
  return apiFetch('/api/user/notifications/vapid-public-key');
}

export async function saveWebPushSubscription(subscription: {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
}): Promise<{
  ok: boolean;
  webPushConfigured: boolean;
  webPushSubscriptionCount: number;
}> {
  return apiFetch('/api/user/notifications/web-push', {
    method: 'POST',
    body: JSON.stringify({ subscription }),
  });
}

export async function sendTestDevicePush(symbol?: string): Promise<{
  ok: boolean;
  webPushAttempted: number;
  webPushDelivered: number;
  fcmDelivered: boolean;
}> {
  return apiFetch('/api/user/notifications/test-device', {
    method: 'POST',
    body: JSON.stringify({ symbol }),
  });
}

export async function verifyTelegramWebhook(
  telegramChatId: string,
  telegramAutoTopics = true
): Promise<{
  ok: boolean;
  verified: boolean;
  serverConfigured?: boolean;
  isForum?: boolean;
  chatTitle?: string;
  botUsername?: string;
  telegramTopics?: Record<string, { threadId: number; topicName: string }>;
  message?: string;
  error?: string;
}> {
  return apiFetch('/api/user/notifications/verify-telegram', {
    method: 'POST',
    body: JSON.stringify({ telegramChatId, telegramAutoTopics }),
  });
}

export async function setupTelegramTopics(input: {
  telegramChatId?: string;
  timeframes?: string[];
  includePrice?: boolean;
  sendTestPings?: boolean;
}): Promise<{
  ok: boolean;
  serverConfigured?: boolean;
  isForum?: boolean;
  chatTitle?: string;
  botUsername?: string;
  createdCount?: number;
  reusedCount?: number;
  failed?: Array<{ key: string; name: string; error: string }>;
  telegramTopics?: Record<string, { threadId: number; topicName: string }>;
  envTopicsJson?: string;
  message?: string;
  error?: string;
}> {
  return apiFetch('/api/user/notifications/setup-topics', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

// --- Phase 5: Bybit Linear Perpetual Trade Panel (Server-Side HMAC-SHA256) ---
export async function fetchTradeAccounts(): Promise<{
  accounts: Record<BybitAccountSlot, BybitTradeStatus>;
}> {
  return apiFetch('/api/trade/accounts');
}

export async function updateBybitAccountName(
  accountSlot: BybitAccountSlot,
  name: string
): Promise<{ accountSlot: BybitAccountSlot; accountName: string }> {
  return apiFetch('/api/trade/account-name', {
    method: 'PATCH',
    body: JSON.stringify({ accountSlot: normalizeBybitAccountSlot(accountSlot), name }),
  });
}

export async function fetchTradeStatus(
  accountSlot: BybitAccountSlot = 'bybit_1'
): Promise<BybitTradeStatus> {
  const slot = normalizeBybitAccountSlot(accountSlot);
  return apiFetch(`/api/trade/status?accountSlot=${encodeURIComponent(slot)}`);
}

export async function saveTradeCredentials(input: {
  apiKey: string;
  apiSecret: string;
  testnet: boolean;
  environment?: BybitAccountEnvironment;
  verify?: boolean;
  accountSlot?: BybitAccountSlot;
}): Promise<BybitTradeStatus> {
  return apiFetch('/api/trade/credentials', {
    method: 'PUT',
    body: JSON.stringify({
      ...input,
      accountSlot: normalizeBybitAccountSlot(input.accountSlot),
    }),
  });
}

export async function deleteTradeCredentials(
  accountSlot: BybitAccountSlot = 'bybit_1'
): Promise<BybitTradeStatus> {
  const slot = normalizeBybitAccountSlot(accountSlot);
  return apiFetch(`/api/trade/credentials?accountSlot=${encodeURIComponent(slot)}`, {
    method: 'DELETE',
  });
}

export async function fetchTradeDashboard(
  symbol?: string,
  accountSlot: BybitAccountSlot = 'bybit_1',
  options?: { includeHistory?: boolean }
): Promise<BybitTradeDashboard> {
  const params = new URLSearchParams();
  if (symbol) params.set('symbol', symbol);
  params.set('accountSlot', normalizeBybitAccountSlot(accountSlot));
  if (options?.includeHistory === false) {
    params.set('includeHistory', '0');
  }
  return apiFetch(`/api/trade/dashboard?${params.toString()}`);
}

export async function placeBybitOrder(
  order: PlaceBybitOrderRequest
): Promise<{ orderId: string; orderLinkId: string }> {
  return apiFetch('/api/trade/order', {
    method: 'POST',
    body: JSON.stringify({
      ...order,
      accountSlot: normalizeBybitAccountSlot(order.accountSlot),
    }),
  });
}

export async function cancelBybitOrder(
  symbol: string,
  orderId: string,
  accountSlot: BybitAccountSlot = 'bybit_1'
): Promise<{ orderId: string }> {
  return apiFetch('/api/trade/order/cancel', {
    method: 'POST',
    body: JSON.stringify({
      symbol,
      orderId,
      accountSlot: normalizeBybitAccountSlot(accountSlot),
    }),
  });
}

export async function amendBybitOrder(input: {
  symbol: string;
  orderId: string;
  qty?: number;
  price?: number;
  takeProfit?: number | null;
  stopLoss?: number | null;
  accountSlot?: BybitAccountSlot;
}): Promise<{ orderId: string }> {
  return apiFetch('/api/trade/order/amend', {
    method: 'POST',
    body: JSON.stringify({
      ...input,
      accountSlot: normalizeBybitAccountSlot(input.accountSlot),
    }),
  });
}

export async function updateBybitTradingStop(input: {
  symbol: string;
  takeProfit?: number | null;
  stopLoss?: number | null;
  trailingStop?: number | null;
  activePrice?: number | null;
  positionIdx?: number;
  accountSlot?: BybitAccountSlot;
}): Promise<{ ok: boolean }> {
  return apiFetch('/api/trade/position/trading-stop', {
    method: 'POST',
    body: JSON.stringify({
      ...input,
      accountSlot: normalizeBybitAccountSlot(input.accountSlot),
    }),
  });
}

// --- Phase 5: Sentinel AI Chart Bot (Server-Side Gemini) ---
export async function fetchAiBotStatus(): Promise<{ configured: boolean }> {
  return apiFetch('/api/ai/status');
}

export async function askAiChartBot(payload: AiChartBotRequest): Promise<AiChartBotResponse> {
  return apiFetch('/api/ai/chart-bot', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getPropGuardStatus(): Promise<import('../../shared/types').PropGuardStatusResponse> {
  return apiFetch('/api/prop-guard/status');
}

export async function syncPropGuardAccounts(
  accountId?: BybitAccountSlot
): Promise<import('../../shared/types').PropGuardStatusResponse> {
  return apiFetch('/api/prop-guard/sync', {
    method: 'POST',
    body: JSON.stringify(accountId ? { accountId } : {}),
  });
}

export async function updatePropGuardAccountConfig(
  accountId: BybitAccountSlot,
  patch: import('../../shared/types').UpdateExchangeAccountGuardInput
): Promise<import('../../shared/types').PropGuardStatusResponse> {
  return apiFetch(`/api/prop-guard/accounts/${encodeURIComponent(accountId)}`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export async function updatePropGuardRouting(
  routingMode: import('../../shared/types').PropGuardRoutingMode,
  primaryAccountId: BybitAccountSlot
): Promise<import('../../shared/types').PropGuardStatusResponse> {
  return apiFetch('/api/prop-guard/routing', {
    method: 'PATCH',
    body: JSON.stringify({ routingMode, primaryAccountId }),
  });
}

export async function manualUnlockPropGuardAccount(
  accountId: BybitAccountSlot,
  reason: string
): Promise<import('../../shared/types').PropGuardStatusResponse> {
  return apiFetch(`/api/prop-guard/accounts/${encodeURIComponent(accountId)}/unlock`, {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export async function releasePropGuardSymbolLock(
  symbol: string
): Promise<import('../../shared/types').PropGuardStatusResponse> {
  return apiFetch(`/api/prop-guard/locks/${encodeURIComponent(symbol.trim().toUpperCase())}/release`, {
    method: 'POST',
  });
}

export async function executePropGuardCopyTrade(
  payload: import('../../shared/types').PropGuardCopyTradeRequest
): Promise<import('../../shared/types').PropGuardCopyTradeResponse> {
  return apiFetch('/api/prop-guard/execute-copy', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function sendLimitOrderTelegramAlert(payload: {
  orderId: string;
  status: 'placed' | 'filled' | 'cancelled';
  platform: string;
  symbol: string;
  timeframe: string;
  side: 'Buy' | 'Sell';
  entryPrice: number;
  entrySource?: string;
  stopLoss?: number | null;
  takeProfit?: number | null;
  riskReward?: number | null;
  fillDistancePct?: number | null;
  reason?: string;
  expiresAtMs?: number | null;
}): Promise<{ ok: boolean; deduplicated?: boolean; topicId?: number | null; skipped?: boolean }> {
  return apiFetch('/api/user/notifications/limit-order-alert', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

