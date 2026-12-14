import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Calendar,
  CandlestickChart,
  LineChart,
  Paintbrush,
  Play,
  RotateCcw,
  SlidersHorizontal,
  TrendingUp,
  Volume2,
  X,
} from 'lucide-react';
import {
  DEFAULT_CHART_SETTINGS,
  type AlertChimeSoundId,
  type ChartSettings,
} from '../../shared/types';
import { ALERT_CHIME_SOUND_OPTIONS, playAlertChime } from '../lib/alertAudio';
import { TIMEZONE_OPTIONS } from '../lib/timezones';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Slider } from '@/components/ui/slider';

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
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Chart settings"
        data-testid="chart-settings-modal"
        className="w-full sm:max-w-[660px] h-[86dvh] sm:h-[580px] max-h-[90dvh] bg-popover border border-border rounded-xl p-0 gap-0 shadow-2xl flex flex-col overflow-hidden text-foreground"
      >
        {/* Header */}
        <DialogHeader className="px-5 py-3.5 border-b border-border flex-row items-center justify-between space-y-0 shrink-0 bg-card/50">
          <DialogTitle className="text-base font-semibold text-foreground">Settings</DialogTitle>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close chart settings"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </DialogHeader>

        {/* Body */}
        <div className="flex-1 flex flex-col sm:flex-row min-h-0 overflow-hidden">
          <nav
            role="tablist"
            aria-label="Chart setting categories"
            className="flex sm:flex-col gap-1 px-2.5 py-2 sm:py-3 sm:w-[184px] border-b sm:border-b-0 sm:border-r border-border bg-background/50 overflow-x-auto sm:overflow-y-auto shrink-0 touch-pan-x sm:touch-pan-y [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Settings Form Area */}
          <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y px-5 py-4 space-y-5 text-xs">
            {/* TAB 1: SYMBOL */}
            {activeTab === 'symbol' && (
              <>
                <div className="space-y-3">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
                    Candles
                  </div>

                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <Checkbox
                      checked={draft.symbol.colorBarsOnPrevClose}
                      onCheckedChange={(c) =>
                        updateSection('symbol', { colorBarsOnPrevClose: Boolean(c) })
                      }
                    />
                    <span>Color bars based on previous close</span>
                  </label>

                  <div className="grid grid-cols-[120px_auto_auto] items-center gap-2.5">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <Checkbox
                        checked={draft.symbol.showBody}
                        onCheckedChange={(c) => updateSection('symbol', { showBody: Boolean(c) })}
                      />
                      <span>Body</span>
                    </label>
                    <input
                      type="color"
                      aria-label="Bullish candle body color"
                      value={draft.symbol.bodyUpColor}
                      onChange={(e) => updateSection('symbol', { bodyUpColor: e.target.value })}
                      className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                    />
                    <input
                      type="color"
                      aria-label="Bearish candle body color"
                      value={draft.symbol.bodyDownColor}
                      onChange={(e) => updateSection('symbol', { bodyDownColor: e.target.value })}
                      className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-[120px_auto_auto] items-center gap-2.5">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <Checkbox
                        checked={draft.symbol.showBorders}
                        onCheckedChange={(c) =>
                          updateSection('symbol', { showBorders: Boolean(c) })
                        }
                      />
                      <span>Borders</span>
                    </label>
                    <input
                      type="color"
                      aria-label="Bullish candle border color"
                      value={draft.symbol.borderUpColor}
                      onChange={(e) => updateSection('symbol', { borderUpColor: e.target.value })}
                      className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                    />
                    <input
                      type="color"
                      aria-label="Bearish candle border color"
                      value={draft.symbol.borderDownColor}
                      onChange={(e) => updateSection('symbol', { borderDownColor: e.target.value })}
                      className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-[120px_auto_auto] items-center gap-2.5">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <Checkbox
                        checked={draft.symbol.showWick}
                        onCheckedChange={(c) => updateSection('symbol', { showWick: Boolean(c) })}
                      />
                      <span>Wick</span>
                    </label>
                    <input
                      type="color"
                      aria-label="Bullish candle wick color"
                      value={draft.symbol.wickUpColor}
                      onChange={(e) => updateSection('symbol', { wickUpColor: e.target.value })}
                      className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                    />
                    <input
                      type="color"
                      aria-label="Bearish candle wick color"
                      value={draft.symbol.wickDownColor}
                      onChange={(e) => updateSection('symbol', { wickDownColor: e.target.value })}
                      className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                    />
                  </div>
                </div>

                <div className="space-y-3 pt-3 border-t border-border">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
                    Data Modification
                  </div>

                  <div className="grid grid-cols-[120px_1fr] items-center gap-3">
                    <label htmlFor="cs-precision">Precision</label>
                    <NativeSelect
                      id="cs-precision"
                      value={draft.symbol.precision}
                      onChange={(e) =>
                        updateSection('symbol', {
                          precision: e.target.value as ChartSettings['symbol']['precision'],
                        })
                      }
                      className="w-full text-xs text-foreground"
                    >
                      <NativeSelectOption value="default">Default (Exchange)</NativeSelectOption>
                      <NativeSelectOption value="0">1 (0 decimals)</NativeSelectOption>
                      <NativeSelectOption value="1">1/10 (1 decimal)</NativeSelectOption>
                      <NativeSelectOption value="2">1/100 (2 decimals)</NativeSelectOption>
                      <NativeSelectOption value="3">1/1000 (3 decimals)</NativeSelectOption>
                      <NativeSelectOption value="4">1/10000 (4 decimals)</NativeSelectOption>
                      <NativeSelectOption value="5">5 decimals</NativeSelectOption>
                      <NativeSelectOption value="6">6 decimals</NativeSelectOption>
                    </NativeSelect>
                  </div>

                  <div className="grid grid-cols-[120px_1fr] items-center gap-3">
                    <label htmlFor="cs-timezone">Timezone</label>
                    <NativeSelect
                      id="cs-timezone"
                      value={draft.symbol.timezone}
                      onChange={(e) => updateSection('symbol', { timezone: e.target.value })}
                      className="w-full text-xs text-foreground"
                    >
                      {TIMEZONE_OPTIONS.map((tz) => (
                        <NativeSelectOption key={tz.id} value={tz.id}>
                          {tz.label}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: STATUS LINE */}
            {activeTab === 'statusLine' && (
              <>
                <div className="space-y-3">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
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
                      <Checkbox
                        checked={draft.statusLine[key]}
                        onCheckedChange={(c) => updateSection('statusLine', { [key]: Boolean(c) })}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                <div className="space-y-3 pt-3 border-t border-border">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
                    Indicators
                  </div>
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <Checkbox
                      checked={draft.statusLine.showIndicatorTitles}
                      onCheckedChange={(c) =>
                        updateSection('statusLine', { showIndicatorTitles: Boolean(c) })
                      }
                    />
                    <span>Titles</span>
                  </label>
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <Checkbox
                      checked={draft.statusLine.showIndicatorValues}
                      onCheckedChange={(c) =>
                        updateSection('statusLine', { showIndicatorValues: Boolean(c) })
                      }
                    />
                    <span>Values</span>
                  </label>
                  <div className="grid grid-cols-[120px_1fr_36px] items-center gap-3">
                    <span>Background</span>
                    <Slider
                      min={0}
                      max={100}
                      value={[draft.statusLine.bgOpacity]}
                      onValueChange={(val) => {
                        const v = Array.isArray(val) ? val[0] : val;
                        if (typeof v === 'number') updateSection('statusLine', { bgOpacity: v });
                      }}
                    />
                    <span className="font-mono-tabular text-[11px] text-right text-muted-foreground">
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
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
                    Price Scale
                  </div>
                  <div className="grid grid-cols-[150px_1fr] items-center gap-3">
                    <label htmlFor="cs-scale-modes">Scale modes (A and L)</label>
                    <NativeSelect
                      id="cs-scale-modes"
                      value={draft.scales.scaleModesVisibility}
                      onChange={(e) =>
                        updateSection('scales', {
                          scaleModesVisibility: e.target
                            .value as ChartSettings['scales']['scaleModesVisibility'],
                        })
                      }
                      className="w-full text-xs text-foreground"
                    >
                      <NativeSelectOption value="always">Always visible</NativeSelectOption>
                      <NativeSelectOption value="hover">Visible on mouse over</NativeSelectOption>
                      <NativeSelectOption value="hidden">Always invisible</NativeSelectOption>
                    </NativeSelect>
                  </div>
                </div>

                <div className="space-y-3 pt-3 border-t border-border">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
                    Price Labels &amp; Lines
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
                      <Checkbox
                        checked={draft.scales[key]}
                        onCheckedChange={(c) => updateSection('scales', { [key]: Boolean(c) })}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                <div className="space-y-3 pt-3 border-t border-border">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
                    Time Scale
                  </div>
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <Checkbox
                      checked={draft.scales.dayOfWeekOnLabels}
                      onCheckedChange={(c) =>
                        updateSection('scales', { dayOfWeekOnLabels: Boolean(c) })
                      }
                    />
                    <span>Day of week on labels</span>
                  </label>
                  <div className="grid grid-cols-[150px_1fr] items-center gap-3">
                    <label htmlFor="cs-time-hours">Time hours format</label>
                    <NativeSelect
                      id="cs-time-hours"
                      value={draft.scales.timeHoursFormat}
                      onChange={(e) =>
                        updateSection('scales', {
                          timeHoursFormat: e.target.value as '12h' | '24h',
                        })
                      }
                      className="w-full text-xs text-foreground"
                    >
                      <NativeSelectOption value="12h">12-hours</NativeSelectOption>
                      <NativeSelectOption value="24h">24-hours</NativeSelectOption>
                    </NativeSelect>
                  </div>
                </div>
              </>
            )}

            {/* TAB 4: CANVAS */}
            {activeTab === 'canvas' && (
              <>
                <div className="space-y-3">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
                    Chart Basic Styles
                  </div>

                  <div className="grid grid-cols-[140px_1fr_auto_auto] items-center gap-2">
                    <span>Background</span>
                    <NativeSelect
                      value={draft.canvas.bgType}
                      onChange={(e) =>
                        updateSection('canvas', {
                          bgType: e.target.value as 'solid' | 'gradient',
                        })
                      }
                      className="w-full text-xs text-foreground"
                    >
                      <NativeSelectOption value="solid">Solid</NativeSelectOption>
                      <NativeSelectOption value="gradient">Gradient</NativeSelectOption>
                    </NativeSelect>
                    <input
                      type="color"
                      aria-label="Chart background color"
                      value={draft.canvas.bgColor}
                      onChange={(e) => updateSection('canvas', { bgColor: e.target.value })}
                      className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                    />
                    {draft.canvas.bgType === 'gradient' && (
                      <input
                        type="color"
                        aria-label="Chart bottom gradient color"
                        value={draft.canvas.bgColorBottom}
                        onChange={(e) =>
                          updateSection('canvas', { bgColorBottom: e.target.value })
                        }
                        className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                      />
                    )}
                  </div>

                  <div className="grid grid-cols-[140px_auto] items-center gap-3">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <Checkbox
                        checked={draft.canvas.showVertGrid}
                        onCheckedChange={(c) =>
                          updateSection('canvas', { showVertGrid: Boolean(c) })
                        }
                      />
                      <span>Vertical grid lines</span>
                    </label>
                    <input
                      type="color"
                      aria-label="Vertical grid color"
                      value={draft.canvas.vertGridColor}
                      onChange={(e) => updateSection('canvas', { vertGridColor: e.target.value })}
                      className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-[140px_auto] items-center gap-3">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <Checkbox
                        checked={draft.canvas.showHorzGrid}
                        onCheckedChange={(c) =>
                          updateSection('canvas', { showHorzGrid: Boolean(c) })
                        }
                      />
                      <span>Horizontal grid lines</span>
                    </label>
                    <input
                      type="color"
                      aria-label="Horizontal grid color"
                      value={draft.canvas.horzGridColor}
                      onChange={(e) => updateSection('canvas', { horzGridColor: e.target.value })}
                      className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                    />
                  </div>

                  <div className="grid grid-cols-[140px_auto_1fr] items-center gap-2.5">
                    <span>Crosshair</span>
                    <input
                      type="color"
                      aria-label="Crosshair color"
                      value={draft.canvas.crosshairColor}
                      onChange={(e) => updateSection('canvas', { crosshairColor: e.target.value })}
                      className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                    />
                    <NativeSelect
                      value={draft.canvas.crosshairStyle}
                      onChange={(e) =>
                        updateSection('canvas', {
                          crosshairStyle: e.target.value as 'dashed' | 'dotted' | 'solid',
                        })
                      }
                      className="w-full text-xs text-foreground"
                    >
                      <NativeSelectOption value="dashed">Dashed</NativeSelectOption>
                      <NativeSelectOption value="dotted">Dotted</NativeSelectOption>
                      <NativeSelectOption value="solid">Solid</NativeSelectOption>
                    </NativeSelect>
                  </div>

                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <Checkbox
                      checked={draft.canvas.showWatermark}
                      onCheckedChange={(c) =>
                        updateSection('canvas', { showWatermark: Boolean(c) })
                      }
                    />
                    <span>Symbol watermark on chart</span>
                  </label>
                </div>

                <div className="space-y-3 pt-3 border-t border-border">
                  <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
                    Scales &amp; Margins
                  </div>

                  <div className="grid grid-cols-[140px_auto_90px] items-center gap-2.5">
                    <span>Scale Text</span>
                    <input
                      type="color"
                      aria-label="Scale text color"
                      value={draft.canvas.scaleTextColor}
                      onChange={(e) => updateSection('canvas', { scaleTextColor: e.target.value })}
                      className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer"
                    />
                    <NativeSelect
                      value={draft.canvas.scaleFontSize}
                      onChange={(e) =>
                        updateSection('canvas', { scaleFontSize: Number(e.target.value) })
                      }
                      className="w-full text-xs text-foreground"
                    >
                      {[10, 11, 12, 13, 14].map((sz) => (
                        <NativeSelectOption key={sz} value={sz}>
                          {sz}px
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[10px] text-muted-foreground mb-1">Top %</label>
                      <Input
                        type="number"
                        min={2}
                        max={40}
                        value={draft.canvas.marginTopPct}
                        onChange={(e) =>
                          updateSection('canvas', {
                            marginTopPct: Math.max(2, Math.min(40, Number(e.target.value) || 8)),
                          })
                        }
                        className="h-7 bg-background border-input text-xs font-mono-tabular text-foreground px-2"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-muted-foreground mb-1">Bottom %</label>
                      <Input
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
                        className="h-7 bg-background border-input text-xs font-mono-tabular text-foreground px-2"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-muted-foreground mb-1">Right bars</label>
                      <Input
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
                        className="h-7 bg-background border-input text-xs font-mono-tabular text-foreground px-2"
                      />
                    </div>
                  </div>
                </div>
              </>
            )}

            {/* TAB 5: TRADING */}
            {activeTab === 'trading' && (
              <div className="space-y-3">
                <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
                  General &amp; Appearance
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
                    <Checkbox
                      checked={draft.trading[key]}
                      onCheckedChange={(c) => updateSection('trading', { [key]: Boolean(c) })}
                    />
                    <span>{label}</span>
                  </label>
                ))}

                <div className="grid grid-cols-[150px_1fr] items-center gap-3 pt-1">
                  <label htmlFor="cs-order-align">Order &amp; position alignment</label>
                  <NativeSelect
                    id="cs-order-align"
                    value={draft.trading.orderPositionAlignment ?? 'left'}
                    onChange={(e) =>
                      updateSection('trading', {
                        orderPositionAlignment: e.target.value as 'left' | 'right',
                      })
                    }
                    className="w-full text-xs text-foreground"
                  >
                    <NativeSelectOption value="left">Left</NativeSelectOption>
                    <NativeSelectOption value="right">Right</NativeSelectOption>
                  </NativeSelect>
                </div>

                <div className="grid grid-cols-[150px_1fr] items-center gap-3 pt-1">
                  <label htmlFor="cs-pnl-mode">Profit and loss value</label>
                  <NativeSelect
                    id="cs-pnl-mode"
                    value={draft.trading.pnlDisplayMode}
                    onChange={(e) =>
                      updateSection('trading', {
                        pnlDisplayMode: e.target.value as 'money' | 'percent',
                      })
                    }
                    className="w-full text-xs text-foreground"
                  >
                    <NativeSelectOption value="money">Money (USD)</NativeSelectOption>
                    <NativeSelectOption value="percent">Percentage (%)</NativeSelectOption>
                  </NativeSelect>
                </div>
              </div>
            )}

            {/* TAB 6: ALERTS */}
            {activeTab === 'alerts' && (
              <div className="space-y-3">
                <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
                  Chart Line Visibility &amp; Notifications
                </div>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <Checkbox
                    checked={draft.alerts.showAlertLines}
                    onCheckedChange={(c) => updateSection('alerts', { showAlertLines: Boolean(c) })}
                  />
                  <span>Alert lines on chart</span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <Checkbox
                    checked={draft.alerts.onlyActiveAlerts}
                    onCheckedChange={(c) =>
                      updateSection('alerts', { onlyActiveAlerts: Boolean(c) })
                    }
                  />
                  <span>Only active alerts</span>
                </label>
                <div className="pt-1 border-t border-border/70 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <Checkbox
                        data-testid="chart-settings-chime-enabled"
                        checked={draft.alerts.alertChimeEnabled}
                        onCheckedChange={(c) =>
                          updateSection('alerts', { alertChimeEnabled: Boolean(c) })
                        }
                      />
                      <span className="inline-flex items-center gap-1.5">
                        <Volume2 className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                        <span>Audio alert chime</span>
                      </span>
                    </label>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      data-testid="chart-settings-chime-test"
                      disabled={
                        !draft.alerts.alertChimeEnabled ||
                        draft.alerts.alertChimeSound === 'none' ||
                        draft.alerts.alertSoundVolume <= 0
                      }
                      onClick={() =>
                        void playAlertChime(
                          draft.alerts.alertChimeSound,
                          draft.alerts.alertSoundVolume
                        )
                      }
                      className="h-7 px-2.5 text-[11px] font-semibold gap-1"
                    >
                      <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                      <span>Test</span>
                    </Button>
                  </div>

                  <div className="grid grid-cols-[130px_1fr] items-center gap-3">
                    <span className={!draft.alerts.alertChimeEnabled ? 'text-muted-foreground' : ''}>
                      Chime tone
                    </span>
                    <NativeSelect
                      aria-label="Audio alert chime tone"
                      disabled={!draft.alerts.alertChimeEnabled}
                      value={draft.alerts.alertChimeSound}
                      onChange={(e) =>
                        updateSection('alerts', {
                          alertChimeSound: e.target.value as AlertChimeSoundId,
                        })
                      }
                      className="h-8 text-xs"
                    >
                      {ALERT_CHIME_SOUND_OPTIONS.map((opt) => (
                        <NativeSelectOption key={opt.id} value={opt.id}>
                          {opt.label}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </div>

                  <div className="grid grid-cols-[130px_1fr_36px] items-center gap-3">
                    <span className={!draft.alerts.alertChimeEnabled ? 'text-muted-foreground' : ''}>
                      Alert volume
                    </span>
                    <Slider
                      min={0}
                      max={100}
                      disabled={!draft.alerts.alertChimeEnabled}
                      value={[draft.alerts.alertSoundVolume]}
                      onValueChange={(val) => {
                        const v = Array.isArray(val) ? val[0] : val;
                        if (typeof v === 'number') updateSection('alerts', { alertSoundVolume: v });
                      }}
                    />
                    <span className="font-mono-tabular text-[11px] text-right text-muted-foreground">
                      {draft.alerts.alertSoundVolume}%
                    </span>
                  </div>

                  <div className="pl-6 space-y-2">
                    <label className="flex items-center gap-2.5 cursor-pointer text-[11.5px]">
                      <Checkbox
                        disabled={!draft.alerts.alertChimeEnabled}
                        checked={draft.alerts.alertChimeUserAlerts}
                        onCheckedChange={(c) =>
                          updateSection('alerts', { alertChimeUserAlerts: Boolean(c) })
                        }
                      />
                      <span className={!draft.alerts.alertChimeEnabled ? 'text-muted-foreground' : ''}>
                        Play chime on user-defined price &amp; indicator alerts
                      </span>
                    </label>
                    <label className="flex items-center gap-2.5 cursor-pointer text-[11.5px]">
                      <Checkbox
                        disabled={!draft.alerts.alertChimeEnabled}
                        checked={draft.alerts.alertChimeSmcAlerts}
                        onCheckedChange={(c) =>
                          updateSection('alerts', { alertChimeSmcAlerts: Boolean(c) })
                        }
                      />
                      <span className={!draft.alerts.alertChimeEnabled ? 'text-muted-foreground' : ''}>
                        Play chime on SMC Sentinel condition triggers
                      </span>
                    </label>
                  </div>
                </div>

                <label className="flex items-center gap-2.5 cursor-pointer pt-1 border-t border-border/70">
                  <Checkbox
                    checked={draft.alerts.autoHideToasts}
                    onCheckedChange={(c) => updateSection('alerts', { autoHideToasts: Boolean(c) })}
                  />
                  <span>Automatically hide alert toasts</span>
                </label>
              </div>
            )}

            {/* TAB 7: EVENTS */}
            {activeTab === 'events' && (
              <div className="space-y-3">
                <div className="text-[10px] font-semibold tracking-wider uppercase text-muted-foreground">
                  Sessions &amp; Events
                </div>
                <div className="flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <Checkbox
                      checked={draft.events.showSessionBreaks}
                      onCheckedChange={(c) =>
                        updateSection('events', { showSessionBreaks: Boolean(c) })
                      }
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
                    className="w-8 h-7 rounded border border-border bg-background p-0.5 cursor-pointer shrink-0"
                  />
                </div>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <Checkbox
                    checked={draft.events.showSessionClock}
                    onCheckedChange={(c) =>
                      updateSection('events', { showSessionClock: Boolean(c) })
                    }
                  />
                  <span>Trading Sessions progress pill &amp; UTC clock</span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <Checkbox
                    checked={draft.events.showSessionBoxes}
                    onCheckedChange={(c) =>
                      updateSection('events', { showSessionBoxes: Boolean(c) })
                    }
                  />
                  <span>Session boxes on chart (Asia / London / New York)</span>
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <DialogFooter className="mx-0 mb-0 px-5 py-3 border-t border-border flex-row items-center justify-between gap-2 shrink-0 bg-card/50 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDraft(cloneSettings(DEFAULT_CHART_SETTINGS))}
            className="text-xs gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset Defaults</span>
          </Button>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              className="text-xs font-medium px-4"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              data-testid="chart-settings-ok-btn"
              onClick={() => {
                onApply(draft);
                onClose();
              }}
              className="bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold px-5"
            >
              Ok
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
