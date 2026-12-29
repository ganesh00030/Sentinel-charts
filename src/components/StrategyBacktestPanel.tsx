import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Eye,
  EyeOff,
  Play,
  Radar,
  Square,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { BybitInterval, BybitKline } from '../../shared/types';
import {
  BACKTEST_STRATEGIES,
  DEFAULT_BACKTEST_CONFIG,
  runStrategyBacktest,
  type BacktestConfig,
  type BacktestStrategyId,
  type BacktestTradeRecord,
} from '../chart/backtester';
import type { BacktestChartOverlayState } from '../chart/backtestMarkers';
import {
  formatScanIntervalLabel,
  runBatchBacktestScan,
  SCAN_DEFAULT_TIMEFRAMES,
  sortBacktestScanRows,
  summarizeScanRowsBy,
  type BacktestScanProgress,
  type BacktestScanRow,
  type BacktestScanSortKey,
} from '../chart/backtestScanner';
import { fetchKlines } from '../lib/api';
import { computeBacktestRealismAudit } from '../lib/backtestRealism';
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

export interface BacktestStrategySeed {
  strategyId: BacktestStrategyId;
  partialTpBeEnabled: boolean;
  nonce: number;
}

interface StrategyBacktestPanelProps {
  symbol: string;
  interval: BybitInterval;
  klines: BybitKline[];
  priceScale: number;
  onJumpToCandleTime?: (timeSec: number) => void;
  compact?: boolean;
  /** Live Entry/Exit/SL/TP chart overlay sync */
  showChartMarkers?: boolean;
  selectedTradeId?: string | null;
  onSelectTradeId?: (tradeId: string | null) => void;
  onOverlayChange?: (overlay: BacktestChartOverlayState | null) => void;
  /** Watchlist batch scanner inputs */
  watchlistName?: string;
  watchlistSymbols?: readonly string[];
  onSelectScanResult?: (result: {
    symbol: string;
    interval: BybitInterval;
    strategyId: BacktestStrategyId;
    partialTpBeEnabled: boolean;
  }) => void;
  /** Optional seed applied when jumping from a watchlist scan row */
  strategySeed?: BacktestStrategySeed | null;
}

