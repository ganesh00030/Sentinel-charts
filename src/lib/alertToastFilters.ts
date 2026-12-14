import { isCryptocapUsdtD, type AlertLogRecord, type SmcDirection } from '../../shared/types.ts';
import { ALL_SMC_EVENTS_MAP } from './smcSentinelConfig.ts';

export interface MutedAlertFilters {
  ruleIds: string[];
  eventIds: string[];
  ruleLabels: Record<string, string>;
}

const MUTED_FILTERS_STORAGE_KEY = 'sentinel_muted_alert_filters_v1';

export const EMPTY_MUTED_ALERT_FILTERS: MutedAlertFilters = {
  ruleIds: [],
  eventIds: [],
  ruleLabels: {},
};

const EXTRA_EVENT_LABELS: Record<string, string> = {
  price_alert: 'Price Alert',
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
  heatmap_24h_max_short: '24h Max Short Liquidation',
  heatmap_24h_max_long: '24h Max Long Liquidation',
  order_filled: 'Order Filled',
  order_filled_limit: 'Limit Order Filled',
  order_filled_stop: 'Stop Order Filled',
};

const FIXED_DIRECTION_EVENTS = new Set<string>([
  'rsi_up',
  'rsi_down',
  'ema_cross_up',
  'ema_cross_down',
  'ema_bull',
  'ema_bear',
]);

const FIB_EVENTS = new Set<string>([
  'fib_tap_50',
  'fib_tap_62',
  'fib_tap_71',
  'fib_tap_79',
  'fib_zone',
  'fib_zone_reversal',
]);

const MTF_EVENTS = new Set<string>([
  'htf_fvg_dtap',
  'htf_gap_dtap',
  'mtf_event_1',
  'mtf_pd_sweep',
  'mtf_pw_sweep',
  'mtf_pm_sweep',
  'mtf_ote',
]);

const MTF_MAP: Record<string, string> = {
  '15m': '4h',
  '1h': '1d',
  '4h': '1w',
  '1d': 'M',
};

const TF_HEADER_LABELS: Record<string, string> = {
  '1': '1m',
  '1m': '1m',
  '3': '3m',
  '3m': '3m',
  '5': '5m',
  '5m': '5m',
  '15': '15m',
  '15m': '15m',
  '30': '30m',
  '30m': '30m',
  '60': 'H1',
  '1h': 'H1',
  '1H': 'H1',
  h1: 'H1',
  '120': 'H2',
  '2h': 'H2',
  '2H': 'H2',
  '240': 'H4',
  '4h': 'H4',
  '4H': 'H4',
  '360': 'H6',
  '6h': 'H6',
  '6H': 'H6',
  '720': 'H12',
  '12h': 'H12',
  '12H': 'H12',
  D: 'D',
  d: 'D',
  '1d': 'D',
  '1D': 'D',
  W: 'W',
  w: 'W',
  '1w': 'W',
  '1W': 'W',
  M: 'M',
  '1M': 'M',
};

const TF_SHORT_LABELS: Record<string, string> = {
  '1': '1m',
  '1m': '1m',
  '3': '3m',
  '3m': '3m',
  '5': '5m',
  '5m': '5m',
  '15': '15m',
  '15m': '15m',
  '30': '30m',
  '30m': '30m',
  '60': '1H',
  '1h': '1H',
  '1H': '1H',
  h1: '1H',
  '120': '2H',
  '2h': '2H',
  '2H': '2H',
  '240': '4H',
  '4h': '4H',
  '4H': '4H',
  '360': '6H',
  '6h': '6H',
  '6H': '6H',
  '720': '12H',
  '12h': '12H',
  '12H': '12H',
  D: '1D',
  d: '1D',
  '1d': '1D',
  '1D': '1D',
  W: '1W',
  w: '1W',
  '1w': '1W',
  '1W': '1W',
  M: 'M',
  '1M': 'M',
};

