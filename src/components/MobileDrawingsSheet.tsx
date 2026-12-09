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
  getVelaToolIcon,
  getVelaToolLabel,
  getVelaToolbarGroups,
  type VelaToolbarMode,
} from '../chart/velaDrawings';
import { VelaToolIcon } from './VelaToolIcon';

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

  if (!open) return null;

  const pickTool = (tool: DrawingTypeKey | null) => {
    onSelectTool(tool);
    onClose();
  };

  const pickMode = (mode: VelaToolbarMode) => {
    onSelectMode(activeMode === mode ? null : mode);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Vela Drawing Tools and Favorite Drawings"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 flex items-end sm:items-center justify-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-[#0d1118] border-t sm:border border-[#1e293b] rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[85dvh] flex flex-col shadow-2xl"
      >
        <div className="px-4 py-3 border-b border-[#1a2232] flex items-center justify-between">
          <div>
            <h2 className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#f1f5f9]">
              Vela Drawing Tools
            </h2>
            <p className="text-[11px] text-[#8b96a8]">
              Tap any tool to draw · Star to pin to Floating Favorites
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawings sheet"
            className="p-1.5 text-[#8b96a8] hover:text-[#f1f5f9] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          {/* QUICK MODES & CURSOR ROW */}
          <section className="grid grid-cols-4 gap-1.5">
            <button
              type="button"
              onClick={() => pickTool(null)}
              className={`py-2 px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                !priceAlertActive && activeTool === null && activeMode === null
                  ? 'bg-[#00e0ff]/15 border-[#00e0ff] text-[#00e0ff]'
                  : 'bg-[#07090e] border-[#1e293b] text-[#cbd5e1]'
              }`}
            >
              <MousePointer2 className="w-4 h-4" aria-hidden="true" />
              <span>Cursor</span>
            </button>

            <button
              type="button"
              onClick={() => pickMode('measure')}
              className={`py-2 px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                activeMode === 'measure'
                  ? 'bg-[#00e0ff]/15 border-[#00e0ff] text-[#00e0ff]'
                  : 'bg-[#07090e] border-[#1e293b] text-[#cbd5e1]'
              }`}
            >
              <Ruler className="w-4 h-4" aria-hidden="true" />
              <span>Measure</span>
            </button>

            <button
              type="button"
              onClick={() => pickMode('eraser')}
              className={`py-2 px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                activeMode === 'eraser'
                  ? 'bg-[#f43f5e]/15 border-[#f43f5e] text-[#f43f5e]'
                  : 'bg-[#07090e] border-[#1e293b] text-[#cbd5e1]'
              }`}
            >
              <Eraser className="w-4 h-4" aria-hidden="true" />
              <span>Eraser</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onTogglePriceAlert();
                onClose();
              }}
              className={`py-2 px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                priceAlertActive
                  ? 'bg-[#00e0ff]/18 border-[#00e0ff] text-[#00e0ff]'
                  : 'bg-[#07090e] border-[#1e293b] text-[#00e0ff]/85'
              }`}
            >
              <BellPlus className="w-4 h-4" aria-hidden="true" />
              <span>Alert Line</span>
            </button>
          </section>

          {/* FAVORITE DRAWINGS */}
          <section aria-label="Favorite Drawings" className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-sentinel text-xs font-bold tracking-wider uppercase text-[#00e0ff]">
                <Star className="w-3.5 h-3.5 fill-[#00e0ff]" aria-hidden="true" />
                <span>Favorites</span>
                <span className="text-[10px] font-mono-tabular text-[#64748b] normal-case font-normal">
                  ({favoriteTools.length})
                </span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={showFloatingFavorites}
                onClick={onToggleFloatingFavorites}
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border text-[10px] font-semibold transition-colors cursor-pointer ${
                  showFloatingFavorites
                    ? 'bg-[#00e0ff]/15 border-[#00e0ff]/60 text-[#00e0ff]'
                    : 'bg-[#07090e] border-[#1e293b] text-[#8b96a8]'
                }`}
              >
                <span>Float on chart</span>
                <span>{showFloatingFavorites ? 'ON' : 'OFF'}</span>
              </button>
            </div>

            {favoriteTools.length === 0 ? (
              <div className="text-xs text-[#64748b] bg-[#07090e] border border-[#1a2232] rounded-lg p-3 text-center">
                Star any drawing tool below to pin it to Favorites.
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-1.5">
                {favoriteTools.map((tool) => {
                  const active = !priceAlertActive && activeMode === null && activeTool === tool;
                  const label = getVelaToolLabel(tool);
                  const svg = getVelaToolIcon(tool);
                  return (
                    <button
                      key={`fav-${tool}`}
                      type="button"
                      onClick={() => pickTool(tool)}
                      className={`px-2 py-2 rounded-lg border flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#00e0ff]/15 border-[#00e0ff] text-[#00e0ff]'
                          : 'bg-[#07090e] border-[#1e293b] text-[#e2e8f0] hover:border-[#00e0ff]/60'
                      }`}
                    >
                      <VelaToolIcon svg={svg} className="w-4 h-4" />
                      <span className="text-[10px] font-medium truncate max-w-full">
                        {label}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* MAGNET / STAY MODE / UNDO / REDO / CLEAR */}
          <section className="flex flex-wrap items-center gap-1.5 border-y border-[#1a2232] py-2.5">
            <button
              type="button"
              onClick={onCycleSnapMode}
              className={`flex-1 min-w-[115px] py-2 px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                snapMode !== 'off'
                  ? 'bg-[#00e0ff]/15 border-[#00e0ff] text-[#00e0ff]'
                  : 'bg-[#07090e] border-[#1e293b] text-[#94a3b8]'
              }`}
            >
              <Magnet className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                Magnet: {snapMode === 'strong' ? 'Strong' : snapMode === 'weak' ? 'Weak' : 'Off'}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleStayMode}
              aria-pressed={stayMode}
              title="Stay in drawing mode"
              className={`py-2 px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                stayMode
                  ? 'bg-[#10b981]/15 border-[#10b981] text-[#10b981]'
                  : 'bg-[#07090e] border-[#1e293b] text-[#94a3b8]'
              }`}
            >
              <Pin className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Stay</span>
            </button>

            <button
              type="button"
              data-testid="mobile-autolock-toggle"
              onClick={onToggleAutoLock}
              aria-pressed={autoLock}
              title={
                autoLock
                  ? 'Auto-Lock: ON — Drawings locked (Tap to unlock)'
                  : 'Auto-Lock Drawings (Prevent moving or deleting)'
              }
              className={`py-2 px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                autoLock
                  ? 'bg-[#00e0ff]/18 border-[#00e0ff] text-[#00e0ff]'
                  : 'bg-[#07090e] border-[#1e293b] text-[#94a3b8]'
              }`}
            >
              {autoLock ? (
                <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Auto-Lock</span>
            </button>

            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              aria-label="Undo drawing"
              className="px-2.5 py-2 rounded-lg border border-[#1e293b] bg-[#07090e] text-[#94a3b8] hover:text-[#f1f5f9] disabled:opacity-40 cursor-pointer"
            >
              <Undo2 className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              aria-label="Redo drawing"
              className="px-2.5 py-2 rounded-lg border border-[#1e293b] bg-[#07090e] text-[#94a3b8] hover:text-[#f1f5f9] disabled:opacity-40 cursor-pointer"
            >
              <Redo2 className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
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
              className="px-2.5 py-2 rounded-lg border border-[#1e293b] bg-[#07090e] text-[#f43f5e] hover:bg-[#f43f5e]/10 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
            </button>
          </section>

          {/* SEARCH + CATEGORY FILTER */}
          <section aria-label="All Vela Drawing Tools" className="space-y-2.5">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search 79 Vela tools (Fib, Position, FVG, Order Block...)"
                className="w-full bg-[#07090e] border border-[#1e293b] rounded-lg pl-8 pr-3 py-1.5 text-xs text-[#e6edf3] placeholder-[#64748b] focus:outline-none focus:border-[#00e0ff]"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
              <button
                type="button"
                onClick={() => setActiveGroupId('all')}
                className={`shrink-0 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                  activeGroupId === 'all'
                    ? 'bg-[#00e0ff]/15 border-[#00e0ff] text-[#00e0ff]'
                    : 'bg-[#07090e] border-[#1e293b] text-[#94a3b8]'
                }`}
              >
                All
              </button>
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setActiveGroupId(g.id)}
                  className={`shrink-0 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                    activeGroupId === g.id
                      ? 'bg-[#00e0ff]/15 border-[#00e0ff] text-[#00e0ff]'
                      : 'bg-[#07090e] border-[#1e293b] text-[#94a3b8]'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              {filteredGroups.map((group) => (
                <div key={group.id} className="space-y-1">
                  <div className="font-sentinel text-[10px] font-bold tracking-wider uppercase text-[#64748b]">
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
                              ? 'bg-[#00e0ff]/12 border-[#00e0ff]/60 text-[#00e0ff]'
                              : 'bg-[#07090e] border-[#1a2232] text-[#cbd5e1] hover:border-[#2a384e]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => pickTool(tool.type)}
                            className="flex-1 flex items-center gap-2.5 text-left text-xs font-medium cursor-pointer"
                          >
                            <VelaToolIcon svg={tool.icon} className="w-4 h-4 shrink-0" />
                            <span>{tool.label}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleFavorite(tool.type)}
                            aria-label={
                              isFav
                                ? `Unpin ${tool.label} from favorites`
                                : `Pin ${tool.label} to favorites`
                            }
                            className="p-1 text-[#64748b] hover:text-[#00e0ff] cursor-pointer"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${isFav ? 'fill-[#00e0ff] text-[#00e0ff]' : ''}`}
                              aria-hidden="true"
                            />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
