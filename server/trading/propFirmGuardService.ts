import type {
  BybitAccountSlot,
  BybitClosedPnlRecord,
  BybitOpenOrder,
  BybitPerpInstrument,
  BybitPosition,
  BybitTradeDashboard,
  BybitTradeStatus,
  BybitWalletSummary,
  ExchangeAccountGuardConfig,
  PropGuardAccountSnapshot,
  PropGuardAuditAction,
  PropGuardComputedMetrics,
  PropGuardCopyTradeAccountResult,
  PropGuardCopyTradeRequest,
  PropGuardCopyTradeResponse,
  PropGuardRoutingMode,
  PropGuardStatusResponse,
} from '../../shared/types.ts';
import type { AppDatabase } from '../db/database.ts';
import {
  BybitPrivateClient,
  type BybitPrivateCredentials,
} from '../bybit/privateClient.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { TelegramService } from '../alerts/telegramService.ts';
import { resolveBybitTradeCredentials } from '../routes/tradeRoutes.ts';
import {
  BYBIT_REVERSAL_COOLDOWN_MS,
  findRecentOppositeClosedPosition,
  formatReversalCooldownReason,
} from '../../shared/reversalCooldown.ts';
import { randomUUID } from 'node:crypto';

const BYBIT_SLOTS: readonly BybitAccountSlot[] = ['bybit_1', 'bybit_2'] as const;
const SOFT_WARNING_RATIO = 0.75;
const DEFAULT_POLL_INTERVAL_MS = 20_000;
const DEFAULT_IDLE_POLL_INTERVAL_MS = 120_000;
const CLOSED_PNL_REFRESH_INTERVAL_MS = 5 * 60_000;
const ERROR_BACKOFF_BASE_MS = 30_000;
const ERROR_BACKOFF_MAX_MS = 5 * 60_000;
const LOCK_RELEASE_GRACE_MS = 15_000;
const MAX_COPY_RISK_PCT = 25;

function buildPositionSignature(positions: readonly BybitPosition[]): string {
  if (positions.length === 0) return '';
  return positions
    .filter((p) => p.size > 0 && p.side !== 'None')
    .map((p) => `${p.symbol}:${p.side}:${p.size}`)
    .sort()
    .join('|');
}

export interface PropGuardBybitClientLike {
  getWalletBalance(): Promise<BybitWalletSummary>;
  getPositions(symbol?: string): Promise<BybitPosition[]>;
  getOpenOrders(symbol?: string): Promise<BybitOpenOrder[]>;
  getClosedPnl(symbol?: string, limit?: number, startTimeMs?: number): Promise<BybitClosedPnlRecord[]>;
  cancelPendingEntryOrders(): Promise<{ cancelledOrderIds: string[]; failedCount: number }>;
  closePositionMarket(pos: BybitPosition): Promise<{ orderId: string; orderLinkId: string }>;
  placeOrder(req: {
    symbol: string;
    side: 'Buy' | 'Sell';
    orderType: 'Market' | 'Limit';
    qty: number;
    price?: number;
    takeProfit?: number;
    stopLoss?: number;
    reduceOnly?: boolean;
    orderLinkId?: string;
    accountSlot?: BybitAccountSlot;
  }): Promise<{ orderId: string; orderLinkId: string }>;
  setTradingStop(params: {
    symbol: string;
    takeProfit?: number | null;
    stopLoss?: number | null;
    trailingStop?: number | null;
    activePrice?: number | null;
    positionIdx?: number;
  }): Promise<{ ok: boolean }>;
  setLeverage?(symbol: string, leverage: number): Promise<{ ok: boolean; unchanged?: boolean }>;
}

export interface PropFirmGuardServiceOptions {
  clientFactory?: (creds: BybitPrivateCredentials) => PropGuardBybitClientLike;
  credentialResolver?: (
    userId: string,
    slot: BybitAccountSlot
  ) => { creds: BybitPrivateCredentials; status: BybitTradeStatus };
  pollIntervalMs?: number;
  idlePollIntervalMs?: number;
  onAccountSnapshot?: (
    userId: string,
    accountId: BybitAccountSlot,
    snapshot: { positions: readonly BybitPosition[]; openOrders: readonly BybitOpenOrder[] }
  ) => void | Promise<void>;
  telegramService?: TelegramService;
  bybitRest?: BybitRestClient;
  nowMs?: () => number;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(2));
}

function snapPriceToTick(price: number, tickSize: number): number {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(tickSize) || tickSize <= 0) {
    return price;
  }
  const fixedTick = tickSize.toFixed(10).replace(/0+$/, '');
  const dot = fixedTick.indexOf('.');
  const decimals = dot === -1 ? 0 : Math.min(8, fixedTick.length - dot - 1);
  return Number((Math.max(tickSize, Math.round(price / tickSize) * tickSize)).toFixed(decimals));
}

function snapQtyToStep(qty: number, qtyStep: number, minOrderQty?: number): number {
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(qtyStep) || qtyStep <= 0) {
    return qty;
  }
  const fixedStep = qtyStep.toFixed(10).replace(/0+$/, '');
  const dot = fixedStep.indexOf('.');
  const decimals = dot === -1 ? 0 : Math.min(8, fixedStep.length - dot - 1);
  const steps = Math.floor((qty + qtyStep * 1e-9) / qtyStep);
  const snapped = Number((steps * qtyStep).toFixed(decimals));
  if (minOrderQty && minOrderQty > 0 && snapped < minOrderQty) return 0;
  return snapped;
}

export function isWorkingEntryOrder(ord: BybitOpenOrder): boolean {
  if (ord.reduceOnly || ord.closeOnTrigger) return false;
  const stopType = (ord.stopOrderType ?? '').toLowerCase();
  if (
    stopType.includes('takeprofit') ||
    stopType.includes('stoploss') ||
    stopType.includes('trailing') ||
    stopType.includes('tpsl')
  ) {
    return false;
  }
  return true;
}

/**
 * Computes the active CFT trading day window based on a UTC "HH:MM" reset cutoff.
 */
export function computeTradingDateAndCutoffMs(
  nowMs: number,
  cutoffUtcHHMM: string
): { tradingDate: string; windowStartMs: number; nextResetAtIso: string } {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec((cutoffUtcHHMM || '00:00').trim());
  const cutoffHour = match ? Number(match[1]) : 0;
  const cutoffMinute = match ? Number(match[2]) : 0;

  const dt = new Date(nowMs);
  let windowStartMs = Date.UTC(
    dt.getUTCFullYear(),
    dt.getUTCMonth(),
    dt.getUTCDate(),
    cutoffHour,
    cutoffMinute,
    0,
    0
  );
  if (nowMs < windowStartMs) {
    windowStartMs -= 86_400_000;
  }
  const nextResetMs = windowStartMs + 86_400_000;
  const startDt = new Date(windowStartMs);
  const tradingDate = startDt.toISOString().slice(0, 10);
  return {
    tradingDate,
    windowStartMs,
    nextResetAtIso: new Date(nextResetMs).toISOString(),
  };
}

export function resolveEffectiveDailyDdLimitUsdt(
  config: Pick<ExchangeAccountGuardConfig, 'dailyDdLimitUsdt' | 'dailyDdLimitPct' | 'startingBalanceUsdt'>,
  startOfDayEquity: number
): number | null {
  const baseEquity = startOfDayEquity > 0 ? startOfDayEquity : config.startingBalanceUsdt;
  const candidates: number[] = [];
  if (typeof config.dailyDdLimitUsdt === 'number' && Number.isFinite(config.dailyDdLimitUsdt) && config.dailyDdLimitUsdt > 0) {
    candidates.push(config.dailyDdLimitUsdt);
  }
  if (
    typeof config.dailyDdLimitPct === 'number' &&
    Number.isFinite(config.dailyDdLimitPct) &&
    config.dailyDdLimitPct > 0 &&
    baseEquity > 0
  ) {
    candidates.push((baseEquity * config.dailyDdLimitPct) / 100);
  }
  if (candidates.length === 0) return null;
  // Always apply the stricter (smaller) limit so prop-firm caps cannot be exceeded
  return roundMoney(Math.min(...candidates));
}

