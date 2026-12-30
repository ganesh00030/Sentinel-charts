import type {
  BybitInterval,
  BybitKline,
  BybitTicker,
  OrderFillNotificationInput,
  PaperAccountState,
} from '../../shared/types.ts';
import type { AppDatabase } from '../db/database.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import {
  arePaperAccountsEquivalent,
  buildPaperReconcileKlinePlan,
  combineReconcileCandles,
  evaluatePaperAccountOnCandles,
  evaluatePaperAccountOnPrice,
  getEarliestPaperTargetTimestamp,
  type PaperCandleBar,
} from '../../src/lib/paperTrading.ts';
import { extractFilledPaperOrders } from '../../shared/orderFillAlerts.ts';

const PAPER_PIN_OWNER_ID = 'paper-trading-worker';
const RECONCILE_INTERVAL_MS = 30_000;
const WS_HEALTHY_RECONCILE_INTERVAL_MS = 300_000;
const WS_SYMBOL_FRESH_MS = 90_000;
const RECONCILE_CONCURRENCY = 2;
const USER_RECONCILE_MIN_GAP_MS = 5_000;
const USER_RECONCILE_TIMEOUT_MS = 2_500;

/**
 * 24/7 Server-side Paper Trading Execution Engine.
 *
 * Continuously evaluates every user's resting Limit/Stop orders and open TP/SL positions
 * across ALL symbols — even while the user's phone/browser is locked, backgrounded, or
 * viewing a different chart pair:
 *  - Pins `tickers.<SYM>` on BybitWsHub ONLY for symbols with active resting orders or open positions
 *  - Evaluates sub-second live ticks (`onTicker`) and 1-minute candle OHLC (`onKline`) when available
 *  - Reconciles missed wicks via REST 1m/15m/60m candles on startup, reconnect, periodic sweep,
 *    and on-demand when a client fetches `/api/user/paper-account` or `/api/user/workspace`
 *  - Commits atomically to SQLite and broadcasts `paper_account_updated` to all user devices
 */
export interface PaperTradingWorkerOptions {
  onOrderFilled?: (userId: string, payload: OrderFillNotificationInput) => void | Promise<void>;
}

export class PaperTradingWorker {
  private readonly db: AppDatabase;
  private readonly bybitRest: BybitRestClient;
  private readonly wsHub: BybitWsHub;
  private onOrderFilled?: (userId: string, payload: OrderFillNotificationInput) => void | Promise<void>;

  private readonly symbolUsers = new Map<string, Set<string>>();
  private readonly userSymbols = new Map<string, Set<string>>();
  private readonly lastUserReconcileAt = new Map<string, number>();
  private readonly lastLiveWsEventAtBySymbol = new Map<string, number>();
  private readonly lastSymbolRestReconcileAt = new Map<string, number>();

  private started = false;
  private unsubscribes: Array<() => void> = [];
  private reconcileTimer: ReturnType<typeof setInterval> | null = null;
  private reconcileAllInFlight: Promise<void> | null = null;
  private pinnedSymbolsKey = '';

  constructor(
    db: AppDatabase,
    bybitRest: BybitRestClient,
    wsHub: BybitWsHub,
    options?: PaperTradingWorkerOptions
  ) {
    this.db = db;
    this.bybitRest = bybitRest;
    this.wsHub = wsHub;
    this.onOrderFilled = options?.onOrderFilled;
  }

  public setOrderFilledHandler(
    handler: (userId: string, payload: OrderFillNotificationInput) => void | Promise<void>
  ): void {
    this.onOrderFilled = handler;
  }

  public start(): void {
    if (this.started) return;
    this.started = true;

    this.refreshIndex();

    this.unsubscribes.push(
      this.wsHub.onTicker((symbol, delta) => this.handleTicker(symbol, delta)),
      this.wsHub.onKline((symbol, interval, kline) => this.handleKline(symbol, interval, kline)),
      this.wsHub.onUpstreamReconnect(() => {
        void this.reconcileAllActiveSymbols();
      })
    );

    // Immediate startup reconciliation catches fills/exits that occurred while server restarted
    void this.reconcileAllActiveSymbols(false);

    this.reconcileTimer = setInterval(() => {
      void this.reconcileAllActiveSymbols(true);
    }, RECONCILE_INTERVAL_MS);
    this.reconcileTimer.unref?.();
  }

  public stop(): void {
    this.started = false;
    for (const unsub of this.unsubscribes) {
      unsub();
    }
    this.unsubscribes = [];
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
    this.wsHub.pinServerTopics(PAPER_PIN_OWNER_ID, []);
    this.pinnedSymbolsKey = '';
  }

