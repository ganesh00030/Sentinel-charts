import { createSign } from 'node:crypto';
import {
  DEFAULT_HEATMAP_ALERT_CONFIG,
  evaluateTrendlinePriceAt,
  isTrendlineAlertCondition,
  type AlertLogRecord,
  type AlertRuleRecord,
  type BybitInterval,
  type BybitKline,
  type BybitTicker,
  type HeatmapAlertConfig,
  type LiquidationHeatmapResponse,
  type OrderFillNotificationInput,
  type SmcDirection,
  type SmcSentinelAlertRule,
  type SmcSentinelTimeframe,
} from '../../shared/types.ts';
import {
  buildOrderFillKey,
  buildOrderFillNotificationContent,
  buildOrderFillRuleTag,
} from '../../shared/orderFillAlerts.ts';
import type { AppDatabase } from '../db/database.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import { isValidInterval } from '../bybit/parser.ts';
import {
  DEFAULT_ALERTS_WATCHLIST,
  DEFAULT_SMC_SENTINEL_RULES,
  upgradeDefaultAlertsWatchlistIfNeeded,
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
  TELEGRAM_HEATMAP_TOPIC_SPEC,
  buildTopicKey,
  buildTopicName,
  isSupergroupChatId,
  isValidTelegramChatId,
  normalizeTelegramTf,
  TELEGRAM_TOPIC_COLORS,
  type TelegramTopicDiagnostics,
  type TelegramTopicSpec,
} from './telegramService.ts';
import { WebPushService } from './webPushService.ts';
import { getLiquidationHeatmapData } from '../market/coinglassHeatmap.ts';
import {
  buildHeatmapAlertMessage,
  evaluateHeatmapSnapshotForUser,
  formatHeatmapAlertPrice,
  formatHeatmapAlertUsd,
  type HeatmapAlertTrigger,
  type HeatmapSideTrackerState,
} from './heatmapEvaluator.ts';

const ALERT_COOLDOWN_MS = 60_000;
const MAX_CACHED_CANDLES = 500;
const PRELOAD_CANDLE_LIMIT = 500;
const BUFFER_PRELOAD_CONCURRENCY = 4;
const PRELOAD_RETRY_BACKOFF_MS = 30_000;
const DEFAULT_SMC_BATCH_WINDOW_MS = 6_500;
const DEFAULT_SMC_BATCH_DEBOUNCE_MS = 1_500;
const DEFAULT_SMC_BATCH_MAX_WAIT_MS = 25_000;
const SENT_SMC_BATCH_TTL_MS = 15 * 60_000;
const RECONCILE_POLL_MS = 3_000;
const RECONCILE_AFTER_CLOSE_DELAY_MS = 4_500;
const RECONCILE_MAX_AGE_MS = 240_000;
const RECONCILE_FAILURE_COOLDOWN_MS = 45_000;
const RECONCILE_CONCURRENCY = 10;
const HEATMAP_POLL_MS = 120_000;
const HEATMAP_FETCH_CONCURRENCY = 3;
const ROLLOVER_RECONCILE_DEBOUNCE_MS = 1_500;
const ENV_DEFAULT_USER_ID = '__env_default__';

const PRICE_CONDITIONS = new Set([
  'price_above',
  'price_below',
  'rect_enter',
  'rect_exit',
  'rect_inside',
  'rect_outside',
  'trendline_cross',
  'trendline_cross_up',
  'trendline_cross_down',
  'trendline_above',
  'trendline_below',
]);

const INTERVAL_DURATION_SEC: Record<BybitInterval, number> = {
  '1': 60,
  '3': 180,
  '5': 300,
  '15': 900,
  '30': 1_800,
  '60': 3_600,
  '120': 7_200,
  '240': 14_400,
  '360': 21_600,
  '720': 43_200,
  D: 86_400,
  W: 604_800,
  M: 2_592_000,
};

/**
 * Computes the exact UTC open timestamp (seconds) and close timestamp (ms) of the most recently
 * closed Bybit Linear Perp candle for the given interval at `nowMs`.
 */
export function getLastClosedBarBoundary(
  interval: BybitInterval,
  nowMs = Date.now()
): { openSec: number; closeMs: number } {
  if (interval === 'M') {
    const dt = new Date(nowMs);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    const currentMonthOpenMs = Date.UTC(y, m, 1, 0, 0, 0, 0);
    const prevY = m === 0 ? y - 1 : y;
    const prevM = m === 0 ? 11 : m - 1;
    const openSec = Math.floor(Date.UTC(prevY, prevM, 1, 0, 0, 0, 0) / 1000);
    return { openSec, closeMs: currentMonthOpenMs };
  }
  if (interval === 'W') {
    // Bybit V5 weekly candles align to Monday 00:00:00 UTC
    const dt = new Date(nowMs);
    const daysSinceMon = (dt.getUTCDay() + 6) % 7;
    const currentWeekOpenMs = Date.UTC(
      dt.getUTCFullYear(),
      dt.getUTCMonth(),
      dt.getUTCDate() - daysSinceMon,
      0,
      0,
      0,
      0
    );
    return {
      openSec: Math.floor((currentWeekOpenMs - 7 * 86_400_000) / 1000),
      closeMs: currentWeekOpenMs,
    };
  }
  const stepSec = INTERVAL_DURATION_SEC[interval] ?? 900;
  const nowSec = Math.floor(nowMs / 1000);
  const currentOpenSec = Math.floor(nowSec / stepSec) * stepSec;
  return {
    openSec: currentOpenSec - stepSec,
    closeMs: currentOpenSec * 1000,
  };
}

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
  firstHitAtMs: number;
  direction: SmcDirection;
  combo: string[];
  comboKey: string;
  symbols: Map<string, number>; // symbol -> triggerPrice
  ruleIds: Set<string>;
  ruleNames: Set<string>;
  channels: Set<string>;
  timer: ReturnType<typeof setTimeout> | null;
}

interface SentTelegramSmcRecord {
  chatId: string;
  threadId: number | null;
  messageIds: number[];
  symbols: Set<string>;
  createdAtMs: number;
}

interface SentSmcBatchRecord {
  key: string;
  symbols: Map<string, number>;
  ruleIds: Set<string>;
  ruleNames: Set<string>;
  channels: Set<string>;
  createdAtMs: number;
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
  reconciledMissedCloses: number;
  telegramConfigured: boolean;
  telegramDefaultChatConfigured: boolean;
  telegramTopics: TelegramTopicDiagnostics;
}

export class AlertWorker {
  private readonly db: AppDatabase;
  private readonly bybitRest: BybitRestClient;
  private readonly wsHub: BybitWsHub;
  public readonly telegram: TelegramService;
  public readonly webPush: WebPushService;
  private readonly batchWindowMs: number;

  private activeRules: Array<AlertRuleRecord & { userId: string }> = [];
  private smcConfigs: Array<{ userId: string; rules: SmcSentinelAlertRule[]; watchlist: string[] }> = [];
  private smcIndexByKey = new Map<string, IndexedSmcRule[]>();
  private heatmapConfigs: Array<{ userId: string; config: HeatmapAlertConfig }> = [];
  private readonly latestHeatmapByKey = new Map<string, LiquidationHeatmapResponse>();
  private readonly heatmapSideStates = new Map<string, HeatmapSideTrackerState>();
  private heatmapPollTimer: ReturnType<typeof setInterval> | null = null;
  private heatmapPollInFlight: Promise<void> | null = null;
  private envFallbackActive = false;

  private readonly lastPriceBySymbol = new Map<string, number>();
  private readonly lastTickerAtBySymbol = new Map<string, number>();
  private readonly candleBuffers = new Map<string, BybitKline[]>();
  private readonly hydratedBufferKeys = new Set<string>();
  private readonly loadingKeys = new Set<string>();
  private readonly loadingPromises = new Map<string, Promise<void>>();
  private readonly failedPreloadUntil = new Map<string, number>();
  private readonly pendingPreloadKeys: Array<{ symbol: string; interval: BybitInterval }> = [];
  private activePreloadWorkers = 0;
  private readonly evaluatedClosedBarTimeByKey = new Map<string, number>();
  private readonly pendingClosedBarByKey = new Map<string, number>();
  private readonly reconcilingKeys = new Set<string>();
  private readonly reconcileCooldownUntil = new Map<string, number>();
  private readonly activeReconcilesByBarKey = new Map<string, number>();
  private readonly rolloverTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private reconciledMissedCloses = 0;
  private readonly cooldowns = new Map<string, number>();
  private readonly firedSmcBarKeys = new Map<string, number>();
  private readonly pendingSmcBatches = new Map<string, PendingSmcGroupBatch>();
  private readonly inFlightSmcFlushes = new Map<string, Promise<AlertLogRecord | null>>();
  private readonly sentSmcBatches = new Map<string, SentSmcBatchRecord>();
  private readonly sentTelegramSmcGroups = new Map<string, SentTelegramSmcRecord>();
  private readonly telegramDeliveryQueue = new Map<string, Promise<void>>();
  private readonly seenOrderFillKeys = new Map<string, number>();

