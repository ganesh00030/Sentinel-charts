import type {
  AiTradeAccountOption,
  AiTradeRuleDraft,
  AiTradeRuleRecord,
  AiTradeSlAnchor,
  AiTradeSmcTrigger,
  BybitInterval,
  BybitKline,
  BybitPerpInstrument,
  TradeAutomationAccount,
} from '../../shared/types.ts';
import { isCryptocapUsdtD } from '../../shared/types.ts';
import { computeSmcAnalysis, extractLatestStructureExtremes } from '../../src/chart/smc.ts';
import { computeCandleCloseMs, SMC_TF_TO_BOT_TF, BOT_TF_TO_BYBIT } from '../alerts/smcEvaluator.ts';

const VALID_BYBIT_INTERVALS = new Set<BybitInterval>([
  '1',
  '3',
  '5',
  '15',
  '30',
  '60',
  '120',
  '240',
  '360',
  '720',
  'D',
  'W',
  'M',
]);

const VALID_SMC_TRIGGERS = new Set<AiTradeSmcTrigger>([
  'internal_choch',
  'internal_bos',
  'internal_bos_first',
  'swing_choch',
  'swing_bos',
  'swing_bos_first',
  'cisd',
  'cisd_after_sweep',
]);

export function countStepDecimals(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 4;
  const fixed = step.toFixed(10).replace(/0+$/, '');
  const dot = fixed.indexOf('.');
  return dot === -1 ? 0 : Math.min(8, fixed.length - dot - 1);
}

export function snapPriceToTick(price: number, tickSize: number): number {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(tickSize) || tickSize <= 0) {
    return price;
  }
  const decimals = countStepDecimals(tickSize);
  const ticks = Math.round(price / tickSize);
  const snapped = Math.max(tickSize, ticks * tickSize);
  return Number(snapped.toFixed(decimals));
}

export function floorQtyToStep(qty: number, qtyStep: number): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  if (!Number.isFinite(qtyStep) || qtyStep <= 0) return Number(qty.toFixed(6));
  const decimals = countStepDecimals(qtyStep);
  const steps = Math.floor(qty / qtyStep + 1e-12);
  const floored = Math.max(0, steps * qtyStep);
  return Number(floored.toFixed(decimals));
}

export function normalizeBybitIntervalInput(
  raw: unknown,
  fallback: BybitInterval = '15'
): BybitInterval {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  if (VALID_BYBIT_INTERVALS.has(trimmed as BybitInterval)) {
    return trimmed as BybitInterval;
  }
  const upper = trimmed.toUpperCase();
  if (VALID_BYBIT_INTERVALS.has(upper as BybitInterval)) {
    return upper as BybitInterval;
  }
  const lower = trimmed.toLowerCase();
  if (lower === '1m' || lower === 'm1') return '1';
  if (lower === '3m' || lower === 'm3') return '3';
  if (lower === '5m' || lower === 'm5') return '5';
  if (lower === '15m' || lower === 'm15') return '15';
  if (lower === '30m' || lower === 'm30') return '30';
  if (lower === '1h' || lower === 'h1') return '60';
  if (lower === '2h' || lower === 'h2') return '120';
  if (lower === '4h' || lower === 'h4') return '240';
  if (lower === '6h' || lower === 'h6') return '360';
  if (lower === '12h' || lower === 'h12') return '720';
  if (lower === '1d' || lower === 'd1') return 'D';
  if (lower === '1w' || lower === 'w1') return 'W';
  if (lower === '1mo' || lower === '1month' || upper === '1M') return 'M';
  const botTf = SMC_TF_TO_BOT_TF[trimmed] ?? SMC_TF_TO_BOT_TF[lower];
  if (botTf && BOT_TF_TO_BYBIT[botTf]) {
    return BOT_TF_TO_BYBIT[botTf];
  }
  return fallback;
}

