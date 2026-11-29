import type {
  AlertLogRecord,
  AlertRuleRecord,
  BybitInterval,
  BybitKline,
  BybitTicker,
  SmcDirection,
  SmcSentinelAlertRule,
  SmcSentinelTimeframe,
} from '../../shared/types.ts';
import type { AppDatabase } from '../db/database.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import { isValidInterval } from '../bybit/parser.ts';
import {
  DEFAULT_ALERTS_WATCHLIST,
  DEFAULT_SMC_SENTINEL_RULES,
} from '../../src/lib/smcSentinelConfig.ts';
import { evaluateCandleAlert, evaluatePriceAlert } from './evaluator.ts';
import {
  BOT_TF_TO_BYBIT,
  BYBIT_TO_SMC_TF,
  SMC_EVENT_LABELS,
  SMC_MTF_MAP,
  computeCandleCloseMs,
  evaluateSmcEventRulesForBar,
  getRequiredExtraIntervalsForEvents,
  mapSmcTfToBybitInterval,
  normalizeBotTf,
  type SmcMtfContext,
} from './smcEvaluator.ts';
import {
  TelegramService,
  buildTopicKey,
  buildTopicName,
  isSupergroupChatId,
  isValidTelegramChatId,
  normalizeTelegramTf,
  TELEGRAM_TOPIC_COLORS,
  type TelegramTopicSpec,
} from './telegramService.ts';

const ALERT_COOLDOWN_MS = 60_000;
const MAX_CACHED_CANDLES = 250;
const PRELOAD_CANDLE_LIMIT = 250;
const BUFFER_PRELOAD_CONCURRENCY = 4;
const PRELOAD_RETRY_BACKOFF_MS = 60_000;
const DEFAULT_SMC_BATCH_WINDOW_MS = 2_500;
const ENV_DEFAULT_USER_ID = '__env_default__';

const PRICE_CONDITIONS = new Set(['price_above', 'price_below']);

interface IndexedSmcRule {
  userId: string;
  rule: SmcSentinelAlertRule;
  symbolSet: Set<string>;
}

interface PendingSmcGroupBatch {
  key: string;
  userId: string;
  bybitInterval: BybitInterval;
  timeframeLabel: SmcSentinelTimeframe;
  barTime: number;
  closeTimeMs: number;
  direction: SmcDirection;
  combo: string[];
  symbols: Map<string, number>; // symbol -> triggerPrice
  ruleIds: Set<string>;
  ruleNames: Set<string>;
  channels: Set<string>;
  timer: ReturnType<typeof setTimeout> | null;
}

export interface AlertWorkerOptions {
  /** Coalescing window (ms) for grouping same-candle same-event SMC hits across pairs into one message */
  batchWindowMs?: number;
}

export interface AlertWorkerDiagnostics {
  priceAndIndicatorRules: number;
  smcEventRules: number;
  totalActiveRules: number;
  envFallbackActive: boolean;
  candleBuffersTotal: number;
  hydratedBuffers: number;
  loadingBuffers: number;
  queuedPreloads: number;
  telegramConfigured: boolean;
  telegramDefaultChatConfigured: boolean;
}

export class AlertWorker {
  private readonly db: AppDatabase;
  private readonly bybitRest: BybitRestClient;
  private readonly wsHub: BybitWsHub;
  public readonly telegram: TelegramService;
  private readonly batchWindowMs: number;

  private activeRules: Array<AlertRuleRecord & { userId: string }> = [];
  private smcConfigs: Array<{ userId: string; rules: SmcSentinelAlertRule[]; watchlist: string[] }> = [];
  private smcIndexByKey = new Map<string, IndexedSmcRule[]>();
  private envFallbackActive = false;

  private readonly lastPriceBySymbol = new Map<string, number>();
  private readonly candleBuffers = new Map<string, BybitKline[]>();
  private readonly hydratedBufferKeys = new Set<string>();
  private readonly loadingKeys = new Set<string>();
  private readonly failedPreloadUntil = new Map<string, number>();
  private readonly pendingPreloadKeys: Array<{ symbol: string; interval: BybitInterval }> = [];
  private activePreloadWorkers = 0;
  private readonly cooldowns = new Map<string, number>();
  private readonly firedSmcBarKeys = new Map<string, number>();
  private readonly pendingSmcBatches = new Map<string, PendingSmcGroupBatch>();

  private unsubTicker: (() => void) | null = null;
  private unsubKline: (() => void) | null = null;

