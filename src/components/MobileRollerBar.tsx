import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BellPlus,
  Bot,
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
import { BYBIT_INTERVALS, type BybitInterval } from '../../shared/types';
import { INTERVAL_LABELS } from '../lib/format';
import { triggerHaptic } from '../lib/nativeBridge';
import { VerticalWheelPicker, type WheelItem } from './VerticalWheelPicker';
import { SentinelBotLogo, TradingViewIndicatorsIcon } from './SentinelLogoIcon';

interface MobileRollerBarProps {
  watchlist: string[];
  favoriteTimeframes: BybitInterval[];
  activeSymbol: string;
  activeInterval: BybitInterval;
  isFullscreen: boolean;
  hasActiveDrawingTool: boolean;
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
  onOpenTradePanel: () => void;
  onOpenAiBot: () => void;
  onToggleFullscreen: () => void;
  onOpenSnapshot: () => void;
  onOpenGoToDate: () => void;
  onOpenIndicators: () => void;
  onOpenAlerts: () => void;
  onOpenSymbolSearch: () => void;
  onOpenTimeframePicker: () => void;
  onOpenAllSettings: () => void;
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

/**
 * Slim bottom drum-roller bar (always shown on mobile chart view AND in Fullscreen mode on any screen).
 * Left: Compact rollable USDT perpetual pairs + rollable FAVORITE timeframes only.
 * Right: Horizontally scrollable quick-action strip (including contextual Magnet left of Drawings when drawing) + pinned horizontal 3-dots (⋯) All Settings trigger.
 */
export function MobileRollerBar({
  watchlist,
  favoriteTimeframes,
  activeSymbol,
  activeInterval,
  isFullscreen,
  hasActiveDrawingTool,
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
  onOpenTradePanel,
  onOpenAiBot,
  onToggleFullscreen,
  onOpenSnapshot,
  onOpenGoToDate,
  onOpenIndicators,
  onOpenAlerts,
  onOpenSymbolSearch,
  onOpenTimeframePicker,
  onOpenAllSettings,
}: MobileRollerBarProps) {
  const [magnetMenuOpen, setMagnetMenuOpen] = useState(false);
  const [magnetAnchor, setMagnetAnchor] = useState<{ left: number; bottom: number } | null>(null);
  const magnetBtnRef = useRef<HTMLButtonElement | null>(null);
  const magnetMenuRef = useRef<HTMLDivElement | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdTriggeredRef = useRef(false);

  // Close magnet menu automatically when drawing tool is disarmed
  useEffect(() => {
    if (!hasActiveDrawingTool) {
      setMagnetMenuOpen(false);
    }
  }, [hasActiveDrawingTool]);

  // Dismiss magnet options popover when tapping outside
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
      void triggerHaptic('medium');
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
    void triggerHaptic('light');
    if (magnetMenuOpen) {
      setMagnetMenuOpen(false);
    } else {
      openMagnetMenuAtButton();
    }
  };

  const pairItems = useMemo<ReadonlyArray<WheelItem<string>>>(() => {
    const symbolPool = watchlist.includes(activeSymbol)
      ? watchlist
      : [activeSymbol, ...watchlist];
    return symbolPool.map((sym) => ({
      value: sym,
      label: sym,
    }));
  }, [watchlist, activeSymbol]);

  // Strictly display ONLY favorite timeframes in canonical order
  const favoriteTimeframeItems = useMemo<ReadonlyArray<WheelItem<BybitInterval>>>(() => {
    const ordered = BYBIT_INTERVALS.filter((tf) => favoriteTimeframes.includes(tf));
    const pool = ordered.length > 0 ? ordered : [activeInterval];
    return pool.map((tf) => ({
      value: tf,
      label: INTERVAL_LABELS[tf],
    }));
  }, [favoriteTimeframes, activeInterval]);