  public getActiveTrackedSymbolCount(): number {
    return this.symbolUsers.size;
  }

  /**
   * Rebuilds the in-memory symbol -> user index from SQLite and updates Bybit WS pins.
   */
  public refreshIndex(): void {
    this.symbolUsers.clear();
    this.userSymbols.clear();

    const activeAccounts = this.db.listActivePaperAccounts();
    for (const entry of activeAccounts) {
      this.setUserSymbolsInternal(entry.userId, this.extractActiveSymbols(entry.state));
    }
    this.syncWsPins();
  }

  /**
   * Updates tracking for a single user (called after PUT /api/user/paper-account).
   * Immediately pins any newly added order/position symbols and kicks off an async
   * candle reconciliation in case an already-marketable or historical resting order synced in.
   */
  public refreshUser(userId: string): void {
    const saved = this.db.getPaperAccount(userId);
    const nextSymbols = saved ? this.extractActiveSymbols(saved.state) : new Set<string>();
    this.setUserSymbolsInternal(userId, nextSymbols);
    this.syncWsPins();

    if (this.started && nextSymbols.size > 0) {
      void this.reconcileUserSymbols(userId, Array.from(nextSymbols));
    }
  }

  /**
   * Reconciles all active paper symbols for `userId` right now (bounded by a short timeout
   * and per-user throttle so API fetches stay snappy while never returning stale open orders).
   */
  public async reconcileUserNow(userId: string, force = false): Promise<void> {
    const saved = this.db.getPaperAccount(userId);
    if (!saved) return;
    const symbols = Array.from(this.extractActiveSymbols(saved.state));
    if (symbols.length === 0) return;

    const now = Date.now();
    const lastAt = this.lastUserReconcileAt.get(userId) ?? 0;
    if (!force && now - lastAt < USER_RECONCILE_MIN_GAP_MS) {
      return;
    }
    this.lastUserReconcileAt.set(userId, now);

    const task = this.reconcileUserSymbols(userId, symbols);
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        task,
        new Promise<void>((resolve) => {
          timeoutHandle = setTimeout(resolve, USER_RECONCILE_TIMEOUT_MS);
        }),
      ]);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  /**
   * Fetches missing 1m (and coarse 15m/60m if >16h old) candles for every active symbol across
   * all users and evaluates resting orders + open positions deterministically.
   */
  public async reconcileAllActiveSymbols(skipFreshWs = false): Promise<void> {
    if (this.reconcileAllInFlight) {
      return this.reconcileAllInFlight;
    }
    if (skipFreshWs && this.symbolUsers.size === 0) {
      return;
    }

    const activeAccounts = this.db.listActivePaperAccounts();
    if (activeAccounts.length === 0) {
      this.refreshIndex();
      return;
    }

    // Group earliest target timestamp per symbol across all active users
    const symbolMap = new Map<string, { earliestMs: number; userIds: Set<string> }>();
    for (const { userId, state } of activeAccounts) {
      const syms = this.extractActiveSymbols(state);
      this.setUserSymbolsInternal(userId, syms);
      for (const sym of syms) {
        const earliest = getEarliestPaperTargetTimestamp(state, sym);
        if (earliest === null) continue;
        const bucket = symbolMap.get(sym);
        if (bucket) {
          bucket.userIds.add(userId);
          if (earliest < bucket.earliestMs) bucket.earliestMs = earliest;
        } else {
          symbolMap.set(sym, { earliestMs: earliest, userIds: new Set([userId]) });
        }
      }
    }
    this.syncWsPins();

    const nowMs = Date.now();
    const wsHealthy =
      typeof this.wsHub.getStatus === 'function' && this.wsHub.getStatus().upstreamConnected;
    const entries = Array.from(symbolMap.entries()).filter(([symbol]) => {
      if (!skipFreshWs || !wsHealthy) return true;
      const lastLiveAt = this.lastLiveWsEventAtBySymbol.get(symbol) ?? 0;
      const lastRestAt = this.lastSymbolRestReconcileAt.get(symbol) ?? 0;
      const wsFresh = nowMs - lastLiveAt < WS_SYMBOL_FRESH_MS;
      const restRecent = nowMs - lastRestAt < WS_HEALTHY_RECONCILE_INTERVAL_MS;
      return !(wsFresh && restRecent);
    });
    if (entries.length === 0) return;

    const run = (async () => {
      let cursor = 0;
      const workerCount = Math.min(RECONCILE_CONCURRENCY, entries.length);
      const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < entries.length) {
          const idx = cursor;
          cursor += 1;
          const [symbol, info] = entries[idx];
          try {
            await this.reconcileSymbolForUsers(symbol, info.earliestMs, Array.from(info.userIds));
          } catch {
            // Non-fatal: next WS tick or periodic sweep retries cleanly
          }
        }
      });
      await Promise.all(workers);
    })();

    this.reconcileAllInFlight = run;
    try {
      await run;
    } finally {
      if (this.reconcileAllInFlight === run) {
        this.reconcileAllInFlight = null;
      }
    }
  }

  private async reconcileUserSymbols(userId: string, symbols: string[]): Promise<void> {
    if (symbols.length === 0) return;
    let cursor = 0;
    const workerCount = Math.min(RECONCILE_CONCURRENCY, symbols.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (cursor < symbols.length) {
        const idx = cursor;
        cursor += 1;
        const symbol = symbols[idx];
        const latest = this.db.getPaperAccount(userId);
        if (!latest) return;
        const earliestMs = getEarliestPaperTargetTimestamp(latest.state, symbol);
        if (earliestMs === null) continue;
        try {
          await this.reconcileSymbolForUsers(symbol, earliestMs, [userId]);
        } catch {
          // Non-fatal single-symbol failure
        }
      }
    });
    await Promise.all(workers);
  }

  private async reconcileSymbolForUsers(
    symbol: string,
    earliestMs: number,
    userIds: string[]
  ): Promise<void> {
    const nowMs = Date.now();
    this.lastSymbolRestReconcileAt.set(symbol, nowMs);
    const plan = buildPaperReconcileKlinePlan(earliestMs, nowMs);
    let bars: PaperCandleBar[] = [];

    if (plan.length === 1) {
      const page = await this.bybitRest.getKlines({
        symbol,
        interval: plan[0].interval,
        limit: plan[0].limit,
      });
      if (page.symbol && page.symbol !== symbol) return;
      bars = page.klines;
    } else if (plan.length >= 2) {
      const [coarsePage, finePage] = await Promise.all([
        this.bybitRest.getKlines({
          symbol,
          interval: plan[0].interval,
          limit: plan[0].limit,
        }),
        this.bybitRest.getKlines({
          symbol,
          interval: plan[1].interval,
          limit: plan[1].limit,
        }),
      ]);
      if (
        (coarsePage.symbol && coarsePage.symbol !== symbol) ||
        (finePage.symbol && finePage.symbol !== symbol)
      ) {
        return;
      }
      bars = combineReconcileCandles(coarsePage.klines, finePage.klines);
    }

    if (bars.length === 0) return;

    const latestClose = bars[bars.length - 1]?.close;
    const evalNow = Date.now();

    for (const userId of userIds) {
      // Re-read the freshest DB row right after the async fetch so concurrent user edits/cancels are never overwritten
      const latest = this.db.getPaperAccount(userId);
      if (!latest) continue;

      let state = latest.state;
      let changed = false;
      let filledOrderIds: string[] = [];

      const candleRes = evaluatePaperAccountOnCandles(state, symbol, bars, evalNow);
      if (candleRes.changed) {
        state = candleRes.next;
        changed = true;
        filledOrderIds = candleRes.filledOrderIds;
      } else if (
        typeof latestClose === 'number' &&
        Number.isFinite(latestClose) &&
        latestClose > 0
      ) {
        const priceRes = evaluatePaperAccountOnPrice(state, symbol, latestClose, evalNow, evalNow);
        if (priceRes.changed) {
          state = priceRes.next;
          changed = true;
          filledOrderIds = priceRes.filledOrderIds;
        }
      }

      if (changed) {
        this.commitEvaluation(userId, latest.state, latest.updatedAt, state, filledOrderIds);
      }
    }
  }

  private handleTicker(symbol: string, delta: Partial<BybitTicker>): void {
    const userIds = this.symbolUsers.get(symbol);
    if (!userIds || userIds.size === 0) return;

    const livePrice = delta.lastPrice;
    if (typeof livePrice !== 'number' || !Number.isFinite(livePrice) || livePrice <= 0) {
      return;
    }

    const nowMs = Date.now();
    this.lastLiveWsEventAtBySymbol.set(symbol, nowMs);
    for (const userId of Array.from(userIds)) {
      const latest = this.db.getPaperAccount(userId);
      if (!latest) continue;
      if (this.reconcileAllInFlight) {
        const earliestMs = getEarliestPaperTargetTimestamp(latest.state, symbol);
        if (earliestMs !== null && nowMs - earliestMs > 120_000) {
          continue;
        }
      }
      const res = evaluatePaperAccountOnPrice(latest.state, symbol, livePrice, nowMs, nowMs);
      if (res.changed) {
        this.commitEvaluation(userId, latest.state, latest.updatedAt, res.next, res.filledOrderIds);
      }
    }
  }

  private handleKline(symbol: string, interval: BybitInterval, kline: BybitKline): void {
    if (interval !== '1') return;
    const userIds = this.symbolUsers.get(symbol);
    if (!userIds || userIds.size === 0) return;

    const nowMs = Date.now();
    this.lastLiveWsEventAtBySymbol.set(symbol, nowMs);
    for (const userId of Array.from(userIds)) {
      const latest = this.db.getPaperAccount(userId);
      if (!latest) continue;

      let state = latest.state;
      let changed = false;
      let filledOrderIds: string[] = [];

      const candleRes = evaluatePaperAccountOnCandles(state, symbol, [kline], nowMs);
      if (candleRes.changed) {
        state = candleRes.next;
        changed = true;
        filledOrderIds = candleRes.filledOrderIds;
      } else if (Number.isFinite(kline.close) && kline.close > 0) {
        const priceRes = evaluatePaperAccountOnPrice(state, symbol, kline.close, nowMs, nowMs);
        if (priceRes.changed) {
          state = priceRes.next;
          changed = true;
          filledOrderIds = priceRes.filledOrderIds;
        }
      }

      if (changed) {
        this.commitEvaluation(userId, latest.state, latest.updatedAt, state, filledOrderIds);
      }
    }
  }

  private commitEvaluation(
    userId: string,
    prevState: PaperAccountState,
    prevUpdatedAt: number,
    nextState: PaperAccountState,
    filledOrderIds: readonly string[] = []
  ): void {
    if (arePaperAccountsEquivalent(prevState, nextState)) {
      return;
    }
    const filledOrders =
      this.onOrderFilled && filledOrderIds.length > 0
        ? extractFilledPaperOrders(prevState, nextState, filledOrderIds)
        : [];

    const nextTs = Math.max(Date.now(), prevUpdatedAt + 1, nextState.updatedAt ?? 0);
    const saved = this.db.savePaperAccount(userId, nextState, nextTs);
    this.setUserSymbolsInternal(userId, this.extractActiveSymbols(saved.state));
    this.syncWsPins();

    this.wsHub.sendToUser(userId, {
      type: 'paper_account_updated',
      state: saved.state,
      updatedAt: saved.updatedAt,
      sourceClientId: 'paper-trading-worker',
    });

    if (this.onOrderFilled && filledOrders.length > 0) {
      for (const fill of filledOrders) {
        try {
          void Promise.resolve(this.onOrderFilled(userId, fill)).catch(() => {});
        } catch {
          // Non-fatal notification callback error
        }
      }
    }
  }

  private extractActiveSymbols(state: PaperAccountState): Set<string> {
    const symbols = new Set<string>();
    for (const ord of state.orders) {
      if (ord.symbol) symbols.add(ord.symbol);
    }
    for (const pos of state.positions) {
      if (pos.symbol) symbols.add(pos.symbol);
    }
    return symbols;
  }

  private setUserSymbolsInternal(userId: string, nextSymbols: Set<string>): void {
    const prev = this.userSymbols.get(userId);
    if (prev) {
      for (const sym of prev) {
        if (!nextSymbols.has(sym)) {
          const users = this.symbolUsers.get(sym);
          if (users) {
            users.delete(userId);
            if (users.size === 0) {
              this.symbolUsers.delete(sym);
            }
          }
        }
      }
    }

    if (nextSymbols.size === 0) {
      this.userSymbols.delete(userId);
      return;
    }

    this.userSymbols.set(userId, nextSymbols);
    for (const sym of nextSymbols) {
      let users = this.symbolUsers.get(sym);
      if (!users) {
        users = new Set<string>();
        this.symbolUsers.set(sym, users);
      }
      users.add(userId);
    }
  }

  private syncWsPins(): void {
    const sortedSymbols = Array.from(this.symbolUsers.keys()).sort();
    const key = sortedSymbols.join(',');
    if (key === this.pinnedSymbolsKey) return;
    this.pinnedSymbolsKey = key;

    const topics: string[] = [];
    for (const sym of sortedSymbols) {
      topics.push(`tickers.${sym}`);
    }
    this.wsHub.pinServerTopics(PAPER_PIN_OWNER_ID, topics);
  }
}
