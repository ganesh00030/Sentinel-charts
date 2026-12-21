import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  BellPlus,
  Calendar,
  Camera,
  Check,
  Magnet,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  PenTool,
  Redo2,
  Search,
  Undo2,
} from 'lucide-react';
import type { SnapMode } from '@luxalgo/vela';
import type { BybitInterval } from '../../shared/types';
import { INTERVAL_LABELS, INTERVAL_LONG_LABELS } from '../lib/format';
import { filterFavoriteTimeframes, filterWatchlistUsdtPairs } from '../lib/mobileWheel';
import { triggerHaptic } from '../lib/nativeBridge';
import { VerticalWheelPicker, type WheelItem } from './VerticalWheelPicker';
import { SentinelBotLogo } from './SentinelLogoIcon';
import { Button } from '@/components/ui/button';

interface MobileRollerBarProps {
  watchlist: string[];
  favoriteTimeframes: BybitInterval[];
  activeSymbol: string;
  activeInterval: BybitInterval;
  isFullscreen: boolean;
  hasActiveDrawingTool: boolean;
  hasSelectedDrawing?: boolean;
  priceAlertToolActive: boolean;
  snapMode: SnapMode;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onSelectSnapMode: (mode: SnapMode) => void;
  onSelectSymbol: (symbol: string) => void;
  onSelectInterval: (interval: BybitInterval) => void;
  onOpenDrawings: () => void;
  onTogglePriceAlertTool: () => void;
  onToggleFullscreen: () => void;
  onOpenSnapshot: () => void;
  onOpenGoToDate: () => void;
  onOpenAlerts: () => void;
  onOpenSymbolSearch: () => void;
  onOpenTimeframePicker: () => void;
  onOpenAllSettings: () => void;
  appUpdateAvailable?: boolean;
}

const MAGNET_OPTIONS: ReadonlyArray<{
  mode: SnapMode;
  label: string;
  desc: string;
}> = [
  { mode: 'weak', label: 'Weak Magnet', desc: 'Snap near OHLC' },
  { mode: 'strong', label: 'Strong Magnet', desc: 'Always snap OHLC' },
  { mode: 'off', label: 'Magnet Off', desc: 'Free placement' },
];

