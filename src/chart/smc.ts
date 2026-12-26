/**
 * Smart Money Concepts (SMC) Engine — TypeScript port of uploaded smc.py (LuxAlgo SMC + SMC Sentinel logic).
 *
 * Implements the exact smc.py algorithms:
 *  - LegTracker(size) with adaptive clamp eff_int / eff_swg (defaults: swing_len=50, internal_len=5)
 *  - True Range + Wilder RMA(min(200, max(14, n // 2))) or Cumulative Mean Range (cmr) volatility filter
 *    -> volatility-inverted parsed_high / parsed_low for Order Block anchoring
 *  - Internal & Swing BOS / CHoCH + 1st BOS after CHoCH (internal_bos_first / swing_bos_first)
 *  - Internal Order Blocks anchored to argmin(parsed_low[pivot:i]) / argmax(parsed_high[pivot:i]),
 *    tagged with origin ('choch' | 'bos'), ob_count=5, and hold / touch tap & mitigation rules
 *  - Auto-threshold Fair Value Gaps (FVG): delta > (cum_delta / i) * 2, tap & mitigation tracking
 *  - Equal Highs / Equal Lows (EQH / EQL) via internal pivot relative tolerance (eq_tol_pct = 0.0015)
 *  - Change in State of Delivery (CISD) via _detect_cisd(o, c)
 *  - Active Optimal Trade Entry (OTE) 61.8%–79% retracement zone from swing/internal impulse leg
 *  - 3-Drive Pattern + Wilder RSI(14) Divergence (LegTracker(three_len=5))
 *  - Previous Day / Week / Month High & Low reference levels (PDH/PDL, PWH/PWL, PMH/PML)
 */

import type { BybitInterval, BybitKline } from '../../shared/types.ts';

export type StructureBias = 'Bullish' | 'Bearish' | 'Neutral';

function getSmcBarCloseSec(barStartSec: number, interval: BybitInterval): number {
  if (!Number.isFinite(barStartSec)) return 0;
  if (interval === 'M') {
    const dt = new Date(barStartSec * 1000);
    return Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1) / 1000;
  }
  if (interval === 'W') {
    return barStartSec + 7 * 86_400;
  }
  if (interval === 'D') {
    return barStartSec + 86_400;
  }
  const mins = Number(interval);
  const durSec = Number.isFinite(mins) && mins > 0 ? Math.max(60, mins * 60) : 900;
  return barStartSec + durSec;
}

/**
 * Returns strictly confirmed / closed candles for non-repainting SMC structure evaluation.
 * Drops any candle flagged `confirm === false` and any candle whose UTC exchange close
 * boundary is still in the future relative to `nowMs`.
 */
export function filterClosedSmcKlines(
  klines: BybitKline[],
  interval?: BybitInterval,
  nowMs = Date.now()
): BybitKline[] {
  if (!Array.isArray(klines) || klines.length === 0) return klines;
  const nowSec = nowMs / 1000;
  let end = klines.length;
  while (end > 0) {
    const bar = klines[end - 1];
    if (!bar) {
      end -= 1;
      continue;
    }
    if (bar.confirm === false) {
      end -= 1;
      continue;
    }
    if (interval && getSmcBarCloseSec(bar.time, interval) > nowSec + 1) {
      end -= 1;
      continue;
    }
    break;
  }
  return end === klines.length ? klines : klines.slice(0, end);
}

export interface StructureBreak {
  id: string;
  tier: 'swing' | 'internal';
  kind: 'BOS' | 'CHoCH';
  direction: 'bull' | 'bear';
  price: number;
  startTime: number;
  endTime: number;
  isFirstBos?: boolean;
}

export interface OrderBlock {
  id: string;
  tier?: 'internal' | 'swing';
  direction: 'bull' | 'bear';
  top: number;
  bottom: number;
  startTime: number;
  endTime: number;
  mitigatedTime: number | null;
  invalidated?: boolean;
  invalidatedTime?: number | null;
  origin?: 'choch' | 'bos';
  tapped?: boolean;
}

export interface FairValueGap {
  id: string;
  direction: 'bull' | 'bear';
  top: number;
  bottom: number;
  startTime: number;
  endTime: number;
  mitigatedTime: number | null;
  tapped: boolean;
}

export interface EqualLevel {
  id: string;
  kind: 'EQH' | 'EQL';
  price: number;
  startPrice: number;
  endPrice: number;
  startTime: number;
  endTime: number;
}

export interface PeriodLevel {
  label: 'PDH' | 'PDL' | 'PWH' | 'PWL' | 'PMH' | 'PML';
  price: number;
  startTime?: number;
  endTime?: number;
}

export interface CisdLevel {
  id: string;
  direction: 'bull' | 'bear';
  price: number;
  barIndex: number;
  startTime: number;
  time: number;
}

export interface OteZone {
  direction: 'bull' | 'bear';
  top: number;
  bottom: number;
  waveStart: number;
  waveEnd: number;
  startTime: number;
  endTime: number;
  source: 'swing' | 'internal';
}

export interface ThreeDrivePattern {
  id: string;
  direction: 'bull' | 'bear';
  time: number;
  price: number;
  hasRsiDivergence: boolean;
  drives: [number, number, number];
  rsiValues?: [number, number, number];
}

export interface SwingStructureLabel {
  id: string;
  tag: 'HH' | 'HL' | 'LH' | 'LL';
  time: number;
  price: number;
  direction: 'high' | 'low';
}

export interface StrongWeakLevel {
  id: string;
  kind: 'strong_high' | 'weak_high' | 'strong_low' | 'weak_low';
  label: 'Strong High' | 'Weak High' | 'Strong Low' | 'Weak Low';
  strength: 'strong' | 'weak';
  side: 'high' | 'low';
  price: number;
  startTime: number;
  endTime: number;
}

export interface LiquiditySweep {
  id: string;
  direction: 'bull' | 'bear';
  price: number;
  sweepExtreme: number;
  pivotTime: number;
  sweepTime: number;
}

export interface SmcSignalEvent {
  barIndex: number;
  time: number;
  event:
    | 'internal_bos'
    | 'internal_choch'
    | 'internal_bos_first'
    | 'swing_bos'
    | 'swing_choch'
    | 'swing_bos_first'
    | 'internal_ob_tap'
    | 'internal_ob_tap_choch'
    | 'internal_ob_tap_bos'
    | 'fvg_formed'
    | 'fvg_tap'
    | 'cisd'
    | 'cisd_after_sweep'
    | 'liquidity_sweep'
    | 'three_drive'
    | 'three_drive_rsi';
  direction: 'bullish' | 'bearish';
  level?: number;
  top?: number;
  bottom?: number;
}

export interface PremiumDiscountZones {
  startTime: number;
  endTime: number;
  trailingTop: number;
  trailingBottom: number;
  premiumTop: number;
  premiumBottom: number;
  equilibriumTop: number;
  equilibriumBottom: number;
  discountTop: number;
  discountBottom: number;
}

export interface SmcAnalysisResult {
  bias: StructureBias;
  internalBias: StructureBias;
  structureBreaks: StructureBreak[];
  swingLabels: SwingStructureLabel[];
  strongWeakLevels: StrongWeakLevel[];
  orderBlocks: OrderBlock[];
  swingOrderBlocks: OrderBlock[];
  invalidatedOrderBlocks: OrderBlock[];
  fvgs: FairValueGap[];
  equalLevels: EqualLevel[];
  periodLevels: PeriodLevel[];
  cisdLevels: CisdLevel[];
  oteZone: OteZone | null;
  premiumDiscountZones: PremiumDiscountZones | null;
  liquiditySweeps: LiquiditySweep[];
  threeDrives: ThreeDrivePattern[];
  barBiases: Array<-1 | 0 | 1>;
  events: SmcSignalEvent[];
}

export interface SmcEngineOptions {
  mode?: 'historical' | 'present';
  swingLen?: number;
  internalLen?: number;
  internalFilterConfluence?: boolean;
  fvgAuto?: boolean;
  fvgExtend?: number;
  obCount?: number;
  swingObCount?: number;
  obFilter?: 'atr' | 'cmr';
  obMitigation?: 'highlow' | 'close';
  obTapMode?: 'hold' | 'touch' | 'any';
  equalLen?: number;
  equalThreshold?: number;
  eqTolPct?: number;
  oteLow?: number;
  oteHigh?: number;
  threeLen?: number;
  rsiLen?: number;
}

interface PivotState {
  level: number;
  lastLevel: number;
  crossed: boolean;
  crossedBarIndex: number;
  barIndex: number;
  time: number;
  lastTime: number;
}

interface PivotHistoryItem {
  kind: 'high' | 'low';
  barIndex: number;
  time: number;
  price: number;
}

class LegTracker {
  readonly size: number;
  leg: 0 | 1 = 0;
  readonly high: PivotState = {
    level: Number.NaN,
    lastLevel: Number.NaN,
    crossed: false,
    crossedBarIndex: -1,
    barIndex: -1,
    time: Number.NaN,
    lastTime: Number.NaN,
  };
  readonly low: PivotState = {
    level: Number.NaN,
    lastLevel: Number.NaN,
    crossed: false,
    crossedBarIndex: -1,
    barIndex: -1,
    time: Number.NaN,
    lastTime: Number.NaN,
  };
  readonly hist: PivotHistoryItem[] = [];
  totalPivots = 0;

  constructor(size: number) {
    this.size = Math.max(1, Math.floor(size));
  }