  return (
    <div
      data-testid="mobile-roller-bar"
      aria-label="Pair and timeframe roller with quick chart actions"
      className={`${isFullscreen ? 'flex' : 'flex lg:hidden'} h-[46px] border-t sentinel-bar px-1.5 items-center justify-between gap-1.5 shrink-0 z-30`}
    >
      {/* Left: Compact Rollable Pair + Favorite Timeframes Roller */}
      <div className="flex items-center gap-1 shrink-0">
        <VerticalWheelPicker
          ariaLabel="Roll or tap perpetual pair"
          items={pairItems}
          value={activeSymbol}
          onChange={onSelectSymbol}
          onTapActive={onOpenSymbolSearch}
          widthClass="w-[88px]"
        />
        <span className="h-6 w-px bg-[rgba(110,150,215,0.22)] shrink-0" aria-hidden="true" />
        <VerticalWheelPicker
          ariaLabel="Roll favorite timeframes or tap for all timeframes"
          items={favoriteTimeframeItems}
          value={
            favoriteTimeframeItems.some((item) => item.value === activeInterval)
              ? activeInterval
              : favoriteTimeframeItems[0].value
          }
          onChange={onSelectInterval}
          onTapActive={onOpenTimeframePicker}
          widthClass="w-[40px]"
        />
      </div>

      {/* Right: Horizontally Scrollable Action Strip + Horizontal 3-Dots All Settings */}
      <div className="flex items-center gap-0.5 min-w-0 flex-1 justify-end">
        <div
          data-testid="roller-actions-scroll"
          aria-label="Scrollable chart quick tools"
          className="flex items-center gap-0.5 flex-nowrap overflow-x-auto min-w-0 py-0.5 pl-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden touch-pan-x"
        >
          {/* Contextual Mobile Magnet Button (visible immediately left of Drawing icon when a drawing tool is armed) */}
          {hasActiveDrawingTool && (
            <button
              ref={magnetBtnRef}
              type="button"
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
              className={`relative w-8 h-8 rounded-md shrink-0 flex items-center justify-center transition-colors cursor-pointer select-none ${
                snapMode === 'strong'
                  ? 'bg-[#00e0ff]/22 text-[#00e0ff] ring-1 ring-[#00e0ff]/70'
                  : snapMode === 'weak'
                    ? 'bg-[#f5bf35]/18 text-[#f5bf35] ring-1 ring-[#f5bf35]/60'
                    : 'bg-[#0f172a]/90 text-[#93a7c8] hover:text-[#e6eefc] ring-1 ring-[#334155]/70'
              }`}
            >
              <Magnet className="w-[15px] h-[15px]" aria-hidden="true" />
              {snapMode !== 'off' && (
                <span
                  className={`absolute -top-0.5 -right-0.5 text-[7px] font-mono-tabular font-bold leading-none px-0.5 py-[1px] rounded ${
                    snapMode === 'strong'
                      ? 'bg-[#00e0ff] text-[#04060d]'
                      : 'bg-[#f5bf35] text-[#04060d]'
                  }`}
                >
                  {snapMode === 'strong' ? 'S' : 'W'}
                </span>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onOpenDrawings}
            aria-label="Open Drawing Tools and Favorites"
            title="Drawings & Favorites"
            className={`w-8 h-8 rounded-md shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
              hasActiveDrawingTool
                ? 'bg-[#00e0ff]/18 text-[#00e0ff] ring-1 ring-[#00e0ff]/60'
                : 'text-[#e6eefc] hover:text-[#00e0ff] hover:bg-[#162442]/60'
            }`}
          >
            <PenTool className="w-[16px] h-[16px]" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenIndicators}
            aria-label="Open SMC Sentinel indicators"
            title="Indicators & SMC"
            className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center text-[#00e0ff] hover:bg-[#00e0ff]/15 transition-colors cursor-pointer"
          >
            <TradingViewIndicatorsIcon className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            onClick={onOpenTradePanel}
            aria-label="Open Trade Panel"
            title="Trade Panel (Paper & Bybit)"
            className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center text-[#00ff9d] hover:bg-[#00ff9d]/12 transition-colors cursor-pointer"
          >
            <ArrowLeftRight className="w-[16px] h-[16px]" aria-hidden="true" />
          </button>

          {onUndo && (
            <button
              type="button"
              data-testid="mobile-roller-undo-btn"
              disabled={!canUndo}
              onClick={() => {
                void triggerHaptic('light');
                onUndo();
              }}
              aria-label="Undo last drawing"
              title="Undo Drawing"
              className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/60 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
            >
              <Undo2 className="w-[16px] h-[16px]" aria-hidden="true" />
            </button>
          )}

          {onRedo && (
            <button
              type="button"
              data-testid="mobile-roller-redo-btn"
              disabled={!canRedo}
              onClick={() => {
                void triggerHaptic('light');
                onRedo();
              }}
              aria-label="Redo last drawing"
              title="Redo Drawing"
              className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center text-[#93a7c8] hover:text-[#e6eefc] hover:bg-[#162442]/60 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
            >
              <Redo2 className="w-[16px] h-[16px]" aria-hidden="true" />
            </button>
          )}

          <button
            type="button"
            data-testid="mobile-roller-goto-btn"
            onClick={onOpenGoToDate}
            aria-label="Go to specific date"
            title="Go to Date"
            className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center text-[#e6eefc] hover:text-[#00e0ff] hover:bg-[#162442]/60 transition-colors cursor-pointer"
          >
            <Calendar className="w-[16px] h-[16px]" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenAiBot}
            aria-label="Open Sentinel AI Chart Bot"
            title="AI Chart Bot"
            className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center text-[#8b5cf6] hover:text-[#00e0ff] hover:bg-[#8b5cf6]/15 transition-colors cursor-pointer"
          >
            <Bot className="w-[16px] h-[16px]" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onToggleFullscreen}
            aria-pressed={isFullscreen}
            aria-label={isFullscreen ? 'Exit chart full screen' : 'Enter chart full screen'}
            title={isFullscreen ? 'Exit Full Screen' : 'Full Screen Chart'}
            className={`w-8 h-8 rounded-md shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
              isFullscreen
                ? 'sentinel-grad-btn'
                : 'text-[#e6eefc] hover:text-[#00e0ff] hover:bg-[#162442]/60'
            }`}
          >
            {isFullscreen ? (
              <Minimize2 className="w-[16px] h-[16px]" aria-hidden="true" />
            ) : (
              <Maximize2 className="w-[16px] h-[16px]" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={onOpenSnapshot}
            aria-label="Capture, save, or share chart snapshot"
            title="Snapshot (Save / Share)"
            className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center text-[#93a7c8] hover:text-[#00e0ff] hover:bg-[#162442]/60 transition-colors cursor-pointer"
          >
            <Camera className="w-[16px] h-[16px]" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onTogglePriceAlertTool}
            aria-pressed={priceAlertToolActive}
            aria-label="Tap chart to set Price Alert line"
            title="Place Price Alert Line on Chart"
            className={`w-8 h-8 rounded-md shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
              priceAlertToolActive
                ? 'bg-[#f5bf35]/20 text-[#f5bf35] ring-1 ring-[#f5bf35]/60'
                : 'text-[#f5bf35]/85 hover:text-[#f5bf35] hover:bg-[#162442]/60'
            }`}
          >
            <BellPlus className="w-[16px] h-[16px]" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onOpenAlerts}
            aria-label="Open Sentinel Bot Alerts"
            title="Sentinel Bot Alerts"
            className="w-8 h-8 rounded-md shrink-0 bg-[#040914] border border-[rgba(110,150,215,0.28)] flex items-center justify-center hover:border-[#00e0ff] transition-colors cursor-pointer"
          >
            <SentinelBotLogo className="w-[18px] h-[18px]" />
          </button>

          <button
            type="button"
            onClick={onOpenSymbolSearch}
            aria-label="Search Bybit perpetual contracts"
            title="Search Bybit Perps"
            className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center text-[#93a7c8] hover:text-[#00e0ff] hover:bg-[#162442]/60 transition-colors cursor-pointer"
          >
            <Search className="w-[15px] h-[15px]" aria-hidden="true" />
          </button>
        </div>

        {/* Pinned Horizontal 3-Dots (...) All-Settings Trigger */}
        <button
          type="button"
          data-testid="mobile-all-settings-btn"
          onClick={onOpenAllSettings}
          aria-label="Open all app settings and tools"
          title="All Settings & Tools"
          className="w-8 h-8 rounded-md shrink-0 flex items-center justify-center text-[#e6eefc] hover:text-[#00e0ff] hover:bg-[#162442]/60 transition-colors cursor-pointer"
        >
          <MoreHorizontal className="w-5 h-5" aria-hidden="true" />
        </button>
      </div>

      {/* Floating Weak / Strong / Off Magnet Selector Popover */}
      {hasActiveDrawingTool && magnetMenuOpen && magnetAnchor && (
        <div
          ref={magnetMenuRef}
          role="menu"
          data-testid="mobile-magnet-menu"
          aria-label="Magnet Snap Options"
          style={{
            left: magnetAnchor.left,
            bottom: magnetAnchor.bottom,
          }}
          className="fixed z-50 w-[164px] rounded-xl bg-[#0b101b]/98 border border-[#24324a] shadow-2xl p-1.5 backdrop-blur-md"
        >
          <div className="px-2 py-1 text-[9px] font-sentinel font-bold uppercase tracking-wider text-[#64748b] border-b border-[#1a2232] mb-1">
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
                    void triggerHaptic('light');
                    onSelectSnapMode(opt.mode);
                    setMagnetMenuOpen(false);
                  }}
                  className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    isSelected
                      ? opt.mode === 'strong'
                        ? 'bg-[#00e0ff]/18 text-[#00e0ff] ring-1 ring-[#00e0ff]/45'
                        : opt.mode === 'weak'
                          ? 'bg-[#f5bf35]/18 text-[#f5bf35] ring-1 ring-[#f5bf35]/45'
                          : 'bg-[#1e293b] text-[#f1f5f9]'
                      : 'text-[#cbd5e1] hover:bg-[#162442]/70'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold leading-tight">{opt.label}</div>
                    <div className="text-[9px] text-[#64748b] leading-tight mt-0.5">{opt.desc}</div>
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
}