export const MobileRollerBar = memo(function MobileRollerBar({
  watchlist,
  favoriteTimeframes,
  activeSymbol,
  activeInterval,
  isFullscreen,
  hasActiveDrawingTool,
  hasSelectedDrawing = false,
  priceAlertToolActive,
  snapMode,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onSelectSnapMode,
  onSelectSymbol,
  onSelectInterval,
  onOpenDrawings,
  onTogglePriceAlertTool,
  onToggleFullscreen,
  onOpenSnapshot,
  onOpenGoToDate,
  onOpenAlerts,
  onOpenSymbolSearch,
  onOpenTimeframePicker,
  onOpenAllSettings,
  appUpdateAvailable = false,
}: MobileRollerBarProps) {
  const [magnetMenuOpen, setMagnetMenuOpen] = useState(false);
  const [magnetAnchor, setMagnetAnchor] = useState<{ left: number; bottom: number } | null>(null);
  const magnetBtnRef = useRef<HTMLButtonElement | null>(null);
  const magnetMenuRef = useRef<HTMLDivElement | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdTriggeredRef = useRef(false);

  const actionsScrollRef = useRef<HTMLDivElement | null>(null);
  const prevShowMagnetRef = useRef(false);
  const showMagnetControl = hasActiveDrawingTool || hasSelectedDrawing;

  useEffect(() => {
    if (!showMagnetControl) {
      setMagnetMenuOpen(false);
    } else if (!prevShowMagnetRef.current && actionsScrollRef.current) {
      actionsScrollRef.current.scrollLeft = 0;
    }
    prevShowMagnetRef.current = showMagnetControl;
  }, [showMagnetControl]);

  useEffect(() => {
    if (!magnetMenuOpen) return;
    const onPointerDownOutside = (ev: PointerEvent) => {
      const target = ev.target;
      if (
        target instanceof Node &&
        (magnetMenuRef.current?.contains(target) ||
          magnetBtnRef.current?.contains(target))
      ) {
        return;
      }
      setMagnetMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDownOutside);
    return () => window.removeEventListener('pointerdown', onPointerDownOutside);
  }, [magnetMenuOpen]);

  useEffect(() => {
    return () => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
      }
    };
  }, []);

  const openMagnetMenuAtButton = () => {
    const rect = magnetBtnRef.current?.getBoundingClientRect();
    if (rect) {
      const menuW = 164;
      const clampedLeft = Math.max(8, Math.min(window.innerWidth - menuW - 8, rect.left + rect.width / 2 - menuW / 2));
      setMagnetAnchor({
        left: clampedLeft,
        bottom: window.innerHeight - rect.top + 8,
      });
    }
    setMagnetMenuOpen(true);
  };

  const handleMagnetPointerDown = () => {
    holdTriggeredRef.current = false;
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
    }
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null;
      holdTriggeredRef.current = true;
      void triggerHaptic('light');
      openMagnetMenuAtButton();
    }, 280);
  };

  const clearHoldTimer = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const handleMagnetClick = () => {
    if (holdTriggeredRef.current) {
      holdTriggeredRef.current = false;
      return;
    }
    if (magnetMenuOpen) {
      setMagnetMenuOpen(false);
    } else {
      openMagnetMenuAtButton();
    }
  };

  const pairItems = useMemo<ReadonlyArray<WheelItem<string>>>(() => {
    const usdtOnly = filterWatchlistUsdtPairs(watchlist);
    const pool = usdtOnly.length > 0 ? usdtOnly : [activeSymbol];
    return pool.map((sym) => ({
      value: sym,
      label: sym,
      overlayLabel: sym,
    }));
  }, [watchlist, activeSymbol]);

  const favoriteTimeframeItems = useMemo<ReadonlyArray<WheelItem<BybitInterval>>>(() => {
    const ordered = filterFavoriteTimeframes(favoriteTimeframes);
    const pool = ordered.length > 0 ? ordered : [activeInterval];
    return pool.map((tf) => ({
      value: tf,
      label: INTERVAL_LABELS[tf],
      overlayLabel: INTERVAL_LONG_LABELS[tf],
    }));
  }, [favoriteTimeframes, activeInterval]);

  return (
    <div
      data-testid="mobile-roller-bar"
      aria-label="Pair and timeframe roller with quick chart actions"
      className={`${isFullscreen ? 'flex' : 'flex lg:hidden'} h-[36px] border-t border-border bg-sidebar/95 backdrop-blur-md px-1.5 items-center justify-between gap-1 shrink-0 z-30`}
    >
      {/* Left: Compact Rollable Selected-Watchlist USDT Pairs + Favorite Timeframes Roller */}
      <div className="flex items-center gap-1 shrink-0">
        <VerticalWheelPicker
          variant="pair"
          ariaLabel="Drag vertically to scroll selected watchlist USDT pairs or tap to search"
          items={pairItems}
          value={activeSymbol}
          triggerLabel={activeSymbol}
          onChange={onSelectSymbol}
          onTapActive={onOpenSymbolSearch}
          widthClass="min-w-[76px] max-w-[92px]"
        />
        <VerticalWheelPicker
          variant="timeframe"
          ariaLabel="Drag vertically to scroll favorite timeframes or tap for all timeframes"
          items={favoriteTimeframeItems}
          value={activeInterval}
          triggerLabel={INTERVAL_LABELS[activeInterval]}
          onChange={onSelectInterval}
          onTapActive={onOpenTimeframePicker}
          widthClass="w-[42px]"
        />
      </div>

      {/* Right: Horizontally Scrollable Action Strip + Horizontal 3-Dots All Settings */}
      <div className="flex items-center gap-0.5 min-w-0 flex-1 justify-end">
        <div
          ref={actionsScrollRef}
          data-testid="roller-actions-scroll"
          aria-label="Scrollable chart quick tools"
          className="flex items-center gap-0.5 flex-nowrap overflow-x-auto min-w-0 pl-0.5 no-scrollbar touch-pan-x"
        >
          {showMagnetControl && (
            <Button
              ref={magnetBtnRef}
              type="button"
              size="icon-xs"
              variant={snapMode !== 'off' ? 'default' : 'outline'}
              data-testid="mobile-drawing-magnet-btn"
              onPointerDown={handleMagnetPointerDown}
              onPointerUp={clearHoldTimer}
              onPointerLeave={clearHoldTimer}
              onPointerCancel={clearHoldTimer}
              onContextMenu={(e) => {
                e.preventDefault();
                openMagnetMenuAtButton();
              }}
              onClick={handleMagnetClick}
              aria-haspopup="menu"
              aria-expanded={magnetMenuOpen}
              aria-label={`Magnet mode: ${snapMode} (tap or hold for Weak / Strong Magnet)`}
              title={`Magnet: ${snapMode === 'strong' ? 'Strong' : snapMode === 'weak' ? 'Weak' : 'Off'} — tap or hold for options`}
              className="relative w-7 h-7 shrink-0 select-none"
            >
              <Magnet className="w-[14px] h-[14px]" aria-hidden="true" />
              {snapMode !== 'off' && (
                <span className="absolute -top-0.5 -right-0.5 text-[7px] font-mono-tabular font-bold leading-none px-0.5 py-[1px] rounded bg-primary-foreground text-primary">
                  {snapMode === 'strong' ? 'S' : 'W'}
                </span>
              )}
            </Button>
          )}

          <Button
            type="button"
            size="icon-xs"
            variant={hasActiveDrawingTool ? 'secondary' : 'ghost'}
            onClick={onOpenDrawings}
            aria-label="Open Drawing Tools and Favorites"
            title="Drawings & Favorites"
            className={`w-7 h-7 shrink-0 ${hasActiveDrawingTool ? 'text-primary ring-1 ring-primary/50' : 'text-foreground'}`}
          >
            <PenTool className="w-[14px] h-[14px]" aria-hidden="true" />
          </Button>

          <Button
            type="button"
            size="icon-xs"
            variant={isFullscreen ? 'default' : 'ghost'}
            onClick={onToggleFullscreen}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit chart full screen' : 'Enter chart full screen'}
            title={isFullscreen ? 'Exit Full Screen' : 'Full Screen Chart'}
            className="w-7 h-7 shrink-0"
          >
            {isFullscreen ? (
              <Minimize2 className="w-[14px] h-[14px]" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-[14px] h-[14px]" aria-hidden="true" />
            )}
          </Button>

          {onUndo && (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              data-testid="mobile-roller-undo-btn"
              disabled={!canUndo}
              onClick={onUndo}
              aria-label="Undo last drawing"
              title="Undo Drawing"
              className="w-7 h-7 shrink-0 text-muted-foreground hover:text-foreground"
            >
              <Undo2 className="w-[14px] h-[14px]" aria-hidden="true" />
            </Button>
          )}

          {onRedo && (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              data-testid="mobile-roller-redo-btn"
              disabled={!canRedo}
              onClick={onRedo}
              aria-label="Redo last drawing"
              title="Redo Drawing"
              className="w-7 h-7 shrink-0 text-muted-foreground hover:text-foreground"
            >
              <Redo2 className="w-[14px] h-[14px]" aria-hidden="true" />
            </Button>
          )}

          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            data-testid="mobile-roller-goto-btn"
            onClick={onOpenGoToDate}
            aria-label="Go to specific date"
            title="Go to Date"
            className="w-7 h-7 shrink-0 text-foreground"
          >
            <Calendar className="w-[14px] h-[14px]" aria-hidden="true" />
          </Button>

          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            onClick={onOpenSnapshot}
            aria-label="Capture, save, or share chart snapshot"
            title="Snapshot (Save / Share)"
            className="w-7 h-7 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <Camera className="w-[14px] h-[14px]" aria-hidden="true" />
          </Button>

          <Button
            type="button"
            size="icon-xs"
            variant={priceAlertToolActive ? 'secondary' : 'ghost'}
            onClick={onTogglePriceAlertTool}
            aria-pressed={priceAlertToolActive}
            aria-label="Tap chart to set Price Alert line"
            title="Place Price Alert Line on Chart"
            className={`w-7 h-7 shrink-0 ${priceAlertToolActive ? 'text-primary ring-1 ring-primary/50' : 'text-sky-400'}`}
          >
            <BellPlus className="w-[14px] h-[14px]" aria-hidden="true" />
          </Button>

          <Button
            type="button"
            size="icon-xs"
            variant="outline"
            onClick={onOpenAlerts}
            aria-label="Open Sentinel Bot Alerts"
            title="Sentinel Bot Alerts"
            className="w-7 h-7 shrink-0"
          >
            <SentinelBotLogo className="w-[15px] h-[15px]" />
          </Button>

          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            onClick={onOpenSymbolSearch}
            aria-label="Search Bybit perpetual contracts"
            title="Search Bybit Perps"
            className="w-7 h-7 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <Search className="w-[14px] h-[14px]" aria-hidden="true" />
          </Button>
        </div>

        {/* Pinned Horizontal 3-Dots (...) All-Settings Trigger */}
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          data-testid="mobile-all-settings-btn"
          onClick={onOpenAllSettings}
          aria-label="Open all app settings and tools"
          title={appUpdateAvailable ? 'All Settings & Tools (Update available)' : 'All Settings & Tools'}
          className="relative w-7 h-7 shrink-0 text-foreground"
        >
          <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
          {appUpdateAvailable && (
            <span
              className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-emerald-400"
              aria-hidden="true"
            />
          )}
        </Button>
      </div>

      {/* Floating Weak / Strong / Off Magnet Selector Popover */}
      {showMagnetControl && magnetMenuOpen && magnetAnchor && (
        <div
          ref={magnetMenuRef}
          role="menu"
          data-testid="mobile-magnet-menu"
          aria-label="Magnet Snap Options"
          style={{
            left: magnetAnchor.left,
            bottom: magnetAnchor.bottom,
          }}
          className="fixed z-50 w-[164px] rounded-xl bg-popover/98 border border-border shadow-2xl p-1.5 backdrop-blur-md"
        >
          <div className="px-2 py-1 text-[9px] font-sentinel font-bold uppercase tracking-wider text-muted-foreground border-b border-border mb-1">
            Magnet Mode
          </div>
          <div className="flex flex-col gap-0.5">
            {MAGNET_OPTIONS.map((opt) => {
              const isSelected = snapMode === opt.mode;
              return (
                <button
                  key={opt.mode}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isSelected}
                  onClick={() => {
                    onSelectSnapMode(opt.mode);
                    setMagnetMenuOpen(false);
                  }}
                  className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-primary/15 text-primary ring-1 ring-primary/40'
                      : 'text-foreground hover:bg-muted'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold leading-tight">{opt.label}</div>
                    <div className="text-[9px] text-muted-foreground leading-tight mt-0.5">{opt.desc}</div>
                  </div>
                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});
