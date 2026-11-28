import {
  defaultToolbar,
  getDrawingType,
  type DrawingTypeKey,
  type DrawingsDocument,
  type MessageLike,
  type SerializedDrawing,
  type SnapMode,
} from '@luxalgo/vela';
import { registerIcon, svg16 } from '@luxalgo/vela/ui';
import type { ChartDrawing, TradeChartPreview } from '../../shared/types';
import { formatPrice } from '../lib/format';

export type VelaToolbarMode = 'measure' | 'eraser' | null;

export interface VelaDrawingUiState {
  activeTool: DrawingTypeKey | null;
  activeMode: VelaToolbarMode;
  snapMode: SnapMode;
  stayMode: boolean;
  favorites: DrawingTypeKey[];
  drawings: SerializedDrawing[];
  selectedIds: string[];
  canUndo: boolean;
  canRedo: boolean;
}

export interface VelaDrawingControllerHandle {
  setTool: (type: DrawingTypeKey | null) => void;
  setMode: (mode: VelaToolbarMode) => void;
  setSnapMode: (mode: SnapMode) => void;
  setStayMode: (on: boolean) => void;
  setFavorite: (type: DrawingTypeKey, on: boolean) => void;
  setFavorites: (types: readonly DrawingTypeKey[]) => void;
  select: (ids: string | readonly string[] | null) => void;
  openSettings: (id: string) => void;
  lock: (id: string, locked?: boolean) => void;
  show: (id: string, visible?: boolean) => void;
  clone: (id: string) => void;
  bringToFront: (id: string) => void;
  sendToBack: (id: string) => void;
  remove: (id: string) => void;
  undo: () => void;
  redo: () => void;
  clear: () => void;
  all: () => SerializedDrawing[];
  toJSON: () => DrawingsDocument;
  fromJSON: (doc: DrawingsDocument | null) => void;
}

export const DEFAULT_VELA_FAVORITES: DrawingTypeKey[] = [
  'trendline',
  'fibretracement',
  'position',
  'box',
  'hline',
  'ray',
  'datepricerange',
  'text',
];

export const VELA_TOOL_SHORTCUTS: Partial<Record<DrawingTypeKey, string>> = {
  trendline: 'Alt+T',
  hline: 'Alt+H',
  vline: 'Alt+V',
  fibretracement: 'Alt+F',
  position: 'Alt+P',
  box: 'Alt+B',
};

export const EMPTY_VELA_DRAWING_UI_STATE: VelaDrawingUiState = {
  activeTool: null,
  activeMode: null,
  snapMode: 'weak',
  stayMode: false,
  favorites: DEFAULT_VELA_FAVORITES,
  drawings: [],
  selectedIds: [],
  canUndo: false,
  canRedo: false,
};

const DOC_STORAGE_PREFIX = 'sentinel_vela_drawings_v1:';
const DEFAULTS_STORAGE_KEY = 'sentinel_vela_drawing_defaults_v1';
const TEMPLATES_STORAGE_KEY = 'sentinel_vela_drawing_templates_v1';
const FAVORITES_STORAGE_KEY = 'sentinel_vela_drawing_favorites_v1';
const SNAP_STORAGE_KEY = 'sentinel_vela_drawing_snap_v1';
const STAY_STORAGE_KEY = 'sentinel_vela_drawing_stay_v1';
const LEGACY_STORAGE_KEY = 'sentinel_drawings_v1';

let iconsRegistered = false;

export function registerSentinelDrawingIcons(): void {
  if (iconsRegistered) return;
  iconsRegistered = true;
  try {
    // Configure Vela's built-in Long/Short Position tool default R:R ratio to 1:2.1
    const posMeta = getDrawingType('position');
    if (posMeta) {
      const probe = posMeta.create({
        id: '__sentinel_rr_probe',
        type: 'position',
        paneId: 'price',
        anchors: [],
        style: posMeta.defaultStyle,
        zIndex: 0,
        visible: true,
        locked: false,
      });
      const ctor = probe?.constructor as { DEFAULT_RR?: number } | undefined;
      if (ctor && typeof ctor.DEFAULT_RR === 'number') {
        ctor.DEFAULT_RR = 2.1;
      }
    }
  } catch {
    // Safe fallback if Vela internal constructor signature changes
  }
  try {
    // Briefcase / trade ticket icon for "Send to Trade Panel" on Vela position drawings
    registerIcon(
      'sentinel.trade',
      svg16(
        '<rect x="2" y="5" width="12" height="8.5" rx="1.5"/><path d="M5.5 5V3.5A1.5 1.5 0 0 1 7 2h2a1.5 1.5 0 0 1 1.5 1.5V5"/><path d="M2 8.5h12"/>'
      )
    );
    // Bell icon for "Create Price Alert" on Vela horizontal line drawings
    registerIcon(
      'sentinel.alert',
      svg16(
        '<path d="M8 2a4 4 0 0 1 4 4v3l1.3 2H2.7L4 9V6a4 4 0 0 1 4-4z"/><path d="M6.5 13a1.5 1.5 0 0 0 3 0"/>'
      )
    );
    // Template / bookmark icon for "Drawing Templates" on Vela floating drawing toolbar
    registerIcon(
      'sentinel.template',
      svg16(
        '<rect x="2.5" y="2.5" width="11" height="11" rx="1.5"/><path d="M2.5 6h11"/><path d="M6.5 6v7.5"/>'
      )
    );
  } catch {
    // Ignore duplicate icon registration
  }
}

export function resolveVelaMessage(label: MessageLike | string | undefined): string {
  if (!label) return '';
  if (typeof label === 'string') return label;
  const rec = label as { fallback?: string; defaultMessage?: string; id?: string };
  return rec.fallback ?? rec.defaultMessage ?? rec.id ?? '';
}

export interface VelaToolbarGroupSummary {
  id: string;
  label: string;
  tools: Array<{
    type: DrawingTypeKey;
    label: string;
    icon: string;
  }>;
}

let cachedGroups: VelaToolbarGroupSummary[] | null = null;

export function getVelaToolbarGroups(): VelaToolbarGroupSummary[] {
  if (cachedGroups) return cachedGroups;
  const def = defaultToolbar();
  cachedGroups = def.groups.map((g) => ({
    id: g.id,
    label: resolveVelaMessage(g.label),
    tools: g.tools.map((t) => ({
      type: t.type,
      label: resolveVelaMessage(t.label),
      icon: t.icon,
    })),
  }));
  return cachedGroups;
}

export function getVelaToolLabel(type: DrawingTypeKey): string {
  const meta = getDrawingType(type);
  if (!meta) return type;
  return resolveVelaMessage(meta.label) || type;
}

export function getVelaToolIcon(type: DrawingTypeKey): string {
  const meta = getDrawingType(type);
  return meta?.icon ?? '';
}

