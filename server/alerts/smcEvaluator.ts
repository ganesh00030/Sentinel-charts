import {
  DEFAULT_RSI_CONFIG,
  type BybitInterval,
  type BybitKline,
  type SmcDirection,
  type SmcSentinelAlertRule,
  type SmcSentinelTimeframe,
} from '../../shared/types.ts';
import { computeEMA, computeRSI, computeRsiDivergences, type TimeValuePoint } from '../../src/chart/indicators.ts';
import { computeSmcAnalysis, extractPeriodLevels, type SmcSignalEvent } from '../../src/chart/smc.ts';

export const SMC_TF_TO_BYBIT: Record<SmcSentinelTimeframe, BybitInterval> = {
  '15m': '15',
  '30m': '30',
  '1H': '60',
  '2H': '120',
  '4H': '240',
  '6H': '360',
  '12H': '720',
  '1D': 'D',
  '1W': 'W',
  M: 'M',
};

export const BYBIT_TO_SMC_TF: Record<string, SmcSentinelTimeframe> = {
  '15': '15m',
  '30': '30m',
  '60': '1H',
  '120': '2H',
  '240': '4H',
  '360': '6H',
  '720': '12H',
  D: '1D',
  W: '1W',
  M: 'M',
};

export const SMC_TF_TO_BOT_TF: Record<string, string> = {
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
  '60': '1h',
  '1h': '1h',
  '1H': '1h',
  h1: '1h',
  '120': '2h',
  '2h': '2h',
  '2H': '2h',
  h2: '2h',
  '240': '4h',
  '4h': '4h',
  '4H': '4h',
  h4: '4h',
  '360': '6h',
  '6h': '6h',
  '6H': '6h',
  h6: '6h',
  '720': '12h',
  '12h': '12h',
  '12H': '12h',
  h12: '12h',
  D: '1d',
  d: '1d',
  '1d': '1d',
  '1D': '1d',
  W: '1w',
  w: '1w',
  '1w': '1w',
  '1W': '1w',
  M: 'M',
  '1M': 'M',
};

export const BOT_TF_TO_BYBIT: Record<string, BybitInterval> = {
  '1m': '1',
  '3m': '3',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '2h': '120',
  '4h': '240',
  '6h': '360',
  '12h': '720',
  '1d': 'D',
  '1w': 'W',
  M: 'M',
};

export const TF_MS_MAP: Record<string, number> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '6h': 21_600_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
  M: 2_592_000_000,
};

/** Exact smc_bot MTF mapping: LTF -> HTF */
export const SMC_MTF_MAP: Record<string, string> = {
  '15m': '4h',
  '1h': '1d',
  '4h': '1w',
  '1d': 'M',
};

export const SMC_MTF_EVENTS = new Set<string>([
  'htf_fvg_dtap',
  'htf_gap_dtap',
  'mtf_event_1',
  'mtf_pd_sweep',
  'mtf_pw_sweep',
  'mtf_pm_sweep',
  'mtf_ote',
]);

export const SMC_FIXED_DIRECTION = new Set<string>([
  'rsi_up',
  'rsi_down',
  'ema_cross_up',
  'ema_cross_down',
  'ema_bull',
  'ema_bear',
  'ema_above_200',
  'ema_below_200',
  'ema_above_20_50',
  'ema_below_20_50',
]);

/** Exact smc_bot EVENT_LABEL spelling */
export const SMC_EVENT_LABELS: Record<string, string> = {
  internal_choch: 'Internal CHoCH',
  internal_bos: 'Internal BOS',
  internal_bos_first: 'Internal 1st BOS',
  swing_choch: 'Swing CHoCH',
  swing_bos: 'Swing BOS',
  swing_bos_first: 'Swing 1st BOS',
  liquidity_sweep: 'Liquidity Sweep',
  cisd: 'CISD',
  cisd_after_sweep: 'CISD after Liquidity Sweep',
  fvg_tap: 'FVG tap',
  fvg_formed: 'New FVG',
  htf_fvg_dtap: 'HTF FVG D-Tap',
  htf_gap_dtap: 'HTF Gap D-Tap',
  mtf_event_1: 'MTF Event 1 (Core)',
  mtf_pd_sweep: 'PD Sweep (MTF)',
  mtf_pw_sweep: 'PW Sweep (MTF)',
  mtf_pm_sweep: 'PM Sweep (MTF)',
  mtf_ote: 'MTF OTE',
  rsi_up: 'RSI Up',
  rsi_down: 'RSI Down',
  rsi_div_structure_rsi: 'RSI Div + CH/BOS + RSI Up/Down',
  ema_touch: 'EMA200 Touch',
  ema_cross_up: 'EMA200 Cross Up',
  ema_cross_down: 'EMA200 Cross Down',
  ema_bull: 'EMA Bull (20/200)',
  ema_bear: 'EMA Bear (20/200)',
  ema_rsi_trend: 'EMA 20/50/200 + RSI Trend',
  ema_above_200: 'Price Above EMA 200',
  ema_below_200: 'Price Below EMA 200',
  ema_above_20_50: 'Price Above EMA 20 + EMA 50',
  ema_below_20_50: 'Price Below EMA 20 + EMA 50',
  internal_ob_tap: 'OB tap',
  internal_ob_tap_cisd: 'OB tap CISD',
  internal_ob_tap_choch: 'OB tap · CHoCH',
  internal_ob_tap_bos: 'OB tap · BOS',
  fib_tap_50: 'Fib 50 tap',
  fib_tap_62: 'Fib 62 tap',
  fib_tap_71: 'Fib 71 tap',
  fib_tap_79: 'Fib 79 tap',
  fib_zone: 'Fib 62–79 zone',
  fib_zone_reversal: 'Fib 62–79 · Sharp Reversal',
  three_drive: '3 Drive',
  three_drive_rsi: '3 Drive RSI',
};

/** Exact smc_bot CATEGORIES order & grouping */
const ORDERED_CATEGORIES: Array<{ key: string; events: string[] }> = [
  {
    key: 'structure',
    events: [
      'internal_choch',
      'internal_bos',
      'internal_bos_first',
      'swing_choch',
      'swing_bos',
      'swing_bos_first',
      'liquidity_sweep',
      'cisd',
      'cisd_after_sweep',
    ],
  },
  { key: 'fvg', events: ['fvg_tap', 'fvg_formed'] },
  {
    key: 'mtf',
    events: [
      'htf_fvg_dtap',
      'htf_gap_dtap',
      'mtf_event_1',
      'mtf_pd_sweep',
      'mtf_pw_sweep',
      'mtf_pm_sweep',
      'mtf_ote',
    ],
  },
  { key: 'rsi', events: ['rsi_up', 'rsi_down', 'rsi_div_structure_rsi'] },
  {
    key: 'ema',
    events: [
      'ema_touch',
      'ema_cross_up',
      'ema_cross_down',
      'ema_bull',
      'ema_bear',
      'ema_rsi_trend',
      'ema_above_200',
      'ema_below_200',
      'ema_above_20_50',
      'ema_below_20_50',
    ],
  },
  {
    key: 'ob',
    events: ['internal_ob_tap', 'internal_ob_tap_cisd', 'internal_ob_tap_choch', 'internal_ob_tap_bos'],
  },
  {
    key: 'fib',
    events: [
      'fib_tap_50',
      'fib_tap_62',
      'fib_tap_71',
      'fib_tap_79',
      'fib_zone',
      'fib_zone_reversal',
    ],
  },
  { key: 'three_drive', events: ['three_drive', 'three_drive_rsi'] },
];

export const SMC_CATEGORY_OF: Record<string, string> = {};
export const SMC_EVENT_ORDER: Record<string, number> = {};
{
  let idx = 0;
  for (const cat of ORDERED_CATEGORIES) {
    for (const ev of cat.events) {
      SMC_CATEGORY_OF[ev] = cat.key;
      SMC_EVENT_ORDER[ev] = idx;
      idx += 1;
    }
  }
}

export function normalizeBotTf(tf: string | undefined | null): string {
  const s = String(tf ?? '').trim();
  if (s === 'M' || s === '1M') return 'M';
  return SMC_TF_TO_BOT_TF[s] ?? SMC_TF_TO_BOT_TF[s.toLowerCase()] ?? '15m';
}

export function mapSmcTfToBybitInterval(tf: SmcSentinelTimeframe): BybitInterval {
  return SMC_TF_TO_BYBIT[tf] ?? '15';
}

/** Exact UTC candle close timestamp in ms (mirrors smc_bot's _close_ms) */
export function computeCandleCloseMs(openTimeSec: number, tf: string): number {
  const openMs = Math.round(openTimeSec * 1000);
  const botTf = normalizeBotTf(tf);
  if (botTf === 'M') {
    const dt = new Date(openMs);
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    return Date.UTC(m === 11 ? y + 1 : y, m === 11 ? 0 : m + 1, 1, 0, 0, 0, 0);
  }
  return openMs + (TF_MS_MAP[botTf] ?? 900_000);
}

