import {
  isCryptocapUsdtD,
  type AlertLogRecord,
  type OrderFillNotificationInput,
  type PaperAccountState,
} from './types.ts';

export const PAPER_ACCOUNT_DISPLAY_NAME = 'Sentinel Paper';

export function formatOrderFillPrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0';
  if (price >= 1000) {
    return price.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  }
  if (price >= 1) {
    return price.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 4,
    });
  }
  return price.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
  });
}

export function formatOrderFillQty(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  if (qty >= 100) {
    return qty.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
  }
  if (qty >= 1) {
    return qty.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 4,
    });
  }
  return qty.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
  });
}

export function buildOrderFillKey(
  userId: string,
  accountSlot: OrderFillNotificationInput['accountSlot'],
  orderId: string
): string {
  return `order_fill:${userId}:${accountSlot}:${orderId}`;
}

export function buildOrderFillRuleTag(
  accountSlot: OrderFillNotificationInput['accountSlot'],
  orderId: string
): string {
  return `order_fill:${accountSlot}:${orderId}`;
}

export interface FormattedOrderFillNotification {
  accountName: string;
  symbol: string;
  pairDisplay: string;
  orderType: 'Limit' | 'Stop';
  side: 'Buy' | 'Sell';
  sideLabel: 'Buy' | 'Sell';
  priceText: string;
  qtyText: string;
  pushTitle: string;
  pushBody: string;
  logMessage: string;
  toastHeaderTitle: string;
  toastDetailLine: string;
}

export function buildOrderFillNotificationContent(
  input: OrderFillNotificationInput
): FormattedOrderFillNotification {
  const accountName = input.accountName.trim() || PAPER_ACCOUNT_DISPLAY_NAME;
  const symbol = input.symbol.trim().toUpperCase();
  const pairDisplay = isCryptocapUsdtD(symbol) ? symbol : `${symbol}.P`;
  const sideLabel = input.side === 'Sell' ? 'Sell' : 'Buy';
  const orderType = input.orderType === 'Stop' ? 'Stop' : 'Limit';
  const priceText = formatOrderFillPrice(input.fillPrice);
  const qtyText = formatOrderFillQty(input.qty);

  const pushTitle = `${accountName} · ${symbol} ${orderType} Order Filled`;
  const pushBody = `${sideLabel} ${orderType} Order Filled on ${symbol} @ ${priceText} (Qty ${qtyText}) · ${accountName}`;
  const logMessage = `${accountName} · ${pairDisplay} · ${sideLabel} ${orderType} Order Filled @ ${priceText} (Qty ${qtyText})`;
  const toastHeaderTitle = `${accountName} · ${orderType} Order Filled: ${pairDisplay}`;
  const toastDetailLine = `${accountName} · ${pairDisplay} · ${sideLabel} ${orderType} Order Filled @ ${priceText} (Qty ${qtyText})`;

  return {
    accountName,
    symbol,
    pairDisplay,
    orderType,
    side: sideLabel,
    sideLabel,
    priceText,
    qtyText,
    pushTitle,
    pushBody,
    logMessage,
    toastHeaderTitle,
    toastDetailLine,
  };
}

export function buildOrderFillAlertLog(
  input: OrderFillNotificationInput,
  options?: { id?: string; deliveredChannels?: string[]; triggeredAt?: string }
): AlertLogRecord {
  const content = buildOrderFillNotificationContent(input);
  const fillTag = buildOrderFillRuleTag(input.accountSlot, input.orderId);
  const triggeredAt =
    options?.triggeredAt ??
    (typeof input.execTimeMs === 'number' && Number.isFinite(input.execTimeMs) && input.execTimeMs > 0
      ? new Date(input.execTimeMs).toISOString()
      : new Date().toISOString());

  return {
    id: options?.id ?? `${fillTag}:${Date.now()}`,
    alertId: 'order_filled',
    symbol: content.symbol,
    triggerPrice: input.fillPrice,
    message: content.logMessage,
    deliveredChannels:
      options?.deliveredChannels && options.deliveredChannels.length > 0
        ? options.deliveredChannels
        : ['in_app'],
    triggeredAt,
    ruleName: content.pushTitle,
    ruleIds: [fillTag],
    eventIds: ['order_filled', content.orderType === 'Stop' ? 'order_filled_stop' : 'order_filled_limit'],
    direction: content.side === 'Buy' ? 'bullish' : 'bearish',
    symbols: [content.symbol],
  };
}

