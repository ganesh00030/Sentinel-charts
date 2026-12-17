import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  Filter,
  HelpCircle,
  History,
  Layers,
  ListChecks,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Plus,
  Radio,
  Search,
  Send,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  TrendingDown,
  TrendingUp,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import {
  BYBIT_INTERVALS,
  CRYPTOCAP_USDTD_SYMBOL,
  evaluateTrendlinePriceAt,
  isCryptocapUsdtD,
  isTrendlineAlertCondition,
  type AlertConditionType,
  type AlertLogRecord,
  type AlertRuleRecord,
  type AlertTriggerFrequency,
  type BybitInterval,
  type BybitPerpInstrument,
  type BybitTicker,
  type NotificationSettings,
  type UserProfile,
} from '../../shared/types';
import { formatPrice, INTERVAL_LABELS } from '../lib/format';
import { computeTickerDayChangePcnt } from '../lib/watchlistSort';
import {
  fetchVapidPublicKey,
  getAccessToken,
  saveSmcEventConfig,
  saveWebPushSubscription,
  sendTestDevicePush,
  testSmcEventRule,
} from '../lib/api';
import {
  ALL_SMC_EVENTS_MAP,
  describeSmcRule,
  loadAlertsWatchlist,
  loadSmcSentinelRules,
  MTF_HTF_STRAT_EVENT_IDS,
  MTF_LTF_TO_HTF_MAP,
  parseSmcSentinelBackupJson,
  saveAlertsWatchlist,
  saveSmcSentinelRules,
  SMC_EVENT_GROUPS,
  SMC_SENTINEL_TIMEFRAMES,
  type SmcCombineMode,
  type SmcDirection,
  type SmcSentinelAlertRule,
  type SmcSentinelTimeframe,
  type SmcTrendFilter,
} from '../lib/smcSentinelConfig';
import {
  formatAlertEventLabel,
  type MutedAlertFilters,
} from '../lib/alertToastFilters';
import {
  dispatchDeviceAlertNotification,
  getAndroidBackgroundAlertDiagnostics,
  getDeviceNotificationPermissionState,
  isAndroidFcmConfigured,
  isNativeAndroid,
  isWebPushSupported,
  registerWebPushSubscription,
  requestAndroidExactAlarmPermission,
  requestDeviceNotificationPermission,
  requestIgnoreAndroidBatteryOptimizations,
  saveJsonBackupToDevice,
  syncAndroidBackgroundAlertPoller,
  type AndroidBackgroundAlertDiagnostics,
} from '../lib/nativeBridge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Switch } from '@/components/ui/switch';

export interface TelegramVerifyResult {
  ok: boolean;
  verified: boolean;
  serverConfigured?: boolean;
  isForum?: boolean;
  chatTitle?: string;
  botUsername?: string;
  telegramTopics?: Record<string, { threadId: number; topicName: string }>;
  message?: string;
  error?: string;
}

export interface TelegramTopicsSetupResult {
  ok: boolean;
  serverConfigured?: boolean;
  isForum?: boolean;
  chatTitle?: string;
  botUsername?: string;
  createdCount?: number;
  reusedCount?: number;
  failed?: Array<{ key: string; name: string; error: string }>;
  telegramTopics?: Record<string, { threadId: number; topicName: string }>;
  envTopicsJson?: string;
  message?: string;
  error?: string;
}

interface SmcAlertsPanelProps {
  layout?: 'vertical' | 'horizontal';
  symbol: string;
  interval: BybitInterval;
  currentPrice: number | undefined;
  priceScale: number;
  user: UserProfile | null;
  alerts: AlertRuleRecord[];
  alertLogs?: AlertLogRecord[];
  notificationSettings: NotificationSettings;
  instruments?: BybitPerpInstrument[];
  tickers?: Record<string, BybitTicker>;
  onSelectSymbol?: (symbol: string) => void;
  onCreateAlert: (input: {
    symbol: string;
    timeframe: BybitInterval;
    conditionType: AlertConditionType;
    thresholdValue: number;
    thresholdUpper?: number | null;
    channels: string[];
    frequency?: AlertTriggerFrequency;
    note?: string;
  }) => Promise<void> | void;
  onToggleAlert: (id: string, active: boolean) => Promise<void> | void;
  onDeleteAlert: (id: string) => Promise<void> | void;
  onTestAlert: (id: string) => Promise<void> | void;
  onTestSmcRule?: (
    rule: SmcSentinelAlertRule,
    symbol?: string
  ) => Promise<AlertLogRecord | null> | void;
  smcSyncVersion?: number;
  mutedAlertFilters?: MutedAlertFilters;
  onUnmuteAlertRule?: (ruleId: string) => void;
  onUnmuteAlertEvent?: (eventId: string) => void;
  onClearMutedAlertFilters?: () => void;
  onSaveNotificationSettings: (input: {
    telegramChatId: string;
    fcmToken: string;
    telegramAutoTopics?: boolean;
  }) => Promise<void> | void;
  onVerifyTelegram: (
    telegramChatId: string,
    telegramAutoTopics?: boolean
  ) => Promise<TelegramVerifyResult>;
  onSetupTelegramTopics?: (input: {
    telegramChatId: string;
    timeframes: string[];
    includePrice?: boolean;
  }) => Promise<TelegramTopicsSetupResult>;
  onOpenAuth: () => void;
  onClosePanel?: () => void;
}

const CONDITION_GROUPS: Array<{
  label: string;
  items: Array<{
    value: AlertConditionType;
    label: string;
    needsThreshold: boolean;
    defaultHint?: string;
  }>;
}> = [
  {
    label: 'SMC Market Structure',
    items: [
      { value: 'smc_bos_bull', label: 'SMC Bullish BOS (Break of Structure)', needsThreshold: false },
      { value: 'smc_bos_bear', label: 'SMC Bearish BOS (Break of Structure)', needsThreshold: false },
      { value: 'smc_choch_bull', label: 'SMC Bullish CHoCH (Change of Character)', needsThreshold: false },
      { value: 'smc_choch_bear', label: 'SMC Bearish CHoCH (Change of Character)', needsThreshold: false },
      { value: 'smc_ob_tap', label: 'SMC Order Block Mitigation Tap', needsThreshold: false },
    ],
  },
  {
    label: 'Price Level Cross',
    items: [
      { value: 'price_above', label: 'Price Cross Above', needsThreshold: true },
      { value: 'price_below', label: 'Price Cross Below', needsThreshold: true },
    ],
  },
  {
    label: 'Rectangle Zone',
    items: [
      { value: 'rect_enter', label: 'Entering rectangle', needsThreshold: true },
      { value: 'rect_exit', label: 'Exiting rectangle', needsThreshold: true },
      { value: 'rect_inside', label: 'Inside rectangle', needsThreshold: true },
      { value: 'rect_outside', label: 'Outside rectangle', needsThreshold: true },
    ],
  },
  {
    label: 'Indicators',
    items: [
      { value: 'rsi_above', label: 'RSI-14 Overbought Above', needsThreshold: true, defaultHint: '70' },
      { value: 'rsi_below', label: 'RSI-14 Oversold Below', needsThreshold: true, defaultHint: '30' },
      { value: 'ema_cross_bull', label: 'EMA 20/50 Bullish Golden Cross', needsThreshold: false },
      { value: 'ema_cross_bear', label: 'EMA 20/50 Bearish Death Cross', needsThreshold: false },
    ],
  },
];

const FLAT_CONDITIONS = CONDITION_GROUPS.flatMap((g) => g.items);

type ConditionMetaItem = {
  value: AlertConditionType;
  label: string;
  needsThreshold: boolean;
  defaultHint?: string;
};

const TRENDLINE_CONDITION_META: Partial<Record<AlertConditionType, ConditionMetaItem>> = {
  trendline_cross: { value: 'trendline_cross', label: 'Crossing trendline', needsThreshold: true },
  trendline_cross_up: { value: 'trendline_cross_up', label: 'Crossing Up trendline', needsThreshold: true },
  trendline_cross_down: { value: 'trendline_cross_down', label: 'Crossing Down trendline', needsThreshold: true },
  trendline_above: { value: 'trendline_above', label: 'Greater Than trendline', needsThreshold: true },
  trendline_below: { value: 'trendline_below', label: 'Less Than trendline', needsThreshold: true },
};

const LEGACY_CONDITION_META: Partial<Record<AlertConditionType, ConditionMetaItem>> = {
  candle_close_above: { value: 'candle_close_above', label: 'Price Close Above', needsThreshold: true },
  candle_close_below: { value: 'candle_close_below', label: 'Price Close Below', needsThreshold: true },
};

export function getConditionMeta(type: AlertConditionType): ConditionMetaItem {
  return (
    FLAT_CONDITIONS.find((c) => c.value === type) ??
    TRENDLINE_CONDITION_META[type] ??
    LEGACY_CONDITION_META[type] ?? {
      value: type,
      label: type,
      needsThreshold: true,
    }
  );
}

type PanelSubTab = 'alerts' | 'watchlist' | 'price';
type RuleStatusFilter = 'all' | 'active' | 'paused';
type EditorSubTab = 'triggers' | 'logic' | 'delivery';
type EventSubmenuId = 'selected' | (typeof SMC_EVENT_GROUPS)[number]['id'];
type PriceSubTab = 'active' | 'logs' | 'channels';
type WatchlistSortMode = 'custom' | 'alpha' | 'chg_desc' | 'chg_asc';

const TIMEFRAME_PRESETS: ReadonlyArray<{
  label: string;
  tfs: SmcSentinelTimeframe[];
}> = [
  { label: 'Intraday', tfs: ['15m', '30m', '1H'] },
  { label: 'Swing', tfs: ['1H', '4H', '1D'] },
  { label: 'HTF', tfs: ['4H', '1D', '1W', 'M'] },
];

const SHORT_GROUP_LABELS: Record<string, string> = {
  market_structure: 'Structure',
  mtf_strategies: 'MTF',
  fvg: 'FVG',
  ob: 'OB Taps',
  fib: 'Fib',
  ema: 'EMA',
  rsi: 'RSI',
  three_drive: '3 Drive',
};

function formatTriggeredTime(isoOrMs?: string | number | null): string {
  if (isoOrMs === undefined || isoOrMs === null || isoOrMs === '') return 'Armed';
  const d = new Date(isoOrMs);
  if (Number.isNaN(d.getTime())) return 'Armed';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  }
  return `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })}`;
}