  constructor(
    db: AppDatabase,
    bybitRest: BybitRestClient,
    wsHub: BybitWsHub,
    telegram?: TelegramService,
    options?: AlertWorkerOptions
  ) {
    this.db = db;
    this.bybitRest = bybitRest;
    this.wsHub = wsHub;
    this.telegram = telegram ?? new TelegramService(db);
    this.batchWindowMs =
      typeof options?.batchWindowMs === 'number' && options.batchWindowMs >= 0
        ? options.batchWindowMs
        : DEFAULT_SMC_BATCH_WINDOW_MS;
  }

  public start(): void {
    this.unsubTicker = this.wsHub.onTicker((symbol, delta) => {
      this.handleTicker(symbol, delta);
    });
    this.unsubKline = this.wsHub.onKline((symbol, interval, kline) => {
      this.handleKline(symbol, interval, kline);
    });
    this.refresh(false);

    const byUser = new Map<string, number>();
    let defaultChatExtra = 0;
    for (const cfg of this.smcConfigs) {
      const enabledCount = cfg.rules.filter((r) => r.enabled && r.events.length > 0).length;
      if (enabledCount === 0) continue;
      if (cfg.userId === ENV_DEFAULT_USER_ID) {
        defaultChatExtra += enabledCount;
      } else {
        byUser.set(cfg.userId, (byUser.get(cfg.userId) ?? 0) + enabledCount);
        const pushCfg = this.db.getUserPushConfig(cfg.userId);
        const defaultChat = this.telegram.getDefaultChatId();
        if (!pushCfg.telegramChatId || pushCfg.telegramChatId === defaultChat) {
          defaultChatExtra += enabledCount;
        }
      }
    }

    // Notify Telegram on every server boot / deploy / restart without creating duplicate topics
    void this.telegram
      .notifyStartup(this.activeRules, { defaultChat: defaultChatExtra, byUser })
      .catch((err) => {
        console.warn('[AlertWorker] Startup Telegram notification error:', err);
      });
  }

  public stop(): void {
    this.unsubTicker?.();
    this.unsubKline?.();
    this.unsubTicker = null;
    this.unsubKline = null;
    for (const batch of this.pendingSmcBatches.values()) {
      if (batch.timer) clearTimeout(batch.timer);
    }
    this.pendingSmcBatches.clear();
    this.wsHub.pinServerTopics('alert-worker', []);
  }

  public getActiveCount(): number {
    let smcCount = 0;
    for (const cfg of this.smcConfigs) {
      smcCount += cfg.rules.filter((r) => r.enabled && r.events.length > 0).length;
    }
    return this.activeRules.length + smcCount;
  }

  public getDiagnostics(): AlertWorkerDiagnostics {
    let smcEventRules = 0;
    for (const cfg of this.smcConfigs) {
      smcEventRules += cfg.rules.filter((r) => r.enabled && r.events.length > 0).length;
    }
    return {
      priceAndIndicatorRules: this.activeRules.length,
      smcEventRules,
      totalActiveRules: this.activeRules.length + smcEventRules,
      envFallbackActive: this.envFallbackActive,
      candleBuffersTotal: this.candleBuffers.size,
      hydratedBuffers: this.hydratedBufferKeys.size,
      loadingBuffers: this.loadingKeys.size,
      queuedPreloads: this.pendingPreloadKeys.length,
      telegramConfigured: this.telegram.isServerConfigured(),
      telegramDefaultChatConfigured: isValidTelegramChatId(this.telegram.getDefaultChatId()),
    };
  }

