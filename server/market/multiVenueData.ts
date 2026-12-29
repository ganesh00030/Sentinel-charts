import type {
  DeskFlushRegime,
  MarketMoodSnapshot,
  MultiVenueSymbolSnapshot,
  VenuePerpSnapshot,
} from '../../shared/deskTypes.ts';

const SYMBOL_RE = /^[A-Z0-9]{2,20}$/;
const CACHE_TTL_MS = 60_000;
const MOOD_CACHE_TTL_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 4_500;

interface BaselinePoint {
  ts: number;
  oiUsd: number;
  price: number;
}

export class MultiVenueMarketService {
  private readonly symbolCache = new Map<string, { expiresAt: number; data: MultiVenueSymbolSnapshot }>();
  private readonly baselines = new Map<string, BaselinePoint>();
  private readonly freezeUntil = new Map<string, number>();
  private moodCache: { expiresAt: number; data: MarketMoodSnapshot } | null = null;

  private normalizeSymbol(raw: string): string {
    const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return SYMBOL_RE.test(clean) ? clean : 'BTCUSDT';
  }

  private toOkxInstId(symbol: string): string {
    const base = symbol.endsWith('USDT') ? symbol.slice(0, -4) : symbol;
    return `${base}-USDT-SWAP`;
  }

  private async fetchJson(url: string): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { accept: 'application/json', 'user-agent': 'SentinelCharts/1.0' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchBybit(symbol: string): Promise<VenuePerpSnapshot> {
    const nowIso = new Date().toISOString();
    try {
      const url = `https://api.bybit.com/v5/market/tickers?category=linear&symbol=${encodeURIComponent(symbol)}`;
      const json = (await this.fetchJson(url)) as {
        result?: { list?: Array<Record<string, unknown>> };
      };
      const row = json?.result?.list?.[0];
      if (!row) throw new Error('Symbol unavailable on Bybit');
      const markPrice = Number(row.markPrice ?? row.lastPrice);
      const fundingRate = Number(row.fundingRate);
      const oiVal = Number(row.openInterestValue);
      return {
        venue: 'bybit',
        available: true,
        symbol,
        markPrice: Number.isFinite(markPrice) ? markPrice : null,
        fundingRate: Number.isFinite(fundingRate) ? fundingRate : null,
        fundingIntervalHours: 8,
        openInterestUsd: Number.isFinite(oiVal) ? oiVal : null,
        updatedAt: nowIso,
      };
    } catch (err) {
      return {
        venue: 'bybit',
        available: false,
        symbol,
        markPrice: null,
        fundingRate: null,
        fundingIntervalHours: 8,
        openInterestUsd: null,
        updatedAt: nowIso,
        error: err instanceof Error ? err.message : 'Bybit fetch failed',
      };
    }
  }

  private async fetchOkx(symbol: string): Promise<VenuePerpSnapshot> {
    const nowIso = new Date().toISOString();
    const instId = this.toOkxInstId(symbol);
    try {
      const [fundJson, oiJson, tickJson] = await Promise.all([
        this.fetchJson(
          `https://www.okx.com/api/v5/public/funding-rate?instId=${encodeURIComponent(instId)}`
        ) as Promise<{ data?: Array<Record<string, unknown>> }>,
        this.fetchJson(
          `https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=${encodeURIComponent(instId)}`
        ) as Promise<{ data?: Array<Record<string, unknown>> }>,
        this.fetchJson(
          `https://www.okx.com/api/v5/market/ticker?instId=${encodeURIComponent(instId)}`
        ) as Promise<{ data?: Array<Record<string, unknown>> }>,
      ]);
      const fundRow = fundJson?.data?.[0];
      const oiRow = oiJson?.data?.[0];
      const tickRow = tickJson?.data?.[0];
      if (!fundRow && !oiRow && !tickRow) throw new Error('Symbol unavailable on OKX');
      const markPrice = Number(tickRow?.last);
      const fundingRate = Number(fundRow?.fundingRate);
      const oiUsd = Number(oiRow?.oiUsd ?? oiRow?.oiCcy);
      return {
        venue: 'okx',
        available: true,
        symbol,
        markPrice: Number.isFinite(markPrice) ? markPrice : null,
        fundingRate: Number.isFinite(fundingRate) ? fundingRate : null,
        fundingIntervalHours: 8,
        openInterestUsd: Number.isFinite(oiUsd) && oiUsd > 0 ? oiUsd : null,
        updatedAt: nowIso,
      };
    } catch (err) {
      return {
        venue: 'okx',
        available: false,
        symbol,
        markPrice: null,
        fundingRate: null,
        fundingIntervalHours: 8,
        openInterestUsd: null,
        updatedAt: nowIso,
        error: err instanceof Error ? err.message : 'OKX fetch failed',
      };
    }
  }

  private async fetchBinance(symbol: string): Promise<VenuePerpSnapshot> {
    const nowIso = new Date().toISOString();
    try {
      const [premJson, oiJson] = await Promise.all([
        this.fetchJson(
          `https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${encodeURIComponent(symbol)}`
        ) as Promise<Record<string, unknown>>,
        this.fetchJson(
          `https://fapi.binance.com/fapi/v1/openInterest?symbol=${encodeURIComponent(symbol)}`
        ) as Promise<Record<string, unknown>>,
      ]);
      const markPrice = Number(premJson?.markPrice);
      const fundingRate = Number(premJson?.lastFundingRate);
      const oiCoins = Number(oiJson?.openInterest);
      const oiUsd =
        Number.isFinite(oiCoins) && Number.isFinite(markPrice) && markPrice > 0
          ? oiCoins * markPrice
          : null;
      return {
        venue: 'binance',
        available: true,
        symbol,
        markPrice: Number.isFinite(markPrice) ? markPrice : null,
        fundingRate: Number.isFinite(fundingRate) ? fundingRate : null,
        fundingIntervalHours: 8,
        openInterestUsd: oiUsd,
        updatedAt: nowIso,
      };
    } catch (err) {
      return {
        venue: 'binance',
        available: false,
        symbol,
        markPrice: null,
        fundingRate: null,
        fundingIntervalHours: 8,
        openInterestUsd: null,
        updatedAt: nowIso,
        error: err instanceof Error ? err.message : 'Binance fetch failed',
      };
    }
  }

  public async getSymbolSnapshot(
    rawSymbol: string,
    opts?: { oiDropThresholdPct?: number; priceMoveThresholdPct?: number; freezeMinutes?: number; force?: boolean }
  ): Promise<MultiVenueSymbolSnapshot> {
    const symbol = this.normalizeSymbol(rawSymbol);
    const nowMs = Date.now();
    const cached = this.symbolCache.get(symbol);
    if (!opts?.force && cached && cached.expiresAt > nowMs) {
      return cached.data;
    }

    const venues = await Promise.all([
      this.fetchBybit(symbol),
      this.fetchOkx(symbol),
      this.fetchBinance(symbol),
    ]);

    const fundingRates = venues
      .map((v) => v.fundingRate)
      .filter((f): f is number => typeof f === 'number' && Number.isFinite(f));

    let fundingSpreadBps: number | null = null;
    let crowdingSignal: MultiVenueSymbolSnapshot['crowdingSignal'] = 'neutral';
    let extremeFundingWarning = false;

    if (fundingRates.length > 0) {
      const maxF = Math.max(...fundingRates);
      const minF = Math.min(...fundingRates);
      const avgF = fundingRates.reduce((a, b) => a + b, 0) / fundingRates.length;
      fundingSpreadBps = Math.round((maxF - minF) * 10_000 * 100) / 100;
      extremeFundingWarning = Math.max(Math.abs(maxF), Math.abs(minF)) >= 0.0006;

      if (fundingSpreadBps >= 3.5) {
        crowdingSignal = 'divergence';
      } else if (avgF >= 0.0004) {
        crowdingSignal = 'crowded_long';
      } else if (avgF <= -0.0004) {
        crowdingSignal = 'crowded_short';
      }
    }

    const aggOiUsd = venues.reduce(
      (sum, v) => sum + (v.openInterestUsd && Number.isFinite(v.openInterestUsd) ? v.openInterestUsd : 0),
      0
    );
    const refPrice =
      venues.find((v) => v.available && v.markPrice && v.markPrice > 0)?.markPrice ?? 0;

    let oiChangePct: number | null = null;
    let priceChangePct: number | null = null;
    let flushRegime: DeskFlushRegime = 'NORMAL';

    const prev = this.baselines.get(symbol);
    if (prev && prev.oiUsd > 0 && aggOiUsd > 0 && prev.price > 0 && refPrice > 0) {
      oiChangePct = Math.round(((aggOiUsd - prev.oiUsd) / prev.oiUsd) * 10_000) / 100;
      priceChangePct = Math.round(((refPrice - prev.price) / prev.price) * 10_000) / 100;

      const oiDropThr = Math.abs(opts?.oiDropThresholdPct ?? 4);
      const pxThr = Math.abs(opts?.priceMoveThresholdPct ?? 3.5);
      const freezeMin = Math.max(5, Math.min(240, opts?.freezeMinutes ?? 45));

      if (oiChangePct <= -oiDropThr && Math.abs(priceChangePct) >= pxThr) {
        flushRegime = 'FLUSH';
        this.freezeUntil.set(symbol, nowMs + freezeMin * 60_000);
      } else if (oiChangePct <= -(oiDropThr * 0.5) || Math.abs(priceChangePct) >= pxThr * 0.65) {
        flushRegime = 'ELEVATED';
      }

      // Reset baseline every 60 min
      if (nowMs - prev.ts > 60 * 60_000) {
        this.baselines.set(symbol, { ts: nowMs, oiUsd: aggOiUsd, price: refPrice });
      }
    } else if (aggOiUsd > 0 && refPrice > 0) {
      this.baselines.set(symbol, { ts: nowMs, oiUsd: aggOiUsd, price: refPrice });
    }

    const activeFreezeMs = this.freezeUntil.get(symbol) ?? 0;
    const freezeActiveUntil = activeFreezeMs > nowMs ? new Date(activeFreezeMs).toISOString() : null;
    if (freezeActiveUntil) flushRegime = 'FLUSH';

    const data: MultiVenueSymbolSnapshot = {
      symbol,
      fetchedAt: new Date(nowMs).toISOString(),
      venues,
      fundingSpreadBps,
      crowdingSignal,
      extremeFundingWarning,
      flushRegime,
      oiChangePct,
      priceChangePct,
      freezeActiveUntil,
    };

    this.symbolCache.set(symbol, { expiresAt: nowMs + CACHE_TTL_MS, data });
    return data;
  }

  public async getMarketMood(force = false): Promise<MarketMoodSnapshot> {
    const nowMs = Date.now();
    if (!force && this.moodCache && this.moodCache.expiresAt > nowMs) {
      return this.moodCache.data;
    }

    let fearGreedValue: number | null = null;
    let fearGreedLabel = 'Unavailable';
    let fearGreedTimestamp: string | null = null;

    try {
      const json = (await this.fetchJson('https://api.alternative.me/fng/?limit=1')) as {
        data?: Array<{ value?: string; value_classification?: string; timestamp?: string }>;
      };
      const first = json?.data?.[0];
      if (first) {
        const val = Number(first.value);
        if (Number.isFinite(val)) fearGreedValue = val;
        if (first.value_classification) fearGreedLabel = String(first.value_classification);
        if (first.timestamp) {
          const tsSec = Number(first.timestamp);
          if (Number.isFinite(tsSec) && tsSec > 0) {
            fearGreedTimestamp = new Date(tsSec * 1000).toISOString();
          }
        }
      }
    } catch {
      // Keep graceful unavailable state
    }

    const data: MarketMoodSnapshot = {
      fetchedAt: new Date(nowMs).toISOString(),
      fearGreedValue,
      fearGreedLabel,
      fearGreedTimestamp,
      headlines: [],
    };
    this.moodCache = { expiresAt: nowMs + MOOD_CACHE_TTL_MS, data };
    return data;
  }
}
