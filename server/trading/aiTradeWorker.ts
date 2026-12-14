import { randomUUID } from 'node:crypto';
import {
  normalizeBybitAccountSlot,
  type AiTradeRuleRecord,
  type BybitAccountSlot,
  type BybitInterval,
  type BybitKline,
  type BybitPerpInstrument,
  type BybitTradeStatus,
} from '../../shared/types.ts';
import type { AppDatabase } from '../db/database.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import {
  BybitPrivateClient,
  decryptVaultSecret,
  maskApiKey,
  resolveBybitEnvironment,
  sanitizeApiCredential,
  type BybitPrivateCredentials,
} from '../bybit/privateClient.ts';
import type { PaperTradingWorker } from './paperTradingWorker.ts';
import type { AlertWorker } from '../alerts/alertWorker.ts';
import { getLastClosedBarBoundary } from '../alerts/alertWorker.ts';
import { computeCandleCloseMs } from '../alerts/smcEvaluator.ts';
import { closePaperPosition, createDefaultPaperAccount, placePaperOrder } from '../../src/lib/paperTrading.ts';
import {
  calculateRiskUsdOrderSizing,
  evaluateClosedCandleRuleCondition,
  formatBybitIntervalLabel,
  formatSmcTriggerLabel,
  hasCandleRangeTouchedTarget,
  hasPriceReachedTarget,
  resolveStopLossPriceFromRule,
} from './aiTradeRulesEngine.ts';

const MAX_CACHED_CANDLES = 400;
const RECONCILE_POLL_MS = 4_000;
const RECONCILE_AFTER_CLOSE_DELAY_MS = 4_000;
const RECONCILE_MAX_AGE_MS = 240_000;
const RECONCILE_FAILURE_COOLDOWN_MS = 45_000;
const INSTRUMENT_CACHE_TTL_MS = 10 * 60_000;

export function resolveBybitTradeCredentials(
  db: AppDatabase,
  userId: string,
  accountSlot: BybitAccountSlot = 'bybit_1'
): { creds: BybitPrivateCredentials; status: BybitTradeStatus } {
  const slot = normalizeBybitAccountSlot(accountSlot);
  const labels = db.getTradeAccountLabels(userId);
  const accountName = labels[slot];

  const stored = db.getTradeCredentials(userId, slot);
  if (stored) {
    try {
      const apiKey = decryptVaultSecret(stored.apiKeyEnc);
      const apiSecret = decryptVaultSecret(stored.apiSecretEnc);
      const environment = resolveBybitEnvironment(stored.environment, stored.testnet);
      const testnet = environment === 'testnet';
      return {
        creds: { apiKey, apiSecret, testnet, environment },
        status: {
          connected: true,
          source: 'user',
          testnet,
          environment,
          apiKeyMask: stored.apiKeyMask,
          updatedAt: stored.updatedAt,
          accountSlot: slot,
          accountName,
        },
      };
    } catch {
      // Fall through
    }
  }

  const rawEnvKey = slot === 'bybit_2' ? process.env.BYBIT_API_KEY_2 : process.env.BYBIT_API_KEY;
  const rawEnvSecret =
    slot === 'bybit_2' ? process.env.BYBIT_API_SECRET_2 : process.env.BYBIT_API_SECRET;
  const rawEnvNetwork =
    slot === 'bybit_2' ? process.env.BYBIT_ENVIRONMENT_2 : process.env.BYBIT_ENVIRONMENT;
  const rawEnvTestnet =
    slot === 'bybit_2' ? process.env.BYBIT_TESTNET_2 : process.env.BYBIT_TESTNET;

  const envKey = rawEnvKey ? sanitizeApiCredential(rawEnvKey) : '';
  const envSecret = rawEnvSecret ? sanitizeApiCredential(rawEnvSecret) : '';
  const envEnvironment = resolveBybitEnvironment(rawEnvNetwork, rawEnvTestnet === 'true');
  const envTestnet = envEnvironment === 'testnet';
  if (envKey && envSecret) {
    return {
      creds: {
        apiKey: envKey,
        apiSecret: envSecret,
        testnet: envTestnet,
        environment: envEnvironment,
      },
      status: {
        connected: true,
        source: 'server_env',
        testnet: envTestnet,
        environment: envEnvironment,
        apiKeyMask: maskApiKey(envKey),
        updatedAt: null,
        accountSlot: slot,
        accountName,
      },
    };
  }

  return {
    creds: { apiKey: '', apiSecret: '', testnet: false, environment: 'demo' },
    status: {
      connected: false,
      source: 'none',
      testnet: false,
      environment: 'demo',
      apiKeyMask: null,
      updatedAt: null,
      accountSlot: slot,
      accountName,
    },
  };
}