  public refresh(syncTopics = true): void {
    this.activeRules = this.db.listAllActiveAlerts();
    const dbConfigs = this.db.listAllSmcEventConfigs();
    this.smcConfigs = [...dbConfigs];
    this.envFallbackActive = false;

    // 24/7 Env-Only Fallback: when Render has TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID configured,
    // automatically run the default SMC Sentinel rules + watchlist even before any user logs in
    // or if no synced user config currently delivers to that default chat.
    const defaultChat = this.telegram.getDefaultChatId();
    const envFallbackAllowed = process.env.SMC_ENV_FALLBACK !== 'false';
    if (
      envFallbackAllowed &&
      this.telegram.isServerConfigured() &&
      defaultChat &&
      isValidTelegramChatId(defaultChat)
    ) {
      const hasUserCoveringDefaultChat = dbConfigs.some((cfg) => {
        if (!cfg.rules.some((r) => r.enabled && r.events.length > 0)) return false;
        const pushCfg = this.db.getUserPushConfig(cfg.userId);
        const effectiveChat = (pushCfg.telegramChatId || defaultChat).trim();
        return effectiveChat === defaultChat;
      });
      if (!hasUserCoveringDefaultChat) {
        this.smcConfigs.push({
          userId: ENV_DEFAULT_USER_ID,
          rules: DEFAULT_SMC_SENTINEL_RULES,
          watchlist: [...DEFAULT_ALERTS_WATCHLIST],
        });
        this.envFallbackActive = true;
      }
    }

    this.smcIndexByKey.clear();
    this.pendingPreloadKeys.length = 0;

    const topics = new Set<string>();
    const preloadSeen = new Set<string>();
    const now = Date.now();
    const queuePreload = (symbol: string, interval: BybitInterval) => {
      const key = `${symbol}:${interval}`;
      if (
        this.hydratedBufferKeys.has(key) ||
        this.loadingKeys.has(key) ||
        preloadSeen.has(key)
      ) {
        return;
      }
      const retryAt = this.failedPreloadUntil.get(key) ?? 0;
      if (now < retryAt) return;
      preloadSeen.add(key);
      this.pendingPreloadKeys.push({ symbol, interval });
    };

    for (const rule of this.activeRules) {
      if (PRICE_CONDITIONS.has(rule.conditionType)) {
        topics.add(`tickers.${rule.symbol}`);
      } else if (isValidInterval(rule.timeframe)) {
        topics.add(`kline.${rule.timeframe}.${rule.symbol}`);
        queuePreload(rule.symbol, rule.timeframe);
      }
    }

    for (const cfg of this.smcConfigs) {
      const enabledRules = cfg.rules.filter((r) => r.enabled && r.events.length > 0);
      if (enabledRules.length === 0) continue;

      for (const rule of enabledRules) {
        const targetSymbols =
          rule.symbols.length > 0
            ? rule.symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)
            : cfg.watchlist.map((s) => s.trim().toUpperCase()).filter(Boolean);
        if (targetSymbols.length === 0) continue;
        const symbolSet = new Set(targetSymbols);

        for (const tfLabel of rule.timeframes) {
          const bybitTf = mapSmcTfToBybitInterval(tfLabel);
          if (!isValidInterval(bybitTf)) continue;
          const extraIntervals = getRequiredExtraIntervalsForEvents(bybitTf, rule.events);

          for (const sym of symbolSet) {
            topics.add(`kline.${bybitTf}.${sym}`);
            queuePreload(sym, bybitTf);
            for (const extraTf of extraIntervals) {
              topics.add(`kline.${extraTf}.${sym}`);
              queuePreload(sym, extraTf);
            }
            const idxKey = `${sym}:${bybitTf}`;
            const bucket = this.smcIndexByKey.get(idxKey);
            if (bucket) {
              if (!bucket.some((entry) => entry.userId === cfg.userId && entry.rule.id === rule.id)) {
                bucket.push({ userId: cfg.userId, rule, symbolSet });
              }
            } else {
              this.smcIndexByKey.set(idxKey, [{ userId: cfg.userId, rule, symbolSet }]);
            }
          }
        }
      }
    }

    this.wsHub.pinServerTopics('alert-worker', Array.from(topics));
    this.drainPreloadQueue();

