import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Bookmark,
  Check,
  ChevronRight,
  Layers,
  LayoutGrid,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  DEFAULT_INDICATOR_STYLES,
  DEFAULT_PERIOD_LEVELS_CONFIG,
  DEFAULT_RSI_CONFIG,
  DEFAULT_SMC_CONFIG,
  DEFAULT_VOLUME_BUBBLES_CONFIG,
  normalizeIndicatorStyles,
  normalizePeriodLevelsConfig,
  normalizeVolumeBubblesConfig,
  resolveVolumeBubbleColors,
  type BybitInterval,
  type DrawingLineStyle,
  type IndicatorPreset,
  type IndicatorSettings,
  type IndicatorStylesConfig,
  type PeriodLevelsConfig,
  type RsiConfig,
  type RsiSource,
  type VolumeBubbleClassifyMode,
  type VolumeBubbleColorPreset,
  type VolumeBubbleConsensusMode,
  type VolumeBubbleDetectMethod,
  type VolumeBubbleLabelContent,
  type VolumeBubblesConfig,
} from '../../shared/types';
import {
  buildQuickSavePresetName,
  doesPresetMatchIndicators,
  summarizeEnabledIndicators,
} from '../lib/indicatorPresets';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';

interface IndicatorsModalProps {
  open: boolean;
  initialFocusKey?: string | null;
  indicators: IndicatorSettings;
  presets: IndicatorPreset[];
  onChangeIndicators: (next: IndicatorSettings) => void;
  onSavePreset: (name: string, setAsDefault?: boolean) => void;
  onApplyPreset: (preset: IndicatorPreset) => void;
  onSetDefaultPreset: (presetId: string) => void;
  onDeletePreset: (presetId: string) => void;
  onSaveCurrentSettings: () => void;
  onClose: () => void;
}

type CategoryId = 'all' | 'overlays' | 'oscillators' | 'volume' | 'smc' | 'presets';
type IndicatorSubMenu = null | 'rsi' | 'ema20_50' | 'ema20' | 'ema50' | 'ema200' | 'sma50' | 'vwap' | 'bb' | 'macd' | 'atr' | 'volumeBubbles' | 'periodLevels';
type StyleIndicatorKey = keyof IndicatorStylesConfig;
type RsiSubTab = 'inputs' | 'signals' | 'style';
type SmcSubTab = 'structures' | 'zones' | 'parameters' | 'style';
type VbSubTab = 'detection' | 'sensitivity' | 'style';

type StandardIndicatorKey = Exclude<keyof IndicatorSettings, 'smc' | 'rsiConfig' | 'styles' | 'volumeBubbles' | 'periodLevels'>;

const INDICATOR_LINE_WIDTH_OPTIONS = [0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6] as const;

interface BuiltInIndicatorMeta {
  key: StandardIndicatorKey;
  name: string;
  shortName: string;
  category: Exclude<CategoryId, 'all' | 'smc' | 'presets'>;
  placement: 'Overlay' | 'Pane';
  description: string;
  color: string;
  aliases: string[];
  configurable?: boolean;
}

const BUILT_IN_INDICATORS: ReadonlyArray<BuiltInIndicatorMeta> = [
  {
    key: 'ema20',
    name: 'E20,50',
    shortName: 'E20,50',
    category: 'overlays',
    placement: 'Overlay',
    description: 'Dual Exponential Moving Averages (20 & 50)',
    color: '#38bdf8',
    aliases: ['ema 20', 'ema 50', 'e20', 'e50', 'e20,50', 'moving average', 'exponential', 'ma', 'trend'],
    configurable: true,
  },
  {
    key: 'ema200',
    name: 'E200',
    shortName: 'E200',
    category: 'overlays',
    placement: 'Overlay',
    description: 'Long-term Exponential Moving Average (200)',
    color: '#ef4444',
    aliases: ['ema 200', 'moving average', 'exponential', 'ma', 'trend'],
    configurable: true,
  },
  {
    key: 'sma50',
    name: 'S50',
    shortName: 'S50',
    category: 'overlays',
    placement: 'Overlay',
    description: 'Simple Moving Average (50)',
    color: '#cbd5e1',
    aliases: ['sma 50', 'moving average', 'simple', 'ma'],
    configurable: true,
  },
  {
    key: 'vwap',
    name: 'VWAP',
    shortName: 'VWAP',
    category: 'overlays',
    placement: 'Overlay',
    description: 'Volume Weighted Average Price (UTC day)',
    color: '#06b6d4',
    aliases: ['volume weighted', 'average price', 'anchored'],
    configurable: true,
  },
  {
    key: 'bb',
    name: 'BB (20, 2)',
    shortName: 'BB',
    category: 'overlays',
    placement: 'Overlay',
    description: 'Bollinger Bands volatility envelope',
    color: '#60a5fa',
    aliases: ['bollinger bands', 'bands', 'volatility', 'bb', 'std dev'],
    configurable: true,
  },
  {
    key: 'rsi',
    name: 'RSI',
    shortName: 'RSI',
    category: 'oscillators',
    placement: 'Pane',
    description: 'Dual RSI with divergence & cross signals',
    color: '#00e0ff',
    aliases: ['dual rsi', 'relative strength index', 'momentum', 'oscillator', 'divergence'],
    configurable: true,
  },
  {
    key: 'macd',
    name: 'MACD (12, 26, 9)',
    shortName: 'MACD',
    category: 'oscillators',
    placement: 'Pane',
    description: 'Moving Average Convergence Divergence',
    color: '#38bdf8',
    aliases: ['moving average convergence', 'momentum', 'histogram'],
    configurable: true,
  },
  {
    key: 'atr',
    name: 'ATR (14)',
    shortName: 'ATR',
    category: 'oscillators',
    placement: 'Pane',
    description: 'Average True Range volatility oscillator',
    color: '#e879f9',
    aliases: ['average true range', 'volatility'],
    configurable: true,
  },
  {
    key: 'volume',
    name: 'VOL',
    shortName: 'VOL',
    category: 'volume',
    placement: 'Pane',
    description: 'Directional candle volume bars',
    color: '#22c55e',
    aliases: ['volume', 'vol', 'histogram', 'bars'],
  },
  {
    key: 'volumeProfile',
    name: 'VP',
    shortName: 'VP',
    category: 'volume',
    placement: 'Overlay',
    description: 'Visible-range Volume Profile & POC',
    color: '#9ca3af',
    aliases: ['vpvr', 'poc', 'value area', 'volume profile'],
  },
  {
    key: 'tickLevel',
    name: 'TL',
    shortName: 'TL',
    category: 'volume',
    placement: 'Pane',
    description: 'Tick-level cumulative buy/sell delta',
    color: '#10b981',
    aliases: ['delta', 'orderflow', 'tick', 'tick level', 'cvd'],
  },
];

const SMC_STRUCTURE_ITEMS = [
  { key: 'showSwingStructure', label: 'Swing BOS / CHoCH', desc: 'External market structure breaks & changes of character', defaultVal: true },
  { key: 'showInternalStructure', label: 'Internal Structure', desc: 'Sub-swing BOS & CHoCH micro structure shifts', defaultVal: true },
  { key: 'showSwingLabels', label: 'HH / HL / LH / LL', desc: 'Swing high & swing low structural labels', defaultVal: true },
  { key: 'showStrongWeak', label: 'Strong / Weak H & L', desc: 'Protected vs targetable structural extremes', defaultVal: true },
  { key: 'showEqualHL', label: 'Equal Highs / Lows', desc: 'EQH / EQL resting liquidity pools', defaultVal: true },
  { key: 'showLiquiditySweeps', label: 'Liquidity Sweeps (LS)', desc: 'Stop hunts & wick sweeps across key highs/lows', defaultVal: true },
  { key: 'showMtfTable', label: 'MTF Trend Table', desc: 'Multi-timeframe structural bias summary matrix', defaultVal: false },
] as const;

const SMC_ZONE_ITEMS = [
  { key: 'showOrderBlocks', label: 'Order Blocks', desc: 'Institutional supply & demand base zones', defaultVal: true },
  { key: 'showObInvalidation', label: 'OB Invalidation', desc: 'Mitigation & invalidation tracking for order blocks', defaultVal: true },
  { key: 'showFvg', label: 'Fair Value Gaps (FVG)', desc: '3-candle price imbalances & fill zones', defaultVal: true },
  { key: 'showCisd', label: 'CISD Triggers', desc: 'Change in state of delivery confirmation markers', defaultVal: false },
  { key: 'showOteZone', label: 'OTE Zone (61.8–79%)', desc: 'Optimal Trade Entry Fibonacci retracement pocket', defaultVal: false },
  { key: 'showThreeDrive', label: '3-Drive + RSI', desc: 'Exhaustion three-drive reversal pattern with RSI filter', defaultVal: false },
] as const;

const SMC_TOTAL_LAYERS = SMC_STRUCTURE_ITEMS.length + SMC_ZONE_ITEMS.length;

function GlassPanel({
  children,
  className = '',
  innerClassName = '',
}: {
  children: React.ReactNode;
  className?: string;
  innerClassName?: string;
}) {
  return (
    <div
      className={`p-px rounded-2xl bg-gradient-to-b from-white/[0.13] via-white/[0.05] to-white/[0.02] ${className}`}
    >
      <div
        className={`relative rounded-[15px] bg-popover/66 backdrop-blur-md overflow-hidden ${innerClassName}`}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-white/[0.12] to-transparent"
        />
        {children}
      </div>
    </div>
  );
}

