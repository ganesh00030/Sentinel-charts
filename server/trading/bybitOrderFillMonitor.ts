import {
  normalizeBybitAccountSlot,
  type BybitAccountSlot,
  type BybitExecutionFill,
  type BybitOpenOrder,
  type BybitPosition,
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

const POLL_TICK_MS = 10_000;
const ACTIVE_POLL_INTERVAL_MS = 15_000;
const IDLE_POLL_INTERVAL_MS = 5 * 60_000;
const IDLE_EXEC_SWEEP_MS = 5 * 60_000;
const PENDING_DISAPPEARED_GRACE_MS = 25_000;
const PLACED_ORDER_TTL_MS = 60 * 60_000;
const MAX_CONCURRENT_POLLS = 3;
const MAX_SEEN_EXEC_IDS = 500;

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
}

export interface BybitOrderFillMonitorOptions {
  onOrderFilled?: (userId: string, payload: OrderFillNotificationInput) => void | Promise<void>;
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
  positions: BybitPosition[];
  lastPolledAtMs: number;
  lastExecSweepAtMs: number;
  consecutiveErrors: number;
  backoffUntilMs: number;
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
  private readonly clientFactory: (creds: BybitPrivateCredentials) => BybitAccountApiReader;
  private readonly pollTickMs: number;
  private onOrderFilled?: (userId: string, payload: OrderFillNotificationInput) => void | Promise<void>;

  private readonly accounts = new Map<string, TrackedBybitAccountState>();
  private readonly inFlightKeys = new Set<string>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private sweepInFlight: Promise<void> | null = null;
  private started = false;

  constructor(db: AppDatabase, options?: BybitOrderFillMonitorOptions) {
    this.db = db;
    this.onOrderFilled = options?.onOrderFilled;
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
    const nextOpenMap = new Map<string, BybitOpenOrder>(
      filteredOpenOrders.map((o) => [o.orderId, o])
    );
    const allCurrentOpenIds = new Set(openOrders.map((o) => o.orderId));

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