export function resolveEffectiveProfitTargetUsdt(
  config: Pick<ExchangeAccountGuardConfig, 'profitTargetUsdt' | 'profitTargetPct' | 'startingBalanceUsdt'>
): number | null {
  const candidates: number[] = [];
  if (
    typeof config.profitTargetUsdt === 'number' &&
    Number.isFinite(config.profitTargetUsdt) &&
    config.profitTargetUsdt > 0
  ) {
    candidates.push(config.profitTargetUsdt);
  }
  if (
    typeof config.profitTargetPct === 'number' &&
    Number.isFinite(config.profitTargetPct) &&
    config.profitTargetPct > 0 &&
    config.startingBalanceUsdt > 0
  ) {
    candidates.push(config.startingBalanceUsdt * (1 + config.profitTargetPct / 100));
  }
  if (candidates.length === 0) return null;
  // If both exact USDT balance and % are set, pick the nearer positive target to alert promptly
  return roundMoney(Math.min(...candidates));
}

export function evaluateAccountGuardMetrics(params: {
  config: ExchangeAccountGuardConfig;
  startOfDayEquity: number;
  currentEquity: number;
  realizedPnl: number;
  unrealizedPnl: number;
  positions: BybitPosition[];
  openOrders: BybitOpenOrder[];
  nowMs: number;
}): {
  metrics: PropGuardComputedMetrics;
  shouldDailyLock: boolean;
  shouldOverallLock: boolean;
  shouldTargetReach: boolean;
  shouldSoftWarn: boolean;
} {
  const { config, startOfDayEquity, currentEquity, positions, openOrders, nowMs } = params;
  const { nextResetAtIso } = computeTradingDateAndCutoffMs(nowMs, config.dailyResetCutoffUtc);

  const effectiveDailyDdLimitUsdt = resolveEffectiveDailyDdLimitUsdt(config, startOfDayEquity);
  const dailyDrop = Math.max(0, roundMoney(startOfDayEquity - currentEquity));
  const dailyDdUsedUsdt = startOfDayEquity > 0 ? dailyDrop : 0;
  const dailyDdUsedPct =
    effectiveDailyDdLimitUsdt && effectiveDailyDdLimitUsdt > 0
      ? Number(((dailyDdUsedUsdt / effectiveDailyDdLimitUsdt) * 100).toFixed(2))
      : 0;
  const dailyDdRemainingUsdt =
    effectiveDailyDdLimitUsdt !== null
      ? roundMoney(Math.max(0, effectiveDailyDdLimitUsdt - dailyDdUsedUsdt))
      : null;

  const shouldSoftWarn =
    effectiveDailyDdLimitUsdt !== null &&
    effectiveDailyDdLimitUsdt > 0 &&
    dailyDdUsedUsdt >= effectiveDailyDdLimitUsdt * SOFT_WARNING_RATIO &&
    dailyDdUsedUsdt < effectiveDailyDdLimitUsdt;
  const shouldDailyLock =
    effectiveDailyDdLimitUsdt !== null &&
    effectiveDailyDdLimitUsdt > 0 &&
    dailyDdUsedUsdt >= effectiveDailyDdLimitUsdt;

  const overallDdFloorUsdt =
    typeof config.overallDdFloorUsdt === 'number' &&
    Number.isFinite(config.overallDdFloorUsdt) &&
    config.overallDdFloorUsdt > 0
      ? roundMoney(config.overallDdFloorUsdt)
      : null;
  const distanceToFloorUsdt =
    overallDdFloorUsdt !== null ? roundMoney(currentEquity - overallDdFloorUsdt) : null;
  const shouldOverallLock =
    overallDdFloorUsdt !== null && currentEquity > 0 && currentEquity <= overallDdFloorUsdt;

  const effectiveProfitTargetUsdt = resolveEffectiveProfitTargetUsdt(config);
  const distanceToTargetUsdt =
    effectiveProfitTargetUsdt !== null ? roundMoney(effectiveProfitTargetUsdt - currentEquity) : null;
  const targetSpan =
    effectiveProfitTargetUsdt !== null ? effectiveProfitTargetUsdt - config.startingBalanceUsdt : 0;
  const progressToTargetPct =
    effectiveProfitTargetUsdt !== null && targetSpan > 0
      ? Number(
          Math.max(
            0,
            Math.min(100, ((currentEquity - config.startingBalanceUsdt) / targetSpan) * 100)
          ).toFixed(1)
        )
      : null;
  const shouldTargetReach =
    effectiveProfitTargetUsdt !== null && currentEquity > 0 && currentEquity >= effectiveProfitTargetUsdt;

  const pendingEntries = openOrders.filter(isWorkingEntryOrder);
  const symbolSet = new Set<string>();
  for (const p of positions) {
    if (p.size > 0 && p.symbol) symbolSet.add(p.symbol.toUpperCase());
  }
  for (const o of pendingEntries) {
    if (o.symbol) symbolSet.add(o.symbol.toUpperCase());
  }

  return {
    metrics: {
      effectiveDailyDdLimitUsdt,
      dailyDdUsedUsdt,
      dailyDdUsedPct,
      dailyDdRemainingUsdt,
      softWarningTriggered: shouldSoftWarn || shouldDailyLock,
      overallDdFloorUsdt,
      distanceToFloorUsdt,
      effectiveProfitTargetUsdt,
      distanceToTargetUsdt,
      progressToTargetPct,
      nextResetAtIso,
      openPositionsCount: positions.length,
      pendingEntryOrdersCount: pendingEntries.length,
      activeSymbols: Array.from(symbolSet).sort(),
    },
    shouldDailyLock,
    shouldOverallLock,
    shouldTargetReach,
    shouldSoftWarn,
  };
}

export function resolveRoutingOrder(
  routingMode: PropGuardRoutingMode,
  primaryAccountId: BybitAccountSlot,
  lastRotatedAccountId: BybitAccountSlot | null
): BybitAccountSlot[] {
  if (routingMode === 'PRIMARY_ONLY') {
    return [primaryAccountId];
  }
  if (routingMode === 'ROTATE_ALTERNATING') {
    const next: BybitAccountSlot = lastRotatedAccountId === 'bybit_1' ? 'bybit_2' : 'bybit_1';
    const fallback: BybitAccountSlot = next === 'bybit_1' ? 'bybit_2' : 'bybit_1';
    return [next, fallback];
  }
  // ALLOW_BOTH_COPY — tries both enabled accounts (still subject to mandatory same-ticker mutex)
  return ['bybit_1', 'bybit_2'];
}

interface AccountLiveCache {
  positions: BybitPosition[];
  openOrders: BybitOpenOrder[];
  wallet: BybitWalletSummary | null;
  tradingDate: string;
  realizedPnl: number;
  positionSignature: string;
  lastSyncedAt: string | null;
  lastSyncedAtMs: number;
  lastClosedPnlFetchedAtMs: number;
  lastSyncError: string | null;
  consecutiveErrors: number;
  backoffUntilMs: number;
}

export class PropFirmGuardService {
  private readonly db: AppDatabase;
  private readonly clientFactory: (creds: BybitPrivateCredentials) => PropGuardBybitClientLike;
  private readonly credentialResolver: (
    userId: string,
    slot: BybitAccountSlot
  ) => { creds: BybitPrivateCredentials; status: BybitTradeStatus };
  private readonly telegramService?: TelegramService;
  private readonly bybitRest?: BybitRestClient;
  private readonly pollIntervalMs: number;
  private readonly idlePollIntervalMs: number;
  private readonly onAccountSnapshot?: PropFirmGuardServiceOptions['onAccountSnapshot'];
  private readonly nowMs: () => number;

  private readonly liveCache = new Map<string, AccountLiveCache>();
  private readonly syncInFlight = new Map<string, Promise<PropGuardAccountSnapshot>>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private sweepRunning = false;

