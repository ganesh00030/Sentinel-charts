import { useEffect, useRef, useState } from 'react';
import { Minus, RotateCcw, SlidersHorizontal, TrendingUp, X } from 'lucide-react';
import {
  DEFAULT_DRAWING_DEFAULTS,
  type DrawingDefaultsConfig,
  type DrawingLineDefaults,
  type DrawingLineStyle,
} from '../../shared/types';

interface DrawingSettingsModalProps {
  open: boolean;
  defaults: DrawingDefaultsConfig;
  onSave: (next: DrawingDefaultsConfig) => void;
  onClose: () => void;
}

const COLOR_SWATCHES: readonly string[] = [
  '#38bdf8',
  '#00e0ff',
  '#00ff9d',
  '#10b981',
  '#67e8f9',
  '#f97316',
  '#ff4d6d',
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
      className="rounded-xl border border-[#18243c] bg-[#060a14] p-3.5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-lg bg-[#0c1326] border border-[#1d2d4a] flex items-center justify-center text-[#00e0ff] shrink-0">
            <Icon className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 className="text-xs font-sentinel font-bold tracking-wider uppercase text-[#f1f5f9]">
              {title}
            </h3>
            <p className="text-[11px] text-[#7c8ca8] truncate">{subtitle}</p>
          </div>
        </div>
        <span className="text-[10px] font-mono-tabular uppercase px-1.5 py-0.5 rounded border border-[#1d2d4a] bg-[#090f1e] text-[#94a3b8]">
          {value.color} · {value.lineStyle}
        </span>
      </div>

      {/* Live Chart Style Preview */}
      <div className="relative h-12 rounded-lg bg-[#04060d] border border-[#141f35] overflow-hidden flex items-center px-3">
        <svg viewBox="0 0 280 40" className="w-full h-10" aria-hidden="true">
          {/* Subtle chart grid */}
          <line x1="0" y1="10" x2="280" y2="10" stroke="#111a2e" strokeWidth="1" />
          <line x1="0" y1="20" x2="280" y2="20" stroke="#111a2e" strokeWidth="1" />
          <line x1="0" y1="30" x2="280" y2="30" stroke="#111a2e" strokeWidth="1" />
          <line x1="70" y1="0" x2="70" y2="40" stroke="#111a2e" strokeWidth="1" />
          <line x1="140" y1="0" x2="140" y2="40" stroke="#111a2e" strokeWidth="1" />
          <line x1="210" y1="0" x2="210" y2="40" stroke="#111a2e" strokeWidth="1" />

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
              <circle cx="28" cy="31" r="3.5" fill="#04060d" stroke={value.color} strokeWidth="1.75" />
              <circle cx="246" cy="9" r="3.5" fill="#04060d" stroke={value.color} strokeWidth="1.75" />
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
                fill="#04060d"
                fontSize="8.5"
                fontWeight="700"
                fontFamily="JetBrains Mono, monospace"
              >
                64,250
              </text>
            </>
          )}
        </svg>
      </div>

      {/* Default Color Picker */}
      <div className="space-y-1.5">
        <span className="block text-[10px] font-sentinel font-bold uppercase tracking-wider text-[#8b96a8]">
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
                    ? 'ring-2 ring-white ring-offset-2 ring-offset-[#060a14] scale-105'
                    : 'ring-1 ring-white/15 hover:scale-105'
                }`}
              />
            );
          })}

          <label
            title="Pick custom color"
            className="ml-auto inline-flex items-center gap-1.5 px-2 h-6 rounded-md border border-[#1d2d4a] bg-[#090f1e] hover:border-[#00e0ff]/70 text-[10px] font-mono-tabular text-[#cbd5e1] cursor-pointer"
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
        <span className="block text-[10px] font-sentinel font-bold uppercase tracking-wider text-[#8b96a8]">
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
                    ? 'bg-[#00e0ff]/12 border-[#00e0ff] text-[#f1f5f9]'
                    : 'bg-[#090f1e] border-[#18243c] text-[#94a3b8] hover:text-[#f1f5f9] hover:border-[#293d61]'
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
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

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

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open) return null;

  const handleSave = () => {
    onSave(draft);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Drawing Settings"
      data-testid="drawing-settings-modal"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md max-h-[90dvh] bg-[#090f1e] border-t sm:border border-[#1d2d4a] rounded-t-2xl sm:rounded-xl shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#18243c] flex items-center justify-between gap-2 bg-[#060a14]">
          <div className="flex items-center gap-2 min-w-0">
            <SlidersHorizontal className="w-4 h-4 text-[#00e0ff] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#f1f5f9]">
                Drawing Settings
              </h2>
              <p className="text-[11px] text-[#7c8ca8] truncate">
                Default color &amp; line style for new drawings (saved across sessions)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Drawing Settings"
            className="p-1.5 rounded-lg text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#10182b] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-3.5">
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
        <div className="px-4 py-3 border-t border-[#18243c] bg-[#060a14] flex items-center justify-between gap-2">
          <button
            type="button"
            data-testid="drawing-settings-reset-btn"
            onClick={() =>
              setDraft((prev) => ({
                trendline: { ...DEFAULT_DRAWING_DEFAULTS.trendline },
                hline: { ...DEFAULT_DRAWING_DEFAULTS.hline },
                position: prev.position ?? DEFAULT_DRAWING_DEFAULTS.position,
              }))
            }
            className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg border border-[#1d2d4a] bg-[#090f1e] text-xs text-[#94a3b8] hover:text-[#f1f5f9] hover:border-[#334155] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 h-8 rounded-lg text-xs font-medium text-[#94a3b8] hover:text-[#f1f5f9] hover:bg-[#10182b] transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="drawing-settings-save-btn"
              onClick={handleSave}
              className="sentinel-grad-btn px-4 h-8 rounded-lg text-xs font-sentinel font-bold tracking-wider uppercase text-[#04060d] cursor-pointer"
            >
              Save Defaults
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
