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

export function mapSmcTfToBybitInterval(tf: SmcSentinelTimeframe): BybitInterval {
  return SMC_TF_TO_BYBIT[tf] ?? '15';
}

const TAP_EVENT_IDS = new Set<string>([
  'fvg_tap',
  'internal_ob_tap',
  'internal_ob_tap_bos',
  'internal_ob_tap_choch',
  'fib_tap_50',
  'fib_tap_62',
  'fib_tap_71',
  'fib_tap_79',
  'fib_zone',
  'ema_touch',
]);

const EVENT_GROUP_MAP: Record<string, string> = {
  internal_bos_first: 'market_structure',
  internal_bos: 'market_structure',
  internal_choch: 'market_structure',
  swing_bos_first: 'market_structure',
  swing_bos: 'market_structure',
  swing_choch: 'market_structure',
  liquidity_sweep: 'market_structure',
  fvg_tap: 'fvg',
  fvg_formed: 'fvg',
  htf_fvg_dtap: 'mtf_strategies',
  htf_gap_dtap: 'mtf_strategies',
  mtf_event_1: 'mtf_strategies',
  mtf_ote: 'mtf_strategies',
  mtf_pd_sweep: 'mtf_strategies',
  mtf_pm_sweep: 'mtf_strategies',
  mtf_pw_sweep: 'mtf_strategies',
  rsi_up: 'rsi',
  rsi_down: 'rsi',
  ema_bull: 'ema',
  ema_bear: 'ema',
  ema_cross_up: 'ema',
  ema_cross_down: 'ema',
  ema_touch: 'ema',
  internal_ob_tap: 'ob',
  internal_ob_tap_bos: 'ob',
  internal_ob_tap_choch: 'ob',
  fib_tap_50: 'fib',
  fib_tap_62: 'fib',
  fib_tap_71: 'fib',
  fib_tap_79: 'fib',
  fib_zone: 'fib',
  three_drive: 'three_drive',
  three_drive_rsi: 'three_drive',
};

const EVENT_LABELS: Record<string, string> = {
  internal_bos_first: 'Internal 1st BOS',
  internal_bos: 'Internal BOS',
  internal_choch: 'Internal CHoCH',
  swing_bos_first: 'Swing 1st BOS',
  swing_bos: 'Swing BOS',
  swing_choch: 'Swing CHoCH',
  liquidity_sweep: 'Liquidity Sweep',
  fvg_tap: 'FVG Tap',
  fvg_formed: 'New FVG',
  htf_fvg_dtap: 'HTF FVG D-Tap',
  htf_gap_dtap: 'HTF Gap D-Tap',
  mtf_event_1: 'MTF Event 1',
  mtf_ote: 'MTF OTE',
  mtf_pd_sweep: 'PD Sweep',
  mtf_pm_sweep: 'PM Sweep',
  mtf_pw_sweep: 'PW Sweep',
  rsi_up: 'RSI Up (>60)',
  rsi_down: 'RSI Down (<40)',
  ema_bull: 'EMA 20/200 Bull',
  ema_bear: 'EMA 20/200 Bear',
  ema_cross_up: 'EMA200 Cross Up',
  ema_cross_down: 'EMA200 Cross Down',
  ema_touch: 'EMA200 Touch',
  internal_ob_tap: 'Internal OB Tap',
  internal_ob_tap_bos: 'OB Tap (BOS)',
  internal_ob_tap_choch: 'OB Tap (CHoCH)',
  fib_tap_50: 'Fib 50 Tap',
  fib_tap_62: 'Fib 62 Tap',
  fib_tap_71: 'Fib 71 Tap',
  fib_tap_79: 'Fib 79 Tap',
  fib_zone: 'Fib 62–79 Zone',
  three_drive: '3 Drive',
  three_drive_rsi: '3 Drive + RSI Div',
};

export interface SmcRuleEvaluationHit {
  rule: SmcSentinelAlertRule;
  direction: SmcDirection;
  matchedEvents: string[];
  triggerPrice: number;
  barTime: number;
  message: string;
}