export function formatBybitIntervalLabel(interval: BybitInterval): string {
  switch (interval) {
    case '1':
      return '1m';
    case '3':
      return '3m';
    case '5':
      return '5m';
    case '15':
      return '15m';
    case '30':
      return '30m';
    case '60':
      return '1H';
    case '120':
      return '2H';
    case '240':
      return '4H';
    case '360':
      return '6H';
    case '720':
      return '12H';
    case 'D':
      return '1D';
    case 'W':
      return '1W';
    case 'M':
      return '1M';
    default:
      return interval;
  }
}

export function formatSmcTriggerLabel(event: AiTradeSmcTrigger): string {
  switch (event) {
    case 'internal_choch':
      return 'Internal CHoCH';
    case 'internal_bos':
      return 'Internal BOS';
    case 'internal_bos_first':
      return 'Internal 1st BOS';
    case 'swing_choch':
      return 'Swing CHoCH';
    case 'swing_bos':
      return 'Swing BOS';
    case 'swing_bos_first':
      return 'Swing 1st BOS';
    case 'cisd':
      return 'CISD';
    case 'cisd_after_sweep':
      return 'CISD after Liquidity Sweep';
    default:
      return event;
  }
}

export function resolveAccountChoice(
  rawAccount: unknown,
  options: readonly AiTradeAccountOption[],
  fallbackAccount: TradeAutomationAccount = 'paper'
): AiTradeAccountOption {
  const byId = new Map<TradeAutomationAccount, AiTradeAccountOption>();
  for (const opt of options) {
    byId.set(opt.account, opt);
  }
  const text = typeof rawAccount === 'string' ? rawAccount.trim().toLowerCase() : '';
  if (text === 'paper' || text === 'bybit_1' || text === 'bybit_2') {
    const found = byId.get(text);
    if (found) return found;
  }
  if (text) {
    // Match exact label first, then partial aliases
    const exactLabel = options.find((opt) => opt.label.trim().toLowerCase() === text);
    if (exactLabel) return exactLabel;
    if (text.includes('paper') || text.includes('demo account')) {
      const p = byId.get('paper');
      if (p) return p;
    }
    if (text === 'bybit 1' || text === 'bybit1' || text === 'slot 1' || text === 'account 1') {
      const b1 = byId.get('bybit_1');
      if (b1) return b1;
    }
    if (text === 'bybit 2' || text === 'bybit2' || text === 'slot 2' || text === 'account 2') {
      const b2 = byId.get('bybit_2');
      if (b2) return b2;
    }
    const includesLabel = options.find((opt) => {
      const lbl = opt.label.trim().toLowerCase();
      return lbl.length > 0 && (text.includes(lbl) || lbl.includes(text));
    });
    if (includesLabel) return includesLabel;
  }
  return (
    byId.get(fallbackAccount) ??
    options[0] ?? {
      account: 'paper',
      label: 'Paper',
      connected: true,
    }
  );
}

