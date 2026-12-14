import type {
  BybitInterval,
  BybitKline,
  SmcDirection,
  SmcSentinelAlertRule,
  SmcSentinelTimeframe,
} from '../../shared/types.ts';
import { computeEMA, computeRSI } from '../../src/chart/indicators.ts';
import { computeSmcAnalysis, extractPeriodLevels } from '../../src/chart/smc.ts';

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
  ema_touch: 'EMA200 Touch',
  ema_cross_up: 'EMA200 Cross Up',
  ema_cross_down: 'EMA200 Cross Down',
  ema_bull: 'EMA Bull (20/200)',
  ema_bear: 'EMA Bear (20/200)',
  internal_ob_tap: 'Internal OB tap',
  internal_ob_tap_choch: 'Internal OB tap · CHoCH',
  internal_ob_tap_bos: 'Internal OB tap · BOS',
  fib_tap_50: 'Fib 50 tap',
  fib_tap_62: 'Fib 62 tap',
  fib_tap_71: 'Fib 71 tap',
  fib_tap_79: 'Fib 79 tap',
  fib_zone: 'Fib 62–79 zone',
  three_drive: '3 Drive (3 push)',
  three_drive_rsi: '3 Drive + RSI divergence',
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
  { key: 'rsi', events: ['rsi_up', 'rsi_down'] },
  {
    key: 'ema',
    events: ['ema_touch', 'ema_cross_up', 'ema_cross_down', 'ema_bull', 'ema_bear'],
  },
  {
    key: 'ob',
    events: ['internal_ob_tap', 'internal_ob_tap_choch', 'internal_ob_tap_bos'],
  },
  {
    key: 'fib',
    events: ['fib_tap_50', 'fib_tap_62', 'fib_tap_71', 'fib_tap_79', 'fib_zone'],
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
 */
function detectSwingFibSeriesEvents(klines: BybitKline[]): SmcSeriesEvent[] {
  const n = klines.length;
  if (n < 12) return [];
  const size = Math.min(50, Math.max(5, Math.floor((n - 2) / 3)));
  const out: SmcSeriesEvent[] = [];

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
        for (let k = hiIdx + 1; k < i; k += 1) {
          if (klines[k].low < wa || klines[k].high > wb) {
            valid = false;
            break;
          }
          for (const [name, ratio] of fibRatios) {
            const lvl = wb - ratio * (wb - wa);
            if (klines[k].low <= lvl && klines[k].high >= lvl) tapped.add(name);
          }
        }
        const zLo = wb - 0.786 * (wb - wa);
        const zHi = wb - 0.618 * (wb - wa);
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
        for (let k = loIdx + 1; k < i; k += 1) {
          if (klines[k].high > wa || klines[k].low < wb) {
            valid = false;
            break;
          }
          for (const [name, ratio] of fibRatios) {
            const lvl = wb + ratio * (wa - wb);
            if (klines[k].low <= lvl && klines[k].high >= lvl) tapped.add(name);
          }
        }
        const zLo = wb + 0.618 * (wa - wb);
        const zHi = wb + 0.786 * (wa - wb);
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
    const nowIn = zLo <= kBar.close && kBar.close <= zHi;
    if (nowIn && !inZone) {
      out.push({ barIndex: i, ts: kBar.time, event: 'fib_zone', direction: dir });
    }
    inZone = nowIn;
  }

  return out;
}

/**
 * Exact smc.py Wilder RSI(14) regime state machine + EMA 20 / 200 touch & cross across full series
 */
