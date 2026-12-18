import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Play, TrendingDown, TrendingUp } from 'lucide-react';
import type { BybitInterval, BybitKline } from '../../shared/types';
import {
  BACKTEST_STRATEGIES,
  DEFAULT_BACKTEST_CONFIG,
  runStrategyBacktest,
  type BacktestConfig,
  type BacktestStrategyId,
  type BacktestTradeRecord,
} from '../chart/backtester';
import { formatPrice } from '../lib/format';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

interface StrategyBacktestPanelProps {
  symbol: string;
  interval: BybitInterval;
  klines: BybitKline[];
  priceScale: number;
  onJumpToCandleTime?: (timeSec: number) => void;
  compact?: boolean;
}

function formatTradeTime(timeSec: number): string {
  if (!Number.isFinite(timeSec) || timeSec <= 0) return '—';
  const d = new Date(timeSec * 1000);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

function formatReasonLabel(reason: BacktestTradeRecord['reason']): string {
  switch (reason) {
    case 'take_profit':
      return 'TP';
    case 'stop_loss':
      return 'SL';
    case 'breakeven':
      return 'BE';
    case 'trailing_stop':
      return 'TRAIL';
    case 'end_of_data':
      return 'EOD';
    default:
      return reason;
  }
}

function formatSignedUsd(value: number): string {
  if (!Number.isFinite(value)) return '$0.00';
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  return `${sign}$${Math.abs(value).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function StrategyBacktestPanel({
  symbol,
  interval,
  klines,
  priceScale,
  onJumpToCandleTime,
  compact = false,
}: StrategyBacktestPanelProps) {
  const [strategyId, setStrategyId] = useState<BacktestStrategyId>(DEFAULT_BACKTEST_CONFIG.strategyId);
  const [initialEquityStr, setInitialEquityStr] = useState(
    String(DEFAULT_BACKTEST_CONFIG.initialEquityUsd)
  );
  const [riskPctStr, setRiskPctStr] = useState(String(DEFAULT_BACKTEST_CONFIG.riskPerTradePct));
  const [leverageStr, setLeverageStr] = useState(String(DEFAULT_BACKTEST_CONFIG.leverage));
  const [feeBpsStr, setFeeBpsStr] = useState(String(DEFAULT_BACKTEST_CONFIG.feeBpsPerSide));
  const [targetRrStr, setTargetRrStr] = useState(String(DEFAULT_BACKTEST_CONFIG.targetRr));
  const [trailingAtrStr, setTrailingAtrStr] = useState(
    String(DEFAULT_BACKTEST_CONFIG.trailingAtrMult)
  );
  const [partialTpBeEnabled, setPartialTpBeEnabled] = useState(
    DEFAULT_BACKTEST_CONFIG.partialTpBeEnabled
  );

  const [appliedConfig, setAppliedConfig] = useState<BacktestConfig>(DEFAULT_BACKTEST_CONFIG);

  const buildDraftConfig = (nextStrategyId = strategyId): BacktestConfig => ({
    strategyId: nextStrategyId,
    initialEquityUsd: Math.max(10, Number(initialEquityStr) || DEFAULT_BACKTEST_CONFIG.initialEquityUsd),
    riskPerTradePct: Math.max(0.05, Math.min(25, Number(riskPctStr) || DEFAULT_BACKTEST_CONFIG.riskPerTradePct)),
    leverage: Math.max(1, Math.min(100, Number(leverageStr) || DEFAULT_BACKTEST_CONFIG.leverage)),
    feeBpsPerSide: Math.max(0, Number.isFinite(Number(feeBpsStr)) ? Number(feeBpsStr) : DEFAULT_BACKTEST_CONFIG.feeBpsPerSide),
    targetRr: Math.max(0.5, Math.min(20, Number(targetRrStr) || DEFAULT_BACKTEST_CONFIG.targetRr)),
    partialTpBeEnabled,
    trailingAtrMult: Math.max(0, Number(trailingAtrStr) || 0),
  });

  useEffect(() => {
    setAppliedConfig((prev) => ({
      ...prev,
      strategyId,
      partialTpBeEnabled,
    }));
  }, [strategyId, partialTpBeEnabled]);

  const handleRunBacktest = () => {
    setAppliedConfig(buildDraftConfig(strategyId));
  };

  const activeStrategy = useMemo(
    () => BACKTEST_STRATEGIES.find((s) => s.id === appliedConfig.strategyId) ?? BACKTEST_STRATEGIES[0],
    [appliedConfig.strategyId]
  );

  const summary = useMemo(
    () => runStrategyBacktest(klines, appliedConfig),
    [klines, appliedConfig]
  );

  const equitySvg = useMemo(() => {
    const pts = summary.equityCurve;
    if (pts.length < 2) return null;
    const width = 640;
    const height = 152;
    const padX = 10;
    const padY = 14;
    const values = pts.map((p) => p.equityUsd);
    const minEq = Math.min(...values, summary.initialEquityUsd);
    const maxEq = Math.max(...values, summary.initialEquityUsd);
    const span = Math.max(1e-6, maxEq - minEq);

    const toX = (idx: number) =>
      padX + (idx / Math.max(1, pts.length - 1)) * (width - padX * 2);
    const toY = (val: number) =>
      height - padY - ((val - minEq) / span) * (height - padY * 2);

    const polylinePoints = pts.map((p, idx) => `${toX(idx).toFixed(1)},${toY(p.equityUsd).toFixed(1)}`).join(' ');
    const baselineY = toY(summary.initialEquityUsd);
    const areaPath = [
      `M ${toX(0).toFixed(1)} ${(height - padY).toFixed(1)}`,
      ...pts.map((p, idx) => `L ${toX(idx).toFixed(1)} ${toY(p.equityUsd).toFixed(1)}`),
      `L ${toX(pts.length - 1).toFixed(1)} ${(height - padY).toFixed(1)}`,
      'Z',
    ].join(' ');

    return {
      width,
      height,
      polylinePoints,
      areaPath,
      baselineY,
      minEq,
      maxEq,
      positive: summary.netPnlUsd >= 0,
    };
  }, [summary]);

  const tradesDesc = useMemo(() => [...summary.trades].reverse(), [summary.trades]);

  return (
    <div
      data-testid="strategy-backtest-panel"
      className={`flex flex-col gap-3 bg-background text-foreground ${
        compact ? 'p-3 overflow-y-auto h-full' : 'p-1'
      }`}
    >
      {/* Header & Controls */}
      <div className="rounded-lg border border-border bg-card/90 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <BarChart3 className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
            <span className="font-sentinel text-xs font-bold uppercase tracking-wider text-foreground">
              Closed-Candle Backtester
            </span>
            <Badge variant="outline" className="font-mono-tabular text-[11px]">
              {symbol || 'BTCUSDT'} · {interval}
            </Badge>
            <span className="text-[11px] font-mono-tabular text-muted-foreground">
              {klines.length} bars (Signal i → Entry i+1 Open)
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 px-2 py-1 rounded-md border border-border bg-background/70">
              <Switch
                id="bt-partial-tp-be"
                checked={partialTpBeEnabled}
                onCheckedChange={setPartialTpBeEnabled}
              />
              <Label htmlFor="bt-partial-tp-be" className="text-[11px] cursor-pointer">
                50% Partial @ 1R + BE
              </Label>
            </div>

            <Button
              type="button"
              size="sm"
              onClick={handleRunBacktest}
              disabled={klines.length < 30}
              className="h-8 text-xs font-semibold gap-1.5"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Run Backtest</span>
            </Button>
          </div>
        </div>

        {/* Strategy & Parameter Inputs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 items-end">
          <div className="col-span-2 sm:col-span-4 lg:col-span-2 space-y-1">
            <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">
              Strategy (Non-Repainting)
            </Label>
            <Select
              value={strategyId}
              onValueChange={(val) => {
                if (val) setStrategyId(val as BacktestStrategyId);
              }}
            >
              <SelectTrigger size="sm" className="w-full h-8 text-xs">
                <SelectValue>{activeStrategy.name}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {BACKTEST_STRATEGIES.map((s) => (
                  <SelectItem key={s.id} value={s.id} className="text-xs">
                    {s.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label htmlFor="bt-equity" className="text-[10px] uppercase tracking-wider text-muted-foreground">
              Equity ($)
            </Label>
            <Input
              id="bt-equity"
              type="number"
              min="10"
              step="100"
              value={initialEquityStr}
              onChange={(e) => setInitialEquityStr(e.target.value)}
              className="h-8 text-xs font-mono-tabular"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="bt-risk" className="text-[10px] uppercase tracking-wider text-muted-foreground">
              Risk (%)
            </Label>
            <Input
              id="bt-risk"
              type="number"
              min="0.1"
              max="25"
              step="0.25"
              value={riskPctStr}
              onChange={(e) => setRiskPctStr(e.target.value)}
              className="h-8 text-xs font-mono-tabular"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="bt-lev" className="text-[10px] uppercase tracking-wider text-muted-foreground">
              Leverage (x)
            </Label>
            <Input
              id="bt-lev"
              type="number"
              min="1"
              max="100"
              step="1"
              value={leverageStr}
              onChange={(e) => setLeverageStr(e.target.value)}
              className="h-8 text-xs font-mono-tabular"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="bt-rr" className="text-[10px] uppercase tracking-wider text-muted-foreground">
              Target R:R
            </Label>
            <Input
              id="bt-rr"
              type="number"
              min="0.5"
              max="20"
              step="0.25"
              value={targetRrStr}
              onChange={(e) => setTargetRrStr(e.target.value)}
              className="h-8 text-xs font-mono-tabular"
            />
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <div className="space-y-1">
              <Label htmlFor="bt-fee" className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Fee bps
              </Label>
              <Input
                id="bt-fee"
                type="number"
                min="0"
                step="0.5"
                value={feeBpsStr}
                onChange={(e) => setFeeBpsStr(e.target.value)}
                className="h-8 text-xs font-mono-tabular px-2"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="bt-trail" className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Trail ATR
              </Label>
              <Input
                id="bt-trail"
                type="number"
                min="0"
                step="0.25"
                value={trailingAtrStr}
                onChange={(e) => setTrailingAtrStr(e.target.value)}
                className="h-8 text-xs font-mono-tabular px-2"
              />
            </div>
          </div>
        </div>

        <p className="text-[11px] text-muted-foreground">{activeStrategy.description}</p>
      </div>

      {klines.length < 30 ? (
        <div className="rounded-lg border border-border bg-card/60 p-6 text-center text-xs text-muted-foreground">
          Need at least 30 closed candles to evaluate causal strategy indicators ({klines.length} loaded).
        </div>
      ) : (
        <>
          {/* 6 KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            <div className="rounded-lg border border-border bg-card/90 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Net P&L
              </div>
              <div
                className={`text-sm font-bold font-mono-tabular mt-0.5 ${
                  summary.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatSignedUsd(summary.netPnlUsd)}
              </div>
              <div className="text-[10px] font-mono-tabular text-muted-foreground">
                {summary.returnPct >= 0 ? '+' : ''}
                {summary.returnPct.toFixed(2)}%
              </div>
            </div>

            <div className="rounded-lg border border-border bg-card/90 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Win Rate
              </div>
              <div className="text-sm font-bold font-mono-tabular text-foreground mt-0.5">
                {summary.winRatePct.toFixed(1)}%
              </div>
              <div className="text-[10px] font-mono-tabular text-muted-foreground">
                {summary.wins}W / {summary.losses}L
              </div>
            </div>

            <div className="rounded-lg border border-border bg-card/90 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Profit Factor
              </div>
              <div
                className={`text-sm font-bold font-mono-tabular mt-0.5 ${
                  summary.profitFactor >= 1.5
                    ? 'text-emerald-400'
                    : summary.profitFactor >= 1
                      ? 'text-foreground'
                      : 'text-rose-400'
                }`}
              >
                {summary.profitFactor.toFixed(2)}
              </div>
              <div className="text-[10px] font-mono-tabular text-muted-foreground">
                Eq ${summary.finalEquityUsd.toFixed(0)}
              </div>
            </div>

            <div className="rounded-lg border border-border bg-card/90 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Max Drawdown
              </div>
              <div className="text-sm font-bold font-mono-tabular text-rose-400 mt-0.5">
                -{summary.maxDrawdownPct.toFixed(2)}%
              </div>
              <div className="text-[10px] font-mono-tabular text-muted-foreground">
                Peak-to-trough
              </div>
            </div>

            <div className="rounded-lg border border-border bg-card/90 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Expectancy
              </div>
              <div
                className={`text-sm font-bold font-mono-tabular mt-0.5 ${
                  summary.expectancyUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatSignedUsd(summary.expectancyUsd)}
              </div>
              <div className="text-[10px] font-mono-tabular text-muted-foreground">
                Avg / trade
              </div>
            </div>

            <div className="rounded-lg border border-border bg-card/90 px-3 py-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                Total Trades
              </div>
              <div className="text-sm font-bold font-mono-tabular text-foreground mt-0.5">
                {summary.totalTrades}
              </div>
              <div className="text-[10px] font-mono-tabular text-muted-foreground">
                {summary.candlesEvaluated} candles
              </div>
            </div>
          </div>

          {/* Equity Curve + Clickable Trade Ledger */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-5 rounded-lg border border-border bg-card/90 p-3 flex flex-col justify-between">
              <div className="flex items-center justify-between text-[11px] mb-2">
                <span className="font-sentinel font-bold uppercase tracking-wider text-muted-foreground">
                  Equity Curve
                </span>
                <span className="font-mono-tabular text-foreground">
                  ${summary.initialEquityUsd.toLocaleString()} → $
                  {summary.finalEquityUsd.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </span>
              </div>

              {equitySvg ? (
                <div className="space-y-1.5">
                  <svg
                    viewBox={`0 0 ${equitySvg.width} ${equitySvg.height}`}
                    className="w-full h-36 rounded-md bg-background/60 border border-border/60"
                    role="img"
                    aria-label="Backtest equity curve"
                  >
                    <defs>
                      <linearGradient id="bt-eq-grad" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="0%"
                          stopColor={equitySvg.positive ? '#10b981' : '#f43f5e'}
                          stopOpacity="0.28"
                        />
                        <stop
                          offset="100%"
                          stopColor={equitySvg.positive ? '#10b981' : '#f43f5e'}
                          stopOpacity="0.02"
                        />
                      </linearGradient>
                    </defs>
                    <line
                      x1="10"
                      x2={equitySvg.width - 10}
                      y1={equitySvg.baselineY}
                      y2={equitySvg.baselineY}
                      stroke="currentColor"
                      strokeOpacity="0.22"
                      strokeDasharray="4 4"
                      strokeWidth="1"
                    />
                    <path d={equitySvg.areaPath} fill="url(#bt-eq-grad)" />
                    <polyline
                      fill="none"
                      stroke={equitySvg.positive ? '#10b981' : '#f43f5e'}
                      strokeWidth="2.2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      points={equitySvg.polylinePoints}
                    />
                  </svg>
                  <div className="flex items-center justify-between text-[10px] font-mono-tabular text-muted-foreground">
                    <span>Low: ${equitySvg.minEq.toFixed(0)}</span>
                    <span>High: ${equitySvg.maxEq.toFixed(0)}</span>
                  </div>
                </div>
              ) : (
                <div className="h-36 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-md">
                  No equity changes recorded.
                </div>
              )}
            </div>

            <div className="lg:col-span-7 rounded-lg border border-border bg-card/90 p-3 flex flex-col min-h-0">
              <div className="flex items-center justify-between text-[11px] mb-2">
                <span className="font-sentinel font-bold uppercase tracking-wider text-muted-foreground">
                  Trade Ledger ({summary.totalTrades})
                </span>
                {onJumpToCandleTime && summary.totalTrades > 0 && (
                  <span className="text-[10px] text-muted-foreground">
                    Click any trade to jump chart to entry bar
                  </span>
                )}
              </div>

              {tradesDesc.length === 0 ? (
                <div className="h-36 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-md">
                  No signals triggered in current {klines.length}-bar window. Try another strategy or timeframe.
                </div>
              ) : (
                <div className="max-h-56 overflow-y-auto rounded-md border border-border/70 bg-background/50">
                  <table className="w-full text-left border-collapse text-[11px] font-mono-tabular">
                    <thead className="sticky top-0 bg-card border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th className="py-1.5 px-2">Side</th>
                        <th className="py-1.5 px-2">Entry</th>
                        <th className="py-1.5 px-2">Exit</th>
                        <th className="py-1.5 px-2">R-Mult</th>
                        <th className="py-1.5 px-2">Net P&L</th>
                        <th className="py-1.5 px-2">Reason</th>
                        <th className="py-1.5 px-2 text-right">Time (UTC)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {tradesDesc.map((trade) => {
                        const win = trade.netPnlUsd >= 0;
                        return (
                          <tr
                            key={trade.id}
                            onClick={() => onJumpToCandleTime?.(trade.entryTimeSec)}
                            className={`transition-colors ${
                              onJumpToCandleTime ? 'cursor-pointer hover:bg-accent/50' : ''
                            }`}
                          >
                            <td className="py-1.5 px-2 font-sentinel font-bold">
                              <span
                                className={`inline-flex items-center gap-1 ${
                                  trade.side === 'Buy' ? 'text-emerald-400' : 'text-rose-400'
                                }`}
                              >
                                {trade.side === 'Buy' ? (
                                  <TrendingUp className="w-3 h-3" aria-hidden="true" />
                                ) : (
                                  <TrendingDown className="w-3 h-3" aria-hidden="true" />
                                )}
                                {trade.side === 'Buy' ? 'LONG' : 'SHORT'}
                              </span>
                            </td>
                            <td className="py-1.5 px-2">{formatPrice(trade.entryPrice, priceScale)}</td>
                            <td className="py-1.5 px-2">{formatPrice(trade.exitPrice, priceScale)}</td>
                            <td
                              className={`py-1.5 px-2 ${
                                trade.rMultiple >= 0 ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {trade.rMultiple >= 0 ? '+' : ''}
                              {trade.rMultiple.toFixed(2)}R
                            </td>
                            <td
                              className={`py-1.5 px-2 font-semibold ${
                                win ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {formatSignedUsd(trade.netPnlUsd)}
                            </td>
                            <td className="py-1.5 px-2">
                              <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                                {formatReasonLabel(trade.reason)}
                                {trade.partialTpHit ? '+P' : ''}
                              </Badge>
                            </td>
                            <td className="py-1.5 px-2 text-right text-muted-foreground">
                              {formatTradeTime(trade.entryTimeSec)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
