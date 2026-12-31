import type { IndicatorPreset, IndicatorSettings } from '../../shared/types';

export interface IndicatorSummaryItem {
  key: string;
  shortLabel: string;
}

const INDICATOR_LABELS: ReadonlyArray<{
  key: Exclude<keyof IndicatorSettings, 'smc' | 'rsiConfig' | 'styles' | 'volumeBubbles' | 'periodLevels'>;
  shortLabel: string;
}> = [
  { key: 'ema20', shortLabel: 'EMA 20' },
  { key: 'ema50', shortLabel: 'EMA 50' },
  { key: 'ema200', shortLabel: 'EMA 200' },
  { key: 'sma50', shortLabel: 'SMA 50' },
  { key: 'vwap', shortLabel: 'VWAP' },
  { key: 'bb', shortLabel: 'BB' },
  { key: 'volume', shortLabel: 'Vol' },
  { key: 'volumeProfile', shortLabel: 'VPVR' },
  { key: 'tickLevel', shortLabel: 'Tick Δ' },
  { key: 'rsi', shortLabel: 'RSI' },
  { key: 'macd', shortLabel: 'MACD' },
  { key: 'atr', shortLabel: 'ATR' },
];

/**
 * Returns concise labels for all currently enabled indicators (including SMC).
 */
export function summarizeEnabledIndicators(indicators: IndicatorSettings): string[] {
  const active: string[] = [];
  for (const item of INDICATOR_LABELS) {
    if (indicators[item.key]) {
      active.push(item.shortLabel);
    }
  }
  if (indicators.volumeBubbles?.enabled) {
    active.push('Vol Bubbles');
  }
  if (indicators.periodLevels?.enabled) {
    active.push('PD/PW/PM');
  }
  if (indicators.smc?.enabled) {
    active.push('SMC');
  }
  return active;
}

/**
 * Builds a clean, unique named preset label for single-click Quick Save.
 * Uses the caller's custom name if provided, otherwise derives a readable name
 * directly from the enabled indicator set and deduplicates against existing presets.
 */
export function buildQuickSavePresetName(
  indicators: IndicatorSettings,
  existingPresets: readonly Pick<IndicatorPreset, 'name'>[],
  customName?: string
): string {
  const trimmedCustom = customName?.trim();
  if (trimmedCustom) {
    return trimmedCustom;
  }

  const enabled = summarizeEnabledIndicators(indicators);
  let baseName: string;
  if (enabled.length === 0) {
    baseName = 'Clean Chart';
  } else if (enabled.length <= 3) {
    baseName = enabled.join(' + ');
  } else {
    baseName = `${enabled.slice(0, 2).join(' + ')} +${enabled.length - 2}`;
  }

  const existingLower = new Set(
    existingPresets.map((preset) => preset.name.trim().toLowerCase())
  );
  if (!existingLower.has(baseName.toLowerCase())) {
    return baseName;
  }

  let suffix = 2;
  while (existingLower.has(`${baseName} #${suffix}`.toLowerCase())) {
    suffix += 1;
  }
  return `${baseName} #${suffix}`;
}

/**
 * Returns true if the saved preset's indicator toggles match the currently active indicator state.
 */
export function doesPresetMatchIndicators(
  preset: IndicatorPreset,
  current: IndicatorSettings
): boolean {
  const p = preset.indicators;
  if (!p) return false;
  for (const item of INDICATOR_LABELS) {
    if (Boolean(p[item.key]) !== Boolean(current[item.key])) {
      return false;
    }
  }
  if (Boolean(p.smc?.enabled) !== Boolean(current.smc?.enabled)) {
    return false;
  }
  if (Boolean(p.volumeBubbles?.enabled) !== Boolean(current.volumeBubbles?.enabled)) {
    return false;
  }
  if (Boolean(p.periodLevels?.enabled) !== Boolean(current.periodLevels?.enabled)) {
    return false;
  }
  return true;
}
