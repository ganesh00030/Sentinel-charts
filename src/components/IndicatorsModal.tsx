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

  if (!open) return null;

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
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="indicators-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl bg-[#11161f] border border-[#242e40] rounded-lg overflow-hidden max-h-[88vh] flex flex-col"
      >
        <div className="px-4 sm:px-5 py-3 border-b border-[#1f2736] flex flex-wrap items-center justify-between gap-2">
          <h2 id="indicators-modal-title" className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#e6edf3]">
            Indicators, Smart Money Concepts & Candle Style
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="quick-save-indicator-preset-btn"
              onClick={handleQuickSavePreset}
              title={`Quick Save active indicators as "${quickSavePreviewName}"`}
              className="px-2.5 py-1.5 rounded bg-[#00e0ff]/15 border border-[#00e0ff]/45 text-[#00e0ff] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#00e0ff]/25 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Quick Save</span>
            </button>
            <button
              type="button"
              data-testid="save-indicator-settings-btn"
              onClick={handleSaveDefault}
              className="px-2.5 py-1.5 rounded bg-[#10b981] text-[#07090e] text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#0ea572] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save Settings</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close indicators modal"
              className="text-[#8b96a8] hover:text-[#e6edf3] p-1 cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Presets Sidebar for One-Tap Application */}
          <aside
            aria-label="Saved indicator presets"
            data-testid="indicators-modal-presets-sidebar"
            className="w-full md:w-72 border-b md:border-b-0 md:border-r border-[#1f2736] bg-[#0b0e14] flex flex-col shrink-0 max-h-60 md:max-h-none"
          >
            <div className="p-3.5 border-b border-[#1f2736] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Bookmark className="w-3.5 h-3.5 text-[#10b981]" aria-hidden="true" />
                  <h3 className="text-xs font-semibold text-[#e6edf3]">
                    Quick Save & Presets
                  </h3>
                </div>
                <span className="text-[11px] font-mono-tabular text-[#64748b]">
                  {presets.length} saved
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveNamedPreset();
                  }}
                  placeholder={`Name (auto: ${quickSavePreviewName})`}
                  aria-label="Indicator preset name"
                  className="flex-1 min-w-0 bg-[#11161f] border border-[#242e40] rounded px-2.5 py-1.5 text-xs text-[#e6edf3] placeholder:text-[#647084] focus:outline-none focus:border-[#10b981]"
                />
                <button
                  type="button"
                  data-testid="save-indicator-preset-btn"
                  onClick={handleSaveNamedPreset}
                  title="Save with custom name"
                  className="px-2.5 py-1.5 rounded bg-[#172235] border border-[#3b82f6]/60 text-[#e6edf3] hover:bg-[#1e2d45] text-xs font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5 text-[#38bdf8]" aria-hidden="true" />
                  <span>Save</span>
                </button>
              </div>

              <div className="text-[10.5px] text-[#8b96a8] truncate">
                Active:{' '}
                <span className="text-[#cbd5e1] font-medium">
                  {activeLabels.length > 0 ? activeLabels.join(', ') : 'Clean Chart'}
                </span>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-1.5">
              {presets.length === 0 ? (
                <div className="px-2.5 py-4 text-center text-[11px] text-[#64748b]">
                  Click <strong className="text-[#00e0ff]">Quick Save</strong> above to save your active indicator setup for one-tap switching.
                </div>
              ) : (
                presets.map((preset) => {
                  const matched = doesPresetMatchIndicators(preset, indicators);
                  const tags = summarizeEnabledIndicators(preset.indicators);
                  return (
                    <div
                      key={preset.id}
                      className={`px-2.5 py-2 rounded border flex items-start justify-between gap-2 transition-colors ${
                        matched
                          ? 'bg-[#10b981]/10 border-[#10b981]/50'
                          : preset.isDefault
                            ? 'bg-[#11161f] border-[#00e0ff]/35'
                            : 'bg-[#11161f] border-[#1f2736] hover:border-[#334155]'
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
                          <span className="text-xs font-medium text-[#e6edf3] group-hover:text-[#00e0ff] truncate">
                            {preset.name}
                          </span>
                          {matched && (
                            <span className="px-1 py-0.5 rounded bg-[#10b981]/20 text-[#10b981] text-[9px] font-bold uppercase shrink-0">
                              Active
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1">
                          {tags.length === 0 ? (
                            <span className="text-[10px] text-[#64748b]">Clean Chart</span>
                          ) : (
                            tags.slice(0, 3).map((tag) => (
                              <span
                                key={tag}
                                className="px-1 py-0.5 rounded bg-[#0b0e14] border border-[#1f2736] text-[9.5px] font-mono-tabular text-[#8b96a8]"
                              >
                                {tag}
                              </span>
                            ))
                          )}
                          {tags.length > 3 && (
                            <span className="text-[9.5px] font-mono-tabular text-[#64748b]">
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
                              ? 'text-[#00e0ff]'
                              : 'text-[#64748b] hover:text-[#00e0ff]'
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
                          className="p-1 rounded text-[#64748b] hover:text-[#f43f5e] transition-colors cursor-pointer"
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

          <div className="flex-1 min-w-0 p-4 sm:p-5 overflow-y-auto space-y-6">
            {notice && (
              <div
                role="status"
                className="flex items-center gap-1.5 text-xs text-[#10b981] bg-[#10b981]/10 border border-[#10b981]/40 rounded-md px-3 py-2"
              >
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{notice}</span>
              </div>
            )}

            {/* Standard Overlays & Multi-Pane Oscillators */}
            <section className="space-y-2.5">
              <h3 className="text-xs font-semibold text-[#8b96a8]">Built-In Technical Indicators</h3>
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
                    className={`px-3 py-2 rounded border text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      enabled
                        ? 'bg-[#172235] border-[#3b82f6] text-[#e6edf3] font-medium'
                        : 'bg-[#0b0e14] border-[#1f2736] text-[#8b96a8] hover:text-[#e6edf3]'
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

            {/* Dual RSI Panel Editor (RSI 1 = 14 Cyan, RSI 2 = 88 Green/Red across 50, Solid 60/40) */}
            <div
              className={`rounded-md border p-3 space-y-2.5 ${
                indicators.rsi
                  ? 'bg-[#0b0e14] border-[#1f2736]'
                  : 'bg-[#0b0e14]/50 border-[#18202e] opacity-65'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="font-sentinel text-[11px] font-bold uppercase tracking-wider text-[#e6edf3]">
                    Dual RSI Panel Settings
                  </span>
                  <p className="text-[10.5px] text-[#8b96a8]">
                    RSI 1 (cyan) &amp; RSI 2 (green &gt; {rsiCfg.crossLevel}, red &lt; {rsiCfg.crossLevel}) ·{' '}
                    {rsiCfg.showLevelLines !== false
                      ? `Solid ${rsiCfg.upperLevel} / ${rsiCfg.lowerLevel}`
                      : '60/40 lines hidden'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => updateRsi({ ...DEFAULT_RSI_CONFIG })}
                  className="text-[11px] text-[#00e0ff] hover:underline cursor-pointer shrink-0"
                >
                  Reset RSI
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                <label className="flex flex-col gap-1 text-[11px] text-[#00e0ff]">
                  <span>RSI 1 Length</span>
                  <input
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
                    className="w-full bg-[#11161f] border border-[#242e40] rounded px-2 py-1 text-xs font-mono-tabular text-[#e6edf3] focus:outline-none focus:border-[#00e0ff]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[#10b981]">
                  <span>RSI 2 Length</span>
                  <input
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
                    className="w-full bg-[#11161f] border border-[#242e40] rounded px-2 py-1 text-xs font-mono-tabular text-[#e6edf3] focus:outline-none focus:border-[#10b981]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[#10b981]">
                  <span>Upper Solid</span>
                  <input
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
                    className="w-full bg-[#11161f] border border-[#242e40] rounded px-2 py-1 text-xs font-mono-tabular text-[#e6edf3]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[#f43f5e]">
                  <span>Lower Solid</span>
                  <input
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
                    className="w-full bg-[#11161f] border border-[#242e40] rounded px-2 py-1 text-xs font-mono-tabular text-[#e6edf3]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[#8b96a8]">
                  <span>RSI 2 Cross</span>
                  <input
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
                    className="w-full bg-[#11161f] border border-[#242e40] rounded px-2 py-1 text-xs font-mono-tabular text-[#e6edf3]"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs text-[#8b96a8]">
                <label className="inline-flex items-center gap-1.5">
                  <span>Source</span>
                  <select
                    value={rsiCfg.source}
                    onChange={(e) => updateRsi({ source: e.target.value as RsiSource })}
                    className="bg-[#11161f] border border-[#242e40] rounded px-2 py-0.5 text-xs text-[#e6edf3]"
                  >
                    <option value="close">Close</option>
                    <option value="open">Open</option>
                    <option value="high">High</option>
                    <option value="low">Low</option>
                    <option value="hl2">HL2</option>
                    <option value="hlc3">HLC3</option>
                    <option value="ohlc4">OHLC4</option>
                  </select>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[#00e0ff]">
                  <span>RSI 1 Width</span>
                  <select
                    value={rsiCfg.rsi1LineWidth ?? rsiCfg.lineWidth}
                    onChange={(e) => updateRsi({ rsi1LineWidth: Number(e.target.value) })}
                    className="bg-[#11161f] border border-[#242e40] rounded px-1.5 py-0.5 text-xs font-mono-tabular text-[#e6edf3]"
                  >
                    <option value={1}>1px</option>
                    <option value={1.5}>1.5px</option>
                    <option value={2}>2px</option>
                    <option value={2.5}>2.5px</option>
                    <option value={3}>3px</option>
                    <option value={4}>4px</option>
                    <option value={5}>5px</option>
                    <option value={6}>6px</option>
                  </select>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[#10b981]">
                  <span>RSI 2 Width</span>
                  <select
                    value={rsiCfg.rsi2LineWidth ?? rsiCfg.lineWidth}
                    onChange={(e) => updateRsi({ rsi2LineWidth: Number(e.target.value) })}
                    className="bg-[#11161f] border border-[#242e40] rounded px-1.5 py-0.5 text-xs font-mono-tabular text-[#e6edf3]"
                  >
                    <option value={1}>1px</option>
                    <option value={1.5}>1.5px</option>
                    <option value={2}>2px</option>
                    <option value={2.5}>2.5px</option>
                    <option value={3}>3px</option>
                    <option value={4}>4px</option>
                    <option value={5}>5px</option>
                    <option value={6}>6px</option>
                  </select>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <span>RSI 1</span>
                  <input
                    type="color"
                    value={rsiCfg.rsi1Color}
                    onChange={(e) => updateRsi({ rsi1Color: e.target.value })}
                    className="w-5 h-5 bg-transparent border border-[#242e40] rounded cursor-pointer"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <span>RSI 2 &gt; {rsiCfg.crossLevel}</span>
                  <input
                    type="color"
                    value={rsiCfg.rsi2AboveColor}
                    onChange={(e) => updateRsi({ rsi2AboveColor: e.target.value })}
                    className="w-5 h-5 bg-transparent border border-[#242e40] rounded cursor-pointer"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <span>RSI 2 &lt; {rsiCfg.crossLevel}</span>
                  <input
                    type="color"
                    value={rsiCfg.rsi2BelowColor}
                    onChange={(e) => updateRsi({ rsi2BelowColor: e.target.value })}
                    className="w-5 h-5 bg-transparent border border-[#242e40] rounded cursor-pointer"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1 border-t border-[#18202e] text-xs text-[#c9d1d9]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rsiCfg.showLevelLines !== false}
                    onChange={(e) => updateRsi({ showLevelLines: e.target.checked })}
                    className="accent-[#10b981] cursor-pointer"
                  />
                  <span>60/40 Level Lines</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rsiCfg.showDivergence !== false}
                    onChange={(e) => updateRsi({ showDivergence: e.target.checked })}
                    className="accent-[#00e0ff] cursor-pointer"
                  />
                  <span>RSI 1 Divergence</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rsiCfg.showCrossSignals !== false}
                    onChange={(e) => updateRsi({ showCrossSignals: e.target.checked })}
                    className="accent-[#10b981] cursor-pointer"
                  />
                  <span>60/40 Cross Arrows</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#8b96a8]">
                  <span>Div Sens</span>
                  <input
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
                    className="w-16 bg-[#11161f] border border-[#242e40] rounded px-1.5 py-0.5 text-xs font-mono-tabular text-[#e6edf3]"
                  />
                </label>
              </div>
            </div>
          </section>

          {/* Smart Money Concepts (SMC) Overlay (powered by smc.py) */}
          <section className="space-y-3 border-t border-[#1f2736] pt-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-sentinel text-xs font-bold tracking-wider uppercase text-[#e6edf3]">
                  Smart Money Concepts (SMC) Overlay
                </h3>
                <p className="text-[11px] text-[#8b96a8]">
                  Swing/Internal BOS &amp; CHoCH, 1st BOS, Order Blocks, FVG, CISD, OTE 61.8–79%, 3-Drive, Liquidity Sweeps &amp; Period Levels
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-[#e6edf3] cursor-pointer">
                <input
                  type="checkbox"
                  checked={indicators.smc.enabled}
                  onChange={(e) => updateSmc({ enabled: e.target.checked })}
                  className="accent-[#3b82f6] cursor-pointer"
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
                    className={`px-3 py-2 rounded border text-xs flex items-center gap-2 cursor-pointer ${
                      indicators.smc.enabled
                        ? 'bg-[#0b0e14] border-[#1f2736] text-[#c9d1d9]'
                        : 'bg-[#0b0e14]/50 border-[#18202e] text-[#647084]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={!indicators.smc.enabled}
                      checked={checked}
                      onChange={(e) => updateSmc({ [item.key]: e.target.checked })}
                      className="accent-[#3b82f6] cursor-pointer"
                    />
                    <span className="truncate">{item.label}</span>
                  </label>
                );
              })}
            </div>

            {/* smc.py Engine Parameters */}
            <div
              className={`rounded-md border p-3 space-y-2.5 ${
                indicators.smc.enabled
                  ? 'bg-[#0b0e14] border-[#1f2736]'
                  : 'bg-[#0b0e14]/50 border-[#18202e] opacity-60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8b96a8]">
                  SMC Engine Parameters
                </span>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#c9d1d9] cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!indicators.smc.enabled}
                    checked={indicators.smc.fvgAutoThreshold !== false}
                    onChange={(e) => updateSmc({ fvgAutoThreshold: e.target.checked })}
                    className="accent-[#3b82f6] cursor-pointer"
                  />
                  <span>FVG Auto Threshold</span>
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
                <label className="flex flex-col gap-1 text-[11px] text-[#8b96a8]">
                  <span>Swing Len</span>
                  <input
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
                    className="w-full bg-[#11161f] border border-[#242e40] rounded px-2 py-1 text-xs font-mono-tabular text-[#e6edf3] focus:outline-none focus:border-[#3b82f6]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[#8b96a8]">
                  <span>Internal Len</span>
                  <input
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
                    className="w-full bg-[#11161f] border border-[#242e40] rounded px-2 py-1 text-xs font-mono-tabular text-[#e6edf3] focus:outline-none focus:border-[#3b82f6]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[#8b96a8]">
                  <span>OB Count</span>
                  <input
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
                    className="w-full bg-[#11161f] border border-[#242e40] rounded px-2 py-1 text-xs font-mono-tabular text-[#e6edf3] focus:outline-none focus:border-[#3b82f6]"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[#8b96a8]">
                  <span>OB Filter</span>
                  <select
                    disabled={!indicators.smc.enabled}
                    value={indicators.smc.obFilter ?? 'atr'}
                    onChange={(e) =>
                      updateSmc({ obFilter: e.target.value === 'cmr' ? 'cmr' : 'atr' })
                    }
                    className="w-full bg-[#11161f] border border-[#242e40] rounded px-2 py-1 text-xs text-[#e6edf3] focus:outline-none focus:border-[#3b82f6]"
                  >
                    <option value="atr">ATR (200)</option>
                    <option value="cmr">CMR</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1 text-[11px] text-[#8b96a8]">
                  <span>OB Tap</span>
                  <select
                    disabled={!indicators.smc.enabled}
                    value={indicators.smc.obTapMode ?? 'hold'}
                    onChange={(e) =>
                      updateSmc({ obTapMode: e.target.value === 'touch' ? 'touch' : 'hold' })
                    }
                    className="w-full bg-[#11161f] border border-[#242e40] rounded px-2 py-1 text-xs text-[#e6edf3] focus:outline-none focus:border-[#3b82f6]"
                  >
                    <option value="hold">Hold</option>
                    <option value="touch">Touch</option>
                  </select>
                </label>
              </div>
            </div>

            {/* Box Opacity Settings for OB, FVG, and OTE */}
            <div
              className={`rounded-md border p-3 space-y-2.5 ${
                indicators.smc.enabled
                  ? 'bg-[#0b0e14] border-[#1f2736]'
                  : 'bg-[#0b0e14]/50 border-[#18202e] opacity-60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8b96a8]">
                  Box Opacity (OB · FVG · OTE)
                </span>
                <button
                  type="button"
                  disabled={!indicators.smc.enabled}
                  onClick={() =>
                    updateSmc({ obBoxOpacity: 50, fvgBoxOpacity: 50, oteBoxOpacity: 50 })
                  }
                  className="text-[10px] font-mono-tabular text-[#00e0ff] hover:text-[#38bdf8] disabled:opacity-40 cursor-pointer"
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
                    <label
                      key={item.key}
                      className="flex flex-col gap-1 text-[11px] text-[#8b96a8]"
                    >
                      <div className="flex items-center justify-between">
                        <span>{item.label}</span>
                        <span className="font-mono-tabular text-[#e6edf3] font-semibold">
                          {pct}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        disabled={!indicators.smc.enabled}
                        value={pct}
                        onChange={(e) =>
                          updateSmc({ [item.key]: Number(e.target.value) })
                        }
                        className="w-full accent-[#00e0ff] cursor-pointer"
                      />
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pt-1 text-xs text-[#8b96a8]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <span>Bull SMC</span>
                <input
                  type="color"
                  value={indicators.smc.bullColor}
                  onChange={(e) => updateSmc({ bullColor: e.target.value })}
                  className="w-6 h-6 bg-transparent border border-[#242e40] rounded cursor-pointer"
                />
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <span>Bear SMC</span>
                <input
                  type="color"
                  value={indicators.smc.bearColor}
                  onChange={(e) => updateSmc({ bearColor: e.target.value })}
                  className="w-6 h-6 bg-transparent border border-[#242e40] rounded cursor-pointer"
                />
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <span>FVG Inside</span>
                <input
                  type="color"
                  value={indicators.smc.fvgFillColor ?? '#2962ff'}
                  onChange={(e) => updateSmc({ fvgFillColor: e.target.value })}
                  className="w-6 h-6 bg-transparent border border-[#242e40] rounded cursor-pointer"
                />
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <span>Bull FVG Outline</span>
                <input
                  type="color"
                  value={indicators.smc.fvgBullOutlineColor ?? '#10b981'}
                  onChange={(e) => updateSmc({ fvgBullOutlineColor: e.target.value })}
                  className="w-6 h-6 bg-transparent border border-[#242e40] rounded cursor-pointer"
                />
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <span>Bear FVG Outline</span>
                <input
                  type="color"
                  value={indicators.smc.fvgBearOutlineColor ?? '#f43f5e'}
                  onChange={(e) => updateSmc({ fvgBearOutlineColor: e.target.value })}
                  className="w-6 h-6 bg-transparent border border-[#242e40] rounded cursor-pointer"
                />
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <span>Period Levels</span>
                <input
                  type="color"
                  value={indicators.smc.levelColor}
                  onChange={(e) => updateSmc({ levelColor: e.target.value })}
                  className="w-6 h-6 bg-transparent border border-[#242e40] rounded cursor-pointer"
                />
              </label>
            </div>
          </section>

          {/* Customizable Candle Colors */}
          <section className="space-y-2.5 border-t border-[#1f2736] pt-4">
            <h3 className="text-xs font-semibold text-[#8b96a8]">Candle Colors</h3>
            <div className="flex flex-wrap items-center gap-5 text-xs text-[#c9d1d9]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <span>Bullish Candle</span>
                <input
                  type="color"
                  value={candleStyle.upColor}
                  onChange={(e) =>
                    onChangeCandleStyle({ ...candleStyle, upColor: e.target.value })
                  }
                  className="w-6 h-6 bg-transparent border border-[#242e40] rounded cursor-pointer"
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
                  className="w-6 h-6 bg-transparent border border-[#242e40] rounded cursor-pointer"
                />
              </label>
              <button
                type="button"
                onClick={() => onChangeCandleStyle({ upColor: '#ffffff', downColor: '#5a96ff' })}
                className="text-xs text-[#3b82f6] hover:underline cursor-pointer"
              >
                Reset Default Colors
              </button>
            </div>
          </section>
          </div>
        </div>
      </div>
    </div>
  );
}