/** Determine extra HTF / period Bybit intervals required to evaluate MTF rules on a given interval */
export function getRequiredExtraIntervalsForEvents(
  bybitInterval: BybitInterval,
  eventIds: string[]
): BybitInterval[] {
  const extras = new Set<BybitInterval>();
  const botTf = normalizeBotTf(bybitInterval);
  const htfBot = SMC_MTF_MAP[botTf];
  const hasHtfStrat = eventIds.some(
    (e) => e === 'htf_fvg_dtap' || e === 'htf_gap_dtap' || e === 'mtf_event_1' || e === 'mtf_ote'
  );
  if (hasHtfStrat && htfBot && BOT_TF_TO_BYBIT[htfBot]) {
    extras.add(BOT_TF_TO_BYBIT[htfBot]);
  }
  if (eventIds.includes('mtf_pd_sweep') && bybitInterval !== 'D') extras.add('D');
  if (eventIds.includes('mtf_pw_sweep') && bybitInterval !== 'W') extras.add('W');
  if (eventIds.includes('mtf_pm_sweep') && bybitInterval !== 'M') extras.add('M');
  return Array.from(extras);
}

export interface SmcSeriesEvent {
  barIndex: number;
  ts: number; // candle open time in seconds
  event: string;
  direction: SmcDirection;
}

export interface SmcMtfContext {
  htfKlines?: BybitKline[];
  dailyKlines?: BybitKline[];
  weeklyKlines?: BybitKline[];
  monthlyKlines?: BybitKline[];
}

export interface SmcRuleEvaluationHit {
  /** Primary matched rule (first matching rule, kept for backwards compatibility) */
  rule: SmcSentinelAlertRule;
  /** All user rules that matched this canonical (barTime, direction, combo) */
  matchedRules: SmcSentinelAlertRule[];
  direction: SmcDirection;
  /** Canonical sorted event combo matching smc_bot (e.g. ['internal_choch'] or ['internal_choch', 'rsi_up']) */
  matchedEvents: string[];
  comboKey: string;
  triggerPrice: number;
  barTime: number;
  closeTimeMs: number;
  message: string;
}

/**
 * Exact smc.py LegTracker for Swing Fib wave detection (swing_len=50, fallback adaptive)
 * plus single-TF Fib 62–79% Sharp Reversal (CHoCH / CISD) detection strictly on closed candles.
 */
function detectSwingFibSeriesEvents(
  klines: BybitKline[],
  smcEvents: Array<{ barIndex: number; event: string; direction: SmcDirection }> = []
): SmcSeriesEvent[] {
  const n = klines.length;
  if (n < 12) return [];
  const size = Math.min(50, Math.max(5, Math.floor((n - 2) / 3)));
  const out: SmcSeriesEvent[] = [];

  const chochCisdByBar = new Map<number, Set<SmcDirection>>();
  for (const ev of smcEvents) {
    if (
      ev.event === 'internal_choch' ||
      ev.event === 'swing_choch' ||
      ev.event === 'cisd' ||
      ev.event === 'cisd_after_sweep'
    ) {
      let dirs = chochCisdByBar.get(ev.barIndex);
      if (!dirs) {
        dirs = new Set<SmcDirection>();
        chochCisdByBar.set(ev.barIndex, dirs);
      }
      dirs.add(ev.direction);
    }
  }

  let prevLeg = -1;
  let hiIdx: number | null = null;
  let hiVal = 0;
  let loIdx: number | null = null;
  let loVal = 0;

  let wdir = 0; // +1 bull wave (lo -> hi), -1 bear wave (hi -> lo)
  let wa = 0;
  let wb = 0;
  let valid = false;
  let tapped = new Set<string>();
  let inZone = false;
  let lastZoneTapIdx: number | null = null;
  let lastZoneTapExtreme = 0;
  let reversalFiredForTap = false;

  const fibRatios: Array<[string, number]> = [
    ['fib_tap_50', 0.5],
    ['fib_tap_62', 0.618],
    ['fib_tap_71', 0.705],
    ['fib_tap_79', 0.786],
  ];

  for (let i = size; i < n; i += 1) {
    const p = i - size;
    let maxH = -Infinity;
    let minL = Infinity;
    for (let k = p + 1; k <= i; k += 1) {
      if (klines[k].high > maxH) maxH = klines[k].high;
      if (klines[k].low < minL) minL = klines[k].low;
    }

    let leg = prevLeg;
    if (klines[p].high > maxH) leg = 0;
    else if (klines[p].low < minL) leg = 1;

    let pivotKind: 'high' | 'low' | null = null;
    if (prevLeg !== -1 && leg !== prevLeg) {
      pivotKind = leg === 0 ? 'high' : 'low';
    }
    prevLeg = leg;

    if (pivotKind === 'high') {
      hiIdx = p;
      hiVal = klines[p].high;
      if (loIdx !== null && hiIdx > loIdx && hiVal > loVal) {
        wdir = 1;
        wa = loVal;
        wb = hiVal;
        valid = true;
        tapped = new Set();
        inZone = false;
        lastZoneTapIdx = null;
        lastZoneTapExtreme = 0;
        reversalFiredForTap = false;
        const zLo = wb - 0.786 * (wb - wa);
        const zHi = wb - 0.618 * (wb - wa);
        for (let k = hiIdx + 1; k < i; k += 1) {
          if (klines[k].low < wa || klines[k].high > wb) {
            valid = false;
            break;
          }
          for (const [name, ratio] of fibRatios) {
            const lvl = wb - ratio * (wb - wa);
            if (klines[k].low <= lvl && klines[k].high >= lvl) tapped.add(name);
          }
          if (klines[k].low <= zHi && klines[k].high >= zLo) {
            if (lastZoneTapIdx === null || k - lastZoneTapIdx > 6) {
              reversalFiredForTap = false;
            }
            lastZoneTapIdx = k;
            lastZoneTapExtreme = klines[k].low;
          }
        }
        if (i - 1 >= 0) {
          inZone = zLo <= klines[i - 1].close && klines[i - 1].close <= zHi;
        }
      }
    } else if (pivotKind === 'low') {
      loIdx = p;
      loVal = klines[p].low;
      if (hiIdx !== null && loIdx > hiIdx && hiVal > loVal) {
        wdir = -1;
        wa = hiVal;
        wb = loVal;
        valid = true;
        tapped = new Set();
        inZone = false;
        lastZoneTapIdx = null;
        lastZoneTapExtreme = 0;
        reversalFiredForTap = false;
        const zLo = wb + 0.618 * (wa - wb);
        const zHi = wb + 0.786 * (wa - wb);
        for (let k = loIdx + 1; k < i; k += 1) {
          if (klines[k].high > wa || klines[k].low < wb) {
            valid = false;
            break;
          }
          for (const [name, ratio] of fibRatios) {
            const lvl = wb + ratio * (wa - wb);
            if (klines[k].low <= lvl && klines[k].high >= lvl) tapped.add(name);
          }
          if (klines[k].low <= zHi && klines[k].high >= zLo) {
            if (lastZoneTapIdx === null || k - lastZoneTapIdx > 6) {
              reversalFiredForTap = false;
            }
            lastZoneTapIdx = k;
            lastZoneTapExtreme = klines[k].high;
          }
        }
        if (i - 1 >= 0) {
          inZone = zLo <= klines[i - 1].close && klines[i - 1].close <= zHi;
        }
      }
    }

    if (!valid || wdir === 0) continue;

    const kBar = klines[i];
    if (wdir === 1 && (kBar.low < wa || kBar.high > wb)) {
      valid = false;
      continue;
    }
    if (wdir === -1 && (kBar.high > wa || kBar.low < wb)) {
      valid = false;
      continue;
    }

    const dir: SmcDirection = wdir === 1 ? 'bullish' : 'bearish';
    const span = Math.abs(wb - wa);
    for (const [name, ratio] of fibRatios) {
      if (tapped.has(name)) continue;
      const lvl = wdir === 1 ? wb - ratio * span : wb + ratio * span;
      if (kBar.low <= lvl && kBar.high >= lvl) {
        tapped.add(name);
        out.push({ barIndex: i, ts: kBar.time, event: name, direction: dir });
      }
    }

    const zLo = wdir === 1 ? wb - 0.786 * span : wb + 0.618 * span;
    const zHi = wdir === 1 ? wb - 0.618 * span : wb + 0.786 * span;
    const touchedZone = kBar.low <= zHi && kBar.high >= zLo;
    if (touchedZone) {
      if (lastZoneTapIdx === null || i - lastZoneTapIdx > 6) {
        reversalFiredForTap = false;
      }
      lastZoneTapIdx = i;
      lastZoneTapExtreme = wdir === 1 ? kBar.low : kBar.high;
    }

    const nowIn = zLo <= kBar.close && kBar.close <= zHi;
    if (nowIn && !inZone) {
      out.push({ barIndex: i, ts: kBar.time, event: 'fib_zone', direction: dir });
    }
    inZone = nowIn;

    // Single-TF Fib 62-79% Sharp Reversal: price tapped 62-79 zone within last 6 bars
    // and closed with a sharp directional displacement candle firing CHoCH or CISD.
    if (
      !reversalFiredForTap &&
      lastZoneTapIdx !== null &&
      i - lastZoneTapIdx <= 6 &&
      chochCisdByBar.get(i)?.has(dir)
    ) {
      const range = Math.max(kBar.high - kBar.low, 1e-12);
      const body = Math.abs(kBar.close - kBar.open);
      const bodyRatio = body / range;
      const isSharpBull =
        wdir === 1 &&
        kBar.close > kBar.open &&
        kBar.close > lastZoneTapExtreme &&
        (bodyRatio >= 0.4 || kBar.close >= zHi);
      const isSharpBear =
        wdir === -1 &&
        kBar.close < kBar.open &&
        kBar.close < lastZoneTapExtreme &&
        (bodyRatio >= 0.4 || kBar.close <= zLo);
      if (isSharpBull || isSharpBear) {
        reversalFiredForTap = true;
        out.push({ barIndex: i, ts: kBar.time, event: 'fib_zone_reversal', direction: dir });
      }
    }
  }

  return out;
}

