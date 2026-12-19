import { useCallback, useEffect, useRef, useState } from 'react';
import { BellPlus, GripVertical, Pin, PinOff, Redo2, Undo2 } from 'lucide-react';
import type { DrawingTypeKey } from '@luxalgo/vela';
import {
  getVelaToolIcon,
  getVelaToolLabel,
  type VelaToolbarMode,
} from '../chart/velaDrawings';
import { VelaToolIcon } from './VelaToolIcon';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';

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
const PINNED_STORAGE_KEY = 'sentinel_floating_favs_pinned_v1';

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
  const [pinned, setPinned] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(PINNED_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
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
        const sig = `${curParent.clientWidth}x${curParent.clientHeight}:${curBar.offsetWidth}x${curBar.offsetHeight}:${favoriteTools.length}:${pinned}`;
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
  }, [clampToParent, favoriteTools.length, pinned]);

  const togglePinned = () => {
    setPinned((prev) => {
      const next = !prev;
      if (next) {
        dragStateRef.current = null;
        setDragging(false);
        try {
          window.localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify(pos));
        } catch {
          // ignore storage quota
        }
      }
      try {
        window.localStorage.setItem(PINNED_STORAGE_KEY, String(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  };

  const handleGripPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (pinned) return;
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

  return (
    <div
      ref={barRef}
      data-testid="floating-favorites-bar"
      data-pinned={pinned ? 'true' : 'false'}
      role="toolbar"
      aria-label="Favorite Vela drawing tools"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{ left: pos.x, top: pos.y }}
      className={`bg-popover/95 border shadow-md backdrop-blur-md flex items-center gap-0.5 max-w-[calc(100%-8px)] h-7 rounded-lg px-1 py-0 select-none !absolute z-30 ${
        dragging
          ? 'border-primary/70 ring-2 ring-primary/70'
          : pinned
            ? 'border-primary/45'
            : 'border-border'
      }`}
    >
      {!pinned && (
        <button
          type="button"
          data-testid="floating-favorites-drag-handle"
          aria-label="Drag favorite drawings toolbar"
          title="Drag to move toolbar"
          onPointerDown={handleGripPointerDown}
          onPointerMove={handleGripPointerMove}
          onPointerUp={handleGripPointerEnd}
          onPointerCancel={handleGripPointerEnd}
          className="touch-none shrink-0 w-4 h-5 flex items-center justify-center rounded text-muted-foreground hover:text-primary cursor-grab active:cursor-grabbing"
        >
          <GripVertical className="size-3" aria-hidden="true" />
        </button>
      )}

      <div className="flex items-center gap-0.5 overflow-x-auto no-scrollbar">
        {favoriteTools.map((tool) => {
          const isActive = !priceAlertActive && activeMode === null && activeTool === tool;
          const label = getVelaToolLabel(tool);
          const svg = getVelaToolIcon(tool);
          return (
            <Button
              key={tool}
              type="button"
              variant={isActive ? 'default' : 'ghost'}
              size="icon-xs"
              data-testid={`floating-fav-tool-${tool}`}
              aria-label={label}
              aria-pressed={isActive}
              title={label}
              onClick={() => onSelectTool(isActive ? null : tool)}
              className="size-5 shrink-0"
            >
              <VelaToolIcon svg={svg} className="size-[13px]" />
            </Button>
          );
        })}
      </div>

      <Separator orientation="vertical" className="h-3.5 mx-0.5 shrink-0" />

      {onUndo && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          data-testid="floating-fav-undo-btn"
          disabled={!canUndo}
          aria-label="Undo last drawing"
          title="Undo Drawing (Ctrl+Z)"
          onClick={onUndo}
          className="size-5 shrink-0"
        >
          <Undo2 className="size-3" aria-hidden="true" />
        </Button>
      )}

      {onRedo && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          data-testid="floating-fav-redo-btn"
          disabled={!canRedo}
          aria-label="Redo last drawing"
          title="Redo Drawing (Ctrl+Y)"
          onClick={onRedo}
          className="size-5 shrink-0"
        >
          <Redo2 className="size-3" aria-hidden="true" />
        </Button>
      )}

      {onTogglePriceAlert && (
        <Button
          type="button"
          variant={priceAlertActive ? 'default' : 'ghost'}
          size="icon-xs"
          aria-label="Price Alert Line"
          aria-pressed={priceAlertActive}
          title="Price Alert Line (Alt+A)"
          onClick={onTogglePriceAlert}
          className={`size-5 shrink-0 ${priceAlertActive ? '' : 'text-primary'}`}
        >
          <BellPlus className="size-3" aria-hidden="true" />
        </Button>
      )}

      <Button
        type="button"
        variant={pinned ? 'default' : 'ghost'}
        size="icon-xs"
        data-testid="floating-fav-pin-btn"
        aria-label={pinned ? 'Unpin favorite drawings toolbar' : 'Pin favorite drawings toolbar'}
        aria-pressed={pinned}
        title={pinned ? 'Unpin toolbar location' : 'Pin toolbar location'}
        onClick={togglePinned}
        className={`size-5 shrink-0 ${pinned ? '' : 'text-muted-foreground hover:text-foreground'}`}
      >
        {pinned ? (
          <PinOff className="size-3" aria-hidden="true" />
        ) : (
          <Pin className="size-3" aria-hidden="true" />
        )}
      </Button>
    </div>
  );
}
