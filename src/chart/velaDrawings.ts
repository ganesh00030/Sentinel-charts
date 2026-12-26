import {
  defaultToolbar,
  getDrawingType,
  registerDrawingType,
  type DrawingTypeKey,
  type DrawingsDocument,
  type MessageLike,
  type SerializedDrawing,
  type SnapMode,
} from '@luxalgo/vela';
import { registerIcon, svg16 } from '@luxalgo/vela/ui';
import type { ChartDrawing, TradeChartPreview } from '../../shared/types';
import { formatPrice } from '../lib/format';

export const VELA_LONG_POSITION_TYPE = 'longposition' as DrawingTypeKey;
export const VELA_SHORT_POSITION_TYPE = 'shortposition' as DrawingTypeKey;

export function isVelaPositionType(type: string | null | undefined): boolean {
  return type === 'longposition' || type === 'shortposition' || type === 'position';
}

export const EDITABLE_TEXT_DRAWING_TYPES = new Set([
  'text',
  'callout',
  'note',
  'comment',
  'signpost',
]);

export const TEXT_DRAWING_DEFAULT_LABELS: Record<string, string> = {
  text: 'Text',
  callout: 'Callout',
  note: 'Note',
  comment: 'Comment',
  signpost: 'Signpost',
};

export function isEditableTextDrawingType(type: string | null | undefined): boolean {
  return typeof type === 'string' && EDITABLE_TEXT_DRAWING_TYPES.has(type);
}

export interface FibRatioPreset {
  id: 'classic' | 'golden_pocket' | 'ict_ote' | 'extension';
  label: string;
  ratios: number[];
}

export const FIB_RATIO_PRESETS: readonly FibRatioPreset[] = [
  { id: 'classic', label: 'Classic Fib', ratios: [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] },
  { id: 'golden_pocket', label: 'Golden Pocket', ratios: [0, 0.5, 0.618, 0.65, 1] },
  { id: 'ict_ote', label: 'ICT OTE', ratios: [0, 0.5, 0.62, 0.705, 0.79, 1] },
  { id: 'extension', label: 'Fib Ext', ratios: [0, 0.618, 1, 1.272, 1.618, 2.618] },
];

export interface HarmonicPatternSpec {
  type: string;
  label: string;
  anchors: readonly string[];
  ratioHint: string;
}

export const HARMONIC_PATTERN_SPECS: Record<string, HarmonicPatternSpec> = {
  xabcd: {
    type: 'xabcd',
    label: 'XABCD Pattern',
    anchors: ['X', 'A', 'B', 'C', 'D'],
    ratioHint: 'Custom 5-pt X-A-B-C-D',
  },
  abcd: {
    type: 'abcd',
    label: 'ABCD Pattern',
    anchors: ['A', 'B', 'C', 'D'],
    ratioHint: 'BC 0.618 · CD 1.272–1.618',
  },
  gartley: {
    type: 'gartley',
    label: 'Gartley',
    anchors: ['X', 'A', 'B', 'C', 'D'],
    ratioHint: 'B=0.618 XA · D=0.786 XA',
  },
  bat: {
    type: 'bat',
    label: 'Bat',
    anchors: ['X', 'A', 'B', 'C', 'D'],
    ratioHint: 'B=0.382–0.5 XA · D=0.886 XA',
  },
  butterfly: {
    type: 'butterfly',
    label: 'Butterfly',
    anchors: ['X', 'A', 'B', 'C', 'D'],
    ratioHint: 'B=0.786 XA · D=1.272–1.618 XA',
  },
  crab: {
    type: 'crab',
    label: 'Crab',
    anchors: ['X', 'A', 'B', 'C', 'D'],
    ratioHint: 'B=0.382–0.618 XA · D=1.618 XA',
  },
  shark: {
    type: 'shark',
    label: 'Shark',
    anchors: ['X', 'A', 'B', 'C', 'D'],
    ratioHint: 'C=1.13–1.618 AB · D=0.886 XC',
  },
  cypher: {
    type: 'cypher',
    label: 'Cypher',
    anchors: ['X', 'A', 'B', 'C', 'D'],
    ratioHint: 'C=1.272–1.414 XA · D=0.786 XC',
  },
  elliottimpulse: {
    type: 'elliottimpulse',
    label: 'Elliott Impulse (12345)',
    anchors: ['0', '1', '2', '3', '4', '5'],
    ratioHint: '5-wave impulse structure',
  },
  elliottcorrection: {
    type: 'elliottcorrection',
    label: 'Elliott Correction (ABC)',
    anchors: ['0', 'A', 'B', 'C'],
    ratioHint: '3-wave corrective leg',
  },
  headshoulders: {
    type: 'headshoulders',
    label: 'Head & Shoulders',
    anchors: ['NL1', 'LS', 'NL2', 'HEAD', 'NL3', 'RS', 'NL4'],
    ratioHint: 'Left Shoulder · Head · Right Shoulder',
  },
};

export function isFibDrawingType(type: string | null | undefined): boolean {
  if (typeof type !== 'string') return false;
  return (
    type === 'fib' ||
    type.startsWith('fib') ||
    type === 'trendfibtime' ||
    type === 'dedekind' ||
    type.includes('sonic')
  );
}

export function isHarmonicOrPatternType(type: string | null | undefined): boolean {
  return typeof type === 'string' && Object.prototype.hasOwnProperty.call(HARMONIC_PATTERN_SPECS, type);
}

export function getHarmonicPointLabel(type: string | null | undefined, index: number): string {
  if (typeof type !== 'string') return `PT ${index + 1}`;
  const spec = HARMONIC_PATTERN_SPECS[type];
  if (!spec) return `PT ${index + 1}`;
  return spec.anchors[index] ?? `PT ${index + 1}`;
}

export function getVelaDrawingDisplayLabel(type: string | null | undefined): string {
  if (!type) return 'DRAWING';
  const labels: Record<string, string> = {
    longposition: 'LONG',
    shortposition: 'SHORT',
    position: 'POSITION',
    trendline: 'TRENDLINE',
    ray: 'RAY',
    infoline: 'INFO LINE',
    extendedline: 'EXTENDED LINE',
    hline: 'H-LINE',
    hray: 'H-RAY',
    vline: 'V-LINE',
    crossline: 'CROSS LINE',
    channel: 'CHANNEL',
    parallelchannel: 'PARALLEL CHANNEL',
    disjointchannel: 'DISJOINT CHANNEL',
    flattopbottom: 'FLAT TOP/BOTTOM',
    regressionchannel: 'REGRESSION CHANNEL',
    fib: 'FIB RETRACEMENT',
    fibretracement: 'FIB RETRACEMENT',
    fibextension: 'FIB EXTENSION',
    fibextensiontrend: 'TREND FIB EXTENSION',
    fibchannel: 'FIB CHANNEL',
    fibtimezones: 'FIB TIME ZONES',
    fibfan: 'FIB FAN',
    fibspeedfan: 'FIB SPEED FAN',
    trendfibtime: 'TREND FIB TIME',
    fibarcs: 'FIB ARCS',
    fibcircles: 'FIB CIRCLES',
    fibwedge: 'FIB WEDGE',
    fibspiral: 'FIB SPIRAL',
    gannfan: 'GANN FAN',
    gannbox: 'GANN BOX',
    gannsquare: 'GANN SQUARE',
    fairvaluegap: 'FAIR VALUE GAP',
    orderblock: 'ORDER BLOCK',
    liquidity: 'LIQUIDITY',
    xabcd: 'XABCD HARMONIC',
    abcd: 'ABCD HARMONIC',
    gartley: 'GARTLEY',
    bat: 'BAT',
    butterfly: 'BUTTERFLY',
    crab: 'CRAB',
    shark: 'SHARK',
    cypher: 'CYPHER',
    headshoulders: 'HEAD & SHOULDERS',
    elliottimpulse: 'ELLIOTT 12345',
    elliottcorrection: 'ELLIOTT ABC',
    box: 'RECTANGLE',
    circle: 'CIRCLE',
    ellipse: 'ELLIPSE',
    triangle: 'TRIANGLE',
    text: 'TEXT',
    callout: 'CALLOUT',
    note: 'NOTE',
    comment: 'COMMENT',
    signpost: 'SIGNPOST',
    pricelabel: 'PRICE LABEL',
    pricenote: 'PRICE NOTE',
    arrow: 'ARROW',
    brush: 'BRUSH',
    highlighter: 'HIGHLIGHTER',
    path: 'PATH',
    pricerange: 'PRICE RANGE',
    daterange: 'DATE RANGE',
    datepricerange: 'DATE & PRICE',
  };
  return labels[type] ?? type.replace(/[_-]+/g, ' ').toUpperCase();
}

export type PositionDirection = 'long' | 'short';

export interface PositionAnchorPoint {
  time: number;
  price: number;
}

/**
 * Strictly clamps Long/Short position drawing anchors so Stop Loss (index 1) and
 * Take Profit (index 2) NEVER cross the Entry line (index 0) and NEVER flip Long <-> Short.
 *
 * Anchor layout matches Vela PositionTool:
 *   anchors[0] = Entry (left edge)
 *   anchors[1] = Stop Loss (right edge)
 *   anchors[2] = Take Profit (right edge)
 */
export function clampPositionAnchors(
  anchors: readonly PositionAnchorPoint[],
  direction: PositionDirection,
  options?: {
    draggedIndex?: number;
    minPriceGap?: number;
    minTimeSpanMs?: number;
  }
): PositionAnchorPoint[] {
  if (!Array.isArray(anchors) || anchors.length < 3) {
    return anchors.map((a) => ({ ...a }));
  }

  const entry = { time: anchors[0].time, price: anchors[0].price };
  const stop = { time: anchors[1].time, price: anchors[1].price };
  const target = { time: anchors[2].time, price: anchors[2].price };

  const minGap =
    typeof options?.minPriceGap === 'number' && Number.isFinite(options.minPriceGap) && options.minPriceGap > 0
      ? options.minPriceGap
      : Math.max(Math.abs(entry.price) * 0.0005, 1e-8);
  const minTimeSpanMs =
    typeof options?.minTimeSpanMs === 'number' && Number.isFinite(options.minTimeSpanMs) && options.minTimeSpanMs > 0
      ? options.minTimeSpanMs
      : 60_000;
  const draggedIndex = options?.draggedIndex;

  // Keep right edge synchronized and strictly to the right of entry so box never collapses to 0px
  if (draggedIndex === 3) {
    // Width handle on right edge of Entry line: resize right edge ONLY without shifting prices
    const rightTime = Math.max(entry.time + minTimeSpanMs, stop.time, target.time);
    stop.time = rightTime;
    target.time = rightTime;
  } else if (draggedIndex === 1) {
    const rightTime = Math.max(entry.time + minTimeSpanMs, stop.time);
    stop.time = rightTime;
    target.time = rightTime;
  } else if (draggedIndex === 2) {
    const rightTime = Math.max(entry.time + minTimeSpanMs, target.time);
    stop.time = rightTime;
    target.time = rightTime;
  } else if (draggedIndex === 0) {
    const rightTime = Math.max(stop.time, target.time);
    if (entry.time > rightTime - minTimeSpanMs) {
      entry.time = rightTime - minTimeSpanMs;
    }
    stop.time = rightTime;
    target.time = rightTime;
  } else {
    const rightTime = Math.max(entry.time + minTimeSpanMs, stop.time, target.time);
    stop.time = rightTime;
    target.time = rightTime;
  }

  if (direction === 'long') {
    // Strictly enforce: target.price >= entry.price + minGap AND stop.price <= entry.price - minGap
    if (draggedIndex === 0) {
      // Entry dragged: keep entry strictly between stop + minGap and target - minGap
      const minEntry = stop.price + minGap;
      const maxEntry = target.price - minGap;
      if (minEntry <= maxEntry) {
        entry.price = Math.max(minEntry, Math.min(maxEntry, entry.price));
      } else {
        target.price = Math.max(target.price, entry.price + minGap);
        stop.price = Math.min(stop.price, entry.price - minGap);
      }
    } else if (draggedIndex === 1) {
      // Stop dragged: cannot cross above entry - minGap
      stop.price = Math.min(stop.price, entry.price - minGap);
      target.price = Math.max(target.price, entry.price + minGap);
    } else if (draggedIndex === 2) {
      // Target dragged: cannot cross below entry + minGap
      target.price = Math.max(target.price, entry.price + minGap);
      stop.price = Math.min(stop.price, entry.price - minGap);
    } else {
      target.price = Math.max(target.price, entry.price + minGap);
      stop.price = Math.min(stop.price, entry.price - minGap);
    }
  } else {
    // Short strictly enforces: stop.price >= entry.price + minGap AND target.price <= entry.price - minGap
    if (draggedIndex === 0) {
      const minEntry = target.price + minGap;
      const maxEntry = stop.price - minGap;
      if (minEntry <= maxEntry) {
        entry.price = Math.max(minEntry, Math.min(maxEntry, entry.price));
      } else {
        stop.price = Math.max(stop.price, entry.price + minGap);
        target.price = Math.min(target.price, entry.price - minGap);
      }
    } else if (draggedIndex === 1) {
      // Stop dragged: cannot cross below entry + minGap
      stop.price = Math.max(stop.price, entry.price + minGap);
      target.price = Math.min(target.price, entry.price - minGap);
    } else if (draggedIndex === 2) {
      // Target dragged: cannot cross above entry - minGap
      target.price = Math.min(target.price, entry.price - minGap);
      stop.price = Math.max(stop.price, entry.price + minGap);
    } else {
      stop.price = Math.max(stop.price, entry.price + minGap);
      target.price = Math.min(target.price, entry.price - minGap);
    }
  }

  return [entry, stop, target];
}

/**
 * Returns crisp dark (#04060d) or white (#ffffff) foreground text color for any
 * CSS hex/rgb background color so live price labels remain legible for custom candle colors.
 */
export function getContrastTextColor(bgColor: string | null | undefined): string {
  if (!bgColor || typeof bgColor !== 'string') return '#ffffff';
  const trimmed = bgColor.trim();
  let r = 0;
  let g = 0;
  let b = 0;

  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed);
  if (hexMatch) {
    const raw = hexMatch[1];
    if (raw.length === 3) {
      r = parseInt(raw[0] + raw[0], 16);
      g = parseInt(raw[1] + raw[1], 16);
      b = parseInt(raw[2] + raw[2], 16);
    } else {
      r = parseInt(raw.slice(0, 2), 16);
      g = parseInt(raw.slice(2, 4), 16);
      b = parseInt(raw.slice(4, 6), 16);
    }
  } else {
    const rgbMatch = /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(trimmed);
    if (!rgbMatch) return '#ffffff';
    r = Number(rgbMatch[1]);
    g = Number(rgbMatch[2]);
    b = Number(rgbMatch[3]);
  }

  // Perceived brightness (YIQ / WCAG luma approximation)
  const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luma >= 0.56 ? '#04060d' : '#ffffff';
}

export type VelaToolbarMode = 'measure' | 'eraser' | null;

export interface VelaDrawingUiState {
  activeTool: DrawingTypeKey | null;
  activeMode: VelaToolbarMode;
  snapMode: SnapMode;
  stayMode: boolean;
  autoLock: boolean;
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
  setAutoLock: (on: boolean) => void;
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
  fromJSON: (doc: DrawingsDocument | null, options?: { silent?: boolean }) => void;
}

export const DEFAULT_VELA_FAVORITES: DrawingTypeKey[] = [
  'trendline',
  'fibretracement',
  VELA_LONG_POSITION_TYPE,
  VELA_SHORT_POSITION_TYPE,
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
  [VELA_LONG_POSITION_TYPE]: 'Alt+P',
  [VELA_SHORT_POSITION_TYPE]: 'Alt+S',
  box: 'Alt+B',
};

export const EMPTY_VELA_DRAWING_UI_STATE: VelaDrawingUiState = {
  activeTool: null,
  activeMode: null,
  snapMode: 'weak',
  stayMode: false,
  autoLock: false,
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
const AUTO_LOCK_STORAGE_KEY = 'sentinel_vela_drawing_autolock_v1';
const LEGACY_STORAGE_KEY = 'sentinel_drawings_v1';

const LONG_POSITION_ICON =
  '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="2.5" width="12" height="7" rx="1" fill="#10b981" fill-opacity="0.28" stroke="#10b981"/><rect x="3" y="9.5" width="12" height="5.5" rx="1" fill="#787B86" fill-opacity="0.22" stroke="#94a3b8"/><line x1="2" y1="9.5" x2="16" y2="9.5" stroke="#e2e8f0" stroke-width="1.5"/><path d="M9 7.5V4.5M7.2 6.1L9 4.3L10.8 6.1" stroke="#10b981" stroke-width="1.3"/></svg>';

const SHORT_POSITION_ICON =
  '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="2.5" width="12" height="5.5" rx="1" fill="#787B86" fill-opacity="0.22" stroke="#94a3b8"/><rect x="3" y="8" width="12" height="7" rx="1" fill="#f43f5e" fill-opacity="0.28" stroke="#f43f5e"/><line x1="2" y1="8" x2="16" y2="8" stroke="#e2e8f0" stroke-width="1.5"/><path d="M9 10V13M7.2 11.4L9 13.2L10.8 11.4" stroke="#f43f5e" stroke-width="1.3"/></svg>';

let iconsRegistered = false;
let positionToolsRegistered = false;

interface VelaPositionInstanceLike {
  type: string;
  paneId: string;
  anchors: PositionAnchorPoint[];
  _sentinelDirection?: PositionDirection;
  _ghostResolved?: PositionAnchorPoint[] | null;
  placementMode?(): string;
  resolved?(): PositionAnchorPoint[] | null;
  layout?(proj: unknown): { x1: number; x2: number; ey: number; sy: number; ty: number } | null;
  constrainHandleDrag?(index: number): void;
  dragHandle?(index: number, pt: PositionAnchorPoint): void;
  applySettings?(patch: Record<string, unknown>): void;
  hitHandle?(px: number, py: number, proj: unknown, tol: number): number;
  handlePoints?(proj: unknown): Array<[number, number]>;
  onPlaced?(proj: unknown): void;
}

function resolveInstanceDirection(inst: VelaPositionInstanceLike): PositionDirection {
  if (inst.type === VELA_LONG_POSITION_TYPE) return 'long';
  if (inst.type === VELA_SHORT_POSITION_TYPE) return 'short';
  if (inst._sentinelDirection === 'long' || inst._sentinelDirection === 'short') {
    return inst._sentinelDirection;
  }
  const entry = inst.anchors?.[0]?.price;
  const target = inst.anchors?.[2]?.price;
  const stop = inst.anchors?.[1]?.price;
  const inferred: PositionDirection =
    Number.isFinite(entry) && Number.isFinite(target)
      ? target >= entry
        ? 'long'
        : 'short'
      : Number.isFinite(entry) && Number.isFinite(stop)
        ? stop <= entry
          ? 'long'
          : 'short'
        : 'long';
  inst._sentinelDirection = inferred;
  return inferred;
}

function isCoarseTouchViewport(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.innerWidth < 1024 ||
    (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches)
  );
}

function buildOneTapPositionAnchors(
  entry: PositionAnchorPoint,
  direction: PositionDirection,
  paneId: string,
  proj: unknown,
  rr = 2.1
): PositionAnchorPoint[] {
  const p = proj as {
    xOf?: (time: number) => number;
    yOf?: (price: number, pane?: string) => number | null;
    pxToPoint?: (x: number, y: number, pane?: string) => { time: number; price: number } | null;
    paneRect?: (pane?: string) => { left?: number; x?: number; top?: number; y?: number; width: number; height: number } | null;
    width?: number;
    height?: number;
  } | null;

  let riskDist = Math.max(Math.abs(entry.price) * 0.008, 1e-6);
  let timeSpanMs = 15 * 60 * 1000;

  try {
    const rect = typeof p?.paneRect === 'function' ? p.paneRect(paneId) : null;
    const paneW = rect?.width ?? p?.width ?? 640;
    const paneH = rect?.height ?? p?.height ?? 360;
    const ex = typeof p?.xOf === 'function' ? p.xOf(entry.time) : NaN;
    const ey = typeof p?.yOf === 'function' ? p.yOf(entry.price, paneId) : null;

    if (typeof p?.pxToPoint === 'function' && Number.isFinite(ex) && ey !== null && Number.isFinite(ey)) {
      const targetWidthPx = Math.max(72, Math.min(180, Math.round(paneW * (isCoarseTouchViewport() ? 0.28 : 0.16))));
      const rightPt = p.pxToPoint(ex + targetWidthPx, ey, paneId);
      if (rightPt && Number.isFinite(rightPt.time) && rightPt.time > entry.time) {
        timeSpanMs = rightPt.time - entry.time;
      }

      const riskPx = Math.max(24, Math.min(72, Math.round(paneH * 0.1)));
      const stopPt = p.pxToPoint(ex, direction === 'long' ? ey + riskPx : ey - riskPx, paneId);
      if (stopPt && Number.isFinite(stopPt.price)) {
        const computedRisk = Math.abs(entry.price - stopPt.price);
        if (computedRisk > 1e-9) {
          riskDist = computedRisk;
        }
      }
    }
  } catch {
    // Fallback to percentage defaults above
  }

  const rewardDist = riskDist * rr;
  const rightTime = Math.round(entry.time + Math.max(timeSpanMs, 60_000));
  const raw: PositionAnchorPoint[] =
    direction === 'long'
      ? [
          { time: entry.time, price: entry.price },
          { time: rightTime, price: entry.price - riskDist },
          { time: rightTime, price: entry.price + rewardDist },
        ]
      : [
          { time: entry.time, price: entry.price },
          { time: rightTime, price: entry.price + riskDist },
          { time: rightTime, price: entry.price - rewardDist },
        ];

  return clampPositionAnchors(raw, direction, {
    minPriceGap: Math.max(Math.abs(entry.price) * 0.0002, 1e-8),
    minTimeSpanMs: Math.max(Math.round(timeSpanMs * 0.12), 60_000),
  });
}

