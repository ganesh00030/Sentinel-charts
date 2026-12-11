import {
  DEFAULT_HEATMAP_ALERT_CONFIG,
  type CoinglassHeatmapModel,
  type CoinglassHeatmapScope,
  type HeatmapAlertConfig,
  type HeatmapAlertTriggerMode,
  type LiquidationHeatmapLevel,
  type LiquidationHeatmapResponse,
} from '../../shared/types.ts';

export type HeatmapAlertTriggerKind = 'hit' | 'approach' | 'shift' | 'snapshot';

export interface HeatmapSideTrackerState {
  lastLevelPrice: number | null;
  lastShiftAlertAt: number;
  lastProximityAlertAt: number;
  wasInsideProximity: boolean;
}

export interface HeatmapAlertTrigger {
  symbol: string;
  coin: string;
  side: 'long' | 'short';
  triggerKind: HeatmapAlertTriggerKind;
  levelPrice: number;
  levelValueUsd: number;
  currentPrice: number;
  distancePct: number;
  opposingLevel: LiquidationHeatmapLevel | null;
  model: CoinglassHeatmapModel;
  scope: CoinglassHeatmapScope;
  ruleId: string;
  ruleName: string;
  message: string;
}

const VALID_MODELS = new Set<CoinglassHeatmapModel>(['model1', 'model2', 'model3']);
const VALID_SCOPES = new Set<CoinglassHeatmapScope>(['coin', 'pair']);
const VALID_MODES = new Set<HeatmapAlertTriggerMode>(['both', 'approach', 'shift']);
const VALID_CHANNELS = new Set(['in_app', 'telegram', 'fcm']);

export function sanitizeHeatmapAlertConfig(raw: unknown): HeatmapAlertConfig {
  const rec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const enabled = rec.enabled === true;
  const model: CoinglassHeatmapModel =
    typeof rec.model === 'string' && VALID_MODELS.has(rec.model as CoinglassHeatmapModel)
      ? (rec.model as CoinglassHeatmapModel)
      : DEFAULT_HEATMAP_ALERT_CONFIG.model;
  const scope: CoinglassHeatmapScope =
    typeof rec.scope === 'string' && VALID_SCOPES.has(rec.scope as CoinglassHeatmapScope)
      ? (rec.scope as CoinglassHeatmapScope)
      : DEFAULT_HEATMAP_ALERT_CONFIG.scope;
  const triggerMode: HeatmapAlertTriggerMode =
    typeof rec.triggerMode === 'string' && VALID_MODES.has(rec.triggerMode as HeatmapAlertTriggerMode)
      ? (rec.triggerMode as HeatmapAlertTriggerMode)
      : DEFAULT_HEATMAP_ALERT_CONFIG.triggerMode;

  const rawSymbols = Array.isArray(rec.symbols) ? rec.symbols : DEFAULT_HEATMAP_ALERT_CONFIG.symbols;
  const cleanSymbols = Array.from(
    new Set(
      rawSymbols
        .map((s) =>
          typeof s === 'string' ? s.trim().toUpperCase().replace(/[^A-Z0-9]/g, '') : ''
        )
        .filter((s) => s.length >= 4 && s.length <= 24)
    )
  ).slice(0, 20);

  const proximityRaw = Number(rec.proximityPct);
  const proximityPct = Number.isFinite(proximityRaw)
    ? Math.max(0.05, Math.min(5, Math.round(proximityRaw * 100) / 100))
    : DEFAULT_HEATMAP_ALERT_CONFIG.proximityPct;

  const shiftRaw = Number(rec.shiftThresholdPct);
  const shiftThresholdPct = Number.isFinite(shiftRaw)
    ? Math.max(0.1, Math.min(10, Math.round(shiftRaw * 100) / 100))
    : DEFAULT_HEATMAP_ALERT_CONFIG.shiftThresholdPct;

  const cooldownRaw = Number(rec.cooldownMinutes);
  const cooldownMinutes = Number.isFinite(cooldownRaw)
    ? Math.max(1, Math.min(240, Math.round(cooldownRaw)))
    : DEFAULT_HEATMAP_ALERT_CONFIG.cooldownMinutes;

  const rawChannels = Array.isArray(rec.channels) ? rec.channels : DEFAULT_HEATMAP_ALERT_CONFIG.channels;
  const channels = Array.from(
    new Set(rawChannels.filter((c): c is string => typeof c === 'string' && VALID_CHANNELS.has(c)))
  );
  if (channels.length === 0) {
    channels.push('in_app', 'telegram', 'fcm');
  }

  return {
    enabled,
    range: '24h',
    model,
    scope,
    symbols: cleanSymbols.length > 0 ? cleanSymbols : [...DEFAULT_HEATMAP_ALERT_CONFIG.symbols],
    alertMaxLong: rec.alertMaxLong !== false,
    alertMaxShort: rec.alertMaxShort !== false,
    proximityPct,
    shiftThresholdPct,
    triggerMode,
    cooldownMinutes,
    channels,
    ...(typeof rec.updatedAt === 'string' ? { updatedAt: rec.updatedAt } : {}),
  };
}