export interface AiTradeWorkerOptions {
  bybitClientFactory?: (creds: BybitPrivateCredentials) => BybitPrivateClient;
}

export class AiTradeWorker {
  private readonly db: AppDatabase;
  private readonly bybitRest: BybitRestClient;
  private readonly wsHub: BybitWsHub;
  private readonly paperTradingWorker: PaperTradingWorker;
  private readonly alertWorker?: AlertWorker;
  private readonly bybitClientFactory: (creds: BybitPrivateCredentials) => BybitPrivateClient;

  private activeRules: AiTradeRuleRecord[] = [];
  private readonly lastPrices = new Map<string, number>();
  private readonly candleBuffers = new Map<string, BybitKline[]>();
  private readonly loadingKeys = new Set<string>();
  private readonly reconciledKeys = new Map<string, number>();
  private readonly reconcileFailureAt = new Map<string, number>();
  private readonly executingIds = new Set<string>();
  private readonly tappingIds = new Set<string>();
  private instrumentCache = new Map<string, BybitPerpInstrument>();
  private instrumentCacheUpdatedAt = 0;

  private unsubTicker: (() => void) | null = null;
  private unsubKline: (() => void) | null = null;
  private unsubReconnect: (() => void) | null = null;
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private started = false;
  private reconcileInFlight = false;

  constructor(
    db: AppDatabase,
    bybitRest: BybitRestClient,
    wsHub: BybitWsHub,
    paperTradingWorker: PaperTradingWorker,
    alertWorker?: AlertWorker,
    options?: AiTradeWorkerOptions
  ) {
    this.db = db;
    this.bybitRest = bybitRest;
    this.wsHub = wsHub;
    this.paperTradingWorker = paperTradingWorker;
    this.alertWorker = alertWorker;
    this.bybitClientFactory =
      options?.bybitClientFactory ?? ((creds) => new BybitPrivateClient(creds));
  }

  public start(): void {
    if (this.started) return;
    this.started = true;
    const stale = this.db.failStaleExecutingAiTradeRules();
    if (stale > 0) {
      console.warn(`[AiTradeWorker] Marked ${stale} interrupted AI trade rule(s) as failed.`);
    }

    this.unsubTicker = this.wsHub.onTicker((symbol, data) => {
      if (typeof data.lastPrice === 'number' && Number.isFinite(data.lastPrice) && data.lastPrice > 0) {
        void this.handleTickerTick(symbol, data.lastPrice);
      }
    });

    this.unsubKline = this.wsHub.onKline((symbol, interval, kline) => {
      void this.handleKlineUpdate(symbol, interval, kline);
    });

    this.unsubReconnect = this.wsHub.onUpstreamReconnect(() => {
      this.reconciledKeys.clear();
      void this.reconcileMissedCandleCloses();
    });

    this.reconcileTimer = setInterval(() => {
      void this.reconcileMissedCandleCloses();
    }, RECONCILE_POLL_MS);

    this.refresh();
  }

  public stop(): void {
    this.started = false;
    this.unsubTicker?.();
    this.unsubTicker = null;
    this.unsubKline?.();
    this.unsubKline = null;
    this.unsubReconnect?.();
    this.unsubReconnect = null;
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    this.wsHub.pinServerTopics('ai_trade_worker', []);
  }

  public getActiveCount(): number {
    return this.activeRules.length;
  }

  public getLatestKnownPrice(symbol: string): number | null {
    const px = this.lastPrices.get(symbol.toUpperCase());
    return typeof px === 'number' && Number.isFinite(px) && px > 0 ? px : null;
  }