  update(i: number, h: Float64Array, l: Float64Array, ts: Float64Array): void {
    const s = this.size;
    if (i < s) return;

    const prev = this.leg;
    let maxAfter = -Infinity;
    let minAfter = Infinity;
    for (let k = i - s + 1; k <= i; k += 1) {
      if (h[k] > maxAfter) maxAfter = h[k];
      if (l[k] < minAfter) minAfter = l[k];
    }

    const isPivotHigh = h[i - s] > maxAfter;
    const isPivotLow = l[i - s] < minAfter;

    if (isPivotHigh) {
      this.leg = 0;
    } else if (isPivotLow) {
      this.leg = 1;
    }

    const change = this.leg - prev;
    const registerLow =
      change === 1 ||
      (isPivotLow &&
        !isPivotHigh &&
        this.low.crossed &&
        this.low.crossedBarIndex >= 0 &&
        i - s >= this.low.crossedBarIndex);
    const registerHigh =
      change === -1 ||
      (isPivotHigh &&
        this.high.crossed &&
        this.high.crossedBarIndex >= 0 &&
        i - s >= this.high.crossedBarIndex);

    if (registerLow) {
      this.low.lastLevel = this.low.level;
      this.low.lastTime = this.low.time;
      this.low.level = l[i - s];
      this.low.time = ts[i - s];
      this.low.crossed = false;
      this.low.crossedBarIndex = -1;
      this.low.barIndex = i - s;
      this.hist.push({ kind: 'low', barIndex: i - s, time: ts[i - s], price: l[i - s] });
      if (this.hist.length > 12) this.hist.shift();
      this.totalPivots += 1;
    } else if (registerHigh) {
      this.high.lastLevel = this.high.level;
      this.high.lastTime = this.high.time;
      this.high.level = h[i - s];
      this.high.time = ts[i - s];
      this.high.crossed = false;
      this.high.crossedBarIndex = -1;
      this.high.barIndex = i - s;
      this.hist.push({ kind: 'high', barIndex: i - s, time: ts[i - s], price: h[i - s] });
      if (this.hist.length > 12) this.hist.shift();
      this.totalPivots += 1;
    }
  }
}

function computeTrueRange(h: Float64Array, l: Float64Array, c: Float64Array): Float64Array {
  const n = h.length;
  const tr = new Float64Array(n);
  if (n === 0) return tr;
  tr[0] = h[0] - l[0];
  for (let i = 1; i < n; i += 1) {
    const hl = h[i] - l[i];
    const hc = Math.abs(h[i] - c[i - 1]);
    const lc = Math.abs(l[i] - c[i - 1]);
    tr[i] = Math.max(hl, hc, lc);
  }
  return tr;
}

function computeWilderRma(x: Float64Array, length: number): Float64Array {
  const n = x.length;
  const out = new Float64Array(n);
  out.fill(Number.NaN);
  if (length < 1 || n < length) return out;
  let sum = 0;
  for (let i = 0; i < length; i += 1) sum += x[i];
  let v = sum / length;
  out[length - 1] = v;
  for (let k = length; k < n; k += 1) {
    v = (v * (length - 1) + x[k]) / length;
    out[k] = v;
  }
  return out;
}

/** Exact Wilder RSI matching smc.py rsi_wilder(c, length=14). */
function computeWilderRsi(c: Float64Array, length = 14): Float64Array {
  const n = c.length;
  const out = new Float64Array(n);
  out.fill(Number.NaN);
  if (length < 1 || n <= length) return out;

  let sumGain = 0;
  let sumLoss = 0;
  for (let k = 0; k < length; k += 1) {
    const d = c[k + 1] - c[k];
    if (d > 0) sumGain += d;
    else if (d < 0) sumLoss += -d;
  }
  let ag = sumGain / length;
  let al = sumLoss / length;

  const toRsi = (g: number, l: number) =>
    l === 0 ? 100.0 : g === 0 ? 0.0 : 100.0 - 100.0 / (1.0 + g / l);

  out[length] = toRsi(ag, al);
  for (let k = length; k < n - 1; k += 1) {
    const d = c[k + 1] - c[k];
    const gain = d > 0 ? d : 0;
    const loss = d < 0 ? -d : 0;
    ag = (ag * (length - 1) + gain) / length;
    al = (al * (length - 1) + loss) / length;
    out[k + 1] = toRsi(ag, al);
  }
  return out;
}

interface CisdSweepCandidate {
  barIndex: number;
  direction: 'bullish' | 'bearish';
  level: number;
  strictLs: boolean;
  consumed: boolean;
}

interface CisdDetectedItem {
  event: SmcSignalEvent;
  deliveryStartIdx: number;
}

/**
 * Canonical ICT Change in State of Delivery (CISD) detector:
 * - Tracks continuous directional delivery runs (consecutive down-close candles for Bullish CISD,
 *   consecutive up-close candles for Bearish CISD), anchoring at the FIRST candle's open price.
 * - Filters out noisy 1-candle inside pullbacks (requires >= 2 consecutive delivery candles, or a
 *   single dominant manipulation expansion candle >= 0.75 ATR hitting a fresh 3-bar extreme/sweep).
 * - Requires meaningful delivery travel (>= 0.65 ATR), a decisive body close beyond the delivery
 *   origin open (wicks never count), freshness (<= 16 bars), and a genuine state flip, sweep, or
 *   deep counter-delivery leg so existing trends never spam repeat CISD alerts.
 */
function detectCisdLevels(
  ts: Float64Array,
  o: Float64Array,
  h: Float64Array,
  l: Float64Array,
  c: Float64Array,
  atrMeasure: Float64Array,
  cmr: Float64Array,
  sweepCandidates: CisdSweepCandidate[]
): { levels: CisdLevel[]; items: CisdDetectedItem[] } {
  const n = c.length;
  const levels: CisdLevel[] = [];
  const items: CisdDetectedItem[] = [];

  const getAtr = (idx: number): number => {
    const v = atrMeasure[idx];
    if (Number.isFinite(v) && v > 0) return v;
    const cmrVal = cmr[idx];
    return Number.isFinite(cmrVal) && cmrVal > 0 ? cmrVal : 0;
  };

  const hasSweepInWindow = (
    dir: 'bullish' | 'bearish',
    fromIdx: number,
    toIdx: number
  ): boolean => {
    const start = Math.max(0, fromIdx - 2);
    for (let k = sweepCandidates.length - 1; k >= 0; k -= 1) {
      const cand = sweepCandidates[k];
      if (cand.barIndex < start) break;
      if (cand.direction !== dir || cand.barIndex > toIdx) continue;
      if (cand.strictLs) return true;
      if (dir === 'bullish' ? c[toIdx] > cand.level : c[toIdx] < cand.level) {
        return true;
      }
    }
    return false;
  };

  const recentExtreme = (kind: 'low' | 'high', idx: number): number => {
    const from = Math.max(0, idx - 3);
    let ext = kind === 'low' ? Infinity : -Infinity;
    for (let k = from; k < idx; k += 1) {
      if (kind === 'low') {
        if (l[k] < ext) ext = l[k];
      } else if (h[k] > ext) {
        ext = h[k];
      }
    }
    return ext;
  };

  let bearSeqOpen = Number.NaN;
  let bearSeqStartIdx = -1;
  let bearLastBarIdx = -1;
  let bearRunLen = 0;
  let bearRunLow = Infinity;
  let bearSeqUsed = true;

  let bullSeqOpen = Number.NaN;
  let bullSeqStartIdx = -1;
  let bullLastBarIdx = -1;
  let bullRunLen = 0;
  let bullRunHigh = -Infinity;
  let bullSeqUsed = true;

  let lastCisdDir: 'bullish' | 'bearish' | null = null;
  let lastBullCisdLow = Infinity;
  let lastBearCisdHigh = -Infinity;

  for (let i = 0; i < n; i += 1) {
    const isBear = c[i] < o[i];
    const isBull = c[i] > o[i];
    const barRange = Math.max(h[i] - l[i], 1e-12);
    const barBody = Math.abs(c[i] - o[i]);
    const bodyRatio = barBody / barRange;
    const curAtr = getAtr(i);

    // 1. Check Bullish CISD against pending bearish delivery sequence
    if (!bearSeqUsed && !Number.isNaN(bearSeqOpen)) {
      if (i - bearLastBarIdx > 16) {
        bearSeqUsed = true;
      } else if (isBull && c[i] > bearSeqOpen) {
        const travel = bearSeqOpen - Math.min(bearRunLow, l[i]);
        const minConfirmBodyOk =
          bodyRatio >= 0.25 && (curAtr <= 0 || barBody >= curAtr * 0.25);

        const startIdx = bearSeqStartIdx >= 0 ? bearSeqStartIdx : Math.max(0, i - 1);
        const sweptLow = hasSweepInWindow('bullish', startIdx, i);

        let singleBarQualified = false;
        if (bearRunLen === 1) {
          const dBody = Math.abs(o[startIdx] - c[startIdx]);
          const dRange = Math.max(h[startIdx] - l[startIdx], 1e-12);
          const prevLow = recentExtreme('low', startIdx);
          singleBarQualified =
            dBody / dRange >= 0.45 &&
            (curAtr <= 0 || dBody >= curAtr * 0.75) &&
            (sweptLow || l[startIdx] <= prevLow);
        }

        const runQualified = bearRunLen >= 2 || singleBarQualified;
        const travelOk = curAtr <= 0 || travel >= curAtr * 0.65;
        const isStateFlipOrSignificantLeg =
          lastCisdDir !== 'bullish' ||
          sweptLow ||
          bearRunLow < lastBullCisdLow ||
          curAtr <= 0 ||
          travel >= curAtr * 1.2;

        if (minConfirmBodyOk && runQualified && travelOk && isStateFlipOrSignificantLeg) {
          const startTime = ts[startIdx];
          levels.push({
            id: `cisd-bull-${ts[i]}-${i}`,
            direction: 'bull',
            price: bearSeqOpen,
            barIndex: i,
            startTime,
            time: ts[i],
          });
          items.push({
            deliveryStartIdx: startIdx,
            event: {
              barIndex: i,
              time: ts[i],
              event: 'cisd',
              direction: 'bullish',
              level: bearSeqOpen,
            },
          });
          bearSeqUsed = true;
          lastCisdDir = 'bullish';
          lastBullCisdLow = Math.min(bearRunLow, l[i]);
        }
      }
    }

    // 2. Check Bearish CISD against pending bullish delivery sequence
    if (!bullSeqUsed && !Number.isNaN(bullSeqOpen)) {
      if (i - bullLastBarIdx > 16) {
        bullSeqUsed = true;
      } else if (isBear && c[i] < bullSeqOpen) {
        const travel = Math.max(bullRunHigh, h[i]) - bullSeqOpen;
        const minConfirmBodyOk =
          bodyRatio >= 0.25 && (curAtr <= 0 || barBody >= curAtr * 0.25);

        const startIdx = bullSeqStartIdx >= 0 ? bullSeqStartIdx : Math.max(0, i - 1);
        const sweptHigh = hasSweepInWindow('bearish', startIdx, i);

        let singleBarQualified = false;
        if (bullRunLen === 1) {
          const uBody = Math.abs(c[startIdx] - o[startIdx]);
          const uRange = Math.max(h[startIdx] - l[startIdx], 1e-12);
          const prevHigh = recentExtreme('high', startIdx);
          singleBarQualified =
            uBody / uRange >= 0.45 &&
            (curAtr <= 0 || uBody >= curAtr * 0.75) &&
            (sweptHigh || h[startIdx] >= prevHigh);
        }

        const runQualified = bullRunLen >= 2 || singleBarQualified;
        const travelOk = curAtr <= 0 || travel >= curAtr * 0.65;
        const isStateFlipOrSignificantLeg =
          lastCisdDir !== 'bearish' ||
          sweptHigh ||
          bullRunHigh > lastBearCisdHigh ||
          curAtr <= 0 ||
          travel >= curAtr * 1.2;

        if (minConfirmBodyOk && runQualified && travelOk && isStateFlipOrSignificantLeg) {
          const startTime = ts[startIdx];
          levels.push({
            id: `cisd-bear-${ts[i]}-${i}`,
            direction: 'bear',
            price: bullSeqOpen,
            barIndex: i,
            startTime,
            time: ts[i],
          });
          items.push({
            deliveryStartIdx: startIdx,
            event: {
              barIndex: i,
              time: ts[i],
              event: 'cisd',
              direction: 'bearish',
              level: bullSeqOpen,
            },
          });
          bullSeqUsed = true;
          lastCisdDir = 'bearish';
          lastBearCisdHigh = Math.max(bullRunHigh, h[i]);
        }
      }
    }

    // 3. Track consecutive delivery sequences without letting inside chop overwrite active origins
    if (isBear) {
      if (!bearSeqUsed && (bearLastBarIdx === i - 1 || (i >= 2 && c[i - 1] === o[i - 1] && bearLastBarIdx === i - 2))) {
        bearRunLen += 1;
        bearLastBarIdx = i;
        if (l[i] < bearRunLow) bearRunLow = l[i];
      } else {
        const keepPriorOrigin =
          !bearSeqUsed &&
          bearRunLen >= 2 &&
          i - bearLastBarIdx <= 4 &&
          l[i] >= bearRunLow &&
          o[i] < bearSeqOpen;
        if (!keepPriorOrigin) {
          bearSeqOpen = o[i];
          bearSeqStartIdx = i;
          bearLastBarIdx = i;
          bearRunLen = 1;
          bearRunLow = l[i];
          bearSeqUsed = false;
        }
      }
    } else if (isBull) {
      if (!bullSeqUsed && (bullLastBarIdx === i - 1 || (i >= 2 && c[i - 1] === o[i - 1] && bullLastBarIdx === i - 2))) {
        bullRunLen += 1;
        bullLastBarIdx = i;
        if (h[i] > bullRunHigh) bullRunHigh = h[i];
      } else {
        const keepPriorOrigin =
          !bullSeqUsed &&
          bullRunLen >= 2 &&
          i - bullLastBarIdx <= 4 &&
          h[i] <= bullRunHigh &&
          o[i] > bullSeqOpen;
        if (!keepPriorOrigin) {
          bullSeqOpen = o[i];
          bullSeqStartIdx = i;
          bullLastBarIdx = i;
          bullRunLen = 1;
          bullRunHigh = h[i];
          bullSeqUsed = false;
        }
      }
    }
  }

  return { levels: levels.slice(-8), items };
}