export function migrateLegacyChartDrawingsToVelaDoc(
  legacy: ChartDrawing[]
): DrawingsDocument | null {
  if (!Array.isArray(legacy) || legacy.length === 0) return null;
  const drawings: SerializedDrawing[] = [];
  let z = 1;

  for (const item of legacy) {
    if (!item || !Array.isArray(item.points) || item.points.length === 0) continue;
    const toAnchor = (pt: { time: number; price: number }) => ({
      time: pt.time > 1e12 ? Math.round(pt.time) : Math.round(pt.time * 1000),
      price: pt.price,
    });

    const baseStyle = {
      lineColor: item.color || '#38bdf8',
      lineWidth: 2,
      lineStyle: item.lineStyle ?? 'solid',
    } as SerializedDrawing['style'];

    const textObj = item.label
      ? { value: item.label, size: 'normal' as const, hAlign: 'center' as const, vAlign: 'top' as const }
      : undefined;

    let type: DrawingTypeKey | null = null;
    let anchors = item.points.map(toAnchor);
    let props: Record<string, unknown> | undefined;

    switch (item.toolType) {
      case 'trendline':
        if (anchors.length >= 2) {
          type = 'trendline';
          anchors = anchors.slice(0, 2);
        }
        break;
      case 'ray':
        if (anchors.length >= 2) {
          type = 'ray';
          anchors = anchors.slice(0, 2);
        }
        break;
      case 'hline':
        type = 'hline';
        anchors = [anchors[0]];
        break;
      case 'vline':
        type = 'vline';
        anchors = [anchors[0]];
        break;
      case 'rect':
        if (anchors.length >= 2) {
          type = 'box';
          anchors = anchors.slice(0, 2);
        }
        break;
      case 'fib':
        if (anchors.length >= 2) {
          type = 'fibretracement';
          anchors = anchors.slice(0, 2);
        }
        break;
      case 'text':
        type = 'text';
        anchors = [anchors[0]];
        break;
      case 'long_rr':
      case 'short_rr': {
        if (anchors.length >= 2) {
          type = 'position';
          const entry = anchors[0];
          const target = anchors[1];
          const isLong = item.toolType === 'long_rr';
          const stopPrice =
            anchors[2]?.price ??
            (isLong
              ? entry.price - Math.abs(target.price - entry.price) * 0.5
              : entry.price + Math.abs(entry.price - target.price) * 0.5);
          // Vela PositionTool anchor order: [0] = entry, [1] = stop, [2] = target
          anchors = [
            entry,
            { time: target.time, price: stopPrice },
            target,
          ];
          props = {
            accountBalance: item.accountSize ?? 5000,
            riskPercent: item.riskPct ?? 1,
            profitColor: item.profitColor ?? '#2962FF',
            lossColor: item.stopColor ?? '#787B86',
          };
        }
        break;
      }
      default:
        break;
    }

    if (!type) continue;
    drawings.push({
      id: item.id,
      type,
      paneId: 'price',
      anchors,
      style: baseStyle,
      text: textObj,
      locked: Boolean(item.locked),
      visible: item.visible !== false,
      zIndex: z++,
      createdAt: Date.parse(item.updatedAt) || Date.now(),
      props,
    });
  }

  return drawings.length > 0 ? { version: 1, drawings } : null;
}

export function loadVelaDrawingsDoc(symbol: string): DrawingsDocument | null {
  if (!symbol || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${DOC_STORAGE_PREFIX}${symbol}`);
    if (raw) {
      const parsed = JSON.parse(raw) as DrawingsDocument;
      if (parsed && Array.isArray(parsed.drawings)) {
        return parsed;
      }
    }
    // One-time seamless migration from legacy lightweight-charts drawings
    const legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const legacyAll = JSON.parse(legacyRaw) as ChartDrawing[];
      if (Array.isArray(legacyAll)) {
        const forSymbol = legacyAll.filter((d) => d && d.symbol === symbol);
        const migrated = migrateLegacyChartDrawingsToVelaDoc(forSymbol);
        if (migrated) {
          window.localStorage.setItem(`${DOC_STORAGE_PREFIX}${symbol}`, JSON.stringify(migrated));
          return migrated;
        }
      }
    }
  } catch {
    // Ignore malformed storage
  }
  return null;
}

export function saveVelaDrawingsDoc(symbol: string, doc: DrawingsDocument): void {
  if (!symbol || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${DOC_STORAGE_PREFIX}${symbol}`, JSON.stringify(doc));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadVelaToolDefaults(): Record<string, unknown> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DEFAULTS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function saveVelaToolDefaults(defaults: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEFAULTS_STORAGE_KEY, JSON.stringify(defaults));
  } catch {
    // Ignore
  }
}

export interface VelaToolTemplateSettings {
  style?: Record<string, unknown>;
  text?: Record<string, unknown>;
  props?: Record<string, unknown>;
}

export interface VelaToolTemplateEntry {
  name: string;
  settings: VelaToolTemplateSettings;
}

export type VelaToolTemplatesMap = Record<string, VelaToolTemplateEntry[]>;

function cloneJsonPlain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * Extracts a Vela-compatible tool template settings snapshot (`style`, `text` styling without
 * text content, and tool-specific `props`) from a serialized drawing.
 */
export function extractDrawingTemplateSettings(
  drawing: SerializedDrawing
): VelaToolTemplateSettings {
  const out: VelaToolTemplateSettings = {};
  if (drawing.style && typeof drawing.style === 'object') {
    out.style = cloneJsonPlain(drawing.style as unknown as Record<string, unknown>);
  }
  if (drawing.text && typeof drawing.text === 'object') {
    const { value: _ignoredValue, ...textStyling } = drawing.text as unknown as Record<
      string,
      unknown
    >;
    if (Object.keys(textStyling).length > 0) {
      out.text = cloneJsonPlain(textStyling);
    }
  }
  if (drawing.props && typeof drawing.props === 'object') {
    out.props = cloneJsonPlain(drawing.props);
  }
  return out;
}

/**
 * Normalizes an unknown templates map from Vela or localStorage into a clean `VelaToolTemplatesMap`.
 */
export function normalizeVelaToolTemplatesMap(raw: unknown): VelaToolTemplatesMap {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: VelaToolTemplatesMap = {};
  for (const [type, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const cleaned: VelaToolTemplateEntry[] = [];
    const seen = new Set<string>();
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as { name?: unknown; settings?: unknown };
      const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 60) : '';
      if (!name || seen.has(name)) continue;
      if (!rec.settings || typeof rec.settings !== 'object' || Array.isArray(rec.settings)) continue;
      seen.add(name);
      cleaned.push({
        name,
        settings: cloneJsonPlain(rec.settings as VelaToolTemplateSettings),
      });
    }
    if (cleaned.length > 0) {
      result[type] = cleaned;
    }
  }
  return result;
}

/**
 * Inserts or updates a named drawing template for `type` (replacing any existing same-named entry).
 */