type PanelViewMode = 'single' | 'scan';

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
  showChartMarkers = false,
  selectedTradeId = null,
  onSelectTradeId,
  onOverlayChange,
  watchlistName,
  watchlistSymbols,
  onSelectScanResult,
  strategySeed = null,
}: StrategyBacktestPanelProps) {
  const [viewMode, setViewMode] = useState<PanelViewMode>('single');
  const [strategyId, setStrategyId] = useState<BacktestStrategyId>(
    strategySeed?.strategyId ?? DEFAULT_BACKTEST_CONFIG.strategyId
  );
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
    strategySeed?.partialTpBeEnabled ?? DEFAULT_BACKTEST_CONFIG.partialTpBeEnabled
  );
  const [markersVisible, setMarkersVisible] = useState(showChartMarkers);
  const [appliedConfig, setAppliedConfig] = useState<BacktestConfig>({
    ...DEFAULT_BACKTEST_CONFIG,
    strategyId: strategySeed?.strategyId ?? DEFAULT_BACKTEST_CONFIG.strategyId,
    partialTpBeEnabled:
      strategySeed?.partialTpBeEnabled ?? DEFAULT_BACKTEST_CONFIG.partialTpBeEnabled,
  });

  // Watchlist batch scanner state
  const [scanTimeframes, setScanTimeframes] = useState<BybitInterval[]>(['15', '60', '240', 'D']);
  const [scanAllStrategies, setScanAllStrategies] = useState(true);
  const [scanComparePartial, setScanComparePartial] = useState(true);
  const [scanSortKey, setScanSortKey] = useState<BacktestScanSortKey>('netPnlUsd');
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<BacktestScanProgress | null>(null);
  const [scanRows, setScanRows] = useState<BacktestScanRow[]>([]);
  const scanAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setMarkersVisible(showChartMarkers);
  }, [showChartMarkers]);

  useEffect(() => {
    if (!strategySeed) return;
    setStrategyId(strategySeed.strategyId);
    setPartialTpBeEnabled(strategySeed.partialTpBeEnabled);
    setAppliedConfig((prev) => ({
      ...prev,
      strategyId: strategySeed.strategyId,
      partialTpBeEnabled: strategySeed.partialTpBeEnabled,
    }));
  }, [strategySeed?.nonce, strategySeed?.strategyId, strategySeed?.partialTpBeEnabled]);

  useEffect(() => {
    return () => {
      scanAbortRef.current?.abort();
    };
  }, []);

  const buildDraftConfig = (nextStrategyId = strategyId): BacktestConfig => ({
    strategyId: nextStrategyId,
    initialEquityUsd: Math.max(
      10,
      Number(initialEquityStr) || DEFAULT_BACKTEST_CONFIG.initialEquityUsd
    ),
    riskPerTradePct: Math.max(
      0.05,
      Math.min(25, Number(riskPctStr) || DEFAULT_BACKTEST_CONFIG.riskPerTradePct)
    ),
    leverage: Math.max(1, Math.min(100, Number(leverageStr) || DEFAULT_BACKTEST_CONFIG.leverage)),
    feeBpsPerSide: Math.max(
      0,
      Number.isFinite(Number(feeBpsStr))
        ? Number(feeBpsStr)
        : DEFAULT_BACKTEST_CONFIG.feeBpsPerSide
    ),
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
    () =>
      BACKTEST_STRATEGIES.find((s) => s.id === appliedConfig.strategyId) ?? BACKTEST_STRATEGIES[0],
    [appliedConfig.strategyId]
  );

  const summary = useMemo(
    () => runStrategyBacktest(klines, appliedConfig),
    [klines, appliedConfig]
  );
  const realismAudit = useMemo(
    () => computeBacktestRealismAudit(summary, appliedConfig),
    [summary, appliedConfig]
  );

  // Push live Entry/Exit/SL/TP markers to the chart canvas overlay when Plot is enabled
  useEffect(() => {
    if (!onOverlayChange) return;
    if (!markersVisible) {
      onOverlayChange(null);
      return;
    }
    onOverlayChange({
      symbol: symbol || 'BTCUSDT',
      interval,
      strategyId: activeStrategy.id,
      strategyName: activeStrategy.name,
      trades: summary.trades,
      selectedTradeId,
      visible: true,
    });
  }, [
    onOverlayChange,
    markersVisible,
    symbol,
    interval,
    activeStrategy.id,
    activeStrategy.name,
    summary.trades,
    selectedTradeId,
  ]);

  const handleToggleMarkers = () => {
    setMarkersVisible((prev) => {
      const next = !prev;
      if (next && onOverlayChange) {
        onOverlayChange({
          symbol: symbol || 'BTCUSDT',
          interval,
          strategyId: activeStrategy.id,
          strategyName: activeStrategy.name,
          trades: summary.trades,
          selectedTradeId,
          visible: true,
        });
      } else if (!next && onOverlayChange) {
        onOverlayChange(null);
      }
      return next;
    });
  };

  const effectiveScanSymbols = useMemo(() => {
    const clean = (watchlistSymbols ?? [])
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);
    return clean.length > 0 ? Array.from(new Set(clean)) : [symbol || 'BTCUSDT'];
  }, [watchlistSymbols, symbol]);

  const handleToggleScanTimeframe = (tf: BybitInterval) => {
    setScanTimeframes((prev) => {
      if (prev.includes(tf)) {
        return prev.length > 1 ? prev.filter((item) => item !== tf) : prev;
      }
      return [...prev, tf];
    });
  };

  const handleStartScan = async () => {
    if (scanning) {
      scanAbortRef.current?.abort();
      setScanning(false);
      return;
    }

    const controller = new AbortController();
    scanAbortRef.current = controller;
    setScanning(true);
    setScanRows([]);
    setScanProgress({
      completed: 0,
      total: effectiveScanSymbols.length * scanTimeframes.length,
      currentLabel: 'Starting scan…',
    });

    const draft = buildDraftConfig(strategyId);
    try {
      const results = await runBatchBacktestScan({
        symbols: effectiveScanSymbols,
        intervals: scanTimeframes,
        strategyIds: scanAllStrategies ? BACKTEST_STRATEGIES.map((s) => s.id) : [strategyId],
        partialTpBeModes: scanComparePartial ? [true, false] : [partialTpBeEnabled],
        baseConfig: {
          initialEquityUsd: draft.initialEquityUsd,
          riskPerTradePct: draft.riskPerTradePct,
          leverage: draft.leverage,
          feeBpsPerSide: draft.feeBpsPerSide,
          targetRr: draft.targetRr,
          trailingAtrMult: draft.trailingAtrMult,
        },
        candleLimit: 500,
        concurrency: 3,
        fetchKlinesFn: fetchKlines,
        onProgress: (p) => {
          if (!controller.signal.aborted) setScanProgress(p);
        },
        signal: controller.signal,
      });

      if (!controller.signal.aborted) {
        setScanRows(results);
      }
    } finally {
      if (scanAbortRef.current === controller) {
        scanAbortRef.current = null;
        setScanning(false);
      }
    }
  };

  const sortedScanRows = useMemo(
    () => sortBacktestScanRows(scanRows, scanSortKey),
    [scanRows, scanSortKey]
  );

  const bestByTf = useMemo(() => summarizeScanRowsBy(scanRows, 'interval'), [scanRows]);
  const bestByStrategy = useMemo(() => summarizeScanRowsBy(scanRows, 'strategyId'), [scanRows]);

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

    const toX = (idx: number) => padX + (idx / Math.max(1, pts.length - 1)) * (width - padX * 2);
    const toY = (val: number) => height - padY - ((val - minEq) / span) * (height - padY * 2);

    const polylinePoints = pts
      .map((p, idx) => `${toX(idx).toFixed(1)},${toY(p.equityUsd).toFixed(1)}`)
      .join(' ');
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
      <div className="shrink-0 rounded-lg border border-border bg-card/90 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <BarChart3 className="w-4 h-4 text-primary shrink-0" aria-hidden="true" />
            <span className="font-sentinel text-xs font-bold uppercase tracking-wider text-foreground">
              Closed-Candle Backtester
            </span>
            <Badge variant="outline" className="font-mono-tabular text-[11px]">
              {symbol || 'BTCUSDT'} · {formatScanIntervalLabel(interval)}
            </Badge>
            <span className="text-[11px] font-mono-tabular text-muted-foreground">
              {klines.length} bars
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Sub-tab switch: Single Chart vs Watchlist Scan */}
            <div className="inline-flex items-center rounded-md border border-border bg-background/70 p-0.5">
              <button
                type="button"
                data-testid="backtest-mode-single"
                onClick={() => setViewMode('single')}
                className={`px-2 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer touch-manipulation ${
                  viewMode === 'single'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Single Chart
              </button>
              <button
                type="button"
                data-testid="backtest-mode-scan"
                onClick={() => setViewMode('scan')}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold transition-colors cursor-pointer touch-manipulation ${
                  viewMode === 'scan'
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Radar className="w-3 h-3" aria-hidden="true" />
                <span>Watchlist Scan</span>
              </button>
            </div>

            {onOverlayChange && (
              <Button
                type="button"
                size="sm"
                variant={markersVisible ? 'default' : 'outline'}
                data-testid="backtest-plot-toggle"
                onClick={handleToggleMarkers}
                className="h-8 text-[11px] font-semibold gap-1.5 touch-manipulation"
              >
                {markersVisible ? (
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{markersVisible ? 'Markers ON' : 'Plot on Chart'}</span>
              </Button>
            )}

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

            {viewMode === 'single' && (
              <Button
                type="button"
                size="sm"
                onClick={handleRunBacktest}
                disabled={klines.length < 30}
                className="h-8 text-xs font-semibold gap-1.5 touch-manipulation"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Run</span>
              </Button>
            )}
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
            <Label
              htmlFor="bt-equity"
              className="text-[10px] uppercase tracking-wider text-muted-foreground"
            >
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
            <Label
              htmlFor="bt-risk"
              className="text-[10px] uppercase tracking-wider text-muted-foreground"
            >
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
            <Label
              htmlFor="bt-lev"
              className="text-[10px] uppercase tracking-wider text-muted-foreground"
            >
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
            <Label
              htmlFor="bt-rr"
              className="text-[10px] uppercase tracking-wider text-muted-foreground"
            >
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
              <Label
                htmlFor="bt-fee"
                className="text-[10px] uppercase tracking-wider text-muted-foreground"
              >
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
              <Label
                htmlFor="bt-trail"
                className="text-[10px] uppercase tracking-wider text-muted-foreground"
              >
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

      {viewMode === 'scan' ? (
        <div className="flex flex-col gap-3 shrink-0" data-testid="backtest-scanner-view">
          {/* Scanner Controls */}
          <div className="rounded-lg border border-border bg-card/90 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="font-sentinel font-bold uppercase tracking-wider text-foreground">
                  {watchlistName || 'Active Watchlist'}
                </span>
                <Badge variant="outline" className="font-mono-tabular text-[10px]">
                  {effectiveScanSymbols.length} pairs
                </Badge>
              </div>

              <Button
                type="button"
                size="sm"
                data-testid="backtest-scan-run-btn"
                variant={scanning ? 'destructive' : 'default'}
                onClick={handleStartScan}
                className="h-8 text-xs font-semibold gap-1.5 touch-manipulation"
              >
                {scanning ? (
                  <>
                    <Square className="w-3 h-3" aria-hidden="true" />
                    <span>Cancel</span>
                  </>
                ) : (
                  <>
                    <Radar className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Scan Watchlist</span>
                  </>
                )}
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 overflow-x-auto no-scrollbar">
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground mr-1">
                  TFs
                </span>
                {SCAN_DEFAULT_TIMEFRAMES.map((tf) => {
                  const active = scanTimeframes.includes(tf);
                  return (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => handleToggleScanTimeframe(tf)}
                      className={`h-7 px-2.5 rounded-md border text-[11px] font-mono-tabular font-semibold transition-colors cursor-pointer touch-manipulation ${
                        active
                          ? 'bg-primary/18 border-primary/60 text-primary'
                          : 'bg-background/60 border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {formatScanIntervalLabel(tf)}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 px-2 py-1 rounded-md border border-border bg-background/70">
                <Switch
                  id="bt-scan-all-strats"
                  checked={scanAllStrategies}
                  onCheckedChange={setScanAllStrategies}
                />
                <Label htmlFor="bt-scan-all-strats" className="text-[11px] cursor-pointer">
                  All 4 strategies
                </Label>
              </div>

              <div className="flex items-center gap-2 px-2 py-1 rounded-md border border-border bg-background/70">
                <Switch
                  id="bt-scan-partial"
                  checked={scanComparePartial}
                  onCheckedChange={setScanComparePartial}
                />
                <Label htmlFor="bt-scan-partial" className="text-[11px] cursor-pointer">
                  Compare Partial+BE
                </Label>
              </div>
            </div>

            {scanning && scanProgress && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] font-mono-tabular text-muted-foreground">
                  <span>{scanProgress.currentLabel}</span>
                  <span>
                    {scanProgress.completed} / {scanProgress.total}
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-background overflow-hidden border border-border/60">
                  <div
                    className="h-full bg-primary transition-all duration-150"
                    style={{
                      width: `${Math.min(
                        100,
                        Math.round(
                          (scanProgress.completed / Math.max(1, scanProgress.total)) * 100
                        )
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Best TF / Strategy Summary */}
          {scanRows.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="rounded-lg border border-border bg-card/90 p-2.5 space-y-1.5">
                <div className="text-[10px] font-sentinel font-bold uppercase tracking-wider text-muted-foreground">
                  Ranked by Timeframe
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {bestByTf.slice(0, 4).map((item) => (
                    <div
                      key={item.key}
                      className="rounded border border-border/70 bg-background/60 px-2 py-1.5 text-[10px] font-mono-tabular"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-foreground">{item.label}</span>
                        <span
                          className={
                            item.totalPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }
                        >
                          {formatSignedUsd(item.totalPnlUsd)}
                        </span>
                      </div>
                      <div className="text-muted-foreground">
                        PF {item.avgProfitFactor.toFixed(2)} · {item.totalTrades}T
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border border-border bg-card/90 p-2.5 space-y-1.5">
                <div className="text-[10px] font-sentinel font-bold uppercase tracking-wider text-muted-foreground">
                  Ranked by Strategy
                </div>
                <div className="space-y-1">
                  {bestByStrategy.slice(0, 4).map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between rounded border border-border/70 bg-background/60 px-2 py-1 text-[10px] font-mono-tabular gap-2"
                    >
                      <span className="truncate font-semibold text-foreground">{item.label}</span>
                      <span className="shrink-0 text-muted-foreground">
                        PF {item.avgProfitFactor.toFixed(2)}
                      </span>
                      <span
                        className={`shrink-0 font-semibold ${
                          item.totalPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatSignedUsd(item.totalPnlUsd)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Sortable Leaderboard */}
          <div className="rounded-lg border border-border bg-card/90 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-sentinel font-bold uppercase tracking-wider text-muted-foreground">
                Scan Leaderboard ({sortedScanRows.length})
              </span>
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {(
                  [
                    ['netPnlUsd', 'P&L'],
                    ['profitFactor', 'PF'],
                    ['winRatePct', 'Win%'],
                    ['maxDrawdownPct', 'Min DD'],
                    ['totalTrades', 'Trades'],
                  ] as Array<[BacktestScanSortKey, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setScanSortKey(key)}
                    className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer touch-manipulation ${
                      scanSortKey === key
                        ? 'bg-primary/18 border-primary/60 text-primary'
                        : 'border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {sortedScanRows.length === 0 ? (
              <div className="h-36 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-md px-4 text-center">
                {scanning
                  ? 'Fetching closed candles and evaluating strategies…'
                  : 'Click "Scan Watchlist" to compare pairs, timeframes, and strategies using your current risk & R:R settings.'}
              </div>
            ) : (
              <div className="w-full overflow-auto rounded-md border border-border/70 bg-background/50 max-h-[420px]">
                <table className="w-full text-left border-collapse text-[11px] font-mono-tabular whitespace-nowrap">
                  <thead className="sticky top-0 z-10 bg-card border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="py-1.5 px-2">Pair</th>
                      <th className="py-1.5 px-2">TF</th>
                      <th className="py-1.5 px-2">Strategy</th>
                      <th className="py-1.5 px-2">P+BE</th>
                      <th className="py-1.5 px-2">T</th>
                      <th className="py-1.5 px-2">Win%</th>
                      <th className="py-1.5 px-2">PF</th>
                      <th className="py-1.5 px-2">DD</th>
                      <th className="py-1.5 px-2 text-right">Net P&L</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {sortedScanRows.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => {
                          if (row.error) return;
                          setStrategyId(row.strategyId);
                          setPartialTpBeEnabled(row.partialTpBeEnabled);
                          setMarkersVisible(true);
                          setViewMode('single');
                          onSelectScanResult?.({
                            symbol: row.symbol,
                            interval: row.interval,
                            strategyId: row.strategyId,
                            partialTpBeEnabled: row.partialTpBeEnabled,
                          });
                        }}
                        className={
                          row.error
                            ? 'opacity-50'
                            : 'cursor-pointer hover:bg-accent/50 transition-colors'
                        }
                      >
                        <td className="py-1.5 px-2 font-sentinel font-bold text-foreground">
                          {row.symbol.replace('USDT', '')}
                        </td>
                        <td className="py-1.5 px-2">{formatScanIntervalLabel(row.interval)}</td>
                        <td className="py-1.5 px-2 max-w-[140px] truncate">{row.strategyName}</td>
                        <td className="py-1.5 px-2 text-muted-foreground">
                          {row.partialTpBeEnabled ? 'ON' : 'OFF'}
                        </td>
                        <td className="py-1.5 px-2">{row.error ? '—' : row.totalTrades}</td>
                        <td className="py-1.5 px-2">
                          {row.error ? '—' : `${row.winRatePct.toFixed(0)}%`}
                        </td>
                        <td
                          className={`py-1.5 px-2 ${
                            !row.error && row.profitFactor >= 1.5
                              ? 'text-emerald-400'
                              : !row.error && row.profitFactor < 1
                                ? 'text-rose-400'
                                : 'text-foreground'
                          }`}
                        >
                          {row.error ? 'ERR' : row.profitFactor.toFixed(2)}
                        </td>
                        <td className="py-1.5 px-2 text-rose-400">
                          {row.error ? '—' : `-${row.maxDrawdownPct.toFixed(1)}%`}
                        </td>
                        <td
                          className={`py-1.5 px-2 text-right font-semibold ${
                            row.error
                              ? 'text-muted-foreground'
                              : row.netPnlUsd >= 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                          }`}
                        >
                          {row.error ? row.error.slice(0, 14) : formatSignedUsd(row.netPnlUsd)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : klines.length < 30 ? (
        <div className="rounded-lg border border-border bg-card/60 p-6 text-center text-xs text-muted-foreground">
          Need at least 30 closed candles to evaluate causal strategy indicators ({klines.length}{' '}
          loaded).
        </div>
      ) : (
        <>
          {/* 6 KPI Cards */}
          <div className="shrink-0 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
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

          {/* Backtest Realism Audit Strip */}
          <div
            data-testid="backtest-realism-audit"
            className={`rounded-lg border px-3 py-2 text-[10.5px] font-mono-tabular flex flex-wrap items-center justify-between gap-2 ${
              realismAudit.auditGrade === 'PASS'
                ? 'border-emerald-500/35 bg-emerald-500/[0.06] text-emerald-200'
                : 'border-amber-500/35 bg-amber-500/[0.06] text-amber-200'
            }`}
          >
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-bold uppercase tracking-wider">
                Realism Audit: {realismAudit.auditGrade}
              </span>
              <span>Next-Candle Fill: ON</span>
              <span>RT Fee: {realismAudit.roundTripFeeBps.toFixed(1)} bps</span>
              <span>Slip Est: -${realismAudit.estimatedSlippageCostUsd.toFixed(2)}</span>
              <span>Funding Est: -${realismAudit.estimatedFundingDragUsd.toFixed(2)}</span>
              <span>Adj Net: {formatSignedUsd(realismAudit.adjustedNetPnlUsd)}</span>
              <span>Worst Streak: {realismAudit.worstLosingStreak}</span>
              <span>Avg R: {realismAudit.avgRMultiple >= 0 ? '+' : ''}{realismAudit.avgRMultiple.toFixed(2)}R</span>
            </div>
            {realismAudit.warnings.length > 0 && (
              <span className="text-[10px] text-amber-300/90">
                {realismAudit.warnings.join(' · ')}
              </span>
            )}
          </div>

          {/* Trade Ledger (Full Width, Expanded) + Equity Curve Below */}
          <div className="flex flex-col gap-3 shrink-0">
            <div className="w-full rounded-lg border border-border bg-card/90 p-3 flex flex-col shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] mb-2">
                <span className="font-sentinel font-bold uppercase tracking-wider text-muted-foreground">
                  Trade Ledger ({summary.totalTrades})
                </span>
                {onJumpToCandleTime && summary.totalTrades > 0 && (
                  <span className="text-[10px] text-muted-foreground">
                    Tap any trade to highlight & jump to entry bar
                  </span>
                )}
              </div>

              {tradesDesc.length === 0 ? (
                <div className="h-36 flex items-center justify-center text-xs text-muted-foreground border border-dashed border-border rounded-md">
                  No signals triggered in current {klines.length}-bar window. Try another strategy
                  or timeframe.
                </div>
              ) : (
                <div
                  className={`w-full overflow-auto rounded-md border border-border/70 bg-background/50 ${
                    compact ? 'max-h-[480px]' : 'max-h-[460px]'
                  }`}
                >
                  <table className="w-full text-left border-collapse text-[11px] font-mono-tabular whitespace-nowrap">
                    <thead className="sticky top-0 z-10 bg-card border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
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
                        const isSelected = selectedTradeId === trade.id;
                        return (
                          <tr
                            key={trade.id}
                            onClick={() => {
                              setMarkersVisible(true);
                              onSelectTradeId?.(trade.id);
                              onJumpToCandleTime?.(trade.entryTimeSec);
                            }}
                            className={`transition-colors ${
                              isSelected
                                ? 'bg-primary/15 ring-1 ring-inset ring-primary/40'
                                : onJumpToCandleTime
                                  ? 'cursor-pointer hover:bg-accent/50'
                                  : ''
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
                            <td className="py-1.5 px-2">
                              {formatPrice(trade.entryPrice, priceScale)}
                            </td>
                            <td className="py-1.5 px-2">
                              {formatPrice(trade.exitPrice, priceScale)}
                            </td>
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

            <div className="w-full rounded-lg border border-border bg-card/90 p-3 flex flex-col justify-between shrink-0">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] mb-2">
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
                    className="w-full h-44 rounded-md bg-background/60 border border-border/60"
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
          </div>
        </>
      )}
    </div>
  );
}
