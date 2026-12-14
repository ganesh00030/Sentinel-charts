import { useState } from 'react';
import {
  BellPlus,
  Bot,
  Check,
  Code2,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  AiChartBotResponse,
  AlertConditionType,
  BybitInterval,
  BybitKline,
  BybitTicker,
  IndicatorSettings,
} from '../../shared/types';
import { askAiChartBot } from '../lib/api';
import { formatPrice, INTERVAL_LABELS } from '../lib/format';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

interface AiChartBotPanelProps {
  open: boolean;
  symbol: string;
  interval: BybitInterval;
  priceScale: number;
  ticker?: BybitTicker;
  indicators: IndicatorSettings;
  klines: BybitKline[];
  onApplyIndicatorPatch: (
    patch: Partial<Omit<IndicatorSettings, 'smc'>> & { smcEnabled?: boolean }
  ) => void;
  onInstallCustomScript: (script: { name: string; sourceCode: string }) => void;
  onCreateAlert: (input: {
    symbol: string;
    timeframe: BybitInterval;
    conditionType: AlertConditionType;
    thresholdValue: number;
    channels: string[];
    frequency?: 'once' | 'every_time';
  }) => Promise<void> | void;
  onClose: () => void;
}

const QUICK_PROMPTS = [
  'Analyze SMC structure, key liquidity levels & order blocks right now',
  'Enable VWAP, EMA 20/50/200, and RSI 14 for intraday trend',
  'Write a custom EMA 9/21 midline script for this timeframe',
  'Suggest key breakout and sweep alert levels based on recent highs and lows',
] as const;

