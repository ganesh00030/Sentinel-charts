import { useMemo, useState } from 'react';
import {
  BellPlus,
  Eraser,
  Lock,
  Magnet,
  MousePointer2,
  Pin,
  Redo2,
  Ruler,
  Search,
  Star,
  Trash2,
  Undo2,
  Unlock,
  X,
} from 'lucide-react';
import type { DrawingTypeKey, SnapMode } from '@luxalgo/vela';
import {
  HARMONIC_PATTERN_SPECS,
  getVelaToolIcon,
  getVelaToolLabel,
  getVelaToolbarGroups,
  type VelaToolbarMode,
} from '../chart/velaDrawings';
import { VelaToolIcon } from './VelaToolIcon';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';

interface MobileDrawingsSheetProps {
  open: boolean;
  activeTool: DrawingTypeKey | null;
  activeMode: VelaToolbarMode;
  priceAlertActive: boolean;
  favoriteTools: DrawingTypeKey[];
  showFloatingFavorites: boolean;
  snapMode: SnapMode;
  stayMode: boolean;
  autoLock: boolean;
  allDrawingsLocked?: boolean;
  canUndo: boolean;
  canRedo: boolean;
  drawingCount: number;
  onSelectTool: (tool: DrawingTypeKey | null) => void;
  onSelectMode: (mode: VelaToolbarMode) => void;
  onTogglePriceAlert: () => void;
  onToggleFavorite: (tool: DrawingTypeKey) => void;
  onToggleFloatingFavorites: () => void;
  onCycleSnapMode: () => void;
  onToggleStayMode: () => void;
  onToggleAutoLock: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onClearAll: () => void;
  onClose: () => void;
}