/** Compute active OTE (61.8%–79%) zone on the final bar, matching smc.py _analyze_htf lines 783–815. */
function computeActiveOteZone(
  ts: Float64Array,
  h: Float64Array,
  l: Float64Array,
  swing: LegTracker,
  internal: LegTracker,
  oteLow: number,
  oteHigh: number
): OteZone | null {
  const n = ts.length;
  if (n < 4) return null;
  const k = n - 1;

  const candidates: Array<{ trk: LegTracker; source: 'swing' | 'internal' }> = [
    { trk: swing, source: 'swing' },
    { trk: internal, source: 'internal' },
  ];

  for (const { trk, source } of candidates) {
    const hp = trk.high;
    const lp = trk.low;
    if (hp.barIndex < 0 || lp.barIndex < 0 || k <= Math.max(hp.barIndex, lp.barIndex)) {
      continue;
    }

    const bull = lp.barIndex < hp.barIndex;
    let eIdx: number;
    let ePx: number;
    let sPx: number;
    let valid: boolean;

    if (bull) {
      eIdx = hp.barIndex;
      ePx = h[hp.barIndex];
      let minLow = l[hp.barIndex];
      for (let j = hp.barIndex + 1; j <= k; j += 1) {
        if (h[j] > ePx) {
          ePx = h[j];
          eIdx = j;
        }
        if (l[j] < minLow) minLow = l[j];
      }
      sPx = lp.level;
      valid = minLow >= sPx;
    } else {
      eIdx = lp.barIndex;
      ePx = l[lp.barIndex];
      let maxHigh = h[lp.barIndex];
      for (let j = lp.barIndex + 1; j <= k; j += 1) {
        if (l[j] < ePx) {
          ePx = l[j];
          eIdx = j;
        }
        if (h[j] > maxHigh) maxHigh = h[j];
      }
      sPx = hp.level;
      valid = maxHigh <= sPx;
    }

    const rng = Math.abs(ePx - sPx);
    if (valid && rng > 0 && eIdx < k) {
      if (bull) {
        const zHi = ePx - oteLow * rng;
        const zLo = ePx - oteHigh * rng;
        return {
          direction: 'bull',
          top: zHi,
          bottom: zLo,
          waveStart: sPx,
          waveEnd: ePx,
          startTime: ts[eIdx],
          endTime: ts[k],
          source,
        };
      }
      const zLo = ePx + oteLow * rng;
      const zHi = ePx + oteHigh * rng;
      return {
        direction: 'bear',
        top: zHi,
        bottom: zLo,
        waveStart: sPx,
        waveEnd: ePx,
        startTime: ts[eIdx],
        endTime: ts[k],
        source,
      };
    }
    break;
  }

  return null;
}

export function extractPeriodLevels(input: {
  daily?: BybitKline[];
  weekly?: BybitKline[];
  monthly?: BybitKline[];
}): PeriodLevel[] {
  const levels: PeriodLevel[] = [];
  if (input.daily && input.daily.length >= 2) {
    const prevDay = input.daily[input.daily.length - 2];
    const curDay = input.daily[input.daily.length - 1];
    levels.push({ label: 'PDH', price: prevDay.high, startTime: prevDay.time, endTime: curDay.time });
    levels.push({ label: 'PDL', price: prevDay.low, startTime: prevDay.time, endTime: curDay.time });
  }
  if (input.weekly && input.weekly.length >= 2) {
    const prevWeek = input.weekly[input.weekly.length - 2];
    const curWeek = input.weekly[input.weekly.length - 1];
    levels.push({ label: 'PWH', price: prevWeek.high, startTime: prevWeek.time, endTime: curWeek.time });
    levels.push({ label: 'PWL', price: prevWeek.low, startTime: prevWeek.time, endTime: curWeek.time });
  }
  if (input.monthly && input.monthly.length >= 2) {
    const prevMonth = input.monthly[input.monthly.length - 2];
    const curMonth = input.monthly[input.monthly.length - 1];
    levels.push({ label: 'PMH', price: prevMonth.high, startTime: prevMonth.time, endTime: curMonth.time });
    levels.push({ label: 'PML', price: prevMonth.low, startTime: prevMonth.time, endTime: curMonth.time });
  }
  return levels;
}

interface InternalObRecord {
  id: string;
  tier: 'internal' | 'swing';
  direction: 'bull' | 'bear';
  top: number;
  bottom: number;
  formedIdx: number;
  barIdx: number;
  startTime: number;
  origin: 'choch' | 'bos';
  tapped: boolean;
  mitigatedTime: number | null;
  invalidated: boolean;
  invalidatedTime: number | null;
}

interface InternalFvgRecord {
  id: string;
  direction: 'bull' | 'bear';
  top: number;
  bottom: number;
  formedIdx: number;
  startTime: number;
  tapped: boolean;
  mitigatedIdx: number | null;
  mitigatedTime: number | null;
}