/**
 * Single-TF 3-Drive & 3-Drive RSI Sharp Turn Reversal detector (strictly causal, zero lookahead):
 * - Tracks 3-Drive exhaustion patterns on the current timeframe using the exact LegTracker(5) swing pivots
 *   and Wilder RSI(14) divergence across Drives 1 -> 2 -> 3.
 * - Supports BOTH immediate sharp V-turns after Drive 3 prints (5 confirmed pivots + live Drive-3 extreme)
 *   AND post-pivot reversals after the 6th pivot confirms, without ever firing twice for the same setup.
 * - Triggers ONLY on a closed candle printing a sharp directional CHoCH or CISD (`internal_choch`,
 *   `swing_choch`, `cisd`, `cisd_after_sweep`) within 0-10 bars of the Drive 3 extreme.
 */
function detectThreeDriveReversalSeriesEvents(
  klines: BybitKline[],
  smcEvents: SmcSignalEvent[]
): SmcSeriesEvent[] {
  const n = klines.length;
  if (n < 16) return [];

  const chochCisdByBar = new Map<number, Set<SmcDirection>>();
  for (const ev of smcEvents) {
    if (
      ev.event === 'internal_choch' ||
      ev.event === 'swing_choch' ||
      ev.event === 'cisd' ||
      ev.event === 'cisd_after_sweep'
    ) {
      let set = chochCisdByBar.get(ev.barIndex);
      if (!set) {
        set = new Set<SmcDirection>();
        chochCisdByBar.set(ev.barIndex, set);
      }
      set.add(ev.direction);
    }
  }
  if (chochCisdByBar.size === 0) return [];

  const rsiArr = new Array<number>(n).fill(Number.NaN);
  const idxByTime = new Map<number, number>();
  for (let i = 0; i < n; i += 1) idxByTime.set(klines[i].time, i);
  for (const pt of computeRSI(klines, 14)) {
    const idx = idxByTime.get(pt.time);
    if (idx !== undefined) rsiArr[idx] = pt.value;
  }

  const tdLen = Math.min(5, Math.max(2, Math.floor(n / 8)));
  const hist: Array<{ kind: 'high' | 'low'; barIndex: number; price: number }> = [];
  let tdLeg = 0;

  interface PendingThreeDrive {
    anchorIdx: number;
    d3Idx: number;
    d3Extreme: number;
    hasRsiDiv: boolean;
  }

  let pendingBull: PendingThreeDrive | null = null;
  let pendingBear: PendingThreeDrive | null = null;
  const firedAnchors = new Set<string>();
  const MAX_TURN_BARS = 10;
  const out: SmcSeriesEvent[] = [];

  for (let i = 0; i < n; i += 1) {
    let addedPivot = false;
    if (i >= tdLen) {
      const p = i - tdLen;
      let maxAfter = -Infinity;
      let minAfter = Infinity;
      for (let k = p + 1; k <= i; k += 1) {
        if (klines[k].high > maxAfter) maxAfter = klines[k].high;
        if (klines[k].low < minAfter) minAfter = klines[k].low;
      }
      const prev = tdLeg;
      if (klines[p].high > maxAfter) tdLeg = 0;
      else if (klines[p].low < minAfter) tdLeg = 1;
      const change = tdLeg - prev;
      if (change === 1) {
        hist.push({ kind: 'low', barIndex: p, price: klines[p].low });
        if (hist.length > 12) hist.shift();
        addedPivot = true;
      } else if (change === -1) {
        hist.push({ kind: 'high', barIndex: p, price: klines[p].high });
        if (hist.length > 12) hist.shift();
        addedPivot = true;
      }
    }

    // Path A: Confirmed 6-pivot 3-Drive pattern
    if (addedPivot && hist.length >= 6) {
      const k6 = hist.slice(-6);
      const px = k6.map((x) => x.price);
      const ix = k6.map((x) => x.barIndex);
      const last = k6[5];
      const r1 = rsiArr[ix[1]];
      const r2 = rsiArr[ix[3]];
      const r3 = rsiArr[ix[5]];
      const rsiReady = Number.isFinite(r1) && Number.isFinite(r2) && Number.isFinite(r3);

      if (last.kind === 'low') {
        const ok = px[0] > px[2] && px[2] > px[4] && px[1] > px[3] && px[3] > px[5];
        if (ok && !firedAnchors.has(`bullish:${ix[4]}`)) {
          pendingBull = {
            anchorIdx: ix[4],
            d3Idx: ix[5],
            d3Extreme: px[5],
            hasRsiDiv: rsiReady && r1 < r2 && r2 < r3,
          };
        }
      } else {
        const ok = px[0] < px[2] && px[2] < px[4] && px[1] < px[3] && px[3] < px[5];
        if (ok && !firedAnchors.has(`bearish:${ix[4]}`)) {
          pendingBear = {
            anchorIdx: ix[4],
            d3Idx: ix[5],
            d3Extreme: px[5],
            hasRsiDiv: rsiReady && r1 > r2 && r2 > r3,
          };
        }
      }
    }

    // Path B: Confirmed 5-pivot structure + live Drive-3 extreme (catches sharp V-turns before tdLen lag)
    if (hist.length >= 5) {
      const k5 = hist.slice(-5);
      const px = k5.map((x) => x.price);
      const ix = k5.map((x) => x.barIndex);

      if (
        k5[4].kind === 'high' &&
        px[0] > px[2] &&
        px[2] > px[4] &&
        px[1] > px[3] &&
        !firedAnchors.has(`bullish:${ix[4]}`)
      ) {
        let minL = Infinity;
        let minIdx = -1;
        let brokeHighBeforeD3 = false;
        for (let k = ix[4] + 1; k <= i; k += 1) {
          if (klines[k].low < minL) {
            minL = klines[k].low;
            minIdx = k;
          }
          if (minL >= px[3] && klines[k].high > px[4]) {
            brokeHighBeforeD3 = true;
            break;
          }
        }
        if (!brokeHighBeforeD3 && minIdx >= 0 && minL < px[3]) {
          const r1 = rsiArr[ix[1]];
          const r2 = rsiArr[ix[3]];
          const r3 = rsiArr[minIdx];
          const hasDiv =
            Number.isFinite(r1) && Number.isFinite(r2) && Number.isFinite(r3) && r1 < r2 && r2 < r3;
          pendingBull = {
            anchorIdx: ix[4],
            d3Idx: minIdx,
            d3Extreme: minL,
            hasRsiDiv: hasDiv,
          };
        }
      } else if (
        k5[4].kind === 'low' &&
        px[0] < px[2] &&
        px[2] < px[4] &&
        px[1] < px[3] &&
        !firedAnchors.has(`bearish:${ix[4]}`)
      ) {
        let maxH = -Infinity;
        let maxIdx = -1;
        let brokeLowBeforeD3 = false;
        for (let k = ix[4] + 1; k <= i; k += 1) {
          if (klines[k].high > maxH) {
            maxH = klines[k].high;
            maxIdx = k;
          }
          if (maxH <= px[3] && klines[k].low < px[4]) {
            brokeLowBeforeD3 = true;
            break;
          }
        }
        if (!brokeLowBeforeD3 && maxIdx >= 0 && maxH > px[3]) {
          const r1 = rsiArr[ix[1]];
          const r2 = rsiArr[ix[3]];
          const r3 = rsiArr[maxIdx];
          const hasDiv =
            Number.isFinite(r1) && Number.isFinite(r2) && Number.isFinite(r3) && r1 > r2 && r2 > r3;
          pendingBear = {
            anchorIdx: ix[4],
            d3Idx: maxIdx,
            d3Extreme: maxH,
            hasRsiDiv: hasDiv,
          };
        }
      }
    }

    const kBar = klines[i];
    const range = Math.max(kBar.high - kBar.low, 1e-12);
    const bodyRatio = Math.abs(kBar.close - kBar.open) / range;

    // Evaluate Bullish 3-Drive sharp CHoCH / CISD reversal
    if (pendingBull) {
      if (
        i - pendingBull.d3Idx > MAX_TURN_BARS ||
        (i > pendingBull.d3Idx && kBar.close < pendingBull.d3Extreme)
      ) {
        pendingBull = null;
      } else if (
        !firedAnchors.has(`bullish:${pendingBull.anchorIdx}`) &&
        i >= pendingBull.d3Idx &&
        chochCisdByBar.get(i)?.has('bullish')
      ) {
        const d3Bar = klines[pendingBull.d3Idx];
        const isSharp =
          kBar.close > kBar.open &&
          kBar.close > pendingBull.d3Extreme &&
          (bodyRatio >= 0.4 || kBar.close >= d3Bar.high);
        if (isSharp) {
          firedAnchors.add(`bullish:${pendingBull.anchorIdx}`);
          if (pendingBull.hasRsiDiv) {
            out.push({ barIndex: i, ts: kBar.time, event: 'three_drive_rsi', direction: 'bullish' });
          }
          out.push({ barIndex: i, ts: kBar.time, event: 'three_drive', direction: 'bullish' });
          pendingBull = null;
        }
      }
    }

    // Evaluate Bearish 3-Drive sharp CHoCH / CISD reversal
    if (pendingBear) {
      if (
        i - pendingBear.d3Idx > MAX_TURN_BARS ||
        (i > pendingBear.d3Idx && kBar.close > pendingBear.d3Extreme)
      ) {
        pendingBear = null;
      } else if (
        !firedAnchors.has(`bearish:${pendingBear.anchorIdx}`) &&
        i >= pendingBear.d3Idx &&
        chochCisdByBar.get(i)?.has('bearish')
      ) {
        const d3Bar = klines[pendingBear.d3Idx];
        const isSharp =
          kBar.close < kBar.open &&
          kBar.close < pendingBear.d3Extreme &&
          (bodyRatio >= 0.4 || kBar.close <= d3Bar.low);
        if (isSharp) {
          firedAnchors.add(`bearish:${pendingBear.anchorIdx}`);
          if (pendingBear.hasRsiDiv) {
            out.push({ barIndex: i, ts: kBar.time, event: 'three_drive_rsi', direction: 'bearish' });
          }
          out.push({ barIndex: i, ts: kBar.time, event: 'three_drive', direction: 'bearish' });
          pendingBear = null;
        }
      }
    }
  }

  return out;
}