export function validateAndNormalizeAiTradeRuleDraft(
  draft: Partial<AiTradeRuleDraft>,
  options: {
    accountOptions: readonly AiTradeAccountOption[];
    fallbackSymbol?: string;
    fallbackInterval?: BybitInterval;
    defaultRiskUsd?: number;
  }
): { ok: true; draft: AiTradeRuleDraft & { accountLabel: string } } | { ok: false; error: string } {
  const rawSymbol = String(draft.symbol ?? options.fallbackSymbol ?? '')
    .trim()
    .toUpperCase();
  if (!rawSymbol || !/^[A-Z0-9]{2,20}$/.test(rawSymbol) || isCryptocapUsdtD(rawSymbol)) {
    return {
      ok: false,
      error: 'AI Trade Rules require a tradable linear perpetual symbol (e.g. BTCUSDT).',
    };
  }

  const explicitAccountInput =
    draft.account === 'paper' || draft.account === 'bybit_1' || draft.account === 'bybit_2'
      ? draft.account
      : typeof draft.accountLabel === 'string' && draft.accountLabel.trim()
        ? draft.accountLabel.trim()
        : draft.account;
  const acct = resolveAccountChoice(explicitAccountInput, options.accountOptions, 'paper');
  if (!acct.connected) {
    return {
      ok: false,
      error: `${acct.label} is not connected yet. Connect Bybit API credentials in Trade Panel or switch to Paper.`,
    };
  }

  const timeframe = normalizeBybitIntervalInput(
    draft.timeframe,
    options.fallbackInterval ?? '15'
  );
  const kind = draft.kind === 'conditional_exit' ? 'conditional_exit' : 'conditional_entry';
  const rationale =
    typeof draft.rationale === 'string' && draft.rationale.trim()
      ? draft.rationale.trim().slice(0, 400)
      : 'AI Conditional Trade Rule';

  if (kind === 'conditional_exit') {
    const exitCondition =
      draft.exitCondition === 'candle_close_above' ? 'candle_close_above' : 'candle_close_below';
    const exitLevel = Number(draft.exitLevel);
    if (!Number.isFinite(exitLevel) || exitLevel <= 0) {
      return { ok: false, error: 'Conditional exit requires a positive candle-close price level.' };
    }
    const side = draft.side === 'Buy' || draft.side === 'Sell' ? draft.side : null;
    return {
      ok: true,
      draft: {
        account: acct.account,
        accountLabel: acct.label,
        symbol: rawSymbol,
        timeframe,
        kind: 'conditional_exit',
        side,
        entryMode: null,
        exitCondition,
        exitLevel,
        tapPrice: null,
        triggerPrice: null,
        smcEvent: null,
        slAnchor: null,
        fixedSlPrice: null,
        riskUsd: Number(draft.riskUsd) > 0 ? Number(draft.riskUsd) : Math.max(1, options.defaultRiskUsd ?? 50),
        rrRatio: null,
        leverage: null,
        rationale,
      },
    };
  }

  const side = draft.side === 'Sell' ? 'Sell' : draft.side === 'Buy' ? 'Buy' : null;
  if (!side) {
    return { ok: false, error: 'Conditional entry requires side Buy or Sell.' };
  }

  const entryMode = draft.entryMode === 'price_then_smc' ? 'price_then_smc' : 'price_then_price';
  const tapPrice = Number(draft.tapPrice);
  if (!Number.isFinite(tapPrice) || tapPrice <= 0) {
    return { ok: false, error: 'Conditional entry requires a positive tapPrice level.' };
  }

  const rawRiskUsd = Number(draft.riskUsd ?? options.defaultRiskUsd ?? 50);
  if (!Number.isFinite(rawRiskUsd) || rawRiskUsd <= 0) {
    return { ok: false, error: 'Risk USD ($) must be a positive number.' };
  }
  const riskUsd = Math.min(1_000_000, Number(rawRiskUsd.toFixed(2)));

  const rawRr = Number(draft.rrRatio ?? 2);
  const rrRatio = Number.isFinite(rawRr) && rawRr > 0 ? Math.min(50, Math.max(0.1, Number(rawRr.toFixed(3)))) : 2;

  const rawLev = Number(draft.leverage);
  const leverage = Number.isFinite(rawLev) && rawLev >= 1 ? Math.min(100, Math.round(rawLev)) : null;

  const defaultSlAnchor: AiTradeSlAnchor =
    entryMode === 'price_then_smc'
      ? side === 'Buy'
        ? 'internal_swing_low'
        : 'internal_swing_high'
      : side === 'Buy'
        ? 'swing_low'
        : 'swing_high';

  const slAnchor: AiTradeSlAnchor =
    draft.slAnchor === 'fixed_price' ||
    draft.slAnchor === 'swing_low' ||
    draft.slAnchor === 'swing_high' ||
    draft.slAnchor === 'internal_swing_low' ||
    draft.slAnchor === 'internal_swing_high'
      ? draft.slAnchor
      : defaultSlAnchor;

  const fixedSlPrice =
    slAnchor === 'fixed_price' && Number(draft.fixedSlPrice) > 0 ? Number(draft.fixedSlPrice) : null;
  if (slAnchor === 'fixed_price' && !fixedSlPrice) {
    return { ok: false, error: 'Fixed Stop Loss anchor requires a positive fixedSlPrice.' };
  }

  if (entryMode === 'price_then_price') {
    const triggerPrice = Number(draft.triggerPrice);
    if (!Number.isFinite(triggerPrice) || triggerPrice <= 0) {
      return { ok: false, error: 'Two-step price entry requires a positive triggerPrice.' };
    }
    return {
      ok: true,
      draft: {
        account: acct.account,
        accountLabel: acct.label,
        symbol: rawSymbol,
        timeframe,
        kind: 'conditional_entry',
        side,
        entryMode: 'price_then_price',
        exitCondition: null,
        exitLevel: null,
        tapPrice,
        triggerPrice,
        smcEvent: null,
        slAnchor,
        fixedSlPrice,
        riskUsd,
        rrRatio,
        leverage,
        rationale,
      },
    };
  }

  const smcEvent = VALID_SMC_TRIGGERS.has(draft.smcEvent as AiTradeSmcTrigger)
    ? (draft.smcEvent as AiTradeSmcTrigger)
    : 'internal_choch';

  return {
    ok: true,
    draft: {
      account: acct.account,
      accountLabel: acct.label,
      symbol: rawSymbol,
      timeframe,
      kind: 'conditional_entry',
      side,
      entryMode: 'price_then_smc',
      exitCondition: null,
      exitLevel: null,
      tapPrice,
      triggerPrice: null,
      smcEvent,
      slAnchor,
      fixedSlPrice,
      riskUsd,
      rrRatio,
      leverage,
      rationale,
    },
  };
}