function normBotTf(tf?: string): string {
  const s = String(tf ?? '').trim();
  if (s === 'M' || s === '1M') return 'M';
  const low = s.toLowerCase();
  if (low === '60' || low === 'h1') return '1h';
  if (low === '120' || low === 'h2') return '2h';
  if (low === '240' || low === 'h4') return '4h';
  if (low === '360' || low === 'h6') return '6h';
  if (low === '720' || low === 'h12') return '12h';
  if (low === 'd') return '1d';
  if (low === 'w') return '1w';
  if (/^\d+$/.test(low)) return `${low}m`;
  return low;
}

export function formatAlertEventLabel(eventId: string): string {
  return ALL_SMC_EVENTS_MAP[eventId]?.label ?? EXTRA_EVENT_LABELS[eventId] ?? eventId;
}

export function extractEventIdsFromAlertLog(log: AlertLogRecord): string[] {
  if (Array.isArray(log.eventIds) && log.eventIds.length > 0) {
    return Array.from(new Set(log.eventIds.map((e) => String(e).trim()).filter(Boolean)));
  }

  const msg = String(log.message ?? '');
  const low = msg.toLowerCase();
  if (low.includes('price cross above') || low.includes('rose to/above')) {
    return ['price_above'];
  }
  if (low.includes('price cross below') || low.includes('fell to/below')) {
    return ['price_below'];
  }
  if (low.includes('entering rectangle') || low.includes('entered rectangle')) {
    return ['rect_enter'];
  }
  if (low.includes('exiting rectangle') || low.includes('exited rectangle')) {
    return ['rect_exit'];
  }
  if (low.includes('inside rectangle')) {
    return ['rect_inside'];
  }
  if (low.includes('outside rectangle')) {
    return ['rect_outside'];
  }
  if (low.includes('crossed above trendline') || low.includes('crossing up trendline')) {
    return ['trendline_cross_up'];
  }
  if (low.includes('crossed below trendline') || low.includes('crossing down trendline')) {
    return ['trendline_cross_down'];
  }
  if (low.includes('above trendline') || low.includes('greater than trendline')) {
    return ['trendline_above'];
  }
  if (low.includes('below trendline') || low.includes('less than trendline')) {
    return ['trendline_below'];
  }
  if (low.includes('crossed trendline') || low.includes('crossing trendline')) {
    return ['trendline_cross'];
  }
  if (low.includes('price alert')) {
    return ['price_alert'];
  }
  if (
    log.alertId === 'order_filled' ||
    /\b(?:limit|stop)\s+order\s+filled\b/i.test(msg)
  ) {
    return [
      'order_filled',
      /\bstop\s+order\s+filled\b/i.test(low) ? 'order_filled_stop' : 'order_filled_limit',
    ];
  }

  const found: string[] = [];
  const entries = Object.values(ALL_SMC_EVENTS_MAP).sort(
    (a, b) => b.label.length - a.label.length
  );
  for (const def of entries) {
    const idLow = def.id.toLowerCase();
    const labelLow = def.label.toLowerCase();
    const shortLow = def.shortLabel.toLowerCase();
    if (
      low.includes(idLow) ||
      low.includes(labelLow) ||
      (shortLow.length >= 5 && low.includes(shortLow))
    ) {
      if (!found.includes(def.id)) found.push(def.id);
    }
  }
  if (found.length > 0) return found;

  for (const [k, label] of Object.entries(EXTRA_EVENT_LABELS)) {
    if (low.includes(label.toLowerCase()) || low.includes(k)) {
      return [k];
    }
  }

  return ['smc_event'];
}

export function extractRuleIdsFromAlertLog(log: AlertLogRecord): string[] {
  if (Array.isArray(log.ruleIds) && log.ruleIds.length > 0) {
    return Array.from(new Set(log.ruleIds.map((id) => String(id).trim()).filter(Boolean)));
  }
  return log.alertId ? [log.alertId] : [];
}

export function isAlertLogMuted(log: AlertLogRecord, filters: MutedAlertFilters): boolean {
  const ruleIds = extractRuleIdsFromAlertLog(log);
  if (ruleIds.length > 0 && ruleIds.every((id) => filters.ruleIds.includes(id))) {
    return true;
  }
  const eventIds = extractEventIdsFromAlertLog(log);
  if (eventIds.length > 0 && eventIds.some((ev) => filters.eventIds.includes(ev))) {
    return true;
  }
  return false;
}