/**
 * Single-TF OB Tap + Sharp Turn CISD detector (strictly causal, zero lookahead):
 * - Watches every unmitigated internal Order Block tap (`internal_ob_tap`) on the current timeframe.
 * - If price holds the OB (never closes beyond the OB outer boundary) and within 0-6 bars closes
 *   with a sharp directional CISD (`cisd` or `cisd_after_sweep`), emits `internal_ob_tap_cisd` once.
 */
function detectObTapCisdSeriesEvents(
  klines: BybitKline[],
  smcEvents: SmcSignalEvent[]
): SmcSeriesEvent[] {
  const n = klines.length;
  if (n < 16) return [];

  const cisdByBar = new Map<number, Set<SmcDirection>>();
  const tapsByBar = new Map<
    number,
    Array<{ direction: SmcDirection; top?: number; bottom?: number }>
  >();

  for (const ev of smcEvents) {
    if (ev.event === 'cisd' || ev.event === 'cisd_after_sweep') {
      let set = cisdByBar.get(ev.barIndex);
      if (!set) {
        set = new Set<SmcDirection>();
        cisdByBar.set(ev.barIndex, set);
      }
      set.add(ev.direction);
    } else if (ev.event === 'internal_ob_tap') {
      let list = tapsByBar.get(ev.barIndex);
      if (!list) {
        list = [];
        tapsByBar.set(ev.barIndex, list);
      }
      list.push({ direction: ev.direction, top: ev.top, bottom: ev.bottom });
    }
  }

  if (cisdByBar.size === 0 || tapsByBar.size === 0) return [];

  interface PendingObTap {
    tapIdx: number;
    direction: SmcDirection;
    top?: number;
    bottom?: number;
    tapExtreme: number;
    consumed: boolean;
  }

  const MAX_TURN_BARS = 6;
  let pending: PendingObTap[] = [];
  const out: SmcSeriesEvent[] = [];

  for (let i = 0; i < n; i += 1) {
    const kBar = klines[i];
    const newTaps = tapsByBar.get(i);
    if (newTaps) {
      for (const tap of newTaps) {
        pending.push({
          tapIdx: i,
          direction: tap.direction,
          top: tap.top,
          bottom: tap.bottom,
          tapExtreme: tap.direction === 'bullish' ? kBar.low : kBar.high,
          consumed: false,
        });
      }
    }

    if (pending.length === 0) continue;

    // Expire old taps, invalidate if candle closes beyond OB outer boundary, and track deepest wick inside OB
    pending = pending.filter((tap) => {
      if (tap.consumed) return false;
      if (i - tap.tapIdx > MAX_TURN_BARS) return false;
      if (tap.direction === 'bullish') {
        if (tap.bottom !== undefined && kBar.close < tap.bottom) return false;
        if (kBar.low < tap.tapExtreme) tap.tapExtreme = kBar.low;
      } else {
        if (tap.top !== undefined && kBar.close > tap.top) return false;
        if (kBar.high > tap.tapExtreme) tap.tapExtreme = kBar.high;
      }
      return true;
    });

    const barCisdDirs = cisdByBar.get(i);
    if (!barCisdDirs || barCisdDirs.size === 0) continue;

    const range = Math.max(kBar.high - kBar.low, 1e-12);
    const bodyRatio = Math.abs(kBar.close - kBar.open) / range;

    for (const dir of ['bullish', 'bearish'] as const) {
      if (!barCisdDirs.has(dir)) continue;
      const matchingTaps = pending.filter((t) => !t.consumed && t.direction === dir);
      if (matchingTaps.length === 0) continue;

      const isSharp = matchingTaps.some((tap) =>
        dir === 'bullish'
          ? kBar.close > kBar.open &&
            kBar.close > tap.tapExtreme &&
            (bodyRatio >= 0.4 || (tap.top !== undefined && kBar.close >= tap.top))
          : kBar.close < kBar.open &&
            kBar.close < tap.tapExtreme &&
            (bodyRatio >= 0.4 || (tap.bottom !== undefined && kBar.close <= tap.bottom))
      );

      if (isSharp) {
        out.push({ barIndex: i, ts: kBar.time, event: 'internal_ob_tap_cisd', direction: dir });
        for (const tap of matchingTaps) {
          tap.consumed = true;
        }
      }
    }
  }

  return out;
}

/**
 * Exact smc.py Wilder RSI(14) regime state machine + EMA 20 / 200 touch & cross across full series
 */
function detectRsiAndEmaSeriesEvents(klines: BybitKline[]): {
  events: SmcSeriesEvent[];
  ema200AboveClose: boolean | null;
  rsi14: TimeValuePoint[];
} {
  const out: SmcSeriesEvent[] = [];
  const n = klines.length;
  const idxByTime = new Map<number, number>();
  for (let i = 0; i < n; i += 1) idxByTime.set(klines[i].time, i);

  // 1. Wilder RSI-14 state machine (exact smc.py:388-398)
  const rsi14 = computeRSI(klines, 14);
  const rsi14Arr = new Array<number>(n).fill(Number.NaN);
  let rsiZone = 0; // -1 = below 40, +1 = above 60
  for (const pt of rsi14) {
    const barIndex = idxByTime.get(pt.time);
    if (barIndex === undefined) continue;
    const r = pt.value;
    rsi14Arr[barIndex] = r;
    if (r > 60) {
      if (rsiZone === -1) {
        out.push({ barIndex, ts: pt.time, event: 'rsi_up', direction: 'bullish' });
      }
      rsiZone = 1;
    } else if (r < 40) {
      if (rsiZone === 1) {
        out.push({ barIndex, ts: pt.time, event: 'rsi_down', direction: 'bearish' });
      }
      rsiZone = -1;
    }
  }

  // 2. EMA 20 / 50 / 200 touch, cross, and EMA 20/50/200 + RSI(14) trend pullback (exact backtester.ts rules)
  let ema200AboveClose: boolean | null = null;
  const ema200Pts = computeEMA(klines, 200);
  const ema50Pts = computeEMA(klines, 50);
  const ema20Pts = computeEMA(klines, 20);
  const ema200Arr = new Array<number>(n).fill(Number.NaN);
  const ema50Arr = new Array<number>(n).fill(Number.NaN);
  const ema20Arr = new Array<number>(n).fill(Number.NaN);

  for (const p of ema200Pts) {
    const idx = idxByTime.get(p.time);
    if (idx !== undefined) ema200Arr[idx] = p.value;
  }
  for (const p of ema50Pts) {
    const idx = idxByTime.get(p.time);
    if (idx !== undefined) ema50Arr[idx] = p.value;
  }
  for (const p of ema20Pts) {
    const idx = idxByTime.get(p.time);
    if (idx !== undefined) ema20Arr[idx] = p.value;
  }

  if (n > 0 && Number.isFinite(ema200Arr[n - 1])) {
    ema200AboveClose = klines[n - 1].close >= ema200Arr[n - 1];
  }

  // Price position state events (evaluated independently so EMA 20+50 works before EMA 200 warms up)
  const priceEps = (ref: number): number => Math.max(1e-12, Math.abs(ref) * 1e-12);
  for (let i = 0; i < n; i += 1) {
    const cur = klines[i];
    const e200 = ema200Arr[i];
    if (Number.isFinite(e200)) {
      const eps200 = priceEps(e200);
      if (cur.close > e200 + eps200) {
        out.push({ barIndex: i, ts: cur.time, event: 'ema_above_200', direction: 'bullish' });
      } else if (cur.close < e200 - eps200) {
        out.push({ barIndex: i, ts: cur.time, event: 'ema_below_200', direction: 'bearish' });
      }
    }

    const e20 = ema20Arr[i];
    const e50 = ema50Arr[i];
    if (Number.isFinite(e20) && Number.isFinite(e50)) {
      const eps20 = priceEps(e20);
      const eps50 = priceEps(e50);
      if (cur.close > e20 + eps20 && cur.close > e50 + eps50) {
        out.push({ barIndex: i, ts: cur.time, event: 'ema_above_20_50', direction: 'bullish' });
      } else if (cur.close < e20 - eps20 && cur.close < e50 - eps50) {
        out.push({ barIndex: i, ts: cur.time, event: 'ema_below_20_50', direction: 'bearish' });
      }
    }
  }

  for (let i = 1; i < n; i += 1) {
    const e = ema200Arr[i];
    const ep = ema200Arr[i - 1];
    if (!Number.isFinite(e) || !Number.isFinite(ep)) continue;
    const cur = klines[i];
    const prv = klines[i - 1];

    // Touch EMA200 strictly on entry (not already touching on previous candle)
    if (
      cur.low <= e &&
      e <= cur.high &&
      !(prv.low <= ep && ep <= prv.high)
    ) {
      if (prv.close > ep && cur.close > e) {
        out.push({ barIndex: i, ts: cur.time, event: 'ema_touch', direction: 'bullish' });
      } else if (prv.close < ep && cur.close < e) {
        out.push({ barIndex: i, ts: cur.time, event: 'ema_touch', direction: 'bearish' });
      }
    }

    if (prv.close <= ep && cur.close > e) {
      out.push({ barIndex: i, ts: cur.time, event: 'ema_cross_up', direction: 'bullish' });
    } else if (prv.close >= ep && cur.close < e) {
      out.push({ barIndex: i, ts: cur.time, event: 'ema_cross_down', direction: 'bearish' });
    }

    const e20 = ema20Arr[i];
    const e20p = ema20Arr[i - 1];
    if (Number.isFinite(e20) && Number.isFinite(e20p)) {
      if (e20p <= ep && e20 > e) {
        out.push({ barIndex: i, ts: cur.time, event: 'ema_bull', direction: 'bullish' });
      } else if (e20p >= ep && e20 < e) {
        out.push({ barIndex: i, ts: cur.time, event: 'ema_bear', direction: 'bearish' });
      }
    }

    // EMA 20/50/200 + Wilder RSI(14) trend pullback (matches src/chart/backtester.ts ema_rsi_trend)
    const e50 = ema50Arr[i];
    const rsi = rsi14Arr[i];
    const prevRsi = rsi14Arr[i - 1];
    if (
      Number.isFinite(e20) &&
      Number.isFinite(e50) &&
      Number.isFinite(rsi) &&
      Number.isFinite(prevRsi)
    ) {
      const bullTrend = e20 > e50 && cur.close > e;
      const bearTrend = e20 < e50 && cur.close < e;
      if (bullTrend && prevRsi < 48 && rsi >= 48 && cur.close > cur.open) {
        out.push({ barIndex: i, ts: cur.time, event: 'ema_rsi_trend', direction: 'bullish' });
      } else if (bearTrend && prevRsi > 52 && rsi <= 52 && cur.close < cur.open) {
        out.push({ barIndex: i, ts: cur.time, event: 'ema_rsi_trend', direction: 'bearish' });
      }
    }
  }

  return { events: out, ema200AboveClose, rsi14 };
}