export function hasPriceReachedTarget(params: {
  targetPrice: number;
  currentPrice: number;
  prevPrice?: number | null;
  referencePrice?: number | null;
  tickSize?: number;
}): boolean {
  const { targetPrice, currentPrice, prevPrice, referencePrice, tickSize = 0 } = params;
  if (!Number.isFinite(targetPrice) || targetPrice <= 0) return false;
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return false;
  const tol = Number.isFinite(tickSize) && tickSize > 0 ? tickSize * 0.5 : 0;

  if (Math.abs(currentPrice - targetPrice) <= tol) {
    return true;
  }
  if (typeof prevPrice === 'number' && Number.isFinite(prevPrice) && prevPrice > 0) {
    if ((prevPrice <= targetPrice && currentPrice >= targetPrice - tol) ||
        (prevPrice >= targetPrice && currentPrice <= targetPrice + tol)) {
      return true;
    }
  }
  if (typeof referencePrice === 'number' && Number.isFinite(referencePrice) && referencePrice > 0) {
    if (referencePrice > targetPrice && currentPrice <= targetPrice + tol) {
      return true;
    }
    if (referencePrice < targetPrice && currentPrice >= targetPrice - tol) {
      return true;
    }
  }
  return false;
}

export function hasCandleRangeTouchedTarget(params: {
  targetPrice: number;
  candleLow: number;
  candleHigh: number;
  tickSize?: number;
}): boolean {
  const { targetPrice, candleLow, candleHigh, tickSize = 0 } = params;
  if (!Number.isFinite(targetPrice) || targetPrice <= 0) return false;
  if (!Number.isFinite(candleLow) || !Number.isFinite(candleHigh)) return false;
  const tol = Number.isFinite(tickSize) && tickSize > 0 ? tickSize * 0.5 : 0;
  return candleLow <= targetPrice + tol && candleHigh >= targetPrice - tol;
}

export interface ClosedCandleEvaluationResult {
  triggered: boolean;
  barTimeSec?: number;
  closeTimeMs?: number;
  closePrice?: number;
  matchedEvent?: string;
}

/**
 * Evaluates closed-candle conditional exits and SMC structure confirmations.
 * Zero repainting: refuses unconfirmed live bars and historical candles prior to arm/tap timestamps.
 */