  public refresh(notifyUserId?: string): void {
    this.activeRules = this.db.listActiveAiTradeRules();

    const pinnedTopics = new Set<string>();
    const bufferPairs = new Set<string>();
    for (const rule of this.activeRules) {
      pinnedTopics.add(`tickers.${rule.symbol}`);
      pinnedTopics.add(`kline.${rule.timeframe}.${rule.symbol}`);
      bufferPairs.add(`${rule.symbol}:${rule.timeframe}`);
      if (rule.kind === 'conditional_entry') {
        pinnedTopics.add(`kline.1.${rule.symbol}`);
      }
    }

    if (this.started) {
      this.wsHub.pinServerTopics('ai_trade_worker', Array.from(pinnedTopics));
      for (const pairKey of bufferPairs) {
        const [sym, tf] = pairKey.split(':') as [string, BybitInterval];
        void this.ensureCandleBuffer(sym, tf);
      }
    }

    if (notifyUserId) {
      this.broadcastUserRules(notifyUserId);
    }
  }

  private broadcastUserRules(userId: string): void {
    const rules = this.db.listAiTradeRules(userId);
    this.wsHub.sendToUser(userId, {
      type: 'ai_trade_rules_updated',
      rules,
    });
  }

  private async ensureInstruments(force = false): Promise<Map<string, BybitPerpInstrument>> {
    const now = Date.now();
    if (!force && this.instrumentCache.size > 0 && now - this.instrumentCacheUpdatedAt < INSTRUMENT_CACHE_TTL_MS) {
      return this.instrumentCache;
    }
    try {
      const list = await this.bybitRest.getLinearPerpInstruments();
      if (list.length > 0) {
        const map = new Map<string, BybitPerpInstrument>();
        for (const item of list) {
          map.set(item.symbol, item);
        }
        this.instrumentCache = map;
        this.instrumentCacheUpdatedAt = now;
      }
    } catch (err) {
      console.warn('[AiTradeWorker] Failed to refresh instruments:', err);
    }
    return this.instrumentCache;
  }

  private async getInstrument(symbol: string): Promise<BybitPerpInstrument> {
    let map = await this.ensureInstruments(false);
    let inst = map.get(symbol);
    if (!inst) {
      map = await this.ensureInstruments(true);
      inst = map.get(symbol);
    }
    return (
      inst ?? {
        symbol,
        baseCoin: symbol.replace(/USDT$/, ''),
        quoteCoin: 'USDT',
        settleCoin: 'USDT',
        contractType: 'LinearPerpetual',
        status: 'Trading',
        tickSize: 0.01,
        priceScale: 2,
        minOrderQty: 0.001,
        qtyStep: 0.001,
        maxLeverage: 50,
        fundingIntervalMinutes: 480,
        launchTime: 0,
      }
    );
  }

  private async ensureCandleBuffer(symbol: string, interval: BybitInterval): Promise<BybitKline[]> {
    const key = `${symbol}:${interval}`;
    const existing = this.candleBuffers.get(key);
    if (existing && existing.length >= 120) {
      return existing;
    }
    if (this.loadingKeys.has(key)) {
      return existing ?? [];
    }
    this.loadingKeys.add(key);
    try {
      const res = await this.bybitRest.getKlines({ symbol, interval, limit: 300 });
      const klines = res.klines ?? [];
      if (klines.length > 0) {
        this.candleBuffers.set(key, klines.slice(-MAX_CACHED_CANDLES));
      }
      return this.candleBuffers.get(key) ?? [];
    } catch (err) {
      console.warn(`[AiTradeWorker] Buffer preload failed for ${key}:`, err);
      return existing ?? [];
    } finally {
      this.loadingKeys.delete(key);
    }
  }

  private upsertCandleBuffer(symbol: string, interval: BybitInterval, bar: BybitKline): BybitKline[] {
    const key = `${symbol}:${interval}`;
    const list = this.candleBuffers.get(key) ?? [];
    const last = list[list.length - 1];
    if (!last || bar.time > last.time) {
      list.push(bar);
    } else if (bar.time === last.time) {
      list[list.length - 1] = bar;
    } else {
      let existingIdx = -1;
      for (let i = list.length - 1; i >= 0; i -= 1) {
        if (list[i].time === bar.time) {
          existingIdx = i;
          break;
        }
        if (list[i].time < bar.time) {
          break;
        }
      }
      if (existingIdx >= 0) {
        list[existingIdx] = bar;
      } else {
        let insertIdx = list.length;
        for (let i = list.length - 1; i >= 0; i -= 1) {
          if (list[i].time < bar.time) {
            insertIdx = i + 1;
            break;
          }
          insertIdx = i;
        }
        list.splice(insertIdx, 0, bar);
      }
    }
    if (list.length > MAX_CACHED_CANDLES) {
      list.splice(0, list.length - MAX_CACHED_CANDLES);
    }
    this.candleBuffers.set(key, list);
    return list;
  }

