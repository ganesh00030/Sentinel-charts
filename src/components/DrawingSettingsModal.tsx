import { useEffect, useRef, useState } from 'react';
import { Minus, RotateCcw, SlidersHorizontal, TrendingUp, X } from 'lucide-react';
import {
  DEFAULT_DRAWING_DEFAULTS,
  type DrawingDefaultsConfig,
  type DrawingLineDefaults,
  type DrawingLineStyle,
} from '../../shared/types';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

interface DrawingSettingsModalProps {
  open: boolean;
  defaults: DrawingDefaultsConfig;
  onSave: (next: DrawingDefaultsConfig) => void;
  onClose: () => void;
}

const COLOR_SWATCHES: readonly string[] = [
  '#818cf8',
  '#38bdf8',
  '#10b981',
  '#34d399',
  '#67e8f9',
  '#f97316',
  '#f43f5e',
  '#ec4899',
  '#a855f7',
  '#f1f5f9',
] as const;

const LINE_STYLE_OPTIONS: ReadonlyArray<{
  id: DrawingLineStyle;
  label: string;
  dashArray?: string;
}> = [
  { id: 'solid', label: 'Solid' },
  { id: 'dashed', label: 'Dashed', dashArray: '6 4' },
  { id: 'dotted', label: 'Dotted', dashArray: '2 3' },
];

function dashArrayForStyle(style: DrawingLineStyle): string | undefined {
  if (style === 'dashed') return '7 4';
  if (style === 'dotted') return '2 4';
  return undefined;
}

interface ToolDefaultsSectionProps {
  title: string;
  subtitle: string;
  toolKey: 'trendline' | 'hline';
  value: DrawingLineDefaults;
  onChange: (next: DrawingLineDefaults) => void;
}

