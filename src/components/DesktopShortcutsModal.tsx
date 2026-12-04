import { useEffect, useState } from 'react';
import {
  Keyboard,
  Maximize2,
  Minimize2,
  RotateCcw,
  X,
} from 'lucide-react';
import type { MultiChartLayoutType } from '../../shared/types';
import {
  BUILTIN_DRAWING_SHORTCUTS,
  DEFAULT_DESKTOP_SHORTCUTS_CONFIG,
  DESKTOP_SHORTCUT_METADATA,
  findShortcutConflict,
  formatShortcutCombo,
  normalizeKeyboardEventToCombo,
  type DesktopShortcutActionId,
  type DesktopShortcutBehaviorOptions,
  type DesktopShortcutsConfig,
} from '../lib/desktopShortcuts';

interface DesktopShortcutsModalProps {
  open: boolean;
  config: DesktopShortcutsConfig;
  layoutType: MultiChartLayoutType;
  isPaneMaximized: boolean;
  activeSymbol: string;
  onChangeConfig: (next: DesktopShortcutsConfig) => void;
  onMaximizeActivePane: () => void;
  onRestoreMaximizedPane: () => void;
  onClose: () => void;
}

export function DesktopShortcutsModal({
  open,
  config,
  layoutType,
  isPaneMaximized,
  activeSymbol,
  onChangeConfig,
  onMaximizeActivePane,
  onRestoreMaximizedPane,
  onClose,
}: DesktopShortcutsModalProps) {
  const [recordingId, setRecordingId] = useState<DesktopShortcutActionId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setRecordingId(null);
      setNotice(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !recordingId) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      if (e.key === 'Escape') {
        setRecordingId(null);
        setNotice(null);
        return;
      }

      const combo = normalizeKeyboardEventToCombo(e);
      if (!combo) return;

      const conflict = findShortcutConflict(config.bindings, recordingId, combo);
      if (conflict?.type === 'drawing') {
        setNotice(`${formatShortcutCombo(combo)} is reserved for Drawing (${conflict.label}).`);
        return;
      }

      const nextBindings = { ...config.bindings };
      if (conflict?.type === 'action') {
        nextBindings[conflict.actionId] = '';
        setNotice(
          `Assigned ${formatShortcutCombo(combo)} (unbound "${conflict.label}").`
        );
      } else {
        setNotice(null);
      }
      nextBindings[recordingId] = combo;

      onChangeConfig({
        ...config,
        bindings: nextBindings,
      });
      setRecordingId(null);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, recordingId, config, onChangeConfig]);

  if (!open) return null;

  const isMultiPane = layoutType !== '1x1';
  const panelActions = DESKTOP_SHORTCUT_METADATA.filter((item) => item.category === 'panels');
  const workspaceActions = DESKTOP_SHORTCUT_METADATA.filter(
    (item) => item.category === 'workspace'
  );

  const toggleOption = (key: keyof DesktopShortcutBehaviorOptions) => {
    onChangeConfig({
      ...config,
      options: {
        ...config.options,
        [key]: !config.options[key],
      },
    });
  };

  const clearBinding = (actionId: DesktopShortcutActionId) => {
    onChangeConfig({
      ...config,
      bindings: {
        ...config.bindings,
        [actionId]: '',
      },
    });
    if (recordingId === actionId) setRecordingId(null);
  };

  const resetDefaults = () => {
    onChangeConfig({
      bindings: { ...DEFAULT_DESKTOP_SHORTCUTS_CONFIG.bindings },
      options: { ...DEFAULT_DESKTOP_SHORTCUTS_CONFIG.options },
    });
    setRecordingId(null);
    setNotice('Restored default desktop shortcuts.');
  };

  const behaviorRows: Array<{
    key: keyof DesktopShortcutBehaviorOptions;
    title: string;
    detail: string;
  }> = [
    {
      key: 'doubleClickHudToMaximize',
      title: 'Double-click Chart Title to Maximize / Restore Panel',
      detail: 'Double-click any pane symbol header in 1x2, 2x1, or 2x2 mode to expand or restore.',
    },
    {
      key: 'singleKeyPanelMode',
      title: 'Single-Key Panel Mode (M = Max/Restore · F = Full Screen)',
      detail: 'Press M or F directly without modifiers when not typing inside an input.',
    },
    {
      key: 'escRestoresMaximizedFirst',
      title: 'Esc Restores Maximized Panel First',
      detail: 'When a grid panel is maximized, pressing Esc returns to split view before exiting full screen.',
    },
    {
      key: 'typeLetterToSearch',
      title: 'Type Letter (A–Z) for Quick Symbol Search',
      detail: 'Typing a letter on the desktop canvas opens Symbol Search immediately.',
    },
    {
      key: 'typeDigitToInterval',
      title: 'Type Digit (0–9) for Quick Timeframe Jump',
      detail: 'Typing a digit opens the interval picker (e.g. 15, 60, 240).',
    },
  ];

  const renderShortcutRow = (meta: (typeof DESKTOP_SHORTCUT_METADATA)[number]) => {
    const isRecording = recordingId === meta.id;
    const binding = config.bindings[meta.id] ?? '';
    return (
      <div
        key={meta.id}
        data-testid={`shortcut-row-${meta.id}`}
        className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg border transition-colors ${
          meta.important
            ? 'bg-[#101827] border-[#00e0ff]/30'
            : 'bg-[#090d14] border-[#1a2232]'
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#f1f5f9]">
            <span className="truncate">{meta.label}</span>
            {meta.important && (
              <span className="text-[10px] font-medium text-[#00e0ff]">· Priority</span>
            )}
          </div>
          <div className="text-[11px] text-[#7c90b0] truncate">{meta.description}</div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid={`shortcut-bind-btn-${meta.id}`}
            onClick={() => {
              setNotice(null);
              setRecordingId((cur) => (cur === meta.id ? null : meta.id));
            }}
            className={`min-w-[116px] px-2.5 py-1.5 rounded border text-xs font-mono-tabular font-semibold transition-colors cursor-pointer ${
              isRecording
                ? 'bg-[#00e0ff]/15 border-[#00e0ff] text-[#00e0ff] animate-pulse'
                : binding
                  ? 'bg-[#141c2b] border-[#293548] text-[#e2e8f0] hover:border-[#10b981]'
                  : 'bg-[#07090e] border-[#1e293b] text-[#64748b] hover:text-[#cbd5e1]'
            }`}
          >
            {isRecording ? 'Press key...' : formatShortcutCombo(binding)}
          </button>

          {binding && (
            <button
              type="button"
              onClick={() => clearBinding(meta.id)}
              title="Unbind shortcut"
              aria-label={`Clear shortcut for ${meta.label}`}
              className="p-1.5 rounded text-[#64748b] hover:text-[#f43f5e] hover:bg-[#1e293b] transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Desktop Shortcuts & Panel Options"
      data-testid="desktop-shortcuts-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88dvh] bg-[#0d1118] border border-[#1e293b] rounded-xl shadow-2xl flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#1a2232] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Keyboard className="w-5 h-5 text-[#00e0ff] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-sm font-sentinel font-bold tracking-wide text-[#f1f5f9]">
                Desktop Shortcuts &amp; Chart Panel Controls
              </h2>
              <p className="text-[11px] text-[#7c90b0] truncate">
                Customize panel maximize / restore bindings and desktop canvas hotkeys
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close desktop shortcuts modal"
            className="p-1.5 rounded-md text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#141c2b] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Live Multi-Pane Maximize / Restore Action Strip */}
          <div className="rounded-lg border border-[#1e293b] bg-[#07090e] p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-semibold text-[#f1f5f9]">
                Active Tab Grid: {layoutType} · Active Panel: {activeSymbol}
              </div>
              <div className="text-[11px] text-[#8b96a8]">
                {!isMultiPane
                  ? 'Switch to 1x2, 2x1, or 2x2 grid layout to maximize & restore individual panels.'
                  : isPaneMaximized
                    ? 'A chart panel is currently maximized over the grid.'
                    : 'All split chart panels are visible side-by-side.'}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="shortcuts-quick-maximize-btn"
                disabled={!isMultiPane || isPaneMaximized}
                onClick={onMaximizeActivePane}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-[#00e0ff]/15 border border-[#00e0ff]/50 text-[#00e0ff] hover:bg-[#00e0ff]/25 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Maximize Panel</span>
              </button>
              <button
                type="button"
                data-testid="shortcuts-quick-restore-btn"
                disabled={!isPaneMaximized}
                onClick={onRestoreMaximizedPane}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold bg-[#10b981]/15 border border-[#10b981]/50 text-[#10b981] hover:bg-[#10b981]/25 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Restore Panel</span>
              </button>
            </div>
          </div>

          {notice && (
            <div className="px-3 py-2 rounded-md border border-[#38bdf8]/40 bg-[#38bdf8]/10 text-xs text-[#bae6fd]">
              {notice}
            </div>
          )}

          {/* Chart Panel Maximize, Restore & Layouts */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-sentinel font-bold uppercase tracking-wider text-[#cbd5e1]">
                Chart Panel Maximize, Restore &amp; Grid
              </h3>
              <span className="text-[11px] text-[#64748b]">Click key button to rebind · Esc cancels</span>
            </div>
            <div className="space-y-1.5">{panelActions.map(renderShortcutRow)}</div>
          </section>

          {/* Desktop Behavior Toggles */}
          <section className="space-y-2">
            <h3 className="text-xs font-sentinel font-bold uppercase tracking-wider text-[#cbd5e1]">
              Desktop Behavior Options
            </h3>
            <div className="space-y-1.5">
              {behaviorRows.map((row) => {
                const active = config.options[row.key];
                return (
                  <button
                    key={row.key}
                    type="button"
                    role="switch"
                    aria-checked={active}
                    data-testid={`shortcut-option-${row.key}`}
                    onClick={() => toggleOption(row.key)}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-[#1a2232] bg-[#090d14] hover:border-[#293548] text-left cursor-pointer transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#f1f5f9]">{row.title}</div>
                      <div className="text-[11px] text-[#7c90b0]">{row.detail}</div>
                    </div>
                    <span
                      className={`inline-flex items-center w-8 h-4.5 rounded-full p-0.5 shrink-0 transition-colors ${
                        active ? 'bg-[#10b981]' : 'bg-[#1e293b]'
                      }`}
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded-full bg-[#07090e] transition-transform ${
                          active ? 'translate-x-3.5' : 'translate-x-0'
                        }`}
                      />
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Workspace Shortcuts */}
          <section className="space-y-2">
            <h3 className="text-xs font-sentinel font-bold uppercase tracking-wider text-[#cbd5e1]">
              Workspace &amp; Navigation
            </h3>
            <div className="space-y-1.5">{workspaceActions.map(renderShortcutRow)}</div>
          </section>

          {/* Built-in Drawing Shortcuts Reference */}
          <section className="space-y-2">
            <h3 className="text-xs font-sentinel font-bold uppercase tracking-wider text-[#cbd5e1]">
              Drawing Tool Hotkeys (Built-in)
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {BUILTIN_DRAWING_SHORTCUTS.map((item) => (
                <div
                  key={item.combo}
                  className="px-2.5 py-2 rounded-md border border-[#1a2232] bg-[#090d14] flex items-center justify-between gap-2 text-[11px]"
                >
                  <span className="text-[#94a3b8] truncate">{item.label}</span>
                  <span className="font-mono-tabular font-semibold text-[#e2e8f0] shrink-0">
                    {formatShortcutCombo(item.combo)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#1a2232] bg-[#090d14] flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            data-testid="shortcuts-reset-defaults-btn"
            onClick={resetDefaults}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#1e293b] text-xs font-medium text-[#94a3b8] hover:text-[#f1f5f9] hover:border-[#334155] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset Defaults</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-md bg-[#10b981] hover:bg-[#0ea572] text-[#07090e] text-xs font-bold transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