const RSI_DIV_STRUCTURE_MAX_BARS = 60;
const RSI_DIV_STRUCTURE_EVENTS = new Set<string>([
  'internal_choch',
  'internal_bos_first',
  'internal_bos',
]);

/**
 * Strictly causal, non-repainting composite event:
 * 1) Regular RSI-14 divergence confirmed at closed bar `endBarIdx + lookback`
 *    (matching chart DEFAULT_RSI_CONFIG.divLookback / divSensitivity).
 * 2) Price does NOT close beyond the divergence pivot extreme before the break bar.
 * 3) Matching `rsi_up` (bullish) or `rsi_down` (bearish) 60/40 cross fires between
 *    the divergence 2nd pivot and the structure-break bar (inclusive).
 * 4) Fires strictly on the closed `internal_choch` / `internal_bos_first` / `internal_bos`
 *    candle close (deduplicated per `(barIndex, direction)`).
 */
export function detectRsiDivStructureSeriesEvents(params: {
  klines: BybitKline[];
  rsi14: TimeValuePoint[];
  smcEvents: ReadonlyArray<Pick<SmcSeriesEvent, 'barIndex' | 'ts' | 'event' | 'direction'>>;
  rsiEvents: ReadonlyArray<Pick<SmcSeriesEvent, 'barIndex' | 'event' | 'direction'>>;
  lookback?: number;
  sensitivity?: number;
  maxBarsAfterDiv?: number;
}): SmcSeriesEvent[] {
  const {
    klines,
    rsi14,
    smcEvents,
    rsiEvents,
    lookback = DEFAULT_RSI_CONFIG.divLookback,
    sensitivity = DEFAULT_RSI_CONFIG.divSensitivity,
    maxBarsAfterDiv = RSI_DIV_STRUCTURE_MAX_BARS,
  } = params;
  const n = klines.length;
  if (n < 15 || rsi14.length < 10) return [];

  const lb = Math.max(2, Math.min(20, Math.round(lookback)));
  const divergences = computeRsiDivergences(klines, rsi14, lb, sensitivity);
  if (divergences.length === 0) return [];

  const idxByTime = new Map<number, number>();
  for (let i = 0; i < n; i += 1) idxByTime.set(klines[i].time, i);

  interface ConfirmedDiv {
    direction: SmcDirection;
    endBarIdx: number;
    confirmBarIdx: number;
    endPrice: number;
  }

  const confirmedDivs: ConfirmedDiv[] = [];
  for (const d of divergences) {
    const endBarIdx = idxByTime.get(d.endTime);
    if (endBarIdx === undefined) continue;
    const confirmBarIdx = endBarIdx + lb;
    if (confirmBarIdx >= n) continue;
    confirmedDivs.push({
      direction: d.direction === 'bull' ? 'bullish' : 'bearish',
      endBarIdx,
      confirmBarIdx,
      endPrice: d.endPrice,
    });
  }
  if (confirmedDivs.length === 0) return [];

  const rsiUpBars: number[] = [];
  const rsiDownBars: number[] = [];
  for (const ev of rsiEvents) {
    if (ev.event === 'rsi_up' && ev.direction === 'bullish') {
      rsiUpBars.push(ev.barIndex);
    } else if (ev.event === 'rsi_down' && ev.direction === 'bearish') {
      rsiDownBars.push(ev.barIndex);
    }
  }
  if (rsiUpBars.length === 0 && rsiDownBars.length === 0) return [];

  const structureBars = new Map<string, { barIndex: number; ts: number; direction: SmcDirection }>();
  for (const ev of smcEvents) {
    if (!RSI_DIV_STRUCTURE_EVENTS.has(ev.event)) continue;
    const key = `${ev.barIndex}:${ev.direction}`;
    if (!structureBars.has(key)) {
      structureBars.set(key, { barIndex: ev.barIndex, ts: ev.ts, direction: ev.direction });
    }
  }
  if (structureBars.size === 0) return [];

  const hasRsiSignalInRange = (dir: SmcDirection, fromIdx: number, toIdx: number): boolean => {
    const arr = dir === 'bullish' ? rsiUpBars : rsiDownBars;
    for (let i = 0; i < arr.length; i += 1) {
      const idx = arr[i];
      if (idx >= fromIdx && idx <= toIdx) return true;
    }
    return false;
  };

  const isDivIntact = (div: ConfirmedDiv, breakIdx: number): boolean => {
    for (let k = div.endBarIdx + 1; k <= breakIdx; k += 1) {
      if (div.direction === 'bullish') {
        if (klines[k].close < div.endPrice) return false;
      } else {
        if (klines[k].close > div.endPrice) return false;
      }
    }
    return true;
  };

  const out: SmcSeriesEvent[] = [];
  const sortedBreaks = Array.from(structureBars.values()).sort((a, b) => a.barIndex - b.barIndex);
  for (const brk of sortedBreaks) {
    let matched = false;
    for (let i = confirmedDivs.length - 1; i >= 0; i -= 1) {
      const div = confirmedDivs[i];
      if (div.direction !== brk.direction) continue;
      if (div.confirmBarIdx > brk.barIndex) continue;
      if (brk.barIndex - div.endBarIdx > maxBarsAfterDiv) continue;
      if (!isDivIntact(div, brk.barIndex)) continue;
      if (!hasRsiSignalInRange(brk.direction, div.endBarIdx, brk.barIndex)) continue;
      matched = true;
      break;
    }
    if (matched) {
      out.push({
        barIndex: brk.barIndex,
        ts: brk.ts,
        event: 'rsi_div_structure_rsi',
        direction: brk.direction,
      });
    }
  }

  return out;
}

/**
 * Zero-lookahead MTF Strategies evaluated on the latest confirmed LTF bar
 * Mirrors smc_bot's run_mtf_strategies (HTF FVG D-Tap, HTF Gap D-Tap, MTF Event 1,
 * PD/PW/PM Sweeps with LTF CHoCH/CISD confirmation, and MTF OTE).
 */
