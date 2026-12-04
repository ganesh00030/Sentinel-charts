export const DESKTOP_SHORTCUTS_STORAGE_KEY = 'sentinel_desktop_shortcuts_v1';

export type DesktopShortcutActionId =
  | 'toggleMaximizePane'
  | 'maximizePane'
  | 'restorePane'
  | 'toggleFullscreen'
  | 'nextPane'
  | 'focusPane1'
  | 'focusPane2'
  | 'focusPane3'
  | 'focusPane4'
  | 'layout1x1'
  | 'layout1x2'
  | 'layout2x1'
  | 'layout2x2'
  | 'openSymbolSearch'
  | 'openTradePanel'
  | 'goToDate'
  | 'openIndicators'
  | 'toggleRightSidebar'
  | 'openShortcuts';

export interface DesktopShortcutBehaviorOptions {
  doubleClickHudToMaximize: boolean;
  singleKeyPanelMode: boolean;
  escRestoresMaximizedFirst: boolean;
  typeLetterToSearch: boolean;
  typeDigitToInterval: boolean;
}

export interface DesktopShortcutsConfig {
  bindings: Record<DesktopShortcutActionId, string>;
  options: DesktopShortcutBehaviorOptions;
}

export interface DesktopShortcutMeta {
  id: DesktopShortcutActionId;
  category: 'panels' | 'workspace';
  label: string;
  description: string;
  defaultCombo: string;
  important?: boolean;
}

export const DESKTOP_SHORTCUT_METADATA: readonly DesktopShortcutMeta[] = [
  {
    id: 'toggleMaximizePane',
    category: 'panels',
    label: 'Maximize / Restore Panel',
    description: 'Toggle fullscreen focus on the active chart pane within a multi-chart grid',
    defaultCombo: 'Alt+M',
    important: true,
  },
  {
    id: 'maximizePane',
    category: 'panels',
    label: 'Maximize Active Panel',
    description: 'Expand the focused chart panel over the multi-chart grid',
    defaultCombo: 'Shift+M',
    important: true,
  },
  {
    id: 'restorePane',
    category: 'panels',
    label: 'Restore Panel Grid',
    description: 'Restore a maximized chart panel back to the split-grid view',
    defaultCombo: 'Shift+R',
    important: true,
  },
  {
    id: 'toggleFullscreen',
    category: 'panels',
    label: 'Chart Full Screen',
    description: 'Hide top toolbar, sidebars, and drawers for full-viewport charting',
    defaultCombo: 'Alt+Enter',
  },
  {
    id: 'nextPane',
    category: 'panels',
    label: 'Cycle Next Chart Panel',
    description: 'Move active focus to the next visible chart pane in the tab',
    defaultCombo: 'Tab',
  },
  {
    id: 'focusPane1',
    category: 'panels',
    label: 'Focus Panel 1',
    description: 'Select panel 1 in the current chart layout',
    defaultCombo: 'Alt+1',
  },
  {
    id: 'focusPane2',
    category: 'panels',
    label: 'Focus Panel 2',
    description: 'Select panel 2 in multi-pane layouts',
    defaultCombo: 'Alt+2',
  },
  {
    id: 'focusPane3',
    category: 'panels',
    label: 'Focus Panel 3',
    description: 'Select panel 3 in 2x2 grid layout',
    defaultCombo: 'Alt+3',
  },
  {
    id: 'focusPane4',
    category: 'panels',
    label: 'Focus Panel 4',
    description: 'Select panel 4 in 2x2 grid layout',
    defaultCombo: 'Alt+4',
  },
  {
    id: 'layout1x1',
    category: 'panels',
    label: 'Grid Layout 1x1',
    description: 'Switch current desktop tab to single chart view',
    defaultCombo: 'Alt+Shift+1',
  },
  {
    id: 'layout1x2',
    category: 'panels',
    label: 'Grid Layout 1x2',
    description: 'Switch current desktop tab to 2 side-by-side charts',
    defaultCombo: 'Alt+Shift+2',
  },
  {
    id: 'layout2x1',
    category: 'panels',
    label: 'Grid Layout 2x1',
    description: 'Switch current desktop tab to 2 stacked charts',
    defaultCombo: 'Alt+Shift+3',
  },
  {
    id: 'layout2x2',
    category: 'panels',
    label: 'Grid Layout 2x2',
    description: 'Switch current desktop tab to 4-chart quad grid',
    defaultCombo: 'Alt+Shift+4',
  },
  {
    id: 'openSymbolSearch',
    category: 'workspace',
    label: 'Symbol Search',
    description: 'Open pair & CRYPTOCAP:USDT.D search modal',
    defaultCombo: '/',
  },
  {
    id: 'openTradePanel',
    category: 'workspace',
    label: 'Open Trade Panel',
    description: 'Open order ticket & position calculator sidebar',
    defaultCombo: 'Shift+T',
  },
  {
    id: 'goToDate',
    category: 'workspace',
    label: 'Go to Date / Time',
    description: 'Jump active chart to a specific UTC timestamp',
    defaultCombo: 'Alt+G',
  },
  {
    id: 'openIndicators',
    category: 'workspace',
    label: 'Indicators & SMC',
    description: 'Open indicators, EMAs, RSI, and SMC configuration',
    defaultCombo: 'Alt+I',
  },
  {
    id: 'toggleRightSidebar',
    category: 'workspace',
    label: 'Toggle Right Sidebar',
    description: 'Show or collapse the watchlist / orderbook / notes panel',
    defaultCombo: 'Alt+R',
  },
  {
    id: 'openShortcuts',
    category: 'workspace',
    label: 'Desktop Shortcuts',
    description: 'Open this desktop keyboard shortcuts & panel options dialog',
    defaultCombo: 'Shift+?',
  },
];

