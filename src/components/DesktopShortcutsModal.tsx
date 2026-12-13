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
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';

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
      title: 'Double-click / Double-tap Chart Title to Maximize Grid Panel',
      detail: 'Double-click or double-tap any pane symbol header in 1x2, 2x1, or 2x2 mode to expand or restore.',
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
            ? 'bg-primary/10 border-chart-2/40'
            : 'bg-background/60 border-border'
        }`}
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
            <span className="truncate">{meta.label}</span>
            {meta.important && (
              <Badge variant="outline" className="text-[10px] h-4 px-1.5 text-chart-1 border-chart-2/40">
                Priority
              </Badge>
            )}
          </div>
          <div className="text-[11px] text-muted-foreground truncate">{meta.description}</div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            variant={isRecording ? 'default' : 'outline'}
            size="xs"
            data-testid={`shortcut-bind-btn-${meta.id}`}
            onClick={() => {
              setNotice(null);
              setRecordingId((cur) => (cur === meta.id ? null : meta.id));
            }}
            className={`min-w-[116px] h-7 px-2.5 text-xs font-mono-tabular font-semibold ${
              isRecording
                ? 'bg-primary text-primary-foreground animate-pulse'
                : binding
                  ? 'bg-card border-border text-foreground hover:border-chart-2'
                  : 'bg-background/60 border-border text-muted-foreground'
            }`}
          >
            {isRecording ? 'Press key...' : formatShortcutCombo(binding)}
          </Button>

          {binding && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={() => clearBinding(meta.id)}
              title="Unbind shortcut"
              aria-label={`Clear shortcut for ${meta.label}`}
              className="text-muted-foreground hover:text-destructive"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Desktop Shortcuts & Panel Options"
        data-testid="desktop-shortcuts-modal"
        className="w-full sm:max-w-2xl max-h-[88dvh] p-0 gap-0 bg-popover text-popover-foreground border border-border rounded-xl shadow-2xl flex flex-col overflow-hidden"
      >
        <div className="px-5 py-3.5 border-b border-border flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Keyboard className="w-5 h-5 text-chart-2 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold tracking-wide text-foreground">
                Desktop Shortcuts &amp; Chart Panel Controls
              </h2>
              <p className="text-[11px] text-muted-foreground truncate">
                Customize panel maximize / restore bindings and desktop canvas hotkeys
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onClose}
            aria-label="Close desktop shortcuts modal"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <div className="p-5 space-y-5">
            <div className="rounded-lg border border-border bg-background/60 p-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="text-xs font-semibold text-foreground">
                  Active Tab Grid: {layoutType} · Active Panel: {activeSymbol}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {!isMultiPane
                    ? 'Switch to 1x2, 2x1, or 2x2 grid layout to maximize & restore individual panels.'
                    : isPaneMaximized
                      ? 'A chart panel is currently maximized over the grid.'
                      : 'All split chart panels are visible side-by-side.'}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="shortcuts-quick-maximize-btn"
                  disabled={!isMultiPane || isPaneMaximized}
                  onClick={onMaximizeActivePane}
                  className="text-xs font-semibold border-chart-2/50 text-chart-1 bg-primary/15 hover:bg-primary/25"
                >
                  <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Maximize Panel</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-testid="shortcuts-quick-restore-btn"
                  disabled={!isPaneMaximized}
                  onClick={onRestoreMaximizedPane}
                  className="text-xs font-semibold border-emerald-500/45 text-emerald-400 bg-emerald-500/15 hover:bg-emerald-500/25"
                >
                  <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Restore Panel</span>
                </Button>
              </div>
            </div>

            {notice && (
              <div className="px-3 py-2 rounded-md border border-chart-2/40 bg-primary/15 text-xs text-chart-1">
                {notice}
              </div>
            )}

            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                  Chart Panel Maximize, Restore &amp; Grid
                </h3>
                <span className="text-[11px] text-muted-foreground">Click key button to rebind · Esc cancels</span>
              </div>
              <div className="space-y-1.5">{panelActions.map(renderShortcutRow)}</div>
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                Desktop Behavior Options
              </h3>
              <div className="space-y-1.5">
                {behaviorRows.map((row) => {
                  const active = config.options[row.key];
                  return (
                    <div
                      key={row.key}
                      role="switch"
                      aria-checked={active}
                      data-testid={`shortcut-option-${row.key}`}
                      onClick={() => toggleOption(row.key)}
                      className="w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-border bg-background/60 hover:bg-accent/40 text-left cursor-pointer transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-foreground">{row.title}</div>
                        <div className="text-[11px] text-muted-foreground">{row.detail}</div>
                      </div>
                      <Switch checked={active} aria-hidden="true" className="pointer-events-none shrink-0" />
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                Workspace &amp; Navigation
              </h3>
              <div className="space-y-1.5">{workspaceActions.map(renderShortcutRow)}</div>
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                Drawing Tool Hotkeys (Built-in)
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {BUILTIN_DRAWING_SHORTCUTS.map((item) => (
                  <div
                    key={item.combo}
                    className="px-2.5 py-2 rounded-md border border-border bg-background/60 flex items-center justify-between gap-2 text-[11px]"
                  >
                    <span className="text-muted-foreground truncate">{item.label}</span>
                    <span className="font-mono-tabular font-semibold text-foreground shrink-0">
                      {formatShortcutCombo(item.combo)}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </ScrollArea>

        <div className="px-5 py-3 border-t border-border bg-card/50 flex items-center justify-between gap-3 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="shortcuts-reset-defaults-btn"
            onClick={resetDefaults}
            className="text-xs font-medium"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset Defaults</span>
          </Button>

          <Button type="button" size="sm" onClick={onClose} className="px-4 text-xs font-bold">
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