interface MatchedBarSignals {
  bullish: Set<string>;
  bearish: Set<string>;
  bias: 'Bullish' | 'Bearish' | 'Neutral';
  ema200AboveClose: boolean | null;
}

function detectBarSignals(
  klines: BybitKline[],
  isConfirmedClose: boolean,
  timeframeLabel: SmcSentinelTimeframe
): MatchedBarSignals {
  const bullish = new Set<string>();
  const bearish = new Set<string>();
  const n = klines.length;
  const lastIdx = n - 1;
  const latest = klines[lastIdx];
  const prev = klines[lastIdx - 1];

  const derivedPeriodLevels = extractPeriodLevels({
    daily: timeframeLabel === '1D' ? klines : undefined,
    weekly: timeframeLabel === '1W' ? klines : undefined,
    monthly: timeframeLabel === 'M' ? klines : undefined,
  });
  const smc = computeSmcAnalysis(klines, derivedPeriodLevels, { mode: 'historical' });
  const latestSmcEvents = smc.events.filter((ev) => ev.barIndex === lastIdx);

  const recordDir = (evId: string, dir: 'bullish' | 'bearish') => {
    if (!isConfirmedClose && !TAP_EVENT_IDS.has(evId)) return;
    if (dir === 'bullish') bullish.add(evId);
    else bearish.add(evId);
  };

  for (const ev of latestSmcEvents) {
    if (ev.event === 'internal_bos_first') {
      recordDir('internal_bos_first', ev.direction);
      recordDir('internal_bos', ev.direction);
    } else if (ev.event === 'internal_bos') {
      recordDir('internal_bos', ev.direction);
    } else if (ev.event === 'internal_choch') {
      recordDir('internal_choch', ev.direction);
    } else if (ev.event === 'swing_bos_first') {
      recordDir('swing_bos_first', ev.direction);
      recordDir('swing_bos', ev.direction);
    } else if (ev.event === 'swing_bos') {
      recordDir('swing_bos', ev.direction);
    } else if (ev.event === 'swing_choch') {
      recordDir('swing_choch', ev.direction);
    } else if (ev.event === 'liquidity_sweep') {
      recordDir('liquidity_sweep', ev.direction);
    } else if (ev.event === 'fvg_tap') {
      recordDir('fvg_tap', ev.direction);
    } else if (ev.event === 'fvg_formed') {
      recordDir('fvg_formed', ev.direction);
    } else if (ev.event === 'internal_ob_tap_bos') {
      recordDir('internal_ob_tap_bos', ev.direction);
      recordDir('internal_ob_tap', ev.direction);
    } else if (ev.event === 'internal_ob_tap_choch') {
      recordDir('internal_ob_tap_choch', ev.direction);
      recordDir('internal_ob_tap', ev.direction);
    } else if (ev.event === 'internal_ob_tap') {
      recordDir('internal_ob_tap', ev.direction);
    } else if (ev.event === 'three_drive_rsi') {
      recordDir('three_drive_rsi', ev.direction);
      recordDir('three_drive', ev.direction);
    } else if (ev.event === 'three_drive') {
      recordDir('three_drive', ev.direction);
    }
  }

  // RSI-14 regime crosses (confirmed bar close)
  if (isConfirmedClose) {
    const rsi = computeRSI(klines, 14);
    if (rsi.length >= 2) {
      const currRsi = rsi[rsi.length - 1].value;
      const prevRsi = rsi[rsi.length - 2].value;
      const lookbackStart = Math.max(0, rsi.length - 36);
      let sawBelow40 = false;
      let sawAbove60 = false;
      for (let i = lookbackStart; i < rsi.length - 1; i += 1) {
        if (rsi[i].value <= 40) sawBelow40 = true;
        if (rsi[i].value >= 60) sawAbove60 = true;
      }
      if (prevRsi < 60 && currRsi >= 60 && sawBelow40) {
        bullish.add('rsi_up');
      }
      if (prevRsi > 40 && currRsi <= 40 && sawAbove60) {
        bearish.add('rsi_down');
      }
    }
  }

  // EMA 20 / 200 events
  let ema200AboveClose: boolean | null = null;
  const ema20 = computeEMA(klines, 20);
  const ema200 = computeEMA(klines, 200);
  if (ema200.length >= 2) {
    const e200Curr = ema200[ema200.length - 1].value;
    const e200Prev = ema200[ema200.length - 2].value;
    ema200AboveClose = latest.close >= e200Curr;

    if (latest.low <= e200Curr && latest.high >= e200Curr) {
      const dir: SmcDirection = latest.close >= latest.open ? 'bullish' : 'bearish';
      recordDir('ema_touch', dir);
    }

    if (isConfirmedClose) {
      if (prev.close <= e200Prev && latest.close > e200Curr) {
        bullish.add('ema_cross_up');
      }
      if (prev.close >= e200Prev && latest.close < e200Curr) {
        bearish.add('ema_cross_down');
      }
      if (ema20.length >= 2) {
        const e20Curr = ema20[ema20.length - 1].value;
        const e20Prev = ema20[ema20.length - 2].value;
        if (e20Prev <= e200Prev && e20Curr > e200Curr) {
          bullish.add('ema_bull');
        }
        if (e20Prev >= e200Prev && e20Curr < e200Curr) {
          bearish.add('ema_bear');
        }
      }
    }
  }

  // Fib retracement taps using active trailing range
  if (smc.premiumDiscountZones) {
    const top = smc.premiumDiscountZones.trailingTop;
    const bot = smc.premiumDiscountZones.trailingBottom;
    const span = top - bot;
    if (span > 0) {
      const dir: SmcDirection = smc.bias === 'Bearish' ? 'bearish' : 'bullish';
      const fibPrice = (ratio: number) =>
        dir === 'bullish' ? top - ratio * span : bot + ratio * span;
      const touches = (p: number) => latest.low <= p && latest.high >= p;
      if (touches(fibPrice(0.5))) recordDir('fib_tap_50', dir);
      if (touches(fibPrice(0.618))) recordDir('fib_tap_62', dir);
      if (touches(fibPrice(0.705))) recordDir('fib_tap_71', dir);
      if (touches(fibPrice(0.786))) recordDir('fib_tap_79', dir);
      const zLo = Math.min(fibPrice(0.618), fibPrice(0.786));
      const zHi = Math.max(fibPrice(0.618), fibPrice(0.786));
      if (latest.low <= zHi && latest.high >= zLo) {
        recordDir('fib_zone', dir);
      }
    }
  }

  // MTF / Period Sweep & OTE strategies (confirmed bar close)
  if (isConfirmedClose) {
    const hasBullShift =
      bullish.has('internal_choch') ||
      latestSmcEvents.some((e) => e.event === 'cisd' && e.direction === 'bullish');
    const hasBearShift =
      bearish.has('internal_choch') ||
      latestSmcEvents.some((e) => e.event === 'cisd' && e.direction === 'bearish');

    const checkPeriodSweep = (highLabel: string, lowLabel: string, evId: string) => {
      const pHigh = smc.periodLevels.find((p) => p.label === highLabel)?.price;
      const pLow = smc.periodLevels.find((p) => p.label === lowLabel)?.price;
      if (pHigh !== undefined && latest.high > pHigh && latest.close < pHigh) {
        bearish.add(evId);
      }
      if (pLow !== undefined && latest.low < pLow && latest.close > pLow) {
        bullish.add(evId);
      }
    };

    checkPeriodSweep('PDH', 'PDL', 'mtf_pd_sweep');
    checkPeriodSweep('PWH', 'PWL', 'mtf_pw_sweep');
    checkPeriodSweep('PMH', 'PML', 'mtf_pm_sweep');

    if (smc.oteZone) {
      const inOte = latest.low <= smc.oteZone.top && latest.high >= smc.oteZone.bottom;
      if (inOte && smc.oteZone.direction === 'bull' && hasBullShift) {
        bullish.add('mtf_ote');
      }
      if (inOte && smc.oteZone.direction === 'bear' && hasBearShift) {
        bearish.add('mtf_ote');
      }
    }

    if (bullish.has('fvg_tap') && (hasBullShift || bullish.has('liquidity_sweep'))) {
      bullish.add('htf_fvg_dtap');
      bullish.add('mtf_event_1');
    }
    if (bearish.has('fvg_tap') && (hasBearShift || bearish.has('liquidity_sweep'))) {
      bearish.add('htf_fvg_dtap');
      bearish.add('mtf_event_1');
    }
    if (bullish.has('liquidity_sweep') && hasBullShift) {
      bullish.add('htf_gap_dtap');
    }
    if (bearish.has('liquidity_sweep') && hasBearShift) {
      bearish.add('htf_gap_dtap');
    }
  }

  return {
    bullish,
    bearish,
    bias: smc.bias,
    ema200AboveClose,
  };
}