export function muteAlertRule(
  filters: MutedAlertFilters,
  ruleId: string,
  label?: string
): MutedAlertFilters {
  const cleanId = ruleId.trim();
  if (!cleanId) return filters;
  const nextRuleIds = filters.ruleIds.includes(cleanId)
    ? filters.ruleIds
    : [...filters.ruleIds, cleanId];
  const nextLabels = { ...filters.ruleLabels };
  if (label && label.trim()) {
    nextLabels[cleanId] = label.trim();
  }
  return {
    ...filters,
    ruleIds: nextRuleIds,
    ruleLabels: nextLabels,
  };
}

export function unmuteAlertRule(
  filters: MutedAlertFilters,
  ruleId: string
): MutedAlertFilters {
  const nextRuleIds = filters.ruleIds.filter((id) => id !== ruleId);
  const nextLabels = { ...filters.ruleLabels };
  delete nextLabels[ruleId];
  return {
    ...filters,
    ruleIds: nextRuleIds,
    ruleLabels: nextLabels,
  };
}

export function muteAlertEvent(
  filters: MutedAlertFilters,
  eventId: string
): MutedAlertFilters {
  const cleanEv = eventId.trim();
  if (!cleanEv) return filters;
  if (filters.eventIds.includes(cleanEv)) return filters;
  return {
    ...filters,
    eventIds: [...filters.eventIds, cleanEv],
  };
}

export function unmuteAlertEvent(
  filters: MutedAlertFilters,
  eventId: string
): MutedAlertFilters {
  return {
    ...filters,
    eventIds: filters.eventIds.filter((e) => e !== eventId),
  };
}

export function loadMutedAlertFilters(): MutedAlertFilters {
  try {
    if (typeof localStorage === 'undefined') return { ...EMPTY_MUTED_ALERT_FILTERS };
    const raw = localStorage.getItem(MUTED_FILTERS_STORAGE_KEY);
    if (!raw) return { ...EMPTY_MUTED_ALERT_FILTERS };
    const parsed = JSON.parse(raw) as Partial<MutedAlertFilters>;
    return {
      ruleIds: Array.isArray(parsed.ruleIds)
        ? Array.from(new Set(parsed.ruleIds.map(String).filter(Boolean)))
        : [],
      eventIds: Array.isArray(parsed.eventIds)
        ? Array.from(new Set(parsed.eventIds.map(String).filter(Boolean)))
        : [],
      ruleLabels:
        parsed.ruleLabels && typeof parsed.ruleLabels === 'object'
          ? Object.fromEntries(
              Object.entries(parsed.ruleLabels).map(([k, v]) => [String(k), String(v)])
            )
          : {},
    };
  } catch {
    return { ...EMPTY_MUTED_ALERT_FILTERS };
  }
}

export function saveMutedAlertFilters(filters: MutedAlertFilters): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MUTED_FILTERS_STORAGE_KEY, JSON.stringify(filters));
  } catch {
    // Ignore storage errors
  }
}

export interface FormattedToastDisplay {
  kind: 'bullish' | 'bearish' | 'price';
  headerTitle: string;
  tfShort: string;
  pairs: string[];
  detailLine: string | null;
  note: string | null;
  timeFooter: string;
  eventIds: string[];
  ruleIds: string[];
  ruleDisplayName: string;
  isTest: boolean;
}