export function registerSentinelDrawingIcons(): void {
  if (iconsRegistered && positionToolsRegistered) return;
  iconsRegistered = true;
  try {
    // Configure Vela's built-in PositionTool default R:R to 1:2.1, enforce strict non-crossing SL/TP,
    // increase mobile touch handle hit-radius, and register separate Long Position & Short Position tools.
    const posMeta = getDrawingType('position');
    if (posMeta && !positionToolsRegistered) {
      positionToolsRegistered = true;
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
      type PositionCtor = (new (init: Record<string, unknown>) => VelaPositionInstanceLike) & {
        DEFAULT_RR?: number;
        prototype: VelaPositionInstanceLike & {
          __sentinelPatched?: boolean;
          hitHandle?: (px: number, py: number, proj: unknown, tol: number) => number;
        };
      };
      const PositionBase = probe?.constructor as PositionCtor | undefined;
      if (PositionBase) {
        const PositionCtorRef = PositionBase;
        if (typeof PositionCtorRef.DEFAULT_RR === 'number') {
          PositionCtorRef.DEFAULT_RR = 2.1;
        }

        if (!PositionBase.prototype.__sentinelPatched) {
          PositionBase.prototype.__sentinelPatched = true;

          // TradingView 4-handle layout for Long/Short positions:
          // [0] = Left Entry (circle), [1] = Left SL (square), [2] = Left TP (square),
          // [3] = Right Entry width touch point (square) — drags horizontally to resize width cleanly!
          PositionBase.prototype.handlePoints = function (proj: unknown): Array<[number, number]> {
            const r = typeof this.resolved === 'function' ? this.resolved() : null;
            if (!r || r.length < 3) return [];
            const p = proj as {
              xOf?: (time: number) => number;
              yOf?: (price: number, pane?: string) => number | null;
            } | null;
            if (!p || typeof p.xOf !== 'function' || typeof p.yOf !== 'function') return [];
            const pane = this.paneId || 'price';
            const ey = p.yOf(r[0].price, pane);
            const sy = p.yOf(r[1].price, pane);
            const ty = p.yOf(r[2].price, pane);
            if (ey == null || sy == null || ty == null) return [];
            const xEntry = p.xOf(r[0].time);
            const xRightRaw = p.xOf(Math.max(r[1].time, r[2].time));
            if (!Number.isFinite(xEntry) || !Number.isFinite(xRightRaw)) return [];
            const x1 = Math.min(xEntry, xRightRaw);
            const x2 = Math.max(xEntry, xRightRaw);
            return [
              [x1, ey],
              [x1, sy],
              [x1, ty],
              [x2, ey],
            ];
          };

          // Map each of the 4 TradingView handles cleanly onto the 3 serialized anchors:
          // - 0 (Left Entry): moves entry time & price
          // - 1 (Left SL): moves stop price vertically while preserving exact box width
          // - 2 (Left TP): moves target price vertically while preserving exact box width
          // - 3 (Right Entry width touch point): moves right edge time ONLY, leaving all prices untouched
          PositionBase.prototype.dragHandle = function (index: number, pt: PositionAnchorPoint) {
            if (!Array.isArray(this.anchors) || this.anchors.length < 3 || !pt) return;
            const entry = this.anchors[0];
            const stop = this.anchors[1];
            const target = this.anchors[2];
            if (!entry || !stop || !target) return;
            if (index === 0) {
              if (Number.isFinite(pt.time)) entry.time = pt.time;
              if (Number.isFinite(pt.price)) entry.price = pt.price;
            } else if (index === 1) {
              if (Number.isFinite(pt.price)) stop.price = pt.price;
            } else if (index === 2) {
              if (Number.isFinite(pt.price)) target.price = pt.price;
            } else if (index === 3) {
              if (Number.isFinite(pt.time)) {
                const nextRight = Math.max(entry.time + 60_000, pt.time);
                stop.time = nextRight;
                target.time = nextRight;
              }
            }
          };

          // Patch constrainHandleDrag on base PositionTool so even legacy 'position' drawings
          // NEVER allow SL or TP to cross Entry and NEVER flip Long <-> Short!
          PositionBase.prototype.constrainHandleDrag = function (index: number) {
            if (!Array.isArray(this.anchors) || this.anchors.length < 3) return;
            const dir = resolveInstanceDirection(this);
            const clamped = clampPositionAnchors(this.anchors, dir, { draggedIndex: index });
            this.anchors[0] = clamped[0];
            this.anchors[1] = clamped[1];
            this.anchors[2] = clamped[2];
          };

          // Patch applySettings so manual price edits in Settings modal also respect direction lock
          const origApplySettings = PositionBase.prototype.applySettings;
          if (typeof origApplySettings === 'function') {
            PositionBase.prototype.applySettings = function (patch: Record<string, unknown>) {
              const dir = resolveInstanceDirection(this);
              origApplySettings.call(this, patch);
              if (Array.isArray(this.anchors) && this.anchors.length >= 3) {
                const clamped = clampPositionAnchors(this.anchors, dir);
                this.anchors[0] = clamped[0];
                this.anchors[1] = clamped[1];
                this.anchors[2] = clamped[2];
              }
            };
          }

          // Closest-handle hit testing with generous touch hit-radius on mobile/coarse pointers
          // so narrow boxes cleanly distinguish Left Entry (0) vs Right Entry width handle (3).
          PositionBase.prototype.hitHandle = function (px: number, py: number, proj: unknown, tol: number) {
            const pts = typeof this.handlePoints === 'function' ? this.handlePoints(proj) : [];
            if (!Array.isArray(pts) || pts.length === 0) return -1;
            const effectiveTol = isCoarseTouchViewport() ? Math.max(tol + 14, 24) : Math.max(tol + 5, 11);
            let bestIdx = -1;
            let bestDist = effectiveTol;
            for (let i = 0; i < pts.length; i += 1) {
              const dist = Math.hypot(px - pts[i][0], py - pts[i][1]);
              if (dist <= bestDist) {
                bestDist = dist;
                bestIdx = i;
              }
            }
            return bestIdx;
          };
        }

        // Separate Long Position tool (tap or press-drag with live crosshair, strictly locked Long: TP > Entry > SL)
        if (!getDrawingType(VELA_LONG_POSITION_TYPE)) {
          class LongPositionTool extends PositionBase {
            constructor(init: Record<string, unknown>) {
              super({ ...init, type: VELA_LONG_POSITION_TYPE });
              this.type = VELA_LONG_POSITION_TYPE;
              this._sentinelDirection = 'long';
              if (Array.isArray(this.anchors) && this.anchors.length >= 3) {
                const clamped = clampPositionAnchors(this.anchors, 'long');
                this.anchors[0] = clamped[0];
                this.anchors[1] = clamped[1];
                this.anchors[2] = clamped[2];
              }
            }
            placementMode() {
              return 'drag';
            }
            anchorSchema() {
              return { min: 1, max: 1, slots: [{ role: 'entry', free: 'both' }] };
            }
            resolved() {
              if (Array.isArray(this.anchors) && this.anchors.length >= 3) {
                return [this.anchors[0], this.anchors[1], this.anchors[2]];
              }
              if (Array.isArray(this._ghostResolved) && this._ghostResolved.length >= 3) {
                return this._ghostResolved;
              }
              const entry =
                Array.isArray(this.anchors) && this.anchors.length > 0
                  ? this.anchors[this.anchors.length - 1]
                  : null;
              if (!entry) return null;
              const rr = typeof PositionCtorRef.DEFAULT_RR === 'number' ? PositionCtorRef.DEFAULT_RR : 2.1;
              return buildOneTapPositionAnchors(entry, 'long', this.paneId || 'price', null, rr);
            }
            layout(proj: unknown) {
              if (Array.isArray(this.anchors) && this.anchors.length >= 3) {
                return typeof super.layout === 'function' ? super.layout(proj) : null;
              }
              const entry =
                Array.isArray(this.anchors) && this.anchors.length > 0
                  ? this.anchors[this.anchors.length - 1]
                  : null;
              if (!entry) return null;
              const rr = typeof PositionCtorRef.DEFAULT_RR === 'number' ? PositionCtorRef.DEFAULT_RR : 2.1;
              const preview = buildOneTapPositionAnchors(entry, 'long', this.paneId || 'price', proj, rr);
              this._ghostResolved = preview;
              const p = proj as {
                xOf?: (time: number) => number;
                yOf?: (price: number, pane?: string) => number | null;
              } | null;
              if (typeof p?.xOf !== 'function' || typeof p?.yOf !== 'function') return null;
              const pane = this.paneId || 'price';
              const x1 = p.xOf(preview[0].time);
              const x2 = p.xOf(preview[1].time);
              const ey = p.yOf(preview[0].price, pane);
              const sy = p.yOf(preview[1].price, pane);
              const ty = p.yOf(preview[2].price, pane);
              if (!Number.isFinite(x1) || !Number.isFinite(x2) || ey == null || sy == null || ty == null) {
                return null;
              }
              return { x1: Math.min(x1, x2), x2: Math.max(x1, x2), ey, sy, ty };
            }
            onPlaced(proj: unknown) {
              if (!Array.isArray(this.anchors) || this.anchors.length === 0) return;
              this._ghostResolved = null;
              if (this.anchors.length < 3) {
                const entry = this.anchors[this.anchors.length - 1];
                const rr = typeof PositionCtorRef.DEFAULT_RR === 'number' ? PositionCtorRef.DEFAULT_RR : 2.1;
                this.anchors = buildOneTapPositionAnchors(
                  entry,
                  'long',
                  this.paneId || 'price',
                  proj,
                  rr
                );
              } else {
                this.anchors = clampPositionAnchors(this.anchors, 'long');
              }
            }
          }

          registerDrawingType({
            type: VELA_LONG_POSITION_TYPE,
            group: 'measurements',
            label: 'Long Position',
            icon: LONG_POSITION_ICON,
            defaultStyle: posMeta.defaultStyle,
            placementHint: 'Tap or drag crosshair to place Long Position (TP above Entry, SL below)',
            create: (init) => new LongPositionTool(init as unknown as Record<string, unknown>) as never,
          });
        }

        // Separate Short Position tool (tap or press-drag with live crosshair, strictly locked Short: SL > Entry > TP)
        if (!getDrawingType(VELA_SHORT_POSITION_TYPE)) {
          class ShortPositionTool extends PositionBase {
            constructor(init: Record<string, unknown>) {
              super({ ...init, type: VELA_SHORT_POSITION_TYPE });
              this.type = VELA_SHORT_POSITION_TYPE;
              this._sentinelDirection = 'short';
              if (Array.isArray(this.anchors) && this.anchors.length >= 3) {
                const clamped = clampPositionAnchors(this.anchors, 'short');
                this.anchors[0] = clamped[0];
                this.anchors[1] = clamped[1];
                this.anchors[2] = clamped[2];
              }
            }
            placementMode() {
              return 'drag';
            }
            anchorSchema() {
              return { min: 1, max: 1, slots: [{ role: 'entry', free: 'both' }] };
            }
            resolved() {
              if (Array.isArray(this.anchors) && this.anchors.length >= 3) {
                return [this.anchors[0], this.anchors[1], this.anchors[2]];
              }
              if (Array.isArray(this._ghostResolved) && this._ghostResolved.length >= 3) {
                return this._ghostResolved;
              }
              const entry =
                Array.isArray(this.anchors) && this.anchors.length > 0
                  ? this.anchors[this.anchors.length - 1]
                  : null;
              if (!entry) return null;
              const rr = typeof PositionCtorRef.DEFAULT_RR === 'number' ? PositionCtorRef.DEFAULT_RR : 2.1;
              return buildOneTapPositionAnchors(entry, 'short', this.paneId || 'price', null, rr);
            }
            layout(proj: unknown) {
              if (Array.isArray(this.anchors) && this.anchors.length >= 3) {
                return typeof super.layout === 'function' ? super.layout(proj) : null;
              }
              const entry =
                Array.isArray(this.anchors) && this.anchors.length > 0
                  ? this.anchors[this.anchors.length - 1]
                  : null;
              if (!entry) return null;
              const rr = typeof PositionCtorRef.DEFAULT_RR === 'number' ? PositionCtorRef.DEFAULT_RR : 2.1;
              const preview = buildOneTapPositionAnchors(entry, 'short', this.paneId || 'price', proj, rr);
              this._ghostResolved = preview;
              const p = proj as {
                xOf?: (time: number) => number;
                yOf?: (price: number, pane?: string) => number | null;
              } | null;
              if (typeof p?.xOf !== 'function' || typeof p?.yOf !== 'function') return null;
              const pane = this.paneId || 'price';
              const x1 = p.xOf(preview[0].time);
              const x2 = p.xOf(preview[1].time);
              const ey = p.yOf(preview[0].price, pane);
              const sy = p.yOf(preview[1].price, pane);
              const ty = p.yOf(preview[2].price, pane);
              if (!Number.isFinite(x1) || !Number.isFinite(x2) || ey == null || sy == null || ty == null) {
                return null;
              }
              return { x1: Math.min(x1, x2), x2: Math.max(x1, x2), ey, sy, ty };
            }
            onPlaced(proj: unknown) {
              if (!Array.isArray(this.anchors) || this.anchors.length === 0) return;
              this._ghostResolved = null;
              if (this.anchors.length < 3) {
                const entry = this.anchors[this.anchors.length - 1];
                const rr = typeof PositionCtorRef.DEFAULT_RR === 'number' ? PositionCtorRef.DEFAULT_RR : 2.1;
                this.anchors = buildOneTapPositionAnchors(
                  entry,
                  'short',
                  this.paneId || 'price',
                  proj,
                  rr
                );
              } else {
                this.anchors = clampPositionAnchors(this.anchors, 'short');
              }
            }
          }

          registerDrawingType({
            type: VELA_SHORT_POSITION_TYPE,
            group: 'measurements',
            label: 'Short Position',
            icon: SHORT_POSITION_ICON,
            defaultStyle: posMeta.defaultStyle,
            placementHint: 'Tap or drag crosshair to place Short Position (SL above Entry, TP below)',
            create: (init) => new ShortPositionTool(init as unknown as Record<string, unknown>) as never,
          });
        }
      }
    }

    // Universally widen hitTest & hitHandle touch targets on ALL Vela drawing types
    // (Fib Retracement, Trendline, Ray, Channel, Box, Text, etc.) so tapping thin 1px
    // lines on mobile reliably selects them and opens floating settings (.vela-dpop).
    const allTypes = new Set<string>([
      'text',
      'callout',
      'position',
      VELA_LONG_POSITION_TYPE,
      VELA_SHORT_POSITION_TYPE,
    ]);
    try {
      for (const g of defaultToolbar().groups) {
        for (const t of g.tools) {
          allTypes.add(t.type);
        }
      }
    } catch {
      // ignore if toolbar enumerator unavailable
    }

    for (const typeKey of allTypes) {
      try {
        const meta = getDrawingType(typeKey as DrawingTypeKey);
        if (!meta) continue;
        const probe = meta.create({
          id: `__sentinel_hit_probe_${typeKey}`,
          type: typeKey as DrawingTypeKey,
          paneId: 'price',
          anchors: [],
          style: meta.defaultStyle,
          zIndex: 0,
          visible: true,
          locked: false,
        });
        let proto = probe ? (Object.getPrototypeOf(probe) as Record<string, unknown> | null) : null;
        while (proto && proto !== Object.prototype) {
          if (!proto.__sentinelHitPatched) {
            proto.__sentinelHitPatched = true;
            if (typeof proto.hitTest === 'function') {
              const origHitTest = proto.hitTest as (
                px: number,
                py: number,
                proj: unknown,
                tol: number
              ) => boolean;
              proto.hitTest = function (px: number, py: number, proj: unknown, tol: number) {
                const effectiveTol = isCoarseTouchViewport() ? Math.max(tol, 20) : tol;
                return origHitTest.call(this, px, py, proj, effectiveTol);
              };
            }
            if (typeof proto.hitHandle === 'function' && !proto.__sentinelPatched) {
              const origHitHandleAny = proto.hitHandle as (
                px: number,
                py: number,
                proj: unknown,
                tol: number
              ) => number;
              proto.hitHandle = function (px: number, py: number, proj: unknown, tol: number) {
                const effectiveTol = isCoarseTouchViewport() ? Math.max(tol, 24) : tol;
                return origHitHandleAny.call(this, px, py, proj, effectiveTol);
              };
            }
          }
          proto = Object.getPrototypeOf(proto) as Record<string, unknown> | null;
        }
      } catch {
        // Safe fallback per drawing type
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
    // Lock / Unlock / Trash icons for mobile drawing settings modal footer actions
    registerIcon(
      'sentinel.lock',
      svg16(
        '<rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>'
      )
    );
    registerIcon(
      'sentinel.unlock',
      svg16(
        '<rect x="3.5" y="7" width="9" height="6.5" rx="1.2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 4.6-1.3"/>'
      )
    );
    registerIcon(
      'sentinel.trash',
      svg16(
        '<path d="M3 4.5h10"/><path d="M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5"/><path d="M4.5 4.5l.7 8.5a1 1 0 0 0 1 .9h3.6a1 1 0 0 0 1-.9l.7-8.5"/>'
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

/**
 * Builds Vela's toolbar option replacing the single combined 'position' tool with
 * separate 'longposition' and 'shortposition' tools (while keeping legacy 'position'
 * registered so existing saved drawings load & edit cleanly).
 */
export function buildSentinelVelaToolbarOption(): {
  toolbar: boolean;
  groups: Array<{ id: string; label: string; tools: DrawingTypeKey[] }>;
} {
  registerSentinelDrawingIcons();
  const def = defaultToolbar();
  return {
    toolbar: true,
    groups: def.groups.map((g) => {
      const nextTools: DrawingTypeKey[] = [];
      for (const t of g.tools) {
        if (t.type === 'position') {
          nextTools.push(VELA_LONG_POSITION_TYPE, VELA_SHORT_POSITION_TYPE);
        } else {
          nextTools.push(t.type);
        }
      }
      return {
        id: g.id,
        label: resolveVelaMessage(g.label),
        tools: nextTools,
      };
    }),
  };
}

let cachedGroups: VelaToolbarGroupSummary[] | null = null;

export function getVelaToolbarGroups(): VelaToolbarGroupSummary[] {
  registerSentinelDrawingIcons();
  if (cachedGroups) return cachedGroups;
  const def = defaultToolbar();
  cachedGroups = def.groups.map((g) => {
    const tools: Array<{ type: DrawingTypeKey; label: string; icon: string }> = [];
    for (const t of g.tools) {
      if (t.type === 'position') {
        const longMeta = getDrawingType(VELA_LONG_POSITION_TYPE);
        const shortMeta = getDrawingType(VELA_SHORT_POSITION_TYPE);
        if (longMeta) {
          tools.push({
            type: VELA_LONG_POSITION_TYPE,
            label: resolveVelaMessage(longMeta.label) || 'Long Position',
            icon: longMeta.icon,
          });
        }
        if (shortMeta) {
          tools.push({
            type: VELA_SHORT_POSITION_TYPE,
            label: resolveVelaMessage(shortMeta.label) || 'Short Position',
            icon: shortMeta.icon,
          });
        }
      } else {
        tools.push({
          type: t.type,
          label: resolveVelaMessage(t.label),
          icon: t.icon,
        });
      }
    }
    return {
      id: g.id,
      label: resolveVelaMessage(g.label),
      tools,
    };
  });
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
          const isLong = item.toolType === 'long_rr';
          type = isLong ? VELA_LONG_POSITION_TYPE : VELA_SHORT_POSITION_TYPE;
          const entry = anchors[0];
          const target = anchors[1];
          const stopPrice =
            anchors[2]?.price ??
            (isLong
              ? entry.price - Math.abs(target.price - entry.price) * 0.5
              : entry.price + Math.abs(entry.price - target.price) * 0.5);
          // Vela PositionTool anchor order: [0] = entry, [1] = stop, [2] = target
          anchors = clampPositionAnchors(
            [entry, { time: target.time, price: stopPrice }, target],
            isLong ? 'long' : 'short'
          );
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

export interface SyncDrawingsDocument extends DrawingsDocument {
  updatedAtMs?: number;
  deletedAtMs?: number;
}

export interface VelaDrawingSymbolMeta {
  updatedAtMs: number;
  deletedAtMs?: number;
}

export interface DrawingPersistGuardInput {
  suppressPersist: boolean;
  transitionInFlight: boolean;
  activeChartSymbol: string;
  propSymbol: string;
}

/**
 * Pure guard preventing premature or out-of-order writes (e.g. during async chart
 * market switches or inline editor blur) from overwriting the incoming ticker's drawings.
 */
export function canPersistDrawingsForSymbol(input: DrawingPersistGuardInput): boolean {
  if (input.suppressPersist || input.transitionInFlight) return false;
  const active = input.activeChartSymbol.trim().toUpperCase();
  const prop = input.propSymbol.trim().toUpperCase();
  return Boolean(active) && active === prop;
}

export function normalizeDrawingSymbolKey(symbol: string): string {
  return typeof symbol === 'string' ? symbol.trim().toUpperCase() : '';
}

export function toPureVelaDrawingsDoc(doc: DrawingsDocument | null | undefined): DrawingsDocument {
  return {
    version: typeof doc?.version === 'number' && Number.isFinite(doc.version) ? doc.version : 1,
    drawings: Array.isArray(doc?.drawings) ? doc.drawings : [],
  };
}

export function loadVelaDrawingsDoc(symbol: string): DrawingsDocument | null {
  const cleanSymbol = normalizeDrawingSymbolKey(symbol);
  if (!cleanSymbol || typeof window === 'undefined') return null;
  try {
    const raw =
      window.localStorage.getItem(`${DOC_STORAGE_PREFIX}${cleanSymbol}`) ??
      (symbol !== cleanSymbol ? window.localStorage.getItem(`${DOC_STORAGE_PREFIX}${symbol}`) : null);
    if (raw) {
      const parsed = JSON.parse(raw) as DrawingsDocument;
      if (parsed && Array.isArray(parsed.drawings)) {
        const cleanDoc = toPureVelaDrawingsDoc(parsed);
        if (symbol !== cleanSymbol) {
          window.localStorage.setItem(`${DOC_STORAGE_PREFIX}${cleanSymbol}`, JSON.stringify(cleanDoc));
        }
        return cleanDoc;
      }
    }
    // One-time seamless migration from legacy lightweight-charts drawings
    const legacyRaw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const legacyAll = JSON.parse(legacyRaw) as ChartDrawing[];
      if (Array.isArray(legacyAll)) {
        const forSymbol = legacyAll.filter(
          (d) => d && normalizeDrawingSymbolKey(d.symbol) === cleanSymbol
        );
        const migrated = migrateLegacyChartDrawingsToVelaDoc(forSymbol);
        if (migrated) {
          window.localStorage.setItem(`${DOC_STORAGE_PREFIX}${cleanSymbol}`, JSON.stringify(migrated));
          return migrated;
        }
      }
    }
  } catch {
    // Ignore malformed storage
  }
  return null;
}

export const VELA_DRAWINGS_UPDATED_AT_KEY = 'sentinel_vela_drawings_updated_ms_v1';
export const VELA_DRAWINGS_META_KEY = 'sentinel_vela_drawings_meta_v1';
export const VELA_DRAWINGS_DIRTY_KEY = 'sentinel_vela_drawings_dirty_v1';
export const VELA_DRAWINGS_DOC_UPDATED_EVENT = 'sentinel:vela-drawings-doc-updated';

export function loadVelaDrawingsUpdatedAtMs(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const raw = window.localStorage.getItem(VELA_DRAWINGS_UPDATED_AT_KEY);
    if (!raw) return 0;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
  } catch {
    return 0;
  }
}

export function saveVelaDrawingsUpdatedAtMs(tsMs: number): void {
  if (typeof window === 'undefined') return;
  try {
    const safe = Number.isFinite(tsMs) && tsMs > 0 ? Math.round(tsMs) : 0;
    if (safe > 0) {
      window.localStorage.setItem(VELA_DRAWINGS_UPDATED_AT_KEY, String(safe));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadVelaDrawingsMeta(): Record<string, VelaDrawingSymbolMeta> {
  const out: Record<string, VelaDrawingSymbolMeta> = {};
  if (typeof window === 'undefined') return out;
  try {
    const raw = window.localStorage.getItem(VELA_DRAWINGS_META_KEY);
    if (!raw) return out;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
    for (const [rawSym, val] of Object.entries(parsed as Record<string, unknown>)) {
      const sym = normalizeDrawingSymbolKey(rawSym);
      if (!sym || !val || typeof val !== 'object' || Array.isArray(val)) continue;
      const rec = val as { updatedAtMs?: unknown; deletedAtMs?: unknown };
      const updatedAtMs =
        typeof rec.updatedAtMs === 'number' && Number.isFinite(rec.updatedAtMs) && rec.updatedAtMs > 0
          ? Math.round(rec.updatedAtMs)
          : 0;
      const deletedAtMs =
        typeof rec.deletedAtMs === 'number' && Number.isFinite(rec.deletedAtMs) && rec.deletedAtMs > 0
          ? Math.round(rec.deletedAtMs)
          : undefined;
      if (updatedAtMs > 0 || deletedAtMs) {
        out[sym] = {
          updatedAtMs: updatedAtMs || (deletedAtMs ?? 0),
          ...(deletedAtMs ? { deletedAtMs } : {}),
        };
      }
    }
  } catch {
    // Ignore malformed metadata
  }
  return out;
}

export function saveVelaDrawingsMeta(meta: Record<string, VelaDrawingSymbolMeta>): void {
  if (typeof window === 'undefined') return;
  try {
    const cleaned: Record<string, VelaDrawingSymbolMeta> = {};
    for (const [rawSym, val] of Object.entries(meta)) {
      const sym = normalizeDrawingSymbolKey(rawSym);
      if (!sym || !val) continue;
      const updatedAtMs =
        typeof val.updatedAtMs === 'number' && Number.isFinite(val.updatedAtMs) && val.updatedAtMs > 0
          ? Math.round(val.updatedAtMs)
          : 0;
      const deletedAtMs =
        typeof val.deletedAtMs === 'number' && Number.isFinite(val.deletedAtMs) && val.deletedAtMs > 0
          ? Math.round(val.deletedAtMs)
          : undefined;
      if (updatedAtMs > 0 || deletedAtMs) {
        cleaned[sym] = {
          updatedAtMs: updatedAtMs || (deletedAtMs ?? 0),
          ...(deletedAtMs ? { deletedAtMs } : {}),
        };
      }
    }
    window.localStorage.setItem(VELA_DRAWINGS_META_KEY, JSON.stringify(cleaned));
  } catch {
    // Ignore storage quota errors
  }
}

function updateVelaDrawingSymbolMeta(
  symbol: string,
  metaPatch: { updatedAtMs: number; deletedAtMs?: number }
): void {
  const sym = normalizeDrawingSymbolKey(symbol);
  if (!sym) return;
  const meta = loadVelaDrawingsMeta();
  meta[sym] = {
    updatedAtMs: metaPatch.updatedAtMs,
    ...(metaPatch.deletedAtMs ? { deletedAtMs: metaPatch.deletedAtMs } : {}),
  };
  saveVelaDrawingsMeta(meta);
}

export function loadDirtyVelaDrawingSymbols(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(VELA_DRAWINGS_DIRTY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      const sym = normalizeDrawingSymbolKey(typeof item === 'string' ? item : '');
      if (sym && !seen.has(sym)) {
        seen.add(sym);
        out.push(sym);
      }
    }
    return out;
  } catch {
    return [];
  }
}

export function markVelaDrawingSymbolDirty(symbol: string): void {
  const sym = normalizeDrawingSymbolKey(symbol);
  if (!sym || typeof window === 'undefined') return;
  try {
    const current = loadDirtyVelaDrawingSymbols();
    if (!current.includes(sym)) {
      current.push(sym);
      window.localStorage.setItem(VELA_DRAWINGS_DIRTY_KEY, JSON.stringify(current));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function clearDirtyVelaDrawingSymbols(symbols?: readonly string[]): void {
  if (typeof window === 'undefined') return;
  try {
    if (!symbols) {
      window.localStorage.removeItem(VELA_DRAWINGS_DIRTY_KEY);
      return;
    }
    const removeSet = new Set(symbols.map((s) => normalizeDrawingSymbolKey(s)).filter(Boolean));
    if (removeSet.size === 0) return;
    const next = loadDirtyVelaDrawingSymbols().filter((s) => !removeSet.has(s));
    if (next.length === 0) {
      window.localStorage.removeItem(VELA_DRAWINGS_DIRTY_KEY);
    } else {
      window.localStorage.setItem(VELA_DRAWINGS_DIRTY_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota errors
  }
}

type VelaDrawingsSavedListener = (symbol: string, doc: DrawingsDocument) => void;
const velaDrawingsSavedListeners = new Set<VelaDrawingsSavedListener>();

export function onVelaDrawingsSaved(listener: VelaDrawingsSavedListener): () => void {
  velaDrawingsSavedListeners.add(listener);
  return () => {
    velaDrawingsSavedListeners.delete(listener);
  };
}

export function loadAllVelaDrawingsDocs(): Record<string, DrawingsDocument> {
  const out: Record<string, DrawingsDocument> = {};
  if (typeof window === 'undefined') return out;
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(DOC_STORAGE_PREFIX)) continue;
      const symbol = normalizeDrawingSymbolKey(key.slice(DOC_STORAGE_PREFIX.length));
      if (!symbol) continue;
      const raw = window.localStorage.getItem(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as DrawingsDocument;
        if (parsed && Array.isArray(parsed.drawings) && parsed.drawings.length > 0) {
          out[symbol] = toPureVelaDrawingsDoc(parsed);
        }
      } catch {
        // Ignore malformed per-symbol doc
      }
    }
  } catch {
    // Ignore storage enumeration errors
  }
  return out;
}

export function loadVelaDrawingsSyncMap(): Record<string, SyncDrawingsDocument> {
  const out: Record<string, SyncDrawingsDocument> = {};
  if (typeof window === 'undefined') return out;
  const activeDocs = loadAllVelaDrawingsDocs();
  const meta = loadVelaDrawingsMeta();

  for (const [sym, doc] of Object.entries(activeDocs)) {
    const m = meta[sym];
    out[sym] = {
      ...doc,
      ...(m?.updatedAtMs ? { updatedAtMs: m.updatedAtMs } : {}),
    };
  }

  for (const [sym, m] of Object.entries(meta)) {
    if (out[sym] || !m?.deletedAtMs) continue;
    out[sym] = {
      version: 1,
      drawings: [],
      updatedAtMs: m.updatedAtMs || m.deletedAtMs,
      deletedAtMs: m.deletedAtMs,
    };
  }
  return out;
}

export function saveVelaDrawingsDoc(
  symbol: string,
  doc: DrawingsDocument,
  options?: {
    silent?: boolean;
    source?: string;
    updatedAtMs?: number;
    deletedAtMs?: number;
  }
): void {
  const cleanSymbol = normalizeDrawingSymbolKey(symbol);
  if (!cleanSymbol || typeof window === 'undefined') return;
  const cleanDoc = toPureVelaDrawingsDoc(doc);
  const existingMeta = loadVelaDrawingsMeta()[cleanSymbol];
  const existingGlobalTs = loadVelaDrawingsUpdatedAtMs();
  const baseNow =
    typeof options?.updatedAtMs === 'number' &&
    Number.isFinite(options.updatedAtMs) &&
    options.updatedAtMs > 0
      ? Math.round(options.updatedAtMs)
      : Date.now();
  const now = !options?.silent && !(typeof options?.updatedAtMs === 'number' && Number.isFinite(options.updatedAtMs) && options.updatedAtMs > 0)
    ? Math.max(
        baseNow,
        (existingMeta?.updatedAtMs ?? 0) + 1,
        (existingMeta?.deletedAtMs ?? 0) + 1,
        existingGlobalTs + 1
      )
    : baseNow;
  const isEmpty = cleanDoc.drawings.length === 0;
  let hadExistingDrawings = false;
  try {
    const existingRaw = window.localStorage.getItem(`${DOC_STORAGE_PREFIX}${cleanSymbol}`);
    if (existingRaw) {
      const existingParsed = JSON.parse(existingRaw) as DrawingsDocument;
      hadExistingDrawings =
        Boolean(existingParsed && Array.isArray(existingParsed.drawings) && existingParsed.drawings.length > 0);
    }
  } catch {
    hadExistingDrawings = false;
  }

  const hasExplicitDeletedAt =
    typeof options?.deletedAtMs === 'number' &&
    Number.isFinite(options.deletedAtMs) &&
    options.deletedAtMs > 0;
  const shouldEmitImplicitTombstone = isEmpty && !options?.silent && hadExistingDrawings;
  const deletedAtMs = isEmpty
    ? hasExplicitDeletedAt
      ? Math.round(options!.deletedAtMs!)
      : shouldEmitImplicitTombstone
        ? now
        : undefined
    : undefined;

  // Never turn an already-empty symbol into a cross-device deletion tombstone or dirty sync push
  if (isEmpty && !options?.silent && !hasExplicitDeletedAt && !hadExistingDrawings) {
    return;
  }

  try {
    window.localStorage.setItem(`${DOC_STORAGE_PREFIX}${cleanSymbol}`, JSON.stringify(cleanDoc));
    if (!options?.silent) {
      saveVelaDrawingsUpdatedAtMs(Math.max(existingGlobalTs, now));
      updateVelaDrawingSymbolMeta(cleanSymbol, {
        updatedAtMs: now,
        ...(deletedAtMs ? { deletedAtMs } : {}),
      });
      markVelaDrawingSymbolDirty(cleanSymbol);
    } else if (options?.updatedAtMs || options?.deletedAtMs) {
      updateVelaDrawingSymbolMeta(cleanSymbol, {
        updatedAtMs: now,
        ...(deletedAtMs ? { deletedAtMs } : {}),
      });
    }
  } catch {
    // Ignore storage quota errors
  }
  try {
    window.dispatchEvent(
      new CustomEvent(VELA_DRAWINGS_DOC_UPDATED_EVENT, {
        detail: {
          symbol: cleanSymbol,
          doc: cleanDoc,
          source: options?.source ?? (options?.silent ? 'cloud-sync' : 'local'),
        },
      })
    );
  } catch {
    // Ignore custom event dispatch failures
  }
  if (!options?.silent) {
    for (const listener of velaDrawingsSavedListeners) {
      try {
        listener(cleanSymbol, cleanDoc);
      } catch {
        // Never disrupt chart drawing persistence
      }
    }
  }
}

export function clearVelaDrawingsDoc(
  symbol: string,
  options?: {
    silent?: boolean;
    source?: string;
    updatedAtMs?: number;
    deletedAtMs?: number;
  }
): void {
  const cleanSymbol = normalizeDrawingSymbolKey(symbol);
  const existingMeta = cleanSymbol ? loadVelaDrawingsMeta()[cleanSymbol] : undefined;
  const existingGlobalTs = loadVelaDrawingsUpdatedAtMs();
  const deletedAtMs =
    typeof options?.deletedAtMs === 'number' &&
    Number.isFinite(options.deletedAtMs) &&
    options.deletedAtMs > 0
      ? Math.round(options.deletedAtMs)
      : !options?.silent
        ? Math.max(
            Date.now(),
            (existingMeta?.updatedAtMs ?? 0) + 1,
            (existingMeta?.deletedAtMs ?? 0) + 1,
            existingGlobalTs + 1
          )
        : undefined;
  saveVelaDrawingsDoc(
    symbol,
    { version: 1, drawings: [] } as unknown as DrawingsDocument,
    {
      ...options,
      ...(deletedAtMs ? { updatedAtMs: options?.updatedAtMs ?? deletedAtMs, deletedAtMs } : {}),
    }
  );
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
 * Extracts a Vela-compatible tool template settings snapshot (`style`, `text` styling plus
 * non-empty label `value`, and tool-specific `props`) from a serialized drawing.
 */
export function extractDrawingTemplateSettings(
  drawing: SerializedDrawing
): VelaToolTemplateSettings {
  const out: VelaToolTemplateSettings = {};
  if (drawing.style && typeof drawing.style === 'object') {
    out.style = cloneJsonPlain(drawing.style as unknown as Record<string, unknown>);
  }
  if (drawing.text && typeof drawing.text === 'object') {
    const rawText = drawing.text as unknown as Record<string, unknown>;
    const { value: rawValue, ...textStyling } = rawText;
    const nextText: Record<string, unknown> = cloneJsonPlain(textStyling);
    if (typeof rawValue === 'string' && rawValue.trim().length > 0) {
      nextText.value = rawValue;
    }
    if (Object.keys(nextText).length > 0) {
      out.text = nextText;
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
 * Merges an incoming templates map (for example from Vela's internal `toolTemplates()`, which
 * strips `text.value` via `sanitizeToolDefaults`) with a stored templates map so saved drawing
 * labels (`text.value`) are preserved without resurrecting deleted templates.
 */
export function mergeVelaToolTemplatesPreservingText(
  incomingRaw: unknown,
  storedRaw: unknown
): VelaToolTemplatesMap {
  const incoming = normalizeVelaToolTemplatesMap(incomingRaw);
  const stored = normalizeVelaToolTemplatesMap(storedRaw);
  const merged: VelaToolTemplatesMap = {};

  for (const [type, entries] of Object.entries(incoming)) {
    const storedByName = new Map<string, VelaToolTemplateEntry>(
      (stored[type] ?? []).map((item) => [item.name, item])
    );
    merged[type] = entries.map((entry) => {
      const incomingText = entry.settings.text as Record<string, unknown> | undefined;
      const hasIncomingValue =
        typeof incomingText?.value === 'string' && incomingText.value.trim().length > 0;
      if (hasIncomingValue) {
        return entry;
      }
      const storedEntry = storedByName.get(entry.name);
      const storedText = storedEntry?.settings?.text as Record<string, unknown> | undefined;
      const storedValue =
        typeof storedText?.value === 'string' && storedText.value.trim().length > 0
          ? storedText.value
          : null;
      if (!storedValue) {
        return entry;
      }
      return {
        name: entry.name,
        settings: {
          ...entry.settings,
          text: {
            ...(storedText ? cloneJsonPlain(storedText) : {}),
            ...(incomingText ? cloneJsonPlain(incomingText) : {}),
            value: storedValue,
          },
        },
      };
    });
  }

  return merged;
}

/**
 * Unions two drawing templates maps (`primaryRaw` takes precedence on same-name collisions,
 * while preserving every drawing tool type from both maps and keeping saved `text.value` labels).
 * Used for both reading live templates (localStorage + Vela in-memory) and first-hydration
 * cross-device cloud merge so no tool type (e.g. Fib Retracement, Trendline, Position) is ever dropped.
 */
export function mergeDrawingTemplatesUnion(
  primaryRaw: unknown,
  secondaryRaw: unknown
): VelaToolTemplatesMap {
  const primary = normalizeVelaToolTemplatesMap(primaryRaw);
  const secondary = normalizeVelaToolTemplatesMap(secondaryRaw);
  const allTypes = new Set<string>([...Object.keys(primary), ...Object.keys(secondary)]);
  const merged: VelaToolTemplatesMap = {};

  for (const type of allTypes) {
    const primaryList = primary[type] ?? [];
    const secondaryList = secondary[type] ?? [];
    const byName = new Map<string, VelaToolTemplateEntry>();

    for (const entry of secondaryList) {
      byName.set(entry.name, entry);
    }

    for (const entry of primaryList) {
      const fallback = byName.get(entry.name);
      const primaryText = entry.settings.text as Record<string, unknown> | undefined;
      const hasPrimaryTextVal =
        typeof primaryText?.value === 'string' && primaryText.value.trim().length > 0;
      const fallbackText = fallback?.settings?.text as Record<string, unknown> | undefined;
      const fallbackTextVal =
        typeof fallbackText?.value === 'string' && fallbackText.value.trim().length > 0
          ? fallbackText.value
          : null;

      if (!hasPrimaryTextVal && fallbackTextVal) {
        byName.set(entry.name, {
          name: entry.name,
          settings: {
            ...entry.settings,
            text: {
              ...(fallbackText ? cloneJsonPlain(fallbackText) : {}),
              ...(primaryText ? cloneJsonPlain(primaryText) : {}),
              value: fallbackTextVal,
            },
          },
        });
      } else {
        byName.set(entry.name, entry);
      }
    }

    const list = Array.from(byName.values());
    if (list.length > 0) {
      merged[type] = list;
    }
  }

  return merged;
}

/**
 * Builds a complete factory-default reset patch (`style`, `text` preserving existing label, and
 * tool-specific `props` such as Fib levels/reverse or Position colors) for any Vela drawing type.
 */
export function buildDefaultDrawingResetPatch(drawing: SerializedDrawing): {
  style?: Record<string, unknown>;
  text?: Record<string, unknown>;
  props?: Record<string, unknown>;
} | null {
  const meta = getDrawingType(drawing.type as DrawingTypeKey) as
    | {
        defaultStyle?: Record<string, unknown>;
        create?: (init: Record<string, unknown>) => {
          serialize?: () => SerializedDrawing;
          style?: Record<string, unknown>;
          text?: Record<string, unknown>;
        };
      }
    | undefined;
  if (!meta) return null;

  const patch: {
    style?: Record<string, unknown>;
    text?: Record<string, unknown>;
    props?: Record<string, unknown>;
  } = {};

  if (typeof meta.create === 'function') {
    try {
      const fresh = meta.create({
        id: '__sentinel_default_reset__',
        paneId: drawing.paneId ?? 'price',
        anchors: Array.isArray(drawing.anchors)
          ? drawing.anchors.map((a) => ({ time: a.time, price: a.price }))
          : [],
        style: meta.defaultStyle ? cloneJsonPlain(meta.defaultStyle) : {},
      });
      const serialized = typeof fresh?.serialize === 'function' ? fresh.serialize() : null;
      if (serialized?.style && typeof serialized.style === 'object') {
        patch.style = cloneJsonPlain(serialized.style as unknown as Record<string, unknown>);
      }
      if (serialized?.text && typeof serialized.text === 'object') {
        const nextText = cloneJsonPlain(serialized.text as unknown as Record<string, unknown>);
        const existingVal =
          drawing.text && typeof (drawing.text as { value?: unknown }).value === 'string'
            ? (drawing.text as { value: string }).value
            : undefined;
        if (existingVal !== undefined) {
          nextText.value = existingVal;
        }
        patch.text = nextText;
      }
      if (serialized?.props && typeof serialized.props === 'object') {
        patch.props = cloneJsonPlain(serialized.props);
      }
      if (patch.style || patch.text || patch.props) {
        return patch;
      }
    } catch {
      // Fall back to defaultStyle below
    }
  }

  if (meta.defaultStyle && typeof meta.defaultStyle === 'object') {
    patch.style = cloneJsonPlain(meta.defaultStyle);
    return patch;
  }
  return null;
}

/**
 * Builds a `chart.drawings.update(id, patch)` payload from a saved template.
 * When the template carries a non-empty label (`settings.text.value`), applies that label;
 * when the template has no label text, preserves the target drawing's existing `text.value`.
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
    const incomingText = cloneJsonPlain(settings.text);
    const templateValue =
      typeof incomingText.value === 'string' && incomingText.value.trim().length > 0
        ? incomingText.value
        : null;
    const existingValue = typeof existingText.value === 'string' ? existingText.value : '';
    patch.text = {
      size: 'normal',
      hAlign: 'left',
      vAlign: 'top',
      ...existingText,
      ...incomingText,
      value: templateValue ?? existingValue,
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

export const TEMPLATE_GRID_PLUS_SVG =
  '<svg viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2.25" y="2.25" width="5.25" height="5.25" rx="1"/><rect x="10.5" y="2.25" width="5.25" height="5.25" rx="1"/><rect x="2.25" y="10.5" width="5.25" height="5.25" rx="1"/><path d="M13.125 10.5v5.25M10.5 13.125h5.25"/></svg>';

/**
 * Returns true if the given drawing instance has any customizable style, text style, or tool properties.
 */
export function drawingHasStyleSupport(
  drawing:
    | {
        type?: string;
        style?: unknown;
        text?: unknown;
        props?: unknown;
      }
    | null
    | undefined
): boolean {
  if (!drawing || typeof drawing !== 'object') return false;
  if (typeof drawing.type === 'string' && Boolean(getDrawingType(drawing.type as DrawingTypeKey))) {
    return true;
  }
  const hasStyleObj =
    Boolean(drawing.style && typeof drawing.style === 'object' && Object.keys(drawing.style as object).length > 0);
  const hasTextObj =
    Boolean(drawing.text && typeof drawing.text === 'object' && Object.keys(drawing.text as object).length > 0);
  const hasPropsObj =
    Boolean(drawing.props && typeof drawing.props === 'object' && Object.keys(drawing.props as object).length > 0);
  return hasStyleObj || hasTextObj || hasPropsObj;
}

/**
 * Resolves the common drawing type when one or more styled drawings of the same type are selected.
 * Returns null if selection is empty, mixed-type, or has no style support.
 */
export function resolveTemplateTargetType(
  drawings: readonly {
    type?: string;
    style?: unknown;
    text?: unknown;
    props?: unknown;
  }[]
): DrawingTypeKey | null {
  if (!Array.isArray(drawings) || drawings.length === 0) return null;
  const first = drawings[0];
  if (!drawingHasStyleSupport(first) || typeof first.type !== 'string' || !first.type) {
    return null;
  }
  const targetType = first.type as DrawingTypeKey;
  for (let i = 1; i < drawings.length; i += 1) {
    const item = drawings[i];
    if (!drawingHasStyleSupport(item) || item.type !== targetType) {
      return null;
    }
  }
  return targetType;
}

/**
 * Sorts saved drawing templates case-insensitively and naturally (matching TradingView's template list).
 */
export function sortDrawingTemplates(
  entries: readonly VelaToolTemplateEntry[]
): VelaToolTemplateEntry[] {
  if (!Array.isArray(entries) || entries.length === 0) return [];
  return [...entries].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  );
}

/**
 * Extracts a representative preview accent color from a saved drawing template for the template list swatch.
 */
export function extractTemplatePreviewColor(
  settings: VelaToolTemplateSettings | null | undefined
): string | null {
  if (!settings || typeof settings !== 'object') return null;
  const style = settings.style as Record<string, unknown> | undefined;
  const text = settings.text as Record<string, unknown> | undefined;
  const props = settings.props as Record<string, unknown> | undefined;
  const candidates = [
    style?.lineColor,
    style?.fillColor,
    text?.color,
    props?.profitColor,
    props?.lineColor,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) {
      return c.trim();
    }
  }
  if (Array.isArray(props?.levels)) {
    for (const lvl of props.levels) {
      if (
        lvl &&
        typeof lvl === 'object' &&
        (lvl as { enabled?: unknown }).enabled !== false &&
        typeof (lvl as { color?: unknown }).color === 'string' &&
        (lvl as { color: string }).color.trim().length > 0
      ) {
        return (lvl as { color: string }).color.trim();
      }
    }
  }
  return null;
}

export interface MobileTemplatesMenuPlacement {
  mode: 'side-right' | 'side-left' | 'dropdown';
  menuLeft: number;
  menuTop: number;
  subWidth: number;
}

/**
 * Computes responsive placement for the Mobile/Tablet drawing action menu and its Templates
 * submenu: uses a side-by-side flyout panel on tablets/landscape viewports where horizontal
 * room fits cleanly, and falls back to an inline scrollable dropdown on narrow portrait phones
 * so 10+ templates remain fully reachable without clipping off-screen.
 */
export function resolveMobileTemplatesMenuPlacement(params: {
  containerW: number;
  containerH: number;
  anchorX: number;
  anchorY: number;
  menuW: number;
  menuH: number;
  subW?: number;
  templatesOpen: boolean;
}): MobileTemplatesMenuPlacement {
  const { containerW, containerH, anchorX, anchorY, menuW, menuH, templatesOpen } = params;
  const subWidth = params.subW ?? 224;
  const pad = 8;
  const gap = 6;
  const canFitSide = containerW >= menuW + subWidth + gap + pad * 2;

  let menuLeft = Math.max(pad, Math.min(containerW - menuW - pad, anchorX - menuW / 2));

  if (canFitSide) {
    let mode: 'side-right' | 'side-left' = 'side-right';
    if (templatesOpen) {
      const fitsRight = menuLeft + menuW + gap + subWidth <= containerW - pad;
      const fitsLeft = menuLeft - gap - subWidth >= pad;
      if (fitsRight) {
        mode = 'side-right';
      } else if (fitsLeft) {
        mode = 'side-left';
      } else {
        menuLeft = Math.max(pad, containerW - menuW - subWidth - gap - pad);
        mode = 'side-right';
      }
    }
    const menuTop = Math.max(40, Math.min(containerH - menuH - 42, anchorY - 20));
    return {
      mode,
      menuLeft: Math.round(menuLeft),
      menuTop: Math.round(menuTop),
      subWidth,
    };
  }

  const effectiveMenuH = templatesOpen
    ? Math.min(Math.max(containerH - 64, 240), menuH + 170)
    : menuH;
  const menuTop = Math.max(40, Math.min(containerH - effectiveMenuH - 42, anchorY - 20));
  return {
    mode: 'dropdown',
    menuLeft: Math.round(menuLeft),
    menuTop: Math.round(menuTop),
    subWidth: menuW,
  };
}

export interface VelaTemplateMenuControllerHandle {
  closeMenu: () => void;
  uninstall: () => void;
}

/**
 * Installs TradingView-style Drawing Templates (`⊞+`) button and dropdown menu into Vela's
 * floating selection toolbar (`.vela-dpop`) for every drawing that has style support:
 * - Injects the `⊞+` button immediately after `.vela-dpop-grip` (leftmost action slot).
 * - Opens a crisp dropdown anchored below the button with:
 *   1. "Save Drawing Template As..." (inline name input + Save)
 *   2. "Apply Default Drawing Template"
 *   3. Divider + alphabetically sorted saved templates for the drawing's tool type
 *      with hover preview, one-click apply, and `×` delete button.
 */
export function installVelaTemplateMenuSupport(
  chart: unknown,
  options?: {
    paneId?: string;
  }
): VelaTemplateMenuControllerHandle {
  const native = getVelaNativeRenderer(chart) as
    | (VelaNativeRendererLike & {
        userDrawings?: VelaNativeRendererLike['userDrawings'] & {
          drawings?: Array<
            SerializedDrawing & {
              applySettings?: (patch: Record<string, unknown>) => void;
              toJSON?: () => SerializedDrawing;
            }
          >;
          openSettingsById?: (id: string, x: number, y: number) => void;
          render?: () => void;
          popup?: {
            host?: HTMLElement | null;
            el?: HTMLElement | null;
            open?: (
              drawings: Array<SerializedDrawing>,
              anchor: unknown,
              actions: {
                applyToolSettings?: (s: VelaToolTemplateSettings) => void;
                applyDefaultSettings?: () => void;
                [k: string]: unknown;
              },
              onClose?: (e?: unknown) => void
            ) => void;
            close?: () => void;
            isOwnChrome?: (node: Node | null) => boolean;
          };
        };
      })
    | null;

  const ud = native?.userDrawings;
  const popup = ud?.popup;
  if (!ud || !popup) {
    return {
      closeMenu: () => {},
      uninstall: () => {},
    };
  }

  type LiveVelaDrawingInst = SerializedDrawing & {
    applySettings?: (patch: Record<string, unknown>) => void;
    applyProps?: (props: Record<string, unknown>) => void;
    serialize?: () => SerializedDrawing;
    toJSON?: () => SerializedDrawing;
  };

  interface DrawingPreviewSnapshot {
    style?: Record<string, unknown>;
    hadText: boolean;
    text?: Record<string, unknown>;
    props?: Record<string, unknown>;
  }

  let menuEl: HTMLDivElement | null = null;
  let activeBtnEl: HTMLButtonElement | null = null;
  let previewRevertSnapshots: Map<string, DrawingPreviewSnapshot> | null = null;

  const readLiveTemplatesMap = (): VelaToolTemplatesMap => {
    const stored = loadVelaToolTemplates() ?? {};
    try {
      const c = chart as {
        drawings?: { toolTemplates?: () => unknown };
      };
      const raw = c?.drawings?.toolTemplates?.();
      return mergeDrawingTemplatesUnion(stored, raw);
    } catch {
      // Fallback to localStorage
    }
    return stored;
  };

  const commitTemplatesMap = (nextMap: VelaToolTemplatesMap) => {
    const normalized = normalizeVelaToolTemplatesMap(nextMap);
    saveVelaToolTemplates(normalized);
    try {
      const c = chart as {
        drawings?: {
          setToolTemplates?: (map: VelaToolTemplatesMap) => void;
        };
      };
      if (typeof c?.drawings?.setToolTemplates === 'function') {
        c.drawings.setToolTemplates(normalized);
      }
    } catch {
      // Safe guard
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('sentinel:vela-templates-updated', {
          detail: { paneId: options?.paneId, templates: normalized },
        })
      );
    }
  };

  const serializeLiveDrawing = (id: string, fallback: SerializedDrawing): SerializedDrawing => {
    const inst = (ud.drawings ?? []).find((d) => d.id === id) as LiveVelaDrawingInst | undefined;
    if (inst) {
      if (typeof inst.serialize === 'function') {
        try {
          return inst.serialize();
        } catch {
          // Fallback
        }
      }
      if (typeof inst.toJSON === 'function') {
        try {
          return inst.toJSON();
        } catch {
          // Fallback
        }
      }
    }
    try {
      const c = chart as { drawings?: { all?: () => SerializedDrawing[] } };
      const found = c?.drawings?.all?.().find((d) => d.id === id);
      if (found) return found;
    } catch {
      // Fallback
    }
    if (inst) {
      return inst as unknown as SerializedDrawing;
    }
    return fallback;
  };

  const captureSnapshots = (
    targets: readonly SerializedDrawing[]
  ): Map<string, DrawingPreviewSnapshot> => {
    const map = new Map<string, DrawingPreviewSnapshot>();
    for (const t of targets) {
      const live = serializeLiveDrawing(t.id, t);
      map.set(t.id, {
        style:
          live.style && typeof live.style === 'object'
            ? cloneJsonPlain(live.style as unknown as Record<string, unknown>)
            : undefined,
        hadText: Boolean(live.text && typeof live.text === 'object'),
        text:
          live.text && typeof live.text === 'object'
            ? cloneJsonPlain(live.text as unknown as Record<string, unknown>)
            : undefined,
        props:
          live.props && typeof live.props === 'object' ? cloneJsonPlain(live.props) : undefined,
      });
    }
    return map;
  };

  const restoreSnapshotsOnly = (targets: readonly SerializedDrawing[]) => {
    if (!previewRevertSnapshots) return;
    for (const t of targets) {
      const snap = previewRevertSnapshots.get(t.id);
      const inst = (ud.drawings ?? []).find((d) => d.id === t.id) as LiveVelaDrawingInst | undefined;
      if (!snap || !inst) continue;
      if (snap.style) {
        (inst as unknown as Record<string, unknown>).style = cloneJsonPlain(snap.style);
      }
      (inst as unknown as Record<string, unknown>).text =
        snap.hadText && snap.text ? cloneJsonPlain(snap.text) : undefined;
      if (snap.props && typeof inst.applyProps === 'function') {
        inst.applyProps(cloneJsonPlain(snap.props));
      }
    }
  };

  const previewSettingsOnTargets = (
    targets: readonly SerializedDrawing[],
    settings: VelaToolTemplateSettings
  ) => {
    try {
      restoreSnapshotsOnly(targets);
      for (const t of targets) {
        const inst = (ud.drawings ?? []).find((d) => d.id === t.id) as LiveVelaDrawingInst | undefined;
        if (!inst) continue;
        const live = serializeLiveDrawing(t.id, t);
        const patch = buildDrawingPatchFromTemplate(live, settings);
        if (patch.style) {
          (inst as unknown as Record<string, unknown>).style = cloneJsonPlain(patch.style);
        }
        if (patch.text) {
          (inst as unknown as Record<string, unknown>).text = cloneJsonPlain(patch.text);
        }
        if (patch.props && typeof inst.applyProps === 'function') {
          inst.applyProps(cloneJsonPlain(patch.props));
        }
      }
      ud.render?.();
    } catch {
      // Safe guard
    }
  };

  const revertPreviewIfNeeded = (targets: readonly SerializedDrawing[]) => {
    if (!previewRevertSnapshots) return;
    try {
      restoreSnapshotsOnly(targets);
      ud.render?.();
    } catch {
      // Safe guard
    } finally {
      previewRevertSnapshots = null;
    }
  };

  const closeMenu = (targetsToRevert?: readonly SerializedDrawing[]) => {
    if (targetsToRevert) {
      revertPreviewIfNeeded(targetsToRevert);
    } else {
      previewRevertSnapshots = null;
    }
    if (menuEl) {
      menuEl.remove();
      menuEl = null;
    }
    if (activeBtnEl) {
      activeBtnEl.dataset.active = '0';
      activeBtnEl.setAttribute('aria-expanded', 'false');
    }
  };

  const applyTemplateToTargets = (
    targets: readonly SerializedDrawing[],
    settings: VelaToolTemplateSettings,
    actions: {
      applyToolSettings?: (s: VelaToolTemplateSettings) => void;
      [k: string]: unknown;
    },
    opts?: { reopenToolbar?: boolean }
  ) => {
    // Restore any active hover preview first so base text/style reflects the real committed drawing
    if (previewRevertSnapshots) {
      restoreSnapshotsOnly(targets);
      previewRevertSnapshots = null;
    }
    let appliedViaChart = false;
    try {
      const c = chart as {
        drawings?: {
          update?: (id: string, patch: Record<string, unknown>) => void;
          updateMany?: (
            patches: Array<{ id: string; patch: Record<string, unknown> }>
          ) => void;
        };
      };
      const patches = targets.map((t) => {
        const live = serializeLiveDrawing(t.id, t);
        return {
          id: t.id,
          patch: buildDrawingPatchFromTemplate(live, settings) as Record<string, unknown>,
        };
      });
      if (patches.length > 1 && typeof c?.drawings?.updateMany === 'function') {
        c.drawings.updateMany(patches);
        appliedViaChart = true;
      } else if (typeof c?.drawings?.update === 'function') {
        for (const item of patches) {
          c.drawings.update(item.id, item.patch);
        }
        appliedViaChart = true;
      }
    } catch {
      // Fallback below
    }

    if (!appliedViaChart) {
      if (typeof actions.applyToolSettings === 'function') {
        try {
          actions.applyToolSettings(cloneJsonPlain(settings));
        } catch {
          // Safe guard
        }
      }
      // Ensure non-empty template text.value is also applied on live instances if chart.drawings.update was unavailable
      for (const t of targets) {
        const inst = (ud.drawings ?? []).find((d) => d.id === t.id) as LiveVelaDrawingInst | undefined;
        if (!inst) continue;
        const live = serializeLiveDrawing(t.id, t);
        const patch = buildDrawingPatchFromTemplate(live, settings);
        if (patch.style) {
          (inst as unknown as Record<string, unknown>).style = cloneJsonPlain(patch.style);
        }
        if (patch.text) {
          (inst as unknown as Record<string, unknown>).text = cloneJsonPlain(patch.text);
        }
        if (patch.props && typeof inst.applyProps === 'function') {
          inst.applyProps(cloneJsonPlain(patch.props));
        }
      }
    }

    // Re-open floating toolbar in place for single-drawing selection so color/width/style swatches refresh immediately
    if (
      opts?.reopenToolbar !== false &&
      targets.length === 1 &&
      typeof ud.openSettingsById === 'function'
    ) {
      const onlyId = targets[0].id;
      try {
        ud.openSettingsById(onlyId, 0, 0);
      } catch {
        ud.render?.();
      }
    } else {
      ud.render?.();
    }
  };

  const applyDefaultToTargets = (
    targets: readonly SerializedDrawing[],
    targetType: DrawingTypeKey,
    actions: {
      applyDefaultSettings?: () => void;
      applyToolSettings?: (s: VelaToolTemplateSettings) => void;
      [k: string]: unknown;
    }
  ) => {
    previewRevertSnapshots = null;
    if (typeof actions.applyDefaultSettings === 'function') {
      try {
        actions.applyDefaultSettings();
      } catch {
        // Fallback below
      }
    } else {
      const meta = getDrawingType(targetType);
      if (meta?.defaultStyle) {
        applyTemplateToTargets(
          targets,
          { style: cloneJsonPlain(meta.defaultStyle as unknown as Record<string, unknown>) },
          actions
        );
        return;
      }
    }

    if (targets.length === 1 && typeof ud.openSettingsById === 'function') {
      try {
        ud.openSettingsById(targets[0].id, 0, 0);
      } catch {
        ud.render?.();
      }
    } else {
      ud.render?.();
    }
  };

  const positionMenu = (btn: HTMLElement, menu: HTMLElement, host: HTMLElement) => {
    const hostRect = host.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const menuW = menu.offsetWidth || 228;
    const menuH = menu.offsetHeight || 220;

    let left = Math.round(btnRect.left - hostRect.left);
    let top = Math.round(btnRect.bottom - hostRect.top + 6);

    const maxLeft = Math.max(6, host.clientWidth - menuW - 6);
    if (left > maxLeft) left = maxLeft;
    if (left < 6) left = 6;

    if (top + menuH > host.clientHeight - 6) {
      const aboveTop = Math.round(btnRect.top - hostRect.top - menuH - 6);
      if (aboveTop >= 6) {
        top = aboveTop;
      } else {
        top = Math.max(6, host.clientHeight - menuH - 6);
      }
    }

    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  };

  const openTemplatesDropdown = (
    btn: HTMLButtonElement,
    targets: readonly SerializedDrawing[],
    targetType: DrawingTypeKey,
    actions: {
      applyToolSettings?: (s: VelaToolTemplateSettings) => void;
      applyDefaultSettings?: () => void;
      [k: string]: unknown;
    }
  ) => {
    const host = popup.host ?? popup.el?.parentElement;
    if (!host) return;

    closeMenu(targets);
    activeBtnEl = btn;
    btn.dataset.active = '1';
    btn.setAttribute('aria-expanded', 'true');

    const menu = document.createElement('div');
    menu.className = 'vela-popover sentinel-dpop-templates-menu';
    menu.dataset.testid = 'vela-dpop-templates-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Drawing templates');

    const stopEvent = (e: Event) => {
      e.stopPropagation();
    };
    menu.addEventListener('pointerdown', stopEvent);
    menu.addEventListener('mousedown', stopEvent);
    menu.addEventListener('click', stopEvent);

    let isSavingInline = false;

    const renderMenuContents = () => {
      menu.innerHTML = '';

      if (isSavingInline) {
        const formWrap = document.createElement('div');
        formWrap.className = 'sentinel-dpop-tpl-save-form';

        const titleEl = document.createElement('div');
        titleEl.className = 'sentinel-dpop-tpl-save-label';
        titleEl.textContent = 'Save Drawing Template As';
        formWrap.appendChild(titleEl);

        const inputRow = document.createElement('div');
        inputRow.className = 'sentinel-dpop-tpl-save-row';

        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'sentinel-dpop-tpl-input';
        input.dataset.testid = 'vela-dpop-template-name-input';
        input.placeholder = 'Template name...';
        input.maxLength = 60;

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'sentinel-dpop-tpl-save-btn';
        saveBtn.dataset.testid = 'vela-dpop-template-confirm-save';
        saveBtn.textContent = 'Save';
        saveBtn.disabled = true;

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'sentinel-dpop-tpl-cancel-btn';
        cancelBtn.textContent = 'Cancel';

        const commitSave = () => {
          const trimmed = input.value.trim();
          if (!trimmed) return;
          const primary = serializeLiveDrawing(targets[0].id, targets[0]);
          const settings = extractDrawingTemplateSettings(primary);
          const curMap = readLiveTemplatesMap();
          const nextMap = upsertDrawingTemplate(curMap, targetType, trimmed, settings);
          commitTemplatesMap(nextMap);
          isSavingInline = false;
          renderMenuContents();
          positionMenu(btn, menu, host);
        };

        input.addEventListener('input', () => {
          saveBtn.disabled = input.value.trim().length === 0;
        });
        input.addEventListener('keydown', (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter' && input.value.trim().length > 0) {
            ev.preventDefault();
            commitSave();
          } else if (ev.key === 'Escape') {
            ev.preventDefault();
            isSavingInline = false;
            renderMenuContents();
            positionMenu(btn, menu, host);
          }
        });

        saveBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          commitSave();
        });
        cancelBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          isSavingInline = false;
          renderMenuContents();
          positionMenu(btn, menu, host);
        });

        inputRow.appendChild(input);
        inputRow.appendChild(saveBtn);
        inputRow.appendChild(cancelBtn);
        formWrap.appendChild(inputRow);
        menu.appendChild(formWrap);

        requestAnimationFrame(() => {
          try {
            input.focus();
          } catch {
            // Safe guard
          }
        });
      } else {
        const saveAsRow = document.createElement('button');
        saveAsRow.type = 'button';
        saveAsRow.className = 'sentinel-dpop-tpl-action';
        saveAsRow.dataset.testid = 'vela-dpop-template-save-as';
        saveAsRow.setAttribute('role', 'menuitem');
        saveAsRow.textContent = 'Save Drawing Template As...';
        saveAsRow.addEventListener('click', (ev) => {
          ev.stopPropagation();
          revertPreviewIfNeeded(targets);
          isSavingInline = true;
          renderMenuContents();
          positionMenu(btn, menu, host);
        });
        menu.appendChild(saveAsRow);
      }

      const applyDefaultRow = document.createElement('button');
      applyDefaultRow.type = 'button';
      applyDefaultRow.className = 'sentinel-dpop-tpl-action';
      applyDefaultRow.dataset.testid = 'vela-dpop-template-apply-default';
      applyDefaultRow.setAttribute('role', 'menuitem');
      applyDefaultRow.textContent = 'Apply Default Drawing Template';
      applyDefaultRow.addEventListener('click', (ev) => {
        ev.stopPropagation();
        closeMenu();
        applyDefaultToTargets(targets, targetType, actions);
      });
      menu.appendChild(applyDefaultRow);

      const liveMap = readLiveTemplatesMap();
      const sortedEntries = sortDrawingTemplates(liveMap[targetType] ?? []);

      if (sortedEntries.length > 0) {
        const sep = document.createElement('div');
        sep.className = 'sentinel-dpop-tpl-divider';
        menu.appendChild(sep);

        const listWrap = document.createElement('div');
        listWrap.className = 'sentinel-dpop-tpl-list';
        listWrap.addEventListener('pointerleave', () => {
          revertPreviewIfNeeded(targets);
        });

        for (const entry of sortedEntries) {
          const itemRow = document.createElement('div');
          itemRow.className = 'sentinel-dpop-tpl-item';
          itemRow.dataset.testid = `vela-dpop-template-item-${entry.name}`;

          const applyBtn = document.createElement('button');
          applyBtn.type = 'button';
          applyBtn.className = 'sentinel-dpop-tpl-item-btn';
          applyBtn.setAttribute('role', 'menuitem');
          applyBtn.title = `Apply template "${entry.name}"`;

          const swatchColor = extractTemplatePreviewColor(entry.settings);
          if (swatchColor) {
            const dot = document.createElement('span');
            dot.className = 'sentinel-dpop-tpl-dot';
            dot.style.background = swatchColor;
            applyBtn.appendChild(dot);
          }

          const labelSpan = document.createElement('span');
          labelSpan.className = 'sentinel-dpop-tpl-name';
          labelSpan.textContent = entry.name;
          applyBtn.appendChild(labelSpan);

          applyBtn.addEventListener('pointerenter', () => {
            if (!isCoarseTouchViewport()) {
              if (!previewRevertSnapshots) {
                previewRevertSnapshots = captureSnapshots(targets);
              }
              previewSettingsOnTargets(targets, entry.settings);
            }
          });

          applyBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            closeMenu();
            applyTemplateToTargets(targets, entry.settings, actions);
          });

          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'sentinel-dpop-tpl-del';
          delBtn.dataset.testid = `vela-dpop-template-delete-${entry.name}`;
          delBtn.setAttribute('aria-label', `Delete template ${entry.name}`);
          delBtn.title = `Delete template "${entry.name}"`;
          delBtn.textContent = '×';
          delBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            revertPreviewIfNeeded(targets);
            const cur = readLiveTemplatesMap();
            const next = removeDrawingTemplate(cur, targetType, entry.name);
            commitTemplatesMap(next);
            renderMenuContents();
            positionMenu(btn, menu, host);
          });

          itemRow.appendChild(applyBtn);
          itemRow.appendChild(delBtn);
          listWrap.appendChild(itemRow);
        }

        menu.appendChild(listWrap);
      }
    };

    renderMenuContents();
    host.appendChild(menu);
    menuEl = menu;
    positionMenu(btn, menu, host);
  };

  const origPopupOpen =
    typeof popup.open === 'function' ? popup.open.bind(popup) : null;
  const origPopupClose =
    typeof popup.close === 'function' ? popup.close.bind(popup) : null;
  const origIsOwnChrome =
    typeof popup.isOwnChrome === 'function' ? popup.isOwnChrome.bind(popup) : null;

  if (origIsOwnChrome) {
    popup.isOwnChrome = (node: Node | null) => {
      if (node instanceof Node && menuEl && (node === menuEl || menuEl.contains(node))) {
        return true;
      }
      return origIsOwnChrome(node);
    };
  }

  if (origPopupClose) {
    popup.close = () => {
      closeMenu();
      origPopupClose();
    };
  }

  if (origPopupOpen) {
    popup.open = (drawings, anchor, actions, onClose) => {
      closeMenu();

      const targetType = resolveTemplateTargetType(drawings);
      const wrappedActions =
        targetType && actions && typeof actions === 'object'
          ? {
              ...actions,
              templates: () => readLiveTemplatesMap()[targetType] ?? [],
              saveTemplate: (name: string) => {
                const trimmed = typeof name === 'string' ? name.trim() : '';
                if (!trimmed || drawings.length === 0) return;
                const primary = serializeLiveDrawing(drawings[0].id, drawings[0]);
                const settings = extractDrawingTemplateSettings(primary);
                const nextMap = upsertDrawingTemplate(
                  readLiveTemplatesMap(),
                  targetType,
                  trimmed,
                  settings
                );
                commitTemplatesMap(nextMap);
              },
              removeTemplate: (name: string) => {
                const nextMap = removeDrawingTemplate(readLiveTemplatesMap(), targetType, name);
                commitTemplatesMap(nextMap);
              },
              applyToolSettings: (settings: VelaToolTemplateSettings) => {
                applyTemplateToTargets(drawings, settings, actions, { reopenToolbar: false });
              },
              preview: (settings: VelaToolTemplateSettings | null) => {
                if (settings) {
                  if (!previewRevertSnapshots) {
                    previewRevertSnapshots = captureSnapshots(drawings);
                  }
                  previewSettingsOnTargets(drawings, settings);
                } else {
                  revertPreviewIfNeeded(drawings);
                }
              },
            }
          : actions;

      origPopupOpen(drawings, anchor, wrappedActions, onClose);

      const popupEl = popup.el;
      if (!popupEl) return;
      if (!targetType) return;

      // Remove any stale injected button before mounting
      const existing = popupEl.querySelector('[data-testid="vela-dpop-templates-btn"]');
      if (existing) existing.remove();

      const bar =
        (popupEl.querySelector('.vela-dpop-grip')?.parentElement as HTMLElement | null) ??
        (popupEl.firstElementChild as HTMLElement | null);
      if (!bar) return;

      const tplBtn = document.createElement('button');
      tplBtn.type = 'button';
      tplBtn.className = 'vela-dpop-btn sentinel-dpop-templates-trigger';
      tplBtn.dataset.testid = 'vela-dpop-templates-btn';
      tplBtn.dataset.tip = 'Templates';
      tplBtn.setAttribute('aria-label', 'Templates');
      tplBtn.setAttribute('aria-haspopup', 'menu');
      tplBtn.setAttribute('aria-expanded', 'false');
      tplBtn.innerHTML = TEMPLATE_GRID_PLUS_SVG;

      tplBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (menuEl) {
          closeMenu(drawings);
        } else {
          openTemplatesDropdown(tplBtn, drawings, targetType, actions);
        }
      });

      const grip = bar.querySelector('.vela-dpop-grip');
      if (grip) {
        grip.insertAdjacentElement('afterend', tplBtn);
      } else {
        bar.insertBefore(tplBtn, bar.firstChild);
      }
    };
  }

  const onWindowPointerDown = (ev: PointerEvent) => {
    if (!menuEl) return;
    const target = ev.target;
    if (!(target instanceof Node)) return;
    if (menuEl.contains(target)) return;
    if (activeBtnEl && activeBtnEl.contains(target)) return;
    closeMenu();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('pointerdown', onWindowPointerDown, { capture: true });
  }

  return {
    closeMenu: () => closeMenu(),
    uninstall: () => {
      try {
        closeMenu();
        if (typeof window !== 'undefined') {
          window.removeEventListener('pointerdown', onWindowPointerDown, { capture: true });
        }
        if (origPopupOpen) popup.open = origPopupOpen;
        if (origPopupClose) popup.close = origPopupClose;
        if (origIsOwnChrome) popup.isOwnChrome = origIsOwnChrome;
      } catch {
        // Safe guard
      }
    },
  };
}