  public async handleTickerTick(symbol: string, price: number): Promise<void> {
    if (!Number.isFinite(price) || price <= 0) return;
    const prevPrice = this.lastPrices.get(symbol);
    this.lastPrices.set(symbol, price);

    const rules = this.activeRules.filter((r) => r.symbol === symbol);
    if (rules.length === 0) return;

    const inst = await this.getInstrument(symbol);

    for (const rule of rules) {
      if (rule.kind !== 'conditional_entry') continue;
      if (rule.status === 'waiting_tap' && typeof rule.tapPrice === 'number' && rule.tapPrice > 0) {
        const hit = hasPriceReachedTarget({
          targetPrice: rule.tapPrice,
          currentPrice: price,
          prevPrice: prevPrice ?? null,
          referencePrice: rule.armReferencePrice,
          tickSize: inst.tickSize,
        });
        if (hit) {
          await this.markRuleTapped(rule, price, Date.now());
        }
        continue;
      }

      if (
        rule.status === 'waiting_trigger' &&
        rule.entryMode === 'price_then_price' &&
        typeof rule.triggerPrice === 'number' &&
        rule.triggerPrice > 0
      ) {
        const hit = hasPriceReachedTarget({
          targetPrice: rule.triggerPrice,
          currentPrice: price,
          prevPrice: prevPrice ?? null,
          referencePrice: rule.tappedPrice ?? rule.tapPrice,
          tickSize: inst.tickSize,
        });
        if (hit) {
          await this.executeRule(rule, {
            triggerPrice: price,
            reasonLabel: 'Price target reached after tap',
          });
        }
      }
    }
  }

  public async handleKlineUpdate(
    symbol: string,
    interval: BybitInterval,
    kline: BybitKline
  ): Promise<void> {
    const buffer = this.upsertCandleBuffer(symbol, interval, kline);
    if (kline.close > 0) {
      this.lastPrices.set(symbol, kline.close);
    }

    // Check 1m wick tap recovery for conditional entries ONLY on 1m candles that opened
    // at or after rule creation / tap time (so pre-creation or pre-tap wicks within the same
    // minute never cause false immediate taps or false immediate triggers; live ticker ticks
    // handle real-time intra-minute fills during the partial creation/tap minute).
    if (interval === '1') {
      const candleOpenMs = kline.time * 1000;
      const rules = this.activeRules.filter(
        (r) => r.symbol === symbol && r.kind === 'conditional_entry'
      );
      if (rules.length > 0) {
        const inst = await this.getInstrument(symbol);
        for (const rule of rules) {
          const createdMs = Date.parse(rule.createdAt) || 0;
          if (rule.status === 'waiting_tap' && typeof rule.tapPrice === 'number' && rule.tapPrice > 0) {
            if (candleOpenMs < createdMs) continue;
            if (
              hasCandleRangeTouchedTarget({
                targetPrice: rule.tapPrice,
                candleLow: kline.low,
                candleHigh: kline.high,
                tickSize: inst.tickSize,
              })
            ) {
              await this.markRuleTapped(rule, kline.close, Date.now());
            }
          } else if (
            rule.status === 'waiting_trigger' &&
            rule.entryMode === 'price_then_price' &&
            typeof rule.triggerPrice === 'number' &&
            rule.triggerPrice > 0 &&
            rule.tappedAtMs != null &&
            candleOpenMs >= rule.tappedAtMs
          ) {
            if (
              hasCandleRangeTouchedTarget({
                targetPrice: rule.triggerPrice,
                candleLow: kline.low,
                candleHigh: kline.high,
                tickSize: inst.tickSize,
              })
            ) {
              await this.executeRule(rule, {
                triggerPrice: rule.triggerPrice,
                reasonLabel: 'Price target reached after tap',
              });
            }
          }
        }
      }
    }

    if (!kline.confirm) return;

    const matching = this.activeRules.filter(
      (r) => r.symbol === symbol && r.timeframe === interval && r.status === 'waiting_trigger'
    );
    if (matching.length === 0) return;

    let bars = buffer;
    if (bars.length < 30 && matching.some((r) => r.entryMode === 'price_then_smc')) {
      const loaded = await this.ensureCandleBuffer(symbol, interval);
      if (loaded.length > bars.length) {
        bars = this.upsertCandleBuffer(symbol, interval, kline);
      }
    }
    const confirmedIdx = bars.findIndex((b) => b.time === kline.time);
    const nowMs = Date.now();
    const closedBars =
      confirmedIdx >= 0
        ? bars.slice(0, confirmedIdx + 1)
        : bars.filter(
            (b) => Boolean(b.confirm) || computeCandleCloseMs(b.time, interval) <= nowMs + 1000
          );
    if (closedBars.length === 0) return;

    await this.evaluateClosedSliceForRules(matching, closedBars);
  }