export function upsertDrawingTemplate(
  map: VelaToolTemplatesMap,
  type: string,
  name: string,
  settings: VelaToolTemplateSettings
): VelaToolTemplatesMap {
  const trimmedName = name.trim().slice(0, 60);
  if (!type || !trimmedName) return map;
  const existing = (map[type] ?? []).filter((t) => t.name !== trimmedName);
  return {
    ...map,
    [type]: [...existing, { name: trimmedName, settings: cloneJsonPlain(settings) }],
  };
}

/**
 * Removes a named drawing template for `type`.
 */
export function removeDrawingTemplate(
  map: VelaToolTemplatesMap,
  type: string,
  name: string
): VelaToolTemplatesMap {
  const existing = map[type];
  if (!existing) return map;
  const rest = existing.filter((t) => t.name !== name);
  const next = { ...map };
  if (rest.length > 0) {
    next[type] = rest;
  } else {
    delete next[type];
  }
  return next;
}

/**
 * Builds a `chart.drawings.update(id, patch)` payload from a saved template, preserving the
 * target drawing's existing text content (`text.value`) and anchors.
 */
export function buildDrawingPatchFromTemplate(
  drawing: SerializedDrawing,
  settings: VelaToolTemplateSettings
): {
  style?: Record<string, unknown>;
  text?: Record<string, unknown>;
  props?: Record<string, unknown>;
} {
  const patch: {
    style?: Record<string, unknown>;
    text?: Record<string, unknown>;
    props?: Record<string, unknown>;
  } = {};
  if (settings.style && typeof settings.style === 'object') {
    patch.style = {
      ...((drawing.style as unknown as Record<string, unknown>) ?? {}),
      ...cloneJsonPlain(settings.style),
    };
  }
  if (settings.text && typeof settings.text === 'object') {
    const existingText = (drawing.text as unknown as Record<string, unknown>) ?? {};
    patch.text = {
      ...existingText,
      ...cloneJsonPlain(settings.text),
      value: typeof existingText.value === 'string' ? existingText.value : '',
    };
  }
  if (settings.props && typeof settings.props === 'object') {
    patch.props = cloneJsonPlain(settings.props);
  }
  return patch;
}

export function loadVelaToolTemplates(): VelaToolTemplatesMap | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return null;
    const normalized = normalizeVelaToolTemplatesMap(JSON.parse(raw));
    return Object.keys(normalized).length > 0 ? normalized : null;
  } catch {
    return null;
  }
}

export function saveVelaToolTemplates(templates: unknown): void {
  if (typeof window === 'undefined') return;
  try {
    const normalized = normalizeVelaToolTemplatesMap(templates);
    window.localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore
  }
}

export function loadVelaFavorites(): DrawingTypeKey[] {
  if (typeof window === 'undefined') return DEFAULT_VELA_FAVORITES;
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return DEFAULT_VELA_FAVORITES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const valid = parsed.filter((t): t is DrawingTypeKey => typeof t === 'string' && Boolean(getDrawingType(t as DrawingTypeKey)));
      if (valid.length > 0) return valid;
    }
  } catch {
    // Ignore
  }
  return DEFAULT_VELA_FAVORITES;
}

export function saveVelaFavorites(favorites: readonly DrawingTypeKey[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(favorites));
  } catch {
    // Ignore
  }
}

export function loadVelaSnapMode(): SnapMode {
  if (typeof window === 'undefined') return 'weak';
  try {
    const raw = window.localStorage.getItem(SNAP_STORAGE_KEY);
    if (raw === 'off' || raw === 'weak' || raw === 'strong') return raw;
  } catch {
    // Ignore
  }
  return 'weak';
}

export function saveVelaSnapMode(mode: SnapMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SNAP_STORAGE_KEY, mode);
  } catch {
    // Ignore
  }
}

export function loadVelaStayMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STAY_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveVelaStayMode(on: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STAY_STORAGE_KEY, on ? '1' : '0');
  } catch {
    // Ignore
  }
}

/**
 * Extract Entry / Stop / Target / Side from a Vela 'position' drawing
 * (Vela PositionTool anchor order: anchors[0]=entry, anchors[1]=stop, anchors[2]=target).
 */
export function extractVelaPositionSetup(drawing: SerializedDrawing): {
  side: 'Buy' | 'Sell';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
} | null {
  if (drawing.type !== 'position' || drawing.anchors.length < 3) return null;
  const entryPrice = drawing.anchors[0]?.price;
  const stopLoss = drawing.anchors[1]?.price;
  const takeProfit = drawing.anchors[2]?.price;
  if (
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(stopLoss) ||
    !Number.isFinite(takeProfit) ||
    entryPrice <= 0
  ) {
    return null;
  }
  return {
    side: takeProfit >= entryPrice ? 'Buy' : 'Sell',
    entryPrice,
    stopLoss,
    takeProfit,
  };
}

export interface PositionHitCoords {
  timeToX: (timeMs: number) => number;
  priceToY: (price: number) => number | null;
}

/**
 * Hit-test placed Vela Long/Short (`position`) drawings in pixel space (reverse paint order
 * so the topmost visible drawing wins). Matches Vela's `PositionTool.hitTest` bounding-box model.
 */
export function findPositionDrawingAtPoint(
  drawings: readonly SerializedDrawing[],
  coords: PositionHitCoords,
  px: number,
  py: number,
  tolerancePx = 14
): SerializedDrawing | null {
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
  for (let i = drawings.length - 1; i >= 0; i -= 1) {
    const d = drawings[i];
    if (!d || d.type !== 'position' || d.visible === false || d.anchors.length < 3) {
      continue;
    }
    const pts: Array<[number, number]> = [];
    let valid = true;
    for (let k = 0; k < 3; k += 1) {
      const anchor = d.anchors[k];
      const x = coords.timeToX(anchor.time);
      const y = coords.priceToY(anchor.price);
      if (!Number.isFinite(x) || y === null || !Number.isFinite(y)) {
        valid = false;
        break;
      }
      pts.push([x, y]);
    }
    if (!valid) continue;

    const x1 = Math.min(pts[0][0], pts[1][0], pts[2][0]);
    const x2 = Math.max(pts[0][0], pts[1][0], pts[2][0]);
    const top = Math.min(pts[0][1], pts[1][1], pts[2][1]);
    const bot = Math.max(pts[0][1], pts[1][1], pts[2][1]);
    if (
      px >= x1 - tolerancePx &&
      px <= x2 + tolerancePx &&
      py >= top - tolerancePx &&
      py <= bot + tolerancePx
    ) {
      return d;
    }
  }
  return null;
}

/**
 * Suppress the Trade Panel's extra shaded preview overlay / lines / drag handles when the draft
 * is already linked to a placed Long/Short (`position`) drawing on the active chart, preventing
 * a duplicate Long/Short visualization from being added on "Send to Trade Panel".
 */