/**
 * Extracts newly filled Limit / Stop paper orders by comparing previous vs next PaperAccountState
 * (and/or explicit `filledOrderIds` returned by the evaluation engine).
 * Cancelled orders, Market orders, and TP/SL exits are excluded.
 */
export function extractFilledPaperOrders(
  prevState: PaperAccountState | null | undefined,
  nextState: PaperAccountState,
  filledOrderIds: readonly string[] = [],
  nowMs = Date.now(),
  maxFreshAgeMs = 120_000
): OrderFillNotificationInput[] {
  const results: OrderFillNotificationInput[] = [];
  const emittedOrderIds = new Set<string>();

  const prevOrdersById = new Map((prevState?.orders ?? []).map((o) => [o.id, o]));
  const nextOrdersById = new Set((nextState.orders ?? []).map((o) => o.id));
  const nextExecs = nextState.executions ?? [];
  const prevExecIds = new Set((prevState?.executions ?? []).map((e) => e.id));

  const execByEntryId = new Map<string, (typeof nextExecs)[number]>();
  for (const exec of nextExecs) {
    if (exec.action === 'entry' && exec.id) {
      execByEntryId.set(exec.id, exec);
    }
  }

  // 1. Explicit filledOrderIds from paperTrading evaluator
  for (const orderId of filledOrderIds) {
    if (!orderId || emittedOrderIds.has(orderId)) continue;
    const prevOrd = prevOrdersById.get(orderId);
    if (!prevOrd) continue;
    if (prevOrd.orderType !== 'Limit' && prevOrd.orderType !== 'Stop') continue;
    const entryExec = execByEntryId.get(`${orderId}-entry`);
    emittedOrderIds.add(orderId);
    results.push({
      accountSlot: 'paper',
      accountName: PAPER_ACCOUNT_DISPLAY_NAME,
      orderId,
      symbol: prevOrd.symbol,
      side: prevOrd.side,
      orderType: prevOrd.orderType,
      fillPrice: entryExec && entryExec.price > 0 ? entryExec.price : prevOrd.price,
      qty: entryExec && entryExec.qty > 0 ? entryExec.qty : prevOrd.qty,
      execTimeMs: entryExec?.execTimeMs ?? nowMs,
    });
  }

  // 2. Resting Limit / Stop orders that transitioned out of prevState.orders and have a matching -entry execution
  if (prevState) {
    for (const prevOrd of prevState.orders) {
      if (emittedOrderIds.has(prevOrd.id)) continue;
      if (nextOrdersById.has(prevOrd.id)) continue;
      if (prevOrd.orderType !== 'Limit' && prevOrd.orderType !== 'Stop') continue;
      const entryExec = execByEntryId.get(`${prevOrd.id}-entry`);
      if (!entryExec) continue; // Cancelled orders have no entry execution
      emittedOrderIds.add(prevOrd.id);
      results.push({
        accountSlot: 'paper',
        accountName: PAPER_ACCOUNT_DISPLAY_NAME,
        orderId: prevOrd.id,
        symbol: prevOrd.symbol,
        side: prevOrd.side,
        orderType: prevOrd.orderType,
        fillPrice: entryExec.price > 0 ? entryExec.price : prevOrd.price,
        qty: entryExec.qty > 0 ? entryExec.qty : prevOrd.qty,
        execTimeMs: entryExec.execTimeMs ?? nowMs,
      });
    }
  }

  // 3. Brand-new Limit / Stop entry executions added directly (e.g. immediately marketable Limit/Stop placement)
  for (const exec of nextExecs) {
    if (exec.action !== 'entry') continue;
    if (exec.orderType !== 'Limit' && exec.orderType !== 'Stop') continue;
    if (prevExecIds.has(exec.id)) continue;
    const orderId = exec.id.endsWith('-entry') ? exec.id.slice(0, -'-entry'.length) : exec.id;
    if (!orderId || emittedOrderIds.has(orderId)) continue;
    // Guard against historical state restores spamming old trades
    if (!exec.execTimeMs || Math.abs(nowMs - exec.execTimeMs) > maxFreshAgeMs) continue;
    emittedOrderIds.add(orderId);
    results.push({
      accountSlot: 'paper',
      accountName: PAPER_ACCOUNT_DISPLAY_NAME,
      orderId,
      symbol: exec.symbol,
      side: exec.side,
      orderType: exec.orderType,
      fillPrice: exec.price,
      qty: exec.qty,
      execTimeMs: exec.execTimeMs,
    });
  }

  return results;
}