export const BUILTIN_DRAWING_SHORTCUTS: ReadonlyArray<{ combo: string; label: string }> = [
  { combo: 'Alt+H', label: 'Horizontal Line' },
  { combo: 'Alt+T', label: 'Trendline' },
  { combo: 'Alt+V', label: 'Vertical Line' },
  { combo: 'Alt+F', label: 'Fib Retracement' },
  { combo: 'Alt+P', label: 'Long Position' },
  { combo: 'Alt+S', label: 'Short Position' },
  { combo: 'Alt+B', label: 'Range Box' },
  { combo: 'Alt+A', label: 'Price Alert Tool' },
];

export const DEFAULT_DESKTOP_SHORTCUTS_CONFIG: DesktopShortcutsConfig = {
  bindings: DESKTOP_SHORTCUT_METADATA.reduce(
    (acc, item) => {
      acc[item.id] = item.defaultCombo;
      return acc;
    },
    {} as Record<DesktopShortcutActionId, string>
  ),
  options: {
    doubleClickHudToMaximize: true,
    singleKeyPanelMode: false,
    escRestoresMaximizedFirst: true,
    typeLetterToSearch: true,
    typeDigitToInterval: true,
  },
};

const MODIFIER_ONLY_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'NumLock',
  'ScrollLock',
]);

const SPECIAL_KEY_ALIASES: Record<string, string> = {
  ' ': 'Space',
  Spacebar: 'Space',
  Esc: 'Escape',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
};

export interface KeyboardEventLike {
  key: string;
  code?: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export function normalizeKeyboardEventToCombo(e: KeyboardEventLike): string | null {
  if (!e.key || MODIFIER_ONLY_KEYS.has(e.key)) {
    return null;
  }

  const parts: string[] = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.metaKey) parts.push('Meta');

  let baseKey = SPECIAL_KEY_ALIASES[e.key] ?? e.key;
  const code = e.code ?? '';

  // Handle Alt/Shift OS key translation cleanly via physical code (crucial on macOS Option+key & AltGr keyboards)
  const letterMatch = /^Key([A-Z])$/.exec(code);
  const digitMatch = /^Digit([0-9])$/.exec(code);
  const numpadMatch = /^Numpad([0-9])$/.exec(code);

  if (code === 'Enter' || code === 'NumpadEnter') {
    baseKey = 'Enter';
  } else if (code === 'Tab') {
    baseKey = 'Tab';
  } else if (code === 'Slash' && !e.ctrlKey && !e.altKey && !e.metaKey) {
    if (e.shiftKey || baseKey === '?') {
      parts.push('Shift');
      parts.push('?');
      return parts.join('+');
    }
    parts.push('/');
    return parts.join('+');
  } else if (letterMatch && (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)) {
    baseKey = letterMatch[1];
  } else if (digitMatch && (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)) {
    baseKey = digitMatch[1];
  } else if (numpadMatch) {
    baseKey = numpadMatch[1];
  } else if (baseKey === '?') {
    if (e.shiftKey || !e.ctrlKey && !e.altKey && !e.metaKey) {
      parts.push('Shift');
    }
    parts.push('?');
    return parts.join('+');
  } else if (baseKey.length === 1) {
    baseKey = baseKey.toUpperCase();
  }

  if (e.shiftKey && baseKey !== 'Shift') {
    parts.push('Shift');
  }

  parts.push(baseKey);
  return parts.join('+');
}