  private async evaluateClosedSliceForRules(
    rules: AiTradeRuleRecord[],
    closedBars: BybitKline[]
  ): Promise<void> {
    for (const rule of rules) {
      const res = evaluateClosedCandleRuleCondition({
        rule,
        closedBars,
        isConfirmedClose: true,
      });
      if (!res.triggered) continue;
      const label =
        rule.kind === 'conditional_exit'
          ? `${formatBybitIntervalLabel(rule.timeframe)} candle closed ${
              rule.exitCondition === 'candle_close_above' ? 'above' : 'below'
            } ${rule.exitLevel}`
          : `${formatBybitIntervalLabel(rule.timeframe)} ${formatSmcTriggerLabel(
              rule.smcEvent ?? 'internal_choch'
            )}`;
      await this.executeRule(rule, {
        triggerPrice: res.closePrice ?? closedBars[closedBars.length - 1].close,
        closedBars,
        reasonLabel: label,
      });
    }
  }

  public async reconcileMissedCandleCloses(): Promise<void> {
    if (!this.started || this.reconcileInFlight || this.activeRules.length === 0) return;
    this.reconcileInFlight = true;
    try {
      const nowMs = Date.now();
      const pairBuckets = new Map<string, { symbol: string; interval: BybitInterval; rules: AiTradeRuleRecord[] }>();
      for (const rule of this.activeRules) {
        if (rule.status !== 'waiting_trigger') continue;
        if (rule.kind === 'conditional_entry' && rule.entryMode !== 'price_then_smc') continue;
        const key = `${rule.symbol}:${rule.timeframe}`;
        const existing = pairBuckets.get(key);
        if (existing) existing.rules.push(rule);
        else pairBuckets.set(key, { symbol: rule.symbol, interval: rule.timeframe, rules: [rule] });
      }

      for (const [key, bucket] of pairBuckets.entries()) {
        const boundary = getLastClosedBarBoundary(bucket.interval, nowMs);
        const ageMs = nowMs - boundary.closeMs;
        if (ageMs < RECONCILE_AFTER_CLOSE_DELAY_MS || ageMs > RECONCILE_MAX_AGE_MS) {
          continue;
        }
        const reconciledKey = `${key}:${boundary.openSec}`;
        if (this.reconciledKeys.has(reconciledKey)) continue;
        const lastFail = this.reconcileFailureAt.get(reconciledKey) ?? 0;
        if (nowMs - lastFail < RECONCILE_FAILURE_COOLDOWN_MS) continue;

        try {
          const res = await this.bybitRest.getKlines({
            symbol: bucket.symbol,
            interval: bucket.interval,
            limit: 300,
            bypassCache: true,
          });
          const raw = res.klines ?? [];
          const closedBars = raw.filter(
            (b: BybitKline) => computeCandleCloseMs(b.time, bucket.interval) <= boundary.closeMs + 1000
          );
          if (closedBars.length > 0 && closedBars[closedBars.length - 1].time === boundary.openSec) {
            this.candleBuffers.set(key, closedBars.slice(-MAX_CACHED_CANDLES));
            this.reconciledKeys.set(reconciledKey, nowMs);
            if (this.reconciledKeys.size > 1500) {
              const oldest = this.reconciledKeys.keys().next().value;
              if (oldest) this.reconciledKeys.delete(oldest);
            }
            await this.evaluateClosedSliceForRules(bucket.rules, closedBars);
          }
        } catch (err) {
          this.reconcileFailureAt.set(reconciledKey, nowMs);
          console.warn(`[AiTradeWorker] Reconcile error for ${key}:`, err);
        }
      }
    } finally {
      this.reconcileInFlight = false;
    }
  }