function detectLatestMtfStrategyEvents(params: {
  klines: BybitKline[];
  timeframeLabel: SmcSentinelTimeframe;
  ltfSmc: ReturnType<typeof computeSmcAnalysis>;
  mtfContext?: SmcMtfContext;
}): SmcSeriesEvent[] {
  const { klines, timeframeLabel, ltfSmc, mtfContext } = params;
  const n = klines.length;
  if (n < 15) return [];
  const lastIdx = n - 1;
  const latest = klines[lastIdx];
  const out: SmcSeriesEvent[] = [];

  const ltfEventsLast = ltfSmc.events.filter((e) => e.barIndex === lastIdx);
  const isLtfChochOrCisd = (event: string): boolean =>
    event === 'internal_choch' ||
    event === 'swing_choch' ||
    event === 'cisd' ||
    event === 'cisd_after_sweep';
  const hasBullConfirm = ltfEventsLast.some(
    (e) => e.direction === 'bullish' && isLtfChochOrCisd(e.event)
  );
  const hasBearConfirm = ltfEventsLast.some(
    (e) => e.direction === 'bearish' && isLtfChochOrCisd(e.event)
  );

  // Filter closed HTF candles strictly prior to or closing on latest LTF bar close (zero lookahead)
  const botTf = normalizeBotTf(timeframeLabel);
  const ltfCloseMs = computeCandleCloseMs(latest.time, botTf);
  const ltfOpenMs = latest.startTimeMs > 0 ? latest.startTimeMs : latest.time * 1000;
  const htfBotTf = SMC_MTF_MAP[botTf];

  const closedBefore = (bars: BybitKline[] | undefined, barTf: string, maxCloseMs = ltfCloseMs): BybitKline[] => {
    if (!bars || bars.length === 0) return [];
    return bars.filter((b) => computeCandleCloseMs(b.time, barTf) <= maxCloseMs);
  };

  // 1. PD / PW / PM Sweep (MTF): sweep of strictly prior completed period High/Low + LTF CHoCH/CISD on lastIdx.
  // Using ltfOpenMs avoids self-comparing 1D/1W/M bars (and the final LTF bar of a period) against the period that just ended.
  const checkPeriodSweepMtf = (
    periodBars: BybitKline[] | undefined,
    periodTf: string,
    eventId: string
  ) => {
    const closedPeriod = closedBefore(periodBars, periodTf, ltfOpenMs);
    if (closedPeriod.length < 1) return;
    const prevPeriod = closedPeriod[closedPeriod.length - 1];
    const prevPeriodCloseMs = computeCandleCloseMs(prevPeriod.time, periodTf);
    const pHigh = prevPeriod.high;
    const pLow = prevPeriod.low;
    const lookStart = Math.max(0, lastIdx - 12);

    let sweptHigh = false;
    let sweptLow = false;
    for (let i = lookStart; i <= lastIdx; i += 1) {
      if (klines[i].time * 1000 < prevPeriodCloseMs) continue;
      if (klines[i].high > pHigh && klines[i].close < pHigh) sweptHigh = true;
      if (klines[i].low < pLow && klines[i].close > pLow) sweptLow = true;
    }

    if (sweptLow && hasBullConfirm) {
      out.push({ barIndex: lastIdx, ts: latest.time, event: eventId, direction: 'bullish' });
    }
    if (sweptHigh && hasBearConfirm) {
      out.push({ barIndex: lastIdx, ts: latest.time, event: eventId, direction: 'bearish' });
    }
  };

  checkPeriodSweepMtf(mtfContext?.dailyKlines, '1d', 'mtf_pd_sweep');
  checkPeriodSweepMtf(mtfContext?.weeklyKlines, '1w', 'mtf_pw_sweep');
  checkPeriodSweepMtf(mtfContext?.monthlyKlines, 'M', 'mtf_pm_sweep');

  // 2. HTF FVG D-Tap, HTF Gap D-Tap, MTF Event 1, MTF OTE
  const closedHtf = htfBotTf ? closedBefore(mtfContext?.htfKlines, htfBotTf) : [];
  if (closedHtf.length >= 10 && htfBotTf) {
    const htfSmc = computeSmcAnalysis(closedHtf, [], { mode: 'historical' });

    // Synthesize the currently forming HTF bar strictly from already-closed LTF candles up to ltfCloseMs
    // (zero lookahead / non-repainting) so a 2nd tap inside a live HTF candle fires immediately on LTF CHoCH/CISD.
    const lastClosedHtf = closedHtf[closedHtf.length - 1];
    const lastClosedHtfCloseMs = computeCandleCloseMs(lastClosedHtf.time, htfBotTf);
    const activeHtfBar = (mtfContext?.htfKlines ?? []).find(
      (b) => b.time * 1000 < ltfCloseMs && computeCandleCloseMs(b.time, htfBotTf) > ltfCloseMs
    );
    const formingHtfOpenSec = activeHtfBar
      ? activeHtfBar.time
      : Math.floor(lastClosedHtfCloseMs / 1000);

    let formingHtfBar: BybitKline | null = null;
    if (ltfCloseMs > lastClosedHtfCloseMs) {
      let fOpen = 0;
      let fHigh = -Infinity;
      let fLow = Infinity;
      let fClose = 0;
      let fVol = 0;
      let fTurnover = 0;
      let count = 0;
      for (let i = 0; i <= lastIdx; i += 1) {
        const lb = klines[i];
        if (lb.time < formingHtfOpenSec) continue;
        if (computeCandleCloseMs(lb.time, botTf) > ltfCloseMs) break;
        if (count === 0) fOpen = lb.open;
        if (lb.high > fHigh) fHigh = lb.high;
        if (lb.low < fLow) fLow = lb.low;
        fClose = lb.close;
        fVol += lb.volume;
        fTurnover += lb.turnover ?? 0;
        count += 1;
      }
      if (count > 0) {
        formingHtfBar = {
          time: formingHtfOpenSec,
          startTimeMs: formingHtfOpenSec * 1000,
          open: fOpen,
          high: fHigh,
          low: fLow,
          close: fClose,
          volume: fVol,
          turnover: fTurnover,
        };
      }
    }

    const allHtf = formingHtfBar ? [...closedHtf, formingHtfBar] : closedHtf;
    const lastHtfIdx = allHtf.length - 1;
    const recentHtfWindow = allHtf.slice(-6);
    const lookStart = Math.max(0, lastIdx - 16);

    // Helper: inspect full post-formation HTF history for an FVG so previously tapped/mitigated
    // ancient FVGs (e.g. tapped days ago without breaking the far outer edge) are strictly rejected.
    const analyzeFreshHtfFvg = (fvg: (typeof htfSmc.fvgs)[number]) => {
      if (fvg.mitigatedTime !== null) return null;
      const isBull = fvg.direction === 'bull';
      const fvgStartIdx = closedHtf.findIndex((b) => b.time === fvg.startTime);
      if (fvgStartIdx < 0) return null;
      const fvgFormedIdx = fvgStartIdx + 1;
      if (fvgFormedIdx >= closedHtf.length) return null;

      let firstTapIdx = -1;
      for (let idx = fvgFormedIdx + 1; idx <= lastHtfIdx; idx += 1) {
        const bar = allHtf[idx];
        // Any wick/price beyond the far edge mitigates/invalidates the FVG
        if (isBull ? bar.low < fvg.bottom : bar.high > fvg.top) {
          return null;
        }
        if (firstTapIdx === -1) {
          const touches = isBull ? bar.low <= fvg.top : bar.high >= fvg.bottom;
          if (touches) {
            firstTapIdx = idx;
          }
        }
      }
      return { isBull, fvgFormedIdx, firstTapIdx };
    };

    // HTF FVG D-Tap:
    // Strictly requires a FRESH / UNMITIGATED HTF FVG (never tapped prior to this recent D-Tap sequence):
    // 1st HTF candle taps the untouched HTF FVG (within last 3 HTF bars), a subsequent active HTF candle
    // (closed just now or currently forming via closed LTF bars) sweeps Tap 1's extreme without mitigating
    // the FVG, and LTF confirms with CHoCH or CISD after interacting with the FVG.
    const MAX_FRESH_DTAP_AGE = 3;
    for (const fvg of htfSmc.fvgs) {
      const isBull = fvg.direction === 'bull';
      if (isBull && !hasBullConfirm) continue;
      if (!isBull && !hasBearConfirm) continue;

      const fresh = analyzeFreshHtfFvg(fvg);
      if (!fresh) continue;
      const { firstTapIdx } = fresh;
      if (firstTapIdx < 0 || firstTapIdx >= lastHtfIdx) continue;
      // Reject FVGs that were already tapped earlier in history (already mitigated/stale)
      if (lastHtfIdx - firstTapIdx > MAX_FRESH_DTAP_AGE) continue;

      const firstBar = allHtf[firstTapIdx];
      let secondTapIdx = -1;
      for (let k = firstTapIdx + 1; k <= lastHtfIdx; k += 1) {
        const b = allHtf[k];
        if (isBull && (b.low < fvg.bottom || b.close <= fvg.bottom)) {
          secondTapIdx = -1;
          break;
        }
        if (!isBull && (b.high > fvg.top || b.close >= fvg.top)) {
          secondTapIdx = -1;
          break;
        }
        if (isBull && b.low < firstBar.low && b.close > fvg.bottom) {
          secondTapIdx = k;
        } else if (!isBull && b.high > firstBar.high && b.close < fvg.top) {
          secondTapIdx = k;
        }
      }

      // D-Tap must be active on the current or immediately preceding HTF bar
      if (secondTapIdx >= lastHtfIdx - 1) {
        let ltfTouchedFvg = false;
        for (let i = lookStart; i <= lastIdx; i += 1) {
          const lb = klines[i];
          if (lb.low <= fvg.top && lb.high >= fvg.bottom) {
            ltfTouchedFvg = true;
            break;
          }
        }
        if (ltfTouchedFvg) {
          out.push({
            barIndex: lastIdx,
            ts: latest.time,
            event: 'htf_fvg_dtap',
            direction: isBull ? 'bullish' : 'bearish',
          });
          break;
        }
      }
    }

    // HTF Gap D-Tap: consecutive HTF liquidity sweep into local wick/gap + LTF CHoCH/CISD
    if (recentHtfWindow.length >= 3) {
      const prevH = recentHtfWindow[recentHtfWindow.length - 2];
      const currH = recentHtfWindow[recentHtfWindow.length - 1];
      if (hasBullConfirm && currH.low < prevH.low && currH.close > prevH.low) {
        out.push({ barIndex: lastIdx, ts: latest.time, event: 'htf_gap_dtap', direction: 'bullish' });
      }
      if (hasBearConfirm && currH.high > prevH.high && currH.close < prevH.high) {
        out.push({ barIndex: lastIdx, ts: latest.time, event: 'htf_gap_dtap', direction: 'bearish' });
      }
    }

    // MTF Event 1 (Core): HTF bias aligned + price touched a FRESH unmitigated HTF FVG or HTF OB recently + LTF CHoCH/CISD
    const touchedHtfZone = (dir: 'bull' | 'bear'): boolean => {
      for (let i = lookStart; i <= lastIdx; i += 1) {
        const bar = klines[i];
        for (const fvg of htfSmc.fvgs) {
          if (fvg.direction !== dir) continue;
          const fresh = analyzeFreshHtfFvg(fvg);
          if (!fresh) continue;
          if (fresh.firstTapIdx >= 0 && lastHtfIdx - fresh.firstTapIdx > 2) continue;
          if (bar.low <= fvg.top && bar.high >= fvg.bottom) {
            return true;
          }
        }
        for (const ob of htfSmc.orderBlocks) {
          if (ob.mitigatedTime === null && ob.direction === dir && bar.low <= ob.top && bar.high >= ob.bottom) {
            return true;
          }
        }
      }
      return false;
    };

    if (hasBullConfirm && htfSmc.bias === 'Bullish' && touchedHtfZone('bull')) {
      out.push({ barIndex: lastIdx, ts: latest.time, event: 'mtf_event_1', direction: 'bullish' });
    }
    if (hasBearConfirm && htfSmc.bias === 'Bearish' && touchedHtfZone('bear')) {
      out.push({ barIndex: lastIdx, ts: latest.time, event: 'mtf_event_1', direction: 'bearish' });
    }

    // MTF OTE: HTF active 61.8%-78.6% OTE zone touched within recent LTF bars + LTF CHoCH/CISD
    if (htfSmc.oteZone) {
      let touchedOte = false;
      for (let i = lookStart; i <= lastIdx; i += 1) {
        if (klines[i].low <= htfSmc.oteZone.top && klines[i].high >= htfSmc.oteZone.bottom) {
          touchedOte = true;
          break;
        }
      }
      if (touchedOte && htfSmc.oteZone.direction === 'bull' && hasBullConfirm) {
        out.push({ barIndex: lastIdx, ts: latest.time, event: 'mtf_ote', direction: 'bullish' });
      }
      if (touchedOte && htfSmc.oteZone.direction === 'bear' && hasBearConfirm) {
        out.push({ barIndex: lastIdx, ts: latest.time, event: 'mtf_ote', direction: 'bearish' });
      }
    }
  } else if (ltfSmc.oteZone) {
    // Graceful single-TF OTE fallback when no higher timeframe exists (e.g. Monthly)
    const inOte = latest.low <= ltfSmc.oteZone.top && latest.high >= ltfSmc.oteZone.bottom;
    if (inOte && ltfSmc.oteZone.direction === 'bull' && hasBullConfirm) {
      out.push({ barIndex: lastIdx, ts: latest.time, event: 'mtf_ote', direction: 'bullish' });
    }
    if (inOte && ltfSmc.oteZone.direction === 'bear' && hasBearConfirm) {
      out.push({ barIndex: lastIdx, ts: latest.time, event: 'mtf_ote', direction: 'bearish' });
    }
  }

  return out;
}