export function resolveVisibleTradePreview(
  preview: TradeChartPreview | null | undefined,
  chartSymbol: string,
  showOrderPreviewLines: boolean,
  drawings: readonly SerializedDrawing[]
): TradeChartPreview | null {
  if (!preview || !showOrderPreviewLines) return null;
  if (preview.symbol !== chartSymbol) return null;
  if (
    preview.sourceDrawingId &&
    drawings.some((d) => d.id === preview.sourceDrawingId && d.type === 'position')
  ) {
    return null;
  }
  return preview;
}

function formatCompactBalance(val: number): string {
  if (!Number.isFinite(val)) return '0';
  const rounded = Math.round(val * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
}

function formatPositionQty(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0';
  if (val >= 100) return val.toFixed(1);
  if (val >= 1) return val.toFixed(3).replace(/\.?0+$/, '');
  return val.toFixed(4).replace(/\.?0+$/, '');
}

export interface PositionBadgeInput {
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  priceScale: number;
  tickSize?: number;
  livePrice?: number | null;
  accountBalance?: number;
  riskPercent?: number;
}

export interface PositionBadgeStrings {
  targetText: string;
  stopText: string;
  centerTopText: string;
  centerBottomText: string;
  rr: number;
  rewardPct: number;
  riskPct: number;
  qty: number;
}

/**
 * Formats TradingView-style Long/Short (`position`) drawing pills:
 * - Target Pill: `18.85 (1.093%) 1,885 5098.38`
 * - Stop Pill:   `9.58 (0.556%) 958 4950`
 * - Center Pill: Line 1 `2.23 ~ 5.219`, Line 2 `1.97`
 */
export function formatPositionBadges(input: PositionBadgeInput): PositionBadgeStrings {
  const {
    entryPrice,
    stopPrice,
    targetPrice,
    priceScale,
    tickSize,
    livePrice,
    accountBalance,
    riskPercent,
  } = input;

  const isLong = targetPrice >= entryPrice;
  const rewardDist = Math.abs(targetPrice - entryPrice);
  const riskDist = Math.max(1e-9, Math.abs(entryPrice - stopPrice));
  const rr = rewardDist / riskDist;
  const safeEntry = Math.max(1e-9, Math.abs(entryPrice));
  const rewardPct = (rewardDist / safeEntry) * 100;
  const riskPct = (riskDist / safeEntry) * 100;

  const tick =
    typeof tickSize === 'number' && Number.isFinite(tickSize) && tickSize > 0
      ? tickSize
      : Math.pow(10, -Math.max(0, priceScale));
  const targetTicks = Math.round(rewardDist / tick).toLocaleString('en-US');
  const stopTicks = Math.round(riskDist / tick).toLocaleString('en-US');

  const acctSize =
    typeof accountBalance === 'number' && Number.isFinite(accountBalance) && accountBalance > 0
      ? accountBalance
      : 5000;
  const riskPctInput =
    typeof riskPercent === 'number' && Number.isFinite(riskPercent) && riskPercent > 0
      ? riskPercent
      : 1;
  const riskUsd = acctSize * (riskPctInput / 100);
  const qty = riskDist > 1e-9 ? riskUsd / riskDist : 0;
  const profitUsd = qty * rewardDist;
  const targetBalance = acctSize + profitUsd;
  const stopBalance = Math.max(0, acctSize - riskUsd);

  const refPx =
    typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0
      ? livePrice
      : entryPrice;
  const openDelta = isLong ? refPx - entryPrice : entryPrice - refPx;
  const openDeltaStr = `${openDelta < -1e-9 ? '-' : ''}${formatPrice(Math.abs(openDelta), priceScale)}`;

  const targetText = `${formatPrice(rewardDist, priceScale)} (${rewardPct.toFixed(3)}%) ${targetTicks} ${formatCompactBalance(targetBalance)}`;
  const stopText = `${formatPrice(riskDist, priceScale)} (${riskPct.toFixed(3)}%) ${stopTicks} ${formatCompactBalance(stopBalance)}`;
  const centerTopText = `${openDeltaStr} ~ ${formatPositionQty(qty)}`;
  const centerBottomText = rr.toFixed(2);

  return {
    targetText,
    stopText,
    centerTopText,
    centerBottomText,
    rr,
    rewardPct,
    riskPct,
    qty,
  };
}

export interface SelectedPositionAxisLevels {
  drawingId: string;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  tpBgColor: string;
  tpTextColor: string;
  entryBgColor: string;
  entryTextColor: string;
  slBgColor: string;
  slTextColor: string;
}

/**
 * Resolves the TP, Entry, and SL price-axis badge metadata when a Long/Short (`position`)
 * drawing is selected on the chart.
 */
export function resolveSelectedPositionAxisLevels(
  drawings: readonly SerializedDrawing[],
  selectedIds: readonly string[]
): SelectedPositionAxisLevels | null {
  if (!selectedIds || selectedIds.length === 0) return null;
  for (let i = selectedIds.length - 1; i >= 0; i -= 1) {
    const id = selectedIds[i];
    const d = drawings.find((item) => item.id === id && item.type === 'position' && item.visible !== false);
    if (!d || !Array.isArray(d.anchors) || d.anchors.length < 3) continue;
    const entryPrice = d.anchors[0]?.price;
    const stopPrice = d.anchors[1]?.price;
    const targetPrice = d.anchors[2]?.price;
    if (
      !Number.isFinite(entryPrice) ||
      !Number.isFinite(stopPrice) ||
      !Number.isFinite(targetPrice)
    ) {
      continue;
    }
    const rawProfit =
      typeof d.props?.profitColor === 'string' && d.props.profitColor.trim()
        ? d.props.profitColor.trim()
        : '#2962FF';
    const rawLoss =
      typeof d.props?.lossColor === 'string' && d.props.lossColor.trim()
        ? d.props.lossColor.trim()
        : '#787B86';
    const isDefaultGreyLoss = rawLoss.toLowerCase() === '#787b86';

    return {
      drawingId: d.id,
      entryPrice,
      stopPrice,
      targetPrice,
      tpBgColor: rawProfit,
      tpTextColor: '#ffffff',
      entryBgColor: '#787B86',
      entryTextColor: '#ffffff',
      slBgColor: isDefaultGreyLoss ? '#b2b5be' : rawLoss,
      slTextColor: isDefaultGreyLoss ? '#0b0e14' : '#ffffff',
    };
  }
  return null;
}

function drawRoundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export interface VelaPositionPaintContext {
  priceScale: number;
  tickSize: number;
  livePrice: number | null;
}

interface VelaProjectionLike {
  width?: number;
  height?: number;
  xOf?: (time: number) => number;
  yOf?: (price: number, paneId?: string) => number | null;
  paneRect?: (paneId?: string) => { left?: number; x?: number; top?: number; y?: number; width: number; height: number } | null;
  // Legacy / mock fallbacks
  anchor?: (a: { time: number; price: number }) => [number, number] | null;
  priceToY?: (p: number) => number;
  plotRect?: () => { left: number; top: number; width: number; height: number };
}

interface VelaNativeRendererLike {
  plot?: HTMLElement | null;
  crosshairLayer?: {
    render?: (
      scene: Record<string, unknown>,
      coords: Record<string, unknown>,
      theme: Record<string, unknown>,
      separatorHoverY?: number | null,
      external?: unknown
    ) => void;
  };
  renderCrosshairLayer?: () => void;
  userDrawings?: {
    drawings?: Array<Record<string, unknown>>;
    selectedIds?: Set<string> | string[];
    painter?: {
      paintPosition?: (
        ctx: CanvasRenderingContext2D,
        d: Record<string, unknown>,
        proj: VelaProjectionLike,
        theme?: Record<string, unknown>
      ) => void;
    };
    render?: () => void;
  };
}

/**
 * Safely resolves Vela's internal `NativeRenderer` instance (`chart.rendererPort`).
 */
export function getVelaNativeRenderer(chart: unknown): VelaNativeRendererLike | null {
  if (!chart || typeof chart !== 'object') return null;
  const c = chart as {
    rendererPort?: VelaNativeRendererLike;
    renderer?: VelaNativeRendererLike & { renderer?: VelaNativeRendererLike; port?: VelaNativeRendererLike };
  };
  return c.rendererPort ?? c.renderer?.renderer ?? c.renderer?.port ?? c.renderer ?? null;
}

/**
 * Reads the currently selected (or mid-drag) Long/Short (`position`) drawing directly from
 * Vela's live `UserDrawingController` so right-axis TP/Entry/SL badges track at 60fps.
 */
export function resolveLiveSelectedPositionAxisLevels(
  chart: unknown,
  fallbackSelectedIds?: readonly string[]
): SelectedPositionAxisLevels | null {
  const native = getVelaNativeRenderer(chart);
  const ud = native?.userDrawings;
  if (ud && Array.isArray(ud.drawings)) {
    const ids =
      ud.selectedIds instanceof Set
        ? Array.from(ud.selectedIds)
        : Array.isArray(ud.selectedIds)
          ? ud.selectedIds
          : fallbackSelectedIds ?? [];
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      const id = ids[i];
      const d = ud.drawings.find((item) => item?.id === id && item?.type === 'position' && item?.visible !== false);
      if (!d) continue;
      const pricesFn = d.prices as (() => { entry: number; stop: number; target: number }) | undefined;
      const anchors = d.anchors as Array<{ price: number }> | undefined;
      const p =
        typeof pricesFn === 'function'
          ? pricesFn.call(d)
          : Array.isArray(anchors) && anchors.length >= 3
            ? { entry: anchors[0].price, stop: anchors[1].price, target: anchors[2].price }
            : null;
      if (!p || !Number.isFinite(p.entry) || !Number.isFinite(p.stop) || !Number.isFinite(p.target)) {
        continue;
      }
      const rawProfit =
        typeof d.profitColor === 'string' && d.profitColor.trim() ? d.profitColor.trim() : '#2962FF';
      const rawLoss =
        typeof d.lossColor === 'string' && d.lossColor.trim() ? d.lossColor.trim() : '#787B86';
      const isDefaultGreyLoss = rawLoss.toLowerCase() === '#787b86';

      return {
        drawingId: String(d.id),
        entryPrice: p.entry,
        stopPrice: p.stop,
        targetPrice: p.target,
        tpBgColor: rawProfit,
        tpTextColor: '#ffffff',
        entryBgColor: '#787B86',
        entryTextColor: '#ffffff',
        slBgColor: isDefaultGreyLoss ? '#b2b5be' : rawLoss,
        slTextColor: isDefaultGreyLoss ? '#0b0e14' : '#ffffff',
      };
    }
  }

  // Fallback to serialized drawings API if internal controller is unavailable
  const drawingsApi = (chart as { drawings?: { all?: () => SerializedDrawing[] } } | null)?.drawings;
  if (drawingsApi && typeof drawingsApi.all === 'function' && fallbackSelectedIds?.length) {
    return resolveSelectedPositionAxisLevels(drawingsApi.all(), fallbackSelectedIds);
  }
  return null;
}