  private async markRuleTapped(
    rule: AiTradeRuleRecord,
    tappedPrice: number,
    tappedAtMs: number
  ): Promise<void> {
    if (this.tappingIds.has(rule.id)) return;
    this.tappingIds.add(rule.id);
    try {
      const current = this.db.getAiTradeRule(rule.userId, rule.id);
      if (!current || current.status !== 'waiting_tap') return;

      const updated = this.db.updateAiTradeRule(
        rule.id,
        {
          status: 'waiting_trigger',
          tappedPrice,
          tappedAtMs,
        },
        rule.userId
      );
      if (!updated) return;
      this.refresh(rule.userId);

      const nextStepText =
        updated.entryMode === 'price_then_smc'
          ? `waiting for ${formatBybitIntervalLabel(updated.timeframe)} ${formatSmcTriggerLabel(
              updated.smcEvent ?? 'internal_choch'
            )} close`
          : `waiting for ${updated.triggerPrice}`;

      await this.alertWorker
        ?.dispatchAiTradeNotification(updated.userId, {
          ruleId: updated.id,
          symbol: updated.symbol,
          timeframe: updated.timeframe,
          accountLabel: updated.accountLabel,
          title: `Tap Confirmed · ${updated.symbol}`,
          message: `Tapped ${updated.tapPrice} (${tappedPrice}); ${nextStepText}.`,
          triggerPrice: tappedPrice,
          direction: updated.side === 'Sell' ? 'bearish' : 'bullish',
        })
        .catch(() => {});
    } finally {
      this.tappingIds.delete(rule.id);
    }
  }

  public async executeRule(
    rule: AiTradeRuleRecord,
    context: {
      triggerPrice: number;
      closedBars?: BybitKline[];
      reasonLabel: string;
    }
  ): Promise<AiTradeRuleRecord | null> {
    if (this.executingIds.has(rule.id)) return null;
    this.executingIds.add(rule.id);
    try {
      const claimed = this.db.claimAiTradeRuleForExecution(rule.id, ['waiting_trigger']);
      if (!claimed) return null;
      this.refresh(claimed.userId);

      if (claimed.kind === 'conditional_exit') {
        return await this.executeConditionalExit(claimed, context);
      }
      return await this.executeConditionalEntry(claimed, context);
    } finally {
      this.executingIds.delete(rule.id);
    }
  }

