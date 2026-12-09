import { useCallback, useEffect, useRef, useState } from 'react';
import { BellPlus, GripVertical, Redo2, Undo2 } from 'lucide-react';
import type { DrawingTypeKey } from '@luxalgo/vela';
import {
  getVelaToolIcon,
  getVelaToolLabel,
  type VelaToolbarMode,
} from '../chart/velaDrawings';
import { VelaToolIcon } from './VelaToolIcon';

interface FloatingFavoritesBarProps {
  favoriteTools: DrawingTypeKey[];
  activeTool: DrawingTypeKey | null;
  activeMode?: VelaToolbarMode;
  priceAlertActive?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  onSelectTool: (tool: DrawingTypeKey | null) => void;
  onTogglePriceAlert?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
}

const POSITION_STORAGE_KEY = 'sentinel_floating_favs_pos_v2';

export function FloatingFavoritesBar({
  favoriteTools,
  activeTool,
  activeMode = null,
  priceAlertActive = false,
  canUndo = false,
  canRedo = false,
  onSelectTool,
  onTogglePriceAlert,
  onUndo,
  onRedo,
}: FloatingFavoritesBarProps) {
  const barRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const [dragging, setDragging] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number }>(() => {
    try {
      const raw = window.localStorage.getItem(POSITION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { x?: number; y?: number };
        if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
          return { x: Math.max(4, parsed.x), y: Math.max(4, parsed.y) };
        }
      }
    } catch {
      // ignore storage failure
    }
    return { x: 56, y: 50 };
  });

  const lastBoundsRef = useRef<string>('');

  const clampToParent = useCallback((x: number, y: number) => {
    const bar = barRef.current;
    const parent = bar?.parentElement;
    if (!bar || !parent) return { x: Math.max(4, Math.round(x)), y: Math.max(4, Math.round(y)) };
    const parentW = parent.clientWidth;
    const parentH = parent.clientHeight;
    const barW = bar.offsetWidth;
    const barH = bar.offsetHeight;
    if (parentW <= 0 || parentH <= 0 || barW <= 0 || barH <= 0) {
      return { x: Math.max(4, Math.round(x)), y: Math.max(4, Math.round(y)) };
    }
    const maxX = Math.max(4, parentW - barW - 4);
    const maxY = Math.max(4, parentH - barH - 4);
    return {
      x: Math.max(4, Math.min(maxX, Math.round(x))),
      y: Math.max(4, Math.min(maxY, Math.round(y))),
    };
  }, []);

  useEffect(() => {
    const bar = barRef.current;
    const parent = bar?.parentElement;
    if (!bar || !parent) return;

    let rafId: number | null = null;
    const syncClamp = (force = false) => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const curBar = barRef.current;
        const curParent = curBar?.parentElement;
        if (!curBar || !curParent) return;
        const sig = `${curParent.clientWidth}x${curParent.clientHeight}:${curBar.offsetWidth}x${curBar.offsetHeight}:${favoriteTools.length}`;
        if (!force && sig === lastBoundsRef.current) return;
        lastBoundsRef.current = sig;
        setPos((cur) => {
          const next = clampToParent(cur.x, cur.y);
          return next.x === cur.x && next.y === cur.y ? cur : next;
        });
      });
    };

    syncClamp(true);
    const ro = new ResizeObserver(() => syncClamp(false));
    ro.observe(parent);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [clampToParent, favoriteTools.length]);

  const handleGripPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: pos.x,
      originY: pos.y,
    };
    setDragging(true);
  };

  const handleGripPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - st.startClientX;
    const dy = e.clientY - st.startClientY;
    setPos(clampToParent(st.originX + dx, st.originY + dy));
  };

  const handleGripPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const finalPos = clampToParent(
      st.originX + (e.clientX - st.startClientX),
      st.originY + (e.clientY - st.startClientY)
    );
    dragStateRef.current = null;
    setDragging(false);
    setPos(finalPos);
    try {
      window.localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify(finalPos));
    } catch {
      // ignore storage quota
    }
  };

  if (favoriteTools.length === 0) return null;

  const hasTrailingActions = Boolean(onUndo || onRedo || onTogglePriceAlert);

  return (
    <div
      ref={barRef}
      data-testid="floating-favorites-bar"
      role="toolbar"
      aria-label="Favorite Vela drawing tools"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{ left: pos.x, top: pos.y }}
      className={`sentinel-panel flex items-center gap-0.5 max-w-[calc(100%-8px)] h-6 rounded-md px-1 py-0 select-none !absolute z-30 ${
        dragging ? 'ring-1 ring-[#00e0ff]/75' : ''
      }`}
    >
      {/* 6-dot Drag Handle (Mouse & Touch) */}
      <button
        type="button"
        data-testid="floating-favorites-drag-handle"
        aria-label="Drag favorite drawings toolbar"
        title="Drag to move toolbar"
        onPointerDown={handleGripPointerDown}
        onPointerMove={handleGripPointerMove}
        onPointerUp={handleGripPointerEnd}
        onPointerCancel={handleGripPointerEnd}
        className="touch-none shrink-0 w-4 h-5 flex items-center justify-center rounded text-[#64779a] hover:text-[#00e0ff] cursor-grab active:cursor-grabbing"
      >
        <GripVertical className="w-3 h-3" aria-hidden="true" />
      </button>

      {/* Compact Scrollable Row of Starred Vela Tool Icons */}
      <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
        {favoriteTools.map((tool) => {
          const isActive = !priceAlertActive && activeMode === null && activeTool === tool;
          const label = getVelaToolLabel(tool);
          const svg = getVelaToolIcon(tool);
          return (
            <button
              key={tool}
              type="button"
              data-testid={`floating-fav-tool-${tool}`}
              aria-label={label}
              aria-pressed={isActive}
              title={label}
              onClick={() => onSelectTool(isActive ? null : tool)}
              className={`shrink-0 w-5 h-5 rounded flex items-center justify-center transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#00e0ff]/18 text-[#00e0ff] ring-1 ring-[#00e0ff]/60'
                  : 'text-[#e6eefc] hover:text-[#00e0ff] hover:bg-[#162442]/70'
              }`}
            >
              <VelaToolIcon svg={svg} className="w-[13px] h-[13px]" />
            </button>
          );
        })}
      </div>

      {hasTrailingActions && (
        <span className="h-3.5 w-px bg-[rgba(110,150,215,0.22)] mx-0.5 shrink-0" aria-hidden="true" />
      )}

      {onUndo && (
        <button
          type="button"
          data-testid="floating-fav-undo-btn"
          disabled={!canUndo}
          aria-label="Undo last drawing"
          title="Undo Drawing (Ctrl+Z)"
          onClick={onUndo}
          className="shrink-0 w-5 h-5 rounded flex items-center justify-center text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/70 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
        >
          <Undo2 className="w-3 h-3" aria-hidden="true" />
        </button>
      )}

      {onRedo && (
        <button
          type="button"
          data-testid="floating-fav-redo-btn"
          disabled={!canRedo}
          aria-label="Redo last drawing"
          title="Redo Drawing (Ctrl+Y)"
          onClick={onRedo}
          className="shrink-0 w-5 h-5 rounded flex items-center justify-center text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/70 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
        >
          <Redo2 className="w-3 h-3" aria-hidden="true" />
        </button>
      )}

      {onTogglePriceAlert && (
        <button
          type="button"
          aria-label="Price Alert Line"
          aria-pressed={priceAlertActive}
          title="Price Alert Line (Alt+A)"
          onClick={onTogglePriceAlert}
          className={`shrink-0 w-5 h-5 rounded flex items-center justify-center transition-colors cursor-pointer ${
            priceAlertActive
              ? 'bg-[#00e0ff]/20 text-[#00e0ff] ring-1 ring-[#00e0ff]/60'
              : 'text-[#00e0ff]/85 hover:text-[#00e0ff] hover:bg-[#162442]/70'
          }`}
        >
          <BellPlus className="w-3 h-3" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