export function evaluateClosedCandleRuleCondition(params: {
  rule: AiTradeRuleRecord;
  closedBars: BybitKline[];
  isConfirmedClose: boolean;
}): ClosedCandleEvaluationResult {
  const { rule, closedBars, isConfirmedClose } = params;
  if (!isConfirmedClose || closedBars.length === 0) {
    return { triggered: false };
  }
  if (rule.status !== 'waiting_trigger') {
    return { triggered: false };
  }

  const lastIdx = closedBars.length - 1;
  const latest = closedBars[lastIdx];
  if (!latest || !Number.isFinite(latest.close) || latest.close <= 0) {
    return { triggered: false };
  }

  const closeTimeMs = computeCandleCloseMs(latest.time, rule.timeframe);
  const createdMs = Date.parse(rule.createdAt) || 0;
  if (createdMs > 0 && closeTimeMs <= createdMs) {
    return { triggered: false };
  }

  if (rule.kind === 'conditional_exit') {
    const level = Number(rule.exitLevel);
    if (!Number.isFinite(level) || level <= 0) return { triggered: false };
    const hit =
      rule.exitCondition === 'candle_close_above'
        ? latest.close > level
        : latest.close < level;
    if (!hit) return { triggered: false };
    return {
      triggered: true,
      barTimeSec: latest.time,
      closeTimeMs,
      closePrice: latest.close,
      matchedEvent: rule.exitCondition ?? 'candle_close_below',
    };
  }

  if (rule.kind === 'conditional_entry' && rule.entryMode === 'price_then_smc') {
    const tappedAtMs = rule.tappedAtMs ?? 0;
    if (!tappedAtMs || closeTimeMs <= tappedAtMs) {
      return { triggered: false };
    }
    if (!rule.smcEvent || closedBars.length < 6) {
      return { triggered: false };
    }
    const targetDir = rule.side === 'Sell' ? 'bearish' : 'bullish';
    const smc = computeSmcAnalysis(closedBars, [], { mode: 'historical' });
    const matched = smc.events.some(
      (ev) =>
        ev.barIndex === lastIdx &&
        ev.event === rule.smcEvent &&
        ev.direction === targetDir
    );
    if (!matched) {
      return { triggered: false };
    }
    return {
      triggered: true,
      barTimeSec: latest.time,
      closeTimeMs,
      closePrice: latest.close,
      matchedEvent: rule.smcEvent,
    };
  }

  return { triggered: false };
}

export function resolveStopLossPriceFromRule(params: {
  rule: AiTradeRuleRecord;
  entryPrice: number;
  closedBars: BybitKline[];
  instrument?: Pick<BybitPerpInstrument, 'tickSize'>;
}): { ok: true; stopLoss: number } | { ok: false; error: string } {
  const { rule, entryPrice, closedBars, instrument } = params;
  const side = rule.side === 'Sell' ? 'Sell' : 'Buy';
  const tickSize = instrument?.tickSize && instrument.tickSize > 0 ? instrument.tickSize : 0.01;
  const anchor: AiTradeSlAnchor =
    rule.slAnchor ?? (side === 'Buy' ? 'swing_low' : 'swing_high');

  let rawSl: number | null = null;
  if (anchor === 'fixed_price') {
    rawSl = typeof rule.fixedSlPrice === 'number' && rule.fixedSlPrice > 0 ? rule.fixedSlPrice : null;
  } else {
    const extremes = extractLatestStructureExtremes(closedBars);
    const candidates: Array<number | null> =
      anchor === 'swing_low'
        ? [extremes.swingLow, extremes.confirmedSwingLow, extremes.internalSwingLow, extremes.confirmedInternalSwingLow]
        : anchor === 'swing_high'
          ? [extremes.swingHigh, extremes.confirmedSwingHigh, extremes.internalSwingHigh, extremes.confirmedInternalSwingHigh]
          : anchor === 'internal_swing_low'
            ? [extremes.internalSwingLow, extremes.confirmedInternalSwingLow, extremes.swingLow, extremes.confirmedSwingLow]
            : [extremes.internalSwingHigh, extremes.confirmedInternalSwingHigh, extremes.swingHigh, extremes.confirmedSwingHigh];

    const validSideCandidate = candidates.find((c): c is number => {
      if (typeof c !== 'number' || !Number.isFinite(c) || c <= 0) return false;
      const snapped = snapPriceToTick(c, tickSize);
      return side === 'Buy' ? snapped < entryPrice : snapped > entryPrice;
    });
    rawSl =
      validSideCandidate ??
      candidates.find((c): c is number => typeof c === 'number' && Number.isFinite(c) && c > 0) ??
      null;
  }

  if (rawSl === null || !Number.isFinite(rawSl) || rawSl <= 0) {
    return {
      ok: false,
      error: `Unable to resolve ${anchor.replace(/_/g, ' ')} Stop Loss for ${rule.symbol}.`,
    };
  }

  const snappedSl = snapPriceToTick(rawSl, tickSize);
  if (side === 'Buy' && snappedSl >= entryPrice) {
    return {
      ok: false,
      error: `Resolved Stop Loss (${snappedSl}) is not below Buy entry (${entryPrice}).`,
    };
  }
  if (side === 'Sell' && snappedSl <= entryPrice) {
    return {
      ok: false,
      error: `Resolved Stop Loss (${snappedSl}) is not above Sell entry (${entryPrice}).`,
    };
  }

  return { ok: true, stopLoss: snappedSl };
}

