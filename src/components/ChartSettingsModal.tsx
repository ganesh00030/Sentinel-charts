import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Calendar,
  CandlestickChart,
  LineChart,
  Paintbrush,
  RotateCcw,
  SlidersHorizontal,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  DEFAULT_CHART_SETTINGS,
  type ChartSettings,
} from '../../shared/types';
import { TIMEZONE_OPTIONS } from '../lib/timezones';

type SettingsTabId =
  | 'symbol'
  | 'statusLine'
  | 'scales'
  | 'canvas'
  | 'trading'
  | 'alerts'
  | 'events';

interface ChartSettingsModalProps {
  open: boolean;
  settings: ChartSettings;
  onApply: (next: ChartSettings) => void;
  onClose: () => void;
}

const TABS: ReadonlyArray<{
  id: SettingsTabId;
  label: string;
  icon: typeof CandlestickChart;
}> = [
  { id: 'symbol', label: 'Symbol', icon: CandlestickChart },
  { id: 'statusLine', label: 'Status line', icon: SlidersHorizontal },
  { id: 'scales', label: 'Scales and lines', icon: LineChart },
  { id: 'canvas', label: 'Canvas', icon: Paintbrush },
  { id: 'trading', label: 'Trading', icon: TrendingUp },
  { id: 'alerts', label: 'Alerts', icon: Bell },
  { id: 'events', label: 'Events', icon: Calendar },
] as const;

function cloneSettings(s: ChartSettings): ChartSettings {
  return {
    colorDefaultsVersion: s.colorDefaultsVersion ?? DEFAULT_CHART_SETTINGS.colorDefaultsVersion,
    symbol: { ...s.symbol },
    statusLine: { ...s.statusLine },
    scales: { ...s.scales },
    canvas: { ...s.canvas },
    trading: { ...s.trading },
    alerts: { ...s.alerts },
    events: { ...s.events },
  };
}