export function computeSmcAnalysis(
  klines: BybitKline[],
  periodLevels: PeriodLevel[] = [],
  options: SmcEngineOptions = {}
): SmcAnalysisResult {
  const n = klines.length;
  if (n < 16) {
    return {
      bias: 'Neutral',
      internalBias: 'Neutral',
      structureBreaks: [],
      swingLabels: [],
      strongWeakLevels: [],
      orderBlocks: [],
      swingOrderBlocks: [],
      invalidatedOrderBlocks: [],
      fvgs: [],
      equalLevels: [],
      periodLevels,
      cisdLevels: [],
      oteZone: null,
      premiumDiscountZones: null,
      liquiditySweeps: [],
      threeDrives: [],
      barBiases: new Array(n).fill(0),
      events: [],
    };
  }

  // Exact SMC 3.1 adaptive length clamping
  const mode = options.mode === 'present' ? 'present' : 'historical';
  const reqInt = Math.max(2, Math.floor(options.internalLen ?? 5));
  const reqSwg = Math.max(reqInt + 1, Math.floor(options.swingLen ?? 50));
  const effInt = Math.min(reqInt, Math.max(2, Math.floor(n / 6)));
  const effSwg =
    n < reqSwg * 2 ? Math.min(reqSwg, Math.max(effInt + 1, Math.floor(n / 4))) : reqSwg;
  const reqEq = Math.max(1, Math.floor(options.equalLen ?? 3));
  const effEq = Math.min(reqEq, Math.max(1, Math.floor(n / 8)));

  const internalFilterConfluence = options.internalFilterConfluence ?? false;
  const fvgAuto = options.fvgAuto ?? false;
  const fvgExtend = Math.max(0, Math.min(40, Math.floor(options.fvgExtend ?? 10)));
  const obCount = Math.max(1, Math.min(20, Math.floor(options.obCount ?? 5)));
  const swingObCount = Math.max(1, Math.min(20, Math.floor(options.swingObCount ?? 5)));
  const obFilter = options.obFilter ?? 'atr';
  const obMitigation = options.obMitigation === 'close' ? 'close' : 'highlow';
  const obTapMode = options.obTapMode ?? 'hold';
  const equalThreshold = Math.max(0, Math.min(1, options.equalThreshold ?? 0.1));
  const eqTolPct = options.eqTolPct ?? 0.0015;
  const oteLow = options.oteLow ?? 0.618;
  const oteHigh = options.oteHigh ?? 0.79;
  const threeLen = Math.max(2, Math.floor(options.threeLen ?? 5));
  const rsiLen = Math.max(2, Math.floor(options.rsiLen ?? 14));

  const ts = new Float64Array(n);
  const o = new Float64Array(n);
  const h = new Float64Array(n);
  const l = new Float64Array(n);
  const c = new Float64Array(n);

  for (let i = 0; i < n; i += 1) {
    ts[i] = klines[i].time;
    o[i] = klines[i].open;
    h[i] = klines[i].high;
    l[i] = klines[i].low;
    c[i] = klines[i].close;
  }

  // Exact SMC 3.1 ta.atr(200) & Cumulative Mean Range (ta.cum(ta.tr) / bar_index)
  const tr = computeTrueRange(h, l, c);
  const cmr = new Float64Array(n);
  cmr[0] = tr[0];
  let cumTr = tr[0];
  for (let i = 1; i < n; i += 1) {
    cumTr += tr[i];
    cmr[i] = cumTr / i;
  }
  const atrPeriod = n >= 200 ? 200 : Math.max(14, Math.floor(n / 2));
  const atrMeasure = computeWilderRma(tr, atrPeriod);
  const vol = obFilter === 'cmr' ? cmr : atrMeasure;

  const parsedHigh = new Float64Array(n);
  const parsedLow = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const v = !Number.isNaN(vol[i]) ? vol[i] : cmr[i];
    const hv = !Number.isNaN(v) && h[i] - l[i] >= 2.0 * v;
    parsedHigh[i] = hv ? l[i] : h[i];
    parsedLow[i] = hv ? h[i] : l[i];
  }

  const rsi = computeWilderRsi(c, rsiLen);
  const swing = new LegTracker(effSwg);
  const internal = new LegTracker(effInt);
  const equalTracker = new LegTracker(effEq);
  const td = new LegTracker(Math.min(threeLen, Math.max(2, Math.floor(n / 8))));
  let tdSeenPivots = 0;

  let swingBiasNum: -1 | 0 | 1 = 0;
  let internalBiasNum: -1 | 0 | 1 = 0;
  let afterChochSwing = false;
  let afterChochInternal = false;

  const swingBreaks: StructureBreak[] = [];
  const internalBreaks: StructureBreak[] = [];
  const swingLabels: SwingStructureLabel[] = [];
  const activeInternalObs: InternalObRecord[] = [];
  const activeSwingObs: InternalObRecord[] = [];
  const wickMitigatedObs: InternalObRecord[] = [];
  const invalidatedObs: InternalObRecord[] = [];
  const activeFvgs: InternalFvgRecord[] = [];
  const mitigatedFvgs: InternalFvgRecord[] = [];
  const equalLevels: EqualLevel[] = [];
  const liquiditySweeps: LiquiditySweep[] = [];
  const threeDrives: ThreeDrivePattern[] = [];
  const barBiases: Array<-1 | 0 | 1> = new Array(n).fill(0);
  const events: SmcSignalEvent[] = [];

  // Track recent un-swept local high/low liquidity pools for Liquidity Sweep (LS) detection
  const localHighPools: Array<{ price: number; time: number; barIdx: number; resolved: boolean }> = [];
  const localLowPools: Array<{ price: number; time: number; barIdx: number; resolved: boolean }> = [];
  const sweepCandidates: Array<{
    barIndex: number;
    direction: 'bullish' | 'bearish';
    level: number;
    strictLs: boolean;
    consumed: boolean;
  }> = [];
  const sweptPeriodHighKeys = new Set<string>();
  const sweptPeriodLowKeys = new Set<string>();

  // Trailing swing extremes for Strong/Weak High & Strong/Weak Low lines & Premium/Discount zones
  let trailingTop = h[0];
  let trailingTopTime = ts[0];
  let trailingBottom = l[0];
  let trailingBottomTime = ts[0];

  let cumDelta = 0;

  const storeOb = (
    i: number,
    pivot: PivotState,
    tier: 'internal' | 'swing',
    direction: 'bull' | 'bear',
    origin: 'choch' | 'bos'
  ) => {
    const a = pivot.barIndex;
    if (a < 0 || a >= i) return;
    let idx = a;
    if (direction === 'bull') {
      let minVal = parsedLow[a];
      for (let k = a + 1; k < i; k += 1) {
        if (parsedLow[k] < minVal) {
          minVal = parsedLow[k];
          idx = k;
        }
      }
    } else {
      let maxVal = parsedHigh[a];
      for (let k = a + 1; k < i; k += 1) {
        if (parsedHigh[k] > maxVal) {
          maxVal = parsedHigh[k];
          idx = k;
        }
      }
    }

    const target = tier === 'swing' ? activeSwingObs : activeInternalObs;
    target.unshift({
      id: `ob-${tier}-${direction}-${origin}-${ts[idx]}-${i}`,
      tier,
      direction,
      top: h[idx],
      bottom: l[idx],
      formedIdx: i,
      barIdx: idx,
      startTime: ts[idx],
      origin,
      tapped: false,
      mitigatedTime: null,
      invalidated: false,
      invalidatedTime: null,
    });
    if (target.length > 100) target.length = 100;
  };

  const checkStructure = (
    i: number,
    tier: 'internal' | 'swing',
    trk: LegTracker,
    extraHighOk: boolean,
    extraLowOk: boolean,
    drawHighLine = true,
    drawLowLine = true
  ) => {
    const pHigh = trk.high;
    if (
      !Number.isNaN(pHigh.level) &&
      !pHigh.crossed &&
      extraHighOk &&
      c[i] > pHigh.level
    ) {
      const currentBias = tier === 'swing' ? swingBiasNum : internalBiasNum;
      const isChoch = currentBias === -1;
      const kind: 'BOS' | 'CHoCH' = isChoch ? 'CHoCH' : 'BOS';
      const tag: 'choch' | 'bos' = isChoch ? 'choch' : 'bos';
      pHigh.crossed = true;
      pHigh.crossedBarIndex = i;

      if (tier === 'swing') swingBiasNum = 1;
      else internalBiasNum = 1;

      let isFirstBos = false;
      if (isChoch) {
        if (tier === 'swing') afterChochSwing = true;
        else afterChochInternal = true;
      } else if (tier === 'swing' ? afterChochSwing : afterChochInternal) {
        if (tier === 'swing') afterChochSwing = false;
        else afterChochInternal = false;
        isFirstBos = true;
        events.push({
          barIndex: i,
          time: ts[i],
          event: tier === 'swing' ? 'swing_bos_first' : 'internal_bos_first',
          direction: 'bullish',
          level: pHigh.level,
        });
      }

      if (drawHighLine || isFirstBos) {
        const pivotTime = pHigh.barIndex >= 0 ? ts[pHigh.barIndex] : ts[Math.max(0, i - trk.size)];
        const brk: StructureBreak = {
          id: `${tier}-bull-${pivotTime}-${ts[i]}`,
          tier,
          kind,
          direction: 'bull',
          price: pHigh.level,
          startTime: pivotTime,
          endTime: ts[i],
          isFirstBos,
        };
        if (tier === 'swing') swingBreaks.push(brk);
        else internalBreaks.push(brk);
      }

      events.push({
        barIndex: i,
        time: ts[i],
        event: `${tier}_${tag}` as SmcSignalEvent['event'],
        direction: 'bullish',
        level: pHigh.level,
      });

      storeOb(i, pHigh, tier, 'bull', tag);
    }

    const pLow = trk.low;
    if (
      !Number.isNaN(pLow.level) &&
      !pLow.crossed &&
      extraLowOk &&
      c[i] < pLow.level
    ) {
      const currentBias = tier === 'swing' ? swingBiasNum : internalBiasNum;
      const isChoch = currentBias === 1;
      const kind: 'BOS' | 'CHoCH' = isChoch ? 'CHoCH' : 'BOS';
      const tag: 'choch' | 'bos' = isChoch ? 'choch' : 'bos';
      pLow.crossed = true;
      pLow.crossedBarIndex = i;

      if (tier === 'swing') swingBiasNum = -1;
      else internalBiasNum = -1;

      let isFirstBos = false;
      if (isChoch) {
        if (tier === 'swing') afterChochSwing = true;
        else afterChochInternal = true;
      } else if (tier === 'swing' ? afterChochSwing : afterChochInternal) {
        if (tier === 'swing') afterChochSwing = false;
        else afterChochInternal = false;
        isFirstBos = true;
        events.push({
          barIndex: i,
          time: ts[i],
          event: tier === 'swing' ? 'swing_bos_first' : 'internal_bos_first',
          direction: 'bearish',
          level: pLow.level,
        });
      }

      if (drawLowLine || isFirstBos) {
        const pivotTime = pLow.barIndex >= 0 ? ts[pLow.barIndex] : ts[Math.max(0, i - trk.size)];
        const brk: StructureBreak = {
          id: `${tier}-bear-${pivotTime}-${ts[i]}`,
          tier,
          kind,
          direction: 'bear',
          price: pLow.level,
          startTime: pivotTime,
          endTime: ts[i],
          isFirstBos,
        };
        if (tier === 'swing') swingBreaks.push(brk);
        else internalBreaks.push(brk);
      }

      events.push({
        barIndex: i,
        time: ts[i],
        event: `${tier}_${tag}` as SmcSignalEvent['event'],
        direction: 'bearish',
        level: pLow.level,
      });

      storeOb(i, pLow, tier, 'bear', tag);
    }
  };

  for (let i = 0; i < n; i += 1) {
    const prevSwgHIdx = swing.high.barIndex;
    const prevSwgLIdx = swing.low.barIndex;
    const prevIntHIdx = internal.high.barIndex;
    const prevIntLIdx = internal.low.barIndex;
    const prevEqHIdx = equalTracker.high.barIndex;
    const prevEqLIdx = equalTracker.low.barIndex;

    swing.update(i, h, l, ts);
    internal.update(i, h, l, ts);
    equalTracker.update(i, h, l, ts);

    // Swing Structure Labels (HH, LH, HL, LL) & trailing Strong/Weak anchors (SMC 3.1)
    if (swing.high.barIndex !== prevSwgHIdx && swing.high.barIndex >= 0) {
      const idx = swing.high.barIndex;
      const lvl = swing.high.level;
      const prev = swing.high.lastLevel;
      const tag: 'HH' | 'LH' = !Number.isNaN(prev) && lvl > prev ? 'HH' : Number.isNaN(prev) ? 'HH' : 'LH';
      swingLabels.push({
        id: `swg-lbl-h-${ts[idx]}`,
        tag,
        time: ts[idx],
        price: lvl,
        direction: 'high',
      });
      trailingTop = lvl;
      trailingTopTime = ts[idx];
    }

    if (swing.low.barIndex !== prevSwgLIdx && swing.low.barIndex >= 0) {
      const idx = swing.low.barIndex;
      const lvl = swing.low.level;
      const prev = swing.low.lastLevel;
      const tag: 'HL' | 'LL' = !Number.isNaN(prev) && lvl < prev ? 'LL' : 'HL';
      swingLabels.push({
        id: `swg-lbl-l-${ts[idx]}`,
        tag,
        time: ts[idx],
        price: lvl,
        direction: 'low',
      });
      trailingBottom = lvl;
      trailingBottomTime = ts[idx];
    }

    // Update trailing extremes immediately if price makes a new extreme (SMC 3.1 updateTrailingExtremes)
    if (h[i] >= trailingTop) {
      trailingTop = h[i];
      trailingTopTime = ts[i];
    }
    if (l[i] <= trailingBottom) {
      trailingBottom = l[i];
      trailingBottomTime = ts[i];
    }

    // Register newly confirmed local highs & lows as liquidity pools for LS detection
    if (internal.high.barIndex !== prevIntHIdx && internal.high.barIndex >= 0) {
      const idx = internal.high.barIndex;
      localHighPools.push({ price: h[idx], time: ts[idx], barIdx: idx, resolved: false });
      if (localHighPools.length > 24) localHighPools.shift();
    }
    if (swing.high.barIndex !== prevSwgHIdx && swing.high.barIndex >= 0) {
      const idx = swing.high.barIndex;
      if (!localHighPools.some((p) => p.barIdx === idx)) {
        localHighPools.push({ price: h[idx], time: ts[idx], barIdx: idx, resolved: false });
        if (localHighPools.length > 24) localHighPools.shift();
      }
    }
    if (internal.low.barIndex !== prevIntLIdx && internal.low.barIndex >= 0) {
      const idx = internal.low.barIndex;
      localLowPools.push({ price: l[idx], time: ts[idx], barIdx: idx, resolved: false });
      if (localLowPools.length > 24) localLowPools.shift();
    }
    if (swing.low.barIndex !== prevSwgLIdx && swing.low.barIndex >= 0) {
      const idx = swing.low.barIndex;
      if (!localLowPools.some((p) => p.barIdx === idx)) {
        localLowPools.push({ price: l[idx], time: ts[idx], barIdx: idx, resolved: false });
        if (localLowPools.length > 24) localLowPools.shift();
      }
    }

    // Exact SMC 3.1 Equal Highs / Equal Lows using equalTracker + equalThreshold * atrMeasure
    const curAtr = !Number.isNaN(atrMeasure[i]) ? atrMeasure[i] : cmr[i];

    // Liquidity Sweep (LS): long wick breaks local high/low and immediately reverses back inside
    const barRange = h[i] - l[i];
    if (barRange > 0 && i >= 1) {
      const barBody = Math.abs(c[i] - o[i]);
      const barUpperWick = h[i] - Math.max(o[i], c[i]);
      const barLowerWick = Math.min(o[i], c[i]) - l[i];
      const minWickAtrOk = curAtr <= 0 || barRange >= curAtr * 0.22;

      let bestBearSweep: { price: number; time: number } | null = null;
      let bestBearPoolSweepPrice: number | null = null;
      for (const pool of localHighPools) {
        if (pool.resolved || pool.barIdx >= i) continue;
        if (h[i] > pool.price) {
          pool.resolved = true;
          if (bestBearPoolSweepPrice === null || pool.price > bestBearPoolSweepPrice) {
            bestBearPoolSweepPrice = pool.price;
          }
          const isBearLs =
            minWickAtrOk &&
            c[i] < pool.price &&
            barUpperWick >= Math.max(barRange * 0.36, barBody * 1.1) &&
            barUpperWick > barLowerWick;
          if (isBearLs && (!bestBearSweep || pool.price > bestBearSweep.price)) {
            bestBearSweep = { price: pool.price, time: pool.time };
          }
        }
      }
      if (bestBearSweep) {
        liquiditySweeps.push({
          id: `ls-bear-${bestBearSweep.time}-${ts[i]}`,
          direction: 'bear',
          price: bestBearSweep.price,
          sweepExtreme: h[i],
          pivotTime: bestBearSweep.time,
          sweepTime: ts[i],
        });
        events.push({
          barIndex: i,
          time: ts[i],
          event: 'liquidity_sweep',
          direction: 'bearish',
          level: bestBearSweep.price,
        });
        sweepCandidates.push({
          barIndex: i,
          direction: 'bearish',
          level: bestBearSweep.price,
          strictLs: true,
          consumed: false,
        });
      } else if (bestBearPoolSweepPrice !== null) {
        sweepCandidates.push({
          barIndex: i,
          direction: 'bearish',
          level: bestBearPoolSweepPrice,
          strictLs: false,
          consumed: false,
        });
      }

      let bestBullSweep: { price: number; time: number } | null = null;
      let bestBullPoolSweepPrice: number | null = null;
      for (const pool of localLowPools) {
        if (pool.resolved || pool.barIdx >= i) continue;
        if (l[i] < pool.price) {
          pool.resolved = true;
          if (bestBullPoolSweepPrice === null || pool.price < bestBullPoolSweepPrice) {
            bestBullPoolSweepPrice = pool.price;
          }
          const isBullLs =
            minWickAtrOk &&
            c[i] > pool.price &&
            barLowerWick >= Math.max(barRange * 0.36, barBody * 1.1) &&
            barLowerWick > barUpperWick;
          if (isBullLs && (!bestBullSweep || pool.price < bestBullSweep.price)) {
            bestBullSweep = { price: pool.price, time: pool.time };
          }
        }
      }
      if (bestBullSweep) {
        liquiditySweeps.push({
          id: `ls-bull-${bestBullSweep.time}-${ts[i]}`,
          direction: 'bull',
          price: bestBullSweep.price,
          sweepExtreme: l[i],
          pivotTime: bestBullSweep.time,
          sweepTime: ts[i],
        });
        events.push({
          barIndex: i,
          time: ts[i],
          event: 'liquidity_sweep',
          direction: 'bullish',
          level: bestBullSweep.price,
        });
        sweepCandidates.push({
          barIndex: i,
          direction: 'bullish',
          level: bestBullSweep.price,
          strictLs: true,
          consumed: false,
        });
      } else if (bestBullPoolSweepPrice !== null) {
        sweepCandidates.push({
          barIndex: i,
          direction: 'bullish',
          level: bestBullPoolSweepPrice,
          strictLs: false,
          consumed: false,
        });
      }

      for (const pl of periodLevels) {
        if (!Number.isFinite(pl.price)) continue;
        const isHighLevel = pl.label === 'PDH' || pl.label === 'PWH' || pl.label === 'PMH';
        const isLowLevel = pl.label === 'PDL' || pl.label === 'PWL' || pl.label === 'PML';
        const pKey = `${pl.label}:${pl.price}`;
        if (isHighLevel && !sweptPeriodHighKeys.has(pKey) && h[i] > pl.price && h[i - 1] <= pl.price) {
          sweptPeriodHighKeys.add(pKey);
          sweepCandidates.push({
            barIndex: i,
            direction: 'bearish',
            level: pl.price,
            strictLs: c[i] < pl.price,
            consumed: false,
          });
        }
        if (isLowLevel && !sweptPeriodLowKeys.has(pKey) && l[i] < pl.price && l[i - 1] >= pl.price) {
          sweptPeriodLowKeys.add(pKey);
          sweepCandidates.push({
            barIndex: i,
            direction: 'bullish',
            level: pl.price,
            strictLs: c[i] > pl.price,
            consumed: false,
          });
        }
      }
    }
    if (equalTracker.high.barIndex !== prevEqHIdx && equalTracker.high.barIndex >= 0) {
      const currIdx = equalTracker.high.barIndex;
      const currLvl = equalTracker.high.level;
      const prevLvl = equalTracker.high.lastLevel;
      const prevTime = equalTracker.high.lastTime;
      const currTime = ts[currIdx];
      if (!Number.isNaN(prevLvl) && Number.isFinite(prevTime)) {
        const tol = curAtr > 0 ? equalThreshold * curAtr : Math.abs(prevLvl) * eqTolPct;
        if (Math.abs(prevLvl - currLvl) < tol) {
          equalLevels.push({
            id: `eqh-${prevTime}-${currTime}`,
            kind: 'EQH',
            price: currLvl,
            startPrice: prevLvl,
            endPrice: currLvl,
            startTime: prevTime,
            endTime: currTime,
          });
        }
      }
    }

    if (equalTracker.low.barIndex !== prevEqLIdx && equalTracker.low.barIndex >= 0) {
      const currIdx = equalTracker.low.barIndex;
      const currLvl = equalTracker.low.level;
      const prevLvl = equalTracker.low.lastLevel;
      const prevTime = equalTracker.low.lastTime;
      const currTime = ts[currIdx];
      if (!Number.isNaN(prevLvl) && Number.isFinite(prevTime)) {
        const tol = curAtr > 0 ? equalThreshold * curAtr : Math.abs(prevLvl) * eqTolPct;
        if (Math.abs(prevLvl - currLvl) < tol) {
          equalLevels.push({
            id: `eql-${prevTime}-${currTime}`,
            kind: 'EQL',
            price: currLvl,
            startPrice: prevLvl,
            endPrice: currLvl,
            startTime: prevTime,
            endTime: currTime,
          });
        }
      }
    }

    // Order Block taps & mitigation (exact SMC 3.1 High/Low vs Close mitigation source)
    const bearMitSrc = obMitigation === 'close' ? c[i] : h[i];
    const bullMitSrc = obMitigation === 'close' ? c[i] : l[i];

    const checkLimit = Math.min(obCount, activeInternalObs.length);
    for (let k = 0; k < checkLimit; k += 1) {
      const ob = activeInternalObs[k];
      if (ob.tapped) continue;
      const hit =
        (ob.direction === 'bull' && l[i] <= ob.top) ||
        (ob.direction === 'bear' && h[i] >= ob.bottom);
      const broke =
        (ob.direction === 'bull' && bullMitSrc < ob.bottom) ||
        (ob.direction === 'bear' && bearMitSrc > ob.top);
      if (hit && !(broke && obTapMode === 'hold')) {
        ob.tapped = true;
        const dir = ob.direction === 'bull' ? 'bullish' : 'bearish';
        events.push({
          barIndex: i,
          time: ts[i],
          event: 'internal_ob_tap',
          direction: dir,
          top: ob.top,
          bottom: ob.bottom,
        });
        events.push({
          barIndex: i,
          time: ts[i],
          event: ob.origin === 'choch' ? 'internal_ob_tap_choch' : 'internal_ob_tap_bos',
          direction: dir,
          top: ob.top,
          bottom: ob.bottom,
        });
      }
    }

    // Reverse iteration deleteOrderBlocks (SMC 3.1 lines 367-389) + close-beyond-outer-boundary Invalidation
    for (let k = activeInternalObs.length - 1; k >= 0; k -= 1) {
      const ob = activeInternalObs[k];
      const closedBeyond =
        (ob.direction === 'bull' && c[i] < ob.bottom) ||
        (ob.direction === 'bear' && c[i] > ob.top);
      const broken =
        (ob.direction === 'bull' && bullMitSrc < ob.bottom) ||
        (ob.direction === 'bear' && bearMitSrc > ob.top);
      if (closedBeyond) {
        ob.mitigatedTime = ob.mitigatedTime ?? ts[i];
        ob.invalidated = true;
        ob.invalidatedTime = ts[i];
        invalidatedObs.push(ob);
        activeInternalObs.splice(k, 1);
      } else if (broken) {
        ob.mitigatedTime = ts[i];
        wickMitigatedObs.push(ob);
        if (wickMitigatedObs.length > 32) wickMitigatedObs.shift();
        activeInternalObs.splice(k, 1);
      }
    }
    for (let k = activeSwingObs.length - 1; k >= 0; k -= 1) {
      const ob = activeSwingObs[k];
      const closedBeyond =
        (ob.direction === 'bull' && c[i] < ob.bottom) ||
        (ob.direction === 'bear' && c[i] > ob.top);
      const broken =
        (ob.direction === 'bull' && bullMitSrc < ob.bottom) ||
        (ob.direction === 'bear' && bearMitSrc > ob.top);
      if (closedBeyond) {
        ob.mitigatedTime = ob.mitigatedTime ?? ts[i];
        ob.invalidated = true;
        ob.invalidatedTime = ts[i];
        invalidatedObs.push(ob);
        activeSwingObs.splice(k, 1);
      } else if (broken) {
        ob.mitigatedTime = ts[i];
        wickMitigatedObs.push(ob);
        if (wickMitigatedObs.length > 32) wickMitigatedObs.shift();
        activeSwingObs.splice(k, 1);
      }
    }
    // Promote wick-mitigated OBs to Invalidated if a subsequent candle closes beyond their outer boundary
    for (let k = wickMitigatedObs.length - 1; k >= 0; k -= 1) {
      const ob = wickMitigatedObs[k];
      const closedBeyond =
        (ob.direction === 'bull' && c[i] < ob.bottom) ||
        (ob.direction === 'bear' && c[i] > ob.top);
      if (closedBeyond) {
        ob.invalidated = true;
        ob.invalidatedTime = ts[i];
        invalidatedObs.push(ob);
        wickMitigatedObs.splice(k, 1);
      }
    }

    if (i >= 1) {
      const upperWick = h[i] - Math.max(c[i], o[i]);
      const lowerWick = Math.min(c[i], o[i]) - l[i];
      const bullishBar = !internalFilterConfluence || upperWick < lowerWick;
      const bearishBar = !internalFilterConfluence || upperWick > lowerWick;

      const highVisualDistinct =
        Number.isNaN(swing.high.level) || internal.high.level !== swing.high.level;
      const lowVisualDistinct =
        Number.isNaN(swing.low.level) || internal.low.level !== swing.low.level;

      // Never suppress internal structure events/state when internal & swing share the same pivot price;
      // only pass visualDistinct to avoid drawing duplicate non-1st-BOS lines over swing lines.
      checkStructure(
        i,
        'internal',
        internal,
        bullishBar,
        bearishBar,
        highVisualDistinct,
        lowVisualDistinct
      );
      checkStructure(i, 'swing', swing, true, true, true, true);
    }

    barBiases[i] = internalBiasNum;

    if (i >= 1 && o[i - 1] !== 0) {
      const delta = (c[i - 1] - o[i - 1]) / (o[i - 1] * 100.0);
      cumDelta += Math.abs(delta);
    }

    for (let k = activeFvgs.length - 1; k >= 0; k -= 1) {
      const f = activeFvgs[k];
      if (f.direction === 'bull') {
        if (!f.tapped && l[i] <= f.top) {
          f.tapped = true;
          events.push({
            barIndex: i,
            time: ts[i],
            event: 'fvg_tap',
            direction: 'bullish',
            top: f.top,
            bottom: f.bottom,
          });
        }
        if (l[i] < f.bottom) {
          f.mitigatedIdx = i;
          f.mitigatedTime = ts[i];
          mitigatedFvgs.push(f);
          activeFvgs.splice(k, 1);
        }
      } else {
        if (!f.tapped && h[i] >= f.bottom) {
          f.tapped = true;
          events.push({
            barIndex: i,
            time: ts[i],
            event: 'fvg_tap',
            direction: 'bearish',
            top: f.top,
            bottom: f.bottom,
          });
        }
        if (h[i] > f.top) {
          f.mitigatedIdx = i;
          f.mitigatedTime = ts[i];
          mitigatedFvgs.push(f);
          activeFvgs.splice(k, 1);
        }
      }
    }

    if (i >= 2 && o[i - 1] !== 0) {
      const threshold = fvgAuto ? (cumDelta / i) * 2 : 0.0;
      const delta = (c[i - 1] - o[i - 1]) / (o[i - 1] * 100.0);
      if (l[i] > h[i - 2] && c[i - 1] > h[i - 2] && delta > threshold) {
        activeFvgs.push({
          id: `fvg-bull-${ts[i]}`,
          direction: 'bull',
          top: l[i],
          bottom: h[i - 2],
          formedIdx: i,
          startTime: ts[i - 1],
          tapped: false,
          mitigatedIdx: null,
          mitigatedTime: null,
        });
        events.push({
          barIndex: i,
          time: ts[i],
          event: 'fvg_formed',
          direction: 'bullish',
          top: l[i],
          bottom: h[i - 2],
        });
      } else if (h[i] < l[i - 2] && c[i - 1] < l[i - 2] && -delta > threshold) {
        activeFvgs.push({
          id: `fvg-bear-${ts[i]}`,
          direction: 'bear',
          top: l[i - 2],
          bottom: h[i],
          formedIdx: i,
          startTime: ts[i - 1],
          tapped: false,
          mitigatedIdx: null,
          mitigatedTime: null,
        });
        events.push({
          barIndex: i,
          time: ts[i],
          event: 'fvg_formed',
          direction: 'bearish',
          top: l[i - 2],
          bottom: h[i],
        });
      }
    }

    // 3-Drive Pattern + Wilder RSI(14) Divergence
    td.update(i, h, l, ts);
    if (td.totalPivots !== tdSeenPivots) {
      tdSeenPivots = td.totalPivots;
      if (td.hist.length >= 6) {
        const k6 = td.hist.slice(-6);
        const px = k6.map((x) => x.price);
        const ix = k6.map((x) => x.barIndex);
        const last = k6[5];
        const drvRsi: [number, number, number] = [rsi[ix[1]], rsi[ix[3]], rsi[ix[5]]];
        const rsiReady =
          !Number.isNaN(drvRsi[0]) && !Number.isNaN(drvRsi[1]) && !Number.isNaN(drvRsi[2]);

        let dir: 'bull' | 'bear';
        let ok: boolean;
        let hasDiv: boolean;

        if (last.kind === 'low') {
          dir = 'bull';
          ok = px[0] > px[2] && px[2] > px[4] && px[1] > px[3] && px[3] > px[5];
          hasDiv = rsiReady && drvRsi[0] < drvRsi[1] && drvRsi[1] < drvRsi[2];
        } else {
          dir = 'bear';
          ok = px[0] < px[2] && px[2] < px[4] && px[1] < px[3] && px[3] < px[5];
          hasDiv = rsiReady && drvRsi[0] > drvRsi[1] && drvRsi[1] > drvRsi[2];
        }

        if (ok) {
          const drives: [number, number, number] = [px[1], px[3], px[5]];
          threeDrives.push({
            id: `3d-${dir}-${last.time}-${i}`,
            direction: dir,
            time: last.time,
            price: last.price,
            hasRsiDivergence: hasDiv,
            drives,
            rsiValues: rsiReady ? drvRsi : undefined,
          });
          const eventDir = dir === 'bull' ? 'bullish' : 'bearish';
          events.push({
            barIndex: i,
            time: ts[i],
            event: 'three_drive',
            direction: eventDir,
            level: last.price,
          });
          if (hasDiv) {
            events.push({
              barIndex: i,
              time: ts[i],
              event: 'three_drive_rsi',
              direction: eventDir,
              level: last.price,
            });
          }
        }
      }
    }
  }

  const cisd = detectCisdLevels(ts, o, h, l, c, atrMeasure, cmr, sweepCandidates);
  const CISD_SWEEP_MAX_BARS = 8;
  const CISD_NONSTRICT_SWEEP_MAX_BARS = 6;
  for (const item of cisd.items) {
    const ev = item.event;
    events.push(ev);
    let matchedSweep = false;
    for (let s = sweepCandidates.length - 1; s >= 0; s -= 1) {
      const cand = sweepCandidates[s];
      if (cand.consumed || cand.direction !== ev.direction) continue;
      const deltaBars = ev.barIndex - cand.barIndex;
      if (deltaBars < 0) continue;
      if (deltaBars > CISD_SWEEP_MAX_BARS) break;
      if (cand.strictLs) {
        matchedSweep = true;
        break;
      }
      // For multi-candle Judas/turtle-soup sweeps (close slightly beyond pool), require:
      // 1) Sweep happened during this delivery leg within <= 6 bars,
      // 2) Reversal close cleanly reclaims back inside the swept pool level,
      // 3) No sustained multi-candle (>2 closes) breakout away from the pool.
      if (
        deltaBars <= CISD_NONSTRICT_SWEEP_MAX_BARS &&
        cand.barIndex >= item.deliveryStartIdx - 1
      ) {
        const reclaimed =
          ev.direction === 'bullish' ? c[ev.barIndex] > cand.level : c[ev.barIndex] < cand.level;
        if (reclaimed) {
          let closesBeyond = 0;
          for (let k = cand.barIndex; k < ev.barIndex; k += 1) {
            const beyond =
              ev.direction === 'bullish' ? c[k] < cand.level : c[k] > cand.level;
            if (beyond) closesBeyond += 1;
          }
          if (closesBeyond <= 2) {
            matchedSweep = true;
            break;
          }
        }
      }
    }
    if (matchedSweep) {
      for (const cand of sweepCandidates) {
        if (
          !cand.consumed &&
          cand.direction === ev.direction &&
          cand.barIndex <= ev.barIndex &&
          ev.barIndex - cand.barIndex <= CISD_SWEEP_MAX_BARS
        ) {
          cand.consumed = true;
        }
      }
      events.push({
        barIndex: ev.barIndex,
        time: ev.time,
        event: 'cisd_after_sweep',
        direction: ev.direction,
        level: ev.level,
      });
    }
  }
  events.sort((a, b) => a.barIndex - b.barIndex);

  const oteZone = computeActiveOteZone(ts, h, l, swing, internal, oteLow, oteHigh);

  const toBias = (v: -1 | 0 | 1): StructureBias =>
    v === 1 ? 'Bullish' : v === -1 ? 'Bearish' : 'Neutral';

  const presentTime = ts[n - 1];
  const barSec = n >= 2 ? Math.max(1, ts[n - 1] - ts[n - 2]) : 900;

  // Internal & Swing Order Blocks: visible strictly from created candle till present candle until mitigated
  const visibleInternalObs: OrderBlock[] = activeInternalObs
    .slice(0, obCount)
    .reverse()
    .map((ob) => ({
      id: ob.id,
      tier: 'internal',
      direction: ob.direction,
      top: ob.top,
      bottom: ob.bottom,
      startTime: ob.startTime,
      endTime: presentTime,
      mitigatedTime: null,
      origin: ob.origin,
      tapped: ob.tapped,
    }));

  const visibleSwingObs: OrderBlock[] = activeSwingObs
    .slice(0, swingObCount)
    .reverse()
    .map((ob) => ({
      id: ob.id,
      tier: 'swing',
      direction: ob.direction,
      top: ob.top,
      bottom: ob.bottom,
      startTime: ob.startTime,
      endTime: presentTime,
      mitigatedTime: null,
      invalidated: false,
      invalidatedTime: null,
      origin: ob.origin,
      tapped: ob.tapped,
    }));

  const maxInvalidated = mode === 'present' ? Math.max(2, Math.min(4, obCount)) : Math.max(6, obCount * 2);
  const visibleInvalidatedObs: OrderBlock[] = invalidatedObs
    .slice(-maxInvalidated)
    .map((ob) => ({
      id: ob.id,
      tier: ob.tier,
      direction: ob.direction,
      top: ob.top,
      bottom: ob.bottom,
      startTime: ob.startTime,
      endTime: ob.invalidatedTime ?? presentTime,
      mitigatedTime: ob.mitigatedTime,
      invalidated: true,
      invalidatedTime: ob.invalidatedTime,
      origin: ob.origin,
      tapped: ob.tapped,
    }));

  // Fair Value Gaps: extend right by fvgExtend bars from creation (SMC 3.1 fairValueGapsExtendInput)
  const combinedFvgs = [...mitigatedFvgs.slice(-8), ...activeFvgs.slice(-16)].sort(
    (a, b) => a.formedIdx - b.formedIdx
  );
  const visibleFvgs: FairValueGap[] = combinedFvgs.map((f) => {
    const maxExtendEndTime = Math.min(
      presentTime + fvgExtend * barSec,
      f.startTime + Math.max(1, fvgExtend) * barSec
    );
    const endTime =
      f.mitigatedTime !== null
        ? Math.min(f.mitigatedTime, maxExtendEndTime)
        : maxExtendEndTime;
    return {
      id: f.id,
      direction: f.direction,
      top: f.top,
      bottom: f.bottom,
      startTime: f.startTime,
      endTime,
      mitigatedTime: f.mitigatedTime,
      tapped: f.tapped,
    };
  });

  const swingBias = swingBiasNum !== 0 ? toBias(swingBiasNum) : toBias(internalBiasNum);

  // Strong/Weak High & Strong/Weak Low lines strictly end on presentTime (updates automatically on mitigation)
  const isBearishSwing = swingBias === 'Bearish';
  const isBullishSwing = swingBias === 'Bullish';
  const strongWeakLevels: StrongWeakLevel[] = [
    {
      id: `sw-top-${trailingTopTime}`,
      kind: isBearishSwing ? 'strong_high' : 'weak_high',
      label: isBearishSwing ? 'Strong High' : 'Weak High',
      strength: isBearishSwing ? 'strong' : 'weak',
      side: 'high',
      price: trailingTop,
      startTime: trailingTopTime,
      endTime: presentTime,
    },
    {
      id: `sw-bot-${trailingBottomTime}`,
      kind: isBullishSwing ? 'strong_low' : 'weak_low',
      label: isBullishSwing ? 'Strong Low' : 'Weak Low',
      strength: isBullishSwing ? 'strong' : 'weak',
      side: 'low',
      price: trailingBottom,
      startTime: trailingBottomTime,
      endTime: presentTime,
    },
  ];

  // Exact SMC 3.1 Premium (95-100%), Equilibrium (47.5-52.5%), Discount (0-5%) zones
  const pdRange = Math.max(0, trailingTop - trailingBottom);
  const premiumDiscountZones: PremiumDiscountZones | null =
    pdRange > 0
      ? {
          startTime: Math.min(trailingTopTime, trailingBottomTime),
          endTime: presentTime,
          trailingTop,
          trailingBottom,
          premiumTop: trailingTop,
          premiumBottom: 0.95 * trailingTop + 0.05 * trailingBottom,
          equilibriumTop: 0.525 * trailingTop + 0.475 * trailingBottom,
          equilibriumBottom: 0.525 * trailingBottom + 0.475 * trailingTop,
          discountTop: 0.95 * trailingBottom + 0.05 * trailingTop,
          discountBottom: trailingBottom,
        }
      : null;

  // Apply SMC 3.1 Mode ('historical' vs 'present')
  const finalSwingBreaks = mode === 'present' ? swingBreaks.slice(-1) : swingBreaks.slice(-16);
  const finalInternalBreaks = mode === 'present' ? internalBreaks.slice(-1) : internalBreaks.slice(-20);
  const finalSwingLabels = mode === 'present' ? swingLabels.slice(-1) : swingLabels.slice(-28);
  const finalEqualLevels =
    mode === 'present'
      ? [
          ...equalLevels.filter((e) => e.kind === 'EQH').slice(-1),
          ...equalLevels.filter((e) => e.kind === 'EQL').slice(-1),
        ]
      : equalLevels.slice(-8);

  const finalLiquiditySweeps =
    mode === 'present' ? liquiditySweeps.slice(-4) : liquiditySweeps.slice(-16);

  return {
    bias: swingBias,
    internalBias: toBias(internalBiasNum),
    structureBreaks: [...finalSwingBreaks, ...finalInternalBreaks],
    swingLabels: finalSwingLabels,
    strongWeakLevels,
    orderBlocks: visibleInternalObs,
    swingOrderBlocks: visibleSwingObs,
    invalidatedOrderBlocks: visibleInvalidatedObs,
    fvgs: visibleFvgs,
    equalLevels: finalEqualLevels,
    periodLevels,
    cisdLevels: cisd.levels,
    oteZone,
    premiumDiscountZones,
    liquiditySweeps: finalLiquiditySweeps,
    threeDrives: threeDrives.slice(-6),
    barBiases,
    events: events.slice(-120),
  };
}

