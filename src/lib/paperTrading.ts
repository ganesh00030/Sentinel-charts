import type {
  PaperAccountState,
  PaperClosedTrade,
  PaperOrder,
  PaperPosition,
} from '../../shared/types';

export const PAPER_ACCOUNT_STORAGE_KEY = 'sentinel_paper_account_v1';
export const DEFAULT_PAPER_BALANCE_USD = 10_000;

export function createDefaultPaperAccount(startingBalanceUsd = DEFAULT_PAPER_BALANCE_USD): PaperAccountState {
  return {
    balanceUsd: startingBalanceUsd,
    startingBalanceUsd,
    positions: [],
    orders: [],
    history: [],
  };
}

export function loadPaperAccount(): PaperAccountState {
  try {
    const raw = window.localStorage.getItem(PAPER_ACCOUNT_STORAGE_KEY);
    if (!raw) return createDefaultPaperAccount();
    const parsed = JSON.parse(raw) as Partial<PaperAccountState>;
    return {
      balanceUsd:
        typeof parsed.balanceUsd === 'number' && Number.isFinite(parsed.balanceUsd)
          ? parsed.balanceUsd
          : DEFAULT_PAPER_BALANCE_USD,
      startingBalanceUsd:
        typeof parsed.startingBalanceUsd === 'number' && Number.isFinite(parsed.startingBalanceUsd)
          ? parsed.startingBalanceUsd
          : DEFAULT_PAPER_BALANCE_USD,
      positions: Array.isArray(parsed.positions) ? parsed.positions : [],
      orders: Array.isArray(parsed.orders) ? parsed.orders : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
    };
  } catch {
    return createDefaultPaperAccount();
  }
}

export function savePaperAccount(state: PaperAccountState): void {
  try {
    window.localStorage.setItem(PAPER_ACCOUNT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function computePaperPositionPnl(pos: PaperPosition, markPrice: number): number {
  if (!Number.isFinite(markPrice) || markPrice <= 0) return 0;
  const diff = pos.side === 'Buy' ? markPrice - pos.entryPrice : pos.entryPrice - markPrice;
  return diff * pos.qty;
}

export function placePaperOrder(
  account: PaperAccountState,
  input: {
    id: string;
    symbol: string;
    side: 'Buy' | 'Sell';
    orderType: 'Market' | 'Limit' | 'Stop';
    qty: number;
    entryPrice: number;
    leverage: number;
    takeProfit: number | null;
    stopLoss: number | null;
    nowMs?: number;
  }
): PaperAccountState {
  const now = input.nowMs ?? Date.now();
  if (input.orderType === 'Market') {
    const pos: PaperPosition = {
      id: input.id,
      symbol: input.symbol,
      side: input.side,
      qty: input.qty,
      entryPrice: input.entryPrice,
      leverage: input.leverage,
      takeProfit: input.takeProfit,
      stopLoss: input.stopLoss,
      openedAt: now,
    };
    return {
      ...account,
      positions: [pos, ...account.positions],
    };
  }

  const order: PaperOrder = {
    id: input.id,
    symbol: input.symbol,
    side: input.side,
    orderType: input.orderType,
    qty: input.qty,
    price: input.entryPrice,
    leverage: input.leverage,
    takeProfit: input.takeProfit,
    stopLoss: input.stopLoss,
    createdAt: now,
  };
  return {
    ...account,
    orders: [order, ...account.orders],
  };
}

export function closePaperPosition(
  account: PaperAccountState,
  positionId: string,
  exitPrice: number,
  reason: PaperClosedTrade['reason'] = 'manual',
  nowMs = Date.now()
): PaperAccountState {
  const target = account.positions.find((p) => p.id === positionId);
  if (!target) return account;
  const pnlUsd = computePaperPositionPnl(target, exitPrice);
  const closed: PaperClosedTrade = {
    id: target.id,
    symbol: target.symbol,
    side: target.side,
    qty: target.qty,
    entryPrice: target.entryPrice,
    exitPrice,
    pnlUsd,
    reason,
    closedAt: nowMs,
  };
  return {
    ...account,
    balanceUsd: Math.max(0, account.balanceUsd + pnlUsd),
    positions: account.positions.filter((p) => p.id !== positionId),
    history: [closed, ...account.history].slice(0, 60),
  };
}

export function cancelPaperOrder(account: PaperAccountState, orderId: string): PaperAccountState {
  return {
    ...account,
    orders: account.orders.filter((o) => o.id !== orderId),
  };
}

/**
 * Evaluates live Bybit market price against open Sentinel Paper Trading pending orders
 * (Limit/Stop fills) and active positions (TP/SL exits).
 */
export function evaluatePaperAccountOnPrice(
  account: PaperAccountState,
  symbol: string,
  livePrice: number,
  nowMs = Date.now()
): { next: PaperAccountState; changed: boolean } {
  if (!Number.isFinite(livePrice) || livePrice <= 0) {
    return { next: account, changed: false };
  }

  let changed = false;
  let balanceUsd = account.balanceUsd;
  const remainingOrders: PaperOrder[] = [];
  const nextPositions: PaperPosition[] = [...account.positions];
  const nextHistory: PaperClosedTrade[] = [...account.history];

  // 1. Check pending Limit / Stop orders for fill
  for (const ord of account.orders) {
    if (ord.symbol !== symbol) {
      remainingOrders.push(ord);
      continue;
    }
    const shouldFill =
      ord.orderType === 'Limit'
        ? ord.side === 'Buy'
          ? livePrice <= ord.price
          : livePrice >= ord.price
        : ord.side === 'Buy'
          ? livePrice >= ord.price
          : livePrice <= ord.price;

    if (shouldFill) {
      changed = true;
      nextPositions.unshift({
        id: ord.id,
        symbol: ord.symbol,
        side: ord.side,
        qty: ord.qty,
        entryPrice: ord.price,
        leverage: ord.leverage,
        takeProfit: ord.takeProfit,
        stopLoss: ord.stopLoss,
        openedAt: nowMs,
      });
    } else {
      remainingOrders.push(ord);
    }
  }

  // 2. Check active positions for TP / SL hits
  const survivingPositions: PaperPosition[] = [];
  for (const pos of nextPositions) {
    if (pos.symbol !== symbol) {
      survivingPositions.push(pos);
      continue;
    }
    const hitTp =
      pos.takeProfit !== null &&
      (pos.side === 'Buy' ? livePrice >= pos.takeProfit : livePrice <= pos.takeProfit);
    const hitSl =
      pos.stopLoss !== null &&
      (pos.side === 'Buy' ? livePrice <= pos.stopLoss : livePrice >= pos.stopLoss);

    if (hitTp || hitSl) {
      changed = true;
      const exitPrice = hitTp ? pos.takeProfit! : pos.stopLoss!;
      const pnlUsd = computePaperPositionPnl(pos, exitPrice);
      balanceUsd = Math.max(0, balanceUsd + pnlUsd);
      nextHistory.unshift({
        id: pos.id,
        symbol: pos.symbol,
        side: pos.side,
        qty: pos.qty,
        entryPrice: pos.entryPrice,
        exitPrice,
        pnlUsd,
        reason: hitTp ? 'take_profit' : 'stop_loss',
        closedAt: nowMs,
      });
    } else {
      survivingPositions.push(pos);
    }
  }

  if (!changed) return { next: account, changed: false };

  return {
    changed: true,
    next: {
      ...account,
      balanceUsd,
      positions: survivingPositions,
      orders: remainingOrders,
      history: nextHistory.slice(0, 60),
    },
  };
}