export interface RiskUsdOrderSizingResult {
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
  qty: number;
  slDistance: number;
  actualRiskUsd: number;
  rrRatio: number;
}

export function calculateRiskUsdOrderSizing(params: {
  side: 'Buy' | 'Sell';
  entryPrice: number;
  stopLoss: number;
  riskUsd: number;
  rrRatio: number;
  instrument: Pick<BybitPerpInstrument, 'tickSize' | 'qtyStep' | 'minOrderQty'>;
}): { ok: true; result: RiskUsdOrderSizingResult } | { ok: false; error: string } {
  const { side, riskUsd, rrRatio, instrument } = params;
  const tickSize = instrument.tickSize > 0 ? instrument.tickSize : 0.01;
  const qtyStep = instrument.qtyStep > 0 ? instrument.qtyStep : 0.001;
  const minQty = instrument.minOrderQty > 0 ? instrument.minOrderQty : qtyStep;
  const maxQty = 1_000_000;

  if (!Number.isFinite(riskUsd) || riskUsd <= 0) {
    return { ok: false, error: 'Risk USD ($) must be positive.' };
  }
  if (!Number.isFinite(rrRatio) || rrRatio <= 0) {
    return { ok: false, error: 'Risk:Reward ratio must be positive.' };
  }

  const entryPrice = snapPriceToTick(params.entryPrice, tickSize);
  const stopLoss = snapPriceToTick(params.stopLoss, tickSize);

  if (side === 'Buy' && stopLoss >= entryPrice) {
    return { ok: false, error: `Stop Loss (${stopLoss}) must be below Buy entry (${entryPrice}).` };
  }
  if (side === 'Sell' && stopLoss <= entryPrice) {
    return { ok: false, error: `Stop Loss (${stopLoss}) must be above Sell entry (${entryPrice}).` };
  }

  const slDistance = Math.abs(entryPrice - stopLoss);
  if (!Number.isFinite(slDistance) || slDistance <= 0) {
    return { ok: false, error: 'Stop Loss distance cannot be zero.' };
  }

  const rawQty = riskUsd / slDistance;
  const qty = Math.min(maxQty, floorQtyToStep(rawQty, qtyStep));
  if (!Number.isFinite(qty) || qty < minQty) {
    const minRiskNeeded = Number((minQty * slDistance).toFixed(2));
    return {
      ok: false,
      error: `Risk $${riskUsd} produces qty ${qty} below minimum lot ${minQty} (need at least $${minRiskNeeded} risk for this SL distance).`,
    };
  }

  const rawTp =
    side === 'Buy' ? entryPrice + slDistance * rrRatio : entryPrice - slDistance * rrRatio;
  const takeProfit = snapPriceToTick(rawTp, tickSize);
  if ((side === 'Buy' && takeProfit <= entryPrice) || (side === 'Sell' && takeProfit >= entryPrice)) {
    return { ok: false, error: `Computed Take Profit (${takeProfit}) is invalid for ${side} entry (${entryPrice}).` };
  }

  const actualRiskUsd = Number((qty * slDistance).toFixed(4));
  return {
    ok: true,
    result: {
      entryPrice,
      stopLoss,
      takeProfit,
      qty,
      slDistance,
      actualRiskUsd,
      rrRatio,
    },
  };
}