function detectRsiAndEmaSeriesEvents(klines: BybitKline[]): {
  events: SmcSeriesEvent[];
  ema200AboveClose: boolean | null;
} {
  const out: SmcSeriesEvent[] = [];
  const n = klines.length;
  const idxByTime = new Map<number, number>();
  for (let i = 0; i < n; i += 1) idxByTime.set(klines[i].time, i);

  // 1. Wilder RSI-14 state machine (exact smc.py:388-398)
  const rsi14 = computeRSI(klines, 14);
  let rsiZone = 0; // -1 = below 40, +1 = above 60
  for (const pt of rsi14) {
    const barIndex = idxByTime.get(pt.time);
    if (barIndex === undefined) continue;
    const r = pt.value;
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

  // 2. EMA 20 / 200 touch & cross (exact smc.py:399-417)
  let ema200AboveClose: boolean | null = null;
  const ema200Pts = computeEMA(klines, 200);
  const ema20Pts = computeEMA(klines, 20);
  const ema200Arr = new Array<number>(n).fill(Number.NaN);
  const ema20Arr = new Array<number>(n).fill(Number.NaN);

  for (const p of ema200Pts) {
    const idx = idxByTime.get(p.time);
    if (idx !== undefined) ema200Arr[idx] = p.value;
  }
  for (const p of ema20Pts) {
    const idx = idxByTime.get(p.time);
    if (idx !== undefined) ema20Arr[idx] = p.value;
  }

  if (n > 0 && Number.isFinite(ema200Arr[n - 1])) {
    ema200AboveClose = klines[n - 1].close >= ema200Arr[n - 1];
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
  }

  return { events: out, ema200AboveClose };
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
  const hasBullConfirm = ltfEventsLast.some(
    (e) =>
      e.direction === 'bullish' &&
      (e.event === 'internal_choch' || e.event === 'cisd' || e.event === 'internal_bos_first')
  );
  const hasBearConfirm = ltfEventsLast.some(
    (e) =>
      e.direction === 'bearish' &&
      (e.event === 'internal_choch' || e.event === 'cisd' || e.event === 'internal_bos_first')
  );

  // Filter closed HTF candles strictly prior to or closing on latest LTF bar close (zero lookahead)
  const botTf = normalizeBotTf(timeframeLabel);
  const ltfCloseMs = computeCandleCloseMs(latest.time, botTf);
  const htfBotTf = SMC_MTF_MAP[botTf];

  const closedBefore = (bars: BybitKline[] | undefined, barTf: string): BybitKline[] => {
    if (!bars || bars.length === 0) return [];
    return bars.filter((b) => computeCandleCloseMs(b.time, barTf) <= ltfCloseMs);
  };

  // 1. PD / PW / PM Sweep (MTF): sweep of closed previous period High/Low within last 12 LTF bars + LTF confirmation on lastIdx
  const checkPeriodSweepMtf = (
    periodBars: BybitKline[] | undefined,
    periodTf: string,
    eventId: string
  ) => {
    const closedPeriod = closedBefore(periodBars, periodTf);
    if (closedPeriod.length < 1) return;
    const prevPeriod = closedPeriod[closedPeriod.length - 1];
    const pHigh = prevPeriod.high;
    const pLow = prevPeriod.low;
    const lookStart = Math.max(0, lastIdx - 12);

    let sweptHigh = false;
    let sweptLow = false;
    for (let i = lookStart; i <= lastIdx; i += 1) {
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
  if (closedHtf.length >= 10) {
    const htfSmc = computeSmcAnalysis(closedHtf, [], { mode: 'historical' });
    const recentHtfWindow = closedHtf.slice(-6);
    const lookStart = Math.max(0, lastIdx - 16);

    // HTF FVG D-Tap:
    // 1st HTF candle taps unmitigated HTF FVG, subsequent HTF candle sweeps 1st candle's low/high
    // without violating middle-candle open invalidation, followed by LTF CHoCH/CISD confirmation.
    for (const fvg of htfSmc.fvgs) {
      if (fvg.mitigatedTime !== null) continue;
      const isBull = fvg.direction === 'bull';
      if (isBull && !hasBullConfirm) continue;
      if (!isBull && !hasBearConfirm) continue;

      let firstTapIdx = -1;
      for (let k = 0; k < recentHtfWindow.length; k += 1) {
        const bar = recentHtfWindow[k];
        if (bar.time <= fvg.startTime) continue;
        const taps = isBull
          ? bar.low <= fvg.top && bar.close >= fvg.bottom
          : bar.high >= fvg.bottom && bar.close <= fvg.top;
        if (taps) {
          firstTapIdx = k;
          break;
        }
      }
      if (firstTapIdx >= 0 && firstTapIdx < recentHtfWindow.length - 1) {
        const firstBar = recentHtfWindow[firstTapIdx];
        let doubleTapped = false;
        for (let k = firstTapIdx + 1; k < recentHtfWindow.length; k += 1) {
          const b = recentHtfWindow[k];
          if (isBull && b.low < firstBar.low && b.close > fvg.bottom) {
            doubleTapped = true;
            break;
          }
          if (!isBull && b.high > firstBar.high && b.close < fvg.top) {
            doubleTapped = true;
            break;
          }
        }
        if (doubleTapped) {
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

    // MTF Event 1 (Core): HTF bias aligned + price touched an unmitigated HTF FVG or HTF OB recently + LTF CHoCH/CISD
    const touchedHtfZone = (dir: 'bull' | 'bear'): boolean => {
      for (let i = lookStart; i <= lastIdx; i += 1) {
        const bar = klines[i];
        for (const fvg of htfSmc.fvgs) {
          if (fvg.mitigatedTime === null && fvg.direction === dir && bar.low <= fvg.top && bar.high >= fvg.bottom) {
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
    } else if (ev.event === 'three_drive_rsi') {
      pushUnique(ev.barIndex, ts, 'three_drive_rsi', dir);
      pushUnique(ev.barIndex, ts, 'three_drive', dir);
    } else if (ev.event === 'cisd_after_sweep') {
      pushUnique(ev.barIndex, ts, 'cisd_after_sweep', dir);
      pushUnique(ev.barIndex, ts, 'cisd', dir);
    } else if (SMC_EVENT_LABELS[ev.event]) {
      pushUnique(ev.barIndex, ts, ev.event, dir);
    }
  }

  const { events: rsiEmaEvents, ema200AboveClose } = detectRsiAndEmaSeriesEvents(klines);
  for (const ev of rsiEmaEvents) {
    pushUnique(ev.barIndex, ev.ts, ev.event, ev.direction);
  }

  const fibEvents = detectSwingFibSeriesEvents(klines);
  for (const ev of fibEvents) {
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
        const fired = barEvs
          .filter((e) => sel.has(e.event) && e.direction === dir)
          .map((e) => e.event);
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
        const firedOther = barEvs
          .filter(
            (e) =>
              sel.has(e.event) &&
              e.direction === dir &&
              (SMC_CATEGORY_OF[e.event] ?? e.event) !== 'rsi'
          )
          .map((e) => e.event);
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
