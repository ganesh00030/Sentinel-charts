import { useState } from 'react';
import { Bookmark, Check, SlidersHorizontal, Star, Trash2, Zap } from 'lucide-react';
import type { IndicatorPreset, IndicatorSettings } from '../../shared/types';
import {
  buildQuickSavePresetName,
  doesPresetMatchIndicators,
  summarizeEnabledIndicators,
} from '../lib/indicatorPresets';

interface IndicatorPresetsSidebarProps {
  presets: IndicatorPreset[];
  indicators: IndicatorSettings;
  onApplyPreset: (preset: IndicatorPreset) => void;
  onSavePreset: (name: string, setAsDefault?: boolean) => void;
  onSetDefaultPreset: (presetId: string) => void;
  onDeletePreset: (presetId: string) => void;
  onOpenIndicatorsModal?: () => void;
}

export function IndicatorPresetsSidebar({
  presets,
  indicators,
  onApplyPreset,
  onSavePreset,
  onSetDefaultPreset,
  onDeletePreset,
  onOpenIndicatorsModal,
}: IndicatorPresetsSidebarProps) {
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const activeSummary = summarizeEnabledIndicators(indicators);

  const flashStatus = (msg: string) => {
    setStatusMessage(msg);
    window.setTimeout(() => {
      setStatusMessage((cur) => (cur === msg ? null : cur));
    }, 2400);
  };

  const handleQuickSaveFromSidebar = () => {
    const presetName = buildQuickSavePresetName(indicators, presets);
    onSavePreset(presetName, false);
    flashStatus(`Quick-saved "${presetName}"`);
  };

  return (
    <div
      data-testid="indicator-presets-sidebar"
      className="flex-1 flex flex-col min-h-0 bg-[#04060d] text-[#e6eefc]"
    >
      {/* Active Indicator Snapshot + One-Click Quick Save */}
      <div className="p-3 border-b border-[rgba(110,150,215,0.2)] bg-[#090f1e]/85 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] font-sentinel font-bold uppercase tracking-wider text-[#93a7c8]">
              Active Indicator Set
            </div>
            <div className="text-xs font-medium text-[#e6eefc] truncate">
              {activeSummary.length > 0 ? activeSummary.join(' · ') : 'No overlays enabled'}
            </div>
          </div>
          <span className="px-1.5 py-0.5 rounded bg-[#040914] border border-[rgba(110,150,215,0.25)] font-mono-tabular text-[10px] text-[#00e0ff] shrink-0">
            {presets.length} saved
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="sidebar-quick-save-preset-btn"
            onClick={handleQuickSaveFromSidebar}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#10b981] text-[#07090e] hover:bg-[#0ea572] text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Zap className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Quick Save</span>
          </button>
          {onOpenIndicatorsModal && (
            <button
              type="button"
              onClick={onOpenIndicatorsModal}
              aria-label="Open Indicators configuration modal"
              title="Configure Indicators & SMC"
              className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-md bg-[#0b1326] border border-[rgba(110,150,215,0.28)] text-[#cbd5e1] hover:text-[#00e0ff] hover:border-[#00e0ff]/50 text-xs font-medium transition-colors cursor-pointer shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Edit</span>
            </button>
          )}
        </div>

        {statusMessage && (
          <div
            role="status"
            className="flex items-center gap-1.5 text-[11px] text-[#10b981] bg-[#10b981]/10 border border-[#10b981]/35 rounded px-2.5 py-1.5"
          >
            <Check className="w-3 h-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{statusMessage}</span>
          </div>
        )}
      </div>

      {/* Saved Presets List for One-Tap Application */}
      <div
        data-testid="indicator-presets-sidebar-list"
        className="flex-1 overflow-y-auto p-3 space-y-2"
      >
        {presets.length === 0 ? (
          <div className="rounded-lg border border-[rgba(110,150,215,0.2)] bg-[#090f1e]/75 p-4 text-center space-y-2.5">
            <Bookmark className="w-6 h-6 text-[#64779a] mx-auto" aria-hidden="true" />
            <p className="text-xs text-[#93a7c8] leading-relaxed">
              No saved indicator presets yet. Enable your indicators and click{' '}
              <strong className="text-[#e6edf3]">Quick Save</strong> for one-tap switching.
            </p>
          </div>
        ) : (
          presets.map((preset) => {
            const tags = summarizeEnabledIndicators(preset.indicators);
            const isMatched = doesPresetMatchIndicators(preset, indicators);
            return (
              <div
                key={preset.id}
                data-testid={`sidebar-preset-item-${preset.id}`}
                className={`rounded-lg border p-2.5 flex items-start justify-between gap-2 transition-colors ${
                  isMatched
                    ? 'bg-[#10b981]/10 border-[#10b981]/50'
                    : 'bg-[#090f1e] border-[rgba(110,150,215,0.2)] hover:border-[#00e0ff]/45'
                }`}
              >
                <button
                  type="button"
                  data-testid={`sidebar-apply-preset-${preset.id}`}
                  aria-label={`Apply indicator preset ${preset.name}`}
                  onClick={() => {
                    onApplyPreset(preset);
                    flashStatus(`Applied "${preset.name}"`);
                  }}
                  className="flex-1 min-w-0 text-left cursor-pointer group space-y-1.5"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-semibold text-[#e6eefc] group-hover:text-[#00e0ff] truncate">
                      {preset.name}
                    </span>
                    {isMatched && (
                      <span className="px-1.5 py-0.5 rounded bg-[#10b981]/20 text-[#10b981] text-[9.5px] font-bold uppercase tracking-wide shrink-0">
                        Active
                      </span>
                    )}
                    {preset.isDefault && (
                      <span className="px-1.5 py-0.5 rounded bg-[#f59e0b]/15 text-[#f59e0b] text-[9.5px] font-bold uppercase tracking-wide shrink-0">
                        Default
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    {tags.length === 0 ? (
                      <span className="text-[10px] text-[#64779a]">Clean Chart</span>
                    ) : (
                      <>
                        {tags.slice(0, 4).map((tag) => (
                          <span
                            key={tag}
                            className="px-1.5 py-0.5 rounded bg-[#040914] border border-[rgba(110,150,215,0.22)] text-[10px] font-mono-tabular text-[#cbd5e1]"
                          >
                            {tag}
                          </span>
                        ))}
                        {tags.length > 4 && (
                          <span className="text-[10px] font-mono-tabular text-[#64779a]">
                            +{tags.length - 4}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </button>

                <div className="flex items-center gap-0.5 shrink-0 pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      onSetDefaultPreset(preset.id);
                      flashStatus(`Default set to "${preset.name}"`);
                    }}
                    title={preset.isDefault ? 'Default preset' : 'Set as default preset'}
                    aria-label={`Set ${preset.name} as default`}
                    className={`p-1 rounded transition-colors cursor-pointer ${
                      preset.isDefault
                        ? 'text-[#f59e0b]'
                        : 'text-[#64779a] hover:text-[#f59e0b]'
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
                      flashStatus(`Deleted "${preset.name}"`);
                    }}
                    title="Delete preset"
                    aria-label={`Delete preset ${preset.name}`}
                    className="p-1 rounded text-[#64779a] hover:text-[#f43f5e] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