/**
 * Full-series event extractor matching smc_bot's run_smc() + run_mtf_strategies().
 */
export function detectSmcSeriesEvents(params: {
  klines: BybitKline[];
  timeframeLabel: SmcSentinelTimeframe;
  mtfContext?: SmcMtfContext;
  includeMtf?: boolean;
}): {
  events: SmcSeriesEvent[];
  bias: 'Bullish' | 'Bearish' | 'Neutral';
  ema200AboveClose: boolean | null;
} {
  const { klines, timeframeLabel, mtfContext, includeMtf = false } = params;
  const derivedPeriodLevels = extractPeriodLevels({
    daily: mtfContext?.dailyKlines ?? (timeframeLabel === '1D' ? klines : undefined),
    weekly: mtfContext?.weeklyKlines ?? (timeframeLabel === '1W' ? klines : undefined),
    monthly: mtfContext?.monthlyKlines ?? (timeframeLabel === 'M' ? klines : undefined),
  });
  const smc = computeSmcAnalysis(klines, derivedPeriodLevels, { mode: 'historical' });

  const allEvents: SmcSeriesEvent[] = [];
  const seen = new Set<string>();
  const pushUnique = (barIndex: number, ts: number, event: string, direction: SmcDirection) => {
    const key = `${barIndex}:${direction}:${event}`;
    if (seen.has(key)) return;
    seen.add(key);
    allEvents.push({ barIndex, ts, event, direction });
  };

  for (const ev of smc.events) {
    const bar = klines[ev.barIndex];
    if (!bar) continue;
    const ts = bar.time;
    const dir = ev.direction;

    if (ev.event === 'internal_bos_first') {
      pushUnique(ev.barIndex, ts, 'internal_bos_first', dir);
      pushUnique(ev.barIndex, ts, 'internal_bos', dir);
    } else if (ev.event === 'swing_bos_first') {
      pushUnique(ev.barIndex, ts, 'swing_bos_first', dir);
      pushUnique(ev.barIndex, ts, 'swing_bos', dir);
    } else if (ev.event === 'internal_ob_tap_bos') {
      pushUnique(ev.barIndex, ts, 'internal_ob_tap_bos', dir);
      pushUnique(ev.barIndex, ts, 'internal_ob_tap', dir);
    } else if (ev.event === 'internal_ob_tap_choch') {
      pushUnique(ev.barIndex, ts, 'internal_ob_tap_choch', dir);
      pushUnique(ev.barIndex, ts, 'internal_ob_tap', dir);
    } else if (ev.event === 'three_drive' || ev.event === 'three_drive_rsi') {
      // Evaluated strictly after sharp single-TF CHoCH/CISD reversal in detectThreeDriveReversalSeriesEvents
      continue;
    } else if (ev.event === 'cisd_after_sweep') {
      pushUnique(ev.barIndex, ts, 'cisd_after_sweep', dir);
      pushUnique(ev.barIndex, ts, 'cisd', dir);
    } else if (SMC_EVENT_LABELS[ev.event]) {
      pushUnique(ev.barIndex, ts, ev.event, dir);
    }
  }

  const { events: rsiEmaEvents, ema200AboveClose, rsi14 } = detectRsiAndEmaSeriesEvents(klines);
  for (const ev of rsiEmaEvents) {
    pushUnique(ev.barIndex, ev.ts, ev.event, ev.direction);
  }

  const rsiDivStructureEvents = detectRsiDivStructureSeriesEvents({
    klines,
    rsi14,
    smcEvents: allEvents,
    rsiEvents: rsiEmaEvents,
  });
  for (const ev of rsiDivStructureEvents) {
    pushUnique(ev.barIndex, ev.ts, ev.event, ev.direction);
  }

  const fibEvents = detectSwingFibSeriesEvents(klines, smc.events);
  for (const ev of fibEvents) {
    pushUnique(ev.barIndex, ev.ts, ev.event, ev.direction);
  }

  const threeDriveEvents = detectThreeDriveReversalSeriesEvents(klines, smc.events);
  for (const ev of threeDriveEvents) {
    pushUnique(ev.barIndex, ev.ts, ev.event, ev.direction);
  }

  const obTapCisdEvents = detectObTapCisdSeriesEvents(klines, smc.events);
  for (const ev of obTapCisdEvents) {
    pushUnique(ev.barIndex, ev.ts, ev.event, ev.direction);
  }

  if (includeMtf) {
    const mtfEvents = detectLatestMtfStrategyEvents({
      klines,
      timeframeLabel,
      ltfSmc: smc,
      mtfContext,
    });
    for (const ev of mtfEvents) {
      pushUnique(ev.barIndex, ev.ts, ev.event, ev.direction);
    }
  }

  return {
    events: allEvents,
    bias: smc.bias,
    ema200AboveClose,
  };
}

function sortCombo(events: Iterable<string>): string[] {
  return Array.from(new Set(events)).sort(
    (a, b) => (SMC_EVENT_ORDER[a] ?? 999) - (SMC_EVENT_ORDER[b] ?? 999)
  );
}

/**
 * Exact smc_bot `evaluate_rules` engine adapted for live closed-bar streaming:
 * - Strictly evaluates on confirmed closed candles (`isConfirmedClose === true`) — zero mid-bar repainting!
 * - Within one category (e.g., Internal CHoCH / Internal 1st BOS), events are alternatives (OR).
 * - With `combine === 'all'` and 2+ categories selected, EVERY selected category must fire in the same direction.
 * - RSI Up / RSI Down support `rsiWindow` (default 3 candles) before OR after the non-RSI category fires,
 *   completing at `max(otherBarIdx, rsiBarIdx)` — emitting on `lastIdx` when that combo completes!
 * - With `combine === 'any'` or a single-category rule, each fired event emits as its own singleton combo `[ev]`.
 * - Deduplicates across all overlapping user rules by `(barTime, direction, comboKey)`.
 */