  private unsubTicker: (() => void) | null = null;
  private unsubKline: (() => void) | null = null;
  private unsubReconnect: (() => void) | null = null;
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private startedAtMs: number | null = null;
  private cachedFcmAccessToken: { token: string; expiresAtMs: number; clientEmail: string } | null = null;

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
    this.webPush = new WebPushService(db);
    this.batchWindowMs =
      typeof options?.batchWindowMs === 'number' && options.batchWindowMs >= 0
        ? options.batchWindowMs
        : DEFAULT_SMC_BATCH_WINDOW_MS;
  }

  public start(): void {
    this.startedAtMs = Date.now();
    this.unsubTicker = this.wsHub.onTicker((symbol, delta) => {
      this.handleTicker(symbol, delta);
    });
    this.unsubKline = this.wsHub.onKline((symbol, interval, kline) => {
      this.handleKline(symbol, interval, kline);
    });
    if (typeof this.wsHub.onUpstreamReconnect === 'function') {
      this.unsubReconnect = this.wsHub.onUpstreamReconnect(() => {
        void this.reconcileMissedCandleCloses();
      });
    }
    if (this.reconcileTimer) clearInterval(this.reconcileTimer);
    this.reconcileTimer = setInterval(() => {
      void this.reconcileMissedCandleCloses();
    }, RECONCILE_POLL_MS);
    this.reconcileTimer.unref?.();

    if (this.heatmapPollTimer) clearInterval(this.heatmapPollTimer);
    this.heatmapPollTimer = setInterval(() => {
      void this.pollHeatmapAlerts();
    }, HEATMAP_POLL_MS);
    this.heatmapPollTimer.unref?.();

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

    // 1. Hydrate existing topics from Telegram supergroup (pinned registry / description) & send Connected ping.
    // 2. Then ensure only missing active-rule topics once-and-for-all (matching smc_bot's ensure_topics lifecycle).
    void this.telegram
      .notifyStartup(this.activeRules, { defaultChat: defaultChatExtra, byUser })
      .then(() => {
        if (this.telegram.isServerConfigured()) {
          return this.syncTelegramTopicsForActiveRules();
        }
      })
      .catch((err) => {
        console.warn('[AlertWorker] Startup Telegram notification error:', err);
      });
  }

  public stop(): void {
    this.unsubTicker?.();
    this.unsubKline?.();
    this.unsubReconnect?.();
    this.unsubTicker = null;
    this.unsubKline = null;
    this.unsubReconnect = null;
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    if (this.heatmapPollTimer) {
      clearInterval(this.heatmapPollTimer);
      this.heatmapPollTimer = null;
    }
    this.heatmapPollInFlight = null;
    for (const timer of this.rolloverTimers.values()) {
      clearTimeout(timer);
    }
    this.rolloverTimers.clear();
    for (const batch of this.pendingSmcBatches.values()) {
      if (batch.timer) clearTimeout(batch.timer);
    }
    this.pendingSmcBatches.clear();
    this.sentSmcBatches.clear();
    this.sentTelegramSmcGroups.clear();
    this.startedAtMs = null;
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
      reconciledMissedCloses: this.reconciledMissedCloses,
      telegramConfigured: this.telegram.isServerConfigured(),
      telegramDefaultChatConfigured: isValidTelegramChatId(this.telegram.getDefaultChatId()),
      telegramTopics: this.telegram.getTopicDiagnostics(),
    };
  }

  public refresh(syncTopics = false): void {
    this.activeRules = this.db.listAllActiveAlerts();
    const dbConfigs = this.db.listAllSmcEventConfigs().map((cfg) => {
      const wlUpgrade = upgradeDefaultAlertsWatchlistIfNeeded(cfg.watchlist);
      if (wlUpgrade.upgraded) {
        return { ...cfg, watchlist: wlUpgrade.watchlist };
      }
      return cfg;
    });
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

    this.heatmapConfigs = this.db
      .listAllHeatmapAlertConfigs()
      .filter((entry) => entry.config.enabled && (entry.config.alertMaxLong || entry.config.alertMaxShort));

    for (const entry of this.heatmapConfigs) {
      for (const sym of entry.config.symbols) {
        if (sym) topics.add(`tickers.${sym}`);
      }
    }

    // Hydrate shortest timeframes first (15m before 1H/4H/1D/1W/M) so fast candle closes
    // like 15m 1st BOS never wait behind hundreds of HTF preloads after server startup/refresh.
    this.pendingPreloadKeys.sort(
      (a, b) => (INTERVAL_DURATION_SEC[a.interval] ?? 900) - (INTERVAL_DURATION_SEC[b.interval] ?? 900)
    );

    this.wsHub.pinServerTopics('alert-worker', Array.from(topics));
    this.drainPreloadQueue();

    if (this.startedAtMs !== null && this.heatmapConfigs.length > 0) {
      void this.pollHeatmapAlerts();
    }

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
      const heatmapSpecs = this.heatmapConfigs.length > 0 ? [{ ...TELEGRAM_HEATMAP_TOPIC_SPEC }] : [];
      addSpecs(defaultChat, true, [...ruleSpecs, ...smcSpecs, ...heatmapSpecs]);
    }

    for (const entry of this.db.listConfiguredTelegramChats()) {
      if (!entry.autoTopics || !isSupergroupChatId(entry.telegramChatId)) continue;
      const userRules = this.activeRules.filter((r) => r.userId === entry.userId);
      const userSmcRules =
        this.smcConfigs.find((c) => c.userId === entry.userId)?.rules ?? [];
      const hasUserHeatmap = this.heatmapConfigs.some((h) => h.userId === entry.userId);
      const specs = [
        ...this.telegram.collectTopicSpecsFromRules(userRules),
        ...this.collectSmcTopicSpecs(userSmcRules),
        ...(hasUserHeatmap ? [{ ...TELEGRAM_HEATMAP_TOPIC_SPEC }] : []),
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

  public async ensureCandleBuffer(
    symbol: string,
    interval: BybitInterval,
    options?: { force?: boolean; bypassCache?: boolean; preferRestBarTime?: number; limit?: number }
  ): Promise<void> {
    const key = `${symbol}:${interval}`;
    if (!options?.force && this.hydratedBufferKeys.has(key)) return;
    const inFlight = this.loadingPromises.get(key);
    if (inFlight) {
      await inFlight;
      if (!options?.bypassCache && this.hydratedBufferKeys.has(key)) return;
      if (this.loadingKeys.has(key)) return;
    }
    this.loadingKeys.add(key);
    let work!: Promise<void>;
    work = (async () => {
      try {
        const result = await this.bybitRest.getKlines({
          symbol,
          interval,
          limit: options?.limit ?? PRELOAD_CANDLE_LIMIT,
          ...(options?.bypassCache ? { bypassCache: true } : {}),
        });
        const mergedByTime = new Map<number, BybitKline>();
        let latestRestTime = 0;
        for (const k of result.klines) {
          mergedByTime.set(k.time, k);
          if (k.time > latestRestTime) latestRestTime = k.time;
        }
        // Preserve live WS klines without letting an older unconfirmed WS tick overwrite a
        // finalized closed candle returned by fresh REST.
        const liveExisting = this.candleBuffers.get(key) ?? [];
        for (const k of liveExisting) {
          const restBar = mergedByTime.get(k.time);
          if (!restBar) {
            mergedByTime.set(k.time, k);
            continue;
          }
          if (options?.preferRestBarTime !== undefined && k.time === options.preferRestBarTime && !k.confirm) {
            continue;
          }
          if (k.confirm || k.time >= latestRestTime) {
            mergedByTime.set(k.time, k);
          }
        }
        const merged = Array.from(mergedByTime.values())
          .sort((a, b) => a.time - b.time)
          .slice(-MAX_CACHED_CANDLES);
        this.candleBuffers.set(key, merged);
        if (merged.length > 0) {
          this.hydratedBufferKeys.add(key);
          this.failedPreloadUntil.delete(key);
        }

        // If a confirmed close arrived while this buffer was still hydrating, evaluate it now
        const pendingClosedBarTime = this.pendingClosedBarByKey.get(key);
        if (pendingClosedBarTime !== undefined && merged.length >= 15) {
          this.pendingClosedBarByKey.delete(key);
          this.evaluateConfirmedClosedBar(symbol, interval, pendingClosedBarTime);
        }
      } catch {
        this.failedPreloadUntil.set(key, Date.now() + PRELOAD_RETRY_BACKOFF_MS);
      } finally {
        this.loadingKeys.delete(key);
        if (this.loadingPromises.get(key) === work) {
          this.loadingPromises.delete(key);
        }
      }
    })();
    this.loadingPromises.set(key, work);
    return work;
  }

  public handleTicker(symbol: string, delta: Partial<BybitTicker>): void {
    const price = delta.lastPrice;
    if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return;
    const nowMs = Date.now();
    const prev = this.lastPriceBySymbol.get(symbol) ?? null;
    const prevTimeMs = this.lastTickerAtBySymbol.get(symbol) ?? null;
    this.lastPriceBySymbol.set(symbol, price);
    this.lastTickerAtBySymbol.set(symbol, nowMs);

    const rules = this.activeRules.filter(
      (r) => r.symbol === symbol && PRICE_CONDITIONS.has(r.conditionType)
    );
    for (const rule of rules) {
      if (this.isOnCooldown(rule.id)) continue;
      const result = evaluatePriceAlert(
        rule.conditionType,
        rule.thresholdValue,
        symbol,
        prev,
        price,
        rule.thresholdUpper,
        rule.trendline,
        prevTimeMs,
        nowMs
      );
      if (result?.triggered) {
        void this.dispatchAlert(rule, result.triggerPrice, result.message);
      }
    }

    // Real-time sub-second 24h Heatmap Max Long/Short liquidation proximity & sweep evaluation
    if (this.heatmapConfigs.length > 0) {
      for (const entry of this.heatmapConfigs) {
        if (!entry.config.enabled || !entry.config.symbols.includes(symbol)) continue;
        const cacheKey = `${symbol}:${entry.config.model}:${entry.config.scope}`;
        const cachedHeatmap = this.latestHeatmapByKey.get(cacheKey);
        if (!cachedHeatmap) continue;
        const triggers = evaluateHeatmapSnapshotForUser({
          config: entry.config,
          heatmap: cachedHeatmap,
          livePrice: price,
          nowMs,
          stateMap: this.heatmapSideStates,
          statePrefix: entry.userId,
          tickOnly: true,
        });
        for (const trigger of triggers) {
          void this.dispatchHeatmapAlert(entry.userId, entry.config, trigger, false);
        }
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

  private upsertKlineIntoBuffer(
    key: string,
    kline: BybitKline
  ): { buf: BybitKline[]; prevLast: BybitKline | null } {
    let buf = this.candleBuffers.get(key);
    if (!buf || buf.length === 0) {
      buf = [kline];
      this.candleBuffers.set(key, buf);
      return { buf, prevLast: null };
    }

    const prevLast = buf[buf.length - 1];
    if (prevLast.time === kline.time) {
      buf[buf.length - 1] = kline;
    } else if (kline.time > prevLast.time) {
      buf.push(kline);
      if (buf.length > MAX_CACHED_CANDLES) {
        buf.splice(0, buf.length - MAX_CACHED_CANDLES);
      }
    } else {
      // Preserve out-of-order confirmed closes arriving after a newer open candle or REST preload
      let inserted = false;
      for (let i = buf.length - 2; i >= 0; i -= 1) {
        if (buf[i].time === kline.time) {
          buf[i] = kline;
          inserted = true;
          break;
        }
        if (buf[i].time < kline.time) {
          buf.splice(i + 1, 0, kline);
          if (buf.length > MAX_CACHED_CANDLES) {
            buf.splice(0, buf.length - MAX_CACHED_CANDLES);
          }
          inserted = true;
          break;
        }
      }
      if (!inserted && buf.length < MAX_CACHED_CANDLES) {
        buf.unshift(kline);
      }
    }

    return { buf, prevLast };
  }

  private evaluateConfirmedClosedBar(
    symbol: string,
    interval: BybitInterval,
    closedBarTime: number
  ): boolean {
    const key = `${symbol}:${interval}`;
    const buf = this.candleBuffers.get(key);
    if (!buf || buf.length === 0) return false;

    let closedIdx = -1;
    for (let i = buf.length - 1; i >= 0; i -= 1) {
      if (buf[i].time === closedBarTime) {
        closedIdx = i;
        break;
      }
      if (buf[i].time < closedBarTime) break;
    }
    if (closedIdx < 0) return false;

    // Always evaluate strictly up to the exact closed bar — never let a newer open candle
    // sitting at buf[buf.length - 1] mask a confirmed close!
    const closedSlice = closedIdx === buf.length - 1 ? buf : buf.slice(0, closedIdx + 1);

    const rules = this.activeRules.filter(
      (r) => r.symbol === symbol && r.timeframe === interval && !PRICE_CONDITIONS.has(r.conditionType)
    );
    for (const rule of rules) {
      if (this.isOnCooldown(rule.id)) continue;
      const result = evaluateCandleAlert(
        rule.conditionType,
        rule.thresholdValue,
        symbol,
        interval,
        closedSlice,
        true
      );
      if (result?.triggered) {
        void this.dispatchAlert(rule, result.triggerPrice, result.message);
      }
    }

    const smcEntries = this.smcIndexByKey.get(key) ?? [];
    if (smcEntries.length === 0) {
      const prevEval = this.evaluatedClosedBarTimeByKey.get(key) ?? 0;
      if (closedBarTime > prevEval) this.evaluatedClosedBarTimeByKey.set(key, closedBarTime);
      return true;
    }

    if (!this.hydratedBufferKeys.has(key) || closedSlice.length < 15) {
      if (this.hydratedBufferKeys.has(key)) {
        // Buffer already completed full REST preload but exchange history genuinely has < 15 bars
        // (e.g. recently listed perp on W/M timeframe). Mark evaluated so reconciler does not loop.
        const prevEval = this.evaluatedClosedBarTimeByKey.get(key) ?? 0;
        if (closedBarTime > prevEval) {
          this.evaluatedClosedBarTimeByKey.set(key, closedBarTime);
        }
        return false;
      }
      // Buffer is not hydrated with full REST history yet; queue this close so ensureCandleBuffer replays it
      const prevPending = this.pendingClosedBarByKey.get(key) ?? 0;
      if (closedBarTime > prevPending) this.pendingClosedBarByKey.set(key, closedBarTime);
      return false;
    }

    const prevEval = this.evaluatedClosedBarTimeByKey.get(key) ?? 0;
    if (closedBarTime > prevEval) {
      this.evaluatedClosedBarTimeByKey.set(key, closedBarTime);
    }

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
        klines: closedSlice,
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

    return true;
  }

  private async reconcileClosedBar(
    symbol: string,
    interval: BybitInterval,
    closedBarTime: number
  ): Promise<boolean> {
    const key = `${symbol}:${interval}`;
    if ((this.evaluatedClosedBarTimeByKey.get(key) ?? 0) >= closedBarTime) {
      return false;
    }
    const flightKey = `${key}:${closedBarTime}`;
    if (this.reconcilingKeys.has(flightKey)) return false;
    const barKey = `${interval}:${closedBarTime}`;
    this.reconcilingKeys.add(flightKey);
    this.activeReconcilesByBarKey.set(barKey, (this.activeReconcilesByBarKey.get(barKey) ?? 0) + 1);
    try {
      const alreadyHydrated =
        this.hydratedBufferKeys.has(key) && (this.candleBuffers.get(key)?.length ?? 0) >= 50;
      await this.ensureCandleBuffer(symbol, interval, {
        force: true,
        bypassCache: true,
        preferRestBarTime: closedBarTime,
        limit: alreadyHydrated ? 5 : PRELOAD_CANDLE_LIMIT,
      });
      if ((this.evaluatedClosedBarTimeByKey.get(key) ?? 0) >= closedBarTime) {
        return false;
      }
      const buf = this.candleBuffers.get(key);
      if (buf) {
        for (let i = buf.length - 1; i >= 0; i -= 1) {
          if (buf[i].time === closedBarTime) {
            buf[i] = { ...buf[i], confirm: true };
            break;
          }
          if (buf[i].time < closedBarTime) break;
        }
      }
      const evaluated = this.evaluateConfirmedClosedBar(symbol, interval, closedBarTime);
      if (evaluated) {
        this.reconciledMissedCloses += 1;
        this.reconcileCooldownUntil.delete(flightKey);
      } else if ((this.evaluatedClosedBarTimeByKey.get(key) ?? 0) < closedBarTime) {
        this.reconcileCooldownUntil.set(flightKey, Date.now() + RECONCILE_FAILURE_COOLDOWN_MS);
      }
      return evaluated;
    } catch {
      this.reconcileCooldownUntil.set(flightKey, Date.now() + RECONCILE_FAILURE_COOLDOWN_MS);
      return false;
    } finally {
      this.reconcilingKeys.delete(flightKey);
      const nextCount = (this.activeReconcilesByBarKey.get(barKey) ?? 1) - 1;
      if (nextCount <= 0) this.activeReconcilesByBarKey.delete(barKey);
      else this.activeReconcilesByBarKey.set(barKey, nextCount);
    }
  }

  /**
   * Periodic UTC candle-close reconciler:
   * - Makes 0 REST calls for symbols whose WS `confirm: true` already arrived and evaluated.
   * - Automatically catches up any symbol/interval that missed its `confirm: true` packet due to
   *   WS reconnect, zombie socket, startup hydration lag, or low-volume tick gap.
   */
  public async reconcileMissedCandleCloses(nowMs = Date.now()): Promise<number> {
    // Re-queue any previously failed preloads once their retry backoff has elapsed
    for (const [key, retryAt] of this.failedPreloadUntil.entries()) {
      if (nowMs >= retryAt && !this.hydratedBufferKeys.has(key) && !this.loadingKeys.has(key)) {
        this.failedPreloadUntil.delete(key);
        const sep = key.lastIndexOf(':');
        if (sep > 0) {
          const sym = key.slice(0, sep);
          const iv = key.slice(sep + 1) as BybitInterval;
          if (isValidInterval(iv)) {
            this.pendingPreloadKeys.push({ symbol: sym, interval: iv });
          }
        }
      }
    }
    if (this.pendingPreloadKeys.length > 0) {
      this.drainPreloadQueue();
    }

    const targets = new Map<string, { symbol: string; interval: BybitInterval }>();
    for (const key of this.smcIndexByKey.keys()) {
      const sep = key.lastIndexOf(':');
      if (sep <= 0) continue;
      const symbol = key.slice(0, sep);
      const interval = key.slice(sep + 1) as BybitInterval;
      if (isValidInterval(interval)) {
        targets.set(key, { symbol, interval });
      }
    }
    for (const rule of this.activeRules) {
      if (PRICE_CONDITIONS.has(rule.conditionType) || !isValidInterval(rule.timeframe)) continue;
      const key = `${rule.symbol}:${rule.timeframe}`;
      if (!targets.has(key)) {
        targets.set(key, { symbol: rule.symbol, interval: rule.timeframe });
      }
    }

    for (const [cooldownKey, untilMs] of this.reconcileCooldownUntil.entries()) {
      if (nowMs >= untilMs) {
        this.reconcileCooldownUntil.delete(cooldownKey);
      }
    }

    const due: Array<{ symbol: string; interval: BybitInterval; openSec: number }> = [];
    for (const [key, target] of targets.entries()) {
      const { openSec, closeMs } = getLastClosedBarBoundary(target.interval, nowMs);
      if (this.startedAtMs !== null && closeMs < this.startedAtMs) {
        // Candle closed before this server process booted (e.g. previous container before Render deploy)
        const prevEval = this.evaluatedClosedBarTimeByKey.get(key) ?? 0;
        if (openSec > prevEval) {
          this.evaluatedClosedBarTimeByKey.set(key, openSec);
        }
        continue;
      }
      const ageMs = nowMs - closeMs;
      if (ageMs < RECONCILE_AFTER_CLOSE_DELAY_MS || ageMs > RECONCILE_MAX_AGE_MS) continue;
      if ((this.evaluatedClosedBarTimeByKey.get(key) ?? 0) >= openSec) continue;
      if (nowMs < (this.failedPreloadUntil.get(key) ?? 0)) continue;
      if (nowMs < (this.reconcileCooldownUntil.get(`${key}:${openSec}`) ?? 0)) continue;
      if (this.reconcilingKeys.has(`${key}:${openSec}`)) continue;
      due.push({ symbol: target.symbol, interval: target.interval, openSec });
    }

    if (due.length === 0) return 0;

    due.sort(
      (a, b) => (INTERVAL_DURATION_SEC[a.interval] ?? 900) - (INTERVAL_DURATION_SEC[b.interval] ?? 900)
    );

    let reconciled = 0;
    let cursor = 0;
    // Register the entire due set per (interval, openSec) before spawning workers so
    // flushSmcBatch waits until the whole candle-close wave finishes reconciling.
    const barCounts = new Map<string, number>();
    for (const item of due) {
      const bk = `${item.interval}:${item.openSec}`;
      barCounts.set(bk, (barCounts.get(bk) ?? 0) + 1);
      this.activeReconcilesByBarKey.set(bk, (this.activeReconcilesByBarKey.get(bk) ?? 0) + 1);
    }
    try {
      const workers: Array<Promise<void>> = [];
      const workerCount = Math.min(RECONCILE_CONCURRENCY, due.length);
      for (let w = 0; w < workerCount; w += 1) {
        workers.push(
          (async () => {
            while (cursor < due.length) {
              const item = due[cursor];
              cursor += 1;
              const ok = await this.reconcileClosedBar(item.symbol, item.interval, item.openSec);
              if (ok) reconciled += 1;
            }
          })()
        );
      }
      await Promise.all(workers);
      return reconciled;
    } finally {
      for (const [bk, count] of barCounts.entries()) {
        const remaining = (this.activeReconcilesByBarKey.get(bk) ?? count) - count;
        if (remaining <= 0) this.activeReconcilesByBarKey.delete(bk);
        else this.activeReconcilesByBarKey.set(bk, remaining);
      }
    }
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

    const { buf, prevLast } = this.upsertKlineIntoBuffer(key, kline);
    const isConfirmedClose = Boolean(kline.confirm);

    // Never let an early live WS kline block historical REST preload, while keeping concurrent
    // preloads bounded via drainPreloadQueue so 444 initial WS snapshots don't storm the event loop.
    if (!this.hydratedBufferKeys.has(key) && !this.loadingKeys.has(key)) {
      const retryAt = this.failedPreloadUntil.get(key) ?? 0;
      if (isConfirmedClose) {
        const prevPending = this.pendingClosedBarByKey.get(key) ?? 0;
        if (kline.time > prevPending) this.pendingClosedBarByKey.set(key, kline.time);
        void this.ensureCandleBuffer(symbol, interval, { force: true });
      } else if (Date.now() >= retryAt) {
        const alreadyQueued = this.pendingPreloadKeys.some(
          (item) => item.symbol === symbol && item.interval === interval
        );
        if (!alreadyQueued) {
          this.pendingPreloadKeys.push({ symbol, interval });
        }
        this.drainPreloadQueue();
      }
    }

    if (isConfirmedClose) {
      const evaluated = this.evaluateConfirmedClosedBar(symbol, interval, kline.time);
      if (!evaluated && !this.hydratedBufferKeys.has(key)) {
        const prevPending = this.pendingClosedBarByKey.get(key) ?? 0;
        if (kline.time > prevPending) this.pendingClosedBarByKey.set(key, kline.time);
      }
      return;
    }

    // Evaluate non-SMC live candle alerts (e.g., intra-bar rules) while keeping SMC strictly closed-bar
    for (const rule of rules) {
      if (this.isOnCooldown(rule.id)) continue;
      const result = evaluateCandleAlert(
        rule.conditionType,
        rule.thresholdValue,
        symbol,
        interval,
        buf,
        false
      );
      if (result?.triggered) {
        void this.dispatchAlert(rule, result.triggerPrice, result.message);
      }
    }

    // Live rollover catch-up: if Bybit opened a newer candle while the previous live bar
    // never delivered `confirm: true`, wait briefly (1.5s) for an out-of-order WS `confirm: true`
    // before issuing a REST catch-up call.
    if (
      prevLast &&
      kline.time > prevLast.time &&
      prevLast.confirm === false &&
      (rules.length > 0 || smcEntries.length > 0) &&
      (this.evaluatedClosedBarTimeByKey.get(key) ?? 0) < prevLast.time
    ) {
      const closedTime = prevLast.time;
      const rolloverKey = `${key}:${closedTime}`;
      if (!this.rolloverTimers.has(rolloverKey) && !this.reconcilingKeys.has(rolloverKey)) {
        const timer = setTimeout(() => {
          this.rolloverTimers.delete(rolloverKey);
          if (this.startedAtMs === null) return;
          if ((this.evaluatedClosedBarTimeByKey.get(key) ?? 0) >= closedTime) return;
          void this.reconcileClosedBar(symbol, interval, closedTime);
        }, ROLLOVER_RECONCILE_DEBOUNCE_MS);
        timer.unref?.();
        this.rolloverTimers.set(rolloverKey, timer);
      }
    }
  }

  private computeFlushDelayMs(batch: PendingSmcGroupBatch, now = Date.now()): number {
    if (this.batchWindowMs === 0) return 0;
    if (this.batchWindowMs < 500) {
      const elapsed = Math.max(0, now - batch.firstHitAtMs);
      return Math.max(1, this.batchWindowMs - elapsed);
    }
    const isLiveClose = now >= batch.closeTimeMs && now - batch.closeTimeMs <= 30_000;
    const anchorTarget = isLiveClose
      ? batch.closeTimeMs + this.batchWindowMs
      : batch.firstHitAtMs + this.batchWindowMs;
    const debounceTarget = now + DEFAULT_SMC_BATCH_DEBOUNCE_MS;
    const hardCap = batch.firstHitAtMs + Math.max(this.batchWindowMs, DEFAULT_SMC_BATCH_MAX_WAIT_MS);
    const targetAt = Math.min(hardCap, Math.max(anchorTarget, debounceTarget));
    return Math.max(50, targetAt - now);
  }

  private scheduleBatchFlush(batch: PendingSmcGroupBatch, delayMs: number): void {
    if (batch.timer) {
      clearTimeout(batch.timer);
      batch.timer = null;
    }
    const targetKey = batch.key;
    batch.timer = setTimeout(() => {
      void this.flushSmcBatch(targetKey, false);
    }, delayMs);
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
    const now = Date.now();
    let batch = this.pendingSmcBatches.get(batchKey);
    if (!batch) {
      batch = {
        key: batchKey,
        userId: params.userId,
        bybitInterval: params.bybitInterval,
        timeframeLabel: params.timeframeLabel,
        barTime: params.barTime,
        closeTimeMs: params.closeTimeMs,
        firstHitAtMs: now,
        direction: params.direction,
        combo: params.combo,
        comboKey: params.comboKey,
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

    this.scheduleBatchFlush(batch, this.computeFlushDelayMs(batch, now));
  }

  /** Immediately flush all queued SMC group batches (useful for graceful shutdown & deterministic tests) */
  public async flushPendingSmcBatches(): Promise<void> {
    while (this.pendingSmcBatches.size > 0 || this.inFlightSmcFlushes.size > 0) {
      const inFlight = Array.from(this.inFlightSmcFlushes.values());
      if (inFlight.length > 0) {
        await Promise.all(inFlight);
      }
      const keys = Array.from(this.pendingSmcBatches.keys());
      if (keys.length === 0) break;
      for (const key of keys) {
        await this.flushSmcBatch(key, true);
      }
    }
  }

  private pruneExpiredSentBatches(now = Date.now()): void {
    const cutoff = now - SENT_SMC_BATCH_TTL_MS;
    for (const [k, rec] of this.sentSmcBatches.entries()) {
      if (rec.createdAtMs < cutoff) this.sentSmcBatches.delete(k);
    }
    for (const [k, rec] of this.sentTelegramSmcGroups.entries()) {
      if (rec.createdAtMs < cutoff) this.sentTelegramSmcGroups.delete(k);
    }
  }

  private async flushSmcBatch(batchKey: string, force = false): Promise<AlertLogRecord | null> {
    const existingFlight = this.inFlightSmcFlushes.get(batchKey);
    if (existingFlight) {
      await existingFlight;
      if (!this.pendingSmcBatches.has(batchKey)) return null;
    }

    const batch = this.pendingSmcBatches.get(batchKey);
    if (!batch) return null;

    if (!force && this.batchWindowMs >= 500) {
      const barKey = `${batch.bybitInterval}:${batch.barTime}`;
      const activeReconciles = this.activeReconcilesByBarKey.get(barKey) ?? 0;
      const hardCap = batch.firstHitAtMs + Math.max(this.batchWindowMs, DEFAULT_SMC_BATCH_MAX_WAIT_MS);
      if (activeReconciles > 0 && Date.now() < hardCap) {
        this.scheduleBatchFlush(batch, Math.min(400, Math.max(50, hardCap - Date.now())));
        return null;
      }
    }

    if (batch.timer) {
      clearTimeout(batch.timer);
      batch.timer = null;
    }
    this.pendingSmcBatches.delete(batchKey);

    const work = (async (): Promise<AlertLogRecord | null> => {
      const now = Date.now();
      this.pruneExpiredSentBatches(now);

      const prevSent = this.sentSmcBatches.get(batchKey);
      if (prevSent) {
        let addedAny = false;
        for (const [sym, price] of batch.symbols.entries()) {
          if (!prevSent.symbols.has(sym)) addedAny = true;
          prevSent.symbols.set(sym, price);
        }
        if (!addedAny) return null;
        for (const id of batch.ruleIds) prevSent.ruleIds.add(id);
        for (const name of batch.ruleNames) prevSent.ruleNames.add(name);
        for (const ch of batch.channels) prevSent.channels.add(ch);

        if (prevSent.channels.has('telegram')) {
          const sortedSymbols = Array.from(prevSent.symbols.keys()).sort();
          await this.deliverOrConsolidateTelegramGroup({
            userId: batch.userId,
            bybitInterval: batch.bybitInterval,
            barTime: batch.barTime,
            direction: batch.direction,
            combo: batch.combo,
            comboKey: batch.comboKey,
            symbols: sortedSymbols,
            closeTimeMs: batch.closeTimeMs,
          });
        }
        return null;
      }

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

      this.sentSmcBatches.set(batchKey, {
        key: batchKey,
        symbols: new Map(batch.symbols),
        ruleIds: new Set(batch.ruleIds),
        ruleNames: new Set(batch.ruleNames),
        channels: new Set(batch.channels),
        createdAtMs: now,
      });

      return this.dispatchSmcGroupAlert({
        userId: batch.userId,
        ruleId: primaryRuleId,
        ruleIds,
        ruleName: primaryRuleName,
        bybitInterval: batch.bybitInterval,
        barTime: batch.barTime,
        timeframeLabel: batch.timeframeLabel,
        direction: batch.direction,
        combo: batch.combo,
        comboKey: batch.comboKey,
        symbols: sortedSymbols,
        triggerPrice: primaryPrice,
        closeTimeMs: batch.closeTimeMs,
        requestedChannels: Array.from(batch.channels),
        message,
      });
    })();

    this.inFlightSmcFlushes.set(batchKey, work);
    try {
      return await work;
    } finally {
      if (this.inFlightSmcFlushes.get(batchKey) === work) {
        this.inFlightSmcFlushes.delete(batchKey);
      }
      // If more symbols landed while the flush was awaiting Telegram HTTP, schedule consolidation immediately
      const pendingAfter = this.pendingSmcBatches.get(batchKey);
      if (pendingAfter && !pendingAfter.timer) {
        this.scheduleBatchFlush(pendingAfter, this.computeFlushDelayMs(pendingAfter));
      }
    }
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

    const hasUpper =
      typeof rule.thresholdUpper === 'number' &&
      Number.isFinite(rule.thresholdUpper) &&
      rule.thresholdUpper > 0;
    const trendlineLevel =
      isTrendlineAlertCondition(rule.conditionType) && rule.trendline
        ? evaluateTrendlinePriceAt(rule.trendline, Date.now()) ?? rule.thresholdValue
        : null;
    const rangeSuffix =
      trendlineLevel !== null && trendlineLevel > 0
        ? ` @ ${Number(trendlineLevel.toPrecision(7))}`
        : rule.thresholdValue > 0
          ? hasUpper
            ? ` @ ${Math.min(rule.thresholdValue, rule.thresholdUpper!)}–${Math.max(
                rule.thresholdValue,
                rule.thresholdUpper!
              )}`
            : ` @ ${rule.thresholdValue}`
          : '';
    const message = `[TEST] ${rule.symbol} (${rule.timeframe}) · ${formatConditionLabel(
      rule.conditionType
    )}${rangeSuffix}`;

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

  private async deliverOrConsolidateTelegramGroup(params: {
    userId: string;
    bybitInterval: BybitInterval;
    barTime?: number;
    direction: SmcDirection;
    combo: string[];
    comboKey?: string;
    symbols: string[];
    closeTimeMs: number;
    isTest?: boolean;
  }): Promise<boolean> {
    const isEnvFallbackUser = params.userId === ENV_DEFAULT_USER_ID;
    const pushConfig = isEnvFallbackUser
      ? {
          fcmToken: '',
          telegramChatId: this.telegram.getDefaultChatId(),
          telegramAutoTopics: this.telegram.isEnvAutoTopicsEnabled(),
        }
      : this.db.getUserPushConfig(params.userId);

    const targetChatId = (pushConfig.telegramChatId || this.telegram.getDefaultChatId()).trim();
    const effectiveAutoTopics = pushConfig.telegramChatId.trim()
      ? pushConfig.telegramAutoTopics
      : this.telegram.isEnvAutoTopicsEnabled();
    if (!targetChatId || !this.telegram.isServerConfigured()) {
      return false;
    }

    if (params.isTest || params.barTime === undefined || !params.comboKey) {
      return this.telegram.sendSmcGroupAlert({
        chatId: targetChatId,
        autoTopics: effectiveAutoTopics,
        timeframe: params.bybitInterval,
        direction: params.direction,
        combo: params.combo,
        symbols: params.symbols,
        closeTimeMs: params.closeTimeMs,
        isTest: params.isTest,
      });
    }

    const tgKey = `${targetChatId}:${params.bybitInterval}:${params.barTime}:${params.direction}:${params.comboKey}`;

    const prevQueue = this.telegramDeliveryQueue.get(tgKey);
    let delivered = false;
    const run = (async () => {
      if (prevQueue) {
        await prevQueue.catch(() => {});
      }
      const existing = this.sentTelegramSmcGroups.get(tgKey);
      if (existing && existing.messageIds.length > 0) {
        let added = false;
        for (const sym of params.symbols) {
          if (!existing.symbols.has(sym)) {
            existing.symbols.add(sym);
            added = true;
          }
        }
        if (!added) {
          delivered = true;
          return;
        }
        const mergedSorted = Array.from(existing.symbols).sort();
        const updated = await this.telegram.updateSmcGroupAlert({
          chatId: existing.chatId,
          threadId: existing.threadId,
          messageIds: existing.messageIds,
          timeframe: params.bybitInterval,
          direction: params.direction,
          combo: params.combo,
          symbols: mergedSorted,
          closeTimeMs: params.closeTimeMs,
        });
        existing.messageIds = updated.messageIds;
        delivered = updated.ok;
        return;
      }

      const res = await this.telegram.deliverSmcGroupAlert({
        chatId: targetChatId,
        autoTopics: effectiveAutoTopics,
        timeframe: params.bybitInterval,
        direction: params.direction,
        combo: params.combo,
        symbols: params.symbols,
        closeTimeMs: params.closeTimeMs,
      });
      delivered = res.ok;
      if (res.ok && res.messageIds.length > 0) {
        this.sentTelegramSmcGroups.set(tgKey, {
          chatId: res.chatId,
          threadId: res.threadId,
          messageIds: res.messageIds,
          symbols: new Set(params.symbols),
          createdAtMs: Date.now(),
        });
      }
    })();

    this.telegramDeliveryQueue.set(tgKey, run);
    try {
      await run;
      return delivered;
    } finally {
      if (this.telegramDeliveryQueue.get(tgKey) === run) {
        this.telegramDeliveryQueue.delete(tgKey);
      }
    }
  }

  private async dispatchSmcGroupAlert(params: {
    userId: string;
    ruleId: string;
    ruleIds: string[];
    ruleName: string;
    bybitInterval: BybitInterval;
    barTime?: number;
    timeframeLabel: SmcSentinelTimeframe;
    direction: SmcDirection;
    combo: string[];
    comboKey?: string;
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
      const ok = await this.deliverOrConsolidateTelegramGroup({
        userId: params.userId,
        bybitInterval: params.bybitInterval,
        barTime: params.barTime,
        direction: params.direction,
        combo: params.combo,
        comboKey: params.comboKey,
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

    if (!isEnvFallbackUser && (requestedChannels.includes('fcm') || requestedChannels.includes('in_app'))) {
      try {
        const wpRes = await this.webPush.sendToUser(params.userId, {
          id: `smc_${params.ruleId}_${params.closeTimeMs}`,
          title: `SENTINEL SMC · ${params.timeframeLabel} ${params.direction === 'bullish' ? 'Bullish' : 'Bearish'}`,
          body: params.message,
          symbol: primarySymbol,
          triggeredAt: new Date(params.closeTimeMs).toISOString(),
          url: `/?symbol=${encodeURIComponent(primarySymbol)}`,
        });
        if (wpRes.delivered > 0 && !deliveredChannels.includes('web_push')) {
          deliveredChannels.push('web_push');
        }
      } catch (err) {
        console.warn('[AlertWorker] Web Push SMC delivery failed:', err);
      }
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
    const shouldDisarm = !skipCooldown && rule.frequency === 'once';
    if (shouldDisarm) {
      // Disarm synchronously in memory and SQLite before any async Telegram/FCM I/O so rapid
      // consecutive ticks/bars or concurrent refresh() calls cannot re-trigger a One-time alert.
      rule.active = false;
      this.activeRules = this.activeRules.filter((r) => r.id !== rule.id);
      this.db.toggleAlert(rule.userId, rule.id, false);
    }
    if (!skipCooldown) {
      this.cooldowns.set(rule.id, Date.now());
    }

    let requestedChannels: string[] = ['in_app', 'telegram', 'fcm'];
    try {
      const parsed = JSON.parse(rule.channelsJson);
      if (Array.isArray(parsed) && parsed.length > 0) {
        requestedChannels = parsed.map(String);
      }
    } catch {
      requestedChannels = ['in_app', 'telegram', 'fcm'];
    }

    const deliveredChannels: string[] = [];
    if (requestedChannels.includes('in_app')) {
      deliveredChannels.push('in_app');
    }

    const pushConfig = this.db.getUserPushConfig(rule.userId);

    if (requestedChannels.includes('telegram')) {
      try {
        const effectiveAutoTopics = pushConfig.telegramChatId.trim()
          ? pushConfig.telegramAutoTopics
          : this.telegram.isEnvAutoTopicsEnabled();
        const ok = await this.telegram.sendAlert({
          chatId: pushConfig.telegramChatId,
          autoTopics: effectiveAutoTopics,
          rule,
          triggerPrice,
          message,
          isTest: skipCooldown,
        });
        if (ok) {
          deliveredChannels.push('telegram');
        } else {
          console.warn(
            `[AlertWorker] Telegram did not deliver ${rule.conditionType} alert for ${rule.symbol} (chatId=${
              pushConfig.telegramChatId || this.telegram.getDefaultChatId() || 'unset'
            })`
          );
        }
      } catch (err) {
        console.warn('[AlertWorker] Telegram alert delivery failed:', err);
      }
    }

    const cleanNote =
      typeof rule.note === 'string' && rule.note.trim() ? rule.note.trim().slice(0, 240) : null;
    const fcmMessage = cleanNote ? `${message} · Note: ${cleanNote}` : message;

    if (requestedChannels.includes('fcm')) {
      try {
        const ok = await this.sendFcmAlert(pushConfig.fcmToken, rule.symbol, fcmMessage, cleanNote);
        if (ok) deliveredChannels.push('fcm');
      } catch (err) {
        console.warn('[AlertWorker] FCM alert delivery failed:', err);
      }
    }

    if (requestedChannels.includes('fcm') || requestedChannels.includes('in_app')) {
      try {
        const wpRes = await this.webPush.sendToUser(rule.userId, {
          id: `alert_${rule.id}_${Date.now()}`,
          title: `SENTINEL Alert · ${rule.symbol}`,
          body: fcmMessage,
          symbol: rule.symbol,
          triggeredAt: new Date().toISOString(),
          url: `/?symbol=${encodeURIComponent(rule.symbol)}`,
        });
        if (wpRes.delivered > 0 && !deliveredChannels.includes('web_push')) {
          deliveredChannels.push('web_push');
        }
      } catch (err) {
        console.warn('[AlertWorker] Web Push alert delivery failed:', err);
      }
    }

    const baseLog = this.db.recordAlertTrigger({
      alertId: rule.id,
      userId: rule.userId,
      symbol: rule.symbol,
      triggerPrice,
      message,
      note: cleanNote,
      deliveredChannels: deliveredChannels.length > 0 ? deliveredChannels : ['in_app'],
      disarmRule: shouldDisarm,
    });

    const isPriceCond = PRICE_CONDITIONS.has(rule.conditionType);
    const enrichedLog: AlertLogRecord = {
      ...baseLog,
      ...(cleanNote ? { note: cleanNote } : {}),
      ...(shouldDisarm ? { disarmed: true } : {}),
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

  private async getFcmV1AccessToken(serviceAccount: {
    client_email: string;
    private_key: string;
    project_id: string;
  }): Promise<string | null> {
    const nowMs = Date.now();
    if (
      this.cachedFcmAccessToken &&
      this.cachedFcmAccessToken.clientEmail === serviceAccount.client_email &&
      nowMs < this.cachedFcmAccessToken.expiresAtMs - 60_000
    ) {
      return this.cachedFcmAccessToken.token;
    }

    try {
      const iat = Math.floor(nowMs / 1000);
      const exp = iat + 3600;
      const toB64Url = (obj: unknown) =>
        Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
      const header = toB64Url({ alg: 'RS256', typ: 'JWT' });
      const claim = toB64Url({
        iss: serviceAccount.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: 'https://oauth2.googleapis.com/token',
        iat,
        exp,
      });
      const unsigned = `${header}.${claim}`;
      const signer = createSign('RSA-SHA256');
      signer.update(unsigned);
      signer.end();
      const signature = signer.sign(serviceAccount.private_key, 'base64url');
      const assertion = `${unsigned}.${signature}`;

      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
      });
      if (!tokenRes.ok) return null;
      const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
      const accessToken = tokenJson.access_token?.trim();
      if (!accessToken) return null;
      const expiresInSec = typeof tokenJson.expires_in === 'number' ? tokenJson.expires_in : 3600;
      this.cachedFcmAccessToken = {
        token: accessToken,
        expiresAtMs: nowMs + expiresInSec * 1000,
        clientEmail: serviceAccount.client_email,
      };
      return accessToken;
    } catch {
      return null;
    }
  }

  private async sendFcmAlert(
    fcmToken: string,
    symbol: string,
    message: string,
    note?: string | null,
    customTitle?: string | null
  ): Promise<boolean> {
    const cleanToken = fcmToken.trim();
    if (!cleanToken) return false;
    const notificationTitle =
      typeof customTitle === 'string' && customTitle.trim()
        ? customTitle.trim()
        : `SENTINEL CHARTS Alert · ${symbol}`;

    const rawSa = process.env.FCM_SERVICE_ACCOUNT_JSON?.trim();
    if (rawSa) {
      try {
        const decoded = rawSa.startsWith('{')
          ? rawSa
          : Buffer.from(rawSa, 'base64').toString('utf8');
        const sa = JSON.parse(decoded) as {
          project_id?: string;
          client_email?: string;
          private_key?: string;
        };
        if (sa.project_id && sa.client_email && sa.private_key) {
          const accessToken = await this.getFcmV1AccessToken({
            project_id: sa.project_id,
            client_email: sa.client_email,
            private_key: sa.private_key.replace(/\\n/g, '\n'),
          });
          if (accessToken) {
            const res = await fetch(
              `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${accessToken}`,
                },
                body: JSON.stringify({
                  message: {
                    token: cleanToken,
                    notification: {
                      title: notificationTitle,
                      body: message,
                    },
                    data: {
                      symbol,
                      message,
                      ...(note ? { note } : {}),
                    },
                    android: {
                      priority: 'HIGH',
                      notification: {
                        channel_id: 'sentinel_alerts_high',
                        sound: 'default',
                      },
                    },
                  },
                }),
              }
            );
            if (res.ok) return true;
          }
        }
      } catch {
        // Fall through to legacy server key if configured
      }
    }

    const serverKey = process.env.FCM_SERVER_KEY?.trim();
    if (!serverKey) return false;
    try {
      const res = await fetch('https://fcm.googleapis.com/fcm/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `key=${serverKey}`,
        },
        body: JSON.stringify({
          to: cleanToken,
          priority: 'high',
          notification: {
            title: notificationTitle,
            body: message,
            android_channel_id: 'sentinel_alerts_high',
            sound: 'default',
          },
          data: { symbol, message, ...(note ? { note } : {}) },
        }),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  public async sendTestDevicePush(
    userId: string,
    symbol = 'BTCUSDT'
  ): Promise<{
    webPushAttempted: number;
    webPushDelivered: number;
    fcmDelivered: boolean;
  }> {
    const cleanSymbol = symbol.trim().toUpperCase() || 'BTCUSDT';
    const message = `Background device push is active for ${cleanSymbol}.`;
    const pushConfig = this.db.getUserPushConfig(userId);

    const [wpRes, fcmDelivered] = await Promise.all([
      this.webPush.sendToUser(userId, {
        id: `test_push_${Date.now()}`,
        title: `Sentinel Test Push · ${cleanSymbol}`,
        body: message,
        symbol: cleanSymbol,
        triggeredAt: new Date().toISOString(),
        url: `/?symbol=${encodeURIComponent(cleanSymbol)}`,
      }),
      pushConfig.fcmToken
        ? this.sendFcmAlert(pushConfig.fcmToken, cleanSymbol, message)
        : Promise.resolve(false),
    ]);

    return {
      webPushAttempted: wpRes.attempted,
      webPushDelivered: wpRes.delivered,
      fcmDelivered,
    };
  }

  /**
   * 24/7 Periodic 24h Liquidation Heatmap monitor:
   * Fetches deduplicated 24h heatmaps across all users with automatic heatmap alerts enabled
   * and evaluates both Max Short Liquidation (above) and Max Long Liquidation (below) levels.
   */
  public async pollHeatmapAlerts(): Promise<void> {
    if (this.heatmapPollInFlight) return this.heatmapPollInFlight;
    if (this.heatmapConfigs.length === 0) return;

    const jobKeys = new Map<
      string,
      {
        symbol: string;
        model: HeatmapAlertConfig['model'];
        scope: HeatmapAlertConfig['scope'];
        subscribers: Array<{ userId: string; config: HeatmapAlertConfig }>;
      }
    >();

    for (const entry of this.heatmapConfigs) {
      if (!entry.config.enabled) continue;
      for (const symbol of entry.config.symbols) {
        const key = `${symbol}:${entry.config.model}:${entry.config.scope}`;
        const existing = jobKeys.get(key);
        if (existing) {
          existing.subscribers.push(entry);
        } else {
          jobKeys.set(key, {
            symbol,
            model: entry.config.model,
            scope: entry.config.scope,
            subscribers: [entry],
          });
        }
      }
    }

    const jobs = Array.from(jobKeys.entries());
    if (jobs.length === 0) return;

    const run = (async () => {
      let cursor = 0;
      const workerCount = Math.min(HEATMAP_FETCH_CONCURRENCY, jobs.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < jobs.length) {
          const idx = cursor;
          cursor += 1;
          const [cacheKey, job] = jobs[idx];
          try {
            const heatmap = await getLiquidationHeatmapData(this.bybitRest, {
              symbol: job.symbol,
              model: job.model,
              scope: job.scope,
              range: '24h',
              forceRefresh: false,
            });
            this.latestHeatmapByKey.set(cacheKey, heatmap);
            const livePrice = this.lastPriceBySymbol.get(job.symbol) ?? heatmap.currentPrice;
            const nowMs = Date.now();
            for (const sub of job.subscribers) {
              const triggers = evaluateHeatmapSnapshotForUser({
                config: sub.config,
                heatmap,
                livePrice,
                nowMs,
                stateMap: this.heatmapSideStates,
                statePrefix: sub.userId,
                tickOnly: false,
              });
              for (const trigger of triggers) {
                await this.dispatchHeatmapAlert(sub.userId, sub.config, trigger, false);
              }
            }
          } catch {
            // Non-fatal single-symbol failure; next cycle retries cleanly
          }
        }
      });
      await Promise.all(workers);
    })();

    this.heatmapPollInFlight = run;
    try {
      await run;
    } finally {
      if (this.heatmapPollInFlight === run) {
        this.heatmapPollInFlight = null;
      }
    }
  }

  public async dispatchHeatmapAlert(
    userId: string,
    config: HeatmapAlertConfig,
    trigger: HeatmapAlertTrigger,
    isTest = false
  ): Promise<AlertLogRecord> {
    const requestedChannels =
      Array.isArray(config.channels) && config.channels.length > 0
        ? config.channels
        : ['in_app', 'telegram', 'fcm'];

    const deliveredChannels: string[] = [];
    if (requestedChannels.includes('in_app')) {
      deliveredChannels.push('in_app');
    }

    const pushConfig = this.db.getUserPushConfig(userId);
    const effectiveMessage = isTest
      ? buildHeatmapAlertMessage({
          symbol: trigger.symbol,
          side: trigger.side,
          triggerKind: trigger.triggerKind,
          levelPrice: trigger.levelPrice,
          levelValueUsd: trigger.levelValueUsd,
          currentPrice: trigger.currentPrice,
          distancePct: trigger.distancePct,
          isTest: true,
        })
      : trigger.message;

    if (requestedChannels.includes('telegram')) {
      try {
        const effectiveAutoTopics = pushConfig.telegramChatId.trim()
          ? pushConfig.telegramAutoTopics
          : this.telegram.isEnvAutoTopicsEnabled();
        const tgRes = await this.telegram.deliverHeatmapAlert({
          chatId: pushConfig.telegramChatId,
          autoTopics: effectiveAutoTopics,
          payload: {
            symbol: trigger.symbol,
            coin: trigger.coin,
            side: trigger.side,
            triggerKind: trigger.triggerKind,
            levelPrice: trigger.levelPrice,
            levelValueUsd: trigger.levelValueUsd,
            currentPrice: trigger.currentPrice,
            distancePct: trigger.distancePct,
            opposingLevel: trigger.opposingLevel
              ? {
                  side: trigger.opposingLevel.side,
                  price: trigger.opposingLevel.price,
                  valueUsd: trigger.opposingLevel.valueUsd,
                  distancePct: trigger.opposingLevel.distancePct,
                }
              : null,
            model: trigger.model,
            scope: trigger.scope,
            isTest,
          },
        });
        if (tgRes.ok) deliveredChannels.push('telegram');
      } catch (err) {
        console.warn('[AlertWorker] Telegram heatmap alert delivery failed:', err);
      }
    }

    const sideTitle =
      trigger.side === 'short' ? '24h Max Short Liquidation' : '24h Max Long Liquidation';
    const pushTitle = `${isTest ? '[TEST] ' : ''}SENTINEL ${sideTitle} · ${trigger.symbol}`;
    const pushBody = `${trigger.side === 'short' ? 'Max Short Liq' : 'Max Long Liq'} @ $${formatHeatmapAlertPrice(
      trigger.levelPrice
    )} (${formatHeatmapAlertUsd(trigger.levelValueUsd)}) · Mark $${formatHeatmapAlertPrice(
      trigger.currentPrice
    )}`;

    if (requestedChannels.includes('fcm')) {
      try {
        const ok = await this.sendFcmAlert(pushConfig.fcmToken, trigger.symbol, effectiveMessage);
        if (ok) deliveredChannels.push('fcm');
      } catch (err) {
        console.warn('[AlertWorker] FCM heatmap alert delivery failed:', err);
      }
    }

    if (requestedChannels.includes('fcm') || requestedChannels.includes('in_app')) {
      try {
        const wpRes = await this.webPush.sendToUser(userId, {
          id: `heatmap_${trigger.symbol}_${trigger.side}_${Date.now()}`,
          title: pushTitle,
          body: pushBody,
          symbol: trigger.symbol,
          triggeredAt: new Date().toISOString(),
          url: `/?symbol=${encodeURIComponent(trigger.symbol)}&tab=heatmap`,
        });
        if (wpRes.delivered > 0 && !deliveredChannels.includes('web_push')) {
          deliveredChannels.push('web_push');
        }
      } catch (err) {
        console.warn('[AlertWorker] Web Push heatmap alert delivery failed:', err);
      }
    }

    const baseLog = this.db.recordSmcEventTrigger({
      ruleId: trigger.ruleId,
      userId,
      symbol: trigger.symbol,
      triggerPrice: trigger.levelPrice,
      message: effectiveMessage,
      deliveredChannels: deliveredChannels.length > 0 ? deliveredChannels : ['in_app'],
    });

    const enrichedLog: AlertLogRecord = {
      ...baseLog,
      ruleName: trigger.ruleName,
      ruleIds: [trigger.ruleId],
      eventIds: [trigger.ruleId],
      timeframe: '24h',
      direction: trigger.side === 'short' ? 'bearish' : 'bullish',
      symbols: [trigger.symbol],
    };

    this.wsHub.sendToUser(userId, {
      type: 'alert_triggered',
      log: enrichedLog,
    });

    return enrichedLog;
  }

  public async triggerTestHeatmapAlert(
    userId: string,
    symbol = 'BTCUSDT',
    side: 'long' | 'short' | 'both' = 'both'
  ): Promise<AlertLogRecord[]> {
    const savedConfig = this.db.getHeatmapAlertConfig(userId) ?? { ...DEFAULT_HEATMAP_ALERT_CONFIG };
    const cleanSymbol = symbol.trim().toUpperCase() || savedConfig.symbols[0] || 'BTCUSDT';
    const heatmap = await getLiquidationHeatmapData(this.bybitRest, {
      symbol: cleanSymbol,
      model: savedConfig.model,
      scope: savedConfig.scope,
      range: '24h',
      forceRefresh: true,
    });

    const logs: AlertLogRecord[] = [];
    const targets: Array<'short' | 'long'> =
      side === 'both' ? ['short', 'long'] : [side];

    for (const targetSide of targets) {
      const level = targetSide === 'short' ? heatmap.maxShortLevel : heatmap.maxLongLevel;
      const opposing = targetSide === 'short' ? heatmap.maxLongLevel : heatmap.maxShortLevel;
      if (!level) continue;
      const distancePct =
        heatmap.currentPrice > 0
          ? ((level.price - heatmap.currentPrice) / heatmap.currentPrice) * 100
          : 0;
      const trigger: HeatmapAlertTrigger = {
        symbol: heatmap.symbol,
        coin: heatmap.coin,
        side: targetSide,
        triggerKind: 'snapshot',
        levelPrice: level.price,
        levelValueUsd: level.valueUsd,
        currentPrice: heatmap.currentPrice,
        distancePct,
        opposingLevel: opposing,
        model: heatmap.model,
        scope: heatmap.scope,
        ruleId: targetSide === 'short' ? 'heatmap_24h_max_short' : 'heatmap_24h_max_long',
        ruleName:
          targetSide === 'short'
            ? `${heatmap.symbol} 24h Max Short Liquidation`
            : `${heatmap.symbol} 24h Max Long Liquidation`,
        message: buildHeatmapAlertMessage({
          symbol: heatmap.symbol,
          side: targetSide,
          triggerKind: 'snapshot',
          levelPrice: level.price,
          levelValueUsd: level.valueUsd,
          currentPrice: heatmap.currentPrice,
          distancePct,
          isTest: true,
        }),
      };
      const log = await this.dispatchHeatmapAlert(userId, savedConfig, trigger, true);
      logs.push(log);
    }

    return logs;
  }

  /**
   * Dispatches idempotent In-App (alert_logs + live WS) and Push (FCM + Web Push)
   * notifications whenever a Limit or Stop order fills on Sentinel Paper or Bybit accounts.
   */
  public async dispatchOrderFillNotification(
    userId: string,
    input: OrderFillNotificationInput
  ): Promise<AlertLogRecord | null> {
    if (!userId || !input.orderId || !input.symbol) return null;
    if (input.orderType !== 'Limit' && input.orderType !== 'Stop') return null;
    if (!Number.isFinite(input.fillPrice) || input.fillPrice <= 0) return null;
    if (!Number.isFinite(input.qty) || input.qty <= 0) return null;

    const nowMs = Date.now();
    const fillKey = buildOrderFillKey(userId, input.accountSlot, input.orderId);
    const prevSentAt = this.seenOrderFillKeys.get(fillKey);
    if (prevSentAt !== undefined && nowMs - prevSentAt < 24 * 60 * 60_000) {
      return null;
    }
    this.seenOrderFillKeys.set(fillKey, nowMs);
    if (this.seenOrderFillKeys.size > 2000) {
      for (const [key, ts] of this.seenOrderFillKeys.entries()) {
        if (nowMs - ts >= 24 * 60 * 60_000) {
          this.seenOrderFillKeys.delete(key);
        }
      }
      while (this.seenOrderFillKeys.size > 2000) {
        const oldestKey = this.seenOrderFillKeys.keys().next().value;
        if (oldestKey === undefined) break;
        this.seenOrderFillKeys.delete(oldestKey);
      }
    }

    const content = buildOrderFillNotificationContent(input);
    const fillTag = buildOrderFillRuleTag(input.accountSlot, input.orderId);
    const deliveredChannels: string[] = ['in_app'];
    const pushConfig = this.db.getUserPushConfig(userId);
    const hasRealFcmToken =
      Boolean(pushConfig.fcmToken) && !pushConfig.fcmToken.startsWith('web-session-');

    const [fcmOk, wpRes] = await Promise.all([
      hasRealFcmToken
        ? this.sendFcmAlert(
            pushConfig.fcmToken,
            content.symbol,
            content.pushBody,
            null,
            content.pushTitle
          ).catch((err) => {
            console.warn('[AlertWorker] FCM order-fill alert delivery failed:', err);
            return false;
          })
        : Promise.resolve(false),
      this.webPush
        .sendToUser(userId, {
          id: `${fillTag}:${nowMs}`,
          tag: fillTag,
          title: content.pushTitle,
          body: content.pushBody,
          symbol: content.symbol,
          triggeredAt: new Date(input.execTimeMs ?? nowMs).toISOString(),
          url: `/?symbol=${encodeURIComponent(content.symbol)}`,
        })
        .catch((err) => {
          console.warn('[AlertWorker] Web Push order-fill alert delivery failed:', err);
          return { attempted: 0, delivered: 0, removed: 0, failed: 0 };
        }),
    ]);

    if (fcmOk) deliveredChannels.push('fcm');
    if (wpRes.delivered > 0) deliveredChannels.push('web_push');

    const baseLog = this.db.recordSmcEventTrigger({
      ruleId: 'order_filled',
      userId,
      symbol: content.symbol,
      triggerPrice: input.fillPrice,
      message: content.logMessage,
      deliveredChannels,
    });

    const enrichedLog: AlertLogRecord = {
      ...baseLog,
      ruleName: content.pushTitle,
      ruleIds: [fillTag],
      eventIds: [
        'order_filled',
        content.orderType === 'Stop' ? 'order_filled_stop' : 'order_filled_limit',
      ],
      direction: content.side === 'Buy' ? 'bullish' : 'bearish',
      symbols: [content.symbol],
    };

    this.wsHub.sendToUser(userId, {
      type: 'alert_triggered',
      log: enrichedLog,
    });

    return enrichedLog;
  }

  public async dispatchAiTradeNotification(
    userId: string,
    input: {
      ruleId: string;
      symbol: string;
      timeframe: BybitInterval;
      accountLabel: string;
      title: string;
      message: string;
      triggerPrice: number;
      direction: 'bullish' | 'bearish' | 'neutral';
    }
  ): Promise<AlertLogRecord | null> {
    if (!userId || !input.symbol) return null;
    const nowMs = Date.now();
    const deliveredChannels: string[] = ['in_app'];
    const pushConfig = this.db.getUserPushConfig(userId);
    const hasRealFcmToken =
      Boolean(pushConfig.fcmToken) && !pushConfig.fcmToken.startsWith('web-session-');
    const chatId = (pushConfig.telegramChatId || this.telegram.getDefaultChatId()).trim();

    const escapeHtml = (str: string): string =>
      str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    const telegramHtml = [
      `🤖 <b>${escapeHtml(input.title)}</b>`,
      `🏦 <b>Account:</b> ${escapeHtml(input.accountLabel)} · <b>Pair:</b> ${escapeHtml(input.symbol)} · <b>TF:</b> ${escapeHtml(input.timeframe)}`,
      escapeHtml(input.message),
    ].join('\n');

    const [tgOk, fcmOk, wpRes] = await Promise.all([
      this.telegram.isServerConfigured() && chatId
        ? this.telegram
            .sendMessage(chatId, telegramHtml)
            .then((r) => r.ok)
            .catch(() => false)
        : Promise.resolve(false),
      hasRealFcmToken
        ? this.sendFcmAlert(
            pushConfig.fcmToken,
            input.symbol,
            input.message,
            null,
            input.title
          ).catch(() => false)
        : Promise.resolve(false),
      this.webPush
        .sendToUser(userId, {
          id: `ai-trade:${input.ruleId}:${nowMs}`,
          tag: `ai-trade-${input.ruleId}`,
          title: input.title,
          body: input.message,
          symbol: input.symbol,
          triggeredAt: new Date(nowMs).toISOString(),
          url: `/?symbol=${encodeURIComponent(input.symbol)}`,
        })
        .catch(() => ({ attempted: 0, delivered: 0, removed: 0, failed: 0 })),
    ]);

    if (tgOk) deliveredChannels.push('telegram');
    if (fcmOk) deliveredChannels.push('fcm');
    if (wpRes.delivered > 0) deliveredChannels.push('web_push');

    const baseLog = this.db.recordSmcEventTrigger({
      ruleId: `ai_trade:${input.ruleId}`,
      userId,
      symbol: input.symbol,
      triggerPrice: input.triggerPrice,
      message: `${input.title} — ${input.message}`,
      deliveredChannels,
    });

    const enrichedLog: AlertLogRecord = {
      ...baseLog,
      ruleName: input.title,
      ruleIds: [`ai-trade-${input.ruleId}`],
      eventIds: ['ai_trade_rule'],
      direction: input.direction === 'neutral' ? undefined : input.direction,
      symbols: [input.symbol],
    };

    this.wsHub.sendToUser(userId, {
      type: 'alert_triggered',
      log: enrichedLog,
    });

    return enrichedLog;
  }
}

function formatConditionLabel(condition: string): string {
  const labels: Record<string, string> = {
    price_above: 'Price Cross Above',
    price_below: 'Price Cross Below',
    rect_enter: 'Entering rectangle',
    rect_exit: 'Exiting rectangle',
    rect_inside: 'Inside rectangle',
    rect_outside: 'Outside rectangle',
    trendline_cross: 'Crossing trendline',
    trendline_cross_up: 'Crossing Up trendline',
    trendline_cross_down: 'Crossing Down trendline',
    trendline_above: 'Greater Than trendline',
    trendline_below: 'Less Than trendline',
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
