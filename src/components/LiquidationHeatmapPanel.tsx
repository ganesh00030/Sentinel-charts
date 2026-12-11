import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  Camera,
  Check,
  ChevronDown,
  Maximize2,
  Minus,
  Move,
  Plus,
  RefreshCw,
  Ruler,
  Search,
  Send,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  DEFAULT_HEATMAP_ALERT_CONFIG,
  type AlertLogRecord,
  type BybitPerpInstrument,
  type CoinglassHeatmapModel,
  type CoinglassHeatmapRange,
  type CoinglassHeatmapScope,
  type HeatmapAlertConfig,
  type HeatmapAlertTriggerMode,
  type LiquidationHeatmapResponse,
  type UserProfile,
} from '../../shared/types';
import {
  fetchHeatmapAlertConfig,
  fetchLiquidationHeatmap,
  getAccessToken,
  saveHeatmapAlertConfig,
  testHeatmapAlert,
} from '../lib/api';

type HeatmapPaletteKey = 'viridis' | 'inferno' | 'plasma' | 'cyan';
type HeatmapLensKey = 'heat' | 'cluster';
type HeatmapToolKey = 'pan' | 'measure';

interface LiquidationHeatmapPanelProps {
  activeSymbol: string;
  instruments: BybitPerpInstrument[];
  compact?: boolean;
  user?: UserProfile | null;
  alertLogs?: AlertLogRecord[];
  onOpenAuth?: () => void;
}

const RANGE_OPTIONS: Array<{ value: CoinglassHeatmapRange; label: string }> = [
  { value: '12h', label: '12 hour' },
  { value: '24h', label: '24 hour' },
  { value: '3d', label: '3 day' },
  { value: '7d', label: '7 day' },
  { value: '30d', label: '30 day' },
  { value: '90d', label: '90 day' },
  { value: '1y', label: '1 year' },
];

const PROXIMITY_OPTIONS = [0.15, 0.35, 0.5, 1.0, 1.5];
const COOLDOWN_OPTIONS = [5, 15, 30, 60];
const DEFAULT_HEATMAP_TICKERS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'] as const;

const PALETTE_META: Record<
  HeatmapPaletteKey,
  { label: string; bg: string; gradientCss: string; stops: Array<[number, number, number]> }
> = {
  viridis: {
    label: 'Viridis',
    bg: '#1c082d',
    gradientCss:
      'linear-gradient(90deg, #2d114d 0%, #3b528b 32%, #21918c 60%, #5ec962 82%, #fde725 100%)',
    stops: [
      [28, 8, 45],
      [68, 1, 84],
      [59, 82, 139],
      [33, 145, 140],
      [94, 201, 98],
      [253, 231, 37],
    ],
  },
  inferno: {
    label: 'Inferno',
    bg: '#12071d',
    gradientCss:
      'linear-gradient(90deg, #1b0c41 0%, #781c6d 35%, #cf4446 65%, #fb9b06 85%, #fcffa4 100%)',
    stops: [
      [18, 7, 29],
      [66, 10, 104],
      [147, 38, 103],
      [221, 81, 58],
      [252, 165, 10],
      [252, 255, 164],
    ],
  },
  plasma: {
    label: 'Plasma',
    bg: '#110633',
    gradientCss:
      'linear-gradient(90deg, #0d0887 0%, #7e03a8 35%, #cc4778 65%, #f89540 85%, #f0f921 100%)',
    stops: [
      [17, 6, 51],
      [83, 2, 163],
      [169, 35, 150],
      [229, 107, 93],
      [253, 195, 40],
      [240, 249, 33],
    ],
  },
  cyan: {
    label: 'Sentinel',
    bg: '#060c1a',
    gradientCss:
      'linear-gradient(90deg, #071326 0%, #0b3a66 35%, #008bb5 65%, #00e0ff 88%, #e0fcff 100%)',
    stops: [
      [6, 12, 26],
      [11, 40, 82],
      [10, 96, 148],
      [0, 168, 214],
      [0, 224, 255],
      [224, 252, 255],
    ],
  },
};