  private async executeConditionalExit(
    rule: AiTradeRuleRecord,
    context: { triggerPrice: number; reasonLabel: string }
  ): Promise<AiTradeRuleRecord | null> {
    try {
      const exitPrice = context.triggerPrice;
      const nowMs = Date.now();
      let closedQty = 0;
      let orderId = '';

      if (rule.account === 'paper') {
        const stored = this.db.getPaperAccount(rule.userId);
        let state = stored?.state ?? createDefaultPaperAccount();
        const matching = state.positions.filter(
          (p) => p.symbol === rule.symbol && (!rule.side || p.side === rule.side)
        );
        if (matching.length === 0) {
          throw new Error(`No open Paper position found on ${rule.symbol} to close.`);
        }
        for (const pos of matching) {
          closedQty += pos.qty;
          state = closePaperPosition(state, pos.id, exitPrice, 'manual', nowMs);
        }
        const saved = this.db.savePaperAccount(rule.userId, state, nowMs);
        this.paperTradingWorker.refreshUser(rule.userId);
        this.wsHub.sendToUser(rule.userId, {
          type: 'paper_account_updated',
          state: saved.state,
          updatedAt: saved.updatedAt,
          sourceClientId: 'ai-trade-worker',
        });
        orderId = `paper-exit-${nowMs}`;
      } else {
        const { creds, status } = resolveBybitTradeCredentials(this.db, rule.userId, rule.account);
        if (!status.connected) {
          throw new Error(`${rule.accountLabel} API credentials are not connected.`);
        }
        const client = this.bybitClientFactory(creds);
        const positions = await client.getPositions(rule.symbol);
        const matching = positions.filter(
          (p) =>
            p.symbol === rule.symbol &&
            p.size > 0 &&
            p.side !== 'None' &&
            (!rule.side || p.side === rule.side)
        );
        if (matching.length === 0) {
          throw new Error(`No open ${rule.accountLabel} position found on ${rule.symbol} to close.`);
        }
        const orderIds: string[] = [];
        for (const pos of matching) {
          closedQty += pos.size;
          const closeSide = pos.side === 'Buy' ? 'Sell' : 'Buy';
          const placed = await client.placeOrder({
            symbol: rule.symbol,
            side: closeSide,
            orderType: 'Market',
            qty: pos.size,
            reduceOnly: true,
            positionIdx: pos.positionIdx,
            accountSlot: rule.account,
          });
          if (placed.orderId) orderIds.push(placed.orderId);
        }
        orderId = orderIds.join(',');
      }

      const finalized = this.db.updateAiTradeRule(
        rule.id,
        {
          status: 'executed',
          executedOrderId: orderId || null,
          executedEntryPrice: exitPrice,
          executedQty: closedQty,
          executedAt: new Date(nowMs).toISOString(),
          errorMessage: null,
        },
        rule.userId
      );
      this.refresh(rule.userId);

      await this.alertWorker
        ?.dispatchAiTradeNotification(rule.userId, {
          ruleId: rule.id,
          symbol: rule.symbol,
          timeframe: rule.timeframe,
          accountLabel: rule.accountLabel,
          title: `Market Exit Executed · ${rule.symbol}`,
          message: `Closed ${closedQty} ${rule.symbol} @ ${exitPrice} (${context.reasonLabel}).`,
          triggerPrice: exitPrice,
          direction: 'neutral',
        })
        .catch(() => {});

      return finalized;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Conditional exit failed';
      const failed = this.db.updateAiTradeRule(
        rule.id,
        { status: 'failed', errorMessage },
        rule.userId
      );
      this.refresh(rule.userId);
      await this.alertWorker
        ?.dispatchAiTradeNotification(rule.userId, {
          ruleId: rule.id,
          symbol: rule.symbol,
          timeframe: rule.timeframe,
          accountLabel: rule.accountLabel,
          title: `Exit Failed · ${rule.symbol}`,
          message: errorMessage,
          triggerPrice: context.triggerPrice,
          direction: 'neutral',
        })
        .catch(() => {});
      return failed;
    }
  }