export const SmcAlertsPanel = memo(function SmcAlertsPanel({
  layout = 'vertical',
  symbol,
  interval,
  currentPrice,
  priceScale,
  user,
  alerts,
  alertLogs = [],
  notificationSettings,
  instruments = [],
  tickers = {},
  onSelectSymbol,
  onCreateAlert,
  onToggleAlert,
  onDeleteAlert,
  onTestAlert,
  onTestSmcRule,
  smcSyncVersion = 0,
  mutedAlertFilters,
  onUnmuteAlertRule,
  onUnmuteAlertEvent,
  onClearMutedAlertFilters,
  onSaveNotificationSettings,
  onVerifyTelegram,
  onSetupTelegramTopics,
  onOpenAuth,
  onClosePanel,
}: SmcAlertsPanelProps) {
  const isHorizontal = layout === 'horizontal';
  const [desktopFullscreen, setDesktopFullscreen] = useState(true);
  const [subTab, setSubTab] = useState<PanelSubTab>('alerts');

  // ---------- 1. SMC Sentinel Events Rules State ----------
  const [smcRules, setSmcRules] = useState<SmcSentinelAlertRule[]>(() => loadSmcSentinelRules());
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(() => {
    const initial = loadSmcSentinelRules();
    return initial[0]?.id ?? null;
  });
  const [editorExpanded, setEditorExpanded] = useState(false);
  const [ruleNameDraft, setRuleNameDraft] = useState('');
  const [ruleNameFocused, setRuleNameFocused] = useState(false);
  const ruleNameInputRef = useRef<HTMLInputElement | null>(null);
  const [confirmDeleteRuleId, setConfirmDeleteRuleId] = useState<string | null>(null);

  // Alert Manager UX Sub-menus & Filters
  const [ruleSearch, setRuleSearch] = useState('');
  const [ruleStatusFilter, setRuleStatusFilter] = useState<RuleStatusFilter>('all');
  const [editorSubTab, setEditorSubTab] = useState<EditorSubTab>('triggers');
  const [eventSearch, setEventSearch] = useState('');
  const [activeEventSubmenu, setActiveEventSubmenu] = useState<EventSubmenuId>('market_structure');
  const [mobileSubmenuOpen, setMobileSubmenuOpen] = useState(false);
  const [backupMenuOpen, setBackupMenuOpen] = useState(false);
  const [inlinePairSearch, setInlinePairSearch] = useState('');

  const [smcSavedNotice, setSmcSavedNotice] = useState<string | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);
  const [testingRuleId, setTestingRuleId] = useState<string | null>(null);
  const [testToast, setTestToast] = useState<{ title: string; body: string } | null>(null);
  const [pairsModalOpen, setPairsModalOpen] = useState(false);
  const [pairsModalFilter, setPairsModalFilter] = useState('');
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const [guideSearch, setGuideSearch] = useState('');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // ---------- 2. Separate Alerts Watchlist State ----------
  const [alertsWatchlist, setAlertsWatchlist] = useState<string[]>(() => loadAlertsWatchlist());
  const [wlAddInput, setWlAddInput] = useState('');
  const [wlSearch, setWlSearch] = useState('');
  const [wlSort, setWlSort] = useState<WatchlistSortMode>('custom');

  // ---------- 3. Live Price Alerts & Channels State ----------
  const [priceSubTab, setPriceSubTab] = useState<PriceSubTab>('active');
  const [conditionType, setConditionType] = useState<AlertConditionType>('price_above');
  const [alertInterval, setAlertInterval] = useState<BybitInterval>(interval);
  const [thresholdText, setThresholdText] = useState('');
  const [thresholdUpperText, setThresholdUpperText] = useState('');
  const [noteText, setNoteText] = useState('');
  const [frequency, setFrequency] = useState<AlertTriggerFrequency>('once');
  const [channels, setChannels] = useState<string[]>(() => ['in_app', 'telegram', 'fcm']);
  const [submitting, setSubmitting] = useState(false);
  const [priceAlertError, setPriceAlertError] = useState<string | null>(null);
  const [filterCurrentOnly, setFilterCurrentOnly] = useState(false);
  const [testingPriceAlertId, setTestingPriceAlertId] = useState<string | null>(null);

  const [telegramChatId, setTelegramChatId] = useState(notificationSettings.telegramChatId);
  const [telegramAutoTopics, setTelegramAutoTopics] = useState(
    notificationSettings.telegramAutoTopics !== false
  );
  const [fcmToken, setFcmToken] = useState(notificationSettings.fcmToken);
  const [verifyingTg, setVerifyingTg] = useState(false);
  const [settingUpTopics, setSettingUpTopics] = useState(false);
  const [tgStatus, setTgStatus] = useState<{
    tone: 'success' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const [deviceNotifPerm, setDeviceNotifPerm] = useState<'granted' | 'denied' | 'prompt'>('prompt');
  const [requestingDevicePerm, setRequestingDevicePerm] = useState(false);
  const [testingDevicePush, setTestingDevicePush] = useState(false);
  const [androidFcmReady, setAndroidFcmReady] = useState(false);
  const [androidBgDiag, setAndroidBgDiag] = useState<AndroidBackgroundAlertDiagnostics | null>(null);
  const [webPushCount, setWebPushCount] = useState<number>(
    notificationSettings.webPushSubscriptionCount ?? 0
  );

  useEffect(() => {
    setWebPushCount(notificationSettings.webPushSubscriptionCount ?? 0);
  }, [notificationSettings.webPushSubscriptionCount]);

  useEffect(() => {
    let active = true;
    const syncPerm = () => {
      void getDeviceNotificationPermissionState().then((res) => {
        if (active) setDeviceNotifPerm(res.state);
      });
      if (isNativeAndroid()) {
        void isAndroidFcmConfigured().then((ready) => {
          if (active) setAndroidFcmReady(ready);
        });
        void getAndroidBackgroundAlertDiagnostics().then((diag) => {
          if (active && diag.supported) setAndroidBgDiag(diag);
        });
      }
    };
    syncPerm();
    const onFocusOrVis = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        syncPerm();
      }
    };
    window.addEventListener('focus', onFocusOrVis);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onFocusOrVis);
    }
    return () => {
      active = false;
      window.removeEventListener('focus', onFocusOrVis);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onFocusOrVis);
      }
    };
  }, []);

  useEffect(() => {
    setAlertInterval((prev) => (prev === interval ? prev : interval));
  }, [interval]);

  useEffect(() => {
    if (
      subTab === 'price' &&
      currentPrice !== undefined &&
      Number.isFinite(currentPrice) &&
      currentPrice > 0
    ) {
      setThresholdText((cur) => (cur === '' ? currentPrice.toFixed(priceScale) : cur));
    }
  }, [subTab, symbol, currentPrice, priceScale]);

  useEffect(() => {
    const nextChatId = notificationSettings.telegramChatId;
    const nextAutoTopics = notificationSettings.telegramAutoTopics !== false;
    const nextFcmToken = notificationSettings.fcmToken;
    setTelegramChatId((prev) => (prev === nextChatId ? prev : nextChatId));
    setTelegramAutoTopics((prev) => (prev === nextAutoTopics ? prev : nextAutoTopics));
    setFcmToken((prev) => (prev === nextFcmToken ? prev : nextFcmToken));
  }, [
    notificationSettings.telegramChatId,
    notificationSettings.telegramAutoTopics,
    notificationSettings.fcmToken,
  ]);

  useEffect(() => {
    if (smcSyncVersion <= 0) return;
    const loadedRules = loadSmcSentinelRules();
    const loadedWl = loadAlertsWatchlist();
    setSmcRules(loadedRules);
    setAlertsWatchlist(loadedWl);
    setSelectedRuleId((prev) =>
      prev && loadedRules.some((r) => r.id === prev) ? prev : (loadedRules[0]?.id ?? null)
    );
  }, [smcSyncVersion]);

  useEffect(() => {
    if (!testToast) return;
    const t = setTimeout(() => setTestToast(null), 4500);
    return () => clearTimeout(t);
  }, [testToast]);

  useEffect(() => {
    if (!isHorizontal || !desktopFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (guideModalOpen || pairsModalOpen || backupMenuOpen) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      setDesktopFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isHorizontal, desktopFullscreen, guideModalOpen, pairsModalOpen, backupMenuOpen]);

  const handleSelectChartSymbol = (nextSymbol: string) => {
    onSelectSymbol?.(nextSymbol);
    if (isHorizontal && desktopFullscreen) {
      setDesktopFullscreen(false);
    }
  };

  const activeRule = useMemo(
    () => smcRules.find((r) => r.id === selectedRuleId) ?? smcRules[0] ?? null,
    [smcRules, selectedRuleId]
  );

  useEffect(() => {
    setConfirmDeleteRuleId(null);
    setMobileSubmenuOpen(false);
    setRuleNameDraft(activeRule?.name ?? '');
    if (activeRule?.events.length) {
      const firstEv = ALL_SMC_EVENTS_MAP[activeRule.events[0]];
      if (firstEv?.group) {
        setActiveEventSubmenu(firstEv.group);
      }
    }
  }, [activeRule?.id]);

  useEffect(() => {
    if (!ruleNameFocused) {
      setRuleNameDraft(activeRule?.name ?? '');
    }
  }, [activeRule?.name, ruleNameFocused]);

  const activeSmcCount = smcRules.filter((r) => r.enabled).length;
  const pausedSmcCount = smcRules.length - activeSmcCount;

  const filteredSmcRules = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    return smcRules.filter((rule) => {
      if (ruleStatusFilter === 'active' && !rule.enabled) return false;
      if (ruleStatusFilter === 'paused' && rule.enabled) return false;
      if (!q) return true;
      if (rule.name.toLowerCase().includes(q)) return true;
      if (rule.timeframes.some((tf) => tf.toLowerCase().includes(q))) return true;
      if (rule.symbols.some((s) => s.toLowerCase().includes(q))) return true;
      return rule.events.some((evId) => {
        const ev = ALL_SMC_EVENTS_MAP[evId];
        return (
          evId.toLowerCase().includes(q) ||
          ev?.label.toLowerCase().includes(q) ||
          ev?.shortLabel.toLowerCase().includes(q)
        );
      });
    });
  }, [smcRules, ruleSearch, ruleStatusFilter]);

  const sortedEventGroups = useMemo(
    () => [...SMC_EVENT_GROUPS].sort((a, b) => b.events.length - a.events.length),
    []
  );

  const searchMatchingGroups = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();
    if (!q) return [];
    return sortedEventGroups
      .map((grp) => ({
        ...grp,
        events: grp.events.filter(
          (ev) =>
            ev.label.toLowerCase().includes(q) ||
            ev.shortLabel.toLowerCase().includes(q) ||
            ev.description.toLowerCase().includes(q)
        ),
      }))
      .filter((grp) => grp.events.length > 0);
  }, [sortedEventGroups, eventSearch]);

  const activeSubmenuGroup = useMemo(
    () => sortedEventGroups.find((g) => g.id === activeEventSubmenu) ?? sortedEventGroups[0],
    [sortedEventGroups, activeEventSubmenu]
  );

  const syncSmcToCloud = (rulesToSync: SmcSentinelAlertRule[], watchlistToSync: string[]) => {
    if (!user) return;
    void saveSmcEventConfig({ rules: rulesToSync, watchlist: watchlistToSync }).catch(() => {});
  };

  const persistRules = (next: SmcSentinelAlertRule[], notice?: string) => {
    setSmcRules(next);
    saveSmcSentinelRules(next);
    syncSmcToCloud(next, alertsWatchlist);
    if (notice) {
      setSmcSavedNotice(notice);
      setTimeout(() => setSmcSavedNotice(null), 2600);
    }
  };

  const updateActiveRule = (patch: Partial<SmcSentinelAlertRule>) => {
    if (!activeRule) return;
    const next = smcRules.map((r) =>
      r.id === activeRule.id ? { ...r, ...patch, updatedAt: Date.now() } : r
    );
    persistRules(next);
  };

  const commitRuleNameDraft = () => {
    if (!activeRule) return;
    const trimmed = ruleNameDraft.trim();
    if (!trimmed) {
      setRuleNameDraft(activeRule.name);
      return;
    }
    if (trimmed !== activeRule.name) {
      updateActiveRule({ name: trimmed });
    } else {
      setRuleNameDraft(trimmed);
    }
  };

  const handleCreateSmcRule = () => {
    const newRule: SmcSentinelAlertRule = {
      id: `smc-rule-${Date.now()}`,
      name: `SMC Alert ${smcRules.length + 1}`,
      enabled: true,
      timeframes: ['1H', '4H'],
      events: ['internal_choch'],
      combine: 'all',
      directions: ['bullish', 'bearish'],
      trendFilter: 'any',
      symbols: [],
      channels: ['in_app', 'telegram', 'fcm'],
      updatedAt: Date.now(),
    };
    const next = [newRule, ...smcRules];
    persistRules(next, 'Created new SMC alert rule');
    setSelectedRuleId(newRule.id);
    setRuleNameDraft(newRule.name);
    setEditorExpanded(true);
    setEditorSubTab('triggers');
    setActiveEventSubmenu('market_structure');
    requestAnimationFrame(() => {
      ruleNameInputRef.current?.focus();
      ruleNameInputRef.current?.select();
    });
  };

  const handleDeleteSmcRule = (id: string) => {
    const next = smcRules.filter((r) => r.id !== id);
    persistRules(next, 'Deleted SMC alert rule');
    setConfirmDeleteRuleId(null);
    if (selectedRuleId === id) {
      setSelectedRuleId(next[0]?.id ?? null);
    }
  };

  const handleToggleSmcRule = (id: string) => {
    const next = smcRules.map((r) =>
      r.id === id ? { ...r, enabled: !r.enabled, updatedAt: Date.now() } : r
    );
    persistRules(next);
  };

  const handleSaveAlertsExplicit = async () => {
    setSavingConfig(true);
    try {
      setSmcRules(smcRules);
      saveSmcSentinelRules(smcRules);
      saveAlertsWatchlist(alertsWatchlist);
      if (!user) {
        setSmcSavedNotice(
          'Saved locally · Sign in to sync custom rules 24/7 with server'
        );
        setTimeout(() => setSmcSavedNotice(null), 3500);
        return;
      }
      try {
        await saveSmcEventConfig({ rules: smcRules, watchlist: alertsWatchlist });
        setSmcSavedNotice('Synced 24/7 with SMC Sentinel server');
      } catch {
        setSmcSavedNotice('Saved locally · Cloud sync pending');
      }
      setTimeout(() => setSmcSavedNotice(null), 2600);
    } finally {
      setSavingConfig(false);
    }
  };

  const handleTestSmcRule = async (rule: SmcSentinelAlertRule) => {
    setTestingRuleId(rule.id);
    try {
      const pairSample = rule.symbols.length > 0 ? rule.symbols[0] : symbol;
      const evLabel =
        rule.events.map((id) => ALL_SMC_EVENTS_MAP[id]?.shortLabel ?? id).slice(0, 2).join(' + ') ||
        'SMC Event';
      const tfSample = rule.timeframes[0] ?? '4H';
      const priceText =
        currentPrice !== undefined ? ` @ ${formatPrice(currentPrice, priceScale)}` : '';

      let deliveredLabel = 'in_app (local)';
      if (onTestSmcRule) {
        const log = await onTestSmcRule(rule, pairSample);
        if (log && Array.isArray(log.deliveredChannels) && log.deliveredChannels.length > 0) {
          deliveredLabel = log.deliveredChannels.join(', ');
        }
      } else if (user) {
        try {
          const res = await testSmcEventRule({ rule, symbol: pairSample });
          if (res?.log?.deliveredChannels?.length) {
            deliveredLabel = res.log.deliveredChannels.join(', ');
          }
        } catch {
          // Keep local toast fallback
        }
      }

      setTestToast({
        title: `Test Fired · ${rule.name}`,
        body: `${pairSample} (${tfSample}) — ${evLabel}${priceText} · ${rule.directions.join('/')} · ${rule.symbols.length === 0 ? `All ${alertsWatchlist.length} alert pairs` : `${rule.symbols.length} selected pairs`} · Channels: ${deliveredLabel}`,
      });
    } finally {
      setTimeout(() => setTestingRuleId(null), 450);
    }
  };

  const toggleRuleTimeframe = (tf: SmcSentinelTimeframe) => {
    if (!activeRule) return;
    const exists = activeRule.timeframes.includes(tf);
    const next = exists
      ? activeRule.timeframes.filter((t) => t !== tf)
      : [...activeRule.timeframes, tf];
    updateActiveRule({ timeframes: next.length > 0 ? next : [tf] });
  };

  const toggleRuleEvent = (evId: string) => {
    if (!activeRule) return;
    const exists = activeRule.events.includes(evId);
    const next = exists
      ? activeRule.events.filter((e) => e !== evId)
      : [...activeRule.events, evId];
    updateActiveRule({ events: next });
  };

  const toggleRuleDirection = (dir: SmcDirection) => {
    if (!activeRule) return;
    const exists = activeRule.directions.includes(dir);
    const next = exists
      ? activeRule.directions.filter((d) => d !== dir)
      : [...activeRule.directions, dir];
    updateActiveRule({ directions: next.length > 0 ? next : [dir] });
  };

  const handleExportBackup = async () => {
    setBackupMenuOpen(false);
    const payload = {
      exportedAt: new Date().toISOString(),
      source: 'SMC Sentinel',
      alertsWatchlist,
      smcRules,
    };
    const filename = `smc-sentinel-alerts-backup-${new Date().toISOString().slice(0, 10)}.json`;
    try {
      const res = await saveJsonBackupToDevice(payload, filename);
      setSmcSavedNotice(res.message);
    } catch (err) {
      setSmcSavedNotice(err instanceof Error ? err.message : 'Failed to export JSON backup');
    }
    setTimeout(() => setSmcSavedNotice(null), 3000);
  };

  const handleImportBackup = (file: File | null | undefined) => {
    setBackupMenuOpen(false);
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const { smcRules: importedRules, alertsWatchlist: importedWatchlist } =
          parseSmcSentinelBackupJson(String(reader.result ?? '{}'));
        let nextWatchlist = alertsWatchlist;
        if (importedWatchlist && importedWatchlist.length > 0) {
          nextWatchlist = importedWatchlist;
          setAlertsWatchlist(importedWatchlist);
          saveAlertsWatchlist(importedWatchlist);
        }
        if (importedRules && importedRules.length > 0) {
          setSmcRules(importedRules);
          saveSmcSentinelRules(importedRules);
          syncSmcToCloud(importedRules, nextWatchlist);
          setSmcSavedNotice(`Imported ${importedRules.length} SMC rules & ${nextWatchlist.length} pairs`);
          setTimeout(() => setSmcSavedNotice(null), 2600);
          setSelectedRuleId(importedRules[0]?.id ?? null);
        } else if (importedWatchlist && importedWatchlist.length > 0) {
          syncSmcToCloud(smcRules, nextWatchlist);
          setSmcSavedNotice(`Imported ${nextWatchlist.length} alert watchlist pairs`);
          setTimeout(() => setSmcSavedNotice(null), 2600);
        } else {
          setSmcSavedNotice('No SMC rules found in backup JSON');
        }
      } catch {
        setSmcSavedNotice('Invalid JSON backup file');
      }
    };
    reader.readAsText(file);
  };

  // Separate Alerts Watchlist mutations
  const handleAddWatchlistSymbols = (raw: string) => {
    const tokens = raw
      .split(/[\s,;]+/)
      .map((t) => {
        const upper = t.trim().toUpperCase();
        if (!upper) return '';
        if (isCryptocapUsdtD(upper)) return CRYPTOCAP_USDTD_SYMBOL;
        const cleaned = upper.replace(/[^A-Z0-9]/g, '');
        if (!cleaned) return '';
        return cleaned.endsWith('USDT') ? cleaned : `${cleaned}USDT`;
      })
      .filter(Boolean);
    if (tokens.length === 0) return;
    const next = Array.from(new Set([...tokens, ...alertsWatchlist]));
    setAlertsWatchlist(next);
    saveAlertsWatchlist(next);
    syncSmcToCloud(smcRules, next);
    setWlAddInput('');
  };

  const handleRemoveWatchlistSymbol = (sym: string) => {
    const next = alertsWatchlist.filter((s) => s !== sym);
    setAlertsWatchlist(next);
    saveAlertsWatchlist(next);
    syncSmcToCloud(smcRules, next);
  };

  const instrumentSuggestions = useMemo(() => {
    const q = wlAddInput.trim().toUpperCase();
    if (!q || instruments.length === 0) return [];
    return instruments
      .filter(
        (inst) =>
          (inst.symbol.includes(q) ||
            inst.baseCoin.includes(q) ||
            Boolean(inst.fullName && inst.fullName.toUpperCase().includes(q))) &&
          !alertsWatchlist.includes(inst.symbol)
      )
      .slice(0, 6);
  }, [wlAddInput, instruments, alertsWatchlist]);

  const filteredWatchlist = useMemo(() => {
    const q = wlSearch.trim().toUpperCase();
    const base = q ? alertsWatchlist.filter((s) => s.includes(q)) : [...alertsWatchlist];
    if (wlSort === 'alpha') {
      base.sort((a, b) => a.localeCompare(b));
    } else if (wlSort === 'chg_desc') {
      base.sort((a, b) => {
        const ca = computeTickerDayChangePcnt(tickers[a]) ?? -999;
        const cb = computeTickerDayChangePcnt(tickers[b]) ?? -999;
        return cb - ca;
      });
    } else if (wlSort === 'chg_asc') {
      base.sort((a, b) => {
        const ca = computeTickerDayChangePcnt(tickers[a]) ?? 999;
        const cb = computeTickerDayChangePcnt(tickers[b]) ?? 999;
        return ca - cb;
      });
    }
    return base;
  }, [alertsWatchlist, wlSearch, wlSort, tickers]);

  // Price Alerts helpers
  const meta = getConditionMeta(conditionType);
  const isRectConditionSelected =
    conditionType === 'rect_enter' ||
    conditionType === 'rect_exit' ||
    conditionType === 'rect_inside' ||
    conditionType === 'rect_outside';
  const toggleChannel = (ch: string) => {
    setChannels((prev) => {
      if (prev.includes(ch)) {
        const next = prev.filter((c) => c !== ch);
        return next.length > 0 ? next : ['in_app'];
      }
      return [...prev, ch];
    });
  };

  const applyThresholdOffsetPct = (pct: number) => {
    if (currentPrice === undefined || !Number.isFinite(currentPrice) || currentPrice <= 0) return;
    const nextPrice = currentPrice * (1 + pct);
    setThresholdText(nextPrice.toFixed(priceScale));
  };

  const handleSubmitPriceAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    setPriceAlertError(null);
    let threshold = 0;
    let thresholdUpper: number | null = null;
    if (isRectConditionSelected) {
      const parsedLow = Number(thresholdText);
      const parsedHigh = Number(thresholdUpperText);
      if (!Number.isFinite(parsedLow) || parsedLow <= 0 || !Number.isFinite(parsedHigh) || parsedHigh <= 0) {
        setPriceAlertError('Enter valid bottom and top prices above 0 for rectangle alert.');
        return;
      }
      threshold = Math.min(parsedLow, parsedHigh);
      thresholdUpper = Math.max(parsedLow, parsedHigh);
    } else if (meta.needsThreshold) {
      const parsed = Number(thresholdText);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setPriceAlertError('Enter a valid price or threshold above 0.');
        return;
      }
      threshold = parsed;
    } else if (currentPrice !== undefined) {
      threshold = currentPrice;
    }

    setSubmitting(true);
    try {
      const cleanNote = noteText.trim();
      await onCreateAlert({
        symbol,
        timeframe: alertInterval,
        conditionType,
        thresholdValue: threshold,
        ...(thresholdUpper !== null ? { thresholdUpper } : {}),
        channels,
        frequency,
        ...(cleanNote ? { note: cleanNote } : {}),
      });
      setNoteText('');
      setThresholdUpperText('');
      setThresholdText(
        currentPrice !== undefined && Number.isFinite(currentPrice) && currentPrice > 0
          ? currentPrice.toFixed(priceScale)
          : ''
      );
      setPriceSubTab('active');
    } catch (err) {
      setPriceAlertError(err instanceof Error ? err.message : 'Failed to create alert.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveTelegramAndTest = async () => {
    const trimmedChat = telegramChatId.trim();
    const trimmedFcm = fcmToken.trim();
    setVerifyingTg(true);
    setTgStatus(null);
    try {
      await onSaveNotificationSettings({
        telegramChatId: trimmedChat,
        fcmToken: trimmedFcm,
        telegramAutoTopics,
      });
      if (!trimmedChat) {
        setTgStatus({
          tone: 'warn',
          text: 'Notification settings saved. Enter your Telegram Chat ID to verify Bot delivery.',
        });
        return;
      }
      const res = await onVerifyTelegram(trimmedChat, telegramAutoTopics);
      if (res.verified) {
        setTgStatus({
          tone: 'success',
          text: res.message || 'Verified! Sentinel Chart Bot Connected message delivered.',
        });
      } else if (res.serverConfigured === false) {
        setTgStatus({
          tone: 'warn',
          text:
            res.message ||
            'Chat ID saved. Set TELEGRAM_BOT_TOKEN on server env to activate live Bot webhook.',
        });
      } else {
        setTgStatus({
          tone: 'error',
          text: res.error || res.message || 'Could not reach Telegram chat.',
        });
      }
    } finally {
      setVerifyingTg(false);
    }
  };

  const handleSetupTelegramTopicsClick = async () => {
    const trimmedChat = telegramChatId.trim();
    if (!onSetupTelegramTopics) return;
    if (!trimmedChat) {
      setTgStatus({
        tone: 'warn',
        text: 'Enter a Telegram Supergroup Chat ID (starts with -100) with Topics enabled.',
      });
      return;
    }
    setSettingUpTopics(true);
    setTgStatus(null);
    try {
      await onSaveNotificationSettings({
        telegramChatId: trimmedChat,
        fcmToken: fcmToken.trim(),
        telegramAutoTopics: true,
      });
      setTelegramAutoTopics(true);
      const tfSet = new Set<string>(['15m', '1H', '4H', '1D']);
      for (const rule of smcRules) {
        for (const tf of rule.timeframes) tfSet.add(tf);
      }
      for (const al of alerts) {
        if (al.timeframe) tfSet.add(al.timeframe);
      }
      const res = await onSetupTelegramTopics({
        telegramChatId: trimmedChat,
        timeframes: Array.from(tfSet),
        includePrice: true,
      });
      if (res.ok) {
        setTgStatus({
          tone: 'success',
          text:
            res.message ||
            `Topics ready (${res.createdCount ?? 0} created, ${res.reusedCount ?? 0} existing).`,
        });
      } else {
        setTgStatus({
          tone: res.serverConfigured === false ? 'warn' : 'error',
          text: res.error || res.message || 'Could not create Telegram forum topics.',
        });
      }
    } finally {
      setSettingUpTopics(false);
    }
  };

  const visiblePriceAlerts = filterCurrentOnly
    ? alerts.filter((a) => a.symbol === symbol)
    : alerts;

  const isDevicePushReady =
    deviceNotifPerm === 'granted' &&
    (isNativeAndroid()
      ? androidBgDiag?.lastPollHttpCode === 401 || androidBgDiag?.lastPollHttpCode === 403
        ? false
        : Boolean(androidBgDiag?.foregroundServiceActive) ||
          androidBgDiag?.ignoringBatteryOptimizations !== false
      : webPushCount > 0);
  const isTelegramConfigured = Boolean(telegramChatId.trim());

  const activeRuleChannels =
    activeRule && Array.isArray(activeRule.channels) && activeRule.channels.length > 0
      ? activeRule.channels
      : ['in_app', 'telegram', 'fcm'];

  const renderBackupPopover = () => (
    <div className="relative">
      <Button
        type="button"
        variant="outline"
        size="xs"
        onClick={() => setBackupMenuOpen((v) => !v)}
        aria-expanded={backupMenuOpen}
        className="min-h-[30px] px-2.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
      >
        <Download className="w-3.5 h-3.5 text-[var(--chart-1)]" aria-hidden="true" />
        <span>Backup</span>
        <ChevronDown className="w-3 h-3 opacity-70" aria-hidden="true" />
      </Button>

      {backupMenuOpen && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setBackupMenuOpen(false)}
            aria-hidden="true"
          />
          <div className="absolute right-0 top-full mt-1.5 z-50 w-56 rounded-lg bg-popover border border-border shadow-xl p-1.5 space-y-1">
            <div className="px-2 py-1 text-[10px] font-mono-tabular uppercase tracking-wider text-muted-foreground">
              Rules &amp; Watchlist JSON
            </div>
            <button
              type="button"
              onClick={() => void handleExportBackup()}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-foreground hover:bg-accent transition-colors text-left cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[var(--chart-1)] shrink-0" aria-hidden="true" />
              <span>Export JSON Backup</span>
            </button>
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs text-foreground hover:bg-accent transition-colors text-left cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-[var(--chart-1)] shrink-0" aria-hidden="true" />
              <span>Import JSON Backup</span>
            </button>
          </div>
        </>
      )}
    </div>
  );

  const isDesktopFullscreenActive = isHorizontal && desktopFullscreen;

  return (
    <div
      data-testid="smc-alerts-panel-root"
      className={
        isDesktopFullscreenActive
          ? 'fixed inset-0 z-[45] flex flex-col w-screen h-[100dvh] overflow-hidden bg-background text-foreground'
          : 'flex-1 flex flex-col w-full max-w-full min-h-0 min-w-0 overflow-x-hidden bg-background text-foreground'
      }
    >
      {/* ==================== TOP HEADER BAR & SUB-NAVIGATION ==================== */}
      <div
        className={`${
          isHorizontal
            ? 'px-3.5 py-2 flex flex-wrap items-center justify-between gap-2'
            : 'px-3 pt-2.5 pb-2 space-y-2'
        } border-b border-border bg-card/85 shrink-0 w-full min-w-0`}
      >
        <div
          role="tablist"
          aria-label="SMC Sentinel alert sections"
          className={`grid grid-cols-3 gap-1 p-1 rounded-lg bg-background/80 border border-border w-full min-w-0 ${
            isHorizontal ? 'max-w-[430px]' : ''
          }`}
        >
          {(
            [
              { id: 'alerts', label: 'Alerts', count: activeSmcCount },
              { id: 'watchlist', label: 'Watchlist', count: alertsWatchlist.length },
              { id: 'price', label: 'Price Alerts', count: alerts.length },
            ] as const
          ).map((t) => {
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(t.id)}
                className={`${
                  isHorizontal ? 'min-h-[30px]' : 'min-h-[34px]'
                } px-2 rounded-md text-[11px] font-semibold tracking-wide transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer min-w-0 ${
                  active
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground hover:bg-accent/70'
                }`}
              >
                <span className="truncate">{t.label}</span>
                <span
                  className={`text-[10.5px] font-mono-tabular shrink-0 ${
                    active ? 'text-primary-foreground/85' : 'text-muted-foreground/85'
                  }`}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Right Header Utilities */}
        <div className="flex items-center justify-between sm:justify-end gap-2 min-w-0">
          <span className="text-[11px] font-mono-tabular text-muted-foreground whitespace-nowrap">
            <strong className="text-emerald-400 font-semibold">{activeSmcCount}</strong> Active
            <span className="mx-1.5 text-border">·</span>
            <strong className="text-foreground font-semibold">{pausedSmcCount}</strong> Paused
          </span>

          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => setGuideModalOpen(true)}
              title="Open SMC Sentinel Event Reference Guide"
              className="min-h-[30px] px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground"
            >
              <HelpCircle className="w-3.5 h-3.5 text-[var(--chart-1)]" aria-hidden="true" />
              <span className={isHorizontal ? 'inline' : 'hidden sm:inline'}>Guide</span>
            </Button>

            {renderBackupPopover()}

            {subTab === 'alerts' && (
              <Button
                type="button"
                size="xs"
                onClick={handleCreateSmcRule}
                className="min-h-[30px] px-2.5 text-[11px] font-semibold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>New Alert</span>
              </Button>
            )}

            {isHorizontal && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid="alerts-desktop-fullscreen-toggle"
                onClick={() => setDesktopFullscreen((v) => !v)}
                title={
                  isDesktopFullscreenActive
                    ? 'Dock Alert Manager to bottom drawer (Esc)'
                    : 'Expand Alert Manager to Full Screen'
                }
                aria-label={
                  isDesktopFullscreenActive
                    ? 'Exit Alert Manager full screen mode'
                    : 'Expand Alert Manager to full screen mode'
                }
                className={`min-h-[30px] px-2.5 text-[11px] font-semibold shrink-0 ${
                  isDesktopFullscreenActive
                    ? 'border-[var(--chart-2)]/60 bg-primary/15 text-[var(--chart-1)] hover:bg-primary/25'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {isDesktopFullscreenActive ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Dock</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5 text-[var(--chart-1)]" aria-hidden="true" />
                    <span>Full Screen</span>
                  </>
                )}
              </Button>
            )}

            {isDesktopFullscreenActive && onClosePanel && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={onClosePanel}
                title="Close Alerts & Return to Chart"
                aria-label="Close Alert Manager"
                className="h-[30px] w-[30px] border border-border/70 text-muted-foreground hover:text-foreground shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        </div>

        {/* Muted Alert Toast Filters Strip */}
        {mutedAlertFilters &&
          mutedAlertFilters.ruleIds.length + mutedAlertFilters.eventIds.length > 0 && (
            <div
              data-testid="muted-toast-filters-strip"
              className="w-full rounded-lg border border-[var(--chart-2)]/40 bg-background/80 px-2.5 py-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-mono-tabular font-semibold text-[var(--chart-1)] inline-flex items-center gap-1.5">
                  <BellOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Muted Toasts (
                    {mutedAlertFilters.ruleIds.length + mutedAlertFilters.eventIds.length})
                  </span>
                </span>
                {onClearMutedAlertFilters && (
                  <button
                    type="button"
                    onClick={onClearMutedAlertFilters}
                    className="text-[11px] font-semibold text-[var(--chart-1)] hover:underline cursor-pointer"
                  >
                    Unmute all
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {mutedAlertFilters.ruleIds.map((ruleId) => {
                  const ruleObj = smcRules.find((r) => r.id === ruleId);
                  const label =
                    ruleObj?.name ?? mutedAlertFilters.ruleLabels[ruleId] ?? ruleId;
                  return (
                    <button
                      key={`rule-${ruleId}`}
                      type="button"
                      onClick={() => onUnmuteAlertRule?.(ruleId)}
                      title="Click to unmute rule toasts"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-destructive/15 border border-destructive/40 text-[10.5px] text-destructive hover:bg-destructive/25 cursor-pointer"
                    >
                      <span>Rule: {label}</span>
                      <X className="w-2.5 h-2.5" aria-hidden="true" />
                    </button>
                  );
                })}
                {mutedAlertFilters.eventIds.map((evId) => (
                  <button
                    key={`ev-${evId}`}
                    type="button"
                    onClick={() => onUnmuteAlertEvent?.(evId)}
                    title="Click to unmute event toasts"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-primary/15 border border-[var(--chart-2)]/40 text-[10.5px] text-foreground hover:bg-primary/25 cursor-pointer"
                  >
                    <span>Event: {formatAlertEventLabel(evId)}</span>
                    <X className="w-2.5 h-2.5" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}

        {/* Live Test Dispatch Feedback Banner */}
        {testToast && (
          <div
            role="status"
            className="w-full rounded-lg border border-emerald-500/40 border-l-[3px] border-l-emerald-500 bg-background/95 text-foreground shadow-md px-3 py-2 text-[11px] flex items-start justify-between gap-2"
          >
            <div className="min-w-0">
              <div className="font-semibold text-emerald-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{testToast.title}</span>
              </div>
              <p className="text-[10.5px] text-muted-foreground mt-0.5 leading-snug break-words">
                {testToast.body}
              </p>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={() => setTestToast(null)}
              aria-label="Dismiss test alert"
              className="text-muted-foreground hover:text-foreground shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>

      {/* Hidden File Input for JSON Import (available from every tab/layout) */}
      <input
        ref={importInputRef}
        type="file"
        accept="application/json"
        className="hidden"
        onChange={(e) => {
          handleImportBackup(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* ==================== TAB 1: SMC EVENTS ALERT MANAGER ==================== */}
      {subTab === 'alerts' && (
        <div
          className={
            isHorizontal
              ? `flex-1 min-h-0 grid grid-cols-1 ${
                  isDesktopFullscreenActive
                    ? 'md:grid-cols-[370px_1fr] lg:grid-cols-[410px_1fr]'
                    : 'md:grid-cols-[340px_1fr] lg:grid-cols-[376px_1fr]'
                } divide-y md:divide-y-0 md:divide-x divide-border overflow-hidden`
              : 'flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-2.5 space-y-3'
          }
        >
          {/* Left Pane: Search, Filter & Saved Rules */}
          <div
            className={
              isHorizontal
                ? 'flex flex-col min-h-0 overflow-hidden bg-background/40'
                : 'space-y-2.5'
            }
          >
            {/* Sticky Search + Status Sub-Menu */}
            <div className={isHorizontal ? 'px-3 pt-2.5 pb-2 border-b border-border/80 space-y-2 shrink-0' : 'space-y-2'}>
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0">
                  <Search
                    className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <Input
                    type="text"
                    value={ruleSearch}
                    onChange={(e) => setRuleSearch(e.target.value)}
                    placeholder="Search rules, events, pairs..."
                    aria-label="Search alert rules"
                    className="w-full h-8 pl-8 pr-7 text-xs bg-card/80"
                  />
                  {ruleSearch && (
                    <button
                      type="button"
                      onClick={() => setRuleSearch('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-1 p-0.5 rounded-md bg-card/90 border border-border">
                {(
                  [
                    { id: 'all', label: 'All', count: smcRules.length },
                    { id: 'active', label: 'Active', count: activeSmcCount },
                    { id: 'paused', label: 'Paused', count: pausedSmcCount },
                  ] as const
                ).map((st) => {
                  const selected = ruleStatusFilter === st.id;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setRuleStatusFilter(st.id)}
                      className={`h-6 px-1.5 rounded text-[10.5px] font-medium inline-flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                        selected
                          ? 'bg-accent text-foreground shadow-2xs'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <span>{st.label}</span>
                      <span className="font-mono-tabular text-[10px] opacity-75">{st.count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Saved Rules List */}
            <div
              className={
                isHorizontal
                  ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-3 py-2.5'
                  : ''
              }
            >
              {filteredSmcRules.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border bg-card/40 px-3 py-6 text-center space-y-2">
                  <p className="text-xs text-muted-foreground">
                    {smcRules.length === 0
                      ? 'No SMC alert rules yet.'
                      : 'No rules match your current search or filter.'}
                  </p>
                  {smcRules.length > 0 ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        setRuleSearch('');
                        setRuleStatusFilter('all');
                      }}
                    >
                      Reset filters
                    </Button>
                  ) : (
                    <Button type="button" size="xs" onClick={handleCreateSmcRule}>
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Create First Rule</span>
                    </Button>
                  )}
                </div>
              ) : (
                <div
                  data-testid="smc-alerts-grid"
                  className={
                    isHorizontal
                      ? 'grid grid-cols-1 gap-2'
                      : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2'
                  }
                >
                  {filteredSmcRules.map((rule) => {
                    const isSelected = activeRule?.id === rule.id;
                    const isTesting = testingRuleId === rule.id;
                    const symbolScopeLabel =
                      rule.symbols.length === 0
                        ? `All ${alertsWatchlist.length}`
                        : rule.symbols.length === 1
                          ? rule.symbols[0]
                          : `${rule.symbols[0]} +${rule.symbols.length - 1}`;
                    const updatedLabel = formatTriggeredTime(rule.updatedAt);

                    return (
                      <div
                        key={rule.id}
                        onClick={() => {
                          setSelectedRuleId(rule.id);
                          setEditorExpanded(true);
                        }}
                        className={`group rounded-lg p-2.5 space-y-2 border transition-colors cursor-pointer relative overflow-hidden ${
                          isSelected
                            ? 'bg-accent/55 border-[var(--chart-2)]/75'
                            : rule.enabled
                              ? 'bg-card/85 border-border hover:border-[var(--chart-2)]/40'
                              : 'bg-card/45 border-border/70 opacity-75 hover:opacity-100'
                        }`}
                      >
                        {isSelected && (
                          <span
                            aria-hidden="true"
                            className="absolute left-0 top-0 bottom-0 w-[3px] bg-[var(--chart-1)]"
                          />
                        )}

                        {/* Row 1: Rule Name + Scope + Updated Time + Switch */}
                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-semibold text-foreground truncate">
                              {rule.name}
                            </span>
                            <span className="text-[10.5px] font-mono-tabular font-medium text-[var(--chart-1)] shrink-0">
                              {symbolScopeLabel}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span className="inline-flex items-center gap-1 font-mono-tabular text-[10px] text-muted-foreground">
                              <Clock className="w-2.5 h-2.5 shrink-0 opacity-75" aria-hidden="true" />
                              <span>{updatedLabel}</span>
                            </span>
                            <Switch
                              size="sm"
                              checked={rule.enabled}
                              aria-label={`Toggle ${rule.name}`}
                              onClick={(e) => e.stopPropagation()}
                              onCheckedChange={() => handleToggleSmcRule(rule.id)}
                            />
                          </div>
                        </div>

                        {/* Row 2: Timeframes + Combine + Directions */}
                        <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono-tabular min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0 truncate text-muted-foreground">
                            <span className="text-foreground/90 font-medium truncate">
                              {rule.timeframes.join(' · ')}
                            </span>
                            <span className="opacity-45 shrink-0">·</span>
                            <span className="shrink-0 uppercase text-[10px]">
                              {rule.combine === 'all' ? 'ALL' : 'ANY'}
                            </span>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0 text-[10.5px] font-semibold">
                            {rule.directions.includes('bullish') && (
                              <span className="inline-flex items-center gap-0.5 text-emerald-400">
                                <TrendingUp className="w-3 h-3" aria-hidden="true" />
                                <span>Bull</span>
                              </span>
                            )}
                            {rule.directions.includes('bearish') && (
                              <span className="inline-flex items-center gap-0.5 text-destructive">
                                <TrendingDown className="w-3 h-3" aria-hidden="true" />
                                <span>Bear</span>
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Row 3: Selected Triggers Preview */}
                        <div className="flex items-center gap-1 flex-wrap min-w-0">
                          {rule.events.length === 0 ? (
                            <span className="text-[10.5px] text-amber-400/90">
                              No triggers selected
                            </span>
                          ) : (
                            <>
                              {rule.events.slice(0, 3).map((evId) => {
                                const evDef = ALL_SMC_EVENTS_MAP[evId];
                                const grp = SMC_EVENT_GROUPS.find((g) => g.id === evDef?.group);
                                return (
                                  <span
                                    key={evId}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-background/80 border border-border/80 text-[10px] font-medium text-foreground/95"
                                  >
                                    {grp && (
                                      <span
                                        aria-hidden="true"
                                        className="w-1.5 h-1.5 rounded-full shrink-0"
                                        style={{ backgroundColor: grp.accent }}
                                      />
                                    )}
                                    <span className="truncate max-w-[116px]">
                                      {evDef?.shortLabel ?? evId}
                                    </span>
                                  </span>
                                );
                              })}
                              {rule.events.length > 3 && (
                                <span className="text-[10px] font-mono-tabular text-muted-foreground">
                                  +{rule.events.length - 3} more
                                </span>
                              )}
                            </>
                          )}
                        </div>

                        {/* Row 4: Action Strip */}
                        <div className="pt-1.5 border-t border-border/70 flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            data-testid={`test-smc-rule-${rule.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleTestSmcRule(rule);
                            }}
                            className="h-7 px-2.5 bg-emerald-500/10 border-emerald-500/35 text-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300 font-semibold text-[11px]"
                          >
                            {isTesting ? (
                              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                            ) : (
                              <Play className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                            )}
                            <span>Test</span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedRuleId(rule.id);
                              setEditorExpanded((prev) => (isSelected ? !prev : true));
                            }}
                            className={`flex-1 h-7 px-2 font-medium text-[11px] ${
                              isSelected
                                ? 'border-[var(--chart-2)]/50 text-[var(--chart-1)] bg-primary/10'
                                : 'text-foreground/90'
                            }`}
                          >
                            <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                            <span>
                              {!isHorizontal && isSelected && editorExpanded
                                ? 'Close Editor'
                                : isSelected && isHorizontal
                                  ? 'Editing'
                                  : 'Configure'}
                            </span>
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* ==================== RIGHT PANE: STRUCTURED ALERT RULE EDITOR ==================== */}
          <div
            className={
              isHorizontal
                ? 'flex flex-col min-h-0 overflow-hidden bg-background/20'
                : ''
            }
          >
            {activeRule && (isHorizontal || editorExpanded) ? (
              <section
                aria-label="SMC Alert Manager Rule Editor"
                className={
                  isHorizontal
                    ? 'flex-1 flex flex-col min-h-0 overflow-hidden'
                    : 'rounded-xl bg-card border border-border overflow-hidden'
                }
              >
                {/* Sticky Editor Header Bar */}
                <div className="px-3.5 py-2.5 border-b border-border bg-card/75 shrink-0 space-y-2.5">
                  <div
                    className={
                      isHorizontal
                        ? 'flex flex-wrap items-center justify-between gap-2'
                        : 'flex flex-col gap-2'
                    }
                  >
                    {/* Seamless Inline Editable Rule Name + Active Switch */}
                    <div
                      className={
                        isHorizontal
                          ? 'min-w-[230px] flex-1 flex items-center gap-2'
                          : 'w-full flex items-center justify-between gap-2'
                      }
                    >
                      <div
                        className={
                          isHorizontal
                            ? 'flex items-center gap-1 min-w-[180px] flex-1 max-w-[320px]'
                            : 'flex items-center gap-1.5 min-w-0 flex-1'
                        }
                      >
                        <Input
                          ref={ruleNameInputRef}
                          type="text"
                          value={ruleNameDraft}
                          aria-label="Alert rule name"
                          placeholder="Alert rule name..."
                          onFocus={(e) => {
                            setRuleNameFocused(true);
                            e.currentTarget.select();
                          }}
                          onChange={(e) => setRuleNameDraft(e.target.value)}
                          onBlur={() => {
                            setRuleNameFocused(false);
                            commitRuleNameDraft();
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitRuleNameDraft();
                              e.currentTarget.blur();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setRuleNameDraft(activeRule.name);
                              setRuleNameFocused(false);
                              e.currentTarget.blur();
                            }
                          }}
                          className={
                            isHorizontal
                              ? `h-8 text-sm font-semibold transition-colors ${
                                  ruleNameFocused
                                    ? 'bg-background border-[var(--chart-2)] px-2.5'
                                    : 'bg-transparent border-transparent hover:border-border/80 hover:bg-background/40 px-1.5 -ml-1.5'
                                }`
                              : `h-10 text-[15px] font-semibold transition-colors px-3 ${
                                  ruleNameFocused
                                    ? 'bg-background border-[var(--chart-2)]'
                                    : 'bg-background/70 border-border/85 hover:border-border'
                                }`
                          }
                        />
                        {ruleNameDraft.trim() !== activeRule.name && ruleNameDraft.trim().length > 0 ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              commitRuleNameDraft();
                              ruleNameInputRef.current?.blur();
                            }}
                            aria-label="Confirm rename"
                            className={`${
                              isHorizontal ? 'h-7 px-2 text-[11px]' : 'h-9 px-2.5 text-xs'
                            } bg-primary/20 border border-[var(--chart-2)]/60 text-[var(--chart-1)] shrink-0`}
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Save</span>
                          </Button>
                        ) : (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            onClick={() => {
                              ruleNameInputRef.current?.focus();
                              ruleNameInputRef.current?.select();
                            }}
                            aria-label="Rename alert rule"
                            title="Click to rename rule"
                            className={`${
                              isHorizontal ? 'h-7 w-7' : 'h-9 w-9 border border-border/70 bg-background/40'
                            } text-muted-foreground hover:text-foreground shrink-0`}
                          >
                            <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                          </Button>
                        )}
                      </div>

                      <div
                        className={`inline-flex items-center gap-1.5 pl-2 border-l border-border shrink-0 ${
                          isHorizontal ? 'hidden sm:inline-flex' : ''
                        }`}
                      >
                        <Switch
                          size="sm"
                          checked={activeRule.enabled}
                          aria-label="Rule enabled state"
                          onCheckedChange={() => handleToggleSmcRule(activeRule.id)}
                        />
                        <span
                          className={`text-[11px] font-medium ${
                            activeRule.enabled ? 'text-emerald-400' : 'text-muted-foreground'
                          }`}
                        >
                          {activeRule.enabled ? 'Active' : 'Paused'}
                        </span>
                      </div>
                    </div>

                    {/* Primary Sticky Actions: Test · Save Alerts · Delete */}
                    <div
                      className={
                        isHorizontal
                          ? 'flex items-center gap-1.5 shrink-0'
                          : 'w-full flex items-center gap-2'
                      }
                    >
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => void handleTestSmcRule(activeRule)}
                        className={`${
                          isHorizontal ? 'h-8 px-2.5 text-[11px]' : 'flex-1 h-9 px-3 text-xs'
                        } bg-emerald-500/10 border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300 font-semibold`}
                      >
                        <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                        <span>Test Rule</span>
                      </Button>

                      <Button
                        type="button"
                        size="xs"
                        disabled={savingConfig}
                        onClick={() => void handleSaveAlertsExplicit()}
                        className={`${
                          isHorizontal ? 'h-8 px-3 text-[11px]' : 'flex-1 h-9 px-3 text-xs'
                        } font-semibold`}
                      >
                        {savingConfig ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>Save Alerts</span>
                      </Button>

                      {confirmDeleteRuleId === activeRule.id ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            type="button"
                            variant="destructive"
                            size="xs"
                            onClick={() => handleDeleteSmcRule(activeRule.id)}
                            className={`${
                              isHorizontal ? 'h-8 px-2 text-[11px]' : 'h-9 px-2.5 text-xs'
                            } font-semibold`}
                          >
                            Confirm
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => setConfirmDeleteRuleId(null)}
                            className={isHorizontal ? 'h-8 px-2 text-[11px]' : 'h-9 px-2 text-xs'}
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          onClick={() => setConfirmDeleteRuleId(activeRule.id)}
                          aria-label="Delete alert rule"
                          title="Delete alert rule"
                          className={`${
                            isHorizontal
                              ? 'h-8 w-8'
                              : 'h-9 w-9 border border-border/70 bg-background/40'
                          } text-muted-foreground hover:text-destructive hover:bg-destructive/10 shrink-0`}
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Rule Summary Line + Editor Sub-Menu Navigation */}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] leading-snug text-muted-foreground">
                    <span
                      className={isHorizontal ? 'min-w-0 truncate' : 'min-w-0 line-clamp-2'}
                      title={describeSmcRule(activeRule, alertsWatchlist.length)}
                    >
                      {describeSmcRule(activeRule, alertsWatchlist.length)}
                    </span>
                    {smcSavedNotice && (
                      <span className="inline-flex items-center gap-1 text-emerald-400 font-medium shrink-0">
                        <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        <span>{smcSavedNotice}</span>
                      </span>
                    )}
                  </div>

                  {/* Editor Section Sub-Tabs */}
                  <div
                    role="tablist"
                    aria-label="Rule editor sections"
                    className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-background/85 border border-border"
                  >
                    {(
                      [
                        {
                          id: 'triggers',
                          label: isHorizontal ? 'Events & TF' : 'Events',
                          meta: `${activeRule.timeframes.length} TF · ${activeRule.events.length} Ev`,
                          icon: Layers,
                        },
                        {
                          id: 'logic',
                          label: isHorizontal ? 'Logic & Filters' : 'Logic',
                          meta: `${activeRule.combine === 'all' ? 'All' : 'Any'} · ${activeRule.directions.length === 2 ? 'Both' : activeRule.directions[0] === 'bullish' ? 'Bull' : 'Bear'}`,
                          icon: Filter,
                        },
                        {
                          id: 'delivery',
                          label: isHorizontal ? 'Pairs & Delivery' : 'Delivery',
                          meta: `${activeRule.symbols.length === 0 ? `All ${alertsWatchlist.length}` : `${activeRule.symbols.length} Pairs`} · ${activeRuleChannels.length} Ch`,
                          icon: Radio,
                        },
                      ] as const
                    ).map((et) => {
                      const active = editorSubTab === et.id;
                      const Icon = et.icon;
                      return (
                        <button
                          key={et.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setEditorSubTab(et.id)}
                          className={`${
                            isHorizontal ? 'min-h-[30px] px-2' : 'min-h-[34px] px-1.5'
                          } rounded-md text-[11px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-w-0 ${
                            active
                              ? 'bg-accent text-foreground border border-[var(--chart-2)]/50'
                              : 'text-muted-foreground hover:text-foreground hover:bg-accent/50 border border-transparent'
                          }`}
                        >
                          <Icon
                            className={`w-3.5 h-3.5 shrink-0 ${
                              active ? 'text-[var(--chart-1)]' : 'opacity-70'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="truncate font-semibold">{et.label}</span>
                          {isHorizontal && (
                            <span className="hidden lg:inline font-mono-tabular text-[10px] text-muted-foreground shrink-0">
                              {et.meta}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Selected Triggers Showcase Bar (Always Visible Across Editor Sub-Tabs) */}
                <div
                  data-testid="selected-triggers-bar"
                  className="px-3.5 py-2 border-b border-border/80 bg-background/45 shrink-0 flex flex-wrap items-center gap-1.5"
                >
                  <span className="text-[10.5px] font-semibold text-foreground/90 inline-flex items-center gap-1 mr-1 shrink-0">
                    <span>Selected Triggers</span>
                    <span className="font-mono-tabular text-[10px] px-1.5 py-0.2 rounded bg-accent text-[var(--chart-1)]">
                      {activeRule.events.length}
                    </span>
                  </span>

                  {activeRule.events.length === 0 ? (
                    <span className="text-[11px] text-amber-400/90">
                      No triggers selected — open an event category below to add triggers.
                    </span>
                  ) : (
                    <>
                      {activeRule.events.map((evId) => {
                        const evDef = ALL_SMC_EVENTS_MAP[evId];
                        const grp = SMC_EVENT_GROUPS.find((g) => g.id === evDef?.group);
                        return (
                          <div
                            key={evId}
                            className="inline-flex items-center rounded-md bg-card border border-[var(--chart-2)]/45 overflow-hidden text-[11px]"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setEditorSubTab('triggers');
                                if (evDef?.group) {
                                  setActiveEventSubmenu(evDef.group);
                                }
                              }}
                              title={evDef ? `${grp?.label ?? ''}: ${evDef.description}` : evId}
                              className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-0.5 hover:bg-accent/70 transition-colors cursor-pointer"
                            >
                              {grp && (
                                <span
                                  aria-hidden="true"
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={{ backgroundColor: grp.accent }}
                                />
                              )}
                              <span className="font-medium text-foreground">
                                {evDef?.label ?? evId}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleRuleEvent(evId)}
                              aria-label={`Remove ${evDef?.label ?? evId}`}
                              title="Remove trigger"
                              className="px-1.5 py-1 text-muted-foreground hover:text-destructive hover:bg-destructive/15 transition-colors cursor-pointer"
                            >
                              <X className="w-3 h-3" aria-hidden="true" />
                            </button>
                          </div>
                        );
                      })}
                      {activeRule.events.length > 1 && (
                        <button
                          type="button"
                          onClick={() => updateActiveRule({ events: [] })}
                          className="ml-auto text-[10.5px] font-medium text-muted-foreground hover:text-destructive cursor-pointer shrink-0"
                        >
                          Clear all
                        </button>
                      )}
                    </>
                  )}
                </div>

                {/* Scrollable Editor Sub-Tab Body */}
                <div
                  className={
                    isHorizontal
                      ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-3 space-y-3'
                      : 'p-3 space-y-3'
                  }
                >
                  {/* ---------- EDITOR SUB-TAB 1: TIMEFRAMES & EVENT SUBMENU ---------- */}
                  {editorSubTab === 'triggers' && (
                    <>
                      {/* Timeframes Selector + Quick Presets */}
                      {(() => {
                        const hasMtfHtfEvent = activeRule.events.some((ev) =>
                          MTF_HTF_STRAT_EVENT_IDS.has(ev)
                        );
                        const unmappedMtfTfs = hasMtfHtfEvent
                          ? activeRule.timeframes.filter((tf) => !MTF_LTF_TO_HTF_MAP[tf])
                          : [];
                        return (
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] font-semibold text-foreground">
                                  {hasMtfHtfEvent
                                    ? 'LTF Trigger Timeframes (CHoCH / CISD)'
                                    : 'Timeframes'}
                                </span>
                                {hasMtfHtfEvent && (
                                  <span className="text-[10.5px] font-mono-tabular text-violet-300">
                                    Auto-maps LTF → HTF
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center gap-1">
                                {TIMEFRAME_PRESETS.map((preset) => (
                                  <button
                                    key={preset.label}
                                    type="button"
                                    onClick={() => updateActiveRule({ timeframes: preset.tfs })}
                                    className="px-2 py-0.5 rounded border border-border bg-card hover:border-[var(--chart-2)]/60 text-[10px] font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                                  >
                                    {preset.label}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="flex flex-wrap gap-1.5">
                              {SMC_SENTINEL_TIMEFRAMES.map((tf) => {
                                const selected = activeRule.timeframes.includes(tf);
                                const pairedHtf = hasMtfHtfEvent
                                  ? MTF_LTF_TO_HTF_MAP[tf]
                                  : undefined;
                                return (
                                  <Button
                                    key={tf}
                                    type="button"
                                    size="xs"
                                    variant={selected ? 'default' : 'outline'}
                                    onClick={() => toggleRuleTimeframe(tf)}
                                    title={
                                      pairedHtf
                                        ? `Trigger on ${tf} CHoCH/CISD using ${pairedHtf} HTF structure`
                                        : undefined
                                    }
                                    className={`min-h-[28px] min-w-[36px] px-2 font-mono-tabular text-[11px] font-semibold ${
                                      hasMtfHtfEvent && !pairedHtf && !selected ? 'opacity-45' : ''
                                    }`}
                                  >
                                    <span>{tf}</span>
                                    {pairedHtf && (
                                      <span
                                        className={`ml-1 text-[9.5px] font-medium ${
                                          selected ? 'opacity-90' : 'text-violet-300/85'
                                        }`}
                                      >
                                        →{pairedHtf}
                                      </span>
                                    )}
                                  </Button>
                                );
                              })}
                            </div>

                            {hasMtfHtfEvent && unmappedMtfTfs.length > 0 && (
                              <p className="text-[10.5px] leading-snug text-amber-300/95">
                                {unmappedMtfTfs.join(', ')} has no paired HTF. Select LTF
                                timeframes (15m→4H, 1H→1D, 4H→1W, 1D→M) to trigger on LTF
                                CHoCH/CISD.
                              </p>
                            )}
                          </div>
                        );
                      })()}

                      {/* Sub-Events Search + Two-Pane Category Submenu Element */}
                      <div className="space-y-2 pt-2 border-t border-border/80">
                        <div className="relative">
                          <Search
                            className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                            aria-hidden="true"
                          />
                          <Input
                            type="text"
                            value={eventSearch}
                            onChange={(e) => setEventSearch(e.target.value)}
                            placeholder="Search all 29 triggers (CISD, OTE, FVG, Sweep, EMA)..."
                            aria-label="Search SMC events"
                            className="w-full h-8 pl-8 pr-7 text-xs bg-card/80"
                          />
                          {eventSearch && (
                            <button
                              type="button"
                              onClick={() => setEventSearch('')}
                              aria-label="Clear event search"
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>

                        {eventSearch.trim().length > 0 ? (
                          /* Instant Cross-Category Search Results */
                          searchMatchingGroups.length === 0 ? (
                            <div className="rounded-lg border border-dashed border-border bg-card/40 px-3 py-5 text-center space-y-2">
                              <p className="text-xs text-muted-foreground">
                                No triggers match &ldquo;{eventSearch}&rdquo;.
                              </p>
                              <Button
                                type="button"
                                variant="outline"
                                size="xs"
                                onClick={() => setEventSearch('')}
                              >
                                Clear search
                              </Button>
                            </div>
                          ) : (
                            <div className="space-y-3">
                              {searchMatchingGroups.map((group) => (
                                <div key={group.id} className="space-y-1.5">
                                  <div
                                    className="text-[11px] font-semibold tracking-wide uppercase flex items-center justify-between"
                                    style={{ color: group.accent }}
                                  >
                                    <span>{group.label}</span>
                                    <span className="font-mono-tabular text-[10px] opacity-75">
                                      {group.events.length}
                                    </span>
                                  </div>
                                  <div
                                    className={
                                      isDesktopFullscreenActive
                                        ? 'grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-2'
                                        : isHorizontal
                                          ? 'grid grid-cols-1 md:grid-cols-2 gap-1.5'
                                          : 'grid grid-cols-1 gap-1.5'
                                    }
                                  >
                                    {group.events.map((ev) => {
                                      const selected = activeRule.events.includes(ev.id);
                                      return (
                                        <button
                                          key={ev.id}
                                          type="button"
                                          onClick={() => toggleRuleEvent(ev.id)}
                                          className={`rounded-lg border px-3 py-2 text-left transition-colors flex items-start justify-between gap-2 cursor-pointer ${
                                            selected
                                              ? 'bg-primary/15 border-[var(--chart-2)] text-foreground'
                                              : 'bg-card/75 border-border text-muted-foreground hover:text-foreground hover:border-[var(--chart-2)]/40'
                                          }`}
                                        >
                                          <div className="min-w-0">
                                            <div className="text-xs font-semibold text-foreground">
                                              {ev.label}
                                            </div>
                                            <p className="text-[10.5px] text-muted-foreground mt-0.5 leading-snug">
                                              {ev.description}
                                            </p>
                                          </div>
                                          <span
                                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 mt-0.5 ${
                                              selected
                                                ? 'bg-primary border-primary text-primary-foreground'
                                                : 'border-border'
                                            }`}
                                          >
                                            {selected && <Check className="w-3 h-3" aria-hidden="true" />}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              ))}
                            </div>
                          )
                        ) : (
                          /* Submenu Element: Category Menu -> Nested Sub-Events Panel */
                          <div
                            className={`rounded-xl border border-border bg-card/60 overflow-hidden ${
                              isHorizontal
                                ? 'grid grid-cols-[205px_1fr] divide-x divide-border'
                                : 'flex flex-col'
                            }`}
                          >
                            {/* Submenu Rail (Desktop Horizontal Two-Pane) OR Dropdown Trigger (Vertical Narrow) */}
                            {isHorizontal ? (
                              <div
                                role="menu"
                                aria-label="Event category submenu"
                                className="p-1.5 space-y-0.5 bg-background/45"
                              >
                                <button
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={activeEventSubmenu === 'selected'}
                                  onClick={() => setActiveEventSubmenu('selected')}
                                  className={`w-full px-2.5 py-2 rounded-md text-left text-[11px] font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                    activeEventSubmenu === 'selected'
                                      ? 'bg-accent text-foreground'
                                      : 'text-muted-foreground hover:text-foreground hover:bg-accent/50'
                                  }`}
                                >
                                  <span className="inline-flex items-center gap-2 min-w-0">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--chart-1)] shrink-0" />
                                    <span className="truncate font-semibold">Selected Only</span>
                                  </span>
                                  <span className="inline-flex items-center gap-1 shrink-0 font-mono-tabular text-[10px]">
                                    <span className="text-[var(--chart-1)] font-semibold">
                                      {activeRule.events.length}
                                    </span>
                                    <ChevronRight className="w-3 h-3 opacity-60" aria-hidden="true" />
                                  </span>
                                </button>

                                <div className="h-px bg-border/80 my-1" />

                                {sortedEventGroups.map((grp) => {
                                  const isActive = activeEventSubmenu === grp.id;
                                  const selectedInGroup = grp.events.filter((ev) =>
                                    activeRule.events.includes(ev.id)
                                  ).length;
                                  return (
                                    <button
                                      key={grp.id}
                                      type="button"
                                      role="menuitemradio"
                                      aria-checked={isActive}
                                      onClick={() => setActiveEventSubmenu(grp.id)}
                                      className={`w-full px-2.5 py-1.5 rounded-md text-left text-[11px] font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                                        isActive
                                          ? 'bg-accent text-foreground'
                                          : 'text-muted-foreground hover:text-foreground hover:bg-accent/50'
                                      }`}
                                    >
                                      <span className="inline-flex items-center gap-2 min-w-0">
                                        <span
                                          className="w-1.5 h-1.5 rounded-full shrink-0"
                                          style={{ backgroundColor: grp.accent }}
                                        />
                                        <span className="truncate">
                                          {SHORT_GROUP_LABELS[grp.id] ?? grp.label}
                                        </span>
                                      </span>
                                      <span className="inline-flex items-center gap-1 shrink-0 font-mono-tabular text-[10px]">
                                        <span
                                          className={
                                            selectedInGroup > 0
                                              ? 'text-[var(--chart-1)] font-semibold'
                                              : 'opacity-70'
                                          }
                                        >
                                          {selectedInGroup > 0
                                            ? `${selectedInGroup}/${grp.events.length}`
                                            : grp.events.length}
                                        </span>
                                        <ChevronRight
                                          className={`w-3 h-3 transition-transform ${
                                            isActive ? 'text-[var(--chart-1)]' : 'opacity-45'
                                          }`}
                                          aria-hidden="true"
                                        />
                                      </span>
                                    </button>
                                  );
                                })}
                              </div>
                            ) : (
                              /* Compact Vertical / Mobile Submenu Selector */
                              <div className="border-b border-border bg-background/45">
                                <button
                                  type="button"
                                  onClick={() => setMobileSubmenuOpen((v) => !v)}
                                  aria-expanded={mobileSubmenuOpen}
                                  className="w-full min-h-[42px] px-3 py-2 flex items-center justify-between gap-2 text-xs font-semibold text-foreground hover:bg-accent/35 transition-colors cursor-pointer"
                                >
                                  <span className="inline-flex items-center gap-2 min-w-0">
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{
                                        backgroundColor:
                                          activeEventSubmenu === 'selected'
                                            ? 'var(--chart-1)'
                                            : activeSubmenuGroup.accent,
                                      }}
                                    />
                                    <span className="truncate">
                                      {activeEventSubmenu === 'selected'
                                        ? `Selected Triggers (${activeRule.events.length})`
                                        : activeSubmenuGroup.label}
                                    </span>
                                  </span>
                                  <span
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-semibold shrink-0 transition-colors ${
                                      mobileSubmenuOpen
                                        ? 'bg-primary border-[var(--chart-2)] text-primary-foreground shadow-xs'
                                        : 'bg-primary/20 border-[var(--chart-2)]/65 text-[var(--chart-1)]'
                                    }`}
                                  >
                                    <span>Switch category</span>
                                    <ChevronDown
                                      className={`w-3.5 h-3.5 transition-transform ${
                                        mobileSubmenuOpen ? 'rotate-180' : ''
                                      }`}
                                      aria-hidden="true"
                                    />
                                  </span>
                                </button>

                                {mobileSubmenuOpen && (
                                  <div
                                    role="menu"
                                    aria-label="Event category submenu"
                                    className="px-2 pb-2 grid grid-cols-2 gap-1 border-t border-border/60 pt-2"
                                  >
                                    <button
                                      type="button"
                                      role="menuitemradio"
                                      aria-checked={activeEventSubmenu === 'selected'}
                                      onClick={() => {
                                        setActiveEventSubmenu('selected');
                                        setMobileSubmenuOpen(false);
                                      }}
                                      className={`px-2 py-1.5 rounded-md text-[11px] font-medium flex items-center justify-between gap-1 cursor-pointer ${
                                        activeEventSubmenu === 'selected'
                                          ? 'bg-accent text-foreground'
                                          : 'bg-card/60 text-muted-foreground hover:text-foreground'
                                      }`}
                                    >
                                      <span>Selected</span>
                                      <span className="font-mono-tabular text-[10px] text-[var(--chart-1)]">
                                        {activeRule.events.length}
                                      </span>
                                    </button>

                                    {sortedEventGroups.map((grp) => {
                                      const isActive = activeEventSubmenu === grp.id;
                                      const selectedInGroup = grp.events.filter((ev) =>
                                        activeRule.events.includes(ev.id)
                                      ).length;
                                      return (
                                        <button
                                          key={grp.id}
                                          type="button"
                                          role="menuitemradio"
                                          aria-checked={isActive}
                                          onClick={() => {
                                            setActiveEventSubmenu(grp.id);
                                            setMobileSubmenuOpen(false);
                                          }}
                                          className={`px-2 py-1.5 rounded-md text-[11px] font-medium flex items-center justify-between gap-1 cursor-pointer ${
                                            isActive
                                              ? 'bg-accent text-foreground'
                                              : 'bg-card/60 text-muted-foreground hover:text-foreground'
                                          }`}
                                        >
                                          <span className="inline-flex items-center gap-1.5 min-w-0">
                                            <span
                                              className="w-1.5 h-1.5 rounded-full shrink-0"
                                              style={{ backgroundColor: grp.accent }}
                                            />
                                            <span className="truncate">
                                              {SHORT_GROUP_LABELS[grp.id] ?? grp.label}
                                            </span>
                                          </span>
                                          <span className="font-mono-tabular text-[10px] opacity-80">
                                            {selectedInGroup > 0
                                              ? `${selectedInGroup}/${grp.events.length}`
                                              : grp.events.length}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Sub-Events Content Panel */}
                            <div className="p-2.5 space-y-2 min-w-0">
                              {activeEventSubmenu === 'selected' ? (
                                (() => {
                                  const selectedEvents = activeRule.events
                                    .map((id) => ALL_SMC_EVENTS_MAP[id])
                                    .filter((ev): ev is NonNullable<typeof ev> => Boolean(ev));
                                  return (
                                    <div className="space-y-2">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--chart-1)]">
                                          Selected Triggers ({selectedEvents.length})
                                        </span>
                                        {selectedEvents.length > 0 && (
                                          <button
                                            type="button"
                                            onClick={() => updateActiveRule({ events: [] })}
                                            className="text-[10.5px] font-medium text-muted-foreground hover:text-destructive cursor-pointer"
                                          >
                                            Clear all
                                          </button>
                                        )}
                                      </div>

                                      {selectedEvents.length === 0 ? (
                                        <div className="rounded-lg border border-dashed border-border bg-background/40 px-3 py-6 text-center text-xs text-muted-foreground">
                                          No triggers selected yet. Choose a category from the
                                          submenu to add triggers.
                                        </div>
                                      ) : (
                                        <div
                                          className={
                                            isDesktopFullscreenActive
                                              ? 'grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-2'
                                              : isHorizontal
                                                ? 'grid grid-cols-1 xl:grid-cols-2 gap-1.5'
                                                : 'grid grid-cols-1 gap-1.5'
                                          }
                                        >
                                          {selectedEvents.map((ev) => (
                                            <button
                                              key={ev.id}
                                              type="button"
                                              onClick={() => toggleRuleEvent(ev.id)}
                                              className="rounded-lg border border-[var(--chart-2)] bg-primary/15 px-3 py-2 text-left transition-colors flex items-start justify-between gap-2 cursor-pointer"
                                            >
                                              <div className="min-w-0">
                                                <div className="text-xs font-semibold text-foreground">
                                                  {ev.label}
                                                </div>
                                                <p className="text-[10.5px] text-muted-foreground mt-0.5 leading-snug">
                                                  {ev.description}
                                                </p>
                                              </div>
                                              <span className="w-4 h-4 rounded border bg-primary border-primary text-primary-foreground flex items-center justify-center shrink-0 mt-0.5">
                                                <Check className="w-3 h-3" aria-hidden="true" />
                                              </span>
                                            </button>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })()
                              ) : (
                                (() => {
                                  const grp = activeSubmenuGroup;
                                  const grpIds = grp.events.map((e) => e.id);
                                  const selectedInGrp = grpIds.filter((id) =>
                                    activeRule.events.includes(id)
                                  ).length;
                                  const allInGrpSelected =
                                    grpIds.length > 0 && selectedInGrp === grpIds.length;

                                  return (
                                    <div className="space-y-2">
                                      <div className="flex items-center justify-between gap-2">
                                        <span
                                          className="text-[11px] font-semibold tracking-wide uppercase"
                                          style={{ color: grp.accent }}
                                        >
                                          {grp.label} · {selectedInGrp}/{grp.events.length}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (allInGrpSelected) {
                                              updateActiveRule({
                                                events: activeRule.events.filter(
                                                  (id) => !grpIds.includes(id)
                                                ),
                                              });
                                            } else {
                                              updateActiveRule({
                                                events: Array.from(
                                                  new Set([...activeRule.events, ...grpIds])
                                                ),
                                              });
                                            }
                                          }}
                                          className="text-[10.5px] font-medium text-muted-foreground hover:text-foreground cursor-pointer"
                                        >
                                          {allInGrpSelected ? 'Clear group' : 'Select all'}
                                        </button>
                                      </div>

                                      <div
                                        className={
                                          isDesktopFullscreenActive
                                            ? 'grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-2'
                                            : isHorizontal
                                              ? 'grid grid-cols-1 xl:grid-cols-2 gap-1.5'
                                              : 'grid grid-cols-1 gap-1.5'
                                        }
                                      >
                                        {grp.events.map((ev) => {
                                          const selected = activeRule.events.includes(ev.id);
                                          return (
                                            <button
                                              key={ev.id}
                                              type="button"
                                              onClick={() => toggleRuleEvent(ev.id)}
                                              className={`rounded-lg border px-3 py-2 text-left transition-colors flex items-start justify-between gap-2 cursor-pointer ${
                                                selected
                                                  ? 'bg-primary/15 border-[var(--chart-2)] text-foreground'
                                                  : 'bg-background/55 border-border text-muted-foreground hover:text-foreground hover:border-[var(--chart-2)]/40'
                                              }`}
                                            >
                                              <div className="min-w-0">
                                                <div className="text-xs font-semibold text-foreground">
                                                  {ev.label}
                                                </div>
                                                <p className="text-[10.5px] text-muted-foreground mt-0.5 leading-snug">
                                                  {ev.description}
                                                </p>
                                              </div>
                                              <span
                                                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 mt-0.5 ${
                                                  selected
                                                    ? 'bg-primary border-primary text-primary-foreground'
                                                    : 'border-border'
                                                }`}
                                              >
                                                {selected && (
                                                  <Check className="w-3 h-3" aria-hidden="true" />
                                                )}
                                              </span>
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  );
                                })()
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {/* ---------- EDITOR SUB-TAB 2: LOGIC & FILTERS ---------- */}
                  {editorSubTab === 'logic' && (
                    <div
                      className={
                        isHorizontal
                          ? 'grid grid-cols-1 md:grid-cols-2 gap-4'
                          : 'space-y-4'
                      }
                    >
                      {/* Combine Mode */}
                      <div className="space-y-2">
                        <div>
                          <h4 className="text-xs font-semibold text-foreground">Combine Logic</h4>
                          <p className="text-[11px] text-muted-foreground">
                            How multiple selected events are evaluated on the candle close.
                          </p>
                        </div>
                        <div className="grid grid-cols-1 gap-1.5">
                          {(
                            [
                              {
                                id: 'all',
                                label: 'All events together',
                                desc: 'Only fires when every selected trigger aligns on the same bar.',
                              },
                              {
                                id: 'any',
                                label: 'Any single event',
                                desc: 'Fires whenever at least one selected event occurs.',
                              },
                            ] as Array<{ id: SmcCombineMode; label: string; desc: string }>
                          ).map((opt) => {
                            const selected = activeRule.combine === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => updateActiveRule({ combine: opt.id })}
                                className={`rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer ${
                                  selected
                                    ? 'bg-primary/15 border-[var(--chart-2)] text-foreground'
                                    : 'bg-card/75 border-border text-muted-foreground hover:text-foreground'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-foreground">
                                    {opt.label}
                                  </span>
                                  {selected && (
                                    <Check
                                      className="w-3.5 h-3.5 text-[var(--chart-1)] shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}
                                </div>
                                <p className="text-[10.5px] text-muted-foreground mt-0.5">
                                  {opt.desc}
                                </p>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-4">
                        {/* Direction */}
                        <div className="space-y-2">
                          <div>
                            <h4 className="text-xs font-semibold text-foreground">
                              Direction Bias
                            </h4>
                            <p className="text-[11px] text-muted-foreground">
                              Filter alerts by bullish or bearish structure direction.
                            </p>
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => toggleRuleDirection('bullish')}
                              className={`min-h-[38px] text-xs font-semibold ${
                                activeRule.directions.includes('bullish')
                                  ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300'
                                  : 'text-muted-foreground'
                              }`}
                            >
                              <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Bullish</span>
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => toggleRuleDirection('bearish')}
                              className={`min-h-[38px] text-xs font-semibold ${
                                activeRule.directions.includes('bearish')
                                  ? 'bg-destructive/15 border-destructive/60 text-destructive hover:bg-destructive/20 hover:text-destructive'
                                  : 'text-muted-foreground'
                              }`}
                            >
                              <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Bearish</span>
                            </Button>
                          </div>
                        </div>

                        {/* Trend Filter */}
                        <div className="space-y-2">
                          <div>
                            <h4 className="text-xs font-semibold text-foreground">Trend Filter</h4>
                            <p className="text-[11px] text-muted-foreground">
                              Optionally restrict signals to higher-conviction trend regimes.
                            </p>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {(
                              [
                                { id: 'any', label: 'Any trend' },
                                { id: 'strong_65', label: 'Strong ≥ 65' },
                                { id: 'htf_aligned', label: 'HTF aligned' },
                              ] as Array<{ id: SmcTrendFilter; label: string }>
                            ).map((opt) => (
                              <Button
                                key={opt.id}
                                type="button"
                                size="sm"
                                variant={activeRule.trendFilter === opt.id ? 'default' : 'outline'}
                                onClick={() => updateActiveRule({ trendFilter: opt.id })}
                                className="min-h-[36px] px-2 text-[11px] font-semibold"
                              >
                                {opt.label}
                              </Button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ---------- EDITOR SUB-TAB 3: PAIRS & DELIVERY ---------- */}
                  {editorSubTab === 'delivery' && (
                    <div
                      className={
                        isHorizontal
                          ? 'grid grid-cols-1 md:grid-cols-2 gap-4'
                          : 'space-y-4'
                      }
                    >
                      {/* Pair Scope + Inline Quick Picker */}
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h4 className="text-xs font-semibold text-foreground">
                              Monitored Pairs
                            </h4>
                            <p className="text-[11px] text-muted-foreground">
                              Scoped from your Separate Alerts Watchlist ({alertsWatchlist.length}{' '}
                              pairs).
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            onClick={() => setPairsModalOpen(true)}
                            className="h-7 px-2 text-[11px]"
                          >
                            Full Picker
                          </Button>
                        </div>

                        <div className="grid grid-cols-2 gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant={activeRule.symbols.length === 0 ? 'default' : 'outline'}
                            onClick={() => updateActiveRule({ symbols: [] })}
                            className="min-h-[34px] text-[11px] font-semibold"
                          >
                            All Watchlist ({alertsWatchlist.length})
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={
                              activeRule.symbols.length === 1 && activeRule.symbols[0] === symbol
                                ? 'default'
                                : 'outline'
                            }
                            onClick={() => updateActiveRule({ symbols: [symbol] })}
                            className="min-h-[34px] text-[11px] font-semibold"
                          >
                            Only {symbol}
                          </Button>
                        </div>

                        <Input
                          type="text"
                          value={inlinePairSearch}
                          onChange={(e) => setInlinePairSearch(e.target.value)}
                          placeholder="Filter pairs to pin specific symbols..."
                          aria-label="Filter rule pairs"
                          className="h-8 text-xs bg-card/80"
                        />

                        <div className="max-h-36 overflow-y-auto overscroll-contain rounded-lg border border-border bg-card/50 p-1.5 grid grid-cols-3 sm:grid-cols-4 gap-1">
                          {alertsWatchlist
                            .filter((s) => s.includes(inlinePairSearch.trim().toUpperCase()))
                            .slice(0, 60)
                            .map((sym) => {
                              const selected = activeRule.symbols.includes(sym);
                              return (
                                <button
                                  key={sym}
                                  type="button"
                                  onClick={() => {
                                    const next = selected
                                      ? activeRule.symbols.filter((x) => x !== sym)
                                      : [...activeRule.symbols, sym];
                                    updateActiveRule({ symbols: next });
                                  }}
                                  className={`h-7 px-1.5 rounded border font-mono-tabular text-[10.5px] font-medium truncate cursor-pointer transition-colors ${
                                    selected
                                      ? 'bg-primary/15 border-[var(--chart-2)] text-[var(--chart-1)] font-semibold'
                                      : 'bg-background/50 border-border/70 text-muted-foreground hover:text-foreground'
                                  }`}
                                >
                                  {sym.replace(/USDT$/, '')}
                                </button>
                              );
                            })}
                        </div>
                      </div>

                      {/* Delivery Channels & Reference */}
                      <div className="space-y-3">
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <h4 className="text-xs font-semibold text-foreground">
                                Delivery Channels
                              </h4>
                              <p className="text-[11px] text-muted-foreground">
                                Choose where triggers are dispatched in real time.
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setSubTab('price');
                                setPriceSubTab('channels');
                              }}
                              className="text-[11px] font-medium text-[var(--chart-1)] hover:underline cursor-pointer shrink-0"
                            >
                              Channel Setup →
                            </button>
                          </div>

                          <div className="grid grid-cols-1 gap-1.5">
                            {(
                              [
                                {
                                  id: 'in_app',
                                  label: 'In-App Toast & Feed',
                                  desc: 'Instant chart toast and activity history log.',
                                  status: 'Always Ready',
                                },
                                {
                                  id: 'telegram',
                                  label: 'Telegram Bot',
                                  desc: 'Routes to verified Chat ID or TF Forum Topics.',
                                  status: isTelegramConfigured ? 'Configured' : 'Setup Needed',
                                },
                                {
                                  id: 'fcm',
                                  label: 'Device Push (Android / PWA)',
                                  desc: 'Outside-app OS notifications when tab is closed.',
                                  status: isDevicePushReady ? 'Ready' : 'Check Setup',
                                },
                              ] as const
                            ).map((ch) => {
                              const selected = activeRuleChannels.includes(ch.id);
                              return (
                                <button
                                  key={ch.id}
                                  type="button"
                                  onClick={() => {
                                    const next = activeRuleChannels.includes(ch.id)
                                      ? activeRuleChannels.filter((c) => c !== ch.id)
                                      : [...activeRuleChannels, ch.id];
                                    updateActiveRule({
                                      channels: (next.length > 0 ? next : ['in_app']) as Array<
                                        'in_app' | 'telegram' | 'fcm'
                                      >,
                                    });
                                  }}
                                  className={`rounded-lg border px-3 py-2 text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                                    selected
                                      ? 'bg-primary/15 border-[var(--chart-2)] text-foreground'
                                      : 'bg-card/75 border-border text-muted-foreground hover:text-foreground'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-semibold text-foreground">
                                        {ch.label}
                                      </span>
                                      <span
                                        className={`text-[10px] font-mono-tabular ${
                                          ch.status.includes('Needed') || ch.status.includes('Check')
                                            ? 'text-amber-400'
                                            : 'text-emerald-400'
                                        }`}
                                      >
                                        {ch.status}
                                      </span>
                                    </div>
                                    <p className="text-[10.5px] text-muted-foreground mt-0.5">
                                      {ch.desc}
                                    </p>
                                  </div>
                                  <span
                                    className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                      selected
                                        ? 'bg-primary border-primary text-primary-foreground'
                                        : 'border-border'
                                    }`}
                                  >
                                    {selected && <Check className="w-3 h-3" aria-hidden="true" />}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setGuideModalOpen(true)}
                          className="w-full min-h-[36px] px-3 justify-between text-xs text-muted-foreground hover:text-foreground"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <HelpCircle
                              className="w-3.5 h-3.5 text-[var(--chart-1)]"
                              aria-hidden="true"
                            />
                            <span>What do the SMC events mean?</span>
                          </span>
                          <ChevronRight className="w-4 h-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </section>
            ) : (
              isHorizontal && (
                <div className="flex-1 flex items-center justify-center p-6 text-center text-xs text-muted-foreground">
                  Select an alert rule on the left or create a new rule to configure triggers.
                </div>
              )
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: SEPARATE ALERTS WATCHLIST ==================== */}
      {subTab === 'watchlist' && (
        <div
          className={
            isHorizontal
              ? 'flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[330px_1fr] divide-y md:divide-y-0 md:divide-x divide-border overflow-hidden'
              : 'flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-2.5 space-y-3'
          }
        >
          <div
            className={
              isHorizontal
                ? 'overflow-y-auto overscroll-contain px-3.5 py-3 space-y-3 min-h-0 bg-background/35'
                : 'space-y-3'
            }
          >
            <div className="rounded-lg bg-card/85 border border-border border-l-2 border-l-[var(--chart-1)] px-3 py-2.5 flex items-start gap-2.5">
              <ListChecks className="w-4 h-4 text-[var(--chart-1)] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-[11px] leading-snug">
                <div className="font-semibold text-foreground">
                  Alerts Watchlist ({alertsWatchlist.length} pairs)
                </div>
                <p className="text-[10.5px] text-muted-foreground mt-0.5">
                  Isolated from your Charts Watchlist. Every active SMC rule with &ldquo;All
                  Watchlist&rdquo; scans these symbols.
                </p>
              </div>
            </div>

            {/* Add Pair Form */}
            <div className="space-y-2">
              <label className="text-[10.5px] font-medium text-muted-foreground block">
                Batch Add Symbols
              </label>
              <div className="flex gap-1.5">
                <Input
                  type="text"
                  value={wlAddInput}
                  onChange={(e) => setWlAddInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddWatchlistSymbols(wlAddInput);
                    }
                  }}
                  placeholder="e.g. BTC, SOL, PEPEUSDT..."
                  aria-label="Add symbol to separate alerts watchlist"
                  className="flex-1 min-w-0 h-9 text-xs bg-card/80"
                />
                <Button
                  type="button"
                  size="sm"
                  onClick={() => handleAddWatchlistSymbols(wlAddInput)}
                  className="h-9 px-3 text-xs font-semibold shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Add</span>
                </Button>
              </div>

              {instrumentSuggestions.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {instrumentSuggestions.map((inst) => (
                    <Button
                      key={inst.symbol}
                      type="button"
                      size="xs"
                      variant="secondary"
                      onClick={() => handleAddWatchlistSymbols(inst.symbol)}
                      className="h-6 px-2 text-[10.5px] font-mono-tabular text-[var(--chart-1)]"
                    >
                      + {inst.symbol}
                    </Button>
                  ))}
                </div>
              )}

              <div className="relative pt-1">
                <Search
                  className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-[calc(50%+2px)] -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <Input
                  type="text"
                  value={wlSearch}
                  onChange={(e) => setWlSearch(e.target.value)}
                  placeholder="Filter monitored pairs..."
                  aria-label="Filter alerts watchlist"
                  className="w-full h-9 pl-8 text-xs bg-card/80"
                />
              </div>

              {/* Watchlist Sort Sub-menu */}
              <div className="space-y-1 pt-1">
                <div className="flex items-center gap-1 text-[10.5px] text-muted-foreground">
                  <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                  <span>Sort Order</span>
                </div>
                <div className="grid grid-cols-4 gap-1 p-0.5 rounded-md bg-card border border-border">
                  {(
                    [
                      { id: 'custom', label: 'Saved' },
                      { id: 'alpha', label: 'A–Z' },
                      { id: 'chg_desc', label: 'Top %' },
                      { id: 'chg_asc', label: 'Low %' },
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setWlSort(s.id)}
                      className={`h-6 rounded text-[10.5px] font-medium cursor-pointer transition-colors ${
                        wlSort === s.id
                          ? 'bg-accent text-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {s.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Responsive Grid of Separate Alerts Watchlist Pairs */}
          <div
            className={
              isHorizontal ? 'overflow-y-auto overscroll-contain px-3.5 py-3 min-h-0' : ''
            }
          >
            {filteredWatchlist.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border bg-card/40 px-4 py-8 text-center text-xs text-muted-foreground">
                No pairs match &ldquo;{wlSearch}&rdquo;.
              </div>
            ) : (
              <div
                className={
                  isDesktopFullscreenActive
                    ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-2'
                    : isHorizontal
                      ? 'grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-1.5'
                      : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5'
                }
              >
                {filteredWatchlist.map((pair) => {
                  const t = tickers[pair];
                  const dayPct = computeTickerDayChangePcnt(t);
                  const chg = dayPct !== undefined ? dayPct * 100 : null;
                  return (
                    <div
                      key={pair}
                      className="min-h-[44px] px-2.5 py-2 rounded-lg bg-card/85 border border-border hover:border-[var(--chart-2)]/50 flex items-center justify-between gap-2 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectChartSymbol(pair)}
                        className="flex-1 min-w-0 text-left flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="font-mono-tabular text-xs font-semibold text-foreground truncate">
                          {pair}
                        </span>
                        {t && (
                          <div className="text-right font-mono-tabular shrink-0">
                            <div className="text-[11px] text-foreground">
                              {formatPrice(t.lastPrice, t.lastPrice < 1 ? 4 : 2)}
                            </div>
                            {chg !== null && (
                              <div
                                className={`text-[10px] font-semibold ${
                                  chg >= 0 ? 'text-emerald-400' : 'text-destructive'
                                }`}
                              >
                                {chg >= 0 ? '+' : ''}
                                {chg.toFixed(2)}%
                              </div>
                            )}
                          </div>
                        )}
                      </button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => handleRemoveWatchlistSymbol(pair)}
                        aria-label={`Remove ${pair} from alerts watchlist`}
                        className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: LIVE PRICE ALERTS & CHANNELS ==================== */}
      {subTab === 'price' && (
        <div
          className={
            isHorizontal
              ? 'flex-1 min-h-0 min-w-0 w-full grid grid-cols-1 md:grid-cols-[350px_1fr] divide-y md:divide-y-0 md:divide-x divide-border overflow-hidden'
              : 'flex-1 min-w-0 w-full overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-2.5 space-y-3'
          }
        >
          {/* Left Pane: Create Price / Condition Alert Form */}
          <div
            className={
              isHorizontal
                ? 'overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-3 space-y-2.5 min-h-0 min-w-0 bg-background/35'
                : 'space-y-3 min-w-0 w-full'
            }
          >
            <form
              onSubmit={handleSubmitPriceAlert}
              className="rounded-xl bg-card/85 border border-border p-3 space-y-2.5 min-w-0 w-full overflow-hidden"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Zap className="w-3.5 h-3.5 text-[var(--chart-1)] shrink-0" aria-hidden="true" />
                  <span className="text-xs font-semibold text-foreground truncate">
                    New Alert · {symbol}
                  </span>
                </div>
                {currentPrice !== undefined && (
                  <button
                    type="button"
                    onClick={() => setThresholdText(currentPrice.toFixed(priceScale))}
                    title="Click to fill current price"
                    className="font-mono-tabular text-[11px] font-medium text-emerald-400 hover:underline shrink-0 cursor-pointer"
                  >
                    {formatPrice(currentPrice, priceScale)}
                  </button>
                )}
              </div>

              <div className="space-y-2 min-w-0">
                <NativeSelect
                  value={conditionType}
                  onChange={(e) => setConditionType(e.target.value as AlertConditionType)}
                  aria-label="Alert condition"
                  className="w-full max-w-full min-w-0 h-9 text-xs"
                >
                  {CONDITION_GROUPS.map((grp) => (
                    <optgroup key={grp.label} label={grp.label}>
                      {grp.items.map((item) => (
                        <NativeSelectOption key={item.value} value={item.value}>
                          {item.label}
                        </NativeSelectOption>
                      ))}
                    </optgroup>
                  ))}
                </NativeSelect>

                <div className="flex gap-2 min-w-0 w-full">
                  <NativeSelect
                    value={alertInterval}
                    onChange={(e) => setAlertInterval(e.target.value as BybitInterval)}
                    aria-label="Alert timeframe"
                    className="w-24 shrink-0 h-9 font-mono-tabular text-xs"
                  >
                    {BYBIT_INTERVALS.map((tf) => (
                      <NativeSelectOption key={tf} value={tf}>
                        {INTERVAL_LABELS[tf]}
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>

                  {isRectConditionSelected ? (
                    <div className="flex-1 min-w-0 grid grid-cols-2 gap-1.5">
                      <Input
                        type="number"
                        step="any"
                        value={thresholdText}
                        onChange={(e) => setThresholdText(e.target.value)}
                        placeholder="Bottom"
                        aria-label="Rectangle bottom price"
                        className="min-w-0 h-9 px-2 font-mono-tabular text-xs"
                      />
                      <Input
                        type="number"
                        step="any"
                        value={thresholdUpperText}
                        onChange={(e) => setThresholdUpperText(e.target.value)}
                        placeholder="Top"
                        aria-label="Rectangle top price"
                        className="min-w-0 h-9 px-2 font-mono-tabular text-xs"
                      />
                    </div>
                  ) : (
                    meta.needsThreshold && (
                      <Input
                        type="number"
                        step="any"
                        value={thresholdText}
                        onChange={(e) => setThresholdText(e.target.value)}
                        placeholder={
                          meta.defaultHint ??
                          (currentPrice !== undefined ? formatPrice(currentPrice, priceScale) : 'Price')
                        }
                        aria-label="Alert target threshold"
                        className="flex-1 min-w-0 w-0 h-9 px-2.5 font-mono-tabular text-xs"
                      />
                    )
                  )}
                </div>

                {/* Quick % Price Target Offsets */}
                {!isRectConditionSelected &&
                  (conditionType === 'price_above' || conditionType === 'price_below') &&
                  currentPrice !== undefined &&
                  Number.isFinite(currentPrice) &&
                  currentPrice > 0 && (
                    <div className="grid grid-cols-5 gap-1">
                      {[
                        { label: '-2%', pct: -0.02 },
                        { label: '-0.5%', pct: -0.005 },
                        { label: 'Spot', pct: 0 },
                        { label: '+0.5%', pct: 0.005 },
                        { label: '+2%', pct: 0.02 },
                      ].map((nudge) => (
                        <button
                          key={nudge.label}
                          type="button"
                          onClick={() => applyThresholdOffsetPct(nudge.pct)}
                          className="h-6 rounded border border-border bg-background/70 hover:border-[var(--chart-2)]/60 font-mono-tabular text-[10px] text-muted-foreground hover:text-foreground cursor-pointer transition-colors"
                        >
                          {nudge.label}
                        </button>
                      ))}
                    </div>
                  )}

                <Input
                  type="text"
                  maxLength={240}
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder="Note (optional) — e.g. Liquidity sweep & reclaim"
                  aria-label="Alert note (optional)"
                  data-testid="price-alert-note-input"
                  className="w-full min-w-0 h-9 px-2.5 text-xs"
                />
              </div>

              {/* Trigger Frequency */}
              <div className="space-y-1 min-w-0 w-full">
                <div className="flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground">
                  <span>Trigger Frequency</span>
                  <span className="font-mono-tabular">
                    {frequency === 'once' ? 'Disarms after firing' : 'Repeats every cross'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 min-w-0 w-full">
                  {(
                    [
                      { id: 'once', label: 'One time' },
                      { id: 'every_time', label: 'Every time' },
                    ] as const
                  ).map((opt) => {
                    const selected = frequency === opt.id;
                    return (
                      <Button
                        key={opt.id}
                        type="button"
                        size="sm"
                        variant={selected ? 'secondary' : 'outline'}
                        data-testid={
                          opt.id === 'once' ? 'price-alert-freq-once' : 'price-alert-freq-every'
                        }
                        aria-pressed={selected}
                        onClick={() => setFrequency(opt.id)}
                        className={`min-h-[34px] min-w-0 px-2 text-[11px] font-semibold ${
                          selected
                            ? 'bg-primary/15 border-[var(--chart-2)]/70 text-[var(--chart-1)] hover:bg-primary/20'
                            : 'text-muted-foreground'
                        }`}
                      >
                        {opt.label}
                      </Button>
                    );
                  })}
                </div>
              </div>

              {/* Delivery Channels */}
              <div className="grid grid-cols-4 gap-1.5 min-w-0 w-full">
                {(() => {
                  const allSelected =
                    channels.includes('in_app') &&
                    channels.includes('telegram') &&
                    channels.includes('fcm');
                  return (
                    <Button
                      type="button"
                      size="sm"
                      variant={allSelected ? 'secondary' : 'outline'}
                      aria-pressed={allSelected}
                      onClick={() => setChannels(['in_app', 'telegram', 'fcm'])}
                      className={`min-h-[34px] min-w-0 px-1 truncate text-[11px] font-semibold ${
                        allSelected
                          ? 'bg-primary/15 border-[var(--chart-2)]/70 text-[var(--chart-1)] hover:bg-primary/20'
                          : 'text-muted-foreground'
                      }`}
                    >
                      All
                    </Button>
                  );
                })()}
                {(
                  [
                    { id: 'in_app', label: 'In-App' },
                    { id: 'fcm', label: 'Push' },
                    { id: 'telegram', label: 'Telegram' },
                  ] as const
                ).map((ch) => {
                  const selected = channels.includes(ch.id);
                  return (
                    <Button
                      key={ch.id}
                      type="button"
                      size="sm"
                      variant={selected ? 'secondary' : 'outline'}
                      onClick={() => toggleChannel(ch.id)}
                      className={`min-h-[34px] min-w-0 px-1 truncate text-[11px] font-semibold ${
                        selected
                          ? 'bg-primary/15 border-[var(--chart-2)]/70 text-[var(--chart-1)] hover:bg-primary/20'
                          : 'text-muted-foreground'
                      }`}
                    >
                      {ch.label}
                    </Button>
                  );
                })}
              </div>

              {priceAlertError && (
                <div
                  role="alert"
                  className="text-[11px] text-destructive bg-destructive/10 border border-destructive/40 rounded-md px-2.5 py-1.5"
                >
                  {priceAlertError}
                </div>
              )}

              <Button
                type="submit"
                disabled={
                  submitting ||
                  (meta.needsThreshold && !thresholdText.trim()) ||
                  (isRectConditionSelected && !thresholdUpperText.trim())
                }
                className="w-full min-h-[38px] text-xs font-semibold"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>{submitting ? 'Creating...' : 'Create Alert'}</span>
              </Button>
            </form>
          </div>

          {/* Right Pane: Sub-Tabbed Active Alerts / Trigger Log / Channels & Push */}
          <div
            className={
              isHorizontal
                ? 'flex flex-col min-h-0 min-w-0 overflow-hidden'
                : 'space-y-3 min-w-0 w-full'
            }
          >
            {/* Sub-menu Strip */}
            <div className={isHorizontal ? 'px-3.5 pt-2.5 pb-2 border-b border-border/80 flex flex-wrap items-center justify-between gap-2 shrink-0' : 'flex flex-wrap items-center justify-between gap-2'}>
              <div
                role="tablist"
                aria-label="Price alert sub-sections"
                className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-card border border-border flex-1 min-w-[260px] max-w-[440px]"
              >
                {(
                  [
                    { id: 'active', label: 'Active Alerts', count: visiblePriceAlerts.length, icon: Bell },
                    { id: 'logs', label: 'Trigger Log', count: alertLogs.length, icon: History },
                    {
                      id: 'channels',
                      label: 'Channels & Push',
                      count: null,
                      icon: Send,
                    },
                  ] as const
                ).map((ps) => {
                  const selected = priceSubTab === ps.id;
                  const Icon = ps.icon;
                  return (
                    <button
                      key={ps.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setPriceSubTab(ps.id)}
                      className={`h-7 px-2 rounded-md text-[11px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer min-w-0 ${
                        selected
                          ? 'bg-accent text-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <Icon
                        className={`w-3 h-3 shrink-0 ${
                          selected ? 'text-[var(--chart-1)]' : 'opacity-70'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{ps.label}</span>
                      {ps.count !== null && (
                        <span className="font-mono-tabular text-[10px] opacity-75 shrink-0">
                          {ps.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {priceSubTab === 'active' && (
                <Button
                  type="button"
                  size="xs"
                  variant={filterCurrentOnly ? 'secondary' : 'outline'}
                  onClick={() => setFilterCurrentOnly((v) => !v)}
                  className={`min-h-[28px] px-2.5 text-[11px] font-mono-tabular shrink-0 ${
                    filterCurrentOnly
                      ? 'bg-primary/15 border-[var(--chart-2)]/60 text-[var(--chart-1)]'
                      : 'text-muted-foreground'
                  }`}
                >
                  {filterCurrentOnly ? `${symbol} only` : 'All symbols'}
                </Button>
              )}
            </div>

            <div
              className={
                isHorizontal
                  ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-3 space-y-3'
                  : 'space-y-3'
              }
            >
              {/* Sub-tab 1: Active Price Alerts */}
              {priceSubTab === 'active' && (
                <>
                  {visiblePriceAlerts.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-border bg-card/40 px-4 py-8 text-center text-xs text-muted-foreground">
                      No active price alerts yet. Create one using the form or click the chart with
                      the Alert tool.
                    </div>
                  ) : (
                    <div
                      data-testid="price-alerts-grid"
                      className={
                        isDesktopFullscreenActive
                          ? 'grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-2 min-w-0 w-full'
                          : isHorizontal
                            ? 'grid grid-cols-1 xl:grid-cols-2 gap-2 min-w-0 w-full'
                            : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2 min-w-0 w-full'
                      }
                    >
                      {visiblePriceAlerts.map((alert) => {
                        const cMeta = getConditionMeta(alert.conditionType);
                        const isTesting = testingPriceAlertId === alert.id;
                        const triggeredText = formatTriggeredTime(alert.lastTriggeredAt);
                        const hasTriggered = Boolean(alert.lastTriggeredAt);
                        const isOnce = (alert.frequency ?? 'every_time') === 'once';
                        const isDisarmedOnce = !alert.active && hasTriggered && isOnce;
                        return (
                          <div
                            key={alert.id}
                            className={`min-w-0 overflow-hidden rounded-lg px-3 py-2.5 space-y-2 border transition-colors ${
                              alert.active
                                ? 'bg-card/85 border-border'
                                : 'bg-card/45 border-border/60 opacity-65'
                            }`}
                          >
                            {/* Row 1 */}
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <button
                                type="button"
                                onClick={() => handleSelectChartSymbol(alert.symbol)}
                                className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer group"
                              >
                                <span className="font-mono-tabular text-xs font-semibold text-foreground group-hover:text-[var(--chart-1)] truncate">
                                  {alert.symbol}
                                </span>
                                <span className="font-mono-tabular text-[10.5px] font-medium text-[var(--chart-1)] shrink-0">
                                  {INTERVAL_LABELS[alert.timeframe as BybitInterval] ?? alert.timeframe}
                                </span>
                                <span className="text-muted-foreground/45">·</span>
                                <span
                                  className={`font-mono-tabular text-[10.5px] font-medium shrink-0 ${
                                    isDisarmedOnce
                                      ? 'text-muted-foreground'
                                      : isOnce
                                        ? 'text-[var(--chart-1)]'
                                        : 'text-emerald-400'
                                  }`}
                                >
                                  {isDisarmedOnce ? 'Disarmed' : isOnce ? 'One time' : 'Every time'}
                                </span>
                              </button>

                              <span
                                className={`inline-flex items-center gap-1 font-mono-tabular text-[10.5px] shrink-0 ${
                                  hasTriggered ? 'text-emerald-400' : 'text-muted-foreground'
                                }`}
                                title={
                                  hasTriggered
                                    ? `${isDisarmedOnce ? 'Triggered & disarmed' : 'Last triggered'}: ${new Date(alert.lastTriggeredAt!).toLocaleString()}`
                                    : 'Armed and waiting for trigger'
                                }
                              >
                                <Clock className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                                <span>{triggeredText}</span>
                              </span>
                            </div>

                            {/* Row 2 */}
                            <div className="flex items-center justify-between gap-2 min-w-0">
                              <p className="text-[11px] text-muted-foreground leading-tight truncate min-w-0">
                                <span>{cMeta.label}</span>
                                {cMeta.needsThreshold && (
                                  <strong className="ml-1.5 font-mono-tabular text-[var(--chart-1)]">
                                    {isTrendlineAlertCondition(alert.conditionType) && alert.trendline
                                      ? formatPrice(
                                          evaluateTrendlinePriceAt(alert.trendline, Date.now()) ??
                                            alert.thresholdValue,
                                          priceScale
                                        )
                                      : typeof alert.thresholdUpper === 'number' &&
                                          Number.isFinite(alert.thresholdUpper) &&
                                          alert.thresholdUpper > 0
                                        ? `${formatPrice(
                                            Math.min(alert.thresholdValue, alert.thresholdUpper),
                                            priceScale
                                          )}–${formatPrice(
                                            Math.max(alert.thresholdValue, alert.thresholdUpper),
                                            priceScale
                                          )}`
                                        : formatPrice(alert.thresholdValue, priceScale)}
                                  </strong>
                                )}
                              </p>

                              <div className="flex items-center gap-1 shrink-0">
                                <Button
                                  type="button"
                                  size="xs"
                                  variant="outline"
                                  data-testid={`test-price-alert-${alert.id}`}
                                  disabled={isTesting}
                                  onClick={async () => {
                                    setTestingPriceAlertId(alert.id);
                                    try {
                                      await onTestAlert(alert.id);
                                      setTestToast({
                                        title: `Test Alert Sent · ${alert.symbol}`,
                                        body: `${cMeta.label}${
                                          cMeta.needsThreshold
                                            ? isTrendlineAlertCondition(alert.conditionType) &&
                                              alert.trendline
                                              ? ` @ ${formatPrice(
                                                  evaluateTrendlinePriceAt(
                                                    alert.trendline,
                                                    Date.now()
                                                  ) ?? alert.thresholdValue,
                                                  priceScale
                                                )}`
                                              : typeof alert.thresholdUpper === 'number' &&
                                                  Number.isFinite(alert.thresholdUpper) &&
                                                  alert.thresholdUpper > 0
                                                ? ` @ ${formatPrice(
                                                    Math.min(
                                                      alert.thresholdValue,
                                                      alert.thresholdUpper
                                                    ),
                                                    priceScale
                                                  )}–${formatPrice(
                                                    Math.max(
                                                      alert.thresholdValue,
                                                      alert.thresholdUpper
                                                    ),
                                                    priceScale
                                                  )}`
                                                : ` @ ${formatPrice(alert.thresholdValue, priceScale)}`
                                            : ''
                                        }`,
                                      });
                                    } finally {
                                      setTestingPriceAlertId(null);
                                    }
                                  }}
                                  className="h-7 px-2 bg-emerald-500/10 border-emerald-500/35 text-emerald-400 hover:bg-emerald-500/20 hover:text-emerald-300 font-semibold text-[10.5px]"
                                >
                                  {isTesting ? (
                                    <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                                  ) : (
                                    <Play className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                                  )}
                                  <span>Test</span>
                                </Button>

                                <Button
                                  type="button"
                                  size="icon-xs"
                                  variant="outline"
                                  onClick={() => void onToggleAlert(alert.id, !alert.active)}
                                  aria-label={alert.active ? 'Pause alert' : 'Activate alert'}
                                  className={`h-7 w-7 ${
                                    alert.active
                                      ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/20'
                                      : 'text-muted-foreground'
                                  }`}
                                >
                                  {alert.active ? (
                                    <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                                  ) : (
                                    <BellOff className="w-3.5 h-3.5" aria-hidden="true" />
                                  )}
                                </Button>

                                <Button
                                  type="button"
                                  size="icon-xs"
                                  variant="outline"
                                  onClick={() => void onDeleteAlert(alert.id)}
                                  aria-label="Delete alert"
                                  className="h-7 w-7 text-muted-foreground hover:text-destructive hover:border-destructive/60"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </Button>
                              </div>
                            </div>

                            {alert.note && (
                              <div className="rounded bg-background/70 border border-border/80 px-2 py-1 text-[10.5px] text-foreground/90 break-words">
                                Note: {alert.note}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {/* Sub-tab 2: Recent Trigger Log */}
              {priceSubTab === 'logs' && (
                <>
                  {alertLogs.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-border bg-card/40 px-4 py-8 text-center text-xs text-muted-foreground">
                      No triggered alert history yet. Fired SMC and Price alerts appear here.
                    </div>
                  ) : (
                    <div className="w-full min-w-0 rounded-lg bg-card/85 border border-border divide-y divide-border overflow-hidden">
                      {alertLogs.slice(0, 25).map((log) => (
                        <div
                          key={log.id}
                          onClick={() => handleSelectChartSymbol(log.symbol)}
                          className="px-3 py-2 hover:bg-accent/50 transition-colors cursor-pointer min-w-0"
                        >
                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <span className="font-mono-tabular text-xs font-semibold text-foreground truncate min-w-0">
                              {log.symbol}
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[var(--chart-1)] shrink-0">
                              <Clock className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                              <span>{formatTriggeredTime(log.triggeredAt)}</span>
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground mt-0.5 min-w-0">
                            <span className="flex-1 min-w-0 truncate">{log.message}</span>
                            <span className="font-mono-tabular text-[var(--chart-1)] shrink-0">
                              {formatPrice(log.triggerPrice, priceScale)}
                            </span>
                          </div>
                          {log.note && (
                            <div className="text-[10.5px] text-foreground/85 mt-0.5 truncate">
                              Note: {log.note}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {/* Sub-tab 3: Telegram & Device Push Channels */}
              {priceSubTab === 'channels' && (
                <div
                  className={
                    isHorizontal
                      ? 'grid grid-cols-1 xl:grid-cols-2 gap-3 min-w-0'
                      : 'space-y-3 min-w-0'
                  }
                >
                  {/* Telegram Bot & Forum Topics Card */}
                  <div className="rounded-xl bg-card/85 border border-border p-3 space-y-2.5 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <Send className="w-3.5 h-3.5 text-[var(--chart-1)] shrink-0" aria-hidden="true" />
                        <span>Telegram Bot &amp; Topics</span>
                      </span>
                      <span
                        className={`text-[10.5px] font-mono-tabular font-semibold ${
                          isTelegramConfigured ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {isTelegramConfigured ? 'Chat Linked' : 'Not Linked'}
                      </span>
                    </div>

                    {!user && (
                      <div className="rounded-lg bg-background border border-[var(--chart-2)]/40 p-2 flex items-center justify-between gap-2 text-[11px] min-w-0">
                        <span className="text-[var(--chart-1)] min-w-0">
                          Sign in to sync channels across devices
                        </span>
                        <Button
                          type="button"
                          size="xs"
                          onClick={onOpenAuth}
                          className="text-[10.5px] font-semibold shrink-0"
                        >
                          Sign In
                        </Button>
                      </div>
                    )}

                    <div className="space-y-1 min-w-0">
                      <label className="text-[10.5px] text-muted-foreground block">
                        Telegram Chat / Supergroup ID
                      </label>
                      <Input
                        type="text"
                        value={telegramChatId}
                        onChange={(e) => setTelegramChatId(e.target.value)}
                        placeholder="e.g. -1001234567890 (Supergroup) or 123456789"
                        className="w-full min-w-0 h-9 font-mono-tabular text-xs"
                      />
                      <p className="text-[10px] text-muted-foreground leading-snug break-words">
                        Add your bot as Admin with <b>Manage Topics</b> + <b>Pin Messages</b> in a
                        Supergroup with Topics ON. Topics persist automatically across server
                        restarts.
                      </p>
                    </div>

                    <label className="flex items-start justify-between gap-2 rounded-lg bg-background/70 border border-border px-2.5 py-2 cursor-pointer min-w-0">
                      <span className="min-w-0">
                        <span className="block text-[11px] font-semibold text-foreground">
                          Auto-Create &amp; Sort Forum Topics
                        </span>
                        <span className="block text-[10px] text-muted-foreground leading-snug mt-0.5 break-words">
                          Creates missing &lt;TF&gt; Bullish / Bearish &amp; Price Alerts topics
                          automatically.
                        </span>
                      </span>
                      <Checkbox
                        checked={telegramAutoTopics}
                        onCheckedChange={(checked) => setTelegramAutoTopics(Boolean(checked))}
                        className="mt-0.5 shrink-0"
                      />
                    </label>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 min-w-0">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={verifyingTg || settingUpTopics}
                        onClick={() => void handleSaveTelegramAndTest()}
                        className="min-h-[36px] bg-primary/15 border border-[var(--chart-2)]/60 text-[var(--chart-1)] hover:bg-primary/25 font-semibold text-[11px]"
                      >
                        {verifyingTg ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        ) : (
                          <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>Save &amp; Verify</span>
                      </Button>

                      {onSetupTelegramTopics && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={settingUpTopics || verifyingTg}
                          onClick={() => void handleSetupTelegramTopicsClick()}
                          className="min-h-[36px] font-semibold text-[11px]"
                        >
                          {settingUpTopics ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <Zap className="w-3.5 h-3.5 text-[var(--chart-1)]" aria-hidden="true" />
                          )}
                          <span>Setup Topics</span>
                        </Button>
                      )}
                    </div>

                    {notificationSettings.telegramTopics &&
                      Object.keys(notificationSettings.telegramTopics).length > 0 && (
                        <div className="rounded-lg bg-background/70 border border-border p-2 space-y-1.5 min-w-0">
                          <div className="flex items-center justify-between gap-2 text-[10px] font-mono-tabular uppercase tracking-wider text-muted-foreground">
                            <span>
                              Synced Topics (
                              {Object.keys(notificationSettings.telegramTopics).length})
                            </span>
                            <Button
                              type="button"
                              size="xs"
                              variant="secondary"
                              onClick={() => {
                                const map: Record<string, number> = {};
                                for (const [k, info] of Object.entries(
                                  notificationSettings.telegramTopics ?? {}
                                )) {
                                  map[k] = info.threadId;
                                }
                                const json = JSON.stringify(map);
                                if (navigator.clipboard?.writeText) {
                                  void navigator.clipboard.writeText(json).then(() => {
                                    setTgStatus({
                                      tone: 'success',
                                      text: 'Copied topic map JSON backup.',
                                    });
                                  });
                                }
                              }}
                              className="h-5 px-1.5 text-[9.5px] font-semibold text-[var(--chart-1)] normal-case tracking-normal"
                            >
                              Copy JSON
                            </Button>
                          </div>
                          <div className="flex flex-wrap gap-1 min-w-0">
                            {Object.entries(notificationSettings.telegramTopics).map(
                              ([key, info]) => {
                                const isPrice = key === 'price';
                                const isBull = key.endsWith('_bullish') || key.endsWith('_bull');
                                const badgeTone = isPrice
                                  ? 'bg-primary/15 border-[var(--chart-2)]/40 text-[var(--chart-1)]'
                                  : isBull
                                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                                    : 'bg-destructive/15 border-destructive/40 text-destructive';
                                return (
                                  <span
                                    key={key}
                                    title={`Topic ID: ${info.threadId}`}
                                    className={`px-1.5 py-0.5 rounded border font-mono-tabular text-[10px] font-semibold ${badgeTone}`}
                                  >
                                    {info.topicName} (#{info.threadId})
                                  </span>
                                );
                              }
                            )}
                          </div>
                        </div>
                      )}
                  </div>

                  {/* Android & Web/PWA Push Card */}
                  <div className="rounded-xl bg-card/85 border border-border p-3 space-y-2.5 min-w-0">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground min-w-0">
                        <Smartphone
                          className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {isNativeAndroid()
                            ? 'Android Outside-App Alerts'
                            : 'Background Web Push'}
                        </span>
                      </span>
                      <Badge
                        variant="secondary"
                        className={`h-5 px-2 rounded font-mono-tabular text-[10px] font-semibold shrink-0 ${
                          isDevicePushReady
                            ? 'bg-emerald-500/15 text-emerald-400'
                            : 'bg-primary/15 text-[var(--chart-1)]'
                        }`}
                      >
                        {deviceNotifPerm !== 'granted'
                          ? 'Permission Needed'
                          : isNativeAndroid()
                            ? androidFcmReady && notificationSettings.fcmServerConfigured
                              ? 'FCM Push Ready'
                              : androidBgDiag?.lastPollHttpCode === 401 ||
                                  androidBgDiag?.lastPollHttpCode === 403
                                ? 'Re-Sync Needed'
                                : androidBgDiag?.foregroundServiceActive
                                  ? 'Silent 24/7 Sync'
                                  : androidBgDiag?.ignoringBatteryOptimizations === false
                                    ? 'Battery Optimized'
                                    : 'Background Sync'
                            : webPushCount > 0
                              ? `Push Active (${webPushCount})`
                              : 'Tap Enable Push'}
                      </Badge>
                    </div>

                    <p className="text-[10.5px] text-muted-foreground leading-snug break-words">
                      {isNativeAndroid() ? (
                        androidFcmReady && notificationSettings.fcmServerConfigured ? (
                          'Real-time Android FCM push & silent background sync are active for outside-app alerts.'
                        ) : (
                          <>
                            {androidBgDiag?.foregroundServiceActive
                              ? 'Silent background alert stream + 30s Doze-proof wakeup alarms are active.'
                              : 'Silent background alarm & job polling is active (30s–60s Doze-aware wakeup). Keep Sentinel Battery on Unrestricted for reliable alerts.'}
                            {androidBgDiag && androidBgDiag.lastPollAtMs > 0 && (
                              <span className="block mt-1 font-mono-tabular text-[10px] text-foreground/80">
                                Last background poll:{' '}
                                {new Date(androidBgDiag.lastPollAtMs).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}{' '}
                                ·{' '}
                                {androidBgDiag.lastPollError
                                  ? androidBgDiag.lastPollError
                                  : `OK (HTTP ${androidBgDiag.lastPollHttpCode || 200})`}
                              </span>
                            )}
                          </>
                        )
                      ) : isWebPushSupported() ? (
                        'Sends real-time OS notifications through your browser/PWA Service Worker even when closed.'
                      ) : (
                        'Open Sentinel over HTTPS (or install as Chrome/Safari Home Screen PWA) for background push.'
                      )}
                    </p>

                    {isNativeAndroid() && androidBgDiag && !androidBgDiag.ignoringBatteryOptimizations && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await requestIgnoreAndroidBatteryOptimizations();
                          window.setTimeout(() => {
                            void getAndroidBackgroundAlertDiagnostics().then((diag) => {
                              if (diag.supported) setAndroidBgDiag(diag);
                            });
                          }, 800);
                        }}
                        className="w-full min-h-[34px] bg-amber-500/15 border-amber-500/45 text-amber-400 hover:bg-amber-500/20 font-semibold text-[11px]"
                      >
                        <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Allow Unrestricted Battery (Fix Doze Delay)</span>
                      </Button>
                    )}

                    {isNativeAndroid() && androidBgDiag && !androidBgDiag.exactAlarmAllowed && (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          await requestAndroidExactAlarmPermission();
                          window.setTimeout(() => {
                            void getAndroidBackgroundAlertDiagnostics().then((diag) => {
                              if (diag.supported) setAndroidBgDiag(diag);
                            });
                          }, 800);
                        }}
                        className="w-full min-h-[34px] bg-primary/15 border border-[var(--chart-2)]/40 text-[var(--chart-1)] font-semibold text-[11px]"
                      >
                        <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Allow Exact Alarms (Reliable Sleep Wakeup)</span>
                      </Button>
                    )}

                    <div className="flex items-center gap-1.5 min-w-0">
                      {(deviceNotifPerm !== 'granted' || (!isNativeAndroid() && webPushCount === 0)) && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={requestingDevicePerm}
                          onClick={async () => {
                            setRequestingDevicePerm(true);
                            try {
                              const perm = await requestDeviceNotificationPermission();
                              setDeviceNotifPerm(perm.state);
                              if (!perm.granted) {
                                setTgStatus({
                                  tone: 'warn',
                                  text: isNativeAndroid()
                                    ? 'Notification permission denied. Enable notifications for Sentinel in Android App Info.'
                                    : 'Browser notifications blocked. Allow notifications for this site in your browser Site Settings.',
                                });
                                return;
                              }
                              if (isNativeAndroid()) {
                                const token = getAccessToken() ?? undefined;
                                await syncAndroidBackgroundAlertPoller(true, token);
                                const diag = await getAndroidBackgroundAlertDiagnostics();
                                if (diag.supported) setAndroidBgDiag(diag);
                                setTgStatus({
                                  tone: 'success',
                                  text: 'Android notification permission & background alert sync enabled.',
                                });
                              } else if (user) {
                                const sub = await registerWebPushSubscription({
                                  fetchPublicKey: fetchVapidPublicKey,
                                  saveSubscription: saveWebPushSubscription,
                                  requestPermission: true,
                                });
                                if (sub.subscribed) {
                                  setWebPushCount(sub.subscriptionCount ?? 1);
                                  setTgStatus({
                                    tone: 'success',
                                    text: 'Background Web Push enabled. Alerts will now arrive outside the app even when closed.',
                                  });
                                } else {
                                  setTgStatus({
                                    tone: 'warn',
                                    text:
                                      sub.reason ||
                                      'Permission granted, but browser push subscription could not be registered.',
                                  });
                                }
                              } else {
                                setTgStatus({
                                  tone: 'warn',
                                  text: 'Sign in first so the server can register this device for background push alerts.',
                                });
                              }
                            } finally {
                              setRequestingDevicePerm(false);
                            }
                          }}
                          className="flex-1 min-h-[34px] bg-emerald-500/15 border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/20 font-semibold text-[11px]"
                        >
                          <Bell className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {requestingDevicePerm
                              ? 'Enabling...'
                              : isNativeAndroid()
                                ? 'Enable Notifications'
                                : 'Enable Push'}
                          </span>
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={testingDevicePush}
                        onClick={async () => {
                          setTestingDevicePush(true);
                          try {
                            const perm = await requestDeviceNotificationPermission();
                            setDeviceNotifPerm(perm.state);
                            if (!perm.granted) {
                              setTgStatus({
                                tone: 'warn',
                                text: 'Enable device notification permission first to receive outside-app alert banners.',
                              });
                              return;
                            }

                            if (isNativeAndroid()) {
                              const token = getAccessToken() ?? undefined;
                              await syncAndroidBackgroundAlertPoller(true, token);
                              const diag = await getAndroidBackgroundAlertDiagnostics();
                              if (diag.supported) setAndroidBgDiag(diag);
                            }

                            if (!isNativeAndroid() && user && isWebPushSupported()) {
                              const sub = await registerWebPushSubscription({
                                fetchPublicKey: fetchVapidPublicKey,
                                saveSubscription: saveWebPushSubscription,
                                requestPermission: true,
                              });
                              if (sub.subscribed) {
                                setWebPushCount(sub.subscriptionCount ?? 1);
                                const pushRes = await sendTestDevicePush(symbol).catch(() => null);
                                if (pushRes && pushRes.webPushDelivered > 0) {
                                  setTgStatus({
                                    tone: 'success',
                                    text: `Server Web Push delivered to ${pushRes.webPushDelivered} device(s). Check your notification shade.`,
                                  });
                                  return;
                                }
                              }
                            }

                            if (
                              isNativeAndroid() &&
                              user &&
                              androidFcmReady &&
                              notificationSettings.fcmToken &&
                              notificationSettings.fcmServerConfigured
                            ) {
                              const pushRes = await sendTestDevicePush(symbol).catch(() => null);
                              if (pushRes?.fcmDelivered) {
                                setTgStatus({
                                  tone: 'success',
                                  text: 'FCM push test sent. Check your Android notification shade.',
                                });
                                return;
                              }
                            }

                            const fired = await dispatchDeviceAlertNotification({
                              id: `device_test_${Date.now()}`,
                              symbol,
                              title: `Sentinel Test · ${symbol}`,
                              body: 'Device alert notifications are active.',
                              allowForegroundWebNotification: true,
                              forceLocalAndroidNotification: true,
                            });
                            setTgStatus({
                              tone: fired ? 'success' : 'warn',
                              text: fired
                                ? 'Device test notification posted. Check your notification shade.'
                                : 'Could not post notification on this browser/device.',
                            });
                          } finally {
                            setTestingDevicePush(false);
                          }
                        }}
                        className="flex-1 min-h-[34px] bg-primary/15 border border-[var(--chart-2)]/50 text-[var(--chart-1)] hover:bg-primary/25 font-semibold text-[11px]"
                      >
                        <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                        <span>{testingDevicePush ? 'Sending...' : 'Test Device Alert'}</span>
                      </Button>
                    </div>

                    <div className="space-y-1 min-w-0 pt-1">
                      <label className="text-[10.5px] text-muted-foreground flex items-center gap-1">
                        <Smartphone className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>Android FCM Push Token (Optional)</span>
                      </label>
                      <Input
                        type="text"
                        value={fcmToken}
                        onChange={(e) => setFcmToken(e.target.value)}
                        placeholder="Paste FCM token"
                        className="w-full min-w-0 h-9 font-mono-tabular text-xs"
                      />
                    </div>

                    {tgStatus && (
                      <div
                        className={`rounded-lg px-2.5 py-2 text-[11px] flex items-start gap-1.5 border min-w-0 ${
                          tgStatus.tone === 'success'
                            ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                            : tgStatus.tone === 'warn'
                              ? 'bg-primary/10 border-[var(--chart-2)]/40 text-[var(--chart-1)]'
                              : 'bg-destructive/10 border-destructive/40 text-destructive'
                        }`}
                      >
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                        <span className="min-w-0 break-words">{tgStatus.text}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: SELECT PAIRS FROM SEPARATE ALERTS WATCHLIST ==================== */}
      <Dialog
        open={Boolean(pairsModalOpen && activeRule)}
        onOpenChange={(next) => {
          if (!next) setPairsModalOpen(false);
        }}
      >
        <DialogContent
          aria-label="Select alert pairs"
          className="w-full sm:max-w-md max-h-[84dvh] p-0 gap-0 flex flex-col overflow-hidden bg-popover border-border"
        >
          <DialogHeader className="px-4 py-3 border-b border-border shrink-0">
            <DialogTitle className="text-sm font-semibold text-foreground">
              Alert Pairs · {activeRule?.name}
            </DialogTitle>
          </DialogHeader>

          <div className="p-3 space-y-2 border-b border-border shrink-0">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                type="text"
                value={pairsModalFilter}
                onChange={(e) => setPairsModalFilter(e.target.value)}
                placeholder="Search separate alerts watchlist..."
                className="w-full h-9 pl-8 text-xs"
              />
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant={activeRule?.symbols.length === 0 ? 'default' : 'outline'}
                onClick={() => updateActiveRule({ symbols: [] })}
                className="flex-1 text-[11px] font-semibold"
              >
                All Watchlist ({alertsWatchlist.length})
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => updateActiveRule({ symbols: [symbol] })}
                className="flex-1 text-[11px] font-semibold"
              >
                Only {symbol}
              </Button>
            </div>
          </div>

          <ScrollArea className="flex-1 min-h-0">
            <div className="p-3 grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {alertsWatchlist
                .filter((s) => s.includes(pairsModalFilter.trim().toUpperCase()))
                .map((sym) => {
                  const selected = Boolean(activeRule?.symbols.includes(sym));
                  return (
                    <Button
                      key={sym}
                      type="button"
                      size="sm"
                      variant={selected ? 'secondary' : 'outline'}
                      onClick={() => {
                        if (!activeRule) return;
                        const next = selected
                          ? activeRule.symbols.filter((x) => x !== sym)
                          : [...activeRule.symbols, sym];
                        updateActiveRule({ symbols: next });
                      }}
                      className={`min-h-[34px] px-2 font-mono-tabular text-[11px] font-semibold truncate ${
                        selected
                          ? 'bg-primary/15 border-[var(--chart-2)] text-[var(--chart-1)]'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {sym.replace(/USDT$/, '')}
                    </Button>
                  );
                })}
            </div>
          </ScrollArea>

          <DialogFooter className="mx-0 mb-0 px-4 py-3 border-t border-border bg-muted/30 shrink-0">
            <Button
              type="button"
              size="sm"
              onClick={() => setPairsModalOpen(false)}
              className="text-xs font-semibold"
            >
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ==================== MODAL: WHAT DO THE EVENTS MEAN? ==================== */}
      <Dialog
        open={guideModalOpen}
        onOpenChange={(next) => {
          if (!next) setGuideModalOpen(false);
        }}
      >
        <DialogContent
          aria-label="SMC Sentinel event reference guide"
          className="w-full sm:max-w-lg max-h-[84dvh] p-0 gap-0 flex flex-col overflow-hidden bg-popover border-border"
        >
          <DialogHeader className="px-4 py-3 border-b border-border shrink-0 space-y-2">
            <DialogTitle className="text-sm font-semibold text-foreground">
              SMC Event Reference Guide
            </DialogTitle>
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                type="text"
                value={guideSearch}
                onChange={(e) => setGuideSearch(e.target.value)}
                placeholder="Search definitions (CISD, OTE, FVG, Sweep)..."
                className="w-full h-8 pl-8 text-xs"
              />
            </div>
          </DialogHeader>

          <ScrollArea className="flex-1 min-h-0">
            <div className="p-4 space-y-4">
              {sortedEventGroups
                .map((grp) => ({
                  ...grp,
                  events: grp.events.filter((ev) => {
                    const q = guideSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      ev.label.toLowerCase().includes(q) ||
                      ev.description.toLowerCase().includes(q)
                    );
                  }),
                }))
                .filter((grp) => grp.events.length > 0)
                .map((grp) => (
                  <div key={grp.id} className="space-y-1.5">
                    <div
                      className="text-xs font-semibold tracking-wider uppercase flex items-center justify-between"
                      style={{ color: grp.accent }}
                    >
                      <span>{grp.label}</span>
                      <span className="text-[10px] font-mono-tabular opacity-65">
                        {grp.events.length}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {grp.events.map((ev) => (
                        <div
                          key={ev.id}
                          className="rounded-lg bg-card border border-border px-2.5 py-2"
                        >
                          <div className="text-xs font-semibold text-foreground">{ev.label}</div>
                          <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                            {ev.description}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          </ScrollArea>
        </DialogContent>
      </Dialog>
    </div>
  );
});
