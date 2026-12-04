import { useEffect, useRef, useState } from 'react';
import { BookmarkPlus, Check, LayoutGrid, RotateCcw, Trash2, X } from 'lucide-react';
import {
  DEFAULT_DRAWING_DEFAULTS,
  type PositionTemplate,
} from '../../shared/types';

interface PositionTemplateDialogProps {
  open: boolean;
  templates: PositionTemplate[];
  initialConfig: {
    accountSize: number;
    riskPct: number;
    profitColor: string;
    stopColor: string;
  };
  activeTemplateId?: string | null;
  hasSelectedPosition: boolean;
  onSaveTemplate: (input: {
    name: string;
    accountSize: number;
    riskPct: number;
    profitColor: string;
    stopColor: string;
  }) => PositionTemplate;
  onApplyTemplate: (template: PositionTemplate) => void;
  onDeleteTemplate: (id: string) => void;
  onResetDefault: () => void;
  onClose: () => void;
}

const PROFIT_SWATCHES = ['#2962FF', '#0EA5E9', '#10B981', '#22C55E', '#6366F1'] as const;
const STOP_SWATCHES = ['#787B86', '#64748B', '#EF4444', '#F43F5E', '#F59E0B'] as const;

export function PositionTemplateDialog({
  open,
  templates,
  initialConfig,
  activeTemplateId,
  hasSelectedPosition,
  onSaveTemplate,
  onApplyTemplate,
  onDeleteTemplate,
  onResetDefault,
  onClose,
}: PositionTemplateDialogProps) {
  const [name, setName] = useState('');
  const [accountSizeStr, setAccountSizeStr] = useState('5000');
  const [riskPctStr, setRiskPctStr] = useState('1');
  const [profitColor, setProfitColor] = useState('#2962FF');
  const [stopColor, setStopColor] = useState('#787B86');
  const [formError, setFormError] = useState<string | null>(null);
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);
  const wasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setName('');
    setAccountSizeStr(String(initialConfig.accountSize > 0 ? initialConfig.accountSize : 5000));
    setRiskPctStr(String(initialConfig.riskPct > 0 ? initialConfig.riskPct : 1));
    setProfitColor(initialConfig.profitColor || '#2962FF');
    setStopColor(initialConfig.stopColor || '#787B86');
    setFormError(null);
    setSavedFeedback(null);
  }, [
    open,
    initialConfig.accountSize,
    initialConfig.riskPct,
    initialConfig.profitColor,
    initialConfig.stopColor,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  if (!open) return null;

  const parsedAccount = Number(accountSizeStr);
  const parsedRisk = Number(riskPctStr);
  const validAccount = Number.isFinite(parsedAccount) && parsedAccount > 0 ? parsedAccount : 5000;
  const validRisk = Number.isFinite(parsedRisk) && parsedRisk > 0 ? parsedRisk : 1;
  const riskDollar = validAccount * (validRisk / 100);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setFormError('Enter a preset name.');
      return;
    }
    if (!Number.isFinite(parsedAccount) || parsedAccount <= 0) {
      setFormError('Account size must be greater than 0.');
      return;
    }
    if (!Number.isFinite(parsedRisk) || parsedRisk <= 0 || parsedRisk > 100) {
      setFormError('Risk % must be between 0.01 and 100.');
      return;
    }
    setFormError(null);
    const saved = onSaveTemplate({
      name: trimmed,
      accountSize: parsedAccount,
      riskPct: parsedRisk,
      profitColor,
      stopColor,
    });
    onApplyTemplate(saved);
    setName('');
    setSavedFeedback(`Saved "${saved.name}" and set active for new positions.`);
    setTimeout(() => setSavedFeedback(null), 3000);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Position Templates"
      data-testid="position-template-dialog"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[90dvh] bg-[#090f1e] border-t sm:border border-[#1d2d4a] rounded-t-2xl sm:rounded-xl shadow-2xl overflow-hidden flex flex-col"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#18243c] flex items-center justify-between gap-2 bg-[#060a14]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[#2962FF]/15 border border-[#2962FF]/35 flex items-center justify-center text-[#60a5fa] shrink-0">
              <LayoutGrid className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#f1f5f9]">
                Position Templates
              </h2>
              <p className="text-[11px] text-[#7c8ca8] truncate">
                Save Risk %, Account Size, and Zone Colors for Long/Short positions
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Position Templates"
            className="p-1.5 rounded-lg text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#10182b] transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-4 overflow-y-auto space-y-4">
          {/* Save Current Configuration Form */}
          <form onSubmit={handleSave} className="space-y-3 border-b border-[#18243c] pb-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#f1f5f9]">
                Save Current Configuration as Preset
              </h3>
              <span className="text-[11px] font-mono-tabular text-[#8b96a8]">
                Risk ${riskDollar.toLocaleString(undefined, { maximumFractionDigits: 2 })} / trade
              </span>
            </div>

            {/* Live Compact Preview */}
            <div className="h-11 rounded-lg bg-[#04060d] border border-[#141f35] px-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-6 h-7 rounded overflow-hidden border border-[#2a2e39] flex flex-col shrink-0">
                  <div className="flex-1" style={{ backgroundColor: profitColor }} />
                  <div className="h-[1px] bg-white/80" />
                  <div className="flex-1" style={{ backgroundColor: stopColor }} />
                </div>
                <div className="text-xs font-mono-tabular text-[#e2e8f0] truncate">
                  <span>${validAccount.toLocaleString()}</span>
                  <span className="text-[#475569] mx-1.5">·</span>
                  <span>{validRisk}% Risk</span>
                </div>
              </div>
              <div className="text-[11px] font-mono-tabular text-[#94a3b8] shrink-0">
                TP {profitColor.toUpperCase()} / SL {stopColor.toUpperCase()}
              </div>
            </div>

            {/* Name + Account + Risk Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
              <label className="sm:col-span-6 block">
                <span className="block text-[10px] uppercase tracking-wider text-[#8b96a8] mb-1">
                  Preset Name
                </span>
                <input
                  type="text"
                  data-testid="position-template-name-input"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  placeholder="e.g. 1% London Scalp"
                  maxLength={40}
                  className="w-full h-9 bg-[#060a14] border border-[#1d2d4a] rounded-lg px-2.5 text-xs text-[#f1f5f9] placeholder:text-[#475569] focus:outline-none focus:border-[#2962FF]"
                />
              </label>

              <label className="sm:col-span-3 block">
                <span className="block text-[10px] uppercase tracking-wider text-[#8b96a8] mb-1">
                  Account ($)
                </span>
                <input
                  type="number"
                  data-testid="position-template-account-input"
                  min="1"
                  step="any"
                  value={accountSizeStr}
                  onChange={(e) => setAccountSizeStr(e.target.value)}
                  className="w-full h-9 bg-[#060a14] border border-[#1d2d4a] rounded-lg px-2.5 text-xs font-mono-tabular text-[#f1f5f9] focus:outline-none focus:border-[#2962FF]"
                />
              </label>

              <label className="sm:col-span-3 block">
                <span className="block text-[10px] uppercase tracking-wider text-[#8b96a8] mb-1">
                  Risk (%)
                </span>
                <input
                  type="number"
                  data-testid="position-template-risk-input"
                  min="0.01"
                  max="100"
                  step="0.1"
                  value={riskPctStr}
                  onChange={(e) => setRiskPctStr(e.target.value)}
                  className="w-full h-9 bg-[#060a14] border border-[#1d2d4a] rounded-lg px-2.5 text-xs font-mono-tabular text-[#f1f5f9] focus:outline-none focus:border-[#2962FF]"
                />
              </label>
            </div>

            {/* Color Pickers */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-0.5">
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-[#8b96a8] mb-1.5">
                  Profit Zone Color
                </span>
                <div className="flex items-center gap-1.5">
                  {PROFIT_SWATCHES.map((swatch) => {
                    const selected = profitColor.toLowerCase() === swatch.toLowerCase();
                    return (
                      <button
                        key={`profit-${swatch}`}
                        type="button"
                        onClick={() => setProfitColor(swatch)}
                        aria-label={`Set profit color ${swatch}`}
                        style={{ backgroundColor: swatch }}
                        className={`w-6 h-6 rounded-md transition-transform cursor-pointer ${
                          selected
                            ? 'ring-2 ring-white ring-offset-1 ring-offset-[#090f1e] scale-105'
                            : 'ring-1 ring-white/15 hover:scale-105'
                        }`}
                      />
                    );
                  })}
                  <label className="ml-auto inline-flex items-center gap-1 px-2 h-6 rounded border border-[#1d2d4a] bg-[#060a14] text-[10px] font-mono-tabular text-[#cbd5e1] cursor-pointer">
                    <input
                      type="color"
                      aria-label="Custom profit color"
                      value={profitColor}
                      onChange={(e) => setProfitColor(e.target.value)}
                      className="w-3.5 h-3.5 bg-transparent border-0 p-0 cursor-pointer"
                    />
                    <span>Pick</span>
                  </label>
                </div>
              </div>

              <div>
                <span className="block text-[10px] uppercase tracking-wider text-[#8b96a8] mb-1.5">
                  Stop Zone Color
                </span>
                <div className="flex items-center gap-1.5">
                  {STOP_SWATCHES.map((swatch) => {
                    const selected = stopColor.toLowerCase() === swatch.toLowerCase();
                    return (
                      <button
                        key={`stop-${swatch}`}
                        type="button"
                        onClick={() => setStopColor(swatch)}
                        aria-label={`Set stop color ${swatch}`}
                        style={{ backgroundColor: swatch }}
                        className={`w-6 h-6 rounded-md transition-transform cursor-pointer ${
                          selected
                            ? 'ring-2 ring-white ring-offset-1 ring-offset-[#090f1e] scale-105'
                            : 'ring-1 ring-white/15 hover:scale-105'
                        }`}
                      />
                    );
                  })}
                  <label className="ml-auto inline-flex items-center gap-1 px-2 h-6 rounded border border-[#1d2d4a] bg-[#060a14] text-[10px] font-mono-tabular text-[#cbd5e1] cursor-pointer">
                    <input
                      type="color"
                      aria-label="Custom stop color"
                      value={stopColor}
                      onChange={(e) => setStopColor(e.target.value)}
                      className="w-3.5 h-3.5 bg-transparent border-0 p-0 cursor-pointer"
                    />
                    <span>Pick</span>
                  </label>
                </div>
              </div>
            </div>

            {formError && (
              <p className="text-[11px] text-[#f87171]" role="alert">
                {formError}
              </p>
            )}
            {savedFeedback && (
              <p className="text-[11px] text-[#34d399]" role="status">
                {savedFeedback}
              </p>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                data-testid="save-position-template-btn"
                className="inline-flex items-center gap-1.5 px-4 h-9 rounded-lg bg-[#2962FF] hover:bg-[#1e53e5] text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Save Preset</span>
              </button>
            </div>
          </form>

          {/* Saved Presets List */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#f1f5f9]">
                Saved Presets ({templates.length})
              </h3>
              <span className="text-[11px] text-[#7c8ca8]">
                {hasSelectedPosition
                  ? 'Applies to selected & new positions'
                  : 'Applied to all new positions'}
              </span>
            </div>

            {templates.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#7c8ca8] border border-dashed border-[#1d2d4a] rounded-lg">
                No saved presets yet. Save your current Risk %, Account Size, and Colors above.
              </div>
            ) : (
              <div className="divide-y divide-[#18243c] border border-[#18243c] rounded-lg overflow-hidden bg-[#060a14]">
                {templates.map((tpl) => {
                  const isActive = activeTemplateId === tpl.id;
                  const tplRiskUsd = tpl.accountSize * (tpl.riskPct / 100);
                  return (
                    <div
                      key={tpl.id}
                      data-testid={`position-template-row-${tpl.id}`}
                      className={`px-3 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                        isActive ? 'bg-[#2962FF]/10' : 'hover:bg-[#0d1528]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div
                          className="w-4 h-6 rounded-sm overflow-hidden border border-[#2a2e39] flex flex-col shrink-0"
                          aria-hidden="true"
                        >
                          <div className="flex-1" style={{ backgroundColor: tpl.profitColor }} />
                          <div className="flex-1" style={{ backgroundColor: tpl.stopColor }} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold text-[#f1f5f9] truncate">
                              {tpl.name}
                            </span>
                            {isActive && (
                              <span className="text-[10px] font-medium text-[#60a5fa] shrink-0">
                                Active
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono-tabular text-[#8b96a8] truncate">
                            ${tpl.accountSize.toLocaleString()} · {tpl.riskPct}% (${tplRiskUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })})
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          data-testid={`apply-position-template-${tpl.id}`}
                          onClick={() => onApplyTemplate(tpl)}
                          className={`inline-flex items-center gap-1 px-3 h-7 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-[#2962FF] text-white hover:bg-[#1e53e5]'
                              : 'bg-[#131b2e] hover:bg-[#2962FF] text-[#e2e8f0] hover:text-white border border-[#23324f]'
                          }`}
                        >
                          {isActive && <Check className="w-3 h-3" aria-hidden="true" />}
                          <span>{isActive && !hasSelectedPosition ? 'Active' : 'Apply'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTemplate(tpl.id)}
                          aria-label={`Delete preset ${tpl.name}`}
                          title="Delete preset"
                          className="p-1.5 rounded-md text-[#7c8ca8] hover:text-[#f87171] hover:bg-[#f43f5e]/10 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[#18243c] bg-[#060a14] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onResetDefault}
            className="inline-flex items-center gap-1.5 px-2.5 h-8 rounded-lg border border-[#1d2d4a] bg-[#090f1e] text-xs text-[#94a3b8] hover:text-[#f1f5f9] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              Reset Default (${DEFAULT_DRAWING_DEFAULTS.position?.accountSize ?? 5000} ·{' '}
              {DEFAULT_DRAWING_DEFAULTS.position?.riskPct ?? 1}%)
            </span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="px-4 h-8 rounded-lg bg-[#131b2e] hover:bg-[#1d2944] text-xs font-medium text-[#f1f5f9] transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
