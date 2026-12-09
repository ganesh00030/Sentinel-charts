import { useCallback, useEffect, useRef, useState } from 'react';
import { triggerHaptic } from '../lib/nativeBridge';

interface RedTagFlagIconProps {
  className?: string;
}

/**
 * TradingView-style horizontal notched ribbon tag icon.
 * Bright red when in Red List, muted grey when not in Red List.
 */
export function RedTagFlagIcon({ className = 'w-3.5 h-3.5' }: RedTagFlagIconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M2.25 3.25C2.25 2.7 2.7 2.25 3.25 2.25H13.75C14.17 2.25 14.42 2.72 14.18 3.06L10.95 8L14.18 12.94C14.42 13.28 14.17 13.75 13.75 13.75H3.25C2.7 13.75 2.25 13.3 2.25 12.75V3.25Z" />
    </svg>
  );
}

export interface RedListMenuState {
  symbol: string;
  x: number;
  y: number;
}

interface UseLongPressRedListMenuOptions {
  delayMs?: number;
  moveThresholdPx?: number;
}

/**
 * Cross-platform long-press (touch + mouse hold) and right-click context menu hook.
 * Safely cancels on scroll/drag and suppresses the trailing click after long-press fires.
 */
export function useLongPressRedListMenu(options?: UseLongPressRedListMenuOptions) {
  const delayMs = options?.delayMs ?? 420;
  const moveThresholdPx = options?.moveThresholdPx ?? 8;

  const [menu, setMenu] = useState<RedListMenuState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);
  const suppressedClickSymbolRef = useRef<string | null>(null);
  const suppressedClickResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPosRef.current = null;
  }, []);

  const closeMenu = useCallback(() => {
    setMenu(null);
  }, []);

  const openMenuAt = useCallback((symbol: string, clientX: number, clientY: number) => {
    setMenu({ symbol, x: clientX, y: clientY });
  }, []);

  const markClickSuppressed = useCallback((symbol: string) => {
    suppressedClickSymbolRef.current = symbol;
    if (suppressedClickResetRef.current !== null) {
      clearTimeout(suppressedClickResetRef.current);
    }
    suppressedClickResetRef.current = setTimeout(() => {
      if (suppressedClickSymbolRef.current === symbol) {
        suppressedClickSymbolRef.current = null;
      }
      suppressedClickResetRef.current = null;
    }, 650);
  }, []);

  const shouldSuppressClick = useCallback((symbol: string): boolean => {
    if (suppressedClickSymbolRef.current === symbol) {
      suppressedClickSymbolRef.current = null;
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    return () => {
      clearTimer();
      if (suppressedClickResetRef.current !== null) {
        clearTimeout(suppressedClickResetRef.current);
      }
    };
  }, [clearTimer]);

  const getRowPressProps = useCallback(
    (symbol: string) => ({
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        clearTimer();
        const x = e.clientX;
        const y = e.clientY;
        startPosRef.current = { x, y };
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          startPosRef.current = null;
          markClickSuppressed(symbol);
          void triggerHaptic('light');
          setMenu({ symbol, x, y });
        }, delayMs);
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        const start = startPosRef.current;
        if (!start) return;
        const dx = Math.abs(e.clientX - start.x);
        const dy = Math.abs(e.clientY - start.y);
        if (dx > moveThresholdPx || dy > moveThresholdPx) {
          clearTimer();
        }
      },
      onPointerUp: () => {
        clearTimer();
      },
      onPointerCancel: () => {
        clearTimer();
      },
      onPointerLeave: (e: React.PointerEvent<HTMLElement>) => {
        if (e.pointerType === 'mouse') {
          clearTimer();
        }
      },
      onContextMenu: (e: React.MouseEvent<HTMLElement>) => {
        e.preventDefault();
        clearTimer();
        setMenu({ symbol, x: e.clientX, y: e.clientY });
      },
    }),
    [clearTimer, delayMs, markClickSuppressed, moveThresholdPx]
  );

  return {
    menu,
    closeMenu,
    openMenuAt,
    shouldSuppressClick,
    getRowPressProps,
  };
}

interface RedListContextMenuProps {
  menu: RedListMenuState | null;
  isRedFlagged: boolean;
  onToggleRedFlag: (symbol: string) => void;
  onClose: () => void;
}

export function RedListContextMenu({
  menu,
  isRedFlagged,
  onToggleRedFlag,
  onClose,
}: RedListContextMenuProps) {
  useEffect(() => {
    if (!menu) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [menu, onClose]);

  const backdropPointerDownRef = useRef(false);

  useEffect(() => {
    backdropPointerDownRef.current = false;
  }, [menu]);

  if (!menu) return null;

  const menuWidth = 204;
  const menuHeight = 84;
  const pad = 10;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 720;
  const left = Math.max(pad, Math.min(menu.x, vw - menuWidth - pad));
  const top = Math.max(pad, Math.min(menu.y + 6, vh - menuHeight - pad));

  return (
    <div
      data-testid="red-list-context-backdrop"
      onPointerDown={(e) => {
        backdropPointerDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        e.stopPropagation();
        const shouldClose = e.target === e.currentTarget && backdropPointerDownRef.current;
        backdropPointerDownRef.current = false;
        if (shouldClose) onClose();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-0 z-[90] bg-transparent"
    >
      <div
        role="menu"
        aria-label={`${menu.symbol} red list actions`}
        data-testid="red-list-context-menu"
        style={{ left, top, width: menuWidth }}
        onClick={(e) => e.stopPropagation()}
        className="fixed rounded-lg bg-[#0d1424]/98 border border-[#243452] shadow-[0_14px_36px_rgba(0,0,0,0.65)] backdrop-blur-md py-1.5 overflow-hidden select-none"
      >
        <div className="px-3 py-1 border-b border-[#1c2840] flex items-center justify-between gap-2">
          <span className="font-sentinel text-[11px] font-bold tracking-wide text-[#e6edf3] truncate">
            {menu.symbol}
          </span>
          <span className="text-[9px] uppercase tracking-wider text-[#64748b]">
            Bybit Perp
          </span>
        </div>

        <button
          type="button"
          role="menuitem"
          data-testid="red-list-context-action"
          onClick={(e) => {
            e.stopPropagation();
            onToggleRedFlag(menu.symbol);
            onClose();
          }}
          className="w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer text-[#e6edf3] hover:bg-[#182338]"
        >
          <RedTagFlagIcon
            className={`w-3.5 h-3.5 shrink-0 ${
              isRedFlagged ? 'text-[#8b96a8]' : 'text-[#ff4d57]'
            }`}
          />
          <span>{isRedFlagged ? 'Remove from Red List' : 'Add to Red List'}</span>
        </button>
      </div>
    </div>
  );
}