export function loadVelaFavorites(): DrawingTypeKey[] {
  registerSentinelDrawingIcons();
  if (typeof window === 'undefined') return DEFAULT_VELA_FAVORITES;
  try {
    const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (!raw) return DEFAULT_VELA_FAVORITES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const migrated: DrawingTypeKey[] = [];
      for (const item of parsed) {
        if (typeof item !== 'string') continue;
        if (item === 'position') {
          if (!migrated.includes(VELA_LONG_POSITION_TYPE)) migrated.push(VELA_LONG_POSITION_TYPE);
          if (!migrated.includes(VELA_SHORT_POSITION_TYPE)) migrated.push(VELA_SHORT_POSITION_TYPE);
          continue;
        }
        if (Boolean(getDrawingType(item as DrawingTypeKey)) && !migrated.includes(item as DrawingTypeKey)) {
          migrated.push(item as DrawingTypeKey);
        }
      }
      if (migrated.length > 0) return migrated;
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

export function loadVelaAutoLock(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(AUTO_LOCK_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveVelaAutoLock(on: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(AUTO_LOCK_STORAGE_KEY, on ? '1' : '0');
  } catch {
    // Ignore
  }
}

/**
 * Returns a DrawingsDocument with `locked: true` enforced on every drawing when Auto-Lock is active.
 */
export function enforceAutoLockOnDoc(doc: DrawingsDocument): DrawingsDocument {
  if (!doc || !Array.isArray(doc.drawings) || doc.drawings.length === 0) return doc;
  let changed = false;
  const drawings = doc.drawings.map((d) => {
    if (d.locked === true) return d;
    changed = true;
    return { ...d, locked: true };
  });
  return changed ? { ...doc, drawings } : doc;
}

/**
 * Filters candidate deletion IDs to ONLY drawings that exist and are NOT locked.
 */
export function filterDeletableDrawingIds(
  ids: readonly string[],
  drawings: readonly { id: string; locked?: boolean }[]
): string[] {
  if (!Array.isArray(ids) || ids.length === 0 || !Array.isArray(drawings)) return [];
  const byId = new Map<string, { id: string; locked?: boolean }>();
  for (const d of drawings) {
    if (d && typeof d.id === 'string') byId.set(d.id, d);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    const d = byId.get(id);
    if (d && d.locked !== true) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Builds bulk `updateMany` patches to align all drawings' `locked` state with `lockOn`.
 */
export function computeAutoLockBulkPatches(
  drawings: readonly { id: string; locked?: boolean }[],
  lockOn: boolean
): Array<{ id: string; patch: { locked: boolean } }> {
  if (!Array.isArray(drawings)) return [];
  const patches: Array<{ id: string; patch: { locked: boolean } }> = [];
  for (const d of drawings) {
    if (!d || typeof d.id !== 'string') continue;
    if (Boolean(d.locked) !== lockOn) {
      patches.push({ id: d.id, patch: { locked: lockOn } });
    }
  }
  return patches;
}

/**
 * Extract Entry / Stop / Target / Side from a Vela Long/Short position drawing
 * (Vela PositionTool anchor order: anchors[0]=entry, anchors[1]=stop, anchors[2]=target).
 */
export function extractVelaPositionSetup(drawing: SerializedDrawing): {
  side: 'Buy' | 'Sell';
  entryPrice: number;
  stopLoss: number;
  takeProfit: number;
} | null {
  if (!isVelaPositionType(drawing.type) || drawing.anchors.length < 3) return null;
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
  const side: 'Buy' | 'Sell' =
    drawing.type === VELA_LONG_POSITION_TYPE
      ? 'Buy'
      : drawing.type === VELA_SHORT_POSITION_TYPE
        ? 'Sell'
        : takeProfit >= entryPrice
          ? 'Buy'
          : 'Sell';
  return {
    side,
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
 * Hit-test placed Vela Long/Short (`longposition` | `shortposition` | `position`) drawings in pixel space
 * (reverse paint order so the topmost visible drawing wins).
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
    if (!d || !isVelaPositionType(d.type) || d.visible === false || d.anchors.length < 3) {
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
 * is already linked to a placed Long/Short position drawing on the active chart, preventing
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
    drawings.some((d) => d.id === preview.sourceDrawingId && isVelaPositionType(d.type))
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
    const d = drawings.find((item) => item.id === id && isVelaPositionType(item.type) && item.visible !== false);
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

export interface PositionCandleLike {
  /** Unix timestamp in seconds or milliseconds (UTC-aligned) */
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export type PositionProgressStatus = 'pending' | 'open' | 'target' | 'stop';

export interface PositionPriceProgressInput {
  direction: PositionDirection;
  entryTimeMs: number;
  rightTimeMs: number;
  entryPrice: number;
  stopPrice: number;
  targetPrice: number;
  candles: readonly PositionCandleLike[];
  livePrice?: number | null;
}

export interface PositionPriceProgress {
  status: PositionProgressStatus;
  /** First candle timestamp (ms) where price touched/crossed Entry inside [leftMs, rightMs] */
  entryTimeMs: number;
  entryPrice: number;
  /** Live candle timestamp (open) or exit candle timestamp (target/stop) in ms */
  endTimeMs: number;
  /** Live close price (open), targetPrice (target), or stopPrice (stop) */
  endPrice: number;
  /** Signed favorable PnL points (+ profit, - loss) */
  pnlPoints: number;
}

function normalizeCandleTimeMs(rawTime: number): number {
  return rawTime < 1e12 ? rawTime * 1000 : rawTime;
}

/**
 * Evaluates a Long/Short position drawing against UTC-aligned chart candles (and live tick price)
 * to produce TradingView-style trade execution progress:
 * - `'pending'`: price has not touched/crossed Entry inside `[leftMs, rightMs]`
 * - `'open'`: price touched Entry and has not hit SL or TP yet — tracks live candle close in real time
 * - `'target'`: price hit TP first — freezes diagonal arrow at `(tpHitBar.time, targetPrice)`
 * - `'stop'`: price hit SL first — freezes diagonal arrow at `(slHitBar.time, stopPrice)`
 */
export function computePositionPriceProgress(
  input: PositionPriceProgressInput
): PositionPriceProgress {
  const {
    direction,
    entryTimeMs,
    rightTimeMs,
    entryPrice,
    stopPrice,
    targetPrice,
    candles,
    livePrice,
  } = input;

  const fallbackPending: PositionPriceProgress = {
    status: 'pending',
    entryTimeMs,
    entryPrice,
    endTimeMs: entryTimeMs,
    endPrice: entryPrice,
    pnlPoints: 0,
  };

  if (
    !Array.isArray(candles) ||
    candles.length === 0 ||
    !Number.isFinite(entryTimeMs) ||
    !Number.isFinite(rightTimeMs) ||
    !Number.isFinite(entryPrice) ||
    !Number.isFinite(stopPrice) ||
    !Number.isFinite(targetPrice)
  ) {
    return fallbackPending;
  }

  const leftMs = Math.min(entryTimeMs, rightTimeMs);
  const rightMs = Math.max(entryTimeMs, rightTimeMs);
  const lastIdx = candles.length - 1;
  const hasLivePrice = typeof livePrice === 'number' && Number.isFinite(livePrice) && livePrice > 0;

  // Binary search first candle with timeMs >= leftMs (O(log N) for 60fps canvas rendering)
  let lo = 0;
  let hi = candles.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (normalizeCandleTimeMs(candles[mid].time) < leftMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  if (lo >= candles.length) {
    return fallbackPending;
  }

  const getEffBar = (idx: number) => {
    const c = candles[idx];
    const timeMs = normalizeCandleTimeMs(c.time);
    const isLatest = idx === lastIdx && hasLivePrice;
    const close = isLatest ? (livePrice as number) : c.close;
    const high = isLatest ? Math.max(c.high, livePrice as number) : c.high;
    const low = isLatest ? Math.min(c.low, livePrice as number) : c.low;
    return { timeMs, open: c.open, high, low, close };
  };

  let entryIdx = -1;
  let entryTouchTimeMs = leftMs;
  let prevClose: number | null = lo > 0 ? candles[lo - 1].close : null;

  for (let i = lo; i < candles.length; i += 1) {
    const bar = getEffBar(i);
    if (bar.timeMs > rightMs) break;

    const touchedByWick = bar.low <= entryPrice && bar.high >= entryPrice;
    const crossedByGap =
      prevClose !== null &&
      ((prevClose < entryPrice && bar.low > entryPrice) ||
        (prevClose > entryPrice && bar.high < entryPrice));

    if (touchedByWick || crossedByGap) {
      entryIdx = i;
      entryTouchTimeMs = bar.timeMs;
      break;
    }
    prevClose = bar.close;
  }

  if (entryIdx < 0) {
    return fallbackPending;
  }

  const isLong = direction === 'long';
  let lastInWindowBar = getEffBar(entryIdx);

  // Check entry candle close in case entry bar itself decisively closed beyond SL/TP
  if (isLong) {
    if (lastInWindowBar.close <= stopPrice) {
      return {
        status: 'stop',
        entryTimeMs: entryTouchTimeMs,
        entryPrice,
        endTimeMs: lastInWindowBar.timeMs,
        endPrice: stopPrice,
        pnlPoints: -Math.abs(entryPrice - stopPrice),
      };
    }
    if (lastInWindowBar.close >= targetPrice) {
      return {
        status: 'target',
        entryTimeMs: entryTouchTimeMs,
        entryPrice,
        endTimeMs: lastInWindowBar.timeMs,
        endPrice: targetPrice,
        pnlPoints: Math.abs(targetPrice - entryPrice),
      };
    }
  } else {
    if (lastInWindowBar.close >= stopPrice) {
      return {
        status: 'stop',
        entryTimeMs: entryTouchTimeMs,
        entryPrice,
        endTimeMs: lastInWindowBar.timeMs,
        endPrice: stopPrice,
        pnlPoints: -Math.abs(stopPrice - entryPrice),
      };
    }
    if (lastInWindowBar.close <= targetPrice) {
      return {
        status: 'target',
        entryTimeMs: entryTouchTimeMs,
        entryPrice,
        endTimeMs: lastInWindowBar.timeMs,
        endPrice: targetPrice,
        pnlPoints: Math.abs(entryPrice - targetPrice),
      };
    }
  }

  // Walk subsequent candles strictly within [entryIdx + 1 .. rightMs]
  for (let j = entryIdx + 1; j < candles.length; j += 1) {
    const bar = getEffBar(j);
    if (bar.timeMs > rightMs) break;
    lastInWindowBar = bar;

    const hitStop = isLong ? bar.low <= stopPrice : bar.high >= stopPrice;
    const hitTarget = isLong ? bar.high >= targetPrice : bar.low <= targetPrice;

    if (hitStop && hitTarget) {
      // Ambiguous same-bar sweep: if open already gapped past target, credit target; otherwise conservative SL-first
      const gappedToTarget = isLong ? bar.open >= targetPrice : bar.open <= targetPrice;
      if (gappedToTarget) {
        return {
          status: 'target',
          entryTimeMs: entryTouchTimeMs,
          entryPrice,
          endTimeMs: bar.timeMs,
          endPrice: targetPrice,
          pnlPoints: Math.abs(targetPrice - entryPrice),
        };
      }
      return {
        status: 'stop',
        entryTimeMs: entryTouchTimeMs,
        entryPrice,
        endTimeMs: bar.timeMs,
        endPrice: stopPrice,
        pnlPoints: -Math.abs(entryPrice - stopPrice),
      };
    }

    if (hitStop) {
      return {
        status: 'stop',
        entryTimeMs: entryTouchTimeMs,
        entryPrice,
        endTimeMs: bar.timeMs,
        endPrice: stopPrice,
        pnlPoints: -Math.abs(entryPrice - stopPrice),
      };
    }

    if (hitTarget) {
      return {
        status: 'target',
        entryTimeMs: entryTouchTimeMs,
        entryPrice,
        endTimeMs: bar.timeMs,
        endPrice: targetPrice,
        pnlPoints: Math.abs(targetPrice - entryPrice),
      };
    }
  }

  // Trade is active/open at the latest candle inside the box window — tracks live price dynamically!
  const endPrice = lastInWindowBar.close;
  const pnlPoints = isLong ? endPrice - entryPrice : entryPrice - endPrice;
  return {
    status: 'open',
    entryTimeMs: entryTouchTimeMs,
    entryPrice,
    endTimeMs: lastInWindowBar.timeMs,
    endPrice,
    pnlPoints,
  };
}

export interface VelaPositionPaintContext {
  priceScale: number;
  tickSize: number;
  livePrice: number | null;
  candles?: readonly PositionCandleLike[];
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

interface VelaScenePaneLike {
  id?: string;
  kind?: 'price' | 'study';
  collapsed?: boolean;
  bounds?: { top: number; height: number };
  scale?: { min?: number; max?: number; log?: boolean };
}

interface VelaNativeRendererLike {
  plot?: HTMLElement | null;
  maximizedPaneId?: string | null;
  dataDblClick?: (x: number, y: number) => void;
  setPricePrecision?: (mintick: number | undefined) => void;
  scene?: {
    panes?: Map<string, VelaScenePaneLike>;
  };
  input?: {
    deps?: {
      dataDblClick?: (x: number, y: number) => void;
    };
    lastTapT?: number;
    lastTapX?: number;
    lastTapY?: number;
    registerTap?: (t: number, x: number, y: number) => void;
    doubleActivate?: (x: number, y: number) => void;
  };
  crosshairLayer?: {
    ctx?: CanvasRenderingContext2D | null;
    canvas?: HTMLCanvasElement | null;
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
    ctx?: CanvasRenderingContext2D | null;
    activeTool?: string | null;
    drawings?: Array<
      Record<string, unknown> & {
        id?: string;
        type?: string;
        paneId?: string;
        visible?: boolean;
        locked?: boolean;
        hitTest?: (px: number, py: number, proj: unknown, tol: number) => boolean;
        hitHandle?: (px: number, py: number, proj: unknown, tol: number) => number;
      }
    >;
    selectedIds?: Set<string> | string[];
    lifted?: ReadonlySet<string> | null;
    isInterleaved?: (d: Record<string, unknown>) => boolean;
    openSettings?: (id: string) => void;
    openSettingsById?: (id: string, x: number, y: number) => void;
    finishTextEditor?: (commit: boolean) => void;
    popup?: {
      el?: HTMLElement | null;
      isOpen?: () => boolean;
      openPanel?: () => boolean;
      close?: (keepPanel?: boolean) => void;
      position?: (anchor?: { x: number; y: number; w: number; h: number } | null) => void;
    };
    deps?: {
      projector?: () => VelaProjectionLike | null;
    };
    interaction?: {
      state?: {
        kind?: string;
        id?: string;
        handle?: number;
        moved?: boolean;
        px?: number;
        py?: number;
        draft?: {
          type?: string;
          paneId?: string;
          anchors?: PositionAnchorPoint[];
        };
        cursor?: PositionAnchorPoint | null;
        clones?: Array<{ d?: { paneId?: string; anchors?: PositionAnchorPoint[] } }> | null;
      };
      snapAt?: { point: PositionAnchorPoint; paneId?: string } | null;
      deps?: {
        projector?: () => VelaProjectionLike | null;
      };
      down?: (x: number, y: number, mode?: string, shift2?: boolean, mod?: boolean) => void;
      move?: (x: number, y: number, snap?: string, shift2?: boolean) => void;
      up?: (x: number, y: number) => void;
      cancel?: () => boolean;
      isPlacing?: () => boolean;
    };
    painter?: {
      targets?: {
        selected?: ReadonlySet<string> | null;
        hovered?: string | null;
        dragged?: string | null;
      } | null;
      paintPosition?: (
        ctx: CanvasRenderingContext2D,
        d: Record<string, unknown>,
        proj: VelaProjectionLike,
        theme?: Record<string, unknown>
      ) => void;
      paintHighlights?: (
        ctx: CanvasRenderingContext2D,
        drawings: Array<Record<string, unknown>>,
        proj: VelaProjectionLike,
        highlightIds: Set<string>
      ) => void;
      paintClipped?: (
        ctx: CanvasRenderingContext2D,
        d: Record<string, unknown>,
        proj: VelaProjectionLike,
        paint: () => void
      ) => void;
    };
    render?: () => void;
  };
}

/**
 * Long/Short position detail badges (Target, Stop, Entry/R:R/Size) are only painted
 * when the drawing is currently selected or actively dragged (respecting showText === false).
 */
export function shouldRenderPositionDetails(
  drawingId: unknown,
  showText: unknown,
  targets?: {
    selected?: ReadonlySet<string> | null;
    dragged?: string | null;
  } | null,
  selectedIds?: Set<string> | readonly string[] | null
): boolean {
  if (showText === false) return false;
  if (typeof drawingId !== 'string' || !drawingId) return false;
  if (targets?.selected?.has(drawingId) || targets?.dragged === drawingId) {
    return true;
  }
  if (selectedIds instanceof Set) return selectedIds.has(drawingId);
  if (Array.isArray(selectedIds)) return selectedIds.includes(drawingId);
  return false;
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
    const st = ud.interaction?.state;
    const activeClones =
      st?.kind === 'pressed' && st.moved && Array.isArray(st.clones) && st.clones.length > 0
        ? st.clones.map((c) => c?.d as Record<string, unknown> | undefined).filter((c): c is Record<string, unknown> => Boolean(c))
        : [];
    const pool = activeClones.length > 0 ? activeClones : ud.drawings;
    const ids =
      activeClones.length > 0
        ? activeClones.map((c) => String(c.id ?? '')).filter(Boolean)
        : ud.selectedIds instanceof Set
          ? Array.from(ud.selectedIds)
          : Array.isArray(ud.selectedIds)
            ? ud.selectedIds
            : fallbackSelectedIds ?? [];
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      const id = ids[i];
      const d = pool.find(
        (item) => item?.id === id && isVelaPositionType(typeof item?.type === 'string' ? item.type : null) && item?.visible !== false
      );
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

export interface SelectedDrawingAxisTag {
  drawingId: string;
  drawingType: string;
  price: number;
  bgColor: string;
  textColor: string;
}

export interface ResolveSelectedDrawingAxisTagsOptions {
  excludeDrawingIds?: ReadonlySet<string> | readonly string[];
  paneId?: string;
}

const TIME_ONLY_AXIS_DRAWING_TYPES = new Set([
  'vline',
  'fibtimezones',
  'trendfibtime',
]);

const RANGE_MIN_MAX_AXIS_DRAWING_TYPES = new Set([
  'box',
  'datepricerange',
  'ellipse',
  'circle',
  'magnifier',
  'rotatedrect',
  'anchoredvwap',
  'fixedrangevp',
  'orderblock',
  'fairvaluegap',
  'freehand',
  'highlighter',
]);

/**
 * Normalizes any `#RGB`, `#RGBA`, `#RRGGBB`, `#RRGGBBAA`, `rgb(...)`, or `rgba(...)` string
 * into an opaque solid badge color so translucent fills/borders render legibly on the price axis.
 */
export function resolveOpaqueAxisTagColor(
  rawColor: unknown,
  fallbackColor = '#2962ff'
): string {
  if (typeof rawColor !== 'string') return fallbackColor;
  const trimmed = rawColor.trim();
  if (!trimmed || trimmed.toLowerCase() === 'transparent') return fallbackColor;

  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(trimmed);
  if (hexMatch) {
    const raw = hexMatch[1];
    if (raw.length === 3 || raw.length === 4) {
      if (raw.length === 4 && raw[3] === '0') return fallbackColor;
      return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toLowerCase();
    }
    if (raw.length === 8 && raw.slice(6, 8) === '00') {
      return fallbackColor;
    }
    return `#${raw.slice(0, 6)}`.toLowerCase();
  }

  const rgbaMatch =
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(
      trimmed
    );
  if (rgbaMatch) {
    const alphaRaw = rgbaMatch[4];
    if (alphaRaw !== undefined) {
      const alpha = alphaRaw.endsWith('%') ? parseFloat(alphaRaw) / 100 : parseFloat(alphaRaw);
      if (!Number.isFinite(alpha) || alpha <= 0.01) return fallbackColor;
    }
    const r = Math.max(0, Math.min(255, Math.round(Number(rgbaMatch[1]))));
    const g = Math.max(0, Math.min(255, Math.round(Number(rgbaMatch[2]))));
    const b = Math.max(0, Math.min(255, Math.round(Number(rgbaMatch[3]))));
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      const toHex = (n: number) => n.toString(16).padStart(2, '0');
      return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
    }
  }

  return trimmed;
}

function deduplicateAxisPrices(prices: readonly number[]): number[] {
  const out: number[] = [];
  for (const p of prices) {
    if (typeof p !== 'number' || !Number.isFinite(p)) continue;
    if (!out.some((existing) => Math.abs(existing - p) <= 1e-9)) {
      out.push(p);
    }
  }
  return out;
}

interface AxisDrawingLike {
  id?: unknown;
  type?: unknown;
  paneId?: unknown;
  visible?: unknown;
  anchors?: Array<{ price?: unknown }>;
  style?: { lineColor?: unknown; fillColor?: unknown; textColor?: unknown };
  props?: Record<string, unknown>;
  profitColor?: unknown;
  lossColor?: unknown;
  priceRange?: () => { min?: number; max?: number } | null;
  prices?: () => { entry: number; stop: number; target: number } | null;
  candles?: (proj: VelaProjectionLike) => { bars?: unknown[]; at?: number } | null;
  formation?: (
    bars: unknown[],
    at: number
  ) => { top?: number; bottom?: number; bull?: boolean } | null;
  settings?: () => { upColor?: unknown; downColor?: unknown } | null;
  state?: (proj: VelaProjectionLike) => { price?: number } | null;
}

function extractDrawingAxisTagsForItem(
  d: AxisDrawingLike,
  proj: VelaProjectionLike | null,
  targetPaneId: string
): SelectedDrawingAxisTag[] {
  if (!d || d.visible === false) return [];
  const id = typeof d.id === 'string' ? d.id : '';
  const rawType = typeof d.type === 'string' ? d.type.trim().toLowerCase() : '';
  if (!id || !rawType || TIME_ONLY_AXIS_DRAWING_TYPES.has(rawType)) return [];

  const drawingPane =
    typeof d.paneId === 'string' && d.paneId.trim().length > 0 ? d.paneId.trim() : 'price';
  if (drawingPane !== targetPaneId) return [];

  const anchors = Array.isArray(d.anchors) ? d.anchors : [];
  const anchorPrices = anchors
    .map((a) => a?.price)
    .filter((p): p is number => typeof p === 'number' && Number.isFinite(p));

  if (isVelaPositionType(rawType)) {
    const p =
      typeof d.prices === 'function'
        ? d.prices()
        : anchorPrices.length >= 3
          ? { entry: anchorPrices[0], stop: anchorPrices[1], target: anchorPrices[2] }
          : null;
    if (!p || !Number.isFinite(p.entry) || !Number.isFinite(p.stop) || !Number.isFinite(p.target)) {
      return [];
    }
    const rawProfit =
      typeof d.profitColor === 'string' && d.profitColor.trim()
        ? d.profitColor
        : typeof d.props?.profitColor === 'string'
          ? d.props.profitColor
          : '#2962FF';
    const rawLoss =
      typeof d.lossColor === 'string' && d.lossColor.trim()
        ? d.lossColor
        : typeof d.props?.lossColor === 'string'
          ? d.props.lossColor
          : '#787B86';
    const tpBg = resolveOpaqueAxisTagColor(rawProfit, '#2962ff');
    const slOpaque = resolveOpaqueAxisTagColor(rawLoss, '#787b86');
    const isDefaultGreyLoss = slOpaque.toLowerCase() === '#787b86';
    const slBg = isDefaultGreyLoss ? '#b2b5be' : slOpaque;
    return [
      {
        drawingId: id,
        drawingType: rawType,
        price: p.target,
        bgColor: tpBg,
        textColor: getContrastTextColor(tpBg),
      },
      {
        drawingId: id,
        drawingType: rawType,
        price: p.entry,
        bgColor: '#787b86',
        textColor: '#ffffff',
      },
      {
        drawingId: id,
        drawingType: rawType,
        price: p.stop,
        bgColor: slBg,
        textColor: isDefaultGreyLoss ? '#0b0e14' : getContrastTextColor(slBg),
      },
    ];
  }

  let rawPrices: number[] = [];
  let zoneBull: boolean | null = null;
  let zoneSettings: { upColor?: unknown; downColor?: unknown } | null = null;

  if ((rawType === 'orderblock' || rawType === 'fairvaluegap') && proj) {
    try {
      const candles = typeof d.candles === 'function' ? d.candles(proj) : null;
      const formation =
        candles?.bars && typeof candles.at === 'number' && typeof d.formation === 'function'
          ? d.formation(candles.bars, candles.at)
          : null;
      if (
        formation &&
        typeof formation.top === 'number' &&
        Number.isFinite(formation.top) &&
        typeof formation.bottom === 'number' &&
        Number.isFinite(formation.bottom)
      ) {
        rawPrices = [
          Math.max(formation.top, formation.bottom),
          Math.min(formation.top, formation.bottom),
        ];
        zoneBull = typeof formation.bull === 'boolean' ? formation.bull : null;
        zoneSettings = typeof d.settings === 'function' ? d.settings() : null;
      }
    } catch {
      // Fall back to priceRange / anchors below
    }
  } else if (rawType === 'liquidity' && proj) {
    try {
      const st = typeof d.state === 'function' ? d.state(proj) : null;
      if (st && typeof st.price === 'number' && Number.isFinite(st.price)) {
        rawPrices = [st.price];
      }
    } catch {
      // Fall back to anchor price
    }
  }

  if (rawPrices.length === 0) {
    if (RANGE_MIN_MAX_AXIS_DRAWING_TYPES.has(rawType)) {
      const pr = typeof d.priceRange === 'function' ? d.priceRange() : null;
      if (
        pr &&
        typeof pr.max === 'number' &&
        Number.isFinite(pr.max) &&
        typeof pr.min === 'number' &&
        Number.isFinite(pr.min)
      ) {
        rawPrices = [Math.max(pr.max, pr.min), Math.min(pr.max, pr.min)];
      } else if (anchorPrices.length > 0) {
        rawPrices = [Math.max(...anchorPrices), Math.min(...anchorPrices)];
      }
    } else if (anchorPrices.length > 5) {
      rawPrices = [Math.max(...anchorPrices), Math.min(...anchorPrices)];
    } else {
      rawPrices = anchorPrices;
    }
  }

  const uniquePrices = deduplicateAxisPrices(rawPrices);
  if (uniquePrices.length === 0) return [];

  let preferredColor: unknown = d.style?.lineColor;
  if (rawType === 'datepricerange') {
    const isUp = anchorPrices.length >= 2 ? anchorPrices[1] >= anchorPrices[0] : true;
    preferredColor =
      typeof d.style?.lineColor === 'string' && d.style.lineColor.trim()
        ? d.style.lineColor
        : isUp
          ? '#10b981'
          : '#f43f5e';
  } else if (rawType === 'orderblock' || rawType === 'fairvaluegap') {
    const propsObj = d.props ?? zoneSettings ?? null;
    preferredColor =
      zoneBull === false
        ? (propsObj as { downColor?: unknown } | null)?.downColor ?? '#f43f5e'
        : (propsObj as { upColor?: unknown } | null)?.upColor ?? '#10b981';
  }

  let bgColor = resolveOpaqueAxisTagColor(preferredColor, '');
  if (!bgColor) {
    bgColor = resolveOpaqueAxisTagColor(d.style?.textColor, '');
  }
  if (!bgColor) {
    bgColor = resolveOpaqueAxisTagColor(d.style?.fillColor, '#2962ff');
  }
  const textColor = getContrastTextColor(bgColor);

  return uniquePrices.map((price) => ({
    drawingId: id,
    drawingType: rawType,
    price,
    bgColor,
    textColor,
  }));
}

/**
 * Resolves right price-axis badge metadata for **selected** user drawings (including `box`,
 * `hline`, `trendline`, Fibs, channels, and price-action tools). Unselected or hovered-only
 * drawings return no tags.
 */
export function resolveSelectedDrawingAxisTags(
  drawings: readonly SerializedDrawing[],
  selectedIds: readonly string[],
  options?: ResolveSelectedDrawingAxisTagsOptions
): SelectedDrawingAxisTag[] {
  if (!Array.isArray(drawings) || drawings.length === 0 || !Array.isArray(selectedIds) || selectedIds.length === 0) {
    return [];
  }

  const targetPaneId = options?.paneId ?? 'price';
  const excludeSet =
    options?.excludeDrawingIds instanceof Set
      ? options.excludeDrawingIds
      : Array.isArray(options?.excludeDrawingIds)
        ? new Set(options.excludeDrawingIds)
        : null;

  const selectedSet = new Set(selectedIds.filter((id) => typeof id === 'string' && id.length > 0));
  if (selectedSet.size === 0) return [];

  const tags: SelectedDrawingAxisTag[] = [];
  for (const d of drawings) {
    if (!d || !selectedSet.has(d.id) || excludeSet?.has(d.id)) continue;
    tags.push(...extractDrawingAxisTagsForItem(d as unknown as AxisDrawingLike, null, targetPaneId));
  }
  return tags;
}

/**
 * Reads selected drawings directly from Vela's live `UserDrawingController` so `box` corners,
 * trendline anchors, horizontal lines, Fib levels, and live drags reflect onto the right price
 * scale at 60fps strictly when selected.
 */
export function resolveLiveSelectedDrawingAxisTags(
  chart: unknown,
  fallbackSelectedIds?: readonly string[],
  options?: ResolveSelectedDrawingAxisTagsOptions
): SelectedDrawingAxisTag[] {
  const targetPaneId = options?.paneId ?? 'price';
  const excludeSet =
    options?.excludeDrawingIds instanceof Set
      ? options.excludeDrawingIds
      : Array.isArray(options?.excludeDrawingIds)
        ? new Set(options.excludeDrawingIds)
        : null;

  const native = getVelaNativeRenderer(chart);
  const ud = native?.userDrawings;
  if (ud && Array.isArray(ud.drawings)) {
    const st = ud.interaction?.state;
    const activeClones =
      st?.kind === 'pressed' && st.moved && Array.isArray(st.clones) && st.clones.length > 0
        ? st.clones
            .map((c) => c?.d as AxisDrawingLike | undefined)
            .filter((c): c is AxisDrawingLike => Boolean(c))
        : [];
    const pool = activeClones.length > 0 ? activeClones : (ud.drawings as unknown as AxisDrawingLike[]);
    const selectedList =
      activeClones.length > 0
        ? activeClones
            .map((c) => (typeof c.id === 'string' ? c.id : ''))
            .filter(Boolean)
        : ud.selectedIds instanceof Set
          ? Array.from(ud.selectedIds)
          : Array.isArray(ud.selectedIds)
            ? ud.selectedIds
            : fallbackSelectedIds ?? [];
    if (selectedList.length === 0) return [];

    const selectedSet = new Set(selectedList);
    const proj = ud.deps?.projector?.() ?? ud.interaction?.deps?.projector?.() ?? null;
    const tags: SelectedDrawingAxisTag[] = [];
    for (const d of pool) {
      const id = typeof d?.id === 'string' ? d.id : '';
      if (!id || !selectedSet.has(id) || excludeSet?.has(id)) continue;
      tags.push(...extractDrawingAxisTagsForItem(d, proj, targetPaneId));
    }
    return tags;
  }

  const drawingsApi = (chart as { drawings?: { all?: () => SerializedDrawing[] } } | null)?.drawings;
  if (drawingsApi && typeof drawingsApi.all === 'function' && fallbackSelectedIds?.length) {
    return resolveSelectedDrawingAxisTags(drawingsApi.all(), fallbackSelectedIds, options);
  }
  return [];
}

/**
 * Separates colliding vertical right-axis tag centers so adjacent badges (e.g. a narrow box's
 * top & bottom border prices) remain individually readable inside `[minY, maxY]`.
 */
export function spreadSelectedAxisTagPositions<T extends { y: number }>(
  items: readonly T[],
  minY: number,
  maxY: number,
  minSpacingPx = 19
): Array<T & { adjustedY: number }> {
  if (items.length === 0) return [];
  const lowBound = Math.min(minY, maxY);
  const highBound = Math.max(minY, maxY);
  const clamp = (v: number) => Math.max(lowBound, Math.min(highBound, v));

  const indexed = items.map((item, idx) => ({
    item,
    idx,
    adjustedY: clamp(item.y),
  }));
  indexed.sort((a, b) => (a.adjustedY !== b.adjustedY ? a.adjustedY - b.adjustedY : a.idx - b.idx));

  for (let i = 1; i < indexed.length; i += 1) {
    if (indexed[i].adjustedY < indexed[i - 1].adjustedY + minSpacingPx) {
      indexed[i].adjustedY = indexed[i - 1].adjustedY + minSpacingPx;
    }
  }

  const last = indexed.length - 1;
  if (indexed[last].adjustedY > highBound) {
    indexed[last].adjustedY = highBound;
    for (let i = last - 1; i >= 0; i -= 1) {
      if (indexed[i].adjustedY > indexed[i + 1].adjustedY - minSpacingPx) {
        indexed[i].adjustedY = indexed[i + 1].adjustedY - minSpacingPx;
      }
    }
  }

  const result = new Array<T & { adjustedY: number }>(items.length);
  for (const entry of indexed) {
    result[entry.idx] = {
      ...entry.item,
      adjustedY: clamp(entry.adjustedY),
    };
  }
  return result;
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

export interface ActiveHandleReadout {
  /** Plot-local X coordinate of the active handle/cursor */
  x: number;
  /** Plot-local Y coordinate of the active handle/cursor */
  y: number;
  /** Exact anchor price */
  price: number;
  /** Exact anchor timestamp in milliseconds */
  timeMs: number;
  /** Compact role label (e.g. ENTRY, SL, TP, FIB 1, PT 1, LEVEL) */
  roleLabel: string;
  /** Accent hex color for the role badge */
  accentColor: string;
  /** Optional % distance from Entry (for Long/Short SL & TP handles) */
  deltaPct: number | null;
}

/**
 * Resolves the live coordinate readout (exact price, timestamp, role label, and plot pixel)
 * while the user is actively moving any drawing handle (Long/Short Entry/SL/TP, Trendline,
 * Fib, Box, H-Line, etc.), moving a Long/Short position body, or placing a drawing.
 */
export function resolveActiveHandleReadout(chart: unknown): ActiveHandleReadout | null {
  const native = getVelaNativeRenderer(chart);
  const ud = native?.userDrawings;
  const interaction = ud?.interaction;
  const st = interaction?.state;
  if (!ud || !interaction || !st) return null;

  const proj = interaction.deps?.projector?.() ?? ud.deps?.projector?.() ?? null;
  if (!proj || typeof proj.xOf !== 'function' || typeof proj.yOf !== 'function') {
    return null;
  }

  const projectReadout = (
    anchor: PositionAnchorPoint | null | undefined,
    paneId: string,
    roleLabel: string,
    accentColor: string,
    deltaPct: number | null
  ): ActiveHandleReadout | null => {
    if (!anchor || !Number.isFinite(anchor.time) || !Number.isFinite(anchor.price)) return null;
    const x = proj.xOf?.(anchor.time);
    const y = proj.yOf?.(anchor.price, paneId);
    if (typeof x !== 'number' || !Number.isFinite(x) || typeof y !== 'number' || !Number.isFinite(y)) {
      return null;
    }
    return {
      x,
      y,
      price: anchor.price,
      timeMs: anchor.time,
      roleLabel,
      accentColor,
      deltaPct,
    };
  };

  // 1. Actively placing a drawing (Long/Short Entry or multi-point Fib / Harmonic handle)
  if (st.kind === 'placing' && st.draft) {
    const anchors = st.draft.anchors;
    const target =
      st.cursor ??
      (Array.isArray(anchors) && anchors.length > 0 ? anchors[anchors.length - 1] : null);
    if (!target) return null;
    const dtype = typeof st.draft.type === 'string' ? st.draft.type : '';
    const isPos = isVelaPositionType(dtype);
    const pointIndex = Math.max(0, (Array.isArray(anchors) ? anchors.length : 0) + (st.cursor ? 0 : -1));
    const roleLabel = isPos
      ? 'ENTRY'
      : dtype === 'hline' || dtype === 'hray'
        ? 'LEVEL'
        : isHarmonicOrPatternType(dtype)
          ? getHarmonicPointLabel(dtype, pointIndex)
          : isFibDrawingType(dtype)
            ? `FIB ${pointIndex + 1}`
            : `PT ${pointIndex + 1}`;
    const accentColor =
      dtype === VELA_SHORT_POSITION_TYPE
        ? '#f43f5e'
        : dtype === VELA_LONG_POSITION_TYPE
          ? '#10b981'
          : isHarmonicOrPatternType(dtype)
            ? '#a855f7'
            : '#00e0ff';
    return projectReadout(target, st.draft.paneId || 'price', roleLabel, accentColor, null);
  }

  // 2. Actively moving a drawing handle (or Long/Short body / Entry grab)
  if (st.kind === 'pressed' && typeof st.id === 'string') {
    const d = Array.isArray(ud.drawings)
      ? ud.drawings.find((item) => item?.id === st.id)
      : null;
    if (!d || d.locked === true) return null;
    const dtype = typeof d.type === 'string' ? d.type : '';
    const isPos = isVelaPositionType(dtype);
    const handle = typeof st.handle === 'number' ? st.handle : -1;

    const activeHandleDrag = st.moved === true && handle >= 0;
    const activePositionEntryGrab = isPos && (handle === 0 || handle === 3);
    const activePositionBodyDrag = isPos && st.moved === true && handle < 0;
    if (!activeHandleDrag && !activePositionEntryGrab && !activePositionBodyDrag) {
      return null;
    }

    const cloneDrawing = Array.isArray(st.clones) && st.clones.length > 0 ? st.clones[0]?.d : null;
    const anchors = (cloneDrawing?.anchors ?? d.anchors) as PositionAnchorPoint[] | undefined;
    if (!Array.isArray(anchors) || anchors.length === 0) return null;

    const paneId =
      typeof cloneDrawing?.paneId === 'string'
        ? cloneDrawing.paneId
        : typeof d.paneId === 'string'
          ? d.paneId
          : 'price';

    if (isPos && handle === 3 && anchors.length >= 3) {
      const rightTime = Math.max(anchors[1].time, anchors[2].time);
      const widthAnchor: PositionAnchorPoint = {
        time: rightTime,
        price: anchors[0].price,
      };
      return projectReadout(widthAnchor, paneId, 'WIDTH', '#00e0ff', null);
    }

    const anchorIndex = handle >= 0 && handle < anchors.length ? handle : 0;
    const target = anchors[anchorIndex] ?? anchors[0];

    let roleLabel = `PT ${anchorIndex + 1}`;
    let accentColor = '#00e0ff';
    let deltaPct: number | null = null;

    if (isPos) {
      const entryPrice = anchors[0]?.price;
      if (handle === 1) {
        roleLabel = 'SL';
        accentColor = '#f43f5e';
        if (Number.isFinite(entryPrice) && entryPrice > 0) {
          deltaPct = ((target.price - entryPrice) / entryPrice) * 100;
        }
      } else if (handle === 2) {
        roleLabel = 'TP';
        accentColor = '#10b981';
        if (Number.isFinite(entryPrice) && entryPrice > 0) {
          deltaPct = ((target.price - entryPrice) / entryPrice) * 100;
        }
      } else {
        roleLabel = 'ENTRY';
        accentColor = '#00e0ff';
      }
    } else if (dtype === 'hline' || dtype === 'hray') {
      roleLabel = 'LEVEL';
      accentColor = '#00e0ff';
    } else if (isHarmonicOrPatternType(dtype)) {
      roleLabel = getHarmonicPointLabel(dtype, anchorIndex);
      accentColor = '#a855f7';
      const refIdx = anchorIndex >= 2 ? anchorIndex - 1 : 0;
      const refPrice = anchors[refIdx]?.price;
      if (anchorIndex > 0 && Number.isFinite(refPrice) && refPrice > 0) {
        deltaPct = ((target.price - refPrice) / refPrice) * 100;
      }
    } else if (isFibDrawingType(dtype)) {
      roleLabel = `FIB ${anchorIndex + 1}`;
      accentColor = '#00e0ff';
      const basePrice = anchors[0]?.price;
      if (anchorIndex > 0 && Number.isFinite(basePrice) && basePrice > 0) {
        deltaPct = ((target.price - basePrice) / basePrice) * 100;
      }
    }

    return projectReadout(target, paneId, roleLabel, accentColor, deltaPct);
  }

  return null;
}

/**
 * Computes clamped, ergonomic viewport coordinates for the floating handle coordinate tooltip
 * so it tracks smoothly beside the crosshair without clipping off-screen or hiding under a fingertip.
 */
export function computeHandleReadoutPosition(input: {
  x: number;
  y: number;
  plotWidth: number;
  plotHeight: number;
  gutterWidth: number;
  tooltipWidth: number;
  tooltipHeight: number;
  isTouch: boolean;
}): { left: number; top: number } {
  const marginX = 6;
  const topMin = 42;
  const bottomMargin = 8;

  const w = Math.max(80, input.tooltipWidth);
  const h = Math.max(28, input.tooltipHeight);
  const maxLocalLeft = Math.max(marginX, input.plotWidth - w - marginX);

  // Prefer right of crosshair; flip left when approaching the right price axis
  let localLeft = input.x + 14;
  if (localLeft > maxLocalLeft) {
    localLeft = input.x - w - 14;
  }
  localLeft = Math.max(marginX, Math.min(maxLocalLeft, localLeft));

  // Prefer above crosshair (extra lift on touch so thumb doesn't cover the readout); flip below if near top HUD
  const aboveOffset = input.isTouch ? 44 : 14;
  const belowOffset = input.isTouch ? 28 : 14;
  const maxTop = Math.max(topMin, input.plotHeight - h - bottomMargin);
  let top = input.y - h - aboveOffset;
  if (top < topMin) {
    top = input.y + belowOffset;
  }
  top = Math.max(topMin, Math.min(maxTop, top));

  return {
    left: Math.round(input.gutterWidth + localLeft),
    top: Math.round(top),
  };
}

/**
 * Resolves the live crosshair coordinate `(x, y)` whenever the user is:
 * 1. Placing a Long or Short position drawing (crosshair guides Entry before release),
 * 2. Moving/dragging any drawing handle (`handle >= 0`) or Long/Short Position body (`handle < 0`), or
 * 3. Hovering with Long/Short armed while Magnet snaps to a candle OHLC point.
 *
 * Drives Vela's native crosshair layer on BOTH touch (Android/mobile) and desktop.
 */
export function resolveActivePositionCrosshair(
  chart: unknown
): { x: number; y: number; instant: boolean } | null {
  const readout = resolveActiveHandleReadout(chart);
  if (readout) {
    return { x: readout.x, y: readout.y, instant: true };
  }

  const native = getVelaNativeRenderer(chart);
  const ud = native?.userDrawings;
  const interaction = ud?.interaction;
  const st = interaction?.state;
  if (!ud || !interaction || !st) return null;

  // Desktop armed Long/Short with Magnet snap active on hover
  if (
    st.kind === 'idle' &&
    isVelaPositionType(ud.activeTool) &&
    interaction.snapAt?.point
  ) {
    const proj = interaction.deps?.projector?.() ?? ud.deps?.projector?.() ?? null;
    if (!proj || typeof proj.xOf !== 'function' || typeof proj.yOf !== 'function') {
      return null;
    }
    const x = proj.xOf(interaction.snapAt.point.time);
    const y = proj.yOf(interaction.snapAt.point.price, interaction.snapAt.paneId || 'price');
    if (typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)) {
      return { x, y, instant: true };
    }
  }

  return null;
}

export interface ResolvedVelaPaneAtY {
  id: string;
  kind: 'price' | 'study';
  bounds: { top: number; height: number };
  scale: { min?: number; max?: number; log?: boolean } | null;
}

/**
 * Resolves the visible (non-collapsed) Vela pane whose vertical bounds contain `y`
 * in plot-local CSS pixel coordinates (`0` = top of chart plot, `coords.height` = bottom of lowest pane).
 */
export function resolveVelaPaneAtY(
  panes: Map<string, VelaScenePaneLike> | Iterable<VelaScenePaneLike> | null | undefined,
  y: number
): ResolvedVelaPaneAtY | null {
  if (!panes || !Number.isFinite(y)) return null;
  const iter = panes instanceof Map ? panes.values() : panes;
  for (const p of iter) {
    if (!p || p.collapsed || !p.bounds) continue;
    const top = Number(p.bounds.top);
    const height = Number(p.bounds.height);
    if (!Number.isFinite(top) || !Number.isFinite(height) || height <= 0) continue;
    if (y >= top && y <= top + height) {
      const kind: 'price' | 'study' = p.kind === 'study' ? 'study' : 'price';
      return {
        id: String(p.id ?? (kind === 'study' ? 'study' : 'price')),
        kind,
        bounds: { top, height },
        scale: p.scale ?? null,
      };
    }
  }
  return null;
}

/**
 * Convenience wrapper that inspects Vela's live scene panes on `chart` to determine
 * whether vertical plot coordinate `y` falls inside the main price pane or a study sub-pane (e.g. Dual RSI).
 */
export function resolveVelaChartPaneAtY(chart: unknown, y: number): ResolvedVelaPaneAtY | null {
  const native = getVelaNativeRenderer(chart);
  return resolveVelaPaneAtY(native?.scene?.panes, y);
}

/**
 * Formats a study sub-pane crosshair readout value (e.g., Dual RSI 0..100, ATR, MACD)
 * with clean compact precision suited for right-axis crosshair pills.
 */
export function formatStudyCrosshairValue(
  value: number,
  scale?: { min?: number; max?: number } | null
): string {
  if (!Number.isFinite(value)) return '';
  const min = typeof scale?.min === 'number' ? scale.min : NaN;
  const max = typeof scale?.max === 'number' ? scale.max : NaN;
  const isBoundedOscillator =
    (Number.isFinite(min) && Number.isFinite(max) && min >= -20 && max <= 120) ||
    (!Number.isFinite(min) && !Number.isFinite(max) && value >= -20 && value <= 120);
  if (isBoundedOscillator) {
    return value.toFixed(1);
  }
  const abs = Math.abs(value);
  if (abs === 0) return '0.00';
  if (abs < 0.1) return value.toFixed(4);
  if (abs < 1) return value.toFixed(3);
  if (abs < 100) return value.toFixed(2);
  if (abs < 1000) return value.toFixed(1);
  return String(Math.round(value));
}

export interface MobileCrosshairRenderTarget {
  x: number;
  y: number;
  color?: string;
  style?: 'solid' | 'dashed' | 'dotted';
}

/**
 * Installs a silky exponential transition ease on Vela's native `CrosshairRenderer` so both
 * the vertical bar crosshair and horizontal price/study crosshair (plus their axis chips) smoothly
 * glide toward the cursor without lag or lingering on pointer leave.
 *
 * Also renders precision mobile long-press crosshairs directly on Vela's full-height `cursorCanvas`
 * so the vertical crosshair spans seamlessly and remains pixel-aligned through the main price pane
 * AND any enabled study sub-panes (such as the Dual RSI panel).
 */
export function installVelaCrosshairSmoothing(
  chart: unknown,
  options?: {
    tauMs?: number;
    onSmoothedPosition?: (pos: { x: number; y: number } | null) => void;
    onRenderPaneKind?: (paneKind: 'price' | 'study' | null) => void;
    getPinnedCrosshair?: () => { x?: number; y: number } | null;
    getOverrideCrosshair?: () => { x: number; y: number; instant?: boolean } | null;
    getMobileCrosshair?: () => MobileCrosshairRenderTarget | null;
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
    const scenePanes = (scene as { panes?: Map<string, VelaScenePaneLike> } | null | undefined)?.panes;

    // 1. Mobile long-press precision crosshair: render directly on Vela's full-height cursorCanvas
    //    so the vertical line spans pixel-aligned across BOTH the price pane and the RSI study pane.
    const mobileCh = options?.getMobileCrosshair?.() ?? null;
    if (
      mobileCh &&
      Number.isFinite(mobileCh.x) &&
      Number.isFinite(mobileCh.y) &&
      Number.isFinite(dataW) &&
      Number.isFinite(dataH) &&
      dataW > 0 &&
      dataH > 0
    ) {
      stopLoop();
      smoothed = null;
      lastFrameTs = 0;

      const xToLogical = coords.xToLogical as ((px: number) => number) | undefined;
      const logicalToX = coords.logicalToX as ((logical: number) => number) | undefined;
      const logical =
        typeof xToLogical === 'function' ? Math.round(xToLogical.call(coords, mobileCh.x)) : null;
      const snappedBarX =
        logical !== null && typeof logicalToX === 'function'
          ? logicalToX.call(coords, logical)
          : mobileCh.x;
      const cx = Math.max(0, Math.min(dataW, Number.isFinite(snappedBarX) ? snappedBarX : mobileCh.x));
      const cy = Math.max(0, Math.min(dataH, mobileCh.y));

      const matchedPane = resolveVelaPaneAtY(scenePanes, cy);
      options?.onRenderPaneKind?.(matchedPane?.kind ?? null);
      options?.onSmoothedPosition?.({ x: cx, y: cy });

      const ctx = crosshairLayer.ctx;
      const canvas = crosshairLayer.canvas;
      if (ctx && canvas) {
        const dpr =
          Number(coords?.dpr) || (typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
        const crispX = Math.round(cx) + 0.5;
        const crispY = Math.round(cy) + 0.5;
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.direction = 'ltr';
        ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
        ctx.strokeStyle = mobileCh.color || '#64748b';
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.85;
        if (mobileCh.style === 'solid') {
          ctx.setLineDash([]);
        } else if (mobileCh.style === 'dotted') {
          ctx.setLineDash([2, 3]);
        } else {
          ctx.setLineDash([4, 4]);
        }
        ctx.beginPath();
        // Vertical line spans full multi-pane height (price pane + RSI / study panes)
        ctx.moveTo(crispX, 0);
        ctx.lineTo(crispX, dataH);
        // Horizontal line at active cursor Y (inside price pane or RSI pane)
        ctx.moveTo(0, crispY);
        ctx.lineTo(dataW, crispY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        // Crisp center reticle
        ctx.fillStyle = '#10b981';
        ctx.beginPath();
        ctx.arc(crispX, crispY, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }
    }

    const override = options?.getOverrideCrosshair?.() ?? null;
    const validOverride =
      override &&
      Number.isFinite(override.x) &&
      Number.isFinite(override.y) &&
      override.x >= -1 &&
      override.x <= dataW + 1 &&
      override.y >= -1 &&
      override.y <= dataH + 1
        ? {
            x: Math.max(0, Math.min(dataW, override.x)),
            y: Math.max(0, Math.min(dataH, override.y)),
            instant: Boolean(override.instant),
          }
        : null;
    const pinned = options?.getPinnedCrosshair?.() ?? null;
    const ch = validOverride
      ? { x: validOverride.x, y: validOverride.y }
      : rawCh &&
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
      const extObj = external as { y?: number | null } | null;
      if (extObj && typeof extObj.y === 'number' && Number.isFinite(extObj.y)) {
        const extPane = resolveVelaPaneAtY(scenePanes, extObj.y);
        if (extPane) {
          options?.onRenderPaneKind?.(extPane.kind);
        }
      }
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

    // Vertical crosshair axis sticks magnetically to each individual candle center (zero X drift);
    // horizontal axis eases smoothly unless instant-locked during drawing handle edits or active chart drag.
    const isDraggingChart = Boolean(
      (native as { input?: { dragging?: boolean } }).input?.dragging
    );
    if (!smoothed || validOverride?.instant || isDraggingChart) {
      stopLoop();
      smoothed = { x: targetX, y: targetY };
    } else {
      const next = stepSmoothedCrosshair(
        { x: targetX, y: smoothed.y },
        { x: targetX, y: targetY },
        dtMs,
        tauMs
      );
      smoothed = { x: targetX, y: next.y };
      if (!next.settled) {
        scheduleStep();
      }
    }

    // Keep right-axis crosshair formatter paneKind synchronized with smoothed.y so crossing
    // between the price pane and the RSI study pane never formats RSI values with price decimals.
    const smoothedPane = resolveVelaPaneAtY(scenePanes, smoothed.y);
    if (smoothedPane) {
      options?.onRenderPaneKind?.(smoothedPane.kind);
    }

    options?.onSmoothedPosition?.(smoothed);

    // Delegate directly to Vela's native CrosshairRenderer with unmodified coords so the vertical
    // crosshair line & time chip snap magnetically to the exact individual candle center across all panes.
    const smoothScene = {
      ...scene,
      crosshair: { x: ch.x, y: smoothed.y },
    };

    origRender(smoothScene, coords, theme, separatorHoverY, external);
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

interface ResolvedPositionDrawingGeometry {
  paneId: string;
  x1: number;
  x2: number;
  boxW: number;
  ey: number;
  sy: number;
  ty: number;
  entryTimeMs: number | null;
  rightTimeMs: number | null;
  direction: PositionDirection;
  prices: { entry: number; stop: number; target: number };
  rect: { left: number; top: number; width: number; height: number };
  profitColor: string;
  lossColor: string;
  entryLineColor: string;
  fillOpacity: number;
  strokeW: number;
}

function resolvePositionDrawingGeometry(
  d: Record<string, unknown>,
  proj: VelaProjectionLike
): ResolvedPositionDrawingGeometry | null {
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
    const resolvedFn = d.resolved as (() => Array<{ time: number; price: number }> | null) | undefined;
    const rawAnchors =
      typeof resolvedFn === 'function'
        ? resolvedFn.call(d)
        : (d.anchors as Array<{ time: number; price: number }> | undefined);
    if (!Array.isArray(rawAnchors) || rawAnchors.length < 3) return null;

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
    if (!p0 || !p1 || !p2) return null;
    x1 = Math.min(p0[0], p1[0], p2[0]);
    x2 = Math.max(p0[0], p1[0], p2[0]);
    ey = p0[1];
    sy = p1[1];
    ty = p2[1];
  }

  const pricesFn = d.prices as (() => { entry: number; stop: number; target: number } | null) | undefined;
  const rawAnchors = d.anchors as Array<{ time: number; price: number }> | undefined;
  const prices =
    typeof pricesFn === 'function'
      ? pricesFn.call(d)
      : Array.isArray(rawAnchors) && rawAnchors.length >= 3
        ? {
            entry: rawAnchors[0].price,
            stop: rawAnchors[1].price,
            target: rawAnchors[2].price,
          }
        : null;
  if (
    !prices ||
    !Number.isFinite(prices.entry) ||
    !Number.isFinite(prices.stop) ||
    !Number.isFinite(prices.target)
  ) {
    return null;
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
  const propsObj = (d.props && typeof d.props === 'object' ? d.props : {}) as {
    profitColor?: string;
    lossColor?: string;
    fillOpacity?: number;
  };
  const profitColor =
    typeof d.profitColor === 'string' && d.profitColor.trim()
      ? d.profitColor.trim()
      : typeof propsObj.profitColor === 'string' && propsObj.profitColor.trim()
        ? propsObj.profitColor.trim()
        : '#2962FF';
  const lossColor =
    typeof d.lossColor === 'string' && d.lossColor.trim()
      ? d.lossColor.trim()
      : typeof propsObj.lossColor === 'string' && propsObj.lossColor.trim()
        ? propsObj.lossColor.trim()
        : '#787B86';
  const entryLineColor =
    typeof styleObj.lineColor === 'string' && styleObj.lineColor.trim()
      ? styleObj.lineColor.trim()
      : '#787B86';
  const fillOpacity =
    typeof d.fillOpacity === 'number' && Number.isFinite(d.fillOpacity)
      ? d.fillOpacity
      : typeof propsObj.fillOpacity === 'number' && Number.isFinite(propsObj.fillOpacity)
        ? propsObj.fillOpacity
        : 0.16;
  const strokeW =
    typeof styleObj.lineWidth === 'number' && Number.isFinite(styleObj.lineWidth)
      ? Math.max(1, styleObj.lineWidth)
      : typeof d.strokeWidth === 'number' && Number.isFinite(d.strokeWidth)
        ? Math.max(1, d.strokeWidth)
        : 1;

  const resolvedFn = d.resolved as (() => Array<{ time: number; price: number }> | null) | undefined;
  const resolvedAnchors =
    typeof resolvedFn === 'function'
      ? resolvedFn.call(d)
      : (d.anchors as Array<{ time: number; price: number }> | undefined);
  const entryTimeMs =
    Array.isArray(resolvedAnchors) && resolvedAnchors.length >= 3 && Number.isFinite(resolvedAnchors[0]?.time)
      ? resolvedAnchors[0].time
      : null;
  const rightTimeMs =
    Array.isArray(resolvedAnchors) &&
    resolvedAnchors.length >= 3 &&
    Number.isFinite(resolvedAnchors[1]?.time) &&
    Number.isFinite(resolvedAnchors[2]?.time)
      ? Math.max(resolvedAnchors[1].time, resolvedAnchors[2].time)
      : null;
  const direction: PositionDirection =
    d.type === VELA_LONG_POSITION_TYPE
      ? 'long'
      : d.type === VELA_SHORT_POSITION_TYPE
        ? 'short'
        : prices.target >= prices.entry
          ? 'long'
          : 'short';

  return {
    paneId,
    x1,
    x2,
    boxW,
    ey,
    sy,
    ty,
    entryTimeMs,
    rightTimeMs,
    direction,
    prices,
    rect,
    profitColor,
    lossColor,
    entryLineColor,
    fillOpacity,
    strokeW,
  };
}

function resolvePositionProgressForDrawing(
  geom: ResolvedPositionDrawingGeometry,
  ctxData: VelaPositionPaintContext
): PositionPriceProgress | null {
  if (
    geom.entryTimeMs === null ||
    geom.rightTimeMs === null ||
    !Array.isArray(ctxData.candles) ||
    ctxData.candles.length === 0
  ) {
    return null;
  }
  return computePositionPriceProgress({
    direction: geom.direction,
    entryTimeMs: geom.entryTimeMs,
    rightTimeMs: geom.rightTimeMs,
    entryPrice: geom.prices.entry,
    stopPrice: geom.prices.stop,
    targetPrice: geom.prices.target,
    candles: ctxData.candles,
    livePrice: ctxData.livePrice,
  });
}

function paintPositionDetailPills(
  ctx: CanvasRenderingContext2D,
  d: Record<string, unknown>,
  geom: ResolvedPositionDrawingGeometry,
  getContext: () => VelaPositionPaintContext,
  progressOverride?: PositionPriceProgress | null
): void {
  const { x1, boxW, ey, sy, ty, prices, rect, profitColor, lossColor } = geom;
  const paintCtx = getContext();
  const { priceScale, tickSize } = paintCtx;
  const progress =
    progressOverride !== undefined
      ? progressOverride
      : resolvePositionProgressForDrawing(geom, paintCtx);
  const effectiveLivePrice =
    progress && progress.status !== 'pending'
      ? progress.endPrice
      : paintCtx.livePrice;
  const propsObj = (d.props && typeof d.props === 'object' ? d.props : {}) as {
    accountBalance?: number;
    riskPercent?: number;
    showTargetLabel?: boolean;
    showStopLabel?: boolean;
    showHeader?: boolean;
    showLossSize?: boolean;
  };
  const accountBalance =
    typeof d.accountBalance === 'number'
      ? d.accountBalance
      : typeof propsObj.accountBalance === 'number'
        ? propsObj.accountBalance
        : 5000;
  const riskPercent =
    typeof d.riskPercent === 'number'
      ? d.riskPercent
      : typeof propsObj.riskPercent === 'number'
        ? propsObj.riskPercent
        : 1;

  const badges = formatPositionBadges({
    entryPrice: prices.entry,
    stopPrice: prices.stop,
    targetPrice: prices.target,
    priceScale,
    tickSize,
    livePrice: effectiveLivePrice,
    accountBalance,
    riskPercent,
  });

  const textObj = (d.text && typeof d.text === 'object' ? d.text : null) as {
    size?: string;
  } | null;
  const namedSize = textObj?.size === 'small' ? 10 : textObj?.size === 'large' ? 13 : 11;
  const fontSize =
    typeof d.fontSize === 'number' && Number.isFinite(d.fontSize)
      ? Math.max(10, Math.min(14, d.fontSize))
      : namedSize;
  const fontFamily = "'JetBrains Mono', monospace";

  ctx.save();
  ctx.font = `700 ${fontSize}px ${fontFamily}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const pillH = Math.round(fontSize + 10);
  const pillPadX = 8;
  const maxX = rect.left + rect.width;

  const showTarget = d.showTargetLabel !== false && propsObj.showTargetLabel !== false;
  const showStop = d.showStopLabel !== false && propsObj.showStopLabel !== false;
  const showCenter =
    (d.showHeader !== false && propsObj.showHeader !== false) ||
    (d.showLossSize !== false && propsObj.showLossSize !== false);

  // 1. Target Pill (outside Target edge ty): TP points from Entry, %, ticks, balance
  if (showTarget) {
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

  // 2. Stop Pill (outside Stop edge sy): SL points from Entry, %, ticks, balance
  if (showStop) {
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
  if (showCenter) {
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

  ctx.restore();
}

/**
 * Installs Sentinel's TradingView-style Long/Short (`position`) painter onto Vela's
 * internal `DrawingPainter` and hooks `userDrawings.render` so right price-axis badges
 * (TP, Entry, SL), selected detail pills (R:R, TP/SL points & %), and live Entry crosshair
 * track at 60fps during placement, click, drag, and viewport changes.
 */
export function installVelaPositionPainter(
  chart: unknown,
  getContext: () => VelaPositionPaintContext,
  onDrawingsRender?: () => void
): void {
  const native = getVelaNativeRenderer(chart);
  const userDrawings = native?.userDrawings;

  if (!userDrawings) return;

  const painter = userDrawings.painter;
  const paintedDetailsOnTopCtx = new Set<string>();

  if (typeof userDrawings.render === 'function') {
    const origRender = userDrawings.render.bind(userDrawings);
    let hadPositionCrosshair = false;
    userDrawings.render = () => {
      paintedDetailsOnTopCtx.clear();
      origRender();

      // Vela interleaves default zIndex drawings beneath the candle layer and only paints
      // anchor highlight dots on userDrawings.ctx when clicked (unless actively lifted/dragged).
      // Ensure clicked/selected Long & Short position drawings ALWAYS paint their detail pills
      // (R:R, TP points/%, SL points/%) on the top userDrawings canvas above candles!
      const topCtx = userDrawings.ctx;
      const allDrawings = userDrawings.drawings;
      if (topCtx && Array.isArray(allDrawings) && allDrawings.length > 0) {
        const proj =
          userDrawings.deps?.projector?.() ?? userDrawings.interaction?.deps?.projector?.() ?? null;
        if (proj) {
          for (const d of allDrawings) {
            if (
              !d ||
              d.visible === false ||
              !isVelaPositionType(typeof d.type === 'string' ? d.type : null)
            ) {
              continue;
            }
            const id = typeof d.id === 'string' ? d.id : '';
            if (!id || paintedDetailsOnTopCtx.has(id)) continue;
            const showText =
              d.showText !== undefined
                ? d.showText
                : (d.props as Record<string, unknown> | undefined)?.showText;
            if (
              shouldRenderPositionDetails(id, showText, painter?.targets, userDrawings.selectedIds)
            ) {
              const geom = resolvePositionDrawingGeometry(d, proj);
              if (geom) {
                paintPositionDetailPills(topCtx, d, geom, getContext);
                paintedDetailsOnTopCtx.add(id);
              }
            }
          }
        }
      }

      onDrawingsRender?.();
      const activeCrosshair = resolveActivePositionCrosshair(chart);
      if (activeCrosshair) {
        hadPositionCrosshair = true;
        try {
          native.renderCrosshairLayer?.();
        } catch {
          // Safe guard
        }
      } else if (hadPositionCrosshair) {
        hadPositionCrosshair = false;
        try {
          native.renderCrosshairLayer?.();
        } catch {
          // Safe guard
        }
      }
    };
  }

  if (!painter || typeof painter.paintPosition !== 'function') return;

  // Paint TradingView-style handles for Long/Short position drawings:
  // Handle 0 (Left Entry) = circle; Handles 1 (Left SL), 2 (Left TP), 3 (Right Entry width) = crisp rounded squares
  if (typeof painter.paintHighlights === 'function') {
    const origPaintHighlights = painter.paintHighlights.bind(painter);
    painter.paintHighlights = (ctx, drawings, proj, highlightIds) => {
      if (!highlightIds || highlightIds.size === 0) return;
      const nonPositionIds = new Set<string>();
      const positionDrawings: Array<Record<string, unknown>> = [];
      for (const d of drawings) {
        const id = typeof d?.id === 'string' ? d.id : '';
        if (!d || d.visible === false || !id || !highlightIds.has(id)) continue;
        if (isVelaPositionType(typeof d.type === 'string' ? d.type : null)) {
          positionDrawings.push(d);
        } else {
          nonPositionIds.add(id);
        }
      }
      if (nonPositionIds.size > 0) {
        origPaintHighlights(ctx, drawings, proj, nonPositionIds);
      }
      for (const d of positionDrawings) {
        const drawHandles = () => {
          const handleFn = d.handlePoints as
            | ((p: VelaProjectionLike) => Array<[number, number]>)
            | undefined;
          const pts = typeof handleFn === 'function' ? handleFn.call(d, proj) : [];
          if (!Array.isArray(pts) || pts.length === 0) return;
          ctx.save();
          ctx.setLineDash([]);
          ctx.lineWidth = 2;
          ctx.fillStyle = '#090d16';
          ctx.strokeStyle = '#2962FF';
          for (let i = 0; i < pts.length; i += 1) {
            const [hx, hy] = pts[i];
            if (!Number.isFinite(hx) || !Number.isFinite(hy)) continue;
            if (i === 0) {
              ctx.beginPath();
              ctx.arc(hx, hy, 5.5, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
            } else {
              const size = 11;
              drawRoundRectPath(ctx, hx - size / 2, hy - size / 2, size, size, 3);
              ctx.fill();
              ctx.stroke();
            }
          }
          ctx.restore();
        };
        if (typeof painter.paintClipped === 'function') {
          painter.paintClipped(ctx, d, proj, drawHandles);
        } else {
          drawHandles();
        }
      }
    };
  }

  painter.paintPosition = (ctx, d, proj, _theme) => {
    const geom = resolvePositionDrawingGeometry(d, proj);
    if (!geom) return;

    const { paneId, x1, x2, boxW, ey, sy, ty, profitColor, lossColor, entryLineColor, fillOpacity, strokeW } =
      geom;
    const paintCtx = getContext();
    const progress = resolvePositionProgressForDrawing(geom, paintCtx);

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

    // Price-movement-synced active trade progress band + live dashed diagonal arrow (TradingView style)
    if (
      progress &&
      progress.status !== 'pending' &&
      typeof proj.xOf === 'function' &&
      typeof proj.yOf === 'function'
    ) {
      const rawStartX = proj.xOf(progress.entryTimeMs);
      const rawEndX = proj.xOf(progress.endTimeMs);
      const rawEndY = proj.yOf(progress.endPrice, paneId);
      if (Number.isFinite(rawStartX) && Number.isFinite(rawEndX) && rawEndY !== null && Number.isFinite(rawEndY)) {
        const startX = Math.max(x1, Math.min(x2, rawStartX));
        const endX = Math.max(startX, Math.min(x2, rawEndX));
        const minBoxY = Math.min(sy, ty);
        const maxBoxY = Math.max(sy, ty);
        const endY = Math.max(minBoxY, Math.min(maxBoxY, rawEndY));

        // Active trade execution highlight column between entry touch bar and current/exit bar
        const bandW = Math.max(2, endX - startX);
        const inProfitSide =
          progress.status === 'target' ||
          (progress.status === 'open' && progress.pnlPoints >= 0);
        ctx.save();
        ctx.globalAlpha = baseAlpha * Math.min(0.32, fillOpacity * 0.68);
        ctx.fillStyle = inProfitSide ? profitColor : lossColor;
        if (inProfitSide) {
          ctx.fillRect(startX, pTop, bandW, pH);
        } else {
          ctx.fillRect(startX, lTop, bandW, lH);
        }
        ctx.restore();

        // Live price-movement-synced dashed diagonal arrow from (entryTouchX, ey) to (endX, endY)
        const dx = endX - startX;
        const dy = endY - ey;
        const dist = Math.hypot(dx, dy);
        if (dist >= 3) {
          ctx.save();
          ctx.globalAlpha = baseAlpha * 0.82;
          ctx.strokeStyle = 'rgba(203, 213, 225, 0.85)';
          ctx.lineWidth = 1.25;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(startX, ey);
          ctx.lineTo(endX, endY);
          ctx.stroke();

          // Crisp open chevron arrowhead at (endX, endY) matching TradingView
          if (dist >= 7) {
            const angle = Math.atan2(dy, dx);
            const headLen = Math.min(9, Math.max(5.5, dist * 0.22));
            const spread = Math.PI / 6;
            ctx.setLineDash([]);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ctx.moveTo(endX - headLen * Math.cos(angle - spread), endY - headLen * Math.sin(angle - spread));
            ctx.lineTo(endX, endY);
            ctx.lineTo(endX - headLen * Math.cos(angle + spread), endY - headLen * Math.sin(angle + spread));
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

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

    // Crisp horizontal Entry line
    ctx.setLineDash([]);
    ctx.strokeStyle = entryLineColor;
    ctx.lineWidth = Math.max(1.2, strokeW);
    ctx.beginPath();
    ctx.moveTo(x1, ey);
    ctx.lineTo(x1 + boxW, ey);
    ctx.stroke();

    const showText =
      d.showText !== undefined
        ? d.showText
        : (d.props as Record<string, unknown> | undefined)?.showText;
    if (
      shouldRenderPositionDetails(d.id, showText, painter.targets, userDrawings.selectedIds)
    ) {
      paintPositionDetailPills(ctx, d, geom, getContext, progress);
      if (ctx === userDrawings.ctx && typeof d.id === 'string') {
        paintedDetailsOnTopCtx.add(d.id);
      }
    }

    ctx.restore();
  };
}

export const FLOATING_TOOLBAR_POS_STORAGE_KEY = 'sentinel_vela_dpop_pos_v1';

export interface SavedFloatingToolbarPosition {
  xRatio: number;
  yRatio: number;
  leftPx: number;
  topPx: number;
}

export function loadSavedFloatingToolbarPosition(
  storage?: Pick<Storage, 'getItem'> | null
): SavedFloatingToolbarPosition | null {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined' && window.localStorage
          ? window.localStorage
          : null;
    if (!store) return null;
    const raw = store.getItem(FLOATING_TOOLBAR_POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedFloatingToolbarPosition>;
    const leftPx = Number(parsed.leftPx);
    const topPx = Number(parsed.topPx);
    const xRatio = Number(parsed.xRatio);
    const yRatio = Number(parsed.yRatio);
    if (!Number.isFinite(leftPx) || !Number.isFinite(topPx)) return null;
    return {
      xRatio: Number.isFinite(xRatio) ? Math.max(0, Math.min(1, xRatio)) : 0,
      yRatio: Number.isFinite(yRatio) ? Math.max(0, Math.min(1, yRatio)) : 0,
      leftPx,
      topPx,
    };
  } catch {
    return null;
  }
}

export function saveFloatingToolbarPosition(
  pos: SavedFloatingToolbarPosition,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined' && window.localStorage
          ? window.localStorage
          : null;
    if (!store) return;
    store.setItem(
      FLOATING_TOOLBAR_POS_STORAGE_KEY,
      JSON.stringify({
        xRatio: Math.max(0, Math.min(1, Number(pos.xRatio) || 0)),
        yRatio: Math.max(0, Math.min(1, Number(pos.yRatio) || 0)),
        leftPx: Math.round(Number(pos.leftPx) || 0),
        topPx: Math.round(Number(pos.topPx) || 0),
      })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSavedFloatingToolbarPosition(
  storage?: Pick<Storage, 'removeItem'> | null
): void {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined' && window.localStorage
          ? window.localStorage
          : null;
    store?.removeItem(FLOATING_TOOLBAR_POS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function resolveFloatingToolbarPosition(params: {
  saved: SavedFloatingToolbarPosition | null;
  anchor?: { x: number; y: number; w: number; h: number } | null;
  hostWidth: number;
  hostHeight: number;
  popupWidth: number;
  popupHeight: number;
  isMobile?: boolean;
}): { left: number; top: number; fromSaved: boolean } {
  const {
    saved,
    anchor,
    hostWidth,
    hostHeight,
    popupWidth,
    popupHeight,
    isMobile = false,
  } = params;

  const minMargin = isMobile ? 8 : 6;
  const minTop = isMobile ? 42 : 6;
  const maxLeft = Math.max(minMargin, hostWidth - popupWidth - minMargin);
  const maxTop = Math.max(minTop, hostHeight - popupHeight - minMargin);

  if (saved) {
    const availW = Math.max(0, hostWidth - popupWidth);
    const availH = Math.max(0, hostHeight - popupHeight);
    const rawLeft =
      Number.isFinite(saved.xRatio) && availW > 0
        ? Math.round(saved.xRatio * availW)
        : saved.leftPx;
    const rawTop =
      Number.isFinite(saved.yRatio) && availH > 0
        ? Math.round(saved.yRatio * availH)
        : saved.topPx;
    return {
      left: Math.round(Math.max(minMargin, Math.min(maxLeft, rawLeft))),
      top: Math.round(Math.max(minTop, Math.min(maxTop, rawTop))),
      fromSaved: true,
    };
  }

  const a = anchor ?? { x: hostWidth / 2, y: minTop + popupHeight + 12, w: 0, h: 0 };
  const rawLeft = a.x + a.w / 2 - popupWidth / 2;
  let rawTop = a.y - popupHeight - 10;
  if (rawTop < minTop) {
    rawTop = a.y + a.h + 10;
  }

  return {
    left: Math.round(Math.max(minMargin, Math.min(maxLeft, rawLeft))),
    top: Math.round(Math.max(minTop, Math.min(maxTop, rawTop))),
    fromSaved: false,
  };
}

/**
 * Fixes Vela's Text (`text`) drawing placement and inline editing on both desktop and mobile:
 * 1. Seeds non-empty placeholder text ("Text") on newly placed TextLabel drawings so a focus/blur
 *    race during pointer release never auto-deletes the drawing before the user can type.
 * 2. Hardens the inline <textarea> with high-contrast dark styling, touch-friendly sizing,
 *    event isolation (so global shortcuts & canvas pointer events never steal focus/keystrokes),
 *    and a brief post-open focus-guard so pointerup on the chart canvas doesn't immediately close it.
 * 3. Makes the floating drawing settings bar (`.vela-dpop`) freely movable and persists its saved
 *    location across all drawings.
 */
export function installVelaTextDrawingFix(chart: unknown): () => void {
  const native = getVelaNativeRenderer(chart) as
    | (VelaNativeRendererLike & {
        userDrawings?: VelaNativeRendererLike['userDrawings'] & {
          textEditor?: { el: HTMLTextAreaElement; id: string; initial: string; stored: string } | null;
          editTextInline?: (id: string) => void;
          finishTextEditor?: (commit: boolean) => void;
          closeTextEditor?: () => void;
          layoutTextEditor?: () => void;
          inlineEditorCss?: (d: Record<string, unknown>, value: string) => string | null;
          storeText?: (value: string) => void;
          emit?: (intent: Record<string, unknown>) => void;
          editedDrawing?: (id: string) => Record<string, unknown> | null;
          openSettings?: (id: string) => void;
          onResize?: () => void;
          clearTransient?: () => void;
          dblClick?: (x: number, y: number) => boolean;
          onScreen?: () => Array<Record<string, unknown>>;
          interaction?: {
            state?: { kind?: string; moved?: boolean; px?: number; py?: number };
            move?: (x: number, y: number, snap?: string, shift2?: boolean) => void;
            isPlacing?: () => boolean;
          };
          popup?: {
            el?: HTMLElement | null;
            isOpen?: () => boolean;
            isOwnChrome?: (node: unknown) => boolean;
            position?: (anchor?: { x: number; y: number; w: number; h: number } | null) => void;
            panel?: {
              isOpen?: () => boolean;
            } | null;
          };
        };
      })
    | null;

  const ud = native?.userDrawings;
  if (!ud) return () => {};

  const origEmit = typeof ud.emit === 'function' ? ud.emit.bind(ud) : null;
  const origEditTextInline = typeof ud.editTextInline === 'function' ? ud.editTextInline.bind(ud) : null;
  const origFinishTextEditor = typeof ud.finishTextEditor === 'function' ? ud.finishTextEditor.bind(ud) : null;
  const origCloseTextEditor = typeof ud.closeTextEditor === 'function' ? ud.closeTextEditor.bind(ud) : null;
  const origLayoutTextEditor = typeof ud.layoutTextEditor === 'function' ? ud.layoutTextEditor.bind(ud) : null;
  const origInlineEditorCss = typeof ud.inlineEditorCss === 'function' ? ud.inlineEditorCss.bind(ud) : null;
  const origEditedDrawing = typeof ud.editedDrawing === 'function' ? ud.editedDrawing.bind(ud) : null;
  const origOnResize = typeof ud.onResize === 'function' ? ud.onResize.bind(ud) : null;
  const origClearTransient = typeof ud.clearTransient === 'function' ? ud.clearTransient.bind(ud) : null;
  const origDblClick = typeof ud.dblClick === 'function' ? ud.dblClick.bind(ud) : null;
  const origPopupPosition =
    ud.popup && typeof ud.popup.position === 'function' ? ud.popup.position.bind(ud.popup) : null;
  const origPopupIsOwnChrome =
    ud.popup && typeof ud.popup.isOwnChrome === 'function' ? ud.popup.isOwnChrome.bind(ud.popup) : null;
  const interaction = ud.interaction;
  const origInteractionDown =
    interaction && typeof interaction.down === 'function' ? interaction.down.bind(interaction) : null;
  const origInteractionMove =
    interaction && typeof interaction.move === 'function' ? interaction.move.bind(interaction) : null;
  const origInteractionUp =
    interaction && typeof interaction.up === 'function' ? interaction.up.bind(interaction) : null;
  const origInteractionCancel =
    interaction && typeof interaction.cancel === 'function' ? interaction.cancel.bind(interaction) : null;

  let editorOpenedAt = 0;
  let lastEditorInteractionAt = 0;
  let doneBtnEl: HTMLButtonElement | null = null;

  const removeDoneButton = () => {
    if (doneBtnEl) {
      try {
        doneBtnEl.remove();
      } catch {
        // Safe guard
      }
      doneBtnEl = null;
    }
  };

  const applyTextEditorChrome = (ta: HTMLTextAreaElement) => {
    ta.classList.add('sentinel-vela-text-editor');
    ta.style.zIndex = '42';
    ta.style.pointerEvents = 'auto';
    ta.style.minWidth = '132px';
    ta.style.minHeight = '36px';
    ta.style.padding = '6px 9px';
    ta.style.background = 'rgba(12, 19, 38, 0.97)';
    ta.style.border = '1.5px solid #00c8ff';
    ta.style.borderRadius = '6px';
    ta.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.65)';
    if (!ta.style.color || ta.style.color === 'transparent') {
      ta.style.color = '#f8fafc';
    }
    if (isCoarseTouchViewport()) {
      const curPx = parseFloat(ta.style.fontSize) || 14;
      if (curPx < 16) ta.style.fontSize = '16px';
    }

    // Clamp inline editor inside the visible chart plot so mobile keyboard resize or edge placement
    // never clips the textarea off-screen or behind the right price axis.
    const host = ta.parentElement;
    if (host) {
      const hostW = host.clientWidth || 0;
      const hostH = host.clientHeight || 0;
      if (hostW > 40 && hostH > 40) {
        const curW = Math.max(132, parseFloat(ta.style.width) || ta.offsetWidth || 140);
        const curH = Math.max(36, parseFloat(ta.style.height) || ta.offsetHeight || 38);
        const curL = parseFloat(ta.style.left);
        const curT = parseFloat(ta.style.top);
        const clampedW = Math.min(curW, Math.max(120, hostW - 16));
        if (curW > clampedW) {
          ta.style.width = `${Math.round(clampedW)}px`;
        }
        if (Number.isFinite(curL)) {
          const clampedL = Math.max(8, Math.min(hostW - clampedW - 8, curL));
          ta.style.left = `${Math.round(clampedL)}px`;
        }
        if (Number.isFinite(curT)) {
          const minTop = isCoarseTouchViewport() ? 38 : 8;
          const clampedT = Math.max(minTop, Math.min(hostH - curH - 8, curT));
          ta.style.top = `${Math.round(clampedT)}px`;
        }
      }
    }
  };

  const syncDoneButton = (ta: HTMLTextAreaElement) => {
    if (typeof document === 'undefined') return;
    const host = ta.parentElement;
    if (!host) return;
    if (!doneBtnEl || doneBtnEl.parentElement !== host) {
      removeDoneButton();
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = 'Done';
      btn.className = 'sentinel-vela-text-done';
      btn.dataset.testid = 'sentinel-text-editor-done';
      const stopAndCommit = (ev: Event) => {
        ev.preventDefault();
        ev.stopPropagation();
        lastEditorInteractionAt = 0;
        editorOpenedAt = 0;
        try {
          ud.finishTextEditor?.(true);
        } catch {
          // Safe guard
        }
      };
      btn.addEventListener('pointerdown', stopAndCommit);
      btn.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      });
      btn.addEventListener('touchstart', (ev) => ev.stopPropagation(), { passive: true });
      btn.addEventListener('click', stopAndCommit);
      host.appendChild(btn);
      doneBtnEl = btn;
    }

    const leftPx = parseFloat(ta.style.left) || 8;
    const topPx = parseFloat(ta.style.top) || 38;
    const widthPx = Math.max(132, parseFloat(ta.style.width) || ta.offsetWidth || 132);
    const heightPx = Math.max(36, parseFloat(ta.style.height) || ta.offsetHeight || 36);
    const hostW = host.clientWidth || 320;
    const hostH = host.clientHeight || 240;
    const btnW = 54;
    const btnH = 24;
    const preferredTop = topPx - btnH - 4;
    const finalTop = preferredTop >= 6 ? preferredTop : Math.min(hostH - btnH - 6, topPx + heightPx + 4);
    const finalLeft = Math.max(6, Math.min(hostW - btnW - 6, leftPx + widthPx - btnW));
    doneBtnEl.style.left = `${Math.round(finalLeft)}px`;
    doneBtnEl.style.top = `${Math.round(finalTop)}px`;
  };

  // Immediately seed cursor + live Entry crosshair on pointerdown when placing Long/Short
  // or grabbing the Entry handle on an existing Long/Short drawing.
  if (interaction && origInteractionDown) {
    interaction.down = (x: number, y: number, mode?: string, shift2?: boolean, mod?: boolean) => {
      origInteractionDown(x, y, mode, shift2, mod);
      const st = interaction.state;
      if (
        st?.kind === 'placing' &&
        st.draft &&
        isVelaPositionType(st.draft.type) &&
        Array.isArray(st.draft.anchors) &&
        st.draft.anchors.length > 0
      ) {
        st.cursor = st.draft.anchors[st.draft.anchors.length - 1];
        try {
          ud.render?.();
          native?.renderCrosshairLayer?.();
        } catch {
          // Safe guard
        }
      } else if (st?.kind === 'pressed' && (st.handle === 0 || st.handle === 3)) {
        try {
          native?.renderCrosshairLayer?.();
        } catch {
          // Safe guard
        }
      }
    };
  }

  // On mobile/coarse pointers, ignore micro finger jitter on body taps (<= 12px) so taps open
  // settings cleanly, while keeping handle drags (Entry/SL/TP) crisp (<= 4px).
  // During Long/Short placement, keep draft.anchors[0] synced to the live cursor so the Entry
  // handle dot and live crosshair move together without leaving a stale touchdown marker.
  if (interaction && origInteractionMove) {
    interaction.move = (x: number, y: number, snap?: string, shift2?: boolean) => {
      const st = interaction.state;
      const deadzonePx = typeof st?.handle === 'number' && st.handle >= 0 ? 4 : 12;
      if (
        isCoarseTouchViewport() &&
        st?.kind === 'pressed' &&
        !st.moved &&
        typeof st.px === 'number' &&
        typeof st.py === 'number' &&
        Math.hypot(x - st.px, y - st.py) <= deadzonePx
      ) {
        return;
      }
      origInteractionMove(x, y, snap, shift2);
      const after = interaction.state;
      if (
        after?.kind === 'placing' &&
        after.draft &&
        isVelaPositionType(after.draft.type) &&
        after.cursor
      ) {
        after.draft.anchors = [after.cursor];
        try {
          ud.render?.();
        } catch {
          // Safe guard
        }
      }
    };
  }

  if (interaction && origInteractionUp) {
    interaction.up = (x: number, y: number) => {
      origInteractionUp(x, y);
      try {
        native?.renderCrosshairLayer?.();
      } catch {
        // Safe guard
      }
    };
  }

  if (interaction && origInteractionCancel) {
    interaction.cancel = () => {
      const cancelled = origInteractionCancel();
      try {
        native?.renderCrosshairLayer?.();
      } catch {
        // Safe guard
      }
      return cancelled;
    };
  }

  // Keep floating settings toolbar (.vela-dpop) freely movable and anchored to its user-saved location
  // across all drawings (instead of being stuck to each drawing's anchor box).
  const attachFloatingToolbarDragHandler = (el: HTMLElement) => {
    if (el.getAttribute('data-sentinel-dpop-movable') === '1') return;
    el.setAttribute('data-sentinel-dpop-movable', '1');

    const grip = el.querySelector('.vela-dpop-grip') as HTMLElement | null;
    if (grip) {
      grip.title = 'Drag to move floating toolbar (location is saved for next drawings)';
      grip.style.cursor = 'grab';
      grip.style.touchAction = 'none';
    }

    let dragState: {
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startLeft: number;
      startTop: number;
    } | null = null;

    const onPointerDownCapture = (ev: PointerEvent) => {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      const target = ev.target as HTMLElement | null;
      if (!target) return;

      const isGrip = Boolean(target.closest('.vela-dpop-grip'));
      const isInteractiveControl =
        !isGrip &&
        Boolean(
          target.closest(
            'button, input, select, textarea, a, [role="button"], .vela-dpop-btn, [data-slot]'
          )
        );
      if (isInteractiveControl) return;

      // Take over drag handling from Vela's non-persisting grip listener so coordinates are clamped & saved
      ev.preventDefault();
      ev.stopImmediatePropagation();

      const host = el.parentElement;
      const hostRect = host?.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const curLeft =
        Number.isFinite(parseFloat(el.style.left))
          ? parseFloat(el.style.left)
          : hostRect
            ? elRect.left - hostRect.left
            : elRect.left;
      const curTop =
        Number.isFinite(parseFloat(el.style.top))
          ? parseFloat(el.style.top)
          : hostRect
            ? elRect.top - hostRect.top
            : elRect.top;

      dragState = {
        pointerId: ev.pointerId,
        startClientX: ev.clientX,
        startClientY: ev.clientY,
        startLeft: curLeft,
        startTop: curTop,
      };
      if (grip) grip.style.cursor = 'grabbing';

      const onPointerMove = (moveEv: PointerEvent) => {
        if (!dragState || moveEv.pointerId !== dragState.pointerId) return;
        moveEv.preventDefault();
        const hostW = el.parentElement?.clientWidth ?? window.innerWidth;
        const hostH = el.parentElement?.clientHeight ?? window.innerHeight;
        const w = el.offsetWidth || 240;
        const h = el.offsetHeight || 38;
        const isMobile = window.innerWidth < 1024;
        const minTop = isMobile ? 42 : 6;
        const maxLeft = Math.max(6, hostW - w - 6);
        const maxTop = Math.max(minTop, hostH - h - 6);

        const nextLeft = Math.round(
          Math.max(6, Math.min(maxLeft, dragState.startLeft + (moveEv.clientX - dragState.startClientX)))
        );
        const nextTop = Math.round(
          Math.max(minTop, Math.min(maxTop, dragState.startTop + (moveEv.clientY - dragState.startClientY)))
        );

        el.style.left = `${nextLeft}px`;
        el.style.top = `${nextTop}px`;
        el.style.right = 'auto';
        el.style.bottom = 'auto';

        const availW = Math.max(1, hostW - w);
        const availH = Math.max(1, hostH - h);
        saveFloatingToolbarPosition({
          xRatio: Math.max(0, Math.min(1, nextLeft / availW)),
          yRatio: Math.max(0, Math.min(1, nextTop / availH)),
          leftPx: nextLeft,
          topPx: nextTop,
        });
      };

      const finishDrag = (endEv: PointerEvent) => {
        if (!dragState || endEv.pointerId !== dragState.pointerId) return;
        dragState = null;
        if (grip) grip.style.cursor = 'grab';
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', finishDrag);
        window.removeEventListener('pointercancel', finishDrag);
      };

      window.addEventListener('pointermove', onPointerMove, { passive: false });
      window.addEventListener('pointerup', finishDrag);
      window.addEventListener('pointercancel', finishDrag);
    };

    el.addEventListener('pointerdown', onPointerDownCapture, { capture: true });
  };

  if (ud.popup && origPopupPosition) {
    if (ud.popup.el) {
      attachFloatingToolbarDragHandler(ud.popup.el);
    }
    ud.popup.position = (anchor) => {
      origPopupPosition(anchor);
      const el = ud.popup?.el;
      if (!el || typeof window === 'undefined') return;
      attachFloatingToolbarDragHandler(el);

      const hostW = el.parentElement?.clientWidth ?? window.innerWidth;
      const hostH = el.parentElement?.clientHeight ?? window.innerHeight;
      const w = el.offsetWidth || 240;
      const h = el.offsetHeight || 38;
      const isMobile = window.innerWidth < 1024;
      const saved = loadSavedFloatingToolbarPosition();

      if (saved || isMobile) {
        const fallbackAnchor = anchor ?? {
          x: parseFloat(el.style.left) || 8,
          y: (parseFloat(el.style.top) || 44) + h + 10,
          w,
          h: 0,
        };
        const resolved = resolveFloatingToolbarPosition({
          saved,
          anchor: fallbackAnchor,
          hostWidth: hostW,
          hostHeight: hostH,
          popupWidth: w,
          popupHeight: h,
          isMobile,
        });
        el.style.left = `${resolved.left}px`;
        el.style.top = `${resolved.top}px`;
        el.style.right = 'auto';
        el.style.bottom = 'auto';
      }
    };
  }

  // Treat the inline text editor and its Done button as Vela's own chrome so clicking inside
  // the textarea never fires popup.onOutside -> clearSelection()
  if (ud.popup && origPopupIsOwnChrome) {
    ud.popup.isOwnChrome = (node: unknown) => {
      if (node && typeof Node !== 'undefined' && node instanceof Node) {
        if (ud.textEditor?.el && (ud.textEditor.el === node || ud.textEditor.el.contains(node))) {
          return true;
        }
        if (doneBtnEl && (doneBtnEl === node || doneBtnEl.contains(node))) {
          return true;
        }
      }
      return origPopupIsOwnChrome(node);
    };
  }

  // Support inline text editing across ALL text-related drawings:
  // text (TextLabel), callout (Callout), note (Note), comment (Comment), and signpost (Signpost)
  if (origEditedDrawing) {
    ud.editedDrawing = (id: string) => {
      const builtin = origEditedDrawing(id);
      if (builtin) return builtin;
      const list = Array.isArray(ud.drawings) ? ud.drawings : [];
      const found = list.find(
        (d) => d && d.id === id && isEditableTextDrawingType(typeof d.type === 'string' ? d.type : '')
      );
      return (found as unknown as Record<string, unknown>) ?? null;
    };
  }

  // Compute accurate inline editor box for Note, Comment, Signpost (and Callout)
  if (origInlineEditorCss) {
    ud.inlineEditorCss = (d: Record<string, unknown>, value: string) => {
      const dtype = typeof d?.type === 'string' ? d.type : '';
      if (dtype === 'note' || dtype === 'comment' || dtype === 'signpost') {
        const proj = ud.deps?.projector?.() ?? ud.interaction?.deps?.projector?.() ?? null;
        const boxFn = d.box as ((p: unknown) => { x: number; y: number; w: number; h: number } | null) | undefined;
        const box = proj && typeof boxFn === 'function' ? boxFn.call(d, proj) : null;
        if (box && Number.isFinite(box.x) && Number.isFinite(box.y)) {
          const textCfg = d.text as { color?: string; bold?: boolean; italic?: boolean } | undefined;
          const color = textCfg?.color || '#f8fafc';
          const weight = textCfg?.bold ? '700' : '400';
          const italic = textCfg?.italic ? 'italic ' : '';
          const w = Math.max(132, Math.round(box.w || 132));
          const h = Math.max(36, Math.round(box.h || 36));
          return `position:absolute;z-index:42;box-sizing:border-box;resize:none;overflow:hidden;margin:0;outline:none;pointer-events:auto;text-align:left;left:${Math.round(box.x)}px;top:${Math.round(box.y)}px;width:${w}px;height:${h}px;padding:6px 9px;border-radius:6px;border:1.5px solid #00c8ff;background:rgba(12, 19, 38, 0.97);color:${color};font:${italic}${weight} 14px Inter, system-ui, sans-serif;line-height:1.35;`;
        }
      }
      return origInlineEditorCss(d, value);
    };
  }

  // Preserve high-contrast inline textarea styling & Done chip across every render/tick layoutTextEditor pass
  if (origLayoutTextEditor) {
    ud.layoutTextEditor = () => {
      origLayoutTextEditor();
      const ta = ud.textEditor?.el;
      if (ta && (typeof document === 'undefined' || document.contains(ta))) {
        applyTextEditorChrome(ta);
        syncDoneButton(ta);
      }
    };
  }

  // CRITICAL mobile fix: Android/iOS virtual keyboard opening triggers ResizeObserver -> ud.onResize().
  // Vela's default onResize() immediately calls finishTextEditor(true) AND popup.close() (killing
  // both inline text boxes AND the Drawing Settings modal the instant you tap an input!).
  // Keep both alive during resize, simply repositioning the inline editor and re-rendering the chart.
  if (origOnResize) {
    ud.onResize = () => {
      const hasActiveTextEditor = Boolean(
        ud.textEditor?.el && (typeof document === 'undefined' || document.contains(ud.textEditor.el))
      );
      const hasOpenSettingsModal = Boolean(ud.popup?.panel?.isOpen?.());
      if (hasActiveTextEditor || hasOpenSettingsModal) {
        try {
          if (hasActiveTextEditor) {
            ud.layoutTextEditor?.();
          }
          ud.render?.();
        } catch {
          // Safe guard
        }
        return;
      }
      origOnResize();
    };
  }

  // Prevent pointer interactions landing inside the active inline textarea from triggering
  // clearTransient() -> finishTextEditor(true)
  if (origClearTransient) {
    ud.clearTransient = () => {
      const ta = ud.textEditor?.el;
      const recentlyInteracted =
        Date.now() - editorOpenedAt < 420 || Date.now() - lastEditorInteractionAt < 380;
      const focused =
        typeof document !== 'undefined' && ta != null && document.activeElement === ta;
      if (ta && (recentlyInteracted || focused)) {
        return;
      }
      origClearTransient();
    };
  }

  // Enable double-click inline editing on Note, Comment, and Signpost in addition to Text and Callout
  if (origDblClick) {
    ud.dblClick = (x: number, y: number) => {
      try {
        const hit = findVelaDrawingAtPoint(chart, x, y, 16);
        if (hit && !hit.locked && isEditableTextDrawingType(hit.type) && typeof ud.editTextInline === 'function') {
          ud.editTextInline(hit.id);
          return true;
        }
      } catch {
        // Safe guard
      }
      return origDblClick(x, y);
    };
  }

  // Seed default placeholder text on newly created empty text-based drawings and auto-open
  // the inline editor for Note, Comment, and Signpost right after placement (matching Text & Callout).
  if (origEmit) {
    ud.emit = (intent: Record<string, unknown>) => {
      if (intent && intent.kind === 'create' && intent.doc && typeof intent.doc === 'object') {
        const doc = intent.doc as {
          id?: string;
          type?: string;
          text?: { value?: string; color?: string; size?: string };
        };
        const dtype = typeof doc.type === 'string' ? doc.type : '';
        if (isEditableTextDrawingType(dtype)) {
          const curVal = typeof doc.text?.value === 'string' ? doc.text.value : '';
          if (curVal.trim() === '') {
            doc.text = {
              ...(doc.text ?? {}),
              value: TEXT_DRAWING_DEFAULT_LABELS[dtype] ?? 'Text',
              color: doc.text?.color || '#f8fafc',
              size: doc.text?.size || 'normal',
            };
          }
        }
        const needsPostCreateEditor =
          dtype === 'note' || dtype === 'comment' || dtype === 'signpost';
        const beforeIds = needsPostCreateEditor
          ? new Set((Array.isArray(ud.drawings) ? ud.drawings : []).map((d) => d.id))
          : null;
        origEmit(intent);
        if (needsPostCreateEditor && beforeIds) {
          setTimeout(() => {
            try {
              const list = Array.isArray(ud.drawings) ? ud.drawings : [];
              const fresh = list.find((d) => d && typeof d.id === 'string' && !beforeIds.has(d.id));
              if (fresh && typeof fresh.id === 'string' && typeof ud.editTextInline === 'function') {
                ud.editTextInline(fresh.id);
              }
            } catch {
              // Safe guard
            }
          }, 0);
        }
        return;
      }
      origEmit(intent);
    };
  }

  if (origCloseTextEditor) {
    ud.closeTextEditor = () => {
      removeDoneButton();
      origCloseTextEditor();
    };
  }

  // Guard against immediate blur closing the text editor during placement release or tapping inside the box
  if (origFinishTextEditor) {
    ud.finishTextEditor = (commit: boolean) => {
      const ed = ud.textEditor;
      const inGuardWindow =
        Date.now() - editorOpenedAt < 420 || Date.now() - lastEditorInteractionAt < 300;
      if (ed && commit && inGuardWindow) {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            try {
              if (ud.textEditor?.el === ed.el && (typeof document === 'undefined' || document.contains(ed.el))) {
                ed.el.focus();
              }
            } catch {
              // Safe guard
            }
          });
        }
        return;
      }
      removeDoneButton();
      origFinishTextEditor(commit);
    };
  }

  // Enhance inline textarea visibility, mobile usability, and keyboard/touch event isolation
  if (origEditTextInline) {
    ud.editTextInline = (id: string) => {
      editorOpenedAt = Date.now();
      lastEditorInteractionAt = Date.now();
      origEditTextInline(id);
      const ed = ud.textEditor;
      if (!ed || !ed.el) return;
      const ta = ed.el;
      applyTextEditorChrome(ta);
      syncDoneButton(ta);

      const markAndStop = (ev: Event) => {
        lastEditorInteractionAt = Date.now();
        ev.stopPropagation();
      };
      const stopOnly = (ev: Event) => ev.stopPropagation();
      ta.addEventListener('pointerdown', markAndStop);
      ta.addEventListener('pointerup', stopOnly);
      ta.addEventListener('mousedown', markAndStop);
      ta.addEventListener('mouseup', stopOnly);
      ta.addEventListener('touchstart', markAndStop, { passive: true });
      ta.addEventListener('touchend', stopOnly, { passive: true });
      ta.addEventListener('click', markAndStop);
      ta.addEventListener('focus', () => {
        lastEditorInteractionAt = Date.now();
      });
      ta.addEventListener('keyup', stopOnly);
      ta.addEventListener('keypress', stopOnly);

      // Re-focus on next animation frame and select default placeholder so typing immediately replaces it
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => {
          try {
            if (ud.textEditor?.el === ta && (typeof document === 'undefined' || document.contains(ta))) {
              ta.focus();
              const isDefaultPlaceholder = Object.values(TEXT_DRAWING_DEFAULT_LABELS).includes(ta.value);
              if (isDefaultPlaceholder) {
                ta.select();
              } else {
                ta.setSelectionRange(ta.value.length, ta.value.length);
              }
            }
          } catch {
            // Safe guard
          }
        });
      }
    };
  }

  return () => {
    try {
      removeDoneButton();
      if (origEmit) ud.emit = origEmit;
      if (origEditTextInline) ud.editTextInline = origEditTextInline;
      if (origFinishTextEditor) ud.finishTextEditor = origFinishTextEditor;
      if (origCloseTextEditor) ud.closeTextEditor = origCloseTextEditor;
      if (origLayoutTextEditor) ud.layoutTextEditor = origLayoutTextEditor;
      if (origInlineEditorCss) ud.inlineEditorCss = origInlineEditorCss;
      if (origEditedDrawing) ud.editedDrawing = origEditedDrawing;
      if (origOnResize) ud.onResize = origOnResize;
      if (origClearTransient) ud.clearTransient = origClearTransient;
      if (origDblClick) ud.dblClick = origDblClick;
      if (ud.popup && origPopupPosition) ud.popup.position = origPopupPosition;
      if (ud.popup && origPopupIsOwnChrome) ud.popup.isOwnChrome = origPopupIsOwnChrome;
      if (interaction && origInteractionDown) interaction.down = origInteractionDown;
      if (interaction && origInteractionMove) interaction.move = origInteractionMove;
      if (interaction && origInteractionUp) interaction.up = origInteractionUp;
      if (interaction && origInteractionCancel) interaction.cancel = origInteractionCancel;
    } catch {
      // Safe guard
    }
  };
}

const AUTO_LOCK_ON_SVG =
  '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="8" width="11" height="7.5" rx="1.6" fill="currentColor" fill-opacity="0.18"/><path d="M5.75 8V5.75a3.25 3.25 0 0 1 6.5 0V8"/><circle cx="9" cy="11.75" r="1" fill="currentColor" stroke="none"/></svg>';

const AUTO_LOCK_OFF_SVG =
  '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="8" width="11" height="7.5" rx="1.6"/><path d="M5.75 8V5.75a3.25 3.25 0 0 1 6.1-1.55"/></svg>';

export interface VelaAutoLockControllerHandle {
  syncToolbar: (on: boolean) => void;
  syncPopup: () => void;
  uninstall: () => void;
}

/**
 * Installs Sentinel Auto-Lock support across Vela's native drawing subsystem:
 * 1. Injects an Auto-Lock toggle button directly into Vela's left drawing toolbar (right below Stay Mode).
 * 2. Auto-locks newly created or cloned drawings when Auto-Lock is active.
 * 3. Blocks deleting locked drawings via Delete/Backspace keys, floating toolbar Trash, Eraser, or Middle-click.
 * 4. Keeps the floating selection toolbar (.vela-dpop) Trash button visibly disabled while targeted drawings are locked.
 */
export function installVelaAutoLockSupport(
  chart: unknown,
  options: {
    getAutoLock: () => boolean;
    onToggleAutoLock: (nextOn: boolean) => void;
    onRequestDeleteLocked?: (ids: string[], confirmDelete: () => void) => void;
  }
): VelaAutoLockControllerHandle {
  const native = getVelaNativeRenderer(chart) as
    | (VelaNativeRendererLike & {
        userDrawings?: VelaNativeRendererLike['userDrawings'] & {
          drawings?: Array<{ id: string; locked?: boolean }>;
          selectedIds?: Set<string>;
          hoveredId?: string | null;
          emit?: (intent: Record<string, unknown>) => void;
          handleKey?: (e: KeyboardEvent) => boolean;
          deletableSelection?: () => string[];
          toolbar?: {
            root?: HTMLElement | null;
            stayBtn?: HTMLElement | null;
            collapseBtn?: HTMLElement | null;
            tipText?: WeakMap<HTMLElement, string>;
            rebuild?: () => void;
            makeButton?: (iconSvg: string, title: string, onClick: () => void) => HTMLButtonElement;
          };
          popup?: {
            el?: HTMLElement | null;
            close?: () => void;
            open?: (
              drawings: Array<{ id: string; locked?: boolean }>,
              anchor: unknown,
              actions: {
                remove?: () => void;
                setLocked?: (v: boolean) => void;
                [k: string]: unknown;
              },
              onClose?: (e?: unknown) => void
            ) => void;
          };
        };
      })
    | null;

  const ud = native?.userDrawings;
  if (!ud) {
    return {
      syncToolbar: () => {},
      syncPopup: () => {},
      uninstall: () => {},
    };
  }

  let autoLockBtn: HTMLButtonElement | null = null;
  let activePopupTargets: Array<{ id: string; locked?: boolean }> = [];
  let activePopupDelBtn: HTMLButtonElement | null = null;
  let activePopupLockBtn: HTMLButtonElement | null = null;

  const partitionExistingIds = (ids: string[]) => {
    const byId = new Map((ud.drawings ?? []).map((d) => [d.id, d]));
    const existingIds: string[] = [];
    const seen = new Set<string>();
    let hasLocked = false;
    for (const id of ids) {
      if (typeof id !== 'string' || seen.has(id)) continue;
      const doc = byId.get(id);
      if (!doc) continue;
      seen.add(id);
      existingIds.push(id);
      if (doc.locked === true) hasLocked = true;
    }
    return { existingIds, hasLocked };
  };

  const iconHitHtml = (svg: string) => {
    const sized = svg.replace('<svg ', '<svg width="100%" height="100%" ');
    return `<span class="vela-dtb-hit"><span style="width:18px;height:18px;display:flex;align-items:center;justify-content:center;">${sized}</span></span>`;
  };

  const paintToolbarBtn = (on: boolean) => {
    const btn = autoLockBtn;
    if (!btn) return;
    const tip = on
      ? 'Auto-Lock: ON — Drawings locked (Click to unlock)'
      : 'Auto-Lock Drawings (Prevent moving or deleting)';
    btn.dataset.active = on ? '1' : '';
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', tip);
    btn.style.opacity = on ? '1' : '0.5';
    btn.style.color = on ? '#00e0ff' : '';
    btn.innerHTML = iconHitHtml(on ? AUTO_LOCK_ON_SVG : AUTO_LOCK_OFF_SVG);
    ud.toolbar?.tipText?.set(btn, tip);
  };

  const mountToolbarButton = () => {
    const tb = ud.toolbar;
    if (!tb || !tb.root) return;
    const existing = tb.root.querySelector<HTMLButtonElement>('[data-sentinel-autolock="1"]');
    if (existing) existing.remove();

    const tip = options.getAutoLock()
      ? 'Auto-Lock: ON — Drawings locked (Click to unlock)'
      : 'Auto-Lock Drawings (Prevent moving or deleting)';
    let btn: HTMLButtonElement;
    if (typeof tb.makeButton === 'function') {
      btn = tb.makeButton(AUTO_LOCK_OFF_SVG, tip, () => {
        options.onToggleAutoLock(!options.getAutoLock());
      });
    } else {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vela-dtb-btn';
      btn.addEventListener('click', () => {
        options.onToggleAutoLock(!options.getAutoLock());
      });
    }
    btn.dataset.sentinelAutolock = '1';
    btn.dataset.testid = 'vela-toolbar-autolock-btn';
    autoLockBtn = btn;

    if (tb.stayBtn && tb.stayBtn.parentNode === tb.root) {
      tb.stayBtn.insertAdjacentElement('afterend', btn);
    } else if (tb.collapseBtn && tb.collapseBtn.parentNode === tb.root) {
      tb.root.insertBefore(btn, tb.collapseBtn);
    } else {
      tb.root.appendChild(btn);
    }
    paintToolbarBtn(options.getAutoLock());
  };

  const origToolbarRebuild =
    ud.toolbar && typeof ud.toolbar.rebuild === 'function'
      ? ud.toolbar.rebuild.bind(ud.toolbar)
      : null;

  if (ud.toolbar && origToolbarRebuild) {
    ud.toolbar.rebuild = () => {
      origToolbarRebuild();
      mountToolbarButton();
    };
    if (ud.toolbar.root && ud.toolbar.root.childElementCount > 0) {
      mountToolbarButton();
    }
  }

  const syncPopupControls = () => {
    const el = ud.popup?.el;
    if (!el || activePopupTargets.length === 0) return;
    const liveById = new Map((ud.drawings ?? []).map((d) => [d.id, d]));
    const liveTargets = activePopupTargets
      .map((t) => liveById.get(t.id) ?? t)
      .filter(Boolean);
    const unlockedCount = liveTargets.filter((d) => d.locked !== true).length;
    const allLocked = liveTargets.length > 0 && unlockedCount === 0;
    const allUnlocked = liveTargets.length > 0 && unlockedCount === liveTargets.length;
    const allowConfirmedLockedDelete = typeof options.onRequestDeleteLocked === 'function';

    if (activePopupDelBtn) {
      if (allowConfirmedLockedDelete) {
        activePopupDelBtn.disabled = false;
        activePopupDelBtn.style.opacity = '1';
        activePopupDelBtn.style.cursor = 'pointer';
        activePopupDelBtn.removeAttribute('aria-disabled');
        activePopupDelBtn.dataset.tip = allLocked
          ? 'Delete locked drawing (asks confirmation)'
          : activePopupDelBtn.dataset.origTip || 'Delete';
      } else {
        activePopupDelBtn.disabled = allLocked;
        activePopupDelBtn.style.opacity = allLocked ? '0.32' : '1';
        activePopupDelBtn.style.cursor = allLocked ? 'not-allowed' : 'pointer';
        if (allLocked) {
          activePopupDelBtn.setAttribute('aria-disabled', 'true');
          activePopupDelBtn.dataset.tip = 'Unlock drawing to delete';
        } else {
          activePopupDelBtn.removeAttribute('aria-disabled');
          activePopupDelBtn.dataset.tip =
            activePopupDelBtn.dataset.origTip || 'Delete';
        }
      }
    }

    if (activePopupLockBtn) {
      if (allLocked) {
        activePopupLockBtn.dataset.active = '1';
      } else if (allUnlocked) {
        activePopupLockBtn.dataset.active = '0';
      } else {
        activePopupLockBtn.dataset.active = 'mixed';
      }
    }
  };

  const origEmit = typeof ud.emit === 'function' ? ud.emit.bind(ud) : null;
  if (origEmit) {
    ud.emit = (intent: Record<string, unknown>) => {
      if (!intent) return;
      if (intent.kind === 'create' && intent.doc && typeof intent.doc === 'object') {
        if (options.getAutoLock()) {
          (intent.doc as { locked?: boolean }).locked = true;
        }
        origEmit(intent);
        return;
      }
      if (intent.kind === 'clone' && Array.isArray(intent.docs)) {
        if (options.getAutoLock()) {
          for (const doc of intent.docs) {
            if (doc && typeof doc === 'object') {
              (doc as { locked?: boolean }).locked = true;
            }
          }
        }
        origEmit(intent);
        return;
      }
      if (intent.kind === 'delete' && Array.isArray(intent.ids)) {
        const rawIds = intent.ids.filter((id): id is string => typeof id === 'string');
        if (intent._forceLocked === true) {
          const { _forceLocked: _ignored, ...cleanIntent } = intent;
          origEmit({ ...cleanIntent, ids: rawIds });
          return;
        }
        if (typeof options.onRequestDeleteLocked === 'function') {
          const { existingIds, hasLocked } = partitionExistingIds(rawIds);
          if (existingIds.length === 0) return;
          if (!hasLocked) {
            origEmit({ ...intent, ids: existingIds });
            return;
          }
          options.onRequestDeleteLocked(existingIds, () => {
            origEmit({ ...intent, ids: existingIds });
          });
          return;
        }
        const deletable = filterDeletableDrawingIds(rawIds, ud.drawings ?? []);
        if (deletable.length === 0) {
          return;
        }
        origEmit({ ...intent, ids: deletable });
        return;
      }
      origEmit(intent);
    };
  }

  const origDeletableSelection =
    typeof ud.deletableSelection === 'function'
      ? ud.deletableSelection.bind(ud)
      : null;
  if (origDeletableSelection) {
    ud.deletableSelection = () => {
      const selected = Array.from(ud.selectedIds ?? []);
      if (typeof options.onRequestDeleteLocked === 'function') {
        return partitionExistingIds(selected).existingIds;
      }
      return filterDeletableDrawingIds(selected, ud.drawings ?? []);
    };
  }

  const origHandleKey =
    typeof ud.handleKey === 'function' ? ud.handleKey.bind(ud) : null;
  if (origHandleKey) {
    ud.handleKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.isContentEditable === true)
      );
      if (
        !inEditable &&
        !e.ctrlKey &&
        !e.metaKey &&
        (e.key === 'Delete' || e.key === 'Backspace')
      ) {
        const candidateIds =
          ud.selectedIds && ud.selectedIds.size > 0
            ? Array.from(ud.selectedIds)
            : ud.hoveredId
              ? [ud.hoveredId]
              : [];
        if (candidateIds.length > 0) {
          if (typeof options.onRequestDeleteLocked === 'function') {
            const { existingIds, hasLocked } = partitionExistingIds(candidateIds);
            if (existingIds.length > 0 && hasLocked) {
              ud.popup?.close?.();
              options.onRequestDeleteLocked(existingIds, () => {
                origEmit?.({ kind: 'delete', ids: existingIds });
              });
              return true;
            }
          } else {
            const deletable = filterDeletableDrawingIds(candidateIds, ud.drawings ?? []);
            if (deletable.length === 0) {
              return true;
            }
          }
        }
      }
      return origHandleKey(e);
    };
  }

  const origPopupOpen =
    ud.popup && typeof ud.popup.open === 'function'
      ? ud.popup.open.bind(ud.popup)
      : null;
  if (ud.popup && origPopupOpen) {
    ud.popup.open = (drawings, anchor, actions, onClose) => {
      const targetIds = drawings.map((d) => d.id);
      const wrappedActions = { ...actions };
      const origRemove = typeof actions.remove === 'function' ? actions.remove : null;
      const origSetLocked = typeof actions.setLocked === 'function' ? actions.setLocked : null;

      if (origRemove) {
        wrappedActions.remove = () => {
          if (typeof options.onRequestDeleteLocked === 'function') {
            const { existingIds, hasLocked } = partitionExistingIds(targetIds);
            if (existingIds.length === 0) return;
            if (!hasLocked) {
              origRemove();
              return;
            }
            ud.popup?.close?.();
            options.onRequestDeleteLocked(existingIds, () => {
              origEmit?.({ kind: 'delete', ids: existingIds });
            });
            return;
          }
          const deletable = filterDeletableDrawingIds(targetIds, ud.drawings ?? []);
          if (deletable.length === 0) {
            syncPopupControls();
            return;
          }
          origRemove();
        };
      }

      if (origSetLocked) {
        wrappedActions.setLocked = (v: boolean) => {
          origSetLocked(v);
          for (const d of activePopupTargets) {
            d.locked = v;
          }
          syncPopupControls();
        };
      }

      origPopupOpen(drawings, anchor, wrappedActions, onClose);
      activePopupTargets = [...drawings];
      const popupEl = ud.popup?.el;
      if (popupEl) {
        const btns = Array.from(popupEl.querySelectorAll<HTMLButtonElement>('.vela-dpop-btn'));
        activePopupDelBtn =
          btns.find(
            (b) =>
              b.style.color === 'var(--vela-danger)' ||
              (b.dataset.tip ?? '').toLowerCase().includes('delete')
          ) ?? null;
        if (activePopupDelBtn && !activePopupDelBtn.dataset.origTip) {
          activePopupDelBtn.dataset.origTip = activePopupDelBtn.dataset.tip || 'Delete';
        }
        activePopupLockBtn =
          btns.find((b) => (b.dataset.tip ?? '').toLowerCase().includes('lock')) ?? null;
        syncPopupControls();
      } else {
        activePopupDelBtn = null;
        activePopupLockBtn = null;
      }
    };
  }

  return {
    syncToolbar: (on: boolean) => {
      paintToolbarBtn(on);
    },
    syncPopup: () => {
      syncPopupControls();
    },
    uninstall: () => {
      try {
        if (origEmit) ud.emit = origEmit;
        if (origHandleKey) ud.handleKey = origHandleKey;
        if (origDeletableSelection) ud.deletableSelection = origDeletableSelection;
        if (ud.popup && origPopupOpen) ud.popup.open = origPopupOpen;
        if (ud.toolbar && origToolbarRebuild) ud.toolbar.rebuild = origToolbarRebuild;
        autoLockBtn?.remove();
        autoLockBtn = null;
        activePopupTargets = [];
        activePopupDelBtn = null;
        activePopupLockBtn = null;
      } catch {
        // Safe guard
      }
    },
  };
}

export interface VelaDoubleTapGuardOptions {
  /**
   * Optional guard returning true to suppress Vela's data-area double-click/double-tap
   * pane maximize toggle (for example while a drawing/alert tool is active or right after
   * dismissing mobile crosshair).
   */
  shouldIgnoreDataDoubleActivate?: (x: number, y: number) => boolean;
  /**
   * Optional callback invoked after Vela toggles pane maximize state on data-area
   * double-click / double-tap.
   */
  onDataDoubleActivate?: (
    x: number,
    y: number,
    meta: { isTouch: boolean; maximizedPaneId: string | null }
  ) => void;
}

const TOUCH_DOUBLE_TAP_WINDOW_MS = 420;
const TOUCH_DOUBLE_TAP_RADIUS_PX = 36;

/**
 * Stabilizes Vela's data-area double-click / double-tap pane maximize toggle (which
 * maximizes the chart panel and hides study sub-panes like Dual RSI, then restores on the
 * next double-click/tap):
 * 1. Preserves Vela's native `dataDblClick` pane-maximize behavior while honoring
 *    `shouldIgnoreDataDoubleActivate` guards (active drawing tool, mobile crosshair, etc.).
 * 2. Expands mobile touch double-tap detection (420ms / 36px) and deduplicates Vela's touch
 *    `registerTap` against the browser's synthetic `dblclick` event on Android/mobile WebView
 *    so maximizing/restoring the chart panel never double-fires or flickers.
 */
export function installVelaDoubleTapGuard(
  chart: unknown,
  options?: VelaDoubleTapGuardOptions
): () => void {
  const native = getVelaNativeRenderer(chart);
  if (!native) return () => {};

  const origDataDblClick =
    typeof native.dataDblClick === 'function' ? native.dataDblClick : null;
  const input = native.input;
  const origDepsDataDblClick =
    input?.deps && typeof input.deps.dataDblClick === 'function'
      ? input.deps.dataDblClick
      : null;
  const origRegisterTap =
    input && typeof input.registerTap === 'function'
      ? input.registerTap.bind(input)
      : null;
  const origDoubleActivate =
    input && typeof input.doubleActivate === 'function'
      ? input.doubleActivate.bind(input)
      : null;

  let insideTouchRegisterTap = false;
  let lastTouchDoubleActivateMs = 0;
  let guardLastTapT = 0;
  let guardLastTapX = 0;
  let guardLastTapY = 0;

  const handleDataDblClick = (x: number, y: number) => {
    if (options?.shouldIgnoreDataDoubleActivate?.(x, y)) return;
    if (origDataDblClick) {
      origDataDblClick.call(native, x, y);
    }
    const maxId = typeof native.maximizedPaneId === 'string' ? native.maximizedPaneId : null;
    options?.onDataDoubleActivate?.(x, y, {
      isTouch: insideTouchRegisterTap,
      maximizedPaneId: maxId,
    });
  };

  try {
    if (origDataDblClick) {
      native.dataDblClick = handleDataDblClick;
    }
    if (input?.deps && origDepsDataDblClick) {
      input.deps.dataDblClick = handleDataDblClick;
    }
  } catch {
    // Safe guard
  }

  if (input && origRegisterTap && origDoubleActivate) {
    input.registerTap = (t: number, x: number, y: number) => {
      if (
        guardLastTapT > 0 &&
        t - guardLastTapT <= TOUCH_DOUBLE_TAP_WINDOW_MS &&
        Math.hypot(x - guardLastTapX, y - guardLastTapY) <= TOUCH_DOUBLE_TAP_RADIUS_PX
      ) {
        const tapX = guardLastTapX;
        const tapY = guardLastTapY;
        guardLastTapT = 0;
        input.lastTapT = 0;
        insideTouchRegisterTap = true;
        try {
          if (typeof input.doubleActivate === 'function') {
            input.doubleActivate(tapX, tapY);
          } else {
            origDoubleActivate(tapX, tapY);
          }
        } finally {
          insideTouchRegisterTap = false;
        }
        return;
      }
      guardLastTapT = t;
      guardLastTapX = x;
      guardLastTapY = y;
      // Keep Vela's internal lastTapT reset so origRegisterTap never double-fires on the 2nd tap
      input.lastTapT = 0;
    };

    input.doubleActivate = (x: number, y: number) => {
      const now = Date.now();
      if (insideTouchRegisterTap) {
        lastTouchDoubleActivateMs = now;
        origDoubleActivate(x, y);
        return;
      }
      // Ignore the browser's synthetic `dblclick` fired right after a touch double-tap
      if (lastTouchDoubleActivateMs > 0 && now - lastTouchDoubleActivateMs <= 450) {
        lastTouchDoubleActivateMs = 0;
        return;
      }
      origDoubleActivate(x, y);
    };
  }

  return () => {
    try {
      if (origDataDblClick) native.dataDblClick = origDataDblClick;
      if (input?.deps && origDepsDataDblClick) {
        input.deps.dataDblClick = origDepsDataDblClick;
      }
      if (input && origRegisterTap) input.registerTap = origRegisterTap;
      if (input && origDoubleActivate) input.doubleActivate = origDoubleActivate;
    } catch {
      // Safe guard
    }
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
  const widthPx = Math.max(38, Math.floor(rightScaleWidth));

  return {
    price,
    formattedPrice,
    translateY,
    widthPx,
  };
}

export interface AdaptivePriceAxisWidthInput {
  samplePrices: readonly number[];
  priceScale: number;
  countdownText?: string | null;
  fontSize?: number;
  measureTextPx?: (text: string, bold: boolean, fontSize: number) => number;
  previousWidthPx?: number | null;
}

const DEFAULT_ADAPTIVE_AXIS_WIDTH_PX = 48;
const MIN_ADAPTIVE_AXIS_WIDTH_PX = 40;
const MAX_ADAPTIVE_AXIS_WIDTH_PX = 88;
const VELA_OWN_SCALE_COL_WIDTH_PX = 56;
const DYNAMIC_PRICE_AXIS_SYMBOL = Symbol('sentinelDynamicMasterAxisWidth');

function estimateMonospacePx(text: string, bold: boolean, fontSize: number): number {
  let width = 0;
  const digitW = fontSize * (bold ? 0.62 : 0.58);
  const narrowW = fontSize * 0.34;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '.' || ch === ',' || ch === ':' || ch === ' ') {
      width += narrowW;
    } else {
      width += digitW;
    }
  }
  return width;
}

/**
 * Normalizes all numeric digits (0-9) to widest digit '8' so proportional font measurements
 * (such as Chakra Petch where '1' is narrower than '8') produce an invariant width for a given
 * digit count and decimal format, completely preventing 1-4px right-axis resize jitter while panning.
 */
export function normalizeNumericTemplateForWidth(text: string): string {
  return text.replace(/\d/g, '8');
}

/**
 * Computes the compact right price-level panel width tailored to the active symbol's
 * formatted price digits (and optional bar countdown), trimming unused horizontal whitespace
 * on low-digit pairs while expanding automatically for high-digit or 8-decimal pairs.
 */
export function computeAdaptivePriceAxisWidth(input: AdaptivePriceAxisWidthInput): number {
  const fontSize =
    typeof input.fontSize === 'number' && Number.isFinite(input.fontSize) && input.fontSize > 6
      ? input.fontSize
      : 11;
  const measure =
    input.measureTextPx ??
    ((text: string, bold: boolean, sz: number) => estimateMonospacePx(text, bold, sz));

  let maxPriceTextW = 0;
  for (const p of input.samplePrices) {
    if (!Number.isFinite(p)) continue;
    const formatted = formatPrice(p, input.priceScale);
    const template = normalizeNumericTemplateForWidth(formatted);
    const w = measure(template, true, fontSize);
    if (Number.isFinite(w) && w > maxPriceTextW) {
      maxPriceTextW = w;
    }
  }

  let maxCountdownW = 0;
  if (input.countdownText && input.countdownText.trim()) {
    const cdFontSize = Math.max(8.5, fontSize * 0.86);
    const cdTemplate = normalizeNumericTemplateForWidth(input.countdownText.trim());
    maxCountdownW = measure(cdTemplate, true, cdFontSize);
  }

  if (maxPriceTextW <= 0 && maxCountdownW <= 0) {
    return DEFAULT_ADAPTIVE_AXIS_WIDTH_PX;
  }

  // 10px horizontal padding covers Vela's `dataW + 6` tick inset + 4px right cushion
  // as well as the `px-1` (4px + 4px) DOM price/countdown/position badges.
  const required = Math.max(
    maxPriceTextW > 0 ? Math.ceil(maxPriceTextW + 10) : 0,
    maxCountdownW > 0 ? Math.ceil(maxCountdownW + 8) : 0
  );

  const clamped = Math.max(
    MIN_ADAPTIVE_AXIS_WIDTH_PX,
    Math.min(MAX_ADAPTIVE_AXIS_WIDTH_PX, required)
  );

  const prev = input.previousWidthPx;
  if (typeof prev === 'number' && Number.isFinite(prev) && prev >= MIN_ADAPTIVE_AXIS_WIDTH_PX) {
    // Expand immediately when digit count increases, but require >= 6px reduction (a full digit drop)
    // before shrinking so sub-pixel rounding never oscillates between two widths during chart panning.
    if (clamped < prev && prev - clamped < 6) {
      return Math.min(MAX_ADAPTIVE_AXIS_WIDTH_PX, Math.round(prev));
    }
  }

  return clamped;
}

/**
 * Returns true when Vela's InputController is actively panning/dragging the chart or price/time scale.
 */
export function isVelaChartDragging(chart: unknown): boolean {
  const native = getVelaNativeRenderer(chart) as {
    input?: {
      dragging?: boolean;
      axisDragPane?: unknown;
      ownAxisDrag?: unknown;
      timeAxisDragging?: boolean;
      sepDragging?: boolean;
    };
  } | null;
  const inp = native?.input;
  if (!inp) return false;
  return Boolean(
    inp.dragging ||
      inp.axisDragPane !== null && inp.axisDragPane !== undefined ||
      inp.ownAxisDrag !== null && inp.ownAxisDrag !== undefined ||
      inp.timeAxisDragging ||
      inp.sepDragging
  );
}

/**
 * Directly invalidates Vela's RenderScheduler at the requested level (default 3 = Light)
 * to repaint custom canvas layers (`sentinel.overlay`, `sentinel.dual-rsi`) without triggering
 * structural `handle.setInputs(...)` / `mountIndicator` DOM and axis rebuilds.
 */
export function invalidateVelaScene(chart: unknown, level = 3): boolean {
  const native = getVelaNativeRenderer(chart) as {
    scheduler?: { invalidate?: (lvl: number) => void };
  } | null;
  if (typeof native?.scheduler?.invalidate === 'function') {
    native.scheduler.invalidate(level);
    return true;
  }
  return false;
}

interface VelaSmoothDragInputControllerLike {
  el?: HTMLElement | null;
  dragging?: boolean;
  moved?: boolean;
  region?: string;
  lastPressDrawing?: boolean;
  verticalPan?: boolean;
  freePending?: boolean;
  startX?: number;
  startY?: number;
  lastX?: number;
  lastT?: number;
  vx?: number;
  startRightOffset?: number;
  touches?: Map<number, { x: number; y: number }>;
  regionAt?: (x: number, y: number) => string;
  onDown?: (e: PointerEvent) => void;
  onMove?: (e: PointerEvent) => void;
  onUp?: (e: PointerEvent) => void;
  onCancel?: (e: PointerEvent) => void;
  onWheel?: (e: WheelEvent) => void;
  onDblClick?: (e: MouseEvent) => void;
  cancelLongPress?: () => void;
  endGesture?: (e: PointerEvent) => void;
  attach?: (el: HTMLElement) => void;
  detach?: () => void;
  deps?: {
    getCoords?: () => {
      width?: number;
      height?: number;
      getViewport?: () => { barSpacing: number; rightOffset: number };
    };
    getViewport?: () => { barSpacing: number; rightOffset: number };
    beginPricePan?: (y: number, createIfAuto?: boolean) => boolean;
    panPriceBy?: (dy: number) => void;
    onPointerMove?: (x: number | null, y: number | null) => void;
    drawingsClaim?: (x: number, y: number) => boolean;
    drawingsCursor?: (x: number, y: number) => string | null;
    drawingsDblClick?: (x: number, y: number) => boolean;
  };
}

interface VelaSmoothDragPaneLike {
  kind?: string;
  heightPx?: number;
  scale?: { min: number; max: number };
  scaleTarget?: { min: number; max: number };
  manualScale?: { min: number; max: number } | null;
}

interface VelaSmoothDragUserDrawingsLike {
  activeTool?: string | null;
  drawings?: Array<{ id?: string; locked?: boolean }>;
  interaction?: {
    state?: { kind?: string; id?: string };
  };
}

interface VelaSmoothDragNativeLike {
  input?: VelaSmoothDragInputControllerLike;
  userDrawings?: VelaSmoothDragUserDrawingsLike;
  panes?: VelaSmoothDragPaneLike[];
  computeScales?: () => void;
  scheduler?: { invalidate?: (lvl: number) => void };
}

export interface VelaSmoothDragOptions {
  /**
   * Returns true when the user has explicitly locked Auto-Scale ON (`A` badge active).
   * When false (default manual/free pan mode), dragging starts 2D horizontal + vertical pan
   * immediately from frame 0 on both desktop mouse and mobile touch without Vela's 2px DRAG_SLOP jump.
   */
  isAutoScaleLocked?: () => boolean;
  /**
   * Returns true when all chart pan/zoom/scale/fling gestures must stay frozen
   * (e.g., while precision mobile crosshair is active so finger drags only move the crosshair).
   */
  isViewportLocked?: () => boolean;
}

/**
 * Eliminates Vela InputController drag wiggling on both desktop mouse and mobile single-finger touch,
 * and enforces viewport locking whenever mobile crosshair mode is active:
 * 1. Re-synchronizes `input.startRightOffset` to the post-clamp viewport rightOffset on `pointerdown`
 *    so the first `pointermove` never jumps by an unclamped offset delta.
 * 2. When Auto-Scale is OFF (`!isAutoScaleLocked()`), immediately activates `beginPricePan(y, true)`
 *    on `pointerdown` for both mouse and touch (`verticalPan = true`, `freePending = false`),
 *    eliminating the 2px `DRAG_SLOP` autoscale snap and enabling smooth 2D touch panning.
 * 3. When Auto-Scale is ON (`isAutoScaleLocked()`), keeps `freePending = false` during horizontal
 *    drags so normal hand tremor doesn't accidentally break Auto-Scale, and smoothly interpolates
 *    `pane.scale` toward `pane.scaleTarget` during drag instead of hard-stepping at integer bar boundaries.
 * 4. When `isViewportLocked()` is true (e.g. mobile crosshair active), blocks `onDown`, `onMove`,
 *    `onUp`, `onCancel`, `onWheel`, and `onDblClick` so charts never pan, zoom, scale, or fling under the finger.
 */
export function installVelaSmoothDragSupport(
  chart: unknown,
  options?: VelaSmoothDragOptions
): () => void {
  const native = getVelaNativeRenderer(chart) as VelaSmoothDragNativeLike | null;
  const input = native?.input;
  if (!native || !input || typeof input.onDown !== 'function') {
    return () => {};
  }

  const attachedEl = input.el ?? null;
  const canRebindEl =
    Boolean(attachedEl) &&
    typeof input.detach === 'function' &&
    typeof input.attach === 'function';
  if (canRebindEl) {
    input.detach!();
  }

  const origDrawingsClaim =
    typeof input.deps?.drawingsClaim === 'function' ? input.deps.drawingsClaim : null;
  const origDrawingsCursor =
    typeof input.deps?.drawingsCursor === 'function' ? input.deps.drawingsCursor : null;
  const origDrawingsDblClick =
    typeof input.deps?.drawingsDblClick === 'function' ? input.deps.drawingsDblClick : null;

  const isNonDataAxisPoint = (x: number, y: number): boolean => {
    if (typeof input.regionAt === 'function') {
      const region = input.regionAt(x, y);
      if (region && region !== 'data') return true;
    }
    const coords = input.deps?.getCoords?.();
    if (
      coords &&
      typeof coords.width === 'number' &&
      Number.isFinite(coords.width) &&
      coords.width > 0 &&
      x > coords.width
    ) {
      return true;
    }
    if (
      coords &&
      typeof coords.height === 'number' &&
      Number.isFinite(coords.height) &&
      coords.height > 0 &&
      y > coords.height
    ) {
      return true;
    }
    return false;
  };

  // Never let extended drawings (horizontal lines, rays, boxes, Fibs, Long/Short positions)
  // or mobile-widened hit radii hijack pointer presses, hover cursors, or double-taps
  // on the price scale bar, time axis, or pane separators.
  if (input.deps && origDrawingsClaim) {
    input.deps.drawingsClaim = (x: number, y: number) => {
      const stKind = native.userDrawings?.interaction?.state?.kind;
      if (isNonDataAxisPoint(x, y) && stKind !== 'placing') {
        return false;
      }
      return origDrawingsClaim(x, y);
    };
  }
  if (input.deps && origDrawingsCursor) {
    input.deps.drawingsCursor = (x: number, y: number) => {
      if (isNonDataAxisPoint(x, y)) return null;
      return origDrawingsCursor(x, y);
    };
  }
  if (input.deps && origDrawingsDblClick) {
    input.deps.drawingsDblClick = (x: number, y: number) => {
      if (isNonDataAxisPoint(x, y)) return false;
      return origDrawingsDblClick(x, y);
    };
  }

  const origOnDown = input.onDown;
  const origOnMove = typeof input.onMove === 'function' ? input.onMove : null;
  const origOnUp = typeof input.onUp === 'function' ? input.onUp : null;
  const origOnCancel = typeof input.onCancel === 'function' ? input.onCancel : null;
  const origOnWheel = typeof input.onWheel === 'function' ? input.onWheel : null;
  const origOnDblClick = typeof input.onDblClick === 'function' ? input.onDblClick : null;
  const origComputeScales =
    typeof native.computeScales === 'function' ? native.computeScales : null;

  const resetLockedGesture = (ev?: PointerEvent) => {
    input.cancelLongPress?.();
    input.touches?.clear?.();
    if (input.dragging) {
      if (ev && typeof input.endGesture === 'function') {
        input.endGesture(ev);
      } else {
        input.dragging = false;
        input.freePending = false;
      }
    }
    input.verticalPan = false;
    input.deps?.onPointerMove?.(null, null);
  };

  // Use arrow functions bound lexically to `input` (never `this`), because DOM addEventListener
  // invokes registered handlers with `this === canvasEl` rather than the InputController instance.
  input.onDown = (e: PointerEvent) => {
    if (options?.isViewportLocked?.()) {
      resetLockedGesture(e);
      return;
    }

    origOnDown.call(input, e);
    if (!input.dragging) return;
    if (input.region && input.region !== 'data') return;

    // 1. Sync startRightOffset to post-clamp viewport rightOffset so frame 1 never jumps horizontally
    const vp = input.deps?.getViewport?.() ?? input.deps?.getCoords?.()?.getViewport?.();
    if (vp && Number.isFinite(vp.rightOffset)) {
      input.startRightOffset = vp.rightOffset;
    }

    const autoLocked = options?.isAutoScaleLocked?.() ?? false;
    if (!autoLocked) {
      // 2. Free 2D pan mode (Auto-Scale OFF): lock manual price pan immediately at pointerdown (0px slop)
      // on both desktop mouse and mobile single-finger touch so computeScales() never snaps at 2px.
      if (!input.verticalPan && typeof input.deps?.beginPricePan === 'function') {
        const sy = typeof input.startY === 'number' ? input.startY : 0;
        input.verticalPan = input.deps.beginPricePan(sy, true);
      }
      input.freePending = false;
    } else {
      // 3. Auto-Scale locked ON: keep Auto-Scale active during horizontal dragging instead of
      // unlocking manualScale on a 2px vertical tremor.
      input.freePending = false;
    }
  };

  if (origOnMove) {
    input.onMove = (e: PointerEvent) => {
      if (options?.isViewportLocked?.()) {
        if (input.dragging) {
          resetLockedGesture(e);
        }
        return;
      }

      // If the user started pressing a locked drawing and drags past slop (common on mobile
      // when drawings extend across future candles), keep tap-to-select working but seamlessly
      // hand off dragging to chart 2D pan instead of eating the gesture.
      if (input.dragging && input.region === 'drawing' && input.el) {
        const interaction = native.userDrawings?.interaction;
        const st = interaction?.state;
        if (st?.kind === 'pressed' && typeof st.id === 'string') {
          const pressedDrawing = native.userDrawings?.drawings?.find((d) => d?.id === st.id);
          if (pressedDrawing?.locked) {
            const rect = input.el.getBoundingClientRect();
            const lx = e.clientX - rect.left;
            const ly = e.clientY - rect.top;
            const sx = typeof input.startX === 'number' ? input.startX : lx;
            const sy = typeof input.startY === 'number' ? input.startY : ly;
            const slop = e.pointerType === 'touch' ? 8 : 4;
            if (Math.hypot(lx - sx, ly - sy) > slop) {
              interaction!.state = { kind: 'idle' };
              input.region = 'data';
              input.lastPressDrawing = false;
              input.moved = true;
              input.startX = lx;
              input.startY = ly;
              input.lastX = lx;
              input.lastT = e.timeStamp;
              input.vx = 0;
              const vp = input.deps?.getViewport?.() ?? input.deps?.getCoords?.()?.getViewport?.();
              if (vp && Number.isFinite(vp.rightOffset)) {
                input.startRightOffset = vp.rightOffset;
              }
              const autoLocked = options?.isAutoScaleLocked?.() ?? false;
              if (!autoLocked && typeof input.deps?.beginPricePan === 'function') {
                input.verticalPan = input.deps.beginPricePan(ly, true);
              }
              input.freePending = false;
            }
          }
        }
      }

      origOnMove.call(input, e);
    };
  }

  if (origOnUp) {
    input.onUp = (e: PointerEvent) => {
      if (options?.isViewportLocked?.()) {
        resetLockedGesture(e);
        return;
      }
      origOnUp.call(input, e);
    };
  }

  if (origOnCancel) {
    input.onCancel = (e: PointerEvent) => {
      if (options?.isViewportLocked?.()) {
        resetLockedGesture(e);
        return;
      }
      origOnCancel.call(input, e);
    };
  }

  if (origOnWheel) {
    input.onWheel = (e: WheelEvent) => {
      if (options?.isViewportLocked?.()) {
        e.preventDefault();
        return;
      }
      origOnWheel.call(input, e);
    };
  }

  if (origOnDblClick) {
    input.onDblClick = (e: MouseEvent) => {
      if (options?.isViewportLocked?.()) {
        return;
      }
      origOnDblClick.call(input, e);
    };
  }

  if (canRebindEl && attachedEl) {
    input.attach!(attachedEl);
  }

  if (origComputeScales) {
    native.computeScales = function patchedComputeScales(this: VelaSmoothDragNativeLike) {
      // Capture pre-step scales while actively dragging with Auto-Scale ON
      const isDraggingNow = Boolean(this.input?.dragging);
      const prevScales =
        isDraggingNow && Array.isArray(this.panes)
          ? this.panes.map((p) =>
              p.manualScale === null &&
              p.scale &&
              Number.isFinite(p.scale.min) &&
              Number.isFinite(p.scale.max) &&
              p.scale.max > p.scale.min
                ? { min: p.scale.min, max: p.scale.max }
                : null
            )
          : null;

      origComputeScales.call(this);

      if (isDraggingNow && prevScales && Array.isArray(this.panes)) {
        let needsFollowupFrame = false;
        for (let i = 0; i < this.panes.length; i += 1) {
          const pane = this.panes[i];
          const prev = prevScales[i];
          const target = pane?.scaleTarget;
          if (!pane || pane.manualScale !== null || !prev || !target) continue;
          const span = target.max - target.min;
          if (!Number.isFinite(span) || span <= 0) continue;
          const dMin = target.min - prev.min;
          const dMax = target.max - prev.max;
          if (Math.abs(dMin) > span * 1e-4 || Math.abs(dMax) > span * 1e-4) {
            const alpha = 0.32;
            pane.scale = {
              min: prev.min + dMin * alpha,
              max: prev.max + dMax * alpha,
            };
            if (Math.abs(dMin) > span * 1.5e-3 || Math.abs(dMax) > span * 1.5e-3) {
              needsFollowupFrame = true;
            }
          }
        }
        if (needsFollowupFrame) {
          this.scheduler?.invalidate?.(4);
        }
      }
    };
  }

  return () => {
    try {
      const currentEl = input.el ?? null;
      const canRestoreEl =
        Boolean(currentEl) &&
        typeof input.detach === 'function' &&
        typeof input.attach === 'function';
      if (canRestoreEl) {
        input.detach!();
      }
      if (input.deps && origDrawingsClaim) input.deps.drawingsClaim = origDrawingsClaim;
      if (input.deps && origDrawingsCursor) input.deps.drawingsCursor = origDrawingsCursor;
      if (input.deps && origDrawingsDblClick) input.deps.drawingsDblClick = origDrawingsDblClick;
      input.onDown = origOnDown;
      if (origOnMove) input.onMove = origOnMove;
      if (origOnUp) input.onUp = origOnUp;
      if (origOnCancel) input.onCancel = origOnCancel;
      if (origOnWheel) input.onWheel = origOnWheel;
      if (origOnDblClick) input.onDblClick = origOnDblClick;
      if (canRestoreEl && currentEl) {
        input.attach!(currentEl);
      }
      if (origComputeScales) {
        native.computeScales = origComputeScales;
      }
    } catch {
      // Safe guard
    }
  };
}

interface VelaAxisScaleButtonsLike {
  cluster?: HTMLElement;
  reposition?: () => void;
  [DYNAMIC_PRICE_AXIS_SYMBOL]?: boolean;
}

interface VelaAxisNativeLike {
  rightAxisW?: number;
  coords?: { width?: number };
  plot?: HTMLElement | null;
  scrollButton?: HTMLElement | null;
  onScrollProximityMove?: EventListener;
  onScrollProximityLeave?: EventListener;
  refreshAxisWidth?: () => boolean;
  maxOwnScaleColumns?: () => number;
  publishGutters?: () => void;
  repositionScrollButton?: () => void;
  updateScrollToRealtimeButton?: () => void;
  syncSize?: () => void;
  axisScaleButtons?: VelaAxisScaleButtonsLike;
  [DYNAMIC_PRICE_AXIS_SYMBOL]?: {
    masterWidth: number;
    hooked: boolean;
  };
}

/**
 * Permanently disables Vela's built-in DOM scroll-to-latest button so Sentinel's
 * single custom Scroll-to-Present control never has a duplicate/ghost button behind it.
 */
export function disableVelaNativeScrollButton(chart: unknown): void {
  const native = getVelaNativeRenderer(chart) as VelaAxisNativeLike | null;
  if (!native) return;

  try {
    if (native.plot) {
      if (typeof native.onScrollProximityMove === 'function') {
        native.plot.removeEventListener('pointermove', native.onScrollProximityMove);
      }
      if (typeof native.onScrollProximityLeave === 'function') {
        native.plot.removeEventListener('pointerleave', native.onScrollProximityLeave);
      }
    }
    if (native.scrollButton) {
      native.scrollButton.remove();
      native.scrollButton = null;
    }
    native.updateScrollToRealtimeButton = () => {};
    native.repositionScrollButton = () => {};
  } catch {
    // Safe guard
  }
}

function syncVelaAxisScaleButtonsWidth(
  native: VelaAxisNativeLike,
  masterWidth: number
): void {
  const buttons = native.axisScaleButtons;
  const cluster = buttons?.cluster;
  if (!buttons || !cluster) return;

  const clampedClusterW = Math.max(38, masterWidth - 1);
  cluster.style.width = `${clampedClusterW}px`;

  const btnPx = masterWidth < 48 ? 12 : masterWidth < 58 ? 15 : 18;
  const gapPx = masterWidth < 48 ? 1 : masterWidth < 58 ? 2 : 3;
  cluster.style.gap = `${gapPx}px`;
  const children = cluster.children;
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i] as HTMLElement | undefined;
    if (!child || child.tagName !== 'BUTTON') continue;
    child.style.width = `${btnPx}px`;
    child.style.height = `${btnPx}px`;
    child.style.fontSize = masterWidth < 48 ? '9px' : '10px';
  }

  if (!buttons[DYNAMIC_PRICE_AXIS_SYMBOL] && typeof buttons.reposition === 'function') {
    const origReposition = buttons.reposition.bind(buttons);
    buttons[DYNAMIC_PRICE_AXIS_SYMBOL] = true;
    buttons.reposition = () => {
      origReposition();
      const state = native[DYNAMIC_PRICE_AXIS_SYMBOL];
      const mW = state?.masterWidth ?? masterWidth;
      const totalRight = typeof native.rightAxisW === 'number' ? native.rightAxisW : mW;
      if (cluster.style.display !== 'none') {
        cluster.style.width = `${Math.max(38, mW - 1)}px`;
        cluster.style.right = `${Math.max(0, totalRight - mW)}px`;
      }
    };
  }

  buttons.reposition?.();
}

/**
 * Applies a dynamic master price-axis width directly onto Vela's NativeRenderer
 * (preserving any merged own-scale columns and surviving internal `refreshAxisWidth` calls).
 * Returns the resulting total `rightAxisW` in CSS pixels.
 */
export function applyAdaptivePriceAxisWidth(
  chart: unknown,
  masterWidthPx: number
): number {
  const clampedMaster = Math.max(
    MIN_ADAPTIVE_AXIS_WIDTH_PX,
    Math.min(MAX_ADAPTIVE_AXIS_WIDTH_PX, Math.round(masterWidthPx))
  );
  const native = getVelaNativeRenderer(chart) as VelaAxisNativeLike | null;
  if (!native) return clampedMaster;

  let state = native[DYNAMIC_PRICE_AXIS_SYMBOL];
  if (!state) {
    state = { masterWidth: clampedMaster, hooked: false };
    native[DYNAMIC_PRICE_AXIS_SYMBOL] = state;
  } else {
    state.masterWidth = clampedMaster;
  }

  if (!state.hooked && typeof native.refreshAxisWidth === 'function') {
    state.hooked = true;
    native.refreshAxisWidth = () => {
      const mW = state!.masterWidth;
      const cols =
        typeof native.maxOwnScaleColumns === 'function' ? native.maxOwnScaleColumns() : 0;
      const nextTotal = mW + VELA_OWN_SCALE_COL_WIDTH_PX * Math.max(0, cols);
      if (nextTotal === native.rightAxisW) return false;
      native.rightAxisW = nextTotal;
      native.publishGutters?.();
      native.repositionScrollButton?.();
      syncVelaAxisScaleButtonsWidth(native, mW);
      if ((native.coords?.width ?? 0) > 0) {
        native.syncSize?.();
      }
      return true;
    };
  }

  const cols =
    typeof native.maxOwnScaleColumns === 'function' ? native.maxOwnScaleColumns() : 0;
  const targetTotal = clampedMaster + VELA_OWN_SCALE_COL_WIDTH_PX * Math.max(0, cols);

  syncVelaAxisScaleButtonsWidth(native, clampedMaster);

  if (native.rightAxisW !== targetTotal) {
    native.rightAxisW = targetTotal;
    native.publishGutters?.();
    native.repositionScrollButton?.();
    syncVelaAxisScaleButtonsWidth(native, clampedMaster);
    if ((native.coords?.width ?? 0) > 0) {
      native.syncSize?.();
    }
  }

  return targetTotal;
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

export function shouldSyncViewportOverlays(flags: {
  hasTradePreview: boolean;
  priceAlertCount: number;
  paperPositionCount: number;
  paperOrderCount: number;
}): boolean {
  return (
    flags.hasTradePreview ||
    flags.priceAlertCount > 0 ||
    flags.paperPositionCount > 0 ||
    flags.paperOrderCount > 0
  );
}

export function formatVelaPriceSurface(params: {
  value: number;
  priceScale: number;
  mode: 'price' | 'percent' | 'indexed';
  surface: string;
  crosshairPaneKind: 'price' | 'study' | null;
  fallback: () => string;
}): string {
  const { value, priceScale, mode, surface, crosshairPaneKind, fallback } = params;
  if (mode !== 'price' || !Number.isFinite(value)) {
    return fallback();
  }
  if (surface === 'lastPrice' || surface === 'drawing') {
    return formatPrice(value, priceScale);
  }
  if (surface === 'crosshair') {
    return crosshairPaneKind === 'study' ? fallback() : formatPrice(value, priceScale);
  }
  return fallback();
}

export function formatVelaPriceAxisTicks(
  ctx: {
    pane: { kind: 'price' | 'study' };
    min: number;
    max: number;
    mode: 'price' | 'percent' | 'indexed';
    defaults: ReadonlyArray<{ price: number; label: string; major?: boolean }>;
  },
  priceScale: number,
  rsiCfg: { upperLevel: number; lowerLevel: number }
): Array<{ price: number; label: string; major?: boolean }> | null {
  if (ctx.pane.kind === 'study' && ctx.min >= -15 && ctx.max <= 115) {
    const upper = Math.round(rsiCfg.upperLevel);
    const lower = Math.round(rsiCfg.lowerLevel);
    const seen = new Set<number>();
    const out: Array<{ price: number; label: string; major?: boolean }> = [];
    for (const t of ctx.defaults) {
      const rounded = Math.round(t.price);
      if (rounded === upper || rounded === lower) continue;
      if (seen.has(rounded)) continue;
      seen.add(rounded);
      out.push({ price: t.price, label: String(rounded), major: t.major });
    }
    return out;
  }

  if (ctx.pane.kind === 'price' && ctx.mode === 'price') {
    return ctx.defaults.map((t) => ({
      price: t.price,
      label: formatPrice(t.price, priceScale),
      major: t.major,
    }));
  }

  return null;
}

/**
 * Converts a horizontal drag delta (px) on the crosshair pan grab handle into a signed
 * Vela `chart.panBy(fraction)` step: dragging right pulls historical bars in (`fraction < 0`),
 * dragging left advances toward newer bars (`fraction > 0`).
 */
export function computeGrabHandlePanFraction(
  dxPx: number,
  viewportWidthPx: number
): number {
  if (!Number.isFinite(dxPx) || dxPx === 0) return 0;
  const safeWidth = Math.max(120, Number.isFinite(viewportWidthPx) ? viewportWidthPx : 360);
  const clampedDx = Math.max(-safeWidth, Math.min(safeWidth, dxPx));
  return -clampedDx / safeWidth;
}

/**
 * Resolves `(clientX, clientY)` into Vela's plot-local pixel coordinate space `(x, y)`,
 * matching the exact coordinate system used by Vela's drawing projector and hit-testers
 * regardless of left drawing-toolbar gutter offsets.
 */
export function resolveVelaPlotLocalPoint(
  chart: unknown,
  container: HTMLElement | null,
  clientX: number,
  clientY: number,
  fallbackGutterPx = 0
): { x: number; y: number } | null {
  const native = getVelaNativeRenderer(chart);
  if (native?.plot && typeof native.plot.getBoundingClientRect === 'function') {
    const plotRect = native.plot.getBoundingClientRect();
    if (plotRect.width > 0 && plotRect.height > 0) {
      return {
        x: clientX - plotRect.left,
        y: clientY - plotRect.top,
      };
    }
  }
  if (!container) return null;
  const rect = container.getBoundingClientRect();
  return {
    x: clientX - rect.left - fallbackGutterPx,
    y: clientY - rect.top,
  };
}

export interface VelaHitDrawingResult {
  id: string;
  type: string;
  locked: boolean;
}

/**
 * Hit-tests ALL visible Vela drawings (Trendlines, Fibs, H-Lines, Boxes, Channels, Text,
 * Long/Short Positions, etc.) in topmost z-order at plot-local `(x, y)`, including both
 * selected/unselected and locked/unlocked drawings.
 */
export function findVelaDrawingAtPoint(
  chart: unknown,
  x: number,
  y: number,
  tol = 24
): VelaHitDrawingResult | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const native = getVelaNativeRenderer(chart);
  const ud = native?.userDrawings;
  const drawings = ud?.drawings;
  if (!ud || !Array.isArray(drawings) || drawings.length === 0) return null;
  const proj = ud.deps?.projector?.() ?? ud.interaction?.deps?.projector?.() ?? null;
  if (!proj) return null;

  for (let i = drawings.length - 1; i >= 0; i -= 1) {
    const d = drawings[i];
    if (!d || d.visible === false || typeof d.id !== 'string') continue;
    const paneRect = typeof proj.paneRect === 'function' ? proj.paneRect(d.paneId) : null;
    if (paneRect && paneRect.height <= 0) continue;

    let hit = false;
    try {
      if (typeof d.hitHandle === 'function' && d.hitHandle(x, y, proj, tol) >= 0) {
        hit = true;
      } else if (typeof d.hitTest === 'function' && d.hitTest(x, y, proj, tol)) {
        hit = true;
      }
    } catch {
      hit = false;
    }

    if (hit) {
      return {
        id: d.id,
        type: String(d.type ?? ''),
        locked: Boolean(d.locked),
      };
    }
  }

  return null;
}

/**
 * Cancels any in-progress press/drag gesture on Vela's drawing interaction controller so
 * releasing a mobile long-press touch never drags the drawing or dismisses an opened menu/modal.
 */
export function cancelVelaDrawingInteraction(chart: unknown): void {
  const native = getVelaNativeRenderer(chart);
  const ud = native?.userDrawings;
  if (!ud) return;
  try {
    if (ud.interaction?.state?.kind === 'pressed') {
      ud.interaction.state = { kind: 'idle' };
    } else if (typeof ud.interaction?.cancel === 'function') {
      ud.interaction.cancel();
    }
  } catch {
    // Safe guard
  }
}

/**
 * Directly opens the inline text editor for any editable text-based drawing
 * (`text`, `callout`, `note`, `comment`, `signpost`).
 */
export function openVelaTextEditor(chart: unknown, drawingId: string): boolean {
  if (!drawingId) return false;
  const native = getVelaNativeRenderer(chart) as
    | (VelaNativeRendererLike & {
        userDrawings?: VelaNativeRendererLike['userDrawings'] & {
          editTextInline?: (id: string) => void;
        };
      })
    | null;
  const ud = native?.userDrawings;
  if (!ud || typeof ud.editTextInline !== 'function') return false;
  cancelVelaDrawingInteraction(chart);
  try {
    ud.editTextInline(drawingId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Directly opens Vela's full native Drawing Settings Modal (`.vela-dialog.vela-dsp`) for a drawing,
 * even on mobile viewports where the floating quick-toolbar (`.vela-dpop`) is hidden.
 * Cancels any pending press/drag interaction first so releasing a long-press touch never closes
 * the newly opened dialog or drags the drawing.
 */
export function openVelaDrawingSettingsPanel(chart: unknown, drawingId: string): boolean {
  if (!drawingId) return false;
  const native = getVelaNativeRenderer(chart);
  const ud = native?.userDrawings;
  if (!ud) return false;

  cancelVelaDrawingInteraction(chart);

  try {
    ud.finishTextEditor?.(true);
  } catch {
    // Safe guard
  }

  try {
    if (typeof ud.openSettingsById === 'function') {
      ud.openSettingsById(drawingId, 0, 0);
    } else if (typeof ud.openSettings === 'function') {
      ud.openSettings(drawingId);
    } else {
      return false;
    }
    if (typeof ud.popup?.openPanel === 'function') {
      return Boolean(ud.popup.openPanel());
    }
    return true;
  } catch {
    return false;
  }
}

export const VELA_TRENDLINE_ORTHO_STORAGE_KEY = 'sentinel_vela_trendline_ortho_v1';
export const VELA_TRENDLINE_ORTHO_EVENT = 'sentinel:vela-trendline-ortho-updated';

export const TRENDLINE_ORTHO_TYPES = new Set<string>([
  'trendline',
  'ray',
  'extendedline',
  'infoline',
  'trendangle',
  'arrow',
]);

export function isTrendlineOrthoType(type: unknown): boolean {
  return typeof type === 'string' && TRENDLINE_ORTHO_TYPES.has(type);
}

export function loadVelaTrendlineOrthoLock(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(VELA_TRENDLINE_ORTHO_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveVelaTrendlineOrthoLock(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(VELA_TRENDLINE_ORTHO_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Safe guard
  }
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(
      new CustomEvent(VELA_TRENDLINE_ORTHO_EVENT, {
        detail: { enabled },
      })
    );
  }
}

export interface OrthoProjectorLike {
  xOf: (time: number) => number;
  yOf: (price: number, paneId: string) => number | null | undefined;
  pxToPoint: (x: number, y: number, paneId: string) => { time: number; price: number };
}

/**
 * Resolves a pointer pixel `(x, y)` around `pivot` to a strictly horizontal or strictly vertical
 * data point in screen-pixel space (`|dx| >= |dy|` -> horizontal with exact `pivot.price`,
 * `|dy| > |dx|` -> vertical with exact `pivot.time`).
 */
export function resolveOrthoSnappedPoint(
  pivot: { time: number; price: number },
  paneId: string,
  x: number,
  y: number,
  proj: OrthoProjectorLike
): { time: number; price: number } {
  const px = proj.xOf(pivot.time);
  const py = proj.yOf(pivot.price, paneId);
  if (px == null || py == null || !Number.isFinite(px) || !Number.isFinite(py)) {
    return proj.pxToPoint(x, y, paneId);
  }
  const dx = Math.abs(x - px);
  const dy = Math.abs(y - py);
  if (dx >= dy) {
    const raw = proj.pxToPoint(x, py, paneId);
    return {
      time: Number.isFinite(raw.time) ? raw.time : pivot.time,
      price: pivot.price,
    };
  }
  const raw = proj.pxToPoint(px, y, paneId);
  return {
    time: pivot.time,
    price: Number.isFinite(raw.price) ? raw.price : pivot.price,
  };
}

/**
 * Snaps `anchorB` relative to `anchorA` onto whichever axis (horizontal or vertical) is closer
 * in screen-pixel space, preserving exact `anchorA.price` (horizontal) or exact `anchorA.time`
 * (vertical).
 */
export function snapTrendlineAnchorsOrtho(
  anchorA: { time: number; price: number },
  anchorB: { time: number; price: number },
  proj: Pick<OrthoProjectorLike, 'xOf' | 'yOf'>,
  paneId = 'price'
): { axis: 'horizontal' | 'vertical'; anchorB: { time: number; price: number } } {
  const xA = proj.xOf(anchorA.time);
  const yA = proj.yOf(anchorA.price, paneId);
  const xB = proj.xOf(anchorB.time);
  const yB = proj.yOf(anchorB.price, paneId);
  if (
    xA == null ||
    yA == null ||
    xB == null ||
    yB == null ||
    !Number.isFinite(xA) ||
    !Number.isFinite(yA) ||
    !Number.isFinite(xB) ||
    !Number.isFinite(yB)
  ) {
    return {
      axis: 'horizontal',
      anchorB: { time: anchorB.time, price: anchorA.price },
    };
  }
  const dx = Math.abs(xB - xA);
  const dy = Math.abs(yB - yA);
  if (dx >= dy) {
    return {
      axis: 'horizontal',
      anchorB: { time: anchorB.time, price: anchorA.price },
    };
  }
  return {
    axis: 'vertical',
    anchorB: { time: anchorA.time, price: anchorB.price },
  };
}

/**
 * Snaps a two-point trendline strictly Horizontal or Vertical while always keeping the
 * left-most endpoint anchored and moving only the right-most endpoint (preserving original
 * anchor array slot order for directional types like ray/arrow).
 */
export function snapTrendlineEndpointsOrtho(
  a0: { time: number; price: number },
  a1: { time: number; price: number },
  proj: Pick<OrthoProjectorLike, 'xOf' | 'yOf'>,
  paneId = 'price'
): {
  axis: 'horizontal' | 'vertical';
  leftIndex: 0 | 1;
  anchors: [{ time: number; price: number }, { time: number; price: number }];
} {
  const x0 = proj.xOf(a0.time);
  const x1 = proj.xOf(a1.time);
  const leftIndex: 0 | 1 =
    Number.isFinite(x0) && Number.isFinite(x1) && x0 !== x1
      ? x0 < x1
        ? 0
        : 1
      : a0.time <= a1.time
        ? 0
        : 1;
  const leftAnchor = leftIndex === 0 ? a0 : a1;
  const rightAnchor = leftIndex === 0 ? a1 : a0;
  const snapped = snapTrendlineAnchorsOrtho(leftAnchor, rightAnchor, proj, paneId);
  const nextLeft = { time: leftAnchor.time, price: leftAnchor.price };
  const nextRight = snapped.anchorB;
  return {
    axis: snapped.axis,
    leftIndex,
    anchors: leftIndex === 0 ? [nextLeft, nextRight] : [nextRight, nextLeft],
  };
}

const TRENDLINE_ORTHO_ICON_SVG =
  '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 3.5V13.5H14.5"/><path d="M4.5 10.5H7.5V13.5" stroke-width="1.25" stroke-opacity="0.7"/><circle cx="4.5" cy="3.5" r="1.25" fill="currentColor" stroke="none"/><circle cx="14.5" cy="13.5" r="1.25" fill="currentColor" stroke="none"/></svg>';

const TRENDLINE_ORTHO_CHECK_SVG =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5L6.5 11.5L12.5 4.5"/></svg>';

export interface VelaTrendlineOrthoControllerHandle {
  isEnabled: () => boolean;
  setEnabled: (nextOn: boolean, alignIds?: string[]) => void;
  toggle: (alignIds?: string[]) => boolean;
  snapDrawingIds: (ids: string[]) => boolean;
  syncUi: () => void;
  uninstall: () => void;
}

/**
 * Installs Straight Horizontal/Vertical Lock support for Vela trendlines:
 * 1. Injects a toggle item inside Vela's left drawing-toolbar Lines sub-menu (`.vela-dtb-flyout`).
 * 2. Injects a toggle button inside Vela's floating trendline sub-menu (`.vela-dpop`).
 * 3. When ON, locks both new trendline placement and endpoint handle dragging strictly to
 *    Horizontal (exact pivot price) or Vertical (exact pivot time) in screen-pixel space.
 * 4. When OFF, trendlines move freely at any user-intended angle.
 */
export function installVelaTrendlineOrthoSupport(
  chart: unknown,
  options?: {
    getEnabled?: () => boolean;
    onChange?: (nextOn: boolean) => void;
    onDrawingsAligned?: () => void;
  }
): VelaTrendlineOrthoControllerHandle {
  type LiveOrthoDrawing = {
    id: string;
    type?: string;
    paneId?: string;
    locked?: boolean;
    anchors?: Array<{ time: number; price: number }>;
    serialize?: () => SerializedDrawing;
  };

  type OrthoInteractionLike = {
    state?: {
      kind?: string;
      id?: string;
      handle?: number;
      draft?: { type?: string; paneId?: string; anchors?: Array<{ time: number; price: number }> };
    };
    snapAt?: unknown;
    deps?: {
      projector?: () => OrthoProjectorLike | null;
    };
    byId?: (id: string) => LiveOrthoDrawing | undefined;
    down?: (x: number, y: number, mode?: string, shift?: boolean, mod?: boolean) => void;
    move?: (x: number, y: number, mode?: string, shift?: boolean) => void;
    resolveAngleSnapped?: (
      pivot: { time: number; price: number },
      paneId: string,
      x: number,
      y: number
    ) => { time: number; price: number };
  };

  type OrthoToolbarLike = {
    flyout?: HTMLElement | null;
    flyoutOwnerId?: string | null;
    flyoutSeparator?: () => HTMLElement;
    openGroupFlyout?: (group: {
      id?: string;
      tools?: Array<{ type?: string }>;
      sections?: Array<{ tools?: Array<{ type?: string }> }>;
    }) => void;
  };

  type OrthoPopupLike = {
    el?: HTMLElement | null;
    reposition?: () => void;
    open?: (
      drawings: Array<LiveOrthoDrawing>,
      anchor: unknown,
      actions: Record<string, unknown>,
      onClose?: (e?: unknown) => void
    ) => void;
  };

  const native = getVelaNativeRenderer(chart) as
    | (VelaNativeRendererLike & {
        userDrawings?: VelaNativeRendererLike['userDrawings'] & {
          drawings?: LiveOrthoDrawing[];
          emit?: (intent: Record<string, unknown>) => void;
          interaction?: OrthoInteractionLike;
          toolbar?: OrthoToolbarLike;
          popup?: OrthoPopupLike;
        };
      })
    | null;

  const ud = native?.userDrawings;
  let internalEnabled = options?.getEnabled ? Boolean(options.getEnabled()) : loadVelaTrendlineOrthoLock();

  const readEnabled = (): boolean =>
    options?.getEnabled ? Boolean(options.getEnabled()) : internalEnabled;

  if (!ud) {
    return {
      isEnabled: readEnabled,
      setEnabled: (nextOn: boolean) => {
        internalEnabled = Boolean(nextOn);
        saveVelaTrendlineOrthoLock(internalEnabled);
        options?.onChange?.(internalEnabled);
      },
      toggle: () => {
        internalEnabled = !readEnabled();
        saveVelaTrendlineOrthoLock(internalEnabled);
        options?.onChange?.(internalEnabled);
        return internalEnabled;
      },
      snapDrawingIds: () => false,
      syncUi: () => {},
      uninstall: () => {},
    };
  }

  let activeDpopBtn: HTMLButtonElement | null = null;
  let activeDpopTargets: LiveOrthoDrawing[] = [];
  let activeFlyoutBtn: HTMLButtonElement | null = null;
  let orthoSnapActive = false;

  const findDrawingById = (id: string): LiveOrthoDrawing | undefined => {
    if (typeof ud.interaction?.byId === 'function') {
      const hit = ud.interaction.byId(id);
      if (hit) return hit;
    }
    const list = (ud.drawings ?? []) as unknown as LiveOrthoDrawing[];
    return list.find((d) => d && d.id === id);
  };

  const resolveOrthoProjector = (): OrthoProjectorLike | null => {
    const raw = (ud.deps?.projector?.() ?? ud.interaction?.deps?.projector?.() ?? null) as
      | Partial<OrthoProjectorLike>
      | null;
    if (
      raw &&
      typeof raw.xOf === 'function' &&
      typeof raw.yOf === 'function' &&
      typeof raw.pxToPoint === 'function'
    ) {
      return raw as OrthoProjectorLike;
    }
    return null;
  };

  const snapDrawingIds = (ids: string[]): boolean => {
    if (!Array.isArray(ids) || ids.length === 0) return false;
    const proj = resolveOrthoProjector();
    if (!proj) return false;

    const c = chart as {
      drawings?: {
        update?: (id: string, patch: { anchors: Array<{ time: number; price: number }> }) => void;
      };
    };

    let changed = false;
    const updatedDocs: SerializedDrawing[] = [];

    for (const id of ids) {
      const d = findDrawingById(id);
      if (!d || d.locked || !isTrendlineOrthoType(d.type)) continue;
      if (!Array.isArray(d.anchors) || d.anchors.length < 2) continue;
      const a0 = d.anchors[0];
      const a1 = d.anchors[1];
      if (
        !a0 ||
        !a1 ||
        !Number.isFinite(a0.time) ||
        !Number.isFinite(a0.price) ||
        !Number.isFinite(a1.time) ||
        !Number.isFinite(a1.price)
      ) {
        continue;
      }
      const snapped = snapTrendlineEndpointsOrtho(a0, a1, proj, d.paneId || 'price');
      const [nextA0, nextA1] = snapped.anchors;
      if (
        nextA0.time === a0.time &&
        nextA0.price === a0.price &&
        nextA1.time === a1.time &&
        nextA1.price === a1.price
      ) {
        continue;
      }
      const nextAnchors = [
        nextA0,
        nextA1,
        ...d.anchors.slice(2).map((a) => ({ time: a.time, price: a.price })),
      ];
      if (typeof c?.drawings?.update === 'function') {
        try {
          c.drawings.update(d.id, { anchors: nextAnchors });
          changed = true;
          continue;
        } catch {
          // Fall through to direct instance update
        }
      }
      d.anchors = nextAnchors;
      if (typeof d.serialize === 'function') {
        updatedDocs.push(d.serialize());
      }
      changed = true;
    }

    if (updatedDocs.length > 0) {
      ud.emit?.({ kind: 'update', docs: updatedDocs });
    }
    if (changed) {
      options?.onDrawingsAligned?.();
    }
    return changed;
  };

  const paintDpopBtn = () => {
    const btn = activeDpopBtn;
    if (!btn) return;
    const on = readEnabled();
    const tip = on
      ? 'Straight H / V Line: ON (Click for Free Angle)'
      : 'Straight H / V Line: OFF (Click to lock Horizontal / Vertical)';
    btn.dataset.active = on ? '1' : '';
    btn.dataset.tip = tip;
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('aria-label', tip);
    btn.style.color = on ? '#00e0ff' : '';
  };

  const paintFlyoutBtn = () => {
    const btn = activeFlyoutBtn;
    if (!btn) return;
    const on = readEnabled();
    btn.dataset.selected = on ? '1' : '';
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    const checkEl = btn.querySelector<HTMLElement>('[data-ortho-check="1"]');
    const badgeEl = btn.querySelector<HTMLElement>('[data-ortho-badge="1"]');
    const stateEl = btn.querySelector<HTMLElement>('[data-ortho-state="1"]');
    if (checkEl) {
      checkEl.innerHTML = on ? TRENDLINE_ORTHO_CHECK_SVG : '';
      checkEl.style.color = on ? '#00e0ff' : '';
    }
    if (badgeEl) {
      badgeEl.style.color = on ? '#00e0ff' : '';
    }
    if (stateEl) {
      stateEl.textContent = on ? 'ON' : 'OFF';
      stateEl.style.color = on ? '#00e0ff' : 'var(--vela-fg-muted, #848e9c)';
    }
  };

  const syncUi = () => {
    paintDpopBtn();
    paintFlyoutBtn();
  };

  const setEnabled = (nextOn: boolean, alignIds?: string[]) => {
    const normalized = Boolean(nextOn);
    internalEnabled = normalized;
    saveVelaTrendlineOrthoLock(normalized);
    options?.onChange?.(normalized);
    if (normalized && alignIds && alignIds.length > 0) {
      snapDrawingIds(alignIds);
    }
    syncUi();
  };

  const toggle = (alignIds?: string[]): boolean => {
    const next = !readEnabled();
    setEnabled(next, alignIds);
    return next;
  };

  // 1. Hook Vela's DrawingInteraction so Straight H/V applies during both placement & handle dragging
  const interaction = ud.interaction;
  const origDown =
    interaction && typeof interaction.down === 'function'
      ? interaction.down.bind(interaction)
      : null;
  const origMove =
    interaction && typeof interaction.move === 'function'
      ? interaction.move.bind(interaction)
      : null;
  const origResolveAngleSnapped =
    interaction && typeof interaction.resolveAngleSnapped === 'function'
      ? interaction.resolveAngleSnapped.bind(interaction)
      : null;

  if (interaction && origResolveAngleSnapped) {
    interaction.resolveAngleSnapped = (pivot, paneId, x, y) => {
      if (orthoSnapActive) {
        const proj = resolveOrthoProjector();
        interaction.snapAt = null;
        if (proj) {
          return resolveOrthoSnappedPoint(pivot, paneId, x, y, proj);
        }
      }
      return origResolveAngleSnapped(pivot, paneId, x, y);
    };
  }

  if (interaction && origDown) {
    interaction.down = (x, y, mode = 'off', shift = false, mod = false) => {
      const shouldOrtho =
        readEnabled() &&
        !shift &&
        interaction.state?.kind === 'placing' &&
        isTrendlineOrthoType(interaction.state?.draft?.type);
      if (!shouldOrtho) {
        origDown(x, y, mode, shift, mod);
        return;
      }
      orthoSnapActive = true;
      try {
        origDown(x, y, mode, true, mod);
      } finally {
        orthoSnapActive = false;
      }
    };
  }

  if (interaction && origMove) {
    interaction.move = (x, y, mode = 'off', shift = false) => {
      if (!readEnabled() || shift) {
        origMove(x, y, mode, shift);
        return;
      }
      const st = interaction.state;
      let shouldOrtho = false;
      if (st?.kind === 'placing' && isTrendlineOrthoType(st.draft?.type)) {
        shouldOrtho = true;
      } else if (st?.kind === 'pressed' && typeof st.handle === 'number' && st.handle >= 0 && st.id) {
        const d = findDrawingById(st.id);
        if (d && isTrendlineOrthoType(d.type)) {
          shouldOrtho = true;
        }
      }
      if (!shouldOrtho) {
        origMove(x, y, mode, shift);
        return;
      }
      orthoSnapActive = true;
      try {
        origMove(x, y, mode, true);
      } finally {
        orthoSnapActive = false;
      }
    };
  }

  // 2. Hook Vela's left toolbar Lines sub-menu (`.vela-dtb-flyout`) to expose Straight H/V toggle
  const toolbar = ud.toolbar;
  const origOpenGroupFlyout =
    toolbar && typeof toolbar.openGroupFlyout === 'function'
      ? toolbar.openGroupFlyout.bind(toolbar)
      : null;

  const groupContainsTrendline = (group: {
    tools?: Array<{ type?: string }>;
    sections?: Array<{ tools?: Array<{ type?: string }> }>;
  }): boolean => {
    if (Array.isArray(group.tools) && group.tools.some((t) => t?.type === 'trendline')) {
      return true;
    }
    if (
      Array.isArray(group.sections) &&
      group.sections.some((sec) => Array.isArray(sec?.tools) && sec.tools.some((t) => t?.type === 'trendline'))
    ) {
      return true;
    }
    return false;
  };

  if (toolbar && origOpenGroupFlyout) {
    toolbar.openGroupFlyout = (group) => {
      activeFlyoutBtn = null;
      origOpenGroupFlyout(group);
      const fly = toolbar.flyout;
      if (!fly || !group || !groupContainsTrendline(group)) return;
      if (fly.querySelector('[data-sentinel-trendline-ortho-flyout="1"]')) return;

      const sep =
        typeof toolbar.flyoutSeparator === 'function'
          ? toolbar.flyoutSeparator()
          : (() => {
              const div = document.createElement('div');
              div.style.cssText = 'height:1px;margin:4px 8px;background:var(--vela-border, rgba(255,255,255,0.12));';
              return div;
            })();
      fly.appendChild(sep);

      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'vela-dtb-item';
      item.dataset.sentinelTrendlineOrthoFlyout = '1';
      item.dataset.testid = 'vela-flyout-trendline-ortho-btn';
      item.setAttribute('aria-label', 'Straight H / V Line');
      item.style.cssText =
        'display:flex;align-items:center;gap:10px;padding:4px 10px 4px 6px;cursor:pointer;color:inherit;border-radius:var(--vela-radius-sm, 4px);font-size:13px;white-space:nowrap;min-width:148px;border:none;background:transparent;';

      const badge = document.createElement('span');
      badge.className = 'vela-dtb-badge';
      badge.dataset.orthoBadge = '1';
      badge.style.cssText = 'width:18px;height:18px;display:flex;align-items:center;justify-content:center;flex:none;';
      badge.innerHTML = TRENDLINE_ORTHO_ICON_SVG.replace('<svg ', '<svg width="16" height="16" ');
      item.appendChild(badge);

      const label = document.createElement('span');
      label.textContent = 'Straight H / V';
      label.style.cssText = 'flex:1 1 auto;text-align:left;';
      item.appendChild(label);

      const check = document.createElement('span');
      check.dataset.orthoCheck = '1';
      check.style.cssText = 'width:14px;height:14px;display:flex;align-items:center;justify-content:center;flex:none;';
      item.appendChild(check);

      const stateTag = document.createElement('span');
      stateTag.dataset.orthoState = '1';
      stateTag.style.cssText =
        'flex:none;font-size:10px;font-weight:700;letter-spacing:0.04em;min-width:22px;text-align:right;';
      item.appendChild(stateTag);

      item.addEventListener('pointerdown', (e) => e.stopPropagation());
      item.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        toggle();
      });

      fly.appendChild(item);
      activeFlyoutBtn = item;
      paintFlyoutBtn();
    };
  }

  // 3. Hook Vela's floating trendline sub-menu (`.vela-dpop`) to expose Straight H/V toggle
  const popup = ud.popup;
  const origPopupOpen =
    popup && typeof popup.open === 'function' ? popup.open.bind(popup) : null;

  if (popup && origPopupOpen) {
    popup.open = (drawings, anchor, actions, onClose) => {
      activeDpopBtn = null;
      activeDpopTargets = [];
      origPopupOpen(drawings, anchor, actions, onClose);
      const el = popup.el;
      if (!el || !Array.isArray(drawings) || drawings.length === 0) return;
      if (!drawings.every((d) => isTrendlineOrthoType(d?.type))) return;
      if (el.querySelector('[data-sentinel-trendline-ortho-dpop="1"]')) return;

      const bar = el.firstElementChild as HTMLElement | null;
      if (!bar) return;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'vela-dpop-btn';
      btn.dataset.sentinelTrendlineOrthoDpop = '1';
      btn.dataset.testid = 'vela-dpop-trendline-ortho-btn';
      btn.style.cssText =
        'width:28px;height:28px;display:flex;align-items:center;justify-content:center;cursor:pointer;color:inherit;border:none;border-radius:5px;padding:0;';
      btn.innerHTML = TRENDLINE_ORTHO_ICON_SVG.replace('<svg ', '<svg width="16" height="16" ');

      btn.addEventListener('pointerdown', (e) => e.stopPropagation());
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        const ids = activeDpopTargets.map((d) => d.id);
        toggle(ids);
      });

      // Insert right before the bar divider (or before Lock/Delete buttons) for natural grouping with line style controls
      const barChildren = Array.from(bar.children) as HTMLElement[];
      const divider = barChildren.find(
        (child) => child.tagName === 'DIV' && (child.style.width === '1px' || child.offsetWidth === 1)
      );
      if (divider && divider.parentElement === bar) {
        bar.insertBefore(btn, divider);
      } else {
        bar.appendChild(btn);
      }

      activeDpopBtn = btn;
      activeDpopTargets = [...drawings];
      paintDpopBtn();
      popup.reposition?.();
    };
  }

  const onSyncEvent = (ev: Event) => {
    const detail = (ev as CustomEvent<{ enabled?: boolean }>).detail;
    if (typeof detail?.enabled === 'boolean') {
      internalEnabled = detail.enabled;
    }
    syncUi();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(VELA_TRENDLINE_ORTHO_EVENT, onSyncEvent);
  }

  return {
    isEnabled: readEnabled,
    setEnabled,
    toggle,
    snapDrawingIds,
    syncUi,
    uninstall: () => {
      try {
        if (typeof window !== 'undefined') {
          window.removeEventListener(VELA_TRENDLINE_ORTHO_EVENT, onSyncEvent);
        }
        if (interaction && origDown) interaction.down = origDown;
        if (interaction && origMove) interaction.move = origMove;
        if (interaction && origResolveAngleSnapped) {
          interaction.resolveAngleSnapped = origResolveAngleSnapped;
        }
        if (toolbar && origOpenGroupFlyout) toolbar.openGroupFlyout = origOpenGroupFlyout;
        if (popup && origPopupOpen) popup.open = origPopupOpen;
        activeDpopBtn?.remove();
        activeDpopBtn = null;
        activeDpopTargets = [];
        activeFlyoutBtn?.remove();
        activeFlyoutBtn = null;
      } catch {
        // Safe guard
      }
    },
  };
}

export interface VelaCursorResolutionInput {
  phase: 'hover' | 'down' | 'move' | 'up' | 'leave';
  pointerType?: string;
  dragging: boolean;
  region?: string | null;
  drawingsInteractive?: boolean;
  activeTool?: string | null;
  eraserMode?: boolean;
  isMagnifierChipHovered?: boolean;
  isMarkGlyphHovered?: boolean;
  interactionKind?: string | null;
  hoveredDrawingLocked?: boolean | null;
  pressedDrawingLocked?: boolean | null;
}

/**
 * Resolves the exact CSS cursor for Vela's chart canvas (`dataCanvas` / `input.el`):
 * - Hovering or dragging an editable (unlocked) drawing or its handles -> `'default'` (arrow)
 * - Hovering or dragging a locked drawing -> `''` (inherits plot `'crosshair'`)
 * - Actively dragging/panning the chart (`region === 'data'`) -> `'grabbing'` (hand hold)
 * - Price/time/separator axes -> `'ns-resize' | 'ew-resize' | 'row-resize'`
 * - Default chart hover / placing -> `''` (inherits plot `'crosshair'`)
 */
export function resolveVelaCanvasCursor(input: VelaCursorResolutionInput): string {
  if (input.pointerType === 'touch') return '';
  if (input.phase === 'leave') return '';

  const region = input.region ?? 'data';

  if (input.dragging && input.phase !== 'up') {
    if (region === 'drawing') {
      if (input.eraserMode) return 'pointer';
      if (input.interactionKind === 'pressed' && input.pressedDrawingLocked === false) {
        return 'default';
      }
      return '';
    }
    if (region === 'price') return 'ns-resize';
    if (region === 'time') return 'ew-resize';
    if (region === 'separator') return 'row-resize';
    if (region === 'data' && input.phase === 'move') {
      return 'grabbing';
    }
    return '';
  }

  // Hover or post-release cursor evaluation
  if (input.eraserMode) return 'pointer';
  if (input.drawingsInteractive !== false && input.activeTool == null) {
    if (input.isMagnifierChipHovered) return 'pointer';
    if (input.hoveredDrawingLocked === false) return 'default';
  }
  if (input.isMarkGlyphHovered) return 'pointer';
  if (region === 'price') return 'ns-resize';
  if (region === 'time') return 'ew-resize';
  if (region === 'separator') return 'row-resize';
  return '';
}

interface VelaCursorInteractionLike {
  state?: {
    kind?: string;
    id?: string;
  };
  deps?: {
    activeTool?: () => string | null | undefined;
  };
  hitAt?: (x: number, y: number) => { id?: string; locked?: boolean } | null;
  byId?: (id: string) => { id?: string; locked?: boolean } | null;
  cursorAt?: (x: number, y: number) => string | null;
}

interface VelaCursorUserDrawingsLike {
  eraserMode?: boolean;
  activeTool?: string | null;
  interaction?: VelaCursorInteractionLike;
  magnifierChipAt?: (x: number, y: number) => boolean;
  cursorAt?: (x: number, y: number) => string | null;
}

interface VelaCursorInputLike {
  el?: HTMLElement | null;
  dragging?: boolean;
  region?: string;
  local?: (e: PointerEvent) => { x: number; y: number };
  regionAt?: (x: number, y: number) => string;
  onDown?: (e: PointerEvent) => void;
  onMove?: (e: PointerEvent) => void;
  onUp?: (e: PointerEvent) => void;
  onCancel?: (e: PointerEvent) => void;
  onLeave?: (e: PointerEvent) => void;
  attach?: (el: HTMLElement) => void;
  detach?: () => void;
}

interface VelaCursorNativeLike {
  input?: VelaCursorInputLike;
  userDrawings?: VelaCursorUserDrawingsLike;
  drawingsInteractive?: boolean;
  chrome?: {
    markGlyphAt?: (x: number, y: number) => boolean;
  };
}

/**
 * Installs crisp TradingView-style canvas cursors on Vela:
 * - Arrow (`default`) when hovering or dragging editable/unlocked drawings & handles
 * - Hand-hold (`grabbing`) while dragging/panning the chart plot
 * - Cleanly restores hover cursor immediately on `pointerup` / `pointercancel` / `pointerleave`
 */
export function installVelaCursorSupport(chart: unknown): () => void {
  const native = getVelaNativeRenderer(chart) as VelaCursorNativeLike | null;
  const input = native?.input;
  const ud = native?.userDrawings;
  const interaction = ud?.interaction;

  if (!native || !input) {
    return () => {};
  }

  const origInteractionCursorAt =
    interaction && typeof interaction.cursorAt === 'function'
      ? interaction.cursorAt.bind(interaction)
      : null;

  if (interaction && origInteractionCursorAt) {
    interaction.cursorAt = (x: number, y: number): string | null => {
      if (interaction.deps?.activeTool?.() != null) return null;
      const hit = typeof interaction.hitAt === 'function' ? interaction.hitAt(x, y) : null;
      if (!hit || hit.locked) return null;
      return 'default';
    };
  }

  const getLocalCoords = (e: PointerEvent): { x: number; y: number } | null => {
    if (typeof input.local === 'function') {
      try {
        const pt = input.local(e);
        if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) return pt;
      } catch {
        // Fallback below
      }
    }
    const el = input.el;
    if (!el || typeof el.getBoundingClientRect !== 'function') return null;
    const rect = el.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const applyCursor = (
    phase: VelaCursorResolutionInput['phase'],
    e?: PointerEvent
  ): void => {
    const el = input.el;
    if (!el || !el.style) return;
    if (e?.pointerType === 'touch') return;

    if (phase === 'leave') {
      el.style.cursor = '';
      return;
    }

    const pt = e ? getLocalCoords(e) : null;
    const x = pt?.x ?? 0;
    const y = pt?.y ?? 0;
    const dragging = Boolean(input.dragging);
    const region =
      dragging && phase !== 'up'
        ? input.region ?? 'data'
        : pt && typeof input.regionAt === 'function'
          ? input.regionAt(x, y)
          : input.region ?? 'data';

    const drawingsInteractive = native.drawingsInteractive !== false;
    const activeTool =
      ud?.activeTool ?? interaction?.deps?.activeTool?.() ?? null;
    const eraserMode = Boolean(ud?.eraserMode);
    const interactionKind = interaction?.state?.kind ?? 'idle';

    let pressedDrawingLocked: boolean | null = null;
    if (interactionKind === 'pressed' && interaction?.state?.id) {
      const pressed = interaction.byId?.(interaction.state.id) ?? null;
      pressedDrawingLocked = pressed ? Boolean(pressed.locked) : null;
    }

    let hoveredDrawingLocked: boolean | null = null;
    if (
      (!dragging || phase === 'up') &&
      pt &&
      drawingsInteractive &&
      activeTool == null &&
      !eraserMode
    ) {
      const hit = interaction?.hitAt?.(x, y) ?? null;
      hoveredDrawingLocked = hit ? Boolean(hit.locked) : null;
    }

    const isMagnifierChipHovered =
      (!dragging || phase === 'up') &&
      Boolean(
        pt &&
          drawingsInteractive &&
          activeTool == null &&
          ud?.magnifierChipAt?.(x, y)
      );
    const isMarkGlyphHovered =
      (!dragging || phase === 'up') &&
      Boolean(pt && native.chrome?.markGlyphAt?.(x, y));

    el.style.cursor = resolveVelaCanvasCursor({
      phase,
      pointerType: e?.pointerType,
      dragging,
      region,
      drawingsInteractive,
      activeTool,
      eraserMode,
      isMagnifierChipHovered,
      isMarkGlyphHovered,
      interactionKind,
      hoveredDrawingLocked,
      pressedDrawingLocked,
    });
  };

  const attachedEl = input.el ?? null;
  const canRebindEl =
    Boolean(attachedEl) &&
    typeof input.detach === 'function' &&
    typeof input.attach === 'function';
  if (canRebindEl) {
    input.detach!();
  }

  const origOnDown = typeof input.onDown === 'function' ? input.onDown : null;
  const origOnMove = typeof input.onMove === 'function' ? input.onMove : null;
  const origOnUp = typeof input.onUp === 'function' ? input.onUp : null;
  const origOnCancel = typeof input.onCancel === 'function' ? input.onCancel : null;
  const origOnLeave = typeof input.onLeave === 'function' ? input.onLeave : null;

  if (origOnDown) {
    input.onDown = (e: PointerEvent) => {
      origOnDown.call(input, e);
      if (input.dragging && input.region === 'drawing') {
        applyCursor('down', e);
      }
    };
  }

  if (origOnMove) {
    input.onMove = (e: PointerEvent) => {
      origOnMove.call(input, e);
      if (input.dragging) {
        applyCursor('move', e);
      }
    };
  }

  if (origOnUp) {
    input.onUp = (e: PointerEvent) => {
      origOnUp.call(input, e);
      if (!input.dragging) {
        applyCursor('up', e);
      }
    };
  }

  if (origOnCancel) {
    input.onCancel = (e: PointerEvent) => {
      origOnCancel.call(input, e);
      if (!input.dragging) {
        applyCursor('up', e);
      }
    };
  }

  if (origOnLeave) {
    input.onLeave = (e: PointerEvent) => {
      origOnLeave.call(input, e);
      if (!input.dragging) {
        applyCursor('leave', e);
      }
    };
  }

  if (canRebindEl && attachedEl) {
    input.attach!(attachedEl);
  }

  return () => {
    try {
      if (interaction && origInteractionCursorAt) {
        interaction.cursorAt = origInteractionCursorAt;
      }
      const currentEl = input.el ?? null;
      const canRestoreEl =
        Boolean(currentEl) &&
        typeof input.detach === 'function' &&
        typeof input.attach === 'function';
      if (canRestoreEl) {
        input.detach!();
      }
      if (origOnDown) input.onDown = origOnDown;
      if (origOnMove) input.onMove = origOnMove;
      if (origOnUp) input.onUp = origOnUp;
      if (origOnCancel) input.onCancel = origOnCancel;
      if (origOnLeave) input.onLeave = origOnLeave;
      if (canRestoreEl && currentEl) {
        input.attach!(currentEl);
        if (currentEl.style) currentEl.style.cursor = '';
      }
    } catch {
      // Safe guard
    }
  };
}

export type VelaHandleVisualState = 'selected' | 'hovered' | 'dragged' | 'locked' | 'placing';

export interface VelaHandleAnimFrame {
  scale: number;
  fillColor: string;
  strokeColor: string;
  strokeWidth: number;
  glowAlpha: number;
  glowBlur: number;
  ringRadiusExtra: number;
  ringAlpha: number;
  ringWidth: number;
  active: boolean;
}

const HANDLE_BASE_RADIUS = 4.5;
const HANDLE_SELECT_POP_MS = 220;
const HANDLE_SELECT_RIPPLE_MS = 380;
const HANDLE_SELECT_GLOW_MS = 340;
const HANDLE_HOVER_EASE_MS = 140;
const HANDLE_MAX_ANIM_MS = Math.max(
  HANDLE_SELECT_POP_MS,
  HANDLE_SELECT_RIPPLE_MS,
  HANDLE_SELECT_GLOW_MS
);

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function easeOutCubic(t: number): number {
  const u = 1 - clamp01(t);
  return 1 - u * u * u;
}

function easeOutBack(t: number): number {
  const x = clamp01(t);
  const c1 = 1.9;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/**
 * Pure frame calculator for Vela drawing selection handles.
 * Keeps pop-in scale, click ripple ring, and glow math deterministic and unit-testable.
 */
export function computeHandleAnimState(
  state: VelaHandleVisualState,
  elapsedMs: number,
  reducedMotion = false
): VelaHandleAnimFrame {
  const t = Number.isFinite(elapsedMs) ? Math.max(0, elapsedMs) : HANDLE_MAX_ANIM_MS;

  if (state === 'placing') {
    return {
      scale: 1.05,
      fillColor: '#0b0e14',
      strokeColor: '#38bdf8',
      strokeWidth: 1.75,
      glowAlpha: 0.2,
      glowBlur: 6,
      ringRadiusExtra: 0,
      ringAlpha: 0,
      ringWidth: 0,
      active: false,
    };
  }

  if (state === 'dragged') {
    const burst = reducedMotion ? 0 : 1 - easeOutCubic(t / 240);
    return {
      scale: 1.28 + burst * 0.08,
      fillColor: '#0b0e14',
      strokeColor: '#60a5fa',
      strokeWidth: 2.25,
      glowAlpha: 0.44 + burst * 0.22,
      glowBlur: 11,
      ringRadiusExtra: 4.5 + (reducedMotion ? 0 : easeOutCubic(t / 280) * 1.5),
      ringAlpha: 0.32 + burst * 0.2,
      ringWidth: 1.4,
      active: !reducedMotion && t < 280,
    };
  }

  if (state === 'locked') {
    if (reducedMotion) {
      return {
        scale: 1.04,
        fillColor: '#0b0e14',
        strokeColor: '#f59e0b',
        strokeWidth: 1.75,
        glowAlpha: 0.14,
        glowBlur: 6,
        ringRadiusExtra: 0,
        ringAlpha: 0,
        ringWidth: 0,
        active: false,
      };
    }
    const popProgress = clamp01(t / HANDLE_SELECT_POP_MS);
    const rippleProgress = clamp01(t / 320);
    const glowProgress = clamp01(t / 300);
    const popScale =
      popProgress < 1 ? 0.85 + easeOutBack(popProgress) * (1.04 - 0.85) : 1.04;
    const rippleEase = easeOutCubic(rippleProgress);
    const glowFade = 1 - easeOutCubic(glowProgress);
    return {
      scale: popScale,
      fillColor: '#0b0e14',
      strokeColor: '#f59e0b',
      strokeWidth: 1.75,
      glowAlpha: 0.14 + glowFade * 0.26,
      glowBlur: 6 + glowFade * 5,
      ringRadiusExtra: rippleEase * 10,
      ringAlpha: rippleProgress < 1 ? (1 - rippleEase) * 0.42 : 0,
      ringWidth: 1.25,
      active: t < 320,
    };
  }

  if (state === 'hovered') {
    const hoverEase = reducedMotion ? 1 : easeOutCubic(t / HANDLE_HOVER_EASE_MS);
    return {
      scale: 1 + hoverEase * 0.12,
      fillColor: 'rgba(11, 14, 20, 0.9)',
      strokeColor: '#38bdf8',
      strokeWidth: 1.5 + hoverEase * 0.35,
      glowAlpha: hoverEase * 0.18,
      glowBlur: 5 + hoverEase * 3,
      ringRadiusExtra: hoverEase * 3,
      ringAlpha: hoverEase * 0.22,
      ringWidth: 1,
      active: !reducedMotion && t < HANDLE_HOVER_EASE_MS,
    };
  }

  // 'selected'
  if (reducedMotion) {
    return {
      scale: 1.14,
      fillColor: '#0b0e14',
      strokeColor: '#38bdf8',
      strokeWidth: 2,
      glowAlpha: 0.22,
      glowBlur: 8,
      ringRadiusExtra: 0,
      ringAlpha: 0,
      ringWidth: 0,
      active: false,
    };
  }

  const popProgress = clamp01(t / HANDLE_SELECT_POP_MS);
  const rippleProgress = clamp01(t / HANDLE_SELECT_RIPPLE_MS);
  const glowProgress = clamp01(t / HANDLE_SELECT_GLOW_MS);
  const popScale =
    popProgress < 1 ? 0.78 + easeOutBack(popProgress) * (1.14 - 0.78) : 1.14;
  const rippleEase = easeOutCubic(rippleProgress);
  const glowFade = 1 - easeOutCubic(glowProgress);

  return {
    scale: popScale,
    fillColor: '#0b0e14',
    strokeColor: '#38bdf8',
    strokeWidth: 2,
    glowAlpha: 0.22 + glowFade * 0.4,
    glowBlur: 7 + glowFade * 6,
    ringRadiusExtra: rippleEase * 14,
    ringAlpha: rippleProgress < 1 ? (1 - rippleEase) * 0.62 : 0,
    ringWidth: 1.5 - rippleEase * 0.5,
    active: t < HANDLE_MAX_ANIM_MS,
  };
}

function getPrefersReducedMotion(): boolean {
  try {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

function nowTimestamp(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function drawEnhancedHandlePoints(
  ctx: CanvasRenderingContext2D,
  points: ReadonlyArray<readonly [number, number]>,
  frame: VelaHandleAnimFrame
): void {
  if (!points.length) return;
  const radius = HANDLE_BASE_RADIUS * frame.scale;

  ctx.save();
  ctx.setLineDash([]);

  // 1. Expanding click ripple / subtle outer focus ring
  if (frame.ringAlpha > 0.01 && frame.ringWidth > 0) {
    ctx.beginPath();
    for (const [x, y] of points) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const ringRadius = Math.max(radius, HANDLE_BASE_RADIUS + frame.ringRadiusExtra);
      ctx.moveTo(x + ringRadius, y);
      ctx.arc(x, y, ringRadius, 0, Math.PI * 2);
    }
    ctx.strokeStyle = frame.strokeColor;
    ctx.lineWidth = frame.ringWidth;
    ctx.globalAlpha = frame.ringAlpha;
    ctx.stroke();
  }

  // 2. Soft halo + crisp high-contrast handle core
  ctx.globalAlpha = 1;
  ctx.lineWidth = frame.strokeWidth;
  ctx.fillStyle = frame.fillColor;
  ctx.strokeStyle = frame.strokeColor;

  for (const [x, y] of points) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();

    if (frame.glowAlpha > 0.01) {
      ctx.save();
      ctx.shadowColor = frame.strokeColor;
      ctx.shadowBlur = frame.glowBlur;
      ctx.globalAlpha = Math.min(1, 0.35 + frame.glowAlpha);
      ctx.stroke();
      ctx.restore();
    }

    ctx.stroke();
  }

  ctx.restore();
}

interface VelaHandlePainterLike {
  targets?: {
    selected?: ReadonlySet<string> | null;
    hovered?: string | null;
    dragged?: string | null;
    mutedLabel?: string | null;
  };
  paintAll?: (
    ctx: CanvasRenderingContext2D,
    drawings: unknown[],
    proj: unknown,
    theme: unknown,
    targets?: {
      selected?: ReadonlySet<string> | null;
      hovered?: string | null;
      dragged?: string | null;
      mutedLabel?: string | null;
    }
  ) => void;
  paintHighlights?: (
    ctx: CanvasRenderingContext2D,
    drawings: unknown[],
    proj: unknown,
    highlightIds: ReadonlySet<string>
  ) => void;
  paintClipped?: (
    ctx: CanvasRenderingContext2D,
    drawing: unknown,
    proj: unknown,
    paint: () => void
  ) => void;
  paintHandles?: (ctx: CanvasRenderingContext2D, points: ReadonlyArray<readonly [number, number]>) => void;
}

interface VelaHandleDrawingLike {
  id?: string;
  visible?: boolean;
  locked?: boolean;
  handlePoints?: (proj: unknown) => ReadonlyArray<readonly [number, number]>;
}

/**
 * Installs 60fps canvas micro-animations and highlight effects on Vela drawing selection handles:
 * - Pop-in scale + expanding click ripple ring when a drawing is clicked/selected
 * - Subtle hover swell and focus ring before clicking
 * - Elevated luminous ring while dragging handles
 * - Amber indicator for locked drawings
 * - Respects `prefers-reduced-motion` and stops scheduling RAF immediately once settled.
 */
export function installVelaHandleHighlightSupport(chart: unknown): () => void {
  const native = getVelaNativeRenderer(chart);
  const userDrawings = native?.userDrawings as
    | {
        ctx?: CanvasRenderingContext2D | null;
        painter?: VelaHandlePainterLike | null;
        selectedIds?: ReadonlySet<string> | null;
        hoveredId?: string | null;
        interaction?: { activeDragId?: () => string | null } | null;
        render?: () => void;
      }
    | undefined;
  const painter = userDrawings?.painter;

  if (
    !userDrawings ||
    !painter ||
    typeof painter.paintHighlights !== 'function' ||
    typeof painter.paintHandles !== 'function'
  ) {
    return () => {};
  }

  const origPaintAll = typeof painter.paintAll === 'function' ? painter.paintAll : null;
  const origPaintHighlights = painter.paintHighlights;
  const origPaintHandles = painter.paintHandles;

  let snapshotTargets: VelaHandlePainterLike['targets'] | null = null;
  let activeHandleFrame: VelaHandleAnimFrame | null = null;
  let rafId: number | null = null;
  let needsAnotherFrame = false;
  let uninstalled = false;

  const selectedStartedAt = new Map<string, number>();
  const hoveredStartedAt = new Map<string, number>();
  const draggedStartedAt = new Map<string, number>();

  let prevSelectedIds = new Set<string>();
  let prevHoveredId: string | null = null;
  let prevDraggedId: string | null = null;

  const scheduleFrame = () => {
    if (uninstalled || rafId !== null) return;
    const raf =
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame.bind(window)
        : typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame
          : null;
    if (!raf) return;
    rafId = raf(() => {
      rafId = null;
      if (uninstalled) return;
      try {
        userDrawings.render?.();
      } catch {
        // Ignore teardown render errors
      }
    });
  };

  const cancelFrame = () => {
    if (rafId === null) return;
    const caf =
      typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function'
        ? window.cancelAnimationFrame.bind(window)
        : typeof cancelAnimationFrame === 'function'
          ? cancelAnimationFrame
          : null;
    caf?.(rafId);
    rafId = null;
  };

  const syncTransitions = (
    selected: ReadonlySet<string> | null | undefined,
    hovered: string | null | undefined,
    dragged: string | null | undefined,
    now: number
  ) => {
    const nextSelected = new Set<string>();
    if (selected) {
      for (const id of selected) {
        if (!id) continue;
        nextSelected.add(id);
        if (!prevSelectedIds.has(id)) {
          selectedStartedAt.set(id, now);
        }
      }
    }
    for (const oldId of [...selectedStartedAt.keys()]) {
      if (!nextSelected.has(oldId)) {
        selectedStartedAt.delete(oldId);
      }
    }
    prevSelectedIds = nextSelected;

    const nextHovered = hovered || null;
    if (nextHovered !== prevHoveredId) {
      if (prevHoveredId) hoveredStartedAt.delete(prevHoveredId);
      if (nextHovered) hoveredStartedAt.set(nextHovered, now);
      prevHoveredId = nextHovered;
    }

    const nextDragged = dragged || null;
    if (nextDragged !== prevDraggedId) {
      if (prevDraggedId) draggedStartedAt.delete(prevDraggedId);
      if (nextDragged) draggedStartedAt.set(nextDragged, now);
      prevDraggedId = nextDragged;
    }
  };

  // Optional chart event hook so programmatic/external selections always trigger a crisp pop
  const chartEvents = chart as
    | { on?: (event: string, listener: (...args: unknown[]) => void) => (() => void) | void }
    | null
    | undefined;
  let unsubSelected: (() => void) | void;
  if (typeof chartEvents?.on === 'function') {
    try {
      unsubSelected = chartEvents.on('drawing:selected', (payload: unknown) => {
        if (uninstalled) return;
        const now = nowTimestamp();
        if (typeof payload === 'string' && payload) {
          selectedStartedAt.set(payload, now);
          scheduleFrame();
          return;
        }
        const ids = Array.isArray(payload)
          ? payload
          : payload && typeof payload === 'object' && 'ids' in payload && Array.isArray((payload as { ids?: unknown }).ids)
            ? (payload as { ids: unknown[] }).ids
            : payload && typeof payload === 'object' && 'id' in payload && typeof (payload as { id?: unknown }).id === 'string'
              ? [(payload as { id: string }).id]
              : [];
        if (ids.length > 0) {
          for (const raw of ids) {
            if (typeof raw === 'string' && raw) {
              selectedStartedAt.set(raw, now);
            }
          }
          scheduleFrame();
        }
      });
    } catch {
      unsubSelected = undefined;
    }
  }

  if (origPaintAll) {
    painter.paintAll = function patchedPaintAll(ctx, drawings, proj, theme, targets = {}) {
      const prevSnapshot = snapshotTargets;
      snapshotTargets = targets;
      try {
        origPaintAll.call(this, ctx, drawings, proj, theme, targets);
      } finally {
        snapshotTargets = prevSnapshot;
      }
    };
  }

  painter.paintHighlights = function patchedPaintHighlights(ctx, drawings, proj, highlightIds) {
    const isInteractiveCtx = !userDrawings.ctx || ctx === userDrawings.ctx;
    const effectiveTargets = snapshotTargets ?? {
      selected: userDrawings.selectedIds ?? null,
      hovered: userDrawings.hoveredId ?? null,
      dragged: userDrawings.interaction?.activeDragId?.() ?? null,
    };
    const now = nowTimestamp();
    const reducedMotion = getPrefersReducedMotion();

    if (isInteractiveCtx) {
      syncTransitions(effectiveTargets.selected, effectiveTargets.hovered, effectiveTargets.dragged, now);
    }

    if (!highlightIds || highlightIds.size === 0) {
      return;
    }

    needsAnotherFrame = false;

    for (const raw of drawings) {
      const d = raw as VelaHandleDrawingLike | null | undefined;
      if (!d || d.visible === false || typeof d.id !== 'string' || !highlightIds.has(d.id)) {
        continue;
      }
      if (typeof d.handlePoints !== 'function') continue;

      const id = d.id;
      const isDragged = effectiveTargets.dragged === id;
      const isSelected = Boolean(effectiveTargets.selected?.has(id));
      const isLocked = Boolean(d.locked);

      let visualState: VelaHandleVisualState = 'hovered';
      let startedAt = hoveredStartedAt.get(id) ?? now;

      if (isDragged && !isLocked) {
        visualState = 'dragged';
        startedAt = draggedStartedAt.get(id) ?? now;
      } else if (isLocked && (isSelected || isDragged)) {
        visualState = 'locked';
        startedAt = selectedStartedAt.get(id) ?? now;
      } else if (isSelected) {
        visualState = 'selected';
        startedAt = selectedStartedAt.get(id) ?? now;
      } else if (isLocked) {
        visualState = 'locked';
        startedAt = hoveredStartedAt.get(id) ?? now;
      }

      const frame = computeHandleAnimState(visualState, now - startedAt, reducedMotion);
      if (isInteractiveCtx && frame.active) {
        needsAnotherFrame = true;
      }

      const paint = () => {
        const prevFrame = activeHandleFrame;
        activeHandleFrame = frame;
        try {
          painter.paintHandles?.(ctx, d.handlePoints!(proj));
        } finally {
          activeHandleFrame = prevFrame;
        }
      };

      if (typeof painter.paintClipped === 'function') {
        painter.paintClipped(ctx, d, proj, paint);
      } else {
        paint();
      }
    }

    if (isInteractiveCtx && needsAnotherFrame) {
      scheduleFrame();
    }
  };

  painter.paintHandles = function patchedPaintHandles(ctx, points) {
    if (!points || points.length === 0) return;
    const frame = activeHandleFrame ?? computeHandleAnimState('placing', HANDLE_MAX_ANIM_MS, true);
    drawEnhancedHandlePoints(ctx, points, frame);
  };

  return () => {
    uninstalled = true;
    cancelFrame();
    if (typeof unsubSelected === 'function') {
      try {
        unsubSelected();
      } catch {
        // Safe guard
      }
    }
    try {
      if (origPaintAll) painter.paintAll = origPaintAll;
      painter.paintHighlights = origPaintHighlights;
      painter.paintHandles = origPaintHandles;
    } catch {
      // Safe guard
    }
    selectedStartedAt.clear();
    hoveredStartedAt.clear();
    draggedStartedAt.clear();
  };
}