/**
 * Frame-rate-independent exponential transition ease step for smooth crosshair movement.
 * Snaps cleanly to target within `snapEpsilonPx` so animation halts cleanly without drift.
 */
export function stepSmoothedCrosshair(
  current: { x: number; y: number } | null,
  target: { x: number; y: number },
  dtMs: number,
  tauMs = 42,
  snapEpsilonPx = 0.35
): { x: number; y: number; settled: boolean } {
  if (!current || !Number.isFinite(current.x) || !Number.isFinite(current.y)) {
    return { x: target.x, y: target.y, settled: true };
  }
  const dx = target.x - current.x;
  const dy = target.y - current.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= snapEpsilonPx || tauMs <= 0) {
    return { x: target.x, y: target.y, settled: true };
  }
  const clampedDt = Math.max(1, Math.min(64, dtMs));
  const alpha = 1 - Math.exp(-clampedDt / tauMs);
  const nx = current.x + dx * alpha;
  const ny = current.y + dy * alpha;
  const rem = Math.hypot(target.x - nx, target.y - ny);
  if (rem <= snapEpsilonPx) {
    return { x: target.x, y: target.y, settled: true };
  }
  return { x: nx, y: ny, settled: false };
}

/**
 * Installs a silky exponential transition ease on Vela's native `CrosshairRenderer` so both
 * the vertical bar crosshair and horizontal price crosshair (plus their axis chips) smoothly
 * glide toward the cursor without lag or lingering on pointer leave.
 */