  private async executeConditionalEntry(
    rule: AiTradeRuleRecord,
    context: { triggerPrice: number; closedBars?: BybitKline[]; reasonLabel: string }
  ): Promise<AiTradeRuleRecord | null> {
    try {
      const side = rule.side === 'Sell' ? 'Sell' : 'Buy';
      const instrument = await this.getInstrument(rule.symbol);
      let closedBars = context.closedBars ?? [];
      if (closedBars.length === 0) {
        const cached = await this.ensureCandleBuffer(rule.symbol, rule.timeframe);
        const nowMs = Date.now();
        closedBars = cached.filter((b) => computeCandleCloseMs(b.time, rule.timeframe) <= nowMs);
      }

      const slRes = resolveStopLossPriceFromRule({
        rule,
        entryPrice: context.triggerPrice,
        closedBars,
        instrument,
      });
      if (slRes.ok === false) {
        throw new Error(slRes.error);
      }

      const sizingRes = calculateRiskUsdOrderSizing({
        side,
        entryPrice: context.triggerPrice,
        stopLoss: slRes.stopLoss,
        riskUsd: rule.riskUsd,
        rrRatio: rule.rrRatio ?? 2,
        instrument,
      });
      if (sizingRes.ok === false) {
        throw new Error(sizingRes.error);
      }

      const sizing = sizingRes.result;
      const nowMs = Date.now();
      let orderId = '';

      if (rule.account === 'paper') {
        const stored = this.db.getPaperAccount(rule.userId);
        const curState = stored?.state ?? createDefaultPaperAccount();
        const leverage = rule.leverage ?? 10;
        const requiredMargin = (sizing.qty * sizing.entryPrice) / Math.max(1, leverage);
        if (requiredMargin > curState.balanceUsd) {
          throw new Error(
            `Insufficient Paper balance ($${curState.balanceUsd.toFixed(2)}) for required margin $${requiredMargin.toFixed(2)}.`
          );
        }
        orderId = `paper-ai-${randomUUID()}`;
        const nextState = placePaperOrder(curState, {
          id: orderId,
          symbol: rule.symbol,
          side,
          orderType: 'Market',
          qty: sizing.qty,
          entryPrice: sizing.entryPrice,
          livePrice: sizing.entryPrice,
          leverage,
          takeProfit: sizing.takeProfit,
          stopLoss: sizing.stopLoss,
          nowMs,
        });
        const saved = this.db.savePaperAccount(rule.userId, nextState, nowMs);
        this.paperTradingWorker.refreshUser(rule.userId);
        this.wsHub.sendToUser(rule.userId, {
          type: 'paper_account_updated',
          state: saved.state,
          updatedAt: saved.updatedAt,
          sourceClientId: 'ai-trade-worker',
        });
      } else {
        const { creds, status } = resolveBybitTradeCredentials(this.db, rule.userId, rule.account);
        if (!status.connected) {
          throw new Error(`${rule.accountLabel} API credentials are not connected.`);
        }
        const client = this.bybitClientFactory(creds);
        const orderSide: 'Buy' | 'Sell' = side === 'Sell' ? 'Sell' : 'Buy';
        const baseOrder = {
          symbol: rule.symbol,
          side: orderSide,
          orderType: 'Market' as const,
          qty: sizing.qty,
          takeProfit: sizing.takeProfit,
          stopLoss: sizing.stopLoss,
          accountSlot: rule.account,
        };
        let placed: { orderId: string; orderLinkId: string };
        try {
          placed = await client.placeOrder(baseOrder);
        } catch (orderErr) {
          // Bybit Hedge Mode rejects positionIdx=0 with retCode 10001 ("position idx not match position mode");
          // retry once with explicit hedge positionIdx (1=Buy, 2=Sell).
          const retCode =
            orderErr && typeof orderErr === 'object' && 'retCode' in orderErr
              ? Number((orderErr as { retCode?: unknown }).retCode)
              : NaN;
          const msg = orderErr instanceof Error ? orderErr.message.toLowerCase() : '';
          if (retCode === 10001 || msg.includes('position idx')) {
            placed = await client.placeOrder({
              ...baseOrder,
              positionIdx: side === 'Buy' ? 1 : 2,
            });
          } else {
            throw orderErr;
          }
        }
        orderId = placed.orderId;
      }

      const finalized = this.db.updateAiTradeRule(
        rule.id,
        {
          status: 'executed',
          executedOrderId: orderId || null,
          executedEntryPrice: sizing.entryPrice,
          executedQty: sizing.qty,
          executedSl: sizing.stopLoss,
          executedTp: sizing.takeProfit,
          executedAt: new Date(nowMs).toISOString(),
          errorMessage: null,
        },
        rule.userId
      );
      this.refresh(rule.userId);

      await this.alertWorker
        ?.dispatchAiTradeNotification(rule.userId, {
          ruleId: rule.id,
          symbol: rule.symbol,
          timeframe: rule.timeframe,
          accountLabel: rule.accountLabel,
          title: `Market ${side} Executed · ${rule.symbol}`,
          message: `Entry ${sizing.entryPrice} | SL ${sizing.stopLoss} | TP ${sizing.takeProfit} | Qty ${sizing.qty} | Risk $${sizing.actualRiskUsd.toFixed(
            2
          )} (1:${sizing.rrRatio}) · ${context.reasonLabel}`,
          triggerPrice: sizing.entryPrice,
          direction: side === 'Buy' ? 'bullish' : 'bearish',
        })
        .catch(() => {});

      return finalized;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Conditional entry failed';
      const failed = this.db.updateAiTradeRule(
        rule.id,
        { status: 'failed', errorMessage },
        rule.userId
      );
      this.refresh(rule.userId);
      await this.alertWorker
        ?.dispatchAiTradeNotification(rule.userId, {
          ruleId: rule.id,
          symbol: rule.symbol,
          timeframe: rule.timeframe,
          accountLabel: rule.accountLabel,
          title: `Entry Failed · ${rule.symbol}`,
          message: errorMessage,
          triggerPrice: context.triggerPrice,
          direction: rule.side === 'Sell' ? 'bearish' : 'bullish',
        })
        .catch(() => {});
      return failed;
    }
  }
}