export interface PresentSwingWindow {
  startIndex: number;
  endIndex: number;
  trailingTopIdx: number;
  trailingBottomIdx: number;
  high: number;
  low: number;
}

/**
 * Fast, pure SMC 3.1 present-swing bounds tracker.
 * Mirrors `computeSmcAnalysis`'s `LegTracker(effSwg)` + trailing Strong/Weak High & Low
 * anchors so the viewport frames the exact active swing leg without waiting for the worker.
 */
export function computePresentSwingWindow(
  klines: BybitKline[],
  options?: { swingLen?: number; internalLen?: number }
): PresentSwingWindow | null {
  const n = klines.length;
  if (n === 0) return null;
  if (n === 1) {
    return {
      startIndex: 0,
      endIndex: 0,
      trailingTopIdx: 0,
      trailingBottomIdx: 0,
      high: klines[0].high,
      low: klines[0].low,
    };
  }

  const reqInt = Math.max(2, Math.floor(options?.internalLen ?? 5));
  const reqSwg = Math.max(reqInt + 1, Math.floor(options?.swingLen ?? 50));
  const effInt = Math.min(reqInt, Math.max(2, Math.floor(n / 6)));
  const effSwg =
    n < reqSwg * 2 ? Math.min(reqSwg, Math.max(effInt + 1, Math.floor(n / 4))) : reqSwg;

  const ts = new Float64Array(n);
  const h = new Float64Array(n);
  const l = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    ts[i] = klines[i].time;
    h[i] = klines[i].high;
    l[i] = klines[i].low;
  }

  const swing = new LegTracker(effSwg);
  let trailingTop = h[0];
  let trailingTopIdx = 0;
  let trailingBottom = l[0];
  let trailingBottomIdx = 0;

  for (let i = 0; i < n; i += 1) {
    const prevSwgHIdx = swing.high.barIndex;
    const prevSwgLIdx = swing.low.barIndex;
    swing.update(i, h, l, ts);

    if (swing.high.barIndex !== prevSwgHIdx && swing.high.barIndex >= 0) {
      trailingTop = swing.high.level;
      trailingTopIdx = swing.high.barIndex;
    }
    if (swing.low.barIndex !== prevSwgLIdx && swing.low.barIndex >= 0) {
      trailingBottom = swing.low.level;
      trailingBottomIdx = swing.low.barIndex;
    }
    if (h[i] >= trailingTop) {
      trailingTop = h[i];
      trailingTopIdx = i;
    }
    if (l[i] <= trailingBottom) {
      trailingBottom = l[i];
      trailingBottomIdx = i;
    }
  }

  const startIndex = Math.max(0, Math.min(trailingTopIdx, trailingBottomIdx));
  return {
    startIndex,
    endIndex: n - 1,
    trailingTopIdx,
    trailingBottomIdx,
    high: trailingTop,
    low: trailingBottom,
  };
}