export function normalizeShortcutComboString(combo: string): string {
  const trimmed = (combo || '').trim();
  if (!trimmed) return '';
  const tokens = trimmed
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return '';

  const hasCtrl = tokens.some((t) => t.toLowerCase() === 'ctrl' || t.toLowerCase() === 'control');
  const hasAlt = tokens.some((t) => t.toLowerCase() === 'alt' || t.toLowerCase() === 'option');
  const hasMeta = tokens.some(
    (t) => t.toLowerCase() === 'meta' || t.toLowerCase() === 'cmd' || t.toLowerCase() === 'command'
  );
  const hasShift = tokens.some((t) => t.toLowerCase() === 'shift');

  const keyTokens = tokens.filter((t) => {
    const lower = t.toLowerCase();
    return (
      lower !== 'ctrl' &&
      lower !== 'control' &&
      lower !== 'alt' &&
      lower !== 'option' &&
      lower !== 'meta' &&
      lower !== 'cmd' &&
      lower !== 'command' &&
      lower !== 'shift'
    );
  });

  if (keyTokens.length === 0) return '';
  let mainKey = keyTokens[keyTokens.length - 1];
  const lowerMain = mainKey.toLowerCase();
  if (lowerMain === 'esc' || lowerMain === 'escape') mainKey = 'Escape';
  else if (lowerMain === 'enter' || lowerMain === 'return') mainKey = 'Enter';
  else if (lowerMain === 'tab') mainKey = 'Tab';
  else if (lowerMain === 'space' || lowerMain === 'spacebar') mainKey = 'Space';
  else if (mainKey.length === 1) mainKey = mainKey.toUpperCase();

  const out: string[] = [];
  if (hasCtrl) out.push('Ctrl');
  if (hasAlt) out.push('Alt');
  if (hasMeta) out.push('Meta');
  if (hasShift) out.push('Shift');
  out.push(mainKey);
  return out.join('+');
}

export function matchesShortcutEvent(e: KeyboardEventLike, combo: string): boolean {
  const normalizedTarget = normalizeShortcutComboString(combo);
  if (!normalizedTarget) return false;
  const eventCombo = normalizeKeyboardEventToCombo(e);
  if (!eventCombo) return false;
  return eventCombo === normalizedTarget;
}

export function formatShortcutCombo(combo: string): string {
  const normalized = normalizeShortcutComboString(combo);
  if (!normalized) return 'Unbound';
  return normalized
    .split('+')
    .map((part) => (part === 'Escape' ? 'Esc' : part))
    .join(' + ');
}

export function findShortcutConflict(
  bindings: Record<DesktopShortcutActionId, string>,
  targetActionId: DesktopShortcutActionId,
  candidateCombo: string
): { type: 'action'; actionId: DesktopShortcutActionId; label: string } | { type: 'drawing'; label: string } | null {
  const normalized = normalizeShortcutComboString(candidateCombo);
  if (!normalized) return null;

  const drawingMatch = BUILTIN_DRAWING_SHORTCUTS.find(
    (d) => normalizeShortcutComboString(d.combo) === normalized
  );
  if (drawingMatch) {
    return { type: 'drawing', label: drawingMatch.label };
  }

  for (const meta of DESKTOP_SHORTCUT_METADATA) {
    if (meta.id === targetActionId) continue;
    if (normalizeShortcutComboString(bindings[meta.id]) === normalized) {
      return { type: 'action', actionId: meta.id, label: meta.label };
    }
  }
  return null;
}

export function parseDesktopShortcutsConfig(raw: string | null): DesktopShortcutsConfig {
  const base: DesktopShortcutsConfig = {
    bindings: { ...DEFAULT_DESKTOP_SHORTCUTS_CONFIG.bindings },
    options: { ...DEFAULT_DESKTOP_SHORTCUTS_CONFIG.options },
  };
  if (!raw) return base;
  try {
    const parsed = JSON.parse(raw) as Partial<DesktopShortcutsConfig> | null;
    if (!parsed || typeof parsed !== 'object') return base;

    if (parsed.bindings && typeof parsed.bindings === 'object') {
      for (const meta of DESKTOP_SHORTCUT_METADATA) {
        const val = (parsed.bindings as Record<string, unknown>)[meta.id];
        if (typeof val === 'string') {
          base.bindings[meta.id] = val === '' ? '' : normalizeShortcutComboString(val);
        }
      }
    }

    if (parsed.options && typeof parsed.options === 'object') {
      const opts = parsed.options as Partial<DesktopShortcutBehaviorOptions>;
      if (typeof opts.doubleClickHudToMaximize === 'boolean') {
        base.options.doubleClickHudToMaximize = opts.doubleClickHudToMaximize;
      }
      if (typeof opts.singleKeyPanelMode === 'boolean') {
        base.options.singleKeyPanelMode = opts.singleKeyPanelMode;
      }
      if (typeof opts.escRestoresMaximizedFirst === 'boolean') {
        base.options.escRestoresMaximizedFirst = opts.escRestoresMaximizedFirst;
      }
      if (typeof opts.typeLetterToSearch === 'boolean') {
        base.options.typeLetterToSearch = opts.typeLetterToSearch;
      }
      if (typeof opts.typeDigitToInterval === 'boolean') {
        base.options.typeDigitToInterval = opts.typeDigitToInterval;
      }
    }
    return base;
  } catch {
    return base;
  }
}

export function loadDesktopShortcutsConfig(): DesktopShortcutsConfig {
  if (typeof window === 'undefined') {
    return parseDesktopShortcutsConfig(null);
  }
  try {
    return parseDesktopShortcutsConfig(window.localStorage.getItem(DESKTOP_SHORTCUTS_STORAGE_KEY));
  } catch {
    return parseDesktopShortcutsConfig(null);
  }
}

export function saveDesktopShortcutsConfig(config: DesktopShortcutsConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DESKTOP_SHORTCUTS_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}
