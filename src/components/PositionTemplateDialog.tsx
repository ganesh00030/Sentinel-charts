import { useEffect, useRef, useState } from 'react';
import { BookmarkPlus, Check, LayoutGrid, RotateCcw, Trash2, X } from 'lucide-react';
import {
  DEFAULT_DRAWING_DEFAULTS,
  type PositionTemplate,
} from '../../shared/types';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';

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
    <Dialog open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Position Templates"
        data-testid="position-template-dialog"
        className="w-full sm:max-w-lg max-h-[90dvh] p-0 gap-0 bg-popover text-popover-foreground border-t sm:border border-border rounded-t-2xl sm:rounded-xl shadow-2xl overflow-hidden flex flex-col max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:right-0 max-sm:translate-x-0 max-sm:translate-y-0 max-sm:max-w-full"
      >
        <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 bg-card/60 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-primary/20 border border-chart-2/40 flex items-center justify-center text-chart-1 shrink-0">
              <LayoutGrid className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold tracking-wider uppercase text-foreground">
                Position Templates
              </h2>
              <p className="text-[11px] text-muted-foreground truncate">
                Save Risk %, Account Size, and Zone Colors for Long/Short positions
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onClose}
            aria-label="Close Position Templates"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <div className="p-4 space-y-4">
            <form onSubmit={handleSave} className="space-y-3 border-b border-border pb-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-foreground">
                  Save Current Configuration as Preset
                </h3>
                <span className="text-[11px] font-mono-tabular text-muted-foreground">
                  Risk ${riskDollar.toLocaleString(undefined, { maximumFractionDigits: 2 })} / trade
                </span>
              </div>

              <div className="h-11 rounded-lg bg-background/70 border border-border px-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-6 h-7 rounded overflow-hidden border border-border flex flex-col shrink-0">
                    <div className="flex-1" style={{ backgroundColor: profitColor }} />
                    <div className="h-[1px] bg-white/80" />
                    <div className="flex-1" style={{ backgroundColor: stopColor }} />
                  </div>
                  <div className="text-xs font-mono-tabular text-foreground truncate">
                    <span>${validAccount.toLocaleString()}</span>
                    <span className="text-muted-foreground mx-1.5">·</span>
                    <span>{validRisk}% Risk</span>
                  </div>
                </div>
                <div className="text-[11px] font-mono-tabular text-muted-foreground shrink-0">
                  TP {profitColor.toUpperCase()} / SL {stopColor.toUpperCase()}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <label className="sm:col-span-6 block">
                  <span className="block text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                    Preset Name
                  </span>
                  <Input
                    type="text"
                    data-testid="position-template-name-input"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    placeholder="e.g. 1% London Scalp"
                    maxLength={40}
                    className="h-9 bg-background/70 border-input text-xs"
                  />
                </label>

                <label className="sm:col-span-3 block">
                  <span className="block text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                    Account ($)
                  </span>
                  <Input
                    type="number"
                    data-testid="position-template-account-input"
                    min="1"
                    step="any"
                    value={accountSizeStr}
                    onChange={(e) => setAccountSizeStr(e.target.value)}
                    className="h-9 bg-background/70 border-input text-xs font-mono-tabular"
                  />
                </label>

                <label className="sm:col-span-3 block">
                  <span className="block text-[10px] uppercase tracking-wider text-muted-foreground mb-1">
                    Risk (%)
                  </span>
                  <Input
                    type="number"
                    data-testid="position-template-risk-input"
                    min="0.01"
                    max="100"
                    step="0.1"
                    value={riskPctStr}
                    onChange={(e) => setRiskPctStr(e.target.value)}
                    className="h-9 bg-background/70 border-input text-xs font-mono-tabular"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-0.5">
                <div>
                  <span className="block text-[10px] uppercase tracking-wider text-muted-foreground mb-1.5">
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
                              ? 'ring-2 ring-white ring-offset-1 ring-offset-popover scale-105'
                              : 'ring-1 ring-white/15 hover:scale-105'
                          }`}
                        />
                      );
                    })}
                    <label className="ml-auto inline-flex items-center gap-1 px-2 h-6 rounded border border-border bg-background/70 text-[10px] font-mono-tabular text-foreground cursor-pointer">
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
                  <span className="block text-[10px] uppercase tracking-wider text-muted-foreground mb-1.5">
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
                              ? 'ring-2 ring-white ring-offset-1 ring-offset-popover scale-105'
                              : 'ring-1 ring-white/15 hover:scale-105'
                          }`}
                        />
                      );
                    })}
                    <label className="ml-auto inline-flex items-center gap-1 px-2 h-6 rounded border border-border bg-background/70 text-[10px] font-mono-tabular text-foreground cursor-pointer">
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
                <p className="text-[11px] text-destructive" role="alert">
                  {formError}
                </p>
              )}
              {savedFeedback && (
                <p className="text-[11px] text-emerald-400" role="status">
                  {savedFeedback}
                </p>
              )}

              <div className="flex justify-end">
                <Button
                  type="submit"
                  size="sm"
                  data-testid="save-position-template-btn"
                  className="h-9 px-4 text-xs font-semibold"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save Preset</span>
                </Button>
              </div>
            </form>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-foreground">
                  Saved Presets ({templates.length})
                </h3>
                <span className="text-[11px] text-muted-foreground">
                  {hasSelectedPosition
                    ? 'Applies to selected & new positions'
                    : 'Applied to all new positions'}
                </span>
              </div>

              {templates.length === 0 ? (
                <div className="py-6 text-center text-xs text-muted-foreground border border-dashed border-border rounded-lg">
                  No saved presets yet. Save your current Risk %, Account Size, and Colors above.
                </div>
              ) : (
                <div className="divide-y divide-border border border-border rounded-lg overflow-hidden bg-background/60">
                  {templates.map((tpl) => {
                    const isActive = activeTemplateId === tpl.id;
                    const tplRiskUsd = tpl.accountSize * (tpl.riskPct / 100);
                    return (
                      <div
                        key={tpl.id}
                        data-testid={`position-template-row-${tpl.id}`}
                        className={`px-3 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                          isActive ? 'bg-primary/15' : 'hover:bg-accent/60'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className="w-4 h-6 rounded-sm overflow-hidden border border-border flex flex-col shrink-0"
                            aria-hidden="true"
                          >
                            <div className="flex-1" style={{ backgroundColor: tpl.profitColor }} />
                            <div className="flex-1" style={{ backgroundColor: tpl.stopColor }} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-xs font-semibold text-foreground truncate">
                                {tpl.name}
                              </span>
                              {isActive && (
                                <Badge variant="secondary" className="text-[10px] h-4 px-1.5 text-chart-1">
                                  Active
                                </Badge>
                              )}
                            </div>
                            <div className="text-[11px] font-mono-tabular text-muted-foreground truncate">
                              ${tpl.accountSize.toLocaleString()} · {tpl.riskPct}% (${tplRiskUsd.toLocaleString(undefined, { maximumFractionDigits: 2 })})
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            type="button"
                            size="xs"
                            variant={isActive ? 'default' : 'outline'}
                            data-testid={`apply-position-template-${tpl.id}`}
                            onClick={() => onApplyTemplate(tpl)}
                            className="h-7 px-3 text-xs font-medium whitespace-nowrap"
                          >
                            {isActive && <Check className="w-3 h-3" aria-hidden="true" />}
                            <span>{isActive && !hasSelectedPosition ? 'Active' : 'Apply'}</span>
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => onDeleteTemplate(tpl.id)}
                            aria-label={`Delete preset ${tpl.name}`}
                            title="Delete preset"
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </ScrollArea>

        <div className="px-4 py-3 border-t border-border bg-card/60 flex items-center justify-between gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onResetDefault}
            className="h-8 text-xs text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              Reset Default (${DEFAULT_DRAWING_DEFAULTS.position?.accountSize ?? 5000} ·{' '}
              {DEFAULT_DRAWING_DEFAULTS.position?.riskPct ?? 1}%)
            </span>
          </Button>

          <Button type="button" variant="secondary" size="sm" onClick={onClose} className="px-4 h-8 text-xs">
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
