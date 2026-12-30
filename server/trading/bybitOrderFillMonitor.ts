import {
  normalizeBybitAccountSlot,
  type BybitAccountSlot,
  type BybitExecutionFill,
  type BybitKline,
  type BybitOpenOrder,
  type BybitPosition,
  type BybitTicker,
  type BybitTradeDashboard,
  type OrderFillNotificationInput,
} from '../../shared/types.ts';
import type { AppDatabase } from '../db/database.ts';
import {
  BybitPrivateClient,
  decryptVaultSecret,
  resolveBybitEnvironment,
  sanitizeApiCredential,
  type BybitPrivateCredentials,
} from '../bybit/privateClient.ts';
import { isBybitPositionTpSlOrder } from '../../src/lib/bybitPnl.ts';
import {
  buildPaperReconcileKlinePlan,
  combineReconcileCandles,
} from '../../src/lib/paperTrading.ts';

const POLL_TICK_MS = 5_000;
const ACTIVE_POLL_INTERVAL_MS = 5_000;
const IDLE_POLL_INTERVAL_MS = 60_000;
const IDLE_EXEC_SWEEP_MS = 60_000;
const PENDING_DISAPPEARED_GRACE_MS = 25_000;
const PLACED_ORDER_TTL_MS = 60 * 60_000;
const MAX_CONCURRENT_POLLS = 3;
const MAX_SEEN_EXEC_IDS = 500;
const TP_KLINE_CHECK_INTERVAL_MS = 30_000;
const AUTO_CANCEL_PREFIXES = ['pg-', 'auto-'] as const;

const TPSL_STOP_ORDER_TYPES = new Set([
  'takeprofit',
  'stoploss',
  'partialtakeprofit',
  'partialstoploss',
  'trailingstop',
  'tpslorder',
]);

const TPSL_CREATE_TYPES = new Set([
  'createbytakeprofit',
  'createbystoploss',
  'createbypartialtakeprofit',
  'createbypartialstoploss',
  'createbytrailingstop',
  'createbyclosing',
  'createbyadl_passthrough',
  'createbyliq_passthrough',
]);

export interface BybitAccountApiReader {
  getOpenOrders(symbol?: string): Promise<BybitOpenOrder[]>;
  getPositions(symbol?: string): Promise<BybitPosition[]>;
  getExecutions(symbol?: string): Promise<BybitExecutionFill[]>;
  cancelOrder?(symbol: string, orderId: string): Promise<{ orderId: string }>;
}

export interface BybitMarketReader {
  getTickers(symbols?: string[]): Promise<Array<Pick<BybitTicker, 'symbol' | 'lastPrice' | 'markPrice'>>>;
  getKlines(options: {
    symbol: string;
    interval: '1' | '15' | '60';
    limit?: number;
    start?: number;
    end?: number;
    bypassCache?: boolean;
  }): Promise<{ klines: BybitKline[] }>;
}

export interface AutoLimitCancelledEvent {
  accountSlot: BybitAccountSlot;
  accountName: string;
  orderId: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  entryPrice: number;
  stopLoss: number | null;
  takeProfit: number;
  qty: number;
  triggerPrice: number;
  reason: string;
}

export interface BybitOrderFillMonitorOptions {
  onOrderFilled?: (userId: string, payload: OrderFillNotificationInput) => void | Promise<void>;
  onOrderCancelled?: (userId: string, payload: AutoLimitCancelledEvent) => void | Promise<void>;
  bybitRest?: BybitMarketReader;
  clientFactory?: (creds: BybitPrivateCredentials) => BybitAccountApiReader;
  pollTickMs?: number;
}

interface PlacedOrderHint {
  orderId: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  orderType: 'Limit' | 'Stop';
  price: number;
  qty: number;
  placedAtMs: number;
}

interface PendingDisappearedOrder {
  order: BybitOpenOrder;
  disappearedAtMs: number;
  checks: number;
}

interface TrackedBybitAccountState {
  initialized: boolean;
  openOrders: Map<string, BybitOpenOrder>;
  pendingDisappeared: Map<string, PendingDisappearedOrder>;
  placedOrders: Map<string, PlacedOrderHint>;
  baselineExecTimeMs: number;
  seenExecOrderIds: Set<string>;
  autoCancelledOrderIds: Set<string>;
  lastTpKlineCheckAtBySymbol: Map<string, number>;
  positions: BybitPosition[];
  lastPolledAtMs: number;
  lastExecSweepAtMs: number;
  consecutiveErrors: number;
  backoffUntilMs: number;
}

/**
 * Identifies resting, completely untriggered auto-trade Limit entry orders that carry a Take Profit target.
 */