export function IndicatorsModal({
  open,
  initialFocusKey = null,
  indicators,
  presets,
  onChangeIndicators,
  onSavePreset,
  onApplyPreset,
  onSetDefaultPreset,
  onDeletePreset,
  onSaveCurrentSettings,
  onClose,
}: IndicatorsModalProps) {
  const [activeCategory, setActiveCategory] = useState<CategoryId>('all');
  const [subMenu, setSubMenu] = useState<IndicatorSubMenu>(null);
  const [subMenuOrigin, setSubMenuOrigin] = useState<CategoryId>('oscillators');
  const [rsiSubTab, setRsiSubTab] = useState<RsiSubTab>('inputs');
  const [smcSubTab, setSmcSubTab] = useState<SmcSubTab>('structures');
  const [vbSubTab, setVbSubTab] = useState<VbSubTab>('detection');
  const [searchQuery, setSearchQuery] = useState('');
  const [presetName, setPresetName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const presetInputRef = useRef<HTMLInputElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    setSearchQuery('');
    if (initialFocusKey === 'smc' || initialFocusKey === 'htf') {
      setSubMenu(null);
      setActiveCategory('smc');
    } else if (initialFocusKey === 'volumeBubbles') {
      setSubMenuOrigin('volume');
      setSubMenu('volumeBubbles');
    } else if (initialFocusKey === 'periodLevels') {
      setSubMenuOrigin('overlays');
      setSubMenu('periodLevels');
    } else if (initialFocusKey === 'ema20_50' || initialFocusKey === 'ema20' || initialFocusKey === 'ema50') {
      setSubMenuOrigin('overlays');
      setSubMenu('ema20_50');
    } else if (
      initialFocusKey === 'ema200' ||
      initialFocusKey === 'sma50' ||
      initialFocusKey === 'vwap' ||
      initialFocusKey === 'bb'
    ) {
      setSubMenuOrigin('overlays');
      setSubMenu(initialFocusKey);
    } else if (
      initialFocusKey === 'rsi' ||
      initialFocusKey === 'macd' ||
      initialFocusKey === 'atr'
    ) {
      setSubMenuOrigin('oscillators');
      setSubMenu(initialFocusKey);
    } else if (initialFocusKey === 'volume' || initialFocusKey === 'volumeProfile' || initialFocusKey === 'tickLevel') {
      setSubMenu(null);
      setActiveCategory('volume');
    } else {
      setSubMenu(null);
    }
  }, [open, initialFocusKey]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice((cur) => (cur === msg ? null : cur));
    }, 2800);
  };

  const toggleStandard = (key: StandardIndicatorKey) => {
    onChangeIndicators({ ...indicators, [key]: !indicators[key] });
  };

  const rsiCfg: RsiConfig = {
    ...DEFAULT_RSI_CONFIG,
    ...(indicators.rsiConfig ?? {}),
  };

  const updateRsi = (patch: Partial<RsiConfig>) => {
    onChangeIndicators({
      ...indicators,
      rsiConfig: { ...rsiCfg, ...patch },
    });
  };

  const vbCfg: VolumeBubblesConfig = normalizeVolumeBubblesConfig(indicators.volumeBubbles);

  const updateVb = (patch: Partial<VolumeBubblesConfig>) => {
    onChangeIndicators({
      ...indicators,
      volumeBubbles: normalizeVolumeBubblesConfig({ ...vbCfg, ...patch }),
    });
  };

  const plCfg: PeriodLevelsConfig = normalizePeriodLevelsConfig(
    indicators.periodLevels,
    indicators.smc
  );

  const updatePl = (patch: Partial<PeriodLevelsConfig>) => {
    onChangeIndicators({
      ...indicators,
      periodLevels: normalizePeriodLevelsConfig({ ...plCfg, ...patch }),
    });
  };

  const indicatorStyles = useMemo(
    () => normalizeIndicatorStyles(indicators.styles),
    [indicators.styles]
  );

  const updateIndicatorStyle = <K extends StyleIndicatorKey>(
    key: K,
    patch: Partial<IndicatorStylesConfig[K]>
  ) => {
    onChangeIndicators({
      ...indicators,
      styles: {
        ...indicatorStyles,
        [key]: {
          ...indicatorStyles[key],
          ...patch,
        },
      },
    });
  };

  const getIndicatorSwatchColor = (item: BuiltInIndicatorMeta): string => {
    if (item.key === 'rsi') return rsiCfg.rsi1Color;
    if (item.key === 'bb') return indicatorStyles.bb.upperColor;
    if (item.key === 'macd') return indicatorStyles.macd.macdColor;
    if (
      item.key === 'ema20' ||
      item.key === 'ema50' ||
      item.key === 'ema200' ||
      item.key === 'sma50' ||
      item.key === 'vwap' ||
      item.key === 'atr'
    ) {
      return indicatorStyles[item.key].color;
    }
    return item.color;
  };

  const getIndicatorStyleMeta = (item: BuiltInIndicatorMeta): string | null => {
    if (item.key === 'ema20') {
      return `${indicatorStyles.ema20.lineWidth}px / ${indicatorStyles.ema50.lineWidth}px`;
    }
    if (item.key === 'bb') return `${indicatorStyles.bb.lineWidth}px`;
    if (item.key === 'macd') {
      return `${indicatorStyles.macd.macdLineWidth}px / ${indicatorStyles.macd.signalLineWidth}px`;
    }
    if (
      item.key === 'ema50' ||
      item.key === 'ema200' ||
      item.key === 'sma50' ||
      item.key === 'vwap' ||
      item.key === 'atr'
    ) {
      return `${indicatorStyles[item.key].lineWidth}px`;
    }
    return null;
  };

  const updateSmc = (patch: Partial<IndicatorSettings['smc']>) => {
    onChangeIndicators({ ...indicators, smc: { ...indicators.smc, ...patch } });
  };

  const activeLabels = useMemo(() => summarizeEnabledIndicators(indicators), [indicators]);
  const activeCount = activeLabels.length;

  const smcEnabledCount = useMemo(() => {
    const allItems = [...SMC_STRUCTURE_ITEMS, ...SMC_ZONE_ITEMS];
    return allItems.filter((item) => {
      const rawVal = indicators.smc[item.key];
      return rawVal === undefined ? item.defaultVal : Boolean(rawVal);
    }).length;
  }, [indicators.smc]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchesIndicator = (item: BuiltInIndicatorMeta) => {
    if (!normalizedQuery) return true;
    return (
      item.name.toLowerCase().includes(normalizedQuery) ||
      item.shortName.toLowerCase().includes(normalizedQuery) ||
      item.description.toLowerCase().includes(normalizedQuery) ||
      item.aliases.some((a) => a.includes(normalizedQuery))
    );
  };

  const matchesSmc =
    !normalizedQuery ||
    'smart money concepts smc bos choch order blocks fvg fair value gaps cisd ote liquidity sweep'
      .includes(normalizedQuery);

  const matchesBob =
    !normalizedQuery ||
    'volume bubbles cluster delta percentile buy sell mixed consensus ltf'
      .includes(normalizedQuery);

  const matchesPeriodLevels =
    !normalizedQuery ||
    'pd pw pm pdh pdl pwh pwl pmh pml period levels previous day week month high low'
      .includes(normalizedQuery);

  const onChartBuiltIns = useMemo(
    () =>
      BUILT_IN_INDICATORS.filter((item) => {
        const isActive =
          item.key === 'ema20'
            ? Boolean(indicators.ema20 || indicators.ema50)
            : Boolean(indicators[item.key]);
        return isActive && matchesIndicator(item);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [indicators, normalizedQuery]
  );

  const showSmcOnChart = Boolean(indicators.smc?.enabled) && matchesSmc;
  const showBobOnChart = Boolean(vbCfg.enabled) && matchesBob;
  const showPeriodLevelsOnChart = Boolean(plCfg.enabled) && matchesPeriodLevels;

  const overlayItems = useMemo(
    () => BUILT_IN_INDICATORS.filter((i) => i.category === 'overlays' && matchesIndicator(i)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [normalizedQuery]
  );
  const oscillatorItems = useMemo(
    () => BUILT_IN_INDICATORS.filter((i) => i.category === 'oscillators' && matchesIndicator(i)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [normalizedQuery]
  );
  const volumeItems = useMemo(
    () => BUILT_IN_INDICATORS.filter((i) => i.category === 'volume' && matchesIndicator(i)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [normalizedQuery]
  );

  const autoPresetName = buildQuickSavePresetName(indicators, presets, presetName);

  const handleSaveNamedPreset = () => {
    const finalName = buildQuickSavePresetName(indicators, presets, presetName);
    onSavePreset(finalName, false);
    setPresetName('');
    flashNotice(`Saved preset "${finalName}".`);
  };

  const handleSetAsDefault = () => {
    onSaveCurrentSettings();
    flashNotice('Current indicator setup saved as startup default.');
  };

  const openIndicatorSubMenu = (key: IndicatorSubMenu, origin: CategoryId) => {
    setSubMenuOrigin(origin);
    setSubMenu(key);
  };

  const openSmcCategory = () => {
    setSubMenu(null);
    setActiveCategory('smc');
  };

  const selectCategory = (cat: CategoryId) => {
    setSubMenu(null);
    setActiveCategory(cat);
  };

  const categories: ReadonlyArray<{
    id: CategoryId;
    label: string;
    icon: typeof LayoutGrid;
    count?: string;
  }> = [
    { id: 'all', label: 'All Indicators', icon: LayoutGrid, count: activeCount > 0 ? String(activeCount) : undefined },
    {
      id: 'overlays',
      label: 'Trend & Overlays',
      icon: TrendingUp,
      count: `${
        BUILT_IN_INDICATORS.filter((i) =>
          i.category === 'overlays' &&
          (i.key === 'ema20' ? indicators.ema20 || indicators.ema50 : indicators[i.key])
        ).length + (plCfg.enabled ? 1 : 0)
      }/6`,
    },
    {
      id: 'oscillators',
      label: 'Oscillators',
      icon: Activity,
      count: `${BUILT_IN_INDICATORS.filter((i) => i.category === 'oscillators' && indicators[i.key]).length}/3`,
    },
    {
      id: 'volume',
      label: 'Volume & Flow',
      icon: BarChart3,
      count: `${BUILT_IN_INDICATORS.filter((i) => i.category === 'volume' && indicators[i.key]).length + (vbCfg.enabled ? 1 : 0)}/4`,
    },
    {
      id: 'smc',
      label: 'Smart Money',
      icon: Layers,
      count: indicators.smc.enabled ? 'On' : 'Off',
    },
    {
      id: 'presets',
      label: 'Saved Presets',
      icon: Bookmark,
      count: presets.length > 0 ? String(presets.length) : undefined,
    },
  ];

  const renderBuiltInRow = (item: BuiltInIndicatorMeta) => {
    const isEmaPair = item.key === 'ema20';
    const enabled = isEmaPair
      ? Boolean(indicators.ema20 || indicators.ema50)
      : Boolean(indicators[item.key]);
    const isRsi = item.key === 'rsi';
    const rowColor = getIndicatorSwatchColor(item);
    const widthMeta = getIndicatorStyleMeta(item);
    const subMeta = isRsi
      ? `${item.placement} · ${rsiCfg.rsi1Length} / ${rsiCfg.rsi2Length} · ${rsiCfg.source.toUpperCase()} · Cross ${rsiCfg.crossLevel}`
      : isEmaPair
        ? `${item.placement}${widthMeta ? ` · ${widthMeta}` : ''} · ${
            indicators.ema20 && indicators.ema50
              ? 'E20 & E50 active'
              : indicators.ema20
                ? 'E20 only'
                : indicators.ema50
                  ? 'E50 only'
                  : item.description
          }`
        : `${item.placement}${widthMeta ? ` · ${widthMeta}` : ''} · ${item.description}`;
    const toggleItem = () => {
      if (isEmaPair) {
        const nextVal = !(indicators.ema20 || indicators.ema50);
        onChangeIndicators({ ...indicators, ema20: nextVal, ema50: nextVal });
      } else {
        toggleStandard(item.key);
      }
    };
    const isSubMenuKey =
      item.key === 'rsi' ||
      isEmaPair ||
      item.key === 'ema200' ||
      item.key === 'sma50' ||
      item.key === 'vwap' ||
      item.key === 'bb' ||
      item.key === 'macd' ||
      item.key === 'atr';

    return (
      <div
        key={item.key}
        className={`group flex items-center justify-between gap-3 px-3 py-2.5 min-h-[48px] transition-colors ${
          enabled ? 'bg-chart-2/[0.10]' : 'hover:bg-white/[0.04]'
        }`}
      >
        <button
          type="button"
          onClick={toggleItem}
          aria-pressed={enabled}
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
        >
          {isEmaPair ? (
            <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
              <span
                className="w-2 h-2 rounded-full ring-1 ring-white/15"
                style={{ backgroundColor: indicatorStyles.ema20.color }}
              />
              <span
                className="w-2 h-2 rounded-full ring-1 ring-white/15"
                style={{ backgroundColor: indicatorStyles.ema50.color }}
              />
            </span>
          ) : (
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-white/15"
              style={{ backgroundColor: rowColor }}
              aria-hidden="true"
            />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`text-[13px] font-medium truncate ${enabled ? 'text-foreground' : 'text-foreground/90'}`}>
                {isRsi ? `RSI (${rsiCfg.rsi1Length} / ${rsiCfg.rsi2Length})` : item.name}
              </span>
              {enabled && (
                <span className="text-[11px] font-medium text-emerald-400 shrink-0">Active</span>
              )}
            </div>
            <div className="text-[11.5px] text-muted-foreground truncate">{subMeta}</div>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          {item.configurable && isSubMenuKey && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid={isEmaPair ? 'configure-ema20_50-btn' : `configure-${item.key}-btn`}
              onClick={() =>
                openIndicatorSubMenu(
                  (isEmaPair ? 'ema20_50' : item.key) as IndicatorSubMenu,
                  activeCategory
                )
              }
              aria-label={`Configure ${item.name} settings`}
              className="h-9 sm:h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1.5"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Settings</span>
              <ChevronRight className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
            </Button>
          )}
          <Switch
            checked={enabled}
            onCheckedChange={toggleItem}
            aria-label={`Toggle ${item.name}`}
          />
        </div>
      </div>
    );
  };

  const renderSmcCatalogRow = () => {
    const enabled = Boolean(indicators.smc?.enabled);
    return (
      <div
        className={`group flex items-center justify-between gap-3 px-3 py-2.5 min-h-[48px] transition-colors ${
          enabled ? 'bg-chart-2/[0.10]' : 'hover:bg-white/[0.04]'
        }`}
      >
        <button
          type="button"
          onClick={() => updateSmc({ enabled: !enabled })}
          aria-pressed={enabled}
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
        >
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-white/15"
            style={{ backgroundColor: indicators.smc.bullColor || '#10b981' }}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13px] font-medium text-foreground truncate">
                Smart Money Concepts (SMC)
              </span>
              {enabled && (
                <span className="text-[11px] font-medium text-emerald-400 shrink-0">Active</span>
              )}
            </div>
            <div className="text-[11.5px] text-muted-foreground truncate font-mono-tabular">
              Overlay · {smcEnabledCount}/{SMC_TOTAL_LAYERS} layers · Swing {indicators.smc.swingLength ?? 50} · Internal {indicators.smc.internalLength ?? 5}
            </div>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="configure-smc-btn"
            onClick={openSmcCategory}
            aria-label="Configure Smart Money Concepts settings"
            className="h-9 sm:h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1.5"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Settings</span>
            <ChevronRight className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
          </Button>
          <Switch
            checked={enabled}
            onCheckedChange={(c) => updateSmc({ enabled: Boolean(c) })}
            aria-label="Toggle Smart Money Concepts"
          />
        </div>
      </div>
    );
  };

  const renderBobCatalogRow = () => {
    const enabled = Boolean(vbCfg.enabled);
    const activeColors = resolveVolumeBubbleColors(vbCfg);
    const methodLabel =
      vbCfg.detectMethod === 'volume_only'
        ? 'Volume Only'
        : vbCfg.detectMethod === 'delta_only'
          ? 'Delta Only'
          : vbCfg.detectMethod === 'volume_and_delta'
            ? 'Vol + Delta'
            : 'Vol OR Delta';
    const consensusLabel =
      vbCfg.consensusMode === 'any'
        ? 'Any'
        : vbCfg.consensusMode === 'all'
          ? '3/3'
          : '2/3';
    return (
      <div
        className={`group flex items-center justify-between gap-3 px-3 py-2.5 min-h-[48px] transition-colors ${
          enabled ? 'bg-chart-2/[0.10]' : 'hover:bg-white/[0.04]'
        }`}
      >
        <button
          type="button"
          onClick={() => updateVb({ enabled: !enabled })}
          aria-pressed={enabled}
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
        >
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-white/15"
            style={{ backgroundColor: activeColors.buyColor }}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13px] font-medium text-foreground truncate">
                Volume Bubbles
              </span>
              {enabled && (
                <span className="text-[11px] font-medium text-emerald-400 shrink-0">Active</span>
              )}
            </div>
            <div className="text-[11.5px] text-muted-foreground truncate font-mono-tabular">
              {methodLabel} · {consensusLabel} · P{vbCfg.smallPct}/{vbCfg.mediumPct}/{vbCfg.bigPct}
            </div>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="configure-volumeBubbles-btn"
            onClick={() => openIndicatorSubMenu('volumeBubbles', activeCategory)}
            aria-label="Configure Volume Bubbles settings"
            className="h-9 sm:h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1.5"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Settings</span>
            <ChevronRight className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
          </Button>
          <Switch
            checked={enabled}
            onCheckedChange={(c) => updateVb({ enabled: Boolean(c) })}
            aria-label="Toggle Volume Bubbles"
          />
        </div>
      </div>
    );
  };

  const renderPeriodLevelsCatalogRow = () => {
    const enabled = Boolean(plCfg.enabled);
    const activeParts = [
      plCfg.showDaily ? 'PD' : null,
      plCfg.showWeekly ? 'PW' : null,
      plCfg.showMonthly ? 'PM' : null,
    ].filter(Boolean);

    return (
      <div
        key="period-levels-row"
        className={`group flex items-center justify-between gap-3 px-3 py-2.5 min-h-[48px] transition-colors ${
          enabled ? 'bg-chart-2/[0.10]' : 'hover:bg-white/[0.04]'
        }`}
      >
        <button
          type="button"
          onClick={() => updatePl({ enabled: !enabled })}
          aria-pressed={enabled}
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
        >
          <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
            <span
              className={`w-2 h-2 rounded-full ring-1 ring-white/15 ${plCfg.showDaily ? '' : 'opacity-25'}`}
              style={{ backgroundColor: plCfg.dailyColor }}
            />
            <span
              className={`w-2 h-2 rounded-full ring-1 ring-white/15 ${plCfg.showWeekly ? '' : 'opacity-25'}`}
              style={{ backgroundColor: plCfg.weeklyColor }}
            />
            <span
              className={`w-2 h-2 rounded-full ring-1 ring-white/15 ${plCfg.showMonthly ? '' : 'opacity-25'}`}
              style={{ backgroundColor: plCfg.monthlyColor }}
            />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13px] font-medium text-foreground truncate">
                PD / PW / PM Levels
              </span>
              {enabled && (
                <span className="text-[11px] font-medium text-emerald-400 shrink-0">Active</span>
              )}
            </div>
            <div className="text-[11.5px] text-muted-foreground truncate font-mono-tabular">
              Overlay · {activeParts.length > 0 ? activeParts.join(' · ') : 'None selected'} · High / Low
            </div>
          </div>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="configure-periodLevels-btn"
            onClick={() => openIndicatorSubMenu('periodLevels', activeCategory)}
            aria-label="Configure PD / PW / PM Levels settings"
            className="h-9 sm:h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1.5"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Settings</span>
            <ChevronRight className="w-3.5 h-3.5 opacity-60" aria-hidden="true" />
          </Button>
          <Switch
            checked={enabled}
            onCheckedChange={(c) => updatePl({ enabled: Boolean(c) })}
            aria-label="Toggle PD / PW / PM Levels"
            data-testid="toggle-periodLevels-switch"
          />
        </div>
      </div>
    );
  };

  const renderPeriodLevelsSubMenu = () => {
    const originLabel =
      categories.find((c) => c.id === subMenuOrigin)?.label ?? 'Trend & Overlays';

    const rows: Array<{
      id: 'pd' | 'pw' | 'pm';
      title: string;
      desc: string;
      enabledKey: 'showDaily' | 'showWeekly' | 'showMonthly';
      colorKey: 'dailyColor' | 'weeklyColor' | 'monthlyColor';
      styleKey: 'dailyStyle' | 'weeklyStyle' | 'monthlyStyle';
    }> = [
      {
        id: 'pd',
        title: 'Previous Day (PDH / PDL)',
        desc: 'Prior completed UTC daily high & low',
        enabledKey: 'showDaily',
        colorKey: 'dailyColor',
        styleKey: 'dailyStyle',
      },
      {
        id: 'pw',
        title: 'Previous Week (PWH / PWL)',
        desc: 'Prior completed UTC weekly high & low',
        enabledKey: 'showWeekly',
        colorKey: 'weeklyColor',
        styleKey: 'weeklyStyle',
      },
      {
        id: 'pm',
        title: 'Previous Month (PMH / PML)',
        desc: 'Prior completed UTC monthly high & low',
        enabledKey: 'showMonthly',
        colorKey: 'monthlyColor',
        styleKey: 'monthlyStyle',
      },
    ];

    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="px-4 sm:px-5 pt-3 pb-3 border-b border-white/[0.07] bg-white/[0.02] shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSubMenu(null)}
                className="h-9 sm:h-8 px-2 text-xs text-muted-foreground hover:text-foreground gap-1 shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{originLabel}</span>
              </Button>
              <span className="text-muted-foreground/50 text-xs">/</span>
              <span className="text-sm font-semibold text-foreground truncate">
                PD / PW / PM Levels
              </span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  updatePl({ ...DEFAULT_PERIOD_LEVELS_CONFIG, enabled: plCfg.enabled });
                  flashNotice('Reset PD / PW / PM colors & styles to default.');
                }}
                className="h-8 px-2.5 text-xs text-muted-foreground hover:text-foreground gap-1"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Reset</span>
              </Button>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  {plCfg.enabled ? 'On' : 'Off'}
                </span>
                <Switch
                  checked={plCfg.enabled}
                  onCheckedChange={(c) => updatePl({ enabled: Boolean(c) })}
                  aria-label="Enable PD / PW / PM Levels"
                />
              </div>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y p-4 sm:p-5 space-y-4">
          <GlassPanel innerClassName="divide-y divide-white/[0.06]">
            {rows.map((row) => {
              const rowOn = plCfg[row.enabledKey];
              return (
                <div
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-foreground">{row.title}</div>
                    <div className="text-[11px] text-muted-foreground">{row.desc}</div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <NativeSelect
                      size="sm"
                      aria-label={`${row.title} line style`}
                      value={plCfg[row.styleKey]}
                      onChange={(e) =>
                        updatePl({ [row.styleKey]: e.target.value as DrawingLineStyle })
                      }
                      className="h-8 w-[88px] text-xs text-foreground"
                    >
                      <NativeSelectOption value="solid">Solid</NativeSelectOption>
                      <NativeSelectOption value="dashed">Dashed</NativeSelectOption>
                      <NativeSelectOption value="dotted">Dotted</NativeSelectOption>
                    </NativeSelect>
                    <input
                      type="color"
                      aria-label={`${row.title} line color`}
                      data-testid={`period-levels-color-${row.id}`}
                      value={plCfg[row.colorKey]}
                      onChange={(e) => updatePl({ [row.colorKey]: e.target.value })}
                      className="w-9 h-8 bg-transparent border border-border rounded-md p-0.5 cursor-pointer"
                    />
                    <Switch
                      checked={rowOn}
                      onCheckedChange={(c) => updatePl({ [row.enabledKey]: Boolean(c) })}
                      aria-label={`Toggle ${row.title}`}
                      data-testid={`period-levels-toggle-${row.id}`}
                    />
                  </div>
                </div>
              );
            })}
          </GlassPanel>
        </div>
      </div>
    );
  };

  const renderCategoryGroup = (
    title: string,
    items: ReadonlyArray<BuiltInIndicatorMeta>,
    includeSmc = false,
    includeBob = false,
    includePeriodLevels = false
  ) => {
    if (items.length === 0 && !includeSmc && !includeBob && !includePeriodLevels) return null;
    return (
      <section className="space-y-2">
        <div className="flex items-center gap-3 px-0.5">
          <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.11em] text-muted-foreground/85 shrink-0">
            {title}
          </h3>
          <span
            aria-hidden="true"
            className="h-px flex-1 bg-gradient-to-r from-white/[0.12] via-white/[0.05] to-transparent"
          />
          <span className="text-[11px] font-mono-tabular text-muted-foreground/80 shrink-0">
            {items.length + (includeSmc ? 1 : 0) + (includeBob ? 1 : 0) + (includePeriodLevels ? 1 : 0)}
          </span>
        </div>
        <GlassPanel innerClassName="divide-y divide-white/[0.06]">
          {items.map(renderBuiltInRow)}
          {includePeriodLevels && renderPeriodLevelsCatalogRow()}
          {includeBob && renderBobCatalogRow()}
          {includeSmc && renderSmcCatalogRow()}
        </GlassPanel>
      </section>
    );
  };

  const renderVolumeBubblesSubMenu = () => {
    const originLabel =
      categories.find((c) => c.id === subMenuOrigin)?.label ?? 'Volume & Flow';
    const activeColors = resolveVolumeBubbleColors(vbCfg);
    const isCustomColors = vbCfg.colorPreset === 'custom';

    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="px-4 sm:px-5 pt-3 pb-0 border-b border-white/[0.07] bg-white/[0.02] shrink-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSubMenu(null)}
                className="h-9 sm:h-8 px-2 text-xs text-muted-foreground hover:text-foreground gap-1 shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{originLabel}</span>
              </Button>
              <span className="text-muted-foreground/50 text-xs">/</span>
              <span className="text-sm font-semibold text-foreground truncate">
                Volume Bubbles
              </span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  updateVb({ ...DEFAULT_VOLUME_BUBBLES_CONFIG, enabled: vbCfg.enabled });
                  flashNotice('Volume Bubbles reset to defaults.');
                }}
                className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reset</span>
              </Button>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                <span>Enabled</span>
                <Switch
                  checked={vbCfg.enabled}
                  onCheckedChange={(c) => updateVb({ enabled: Boolean(c) })}
                />
              </label>
            </div>
          </div>

          <div role="tablist" aria-label="Volume Bubbles sections" className="flex items-center gap-5">
            {(
              [
                { id: 'detection', label: 'Detection & Delta' },
                { id: 'sensitivity', label: 'Sensitivity & Windows' },
                { id: 'style', label: 'Style & Labels' },
              ] as const
            ).map((tab) => {
              const selected = vbSubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setVbSubTab(tab.id)}
                  className={`pb-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                    selected
                      ? 'border-primary text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y p-4 sm:p-5 space-y-4">
          {vbSubTab === 'detection' && (
            <GlassPanel innerClassName="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-foreground/90">Detection Method</span>
                  <NativeSelect
                    value={vbCfg.detectMethod}
                    onChange={(e) =>
                      updateVb({ detectMethod: e.target.value as VolumeBubbleDetectMethod })
                    }
                    className="w-full h-9 bg-black/30 border-white/[0.14] text-xs"
                  >
                    <NativeSelectOption value="volume_or_delta">Volume OR Delta</NativeSelectOption>
                    <NativeSelectOption value="volume_and_delta">Volume + Delta</NativeSelectOption>
                    <NativeSelectOption value="volume_only">Volume Only</NativeSelectOption>
                    <NativeSelectOption value="delta_only">Delta Only</NativeSelectOption>
                  </NativeSelect>
                </label>

                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-foreground/90">Buy/Sell Classification</span>
                  <NativeSelect
                    value={vbCfg.classifyMode}
                    onChange={(e) =>
                      updateVb({ classifyMode: e.target.value as VolumeBubbleClassifyMode })
                    }
                    className="w-full h-9 bg-black/30 border-white/[0.14] text-xs"
                  >
                    <NativeSelectOption value="both">Both (Candle + Delta)</NativeSelectOption>
                    <NativeSelectOption value="delta">Delta Direction</NativeSelectOption>
                    <NativeSelectOption value="candle">Candle Direction</NativeSelectOption>
                  </NativeSelect>
                </label>
              </div>

              <div className="pt-2 border-t border-white/[0.06] grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                <label className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.03] border border-white/[0.08] px-3 py-2.5 cursor-pointer">
                  <div>
                    <div className="text-xs font-medium text-foreground">Use Custom Lower Timeframe</div>
                    <div className="text-[11px] text-muted-foreground">Auto: 1m intraday, 5m daily, 60m W/M</div>
                  </div>
                  <Checkbox
                    checked={vbCfg.useCustomTF}
                    onCheckedChange={(c) => updateVb({ useCustomTF: Boolean(c) })}
                  />
                </label>

                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-foreground/90">Custom Timeframe</span>
                  <NativeSelect
                    disabled={!vbCfg.useCustomTF}
                    value={vbCfg.customTF}
                    onChange={(e) => updateVb({ customTF: e.target.value as BybitInterval })}
                    className="w-full h-9 bg-black/30 border-white/[0.14] text-xs disabled:opacity-45"
                  >
                    <NativeSelectOption value="1">1m</NativeSelectOption>
                    <NativeSelectOption value="3">3m</NativeSelectOption>
                    <NativeSelectOption value="5">5m</NativeSelectOption>
                    <NativeSelectOption value="15">15m</NativeSelectOption>
                    <NativeSelectOption value="30">30m</NativeSelectOption>
                    <NativeSelectOption value="60">1H</NativeSelectOption>
                    <NativeSelectOption value="120">2H</NativeSelectOption>
                    <NativeSelectOption value="240">4H</NativeSelectOption>
                    <NativeSelectOption value="D">1D</NativeSelectOption>
                  </NativeSelect>
                </label>
              </div>
            </GlassPanel>
          )}

          {vbSubTab === 'sensitivity' && (
            <GlassPanel innerClassName="p-4 space-y-4">
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground/90">Small Cluster Percentile</span>
                    <span className="font-mono-tabular text-primary font-semibold">{vbCfg.smallPct}%</span>
                  </div>
                  <Slider
                    min={1}
                    max={100}
                    step={1}
                    value={[vbCfg.smallPct]}
                    onValueChange={(vals) => {
                      const v = Array.isArray(vals) ? vals[0] : vals;
                      if (typeof v === 'number' && Number.isFinite(v)) updateVb({ smallPct: v });
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground/90">Medium Cluster Percentile</span>
                    <span className="font-mono-tabular text-primary font-semibold">{vbCfg.mediumPct}%</span>
                  </div>
                  <Slider
                    min={1}
                    max={100}
                    step={1}
                    value={[vbCfg.mediumPct]}
                    onValueChange={(vals) => {
                      const v = Array.isArray(vals) ? vals[0] : vals;
                      if (typeof v === 'number' && Number.isFinite(v)) updateVb({ mediumPct: v });
                    }}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-foreground/90">Big Cluster Percentile</span>
                    <span className="font-mono-tabular text-primary font-semibold">{vbCfg.bigPct}%</span>
                  </div>
                  <Slider
                    min={1}
                    max={100}
                    step={1}
                    value={[vbCfg.bigPct]}
                    onValueChange={(vals) => {
                      const v = Array.isArray(vals) ? vals[0] : vals;
                      if (typeof v === 'number' && Number.isFinite(v)) updateVb({ bigPct: v });
                    }}
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-white/[0.06] space-y-4">
                <label className="space-y-1.5 block">
                  <span className="text-xs font-medium text-foreground/90">Consensus Mode</span>
                  <NativeSelect
                    value={vbCfg.consensusMode}
                    onChange={(e) =>
                      updateVb({ consensusMode: e.target.value as VolumeBubbleConsensusMode })
                    }
                    className="w-full h-9 bg-black/30 border-white/[0.14] text-xs"
                  >
                    <NativeSelectOption value="any">Any Window (1 of 3)</NativeSelectOption>
                    <NativeSelectOption value="majority">Majority (2 of 3)</NativeSelectOption>
                    <NativeSelectOption value="all">All Windows (strictest)</NativeSelectOption>
                  </NativeSelect>
                </label>

                <div className="grid grid-cols-3 gap-3">
                  <label className="space-y-1.5">
                    <span className="text-xs font-medium text-foreground/90">Short Window</span>
                    <Input
                      type="number"
                      min={2}
                      max={500}
                      step={1}
                      value={vbCfg.shortLen}
                      onChange={(e) => updateVb({ shortLen: Number(e.target.value) })}
                      className="h-9 bg-black/30 border-white/[0.14] text-xs font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className="text-xs font-medium text-foreground/90">Medium Window</span>
                    <Input
                      type="number"
                      min={2}
                      max={500}
                      step={1}
                      value={vbCfg.midLen}
                      onChange={(e) => updateVb({ midLen: Number(e.target.value) })}
                      className="h-9 bg-black/30 border-white/[0.14] text-xs font-mono-tabular"
                    />
                  </label>
                  <label className="space-y-1.5">
                    <span className="text-xs font-medium text-foreground/90">Long Window</span>
                    <Input
                      type="number"
                      min={2}
                      max={1000}
                      step={1}
                      value={vbCfg.longLen}
                      onChange={(e) => updateVb({ longLen: Number(e.target.value) })}
                      className="h-9 bg-black/30 border-white/[0.14] text-xs font-mono-tabular"
                    />
                  </label>
                </div>
              </div>
            </GlassPanel>
          )}

          {vbSubTab === 'style' && (
            <GlassPanel innerClassName="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] border border-white/[0.08] px-3 py-2 cursor-pointer">
                  <span className="text-xs font-medium text-foreground">Small Clusters</span>
                  <Checkbox
                    checked={vbCfg.showSmall}
                    onCheckedChange={(c) => updateVb({ showSmall: Boolean(c) })}
                  />
                </label>
                <label className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] border border-white/[0.08] px-3 py-2 cursor-pointer">
                  <span className="text-xs font-medium text-foreground">Medium Clusters</span>
                  <Checkbox
                    checked={vbCfg.showMedium}
                    onCheckedChange={(c) => updateVb({ showMedium: Boolean(c) })}
                  />
                </label>
                <label className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] border border-white/[0.08] px-3 py-2 cursor-pointer">
                  <span className="text-xs font-medium text-foreground">Big Clusters</span>
                  <Checkbox
                    checked={vbCfg.showBig}
                    onCheckedChange={(c) => updateVb({ showBig: Boolean(c) })}
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-white/[0.06]">
                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-foreground/90">Color Preset</span>
                  <NativeSelect
                    value={vbCfg.colorPreset}
                    onChange={(e) =>
                      updateVb({ colorPreset: e.target.value as VolumeBubbleColorPreset })
                    }
                    className="w-full h-9 bg-black/30 border-white/[0.14] text-xs"
                  >
                    <NativeSelectOption value="custom">Custom</NativeSelectOption>
                    <NativeSelectOption value="classic">Classic (Green / Red / Yellow)</NativeSelectOption>
                    <NativeSelectOption value="aqua">Aqua (Blue / Orange / Purple)</NativeSelectOption>
                    <NativeSelectOption value="cosmic">Cosmic (Cyan / Purple / Yellow)</NativeSelectOption>
                    <NativeSelectOption value="cyber">Cyber (Teal / Orange / Yellow)</NativeSelectOption>
                    <NativeSelectOption value="neon">Neon (Yellow / Magenta / Purple)</NativeSelectOption>
                  </NativeSelect>
                </label>

                <label className="space-y-1.5">
                  <span className="text-xs font-medium text-foreground/90">Bubble Text</span>
                  <NativeSelect
                    disabled={!vbCfg.showLabels}
                    value={vbCfg.labelContent}
                    onChange={(e) =>
                      updateVb({ labelContent: e.target.value as VolumeBubbleLabelContent })
                    }
                    className="w-full h-9 bg-black/30 border-white/[0.14] text-xs disabled:opacity-45"
                  >
                    <NativeSelectOption value="volume">Volume</NativeSelectOption>
                    <NativeSelectOption value="delta">Delta</NativeSelectOption>
                    <NativeSelectOption value="ratio">Ratio</NativeSelectOption>
                    <NativeSelectOption value="vol_delta">Vol + Delta</NativeSelectOption>
                    <NativeSelectOption value="vol_ratio">Vol + Ratio</NativeSelectOption>
                  </NativeSelect>
                </label>
              </div>

              <label className="flex items-center justify-between gap-3 rounded-lg bg-white/[0.03] border border-white/[0.08] px-3 py-2 cursor-pointer">
                <span className="text-xs font-medium text-foreground">Show Numbers in Bubbles</span>
                <Checkbox
                  checked={vbCfg.showLabels}
                  onCheckedChange={(c) => updateVb({ showLabels: Boolean(c) })}
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-white/[0.06]">
                <div className="space-y-2">
                  <span className="text-xs font-medium text-foreground/90 block">Buy Color</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={activeColors.buyColor}
                      onChange={(e) =>
                        updateVb({ colorPreset: 'custom', buyColor: e.target.value })
                      }
                      className="h-8 w-11 rounded border border-white/[0.15] bg-transparent cursor-pointer"
                    />
                    <span className="text-[11px] font-mono-tabular text-muted-foreground">
                      {activeColors.buyColor}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Transp.</span>
                    <span className="font-mono-tabular">{activeColors.buyTransparency}%</span>
                  </div>
                  <Slider
                    min={0}
                    max={95}
                    step={5}
                    value={[activeColors.buyTransparency]}
                    onValueChange={(vals) => {
                      const v = Array.isArray(vals) ? vals[0] : vals;
                      if (typeof v === 'number' && Number.isFinite(v)) {
                        updateVb({ colorPreset: 'custom', buyTransparency: v });
                      }
                    }}
                  />
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-medium text-foreground/90 block">Sell Color</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={activeColors.sellColor}
                      onChange={(e) =>
                        updateVb({ colorPreset: 'custom', sellColor: e.target.value })
                      }
                      className="h-8 w-11 rounded border border-white/[0.15] bg-transparent cursor-pointer"
                    />
                    <span className="text-[11px] font-mono-tabular text-muted-foreground">
                      {activeColors.sellColor}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Transp.</span>
                    <span className="font-mono-tabular">{activeColors.sellTransparency}%</span>
                  </div>
                  <Slider
                    min={0}
                    max={95}
                    step={5}
                    value={[activeColors.sellTransparency]}
                    onValueChange={(vals) => {
                      const v = Array.isArray(vals) ? vals[0] : vals;
                      if (typeof v === 'number' && Number.isFinite(v)) {
                        updateVb({ colorPreset: 'custom', sellTransparency: v });
                      }
                    }}
                  />
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-medium text-foreground/90 block">Mixed Color</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={activeColors.mixColor}
                      onChange={(e) =>
                        updateVb({ colorPreset: 'custom', mixColor: e.target.value })
                      }
                      className="h-8 w-11 rounded border border-white/[0.15] bg-transparent cursor-pointer"
                    />
                    <span className="text-[11px] font-mono-tabular text-muted-foreground">
                      {activeColors.mixColor}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>Transp.</span>
                    <span className="font-mono-tabular">{activeColors.mixTransparency}%</span>
                  </div>
                  <Slider
                    min={0}
                    max={95}
                    step={5}
                    value={[activeColors.mixTransparency]}
                    onValueChange={(vals) => {
                      const v = Array.isArray(vals) ? vals[0] : vals;
                      if (typeof v === 'number' && Number.isFinite(v)) {
                        updateVb({ colorPreset: 'custom', mixTransparency: v });
                      }
                    }}
                  />
                </div>
              </div>
              {!isCustomColors && (
                <div className="text-[11px] text-muted-foreground">
                  Using <span className="text-foreground capitalize">{vbCfg.colorPreset}</span> preset. Adjusting any swatch or transparency switches to Custom.
                </div>
              )}
            </GlassPanel>
          )}
        </div>
      </div>
    );
  };

  const renderRsiSubMenu = () => {
    const originLabel =
      categories.find((c) => c.id === subMenuOrigin)?.label ?? 'Oscillators';

    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {/* Sub-menu Header & Breadcrumb (Vela IndicatorInputsDialog style) */}
        <div className="px-4 sm:px-5 pt-3 pb-0 border-b border-white/[0.07] bg-white/[0.02] shrink-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSubMenu(null)}
                className="h-9 sm:h-8 px-2 text-xs text-muted-foreground hover:text-foreground gap-1 shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{originLabel}</span>
              </Button>
              <span className="text-muted-foreground/50 text-xs">/</span>
              <span className="text-sm font-semibold text-foreground truncate">RSI</span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  updateRsi({ ...DEFAULT_RSI_CONFIG });
                  flashNotice('RSI inputs reset to defaults.');
                }}
                className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reset</span>
              </Button>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                <span>Enabled</span>
                <Switch
                  checked={indicators.rsi}
                  onCheckedChange={(c) => onChangeIndicators({ ...indicators, rsi: Boolean(c) })}
                />
              </label>
            </div>
          </div>

          {/* Vela underline sub-tabs */}
          <div role="tablist" aria-label="RSI setting sections" className="flex items-center gap-5">
            {(
              [
                { id: 'inputs', label: 'Inputs' },
                { id: 'signals', label: 'Levels & Signals' },
                { id: 'style', label: 'Style' },
              ] as const
            ).map((tab) => {
              const selected = rsiSubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setRsiSubTab(tab.id)}
                  className={`pb-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                    selected
                      ? 'border-primary text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Sub-menu Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y p-4 sm:p-5 space-y-4">
          {rsiSubTab === 'inputs' && (
            <GlassPanel innerClassName="divide-y divide-white/[0.06]">
              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">RSI 1 Length</div>
                  <div className="text-[11px] text-muted-foreground">Fast primary oscillator lookback</div>
                </div>
                <Input
                  type="number"
                  min={2}
                  max={200}
                  value={rsiCfg.rsi1Length}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      updateRsi({ rsi1Length: Math.max(2, Math.min(200, Math.round(val))) });
                    }
                  }}
                  className="w-24 h-9 bg-background border-input text-xs font-mono-tabular text-right"
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">RSI 2 Length</div>
                  <div className="text-[11px] text-muted-foreground">Slow trend regime oscillator lookback</div>
                </div>
                <Input
                  type="number"
                  min={2}
                  max={200}
                  value={rsiCfg.rsi2Length}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      updateRsi({ rsi2Length: Math.max(2, Math.min(200, Math.round(val))) });
                    }
                  }}
                  className="w-24 h-9 bg-background border-input text-xs font-mono-tabular text-right"
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Price Source</div>
                  <div className="text-[11px] text-muted-foreground">Candle series input for RSI calculation</div>
                </div>
                <NativeSelect
                  size="sm"
                  value={rsiCfg.source}
                  onChange={(e) => updateRsi({ source: e.target.value as RsiSource })}
                  className="w-28 h-9 text-xs text-foreground"
                >
                  <NativeSelectOption value="close">Close</NativeSelectOption>
                  <NativeSelectOption value="open">Open</NativeSelectOption>
                  <NativeSelectOption value="high">High</NativeSelectOption>
                  <NativeSelectOption value="low">Low</NativeSelectOption>
                  <NativeSelectOption value="hl2">HL2</NativeSelectOption>
                  <NativeSelectOption value="hlc3">HLC3</NativeSelectOption>
                  <NativeSelectOption value="ohlc4">OHLC4</NativeSelectOption>
                </NativeSelect>
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">RSI 2 Regime Cross Level</div>
                  <div className="text-[11px] text-muted-foreground">Bullish above / bearish below color pivot</div>
                </div>
                <Input
                  type="number"
                  min={10}
                  max={90}
                  value={rsiCfg.crossLevel}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      updateRsi({ crossLevel: Math.max(10, Math.min(90, Math.round(val))) });
                    }
                  }}
                  className="w-24 h-9 bg-background border-input text-xs font-mono-tabular text-right"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 divide-y sm:divide-y-0 sm:divide-x divide-border/60">
                <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                  <span className="text-xs font-medium text-foreground">Upper Level</span>
                  <Input
                    type="number"
                    min={51}
                    max={99}
                    value={rsiCfg.upperLevel}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) {
                        updateRsi({ upperLevel: Math.max(51, Math.min(99, Math.round(val))) });
                      }
                    }}
                    className="w-20 h-9 bg-background border-input text-xs font-mono-tabular text-right"
                  />
                </div>
                <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                  <span className="text-xs font-medium text-foreground">Lower Level</span>
                  <Input
                    type="number"
                    min={1}
                    max={49}
                    value={rsiCfg.lowerLevel}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) {
                        updateRsi({ lowerLevel: Math.max(1, Math.min(49, Math.round(val))) });
                      }
                    }}
                    className="w-20 h-9 bg-background border-input text-xs font-mono-tabular text-right"
                  />
                </div>
              </div>
            </GlassPanel>
          )}

          {rsiSubTab === 'signals' && (
            <GlassPanel innerClassName="divide-y divide-white/[0.06]">
              <div className="flex items-center justify-between gap-4 px-3.5 py-3 min-h-[52px]">
                <div>
                  <div className="text-xs font-medium text-foreground">
                    {rsiCfg.upperLevel}/{rsiCfg.lowerLevel} Solid Level Lines
                  </div>
                  <div className="text-[11px] text-muted-foreground">Horizontal boundary guides in the RSI pane</div>
                </div>
                <Switch
                  checked={rsiCfg.showLevelLines !== false}
                  onCheckedChange={(c) => updateRsi({ showLevelLines: Boolean(c) })}
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3 min-h-[52px]">
                <div>
                  <div className="text-xs font-medium text-foreground">RSI 1 Divergence</div>
                  <div className="text-[11px] text-muted-foreground">Plot bullish &amp; bearish price/RSI divergences</div>
                </div>
                <Switch
                  checked={rsiCfg.showDivergence !== false}
                  onCheckedChange={(c) => updateRsi({ showDivergence: Boolean(c) })}
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3 min-h-[52px]">
                <div>
                  <div className="text-xs font-medium text-foreground">60/40 Cross Arrows</div>
                  <div className="text-[11px] text-muted-foreground">Directional markers when RSI crosses threshold levels</div>
                </div>
                <Switch
                  checked={rsiCfg.showCrossSignals !== false}
                  onCheckedChange={(c) => updateRsi({ showCrossSignals: Boolean(c) })}
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Divergence Sensitivity</div>
                  <div className="text-[11px] text-muted-foreground">Minimum RSI delta threshold (0 – 15)</div>
                </div>
                <Input
                  type="number"
                  min={0}
                  max={15}
                  step={0.5}
                  value={rsiCfg.divSensitivity ?? 0}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      updateRsi({ divSensitivity: Math.max(0, Math.min(15, Number(val.toFixed(1)))) });
                    }
                  }}
                  className="w-24 h-9 bg-background border-input text-xs font-mono-tabular text-right"
                />
              </div>
            </GlassPanel>
          )}

          {rsiSubTab === 'style' && (
            <GlassPanel innerClassName="divide-y divide-white/[0.06]">
              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">RSI 1 Line</div>
                  <div className="text-[11px] text-muted-foreground">Color &amp; stroke thickness</div>
                </div>
                <div className="flex items-center gap-2.5">
                  <NativeSelect
                    size="sm"
                    value={rsiCfg.rsi1LineWidth ?? rsiCfg.lineWidth}
                    onChange={(e) => updateRsi({ rsi1LineWidth: Number(e.target.value) })}
                    className="w-20 h-9 text-xs font-mono-tabular text-foreground"
                  >
                    {[1, 1.5, 2, 2.5, 3, 4, 5, 6].map((w) => (
                      <NativeSelectOption key={w} value={w}>{w}px</NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <input
                    type="color"
                    aria-label="RSI 1 color"
                    value={rsiCfg.rsi1Color}
                    onChange={(e) => updateRsi({ rsi1Color: e.target.value })}
                    className="w-9 h-9 bg-transparent border border-border rounded-md p-0.5 cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">RSI 2 Width</div>
                  <div className="text-[11px] text-muted-foreground">Stroke thickness for slow RSI</div>
                </div>
                <NativeSelect
                  size="sm"
                  value={rsiCfg.rsi2LineWidth ?? rsiCfg.lineWidth}
                  onChange={(e) => updateRsi({ rsi2LineWidth: Number(e.target.value) })}
                  className="w-20 h-9 text-xs font-mono-tabular text-foreground"
                >
                  {[1, 1.5, 2, 2.5, 3, 4, 5, 6].map((w) => (
                    <NativeSelectOption key={w} value={w}>{w}px</NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <span className="text-xs font-medium text-foreground">
                  RSI 2 Above {rsiCfg.crossLevel}
                </span>
                <input
                  type="color"
                  aria-label="RSI 2 above cross color"
                  value={rsiCfg.rsi2AboveColor}
                  onChange={(e) => updateRsi({ rsi2AboveColor: e.target.value })}
                  className="w-9 h-9 bg-transparent border border-border rounded-md p-0.5 cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <span className="text-xs font-medium text-foreground">
                  RSI 2 Below {rsiCfg.crossLevel}
                </span>
                <input
                  type="color"
                  aria-label="RSI 2 below cross color"
                  value={rsiCfg.rsi2BelowColor}
                  onChange={(e) => updateRsi({ rsi2BelowColor: e.target.value })}
                  className="w-9 h-9 bg-transparent border border-border rounded-md p-0.5 cursor-pointer"
                />
              </div>
            </GlassPanel>
          )}
        </div>
      </div>
    );
  };

  const renderEmaPairSubMenu = () => {
    const eitherEnabled = Boolean(indicators.ema20 || indicators.ema50);
    const originLabel =
      categories.find((c) => c.id === subMenuOrigin)?.label ?? 'Trend & Overlays';

    const renderPreviewLine = (color: string, width: number) => (
      <div
        className="flex items-center h-6 w-16 sm:w-20 rounded-md bg-background/60 border border-border/60 px-2 shrink-0"
        aria-hidden="true"
      >
        <span
          className="w-full"
          style={{
            borderTopStyle: 'solid',
            borderTopWidth: `${Math.max(0.5, Math.min(6, width))}px`,
            borderTopColor: color,
          }}
        />
      </div>
    );

    const handleResetPair = () => {
      onChangeIndicators({
        ...indicators,
        styles: {
          ...indicatorStyles,
          ema20: { ...DEFAULT_INDICATOR_STYLES.ema20 },
          ema50: { ...DEFAULT_INDICATOR_STYLES.ema50 },
        },
      });
      flashNotice('E20,50 styles reset to defaults.');
    };

    const rows: ReadonlyArray<{ key: 'ema20' | 'ema50'; label: string; desc: string }> = [
      { key: 'ema20', label: 'E20 (Fast EMA)', desc: '20-period exponential moving average' },
      { key: 'ema50', label: 'E50 (Mid EMA)', desc: '50-period exponential moving average' },
    ];

    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="px-4 sm:px-5 pt-3 pb-3 border-b border-white/[0.07] bg-white/[0.02] shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSubMenu(null)}
                className="h-9 sm:h-8 px-2 text-xs text-muted-foreground hover:text-foreground gap-1 shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{originLabel}</span>
              </Button>
              <span className="text-muted-foreground/50 text-xs">/</span>
              <span className="text-sm font-semibold text-foreground truncate">E20,50</span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleResetPair}
                className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reset</span>
              </Button>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                <span>Both</span>
                <Switch
                  checked={eitherEnabled}
                  onCheckedChange={(c) =>
                    onChangeIndicators({
                      ...indicators,
                      ema20: Boolean(c),
                      ema50: Boolean(c),
                    })
                  }
                  aria-label="Toggle both E20 and E50"
                />
              </label>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          <GlassPanel innerClassName="divide-y divide-white/[0.06]">
            {rows.map((row) => (
              <div key={row.key} className="p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-medium text-foreground">{row.label}</div>
                    <div className="text-[11px] text-muted-foreground">{row.desc}</div>
                  </div>
                  <Switch
                    checked={Boolean(indicators[row.key])}
                    onCheckedChange={(c) =>
                      onChangeIndicators({ ...indicators, [row.key]: Boolean(c) })
                    }
                    aria-label={`Toggle ${row.label}`}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {renderPreviewLine(indicatorStyles[row.key].color, indicatorStyles[row.key].lineWidth)}
                    <NativeSelect
                      size="sm"
                      aria-label={`${row.label} line thickness`}
                      value={indicatorStyles[row.key].lineWidth}
                      onChange={(e) =>
                        updateIndicatorStyle(row.key, { lineWidth: Number(e.target.value) })
                      }
                      className="w-20 h-9 text-xs font-mono-tabular text-foreground"
                    >
                      {INDICATOR_LINE_WIDTH_OPTIONS.map((w) => (
                        <NativeSelectOption key={w} value={w}>{w}px</NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-muted-foreground font-mono-tabular uppercase">
                      {indicatorStyles[row.key].color}
                    </span>
                    <input
                      type="color"
                      aria-label={`${row.label} line color`}
                      value={indicatorStyles[row.key].color}
                      onChange={(e) =>
                        updateIndicatorStyle(row.key, { color: e.target.value })
                      }
                      className="w-9 h-9 bg-transparent border border-border rounded-md p-0.5 cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            ))}
          </GlassPanel>
        </div>
      </div>
    );
  };

  const renderIndicatorStyleSubMenu = (key: StyleIndicatorKey) => {
    const meta = BUILT_IN_INDICATORS.find((item) => item.key === key);
    if (!meta) return null;
    const enabled = Boolean(indicators[key]);
    const originLabel =
      categories.find((c) => c.id === subMenuOrigin)?.label ??
      (meta.category === 'overlays' ? 'Trend & Overlays' : 'Oscillators');

    const handleResetStyle = () => {
      onChangeIndicators({
        ...indicators,
        styles: {
          ...indicatorStyles,
          [key]: { ...DEFAULT_INDICATOR_STYLES[key] },
        },
      });
      flashNotice(`${meta.shortName} style reset to defaults.`);
    };

    const renderPreviewLine = (color: string, width: number, dashed = false) => (
      <div
        className="flex items-center h-6 w-20 sm:w-24 rounded-md bg-background/60 border border-border/60 px-2 shrink-0"
        aria-hidden="true"
      >
        <span
          className="w-full"
          style={{
            borderTopStyle: dashed ? 'dashed' : 'solid',
            borderTopWidth: `${Math.max(0.5, Math.min(6, width))}px`,
            borderTopColor: color,
          }}
        />
      </div>
    );

    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        <div className="px-4 sm:px-5 pt-3 pb-3 border-b border-white/[0.07] bg-white/[0.02] shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setSubMenu(null)}
                className="h-9 sm:h-8 px-2 text-xs text-muted-foreground hover:text-foreground gap-1 shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{originLabel}</span>
              </Button>
              <span className="text-muted-foreground/50 text-xs">/</span>
              <span className="text-sm font-semibold text-foreground truncate">{meta.name}</span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleResetStyle}
                className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reset</span>
              </Button>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                <span>Enabled</span>
                <Switch
                  checked={enabled}
                  onCheckedChange={(c) => onChangeIndicators({ ...indicators, [key]: Boolean(c) })}
                />
              </label>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-4">
          {key === 'bb' ? (
            <GlassPanel innerClassName="divide-y divide-white/[0.06]">
              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Band Line Thickness</div>
                  <div className="text-[11px] text-muted-foreground">Stroke width for upper, middle, and lower bands</div>
                </div>
                <NativeSelect
                  size="sm"
                  aria-label="Bollinger Bands line thickness"
                  value={indicatorStyles.bb.lineWidth}
                  onChange={(e) => updateIndicatorStyle('bb', { lineWidth: Number(e.target.value) })}
                  className="w-20 h-9 text-xs font-mono-tabular text-foreground"
                >
                  {INDICATOR_LINE_WIDTH_OPTIONS.map((w) => (
                    <NativeSelectOption key={w} value={w}>{w}px</NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>

              {(
                [
                  { field: 'upperColor', label: 'Upper Band Color', dashed: false },
                  { field: 'middleColor', label: 'Middle Band Color', dashed: true },
                  { field: 'lowerColor', label: 'Lower Band Color', dashed: false },
                ] as const
              ).map(({ field, label, dashed }) => (
                <div key={field} className="flex items-center justify-between gap-4 px-3.5 py-3">
                  <span className="text-xs font-medium text-foreground">{label}</span>
                  <div className="flex items-center gap-2.5">
                    {renderPreviewLine(indicatorStyles.bb[field], indicatorStyles.bb.lineWidth, dashed)}
                    <input
                      type="color"
                      aria-label={label}
                      value={indicatorStyles.bb[field]}
                      onChange={(e) => updateIndicatorStyle('bb', { [field]: e.target.value })}
                      className="w-9 h-9 bg-transparent border border-border rounded-md p-0.5 cursor-pointer"
                    />
                  </div>
                </div>
              ))}
            </GlassPanel>
          ) : key === 'macd' ? (
            <GlassPanel innerClassName="divide-y divide-white/[0.06]">
              <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">MACD Line</div>
                  <div className="text-[11px] text-muted-foreground">Color &amp; stroke thickness</div>
                </div>
                <div className="flex items-center gap-2.5">
                  {renderPreviewLine(indicatorStyles.macd.macdColor, indicatorStyles.macd.macdLineWidth)}
                  <NativeSelect
                    size="sm"
                    aria-label="MACD line thickness"
                    value={indicatorStyles.macd.macdLineWidth}
                    onChange={(e) => updateIndicatorStyle('macd', { macdLineWidth: Number(e.target.value) })}
                    className="w-20 h-9 text-xs font-mono-tabular text-foreground"
                  >
                    {INDICATOR_LINE_WIDTH_OPTIONS.map((w) => (
                      <NativeSelectOption key={w} value={w}>{w}px</NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <input
                    type="color"
                    aria-label="MACD line color"
                    value={indicatorStyles.macd.macdColor}
                    onChange={(e) => updateIndicatorStyle('macd', { macdColor: e.target.value })}
                    className="w-9 h-9 bg-transparent border border-border rounded-md p-0.5 cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Signal Line</div>
                  <div className="text-[11px] text-muted-foreground">Color &amp; stroke thickness</div>
                </div>
                <div className="flex items-center gap-2.5">
                  {renderPreviewLine(indicatorStyles.macd.signalColor, indicatorStyles.macd.signalLineWidth)}
                  <NativeSelect
                    size="sm"
                    aria-label="MACD signal line thickness"
                    value={indicatorStyles.macd.signalLineWidth}
                    onChange={(e) => updateIndicatorStyle('macd', { signalLineWidth: Number(e.target.value) })}
                    className="w-20 h-9 text-xs font-mono-tabular text-foreground"
                  >
                    {INDICATOR_LINE_WIDTH_OPTIONS.map((w) => (
                      <NativeSelectOption key={w} value={w}>{w}px</NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <input
                    type="color"
                    aria-label="MACD signal line color"
                    value={indicatorStyles.macd.signalColor}
                    onChange={(e) => updateIndicatorStyle('macd', { signalColor: e.target.value })}
                    className="w-9 h-9 bg-transparent border border-border rounded-md p-0.5 cursor-pointer"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <span className="text-xs font-medium text-foreground">Histogram Bullish Color</span>
                <input
                  type="color"
                  aria-label="MACD bullish histogram color"
                  value={indicatorStyles.macd.histUpColor}
                  onChange={(e) => updateIndicatorStyle('macd', { histUpColor: e.target.value })}
                  className="w-9 h-9 bg-transparent border border-border rounded-md p-0.5 cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <span className="text-xs font-medium text-foreground">Histogram Bearish Color</span>
                <input
                  type="color"
                  aria-label="MACD bearish histogram color"
                  value={indicatorStyles.macd.histDownColor}
                  onChange={(e) => updateIndicatorStyle('macd', { histDownColor: e.target.value })}
                  className="w-9 h-9 bg-transparent border border-border rounded-md p-0.5 cursor-pointer"
                />
              </div>
            </GlassPanel>
          ) : (
            <GlassPanel innerClassName="divide-y divide-white/[0.06]">
              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Line Preview</div>
                  <div className="text-[11px] text-muted-foreground">{meta.description}</div>
                </div>
                {renderPreviewLine(indicatorStyles[key].color, indicatorStyles[key].lineWidth)}
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Line Thickness</div>
                  <div className="text-[11px] text-muted-foreground">Stroke width in pixels</div>
                </div>
                <NativeSelect
                  size="sm"
                  aria-label={`${meta.name} line thickness`}
                  value={indicatorStyles[key].lineWidth}
                  onChange={(e) => updateIndicatorStyle(key, { lineWidth: Number(e.target.value) })}
                  className="w-20 h-9 text-xs font-mono-tabular text-foreground"
                >
                  {INDICATOR_LINE_WIDTH_OPTIONS.map((w) => (
                    <NativeSelectOption key={w} value={w}>{w}px</NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Line Color</div>
                  <div className="text-[11px] text-muted-foreground font-mono-tabular uppercase">
                    {indicatorStyles[key].color}
                  </div>
                </div>
                <input
                  type="color"
                  aria-label={`${meta.name} line color`}
                  value={indicatorStyles[key].color}
                  onChange={(e) => updateIndicatorStyle(key, { color: e.target.value })}
                  className="w-9 h-9 bg-transparent border border-border rounded-md p-0.5 cursor-pointer"
                />
              </div>
            </GlassPanel>
          )}
        </div>
      </div>
    );
  };

  const renderSmcWorkspace = () => {
    const enabled = indicators.smc.enabled;
    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {/* SMC Header + Sub-Menu Tabs */}
        <div className="px-4 sm:px-5 pt-3.5 pb-0 border-b border-white/[0.07] bg-white/[0.02] shrink-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-foreground truncate">
                  Smart Money Concepts
                </h3>
                <span className="text-xs font-mono-tabular text-muted-foreground">
                  · {smcEnabledCount}/{SMC_TOTAL_LAYERS} layers
                </span>
              </div>
              <p className="text-[11.5px] text-muted-foreground truncate">
                Market structure, order blocks, fair value gaps &amp; period reference levels
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  onChangeIndicators({
                    ...indicators,
                    smc: { ...DEFAULT_SMC_CONFIG, enabled: indicators.smc.enabled },
                  });
                  flashNotice('Smart Money Concepts settings reset to defaults.');
                }}
                className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reset</span>
              </Button>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
                <span>Enable</span>
                <Switch
                  checked={enabled}
                  onCheckedChange={(c) => updateSmc({ enabled: Boolean(c) })}
                  aria-label="Enable Smart Money Concepts overlay"
                />
              </label>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Smart Money Concepts sub-menus"
            className="flex items-center gap-5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {(
              [
                { id: 'structures', label: 'Structures & Levels' },
                { id: 'zones', label: 'Zones & Triggers' },
                { id: 'parameters', label: 'Engine Inputs' },
                { id: 'style', label: 'Style & Opacity' },
              ] as const
            ).map((tab) => {
              const selected = smcSubTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setSmcSubTab(tab.id)}
                  className={`pb-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    selected
                      ? 'border-primary text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* SMC Sub-Menu Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y p-4 sm:p-5 space-y-4">
          <GlassPanel innerClassName="p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-xs font-medium text-foreground">HTF Candle</div>
                <div className="text-[11px] text-muted-foreground">
                  Fixed bar-offset higher timeframe candle projection
                </div>
              </div>
              <Switch
                checked={indicators.smc.showHtfCandle !== false}
                onCheckedChange={(c) => updateSmc({ showHtfCandle: Boolean(c) })}
                aria-label="Toggle HTF Candle widget"
                data-testid="smc-toggle-htf-candle"
              />
            </div>

            {indicators.smc.showHtfCandle !== false && (
              <div className="grid grid-cols-3 gap-2 pt-2.5 border-t border-border/60">
                <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                  <span>Timeframe</span>
                  <NativeSelect
                    size="sm"
                    aria-label="HTF Candle timeframe"
                    value={indicators.smc.htfManualTf ?? 'auto'}
                    onChange={(e) =>
                      updateSmc({
                        htfManualTf: e.target.value as NonNullable<IndicatorSettings['smc']['htfManualTf']>,
                      })
                    }
                    className="h-8 text-xs font-mono-tabular text-foreground"
                  >
                    <NativeSelectOption value="auto">Auto</NativeSelectOption>
                    <NativeSelectOption value="5">5m</NativeSelectOption>
                    <NativeSelectOption value="15">15m</NativeSelectOption>
                    <NativeSelectOption value="30">30m</NativeSelectOption>
                    <NativeSelectOption value="60">1H</NativeSelectOption>
                    <NativeSelectOption value="120">2H</NativeSelectOption>
                    <NativeSelectOption value="240">4H</NativeSelectOption>
                    <NativeSelectOption value="D">D</NativeSelectOption>
                    <NativeSelectOption value="W">W</NativeSelectOption>
                    <NativeSelectOption value="M">M</NativeSelectOption>
                  </NativeSelect>
                </label>

                <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                  <span>Offset (bars)</span>
                  <Input
                    type="number"
                    min={5}
                    max={80}
                    aria-label="HTF Candle right offset in bars"
                    value={indicators.smc.htfOffsetBars ?? 30}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) {
                        updateSmc({ htfOffsetBars: Math.max(5, Math.min(80, Math.round(val))) });
                      }
                    }}
                    className="h-8 bg-background border-input text-xs font-mono-tabular text-right"
                  />
                </label>

                <label className="flex flex-col gap-1 text-[10.5px] text-muted-foreground">
                  <span>Width (bars)</span>
                  <Input
                    type="number"
                    min={2}
                    max={16}
                    aria-label="HTF Candle width in bars"
                    value={indicators.smc.htfWidthBars ?? 6}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (Number.isFinite(val)) {
                        updateSmc({ htfWidthBars: Math.max(2, Math.min(16, Math.round(val))) });
                      }
                    }}
                    className="h-8 bg-background border-input text-xs font-mono-tabular text-right"
                  />
                </label>
              </div>
            )}
          </GlassPanel>

          <div className={!enabled ? 'opacity-65 space-y-4' : 'space-y-4'}>
          {!enabled && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card/50 px-3.5 py-2.5 text-xs text-muted-foreground">
              <span>SMC overlay is currently turned off on the chart.</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => updateSmc({ enabled: true })}
              >
                Enable SMC
              </Button>
            </div>
          )}

          {smcSubTab === 'structures' && (
            <GlassPanel innerClassName="divide-y divide-white/[0.06]">
              {SMC_STRUCTURE_ITEMS.map((item) => {
                const rawVal = indicators.smc[item.key];
                const checked = rawVal === undefined ? item.defaultVal : Boolean(rawVal);
                return (
                  <label
                    key={item.key}
                    className="flex items-center justify-between gap-4 px-3.5 py-2.5 min-h-[52px] cursor-pointer hover:bg-accent/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground">{item.label}</div>
                      <div className="text-[11px] text-muted-foreground">{item.desc}</div>
                    </div>
                    <Checkbox
                      disabled={!enabled}
                      checked={checked}
                      onCheckedChange={(c) => updateSmc({ [item.key]: Boolean(c) })}
                    />
                  </label>
                );
              })}
            </GlassPanel>
          )}

          {smcSubTab === 'zones' && (
            <GlassPanel innerClassName="divide-y divide-white/[0.06]">
              {SMC_ZONE_ITEMS.map((item) => {
                const rawVal = indicators.smc[item.key];
                const checked = rawVal === undefined ? item.defaultVal : Boolean(rawVal);
                return (
                  <label
                    key={item.key}
                    className="flex items-center justify-between gap-4 px-3.5 py-2.5 min-h-[52px] cursor-pointer hover:bg-accent/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-foreground">{item.label}</div>
                      <div className="text-[11px] text-muted-foreground">{item.desc}</div>
                    </div>
                    <Checkbox
                      disabled={!enabled}
                      checked={checked}
                      onCheckedChange={(c) => updateSmc({ [item.key]: Boolean(c) })}
                    />
                  </label>
                );
              })}
            </GlassPanel>
          )}

          {smcSubTab === 'parameters' && (
            <GlassPanel innerClassName="divide-y divide-white/[0.06]">
              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Swing Length</div>
                  <div className="text-[11px] text-muted-foreground">Bars per swing pivot lookback (5 – 200)</div>
                </div>
                <Input
                  type="number"
                  min={5}
                  max={200}
                  disabled={!enabled}
                  value={indicators.smc.swingLength ?? 50}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      updateSmc({ swingLength: Math.max(5, Math.min(200, Math.round(val))) });
                    }
                  }}
                  className="w-24 h-9 bg-background border-input text-xs font-mono-tabular text-right"
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Internal Length</div>
                  <div className="text-[11px] text-muted-foreground">Micro structure lookback (2 – 50)</div>
                </div>
                <Input
                  type="number"
                  min={2}
                  max={50}
                  disabled={!enabled}
                  value={indicators.smc.internalLength ?? 5}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      updateSmc({ internalLength: Math.max(2, Math.min(50, Math.round(val))) });
                    }
                  }}
                  className="w-24 h-9 bg-background border-input text-xs font-mono-tabular text-right"
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Internal Order Block Count</div>
                  <div className="text-[11px] text-muted-foreground">Max active internal order blocks (1 – 20)</div>
                </div>
                <Input
                  type="number"
                  min={1}
                  max={20}
                  disabled={!enabled}
                  value={indicators.smc.internalObCount ?? 5}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      updateSmc({ internalObCount: Math.max(1, Math.min(20, Math.round(val))) });
                    }
                  }}
                  className="w-24 h-9 bg-background border-input text-xs font-mono-tabular text-right"
                />
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Order Block Filter</div>
                  <div className="text-[11px] text-muted-foreground">Volatility threshold method for OB validation</div>
                </div>
                <NativeSelect
                  size="sm"
                  disabled={!enabled}
                  value={indicators.smc.obFilter ?? 'atr'}
                  onChange={(e) =>
                    updateSmc({ obFilter: e.target.value === 'cmr' ? 'cmr' : 'atr' })
                  }
                  className="w-28 h-9 text-xs text-foreground"
                >
                  <NativeSelectOption value="atr">ATR (200)</NativeSelectOption>
                  <NativeSelectOption value="cmr">CMR</NativeSelectOption>
                </NativeSelect>
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3">
                <div>
                  <div className="text-xs font-medium text-foreground">Order Block Mitigation Mode</div>
                  <div className="text-[11px] text-muted-foreground">Invalidate on close hold or first wick touch</div>
                </div>
                <NativeSelect
                  size="sm"
                  disabled={!enabled}
                  value={indicators.smc.obTapMode ?? 'hold'}
                  onChange={(e) =>
                    updateSmc({ obTapMode: e.target.value === 'touch' ? 'touch' : 'hold' })
                  }
                  className="w-28 h-9 text-xs text-foreground"
                >
                  <NativeSelectOption value="hold">Hold</NativeSelectOption>
                  <NativeSelectOption value="touch">Touch</NativeSelectOption>
                </NativeSelect>
              </div>

              <div className="flex items-center justify-between gap-4 px-3.5 py-3 min-h-[52px]">
                <div>
                  <div className="text-xs font-medium text-foreground">FVG Auto Threshold</div>
                  <div className="text-[11px] text-muted-foreground">Automatically filter insignificant fair value gaps</div>
                </div>
                <Switch
                  disabled={!enabled}
                  checked={indicators.smc.fvgAutoThreshold !== false}
                  onCheckedChange={(c) => updateSmc({ fvgAutoThreshold: Boolean(c) })}
                />
              </div>
            </GlassPanel>
          )}

          {smcSubTab === 'style' && (
            <div className="space-y-4">
              <GlassPanel innerClassName="p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">Box Fill Opacity</span>
                  <button
                    type="button"
                    disabled={!enabled}
                    onClick={() =>
                      updateSmc({ obBoxOpacity: 50, fvgBoxOpacity: 50, oteBoxOpacity: 50 })
                    }
                    className="text-xs text-primary hover:underline disabled:opacity-40 cursor-pointer"
                  >
                    Reset 50%
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {(
                    [
                      { key: 'obBoxOpacity', label: 'Order Blocks' },
                      { key: 'fvgBoxOpacity', label: 'Fair Value Gaps' },
                      { key: 'oteBoxOpacity', label: 'OTE Zone' },
                    ] as const
                  ).map((item) => {
                    const pct =
                      typeof indicators.smc[item.key] === 'number'
                        ? Math.max(0, Math.min(100, Math.round(indicators.smc[item.key]!)))
                        : 50;
                    return (
                      <div key={item.key} className="space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-muted-foreground">{item.label}</span>
                          <span className="font-mono-tabular font-medium text-foreground">{pct}%</span>
                        </div>
                        <Slider
                          min={0}
                          max={100}
                          step={5}
                          disabled={!enabled}
                          value={[pct]}
                          onValueChange={(val) => {
                            const nextVal = Array.isArray(val) ? val[0] : val;
                            if (typeof nextVal === 'number') {
                              updateSmc({ [item.key]: nextVal });
                            }
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </GlassPanel>

              <GlassPanel innerClassName="divide-y divide-white/[0.06]">
                {(
                  [
                    { label: 'Bullish Structure & OB', key: 'bullColor', fallback: '#10b981' },
                    { label: 'Bearish Structure & OB', key: 'bearColor', fallback: '#f43f5e' },
                    { label: 'FVG Interior Fill', key: 'fvgFillColor', fallback: '#2962ff' },
                    { label: 'Bullish FVG Outline', key: 'fvgBullOutlineColor', fallback: '#10b981' },
                    { label: 'Bearish FVG Outline', key: 'fvgBearOutlineColor', fallback: '#f43f5e' },
                  ] as const
                ).map((row) => (
                  <label
                    key={row.key}
                    className="flex items-center justify-between gap-4 px-3.5 py-2.5 cursor-pointer"
                  >
                    <span className="text-xs font-medium text-foreground">{row.label}</span>
                    <input
                      type="color"
                      disabled={!enabled}
                      value={(indicators.smc[row.key] as string | undefined) ?? row.fallback}
                      onChange={(e) => updateSmc({ [row.key]: e.target.value })}
                      className="w-9 h-8 bg-transparent border border-border rounded-md p-0.5 cursor-pointer disabled:opacity-40"
                    />
                  </label>
                ))}
              </GlassPanel>
            </div>
          )}
          </div>
        </div>
      </div>
    );
  };

  const renderPresetsWorkspace = () => {
    return (
      <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y p-4 sm:p-5 space-y-4">
        {/* Save Current Active Setup as Named Preset */}
        <GlassPanel innerClassName="p-3.5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="text-xs font-semibold text-foreground">Save Current Setup as Preset</h3>
              <p className="text-[11.5px] text-muted-foreground mt-0.5">
                Active now:{' '}
                <span className="text-foreground font-medium">
                  {activeLabels.length > 0 ? activeLabels.join(' · ') : 'Clean Chart'}
                </span>
              </p>
            </div>
            <span className="text-[11px] font-mono-tabular text-muted-foreground shrink-0">
              {presets.length} saved
            </span>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <Input
              ref={presetInputRef}
              type="text"
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveNamedPreset();
              }}
              placeholder={`Preset name (auto: ${autoPresetName})`}
              aria-label="Indicator preset name"
              className="flex-1 h-9 bg-background border-input text-xs text-foreground"
            />
            <Button
              type="button"
              size="sm"
              data-testid="save-indicator-preset-btn"
              onClick={handleSaveNamedPreset}
              className="h-9 px-4 text-xs font-semibold gap-1.5 shrink-0"
            >
              <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save Preset</span>
            </Button>
          </div>
        </GlassPanel>

        {/* Saved Presets List */}
        <section className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-medium text-muted-foreground">Saved Presets</h3>
            <span className="text-[11px] text-muted-foreground">
              Click any preset to apply · Star sets startup default
            </span>
          </div>

          {presets.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-8 px-4 text-center text-xs text-muted-foreground">
              No saved presets yet. Enter a name above or click <strong className="text-foreground">Save Preset</strong> to store your current indicators.
            </div>
          ) : (
            <GlassPanel innerClassName="divide-y divide-white/[0.06]">
              {presets.map((preset) => {
                const matched = doesPresetMatchIndicators(preset, indicators);
                const tags = summarizeEnabledIndicators(preset.indicators);
                return (
                  <div
                    key={preset.id}
                    className={`flex items-center justify-between gap-3 px-3.5 py-2.5 min-h-[52px] transition-colors ${
                      matched ? 'bg-emerald-500/[0.07]' : 'hover:bg-accent/40'
                    }`}
                  >
                    <button
                      type="button"
                      data-testid={`modal-apply-preset-${preset.id}`}
                      aria-label={`Apply indicator preset ${preset.name}`}
                      onClick={() => {
                        onApplyPreset(preset);
                        flashNotice(`Applied preset "${preset.name}".`);
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer group"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[13px] font-medium text-foreground group-hover:text-primary truncate">
                          {preset.name}
                        </span>
                        {matched && (
                          <span className="text-[11px] font-medium text-emerald-400 shrink-0">
                            Active
                          </span>
                        )}
                        {preset.isDefault && (
                          <span className="text-[11px] font-medium text-primary shrink-0">
                            Startup Default
                          </span>
                        )}
                      </div>
                      <div className="text-[11.5px] font-mono-tabular text-muted-foreground truncate mt-0.5">
                        {tags.length > 0 ? tags.join(' · ') : 'Clean Chart'}
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => {
                          onSetDefaultPreset(preset.id);
                          flashNotice(`Set "${preset.name}" as startup default.`);
                        }}
                        title={preset.isDefault ? 'Startup default preset' : 'Set as startup default'}
                        aria-label={`Set ${preset.name} as startup default`}
                        className={`h-9 w-9 ${
                          preset.isDefault
                            ? 'text-primary'
                            : 'text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <Star
                          className="w-4 h-4"
                          fill={preset.isDefault ? 'currentColor' : 'none'}
                          aria-hidden="true"
                        />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => {
                          onDeletePreset(preset.id);
                          flashNotice(`Deleted preset "${preset.name}".`);
                        }}
                        title="Delete preset"
                        aria-label={`Delete preset ${preset.name}`}
                        className="h-9 w-9 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="w-4 h-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </GlassPanel>
          )}
        </section>
      </div>
    );
  };

  const renderCatalogWorkspace = () => {
    const isAll = activeCategory === 'all';
    const hasSearch = normalizedQuery.length > 0;

    return (
      <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
        {/* Vela-style Search Bar */}
        {(isAll || activeCategory === 'overlays' || activeCategory === 'oscillators' || activeCategory === 'volume') && (
          <div className="px-4 sm:px-5 py-3 border-b border-white/[0.07] bg-white/[0.02] shrink-0">
            <div className="relative flex items-center">
              <Search
                className="w-4 h-4 text-muted-foreground absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search indicators (E20, E200, VWAP, RSI, VP, SMC...)"
                aria-label="Search indicators"
                className="h-10 pl-9 pr-9 bg-black/25 border-white/[0.12] text-xs sm:text-[13px] text-foreground"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear indicator search"
                  className="absolute right-2.5 p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto overscroll-contain touch-pan-y p-4 sm:p-5 space-y-5">
          {/* Vela-style "On chart · N" elevated summary panel when in All view */}
          {isAll && (onChartBuiltIns.length > 0 || showSmcOnChart || showBobOnChart) && (
            <GlassPanel
              className="from-chart-1/35 via-white/[0.08] to-white/[0.02]"
              innerClassName="p-3 space-y-2 bg-popover/74"
            >
              <div className="flex items-center justify-between px-1">
                <h3 className="text-xs font-medium text-foreground font-mono-tabular">
                  On chart · {onChartBuiltIns.length + (showPeriodLevelsOnChart ? 1 : 0) + (showSmcOnChart ? 1 : 0) + (showBobOnChart ? 1 : 0)}
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onChangeIndicators({
                      ...indicators,
                      ema20: false,
                      ema50: false,
                      ema200: false,
                      sma50: false,
                      vwap: false,
                      bb: false,
                      volume: false,
                      volumeProfile: false,
                      tickLevel: false,
                      rsi: false,
                      macd: false,
                      atr: false,
                      periodLevels: { ...plCfg, enabled: false },
                      volumeBubbles: { ...vbCfg, enabled: false },
                      smc: { ...indicators.smc, enabled: false },
                    })
                  }
                  className="text-[11px] text-muted-foreground hover:text-destructive cursor-pointer"
                >
                  Clear all
                </button>
              </div>
              <div className="divide-y divide-border/50">
                {onChartBuiltIns.map((item) => {
                  const isEmaPair = item.key === 'ema20';
                  const isRsi = item.key === 'rsi';
                  const rowColor = getIndicatorSwatchColor(item);
                  const widthMeta = getIndicatorStyleMeta(item);
                  const isSubMenuKey =
                    item.key === 'rsi' ||
                    isEmaPair ||
                    item.key === 'ema200' ||
                    item.key === 'sma50' ||
                    item.key === 'vwap' ||
                    item.key === 'bb' ||
                    item.key === 'macd' ||
                    item.key === 'atr';
                  return (
                    <div
                      key={`onchart-${item.key}`}
                      className="flex items-center justify-between gap-2 py-2 px-1"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {isEmaPair ? (
                          <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: indicatorStyles.ema20.color }}
                            />
                            <span
                              className="w-2 h-2 rounded-full"
                              style={{ backgroundColor: indicatorStyles.ema50.color }}
                            />
                          </span>
                        ) : (
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: rowColor }}
                            aria-hidden="true"
                          />
                        )}
                        <span className="text-xs font-medium text-foreground truncate">
                          {isRsi ? `RSI (${rsiCfg.rsi1Length}/${rsiCfg.rsi2Length})` : item.name}
                        </span>
                        <span className="text-[11px] text-muted-foreground shrink-0 font-mono-tabular">
                          {item.placement}{widthMeta ? ` · ${widthMeta}` : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {item.configurable && isSubMenuKey && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={() =>
                              openIndicatorSubMenu(
                                (isEmaPair ? 'ema20_50' : item.key) as IndicatorSubMenu,
                                'all'
                              )
                            }
                            aria-label={`Configure ${item.name}`}
                            className="h-8 w-8 text-muted-foreground hover:text-foreground"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() =>
                            isEmaPair
                              ? onChangeIndicators({ ...indicators, ema20: false, ema50: false })
                              : toggleStandard(item.key)
                          }
                          aria-label={`Remove ${item.name} from chart`}
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
                {showBobOnChart && (
                  <div className="flex items-center justify-between gap-2 py-2 px-1">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: resolveVolumeBubbleColors(vbCfg).buyColor }}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-medium text-foreground truncate">
                        Volume Bubbles
                      </span>
                      <span className="text-[11px] text-muted-foreground font-mono-tabular shrink-0">
                        {vbCfg.consensusMode === 'any'
                          ? 'Any'
                          : vbCfg.consensusMode === 'all'
                            ? '3/3'
                            : '2/3'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => openIndicatorSubMenu('volumeBubbles', 'all')}
                        aria-label="Configure Volume Bubbles"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => updateVb({ enabled: false })}
                        aria-label="Remove Volume Bubbles from chart"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                )}
                {showPeriodLevelsOnChart && (
                  <div className="flex items-center justify-between gap-2 py-2 px-1">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
                        <span
                          className={`w-2 h-2 rounded-full ${plCfg.showDaily ? '' : 'opacity-25'}`}
                          style={{ backgroundColor: plCfg.dailyColor }}
                        />
                        <span
                          className={`w-2 h-2 rounded-full ${plCfg.showWeekly ? '' : 'opacity-25'}`}
                          style={{ backgroundColor: plCfg.weeklyColor }}
                        />
                        <span
                          className={`w-2 h-2 rounded-full ${plCfg.showMonthly ? '' : 'opacity-25'}`}
                          style={{ backgroundColor: plCfg.monthlyColor }}
                        />
                      </span>
                      <span className="text-xs font-medium text-foreground truncate">
                        PD / PW / PM Levels
                      </span>
                      <span className="text-[11px] text-muted-foreground font-mono-tabular shrink-0">
                        {[
                          plCfg.showDaily ? 'PD' : null,
                          plCfg.showWeekly ? 'PW' : null,
                          plCfg.showMonthly ? 'PM' : null,
                        ]
                          .filter(Boolean)
                          .join('/') || 'Off'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => openIndicatorSubMenu('periodLevels', 'all')}
                        aria-label="Configure PD / PW / PM Levels"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => updatePl({ enabled: false })}
                        aria-label="Remove PD / PW / PM Levels from chart"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                )}
                {showSmcOnChart && (
                  <div className="flex items-center justify-between gap-2 py-2 px-1">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: indicators.smc.bullColor || '#10b981' }}
                        aria-hidden="true"
                      />
                      <span className="text-xs font-medium text-foreground truncate">
                        Smart Money Concepts
                      </span>
                      <span className="text-[11px] text-muted-foreground font-mono-tabular shrink-0">
                        {smcEnabledCount}/{SMC_TOTAL_LAYERS} layers
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={openSmcCategory}
                        aria-label="Configure Smart Money Concepts"
                        className="h-8 w-8 text-muted-foreground hover:text-foreground"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => updateSmc({ enabled: false })}
                        aria-label="Remove Smart Money Concepts from chart"
                        className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </GlassPanel>
          )}

          {/* Category Groups */}
          {isAll && (
            <>
              {renderCategoryGroup('Trend & Overlays', overlayItems, false, false, matchesPeriodLevels)}
              {renderCategoryGroup('Oscillators & Momentum', oscillatorItems)}
              {renderCategoryGroup('Volume & Orderflow', volumeItems, false, matchesBob)}
              {matchesSmc && renderCategoryGroup('Smart Money Concepts', [], true)}
              {hasSearch &&
                overlayItems.length === 0 &&
                oscillatorItems.length === 0 &&
                volumeItems.length === 0 &&
                !matchesPeriodLevels &&
                !matchesBob &&
                !matchesSmc && (
                  <div className="py-10 text-center text-xs text-muted-foreground">
                    No indicators match &ldquo;{searchQuery.trim()}&rdquo;.
                  </div>
                )}
            </>
          )}

          {activeCategory === 'overlays' && (
            overlayItems.length > 0 || matchesPeriodLevels ? (
              renderCategoryGroup('Trend & Overlays', overlayItems, false, false, matchesPeriodLevels)
            ) : (
              <div className="py-10 text-center text-xs text-muted-foreground">
                No overlay indicators match your search.
              </div>
            )
          )}

          {activeCategory === 'oscillators' && (
            oscillatorItems.length > 0 ? (
              renderCategoryGroup('Oscillators & Momentum', oscillatorItems)
            ) : (
              <div className="py-10 text-center text-xs text-muted-foreground">
                No oscillators match your search.
              </div>
            )
          )}

          {activeCategory === 'volume' && (
            volumeItems.length > 0 || matchesBob ? (
              renderCategoryGroup('Volume & Orderflow', volumeItems, false, matchesBob)
            ) : (
              <div className="py-10 text-center text-xs text-muted-foreground">
                No volume indicators match your search.
              </div>
            )
          )}
        </div>
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-labelledby="indicators-modal-title"
        className="fixed top-auto bottom-0 left-0 right-0 translate-x-0 translate-y-0 max-w-none w-full rounded-t-[24px] rounded-b-none p-px pb-0 sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:-translate-y-1/2 sm:w-[calc(100vw-2rem)] sm:max-w-4xl sm:rounded-[22px] sm:p-px h-[90dvh] sm:h-[650px] max-h-[90dvh] bg-gradient-to-b from-white/[0.22] via-white/[0.08] to-white/[0.04] border-0 ring-0 gap-0 overflow-hidden flex flex-col shadow-[0_32px_90px_-20px_rgba(0,0,0,0.92)]"
      >
        <div className="relative flex flex-col min-h-0 flex-1 rounded-t-[23px] sm:rounded-[21px] bg-background/86 backdrop-blur-2xl overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-[radial-gradient(ellipse_70%_60%_at_50%_0%,rgba(129,140,248,0.13),transparent_72%)]"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-12 top-0 h-px bg-gradient-to-r from-transparent via-chart-1/45 to-transparent"
          />

          {/* Mobile sheet grab handle */}
          <div aria-hidden="true" className="sm:hidden relative flex justify-center pt-2.5 pb-1 shrink-0">
            <span className="h-1 w-9 rounded-full bg-white/20" />
          </div>

          {/* Glass Header */}
          <DialogHeader className="relative px-4 sm:px-5 pt-2 pb-3 sm:py-3.5 border-b border-white/[0.07] flex-row items-center justify-between gap-3 space-y-0 bg-white/[0.02] shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="size-8 rounded-[10px] bg-chart-2/14 ring-1 ring-inset ring-chart-1/25 flex items-center justify-center shrink-0">
                <SlidersHorizontal className="size-4 text-chart-1" aria-hidden="true" />
              </div>
              <div className="flex items-center gap-2 min-w-0">
                <DialogTitle id="indicators-modal-title" className="text-[15px] font-semibold tracking-[-0.015em] text-foreground">
                  Indicators
                </DialogTitle>
                <span className="text-xs font-mono-tabular text-muted-foreground truncate">
                  · {activeCount} active
                </span>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close indicators modal"
              className="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/[0.08] shrink-0"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </DialogHeader>

          {/* Main Split Layout (Left Category Sidebar on Desktop, Horizontal Nav Strip on Mobile) */}
          <div className="relative flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
            <nav
              aria-label="Indicator categories"
              className="flex md:flex-col gap-1 px-2.5 py-2 md:py-3 md:w-[216px] border-b md:border-b-0 md:border-r border-white/[0.07] bg-black/20 overflow-x-auto md:overflow-y-auto shrink-0 touch-pan-x md:touch-pan-y [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {categories.map((cat) => {
                const Icon = cat.icon;
                const selected = activeCategory === cat.id && subMenu === null;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => selectCategory(cat.id)}
                    aria-current={selected ? 'page' : undefined}
                    className={`flex items-center justify-between gap-2 px-3 py-2 min-h-[40px] rounded-xl text-xs font-medium transition-all shrink-0 md:w-full text-left cursor-pointer whitespace-nowrap ${
                      selected
                        ? 'bg-gradient-to-r from-chart-2/25 to-white/[0.08] text-foreground ring-1 ring-inset ring-chart-1/35 shadow-xs'
                        : 'text-muted-foreground hover:text-foreground hover:bg-white/[0.06]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className={`w-4 h-4 shrink-0 ${selected ? 'text-chart-1' : ''}`} aria-hidden="true" />
                      <span className="truncate">{cat.label}</span>
                    </span>
                    {cat.count && (
                      <span
                        className={`text-[11px] font-mono-tabular shrink-0 ${
                          selected ? 'text-chart-1' : 'text-muted-foreground/85'
                        }`}
                      >
                        {cat.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Main Workspace Area */}
            <div className="flex-1 min-w-0 flex flex-col min-h-0 overflow-hidden bg-transparent">
            {notice && (
              <div
                role="status"
                className="mx-4 sm:mx-5 mt-3 flex items-center gap-1.5 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/35 rounded-lg px-3 py-2 shrink-0"
              >
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{notice}</span>
              </div>
            )}

            {subMenu === 'rsi'
              ? renderRsiSubMenu()
              : subMenu === 'volumeBubbles'
                ? renderVolumeBubblesSubMenu()
                : subMenu === 'periodLevels'
                  ? renderPeriodLevelsSubMenu()
                  : subMenu === 'ema20_50'
                    ? renderEmaPairSubMenu()
                    : subMenu !== null
                      ? renderIndicatorStyleSubMenu(subMenu)
                      : activeCategory === 'smc'
                        ? renderSmcWorkspace()
                        : activeCategory === 'presets'
                          ? renderPresetsWorkspace()
                          : renderCatalogWorkspace()}
          </div>
        </div>

        {/* Clean Unambiguous Footer */}
        <DialogFooter className="relative mx-0 mb-0 px-4 sm:px-5 py-2.5 pb-safe border-t border-white/[0.07] flex-row items-center justify-between gap-2 shrink-0 bg-white/[0.02] sm:justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              data-testid="save-indicator-settings-btn"
              onClick={handleSetAsDefault}
              title="Save current indicators and parameters as your startup default setup"
              className="h-9 sm:h-8 rounded-lg border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.08] text-xs gap-1.5 whitespace-nowrap"
            >
              <Star className="w-3.5 h-3.5 text-chart-1" aria-hidden="true" />
              <span>Set as Default</span>
            </Button>

            {activeCategory !== 'presets' && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  selectCategory('presets');
                  window.setTimeout(() => presetInputRef.current?.focus(), 40);
                }}
                className="h-9 sm:h-8 rounded-lg text-xs text-muted-foreground hover:text-foreground hover:bg-white/[0.06] gap-1.5 whitespace-nowrap"
              >
                <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Save as Preset</span>
                <span className="sm:hidden">Presets</span>
              </Button>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-[11.5px] text-muted-foreground">
              Changes apply live
            </span>
            <Button
              type="button"
              size="sm"
              onClick={onClose}
              className="h-9 sm:h-8 px-4 rounded-lg text-xs font-semibold"
            >
              Done
            </Button>
          </div>
        </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  );
}