export function formatHeatmapAlertPrice(price: number): string {
  if (!Number.isFinite(price)) return '0';
  if (price >= 1000) {
    return price.toLocaleString('en-US', { maximumFractionDigits: 1 });
  }
  if (price >= 100) return price.toFixed(2);
  if (price >= 1) return price.toFixed(3);
  if (price >= 0.01) return price.toFixed(5);
  return price.toFixed(6);
}

export function formatHeatmapAlertUsd(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1e9) return `$${(val / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(val / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `$${(val / 1e3).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

export function buildHeatmapAlertMessage(params: {
  symbol: string;
  side: 'long' | 'short';
  triggerKind: HeatmapAlertTriggerKind;
  levelPrice: number;
  levelValueUsd: number;
  currentPrice: number;
  distancePct: number;
  isTest?: boolean;
}): string {
  const sideLabel = params.side === 'short' ? 'Max Short Liq' : 'Max Long Liq';
  const kindLabel =
    params.triggerKind === 'hit'
      ? 'SWEPT'
      : params.triggerKind === 'approach'
        ? 'APPROACHING'
        : params.triggerKind === 'shift'
          ? 'NEW 24H LEVEL'
          : '24H LEVEL';
  const distSign = params.distancePct >= 0 ? '+' : '';
  const testPrefix = params.isTest ? '[TEST] ' : '';
  return `${testPrefix}${params.symbol} 24h Heatmap · ${sideLabel} ${kindLabel} @ $${formatHeatmapAlertPrice(
    params.levelPrice
  )} (${formatHeatmapAlertUsd(params.levelValueUsd)}) · Mark $${formatHeatmapAlertPrice(
    params.currentPrice
  )} (${distSign}${params.distancePct.toFixed(2)}%)`;
}

/**
 * Pure deterministic evaluator for 24h Liquidation Heatmap automatic alerts.
 * Evaluates both Max Short Liquidation (above) and Max Long Liquidation (below) levels
 * for:
 *  - `hit`: live price touches/sweeps across the max liquidation level (or within 0.08%)
 *  - `approach`: live price moves within `config.proximityPct` of the max liquidation level
 *  - `shift`: a newly formed / significantly shifted 24h max liquidation cluster (>= shiftThresholdPct)
 */
export function evaluateHeatmapSnapshotForUser(params: {
  config: HeatmapAlertConfig;
  heatmap: LiquidationHeatmapResponse;
  livePrice?: number;
  nowMs?: number;
  stateMap: Map<string, HeatmapSideTrackerState>;
  statePrefix: string;
  /** When true, only evaluate proximity/hit on live WS price ticks (no shift emission) */
  tickOnly?: boolean;
}): HeatmapAlertTrigger[] {
  const {
    config,
    heatmap,
    nowMs = Date.now(),
    stateMap,
    statePrefix,
    tickOnly = false,
  } = params;

  if (!config.enabled) return [];

  const currentPrice =
    typeof params.livePrice === 'number' && Number.isFinite(params.livePrice) && params.livePrice > 0
      ? params.livePrice
      : heatmap.currentPrice;
  if (!Number.isFinite(currentPrice) || currentPrice <= 0) return [];

  const cooldownMs = Math.max(60_000, config.cooldownMinutes * 60_000);
  const triggers: HeatmapAlertTrigger[] = [];

  const sides: Array<{
    side: 'short' | 'long';
    enabled: boolean;
    level: LiquidationHeatmapLevel | null;
    opposing: LiquidationHeatmapLevel | null;
  }> = [
    {
      side: 'short',
      enabled: config.alertMaxShort,
      level: heatmap.maxShortLevel,
      opposing: heatmap.maxLongLevel,
    },
    {
      side: 'long',
      enabled: config.alertMaxLong,
      level: heatmap.maxLongLevel,
      opposing: heatmap.maxShortLevel,
    },
  ];

  for (const item of sides) {
    if (!item.enabled || !item.level) continue;
    const { side, level, opposing } = item;
    if (!Number.isFinite(level.price) || level.price <= 0 || level.valueUsd <= 0) continue;

    const stateKey = `${statePrefix}:${heatmap.symbol}:${side}`;
    let st = stateMap.get(stateKey);
    if (!st) {
      st = {
        lastLevelPrice: null,
        lastShiftAlertAt: 0,
        lastProximityAlertAt: 0,
        wasInsideProximity: false,
      };
      stateMap.set(stateKey, st);
    }

    const distancePct = ((level.price - currentPrice) / currentPrice) * 100;
    const absDistPct = Math.abs(distancePct);
    const isHit =
      (side === 'short' && currentPrice >= level.price * 0.9992) ||
      (side === 'long' && currentPrice <= level.price * 1.0008);
    const isInsideProximity = isHit || absDistPct <= config.proximityPct;
    const isOutsideRearm = !isHit && absDistPct >= config.proximityPct * 1.4;

    if (isOutsideRearm) {
      st.wasInsideProximity = false;
    }

    const allowApproach = config.triggerMode === 'both' || config.triggerMode === 'approach';
    const allowShift = !tickOnly && (config.triggerMode === 'both' || config.triggerMode === 'shift');

    let firedKind: HeatmapAlertTriggerKind | null = null;

    if (allowApproach && isInsideProximity) {
      const cooldownOk = nowMs - st.lastProximityAlertAt >= cooldownMs;
      if (!st.wasInsideProximity && cooldownOk) {
        firedKind = isHit ? 'hit' : 'approach';
        st.wasInsideProximity = true;
        st.lastProximityAlertAt = nowMs;
      }
    }

    if (!firedKind && allowShift) {
      const prevPrice = st.lastLevelPrice;
      const shiftPct =
        prevPrice !== null && prevPrice > 0
          ? (Math.abs(level.price - prevPrice) / prevPrice) * 100
          : null;
      const cooldownOk = nowMs - st.lastShiftAlertAt >= cooldownMs;
      if (prevPrice === null) {
        // First time observing this symbol/side after enabling: record & notify the active 24h max level once
        if (cooldownOk) {
          firedKind = 'shift';
          st.lastShiftAlertAt = nowMs;
        }
      } else if (shiftPct !== null && shiftPct >= config.shiftThresholdPct && cooldownOk) {
        firedKind = 'shift';
        st.lastShiftAlertAt = nowMs;
      }
    }

    if (!tickOnly) {
      st.lastLevelPrice = level.price;
    }

    if (firedKind) {
      const ruleId = side === 'short' ? 'heatmap_24h_max_short' : 'heatmap_24h_max_long';
      const ruleName =
        side === 'short'
          ? `${heatmap.symbol} 24h Max Short Liquidation`
          : `${heatmap.symbol} 24h Max Long Liquidation`;
      const oppWithLiveDist = opposing
        ? {
            ...opposing,
            distancePct: ((opposing.price - currentPrice) / currentPrice) * 100,
          }
        : null;

      triggers.push({
        symbol: heatmap.symbol,
        coin: heatmap.coin,
        side,
        triggerKind: firedKind,
        levelPrice: level.price,
        levelValueUsd: level.valueUsd,
        currentPrice,
        distancePct,
        opposingLevel: oppWithLiveDist,
        model: heatmap.model,
        scope: heatmap.scope,
        ruleId,
        ruleName,
        message: buildHeatmapAlertMessage({
          symbol: heatmap.symbol,
          side,
          triggerKind: firedKind,
          levelPrice: level.price,
          levelValueUsd: level.valueUsd,
          currentPrice,
          distancePct,
        }),
      });
    }
  }

  return triggers;
}