export function isAutoTradeBybitLimitOrder(order: BybitOpenOrder): boolean {
  if (!order || order.orderType !== 'Limit') return false;
  if (order.reduceOnly || order.closeOnTrigger) return false;
  if (order.orderStatus !== 'New') return false;
  if (order.qty > 0 && order.leavesQty > 0 && order.leavesQty < order.qty - 1e-9) {
    return false;
  }
  if (
    typeof order.takeProfit !== 'number' ||
    !Number.isFinite(order.takeProfit) ||
    order.takeProfit <= 0
  ) {
    return false;
  }
  if (typeof order.price !== 'number' || !Number.isFinite(order.price) || order.price <= 0) {
    return false;
  }
  const linkId = (order.orderLinkId ?? '').trim().toLowerCase();
  return AUTO_CANCEL_PREFIXES.some((prefix) => linkId.startsWith(prefix));
}

/**
 * Checks whether an untriggered Limit order's TP target was hit before filling via either:
 * 1) Live ticker mark/last price, OR
 * 2) A 1m kline starting at/after `order.createdTime` that hit TP WITHOUT touching entry price.
 */
export function didUntriggeredLimitHitTp(
  order: Pick<BybitOpenOrder, 'side' | 'price' | 'takeProfit' | 'createdTime'>,
  params: {
    tickerPrices?: readonly number[];
    klines?: readonly Pick<BybitKline, 'startTimeMs' | 'high' | 'low'>[];
  }
): { hit: boolean; triggerPrice: number; via: 'ticker' | 'kline' } | null {
  const tp = order.takeProfit;
  if (typeof tp !== 'number' || !Number.isFinite(tp) || tp <= 0) return null;

  if (params.tickerPrices) {
    for (const px of params.tickerPrices) {
      if (!Number.isFinite(px) || px <= 0) continue;
      if (order.side === 'Buy' ? px >= tp : px <= tp) {
        return { hit: true, triggerPrice: px, via: 'ticker' };
      }
    }
  }

  if (params.klines) {
    const createdMs = Number.isFinite(order.createdTime) && order.createdTime > 0 ? order.createdTime : 0;
    for (const k of params.klines) {
      if (!k || !Number.isFinite(k.startTimeMs) || k.startTimeMs < createdMs) continue;
      if (!Number.isFinite(k.high) || !Number.isFinite(k.low)) continue;
      const touchedEntry =
        order.side === 'Buy' ? k.low <= order.price : k.high >= order.price;
      if (touchedEntry) continue;
      const touchedTp = order.side === 'Buy' ? k.high >= tp : k.low <= tp;
      if (touchedTp) {
        return {
          hit: true,
          triggerPrice: order.side === 'Buy' ? k.high : k.low,
          via: 'kline',
        };
      }
    }
  }

  return null;
}

interface AggregatedExecution {
  orderId: string;
  symbol: string;
  side: 'Buy' | 'Sell';
  totalQty: number;
  avgExecPrice: number;
  latestExecTime: number;
  orderType?: 'Market' | 'Limit';
  stopOrderType?: string;
  createType?: string;
  closedSize: number;
}

export function isBybitTpSlExecution(exec: {
  stopOrderType?: string;
  createType?: string;
}): boolean {
  const stopType = (exec.stopOrderType ?? '').trim().toLowerCase();
  if (stopType) {
    if (
      TPSL_STOP_ORDER_TYPES.has(stopType) ||
      stopType.includes('takeprofit') ||
      stopType.includes('stoploss') ||
      stopType.includes('tpsl') ||
      stopType.includes('trailing')
    ) {
      return true;
    }
  }
  const createType = (exec.createType ?? '').trim().toLowerCase();
  if (createType && TPSL_CREATE_TYPES.has(createType)) {
    return true;
  }
  return false;
}

export function classifyBybitExecutionOrderType(
  exec: {
    orderType?: 'Market' | 'Limit';
    stopOrderType?: string;
    createType?: string;
  },
  hint?: { orderType: 'Limit' | 'Stop' }
): 'Limit' | 'Stop' | null {
  if (isBybitTpSlExecution(exec)) return null;
  if (hint?.orderType === 'Stop' || hint?.orderType === 'Limit') {
    return hint.orderType;
  }
  const stopType = (exec.stopOrderType ?? '').trim().toLowerCase();
  const createType = (exec.createType ?? '').trim().toLowerCase();
  if (
    stopType === 'stop' ||
    stopType === 'stoporder' ||
    createType === 'createbystoporder'
  ) {
    return 'Stop';
  }
  if (exec.orderType === 'Limit') {
    return 'Limit';
  }
  return null;
}

