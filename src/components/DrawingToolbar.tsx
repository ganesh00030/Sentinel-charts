import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BellPlus,
  ChevronRight,
  Eye,
  EyeOff,
  Lock,
  Magnet,
  Minus,
  MousePointer2,
  Percent,
  Ruler,
  SeparatorVertical,
  SlidersHorizontal,
  Square,
  Star,
  Trash2,
  TrendingDown,
  TrendingUp,
  Type,
  Undo2,
  Unlock,
} from 'lucide-react';
import type { DrawingToolType } from '../../shared/types';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';

interface DrawingToolbarProps {
  activeTool: DrawingToolType;
  favoriteTools: DrawingToolType[];
  showFloatingFavorites: boolean;
  magnetMode: boolean;
  allHidden: boolean;
  allLocked: boolean;
  canUndo: boolean;
  drawingCount: number;
  onSelectTool: (tool: DrawingToolType) => void;
  onToggleFavoriteTool: (tool: DrawingToolType) => void;
  onToggleFloatingFavorites: () => void;
  onToggleMagnet: () => void;
  onToggleHideAll: () => void;
  onToggleLockAll: () => void;
  onUndo: () => void;
  onClearAll: () => void;
  onOpenDrawingSettings: () => void;
}

interface ToolGroup {
  id: string;
  label: string;
  items: Array<{
    id: DrawingToolType;
    label: string;
    shortcut?: string;
    icon: typeof MousePointer2;
  }>;
}

const TOOL_GROUPS: ToolGroup[] = [
  {
    id: 'cursor',
    label: 'Crosshair',
    items: [{ id: 'cursor', label: 'Crosshair', shortcut: 'Esc', icon: MousePointer2 }],
  },
  {
    id: 'lines',
    label: 'Lines',
    items: [
      { id: 'trendline', label: 'Trendline', shortcut: 'Alt+T', icon: TrendingUp },
      { id: 'ray', label: 'Ray', icon: ArrowUpRight },
      { id: 'hline', label: 'Horizontal Line', shortcut: 'Alt+H', icon: Minus },
      { id: 'vline', label: 'Vertical Line', icon: SeparatorVertical },
    ],
  },
  {
    id: 'price_alert',
    label: 'Price Alert Line',
    items: [
      { id: 'price_alert', label: 'Price Alert Line', shortcut: 'Alt+A', icon: BellPlus },
    ],
  },
  {
    id: 'fib_zone',
    label: 'Fib & Zones',
    items: [
      { id: 'fib', label: 'Fib Retracement', icon: Percent },
      { id: 'rect', label: 'Rectangle / Zone', icon: Square },
    ],
  },
  {
    id: 'rr',
    label: 'Risk / Reward',
    items: [
      { id: 'long_rr', label: 'Long Position R:R', icon: TrendingUp },
      { id: 'short_rr', label: 'Short Position R:R', icon: TrendingDown },
    ],
  },
  {
    id: 'text',
    label: 'Text Note',
    items: [{ id: 'text', label: 'Text Note', icon: Type }],
  },
  {
    id: 'measure',
    label: 'Measure',
    items: [{ id: 'measure', label: 'Measure Ruler', icon: Ruler }],
  },
];