export function ChartSettingsModal({
  open,
  settings,
  onApply,
  onClose,
}: ChartSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>('symbol');
  const [draft, setDraft] = useState<ChartSettings>(() => cloneSettings(settings));
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setDraft(cloneSettings(settings));
    }
    wasOpenRef.current = open;
  }, [open, settings]);

  if (!open) return null;

  const updateSection = <K extends SettingsTabId>(
    section: K,
    patch: Partial<ChartSettings[K]>
  ) => {
    setDraft((prev) => ({
      ...prev,
      [section]: { ...prev[section], ...patch },
    }));
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chart settings"
      data-testid="chart-settings-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-2 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[660px] h-[86dvh] sm:h-[580px] max-h-[90dvh] bg-[#131722] border border-[#2a2e39] rounded-xl shadow-2xl flex flex-col overflow-hidden text-[#d1d4dc]"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#2a2e39] flex items-center justify-between shrink-0">
          <h2 className="text-base font-semibold text-[#f1f5f9]">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close chart settings"
            className="p-1 rounded text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#1e222d] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body: Left Tab Nav (horizontal scrollable on narrow screens, vertical sidebar on sm+) */}
        <div className="flex-1 flex flex-col sm:flex-row min-h-0 overflow-hidden">
          <nav
            role="tablist"
            aria-label="Chart setting categories"
            className="flex sm:flex-col gap-1 px-2.5 py-2 sm:py-3 sm:w-[184px] border-b sm:border-b-0 sm:border-r border-[#2a2e39] overflow-x-auto sm:overflow-y-auto shrink-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(tab.id)}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-md text-xs font-medium transition-colors shrink-0 sm:w-full text-left cursor-pointer whitespace-nowrap ${
                    selected
                      ? 'bg-[#2a2e39] text-[#ffffff]'
                      : 'text-[#9598a1] hover:text-[#f1f5f9] hover:bg-[#1e222d]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Settings Form Area */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-xs">
            {/* TAB 1: SYMBOL */}
            {activeTab === 'symbol' && (
              <>
                <div className="space-y-3">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                    Candles
                  </div>

                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.symbol.colorBarsOnPrevClose}
                      onChange={(e) =>
                        updateSection('symbol', { colorBarsOnPrevClose: e.target.checked })
                      }
                      className="accent-[#f1f5f9] w-4 h-4 rounded cursor-pointer"
                    />
                    <span>Color bars based on previous close</span>
                  </label>

                  <div className="grid grid-cols-[120px_auto_auto] items-center gap-2.5">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.symbol.showBody}
                        onChange={(e) => updateSection('symbol', { showBody: e.target.checked })}
                        className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                      />
                      <span>Body</span>
                    </label>
                    <input
                      type="color"
                      aria-label="Bullish candle body color"
                      value={draft.symbol.bodyUpColor}
                      onChange={(e) => updateSection('symbol', { bodyUpColor: e.target.value })}
                      className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                    />
                    <input
                      type="color"
                      aria-label="Bearish candle body color"
                      value={draft.symbol.bodyDownColor}
                      onChange={(e) => updateSection('symbol', { bodyDownColor: e.target.value })}
                      className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-[120px_auto_auto] items-center gap-2.5">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.symbol.showBorders}
                        onChange={(e) => updateSection('symbol', { showBorders: e.target.checked })}
                        className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                      />
                      <span>Borders</span>
                    </label>
                    <input
                      type="color"
                      aria-label="Bullish candle border color"
                      value={draft.symbol.borderUpColor}
                      onChange={(e) => updateSection('symbol', { borderUpColor: e.target.value })}
                      className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                    />
                    <input
                      type="color"
                      aria-label="Bearish candle border color"
                      value={draft.symbol.borderDownColor}
                      onChange={(e) => updateSection('symbol', { borderDownColor: e.target.value })}
                      className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-[120px_auto_auto] items-center gap-2.5">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.symbol.showWick}
                        onChange={(e) => updateSection('symbol', { showWick: e.target.checked })}
                        className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                      />
                      <span>Wick</span>
                    </label>
                    <input
                      type="color"
                      aria-label="Bullish candle wick color"
                      value={draft.symbol.wickUpColor}
                      onChange={(e) => updateSection('symbol', { wickUpColor: e.target.value })}
                      className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                    />
                    <input
                      type="color"
                      aria-label="Bearish candle wick color"
                      value={draft.symbol.wickDownColor}
                      onChange={(e) => updateSection('symbol', { wickDownColor: e.target.value })}
                      className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                    />
                  </div>
                </div>

                <div className="space-y-3 pt-3 border-t border-[#2a2e39]">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                    Data Modification
                  </div>

                  <div className="grid grid-cols-[120px_1fr] items-center gap-3">
                    <label htmlFor="cs-precision">Precision</label>
                    <select
                      id="cs-precision"
                      value={draft.symbol.precision}
                      onChange={(e) =>
                        updateSection('symbol', {
                          precision: e.target.value as ChartSettings['symbol']['precision'],
                        })
                      }
                      className="bg-[#1e222d] border border-[#363a45] rounded-md px-2.5 py-1.5 text-xs text-[#f1f5f9] focus:outline-none focus:border-[#3b82f6]"
                    >
                      <option value="default">Default (Exchange)</option>
                      <option value="0">1 (0 decimals)</option>
                      <option value="1">1/10 (1 decimal)</option>
                      <option value="2">1/100 (2 decimals)</option>
                      <option value="3">1/1000 (3 decimals)</option>
                      <option value="4">1/10000 (4 decimals)</option>
                      <option value="5">5 decimals</option>
                      <option value="6">6 decimals</option>
                    </select>
                  </div>

                  <div className="grid grid-cols-[120px_1fr] items-center gap-3">
                    <label htmlFor="cs-timezone">Timezone</label>
                    <select
                      id="cs-timezone"
                      value={draft.symbol.timezone}
                      onChange={(e) => updateSection('symbol', { timezone: e.target.value })}
                      className="bg-[#1e222d] border border-[#363a45] rounded-md px-2.5 py-1.5 text-xs text-[#f1f5f9] focus:outline-none focus:border-[#3b82f6]"
                    >
                      {TIMEZONE_OPTIONS.map((tz) => (
                        <option key={tz.id} value={tz.id}>
                          {tz.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: STATUS LINE */}
            {activeTab === 'statusLine' && (
              <>
                <div className="space-y-3">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                    Instrument
                  </div>
                  {(
                    [
                      ['showLogo', 'Logo'],
                      ['showTitle', 'Title'],
                      ['showOpenMarketStatus', 'Open market status'],
                      ['showOhlc', 'Chart values (OHLC)'],
                      ['showBarChange', 'Bar change values'],
                      ['showVolume', 'Volume'],
                      ['showBuySellButtons', 'Buy/sell buttons directly on chart'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.statusLine[key]}
                        onChange={(e) =>
                          updateSection('statusLine', { [key]: e.target.checked })
                        }
                        className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                <div className="space-y-3 pt-3 border-t border-[#2a2e39]">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                    Indicators
                  </div>
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.statusLine.showIndicatorTitles}
                      onChange={(e) =>
                        updateSection('statusLine', { showIndicatorTitles: e.target.checked })
                      }
                      className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                    />
                    <span>Titles</span>
                  </label>
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.statusLine.showIndicatorValues}
                      onChange={(e) =>
                        updateSection('statusLine', { showIndicatorValues: e.target.checked })
                      }
                      className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                    />
                    <span>Values</span>
                  </label>
                  <div className="grid grid-cols-[120px_1fr_36px] items-center gap-2">
                    <span>Background</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={draft.statusLine.bgOpacity}
                      onChange={(e) =>
                        updateSection('statusLine', { bgOpacity: Number(e.target.value) })
                      }
                      className="accent-[#3b82f6] cursor-pointer"
                    />
                    <span className="font-mono-tabular text-[11px] text-right text-[#8b96a8]">
                      {draft.statusLine.bgOpacity}%
                    </span>
                  </div>
                </div>
              </>
            )}

            {/* TAB 3: SCALES AND LINES */}
            {activeTab === 'scales' && (
              <>
                <div className="space-y-3">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                    Price Scale
                  </div>
                  <div className="grid grid-cols-[150px_1fr] items-center gap-3">
                    <label htmlFor="cs-scale-modes">Scale modes (A and L)</label>
                    <select
                      id="cs-scale-modes"
                      value={draft.scales.scaleModesVisibility}
                      onChange={(e) =>
                        updateSection('scales', {
                          scaleModesVisibility: e.target
                            .value as ChartSettings['scales']['scaleModesVisibility'],
                        })
                      }
                      className="bg-[#1e222d] border border-[#363a45] rounded-md px-2.5 py-1.5 text-xs text-[#f1f5f9]"
                    >
                      <option value="always">Always visible</option>
                      <option value="hover">Visible on mouse over</option>
                      <option value="hidden">Always invisible</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-3 pt-3 border-t border-[#2a2e39]">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                    Price Labels & Lines
                  </div>
                  {(
                    [
                      ['showCountdown', 'Countdown to bar close'],
                      ['showSymbolLastLine', 'Symbol last price line'],
                      ['showPrevDayClose', 'Previous day close line'],
                      ['showHighLow', 'High and low price lines'],
                      ['showBidAsk', 'Bid and ask lines'],
                    ] as const
                  ).map(([key, label]) => (
                    <label key={key} className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.scales[key]}
                        onChange={(e) => updateSection('scales', { [key]: e.target.checked })}
                        className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                <div className="space-y-3 pt-3 border-t border-[#2a2e39]">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                    Time Scale
                  </div>
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.scales.dayOfWeekOnLabels}
                      onChange={(e) =>
                        updateSection('scales', { dayOfWeekOnLabels: e.target.checked })
                      }
                      className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                    />
                    <span>Day of week on labels</span>
                  </label>
                  <div className="grid grid-cols-[150px_1fr] items-center gap-3">
                    <label htmlFor="cs-time-hours">Time hours format</label>
                    <select
                      id="cs-time-hours"
                      value={draft.scales.timeHoursFormat}
                      onChange={(e) =>
                        updateSection('scales', {
                          timeHoursFormat: e.target.value as '12h' | '24h',
                        })
                      }
                      className="bg-[#1e222d] border border-[#363a45] rounded-md px-2.5 py-1.5 text-xs text-[#f1f5f9]"
                    >
                      <option value="12h">12-hours</option>
                      <option value="24h">24-hours</option>
                    </select>
                  </div>
                </div>
              </>
            )}

            {/* TAB 4: CANVAS */}
            {activeTab === 'canvas' && (
              <>
                <div className="space-y-3">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                    Chart Basic Styles
                  </div>

                  <div className="grid grid-cols-[140px_1fr_auto_auto] items-center gap-2">
                    <span>Background</span>
                    <select
                      value={draft.canvas.bgType}
                      onChange={(e) =>
                        updateSection('canvas', {
                          bgType: e.target.value as 'solid' | 'gradient',
                        })
                      }
                      className="bg-[#1e222d] border border-[#363a45] rounded-md px-2 py-1.5 text-xs text-[#f1f5f9]"
                    >
                      <option value="solid">Solid</option>
                      <option value="gradient">Gradient</option>
                    </select>
                    <input
                      type="color"
                      aria-label="Chart background color"
                      value={draft.canvas.bgColor}
                      onChange={(e) => updateSection('canvas', { bgColor: e.target.value })}
                      className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                    />
                    {draft.canvas.bgType === 'gradient' && (
                      <input
                        type="color"
                        aria-label="Chart bottom gradient color"
                        value={draft.canvas.bgColorBottom}
                        onChange={(e) =>
                          updateSection('canvas', { bgColorBottom: e.target.value })
                        }
                        className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                      />
                    )}
                  </div>

                  <div className="grid grid-cols-[140px_auto] items-center gap-3">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.canvas.showVertGrid}
                        onChange={(e) =>
                          updateSection('canvas', { showVertGrid: e.target.checked })
                        }
                        className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                      />
                      <span>Vertical grid lines</span>
                    </label>
                    <input
                      type="color"
                      aria-label="Vertical grid color"
                      value={draft.canvas.vertGridColor}
                      onChange={(e) => updateSection('canvas', { vertGridColor: e.target.value })}
                      className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-[140px_auto] items-center gap-3">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.canvas.showHorzGrid}
                        onChange={(e) =>
                          updateSection('canvas', { showHorzGrid: e.target.checked })
                        }
                        className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                      />
                      <span>Horizontal grid lines</span>
                    </label>
                    <input
                      type="color"
                      aria-label="Horizontal grid color"
                      value={draft.canvas.horzGridColor}
                      onChange={(e) => updateSection('canvas', { horzGridColor: e.target.value })}
                      className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-[140px_auto_1fr] items-center gap-2.5">
                    <span>Crosshair</span>
                    <input
                      type="color"
                      aria-label="Crosshair color"
                      value={draft.canvas.crosshairColor}
                      onChange={(e) => updateSection('canvas', { crosshairColor: e.target.value })}
                      className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                    />
                    <select
                      value={draft.canvas.crosshairStyle}
                      onChange={(e) =>
                        updateSection('canvas', {
                          crosshairStyle: e.target.value as 'dashed' | 'dotted' | 'solid',
                        })
                      }
                      className="bg-[#1e222d] border border-[#363a45] rounded-md px-2 py-1.5 text-xs text-[#f1f5f9]"
                    >
                      <option value="dashed">Dashed</option>
                      <option value="dotted">Dotted</option>
                      <option value="solid">Solid</option>
                    </select>
                  </div>

                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.canvas.showWatermark}
                      onChange={(e) =>
                        updateSection('canvas', { showWatermark: e.target.checked })
                      }
                      className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                    />
                    <span>Symbol watermark on chart</span>
                  </label>
                </div>

                <div className="space-y-3 pt-3 border-t border-[#2a2e39]">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                    Scales & Margins
                  </div>

                  <div className="grid grid-cols-[140px_auto_90px] items-center gap-2.5">
                    <span>Scale Text</span>
                    <input
                      type="color"
                      aria-label="Scale text color"
                      value={draft.canvas.scaleTextColor}
                      onChange={(e) => updateSection('canvas', { scaleTextColor: e.target.value })}
                      className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer"
                    />
                    <select
                      value={draft.canvas.scaleFontSize}
                      onChange={(e) =>
                        updateSection('canvas', { scaleFontSize: Number(e.target.value) })
                      }
                      className="bg-[#1e222d] border border-[#363a45] rounded-md px-2 py-1.5 text-xs text-[#f1f5f9]"
                    >
                      {[10, 11, 12, 13, 14].map((sz) => (
                        <option key={sz} value={sz}>
                          {sz}px
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10px] text-[#787b86] mb-1">Top %</label>
                      <input
                        type="number"
                        min={2}
                        max={40}
                        value={draft.canvas.marginTopPct}
                        onChange={(e) =>
                          updateSection('canvas', {
                            marginTopPct: Math.max(2, Math.min(40, Number(e.target.value) || 8)),
                          })
                        }
                        className="w-full bg-[#1e222d] border border-[#363a45] rounded px-2 py-1 text-xs font-mono-tabular text-[#f1f5f9]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#787b86] mb-1">Bottom %</label>
                      <input
                        type="number"
                        min={2}
                        max={40}
                        value={draft.canvas.marginBottomPct}
                        onChange={(e) =>
                          updateSection('canvas', {
                            marginBottomPct: Math.max(
                              2,
                              Math.min(40, Number(e.target.value) || 12)
                            ),
                          })
                        }
                        className="w-full bg-[#1e222d] border border-[#363a45] rounded px-2 py-1 text-xs font-mono-tabular text-[#f1f5f9]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#787b86] mb-1">Right bars</label>
                      <input
                        type="number"
                        min={0}
                        max={60}
                        value={draft.canvas.rightOffsetBars}
                        onChange={(e) =>
                          updateSection('canvas', {
                            rightOffsetBars: Math.max(
                              0,
                              Math.min(60, Number(e.target.value) || 0)
                            ),
                          })
                        }
                        className="w-full bg-[#1e222d] border border-[#363a45] rounded px-2 py-1 text-xs font-mono-tabular text-[#f1f5f9]"
                      />
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* TAB 5: TRADING */}
            {activeTab === 'trading' && (
              <div className="space-y-3">
                <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                  General & Appearance
                </div>
                {(
                  [
                    ['showBuySellButtons', 'Buy/sell buttons directly on the chart'],
                    ['showPositionsAndOrders', 'Positions and orders on chart'],
                    ['showOrderPreviewLines', 'Project Entry / TP / SL lines while Trade Panel is open'],
                    ['extendedPriceLines', 'Extended price lines across entire chart width'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.trading[key]}
                      onChange={(e) => updateSection('trading', { [key]: e.target.checked })}
                      className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                    />
                    <span>{label}</span>
                  </label>
                ))}

                <div className="grid grid-cols-[150px_1fr] items-center gap-3 pt-1">
                  <label htmlFor="cs-order-align">Order &amp; position alignment</label>
                  <select
                    id="cs-order-align"
                    value={draft.trading.orderPositionAlignment ?? 'left'}
                    onChange={(e) =>
                      updateSection('trading', {
                        orderPositionAlignment: e.target.value as 'left' | 'right',
                      })
                    }
                    className="bg-[#1e222d] border border-[#363a45] rounded-md px-2.5 py-1.5 text-xs text-[#f1f5f9]"
                  >
                    <option value="left">Left</option>
                    <option value="right">Right</option>
                  </select>
                </div>

                <div className="grid grid-cols-[150px_1fr] items-center gap-3 pt-1">
                  <label htmlFor="cs-pnl-mode">Profit and loss value</label>
                  <select
                    id="cs-pnl-mode"
                    value={draft.trading.pnlDisplayMode}
                    onChange={(e) =>
                      updateSection('trading', {
                        pnlDisplayMode: e.target.value as 'money' | 'percent',
                      })
                    }
                    className="bg-[#1e222d] border border-[#363a45] rounded-md px-2.5 py-1.5 text-xs text-[#f1f5f9]"
                  >
                    <option value="money">Money (USD)</option>
                    <option value="percent">Percentage (%)</option>
                  </select>
                </div>
              </div>
            )}

            {/* TAB 6: ALERTS */}
            {activeTab === 'alerts' && (
              <div className="space-y-3">
                <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                  Chart Line Visibility & Notifications
                </div>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.alerts.showAlertLines}
                    onChange={(e) =>
                      updateSection('alerts', { showAlertLines: e.target.checked })
                    }
                    className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                  />
                  <span>Alert lines on chart</span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.alerts.onlyActiveAlerts}
                    onChange={(e) =>
                      updateSection('alerts', { onlyActiveAlerts: e.target.checked })
                    }
                    className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                  />
                  <span>Only active alerts</span>
                </label>
                <div className="grid grid-cols-[130px_1fr_36px] items-center gap-2">
                  <span>Alert volume</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={draft.alerts.alertSoundVolume}
                    onChange={(e) =>
                      updateSection('alerts', { alertSoundVolume: Number(e.target.value) })
                    }
                    className="accent-[#3b82f6] cursor-pointer"
                  />
                  <span className="font-mono-tabular text-[11px] text-right text-[#8b96a8]">
                    {draft.alerts.alertSoundVolume}%
                  </span>
                </div>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.alerts.autoHideToasts}
                    onChange={(e) =>
                      updateSection('alerts', { autoHideToasts: e.target.checked })
                    }
                    className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                  />
                  <span>Automatically hide alert toasts</span>
                </label>
              </div>
            )}

            {/* TAB 7: EVENTS */}
            {activeTab === 'events' && (
              <div className="space-y-3">
                <div className="text-[10px] font-semibold tracking-wider uppercase text-[#787b86]">
                  Sessions & Events
                </div>
                <div className="flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.events.showSessionBreaks}
                      onChange={(e) =>
                        updateSection('events', { showSessionBreaks: e.target.checked })
                      }
                      className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                    />
                    <span>Session breaks (UTC daily divider lines)</span>
                  </label>
                  <input
                    type="color"
                    aria-label="Session breaks line color"
                    title="Session breaks line color"
                    value={draft.events.sessionBreaksColor || '#38bdf8'}
                    onChange={(e) =>
                      updateSection('events', { sessionBreaksColor: e.target.value })
                    }
                    className="w-8 h-7 rounded border border-[#363a45] bg-[#1e222d] p-0.5 cursor-pointer shrink-0"
                  />
                </div>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.events.showSessionClock}
                    onChange={(e) =>
                      updateSection('events', { showSessionClock: e.target.checked })
                    }
                    className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                  />
                  <span>Trading Sessions progress pill & UTC clock</span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.events.showSessionBoxes}
                    onChange={(e) =>
                      updateSection('events', { showSessionBoxes: e.target.checked })
                    }
                    className="accent-[#f1f5f9] w-4 h-4 cursor-pointer"
                  />
                  <span>Session boxes on chart (Asia / London / New York)</span>
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Footer matching TradingView Settings */}
        <div className="px-5 py-3 border-t border-[#2a2e39] flex items-center justify-between gap-2 shrink-0 bg-[#131722]">
          <button
            type="button"
            onClick={() => setDraft(cloneSettings(DEFAULT_CHART_SETTINGS))}
            className="px-3 py-1.5 rounded-md border border-[#363a45] text-xs text-[#d1d4dc] hover:bg-[#1e222d] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset Defaults</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 rounded-md border border-[#363a45] text-xs font-medium text-[#d1d4dc] hover:bg-[#1e222d] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="chart-settings-ok-btn"
              onClick={() => {
                onApply(draft);
                onClose();
              }}
              className="px-5 py-1.5 rounded-md bg-[#f1f5f9] text-[#07090e] text-xs font-semibold hover:bg-white cursor-pointer"
            >
              Ok
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