/**
 * Computes a Vela epoch-ms `{ from, to }` visible range that:
 *  1) Places the present (latest) candle at the exact horizontal center (50% of chart width)
 *  2) Frames the entire present swing (from `startIndex` to `endIndex` plus left breathing room)
 *     completely inside the left half of the chart.
 */
export function computeCenteredPresentSwingRange(
  klines: BybitKline[],
  fallbackBarSec: number,
  options?: { swingLen?: number; internalLen?: number }
): { from: number; to: number } | null {
  const n = klines.length;
  if (n === 0) return null;

  const win = computePresentSwingWindow(klines, options);
  const lastIdx = n - 1;
  const lastTimeMs = klines[lastIdx].time * 1000;

  // Match Vela CoordinateSystem's medianInterval so logical offsets align 1:1 with Vela's axis
  let barMs = Math.max(1, fallbackBarSec) * 1000;
  if (n >= 2) {
    const diffs: number[] = [];
    for (let i = 1; i < n; i += 1) {
      const d = (klines[i].time - klines[i - 1].time) * 1000;
      if (d > 0) diffs.push(d);
    }
    if (diffs.length > 0) {
      diffs.sort((a, b) => a - b);
      barMs = diffs[Math.floor(diffs.length / 2)];
    }
  }

  const swingStartIdx = win ? win.startIndex : Math.max(0, lastIdx - 50);
  const swingBars = Math.max(0, lastIdx - swingStartIdx);
  const leftPadBars = Math.min(20, Math.max(6, Math.round(swingBars * 0.14)));
  const leftBars = Math.max(24, swingBars + leftPadBars);

  const fromLogical = lastIdx - leftBars;
  let fromMs: number;
  if (fromLogical >= 0) {
    const lo = Math.floor(fromLogical);
    const hi = Math.min(lastIdx, lo + 1);
    const frac = fromLogical - lo;
    const tLo = klines[lo].time * 1000;
    const tHi = klines[hi].time * 1000;
    fromMs = lo === hi ? tLo : tLo + (tHi - tLo) * frac;
  } else {
    fromMs = klines[0].time * 1000 + fromLogical * barMs;
  }

  const toMs = lastTimeMs + leftBars * barMs;
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) {
    return null;
  }
  return { from: fromMs, to: toMs };
}