export function formatAlertCloseTime(ms: number): string {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatAlertToastDisplay(log: AlertLogRecord): FormattedToastDisplay {
  const eventIds = extractEventIdsFromAlertLog(log);
  const ruleIds = extractRuleIdsFromAlertLog(log);
  const isTest = log.message.startsWith('[TEST]');
  const cleanNote = typeof log.note === 'string' && log.note.trim() ? log.note.trim() : null;
  const isRectAlert =
    eventIds.length === 1 &&
    (eventIds[0] === 'rect_enter' ||
      eventIds[0] === 'rect_exit' ||
      eventIds[0] === 'rect_inside' ||
      eventIds[0] === 'rect_outside');
  const isTrendlineAlert =
    eventIds.length === 1 &&
    (eventIds[0] === 'trendline_cross' ||
      eventIds[0] === 'trendline_cross_up' ||
      eventIds[0] === 'trendline_cross_down' ||
      eventIds[0] === 'trendline_above' ||
      eventIds[0] === 'trendline_below');
  const isPriceAlert =
    isRectAlert ||
    isTrendlineAlert ||
    (eventIds.length === 1 &&
      (eventIds[0] === 'price_alert' ||
        eventIds[0] === 'price_above' ||
        eventIds[0] === 'price_below'));

  const pairs =
    Array.isArray(log.symbols) && log.symbols.length > 0
      ? log.symbols
      : log.symbol
        ? [log.symbol]
        : [];

  const ruleDisplayName =
    log.ruleName ||
    (() => {
      const m = /\[([^\]]+)\]\s*$/.exec(log.message);
      if (m?.[1] && m[1].toUpperCase() !== 'TEST') return m[1];
      return isRectAlert
        ? `${log.symbol} Rectangle Alert`
        : isTrendlineAlert
          ? `${log.symbol} Trendline Alert`
          : isPriceAlert
            ? `${log.symbol} Price Alert`
            : `${log.symbol} Rule`;
    })();

  const isHeatmapShort =
    eventIds.includes('heatmap_24h_max_short') ||
    log.alertId === 'heatmap_24h_max_short' ||
    /24h\s+Heatmap\s+·\s+Max\s+Short\s+Liq/i.test(log.message);
  const isHeatmapLong =
    eventIds.includes('heatmap_24h_max_long') ||
    log.alertId === 'heatmap_24h_max_long' ||
    /24h\s+Heatmap\s+·\s+Max\s+Long\s+Liq/i.test(log.message);

  if (isHeatmapShort || isHeatmapLong) {
    const pairText = isCryptocapUsdtD(log.symbol) ? log.symbol : `${log.symbol}.P`;
    const label = isHeatmapShort ? '24h Max Short Liq' : '24h Max Long Liq';
    return {
      kind: isHeatmapShort ? 'bearish' : 'bullish',
      headerTitle: `${label}${isTest ? ' [TEST]' : ''}: ${pairText}`,
      tfShort: '24h',
      pairs,
      detailLine: log.message.replace(/^\[TEST\]\s*/i, ''),
      note: cleanNote,
      timeFooter: formatAlertCloseTime(Date.parse(log.triggeredAt) || Date.now()),
      eventIds: eventIds.length > 0 ? eventIds : [isHeatmapShort ? 'heatmap_24h_max_short' : 'heatmap_24h_max_long'],
      ruleIds,
      ruleDisplayName: log.ruleName || `${log.symbol} ${label}`,
      isTest,
    };
  }

  const isOrderFilled =
    log.alertId === 'order_filled' ||
    eventIds.includes('order_filled') ||
    eventIds.includes('order_filled_limit') ||
    eventIds.includes('order_filled_stop') ||
    /\b(?:Limit|Stop)\s+Order\s+Filled\b/i.test(log.message);

  if (isOrderFilled) {
    const pairText = isCryptocapUsdtD(log.symbol) ? log.symbol : `${log.symbol}.P`;
    const cleanMsg = log.message.replace(/^\[TEST\]\s*/i, '');
    const orderTypeLabel: 'Limit' | 'Stop' = /\bStop\s+Order\s+Filled\b/i.test(cleanMsg) ||
      eventIds.includes('order_filled_stop')
      ? 'Stop'
      : 'Limit';
    const parts = cleanMsg.split(/\s+·\s+/);
    const parsedAccount =
      parts.length >= 2 && parts[0].trim() && !parts[0].trim().startsWith(log.symbol)
        ? parts[0].trim()
        : '';
    const fillKind: SmcDirection =
      log.direction ?? (/\bSell\b/i.test(cleanMsg) ? 'bearish' : 'bullish');
    const resolvedPairs = pairs.length > 0 ? pairs : log.symbol ? [log.symbol] : [];
    const headerPrefix = parsedAccount ? `${parsedAccount} · ` : '';

    return {
      kind: fillKind,
      headerTitle: `${headerPrefix}${orderTypeLabel} Order Filled: ${pairText}`,
      tfShort: orderTypeLabel,
      pairs: resolvedPairs,
      detailLine: cleanMsg,
      note: cleanNote,
      timeFooter: formatAlertCloseTime(Date.parse(log.triggeredAt) || Date.now()),
      eventIds:
        eventIds.length > 0
          ? eventIds
          : ['order_filled', orderTypeLabel === 'Stop' ? 'order_filled_stop' : 'order_filled_limit'],
      ruleIds,
      ruleDisplayName:
        log.ruleName || `${headerPrefix}${log.symbol} ${orderTypeLabel} Order Filled`,
      isTest,
    };
  }

  if (isPriceAlert) {
    const pairText = isCryptocapUsdtD(log.symbol) ? log.symbol : `${log.symbol}.P`;
    const alertKindTitle = isRectAlert
      ? 'Rectangle alert'
      : isTrendlineAlert
        ? 'Trendline alert'
        : 'Price alert';
    return {
      kind: 'price',
      headerTitle: `${alertKindTitle}${isTest ? ' [TEST]' : ''}: ${pairText}`,
      tfShort: '',
      pairs,
      detailLine: log.message.replace(/^\[TEST\]\s*/i, ''),
      note: cleanNote,
      timeFooter: formatAlertCloseTime(Date.parse(log.triggeredAt) || Date.now()),
      eventIds,
      ruleIds,
      ruleDisplayName,
      isTest,
    };
  }

  let dir: SmcDirection = log.direction ?? 'bullish';
  if (!log.direction) {
    if (/\bbearish\b|\bbear\b|\brsi_down\b|\bema_bear\b/i.test(log.message)) {
      dir = 'bearish';
    }
  }

  const tfRaw = log.timeframe || /\(([^)]+)\)/.exec(log.message)?.[1] || '1H';
  const tfHeader = TF_HEADER_LABELS[tfRaw] ?? TF_HEADER_LABELS[tfRaw.toLowerCase()] ?? tfRaw;
  const tfShort = TF_SHORT_LABELS[tfRaw] ?? TF_SHORT_LABELS[tfRaw.toLowerCase()] ?? tfRaw.toUpperCase();

  const evNames = eventIds.map((id) => formatAlertEventLabel(id)).join(' + ');
  let dirWord = '';
  if (eventIds.length > 0 && eventIds.every((e) => FIB_EVENTS.has(e))) {
    dirWord = dir === 'bullish' ? ' Bull wave' : ' Bear wave';
  } else if (eventIds.length > 0 && eventIds.every((e) => FIXED_DIRECTION_EVENTS.has(e))) {
    dirWord = '';
  } else {
    dirWord = dir === 'bullish' ? ' Bullish' : ' Bearish';
  }

  let mtfTag = '';
  if (eventIds.some((e) => MTF_EVENTS.has(e))) {
    const botTf = normBotTf(tfRaw);
    let htf = MTF_MAP[botTf];
    if (eventIds.length === 1 && eventIds[0] === 'mtf_pd_sweep') htf = '1d';
    else if (eventIds.length === 1 && eventIds[0] === 'mtf_pw_sweep') htf = '1w';
    else if (eventIds.length === 1 && eventIds[0] === 'mtf_pm_sweep') htf = 'M';
    if (htf) {
      const htfLabel = TF_HEADER_LABELS[htf] ?? htf;
      mtfTag = ` [${htfLabel}→${tfHeader}]`;
    }
  }

  const headerTitle = `# ${tfHeader} ${evNames}${dirWord}${mtfTag}${isTest ? ' [TEST]' : ''}:`;
  const timeFooter = log.closeTimeMs
    ? `Candle close: ${formatAlertCloseTime(log.closeTimeMs)}`
    : formatAlertCloseTime(Date.parse(log.triggeredAt) || Date.now());

  return {
    kind: dir,
    headerTitle,
    tfShort,
    pairs,
    detailLine: pairs.length === 0 ? log.message : null,
    note: cleanNote,
    timeFooter,
    eventIds,
    ruleIds,
    ruleDisplayName,
    isTest,
  };
}