export function MobileDrawingsSheet({
  open,
  activeTool,
  activeMode,
  priceAlertActive,
  favoriteTools,
  showFloatingFavorites,
  snapMode,
  stayMode,
  autoLock,
  allDrawingsLocked = false,
  canUndo,
  canRedo,
  drawingCount,
  onSelectTool,
  onSelectMode,
  onTogglePriceAlert,
  onToggleFavorite,
  onToggleFloatingFavorites,
  onCycleSnapMode,
  onToggleStayMode,
  onToggleAutoLock,
  onUndo,
  onRedo,
  onClearAll,
  onClose,
}: MobileDrawingsSheetProps) {
  const [search, setSearch] = useState('');
  const [activeGroupId, setActiveGroupId] = useState<string>('all');

  const groups = useMemo(() => getVelaToolbarGroups(), []);
  const favoriteSet = useMemo(() => new Set(favoriteTools), [favoriteTools]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groups
      .filter((g) => activeGroupId === 'all' || g.id === activeGroupId)
      .map((g) => ({
        ...g,
        tools: q
          ? g.tools.filter(
              (t) =>
                t.label.toLowerCase().includes(q) || t.type.toLowerCase().includes(q)
            )
          : g.tools,
      }))
      .filter((g) => g.tools.length > 0);
  }, [groups, activeGroupId, search]);

  const pickTool = (tool: DrawingTypeKey | null) => {
    onSelectTool(tool);
    onClose();
  };

  const pickMode = (mode: VelaToolbarMode) => {
    onSelectMode(activeMode === mode ? null : mode);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Vela Drawing Tools and Favorite Drawings"
        className="w-full sm:max-w-lg p-0 gap-0 bg-popover text-popover-foreground border-t sm:border border-border rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[85dvh] min-h-0 flex flex-col shadow-2xl max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:right-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:max-w-full"
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <span className="w-10 h-1 rounded-full bg-muted-foreground/30" aria-hidden="true" />
        </div>

        <div className="px-4 py-3 border-b border-border flex items-center justify-between shrink-0">
          <div>
            <h2 className="text-sm font-bold tracking-wider uppercase text-foreground">
              Vela Drawing Tools
            </h2>
            <p className="text-[11px] text-muted-foreground">
              Tap any tool to draw · Star to pin to Floating Favorites
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onClose}
            aria-label="Close drawings sheet"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <div className="p-4 pb-6 pb-safe space-y-4">
            {/* QUICK MODES & CURSOR ROW */}
            <section className="grid grid-cols-4 gap-1.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => pickTool(null)}
                className={`py-2 px-2 h-auto rounded-lg flex-col gap-1 text-[11px] font-medium ${
                  !priceAlertActive && activeTool === null && activeMode === null
                    ? 'bg-primary text-primary-foreground border-primary hover:bg-primary/90'
                    : 'bg-background/60 border-border text-foreground'
                }`}
              >
                <MousePointer2 className="w-4 h-4" aria-hidden="true" />
                <span>Cursor</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => pickMode('measure')}
                className={`py-2 px-2 h-auto rounded-lg flex-col gap-1 text-[11px] font-medium ${
                  activeMode === 'measure'
                    ? 'bg-primary text-primary-foreground border-primary hover:bg-primary/90'
                    : 'bg-background/60 border-border text-foreground'
                }`}
              >
                <Ruler className="w-4 h-4" aria-hidden="true" />
                <span>Measure</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => pickMode('eraser')}
                className={`py-2 px-2 h-auto rounded-lg flex-col gap-1 text-[11px] font-medium ${
                  activeMode === 'eraser'
                    ? 'bg-destructive/15 border-destructive text-destructive'
                    : 'bg-background/60 border-border text-foreground'
                }`}
              >
                <Eraser className="w-4 h-4" aria-hidden="true" />
                <span>Eraser</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  onTogglePriceAlert();
                  onClose();
                }}
                className={`py-2 px-2 h-auto rounded-lg flex-col gap-1 text-[11px] font-medium ${
                  priceAlertActive
                    ? 'bg-primary text-primary-foreground border-primary hover:bg-primary/90'
                    : 'bg-background/60 border-border text-chart-1'
                }`}
              >
                <BellPlus className="w-4 h-4" aria-hidden="true" />
                <span>Alert Line</span>
              </Button>
            </section>

            {/* FAVORITE DRAWINGS */}
            <section aria-label="Favorite Drawings" className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider uppercase text-chart-1">
                  <Star className="w-3.5 h-3.5 fill-current text-chart-2" aria-hidden="true" />
                  <span>Favorites</span>
                  <Badge variant="secondary" className="font-mono-tabular text-[10px] h-4 px-1.5">
                    {favoriteTools.length}
                  </Badge>
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  role="switch"
                  aria-checked={showFloatingFavorites}
                  onClick={onToggleFloatingFavorites}
                  className={`gap-1.5 text-[10px] font-semibold ${
                    showFloatingFavorites
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background/60 border-border text-muted-foreground'
                  }`}
                >
                  <span>Float on chart</span>
                  <span>{showFloatingFavorites ? 'ON' : 'OFF'}</span>
                </Button>
              </div>

              {favoriteTools.length === 0 ? (
                <div className="text-xs text-muted-foreground bg-background/60 border border-border rounded-lg p-3 text-center">
                  Star any drawing tool below to pin it to Favorites.
                </div>
              ) : (
                <div className="grid grid-cols-4 gap-1.5">
                  {favoriteTools.map((tool) => {
                    const active = !priceAlertActive && activeMode === null && activeTool === tool;
                    const label = getVelaToolLabel(tool);
                    const svg = getVelaToolIcon(tool);
                    return (
                      <Button
                        key={`fav-${tool}`}
                        type="button"
                        variant="outline"
                        onClick={() => pickTool(tool)}
                        className={`px-2 py-2 h-auto rounded-lg flex-col gap-1 ${
                          active
                            ? 'bg-primary text-primary-foreground border-primary hover:bg-primary/90'
                            : 'bg-background/60 border-border text-foreground hover:bg-accent'
                        }`}
                      >
                        <VelaToolIcon svg={svg} className="w-4 h-4" />
                        <span className="text-[10px] font-medium truncate max-w-full">
                          {label}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* FIB & HARMONICS QUICK STRIP */}
            <section aria-label="Fib and Harmonics Quick Strip" className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold tracking-wider uppercase text-purple-400">
                  Fib &amp; Harmonics
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setActiveGroupId('fibonacci-gann')}
                    className="px-2 py-0.5 rounded border border-border bg-background/60 hover:bg-accent text-[10px] font-semibold text-foreground cursor-pointer"
                  >
                    All Fibs
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveGroupId('patterns-waves-harmonics')}
                    className="px-2 py-0.5 rounded border border-border bg-background/60 hover:bg-accent text-[10px] font-semibold text-foreground cursor-pointer"
                  >
                    All Harmonics
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    'fibretracement',
                    'fibextensiontrend',
                    'fibchannel',
                    'xabcd',
                    'abcd',
                    'gartley',
                    'bat',
                    'cypher',
                    'shark',
                  ] as DrawingTypeKey[]
                ).map((tool) => {
                  const active = !priceAlertActive && activeMode === null && activeTool === tool;
                  const label = getVelaToolLabel(tool);
                  const svg = getVelaToolIcon(tool);
                  return (
                    <Button
                      key={`fib-harm-${tool}`}
                      type="button"
                      variant="outline"
                      onClick={() => pickTool(tool)}
                      className={`px-2 py-1.5 h-auto rounded-lg justify-start gap-1.5 ${
                        active
                          ? 'bg-primary text-primary-foreground border-primary hover:bg-primary/90'
                          : 'bg-background/60 border-border text-foreground hover:bg-accent'
                      }`}
                    >
                      <VelaToolIcon svg={svg} className="w-3.5 h-3.5 shrink-0" />
                      <span className="text-[10.5px] font-medium truncate">{label}</span>
                    </Button>
                  );
                })}
              </div>
            </section>

            {/* MAGNET / STAY MODE / UNDO / REDO / CLEAR */}
            <section className="flex flex-wrap items-center gap-1.5 border-y border-border py-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={onCycleSnapMode}
                className={`flex-1 min-w-[115px] h-8 px-2.5 rounded-lg text-[11px] font-medium ${
                  snapMode !== 'off'
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-background/60 border-border text-muted-foreground'
                }`}
              >
                <Magnet className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  Magnet: {snapMode === 'strong' ? 'Strong' : snapMode === 'weak' ? 'Weak' : 'Off'}
                </span>
              </Button>

              <Button
                type="button"
                variant="outline"
                onClick={onToggleStayMode}
                aria-pressed={stayMode}
                title="Stay in drawing mode"
                className={`h-8 px-2.5 rounded-lg text-[11px] font-medium ${
                  stayMode
                    ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-400'
                    : 'bg-background/60 border-border text-muted-foreground'
                }`}
              >
                <Pin className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Stay</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                data-testid="mobile-autolock-toggle"
                onClick={onToggleAutoLock}
                aria-pressed={autoLock}
                title={
                  autoLock
                    ? 'Auto-Lock: ON — Drawings locked (Tap to unlock)'
                    : 'Auto-Lock Drawings (Prevent moving or deleting)'
                }
                className={`h-8 px-2.5 rounded-lg text-[11px] font-medium ${
                  autoLock
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-background/60 border-border text-muted-foreground'
                }`}
              >
                {autoLock ? (
                  <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>Auto-Lock</span>
              </Button>

              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                disabled={!canUndo}
                onClick={onUndo}
                aria-label="Undo drawing"
                className="border-border bg-background/60 text-muted-foreground hover:text-foreground"
              >
                <Undo2 className="w-4 h-4" aria-hidden="true" />
              </Button>

              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                disabled={!canRedo}
                onClick={onRedo}
                aria-label="Redo drawing"
                className="border-border bg-background/60 text-muted-foreground hover:text-foreground"
              >
                <Redo2 className="w-4 h-4" aria-hidden="true" />
              </Button>

              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                disabled={drawingCount === 0 || allDrawingsLocked}
                onClick={onClearAll}
                title={
                  allDrawingsLocked
                    ? 'Unlock drawings before clearing'
                    : 'Clear unlocked drawings on symbol'
                }
                aria-label={
                  allDrawingsLocked
                    ? 'Unlock drawings before clearing'
                    : 'Clear all drawings on symbol'
                }
                className="border-border bg-background/60 text-destructive hover:bg-destructive/10"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
              </Button>
            </section>

            {/* SEARCH + CATEGORY FILTER */}
            <section aria-label="All Vela Drawing Tools" className="space-y-2.5">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <Input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search 79 Vela tools (Fib, Position, FVG, Order Block...)"
                  className="h-8 bg-background/60 border-input pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground"
                />
              </div>

              <div className="flex items-center gap-1 overflow-x-auto touch-pan-x no-scrollbar pb-0.5">
                <Button
                  type="button"
                  variant={activeGroupId === 'all' ? 'default' : 'outline'}
                  size="xs"
                  onClick={() => setActiveGroupId('all')}
                  className={`shrink-0 text-[11px] font-medium ${
                    activeGroupId === 'all'
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background/60 border-border text-muted-foreground'
                  }`}
                >
                  All
                </Button>
                {groups.map((g) => (
                  <Button
                    key={g.id}
                    type="button"
                    variant={activeGroupId === g.id ? 'default' : 'outline'}
                    size="xs"
                    onClick={() => setActiveGroupId(g.id)}
                    className={`shrink-0 text-[11px] font-medium ${
                      activeGroupId === g.id
                        ? 'bg-primary text-primary-foreground border-primary'
                        : 'bg-background/60 border-border text-muted-foreground'
                    }`}
                  >
                    {g.label}
                  </Button>
                ))}
              </div>

              <div className="space-y-3">
                {filteredGroups.map((group) => (
                  <div key={group.id} className="space-y-1">
                    <div className="text-[10px] font-bold tracking-wider uppercase text-muted-foreground">
                      {group.label}
                    </div>
                    <div className="space-y-1">
                      {group.tools.map((tool) => {
                        const active =
                          !priceAlertActive && activeMode === null && activeTool === tool.type;
                        const isFav = favoriteSet.has(tool.type);
                        return (
                          <div
                            key={tool.type}
                            className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border transition-colors ${
                              active
                                ? 'bg-primary/20 border-chart-2 text-foreground'
                                : 'bg-background/60 border-border text-foreground hover:bg-accent/60'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => pickTool(tool.type)}
                              className="flex-1 flex items-center gap-2.5 text-left text-xs font-medium cursor-pointer min-w-0"
                            >
                              <VelaToolIcon svg={tool.icon} className="w-4 h-4 shrink-0" />
                              <div className="min-w-0 flex-1">
                                <span className="block truncate">{tool.label}</span>
                                {HARMONIC_PATTERN_SPECS[tool.type]?.ratioHint && (
                                  <span className="block text-[10px] font-mono-tabular text-muted-foreground truncate">
                                    {HARMONIC_PATTERN_SPECS[tool.type].ratioHint}
                                  </span>
                                )}
                              </div>
                            </button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              onClick={() => onToggleFavorite(tool.type)}
                              aria-label={
                                isFav
                                  ? `Unpin ${tool.label} from favorites`
                                  : `Pin ${tool.label} to favorites`
                              }
                              className="text-muted-foreground hover:text-chart-2"
                            >
                              <Star
                                className={`w-3.5 h-3.5 ${isFav ? 'fill-chart-2 text-chart-2' : ''}`}
                                aria-hidden="true"
                              />
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}
