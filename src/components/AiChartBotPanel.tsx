import { useState } from 'react';
import { BellPlus, Bot, Check, Code2, RotateCcw, Send, SlidersHorizontal, Sparkles, X } from 'lucide-react';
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
  'Enable Price Heatmap, VWAP, and RSI 14 for intraday scalping',
  'Write a custom JS indicator for EMA 12/26 momentum midline',
  'Suggest high-probability breakout & breakdown price alerts',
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

  if (!open) return null;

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
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sentinel AI Chart Bot"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl bg-[#0d1118] border-t sm:border border-[#1e293b] rounded-t-2xl sm:rounded-xl overflow-hidden max-h-[86dvh] flex flex-col shadow-2xl"
      >
        <div className="px-4 py-3 border-b border-[#1a2232] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-[#10b981]/15 border border-[#10b981]/40 flex items-center justify-center">
              <Bot className="w-4 h-4 text-[#10b981]" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#f1f5f9]">
                Sentinel AI Chart Bot
              </h2>
              <p className="text-[10px] font-mono-tabular text-[#8b96a8]">
                {symbol} · {INTERVAL_LABELS[interval]} · SMC Analysis, Indicator Edits & JS Scripts
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI Chart Bot"
            className="p-1.5 text-[#8b96a8] hover:text-[#f1f5f9] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4 flex-1">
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
                className="text-left px-2.5 py-2 rounded-lg bg-[#07090e] border border-[#1a2232] hover:border-[#10b981]/60 text-[11px] text-[#cbd5e1] transition-colors cursor-pointer"
              >
                <Sparkles className="w-3 h-3 text-[#10b981] inline mr-1.5" aria-hidden="true" />
                {q}
              </button>
            ))}
          </div>

          {error && (
            <div
              role="alert"
              className="text-xs text-[#f43f5e] bg-[#f43f5e]/10 border border-[#f43f5e]/40 rounded-lg p-3 flex items-start justify-between gap-3"
            >
              <p className="leading-relaxed break-words">{error}</p>
              {lastPrompt && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void runPrompt(lastPrompt)}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#f43f5e]/20 hover:bg-[#f43f5e]/30 border border-[#f43f5e]/40 text-[#fda4af] text-[11px] font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}

          {loading && (
            <div className="bg-[#07090e] border border-[#1a2232] rounded-lg p-4 text-xs text-[#10b981] font-mono-tabular">
              Analyzing {symbol} {INTERVAL_LABELS[interval]} Bybit perpetual orderflow & structure...
            </div>
          )}

          {result && !loading && (
            <div className="space-y-3">
              {/* Bias + Analysis */}
              <div className="bg-[#07090e] border border-[#1e293b] rounded-lg p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-sentinel text-xs font-bold tracking-wider uppercase text-[#8b96a8]">
                    Technical Assessment
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-mono-tabular font-bold ${
                      result.bias === 'Bullish'
                        ? 'bg-[#10b981]/15 text-[#10b981]'
                        : result.bias === 'Bearish'
                          ? 'bg-[#f43f5e]/15 text-[#f43f5e]'
                          : 'bg-[#334155]/40 text-[#cbd5e1]'
                    }`}
                  >
                    {result.bias.toUpperCase()}
                  </span>
                </div>
                <p className="text-xs text-[#e2e8f0] leading-relaxed whitespace-pre-wrap">
                  {result.analysis}
                </p>

                {result.keyLevels.length > 0 && (
                  <div className="pt-2 border-t border-[#141c2a] flex flex-wrap gap-1.5">
                    {result.keyLevels.map((lvl, i) => (
                      <span
                        key={`${lvl.label}-${i}`}
                        className="px-2 py-1 rounded bg-[#0d1118] border border-[#1e293b] text-[10px] font-mono-tabular text-[#cbd5e1]"
                      >
                        {lvl.label}:{' '}
                        <strong className="text-[#00e0ff]">
                          {formatPrice(lvl.price, priceScale)}
                        </strong>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* 1-Click Indicator Edits */}
              {result.indicatorPatch && Object.keys(result.indicatorPatch).length > 0 && (
                <div className="bg-[#07090e] border border-[#10b981]/40 rounded-lg p-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#f1f5f9] flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-[#10b981]" aria-hidden="true" />
                      <span>Suggested Indicator Edit</span>
                    </div>
                    <div className="text-[11px] font-mono-tabular text-[#8b96a8] mt-0.5 truncate">
                      {Object.entries(result.indicatorPatch)
                        .map(([k, v]) => `${k}: ${v ? 'ON' : 'OFF'}`)
                        .join(' · ')}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={appliedState.indicators}
                    onClick={() => {
                      onApplyIndicatorPatch(result.indicatorPatch!);
                      setAppliedState((prev) => ({ ...prev, indicators: true }));
                    }}
                    className="px-3 py-1.5 rounded bg-[#10b981] text-[#07090e] text-xs font-semibold shrink-0 hover:bg-[#0ea572] disabled:opacity-60 cursor-pointer inline-flex items-center gap-1"
                  >
                    {appliedState.indicators ? (
                      <>
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Applied</span>
                      </>
                    ) : (
                      <span>Apply</span>
                    )}
                  </button>
                </div>
              )}

              {/* 1-Click Custom JS Indicator Install */}
              {result.customScript && (
                <div className="bg-[#07090e] border border-[#38bdf8]/40 rounded-lg p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[#f1f5f9] flex items-center gap-1.5">
                      <Code2 className="w-3.5 h-3.5 text-[#38bdf8]" aria-hidden="true" />
                      <span>Custom Script: {result.customScript.name}</span>
                    </div>
                    <button
                      type="button"
                      disabled={appliedState.script}
                      onClick={() => {
                        onInstallCustomScript(result.customScript!);
                        setAppliedState((prev) => ({ ...prev, script: true }));
                      }}
                      className="px-3 py-1 rounded bg-[#38bdf8] text-[#07090e] text-xs font-semibold hover:bg-[#0ea5e9] disabled:opacity-60 cursor-pointer"
                    >
                      {appliedState.script ? 'Installed & Enabled' : 'Install on Chart'}
                    </button>
                  </div>
                  <pre className="text-[10px] font-mono-tabular text-[#94a3b8] bg-[#0b0f17] p-2 rounded overflow-x-auto max-h-32">
                    {result.customScript.sourceCode}
                  </pre>
                </div>
              )}

              {/* 1-Click Suggested Price Alerts */}
              {result.suggestedAlerts && result.suggestedAlerts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-sentinel text-[11px] font-bold tracking-wider uppercase text-[#00e0ff]">
                    Suggested Price Alerts
                  </div>
                  {result.suggestedAlerts.map((al, idx) => (
                    <div
                      key={`${al.thresholdValue}-${idx}`}
                      className="bg-[#07090e] border border-[#1e293b] rounded-lg p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-mono-tabular text-[#f1f5f9]">
                          {al.conditionType.replace(/_/g, ' ').toUpperCase()} @{' '}
                          <strong className="text-[#00e0ff]">
                            {formatPrice(al.thresholdValue, priceScale)}
                          </strong>
                        </div>
                        <div className="text-[11px] text-[#8b96a8]">{al.rationale}</div>
                      </div>
                      <button
                        type="button"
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
                        className="px-2.5 py-1.5 rounded bg-[#00e0ff]/15 border border-[#00e0ff]/60 text-[#00e0ff] text-[11px] font-semibold shrink-0 hover:bg-[#00e0ff] hover:text-[#04060d] disabled:opacity-50 cursor-pointer inline-flex items-center gap-1"
                      >
                        <BellPlus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{appliedState.alerts[idx] ? 'Synced' : 'Add Alert'}</span>
                      </button>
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
          className="p-3 border-t border-[#1a2232] bg-[#07090e] flex items-center gap-2"
        >
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ask AI Chart Bot for SMC analysis, indicator edits, or JS scripts..."
            className="flex-1 bg-[#0d1118] border border-[#1e293b] rounded-lg px-3 py-2 text-xs text-[#f1f5f9] focus:outline-none focus:border-[#10b981]"
          />
          <button
            type="submit"
            disabled={loading || !prompt.trim()}
            className="px-3.5 py-2 rounded-lg bg-[#10b981] text-[#07090e] text-xs font-semibold hover:bg-[#0ea572] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Ask</span>
          </button>
        </form>
      </div>
    </div>
  );
}