function aggregateExecutionsByOrderId(
  executions: readonly BybitExecutionFill[]
): Map<string, AggregatedExecution> {
  const buckets = new Map<
    string,
    {
      orderId: string;
      symbol: string;
      side: 'Buy' | 'Sell';
      totalQty: number;
      weightedValue: number;
      latestExecTime: number;
      orderType?: 'Market' | 'Limit';
      stopOrderType?: string;
      createType?: string;
      closedSize: number;
    }
  >();

  for (const fill of executions) {
    if (!fill.orderId || !fill.symbol || fill.execQty <= 0 || fill.execPrice <= 0) continue;
    const existing = buckets.get(fill.orderId);
    if (!existing) {
      buckets.set(fill.orderId, {
        orderId: fill.orderId,
        symbol: fill.symbol,
        side: fill.side,
        totalQty: fill.execQty,
        weightedValue: fill.execQty * fill.execPrice,
        latestExecTime: fill.execTime,
        orderType: fill.orderType,
        stopOrderType: fill.stopOrderType,
        createType: fill.createType,
        closedSize: fill.closedSize,
      });
    } else {
      existing.totalQty += fill.execQty;
      existing.weightedValue += fill.execQty * fill.execPrice;
      if (fill.execTime > existing.latestExecTime) {
        existing.latestExecTime = fill.execTime;
      }
      if (!existing.stopOrderType && fill.stopOrderType) {
        existing.stopOrderType = fill.stopOrderType;
      }
      if (!existing.createType && fill.createType) {
        existing.createType = fill.createType;
      }
      if (!existing.orderType && fill.orderType) {
        existing.orderType = fill.orderType;
      }
      existing.closedSize += fill.closedSize;
    }
  }

  const out = new Map<string, AggregatedExecution>();
  for (const [orderId, b] of buckets.entries()) {
    out.set(orderId, {
      orderId,
      symbol: b.symbol,
      side: b.side,
      totalQty: b.totalQty,
      avgExecPrice: b.totalQty > 0 ? b.weightedValue / b.totalQty : 0,
      latestExecTime: b.latestExecTime,
      orderType: b.orderType,
      stopOrderType: b.stopOrderType,
      createType: b.createType,
      closedSize: b.closedSize,
    });
  }
  return out;
}

/**
 * 24/7 Bybit Limit & Stop Order-Fill Monitor (`bybit_1` / `bybit_2`).
 *
 * Detects filled Limit and Stop orders across both connected Bybit accounts:
 * - Seeds baseline open orders & recent executions on first sight (no historical spam)
 * - Polls connected accounts periodically in the background (so Android FCM & Web Push work 24/7)
 * - Also evaluates foreground `/api/trade/dashboard` snapshots immediately with zero duplicate alerts
 * - Confirms disappeared orders against `/v5/execution/list` so cancelled orders never notify
 */
export class BybitOrderFillMonitor {
  private readonly db: AppDatabase;
  private readonly bybitRest?: BybitMarketReader;
  private readonly clientFactory: (creds: BybitPrivateCredentials) => BybitAccountApiReader;
  private readonly pollTickMs: number;
  private onOrderFilled?: (userId: string, payload: OrderFillNotificationInput) => void | Promise<void>;
  private onOrderCancelled?: (userId: string, payload: AutoLimitCancelledEvent) => void | Promise<void>;

  private readonly accounts = new Map<string, TrackedBybitAccountState>();
  private readonly inFlightKeys = new Set<string>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private sweepInFlight: Promise<void> | null = null;
  private started = false;

  constructor(db: AppDatabase, options?: BybitOrderFillMonitorOptions) {
    this.db = db;
    this.bybitRest = options?.bybitRest;
    this.onOrderFilled = options?.onOrderFilled;
    this.onOrderCancelled = options?.onOrderCancelled;
    this.clientFactory = options?.clientFactory ?? ((creds) => new BybitPrivateClient(creds));
    this.pollTickMs =
      typeof options?.pollTickMs === 'number' && options.pollTickMs >= 500
        ? options.pollTickMs
        : POLL_TICK_MS;
  }

  public setOrderFilledHandler(
    handler: (userId: string, payload: OrderFillNotificationInput) => void | Promise<void>
  ): void {
    this.onOrderFilled = handler;
  }

