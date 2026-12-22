import { memo, useState } from 'react';
import { Bookmark, Check, SlidersHorizontal, Star, Trash2, Zap } from 'lucide-react';
import type { IndicatorPreset, IndicatorSettings } from '../../shared/types';
import {
  buildQuickSavePresetName,
  doesPresetMatchIndicators,
  summarizeEnabledIndicators,
} from '../lib/indicatorPresets';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';
import { ScrollArea } from '@/components/ui/scroll-area';

interface IndicatorPresetsSidebarProps {
  presets: IndicatorPreset[];
  indicators: IndicatorSettings;
  onApplyPreset: (preset: IndicatorPreset) => void;
  onSavePreset: (name: string, setAsDefault?: boolean) => void;
  onSetDefaultPreset: (presetId: string) => void;
  onDeletePreset: (presetId: string) => void;
  onOpenIndicatorsModal?: () => void;
}

export const IndicatorPresetsSidebar = memo(function IndicatorPresetsSidebar({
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
      className="flex-1 flex flex-col min-h-0 bg-background text-foreground"
    >
      {/* Active Indicator Snapshot + One-Click Quick Save */}
      <div className="p-3 border-b border-white/[0.07] bg-white/[0.02] backdrop-blur-md space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] font-sentinel font-bold uppercase tracking-wider text-muted-foreground">
              Active Indicator Set
            </div>
            <div className="text-xs font-medium text-foreground truncate">
              {activeSummary.length > 0 ? activeSummary.join(' · ') : 'No overlays enabled'}
            </div>
          </div>
          <Badge variant="outline" className="font-mono-tabular text-[10px] text-primary shrink-0">
            {presets.length} saved
          </Badge>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            data-testid="sidebar-quick-save-preset-btn"
            onClick={handleQuickSaveFromSidebar}
            className="flex-1 h-7 text-xs font-semibold bg-emerald-500 text-slate-950 hover:bg-emerald-400"
          >
            <Zap className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Quick Save</span>
          </Button>
          {onOpenIndicatorsModal && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={onOpenIndicatorsModal}
              aria-label="Open Indicators configuration modal"
              title="Configure Indicators & SMC"
              className="h-7 px-2.5 text-xs shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Edit</span>
            </Button>
          )}
        </div>

        {statusMessage && (
          <Alert role="status" className="py-1.5 px-2.5 border-emerald-500/40 bg-emerald-500/10 text-emerald-500">
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            <AlertDescription className="text-[11px] text-emerald-500 truncate">
              {statusMessage}
            </AlertDescription>
          </Alert>
        )}
      </div>

      {/* Saved Presets List for One-Tap Application */}
      <ScrollArea className="flex-1 min-h-0">
        <div
          data-testid="indicator-presets-sidebar-list"
          className="p-3 space-y-2"
        >
          {presets.length === 0 ? (
            <Empty className="border border-border bg-card/60 rounded-lg py-6 px-4">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Bookmark className="w-5 h-5" aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle className="text-xs">No saved indicator presets</EmptyTitle>
                <EmptyDescription className="text-xs leading-relaxed">
                  Enable your indicators and click <strong className="text-foreground">Quick Save</strong> for one-tap switching.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            presets.map((preset) => {
              const tags = summarizeEnabledIndicators(preset.indicators);
              const isMatched = doesPresetMatchIndicators(preset, indicators);
              return (
                <div
                  key={preset.id}
                  data-testid={`sidebar-preset-item-${preset.id}`}
                  className={`p-px rounded-xl transition-colors ${
                    isMatched
                      ? 'bg-gradient-to-b from-emerald-400/50 via-emerald-500/20 to-white/[0.03]'
                      : 'bg-gradient-to-b from-white/[0.14] via-white/[0.05] to-white/[0.02] hover:from-chart-1/40 hover:via-white/[0.12]'
                  }`}
                >
                  <div
                    className={`relative rounded-[11px] backdrop-blur-md p-2.5 flex items-start justify-between gap-2 overflow-hidden ${
                      isMatched ? 'bg-emerald-950/35' : 'bg-popover/72'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-3 top-0 h-px bg-gradient-to-r from-transparent via-white/[0.14] to-transparent"
                    />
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
                        <span className="text-xs font-semibold text-foreground group-hover:text-primary truncate">
                          {preset.name}
                        </span>
                        {isMatched && (
                          <Badge className="h-4 px-1.5 text-[9.5px] uppercase tracking-wide bg-emerald-500/20 text-emerald-400 border-emerald-500/30 shrink-0">
                            Active
                          </Badge>
                        )}
                        {preset.isDefault && (
                          <Badge variant="secondary" className="h-4 px-1.5 text-[9.5px] uppercase tracking-wide text-primary shrink-0">
                            Default
                          </Badge>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1">
                        {tags.length === 0 ? (
                          <span className="text-[10px] text-muted-foreground">Clean Chart</span>
                        ) : (
                          <>
                            {tags.slice(0, 4).map((tag) => (
                              <Badge
                                key={tag}
                                variant="outline"
                                className="h-4 px-1.5 text-[10px] font-mono-tabular font-normal"
                              >
                                {tag}
                              </Badge>
                            ))}
                            {tags.length > 4 && (
                              <span className="text-[10px] font-mono-tabular text-muted-foreground">
                                +{tags.length - 4}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-0.5 shrink-0 pt-0.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => {
                          onSetDefaultPreset(preset.id);
                          flashStatus(`Default set to "${preset.name}"`);
                        }}
                        title={preset.isDefault ? 'Default preset' : 'Set as default preset'}
                        aria-label={`Set ${preset.name} as default`}
                        className={preset.isDefault ? 'text-primary' : 'text-muted-foreground hover:text-primary'}
                      >
                        <Star
                          className="w-3.5 h-3.5"
                          fill={preset.isDefault ? 'currentColor' : 'none'}
                          aria-hidden="true"
                        />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        onClick={() => {
                          onDeletePreset(preset.id);
                          flashStatus(`Deleted "${preset.name}"`);
                        }}
                        title="Delete preset"
                        aria-label={`Delete preset ${preset.name}`}
                        className="text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </ScrollArea>
    </div>
  );
});