export function DrawingToolbar({
  activeTool,
  favoriteTools,
  showFloatingFavorites,
  magnetMode,
  allHidden,
  allLocked,
  canUndo,
  drawingCount,
  onSelectTool,
  onToggleFavoriteTool,
  onToggleFloatingFavorites,
  onToggleMagnet,
  onToggleHideAll,
  onToggleLockAll,
  onUndo,
  onClearAll,
  onOpenDrawingSettings,
}: DrawingToolbarProps) {
  const [openFlyout, setOpenFlyout] = useState<string | null>(null);
  const [lastPickedByGroup, setLastPickedByGroup] = useState<Record<string, DrawingToolType>>({
    lines: 'trendline',
    fib_zone: 'fib',
    rr: 'long_rr',
  });
  const asideRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!openFlyout) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target;
      if (target instanceof Node && asideRef.current && !asideRef.current.contains(target)) {
        setOpenFlyout(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenFlyout(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openFlyout]);

  const favoriteSet = new Set(favoriteTools);

  return (
    <aside
      ref={asideRef}
      aria-label="Drawing toolbar"
      className="w-12 border-r border-border bg-sidebar text-sidebar-foreground flex flex-col items-center py-2 justify-between shrink-0 z-30 select-none"
    >
      <div className="flex flex-col items-center gap-1 w-full px-1.5">
        {TOOL_GROUPS.map((group) => {
          const isGroupActive = group.items.some((item) => item.id === activeTool);
          const displayedItem =
            group.items.find((i) => i.id === activeTool) ??
            group.items.find((i) => i.id === lastPickedByGroup[group.id]) ??
            group.items[0];
          const Icon = displayedItem.icon;
          const hasFlyout = group.id !== 'cursor';

          return (
            <div key={group.id} className="relative w-full flex items-center justify-center">
              <Button
                type="button"
                variant={isGroupActive ? 'default' : 'ghost'}
                size="icon"
                onClick={() => {
                  onSelectTool(displayedItem.id);
                  setOpenFlyout(null);
                }}
                aria-label={displayedItem.label}
                title={
                  displayedItem.shortcut
                    ? `${displayedItem.label} (${displayedItem.shortcut})`
                    : displayedItem.label
                }
                className={`w-9 h-9 rounded-md transition-all ${
                  isGroupActive
                    ? 'bg-primary text-primary-foreground shadow-sm'
                    : group.id === 'price_alert'
                      ? 'text-chart-1 hover:text-foreground hover:bg-accent'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                }`}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
              </Button>

              {hasFlyout && (
                <button
                  type="button"
                  onClick={() => setOpenFlyout((cur) => (cur === group.id ? null : group.id))}
                  aria-label={`More ${group.label} tools and favorites`}
                  className="absolute right-0 bottom-0.5 p-0.5 text-muted-foreground hover:text-chart-1 cursor-pointer"
                >
                  <ChevronRight className="w-2.5 h-2.5" aria-hidden="true" />
                </button>
              )}

              {hasFlyout && openFlyout === group.id && (
                <div className="absolute left-full top-0 ml-1.5 w-56 bg-popover text-popover-foreground border border-border shadow-xl rounded-lg py-1 z-50">
                  {group.items.map((item) => {
                    const SubIcon = item.icon;
                    const isFav = favoriteSet.has(item.id);
                    return (
                      <div
                        key={item.id}
                        className={`w-full px-2 py-1 text-xs flex items-center justify-between gap-1.5 transition-colors ${
                          activeTool === item.id
                            ? 'bg-primary/20 text-chart-1 font-medium'
                            : 'text-foreground hover:bg-accent'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setLastPickedByGroup((prev) => ({ ...prev, [group.id]: item.id }));
                            onSelectTool(item.id);
                            setOpenFlyout(null);
                          }}
                          className="flex-1 flex items-center justify-between gap-2 text-left py-0.5 px-1 cursor-pointer min-w-0"
                        >
                          <span className="inline-flex items-center gap-2 truncate">
                            <SubIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {item.shortcut && (
                            <span className="text-[10px] font-mono-tabular text-muted-foreground shrink-0">
                              {item.shortcut}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavoriteTool(item.id);
                          }}
                          aria-label={
                            isFav
                              ? `Remove ${item.label} from floating favorites`
                              : `Add ${item.label} to floating favorites`
                          }
                          title={isFav ? 'Remove from favorites bar' : 'Add to favorites bar'}
                          className="p-1 rounded text-muted-foreground hover:text-chart-2 cursor-pointer shrink-0"
                        >
                          <Star
                            className={`w-3.5 h-3.5 ${
                              isFav ? 'fill-chart-2 text-chart-2' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}

        <Separator className="w-6 my-1.5" />

        <Button
          type="button"
          variant={magnetMode ? 'default' : 'ghost'}
          size="icon"
          onClick={onToggleMagnet}
          aria-pressed={magnetMode}
          aria-label="Toggle Smart Magnet Mode"
          title="Smart Magnet Mode (Snap to Local Highs/Lows & Candle O/C)"
          className={`w-9 h-9 rounded-md ${
            magnetMode
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:text-foreground hover:bg-accent'
          }`}
        >
          <Magnet className="w-4 h-4" aria-hidden="true" />
        </Button>

        <Button
          type="button"
          variant={allLocked ? 'default' : 'ghost'}
          size="icon"
          onClick={onToggleLockAll}
          aria-pressed={allLocked}
          aria-label={allLocked ? 'Unlock all drawings' : 'Lock all drawings'}
          title={allLocked ? 'Unlock All Drawings' : 'Lock All Drawings'}
          className={`w-9 h-9 rounded-md ${
            allLocked
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:text-foreground hover:bg-accent'
          }`}
        >
          {allLocked ? (
            <Lock className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Unlock className="w-4 h-4" aria-hidden="true" />
          )}
        </Button>

        <Button
          type="button"
          variant={allHidden ? 'default' : 'ghost'}
          size="icon"
          onClick={onToggleHideAll}
          aria-pressed={allHidden}
          aria-label={allHidden ? 'Show all drawings' : 'Hide all drawings'}
          title={allHidden ? 'Show All Drawings' : 'Hide All Drawings'}
          className={`w-9 h-9 rounded-md ${
            allHidden
              ? 'bg-primary text-primary-foreground'
              : 'text-muted-foreground hover:text-foreground hover:bg-accent'
          }`}
        >
          {allHidden ? (
            <EyeOff className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Eye className="w-4 h-4" aria-hidden="true" />
          )}
        </Button>
      </div>

      <div className="flex flex-col items-center gap-1 w-full px-1.5">
        <Button
          type="button"
          variant={showFloatingFavorites ? 'secondary' : 'ghost'}
          size="icon"
          data-testid="toggle-floating-favorites-btn"
          onClick={onToggleFloatingFavorites}
          aria-pressed={showFloatingFavorites}
          aria-label={
            showFloatingFavorites
              ? 'Hide floating favorite drawings bar'
              : 'Show floating favorite drawings bar'
          }
          title={
            showFloatingFavorites
              ? 'Hide Floating Favorite Drawings Bar'
              : 'Show Floating Favorite Drawings Bar'
          }
          className={`w-9 h-9 rounded-md ${
            showFloatingFavorites
              ? 'bg-primary/20 text-chart-2'
              : 'text-muted-foreground hover:text-chart-2 hover:bg-accent'
          }`}
        >
          <Star
            className={`w-4 h-4 ${showFloatingFavorites ? 'fill-chart-2' : ''}`}
            aria-hidden="true"
          />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          data-testid="drawing-settings-btn"
          onClick={onOpenDrawingSettings}
          aria-label="Drawing Settings"
          title="Drawing Settings (Default Trendline & Horizontal Line Color / Style)"
          className="w-9 h-9 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent"
        >
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo last drawing"
          title="Undo Drawing (Ctrl+Z)"
          className="w-9 h-9 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent"
        >
          <Undo2 className="w-4 h-4" aria-hidden="true" />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onClearAll}
          disabled={drawingCount === 0}
          aria-label="Remove all drawings on symbol"
          title="Remove All Drawings on Active Symbol"
          className="w-9 h-9 rounded-md text-muted-foreground hover:text-destructive hover:bg-accent"
        >
          <Trash2 className="w-4 h-4" aria-hidden="true" />
        </Button>
      </div>
    </aside>
  );
}