export function AiChartBotPanel({
  open,
  symbol,
  interval,
  priceScale,
  ticker,
  indicators,
  klines,
  onApplyIndicatorPatch,
  onInstallCustomScript,
  onCreateAlert,
  onClose,
}: AiChartBotPanelProps) {
  const [prompt, setPrompt] = useState('');
  const [lastPrompt, setLastPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AiChartBotResponse | null>(null);
  const [appliedState, setAppliedState] = useState<{
    indicators?: boolean;
    script?: boolean;
    alerts: Record<number, boolean>;
  }>({ alerts: {} });

  const runPrompt = async (text: string) => {
    const cleaned = text.trim();
    if (!cleaned) return;
    setLastPrompt(cleaned);
    setLoading(true);
    setError(null);
    setAppliedState({ alerts: {} });
    try {
      const response = await askAiChartBot({
        prompt: cleaned,
        symbol,
        interval,
        ticker,
        indicators,
        recentCandles: klines.slice(-40).map((c) => ({
          time: c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume,
        })),
      });
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI Chart Bot request failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Sentinel AI Chart Bot"
        className="w-full max-w-none sm:max-w-2xl max-h-[88dvh] top-auto bottom-0 translate-y-0 sm:top-1/2 sm:bottom-auto sm:-translate-y-1/2 bg-popover border-t sm:border border-border rounded-t-2xl sm:rounded-xl p-0 gap-0 overflow-hidden flex flex-col shadow-2xl"
      >
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-2 pb-1 bg-card/50 shrink-0">
          <div className="w-9 h-1 rounded-full bg-muted-foreground/30" />
        </div>

        <DialogHeader className="px-4 py-3 border-b border-border flex-row items-center justify-between gap-2 space-y-0 bg-card/50">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-sm font-semibold tracking-wide text-foreground truncate">
                Sentinel AI Chart Bot
              </DialogTitle>
              <p className="text-[10px] font-mono-tabular text-muted-foreground truncate mt-0.5">
                {symbol} · {INTERVAL_LABELS[interval]} · SMC Analysis, Custom Scripts &amp; Alerts
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close AI Chart Bot"
            className="text-muted-foreground hover:text-foreground shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </DialogHeader>

        <div className="p-4 overflow-y-auto overscroll-contain touch-pan-y space-y-4 flex-1">
          {/* Quick Action Chips */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {QUICK_PROMPTS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => {
                  setPrompt(q);
                  void runPrompt(q);
                }}
                className="text-left px-2.5 py-2 rounded-lg bg-background/70 border border-border hover:border-chart-2/60 text-[11px] text-foreground transition-colors cursor-pointer"
              >
                <Sparkles className="w-3 h-3 text-chart-2 inline mr-1.5" aria-hidden="true" />
                {q}
              </button>
            ))}
          </div>

          {error && (
            <div
              role="alert"
              className="text-xs text-destructive bg-destructive/10 border border-destructive/40 rounded-lg p-3 flex items-start justify-between gap-3"
            >
              <p className="leading-relaxed break-words">{error}</p>
              {lastPrompt && (
                <Button
                  type="button"
                  variant="destructive"
                  size="xs"
                  disabled={loading}
                  onClick={() => void runPrompt(lastPrompt)}
                  className="shrink-0 gap-1"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span>Retry</span>
                </Button>
              )}
            </div>
          )}

          {loading && (
            <div className="bg-background/70 border border-border rounded-lg p-4 text-xs text-chart-1 font-mono-tabular">
              Analyzing {symbol} {INTERVAL_LABELS[interval]} Bybit perpetual orderflow &amp; structure...
            </div>
          )}

          {result && !loading && (
            <div className="space-y-3">
              {/* Bias + Analysis */}
              <div className="bg-background/70 border border-border rounded-lg p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                    Technical Assessment
                  </span>
                  <Badge
                    variant="outline"
                    className={`font-mono-tabular text-[11px] font-bold ${
                      result.bias === 'Bullish'
                        ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40'
                        : result.bias === 'Bearish'
                          ? 'bg-rose-500/15 text-rose-400 border-rose-500/40'
                          : 'bg-muted text-foreground border-border'
                    }`}
                  >
                    {result.bias.toUpperCase()}
                  </Badge>
                </div>
                <p className="text-xs text-foreground leading-relaxed whitespace-pre-wrap">
                  {result.analysis}
                </p>

                {result.keyLevels.length > 0 && (
                  <div className="pt-2 border-t border-border flex flex-wrap gap-1.5">
                    {result.keyLevels.map((lvl, i) => (
                      <span
                        key={`${lvl.label}-${i}`}
                        className="px-2 py-1 rounded bg-card border border-border text-[10px] font-mono-tabular text-muted-foreground"
                      >
                        {lvl.label}:{' '}
                        <strong className="text-chart-1">
                          {formatPrice(lvl.price, priceScale)}
                        </strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* 1-Click Indicator Edits */}
              {result.indicatorPatch && Object.keys(result.indicatorPatch).length > 0 && (
                <div className="bg-background/70 border border-emerald-500/40 rounded-lg p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <SlidersHorizontal
                        className="w-3.5 h-3.5 text-emerald-400"
                        aria-hidden="true"
                      />
                      <span>Suggested Indicator Edit</span>
                    </div>
                    <div className="text-[11px] font-mono-tabular text-muted-foreground mt-0.5 truncate">
                      {Object.entries(result.indicatorPatch)
                        .map(([k, v]) => `${k}: ${v ? 'ON' : 'OFF'}`)
                        .join(' · ')}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    disabled={appliedState.indicators}
                    onClick={() => {
                      onApplyIndicatorPatch(result.indicatorPatch!);
                      setAppliedState((prev) => ({ ...prev, indicators: true }));
                    }}
                    className="bg-emerald-500/15 border border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 text-xs font-semibold shrink-0 gap-1"
                  >
                    {appliedState.indicators ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Applied</span>
                      </>
                    ) : (
                      <span>Apply</span>
                    )}
                  </Button>
                </div>
              )}

              {/* 1-Click Custom JS Indicator Install */}
              {result.customScript && (
                <div className="bg-background/70 border border-chart-2/40 rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <Code2 className="w-3.5 h-3.5 text-chart-2" aria-hidden="true" />
                      <span>Custom Script: {result.customScript.name}</span>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      disabled={appliedState.script}
                      onClick={() => {
                        onInstallCustomScript(result.customScript!);
                        setAppliedState((prev) => ({ ...prev, script: true }));
                      }}
                      className="bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold"
                    >
                      {appliedState.script ? 'Installed & Enabled' : 'Install on Chart'}
                    </Button>
                  </div>
                  <pre className="text-[10px] font-mono-tabular text-muted-foreground bg-card p-2 rounded overflow-x-auto max-h-32">
                    {result.customScript.sourceCode}
                  </pre>
                </div>
              )}

              {/* 1-Click Suggested Price Alerts */}
              {result.suggestedAlerts && result.suggestedAlerts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold tracking-wider uppercase text-chart-1">
                    Suggested Price Alerts
                  </div>
                  {result.suggestedAlerts.map((al, idx) => (
                    <div
                      key={`${al.thresholdValue}-${idx}`}
                      className="bg-background/70 border border-border rounded-lg p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-mono-tabular text-foreground">
                          {al.conditionType.replace(/_/g, ' ').toUpperCase()} @{' '}
                          <strong className="text-chart-1">
                            {formatPrice(al.thresholdValue, priceScale)}
                          </strong>
                        </div>
                        <div className="text-[11px] text-muted-foreground">{al.rationale}</div>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        disabled={appliedState.alerts[idx]}
                        onClick={async () => {
                          await onCreateAlert({
                            symbol,
                            timeframe: interval,
                            conditionType: al.conditionType,
                            thresholdValue: al.thresholdValue,
                            channels: ['in_app', 'telegram', 'fcm'],
                            frequency: 'once',
                          });
                          setAppliedState((prev) => ({
                            ...prev,
                            alerts: { ...prev.alerts, [idx]: true },
                          }));
                        }}
                        className="bg-emerald-500/15 border border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 text-[11px] font-semibold shrink-0 gap-1"
                      >
                        <BellPlus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{appliedState.alerts[idx] ? 'Synced' : 'Add Alert'}</span>
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runPrompt(prompt);
          }}
          className="p-3 border-t border-border bg-card/50 flex items-center gap-2 shrink-0"
        >
          <Input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ask AI Chart Bot (e.g. analyze SMC structure or enable VWAP + RSI)..."
            className="flex-1 h-9 bg-background border-input text-xs text-foreground"
          />
          <Button
            type="submit"
            disabled={loading || !prompt.trim()}
            className="h-9 px-3.5 bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold gap-1.5"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Ask</span>
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