export function evaluateSmcEventRulesForBar(params: {
  rules: SmcSentinelAlertRule[];
  symbol: string;
  timeframeLabel: SmcSentinelTimeframe;
  klines: BybitKline[];
  isConfirmedClose: boolean;
}): SmcRuleEvaluationHit[] {
  const { rules, symbol, timeframeLabel, klines, isConfirmedClose } = params;
  if (rules.length === 0 || klines.length < 15) return [];

  const signals = detectBarSignals(klines, isConfirmedClose, timeframeLabel);
  if (signals.bullish.size === 0 && signals.bearish.size === 0) return [];

  const latest = klines[klines.length - 1];
  const hits: SmcRuleEvaluationHit[] = [];

  for (const rule of rules) {
    if (!rule.enabled || rule.events.length === 0) continue;

    // Check trend filter if configured
    const passesTrendFilter = (dir: SmcDirection): boolean => {
      if (rule.trendFilter === 'any') return true;
      if (rule.trendFilter === 'htf_aligned') {
        if (signals.bias === 'Neutral') return true;
        return dir === 'bullish' ? signals.bias === 'Bullish' : signals.bias === 'Bearish';
      }
      if (rule.trendFilter === 'strong_65') {
        const biasOk =
          signals.bias === 'Neutral' ||
          (dir === 'bullish' ? signals.bias === 'Bullish' : signals.bias === 'Bearish');
        const emaOk =
          signals.ema200AboveClose === null ||
          (dir === 'bullish' ? signals.ema200AboveClose : !signals.ema200AboveClose);
        return biasOk && emaOk;
      }
      return true;
    };

    for (const dir of rule.directions) {
      if (!passesTrendFilter(dir)) continue;
      const dirSet = dir === 'bullish' ? signals.bullish : signals.bearish;
      if (dirSet.size === 0) continue;

      const matched = rule.events.filter((evId) => dirSet.has(evId));
      if (matched.length === 0) continue;

      if (rule.combine === 'all') {
        // Group-aware AND: OR within the same event category (e.g. CHoCH or BOS, RSI Up or Down),
        // AND across all selected categories (e.g. Structure Break + RSI).
        const requiredGroups = new Set<string>(
          rule.events.map((evId) => EVENT_GROUP_MAP[evId] ?? evId)
        );
        const matchedGroups = new Set<string>(
          matched.map((evId) => EVENT_GROUP_MAP[evId] ?? evId)
        );
        let allGroupsSatisfied = true;
        for (const grp of requiredGroups) {
          if (!matchedGroups.has(grp)) {
            allGroupsSatisfied = false;
            break;
          }
        }
        if (!allGroupsSatisfied) continue;
      }

      const labels = matched.map((id) => EVENT_LABELS[id] ?? id).join(' + ');
      const dirWord = dir === 'bullish' ? 'Bullish' : 'Bearish';
      hits.push({
        rule,
        direction: dir,
        matchedEvents: matched,
        triggerPrice: latest.close,
        barTime: latest.time,
        message: `${symbol} (${timeframeLabel}) ${dirWord} · ${labels} [${rule.name}]`,
      });
    }
  }

  return hits;
}