export function installVelaCrosshairSmoothing(
  chart: unknown,
  options?: {
    tauMs?: number;
    onSmoothedPosition?: (pos: { x: number; y: number } | null) => void;
    getPinnedCrosshair?: () => { x?: number; y: number } | null;
  }
): () => void {
  const native = getVelaNativeRenderer(chart);
  const crosshairLayer = native?.crosshairLayer;
  if (!native || !crosshairLayer || typeof crosshairLayer.render !== 'function') {
    return () => {};
  }

  const tauMs = options?.tauMs ?? 42;
  const origRender = crosshairLayer.render.bind(crosshairLayer);

  let smoothed: { x: number; y: number } | null = null;
  let lastValidX: number | null = null;
  let lastFrameTs = 0;
  let rafId: number | null = null;
  let disposed = false;

  const stopLoop = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const scheduleStep = () => {
    if (disposed || rafId !== null) return;
    rafId = requestAnimationFrame(() => {
      rafId = null;
      if (disposed) return;
      try {
        native.renderCrosshairLayer?.();
      } catch {
        // Safe guard if chart disposed
      }
    });
  };

  crosshairLayer.render = (scene, coords, theme, separatorHoverY = null, external = null) => {
    const rawCh = scene?.crosshair as { x: number; y: number } | null | undefined;
    const dataW = Number(coords?.width);
    const dataH = Number(coords?.height);
    const pinned = options?.getPinnedCrosshair?.() ?? null;
    const ch =
      rawCh &&
      Number.isFinite(rawCh.x) &&
      Number.isFinite(rawCh.y) &&
      rawCh.x >= 0 &&
      rawCh.x <= dataW &&
      rawCh.y >= 0 &&
      rawCh.y <= dataH
        ? rawCh
        : pinned && Number.isFinite(pinned.y) && pinned.y >= 0 && pinned.y <= dataH
          ? {
              x:
                typeof pinned.x === 'number' && Number.isFinite(pinned.x)
                  ? Math.max(0, Math.min(dataW, pinned.x))
                  : lastValidX !== null
                    ? Math.max(0, Math.min(dataW, lastValidX))
                    : Math.max(0, dataW - 1),
              y: pinned.y,
            }
          : null;

    if (!ch) {
      stopLoop();
      smoothed = null;
      lastFrameTs = 0;
      options?.onSmoothedPosition?.(null);
      origRender(scene, coords, theme, separatorHoverY, external);
      return;
    }

    lastValidX = ch.x;

    const xToLogical = coords.xToLogical as ((px: number) => number) | undefined;
    const logicalToX = coords.logicalToX as ((logical: number) => number) | undefined;
    const targetLogical =
      typeof xToLogical === 'function' ? Math.round(xToLogical.call(coords, ch.x)) : null;
    const snappedBarX =
      targetLogical !== null && typeof logicalToX === 'function'
        ? logicalToX.call(coords, targetLogical)
        : ch.x;
    const targetX = Number.isFinite(snappedBarX) ? snappedBarX : ch.x;
    const targetY = ch.y;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dtMs = lastFrameTs > 0 ? now - lastFrameTs : 16;
    lastFrameTs = now;

    // First appearance on chart entry: start right under the cursor (no fly-in from corner)
    if (!smoothed) {
      smoothed = { x: targetX, y: targetY };
    } else {
      const next = stepSmoothedCrosshair(smoothed, { x: targetX, y: targetY }, dtMs, tauMs);
      smoothed = { x: next.x, y: next.y };
      if (!next.settled) {
        scheduleStep();
      }
    }

    options?.onSmoothedPosition?.(smoothed);

    // Delegate to Vela's native CrosshairRenderer using smoothed (x, y) while keeping
    // the exact snapped bar timestamp & axis formatting intact.
    const smoothScene = {
      ...scene,
      crosshair: { x: ch.x, y: smoothed.y },
    };

    const smoothCoords = Object.create(coords) as Record<string, unknown>;
    if (targetLogical !== null && typeof logicalToX === 'function') {
      const curSmoothedX = smoothed.x;
      smoothCoords.logicalToX = (l: number) => {
        if (l === targetLogical) return curSmoothedX;
        return logicalToX.call(coords, l);
      };
    }

    origRender(smoothScene, smoothCoords, theme, separatorHoverY, external);
  };

  return () => {
    disposed = true;
    stopLoop();
    try {
      crosshairLayer.render = origRender;
    } catch {
      // Safe guard
    }
  };
}

/**
 * Installs Sentinel's TradingView-style Long/Short (`position`) painter onto Vela's
 * internal `DrawingPainter` and hooks `userDrawings.render` so right price-axis badges
 * (TP, Entry, SL) track at 60fps during click, drag, and viewport changes.
 */