export interface SmcStructureExtremes {
  swingHigh: number | null;
  swingLow: number | null;
  confirmedSwingHigh: number | null;
  confirmedSwingLow: number | null;
  internalSwingHigh: number | null;
  internalSwingLow: number | null;
  confirmedInternalSwingHigh: number | null;
  confirmedInternalSwingLow: number | null;
}

/**
 * Extracts exact non-repainting swing and internal swing high/low levels from closed klines,
 * matching LegTracker(effSwg) and LegTracker(effInt) plus active trailing impulse extremes.
 */
export function extractLatestStructureExtremes(
  klines: BybitKline[],
  options?: { swingLen?: number; internalLen?: number }
): SmcStructureExtremes {
  const n = klines.length;
  if (n === 0) {
    return {
      swingHigh: null,
      swingLow: null,
      confirmedSwingHigh: null,
      confirmedSwingLow: null,
      internalSwingHigh: null,
      internalSwingLow: null,
      confirmedInternalSwingHigh: null,
      confirmedInternalSwingLow: null,
    };
  }

  const reqInt = Math.max(2, Math.floor(options?.internalLen ?? 5));
  const reqSwg = Math.max(reqInt + 1, Math.floor(options?.swingLen ?? 50));
  const effInt = Math.min(reqInt, Math.max(2, Math.floor(n / 6)));
  const effSwg =
    n < reqSwg * 2 ? Math.min(reqSwg, Math.max(effInt + 1, Math.floor(n / 4))) : reqSwg;

  const ts = new Float64Array(n);
  const h = new Float64Array(n);
  const l = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    ts[i] = klines[i].time;
    h[i] = klines[i].high;
    l[i] = klines[i].low;
  }

  const swing = new LegTracker(effSwg);
  const internal = new LegTracker(effInt);
  let trailingSwgTop = h[0];
  let trailingSwgBottom = l[0];
  let trailingIntTop = h[0];
  let trailingIntBottom = l[0];

  for (let i = 0; i < n; i += 1) {
    const prevSwgHIdx = swing.high.barIndex;
    const prevSwgLIdx = swing.low.barIndex;
    const prevIntHIdx = internal.high.barIndex;
    const prevIntLIdx = internal.low.barIndex;

    swing.update(i, h, l, ts);
    internal.update(i, h, l, ts);

    if (swing.high.barIndex !== prevSwgHIdx && swing.high.barIndex >= 0) {
      trailingSwgTop = swing.high.level;
    }
    if (swing.low.barIndex !== prevSwgLIdx && swing.low.barIndex >= 0) {
      trailingSwgBottom = swing.low.level;
    }
    if (h[i] >= trailingSwgTop) trailingSwgTop = h[i];
    if (l[i] <= trailingSwgBottom) trailingSwgBottom = l[i];

    if (internal.high.barIndex !== prevIntHIdx && internal.high.barIndex >= 0) {
      trailingIntTop = internal.high.level;
      // Start fresh pullback low from the newly confirmed internal high leg
      let legLow = l[internal.high.barIndex];
      for (let k = internal.high.barIndex + 1; k <= i; k += 1) {
        if (l[k] < legLow) legLow = l[k];
      }
      trailingIntBottom = legLow;
    }
    if (internal.low.barIndex !== prevIntLIdx && internal.low.barIndex >= 0) {
      trailingIntBottom = internal.low.level;
      let legHigh = h[internal.low.barIndex];
      for (let k = internal.low.barIndex + 1; k <= i; k += 1) {
        if (h[k] > legHigh) legHigh = h[k];
      }
      trailingIntTop = legHigh;
    }
    if (h[i] >= trailingIntTop) trailingIntTop = h[i];
    if (l[i] <= trailingIntBottom) trailingIntBottom = l[i];
  }

  const confirmedSwingHigh =
    Number.isFinite(swing.high.level) && swing.high.level > 0 ? swing.high.level : null;
  const confirmedSwingLow =
    Number.isFinite(swing.low.level) && swing.low.level > 0 ? swing.low.level : null;
  const confirmedInternalSwingHigh =
    Number.isFinite(internal.high.level) && internal.high.level > 0 ? internal.high.level : null;
  const confirmedInternalSwingLow =
    Number.isFinite(internal.low.level) && internal.low.level > 0 ? internal.low.level : null;

  return {
    swingHigh:
      Number.isFinite(trailingSwgTop) && trailingSwgTop > 0
        ? trailingSwgTop
        : confirmedSwingHigh,
    swingLow:
      Number.isFinite(trailingSwgBottom) && trailingSwgBottom > 0
        ? trailingSwgBottom
        : confirmedSwingLow,
    confirmedSwingHigh,
    confirmedSwingLow,
    internalSwingHigh:
      Number.isFinite(trailingIntTop) && trailingIntTop > 0
        ? trailingIntTop
        : confirmedInternalSwingHigh,
    internalSwingLow:
      Number.isFinite(trailingIntBottom) && trailingIntBottom > 0
        ? trailingIntBottom
        : confirmedInternalSwingLow,
    confirmedInternalSwingHigh,
    confirmedInternalSwingLow,
  };
}