    if (syncTopics && this.telegram.isServerConfigured()) {
      void this.syncTelegramTopicsForActiveRules();
    }
  }

  private collectSmcTopicSpecs(rules: SmcSentinelAlertRule[]): TelegramTopicSpec[] {
    const specs: TelegramTopicSpec[] = [];
    const seen = new Set<string>();
    for (const rule of rules) {
      if (!rule.enabled) continue;
      for (const tf of rule.timeframes) {
        const bybitTf = mapSmcTfToBybitInterval(tf);
        const normTf = normalizeTelegramTf(bybitTf);
        for (const dir of rule.directions) {
          const key = buildTopicKey(normTf, dir);
          if (seen.has(key)) continue;
          seen.add(key);
          specs.push({
            kind: 'tf_dir',
            tf: normTf,
            direction: dir,
            key,
            name: buildTopicName(normTf, dir),
            color: TELEGRAM_TOPIC_COLORS[dir],
          });
        }
      }
    }
    return specs;
  }

  private async syncTelegramTopicsForActiveRules(): Promise<void> {
    const byChat = new Map<string, { autoTopics: boolean; specs: TelegramTopicSpec[] }>();
    const addSpecs = (chatId: string, autoTopics: boolean, nextSpecs: TelegramTopicSpec[]) => {
      if (nextSpecs.length === 0) return;
      const existing = byChat.get(chatId);
      if (!existing) {
        byChat.set(chatId, { autoTopics, specs: [...nextSpecs] });
        return;
      }
      const seen = new Set(existing.specs.map((s) => s.key));
      for (const s of nextSpecs) {
        if (!seen.has(s.key)) {
          seen.add(s.key);
          existing.specs.push(s);
        }
      }
    };

    const defaultChat = this.telegram.getDefaultChatId();
    if (defaultChat && isSupergroupChatId(defaultChat) && this.telegram.isEnvAutoTopicsEnabled()) {
      const ruleSpecs = this.telegram.collectTopicSpecsFromRules(this.activeRules);
      const smcSpecs = this.collectSmcTopicSpecs(this.smcConfigs.flatMap((c) => c.rules));
      addSpecs(defaultChat, true, [...ruleSpecs, ...smcSpecs]);
    }

    for (const entry of this.db.listConfiguredTelegramChats()) {
      if (!entry.autoTopics || !isSupergroupChatId(entry.telegramChatId)) continue;
      const userRules = this.activeRules.filter((r) => r.userId === entry.userId);
      const userSmcRules =
        this.smcConfigs.find((c) => c.userId === entry.userId)?.rules ?? [];
      const specs = [
        ...this.telegram.collectTopicSpecsFromRules(userRules),
        ...this.collectSmcTopicSpecs(userSmcRules),
      ];
      addSpecs(entry.telegramChatId, true, specs);
    }

    for (const [chatId, item] of byChat.entries()) {
      if (item.specs.length > 0) {
        await this.telegram.ensureTopics(chatId, item.specs, { allowAuto: item.autoTopics }).catch(() => {});
      }
    }
  }

  private drainPreloadQueue(): void {
    while (this.activePreloadWorkers < BUFFER_PRELOAD_CONCURRENCY && this.pendingPreloadKeys.length > 0) {
      const next = this.pendingPreloadKeys.shift();
      if (!next) break;
      this.activePreloadWorkers += 1;
      void this.ensureCandleBuffer(next.symbol, next.interval).finally(() => {
        this.activePreloadWorkers = Math.max(0, this.activePreloadWorkers - 1);
        this.drainPreloadQueue();
      });
    }
  }

  public async ensureCandleBuffer(symbol: string, interval: BybitInterval): Promise<void> {
    const key = `${symbol}:${interval}`;
    if (this.hydratedBufferKeys.has(key) || this.loadingKeys.has(key)) return;
    this.loadingKeys.add(key);
    try {
      const result = await this.bybitRest.getKlines({
        symbol,
        interval,
        limit: PRELOAD_CANDLE_LIMIT,
      });
      const mergedByTime = new Map<number, BybitKline>();
      for (const k of result.klines) {
        mergedByTime.set(k.time, k);
      }
      // Preserve any live WS klines that arrived while REST preload was in flight
      const liveExisting = this.candleBuffers.get(key) ?? [];
      for (const k of liveExisting) {
        mergedByTime.set(k.time, k);
      }
      const merged = Array.from(mergedByTime.values())
        .sort((a, b) => a.time - b.time)
        .slice(-MAX_CACHED_CANDLES);
      this.candleBuffers.set(key, merged);
      if (merged.length > 0) {
        this.hydratedBufferKeys.add(key);
        this.failedPreloadUntil.delete(key);
      }
    } catch {
      this.failedPreloadUntil.set(key, Date.now() + PRELOAD_RETRY_BACKOFF_MS);
    } finally {
      this.loadingKeys.delete(key);
    }
  }

  public handleTicker(symbol: string, delta: Partial<BybitTicker>): void {
    const price = delta.lastPrice;
    if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return;
    const prev = this.lastPriceBySymbol.get(symbol) ?? null;
    this.lastPriceBySymbol.set(symbol, price);

    const rules = this.activeRules.filter(
      (r) => r.symbol === symbol && PRICE_CONDITIONS.has(r.conditionType)
    );
    if (rules.length === 0) return;

    for (const rule of rules) {
      if (this.isOnCooldown(rule.id)) continue;
      const result = evaluatePriceAlert(rule.conditionType, rule.thresholdValue, symbol, prev, price);
      if (result?.triggered) {
        void this.dispatchAlert(rule, result.triggerPrice, result.message);
      }
    }
  }

  private buildMtfContext(symbol: string, interval: BybitInterval): SmcMtfContext {
    const botTf = normalizeBotTf(interval);
    const htfBot = SMC_MTF_MAP[botTf];
    const htfInterval = htfBot ? BOT_TF_TO_BYBIT[htfBot] : undefined;
    return {
      htfKlines: htfInterval ? this.candleBuffers.get(`${symbol}:${htfInterval}`) : undefined,
      dailyKlines: this.candleBuffers.get(`${symbol}:D`),
      weeklyKlines: this.candleBuffers.get(`${symbol}:W`),
      monthlyKlines: this.candleBuffers.get(`${symbol}:M`),
    };
  }

  public handleKline(symbol: string, interval: BybitInterval, kline: BybitKline): void {
    const key = `${symbol}:${interval}`;
    const rules = this.activeRules.filter(
      (r) => r.symbol === symbol && r.timeframe === interval && !PRICE_CONDITIONS.has(r.conditionType)
    );
    const smcEntries = this.smcIndexByKey.get(key) ?? [];

    // Always keep HTF/period buffers updated when we already track them for MTF strategies
    const shouldKeepBuffer =
      rules.length > 0 || smcEntries.length > 0 || this.candleBuffers.has(key);
    if (!shouldKeepBuffer) return;

    let buf = this.candleBuffers.get(key);
    if (!buf) {
      buf = [kline];
      this.candleBuffers.set(key, buf);
    } else {
      const last = buf[buf.length - 1];
      if (last && last.time === kline.time) {
        buf[buf.length - 1] = kline;
      } else if (!last || kline.time > last.time) {
        buf.push(kline);
        if (buf.length > MAX_CACHED_CANDLES) {
          buf.splice(0, buf.length - MAX_CACHED_CANDLES);
        }
      }
    }

    // Never let an early live WS kline block historical REST preload
    if (!this.hydratedBufferKeys.has(key) && !this.loadingKeys.has(key)) {
      const retryAt = this.failedPreloadUntil.get(key) ?? 0;
      if (Date.now() >= retryAt) {
        void this.ensureCandleBuffer(symbol, interval);
      }
    }

    const isConfirmedClose = Boolean(kline.confirm);
    for (const rule of rules) {
      if (this.isOnCooldown(rule.id)) continue;
      const result = evaluateCandleAlert(
        rule.conditionType,
        rule.thresholdValue,
        symbol,
        interval,
        buf,
        isConfirmedClose
      );
      if (result?.triggered) {
        void this.dispatchAlert(rule, result.triggerPrice, result.message);
      }
    }

    // Strict closed-candle SMC evaluation (matches smc_bot — zero mid-bar repainting)
    if (isConfirmedClose && smcEntries.length > 0 && buf.length >= 15) {
      const tfLabel = (BYBIT_TO_SMC_TF[interval] ?? '15m') as SmcSentinelTimeframe;
      const entriesByUser = new Map<string, SmcSentinelAlertRule[]>();
      for (const entry of smcEntries) {
        const list = entriesByUser.get(entry.userId);
        if (list) list.push(entry.rule);
        else entriesByUser.set(entry.userId, [entry.rule]);
      }

      const mtfContext = this.buildMtfContext(symbol, interval);

      for (const [userId, userRules] of entriesByUser.entries()) {
        const hits = evaluateSmcEventRulesForBar({
          rules: userRules,
          symbol,
          timeframeLabel: tfLabel,
          klines: buf,
          isConfirmedClose: true,
          mtfContext,
        });

        for (const hit of hits) {
          // Deduplicate per (user, symbol, interval, barTime, direction, comboKey) — never per-rule!
          const dedupeKey = `${userId}:${symbol}:${interval}:${hit.barTime}:${hit.direction}:${hit.comboKey}`;
          if (this.firedSmcBarKeys.has(dedupeKey)) continue;
          this.firedSmcBarKeys.set(dedupeKey, Date.now());
          if (this.firedSmcBarKeys.size > 6000) {
            const cutoff = Date.now() - 3_600_000;
            for (const [k, ts] of this.firedSmcBarKeys.entries()) {
              if (ts < cutoff) this.firedSmcBarKeys.delete(k);
            }
          }

          this.enqueueSmcGroupHit({
            userId,
            bybitInterval: interval,
            timeframeLabel: tfLabel,
            barTime: hit.barTime,
            closeTimeMs: hit.closeTimeMs,
            direction: hit.direction,
            combo: hit.matchedEvents,
            comboKey: hit.comboKey,
            symbol,
            triggerPrice: hit.triggerPrice,
            matchedRules: hit.matchedRules,
          });
        }
      }
    }
  }

  private enqueueSmcGroupHit(params: {
    userId: string;
    bybitInterval: BybitInterval;
    timeframeLabel: SmcSentinelTimeframe;
    barTime: number;
    closeTimeMs: number;
    direction: SmcDirection;
    combo: string[];
    comboKey: string;
    symbol: string;
    triggerPrice: number;
    matchedRules: SmcSentinelAlertRule[];
  }): void {
    const batchKey = `${params.userId}:${params.bybitInterval}:${params.barTime}:${params.direction}:${params.comboKey}`;
    let batch = this.pendingSmcBatches.get(batchKey);
    if (!batch) {
      batch = {
        key: batchKey,
        userId: params.userId,
        bybitInterval: params.bybitInterval,
        timeframeLabel: params.timeframeLabel,
        barTime: params.barTime,
        closeTimeMs: params.closeTimeMs,
        direction: params.direction,
        combo: params.combo,
        symbols: new Map<string, number>(),
        ruleIds: new Set<string>(),
        ruleNames: new Set<string>(),
        channels: new Set<string>(),
        timer: null,
      };
      this.pendingSmcBatches.set(batchKey, batch);
    }

    batch.symbols.set(params.symbol, params.triggerPrice);
    for (const rule of params.matchedRules) {
      batch.ruleIds.add(rule.id);
      batch.ruleNames.add(rule.name);
      const chs =
        Array.isArray(rule.channels) && rule.channels.length > 0
          ? rule.channels
          : ['in_app', 'telegram', 'fcm'];
      for (const ch of chs) batch.channels.add(ch);
    }

    if (!batch.timer) {
      const targetKey = batchKey;
      batch.timer = setTimeout(() => {
        void this.flushSmcBatch(targetKey);
      }, this.batchWindowMs);
    }
  }

  /** Immediately flush all queued SMC group batches (useful for graceful shutdown & deterministic tests) */
  public async flushPendingSmcBatches(): Promise<void> {
    const keys = Array.from(this.pendingSmcBatches.keys());
    for (const key of keys) {
      await this.flushSmcBatch(key);
    }
  }

  private async flushSmcBatch(batchKey: string): Promise<AlertLogRecord | null> {
    const batch = this.pendingSmcBatches.get(batchKey);
    if (!batch) return null;
    if (batch.timer) {
      clearTimeout(batch.timer);
      batch.timer = null;
    }
    this.pendingSmcBatches.delete(batchKey);

    const sortedSymbols = Array.from(batch.symbols.keys()).sort();
    if (sortedSymbols.length === 0) return null;

    const primarySymbol = sortedSymbols[0];
    const primaryPrice = batch.symbols.get(primarySymbol) ?? 0;
    const ruleIds = Array.from(batch.ruleIds);
    const ruleNames = Array.from(batch.ruleNames);
    const primaryRuleId = ruleIds[0] ?? 'smc-group';
    const primaryRuleName = ruleNames.join(' / ') || 'SMC Alert';
    const comboLabels = batch.combo.map((id) => SMC_EVENT_LABELS[id] ?? id).join(' + ');
    const dirWord = batch.direction === 'bullish' ? 'Bullish' : 'Bearish';
    const symbolsSummary =
      sortedSymbols.length <= 4
        ? sortedSymbols.join(', ')
        : `${sortedSymbols.slice(0, 4).join(', ')} +${sortedSymbols.length - 4}`;

    const message = `${batch.timeframeLabel} ${comboLabels} ${dirWord} · ${symbolsSummary} [${primaryRuleName}]`;

    return this.dispatchSmcGroupAlert({
      userId: batch.userId,
      ruleId: primaryRuleId,
      ruleIds,
      ruleName: primaryRuleName,
      bybitInterval: batch.bybitInterval,
      timeframeLabel: batch.timeframeLabel,
      direction: batch.direction,
      combo: batch.combo,
      symbols: sortedSymbols,
      triggerPrice: primaryPrice,
      closeTimeMs: batch.closeTimeMs,
      requestedChannels: Array.from(batch.channels),
      message,
    });
  }

  private isOnCooldown(ruleId: string): boolean {
    const last = this.cooldowns.get(ruleId);
    return typeof last === 'number' && Date.now() - last < ALERT_COOLDOWN_MS;
  }

  public async triggerTestAlert(userId: string, alertId: string): Promise<AlertLogRecord | null> {
    const rule = this.db.findAlertById(userId, alertId);
    if (!rule) return null;

    let price = this.lastPriceBySymbol.get(rule.symbol) ?? rule.thresholdValue;
    if (!Number.isFinite(price) || price <= 0) {
      try {
        const tickers = await this.bybitRest.getTickers([rule.symbol]);
        price = tickers[0]?.lastPrice ?? 0;
      } catch {
        price = 0;
      }
    }

    const message = `[TEST] ${rule.symbol} (${rule.timeframe}) · ${formatConditionLabel(rule.conditionType)}${
      rule.thresholdValue > 0 ? ` @ ${rule.thresholdValue}` : ''
    }`;

    return this.dispatchAlert({ ...rule, userId }, price, message, true);
  }

  public async triggerTestSmcRule(
    userId: string,
    rule: SmcSentinelAlertRule,
    sampleSymbol?: string
  ): Promise<AlertLogRecord> {
    const sym = (sampleSymbol || rule.symbols[0] || 'BTCUSDT').trim().toUpperCase();
    const tfLabel = rule.timeframes[0] ?? '1H';
    const bybitTf = mapSmcTfToBybitInterval(tfLabel);
    const dir: SmcDirection = rule.directions[0] ?? 'bullish';
    const combo = rule.events.length > 0 ? [rule.events[0]] : ['internal_choch'];
    const closeTimeMs = Date.now();

    let price = this.lastPriceBySymbol.get(sym) ?? 0;
    if (!Number.isFinite(price) || price <= 0) {
      try {
        const tickers = await this.bybitRest.getTickers([sym]);
        price = tickers[0]?.lastPrice ?? 0;
      } catch {
        price = 0;
      }
    }

    const comboLabel = combo.map((id) => SMC_EVENT_LABELS[id] ?? id).join(' + ');
    const message = `[TEST] ${tfLabel} ${comboLabel} ${dir === 'bullish' ? 'Bullish' : 'Bearish'} · ${sym} [${rule.name}]`;

    const requestedChannels =
      Array.isArray(rule.channels) && rule.channels.length > 0
        ? rule.channels
        : ['in_app', 'telegram', 'fcm'];

    return this.dispatchSmcGroupAlert({
      userId,
      ruleId: rule.id,
      ruleIds: [rule.id],
      ruleName: rule.name,
      bybitInterval: bybitTf,
      timeframeLabel: tfLabel,
      direction: dir,
      combo,
      symbols: [sym],
      triggerPrice: price,
      closeTimeMs,
      requestedChannels,
      message,
      isTest: true,
    });
  }

  private async dispatchSmcGroupAlert(params: {
    userId: string;
    ruleId: string;
    ruleIds: string[];
    ruleName: string;
    bybitInterval: BybitInterval;
    timeframeLabel: SmcSentinelTimeframe;
    direction: SmcDirection;
    combo: string[];
    symbols: string[];
    triggerPrice: number;
    closeTimeMs: number;
    requestedChannels: string[];
    message: string;
    isTest?: boolean;
  }): Promise<AlertLogRecord> {
    const requestedChannels =
      params.requestedChannels.length > 0
        ? params.requestedChannels
        : ['in_app', 'telegram', 'fcm'];

    const isEnvFallbackUser = params.userId === ENV_DEFAULT_USER_ID;
    const deliveredChannels: string[] = [];
    if (!isEnvFallbackUser && requestedChannels.includes('in_app')) {
      deliveredChannels.push('in_app');
    }

    const pushConfig = isEnvFallbackUser
      ? {
          fcmToken: '',
          telegramChatId: this.telegram.getDefaultChatId(),
          telegramAutoTopics: this.telegram.isEnvAutoTopicsEnabled(),
        }
      : this.db.getUserPushConfig(params.userId);

    if (requestedChannels.includes('telegram')) {
      const ok = await this.telegram.sendSmcGroupAlert({
        chatId: pushConfig.telegramChatId,
        autoTopics: pushConfig.telegramAutoTopics,
        timeframe: params.bybitInterval,
        direction: params.direction,
        combo: params.combo,
        symbols: params.symbols,
        closeTimeMs: params.closeTimeMs,
        isTest: params.isTest,
      });
      if (ok) deliveredChannels.push('telegram');
    }

    const primarySymbol = params.symbols[0] ?? 'BTCUSDT';

    if (!isEnvFallbackUser && requestedChannels.includes('fcm')) {
      const ok = await this.sendFcmAlert(pushConfig.fcmToken, primarySymbol, params.message);
      if (ok) deliveredChannels.push('fcm');
    }

    const enrichedMeta = {
      ruleName: params.ruleName,
      ruleIds: params.ruleIds,
      eventIds: params.combo,
      timeframe: params.timeframeLabel,
      direction: params.direction,
      symbols: params.symbols,
      closeTimeMs: params.closeTimeMs,
    };

    if (isEnvFallbackUser) {
      return {
        id: `env-${Date.now()}`,
        alertId: params.ruleId,
        symbol: primarySymbol,
        triggerPrice: params.triggerPrice,
        message: params.message,
        deliveredChannels: deliveredChannels.length > 0 ? deliveredChannels : ['telegram'],
        triggeredAt: new Date().toISOString(),
        ...enrichedMeta,
      };
    }

    const baseLog = this.db.recordSmcEventTrigger({
      ruleId: params.ruleId,
      userId: params.userId,
      symbol: primarySymbol,
      triggerPrice: params.triggerPrice,
      message: params.message,
      deliveredChannels: deliveredChannels.length > 0 ? deliveredChannels : ['in_app'],
    });

    const enrichedLog: AlertLogRecord = {
      ...baseLog,
      ...enrichedMeta,
    };

    this.wsHub.sendToUser(params.userId, {
      type: 'alert_triggered',
      log: enrichedLog,
    });

    return enrichedLog;
  }

  private async dispatchAlert(
    rule: AlertRuleRecord & { userId: string },
    triggerPrice: number,
    message: string,
    skipCooldown = false
  ): Promise<AlertLogRecord> {
    if (!skipCooldown) {
      this.cooldowns.set(rule.id, Date.now());
    }

    let requestedChannels: string[] = ['in_app'];
    try {
      const parsed = JSON.parse(rule.channelsJson);
      if (Array.isArray(parsed) && parsed.length > 0) {
        requestedChannels = parsed.map(String);
      }
    } catch {
      requestedChannels = ['in_app'];
    }

    const deliveredChannels: string[] = [];
    if (requestedChannels.includes('in_app')) {
      deliveredChannels.push('in_app');
    }

    const pushConfig = this.db.getUserPushConfig(rule.userId);

    if (requestedChannels.includes('telegram')) {
      const ok = await this.telegram.sendAlert({
        chatId: pushConfig.telegramChatId,
        autoTopics: pushConfig.telegramAutoTopics,
        rule,
        triggerPrice,
        message,
        isTest: skipCooldown,
      });
      if (ok) deliveredChannels.push('telegram');
    }

    if (requestedChannels.includes('fcm')) {
      const ok = await this.sendFcmAlert(pushConfig.fcmToken, rule.symbol, message);
      if (ok) deliveredChannels.push('fcm');
    }

    const baseLog = this.db.recordAlertTrigger({
      alertId: rule.id,
      userId: rule.userId,
      symbol: rule.symbol,
      triggerPrice,
      message,
      deliveredChannels: deliveredChannels.length > 0 ? deliveredChannels : ['in_app'],
    });

    const isPriceCond = PRICE_CONDITIONS.has(rule.conditionType);
    const enrichedLog: AlertLogRecord = {
      ...baseLog,
      ruleName: `${rule.symbol} ${formatConditionLabel(rule.conditionType)}`,
      ruleIds: [rule.id],
      eventIds: [isPriceCond ? rule.conditionType : rule.conditionType],
      timeframe: rule.timeframe,
      symbols: [rule.symbol],
    };

    this.wsHub.sendToUser(rule.userId, {
      type: 'alert_triggered',
      log: enrichedLog,
    });

    return enrichedLog;
  }

  private async sendFcmAlert(fcmToken: string, symbol: string, message: string): Promise<boolean> {
    const serverKey = process.env.FCM_SERVER_KEY?.trim();
    if (!serverKey || !fcmToken.trim()) return false;
    try {
      const res = await fetch('https://fcm.googleapis.com/fcm/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `key=${serverKey}`,
        },
        body: JSON.stringify({
          to: fcmToken.trim(),
          notification: {
            title: `SENTINEL CHARTS Alert · ${symbol}`,
            body: message,
          },
          data: { symbol, message },
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}

function formatConditionLabel(condition: string): string {
  const labels: Record<string, string> = {
    price_above: 'Price Cross Above',
    price_below: 'Price Cross Below',
    candle_close_above: 'Candle Close Above',
    candle_close_below: 'Candle Close Below',
    rsi_above: 'RSI-14 Above',
    rsi_below: 'RSI-14 Below',
    ema_cross_bull: 'EMA 20/50 Bullish Cross',
    ema_cross_bear: 'EMA 20/50 Bearish Cross',
    smc_bos_bull: 'SMC Bullish BOS',
    smc_bos_bear: 'SMC Bearish BOS',
    smc_choch_bull: 'SMC Bullish CHoCH',
    smc_choch_bear: 'SMC Bearish CHoCH',
    smc_ob_tap: 'SMC Order Block Tap',
  };
  return labels[condition] ?? condition;
}