  public start(): void {
    if (this.started) return;
    this.started = true;
    void this.pollAllAccounts();
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => {
      void this.pollAllAccounts();
    }, this.pollTickMs);
    this.pollTimer.unref?.();
  }

  public stop(): void {
    this.started = false;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  public resetAccount(userId: string, rawSlot: BybitAccountSlot): void {
    const slot = normalizeBybitAccountSlot(rawSlot);
    this.accounts.delete(`${userId}:${slot}`);
  }

  public recordPlacedOrder(
    userId: string,
    rawSlot: BybitAccountSlot,
    hint: {
      orderId: string;
      symbol: string;
      side: 'Buy' | 'Sell';
      orderType: 'Limit' | 'Stop';
      price: number;
      qty: number;
    }
  ): void {
    if (!userId || !hint.orderId || (hint.orderType !== 'Limit' && hint.orderType !== 'Stop')) {
      return;
    }
    const slot = normalizeBybitAccountSlot(rawSlot);
    const state = this.getOrCreateState(`${userId}:${slot}`);
    state.placedOrders.set(hint.orderId, {
      ...hint,
      placedAtMs: Date.now(),
    });
  }

  public async checkAccountNow(userId: string, rawSlot: BybitAccountSlot): Promise<void> {
    const slot = normalizeBybitAccountSlot(rawSlot);
    const target = this.resolveAccountTarget(userId, slot);
    if (!target) return;
    await this.pollSingleTarget(target);
  }

  public async processDashboardSnapshot(
    userId: string,
    rawSlot: BybitAccountSlot,
    dashboard: Pick<BybitTradeDashboard, 'positions' | 'openOrders' | 'executions' | 'historySkipped'>
  ): Promise<void> {
    const slot = normalizeBybitAccountSlot(rawSlot);
    const key = `${userId}:${slot}`;
    const state = this.getOrCreateState(key);
    const nowMs = Date.now();
    state.lastPolledAtMs = nowMs;
    const executions =
      !dashboard.historySkipped && Array.isArray(dashboard.executions)
        ? dashboard.executions
        : null;
    if (executions !== null) {
      state.lastExecSweepAtMs = nowMs;
    }
    await this.evaluateSnapshot({
      userId,
      slot,
      state,
      openOrders: dashboard.openOrders ?? [],
      positions: dashboard.positions ?? [],
      executions,
      client: null,
    });
  }

  /**
   * Consumes a live positions/openOrders snapshot already fetched by PropFirmGuardService
   * so order-fill detection stays responsive without issuing duplicate Bybit REST polls.
   * Only fetches /v5/execution/list when orders disappear, are newly placed, or not yet seeded.
   */
  public async processExternalSnapshot(
    userId: string,
    rawSlot: BybitAccountSlot,
    snapshot: { positions: readonly BybitPosition[]; openOrders: readonly BybitOpenOrder[] }
  ): Promise<void> {
    const slot = normalizeBybitAccountSlot(rawSlot);
    const key = `${userId}:${slot}`;
    if (this.inFlightKeys.has(key)) return;
    this.inFlightKeys.add(key);

    const state = this.getOrCreateState(key);
    const nowMs = Date.now();
    state.lastPolledAtMs = nowMs;

    try {
      const openOrders = snapshot.openOrders ?? [];
      const positions = snapshot.positions ?? [];
      const currentOpenIds = new Set(openOrders.map((o) => o.orderId));
      let hasDisappeared = state.pendingDisappeared.size > 0;
      if (!hasDisappeared && state.initialized) {
        for (const prevOrdId of state.openOrders.keys()) {
          if (!currentOpenIds.has(prevOrdId)) {
            hasDisappeared = true;
            break;
          }
        }
      }

      const hasActiveOrdersOrPos =
        openOrders.length > 0 ||
        state.openOrders.size > 0 ||
        positions.some((p) => p.size > 0);

      const needsExecFetch =
        !state.initialized ||
        hasDisappeared ||
        state.placedOrders.size > 0 ||
        (hasActiveOrdersOrPos && nowMs - state.lastExecSweepAtMs >= IDLE_EXEC_SWEEP_MS);

      let client: BybitAccountApiReader | null = null;
      let executions: BybitExecutionFill[] | null = null;
      if (needsExecFetch) {
        const target = this.resolveAccountTarget(userId, slot);
        if (target) {
          client = this.clientFactory(target.creds);
          executions = await client.getExecutions().catch(() => []);
          state.lastExecSweepAtMs = nowMs;
        }
      }

      await this.evaluateSnapshot({
        userId,
        slot,
        state,
        openOrders,
        positions,
        executions,
        client,
      });

      state.consecutiveErrors = 0;
      state.backoffUntilMs = 0;
    } catch {
      // Do not disturb existing monitor state on shared snapshot evaluation failure
    } finally {
      this.inFlightKeys.delete(key);
    }
  }

  public async pollAllAccounts(): Promise<void> {
    if (this.sweepInFlight) return this.sweepInFlight;
    const targets = this.collectPollTargets();
    if (targets.length === 0) return;

    const nowMs = Date.now();
    const dueTargets = targets.filter((t) => {
      const state = this.accounts.get(`${t.userId}:${t.slot}`);
      if (!state) return true;
      if (nowMs < state.backoffUntilMs) return false;
      const isActive =
        state.openOrders.size > 0 ||
        state.pendingDisappeared.size > 0 ||
        state.placedOrders.size > 0 ||
        state.positions.some((p) => p.size > 0);
      const interval = isActive ? ACTIVE_POLL_INTERVAL_MS : IDLE_POLL_INTERVAL_MS;
      return nowMs - state.lastPolledAtMs >= interval;
    });

    if (dueTargets.length === 0) return;

    const run = (async () => {
      let cursor = 0;
      const workerCount = Math.min(MAX_CONCURRENT_POLLS, dueTargets.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < dueTargets.length) {
          const idx = cursor;
          cursor += 1;
          await this.pollSingleTarget(dueTargets[idx]);
        }
      });
      await Promise.all(workers);
    })();

    this.sweepInFlight = run;
    try {
      await run;
    } finally {
      if (this.sweepInFlight === run) {
        this.sweepInFlight = null;
      }
    }
  }

  private collectPollTargets(): Array<{
    userId: string;
    slot: BybitAccountSlot;
    creds: BybitPrivateCredentials;
  }> {
    const targets: Array<{
      userId: string;
      slot: BybitAccountSlot;
      creds: BybitPrivateCredentials;
    }> = [];
    const seen = new Set<string>();

    const dbRows = this.db.listConnectedTradeCredentials();
    for (const row of dbRows) {
      try {
        const apiKey = decryptVaultSecret(row.apiKeyEnc);
        const apiSecret = decryptVaultSecret(row.apiSecretEnc);
        if (!apiKey || !apiSecret) continue;
        const key = `${row.userId}:${row.accountSlot}`;
        seen.add(key);
        targets.push({
          userId: row.userId,
          slot: row.accountSlot,
          creds: {
            apiKey,
            apiSecret,
            testnet: row.testnet,
            environment: row.environment,
          },
        });
      } catch {
        // Skip rows that cannot be decrypted with current key
      }
    }

    // Also poll env-configured accounts if assigned to the primary user and not overridden in DB
    const firstUserId = this.db.getFirstUserId();
    if (firstUserId) {
      for (const slot of ['bybit_1', 'bybit_2'] as const) {
        const key = `${firstUserId}:${slot}`;
        if (seen.has(key)) continue;
        const target = this.resolveEnvTarget(firstUserId, slot);
        if (target) {
          seen.add(key);
          targets.push(target);
        }
      }
    }

    return targets;
  }

  private resolveAccountTarget(
    userId: string,
    slot: BybitAccountSlot
  ): {
    userId: string;
    slot: BybitAccountSlot;
    creds: BybitPrivateCredentials;
  } | null {
    const stored = this.db.getTradeCredentials(userId, slot);
    if (stored) {
      try {
        const apiKey = decryptVaultSecret(stored.apiKeyEnc);
        const apiSecret = decryptVaultSecret(stored.apiSecretEnc);
        if (apiKey && apiSecret) {
          return {
            userId,
            slot,
            creds: {
              apiKey,
              apiSecret,
              testnet: stored.testnet,
              environment: stored.environment,
            },
          };
        }
      } catch {
        // Fall through to env fallback
      }
    }
    return this.resolveEnvTarget(userId, slot);
  }

  private resolveEnvTarget(
    userId: string,
    slot: BybitAccountSlot
  ): {
    userId: string;
    slot: BybitAccountSlot;
    creds: BybitPrivateCredentials;
  } | null {
    const rawKey = slot === 'bybit_2' ? process.env.BYBIT_API_KEY_2 : process.env.BYBIT_API_KEY;
    const rawSec = slot === 'bybit_2' ? process.env.BYBIT_API_SECRET_2 : process.env.BYBIT_API_SECRET;
    const rawEnv = slot === 'bybit_2' ? process.env.BYBIT_ENVIRONMENT_2 : process.env.BYBIT_ENVIRONMENT;
    const rawTestnet = slot === 'bybit_2' ? process.env.BYBIT_TESTNET_2 : process.env.BYBIT_TESTNET;
    const apiKey = rawKey ? sanitizeApiCredential(rawKey) : '';
    const apiSecret = rawSec ? sanitizeApiCredential(rawSec) : '';
    if (!apiKey || !apiSecret) return null;
    const environment = resolveBybitEnvironment(rawEnv, rawTestnet === 'true');
    return {
      userId,
      slot,
      creds: {
        apiKey,
        apiSecret,
        testnet: environment === 'testnet',
        environment,
      },
    };
  }

  private getOrCreateState(key: string): TrackedBybitAccountState {
    let state = this.accounts.get(key);
    if (!state) {
      state = {
        initialized: false,
        openOrders: new Map(),
        pendingDisappeared: new Map(),
        placedOrders: new Map(),
        baselineExecTimeMs: Date.now(),
        seenExecOrderIds: new Set(),
        autoCancelledOrderIds: new Set(),
        lastTpKlineCheckAtBySymbol: new Map(),
        positions: [],
        lastPolledAtMs: 0,
        lastExecSweepAtMs: 0,
        consecutiveErrors: 0,
        backoffUntilMs: 0,
      };
      this.accounts.set(key, state);
    }
    return state;
  }

  private async pollSingleTarget(target: {
    userId: string;
    slot: BybitAccountSlot;
    creds: BybitPrivateCredentials;
  }): Promise<void> {
    const key = `${target.userId}:${target.slot}`;
    if (this.inFlightKeys.has(key)) return;
    this.inFlightKeys.add(key);

    const state = this.getOrCreateState(key);
    const nowMs = Date.now();
    state.lastPolledAtMs = nowMs;

    try {
      const client = this.clientFactory(target.creds);
      const openOrders = await client.getOpenOrders();
      // Positions are only needed to filter out position-attached TP/SL orders when open orders exist
      const positions =
        openOrders.length > 0
          ? await client.getPositions().catch(() => state.positions)
          : state.positions;

      const currentOpenIds = new Set(openOrders.map((o) => o.orderId));
      let hasDisappeared = state.pendingDisappeared.size > 0;
      if (!hasDisappeared && state.initialized) {
        for (const prevOrdId of state.openOrders.keys()) {
          if (!currentOpenIds.has(prevOrdId)) {
            hasDisappeared = true;
            break;
          }
        }
      }

      const hasActiveOrdersOrPos =
        openOrders.length > 0 ||
        state.openOrders.size > 0 ||
        positions.some((p) => p.size > 0);

      const needsExecFetch =
        !state.initialized ||
        hasDisappeared ||
        state.placedOrders.size > 0 ||
        (hasActiveOrdersOrPos && nowMs - state.lastExecSweepAtMs >= IDLE_EXEC_SWEEP_MS);

      let executions: BybitExecutionFill[] | null = null;
      if (needsExecFetch) {
        executions = await client.getExecutions().catch(() => []);
        state.lastExecSweepAtMs = nowMs;
      }

      await this.evaluateSnapshot({
        userId: target.userId,
        slot: target.slot,
        state,
        openOrders,
        positions,
        executions,
        client,
      });

      state.consecutiveErrors = 0;
      state.backoffUntilMs = 0;
    } catch {
      state.consecutiveErrors += 1;
      const delayMs = Math.min(300_000, 30_000 * Math.pow(2, state.consecutiveErrors - 1));
      state.backoffUntilMs = Date.now() + delayMs;
    } finally {
      this.inFlightKeys.delete(key);
    }
  }

  private async evaluateSnapshot(params: {
    userId: string;
    slot: BybitAccountSlot;
    state: TrackedBybitAccountState;
    openOrders: readonly BybitOpenOrder[];
    positions: readonly BybitPosition[];
    executions: readonly BybitExecutionFill[] | null;
    client: BybitAccountApiReader | null;
  }): Promise<void> {
    const { userId, slot, state, openOrders, positions, executions, client } = params;
    const nowMs = Date.now();
    state.positions = [...positions];

    // Prune expired placed-order hints
    for (const [ordId, hint] of state.placedOrders.entries()) {
      if (nowMs - hint.placedAtMs > PLACED_ORDER_TTL_MS) {
        state.placedOrders.delete(ordId);
      }
    }

    const filteredOpenOrders = openOrders.filter(
      (o) =>
        (o.orderType === 'Limit' || o.orderType === 'Stop') &&
        !isBybitPositionTpSlOrder(o, positions)
    );
    const cancelledByTpIds = await this.enforceAutoTradeLimitTpCancellation({
      userId,
      slot,
      state,
      openOrders: filteredOpenOrders,
      client,
      nowMs,
    });
    const remainingFiltered =
      cancelledByTpIds.size > 0
        ? filteredOpenOrders.filter((o) => !cancelledByTpIds.has(o.orderId))
        : filteredOpenOrders;
    const nextOpenMap = new Map<string, BybitOpenOrder>(
      remainingFiltered.map((o) => [o.orderId, o])
    );
    const allCurrentOpenIds = new Set(
      openOrders.filter((o) => !cancelledByTpIds.has(o.orderId)).map((o) => o.orderId)
    );

    // Initial baseline seed: store currently resting orders + seen execution order IDs without notifying
    if (!state.initialized) {
      state.openOrders = nextOpenMap;
      if (executions) {
        let maxExecTime = nowMs;
        for (const fill of executions) {
          if (fill.orderId) this.rememberSeenExecOrderId(state, fill.orderId);
          if (fill.execTime > maxExecTime) maxExecTime = fill.execTime;
        }
        state.baselineExecTimeMs = maxExecTime;
      } else {
        state.baselineExecTimeMs = nowMs;
      }
      state.initialized = true;
      return;
    }

    // Queue any previously tracked Limit/Stop order that just left openOrders
    for (const [prevId, prevOrd] of state.openOrders.entries()) {
      if (!allCurrentOpenIds.has(prevId) && !state.pendingDisappeared.has(prevId)) {
        state.pendingDisappeared.set(prevId, {
          order: prevOrd,
          disappearedAtMs: nowMs,
          checks: 0,
        });
      }
    }

    state.openOrders = nextOpenMap;

    if (!executions) return;

    const aggregated = aggregateExecutionsByOrderId(executions);
    const accountName = this.db.getTradeAccountLabels(userId)[slot];
    const notifications: OrderFillNotificationInput[] = [];

    // 1. Verify disappeared resting orders against executions
    for (const [ordId, pending] of Array.from(state.pendingDisappeared.entries())) {
      if (allCurrentOpenIds.has(ordId)) {
        state.pendingDisappeared.delete(ordId);
        continue;
      }

      let agg = aggregated.get(ordId);
      if (!agg && client) {
        try {
          const symExecs = await client.getExecutions(pending.order.symbol);
          const symMap = aggregateExecutionsByOrderId(symExecs);
          agg = symMap.get(ordId);
        } catch {
          // Non-fatal; retry on next poll within grace window
        }
      }

      if (agg && !isBybitTpSlExecution(agg)) {
        const resolvedOrderType: 'Limit' | 'Stop' | null =
          pending.order.orderType === 'Stop'
            ? 'Stop'
            : pending.order.orderType === 'Limit'
              ? 'Limit'
              : null;

        if (resolvedOrderType && !state.seenExecOrderIds.has(ordId)) {
          notifications.push({
            accountSlot: slot,
            accountName,
            orderId: ordId,
            symbol: agg.symbol || pending.order.symbol,
            side: agg.side || pending.order.side,
            orderType: resolvedOrderType,
            fillPrice: agg.avgExecPrice > 0 ? agg.avgExecPrice : pending.order.price,
            qty: agg.totalQty > 0 ? agg.totalQty : pending.order.qty,
            execTimeMs: agg.latestExecTime || nowMs,
          });
        }
        this.rememberSeenExecOrderId(state, ordId);
        state.pendingDisappeared.delete(ordId);
        state.placedOrders.delete(ordId);
      } else {
        pending.checks += 1;
        if (pending.checks >= 2 || nowMs - pending.disappearedAtMs >= PENDING_DISAPPEARED_GRACE_MS) {
          // Order cancelled or expired without filling
          state.pendingDisappeared.delete(ordId);
          state.placedOrders.delete(ordId);
        }
      }
    }

    // 2. Catch fast-filled orders (e.g. Limit/Stop placed & filled between polls)
    for (const [ordId, agg] of aggregated.entries()) {
      if (state.seenExecOrderIds.has(ordId)) continue;
      if (allCurrentOpenIds.has(ordId)) {
        // Still partially open; wait until fully removed from openOrders
        continue;
      }

      const hint = state.placedOrders.get(ordId);
      if (!hint && agg.latestExecTime <= state.baselineExecTimeMs) {
        this.rememberSeenExecOrderId(state, ordId);
        continue;
      }

      const classifiedType = classifyBybitExecutionOrderType(agg, hint);
      this.rememberSeenExecOrderId(state, ordId);
      state.placedOrders.delete(ordId);

      if (!classifiedType) continue;

      notifications.push({
        accountSlot: slot,
        accountName,
        orderId: ordId,
        symbol: agg.symbol,
        side: agg.side,
        orderType: classifiedType,
        fillPrice: agg.avgExecPrice,
        qty: agg.totalQty,
        execTimeMs: agg.latestExecTime || nowMs,
      });
    }

    if (this.onOrderFilled && notifications.length > 0) {
      for (const fill of notifications) {
        try {
          await Promise.resolve(this.onOrderFilled(userId, fill));
        } catch {
          // Non-fatal notification callback error
        }
      }
    }
  }

  private shouldAutoCancelLimitOnTpHit(userId: string): boolean {
    const snap = this.db.getAutoTradeStateSnapshot(userId);
    if (!snap) return true;
    try {
      const parsed = JSON.parse(snap.configJson) as { cancelLimitOnTpHit?: unknown };
      if (typeof parsed?.cancelLimitOnTpHit === 'boolean') {
        return parsed.cancelLimitOnTpHit;
      }
    } catch {
      // Default enabled when config JSON cannot be parsed
    }
    return true;
  }

  private async enforceAutoTradeLimitTpCancellation(params: {
    userId: string;
    slot: BybitAccountSlot;
    state: TrackedBybitAccountState;
    openOrders: readonly BybitOpenOrder[];
    client: BybitAccountApiReader | null;
    nowMs: number;
  }): Promise<Set<string>> {
    const cancelledIds = new Set<string>();
    const { userId, slot, state, openOrders, nowMs } = params;
    if (!this.bybitRest || openOrders.length === 0) return cancelledIds;

    const candidates = openOrders.filter(
      (ord) => isAutoTradeBybitLimitOrder(ord) && !state.autoCancelledOrderIds.has(ord.orderId)
    );
    if (candidates.length === 0) return cancelledIds;
    if (!this.shouldAutoCancelLimitOnTpHit(userId)) return cancelledIds;

    let client = params.client;
    if (!client?.cancelOrder) {
      const target = this.resolveAccountTarget(userId, slot);
      if (target) {
        client = this.clientFactory(target.creds);
      }
    }
    if (!client?.cancelOrder) return cancelledIds;

    const uniqueSymbols = Array.from(new Set(candidates.map((c) => c.symbol)));
    const tickerPricesBySymbol = new Map<string, number[]>();
    try {
      const tickers = await this.bybitRest.getTickers(uniqueSymbols);
      for (const t of tickers) {
        const prices: number[] = [];
        if (Number.isFinite(t.markPrice) && t.markPrice > 0) prices.push(t.markPrice);
        if (Number.isFinite(t.lastPrice) && t.lastPrice > 0) prices.push(t.lastPrice);
        if (prices.length > 0) tickerPricesBySymbol.set(t.symbol, prices);
      }
    } catch {
      // Continue with kline check if ticker endpoint temporarily fails
    }

    const klinesBySymbol = new Map<string, BybitKline[]>();
    for (const sym of uniqueSymbols) {
      const symOrders = candidates.filter((c) => c.symbol === sym);
      const alreadyHitByTicker = symOrders.every((ord) =>
        Boolean(
          didUntriggeredLimitHitTp(ord, {
            tickerPrices: tickerPricesBySymbol.get(sym),
          })
        )
      );
      if (alreadyHitByTicker) continue;

      const lastCheck = state.lastTpKlineCheckAtBySymbol.get(sym) ?? 0;
      if (nowMs - lastCheck < TP_KLINE_CHECK_INTERVAL_MS) continue;
      state.lastTpKlineCheckAtBySymbol.set(sym, nowMs);

      const earliestCreated = Math.min(...symOrders.map((o) => o.createdTime || nowMs));
      const plan = buildPaperReconcileKlinePlan(earliestCreated, nowMs);
      try {
        if (plan.length === 1) {
          const klineRes = await this.bybitRest.getKlines({
            symbol: sym,
            interval: plan[0].interval,
            limit: plan[0].limit,
            bypassCache: true,
          });
          if (Array.isArray(klineRes?.klines)) {
            klinesBySymbol.set(sym, klineRes.klines);
          }
        } else if (plan.length >= 2) {
          const [coarseRes, fineRes] = await Promise.all([
            this.bybitRest.getKlines({
              symbol: sym,
              interval: plan[0].interval,
              limit: plan[0].limit,
            }),
            this.bybitRest.getKlines({
              symbol: sym,
              interval: plan[1].interval,
              limit: plan[1].limit,
              bypassCache: true,
            }),
          ]);
          const combined = combineReconcileCandles(
            Array.isArray(coarseRes?.klines) ? coarseRes.klines : [],
            Array.isArray(fineRes?.klines) ? fineRes.klines : []
          );
          if (combined.length > 0) {
            klinesBySymbol.set(sym, combined as BybitKline[]);
          }
        }
      } catch {
        // Non-fatal; retry on next kline check interval
      }
    }

    const accountName = this.db.getTradeAccountLabels(userId)[slot];
    for (const ord of candidates) {
      const hit = didUntriggeredLimitHitTp(ord, {
        tickerPrices: tickerPricesBySymbol.get(ord.symbol),
        klines: klinesBySymbol.get(ord.symbol),
      });
      if (!hit) continue;

      state.autoCancelledOrderIds.add(ord.orderId);
      while (state.autoCancelledOrderIds.size > MAX_SEEN_EXEC_IDS) {
        const oldest = state.autoCancelledOrderIds.values().next().value;
        if (oldest === undefined) break;
        state.autoCancelledOrderIds.delete(oldest);
      }

      try {
        await client.cancelOrder(ord.symbol, ord.orderId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const alreadyGone =
          msg.includes('110001') ||
          /order not exists|too late to cancel|already cancelled|filled/i.test(msg);
        if (!alreadyGone) {
          state.autoCancelledOrderIds.delete(ord.orderId);
          continue;
        }
        cancelledIds.add(ord.orderId);
        state.placedOrders.delete(ord.orderId);
        continue;
      }

      cancelledIds.add(ord.orderId);
      state.placedOrders.delete(ord.orderId);
      state.pendingDisappeared.delete(ord.orderId);

      if (this.onOrderCancelled) {
        try {
          await Promise.resolve(
            this.onOrderCancelled(userId, {
              accountSlot: slot,
              accountName,
              orderId: ord.orderId,
              symbol: ord.symbol,
              side: ord.side,
              entryPrice: ord.price,
              stopLoss: ord.stopLoss ?? null,
              takeProfit: ord.takeProfit!,
              qty: ord.qty,
              triggerPrice: hit.triggerPrice,
              reason: `TP target hit (${hit.triggerPrice}) before Limit filled`,
            })
          );
        } catch {
          // Non-fatal notification callback error
        }
      }
    }

    return cancelledIds;
  }

  private rememberSeenExecOrderId(state: TrackedBybitAccountState, orderId: string): void {
    if (!orderId) return;
    if (state.seenExecOrderIds.has(orderId)) return;
    state.seenExecOrderIds.add(orderId);
    while (state.seenExecOrderIds.size > MAX_SEEN_EXEC_IDS) {
      const oldest = state.seenExecOrderIds.values().next().value;
      if (oldest === undefined) break;
      state.seenExecOrderIds.delete(oldest);
    }
  }
}