  constructor(db: AppDatabase, options: PropFirmGuardServiceOptions = {}) {
    this.db = db;
    this.clientFactory = options.clientFactory ?? ((creds) => new BybitPrivateClient(creds));
    this.credentialResolver =
      options.credentialResolver ?? ((userId, slot) => resolveBybitTradeCredentials(db, userId, slot));
    this.telegramService = options.telegramService;
    this.bybitRest = options.bybitRest;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.idlePollIntervalMs = options.idlePollIntervalMs ?? DEFAULT_IDLE_POLL_INTERVAL_MS;
    this.onAccountSnapshot = options.onAccountSnapshot;
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  private cacheKey(userId: string, slot: BybitAccountSlot): string {
    return `${userId}::${slot}`;
  }

  public start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.sweepAllUsers();
    }, this.pollIntervalMs);
    this.timer.unref?.();
    setTimeout(() => {
      void this.sweepAllUsers();
    }, 4_000).unref?.();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async sweepAllUsers(): Promise<void> {
    if (this.sweepRunning) return;
    this.sweepRunning = true;
    try {
      const userIds = this.db.listPropGuardCandidateUserIds();
      for (const userId of userIds) {
        await this.syncAllUserAccounts(userId, { respectCadence: true }).catch(() => {});
      }
    } finally {
      this.sweepRunning = false;
    }
  }

  private async notifyTelegram(userId: string, title: string, lines: string[]): Promise<void> {
    if (!this.telegramService) return;
    try {
      const device = this.db.getUserPushConfig(userId);
      const chatId = device.telegramChatId?.trim();
      if (!chatId) return;
      const html = [`<b>${escapeHtml(title)}</b>`, ...lines.map((l) => escapeHtml(l))].join('\n');
      await this.telegramService.sendMessage(chatId, html);
    } catch {
      // Never block guard enforcement on Telegram delivery errors
    }
  }

  private async enforceBreachActions(params: {
    userId: string;
    accountId: BybitAccountSlot;
    config: ExchangeAccountGuardConfig;
    client: PropGuardBybitClientLike;
    positions: BybitPosition[];
    lockReason: string;
    action: PropGuardAuditAction;
    metrics: PropGuardComputedMetrics;
    currentEquity: number;
  }): Promise<void> {
    const { userId, accountId, config, client, positions, lockReason, action, metrics, currentEquity } = params;

    // 1. Always cancel unfilled pending ENTRY orders (keeps TP/SL exit protection intact)
    try {
      const cancelled = await client.cancelPendingEntryOrders();
      if (cancelled.cancelledOrderIds.length > 0 || cancelled.failedCount > 0) {
        this.db.recordExecutionAuditLog({
          userId,
          accountId,
          action: 'PENDING_ORDERS_CANCELLED',
          reason: `Cancelled ${cancelled.cancelledOrderIds.length} pending entry order(s) after ${lockReason}${
            cancelled.failedCount > 0 ? ` (${cancelled.failedCount} failed)` : ''
          }.`,
          details: cancelled,
        });
      }
    } catch (err) {
      this.db.recordExecutionAuditLog({
        userId,
        accountId,
        action: 'ORDER_FAILED',
        reason: `Failed to cancel pending orders on breach: ${err instanceof Error ? err.message : 'unknown error'}`,
      });
    }

    // 2. Optionally flatten open positions ONLY when flatten_on_breach is explicitly enabled
    if (config.flattenOnBreach && lockReason !== 'PROFIT_TARGET_REACHED' && positions.length > 0) {
      const closedSymbols: string[] = [];
      const failedSymbols: string[] = [];
      for (const pos of positions) {
        try {
          await client.closePositionMarket(pos);
          closedSymbols.push(pos.symbol);
        } catch {
          failedSymbols.push(pos.symbol);
        }
      }
      this.db.recordExecutionAuditLog({
        userId,
        accountId,
        action: 'FLATTEN_ON_BREACH_EXECUTED',
        reason: `flatten_on_breach closed ${closedSymbols.length}/${positions.length} position(s)${
          failedSymbols.length > 0 ? ` (failed: ${failedSymbols.join(', ')})` : ''
        }.`,
        details: { closedSymbols, failedSymbols, lockReason },
      });
    }

    // 3. Log the lock event itself
    this.db.recordExecutionAuditLog({
      userId,
      accountId,
      action,
      reason: `${config.label} locked: ${lockReason} (Equity: ${currentEquity.toFixed(2)} USDT)`,
      details: {
        lockReason,
        currentEquity,
        dailyDdUsedUsdt: metrics.dailyDdUsedUsdt,
        effectiveDailyDdLimitUsdt: metrics.effectiveDailyDdLimitUsdt,
        overallDdFloorUsdt: metrics.overallDdFloorUsdt,
        effectiveProfitTargetUsdt: metrics.effectiveProfitTargetUsdt,
      },
    });
  }

  public async processDashboardSnapshot(
    userId: string,
    accountId: BybitAccountSlot,
    dashboard: BybitTradeDashboard
  ): Promise<PropGuardAccountSnapshot> {
    const config = this.db.ensureExchangeAccountConfig(userId, accountId);
    const nowMs = this.nowMs();
    const { tradingDate, windowStartMs } = computeTradingDateAndCutoffMs(
      nowMs,
      config.dailyResetCutoffUtc
    );

    const prevCache = this.liveCache.get(this.cacheKey(userId, accountId));
    const closedPnlSkipped = Boolean(dashboard.historySkipped);
    let realizedPnl = 0;
    let closedPnlFetchedAtMs = prevCache?.lastClosedPnlFetchedAtMs ?? 0;
    if (closedPnlSkipped && prevCache && prevCache.tradingDate === tradingDate) {
      realizedPnl = prevCache.realizedPnl;
    } else if (closedPnlSkipped) {
      realizedPnl = this.db.getAccountDailyState(userId, accountId, tradingDate)?.realizedPnl ?? 0;
    } else {
      const closedToday = (dashboard.closedPnl ?? []).filter(
        (c) => (c.updatedTime || c.createdTime || 0) >= windowStartMs
      );
      realizedPnl = roundMoney(closedToday.reduce((acc, c) => acc + (c.closedPnl || 0), 0));
      closedPnlFetchedAtMs = nowMs;
    }
    const unrealizedPnl = roundMoney(
      dashboard.wallet?.totalPerpUPL ??
        (dashboard.positions ?? []).reduce((acc, p) => acc + (p.unrealisedPnl || 0), 0)
    );
    const liveEquity = Number(dashboard.wallet?.totalEquity ?? 0) || 0;
    const { creds, status } = this.credentialResolver(userId, accountId);
    const client = status.connected ? this.clientFactory(creds) : null;

    return await this.applySnapshotEvaluation({
      userId,
      accountId,
      config,
      status,
      client,
      tradingDate,
      liveEquity,
      wallet: dashboard.wallet ?? null,
      positions: dashboard.positions ?? [],
      openOrders: dashboard.openOrders ?? [],
      realizedPnl,
      unrealizedPnl,
      nowMs,
      closedPnlFetchedAtMs,
      syncError: null,
    });
  }

  private async applySnapshotEvaluation(params: {
    userId: string;
    accountId: BybitAccountSlot;
    config: ExchangeAccountGuardConfig;
    status: BybitTradeStatus;
    client: PropGuardBybitClientLike | null;
    tradingDate: string;
    liveEquity: number;
    wallet: BybitWalletSummary | null;
    positions: BybitPosition[];
    openOrders: BybitOpenOrder[];
    realizedPnl: number;
    unrealizedPnl: number;
    nowMs: number;
    closedPnlFetchedAtMs?: number;
    syncError: string | null;
  }): Promise<PropGuardAccountSnapshot> {
    const {
      userId,
      accountId,
      status,
      client,
      tradingDate,
      liveEquity,
      wallet,
      positions,
      openOrders,
      realizedPnl,
      unrealizedPnl,
      nowMs,
      closedPnlFetchedAtMs,
      syncError,
    } = params;
    let config = params.config;

    const fallbackStart =
      liveEquity > 0 ? liveEquity : config.startingBalanceUsdt > 0 ? config.startingBalanceUsdt : 0;
    const isLiveEquitySync = syncError === null && status.connected && liveEquity > 0;
    const nowIso = new Date(nowMs).toISOString();
    const dailyState =
      (isLiveEquitySync
        ? this.db.getOrCreateAccountDailyState(userId, accountId, tradingDate, fallbackStart)
        : this.db.getAccountDailyState(userId, accountId, tradingDate)) ?? {
        accountId,
        tradingDate,
        startOfDayEquity: fallbackStart,
        currentEquity: fallbackStart,
        realizedPnl: 0,
        unrealizedPnl: 0,
        dailyDdUsedUsdt: 0,
        isDailyLocked: false,
        isOverallLocked: false,
        isTargetReached: false,
        softWarningSentAt: null,
        targetAlertSentAt: null,
        lockAlertSentAt: null,
        lockedAt: null,
        updatedAt: nowIso,
      };
    const startOfDayEquity =
      dailyState.startOfDayEquity > 0 ? dailyState.startOfDayEquity : fallbackStart;
    const currentEquity = liveEquity > 0 ? roundMoney(liveEquity) : dailyState.currentEquity;

    const evalRes = evaluateAccountGuardMetrics({
      config,
      startOfDayEquity,
      currentEquity,
      realizedPnl,
      unrealizedPnl,
      positions,
      openOrders,
      nowMs,
    });

    let isDailyLocked = dailyState.isDailyLocked;
    let isOverallLocked = dailyState.isOverallLocked;
    let isTargetReached = dailyState.isTargetReached;
    let softWarningSentAt = dailyState.softWarningSentAt;
    let targetAlertSentAt = dailyState.targetAlertSentAt;
    let lockAlertSentAt = dailyState.lockAlertSentAt;
    let lockedAt = dailyState.lockedAt;

    // Only trip locks from live positive equity synced from Bybit (never on offline/empty cache or PAPER)
    if (syncError === null && status.connected && currentEquity > 0) {
      // Soft warning at >=75% daily drawdown (single deduplicated alert per trading day)
      if (evalRes.shouldSoftWarn && !softWarningSentAt) {
        softWarningSentAt = nowIso;
        this.db.recordExecutionAuditLog({
          userId,
          accountId,
          action: 'DAILY_DD_SOFT_WARNING',
          reason: `${config.label} reached ${evalRes.metrics.dailyDdUsedPct.toFixed(1)}% of Daily DD limit ($${evalRes.metrics.dailyDdUsedUsdt.toFixed(2)} / $${evalRes.metrics.effectiveDailyDdLimitUsdt?.toFixed(2)}).`,
          details: {
            currentEquity,
            dailyDdUsedUsdt: evalRes.metrics.dailyDdUsedUsdt,
            effectiveDailyDdLimitUsdt: evalRes.metrics.effectiveDailyDdLimitUsdt,
          },
        });
        void this.notifyTelegram(userId, `⚠️ Prop Guard Warning · ${config.label}`, [
          `Account: ${accountId} (Bybit API — PAPER excluded)`,
          `Daily DD Used: ${evalRes.metrics.dailyDdUsedPct.toFixed(1)}% ($${evalRes.metrics.dailyDdUsedUsdt.toFixed(2)} / $${evalRes.metrics.effectiveDailyDdLimitUsdt?.toFixed(2)})`,
          `Remaining Today: $${(evalRes.metrics.dailyDdRemainingUsdt ?? 0).toFixed(2)}`,
          `Current Equity: $${currentEquity.toFixed(2)}`,
        ]);
      }

      // Hard lock 1: Daily Drawdown Limit
      if (evalRes.shouldDailyLock && !isDailyLocked) {
        isDailyLocked = true;
        lockedAt = nowIso;
        this.db.setExchangeAccountLock(userId, accountId, true, 'DAILY_DD_LIMIT');
        config = this.db.ensureExchangeAccountConfig(userId, accountId);
        if (client) {
          await this.enforceBreachActions({
            userId,
            accountId,
            config,
            client,
            positions,
            lockReason: 'DAILY_DD_LIMIT',
            action: 'DAILY_DD_LOCKED',
            metrics: evalRes.metrics,
            currentEquity,
          });
        }
        if (!lockAlertSentAt) {
          lockAlertSentAt = nowIso;
          void this.notifyTelegram(userId, `🛑 Daily DD Lock · ${config.label}`, [
            `Account: ${accountId} auto-trading PAUSED`,
            `Daily DD Used: $${evalRes.metrics.dailyDdUsedUsdt.toFixed(2)} / $${evalRes.metrics.effectiveDailyDdLimitUsdt?.toFixed(2)}`,
            `Current Equity: $${currentEquity.toFixed(2)}`,
            `Pending entry orders cancelled. Flatten on breach: ${config.flattenOnBreach ? 'ON' : 'OFF'}`,
          ]);
        }
      }

      // Hard lock 2: Overall Drawdown Floor
      if (evalRes.shouldOverallLock && !isOverallLocked) {
        isOverallLocked = true;
        lockedAt = nowIso;
        this.db.setExchangeAccountLock(userId, accountId, true, 'OVERALL_DD_FLOOR');
        config = this.db.ensureExchangeAccountConfig(userId, accountId);
        if (client) {
          await this.enforceBreachActions({
            userId,
            accountId,
            config,
            client,
            positions,
            lockReason: 'OVERALL_DD_FLOOR',
            action: 'OVERALL_FLOOR_LOCKED',
            metrics: evalRes.metrics,
            currentEquity,
          });
        }
        if (!lockAlertSentAt) {
          lockAlertSentAt = nowIso;
          void this.notifyTelegram(userId, `🚨 Overall Floor Lock · ${config.label}`, [
            `Account: ${accountId} auto-trading LOCKED`,
            `Current Equity: $${currentEquity.toFixed(2)} <= Floor $${evalRes.metrics.overallDdFloorUsdt?.toFixed(2)}`,
            `Pending entry orders cancelled. Flatten on breach: ${config.flattenOnBreach ? 'ON' : 'OFF'}`,
          ]);
        }
      }

      // Hard lock 3: Profit Target Reached
      if (evalRes.shouldTargetReach && !isTargetReached) {
        isTargetReached = true;
        lockedAt = nowIso;
        this.db.setExchangeAccountLock(userId, accountId, true, 'PROFIT_TARGET_REACHED');
        config = this.db.ensureExchangeAccountConfig(userId, accountId);
        if (client) {
          await this.enforceBreachActions({
            userId,
            accountId,
            config,
            client,
            positions,
            lockReason: 'PROFIT_TARGET_REACHED',
            action: 'PROFIT_TARGET_REACHED',
            metrics: evalRes.metrics,
            currentEquity,
          });
        }
        if (!targetAlertSentAt) {
          targetAlertSentAt = nowIso;
          void this.notifyTelegram(userId, `🎯 Profit Target Reached · ${config.label}`, [
            `Account: ${accountId} PAUSED to protect phase pass!`,
            `Current Equity: $${currentEquity.toFixed(2)} >= Target $${evalRes.metrics.effectiveProfitTargetUsdt?.toFixed(2)}`,
            `Pending entry orders cancelled. Ready to claim phase.`,
          ]);
        }
      }

      this.db.upsertAccountDailyState(userId, {
        accountId,
        tradingDate,
        startOfDayEquity,
        currentEquity,
        realizedPnl,
        unrealizedPnl,
        dailyDdUsedUsdt: evalRes.metrics.dailyDdUsedUsdt,
        isDailyLocked,
        isOverallLocked,
        isTargetReached,
        softWarningSentAt,
        targetAlertSentAt,
        lockAlertSentAt,
        lockedAt,
        updatedAt: nowIso,
      });

      const prev = this.liveCache.get(this.cacheKey(userId, accountId));
      const resolvedClosedPnlTs =
        typeof closedPnlFetchedAtMs === 'number'
          ? closedPnlFetchedAtMs
          : (prev?.lastClosedPnlFetchedAtMs ?? 0);
      this.liveCache.set(this.cacheKey(userId, accountId), {
        positions,
        openOrders,
        wallet,
        tradingDate,
        realizedPnl,
        positionSignature: buildPositionSignature(positions),
        lastSyncedAt: nowIso,
        lastSyncedAtMs: nowMs,
        lastClosedPnlFetchedAtMs: resolvedClosedPnlTs,
        lastSyncError: null,
        consecutiveErrors: 0,
        backoffUntilMs: 0,
      });
    } else if (syncError !== null) {
      const prev = this.liveCache.get(this.cacheKey(userId, accountId));
      const nextErrCount = (prev?.consecutiveErrors ?? 0) + 1;
      const delayMs = Math.min(
        ERROR_BACKOFF_MAX_MS,
        ERROR_BACKOFF_BASE_MS * Math.pow(2, Math.min(nextErrCount - 1, 5))
      );
      this.liveCache.set(this.cacheKey(userId, accountId), {
        positions: prev?.positions ?? [],
        openOrders: prev?.openOrders ?? [],
        wallet: prev?.wallet ?? null,
        tradingDate: prev?.tradingDate ?? tradingDate,
        realizedPnl: prev?.realizedPnl ?? 0,
        positionSignature: prev?.positionSignature ?? '',
        lastSyncedAt: prev?.lastSyncedAt ?? null,
        lastSyncedAtMs: prev?.lastSyncedAtMs ?? 0,
        lastClosedPnlFetchedAtMs: prev?.lastClosedPnlFetchedAtMs ?? 0,
        lastSyncError: syncError,
        consecutiveErrors: nextErrCount,
        backoffUntilMs: nowMs + delayMs,
      });
    }

    const updatedDaily =
      this.db.getAccountDailyState(userId, accountId, tradingDate) ?? dailyState;
    const cache = this.liveCache.get(this.cacheKey(userId, accountId));
    const allLocks = this.db.listSymbolExecutionLocks(userId);

    return {
      accountId,
      connected: status.connected,
      environment: status.connected ? (status.environment ?? null) : null,
      apiKeyMask: status.connected ? status.apiKeyMask : null,
      accountName: status.accountName ?? config.label,
      config,
      dailyState: {
        accountId: updatedDaily.accountId,
        tradingDate: updatedDaily.tradingDate,
        startOfDayEquity: updatedDaily.startOfDayEquity,
        currentEquity: updatedDaily.currentEquity,
        realizedPnl: updatedDaily.realizedPnl,
        unrealizedPnl: updatedDaily.unrealizedPnl,
        dailyDdUsedUsdt: updatedDaily.dailyDdUsedUsdt,
        isDailyLocked: updatedDaily.isDailyLocked,
        isOverallLocked: updatedDaily.isOverallLocked,
        isTargetReached: updatedDaily.isTargetReached,
        softWarningSentAt: updatedDaily.softWarningSentAt,
        lockedAt: updatedDaily.lockedAt,
        updatedAt: updatedDaily.updatedAt,
      },
      metrics: evalRes.metrics,
      activeLocks: allLocks.filter((l) => l.ownerAccountId === accountId),
      lastSyncError: cache?.lastSyncError ?? syncError,
      lastSyncedAt: cache?.lastSyncedAt ?? null,
    };
  }

  public async syncAccount(
    userId: string,
    accountId: BybitAccountSlot,
    options?: { force?: boolean; respectCadence?: boolean }
  ): Promise<PropGuardAccountSnapshot> {
    const key = this.cacheKey(userId, accountId);
    const existing = this.syncInFlight.get(key);
    if (existing) return existing;

    const prevCache = this.liveCache.get(key);
    const preNowMs = this.nowMs();
    if (options?.respectCadence && !options?.force && prevCache) {
      if (preNowMs < prevCache.backoffUntilMs) {
        return this.getStatus(userId).accounts[accountId];
      }
      const isActive = prevCache.positions.length > 0 || prevCache.openOrders.length > 0;
      const minIntervalMs = isActive
        ? this.pollIntervalMs
        : Math.max(this.pollIntervalMs, this.idlePollIntervalMs);
      if (
        prevCache.lastSyncError === null &&
        prevCache.lastSyncedAtMs > 0 &&
        preNowMs - prevCache.lastSyncedAtMs < minIntervalMs
      ) {
        return this.getStatus(userId).accounts[accountId];
      }
    }

    const task = (async (): Promise<PropGuardAccountSnapshot> => {
      const config = this.db.ensureExchangeAccountConfig(userId, accountId);
      const { creds, status } = this.credentialResolver(userId, accountId);
      const nowMs = this.nowMs();
      const { tradingDate, windowStartMs } = computeTradingDateAndCutoffMs(
        nowMs,
        config.dailyResetCutoffUtc
      );

      if (!status.connected) {
        return await this.applySnapshotEvaluation({
          userId,
          accountId,
          config,
          status,
          client: null,
          tradingDate,
          liveEquity: 0,
          wallet: null,
          positions: [],
          openOrders: [],
          realizedPnl: 0,
          unrealizedPnl: 0,
          nowMs,
          syncError: null,
        });
      }

      const client = this.clientFactory(creds);
      try {
        const [wallet, positions, openOrders] = await Promise.all([
          client.getWalletBalance(),
          client.getPositions(),
          client.getOpenOrders(),
        ]);

        const nextPosSig = buildPositionSignature(positions);
        const needsClosedPnl =
          Boolean(options?.force) ||
          !prevCache ||
          prevCache.tradingDate !== tradingDate ||
          prevCache.lastClosedPnlFetchedAtMs === 0 ||
          prevCache.positionSignature !== nextPosSig ||
          nowMs - prevCache.lastClosedPnlFetchedAtMs >= CLOSED_PNL_REFRESH_INTERVAL_MS;

        let realizedPnl = prevCache?.tradingDate === tradingDate ? prevCache.realizedPnl : 0;
        let closedPnlFetchedAtMs = prevCache?.lastClosedPnlFetchedAtMs ?? 0;
        if (needsClosedPnl) {
          const closedToday = await client
            .getClosedPnl(undefined, 100, windowStartMs)
            .catch(() => [] as BybitClosedPnlRecord[]);
          const filteredClosed = closedToday.filter(
            (c) => (c.updatedTime || c.createdTime || 0) >= windowStartMs
          );
          realizedPnl = roundMoney(filteredClosed.reduce((acc, c) => acc + (c.closedPnl || 0), 0));
          closedPnlFetchedAtMs = nowMs;
        }

        const unrealizedPnl = roundMoney(
          wallet.totalPerpUPL || positions.reduce((acc, p) => acc + (p.unrealisedPnl || 0), 0)
        );

        // Share live positions/openOrders with BybitOrderFillMonitor to eliminate duplicate polls
        if (this.onAccountSnapshot) {
          void Promise.resolve(
            this.onAccountSnapshot(userId, accountId, { positions, openOrders })
          ).catch(() => {});
        }

        return await this.applySnapshotEvaluation({
          userId,
          accountId,
          config,
          status,
          client,
          tradingDate,
          liveEquity: wallet.totalEquity,
          wallet,
          positions,
          openOrders,
          realizedPnl,
          unrealizedPnl,
          nowMs,
          closedPnlFetchedAtMs,
          syncError: null,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Bybit sync failed';
        return await this.applySnapshotEvaluation({
          userId,
          accountId,
          config,
          status,
          client: null,
          tradingDate,
          liveEquity: 0,
          wallet: null,
          positions: [],
          openOrders: [],
          realizedPnl: 0,
          unrealizedPnl: 0,
          nowMs,
          syncError: msg,
        });
      }
    })();

    this.syncInFlight.set(key, task);
    try {
      return await task;
    } finally {
      this.syncInFlight.delete(key);
    }
  }

  public async syncAllUserAccounts(
    userId: string,
    options?: { force?: boolean; respectCadence?: boolean }
  ): Promise<PropGuardStatusResponse> {
    const [b1, b2] = await Promise.all([
      this.syncAccount(userId, 'bybit_1', options),
      this.syncAccount(userId, 'bybit_2', options),
    ]);

    // Reconcile stale symbol_execution_locks ONLY when both accounts synced cleanly
    // (or are disconnected) so a transient API error never drops an active mutex!
    const bothHealthy = !b1.lastSyncError && !b2.lastSyncError;
    if (bothHealthy) {
      const liveSymbols = new Set<string>([
        ...b1.metrics.activeSymbols,
        ...b2.metrics.activeSymbols,
      ]);
      const locks = this.db.listSymbolExecutionLocks(userId);
      const nowMs = this.nowMs();
      for (const lock of locks) {
        const lockAgeMs = nowMs - (Date.parse(lock.lockedAt) || 0);
        if (!liveSymbols.has(lock.symbol) && lockAgeMs > LOCK_RELEASE_GRACE_MS) {
          const released = this.db.releaseSymbolExecutionLock(userId, lock.symbol);
          if (released) {
            this.db.recordExecutionAuditLog({
              userId,
              accountId: lock.ownerAccountId,
              symbol: lock.symbol,
              smcEventId: lock.smcEventId,
              action: 'LOCK_RELEASED',
              reason: `Released ${lock.symbol} mutex — no open position or pending entry on bybit_1/bybit_2.`,
            });
          }
        }
      }
    }

    return this.getStatus(userId);
  }

  public getStatus(userId: string): PropGuardStatusResponse {
    const configs = this.db.getExchangeAccountConfigs(userId);
    const allLocks = this.db.listSymbolExecutionLocks(userId);
    const nowMs = this.nowMs();

    const buildSnapshot = (slot: BybitAccountSlot): PropGuardAccountSnapshot => {
      const cfg = configs[slot];
      const { status } = this.credentialResolver(userId, slot);
      const { tradingDate } = computeTradingDateAndCutoffMs(nowMs, cfg.dailyResetCutoffUtc);
      const daily = this.db.getAccountDailyState(userId, slot, tradingDate) ?? {
        accountId: slot,
        tradingDate,
        startOfDayEquity: cfg.startingBalanceUsdt,
        currentEquity: cfg.startingBalanceUsdt,
        realizedPnl: 0,
        unrealizedPnl: 0,
        dailyDdUsedUsdt: 0,
        isDailyLocked: false,
        isOverallLocked: false,
        isTargetReached: false,
        softWarningSentAt: null,
        targetAlertSentAt: null,
        lockAlertSentAt: null,
        lockedAt: null,
        updatedAt: new Date(nowMs).toISOString(),
      };
      const cache = this.liveCache.get(this.cacheKey(userId, slot));
      const { metrics } = evaluateAccountGuardMetrics({
        config: cfg,
        startOfDayEquity: daily.startOfDayEquity,
        currentEquity: daily.currentEquity,
        realizedPnl: daily.realizedPnl,
        unrealizedPnl: daily.unrealizedPnl,
        positions: cache?.positions ?? [],
        openOrders: cache?.openOrders ?? [],
        nowMs,
      });

      return {
        accountId: slot,
        connected: status.connected,
        environment: status.connected ? (status.environment ?? null) : null,
        apiKeyMask: status.connected ? status.apiKeyMask : null,
        accountName: status.accountName ?? cfg.label,
        config: cfg,
        dailyState: {
          accountId: daily.accountId,
          tradingDate: daily.tradingDate,
          startOfDayEquity: daily.startOfDayEquity,
          currentEquity: daily.currentEquity,
          realizedPnl: daily.realizedPnl,
          unrealizedPnl: daily.unrealizedPnl,
          dailyDdUsedUsdt: daily.dailyDdUsedUsdt,
          isDailyLocked: daily.isDailyLocked,
          isOverallLocked: daily.isOverallLocked,
          isTargetReached: daily.isTargetReached,
          softWarningSentAt: daily.softWarningSentAt,
          lockedAt: daily.lockedAt,
          updatedAt: daily.updatedAt,
        },
        metrics,
        activeLocks: allLocks.filter((l) => l.ownerAccountId === slot),
        lastSyncError: cache?.lastSyncError ?? null,
        lastSyncedAt: cache?.lastSyncedAt ?? null,
      };
    };

    const bybit1 = buildSnapshot('bybit_1');
    const bybit2 = buildSnapshot('bybit_2');

    return {
      paperExcluded: true,
      routingMode: configs.bybit_1.routingMode,
      primaryAccountId: configs.bybit_1.primaryAccountId,
      lastRotatedAccountId: this.db.getPropGuardRotationAccount(userId),
      accounts: {
        bybit_1: bybit1,
        bybit_2: bybit2,
      },
      symbolLocks: allLocks,
      auditLogs: this.db.listExecutionAuditLogs(userId, 80),
      serverTimeIso: new Date(nowMs).toISOString(),
    };
  }

  /**
   * Checks live open positions AND pending entry orders on BOTH bybit_1 and bybit_2
   * and atomically acquires the SQLite symbol_execution_locks mutex.
   */
  public async acquirePreTradeGuardAndLock(params: {
    userId: string;
    accountId: BybitAccountSlot;
    symbol: string;
    side: 'Buy' | 'Sell';
    smcEventId?: string | null;
    enforceReversalCooldown?: boolean;
    reversalCooldownMs?: number;
  }): Promise<{
    allowed: boolean;
    lockAcquired: boolean;
    reason?: string;
    auditAction?: PropGuardAuditAction;
    equity?: number;
    config?: ExchangeAccountGuardConfig;
  }> {
    const { userId, accountId, side, smcEventId } = params;
    const enforceReversalCooldown = Boolean(params.enforceReversalCooldown);
    const reversalCooldownMs =
      typeof params.reversalCooldownMs === 'number' && params.reversalCooldownMs > 0
        ? params.reversalCooldownMs
        : BYBIT_REVERSAL_COOLDOWN_MS;
    const symbol = params.symbol.trim().toUpperCase();
    const config = this.db.ensureExchangeAccountConfig(userId, accountId);
    const nowMs = this.nowMs();
    const { tradingDate } = computeTradingDateAndCutoffMs(nowMs, config.dailyResetCutoffUtc);
    const daily = this.db.getAccountDailyState(userId, accountId, tradingDate) ?? {
      accountId,
      tradingDate,
      startOfDayEquity: config.startingBalanceUsdt,
      currentEquity: config.startingBalanceUsdt,
      realizedPnl: 0,
      unrealizedPnl: 0,
      dailyDdUsedUsdt: 0,
      isDailyLocked: false,
      isOverallLocked: false,
      isTargetReached: false,
      softWarningSentAt: null,
      targetAlertSentAt: null,
      lockAlertSentAt: null,
      lockedAt: null,
      updatedAt: new Date(nowMs).toISOString(),
    };

    if (!config.isEnabled) {
      const reason = `${config.label} is disabled in Prop Guard.`;
      this.db.recordExecutionAuditLog({
        userId,
        accountId,
        symbol,
        side,
        smcEventId,
        action: 'SKIPPED_ACCOUNT_DISABLED',
        reason,
      });
      return { allowed: false, lockAcquired: false, reason, auditAction: 'SKIPPED_ACCOUNT_DISABLED' };
    }

    if (daily.isTargetReached || config.lockReason === 'PROFIT_TARGET_REACHED') {
      const reason = `${config.label} paused — Profit Target reached.`;
      this.db.recordExecutionAuditLog({
        userId,
        accountId,
        symbol,
        side,
        smcEventId,
        action: 'SKIPPED_TARGET_REACHED',
        reason,
      });
      return { allowed: false, lockAcquired: false, reason, auditAction: 'SKIPPED_TARGET_REACHED' };
    }

    if (config.isLocked || daily.isDailyLocked || daily.isOverallLocked) {
      const reason = `${config.label} is locked (${config.lockReason ?? 'DRAWDOWN_LOCK'}).`;
      this.db.recordExecutionAuditLog({
        userId,
        accountId,
        symbol,
        side,
        smcEventId,
        action: 'SKIPPED_ACCOUNT_LOCKED',
        reason,
      });
      return { allowed: false, lockAcquired: false, reason, auditAction: 'SKIPPED_ACCOUNT_LOCKED' };
    }

    const { status } = this.credentialResolver(userId, accountId);
    if (!status.connected) {
      const reason = `${config.label} is not connected to Bybit API.`;
      this.db.recordExecutionAuditLog({
        userId,
        accountId,
        symbol,
        side,
        smcEventId,
        action: 'SKIPPED_ACCOUNT_OFFLINE',
        reason,
      });
      return { allowed: false, lockAcquired: false, reason, auditAction: 'SKIPPED_ACCOUNT_OFFLINE' };
    }

    // Check live open positions & pending entry orders across BOTH bybit_1 and bybit_2
    // (plus recent closed opposite-side positions when enforceReversalCooldown is enabled)
    let equityForSizing = daily.currentEquity > 0 ? daily.currentEquity : config.startingBalanceUsdt;
    const closedPnlBySlot: Partial<Record<BybitAccountSlot, BybitClosedPnlRecord[]>> = {};
    for (const slot of BYBIT_SLOTS) {
      const resolved = this.credentialResolver(userId, slot);
      if (!resolved.status.connected) continue;
      const client = this.clientFactory(resolved.creds);
      const [positions, openOrders, wallet, closedPnl] = await Promise.all([
        client.getPositions(symbol),
        client.getOpenOrders(symbol),
        slot === accountId ? client.getWalletBalance().catch(() => null) : Promise.resolve(null),
        enforceReversalCooldown
          ? client
              .getClosedPnl(symbol, 10, nowMs - reversalCooldownMs)
              .catch(() => [] as BybitClosedPnlRecord[])
          : Promise.resolve([] as BybitClosedPnlRecord[]),
      ]);
      if (enforceReversalCooldown) {
        closedPnlBySlot[slot] = closedPnl;
      }
      if (slot === accountId && wallet && wallet.totalEquity > 0) {
        equityForSizing = wallet.totalEquity;
      }

      const hasOpenPos = positions.some(
        (p) => p.symbol.toUpperCase() === symbol && p.size > 0
      );
      const hasPendingEntry = openOrders.some(
        (o) => o.symbol.toUpperCase() === symbol && isWorkingEntryOrder(o)
      );

      if (hasOpenPos || hasPendingEntry) {
        const conflictReason = `${symbol} blocked: ${slot} already has ${
          hasOpenPos ? 'an open position' : 'a working entry order'
        } on ${symbol}.`;
        this.db.recordExecutionAuditLog({
          userId,
          accountId,
          symbol,
          side,
          smcEventId,
          action: 'SKIPPED_CROSS_ACCOUNT_TICKER_CONFLICT',
          reason: conflictReason,
          details: { conflictingAccount: slot, hasOpenPos, hasPendingEntry },
        });
        return {
          allowed: false,
          lockAcquired: false,
          reason: conflictReason,
          auditAction: 'SKIPPED_CROSS_ACCOUNT_TICKER_CONFLICT',
        };
      }
    }

    // 15-minute anti-reversal cooldown across both Bybit accounts for auto-trades
    if (enforceReversalCooldown) {
      const reversalHit = findRecentOppositeClosedPosition({
        closedPnlBySlot,
        symbol,
        nextSide: side,
        nowMs,
        cooldownMs: reversalCooldownMs,
      });
      if (reversalHit) {
        const reason = formatReversalCooldownReason({
          symbol,
          nextSide: side,
          hit: reversalHit,
          cooldownMs: reversalCooldownMs,
        });
        this.db.recordExecutionAuditLog({
          userId,
          accountId,
          symbol,
          side,
          smcEventId,
          action: 'SKIPPED_REVERSAL_COOLDOWN',
          reason,
          details: {
            sourceSlot: reversalHit.sourceSlot,
            closedSide: reversalHit.closedSide,
            closedAtMs: reversalHit.closedAtMs,
            elapsedMs: reversalHit.elapsedMs,
            remainingMs: reversalHit.remainingMs,
            cooldownMs: reversalCooldownMs,
          },
        });
        return {
          allowed: false,
          lockAcquired: false,
          reason,
          auditAction: 'SKIPPED_REVERSAL_COOLDOWN',
        };
      }
    }

    // Atomic SQLite mutex claim (symbol PRIMARY KEY)
    const lockRes = this.db.tryAcquireSymbolExecutionLock({
      userId,
      symbol,
      ownerAccountId: accountId,
      smcEventId: smcEventId ?? null,
    });
    if (!lockRes.acquired) {
      const owner = lockRes.existingLock?.ownerAccountId ?? 'another account';
      const conflictReason = `${symbol} blocked by atomic mutex: owned by ${owner}.`;
      this.db.recordExecutionAuditLog({
        userId,
        accountId,
        symbol,
        side,
        smcEventId,
        action: 'SKIPPED_CROSS_ACCOUNT_TICKER_CONFLICT',
        reason: conflictReason,
        details: { existingLock: lockRes.existingLock },
      });
      return {
        allowed: false,
        lockAcquired: false,
        reason: conflictReason,
        auditAction: 'SKIPPED_CROSS_ACCOUNT_TICKER_CONFLICT',
      };
    }

    return {
      allowed: true,
      lockAcquired: true,
      equity: equityForSizing,
      config,
    };
  }

  public releaseLock(userId: string, symbol: string, ownerAccountId?: BybitAccountSlot): void {
    this.db.releaseSymbolExecutionLock(userId, symbol, ownerAccountId);
  }

  public async executeCopiedTrade(
    userId: string,
    req: PropGuardCopyTradeRequest
  ): Promise<PropGuardCopyTradeResponse> {
    const symbol = req.symbol.trim().toUpperCase();
    const smcEventId = (req.smcEventId || `smc-${Date.now()}-${randomUUID().slice(0, 8)}`).slice(0, 120);
    const configs = this.db.getExchangeAccountConfigs(userId);
    const routingMode = configs.bybit_1.routingMode;
    const primaryAccountId = configs.bybit_1.primaryAccountId;
    const lastRotated = this.db.getPropGuardRotationAccount(userId);
    const rawCandidateOrder = resolveRoutingOrder(routingMode, primaryAccountId, lastRotated);
    const allowedSet =
      Array.isArray(req.allowedAccountIds) && req.allowedAccountIds.length > 0
        ? new Set<BybitAccountSlot>(req.allowedAccountIds)
        : null;
    const candidateOrder = allowedSet
      ? rawCandidateOrder.filter((slot) => allowedSet.has(slot))
      : rawCandidateOrder;

    // Refresh equity & lock state before routing
    await this.syncAllUserAccounts(userId);

    const inst: BybitPerpInstrument | null = this.bybitRest
      ? await this.bybitRest
          .getLinearPerpInstruments()
          .then((list) => list.find((i) => i.symbol === symbol) ?? null)
          .catch(() => null)
      : null;
    const tickSize = inst?.tickSize ?? 0;
    const qtyStep = inst?.qtyStep ?? 0;
    const minOrderQty = inst?.minOrderQty ?? 0;

    const results: PropGuardCopyTradeAccountResult[] = [];
    const slDist = Math.abs(req.entryPrice - req.stopLoss);

    for (const slot of candidateOrder) {
      const cfg = this.db.ensureExchangeAccountConfig(userId, slot);
      const guardCheck = await this.acquirePreTradeGuardAndLock({
        userId,
        accountId: slot,
        symbol,
        side: req.side,
        smcEventId,
        enforceReversalCooldown: true,
        reversalCooldownMs: BYBIT_REVERSAL_COOLDOWN_MS,
      });

      if (!guardCheck.allowed) {
        results.push({
          accountId: slot,
          status: 'skipped',
          reason: guardCheck.reason ?? 'Blocked by Prop Guard',
          auditAction: guardCheck.auditAction,
        });
        // Under ROTATE_ALTERNATING, fall through to the other account only if this account
        // was disabled/locked/offline (NOT on a cross-account ticker conflict or 15m reversal block!)
        if (
          routingMode === 'ROTATE_ALTERNATING' &&
          (guardCheck.auditAction === 'SKIPPED_CROSS_ACCOUNT_TICKER_CONFLICT' ||
            guardCheck.auditAction === 'SKIPPED_REVERSAL_COOLDOWN')
        ) {
          break;
        }
        continue;
      }

      const equity = guardCheck.equity ?? cfg.startingBalanceUsdt;
      const slotRiskOverride = req.accountRiskOverrides?.[slot];
      let riskPctApplied: number;
      let targetRiskUsd: number;
      if (slotRiskOverride?.riskMode === 'risk_usd' && slotRiskOverride.riskValue > 0) {
        const maxRiskUsd = equity > 0 ? (equity * MAX_COPY_RISK_PCT) / 100 : 100_000;
        targetRiskUsd = Math.min(100_000, maxRiskUsd, Math.max(0.5, slotRiskOverride.riskValue));
        riskPctApplied =
          equity > 0
            ? Math.min(MAX_COPY_RISK_PCT, Number(((targetRiskUsd / equity) * 100).toFixed(2)))
            : 0;
      } else if (slotRiskOverride?.riskMode === 'risk_pct' && slotRiskOverride.riskValue > 0) {
        riskPctApplied = Math.max(0.05, Math.min(MAX_COPY_RISK_PCT, slotRiskOverride.riskValue));
        targetRiskUsd = (equity * riskPctApplied) / 100;
      } else {
        riskPctApplied = Math.max(
          0.05,
          Math.min(MAX_COPY_RISK_PCT, cfg.riskPctOverride ?? req.globalRiskPct)
        );
        targetRiskUsd = (equity * riskPctApplied) / 100;
      }

      if (!Number.isFinite(slDist) || slDist <= 0 || equity <= 0) {
        this.releaseLock(userId, symbol, slot);
        const reason = 'Invalid SL distance or zero account equity.';
        this.db.recordExecutionAuditLog({
          userId,
          accountId: slot,
          symbol,
          side: req.side,
          smcEventId,
          action: 'SKIPPED_INVALID_SETUP',
          reason,
        });
        results.push({
          accountId: slot,
          status: 'skipped',
          reason,
          auditAction: 'SKIPPED_INVALID_SETUP',
        });
        continue;
      }

      const rawQty = targetRiskUsd / slDist;
      const snappedQty = qtyStep > 0 ? snapQtyToStep(rawQty, qtyStep, minOrderQty) : Number(rawQty.toFixed(6));
      if (snappedQty <= 0) {
        this.releaseLock(userId, symbol, slot);
        const reason = `Calculated qty below minOrderQty (${minOrderQty || qtyStep}) for $${targetRiskUsd.toFixed(2)} risk.`;
        this.db.recordExecutionAuditLog({
          userId,
          accountId: slot,
          symbol,
          side: req.side,
          smcEventId,
          action: 'SKIPPED_INVALID_SETUP',
          reason,
        });
        results.push({
          accountId: slot,
          status: 'skipped',
          reason,
          auditAction: 'SKIPPED_INVALID_SETUP',
        });
        continue;
      }

      const snappedPrice =
        req.orderType === 'Limit' && tickSize > 0
          ? snapPriceToTick(req.entryPrice, tickSize)
          : req.orderType === 'Limit'
            ? req.entryPrice
            : undefined;
      const snappedSl = tickSize > 0 ? snapPriceToTick(req.stopLoss, tickSize) : req.stopLoss;
      const snappedTp =
        typeof req.takeProfit === 'number' && req.takeProfit > 0
          ? tickSize > 0
            ? snapPriceToTick(req.takeProfit, tickSize)
            : req.takeProfit
          : undefined;

      const { creds } = this.credentialResolver(userId, slot);
      const client = this.clientFactory(creds);
      const orderLinkId = `pg-${slot === 'bybit_1' ? 'b1' : 'b2'}-${Date.now()}`.slice(0, 36);

      try {
        let leverageApplied: number | undefined;
        if (
          typeof slotRiskOverride?.leverage === 'number' &&
          Number.isFinite(slotRiskOverride.leverage) &&
          slotRiskOverride.leverage > 0
        ) {
          const maxLev =
            inst?.maxLeverage && Number.isFinite(inst.maxLeverage) && inst.maxLeverage >= 1
              ? Math.floor(inst.maxLeverage)
              : 100;
          const targetLev = Math.max(1, Math.min(maxLev, Math.round(slotRiskOverride.leverage)));
          if (typeof client.setLeverage === 'function') {
            await client.setLeverage(symbol, targetLev);
            leverageApplied = targetLev;
          }
        }

        const placed = await client.placeOrder({
          symbol,
          side: req.side,
          orderType: req.orderType,
          qty: snappedQty,
          price: snappedPrice,
          stopLoss: snappedSl,
          takeProfit: snappedTp,
          orderLinkId,
          accountSlot: slot,
        });

        // Attach trailing stop with short retry if requested
        if (typeof req.trailingStopDist === 'number' && req.trailingStopDist > 0) {
          const trailDist = req.trailingStopDist;
          const activePrice =
            typeof req.trailingActivationPrice === 'number' && req.trailingActivationPrice > 0
              ? tickSize > 0
                ? snapPriceToTick(req.trailingActivationPrice, tickSize)
                : req.trailingActivationPrice
              : undefined;
          setTimeout(() => {
            void client
              .setTradingStop({ symbol, trailingStop: trailDist, activePrice })
              .catch(() => {
                setTimeout(() => {
                  void client
                    .setTradingStop({ symbol, trailingStop: trailDist, activePrice })
                    .catch(() => {});
                }, 2_500).unref?.();
              });
          }, 1_200).unref?.();
        }

        const riskUsd = roundMoney(snappedQty * slDist);
        this.db.setPropGuardRotationAccount(userId, slot);
        this.db.recordExecutionAuditLog({
          userId,
          accountId: slot,
          symbol,
          side: req.side,
          smcEventId,
          action: 'ORDER_SUBMITTED',
          reason: `Routed (${routingMode}) ${req.side} ${snappedQty} ${symbol} on ${slot} (${riskPctApplied}% risk = $${riskUsd.toFixed(2)}).`,
          details: {
            orderId: placed.orderId,
            orderLinkId: placed.orderLinkId,
            entryPrice: req.entryPrice,
            stopLoss: snappedSl,
            takeProfit: snappedTp ?? null,
            riskPctApplied,
            riskUsd,
            ...(leverageApplied !== undefined ? { leverageApplied } : {}),
            equityUsed: roundMoney(equity),
            timeframe: req.timeframe ?? null,
            ruleName: req.ruleName ?? null,
          },
        });

        results.push({
          accountId: slot,
          status: 'filled',
          orderId: placed.orderId,
          orderLinkId: placed.orderLinkId,
          qty: snappedQty,
          riskPctApplied,
          riskUsd,
          equityUsed: roundMoney(equity),
          reason: `Executed on ${cfg.label} (${riskPctApplied}% risk = $${riskUsd.toFixed(2)})`,
          auditAction: 'ORDER_SUBMITTED',
        });

        // Under ROTATE_ALTERNATING, assign the ticker to ONE account and stop.
        if (routingMode === 'ROTATE_ALTERNATING') {
          break;
        }
      } catch (err) {
        this.releaseLock(userId, symbol, slot);
        const msg = err instanceof Error ? err.message : 'Bybit order submission failed';
        this.db.recordExecutionAuditLog({
          userId,
          accountId: slot,
          symbol,
          side: req.side,
          smcEventId,
          action: 'ORDER_FAILED',
          reason: msg,
        });
        results.push({
          accountId: slot,
          status: 'error',
          reason: msg,
          auditAction: 'ORDER_FAILED',
        });
      }
    }

    return {
      symbol,
      side: req.side,
      routingMode,
      smcEventId,
      results,
      symbolLocks: this.db.listSymbolExecutionLocks(userId),
    };
  }

  public manualUnlockAccount(params: {
    userId: string;
    accountId: BybitAccountSlot;
    reason: string;
  }): PropGuardStatusResponse {
    const { userId, accountId } = params;
    const cleanReason = params.reason.trim();
    if (cleanReason.length < 5) {
      throw new Error('Audit reason (at least 5 characters) is required to unlock an account.');
    }
    const cfg = this.db.ensureExchangeAccountConfig(userId, accountId);
    const { tradingDate } = computeTradingDateAndCutoffMs(this.nowMs(), cfg.dailyResetCutoffUtc);
    const previousReason = cfg.lockReason;
    this.db.setExchangeAccountLock(userId, accountId, false, null);
    this.db.clearDailyStateLocks(userId, accountId, tradingDate);
    this.db.recordExecutionAuditLog({
      userId,
      accountId,
      action: 'MANUAL_UNLOCK',
      reason: `Manual unlock (${previousReason ?? 'LOCKED'} cleared): ${cleanReason}`,
      details: { previousReason, tradingDate },
    });
    return this.getStatus(userId);
  }
}
