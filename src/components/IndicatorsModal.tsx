import { useState } from 'react';
import { Bookmark, Check, Save, Star, Trash2, X, Zap } from 'lucide-react';
import {
  DEFAULT_RSI_CONFIG,
  type CandleStyleConfig,
  type IndicatorPreset,
  type IndicatorSettings,
  type RsiConfig,
  type RsiSource,
} from '../../shared/types';
import {
  buildQuickSavePresetName,
  doesPresetMatchIndicators,
  summarizeEnabledIndicators,
} from '../lib/indicatorPresets';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Slider } from '@/components/ui/slider';

interface IndicatorsModalProps {
  open: boolean;
  indicators: IndicatorSettings;
  candleStyle: CandleStyleConfig;
  presets: IndicatorPreset[];
  onChangeIndicators: (next: IndicatorSettings) => void;
  onChangeCandleStyle: (next: CandleStyleConfig) => void;
  onSavePreset: (name: string, setAsDefault?: boolean) => void;
  onApplyPreset: (preset: IndicatorPreset) => void;
  onSetDefaultPreset: (presetId: string) => void;
  onDeletePreset: (presetId: string) => void;
  onSaveCurrentSettings: () => void;
  onClose: () => void;
}

export function IndicatorsModal({
  open,
  indicators,
  candleStyle,
  presets,
  onChangeIndicators,
  onChangeCandleStyle,
  onSavePreset,
  onApplyPreset,
  onSetDefaultPreset,
  onDeletePreset,
  onSaveCurrentSettings,
  onClose,
}: IndicatorsModalProps) {
  const [presetName, setPresetName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const toggle = (key: Exclude<keyof IndicatorSettings, 'smc' | 'rsiConfig'>) => {
    onChangeIndicators({ ...indicators, [key]: !indicators[key] });
  };

  const rsiCfg: RsiConfig = {
    ...DEFAULT_RSI_CONFIG,
    ...(indicators.rsiConfig ?? {}),
  };

  const updateRsi = (patch: Partial<RsiConfig>) => {
    onChangeIndicators({
      ...indicators,
      rsiConfig: { ...rsiCfg, ...patch },
    });
  };

  const updateSmc = (patch: Partial<IndicatorSettings['smc']>) => {
    onChangeIndicators({ ...indicators, smc: { ...indicators.smc, ...patch } });
  };

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
    }, 2800);
  };

  const handleSaveNamedPreset = () => {
    const trimmed = presetName.trim() || `Preset ${presets.length + 1}`;
    onSavePreset(trimmed, false);
    setPresetName('');
    flashNotice(`Saved indicator preset "${trimmed}".`);
  };

  const handleQuickSavePreset = () => {
    const nextName = buildQuickSavePresetName(indicators, presets, presetName);
    onSavePreset(nextName, false);
    setPresetName('');
    flashNotice(`Quick-saved indicator preset "${nextName}".`);
  };

  const handleSaveDefault = () => {
    onSaveCurrentSettings();
    flashNotice('Current indicator settings saved as default.');
  };

  const activeLabels = summarizeEnabledIndicators(indicators);
  const quickSavePreviewName = buildQuickSavePresetName(indicators, presets, presetName);

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-labelledby="indicators-modal-title"
        className="sm:max-w-4xl bg-popover border border-border rounded-xl p-0 gap-0 overflow-hidden max-h-[88dvh] flex flex-col shadow-2xl"
      >
        <DialogHeader className="px-4 sm:px-5 py-3 border-b border-border flex-row flex-wrap items-center justify-between gap-2 space-y-0 bg-card/50">
          <DialogTitle id="indicators-modal-title" className="text-sm font-semibold tracking-wide text-foreground">
            Indicators, Smart Money Concepts &amp; Candle Style
          </DialogTitle>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="xs"
              data-testid="quick-save-indicator-preset-btn"
              onClick={handleQuickSavePreset}
              title={`Quick Save active indicators as "${quickSavePreviewName}"`}
              className="bg-primary/15 border border-chart-2/45 text-chart-1 hover:bg-primary/25 text-xs font-semibold gap-1.5"
            >
              <Zap className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Quick Save</span>
            </Button>
            <Button
              type="button"
              size="xs"
              data-testid="save-indicator-settings-btn"
              onClick={handleSaveDefault}
              className="bg-emerald-500/15 border border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 text-xs font-semibold gap-1.5"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save Settings</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close indicators modal"
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </Button>
          </div>
        </DialogHeader>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Presets Sidebar for One-Tap Application */}
          <aside
            aria-label="Saved indicator presets"
            data-testid="indicators-modal-presets-sidebar"
            className="w-full md:w-72 border-b md:border-b-0 md:border-r border-border bg-background/60 flex flex-col shrink-0 max-h-60 md:max-h-none"
          >
            <div className="p-3.5 border-b border-border space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Bookmark className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  <h3 className="text-xs font-semibold text-foreground">
                    Quick Save &amp; Presets
                  </h3>
                </div>
                <Badge variant="outline" className="text-[10px] font-mono-tabular">
                  {presets.length} saved
                </Badge>
              </div>

              <div className="flex items-center gap-1.5">
                <Input
                  type="text"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveNamedPreset();
                  }}
                  placeholder={`Name (auto: ${quickSavePreviewName})`}
                  aria-label="Indicator preset name"
                  className="flex-1 min-w-0 h-8 bg-card border-input text-xs text-foreground"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-testid="save-indicator-preset-btn"
                  onClick={handleSaveNamedPreset}
                  title="Save with custom name"
                  className="text-xs font-medium gap-1 shrink-0"
                >
                  <Save className="w-3.5 h-3.5 text-chart-2" aria-hidden="true" />
                  <span>Save</span>
                </Button>
              </div>

              <div className="text-[10.5px] text-muted-foreground truncate">
                Active:{' '}
                <span className="text-foreground font-medium">
                  {activeLabels.length > 0 ? activeLabels.join(', ') : 'Clean Chart'}
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y p-2.5 space-y-1.5">
              {presets.length === 0 ? (
                <div className="px-2.5 py-4 text-center text-[11px] text-muted-foreground">
                  Click <strong className="text-chart-1">Quick Save</strong> above to save your active indicator setup for one-tap switching.
                </div>
              ) : (
                presets.map((preset) => {
                  const matched = doesPresetMatchIndicators(preset, indicators);
                  const tags = summarizeEnabledIndicators(preset.indicators);
                  return (
                    <div
                      key={preset.id}
                      className={`px-2.5 py-2 rounded-lg border flex items-start justify-between gap-2 transition-colors ${
                        matched
                          ? 'bg-emerald-500/10 border-emerald-500/45'
                          : preset.isDefault
                            ? 'bg-card border-chart-2/40'
                            : 'bg-card border-border hover:border-input'
                      }`}
                    >
                      <button
                        type="button"
                        data-testid={`modal-apply-preset-${preset.id}`}
                        aria-label={`Apply indicator preset ${preset.name}`}
                        onClick={() => {
                          onApplyPreset(preset);
                          flashNotice(`Loaded indicator preset "${preset.name}".`);
                        }}
                        className="text-left min-w-0 flex-1 cursor-pointer group space-y-1"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-medium text-foreground group-hover:text-chart-1 truncate">
                            {preset.name}
                          </span>
                          {matched && (
                            <Badge className="bg-emerald-500/20 text-emerald-400 border-emerald-500/40 text-[9px] font-bold uppercase px-1.5 py-0 h-4 shrink-0">
                              Active
                            </Badge>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {tags.length === 0 ? (
                            <span className="text-[10px] text-muted-foreground">Clean Chart</span>
                          ) : (
                            tags.slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className="px-1.5 py-0.5 rounded bg-background border border-border text-[9.5px] font-mono-tabular text-muted-foreground"
                              >
                                {tag}
                              </span>
                            ))
                          )}
                          {tags.length > 3 && (
                            <span className="text-[9.5px] font-mono-tabular text-muted-foreground">
                              +{tags.length - 3}
                            </span>
                          )}
                        </div>
                      </button>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onSetDefaultPreset(preset.id);
                            flashNotice(`Set "${preset.name}" as default indicator preset.`);
                          }}
                          title={preset.isDefault ? 'Default preset' : 'Set as default preset'}
                          aria-label={`Set ${preset.name} as default`}
                          className={`p-1 rounded transition-colors cursor-pointer ${
                            preset.isDefault
                              ? 'text-chart-2'
                              : 'text-muted-foreground hover:text-chart-1'
                          }`}
                        >
                          <Star
                            className="w-3.5 h-3.5"
                            fill={preset.isDefault ? 'currentColor' : 'none'}
                            aria-hidden="true"
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onDeletePreset(preset.id);
                            flashNotice(`Deleted preset "${preset.name}".`);
                          }}
                          title="Delete preset"
                          aria-label={`Delete preset ${preset.name}`}
                          className="p-1 rounded text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>

          <div className="flex-1 min-w-0 p-4 sm:p-5 overflow-y-auto overscroll-contain touch-pan-y space-y-6">
            {notice && (
              <div
                role="status"
                className="flex items-center gap-1.5 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/40 rounded-md px-3 py-2"
              >
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{notice}</span>
              </div>
            )}

            {/* Standard Overlays & Multi-Pane Oscillators */}
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold text-muted-foreground">Built-In Technical Indicators</h3>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {(
                  [
                    { key: 'ema20', label: 'EMA 20', color: '#38bdf8' },
                    { key: 'ema50', label: 'EMA 50', color: '#a855f7' },
                    { key: 'ema200', label: 'EMA 200', color: '#ef4444' },
                    { key: 'sma50', label: 'SMA 50', color: '#cbd5e1' },
                    { key: 'vwap', label: 'Session VWAP', color: '#06b6d4' },
                    { key: 'bb', label: 'Bollinger (20, 2)', color: '#94a3b8' },
                    { key: 'volume', label: 'Volume Bars', color: '#22c55e' },
                    { key: 'volumeProfile', label: 'Volume Profile (VPVR)', color: '#9ca3af' },
                    { key: 'priceHeatmap', label: 'Price Heatmap', color: '#f97316' },
                    { key: 'tickLevel', label: 'Tick-Level Delta (Sub-Graph)', color: '#10b981' },
                    { key: 'rsi', label: `RSI 1 (${rsiCfg.rsi1Length}) & RSI 2 (${rsiCfg.rsi2Length})`, color: rsiCfg.rsi1Color },
                    { key: 'macd', label: 'MACD 12/26/9 (Pane)', color: '#38bdf8' },
                    { key: 'atr', label: 'ATR 14 (Pane)', color: '#00e0ff' },
                  ] as const
                ).map((item) => {
                  const enabled = Boolean(indicators[item.key]);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => toggle(item.key)}
                      aria-pressed={enabled}
                      className={`px-3 py-2 rounded-lg border text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                        enabled
                          ? 'bg-primary/20 border-chart-2 text-foreground font-medium'
                          : 'bg-background/70 border-border text-muted-foreground hover:text-foreground hover:border-input'
                      }`}
                    >
                      <span className="truncate">{item.label}</span>
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>

              {/* Dual RSI Panel Editor */}
              <div
                className={`rounded-lg border p-3 space-y-2.5 ${
                  indicators.rsi
                    ? 'bg-background/70 border-border'
                    : 'bg-background/40 border-border/60 opacity-65'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-foreground">
                      Dual RSI Panel Settings
                    </span>
                    <p className="text-[10.5px] text-muted-foreground">
                      RSI 1 (cyan) &amp; RSI 2 (green &gt; {rsiCfg.crossLevel}, red &lt; {rsiCfg.crossLevel}) ·{' '}
                      {rsiCfg.showLevelLines !== false
                        ? `Solid ${rsiCfg.upperLevel} / ${rsiCfg.lowerLevel}`
                        : '60/40 lines hidden'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateRsi({ ...DEFAULT_RSI_CONFIG })}
                    className="text-[11px] text-chart-1 hover:underline cursor-pointer shrink-0 font-medium"
                  >
                    Reset RSI
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                  <label className="flex flex-col gap-1 text-[11px] text-chart-1">
                    <span>RSI 1 Length</span>
                    <Input
                      type="number"
                      min={2}
                      max={200}
                      value={rsiCfg.rsi1Length}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsi({ rsi1Length: Math.max(2, Math.min(200, Math.round(val))) });
                        }
                      }}
                      className="h-7 bg-card border-input text-xs font-mono-tabular text-foreground px-2"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-emerald-400">
                    <span>RSI 2 Length</span>
                    <Input
                      type="number"
                      min={2}
                      max={200}
                      value={rsiCfg.rsi2Length}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsi({ rsi2Length: Math.max(2, Math.min(200, Math.round(val))) });
                        }
                      }}
                      className="h-7 bg-card border-input text-xs font-mono-tabular text-foreground px-2"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-emerald-400">
                    <span>Upper Solid</span>
                    <Input
                      type="number"
                      min={51}
                      max={99}
                      value={rsiCfg.upperLevel}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsi({ upperLevel: Math.max(51, Math.min(99, Math.round(val))) });
                        }
                      }}
                      className="h-7 bg-card border-input text-xs font-mono-tabular text-foreground px-2"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-rose-400">
                    <span>Lower Solid</span>
                    <Input
                      type="number"
                      min={1}
                      max={49}
                      value={rsiCfg.lowerLevel}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsi({ lowerLevel: Math.max(1, Math.min(49, Math.round(val))) });
                        }
                      }}
                      className="h-7 bg-card border-input text-xs font-mono-tabular text-foreground px-2"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                    <span>RSI 2 Cross</span>
                    <Input
                      type="number"
                      min={10}
                      max={90}
                      value={rsiCfg.crossLevel}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsi({ crossLevel: Math.max(10, Math.min(90, Math.round(val))) });
                        }
                      }}
                      className="h-7 bg-card border-input text-xs font-mono-tabular text-foreground px-2"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-muted-foreground">
                  <label className="inline-flex items-center gap-1.5">
                    <span>Source</span>
                    <NativeSelect
                      size="sm"
                      value={rsiCfg.source}
                      onChange={(e) => updateRsi({ source: e.target.value as RsiSource })}
                      className="text-xs text-foreground"
                    >
                      <NativeSelectOption value="close">Close</NativeSelectOption>
                      <NativeSelectOption value="open">Open</NativeSelectOption>
                      <NativeSelectOption value="high">High</NativeSelectOption>
                      <NativeSelectOption value="low">Low</NativeSelectOption>
                      <NativeSelectOption value="hl2">HL2</NativeSelectOption>
                      <NativeSelectOption value="hlc3">HLC3</NativeSelectOption>
                      <NativeSelectOption value="ohlc4">OHLC4</NativeSelectOption>
                    </NativeSelect>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-chart-1">
                    <span>RSI 1 Width</span>
                    <NativeSelect
                      size="sm"
                      value={rsiCfg.rsi1LineWidth ?? rsiCfg.lineWidth}
                      onChange={(e) => updateRsi({ rsi1LineWidth: Number(e.target.value) })}
                      className="text-xs font-mono-tabular text-foreground"
                    >
                      {[1, 1.5, 2, 2.5, 3, 4, 5, 6].map((w) => (
                        <NativeSelectOption key={w} value={w}>{w}px</NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-emerald-400">
                    <span>RSI 2 Width</span>
                    <NativeSelect
                      size="sm"
                      value={rsiCfg.rsi2LineWidth ?? rsiCfg.lineWidth}
                      onChange={(e) => updateRsi({ rsi2LineWidth: Number(e.target.value) })}
                      className="text-xs font-mono-tabular text-foreground"
                    >
                      {[1, 1.5, 2, 2.5, 3, 4, 5, 6].map((w) => (
                        <NativeSelectOption key={w} value={w}>{w}px</NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <span>RSI 1</span>
                    <input
                      type="color"
                      value={rsiCfg.rsi1Color}
                      onChange={(e) => updateRsi({ rsi1Color: e.target.value })}
                      className="w-5 h-5 bg-transparent border border-border rounded cursor-pointer"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <span>RSI 2 &gt; {rsiCfg.crossLevel}</span>
                    <input
                      type="color"
                      value={rsiCfg.rsi2AboveColor}
                      onChange={(e) => updateRsi({ rsi2AboveColor: e.target.value })}
                      className="w-5 h-5 bg-transparent border border-border rounded cursor-pointer"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <span>RSI 2 &lt; {rsiCfg.crossLevel}</span>
                    <input
                      type="color"
                      value={rsiCfg.rsi2BelowColor}
                      onChange={(e) => updateRsi({ rsi2BelowColor: e.target.value })}
                      className="w-5 h-5 bg-transparent border border-border rounded cursor-pointer"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-border text-xs text-foreground">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <Checkbox
                      checked={rsiCfg.showLevelLines !== false}
                      onCheckedChange={(c) => updateRsi({ showLevelLines: Boolean(c) })}
                    />
                    <span>60/40 Level Lines</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <Checkbox
                      checked={rsiCfg.showDivergence !== false}
                      onCheckedChange={(c) => updateRsi({ showDivergence: Boolean(c) })}
                    />
                    <span>RSI 1 Divergence</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <Checkbox
                      checked={rsiCfg.showCrossSignals !== false}
                      onCheckedChange={(c) => updateRsi({ showCrossSignals: Boolean(c) })}
                    />
                    <span>60/40 Cross Arrows</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span>Div Sens</span>
                    <Input
                      type="number"
                      min={0}
                      max={15}
                      step={0.5}
                      value={rsiCfg.divSensitivity ?? 0}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateRsi({ divSensitivity: Math.max(0, Math.min(15, Number(val.toFixed(1)))) });
                        }
                      }}
                      className="w-16 h-7 bg-card border-input text-xs font-mono-tabular text-foreground px-1.5"
                    />
                  </label>
                </div>
              </div>
            </section>

            {/* Smart Money Concepts (SMC) Overlay */}
            <section className="space-y-3 border-t border-border pt-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                    Smart Money Concepts (SMC) Overlay
                  </h3>
                  <p className="text-[11px] text-muted-foreground">
                    Swing/Internal BOS &amp; CHoCH, 1st BOS, Order Blocks, FVG, CISD, OTE 61.8–79%, 3-Drive, Liquidity Sweeps &amp; Period Levels
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer shrink-0">
                  <Checkbox
                    checked={indicators.smc.enabled}
                    onCheckedChange={(c) => updateSmc({ enabled: Boolean(c) })}
                  />
                  <span>Enable SMC</span>
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {(
                  [
                    { key: 'showSwingStructure', label: 'Swing BOS / CHoCH', defaultVal: true },
                    { key: 'showInternalStructure', label: 'Internal Structure', defaultVal: true },
                    { key: 'showOrderBlocks', label: 'Order Blocks', defaultVal: true },
                    { key: 'showObInvalidation', label: 'OB Invalidation', defaultVal: true },
                    { key: 'showFvg', label: 'Fair Value Gaps (FVG)', defaultVal: true },
                    { key: 'showEqualHL', label: 'Equal Highs / Lows', defaultVal: true },
                    { key: 'showPeriodLevels', label: 'PDH/PDL · PWH/PWL · PMH/PML', defaultVal: true },
                    { key: 'showCisd', label: 'CISD Triggers', defaultVal: false },
                    { key: 'showOteZone', label: 'OTE Zone (61.8–79%)', defaultVal: false },
                    { key: 'showThreeDrive', label: '3-Drive + RSI', defaultVal: false },
                    { key: 'showSwingLabels', label: 'HH / HL / LH / LL', defaultVal: true },
                    { key: 'showStrongWeak', label: 'Strong / Weak H & L', defaultVal: true },
                    { key: 'showLiquiditySweeps', label: 'Liquidity Sweeps (LS)', defaultVal: true },
                    { key: 'showMtfTable', label: 'MTF Trend Table', defaultVal: true },
                  ] as const
                ).map((item) => {
                  const rawVal = indicators.smc[item.key];
                  const checked = rawVal === undefined ? item.defaultVal : Boolean(rawVal);
                  return (
                    <label
                      key={item.key}
                      className={`px-3 py-2 rounded-lg border text-xs flex items-center gap-2 cursor-pointer ${
                        indicators.smc.enabled
                          ? 'bg-background/70 border-border text-foreground'
                          : 'bg-background/40 border-border/60 text-muted-foreground opacity-60'
                      }`}
                    >
                      <Checkbox
                        disabled={!indicators.smc.enabled}
                        checked={checked}
                        onCheckedChange={(c) => updateSmc({ [item.key]: Boolean(c) })}
                      />
                      <span className="truncate">{item.label}</span>
                    </label>
                  );
                })}
              </div>

              {/* Engine Parameters */}
              <div
                className={`rounded-lg border p-3 space-y-2.5 ${
                  indicators.smc.enabled
                    ? 'bg-background/70 border-border'
                    : 'bg-background/40 border-border/60 opacity-60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    SMC Engine Parameters
                  </span>
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-foreground cursor-pointer">
                    <Checkbox
                      disabled={!indicators.smc.enabled}
                      checked={indicators.smc.fvgAutoThreshold !== false}
                      onCheckedChange={(c) => updateSmc({ fvgAutoThreshold: Boolean(c) })}
                    />
                    <span>FVG Auto Threshold</span>
                  </label>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                  <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                    <span>Swing Len</span>
                    <Input
                      type="number"
                      min={5}
                      max={200}
                      disabled={!indicators.smc.enabled}
                      value={indicators.smc.swingLength ?? 50}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateSmc({ swingLength: Math.max(5, Math.min(200, Math.round(val))) });
                        }
                      }}
                      className="h-7 bg-card border-input text-xs font-mono-tabular text-foreground px-2"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                    <span>Internal Len</span>
                    <Input
                      type="number"
                      min={2}
                      max={50}
                      disabled={!indicators.smc.enabled}
                      value={indicators.smc.internalLength ?? 5}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateSmc({ internalLength: Math.max(2, Math.min(50, Math.round(val))) });
                        }
                      }}
                      className="h-7 bg-card border-input text-xs font-mono-tabular text-foreground px-2"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                    <span>OB Count</span>
                    <Input
                      type="number"
                      min={1}
                      max={20}
                      disabled={!indicators.smc.enabled}
                      value={indicators.smc.internalObCount ?? 5}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (Number.isFinite(val)) {
                          updateSmc({ internalObCount: Math.max(1, Math.min(20, Math.round(val))) });
                        }
                      }}
                      className="h-7 bg-card border-input text-xs font-mono-tabular text-foreground px-2"
                    />
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                    <span>OB Filter</span>
                    <NativeSelect
                      size="sm"
                      disabled={!indicators.smc.enabled}
                      value={indicators.smc.obFilter ?? 'atr'}
                      onChange={(e) =>
                        updateSmc({ obFilter: e.target.value === 'cmr' ? 'cmr' : 'atr' })
                      }
                      className="w-full text-xs text-foreground"
                    >
                      <NativeSelectOption value="atr">ATR (200)</NativeSelectOption>
                      <NativeSelectOption value="cmr">CMR</NativeSelectOption>
                    </NativeSelect>
                  </label>

                  <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                    <span>OB Tap</span>
                    <NativeSelect
                      size="sm"
                      disabled={!indicators.smc.enabled}
                      value={indicators.smc.obTapMode ?? 'hold'}
                      onChange={(e) =>
                        updateSmc({ obTapMode: e.target.value === 'touch' ? 'touch' : 'hold' })
                      }
                      className="w-full text-xs text-foreground"
                    >
                      <NativeSelectOption value="hold">Hold</NativeSelectOption>
                      <NativeSelectOption value="touch">Touch</NativeSelectOption>
                    </NativeSelect>
                  </label>
                </div>
              </div>

              {/* Box Opacity Settings */}
              <div
                className={`rounded-lg border p-3 space-y-2.5 ${
                  indicators.smc.enabled
                    ? 'bg-background/70 border-border'
                    : 'bg-background/40 border-border/60 opacity-60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Box Opacity (OB · FVG · OTE)
                  </span>
                  <button
                    type="button"
                    disabled={!indicators.smc.enabled}
                    onClick={() =>
                      updateSmc({ obBoxOpacity: 50, fvgBoxOpacity: 50, oteBoxOpacity: 50 })
                    }
                    className="text-[10px] font-mono-tabular text-chart-1 hover:underline disabled:opacity-40 cursor-pointer"
                  >
                    Reset 50%
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  {(
                    [
                      { key: 'obBoxOpacity', label: 'OB Box' },
                      { key: 'fvgBoxOpacity', label: 'FVG Box' },
                      { key: 'oteBoxOpacity', label: 'OTE Box' },
                    ] as const
                  ).map((item) => {
                    const pct =
                      typeof indicators.smc[item.key] === 'number'
                        ? Math.max(0, Math.min(100, Math.round(indicators.smc[item.key]!)))
                        : 50;
                    return (
                      <div key={item.key} className="flex flex-col gap-1.5 text-[11px] text-muted-foreground">
                        <div className="flex items-center justify-between">
                          <span>{item.label}</span>
                          <span className="font-mono-tabular text-foreground font-semibold">
                            {pct}%
                          </span>
                        </div>
                        <Slider
                          min={0}
                          max={100}
                          step={5}
                          disabled={!indicators.smc.enabled}
                          value={[pct]}
                          onValueChange={(val) => {
                            const nextVal = Array.isArray(val) ? val[0] : val;
                            if (typeof nextVal === 'number') {
                              updateSmc({ [item.key]: nextVal });
                            }
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs text-muted-foreground">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <span>Bull SMC</span>
                  <input
                    type="color"
                    value={indicators.smc.bullColor}
                    onChange={(e) => updateSmc({ bullColor: e.target.value })}
                    className="w-6 h-6 bg-transparent border border-border rounded cursor-pointer"
                  />
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <span>Bear SMC</span>
                  <input
                    type="color"
                    value={indicators.smc.bearColor}
                    onChange={(e) => updateSmc({ bearColor: e.target.value })}
                    className="w-6 h-6 bg-transparent border border-border rounded cursor-pointer"
                  />
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <span>FVG Inside</span>
                  <input
                    type="color"
                    value={indicators.smc.fvgFillColor ?? '#2962ff'}
                    onChange={(e) => updateSmc({ fvgFillColor: e.target.value })}
                    className="w-6 h-6 bg-transparent border border-border rounded cursor-pointer"
                  />
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <span>Bull FVG Outline</span>
                  <input
                    type="color"
                    value={indicators.smc.fvgBullOutlineColor ?? '#10b981'}
                    onChange={(e) => updateSmc({ fvgBullOutlineColor: e.target.value })}
                    className="w-6 h-6 bg-transparent border border-border rounded cursor-pointer"
                  />
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <span>Bear FVG Outline</span>
                  <input
                    type="color"
                    value={indicators.smc.fvgBearOutlineColor ?? '#f43f5e'}
                    onChange={(e) => updateSmc({ fvgBearOutlineColor: e.target.value })}
                    className="w-6 h-6 bg-transparent border border-border rounded cursor-pointer"
                  />
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <span>Period Levels</span>
                  <input
                    type="color"
                    value={indicators.smc.levelColor}
                    onChange={(e) => updateSmc({ levelColor: e.target.value })}
                    className="w-6 h-6 bg-transparent border border-border rounded cursor-pointer"
                  />
                </label>
              </div>
            </section>

            {/* Customizable Candle Colors */}
            <section className="space-y-2.5 border-t border-border pt-4">
              <h3 className="text-xs font-semibold text-muted-foreground">Candle Colors</h3>
              <div className="flex flex-wrap items-center gap-5 text-xs text-foreground">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <span>Bullish Candle</span>
                  <input
                    type="color"
                    value={candleStyle.upColor}
                    onChange={(e) =>
                      onChangeCandleStyle({ ...candleStyle, upColor: e.target.value })
                    }
                    className="w-6 h-6 bg-transparent border border-border rounded cursor-pointer"
                  />
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <span>Bearish Candle</span>
                  <input
                    type="color"
                    value={candleStyle.downColor}
                    onChange={(e) =>
                      onChangeCandleStyle({ ...candleStyle, downColor: e.target.value })
                    }
                    className="w-6 h-6 bg-transparent border border-border rounded cursor-pointer"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => onChangeCandleStyle({ upColor: '#ffffff', downColor: '#5a96ff' })}
                  className="text-xs text-chart-1 hover:underline cursor-pointer"
                >
                  Reset Default Colors
                </button>
              </div>
            </section>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
