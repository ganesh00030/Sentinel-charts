export const DEFAULT_COMMISSION_RATE_PCT = 0.03;
export const MIN_COMMISSION_RATE_PCT = 0;
export const MAX_COMMISSION_RATE_PCT = 2;
export const COMMISSION_RATE_STORAGE_KEY = 'sentinel_commission_rate_pct_v1';
export const COMMISSION_RATE_EVENT = 'sentinel:commission-rate-changed';
export const COMMISSION_PRESETS_PCT = [0.02, 0.03, 0.055] as const;

export interface PositionFeeMetrics {
  /** Commission rate per side in percent (e.g. 0.03 for 0.03%) */
  commissionRatePct: number;
  /** Entry commission in USDT (`entryPrice * qty * rate`) */
  entryCommissionUsd: number;
  /** Estimated exit commission in USDT at current mark price (`markPrice * qty * rate`) */
  exitCommissionUsd: number;
  /** Total estimated round-trip commission in USDT (`entry + exit`) */
  totalCommissionUsd: number;
  /** Exact breakeven exit price (BE) covering both entry and exit commissions */
  breakevenPrice: number;
  /** Gross unrealized PnL before fees */
  grossPnlUsd: number;
  /** Net unrealized PnL after estimated round-trip commission */
  netPnlUsd: number;
}

export function sanitizeCommissionRatePct(raw: unknown): number {
  if (raw === null || raw === undefined) return DEFAULT_COMMISSION_RATE_PCT;
  if (typeof raw === 'string' && raw.trim() === '') return DEFAULT_COMMISSION_RATE_PCT;
  const num = typeof raw === 'string' ? Number(raw.trim()) : Number(raw);
  if (!Number.isFinite(num)) return DEFAULT_COMMISSION_RATE_PCT;
  const clamped = Math.max(MIN_COMMISSION_RATE_PCT, Math.min(MAX_COMMISSION_RATE_PCT, num));
  return Math.round(clamped * 10_000) / 10_000;
}

/**
 * Computes exact entry/exit commission (USDT) and commission-adjusted Breakeven (BE) price
 * for a linear USDT perpetual position.
 *
 * Breakeven derivation (where Net PnL = Gross PnL - Entry Fee - Exit Fee = 0):
 * - LONG (`Buy`):  (BE - E) * Q - (E * Q * r + BE * Q * r) = 0  =>  BE = E * (1 + r) / (1 - r)
 * - SHORT (`Sell`): (E - BE) * Q - (E * Q * r + BE * Q * r) = 0 =>  BE = E * (1 - r) / (1 + r)
 */
export function computePositionCommissionAndBreakeven(input: {
  side: 'Buy' | 'Sell';
  entryPrice: number;
  qty: number;
  markPrice: number;
  commissionRatePct?: number;
}): PositionFeeMetrics {
  const commissionRatePct = sanitizeCommissionRatePct(input.commissionRatePct);
  const entry = Number.isFinite(input.entryPrice) && input.entryPrice > 0 ? input.entryPrice : 0;
  const qty = Number.isFinite(input.qty) && input.qty > 0 ? input.qty : 0;
  const mark =
    Number.isFinite(input.markPrice) && input.markPrice > 0 ? input.markPrice : entry;

  const rate = commissionRatePct / 100;
  const entryCommissionUsd = entry * qty * rate;
  const exitCommissionUsd = mark * qty * rate;
  const totalCommissionUsd = entryCommissionUsd + exitCommissionUsd;

  let breakevenPrice = entry;
  if (entry > 0 && rate > 0) {
    if (input.side === 'Buy') {
      breakevenPrice = rate < 1 ? (entry * (1 + rate)) / (1 - rate) : entry;
    } else {
      breakevenPrice = (entry * (1 - rate)) / (1 + rate);
    }
  }

  const grossPnlUsd =
    entry > 0 && qty > 0 && mark > 0
      ? (input.side === 'Buy' ? mark - entry : entry - mark) * qty
      : 0;
  const netPnlUsd = grossPnlUsd - totalCommissionUsd;

  return {
    commissionRatePct,
    entryCommissionUsd,
    exitCommissionUsd,
    totalCommissionUsd,
    breakevenPrice,
    grossPnlUsd,
    netPnlUsd,
  };
}

/**
 * Aligns a computed Breakeven (BE) price strictly to the exchange instrument's `tickSize`
 * without floating-point drift:
 * - LONG (`Buy`): rounds UP to the nearest valid tick so exit fees remain covered.
 * - SHORT (`Sell`): rounds DOWN to the nearest valid tick so exit fees remain covered.
 */
export function roundBreakevenPriceToTick(
  rawBePrice: number,
  side: 'Buy' | 'Sell',
  tickSize?: number,
  fallbackDecimals = 2
): number {
  if (!Number.isFinite(rawBePrice) || rawBePrice <= 0) return 0;
  const safeDecimals = Math.max(0, Math.min(8, Math.trunc(fallbackDecimals)));
  const effectiveTick =
    typeof tickSize === 'number' && Number.isFinite(tickSize) && tickSize > 0
      ? tickSize
      : Math.pow(10, -safeDecimals);

  const tickDecimals = (() => {
    const fixed = effectiveTick.toFixed(10).replace(/0+$/, '');
    const dot = fixed.indexOf('.');
    return dot === -1 ? 0 : Math.min(8, fixed.length - dot - 1);
  })();

  const ratio = rawBePrice / effectiveTick;
  const eps = 1e-9;
  const ticks = side === 'Buy' ? Math.ceil(ratio - eps) : Math.floor(ratio + eps);
  const snapped = Math.max(effectiveTick, ticks * effectiveTick);
  return Number(snapped.toFixed(Math.max(tickDecimals, 0)));
}

export function formatCommissionRatePct(ratePct: number): string {
  const safe = sanitizeCommissionRatePct(ratePct);
  if (safe === 0) return '0%';
  const fixed = safe.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return `${fixed}%`;
}

export function formatCommissionUsd(usd: number): string {
  if (!Number.isFinite(usd) || usd <= 0) return '$0.00';
  if (usd < 0.01) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

export function loadCommissionRatePct(): number {
  if (typeof window === 'undefined') return DEFAULT_COMMISSION_RATE_PCT;
  try {
    const raw = window.localStorage.getItem(COMMISSION_RATE_STORAGE_KEY);
    if (raw === null || raw.trim() === '') return DEFAULT_COMMISSION_RATE_PCT;
    return sanitizeCommissionRatePct(raw);
  } catch {
    return DEFAULT_COMMISSION_RATE_PCT;
  }
}

export function saveCommissionRatePct(ratePct: number): number {
  const safe = sanitizeCommissionRatePct(ratePct);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(COMMISSION_RATE_STORAGE_KEY, String(safe));
    } catch {
      // Ignore storage quota errors
    }
    try {
      window.dispatchEvent(new CustomEvent<number>(COMMISSION_RATE_EVENT, { detail: safe }));
    } catch {
      // Ignore event dispatch errors
    }
  }
  return safe;
}
