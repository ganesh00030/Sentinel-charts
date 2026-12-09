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
      className="w-12 border-r sentinel-bar flex flex-col items-center py-2 justify-between shrink-0 z-30 select-none"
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
              <button
                type="button"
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
                className={`w-9 h-9 rounded-md flex items-center justify-center transition-all cursor-pointer ${
                  isGroupActive
                    ? group.id === 'price_alert'
                      ? 'bg-[#00e0ff]/18 text-[#00e0ff] ring-1 ring-[#00e0ff]/55'
                      : 'bg-[#00e0ff]/16 text-[#00e0ff] ring-1 ring-[#00e0ff]/45 shadow-[0_0_12px_rgba(0,224,255,0.16)]'
                    : group.id === 'price_alert'
                      ? 'text-[#00e0ff]/80 hover:text-[#00e0ff] hover:bg-[#162442]/60'
                      : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/60'
                }`}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
              </button>

              {hasFlyout && (
                <button
                  type="button"
                  onClick={() => setOpenFlyout((cur) => (cur === group.id ? null : group.id))}
                  aria-label={`More ${group.label} tools and favorites`}
                  className="absolute right-0 bottom-0.5 p-0.5 text-[#64779a] hover:text-[#00e0ff] cursor-pointer"
                >
                  <ChevronRight className="w-2.5 h-2.5" aria-hidden="true" />
                </button>
              )}

              {hasFlyout && openFlyout === group.id && (
                <div className="absolute left-full top-0 ml-1.5 w-56 sentinel-panel rounded-lg py-1 z-50">
                  {group.items.map((item) => {
                    const SubIcon = item.icon;
                    const isFav = favoriteSet.has(item.id);
                    return (
                      <div
                        key={item.id}
                        className={`w-full px-2 py-1 text-xs flex items-center justify-between gap-1.5 transition-colors ${
                          activeTool === item.id
                            ? 'bg-[#00e0ff]/14 text-[#00e0ff] font-medium'
                            : 'text-[#e6eefc] hover:bg-[#162442]/60'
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
                            <span className="text-[10px] font-mono-tabular text-[#93a7c8] shrink-0">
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
                          className="p-1 rounded text-[#64779a] hover:text-[#00e0ff] cursor-pointer shrink-0"
                        >
                          <Star
                            className={`w-3.5 h-3.5 ${
                              isFav ? 'fill-[#00e0ff] text-[#00e0ff]' : ''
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

        <div className="w-6 h-px bg-[rgba(110,150,215,0.22)] my-1.5" aria-hidden="true" />

        <button
          type="button"
          onClick={onToggleMagnet}
          aria-pressed={magnetMode}
          aria-label="Toggle Smart Magnet Mode"
          title="Smart Magnet Mode (Snap to Local Highs/Lows & Candle O/C)"
          className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
            magnetMode
              ? 'bg-[#00e0ff]/18 text-[#00e0ff] ring-1 ring-[#00e0ff]/45'
              : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/60'
          }`}
        >
          <Magnet className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onToggleLockAll}
          aria-pressed={allLocked}
          aria-label={allLocked ? 'Unlock all drawings' : 'Lock all drawings'}
          title={allLocked ? 'Unlock All Drawings' : 'Lock All Drawings'}
          className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
            allLocked
              ? 'bg-[#00e0ff]/18 text-[#00e0ff] ring-1 ring-[#00e0ff]/45'
              : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/60'
          }`}
        >
          {allLocked ? (
            <Lock className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Unlock className="w-4 h-4" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={onToggleHideAll}
          aria-pressed={allHidden}
          aria-label={allHidden ? 'Show all drawings' : 'Hide all drawings'}
          title={allHidden ? 'Show All Drawings' : 'Hide All Drawings'}
          className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
            allHidden
              ? 'bg-[#8b5cf6]/20 text-[#8b5cf6] ring-1 ring-[#8b5cf6]/50'
              : 'text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/60'
          }`}
        >
          {allHidden ? (
            <EyeOff className="w-4 h-4" aria-hidden="true" />
          ) : (
            <Eye className="w-4 h-4" aria-hidden="true" />
          )}
        </button>
      </div>

      <div className="flex flex-col items-center gap-1 w-full px-1.5">
        <button
          type="button"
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
          className={`w-9 h-9 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
            showFloatingFavorites
              ? 'bg-[#00e0ff]/18 text-[#00e0ff]'
              : 'text-[#93a7c8] hover:text-[#00e0ff] hover:bg-[#162442]/60'
          }`}
        >
          <Star
            className={`w-4 h-4 ${showFloatingFavorites ? 'fill-[#00e0ff]' : ''}`}
            aria-hidden="true"
          />
        </button>

        <button
          type="button"
          data-testid="drawing-settings-btn"
          onClick={onOpenDrawingSettings}
          aria-label="Drawing Settings"
          title="Drawing Settings (Default Trendline & Horizontal Line Color / Style)"
          className="w-9 h-9 rounded-md flex items-center justify-center text-[#93a7c8] hover:text-[#00e0ff] hover:bg-[#162442]/60 transition-colors cursor-pointer"
        >
          <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo last drawing"
          title="Undo Drawing (Ctrl+Z)"
          className="w-9 h-9 rounded-md flex items-center justify-center text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/60 disabled:opacity-35 transition-colors cursor-pointer"
        >
          <Undo2 className="w-4 h-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={onClearAll}
          disabled={drawingCount === 0}
          aria-label="Remove all drawings on symbol"
          title="Remove All Drawings on Active Symbol"
          className="w-9 h-9 rounded-md flex items-center justify-center text-[#93a7c8] hover:text-[#ff4d6d] hover:bg-[#162442]/60 disabled:opacity-35 transition-colors cursor-pointer"
        >
          <Trash2 className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </aside>
  );
}