export function evaluateSmcEventRulesForBar(params: {
  rules: SmcSentinelAlertRule[];
  symbol: string;
  timeframeLabel: SmcSentinelTimeframe;
  klines: BybitKline[];
  isConfirmedClose: boolean;
  rsiWindow?: number;
  mtfContext?: SmcMtfContext;
}): SmcRuleEvaluationHit[] {
  const {
    rules,
    symbol,
    timeframeLabel,
    klines,
    isConfirmedClose,
    rsiWindow = 3,
    mtfContext,
  } = params;

  // Strict closed-candle evaluation (matches smc_bot — prevents mid-bar FVG/OB spam!)
  if (!isConfirmedClose) return [];
  if (rules.length === 0 || klines.length < 15) return [];

  const activeRules = rules.filter((r) => r.enabled && r.events.length > 0);
  if (activeRules.length === 0) return [];

  const needsMtf = activeRules.some((r) => r.events.some((e) => SMC_MTF_EVENTS.has(e)));
  const { events, bias, ema200AboveClose } = detectSmcSeriesEvents({
    klines,
    timeframeLabel,
    mtfContext,
    includeMtf: needsMtf,
  });
  if (events.length === 0) return [];

  const lastIdx = klines.length - 1;
  const latest = klines[lastIdx];
  const closeTimeMs = computeCandleCloseMs(latest.time, timeframeLabel);

  // Index events by barIndex
  const byBar = new Map<number, SmcSeriesEvent[]>();
  for (const ev of events) {
    const bucket = byBar.get(ev.barIndex);
    if (bucket) bucket.push(ev);
    else byBar.set(ev.barIndex, [ev]);
  }

  const deduped = new Map<
    string,
    {
      direction: SmcDirection;
      combo: string[];
      comboKey: string;
      matchedRules: SmcSentinelAlertRule[];
    }
  >();

  const recordCombo = (direction: SmcDirection, combo: string[], rule: SmcSentinelAlertRule) => {
    const sorted = sortCombo(combo);
    if (sorted.length === 0) return;
    const comboKey = sorted.join('+');
    const mapKey = `${direction}:${comboKey}`;
    const existing = deduped.get(mapKey);
    if (existing) {
      if (!existing.matchedRules.some((r) => r.id === rule.id)) {
        existing.matchedRules.push(rule);
      }
    } else {
      deduped.set(mapKey, {
        direction,
        combo: sorted,
        comboKey,
        matchedRules: [rule],
      });
    }
  };

  for (const rule of activeRules) {
    const passesTrendFilter = (dir: SmcDirection): boolean => {
      if (rule.trendFilter === 'any') return true;
      if (rule.trendFilter === 'htf_aligned') {
        if (bias === 'Neutral') return true;
        return dir === 'bullish' ? bias === 'Bullish' : bias === 'Bearish';
      }
      if (rule.trendFilter === 'strong_65') {
        const biasOk =
          bias === 'Neutral' || (dir === 'bullish' ? bias === 'Bullish' : bias === 'Bearish');
        const emaOk =
          ema200AboveClose === null || (dir === 'bullish' ? ema200AboveClose : !ema200AboveClose);
        return biasOk && emaOk;
      }
      return true;
    };

    const sel = new Set<string>(rule.events);
    const groups = new Set<string>();
    for (const evId of sel) {
      groups.add(SMC_CATEGORY_OF[evId] ?? evId);
    }

    const needAll = rule.combine === 'all' && groups.size >= 2;
    const useLooseRsi = needAll && rsiWindow > 0 && groups.has('rsi');

    for (const dir of rule.directions) {
      if (!passesTrendFilter(dir)) continue;

      if (!useLooseRsi) {
        const barEvs = byBar.get(lastIdx);
        if (!barEvs || barEvs.length === 0) continue;
        const rawFired = barEvs
          .filter((e) => sel.has(e.event) && e.direction === dir)
          .map((e) => e.event);
        const requireCisdSweepOnly =
          rule.combine === 'all' && sel.has('cisd_after_sweep') && sel.has('cisd');
        const hasThreeDriveRsi = rawFired.includes('three_drive_rsi');
        const hasObTapCisd = rawFired.includes('internal_ob_tap_cisd');
        const hasCisdAfterSweep = rawFired.includes('cisd_after_sweep');
        const fired = rawFired.filter((ev) => {
          if (hasThreeDriveRsi && ev === 'three_drive') return false;
          if (hasObTapCisd && ev === 'internal_ob_tap') return false;
          if (ev === 'cisd' && (requireCisdSweepOnly || (hasCisdAfterSweep && sel.has('cisd_after_sweep')))) {
            return false;
          }
          return true;
        });
        if (fired.length === 0) continue;

        if (needAll) {
          const firedGroups = new Set(fired.map((x) => SMC_CATEGORY_OF[x] ?? x));
          let ok = true;
          for (const g of groups) {
            if (!firedGroups.has(g)) {
              ok = false;
              break;
            }
          }
          if (!ok) continue;
          recordCombo(dir, fired, rule);
        } else {
          for (const singleEv of new Set(fired)) {
            recordCombo(dir, [singleEv], rule);
          }
        }
        continue;
      }

      // Loose RSI window (exact bot.py:812-826):
      // RSI Up / Down within ±rsiWindow bars of the non-RSI groups firing together;
      // the combo completes on `doneIdx = max(otherIdx, rsiIdx)` and fires when `doneIdx === lastIdx`.
      const otherGroups = new Set<string>(Array.from(groups).filter((g) => g !== 'rsi'));
      const windowStart = Math.max(0, lastIdx - rsiWindow);

      const rsiMatches: Array<{ barIndex: number; event: string }> = [];
      for (let i = windowStart; i <= lastIdx; i += 1) {
        const barEvs = byBar.get(i);
        if (!barEvs) continue;
        for (const e of barEvs) {
          if (sel.has(e.event) && e.direction === dir && (SMC_CATEGORY_OF[e.event] ?? e.event) === 'rsi') {
            rsiMatches.push({ barIndex: i, event: e.event });
          }
        }
      }
      if (rsiMatches.length === 0) continue;

      for (let i = windowStart; i <= lastIdx; i += 1) {
        const barEvs = byBar.get(i);
        if (!barEvs) continue;
        const rawFiredOther = barEvs
          .filter(
            (e) =>
              sel.has(e.event) &&
              e.direction === dir &&
              (SMC_CATEGORY_OF[e.event] ?? e.event) !== 'rsi'
          )
          .map((e) => e.event);
        const requireCisdSweepOnly =
          rule.combine === 'all' && sel.has('cisd_after_sweep') && sel.has('cisd');
        const hasOtherThreeDriveRsi = rawFiredOther.includes('three_drive_rsi');
        const hasOtherObTapCisd = rawFiredOther.includes('internal_ob_tap_cisd');
        const hasOtherCisdSweep = rawFiredOther.includes('cisd_after_sweep');
        const firedOther = rawFiredOther.filter((ev) => {
          if (hasOtherThreeDriveRsi && ev === 'three_drive') return false;
          if (hasOtherObTapCisd && ev === 'internal_ob_tap') return false;
          if (
            ev === 'cisd' &&
            (requireCisdSweepOnly || (hasOtherCisdSweep && sel.has('cisd_after_sweep')))
          ) {
            return false;
          }
          return true;
        });
        if (firedOther.length === 0) continue;

        const firedOtherGroups = new Set(firedOther.map((x) => SMC_CATEGORY_OF[x] ?? x));
        let allOtherMet = true;
        for (const g of otherGroups) {
          if (!firedOtherGroups.has(g)) {
            allOtherMet = false;
            break;
          }
        }
        if (!allOtherMet) continue;

        const near = rsiMatches.filter((r) => Math.abs(r.barIndex - i) <= rsiWindow);
        if (near.length === 0) continue;

        // Pick RSI event that completes earliest (exact bot.py tie-breaker)
        near.sort((a, b) => {
          const doneA = Math.max(i, a.barIndex);
          const doneB = Math.max(i, b.barIndex);
          if (doneA !== doneB) return doneA - doneB;
          return Math.abs(a.barIndex - i) - Math.abs(b.barIndex - i);
        });
        const bestRsi = near[0];
        const doneIdx = Math.max(i, bestRsi.barIndex);
        if (doneIdx === lastIdx) {
          recordCombo(dir, [...firedOther, bestRsi.event], rule);
        }
      }
    }
  }

  // Prefer the more specific reversal alert when both specific and plain variants match on the same bar
  // across rules, so users never get duplicate alerts for the same setup.
  for (const dir of ['bullish', 'bearish'] as const) {
    for (const [specific, plain] of [
      ['three_drive_rsi', 'three_drive'],
      ['internal_ob_tap_cisd', 'internal_ob_tap'],
    ] as const) {
      const specHit = deduped.get(`${dir}:${specific}`);
      const plainHit = deduped.get(`${dir}:${plain}`);
      if (specHit && plainHit) {
        for (const r of plainHit.matchedRules) {
          if (!specHit.matchedRules.some((x) => x.id === r.id)) {
            specHit.matchedRules.push(r);
          }
        }
        deduped.delete(`${dir}:${plain}`);
      }
    }
  }

  const hits: SmcRuleEvaluationHit[] = [];
  for (const item of deduped.values()) {
    const primaryRule = item.matchedRules[0];
    const labels = item.combo.map((id) => SMC_EVENT_LABELS[id] ?? id).join(' + ');
    const dirWord = item.direction === 'bullish' ? 'Bullish' : 'Bearish';
    hits.push({
      rule: primaryRule,
      matchedRules: item.matchedRules,
      direction: item.direction,
      matchedEvents: item.combo,
      comboKey: item.comboKey,
      triggerPrice: latest.close,
      barTime: latest.time,
      closeTimeMs,
      message: `${symbol} (${timeframeLabel}) ${dirWord} · ${labels} [${primaryRule.name}]`,
    });
  }

  return hits;
}