export function installVelaPositionPainter(
  chart: unknown,
  getContext: () => VelaPositionPaintContext,
  onDrawingsRender?: () => void
): void {
  const native = getVelaNativeRenderer(chart);
  const userDrawings = native?.userDrawings;

  if (!userDrawings) return;

  if (onDrawingsRender && typeof userDrawings.render === 'function') {
    const origRender = userDrawings.render.bind(userDrawings);
    userDrawings.render = () => {
      origRender();
      onDrawingsRender();
    };
  }

  const painter = userDrawings.painter;
  if (!painter || typeof painter.paintPosition !== 'function') return;

  painter.paintPosition = (ctx, d, proj, _theme) => {
    const paneId = typeof d.paneId === 'string' ? d.paneId : 'price';
    const layoutFn = d.layout as
      | ((p: VelaProjectionLike) => { x1: number; x2: number; ey: number; sy: number; ty: number } | null)
      | undefined;

    let x1: number;
    let x2: number;
    let ey: number;
    let sy: number;
    let ty: number;

    const layout = typeof layoutFn === 'function' ? layoutFn.call(d, proj) : null;
    if (
      layout &&
      Number.isFinite(layout.x1) &&
      Number.isFinite(layout.x2) &&
      Number.isFinite(layout.ey) &&
      Number.isFinite(layout.sy) &&
      Number.isFinite(layout.ty)
    ) {
      x1 = layout.x1;
      x2 = layout.x2;
      ey = layout.ey;
      sy = layout.sy;
      ty = layout.ty;
    } else {
      // Fallback projection using proj.xOf/proj.yOf or legacy proj.anchor/proj.priceToY
      const resolvedFn = d.resolved as (() => Array<{ time: number; price: number }> | null) | undefined;
      const rawAnchors =
        typeof resolvedFn === 'function'
          ? resolvedFn.call(d)
          : (d.anchors as Array<{ time: number; price: number }> | undefined);
      if (!Array.isArray(rawAnchors) || rawAnchors.length < 3) return;

      const projectPt = (a: { time: number; price: number }): [number, number] | null => {
        if (typeof proj.xOf === 'function' && typeof proj.yOf === 'function') {
          const px = proj.xOf(a.time);
          const py = proj.yOf(a.price, paneId);
          if (Number.isFinite(px) && py !== null && Number.isFinite(py)) return [px, py];
          return null;
        }
        if (typeof proj.anchor === 'function') {
          return proj.anchor(a);
        }
        return null;
      };

      const p0 = projectPt(rawAnchors[0]);
      const p1 = projectPt(rawAnchors[1]);
      const p2 = projectPt(rawAnchors[2]);
      if (!p0 || !p1 || !p2) return;
      x1 = Math.min(p0[0], p1[0], p2[0]);
      x2 = Math.max(p0[0], p1[0], p2[0]);
      ey = p0[1];
      sy = p1[1];
      ty = p2[1];
    }

    const pricesFn = d.prices as (() => { entry: number; stop: number; target: number } | null) | undefined;
    const rawAnchors = d.anchors as Array<{ time: number; price: number }> | undefined;
    const p =
      typeof pricesFn === 'function'
        ? pricesFn.call(d)
        : Array.isArray(rawAnchors) && rawAnchors.length >= 3
          ? {
              entry: rawAnchors[0].price,
              stop: rawAnchors[1].price,
              target: rawAnchors[2].price,
            }
          : null;
    if (!p || !Number.isFinite(p.entry) || !Number.isFinite(p.stop) || !Number.isFinite(p.target)) {
      return;
    }

    const paneRectRaw: {
      left?: number;
      x?: number;
      top?: number;
      y?: number;
      width?: number;
      height?: number;
    } | null =
      typeof proj.paneRect === 'function'
        ? proj.paneRect(paneId)
        : typeof proj.plotRect === 'function'
          ? proj.plotRect()
          : null;
    const rect = {
      left: Number.isFinite(paneRectRaw?.left)
        ? Number(paneRectRaw?.left)
        : Number.isFinite(paneRectRaw?.x)
          ? Number(paneRectRaw?.x)
          : 0,
      top: Number.isFinite(paneRectRaw?.top)
        ? Number(paneRectRaw?.top)
        : Number.isFinite(paneRectRaw?.y)
          ? Number(paneRectRaw?.y)
          : 0,
      width:
        typeof paneRectRaw?.width === 'number' && Number.isFinite(paneRectRaw.width)
          ? paneRectRaw.width
          : typeof proj.width === 'number' && Number.isFinite(proj.width)
            ? proj.width
            : Math.max(x2 + 80, 600),
      height:
        typeof paneRectRaw?.height === 'number' && Number.isFinite(paneRectRaw.height)
          ? paneRectRaw.height
          : typeof proj.height === 'number' && Number.isFinite(proj.height)
            ? proj.height
            : Math.max(ey, sy, ty) + 80,
    };

    if (d.extendLeft === true) x1 = rect.left;
    if (d.extendRight === true) x2 = rect.left + rect.width;
    if (x2 - x1 < 4) x2 = x1 + 60;
    const boxW = Math.max(24, x2 - x1);

    const styleObj = (d.style && typeof d.style === 'object' ? d.style : {}) as {
      lineColor?: string;
      lineWidth?: number;
      lineStyle?: string;
    };
    const profitColor =
      typeof d.profitColor === 'string' && d.profitColor.trim() ? d.profitColor.trim() : '#2962FF';
    const lossColor =
      typeof d.lossColor === 'string' && d.lossColor.trim() ? d.lossColor.trim() : '#787B86';
    const entryLineColor =
      typeof styleObj.lineColor === 'string' && styleObj.lineColor.trim()
        ? styleObj.lineColor.trim()
        : '#787B86';
    const fillOpacity =
      typeof d.fillOpacity === 'number' && Number.isFinite(d.fillOpacity) ? d.fillOpacity : 0.16;
    const strokeW =
      typeof styleObj.lineWidth === 'number' && Number.isFinite(styleObj.lineWidth)
        ? Math.max(1, styleObj.lineWidth)
        : typeof d.strokeWidth === 'number' && Number.isFinite(d.strokeWidth)
          ? Math.max(1, d.strokeWidth)
          : 1;

    ctx.save();
    const baseAlpha = typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1;

    // Profit zone (entry -> target)
    const pTop = Math.min(ey, ty);
    const pH = Math.max(1, Math.abs(ty - ey));
    ctx.save();
    ctx.globalAlpha = baseAlpha * fillOpacity;
    ctx.fillStyle = profitColor;
    ctx.fillRect(x1, pTop, boxW, pH);
    ctx.restore();

    // Loss zone (entry -> stop)
    const lTop = Math.min(ey, sy);
    const lH = Math.max(1, Math.abs(sy - ey));
    ctx.save();
    ctx.globalAlpha = baseAlpha * Math.min(0.45, fillOpacity + 0.02);
    ctx.fillStyle = lossColor;
    ctx.fillRect(x1, lTop, boxW, lH);
    ctx.restore();

    // Top & bottom level lines (TP & SL outer bounds)
    ctx.lineWidth = strokeW;
    ctx.setLineDash([]);
    ctx.save();
    ctx.globalAlpha = baseAlpha * 0.65;
    ctx.strokeStyle = profitColor;
    ctx.beginPath();
    ctx.moveTo(x1, ty);
    ctx.lineTo(x1 + boxW, ty);
    ctx.stroke();

    ctx.strokeStyle = lossColor;
    ctx.beginPath();
    ctx.moveTo(x1, sy);
    ctx.lineTo(x1 + boxW, sy);
    ctx.stroke();
    ctx.restore();

    // Subtle diagonal dashed projection line from (x1, ey) to (x2, ty)
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, ey);
    ctx.lineTo(x1 + boxW, ty);
    ctx.stroke();

    // Crisp horizontal Entry line
    ctx.setLineDash([]);
    ctx.strokeStyle = entryLineColor;
    ctx.lineWidth = Math.max(1.2, strokeW);
    ctx.beginPath();
    ctx.moveTo(x1, ey);
    ctx.lineTo(x1 + boxW, ey);
    ctx.stroke();

    if (d.showText !== false) {
      const { priceScale, tickSize, livePrice } = getContext();
      const badges = formatPositionBadges({
        entryPrice: p.entry,
        stopPrice: p.stop,
        targetPrice: p.target,
        priceScale,
        tickSize,
        livePrice,
        accountBalance: typeof d.accountBalance === 'number' ? d.accountBalance : 5000,
        riskPercent: typeof d.riskPercent === 'number' ? d.riskPercent : 1,
      });

      const textObj = (d.text && typeof d.text === 'object' ? d.text : null) as {
        size?: string;
      } | null;
      const namedSize =
        textObj?.size === 'small' ? 10 : textObj?.size === 'large' ? 13 : 11;
      const fontSize =
        typeof d.fontSize === 'number' && Number.isFinite(d.fontSize)
          ? Math.max(10, Math.min(14, d.fontSize))
          : namedSize;
      const fontFamily = "'JetBrains Mono', monospace";
      ctx.font = `700 ${fontSize}px ${fontFamily}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';

      const pillH = Math.round(fontSize + 10);
      const pillPadX = 8;
      const maxX = rect.left + rect.width;

      // 1. Target Pill (outside Target edge ty)
      if (d.showTargetLabel !== false) {
        const targetW = Math.ceil(ctx.measureText(badges.targetText).width) + pillPadX * 2;
        const targetX = Math.max(
          rect.left + 4,
          Math.min(maxX - targetW - 4, x1 + (boxW - targetW) / 2)
        );
        const targetOutsideY = ty <= ey ? ty - pillH - 6 : ty + 6;
        const targetY = Math.max(
          rect.top + 2,
          Math.min(rect.top + rect.height - pillH - 2, targetOutsideY)
        );

        ctx.fillStyle = profitColor;
        drawRoundRectPath(ctx, targetX, targetY, targetW, pillH, 4);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.fillText(badges.targetText, targetX + pillPadX, targetY + pillH / 2 + 0.5);
      }

      // 2. Stop Pill (outside Stop edge sy)
      if (d.showStopLabel !== false) {
        const stopW = Math.ceil(ctx.measureText(badges.stopText).width) + pillPadX * 2;
        const stopX = Math.max(
          rect.left + 4,
          Math.min(maxX - stopW - 4, x1 + (boxW - stopW) / 2)
        );
        const stopOutsideY = sy >= ey ? sy + 6 : sy - pillH - 6;
        const stopY = Math.max(
          rect.top + 2,
          Math.min(rect.top + rect.height - pillH - 2, stopOutsideY)
        );

        ctx.fillStyle = lossColor;
        drawRoundRectPath(ctx, stopX, stopY, stopW, pillH, 4);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.fillText(badges.stopText, stopX + pillPadX, stopY + pillH / 2 + 0.5);
      }

      // 3. Center Entry / R:R Pill (2 lines inside profit zone near Entry line ey)
      if (d.showHeader !== false || d.showLossSize !== false) {
        const centerW =
          Math.max(
            Math.ceil(ctx.measureText(badges.centerTopText).width),
            Math.ceil(ctx.measureText(badges.centerBottomText).width)
          ) +
          pillPadX * 2 +
          6;
        const centerH = Math.round(fontSize * 2 + 12);
        const centerX = Math.max(
          rect.left + 4,
          Math.min(maxX - centerW - 4, x1 + (boxW - centerW) / 2)
        );
        const rawCenterY = ty <= ey ? ey - centerH - 6 : ey + 6;
        const centerY = Math.max(
          rect.top + 2,
          Math.min(rect.top + rect.height - centerH - 2, rawCenterY)
        );

        ctx.fillStyle = profitColor;
        drawRoundRectPath(ctx, centerX, centerY, centerW, centerH, 5);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(badges.centerTopText, centerX + centerW / 2, centerY + Math.round(centerH * 0.31));
        ctx.fillText(
          badges.centerBottomText,
          centerX + centerW / 2,
          centerY + Math.round(centerH * 0.72)
        );
      }
    }

    ctx.restore();
  };
}

export interface PriceScaleHoverLabelInput {
  x: number;
  y: number;
  plotWidth: number;
  plotHeight: number;
  rightScaleWidth: number;
  priceScale: number;
  yToPrice: (y: number) => number;
}

export interface PriceScaleHoverLabelResult {
  price: number;
  formattedPrice: string;
  translateY: number;
  widthPx: number;
}

/**
 * Resolves the floating price label state when the cursor is hovering over the right price scale
 * ("price level panel"). Returns null when the cursor is outside the price scale bounds.
 */
export function computePriceScaleHoverLabel(
  input: PriceScaleHoverLabelInput
): PriceScaleHoverLabelResult | null {
  const { x, y, plotWidth, plotHeight, rightScaleWidth, priceScale, yToPrice } = input;
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    rightScaleWidth <= 0 ||
    plotHeight <= 16 ||
    x <= plotWidth ||
    x > plotWidth + rightScaleWidth ||
    y < 6 ||
    y > plotHeight - 6
  ) {
    return null;
  }

  const price = yToPrice(y);
  if (!Number.isFinite(price)) return null;

  const formattedPrice = formatPrice(price, priceScale);
  const translateY = Math.round(Math.max(4, Math.min(plotHeight - 22, y - 10)));
  const widthPx = Math.max(58, Math.floor(rightScaleWidth));

  return {
    price,
    formattedPrice,
    translateY,
    widthPx,
  };
}

export interface VelaPlusButtonComputeInput {
  x: number;
  y: number;
  plotWidth: number;
  plotHeight: number;
  rightScaleWidth: number;
  isIdle: boolean;
  isButtonHovered: boolean;
  isMenuOpen: boolean;
  previous: {
    price: number;
    y: number;
    rightScaleWidth: number;
  } | null;
  yToPrice: (y: number) => number;
}

export interface VelaPlusButtonState {
  visible: boolean;
  locked: boolean;
  price: number;
  y: number;
  translateY: number;
  rightPx: number;
  rightScaleWidth: number;
}

/**
 * Computes the Vela-style right price-axis (+) quick alert/order button position and price.
 * - Tracks smoothly when the cursor moves across either the candle plot or the right price scale.
 * - Locks position & price ONLY when the pointer is directly over the 20x20 (+) button itself
 *   or while the (+) action menu is open, so moving vertically along the price scale never freezes.
 */
export function computeVelaPlusButtonState(
  input: VelaPlusButtonComputeInput
): VelaPlusButtonState | null {
  const {
    x,
    y,
    plotWidth,
    plotHeight,
    rightScaleWidth,
    isIdle,
    isButtonHovered,
    isMenuOpen,
    previous,
    yToPrice,
  } = input;

  if (!isIdle || rightScaleWidth <= 0 || plotHeight <= 24 || plotWidth <= 24) {
    return null;
  }

  const rightPx = Math.round(rightScaleWidth + 3);
  const halfBtnPx = 8; // compact 16x16 desktop (+) button

  // If the pointer is directly hovering the (+) button or the (+) menu is open, lock its Y and price
  if ((isButtonHovered || isMenuOpen) && previous !== null && Number.isFinite(previous.price)) {
    const lockedY = Math.max(10, Math.min(plotHeight - 10, previous.y));
    return {
      visible: true,
      locked: true,
      price: previous.price,
      y: lockedY,
      translateY: Math.round(lockedY - halfBtnPx),
      rightPx,
      rightScaleWidth,
    };
  }

  // Visible when the cursor is inside the main price pane (candle plot OR right price scale)
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    x < 0 ||
    x > plotWidth + rightScaleWidth ||
    y < 10 ||
    y > plotHeight - 10
  ) {
    return null;
  }

  // Micro hit-box lock ONLY when the pointer is physically inside the 16x16 (+) button circle
  // (button sits at [plotWidth - 19, plotWidth - 3] horizontally and [previous.y - 8, previous.y + 8] vertically)
  if (
    previous !== null &&
    Number.isFinite(previous.price) &&
    x >= plotWidth - 20 &&
    x <= plotWidth - 2 &&
    Math.abs(y - previous.y) <= halfBtnPx
  ) {
    const lockedY = Math.max(10, Math.min(plotHeight - 10, previous.y));
    return {
      visible: true,
      locked: true,
      price: previous.price,
      y: lockedY,
      translateY: Math.round(lockedY - halfBtnPx),
      rightPx,
      rightScaleWidth,
    };
  }

  const price = yToPrice(y);
  if (!Number.isFinite(price) || price <= 0) {
    return null;
  }

  return {
    visible: true,
    locked: false,
    price,
    y,
    translateY: Math.round(y - halfBtnPx),
    rightPx,
    rightScaleWidth,
  };
}