function samplePalette(palette: HeatmapPaletteKey, tRaw: number): string {
  const stops = PALETTE_META[palette].stops;
  const t = Math.max(0, Math.min(1, tRaw));
  const scaled = t * (stops.length - 1);
  const idx = Math.min(stops.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = stops[idx];
  const b = stops[idx + 1];
  const r = Math.round(a[0] + (b[0] - a[0]) * frac);
  const g = Math.round(a[1] + (b[1] - a[1]) * frac);
  const bl = Math.round(a[2] + (b[2] - a[2]) * frac);
  return `rgb(${r},${g},${bl})`;
}

function formatUsdCompact(val: number, withDollar = false): string {
  const abs = Math.abs(val);
  const prefix = withDollar ? '$' : '';
  if (abs >= 1e9) return `${prefix}${(val / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${prefix}${(val / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${prefix}${(val / 1e3).toFixed(1)}K`;
  return `${prefix}${val.toFixed(0)}`;
}

function tickSizeToDecimals(tickSize?: number | string): number | null {
  if (tickSize === undefined || tickSize === null) return null;
  const num = typeof tickSize === 'number' ? tickSize : Number(tickSize);
  if (!Number.isFinite(num) || num <= 0) return null;
  if (num >= 1) return 0;
  // Handle both decimal strings and scientific notation (e.g. 1e-5)
  const raw = num.toFixed(10).replace(/0+$/, '');
  const dot = raw.indexOf('.');
  return dot < 0 ? 0 : Math.min(8, raw.length - dot - 1);
}

function formatHeatmapPrice(price: number, tickDecimals?: number | null): string {
  if (!Number.isFinite(price)) return '—';
  if (typeof tickDecimals === 'number' && tickDecimals >= 0 && tickDecimals <= 8) {
    if (price >= 1000 && tickDecimals <= 1) {
      return price.toLocaleString('en-US', {
        minimumFractionDigits: tickDecimals,
        maximumFractionDigits: tickDecimals,
      });
    }
    if (price >= 1000) {
      return price.toLocaleString('en-US', {
        minimumFractionDigits: Math.min(2, tickDecimals),
        maximumFractionDigits: Math.min(2, tickDecimals),
      });
    }
    return price.toFixed(tickDecimals);
  }
  if (price >= 1000) return Math.round(price).toLocaleString('en-US');
  if (price >= 100) return price.toFixed(2);
  if (price >= 1) return price.toFixed(3);
  if (price >= 0.01) return price.toFixed(5);
  return price.toFixed(6);
}

function formatUpdatedClock(tsMs: number): string {
  const d = new Date(tsMs);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function formatAxisTime(sec: number, range: CoinglassHeatmapRange): string {
  const d = new Date(sec * 1000);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  if (range === '30d' || range === '90d' || range === '1y') {
    return `${mm}/${dd}`;
  }
  if (d.getHours() === 0 && d.getMinutes() < 30) {
    return `${mm}/${dd} 00:00`;
  }
  return `${hh}:${min}`;
}

function extractCoinLabel(symbol: string): string {
  const clean = symbol.trim().toUpperCase();
  return clean.replace(/(USDT|USDC|USD|BUSD|PERP)$/i, '') || clean || 'BTC';
}

export function LiquidationHeatmapPanel({
  activeSymbol,
  instruments,
  compact = false,
  user = null,
  alertLogs = [],
  onOpenAuth,
}: LiquidationHeatmapPanelProps) {
  const [selectedSymbol, setSelectedSymbol] = useState<string>(activeSymbol || 'BTCUSDT');
  const [model, setModel] = useState<CoinglassHeatmapModel>('model1');
  const [scope, setScope] = useState<CoinglassHeatmapScope>('coin');
  const [range, setRange] = useState<CoinglassHeatmapRange>('24h');
  const [lens, setLens] = useState<HeatmapLensKey>('heat');
  const [palette, setPalette] = useState<HeatmapPaletteKey>('viridis');
  const [tool, setTool] = useState<HeatmapToolKey>('pan');
  const [minIntensityPct, setMinIntensityPct] = useState<number>(0);
  const [maxIntensityPct, setMaxIntensityPct] = useState<number>(100);
  const [showCandles, setShowCandles] = useState<boolean>(true);
  const [showMaxBadges, setShowMaxBadges] = useState<boolean>(true);
  const [showGrid, setShowGrid] = useState<boolean>(true);
  const [displayMenuOpen, setDisplayMenuOpen] = useState<boolean>(false);
  const [displayMenuPos, setDisplayMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [coinPickerOpen, setCoinPickerOpen] = useState<boolean>(false);
  const [coinPickerPos, setCoinPickerPos] = useState<{ top: number; left: number } | null>(null);
  const [coinSearch, setCoinSearch] = useState<string>('');

  const [data, setData] = useState<LiquidationHeatmapResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // 24h Automatic Liquidation Heatmap Alerts state
  const [alertConfig, setAlertConfig] = useState<HeatmapAlertConfig>(DEFAULT_HEATMAP_ALERT_CONFIG);
  const [alertsLoading, setAlertsLoading] = useState<boolean>(false);
  const [alertsSaving, setAlertsSaving] = useState<boolean>(false);
  const [alertsTesting, setAlertsTesting] = useState<boolean>(false);
  const [alertsNotice, setAlertsNotice] = useState<string | null>(null);
  const [alertsError, setAlertsError] = useState<string | null>(null);
  const [telegramHeatmapTopic, setTelegramHeatmapTopic] = useState<{
    threadId: number;
    topicName: string;
  } | null>(null);
  const [telegramServerConfigured, setTelegramServerConfigured] = useState<boolean>(false);

  const [zoomX, setZoomX] = useState<number>(1);
  const [panX, setPanX] = useState<number>(0);
  const [zoomY, setZoomY] = useState<number>(1);
  const [panY, setPanY] = useState<number>(0);

  const [hoverInfo, setHoverInfo] = useState<{
    xPx: number;
    yPx: number;
    price: number;
    time: number;
    liqUsd: number;
  } | null>(null);

  const [measureBox, setMeasureBox] = useState<{
    startX: number;
    startY: number;
    endX: number;
    endY: number;
    startPrice: number;
    endPrice: number;
  } | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const autoAlertsSectionRef = useRef<HTMLElement | null>(null);
  const coinPickerRef = useRef<HTMLDivElement | null>(null);
  const coinPickerBtnRef = useRef<HTMLButtonElement | null>(null);
  const displayMenuRef = useRef<HTMLDivElement | null>(null);
  const displayBtnRef = useRef<HTMLButtonElement | null>(null);
  const dragStateRef = useRef<{
    mode: 'pan' | 'measure';
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    startPrice: number;
  } | null>(null);
  const activeTouchesRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchStartRef = useRef<{ dist: number; zoomX: number; zoomY: number } | null>(null);
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 680, h: 420 });

  const selectedInstrument = useMemo(
    () => instruments.find((i) => i.symbol === selectedSymbol) ?? null,
    [instruments, selectedSymbol]
  );
  const priceDecimals = useMemo(
    () => tickSizeToDecimals(selectedInstrument?.tickSize),
    [selectedInstrument]
  );

  useEffect(() => {
    if (activeSymbol) {
      setSelectedSymbol((prev) => (prev === activeSymbol ? prev : activeSymbol));
    }
  }, [activeSymbol]);

  const computeClampedPopoverPos = useCallback(
    (btn: HTMLElement | null, menuWidth: number, menuHeight: number) => {
      if (!btn || typeof window === 'undefined') return { top: 64, left: 8 };
      const rect = btn.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const margin = 8;
      // Prefer right-aligned when button sits on the right half, otherwise left-aligned
      const preferLeft = rect.left + menuWidth <= vw - margin ? rect.left : rect.right - menuWidth;
      const left = Math.max(margin, Math.min(vw - menuWidth - margin, preferLeft));
      const belowTop = rect.bottom + 6;
      const top =
        belowTop + menuHeight <= vh - margin
          ? belowTop
          : Math.max(margin, rect.top - menuHeight - 6);
      return { top, left };
    },
    []
  );

  // Close popovers on outside click / Escape / viewport resize
  useEffect(() => {
    if (!coinPickerOpen && !displayMenuOpen) return;
    const onDocPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (coinPickerOpen && coinPickerRef.current && target && !coinPickerRef.current.contains(target)) {
        setCoinPickerOpen(false);
      }
      if (displayMenuOpen && displayMenuRef.current && target && !displayMenuRef.current.contains(target)) {
        setDisplayMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCoinPickerOpen(false);
        setDisplayMenuOpen(false);
      }
    };
    const onViewportChange = () => {
      if (displayMenuOpen && displayBtnRef.current) {
        setDisplayMenuPos(computeClampedPopoverPos(displayBtnRef.current, 184, 176));
      }
      if (coinPickerOpen && coinPickerBtnRef.current) {
        setCoinPickerPos(computeClampedPopoverPos(coinPickerBtnRef.current, 196, 240));
      }
    };
    document.addEventListener('mousedown', onDocPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    return () => {
      document.removeEventListener('mousedown', onDocPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
    };
  }, [coinPickerOpen, computeClampedPopoverPos, displayMenuOpen]);

  const loadHeatmap = useCallback(
    async (forceRefresh = false, silent = false) => {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const res = await fetchLiquidationHeatmap({
          symbol: selectedSymbol,
          model,
          scope,
          range,
          refresh: forceRefresh,
        });
        setData(res);
        setError(null);
      } catch (err) {
        if (!silent) {
          setError(err instanceof Error ? err.message : 'Unable to load liquidation heatmap');
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [selectedSymbol, model, scope, range]
  );

  useEffect(() => {
    void loadHeatmap(false, false);
  }, [loadHeatmap]);

  // Keep heatmap updated automatically every 30s while open
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadHeatmap(false, true);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [loadHeatmap]);

  // Hydrate 24h Auto-Alerts config from server when signed in
  useEffect(() => {
    const token = getAccessToken();
    if (!user || !token) return;
    let cancelled = false;
    setAlertsLoading(true);
    fetchHeatmapAlertConfig(token)
      .then((res) => {
        if (cancelled) return;
        setAlertConfig(res.heatmapAlertConfig);
        setTelegramHeatmapTopic(res.telegramHeatmapTopic);
        setTelegramServerConfigured(res.telegramServerConfigured);
      })
      .catch(() => {
        // non-fatal
      })
      .finally(() => {
        if (!cancelled) setAlertsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user]);

  const persistAlertConfig = useCallback(
    async (next: HeatmapAlertConfig, feedback?: string) => {
      setAlertConfig(next);
      setAlertsError(null);
      const token = getAccessToken();
      if (!user || !token) {
        setAlertsError('Sign in to activate 24/7 automatic alerts across Push, In-App & Telegram.');
        return;
      }
      setAlertsSaving(true);
      try {
        const res = await saveHeatmapAlertConfig(token, next);
        setAlertConfig(res.heatmapAlertConfig);
        setTelegramHeatmapTopic(res.telegramHeatmapTopic);
        setTelegramServerConfigured(res.telegramServerConfigured);
        if (feedback) {
          setAlertsNotice(feedback);
          window.setTimeout(() => {
            setAlertsNotice((prev) => (prev === feedback ? null : prev));
          }, 3500);
        }
      } catch (err) {
        setAlertsError(err instanceof Error ? err.message : 'Failed to save heatmap alert settings');
      } finally {
        setAlertsSaving(false);
      }
    },
    [user]
  );

  const handleTestHeatmapAlerts = useCallback(async () => {
    setAlertsError(null);
    const token = getAccessToken();
    if (!user || !token) {
      onOpenAuth?.();
      return;
    }
    setAlertsTesting(true);
    try {
      const res = await testHeatmapAlert(token, selectedSymbol, 'both');
      const channels = Array.from(
        new Set(res.logs.flatMap((l) => l.deliveredChannels ?? []))
      );
      const msg =
        res.logs.length > 0
          ? `Sent 24h Max Short & Max Long test alerts (${channels.join(', ') || 'in_app'})`
          : 'No 24h liquidation levels available yet to test.';
      setAlertsNotice(msg);
      window.setTimeout(() => {
        setAlertsNotice((prev) => (prev === msg ? null : prev));
      }, 4500);
      // Refresh topic status in case Telegram auto-created the Liquidation Heatmap topic
      fetchHeatmapAlertConfig(token)
        .then((cfgRes) => {
          setTelegramHeatmapTopic(cfgRes.telegramHeatmapTopic);
          setTelegramServerConfigured(cfgRes.telegramServerConfigured);
        })
        .catch(() => {});
    } catch (err) {
      setAlertsError(err instanceof Error ? err.message : 'Failed to send test heatmap alert');
    } finally {
      setAlertsTesting(false);
    }
  }, [onOpenAuth, selectedSymbol, user]);

  useEffect(() => {
    setZoomX(1);
    setPanX(0);
    setZoomY(1);
    setPanY(0);
    setMeasureBox(null);
  }, [selectedSymbol, range, model, scope]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const syncRect = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) {
        setCanvasSize((prev) => {
          const nextW = Math.floor(r.width);
          const nextH = Math.floor(r.height);
          return prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH };
        });
      }
    };
    syncRect();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 40 && rect.height > 40) {
        const nextW = Math.floor(rect.width);
        const nextH = Math.floor(rect.height);
        setCanvasSize((prev) =>
          prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }
        );
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [compact]);

  const gridLookup = useMemo(() => {
    if (!data) return null;
    const cols = Math.max(1, data.candlesticks.length);
    const rows = Math.max(1, data.yAxis.length);
    const grid = new Float64Array(cols * rows);
    for (const [x, y, val] of data.matrix) {
      if (x >= 0 && x < cols && y >= 0 && y < rows) {
        grid[y * cols + x] = val;
      }
    }
    return { cols, rows, grid };
  }, [data]);

  const recentHeatmapLogs = useMemo(
    () =>
      alertLogs
        .filter(
          (l) =>
            l.alertId === 'heatmap_24h_max_short' ||
            l.alertId === 'heatmap_24h_max_long' ||
            /24h\s+Heatmap\s+·\s+Max\s+(Short|Long)\s+Liq/i.test(l.message)
        )
        .slice(0, 6),
    [alertLogs]
  );

  const coinOptions = useMemo(() => {
    const q = coinSearch.trim().toUpperCase();
    const base =
      instruments.length > 0
        ? instruments.filter((i) => i.quoteCoin === 'USDT')
        : [
            { symbol: 'BTCUSDT', baseCoin: 'BTC' },
            { symbol: 'ETHUSDT', baseCoin: 'ETH' },
            { symbol: 'SOLUSDT', baseCoin: 'SOL' },
            { symbol: 'BNBUSDT', baseCoin: 'BNB' },
            { symbol: 'XRPUSDT', baseCoin: 'XRP' },
            { symbol: 'DOGEUSDT', baseCoin: 'DOGE' },
          ];
    return base
      .filter((i) => !q || i.symbol.includes(q) || i.baseCoin.includes(q))
      .slice(0, 40);
  }, [instruments, coinSearch]);

  const getPlotMetrics = useCallback(() => {
    const samplePrice = data?.currentPrice ?? 50000;
    const sampleTextLen = formatHeatmapPrice(samplePrice, priceDecimals).length;
    const rightAxisW = Math.max(compact ? 64 : 74, sampleTextLen * 6.5 + 16);
    const bottomAxisH = 24;
    const plotW = Math.max(40, canvasSize.w - rightAxisW);
    const plotH = Math.max(40, canvasSize.h - bottomAxisH);
    if (!data || data.yAxis.length < 2) {
      return {
        rightAxisW,
        bottomAxisH,
        plotW,
        plotH,
        yMin: 0,
        yMax: 1,
        startCol: 0,
        endCol: 1,
      };
    }
    const baseYMin = data.yAxis[0];
    const baseYMax = data.yAxis[data.yAxis.length - 1];
    const ySpan = (baseYMax - baseYMin) / zoomY;
    const yCenter = (baseYMax + baseYMin) * 0.5 + panY * (baseYMax - baseYMin);
    const yMin = yCenter - ySpan * 0.5;
    const yMax = yCenter + ySpan * 0.5;

    const totalCols = Math.max(1, data.candlesticks.length);
    const visibleCols = totalCols / zoomX;
    const centerCol = totalCols * 0.5 + panX * totalCols;
    const startCol = Math.max(0, Math.min(totalCols - visibleCols, centerCol - visibleCols * 0.5));
    const endCol = startCol + visibleCols;

    return { rightAxisW, bottomAxisH, plotW, plotH, yMin, yMax, startCol, endCol };
  }, [canvasSize, compact, data, panX, panY, priceDecimals, zoomX, zoomY]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const { w, h } = canvasSize;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { rightAxisW, bottomAxisH, plotW, plotH, yMin, yMax, startCol, endCol } =
      getPlotMetrics();

    ctx.fillStyle = PALETTE_META[palette].bg;
    ctx.fillRect(0, 0, plotW, plotH);

    ctx.fillStyle = '#0c0f16';
    ctx.fillRect(plotW, 0, rightAxisW, h);
    ctx.fillRect(0, plotH, w, bottomAxisH);

    if (!data || !gridLookup || data.yAxis.length < 2 || data.candlesticks.length < 1) {
      return;
    }

    const priceToY = (price: number) =>
      plotH - ((price - yMin) / Math.max(1e-9, yMax - yMin)) * plotH;
    const colToX = (colIdx: number) =>
      ((colIdx - startCol) / Math.max(1e-6, endCol - startCol)) * plotW;

    const cols = gridLookup.cols;
    const rows = gridLookup.rows;
    const colSpan = Math.max(1e-6, endCol - startCol);
    const cellW = Math.ceil(plotW / colSpan) + 0.6;
    const priceStep = (data.yAxis[rows - 1] - data.yAxis[0]) / (rows - 1);
    const cellH = Math.max(
      1.5,
      Math.ceil((priceStep / Math.max(1e-9, yMax - yMin)) * plotH) + 0.6
    );

    const minThresh = (minIntensityPct / 100) * data.maxCellValue;
    const maxThresh = Math.max(minThresh + 1e-6, (maxIntensityPct / 100) * data.maxCellValue);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, plotH);
    ctx.clip();

    const cStart = Math.max(0, Math.floor(startCol));
    const cEnd = Math.min(cols - 1, Math.ceil(endCol));

    for (let y = 0; y < rows; y += 1) {
      const price = data.yAxis[y];
      if (price < yMin - priceStep || price > yMax + priceStep) continue;
      const py = priceToY(price) - cellH * 0.5;

      for (let x = cStart; x <= cEnd; x += 1) {
        const val = gridLookup.grid[y * cols + x];
        if (val <= 0 || val < minThresh) continue;

        const normRaw =
          (Math.min(val, maxThresh) - minThresh) / Math.max(1e-6, maxThresh - minThresh);
        const norm = lens === 'cluster' ? Math.pow(normRaw, 1.35) : Math.pow(normRaw, 0.72);
        if (norm < 0.04) continue;

        ctx.fillStyle = samplePalette(palette, norm);
        ctx.fillRect(colToX(x), py, cellW, cellH);
      }
    }

    const tickCount = compact ? 6 : 9;
    const tickStep = (yMax - yMin) / tickCount;
    if (showGrid) {
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 1;
      for (let i = 1; i < tickCount; i += 1) {
        const py = Math.round(priceToY(yMin + i * tickStep)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, py);
        ctx.lineTo(plotW, py);
        ctx.stroke();
      }
    }

    if (showCandles) {
      const candleW = Math.max(1.5, Math.min(7, (plotW / colSpan) * 0.62));
      for (let x = cStart; x <= cEnd; x += 1) {
        const c = data.candlesticks[x];
        if (!c) continue;
        const cx = colToX(x + 0.5);
        const isUp = c.close >= c.open;
        const color = isUp ? '#10b981' : '#ef4444';
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 1;

        const yHigh = priceToY(c.high);
        const yLow = priceToY(c.low);
        const yOpen = priceToY(c.open);
        const yClose = priceToY(c.close);

        ctx.beginPath();
        ctx.moveTo(cx, yHigh);
        ctx.lineTo(cx, yLow);
        ctx.stroke();

        const bodyTop = Math.min(yOpen, yClose);
        const bodyH = Math.max(1.2, Math.abs(yClose - yOpen));
        ctx.fillRect(cx - candleW * 0.5, bodyTop, candleW, bodyH);
      }
    }

    const curY = Math.round(priceToY(data.currentPrice)) + 0.5;
    if (curY >= 0 && curY <= plotH) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, curY);
      ctx.lineTo(plotW, curY);
      ctx.stroke();
      ctx.restore();
    }

    const drawLevelGuideLine = (yPx: number, color: string) => {
      if (yPx < 2 || yPx > plotH - 2) return;
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      const snappedY = Math.round(yPx) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, snappedY);
      ctx.lineTo(plotW, snappedY);
      ctx.stroke();
      ctx.restore();
    };

    const drawCalloutPill = (
      text: string,
      yPx: number,
      bgColor: string,
      textColor = '#ffffff'
    ) => {
      ctx.font = '600 10px Inter, system-ui, sans-serif';
      const textW = ctx.measureText(text).width;
      const pillW = Math.min(plotW - 16, textW + 14);
      const pillH = 20;
      const px = 8;
      const maxPillY = plotH - pillH - 44; // keep clear of floating bottom zoom controls
      const py = Math.max(6, Math.min(maxPillY, yPx - pillH * 0.5));

      ctx.fillStyle = bgColor;
      ctx.beginPath();
      ctx.roundRect(px, py, pillW, pillH, 4);
      ctx.fill();

      ctx.fillStyle = textColor;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(text, px + 7, py + pillH * 0.5 + 0.5, pillW - 14);
    };

    if (showMaxBadges) {
      const yShortRaw = data.maxShortLevel ? priceToY(data.maxShortLevel.price) : null;
      const yLongRaw = data.maxLongLevel ? priceToY(data.maxLongLevel.price) : null;

      if (yShortRaw !== null) {
        drawLevelGuideLine(yShortRaw, 'rgba(244, 63, 94, 0.55)');
      }
      if (yLongRaw !== null) {
        drawLevelGuideLine(yLongRaw, 'rgba(16, 185, 129, 0.55)');
      }

      let yShortPill = yShortRaw;
      let yLongPill = yLongRaw;
      if (
        yShortPill !== null &&
        yLongPill !== null &&
        Math.abs(yLongPill - yShortPill) < 24
      ) {
        yShortPill -= 12;
        yLongPill += 12;
      }

      if (data.maxShortLevel && yShortPill !== null && yShortRaw !== null && yShortRaw >= 6 && yShortRaw <= plotH - 6) {
        drawCalloutPill(
          `Max Short · ${formatHeatmapPrice(data.maxShortLevel.price, priceDecimals)} · ${formatUsdCompact(data.maxShortLevel.valueUsd, true)}`,
          yShortPill,
          'rgba(225, 29, 72, 0.94)',
          '#ffffff'
        );
      }
      if (data.maxLongLevel && yLongPill !== null && yLongRaw !== null && yLongRaw >= 6 && yLongRaw <= plotH - 6) {
        drawCalloutPill(
          `Max Long · ${formatHeatmapPrice(data.maxLongLevel.price, priceDecimals)} · ${formatUsdCompact(data.maxLongLevel.valueUsd, true)}`,
          yLongPill,
          'rgba(16, 185, 129, 0.94)',
          '#04130d'
        );
      }
    }

    if (measureBox) {
      const rx = Math.min(measureBox.startX, measureBox.endX);
      const ry = Math.min(measureBox.startY, measureBox.endY);
      const rw = Math.abs(measureBox.endX - measureBox.startX);
      const rh = Math.abs(measureBox.endY - measureBox.startY);
      const diff = measureBox.endPrice - measureBox.startPrice;
      const pct = measureBox.startPrice > 0 ? (diff / measureBox.startPrice) * 100 : 0;
      const isUp = diff >= 0;

      ctx.fillStyle = isUp ? 'rgba(16, 185, 129, 0.16)' : 'rgba(244, 63, 94, 0.16)';
      ctx.strokeStyle = isUp ? '#10b981' : '#f43f5e';
      ctx.lineWidth = 1;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx + 0.5, ry + 0.5, rw, rh);

      const label = `${diff >= 0 ? '+' : '-'}${formatHeatmapPrice(Math.abs(diff), priceDecimals)} (${
        pct >= 0 ? '+' : ''
      }${pct.toFixed(2)}%)`;
      ctx.font = '600 10px ui-monospace, monospace';
      const lw = ctx.measureText(label).width + 12;
      const lx = Math.max(4, Math.min(plotW - lw - 4, rx + rw * 0.5 - lw * 0.5));
      const ly = Math.max(4, ry - 22);
      ctx.fillStyle = isUp ? '#059669' : '#e11d48';
      ctx.beginPath();
      ctx.roundRect(lx, ly, lw, 18, 4);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(label, lx + lw * 0.5, ly + 9.5);
    }

    if (
      hoverInfo &&
      hoverInfo.xPx >= 0 &&
      hoverInfo.xPx <= plotW &&
      hoverInfo.yPx >= 0 &&
      hoverInfo.yPx <= plotH
    ) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(hoverInfo.xPx, 0);
      ctx.lineTo(hoverInfo.xPx, plotH);
      ctx.moveTo(0, hoverInfo.yPx);
      ctx.lineTo(plotW, hoverInfo.yPx);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();

    ctx.strokeStyle = 'rgba(148,163,184,0.16)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotW + 0.5, 0);
    ctx.lineTo(plotW + 0.5, plotH);
    ctx.moveTo(0, plotH + 0.5);
    ctx.lineTo(plotW, plotH + 0.5);
    ctx.stroke();

    // Resolve non-overlapping Y positions for highlighted right-axis tags first
    const tagQueue: Array<{ price: number; y: number; bg: string; fg: string; priority: number }> = [];
    const curTagY = priceToY(data.currentPrice);
    if (curTagY >= 8 && curTagY <= plotH - 8) {
      tagQueue.push({
        price: data.currentPrice,
        y: curTagY,
        bg: '#f8fafc',
        fg: '#0b0e14',
        priority: 0,
      });
    }
    if (showMaxBadges && data.maxShortLevel) {
      const sy = priceToY(data.maxShortLevel.price);
      if (sy >= 8 && sy <= plotH - 8) {
        tagQueue.push({
          price: data.maxShortLevel.price,
          y: sy,
          bg: '#e11d48',
          fg: '#ffffff',
          priority: 1,
        });
      }
    }
    if (showMaxBadges && data.maxLongLevel) {
      const ly = priceToY(data.maxLongLevel.price);
      if (ly >= 8 && ly <= plotH - 8) {
        tagQueue.push({
          price: data.maxLongLevel.price,
          y: ly,
          bg: '#10b981',
          fg: '#04130d',
          priority: 2,
        });
      }
    }

    // Separate colliding highlighted tags while keeping currentPrice anchored
    const placedTags: Array<{ price: number; y: number; bg: string; fg: string }> = [];
    for (const tag of tagQueue) {
      let resolvedY = Math.max(10, Math.min(plotH - 10, tag.y));
      for (const prev of placedTags) {
        if (Math.abs(resolvedY - prev.y) < 19) {
          resolvedY = resolvedY <= prev.y ? prev.y - 19 : prev.y + 19;
        }
      }
      resolvedY = Math.max(10, Math.min(plotH - 10, resolvedY));
      placedTags.push({ price: tag.price, y: resolvedY, bg: tag.bg, fg: tag.fg });
    }

    // Draw muted axis tick labels ONLY when clear of every highlighted tag
    ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (let i = 1; i < tickCount; i += 1) {
      const price = yMin + i * tickStep;
      const py = priceToY(price);
      if (py <= 10 || py >= plotH - 10) continue;
      if (placedTags.some((t) => Math.abs(t.y - py) < 16)) continue;
      ctx.fillText(formatHeatmapPrice(price, priceDecimals), plotW + 6, py, rightAxisW - 10);
    }

    // Draw highlighted Y-axis tags (maxShort / maxLong first, then currentPrice on top)
    for (let i = placedTags.length - 1; i >= 0; i -= 1) {
      const tag = placedTags[i];
      ctx.fillStyle = tag.bg;
      ctx.beginPath();
      ctx.roundRect(plotW + 2, tag.y - 9, rightAxisW - 4, 18, 3);
      ctx.fill();
      ctx.fillStyle = tag.fg;
      ctx.font = '700 10px ui-monospace, SFMono-Regular, monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatHeatmapPrice(tag.price, priceDecimals), plotW + 6, tag.y + 0.5, rightAxisW - 10);
    }

    const xTicks = compact ? 4 : 7;
    ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace';
    ctx.fillStyle = '#8b96a8';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < xTicks; i += 1) {
      const frac = (i + 0.5) / xTicks;
      const col = Math.max(
        0,
        Math.min(cols - 1, Math.round(startCol + frac * (endCol - startCol)))
      );
      const candle = data.candlesticks[col];
      if (!candle) continue;
      const tx = colToX(col + 0.5);
      if (tx > 26 && tx < plotW - 26) {
        ctx.fillText(formatAxisTime(candle.time, range), tx, plotH + bottomAxisH * 0.5 + 1);
      }
    }
  }, [
    canvasSize,
    compact,
    data,
    getPlotMetrics,
    gridLookup,
    hoverInfo,
    lens,
    maxIntensityPct,
    measureBox,
    minIntensityPct,
    palette,
    priceDecimals,
    range,
    showCandles,
    showGrid,
    showMaxBadges,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!data) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { plotW, plotH, yMin, yMax } = getPlotMetrics();
    if (x > plotW || y > plotH) return;

    activeTouchesRef.current.set(e.pointerId, { x, y });
    e.currentTarget.setPointerCapture(e.pointerId);

    // 2-finger pinch-to-zoom on touch screens
    if (activeTouchesRef.current.size === 2) {
      const pts = Array.from(activeTouchesRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      pinchStartRef.current = { dist: Math.max(10, dist), zoomX, zoomY };
      dragStateRef.current = null;
      return;
    }

    const startPrice = yMax - (y / plotH) * (yMax - yMin);
    dragStateRef.current = {
      mode: tool,
      startX: x,
      startY: y,
      origPanX: panX,
      origPanY: panY,
      startPrice,
    };
    if (tool === 'measure') {
      setMeasureBox({
        startX: x,
        startY: y,
        endX: x,
        endY: y,
        startPrice,
        endPrice: startPrice,
      });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!data || !gridLookup) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { plotW, plotH, yMin, yMax, startCol, endCol } = getPlotMetrics();

    if (activeTouchesRef.current.has(e.pointerId)) {
      activeTouchesRef.current.set(e.pointerId, { x, y });
    }

    if (activeTouchesRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(activeTouchesRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const ratio = dist / pinchStartRef.current.dist;
      setZoomX(Math.max(1, Math.min(6, pinchStartRef.current.zoomX * ratio)));
      setZoomY(Math.max(1, Math.min(4, pinchStartRef.current.zoomY * ratio)));
      return;
    }

    const drag = dragStateRef.current;
    if (drag) {
      if (drag.mode === 'pan') {
        const dxFrac = (x - drag.startX) / Math.max(1, plotW);
        const dyFrac = (y - drag.startY) / Math.max(1, plotH);
        setPanX(Math.max(-0.5, Math.min(0.5, drag.origPanX - dxFrac / zoomX)));
        setPanY(Math.max(-0.5, Math.min(0.5, drag.origPanY + dyFrac / zoomY)));
      } else {
        const clampedX = Math.max(0, Math.min(plotW, x));
        const clampedY = Math.max(0, Math.min(plotH, y));
        const endPrice = yMax - (clampedY / plotH) * (yMax - yMin);
        setMeasureBox({
          startX: drag.startX,
          startY: drag.startY,
          endX: clampedX,
          endY: clampedY,
          startPrice: drag.startPrice,
          endPrice,
        });
      }
      return;
    }

    if (x < 0 || x > plotW || y < 0 || y > plotH) {
      setHoverInfo(null);
      return;
    }

    const price = yMax - (y / plotH) * (yMax - yMin);
    const colIdx = Math.max(
      0,
      Math.min(
        gridLookup.cols - 1,
        Math.floor(startCol + (x / plotW) * (endCol - startCol))
      )
    );
    const baseYMin = data.yAxis[0];
    const baseYMax = data.yAxis[data.yAxis.length - 1];
    const rowIdx = Math.max(
      0,
      Math.min(
        gridLookup.rows - 1,
        Math.round(
          ((price - baseYMin) / Math.max(1e-9, baseYMax - baseYMin)) * (gridLookup.rows - 1)
        )
      )
    );

    const candle = data.candlesticks[colIdx];
    const liqUsd = gridLookup.grid[rowIdx * gridLookup.cols + colIdx] ?? 0;
    setHoverInfo({
      xPx: x,
      yPx: y,
      price,
      time: candle?.time ?? Math.floor(Date.now() / 1000),
      liqUsd,
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    activeTouchesRef.current.delete(e.pointerId);
    if (activeTouchesRef.current.size < 2) {
      pinchStartRef.current = null;
    }
    dragStateRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setZoomX((z) => Math.max(1, Math.min(6, z * factor)));
    setZoomY((z) => Math.max(1, Math.min(4, z * factor)));
  };

  const handleScreenshot = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `${extractCoinLabel(selectedSymbol)}-liquidation-heatmap-${range}.png`;
    a.click();
  };

  const coinLabel = data?.coin ?? extractCoinLabel(selectedSymbol);
  const maxLevelForBars = Math.max(
    1,
    ...(data?.aboveLevels.map((l) => l.valueUsd) ?? [0]),
    ...(data?.belowLevels.map((l) => l.valueUsd) ?? [0])
  );

  const minIntensityVal = data ? (minIntensityPct / 100) * data.maxCellValue : 0;
  const maxIntensityVal = data ? (maxIntensityPct / 100) * data.maxCellValue : 0;
  const isCurrentSymbolTracked = alertConfig.symbols.includes(selectedSymbol);
  const lockCanvasTouch = tool === 'measure' || zoomX > 1.02 || zoomY > 1.02;

  const toggleAlertChannel = (ch: 'in_app' | 'telegram' | 'fcm') => {
    const has = alertConfig.channels.includes(ch);
    const nextChannels = has
      ? alertConfig.channels.filter((c) => c !== ch)
      : [...alertConfig.channels, ch];
    if (nextChannels.length === 0) return;
    void persistAlertConfig({ ...alertConfig, channels: nextChannels }, 'Alert channels updated');
  };

  const toggleSymbolInAutoAlerts = (sym: string) => {
    const exists = alertConfig.symbols.includes(sym);
    const nextSymbols = exists
      ? alertConfig.symbols.filter((s) => s !== sym)
      : [...alertConfig.symbols, sym];
    if (nextSymbols.length === 0) return;
    void persistAlertConfig(
      { ...alertConfig, symbols: nextSymbols },
      exists ? `Removed ${extractCoinLabel(sym)} from 24h auto-alerts` : `Tracking ${extractCoinLabel(sym)} 24h liquidation levels`
    );
  };

  return (
    <div
      data-testid="coinglass-heatmap-panel"
      className="flex-1 flex flex-col min-h-0 min-w-0 bg-[#0b0e14] text-[#e6edf3] overflow-y-auto"
    >
      {/* Top Header: Title + Model 1/2/3 + Pair/Coin + Coin Selector */}
      <div className="px-3 py-2.5 border-b border-[#1c2331] bg-[#0e121a] space-y-2 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm sm:text-base font-bold tracking-tight text-[#f8fafc] truncate">
              {coinLabel} Liquidation Heatmap
            </h2>
            <button
              type="button"
              onClick={() =>
                autoAlertsSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
              }
              className={`px-2 py-0.5 rounded-md text-[10px] font-semibold inline-flex items-center gap-1 border transition-colors cursor-pointer shrink-0 ${
                alertConfig.enabled
                  ? 'bg-[#10b981]/15 border-[#10b981]/45 text-[#34d399]'
                  : 'bg-[#151a24] border-[#263044] text-[#94a3b8] hover:text-[#e6edf3]'
              }`}
              title="Jump to 24h Automatic Liquidation Alerts"
            >
              {alertConfig.enabled ? (
                <BellRing className="w-3 h-3" aria-hidden="true" />
              ) : (
                <Bell className="w-3 h-3" aria-hidden="true" />
              )}
              <span>24h Alerts {alertConfig.enabled ? 'ON' : 'OFF'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Model 1 / Model 2 / Model 3 */}
            <div
              role="group"
              aria-label="Liquidation heatmap model"
              className="inline-flex items-center p-0.5 rounded-lg bg-[#151a24] border border-[#242d3e]"
            >
              {(['model1', 'model2', 'model3'] as const).map((m, idx) => {
                const active = model === m;
                return (
                  <button
                    key={m}
                    type="button"
                    data-testid={`heatmap-${m}`}
                    onClick={() => setModel(m)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#f1f5f9] text-[#0b0e14] shadow-sm'
                        : 'text-[#94a3b8] hover:text-[#e6edf3]'
                    }`}
                  >
                    Model {idx + 1}
                  </button>
                );
              })}
            </div>

            {/* Pair / Coin Toggle */}
            <div
              role="group"
              aria-label="Pair or Coin aggregation"
              className="inline-flex items-center p-0.5 rounded-lg bg-[#151a24] border border-[#242d3e]"
            >
              {(['pair', 'coin'] as const).map((s) => {
                const active = scope === s;
                return (
                  <button
                    key={s}
                    type="button"
                    data-testid={`heatmap-scope-${s}`}
                    onClick={() => setScope(s)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold capitalize transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#f1f5f9] text-[#0b0e14] shadow-sm'
                        : 'text-[#94a3b8] hover:text-[#e6edf3]'
                    }`}
                  >
                    {s}
                  </button>
                );
              })}
            </div>

            {/* Coin / Pair Dropdown */}
            <div ref={coinPickerRef} className="relative">
              <button
                ref={coinPickerBtnRef}
                type="button"
                data-testid="heatmap-coin-picker"
                onClick={() => {
                  setDisplayMenuOpen(false);
                  const next = !coinPickerOpen;
                  if (next) {
                    setCoinPickerPos(computeClampedPopoverPos(coinPickerBtnRef.current, 196, 240));
                  }
                  setCoinPickerOpen(next);
                }}
                className="h-7 px-2.5 rounded-lg bg-[#151a24] border border-[#242d3e] hover:border-[#384660] text-xs font-bold text-[#f8fafc] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <span className="w-4 h-4 rounded-full bg-[#00e0ff]/20 text-[#00e0ff] text-[9px] font-bold inline-flex items-center justify-center">
                  {coinLabel.slice(0, 1)}
                </span>
                <span>{scope === 'pair' ? selectedSymbol : coinLabel}</span>
                <ChevronDown className="w-3.5 h-3.5 text-[#8b96a8]" aria-hidden="true" />
              </button>

              {coinPickerOpen && (
                <div
                  style={
                    coinPickerPos
                      ? { top: coinPickerPos.top, left: coinPickerPos.left }
                      : undefined
                  }
                  className="fixed w-48 max-w-[calc(100vw-16px)] rounded-lg bg-[#111622] border border-[#243046] shadow-2xl z-50 p-2 space-y-1.5"
                >
                  <div className="relative">
                    <Search className="w-3 h-3 text-[#64748b] absolute left-2 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={coinSearch}
                      onChange={(e) => setCoinSearch(e.target.value)}
                      placeholder="Filter coin..."
                      className="w-full bg-[#090d16] border border-[#243046] rounded pl-6 pr-2 py-1 text-[11px] text-[#e6edf3] focus:outline-none focus:border-[#00e0ff]"
                    />
                  </div>
                  <div className="max-h-48 overflow-y-auto divide-y divide-[#1a2232]">
                    {coinOptions.map((item) => (
                      <button
                        key={item.symbol}
                        type="button"
                        onClick={() => {
                          setSelectedSymbol(item.symbol);
                          setCoinPickerOpen(false);
                          setCoinSearch('');
                        }}
                        className={`w-full px-2 py-1.5 text-left text-xs flex items-center justify-between hover:bg-[#1a2436] cursor-pointer ${
                          selectedSymbol === item.symbol
                            ? 'text-[#00e0ff] font-semibold'
                            : 'text-[#cbd5e1]'
                        }`}
                      >
                        <span>{scope === 'pair' ? item.symbol : item.baseCoin}</span>
                        <span className="text-[10px] text-[#64748b] font-mono-tabular">
                          {item.symbol}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Main Content Grid: Heatmap Card (Left) + Key Levels, 24h Auto Alerts & Market Overview (Right / Bottom) */}
      <div
        className={
          compact
            ? 'p-2.5 gap-2.5 flex flex-col shrink-0'
            : 'flex-1 min-h-0 p-2.5 gap-2.5 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_292px]'
        }
      >
        {/* Left: Interactive Liquidation Heatmap Card */}
        <div
          className={`rounded-xl border border-[#1d2433] bg-[#0e121a] flex flex-col overflow-hidden ${
            compact ? 'shrink-0' : 'min-h-[420px]'
          }`}
        >
          {/* Toolbar Row 1: Range | Pan/Measure | Updated | Refresh | Screenshot */}
          <div className="px-2.5 py-2 border-b border-[#1b2230] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-[#8b96a8]">
                <span>Range</span>
                <select
                  aria-label="Heatmap time range"
                  data-testid="heatmap-range-select"
                  value={range}
                  onChange={(e) => setRange(e.target.value as CoinglassHeatmapRange)}
                  className="bg-[#151b26] border border-[#263044] rounded-md px-2 py-1 text-[11px] font-medium text-[#e6edf3] focus:outline-none focus:border-[#00e0ff] cursor-pointer"
                >
                  {RANGE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Pan / Measure */}
              <div className="inline-flex items-center p-0.5 rounded-md bg-[#151b26] border border-[#263044]">
                <button
                  type="button"
                  onClick={() => {
                    setTool('pan');
                    setMeasureBox(null);
                  }}
                  className={`px-2 py-0.5 rounded inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${
                    tool === 'pan'
                      ? 'bg-[#f1f5f9] text-[#0b0e14]'
                      : 'text-[#94a3b8] hover:text-[#e6edf3]'
                  }`}
                >
                  <Move className="w-3 h-3" aria-hidden="true" />
                  <span>Pan</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTool('measure')}
                  className={`px-2 py-0.5 rounded inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${
                    tool === 'measure'
                      ? 'bg-[#f1f5f9] text-[#0b0e14]'
                      : 'text-[#94a3b8] hover:text-[#e6edf3]'
                  }`}
                >
                  <Ruler className="w-3 h-3" aria-hidden="true" />
                  <span>Measure</span>
                </button>
              </div>

              {/* Updated HH:MM */}
              <span className="px-2 py-1 rounded-md bg-[#151b26] border border-[#263044] text-[#94a3b8] font-mono-tabular inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" aria-hidden="true" />
                <span>Updated {data ? formatUpdatedClock(data.updatedAt) : '--:--'}</span>
              </span>

              {/* Refresh */}
              <button
                type="button"
                aria-label="Refresh liquidation heatmap"
                title="Refresh heatmap"
                onClick={() => void loadHeatmap(true, false)}
                className="p-1.5 rounded-md bg-[#151b26] border border-[#263044] text-[#94a3b8] hover:text-[#f8fafc] cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-[#00e0ff]' : ''}`}
                  aria-hidden="true"
                />
              </button>

              {/* Screenshot */}
              <button
                type="button"
                onClick={handleScreenshot}
                className="px-2 py-1 rounded-md bg-[#151b26] border border-[#263044] text-[#cbd5e1] hover:text-[#ffffff] inline-flex items-center gap-1 cursor-pointer"
              >
                <Camera className="w-3 h-3" aria-hidden="true" />
                <span className="hidden sm:inline">Screenshot</span>
              </button>
            </div>
          </div>

          {/* Toolbar Row 2: Lens | Colours | Intensity Slider | Display */}
          <div className="px-2.5 py-2 border-b border-[#1b2230] flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Lens */}
              <label className="inline-flex items-center gap-1.5 text-[#8b96a8]">
                <span>Lens</span>
                <select
                  aria-label="Heatmap lens"
                  value={lens}
                  onChange={(e) => setLens(e.target.value as HeatmapLensKey)}
                  className="bg-[#151b26] border border-[#263044] rounded-md px-2 py-1 text-[11px] font-medium text-[#e6edf3] cursor-pointer"
                >
                  <option value="heat">Heat</option>
                  <option value="cluster">Cluster</option>
                </select>
              </label>

              {/* Colours */}
              <label className="inline-flex items-center gap-1.5 text-[#8b96a8]">
                <span>Colours</span>
                <div className="inline-flex items-center gap-1.5 bg-[#151b26] border border-[#263044] rounded-md px-2 py-1">
                  <span
                    className="w-5 h-2 rounded-sm shrink-0"
                    style={{ background: PALETTE_META[palette].gradientCss }}
                    aria-hidden="true"
                  />
                  <select
                    aria-label="Heatmap colour palette"
                    value={palette}
                    onChange={(e) => setPalette(e.target.value as HeatmapPaletteKey)}
                    className="bg-transparent text-[11px] font-medium text-[#e6edf3] focus:outline-none cursor-pointer"
                  >
                    <option value="viridis" className="bg-[#111622]">
                      Viridis Default
                    </option>
                    <option value="inferno" className="bg-[#111622]">
                      Inferno
                    </option>
                    <option value="plasma" className="bg-[#111622]">
                      Plasma
                    </option>
                    <option value="cyan" className="bg-[#111622]">
                      Sentinel Cyan
                    </option>
                  </select>
                </div>
              </label>

              {/* Intensity Filter Bar */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[#8b96a8] min-w-0 max-w-full">
                <span>Intensity</span>
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <div className="relative w-24 sm:w-36 h-4 flex items-center shrink-0">
                    <div
                      className="w-full h-2 rounded-full opacity-90"
                      style={{ background: PALETTE_META[palette].gradientCss }}
                    />
                    <input
                      type="range"
                      aria-label="Minimum intensity filter"
                      min={0}
                      max={90}
                      value={minIntensityPct}
                      onChange={(e) =>
                        setMinIntensityPct(Math.min(Number(e.target.value), maxIntensityPct - 5))
                      }
                      className="absolute inset-0 w-full opacity-0 cursor-pointer z-20"
                    />
                    <span
                      className="pointer-events-none absolute w-2 h-3.5 rounded-sm bg-[#0b0e14] border border-[#e2e8f0]"
                      style={{ left: `calc(${minIntensityPct}% - 4px)` }}
                    />
                    <span
                      className="pointer-events-none absolute w-2 h-3.5 rounded-sm bg-[#0b0e14] border border-[#fde725]"
                      style={{ left: `calc(${maxIntensityPct}% - 4px)` }}
                    />
                  </div>
                  <span className="font-mono-tabular text-[10px] text-[#cbd5e1] whitespace-nowrap">
                    ≥ {minIntensityPct}% · {formatUsdCompact(minIntensityVal)} — ≤ {maxIntensityPct}
                    % · {formatUsdCompact(maxIntensityVal)}
                  </span>
                </div>
              </div>
            </div>

            {/* Display Popover */}
            <div ref={displayMenuRef} className="relative">
              <button
                ref={displayBtnRef}
                type="button"
                data-testid="heatmap-display-btn"
                onClick={() => {
                  setCoinPickerOpen(false);
                  const next = !displayMenuOpen;
                  if (next) {
                    setDisplayMenuPos(computeClampedPopoverPos(displayBtnRef.current, 184, 176));
                  }
                  setDisplayMenuOpen(next);
                }}
                className="px-2 py-1 rounded-md bg-[#151b26] border border-[#263044] text-[#cbd5e1] hover:text-[#ffffff] inline-flex items-center gap-1 cursor-pointer"
              >
                <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                <span>Display</span>
              </button>
              {displayMenuOpen && (
                <div
                  data-testid="heatmap-display-menu"
                  style={
                    displayMenuPos
                      ? { top: displayMenuPos.top, left: displayMenuPos.left }
                      : undefined
                  }
                  className="fixed w-[184px] max-w-[calc(100vw-16px)] rounded-lg bg-[#111622] border border-[#243046] shadow-2xl z-50 p-2.5 space-y-2 text-[11px]"
                >
                  <label className="flex items-center justify-between gap-2 cursor-pointer text-[#cbd5e1]">
                    <span>Price Candles</span>
                    <input
                      type="checkbox"
                      checked={showCandles}
                      onChange={(e) => setShowCandles(e.target.checked)}
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer text-[#cbd5e1]">
                    <span>Max Liq Badges</span>
                    <input
                      type="checkbox"
                      checked={showMaxBadges}
                      onChange={(e) => setShowMaxBadges(e.target.checked)}
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer text-[#cbd5e1]">
                    <span>Price Grid</span>
                    <input
                      type="checkbox"
                      checked={showGrid}
                      onChange={(e) => setShowGrid(e.target.checked)}
                    />
                  </label>
                  <div className="pt-1 border-t border-[#1f293b]">
                    <div className="flex items-center justify-between text-[10px] text-[#8b96a8] mb-1">
                      <span>Max Cap</span>
                      <span className="font-mono-tabular">{maxIntensityPct}%</span>
                    </div>
                    <input
                      type="range"
                      min={20}
                      max={100}
                      value={maxIntensityPct}
                      onChange={(e) =>
                        setMaxIntensityPct(Math.max(Number(e.target.value), minIntensityPct + 10))
                      }
                      className="w-full accent-[#fde725]"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Interactive Heatmap Canvas Container */}
          <div
            ref={containerRef}
            className={`relative w-full overflow-hidden select-none ${
              compact ? 'h-[360px] shrink-0' : 'flex-1 min-h-[380px]'
            }`}
          >
            <canvas
              ref={canvasRef}
              data-testid="coinglass-heatmap-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onPointerLeave={() => {
                dragStateRef.current = null;
                activeTouchesRef.current.clear();
                pinchStartRef.current = null;
                setHoverInfo(null);
              }}
              onWheel={handleWheel}
              className={`absolute inset-0 block w-full h-full ${
                lockCanvasTouch ? 'touch-none' : 'touch-pan-y'
              } ${
                tool === 'measure' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
              }`}
            />

            {/* Hover Tooltip */}
            {hoverInfo && (
              <div
                style={{
                  left: Math.min(hoverInfo.xPx + 12, Math.max(8, canvasSize.w - 220)),
                  top: Math.max(8, hoverInfo.yPx - 58),
                }}
                className="pointer-events-none absolute z-20 rounded-md bg-[#0b101b]/95 border border-[#29364f] px-2.5 py-1.5 text-[10px] font-mono-tabular shadow-xl space-y-0.5"
              >
                <div className="text-[#94a3b8]">
                  {formatAxisTime(hoverInfo.time, range)} ·{' '}
                  <span className="text-[#f8fafc] font-bold">
                    {formatHeatmapPrice(hoverInfo.price, priceDecimals)}
                  </span>
                </div>
                <div className="text-[#fde725] font-semibold">
                  Liq Leverage: {formatUsdCompact(hoverInfo.liqUsd, true)}
                </div>
              </div>
            )}

            {/* Floating Bottom-Center Zoom Controls (+ / - / Fit) */}
            <div className="absolute bottom-8 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[#151b26]/90 border border-[#2a3448] backdrop-blur-sm">
              <button
                type="button"
                aria-label="Zoom in heatmap"
                onClick={() => {
                  setZoomX((z) => Math.min(6, z * 1.25));
                  setZoomY((z) => Math.min(4, z * 1.15));
                }}
                className="w-6 h-6 rounded inline-flex items-center justify-center text-[#cbd5e1] hover:bg-[#232d42] cursor-pointer"
              >
                <Plus className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Zoom out heatmap"
                onClick={() => {
                  setZoomX((z) => Math.max(1, z * 0.8));
                  setZoomY((z) => Math.max(1, z * 0.85));
                }}
                className="w-6 h-6 rounded inline-flex items-center justify-center text-[#cbd5e1] hover:bg-[#232d42] cursor-pointer"
              >
                <Minus className="w-3 h-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Reset heatmap view"
                onClick={() => {
                  setZoomX(1);
                  setPanX(0);
                  setZoomY(1);
                  setPanY(0);
                  setMeasureBox(null);
                }}
                className="w-6 h-6 rounded inline-flex items-center justify-center text-[#cbd5e1] hover:bg-[#232d42] cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>

            {loading && !data && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#0b0e14]/75 text-xs text-[#94a3b8]">
                Loading {coinLabel} liquidation heatmap…
              </div>
            )}
            {error && !data && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#0b0e14]/85 text-xs text-[#f43f5e] px-4 text-center">
                {error}
              </div>
            )}
          </div>
        </div>

        {/* Right / Bottom Column: Key Liquidation Levels + 24h Automatic Alerts + Market Overview */}
        <div className="flex flex-col gap-2.5 min-w-0">
          {/* Card 1: Key liquidation levels */}
          <section
            data-testid="heatmap-key-levels"
            className="rounded-xl border border-[#1d2433] bg-[#0e121a] p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#f8fafc]">Key liquidation levels</h3>
              <span className="text-[10px] text-[#64748b]">From price</span>
            </div>

            {/* Above · short liquidations */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] text-[#94a3b8]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#f43f5e]" aria-hidden="true" />
                <span>Above · short liquidations</span>
              </div>
              <div className="space-y-1.5">
                {(data?.aboveLevels ?? []).map((lvl) => {
                  const pctWidth = Math.max(8, Math.round((lvl.valueUsd / maxLevelForBars) * 100));
                  return (
                    <div
                      key={`above-${lvl.price}`}
                      className="grid grid-cols-[minmax(68px,auto)_minmax(0,1fr)_52px_48px] items-center gap-2 text-[11px] font-mono-tabular"
                    >
                      <span className="font-semibold text-[#f1f5f9] whitespace-nowrap">
                        {formatHeatmapPrice(lvl.price, priceDecimals)}
                      </span>
                      <div className="h-1.5 rounded-full bg-[#1a2232] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#f43f5e]"
                          style={{ width: `${pctWidth}%` }}
                        />
                      </div>
                      <span className="text-right font-semibold text-[#f1f5f9] whitespace-nowrap">
                        {formatUsdCompact(lvl.valueUsd)}
                      </span>
                      <span className="text-right text-[10px] text-[#8b96a8] whitespace-nowrap">
                        +{lvl.distancePct.toFixed(2)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Below · long liquidations */}
            <div className="space-y-1.5 pt-1 border-t border-[#18202e]">
              <div className="flex items-center gap-1.5 text-[10px] text-[#94a3b8]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" aria-hidden="true" />
                <span>Below · long liquidations</span>
              </div>
              <div className="space-y-1.5">
                {(data?.belowLevels ?? []).map((lvl) => {
                  const pctWidth = Math.max(8, Math.round((lvl.valueUsd / maxLevelForBars) * 100));
                  return (
                    <div
                      key={`below-${lvl.price}`}
                      className="grid grid-cols-[minmax(68px,auto)_minmax(0,1fr)_52px_48px] items-center gap-2 text-[11px] font-mono-tabular"
                    >
                      <span className="font-semibold text-[#f1f5f9] whitespace-nowrap">
                        {formatHeatmapPrice(lvl.price, priceDecimals)}
                      </span>
                      <div className="h-1.5 rounded-full bg-[#1a2232] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#10b981]"
                          style={{ width: `${pctWidth}%` }}
                        />
                      </div>
                      <span className="text-right font-semibold text-[#f1f5f9] whitespace-nowrap">
                        {formatUsdCompact(lvl.valueUsd)}
                      </span>
                      <span className="text-right text-[10px] text-[#8b96a8] whitespace-nowrap">
                        {lvl.distancePct.toFixed(2)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Card 2: 24h Automatic Liquidation Alerts */}
          <section
            ref={autoAlertsSectionRef}
            data-testid="heatmap-auto-alerts"
            className="rounded-xl border border-[#1d2433] bg-[#0e121a] p-3 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-xs font-bold text-[#f8fafc] flex items-center gap-1.5">
                  <BellRing className="w-3.5 h-3.5 text-[#a855f7] shrink-0" aria-hidden="true" />
                  <span>24h Auto Alerts</span>
                </h3>
                <p className="text-[10px] text-[#64748b] mt-0.5">
                  Max Long &amp; Max Short Liq with price
                </p>
              </div>
              <button
                type="button"
                data-testid="heatmap-auto-alerts-toggle"
                disabled={alertsSaving || alertsLoading}
                onClick={() => {
                  if (!user) {
                    onOpenAuth?.();
                    return;
                  }
                  const nextEnabled = !alertConfig.enabled;
                  void persistAlertConfig(
                    { ...alertConfig, enabled: nextEnabled, model, scope },
                    nextEnabled
                      ? '24h Heatmap auto-alerts enabled (Push, In-App & Telegram topic)'
                      : '24h Heatmap auto-alerts paused'
                  );
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors cursor-pointer shrink-0 ${
                  alertConfig.enabled
                    ? 'bg-[#10b981] text-[#04130d]'
                    : 'bg-[#1a2232] text-[#cbd5e1] border border-[#2b374f] hover:border-[#475569]'
                }`}
              >
                {alertsSaving ? 'Saving…' : alertConfig.enabled ? 'ON' : 'OFF'}
              </button>
            </div>

            {!user && (
              <button
                type="button"
                onClick={() => onOpenAuth?.()}
                className="w-full py-1.5 px-2.5 rounded-lg bg-[#151c2c] border border-[#28354f] text-[11px] font-semibold text-[#38bdf8] hover:bg-[#1a2438] cursor-pointer"
              >
                Sign in to run 24/7 alerts on Server, Push &amp; Telegram
              </button>
            )}

            {/* Max Short / Max Long switches with live 24h prices */}
            <div className="space-y-1.5 text-[11px]">
              <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-[#121722] border border-[#1d2638] cursor-pointer">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold text-[#fda4af]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#f43f5e]" />
                    <span>Max Short Liq</span>
                  </div>
                  {data?.maxShortLevel && (
                    <div className="text-[10px] font-mono-tabular text-[#94a3b8] mt-0.5">
                      ${formatHeatmapPrice(data.maxShortLevel.price, priceDecimals)} ·{' '}
                      {formatUsdCompact(data.maxShortLevel.valueUsd, true)}
                    </div>
                  )}
                </div>
                <input
                  type="checkbox"
                  checked={alertConfig.alertMaxShort}
                  onChange={(e) =>
                    void persistAlertConfig({
                      ...alertConfig,
                      alertMaxShort: e.target.checked,
                    })
                  }
                  className="accent-[#f43f5e]"
                />
              </label>

              <label className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-[#121722] border border-[#1d2638] cursor-pointer">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-semibold text-[#6ee7b7]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" />
                    <span>Max Long Liq</span>
                  </div>
                  {data?.maxLongLevel && (
                    <div className="text-[10px] font-mono-tabular text-[#94a3b8] mt-0.5">
                      ${formatHeatmapPrice(data.maxLongLevel.price, priceDecimals)} ·{' '}
                      {formatUsdCompact(data.maxLongLevel.valueUsd, true)}
                    </div>
                  )}
                </div>
                <input
                  type="checkbox"
                  checked={alertConfig.alertMaxLong}
                  onChange={(e) =>
                    void persistAlertConfig({
                      ...alertConfig,
                      alertMaxLong: e.target.checked,
                    })
                  }
                  className="accent-[#10b981]"
                />
              </label>
            </div>

            {/* Tracked 24h symbols */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[10px] text-[#8b96a8]">
                <span>Monitored coins (24h)</span>
                {!isCurrentSymbolTracked && (
                  <button
                    type="button"
                    onClick={() => toggleSymbolInAutoAlerts(selectedSymbol)}
                    className="text-[#00e0ff] hover:underline font-semibold cursor-pointer"
                  >
                    + Add {coinLabel}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                {alertConfig.symbols.map((sym) => (
                  <span
                    key={sym}
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#151c2a] border text-[10px] font-mono-tabular ${
                      sym === selectedSymbol
                        ? 'border-[#00e0ff]/50 text-[#e0f2fe]'
                        : 'border-[#253045] text-[#cbd5e1]'
                    }`}
                  >
                    <span>{extractCoinLabel(sym)}</span>
                    {alertConfig.symbols.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove ${sym} from heatmap alerts`}
                        onClick={() => toggleSymbolInAutoAlerts(sym)}
                        className="text-[#64748b] hover:text-[#f43f5e] cursor-pointer"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </span>
                ))}
                {DEFAULT_HEATMAP_TICKERS.filter((sym) => !alertConfig.symbols.includes(sym)).map(
                  (sym) => (
                    <button
                      key={`quick-add-${sym}`}
                      type="button"
                      onClick={() => toggleSymbolInAutoAlerts(sym)}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#0f1522] border border-dashed border-[#2b3954] text-[10px] font-mono-tabular text-[#8b96a8] hover:text-[#00e0ff] hover:border-[#00e0ff]/50 cursor-pointer"
                      title={`Add ${extractCoinLabel(sym)} to 24h auto-alerts`}
                    >
                      <span>+{extractCoinLabel(sym)}</span>
                    </button>
                  )
                )}
              </div>
            </div>

            {/* Trigger mode, proximity & cooldown */}
            <div className="grid grid-cols-2 gap-1.5 text-[10px]">
              <label className="col-span-2 flex flex-col gap-1 text-[#8b96a8]">
                <span>Trigger condition</span>
                <select
                  aria-label="Heatmap alert trigger mode"
                  value={alertConfig.triggerMode}
                  onChange={(e) =>
                    void persistAlertConfig({
                      ...alertConfig,
                      triggerMode: e.target.value as HeatmapAlertTriggerMode,
                    })
                  }
                  className="bg-[#151b26] border border-[#263044] rounded-md px-2 py-1 text-[11px] text-[#e6edf3] cursor-pointer"
                >
                  <option value="both">Price Approach/Hit + New 24h Level</option>
                  <option value="approach">Price Approach / Sweep Only</option>
                  <option value="shift">New / Shifted 24h Max Cluster Only</option>
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[#8b96a8]">
                <span>Proximity</span>
                <select
                  aria-label="Heatmap proximity percent"
                  value={alertConfig.proximityPct}
                  onChange={(e) =>
                    void persistAlertConfig({
                      ...alertConfig,
                      proximityPct: Number(e.target.value),
                    })
                  }
                  className="bg-[#151b26] border border-[#263044] rounded-md px-2 py-1 text-[11px] text-[#e6edf3] font-mono-tabular cursor-pointer"
                >
                  {PROXIMITY_OPTIONS.map((p) => (
                    <option key={p} value={p}>
                      ±{p}%
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1 text-[#8b96a8]">
                <span>Cooldown</span>
                <select
                  aria-label="Heatmap alert cooldown minutes"
                  value={alertConfig.cooldownMinutes}
                  onChange={(e) =>
                    void persistAlertConfig({
                      ...alertConfig,
                      cooldownMinutes: Number(e.target.value),
                    })
                  }
                  className="bg-[#151b26] border border-[#263044] rounded-md px-2 py-1 text-[11px] text-[#e6edf3] font-mono-tabular cursor-pointer"
                >
                  {COOLDOWN_OPTIONS.map((m) => (
                    <option key={m} value={m}>
                      {m} min
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Delivery Channels: In-App, Notifications (Push/FCM), Telegram New Topic */}
            <div className="space-y-1.5 pt-1 border-t border-[#18202e]">
              <div className="text-[10px] text-[#8b96a8]">Delivery channels</div>
              <div className="grid grid-cols-3 gap-1 text-[10px]">
                {(
                  [
                    { id: 'in_app', label: 'In-App' },
                    { id: 'fcm', label: 'Push' },
                    { id: 'telegram', label: 'Telegram' },
                  ] as const
                ).map((ch) => {
                  const active = alertConfig.channels.includes(ch.id);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => toggleAlertChannel(ch.id)}
                      className={`px-1.5 py-1 rounded-md border font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#1a2538] border-[#00e0ff]/55 text-[#f8fafc]'
                          : 'bg-[#121722] border-[#222c40] text-[#64748b]'
                      }`}
                    >
                      {active && <Check className="w-2.5 h-2.5 text-[#00e0ff]" />}
                      <span>{ch.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between gap-2 text-[10px] text-[#94a3b8]">
                <span>Telegram topic</span>
                <span className="font-mono-tabular text-[#c084fc] truncate">
                  {telegramHeatmapTopic
                    ? `${telegramHeatmapTopic.topicName} (#${telegramHeatmapTopic.threadId})`
                    : telegramServerConfigured
                      ? 'Liquidation Heatmap (auto)'
                      : 'Liquidation Heatmap'}
                </span>
              </div>
            </div>

            {/* Test Alert Action */}
            <button
              type="button"
              data-testid="heatmap-auto-alerts-test"
              disabled={alertsTesting}
              onClick={() => void handleTestHeatmapAlerts()}
              className="w-full py-1.5 px-2.5 rounded-lg bg-[#182236] hover:bg-[#1f2d47] border border-[#2d3d5e] text-[11px] font-semibold text-[#e2e8f0] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3 h-3 text-[#a855f7]" aria-hidden="true" />
              <span>{alertsTesting ? 'Sending test…' : `Test ${coinLabel} 24h Alert`}</span>
            </button>

            {alertsNotice && (
              <div className="text-[10px] text-[#34d399] bg-[#10b981]/10 border border-[#10b981]/30 rounded-md px-2 py-1">
                {alertsNotice}
              </div>
            )}
            {alertsError && (
              <div className="text-[10px] text-[#fda4af] bg-[#f43f5e]/10 border border-[#f43f5e]/30 rounded-md px-2 py-1">
                {alertsError}
              </div>
            )}

            {recentHeatmapLogs.length > 0 && (
              <div className="pt-1.5 border-t border-[#18202e] space-y-1">
                <div className="text-[10px] text-[#8b96a8]">Recent 24h heatmap alerts</div>
                <div className="space-y-1 max-h-28 overflow-y-auto">
                  {recentHeatmapLogs.map((log) => {
                    const isShort =
                      log.alertId === 'heatmap_24h_max_short' ||
                      /Max\s+Short/i.test(log.message);
                    return (
                      <div
                        key={log.id}
                        className="px-2 py-1 rounded bg-[#111622] border border-[#1c2536] text-[10px] space-y-0.5"
                      >
                        <div className="flex items-center justify-between gap-1 font-semibold">
                          <span className={isShort ? 'text-[#fda4af]' : 'text-[#6ee7b7]'}>
                            {log.symbol} · {isShort ? 'Max Short' : 'Max Long'}
                          </span>
                          <span className="font-mono-tabular text-[#64748b]">
                            {formatUpdatedClock(Date.parse(log.triggeredAt) || Date.now())}
                          </span>
                        </div>
                        <div className="text-[#cbd5e1] font-mono-tabular leading-snug break-words">
                          {log.message.replace(/^\[TEST\]\s*/i, '')}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>

          {/* Card 3: Market overview */}
          <section
            data-testid="heatmap-market-overview"
            className="rounded-xl border border-[#1d2433] bg-[#0e121a] p-3 space-y-3"
          >
            <h3 className="text-xs font-bold text-[#f8fafc]">Market overview</h3>

            <div className="space-y-2">
              <div>
                <div className="text-[10px] text-[#8b96a8]">Open liquidation levels (total)</div>
                <div className="text-xl font-bold font-mono-tabular text-[#f8fafc] mt-0.5">
                  {data ? formatUsdCompact(data.overview.totalOpenUsd) : '—'}
                </div>
              </div>

              {/* Longs vs Shorts horizontal split bar */}
              <div className="flex items-center gap-1 h-1.5">
                <div
                  className="h-full rounded-full bg-[#10b981]"
                  style={{ width: `${data?.overview.longsPct ?? 50}%` }}
                />
                <div
                  className="h-full rounded-full bg-[#f43f5e]"
                  style={{ width: `${data?.overview.shortsPct ?? 50}%` }}
                />
              </div>

              <div className="flex items-center justify-between text-[11px]">
                <div>
                  <div className="flex items-center gap-1 text-[10px] text-[#8b96a8]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#10b981]" aria-hidden="true" />
                    <span>Longs (below price)</span>
                  </div>
                  <div className="font-mono-tabular font-semibold text-[#f1f5f9] mt-0.5">
                    {data ? formatUsdCompact(data.overview.longsBelowUsd) : '—'}{' '}
                    <span className="text-[#8b96a8] font-normal">
                      {data?.overview.longsPct ?? 50}%
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <div className="flex items-center justify-end gap-1 text-[10px] text-[#8b96a8]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#f43f5e]" aria-hidden="true" />
                    <span>Shorts (above price)</span>
                  </div>
                  <div className="font-mono-tabular font-semibold text-[#f1f5f9] mt-0.5">
                    {data ? formatUsdCompact(data.overview.shortsAboveUsd) : '—'}{' '}
                    <span className="text-[#8b96a8] font-normal">
                      {data?.overview.shortsPct ?? 50}%
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-[#18202e] space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8b96a8]">Liquidated in 24h</span>
                <span className="font-mono-tabular font-semibold text-[#f1f5f9]">
                  {data ? formatUsdCompact(data.overview.liquidated24hUsd, true) : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8b96a8] whitespace-nowrap">of which longs / shorts</span>
                <span className="font-mono-tabular font-semibold text-[#f1f5f9] whitespace-nowrap shrink-0 text-right">
                  {data
                    ? `${formatUsdCompact(
                        data.overview.liquidated24hLongsUsd,
                        true
                      )} / ${formatUsdCompact(data.overview.liquidated24hShortsUsd, true)}`
                    : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8b96a8] whitespace-nowrap">Largest single level</span>
                <span className="font-mono-tabular font-semibold text-[#f1f5f9] whitespace-nowrap shrink-0">
                  {data ? formatUsdCompact(data.overview.largestSingleLevelUsd) : '—'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#8b96a8] whitespace-nowrap">Price step / column period</span>
                <span className="font-mono-tabular font-semibold text-[#f1f5f9] whitespace-nowrap shrink-0">
                  {data
                    ? `${formatHeatmapPrice(data.priceStep, priceDecimals)} / ${data.columnPeriodLabel}`
                    : '—'}
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