function ToolDefaultsSection({
  title,
  subtitle,
  toolKey,
  value,
  onChange,
}: ToolDefaultsSectionProps) {
  const Icon = toolKey === 'trendline' ? TrendingUp : Minus;
  const dashArray = dashArrayForStyle(value.lineStyle);

  return (
    <section
      aria-label={title}
      className="rounded-xl border border-border bg-background/70 p-3.5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-card border border-border flex items-center justify-center text-chart-2 shrink-0">
            <Icon className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="text-xs font-semibold tracking-wide text-foreground">
              {title}
            </h3>
            <p className="text-[11px] text-muted-foreground truncate">{subtitle}</p>
          </div>
        </div>
        <Badge variant="outline" className="text-[10px] font-mono-tabular uppercase shrink-0">
          {value.color} · {value.lineStyle}
        </Badge>
      </div>

      {/* Live Chart Style Preview */}
      <div className="relative h-12 rounded-lg bg-background border border-border overflow-hidden flex items-center px-3">
        <svg viewBox="0 0 280 40" className="w-full h-10" aria-hidden="true">
          <line x1="0" y1="10" x2="280" y2="10" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" />
          <line x1="0" y1="20" x2="280" y2="20" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" />
          <line x1="0" y1="30" x2="280" y2="30" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" />
          <line x1="70" y1="0" x2="70" y2="40" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" />
          <line x1="140" y1="0" x2="140" y2="40" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" />
          <line x1="210" y1="0" x2="210" y2="40" stroke="currentColor" strokeOpacity="0.08" strokeWidth="1" />

          {toolKey === 'trendline' ? (
            <>
              <line
                x1="28"
                y1="31"
                x2="246"
                y2="9"
                stroke={value.color}
                strokeWidth="2"
                strokeDasharray={dashArray}
                strokeLinecap="round"
              />
              <circle cx="28" cy="31" r="3.5" fill="#171717" stroke={value.color} strokeWidth="1.75" />
              <circle cx="246" cy="9" r="3.5" fill="#171717" stroke={value.color} strokeWidth="1.75" />
            </>
          ) : (
            <>
              <line
                x1="8"
                y1="20"
                x2="220"
                y2="20"
                stroke={value.color}
                strokeWidth="2"
                strokeDasharray={dashArray}
                strokeLinecap="round"
              />
              <rect x="222" y="12" width="52" height="16" rx="2" fill={value.color} />
              <text
                x="248"
                y="23"
                textAnchor="middle"
                fill="#09090b"
                fontSize="8.5"
                fontWeight="700"
                fontFamily="monospace"
              >
                64,250
              </text>
            </>
          )}
        </svg>
      </div>

      {/* Default Color Picker */}
      <div className="space-y-1.5">
        <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Default Color
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {COLOR_SWATCHES.map((swatch) => {
            const selected = value.color.toLowerCase() === swatch.toLowerCase();
            return (
              <button
                key={`${toolKey}-swatch-${swatch}`}
                type="button"
                onClick={() => onChange({ ...value, color: swatch })}
                aria-label={`Set ${title} color to ${swatch}`}
                aria-pressed={selected}
                style={{ backgroundColor: swatch }}
                className={`w-6 h-6 rounded-md transition-transform cursor-pointer ${
                  selected
                    ? 'ring-2 ring-white ring-offset-2 ring-offset-background scale-105'
                    : 'ring-1 ring-white/15 hover:scale-105'
                }`}
              />
            );
          })}

          <label
            title="Pick custom color"
            className="ml-auto inline-flex items-center gap-1.5 px-2 h-6 rounded-md border border-border bg-card hover:border-chart-2/70 text-[10px] font-mono-tabular text-foreground cursor-pointer"
          >
            <input
              type="color"
              value={value.color}
              onChange={(e) => onChange({ ...value, color: e.target.value })}
              aria-label={`Custom color for ${title}`}
              className="w-3.5 h-3.5 bg-transparent border-0 p-0 cursor-pointer"
            />
            <span>Custom</span>
          </label>
        </div>
      </div>

      {/* Default Line Style */}
      <div className="space-y-1.5">
        <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Default Line Style
        </span>
        <div className="grid grid-cols-3 gap-1.5">
          {LINE_STYLE_OPTIONS.map((opt) => {
            const selected = value.lineStyle === opt.id;
            return (
              <button
                key={`${toolKey}-style-${opt.id}`}
                type="button"
                data-testid={`drawing-style-${toolKey}-${opt.id}`}
                onClick={() => onChange({ ...value, lineStyle: opt.id })}
                aria-pressed={selected}
                className={`h-9 px-2.5 rounded-lg border flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  selected
                    ? 'bg-primary/20 border-chart-2 text-foreground'
                    : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-input'
                }`}
              >
                <svg viewBox="0 0 44 6" className="w-10 h-1.5" aria-hidden="true">
                  <line
                    x1="2"
                    y1="3"
                    x2="42"
                    y2="3"
                    stroke={selected ? value.color : 'currentColor'}
                    strokeWidth="2"
                    strokeDasharray={opt.dashArray}
                    strokeLinecap="round"
                  />
                </svg>
                <span className="text-[10px] font-semibold leading-none">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function DrawingSettingsModal({
  open,
  defaults,
  onSave,
  onClose,
}: DrawingSettingsModalProps) {
  const [draft, setDraft] = useState<DrawingDefaultsConfig>(defaults);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setDraft({
        trendline: { ...defaults.trendline },
        hline: { ...defaults.hline },
        position: defaults.position ? { ...defaults.position } : DEFAULT_DRAWING_DEFAULTS.position,
      });
    }
    wasOpenRef.current = open;
  }, [open, defaults]);

  const handleSave = () => {
    onSave(draft);
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Drawing Settings"
        data-testid="drawing-settings-modal"
        className="w-full max-w-none sm:max-w-md max-h-[90dvh] top-auto bottom-0 translate-y-0 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2 bg-popover border-t sm:border border-border rounded-t-2xl sm:rounded-xl p-0 gap-0 shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2 pb-1 bg-card/50 shrink-0">
          <div className="w-9 h-1 rounded-full bg-muted-foreground/30" />
        </div>

        {/* Header */}
        <DialogHeader className="px-4 py-3 border-b border-border flex-row items-center justify-between gap-2 space-y-0 bg-card/50">
          <div className="flex items-center gap-2 min-w-0">
            <SlidersHorizontal className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <DialogTitle className="text-sm font-semibold tracking-wide text-foreground">
                Drawing Settings
              </DialogTitle>
              <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                Default color &amp; line style for new drawings (saved across sessions)
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close Drawing Settings"
            className="text-muted-foreground hover:text-foreground shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </DialogHeader>

        {/* Body */}
        <div className="p-4 overflow-y-auto overscroll-contain touch-pan-y space-y-3.5">
          <ToolDefaultsSection
            title="Trendline"
            subtitle="Applied to every newly drawn trendline (Alt+T)"
            toolKey="trendline"
            value={draft.trendline}
            onChange={(trendline) => setDraft((prev) => ({ ...prev, trendline }))}
          />

          <ToolDefaultsSection
            title="Horizontal Line"
            subtitle="Applied to every newly drawn horizontal level (Alt+H)"
            toolKey="hline"
            value={draft.hline}
            onChange={(hline) => setDraft((prev) => ({ ...prev, hline }))}
          />
        </div>

        {/* Footer */}
        <DialogFooter className="mx-0 mb-0 px-4 py-3 border-t border-border bg-card/50 rounded-b-xl flex-row items-center justify-between gap-2 sm:justify-between">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="drawing-settings-reset-btn"
            onClick={() =>
              setDraft((prev) => ({
                trendline: { ...DEFAULT_DRAWING_DEFAULTS.trendline },
                hline: { ...DEFAULT_DRAWING_DEFAULTS.hline },
                position: prev.position ?? DEFAULT_DRAWING_DEFAULTS.position,
              }))
            }
            className="text-xs gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset</span>
          </Button>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              data-testid="drawing-settings-save-btn"
              onClick={handleSave}
              className="bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold px-4"
            >
              Save Defaults
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
