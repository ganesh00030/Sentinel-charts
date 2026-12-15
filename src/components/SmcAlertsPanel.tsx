import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  HelpCircle,
  ListChecks,
  Loader2,
  Play,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Smartphone,
  Trash2,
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
import { saveSmcEventConfig, testSmcEventRule } from '../lib/api';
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
import {
  fetchVapidPublicKey,
  getAccessToken,
  saveWebPushSubscription,
  sendTestDevicePush,
} from '../lib/api';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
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
}: SmcAlertsPanelProps) {
  const isHorizontal = layout === 'horizontal';
  const [subTab, setSubTab] = useState<PanelSubTab>('alerts');

  // ---------- 1. SMC Sentinel Events Rules State ----------
  const [smcRules, setSmcRules] = useState<SmcSentinelAlertRule[]>(() => loadSmcSentinelRules());
  const [selectedRuleId, setSelectedRuleId] = useState<string | null>(() => {
    const initial = loadSmcSentinelRules();
    return initial[0]?.id ?? null;
  });
  const [editorExpanded, setEditorExpanded] = useState(false);
  const [editingRuleName, setEditingRuleName] = useState(false);
  const [smcSavedNotice, setSmcSavedNotice] = useState<string | null>(null);
  const [testingRuleId, setTestingRuleId] = useState<string | null>(null);
  const [testToast, setTestToast] = useState<{ title: string; body: string } | null>(null);
  const [pairsModalOpen, setPairsModalOpen] = useState(false);
  const [pairsModalFilter, setPairsModalFilter] = useState('');
  const [guideModalOpen, setGuideModalOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // ---------- 2. Separate Alerts Watchlist State (Decoupled from Charts Watchlist) ----------
  const [alertsWatchlist, setAlertsWatchlist] = useState<string[]>(() => loadAlertsWatchlist());
  const [wlAddInput, setWlAddInput] = useState('');
  const [wlSearch, setWlSearch] = useState('');

  // ---------- 3. Live Price Alerts & Channels State ----------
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

  const [telegramOpen, setTelegramOpen] = useState(false);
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

  const activeRule = useMemo(
    () => smcRules.find((r) => r.id === selectedRuleId) ?? smcRules[0] ?? null,
    [smcRules, selectedRuleId]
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
    setEditorExpanded(true);
    setEditingRuleName(true);
  };

  const handleDeleteSmcRule = (id: string) => {
    const next = smcRules.filter((r) => r.id !== id);
    persistRules(next, 'Deleted SMC alert rule');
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
    if (!q) return alertsWatchlist;
    return alertsWatchlist.filter((s) => s.includes(q));
  }, [alertsWatchlist, wlSearch]);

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

  const activeSmcCount = smcRules.filter((r) => r.enabled).length;
  const pausedSmcCount = smcRules.length - activeSmcCount;

  return (
    <div className="flex-1 flex flex-col w-full max-w-full min-h-0 min-w-0 overflow-x-hidden bg-background text-foreground">
      {/* SMC Sentinel Segmented Top Nav (ALERTS | WATCHLIST | PRICE ALERTS) */}
      <div
        className={`${
          isHorizontal ? 'px-3.5 py-2 flex flex-wrap items-center justify-between gap-2' : 'px-3.5 pt-2.5 pb-2 space-y-2'
        } border-b border-border bg-card/90 shrink-0 w-full min-w-0`}
      >
        <div
          role="tablist"
          aria-label="SMC Sentinel alert sections"
          className={`grid grid-cols-3 gap-1 p-1 rounded-lg bg-muted/60 border border-border w-full min-w-0 ${
            isHorizontal ? 'max-w-[440px]' : ''
          }`}
        >
          {(
            [
              { id: 'alerts', label: 'ALERTS', count: activeSmcCount },
              { id: 'watchlist', label: 'WATCHLIST', count: alertsWatchlist.length },
              { id: 'price', label: 'PRICE ALERTS', count: alerts.length },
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
                  isHorizontal ? 'min-h-[30px]' : 'min-h-[36px]'
                } px-2 rounded-md font-sentinel text-[10.5px] font-bold tracking-wider uppercase transition-all inline-flex items-center justify-center gap-1 cursor-pointer min-w-0 ${
                  active
                    ? 'bg-primary text-primary-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground hover:bg-accent'
                }`}
              >
                <span className="truncate">{t.label}</span>
                <span
                  className={`text-[9.5px] font-mono-tabular px-1 rounded shrink-0 ${
                    active
                      ? 'bg-primary-foreground/20 text-primary-foreground'
                      : 'bg-background/80 text-muted-foreground'
                  }`}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>

        {isHorizontal && (
          <div className="flex items-center gap-2 text-[11px] font-mono-tabular text-muted-foreground">
            <span>
              Active <strong className="text-emerald-500">{activeSmcCount}</strong> · Paused{' '}
              <strong className="text-foreground">{pausedSmcCount}</strong>
            </span>
            {subTab === 'alerts' && (
              <Button
                type="button"
                size="xs"
                onClick={handleCreateSmcRule}
                className="min-h-[30px] px-2.5 font-sentinel text-[10.5px] font-bold tracking-wider uppercase shrink-0"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>New Alert</span>
              </Button>
            )}
          </div>
        )}

        {/* Muted Alert Toast Filters Strip (allows one-click unmuting of rules/event types muted from toasts) */}
        {mutedAlertFilters &&
          mutedAlertFilters.ruleIds.length + mutedAlertFilters.eventIds.length > 0 && (
            <div
              data-testid="muted-toast-filters-strip"
              className="w-full rounded-lg border border-primary/35 bg-card px-2.5 py-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <span className="font-mono-tabular font-semibold text-primary inline-flex items-center gap-1.5">
                  <BellOff className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>
                    Muted Toasts (
                    {mutedAlertFilters.ruleIds.length + mutedAlertFilters.eventIds.length})
                  </span>
                </span>
                {onClearMutedAlertFilters && (
                  <button
                    type="button"
                    onClick={onClearMutedAlertFilters}
                    className="text-[10px] font-semibold text-primary hover:underline cursor-pointer"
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
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-primary/15 border border-primary/40 text-[10.5px] text-foreground hover:bg-primary/25 cursor-pointer"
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
            className="w-full rounded-lg border border-emerald-500/40 border-l-[3px] border-l-emerald-500 bg-card text-foreground shadow-md px-2.5 py-2 text-[11px] flex items-start justify-between gap-2"
          >
            <div className="min-w-0">
              <div className="font-semibold text-emerald-500 flex items-center gap-1">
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
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>

      {/* ==================== TAB 1: SMC EVENTS ALERT MANAGER ==================== */}
      {subTab === 'alerts' && (
        <div
          className={
            isHorizontal
              ? 'flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[350px_1fr] lg:grid-cols-[390px_1fr] divide-y md:divide-y-0 md:divide-x divide-border overflow-hidden'
              : 'flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-2.5 space-y-3'
          }
        >
          {/* Left Pane (or Full Vertical Column): Saved Alerts + Backup */}
          <div className={isHorizontal ? 'overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-2.5 space-y-2.5 min-h-0' : 'space-y-3'}>
            {/* Saved Alerts Header + New Alert CTA */}
            {!isHorizontal && (
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-sentinel text-xs font-bold tracking-wider uppercase text-foreground">
                    Saved Alerts
                  </h2>
                  <p className="text-[10.5px] font-mono-tabular text-muted-foreground">
                    Active {activeSmcCount} · Paused {pausedSmcCount}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleCreateSmcRule}
                  className="min-h-[36px] px-3 font-sentinel text-[11px] font-bold tracking-wider uppercase shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>New Alert</span>
                </Button>
              </div>
            )}

            {/* Cleaner, Denser Mobile-Scannable SMC Alert Items */}
            <div
              data-testid="smc-alerts-grid"
              className={
                isHorizontal
                  ? 'grid grid-cols-1 gap-2'
                  : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2'
              }
            >
            {smcRules.map((rule) => {
              const isSelected = activeRule?.id === rule.id;
              const isTesting = testingRuleId === rule.id;
              const symbolScopeLabel =
                rule.symbols.length === 0
                  ? `ALL (${alertsWatchlist.length})`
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
                  className={`rounded-lg p-2.5 space-y-1.5 border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-accent/50 border-primary/70 ring-1 ring-primary/25'
                      : 'bg-card border-border hover:border-primary/45'
                  }`}
                >
                  {/* Top Row: Symbol/Scope + Triggered/Updated Time side-by-side + Compact Switch */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-sentinel text-[11px] font-bold tracking-wide text-primary shrink-0">
                        {symbolScopeLabel}
                      </span>
                      <span className="text-muted-foreground/60">·</span>
                      <span className="text-xs font-semibold text-foreground truncate">
                        {rule.name}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="inline-flex items-center gap-1 font-mono-tabular text-[10px] text-muted-foreground">
                        <Clock className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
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

                  {/* Compact Inline Timeframes, Events & Direction Row */}
                  <div className="flex items-center justify-between gap-2 flex-wrap text-[10px] font-mono-tabular">
                    <div className="flex flex-wrap items-center gap-1 min-w-0">
                      {rule.timeframes.map((tf) => (
                        <Badge
                          key={tf}
                          variant="secondary"
                          className="h-4 px-1.5 rounded text-[10px] font-mono-tabular font-semibold bg-primary/15 text-primary border border-primary/30"
                        >
                          {tf}
                        </Badge>
                      ))}
                      {rule.events.slice(0, 3).map((evId) => (
                        <Badge
                          key={evId}
                          variant="outline"
                          className="h-4 px-1.5 rounded text-[10px] font-mono-tabular text-foreground/90 bg-background/60"
                        >
                          {ALL_SMC_EVENTS_MAP[evId]?.shortLabel ?? evId}
                        </Badge>
                      ))}
                      {rule.events.length > 3 && (
                        <span className="text-muted-foreground">+{rule.events.length - 3}</span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {rule.directions.includes('bullish') && (
                        <span className="text-emerald-500 font-semibold">BULL</span>
                      )}
                      {rule.directions.includes('bearish') && (
                        <span className="text-destructive font-semibold">BEAR</span>
                      )}
                    </div>
                  </div>

                  {/* Dense Touch-Friendly Action Footer */}
                  <div className="pt-1.5 border-t border-border grid grid-cols-2 gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      data-testid={`test-smc-rule-${rule.id}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleTestSmcRule(rule);
                      }}
                      className="min-h-[32px] h-8 px-2 bg-emerald-500/15 border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 font-semibold text-[11px]"
                    >
                      {isTesting ? (
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                      )}
                      <span>Test</span>
                    </Button>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedRuleId(rule.id);
                        setEditorExpanded((prev) => (isSelected ? !prev : true));
                      }}
                      className="min-h-[32px] h-8 px-2 font-semibold text-[11px]"
                    >
                      <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                      <span>{isSelected && editorExpanded ? 'Close' : 'Configure'}</span>
                    </Button>
                  </div>
                </div>
              );
            })}
            </div>

            {isHorizontal && (
              <div className="rounded-xl bg-card border border-border p-2.5 space-y-2">
                <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-muted-foreground">
                  Data · Backup
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleExportBackup}
                    className="min-h-[34px] text-xs font-semibold"
                  >
                    <Download className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                    <span>Export</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => importInputRef.current?.click()}
                    className="min-h-[34px] text-xs font-semibold"
                  >
                    <Upload className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                    <span>Import</span>
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* ==================== SMC ALERT MANAGER RULE EDITOR ==================== */}
          <div className={isHorizontal ? 'overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-2.5 min-h-0' : ''}>
          {activeRule && (isHorizontal || editorExpanded) && (
            <section
              aria-label="SMC Alert Manager Rule Editor"
              className="rounded-xl bg-card border border-border p-3 space-y-3"
            >
              {/* Editor Header */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-widest text-primary mb-0.5">
                    ◈ ALERT MANAGER
                  </div>
                  {editingRuleName ? (
                    <Input
                      type="text"
                      autoFocus
                      value={activeRule.name}
                      onChange={(e) => updateActiveRule({ name: e.target.value })}
                      onBlur={() => setEditingRuleName(false)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === 'Escape') setEditingRuleName(false);
                      }}
                      className="h-8 text-sm font-bold"
                    />
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <h3 className="text-sm font-bold text-foreground truncate">
                        {activeRule.name}
                      </h3>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-xs"
                        onClick={() => setEditingRuleName(true)}
                        aria-label="Rename alert rule"
                      >
                        <Edit3 className="w-3 h-3" aria-hidden="true" />
                      </Button>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    type="button"
                    variant="destructive"
                    size="xs"
                    onClick={() => handleDeleteSmcRule(activeRule.id)}
                    className="min-h-[32px] px-2.5 text-[10.5px] font-bold uppercase"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                    <span>Delete</span>
                  </Button>
                </div>
              </div>

              {/* Plain-English Rule Description */}
              <p className="text-[11px] leading-relaxed text-muted-foreground bg-background/70 border border-border rounded-lg px-2.5 py-2">
                {describeSmcRule(activeRule, alertsWatchlist.length)}
              </p>

              {/* Timeframes Selector */}
              {(() => {
                const hasMtfHtfEvent = activeRule.events.some((ev) => MTF_HTF_STRAT_EVENT_IDS.has(ev));
                const unmappedMtfTfs = hasMtfHtfEvent
                  ? activeRule.timeframes.filter((tf) => !MTF_LTF_TO_HTF_MAP[tf])
                  : [];
                return (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-muted-foreground">
                        {hasMtfHtfEvent ? 'LTF Trigger Timeframes (CHoCH / CISD)' : 'Timeframes'}
                      </span>
                      {hasMtfHtfEvent && (
                        <span className="text-[9.5px] font-mono-tabular text-violet-300/90">
                          Select LTF → auto-checks HTF
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {SMC_SENTINEL_TIMEFRAMES.map((tf) => {
                        const selected = activeRule.timeframes.includes(tf);
                        const pairedHtf = hasMtfHtfEvent ? MTF_LTF_TO_HTF_MAP[tf] : undefined;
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
                            className={`min-h-[30px] min-w-[36px] px-2 font-mono-tabular text-[11px] font-bold ${
                              hasMtfHtfEvent && !pairedHtf && !selected ? 'opacity-45' : ''
                            }`}
                          >
                            <span>{tf}</span>
                            {pairedHtf && (
                              <span
                                className={`ml-1 text-[9px] font-medium ${
                                  selected ? 'opacity-85' : 'text-violet-300/80'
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
                      <p className="text-[10px] leading-snug text-amber-300/90">
                        {unmappedMtfTfs.join(', ')} has no paired HTF. Select LTF timeframes (15m→4H, 1H→1D, 4H→1W, 1D→M) to trigger on LTF CHoCH/CISD.
                      </p>
                    )}
                  </div>
                );
              })()}

              {/* 8 SMC Sentinel Event Groups (Accordion) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-foreground">Events</span>
                  <Badge variant="outline" className="text-[9.5px] font-mono-tabular uppercase tracking-wider">
                    Selected ({activeRule.events.length})
                  </Badge>
                </div>

                <Accordion
                  multiple
                  defaultValue={SMC_EVENT_GROUPS.map((g) => g.id)}
                  className={
                    isHorizontal
                      ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2 items-start'
                      : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2 items-start'
                  }
                >
                  {[...SMC_EVENT_GROUPS]
                    .sort((a, b) => b.events.length - a.events.length)
                    .map((group) => (
                      <AccordionItem
                        key={group.id}
                        value={group.id}
                        className="rounded-lg bg-card border border-border px-2 py-0.5 not-last:border-b"
                      >
                        <AccordionTrigger
                          className="py-1.5 text-[10px] font-sentinel font-bold tracking-wider uppercase hover:no-underline"
                          style={{ color: group.accent }}
                        >
                          <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                            <span>{group.glyph}</span>
                            <span className="truncate">{group.label}</span>
                            <span className="text-[9px] font-mono-tabular opacity-65 shrink-0">
                              ({group.events.length})
                            </span>
                          </span>
                        </AccordionTrigger>
                        <AccordionContent className="pb-1.5">
                          <div className="grid grid-cols-1 gap-1">
                            {group.events.map((ev) => {
                              const selected = activeRule.events.includes(ev.id);
                              return (
                                <Button
                                  key={ev.id}
                                  type="button"
                                  variant={selected ? 'secondary' : 'outline'}
                                  size="xs"
                                  onClick={() => toggleRuleEvent(ev.id)}
                                  className={`min-h-[30px] w-full justify-between px-2 py-1 text-left text-[10.5px] font-medium ${
                                    selected
                                      ? 'bg-primary/15 border-primary text-foreground'
                                      : 'text-muted-foreground hover:text-foreground'
                                  }`}
                                >
                                  <span className="truncate">{ev.label}</span>
                                  {selected && (
                                    <Check className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                                  )}
                                </Button>
                              );
                            })}
                          </div>
                        </AccordionContent>
                      </AccordionItem>
                    ))}
                </Accordion>
              </div>

              {/* Save Alerts & Test Buttons */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleTestSmcRule(activeRule)}
                  className="min-h-[40px] bg-emerald-500/15 border-emerald-500/50 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 font-sentinel text-xs font-bold tracking-wider uppercase"
                >
                  <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                  <span>Test Rule</span>
                </Button>
                <Button
                  type="button"
                  onClick={async () => {
                    setSmcRules(smcRules);
                    saveSmcSentinelRules(smcRules);
                    saveAlertsWatchlist(alertsWatchlist);
                    if (!user) {
                      setSmcSavedNotice(
                        'Saved locally · Render TELEGRAM_CHAT_ID runs defaults 24/7; sign in to sync edits'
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
                  }}
                  className="min-h-[40px] font-sentinel text-xs font-bold tracking-wider uppercase"
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save Alerts</span>
                </Button>
              </div>

              {smcSavedNotice && (
                <div className="rounded-md border border-emerald-500/45 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-medium text-emerald-500 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{smcSavedNotice}</span>
                </div>
              )}

              {/* Combine / Direction / Trend Filter / Pairs / Guide */}
              <div className="space-y-2.5 pt-2 border-t border-border">
                {/* Combine */}
                <div className="space-y-1">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-muted-foreground">
                    Combine
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'all', label: 'All groups together' },
                        { id: 'any', label: 'Any one' },
                      ] as Array<{ id: SmcCombineMode; label: string }>
                    ).map((opt) => (
                      <Button
                        key={opt.id}
                        type="button"
                        size="sm"
                        variant={activeRule.combine === opt.id ? 'default' : 'outline'}
                        onClick={() => updateActiveRule({ combine: opt.id })}
                        className="min-h-[34px] text-[11px] font-semibold"
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </div>
                </div>

                {/* Direction */}
                <div className="space-y-1">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-muted-foreground">
                    Direction
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => toggleRuleDirection('bullish')}
                      className={`min-h-[34px] text-[11px] font-semibold ${
                        activeRule.directions.includes('bullish')
                          ? 'bg-emerald-500/15 border-emerald-500/60 text-emerald-500 hover:bg-emerald-500/20 hover:text-emerald-500'
                          : 'text-muted-foreground'
                      }`}
                    >
                      ● Bullish
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => toggleRuleDirection('bearish')}
                      className={`min-h-[34px] text-[11px] font-semibold ${
                        activeRule.directions.includes('bearish')
                          ? 'bg-destructive/15 border-destructive/60 text-destructive hover:bg-destructive/20 hover:text-destructive'
                          : 'text-muted-foreground'
                      }`}
                    >
                      ● Bearish
                    </Button>
                  </div>
                </div>

                {/* Trend Filter */}
                <div className="space-y-1">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-muted-foreground">
                    Trend Filter
                  </div>
                  <div className="grid grid-cols-3 gap-1">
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
                        size="xs"
                        variant={activeRule.trendFilter === opt.id ? 'default' : 'outline'}
                        onClick={() => updateActiveRule({ trendFilter: opt.id })}
                        className="min-h-[32px] px-1.5 text-[10.5px] font-semibold"
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </div>
                </div>

                {/* Delivery Channels (default: In-App + Telegram + Push to Android) */}
                <div className="space-y-1">
                  <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-muted-foreground">
                    Notifications
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'in_app', label: 'In-App' },
                        { id: 'telegram', label: 'Telegram' },
                        { id: 'fcm', label: 'Push' },
                      ] as const
                    ).map((ch) => {
                      const curChannels =
                        Array.isArray(activeRule.channels) && activeRule.channels.length > 0
                          ? activeRule.channels
                          : ['in_app', 'telegram', 'fcm'];
                      const selected = curChannels.includes(ch.id);
                      return (
                        <Button
                          key={ch.id}
                          type="button"
                          size="xs"
                          variant={selected ? 'secondary' : 'outline'}
                          onClick={() => {
                            const next = curChannels.includes(ch.id)
                              ? curChannels.filter((c) => c !== ch.id)
                              : [...curChannels, ch.id];
                            updateActiveRule({
                              channels: (next.length > 0 ? next : ['in_app']) as Array<
                                'in_app' | 'telegram' | 'fcm'
                              >,
                            });
                          }}
                          className={`min-h-[32px] px-1.5 text-[10.5px] font-semibold ${
                            selected
                              ? 'bg-primary/15 border-primary/60 text-primary hover:bg-primary/20'
                              : 'text-muted-foreground'
                          }`}
                        >
                          {ch.label}
                        </Button>
                      );
                    })}
                  </div>
                </div>

                {/* Pairs Picker Button (Scoped to Separate Alerts Watchlist) */}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPairsModalOpen(true)}
                  className="w-full min-h-[38px] px-3 justify-between text-xs"
                >
                  <span className="font-medium">
                    {activeRule.symbols.length === 0
                      ? `All alert watchlist pairs (${alertsWatchlist.length})`
                      : `${activeRule.symbols.length} selected alert pairs`}
                  </span>
                  <ChevronRight className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
                </Button>

                {/* What do the events mean? */}
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setGuideModalOpen(true)}
                  className="w-full min-h-[38px] px-3 justify-between text-xs text-muted-foreground hover:text-foreground"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <HelpCircle className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                    <span>What do the events mean?</span>
                  </span>
                  <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </Button>
              </div>
            </section>
          )}
          </div>

          {/* Data Backup (Export / Import JSON) — vertical layout only */}
          {!isHorizontal && (
          <div className="rounded-xl bg-card border border-border p-3 space-y-2">
            <div className="text-[10px] font-mono-tabular uppercase tracking-wider text-muted-foreground">
              Data · Backup
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleExportBackup}
                className="min-h-[36px] text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                <span>Export</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => importInputRef.current?.click()}
                className="min-h-[36px] text-xs font-semibold"
              >
                <Upload className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                <span>Import</span>
              </Button>
            </div>
            <p className="text-[10.5px] text-muted-foreground">
              Export or import a JSON backup of your SMC alerts and separate alerts watchlist.
            </p>
          </div>
          )}
          <input
            ref={importInputRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => handleImportBackup(e.target.files?.[0])}
          />
        </div>
      )}

      {/* ==================== TAB 2: SEPARATE ALERTS WATCHLIST ==================== */}
      {subTab === 'watchlist' && (
        <div
          className={
            isHorizontal
              ? 'flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[320px_1fr] divide-y md:divide-y-0 md:divide-x divide-border overflow-hidden'
              : 'flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-2.5 space-y-2.5'
          }
        >
          <div className={isHorizontal ? 'overflow-y-auto overscroll-contain px-3.5 py-2.5 space-y-2.5 min-h-0' : 'space-y-2.5'}>
          <div className="rounded-lg bg-card border border-primary/30 px-2.5 py-2 flex items-start gap-2">
            <ListChecks className="w-4 h-4 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <div className="text-[11px] leading-snug">
              <div className="font-semibold text-foreground">
                Separate Alerts Watchlist ({alertsWatchlist.length} pairs)
              </div>
              <p className="text-[10.5px] text-muted-foreground">
                Independent from your Charts Watchlist. Used strictly for SMC event alerts.
              </p>
            </div>
          </div>

          {/* Add Pair Form */}
          <div className="space-y-1.5">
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
                placeholder="Add pair(s) e.g. BTC, PEPEUSDT..."
                aria-label="Add symbol to separate alerts watchlist"
                className="flex-1 min-w-0 h-9 text-xs"
              />
              <Button
                type="button"
                size="sm"
                onClick={() => handleAddWatchlistSymbols(wlAddInput)}
                className="h-9 px-3 font-sentinel text-xs font-bold uppercase shrink-0"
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
                    className="h-6 px-2 text-[10.5px] font-mono-tabular text-primary"
                  >
                    + {inst.symbol}
                  </Button>
                ))}
              </div>
            )}

            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                type="text"
                value={wlSearch}
                onChange={(e) => setWlSearch(e.target.value)}
                placeholder="Filter alerts watchlist..."
                aria-label="Filter alerts watchlist"
                className="w-full h-9 pl-8 text-xs"
              />
            </div>
          </div>
          </div>

          {/* Responsive Grid of Separate Alerts Watchlist Pairs */}
          <div className={isHorizontal ? 'overflow-y-auto overscroll-contain px-3.5 py-2.5 min-h-0' : ''}>
          <div
            className={
              isHorizontal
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
                  className="min-h-[44px] px-2.5 py-2 rounded-lg bg-card border border-border hover:border-primary/45 flex items-center justify-between gap-2 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onSelectSymbol?.(pair)}
                    className="flex-1 min-w-0 text-left flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="font-mono-tabular text-xs font-bold text-foreground truncate">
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
                              chg >= 0 ? 'text-emerald-500' : 'text-destructive'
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
          <div className={isHorizontal ? 'overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-2.5 space-y-2.5 min-h-0 min-w-0' : 'space-y-3 min-w-0 w-full'}>
          {/* Quick Price / SMC Alert Creator */}
          <form onSubmit={handleSubmitPriceAlert} className="rounded-xl bg-card border border-border p-3 space-y-2.5 min-w-0 w-full overflow-hidden">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <Zap className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                <span className="font-sentinel text-xs font-bold uppercase tracking-wider text-foreground truncate">
                  New Alert · {symbol}
                </span>
              </div>
              {currentPrice !== undefined && (
                <span className="font-mono-tabular text-[11px] text-emerald-500 shrink-0">
                  {formatPrice(currentPrice, priceScale)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2 min-w-0">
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

            {/* Trigger Frequency (One time vs Every time) */}
            <div className="space-y-1 min-w-0 w-full">
              <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                <span>Trigger</span>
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
                          ? 'bg-primary/15 border-primary/60 text-primary hover:bg-primary/20'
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
                        ? 'bg-primary/15 border-primary/60 text-primary hover:bg-primary/20'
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
                        ? 'bg-primary/15 border-primary/60 text-primary hover:bg-primary/20'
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
              className="w-full min-h-[40px] font-sentinel text-xs font-bold tracking-wider uppercase"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{submitting ? 'Creating...' : 'Create Alert'}</span>
            </Button>
          </form>
          </div>

          <div className={isHorizontal ? 'overflow-y-auto overflow-x-hidden overscroll-contain px-3.5 py-2.5 space-y-3 min-h-0 min-w-0' : 'space-y-3 min-w-0 w-full'}>
          {/* Filter Row */}
          <div className="flex items-center justify-between gap-2 min-w-0 w-full">
            <span className="font-sentinel text-xs font-bold uppercase tracking-wider text-muted-foreground truncate min-w-0">
              Active Price Alerts ({visiblePriceAlerts.length})
            </span>
            <Button
              type="button"
              size="xs"
              variant={filterCurrentOnly ? 'secondary' : 'outline'}
              onClick={() => setFilterCurrentOnly((v) => !v)}
              className={`min-h-[30px] px-2.5 text-[10.5px] font-mono-tabular shrink-0 ${
                filterCurrentOnly
                  ? 'bg-primary/15 border-primary/55 text-primary'
                  : 'text-muted-foreground'
              }`}
            >
              {filterCurrentOnly ? `${symbol} only` : 'All symbols'}
            </Button>
          </div>

          {/* Compact Recent Triggered Feed (Symbol & Triggered Time side-by-side) */}
          {alertLogs.length > 0 && (
            <div className="w-full min-w-0 rounded-lg bg-card border border-border divide-y divide-border overflow-hidden">
              <div className="px-2.5 py-1.5 bg-muted/40 flex items-center justify-between gap-2 text-[10px] font-mono-tabular uppercase tracking-wider text-muted-foreground min-w-0">
                <span className="truncate">Recent Triggers</span>
                <span className="text-emerald-500 shrink-0">{alertLogs.length}</span>
              </div>
              {alertLogs.slice(0, 6).map((log) => (
                <div
                  key={log.id}
                  onClick={() => onSelectSymbol?.(log.symbol)}
                  className="px-2.5 py-1.5 hover:bg-accent/50 transition-colors cursor-pointer min-w-0"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="font-mono-tabular text-[11px] font-bold text-foreground truncate min-w-0">
                      {log.symbol}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono-tabular text-[10px] text-primary shrink-0">
                      <Clock className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                      <span>{formatTriggeredTime(log.triggeredAt)}</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10.5px] text-muted-foreground mt-0.5 min-w-0">
                    <span className="flex-1 min-w-0 truncate">{log.message}</span>
                    <span className="font-mono-tabular text-primary shrink-0">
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

          {/* Cleaner, Denser Mobile-Scannable Price Alert Items */}
          {visiblePriceAlerts.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-card/50 px-3 py-5 text-center text-xs text-muted-foreground">
              No active price alerts yet. Create one above or click the chart with the Alert tool.
            </div>
          ) : (
            <div
              data-testid="price-alerts-grid"
              className={
                isHorizontal
                  ? 'grid grid-cols-1 xl:grid-cols-2 gap-1.5 min-w-0 w-full'
                  : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5 min-w-0 w-full'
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
                    className={`min-w-0 overflow-hidden rounded-lg px-2.5 py-2 space-y-1.5 border transition-colors ${
                      alert.active
                        ? 'bg-card border-border'
                        : 'bg-card/50 border-border/60 opacity-65'
                    }`}
                  >
                    {/* Row 1: Symbol + Timeframe + Frequency on left, Triggered Time side-by-side on right */}
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectSymbol?.(alert.symbol)}
                        className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer group"
                      >
                        <span className="font-mono-tabular text-xs font-bold text-foreground group-hover:text-primary truncate">
                          {alert.symbol}
                        </span>
                        <Badge
                          variant="secondary"
                          className="h-4 px-1.5 rounded bg-primary/15 text-primary font-mono-tabular text-[9.5px] font-semibold shrink-0"
                        >
                          {INTERVAL_LABELS[alert.timeframe as BybitInterval] ?? alert.timeframe}
                        </Badge>
                        <Badge
                          variant="outline"
                          className={`h-4 px-1.5 rounded font-mono-tabular text-[9px] font-semibold shrink-0 border-transparent ${
                            isDisarmedOnce
                              ? 'bg-muted text-muted-foreground'
                              : isOnce
                                ? 'bg-primary/15 text-primary'
                                : 'bg-emerald-500/15 text-emerald-500'
                          }`}
                        >
                          {isDisarmedOnce ? 'Disarmed' : isOnce ? 'One time' : 'Every time'}
                        </Badge>
                      </button>

                      <span
                        className={`inline-flex items-center gap-1 font-mono-tabular text-[10px] shrink-0 ${
                          hasTriggered ? 'text-emerald-500' : 'text-muted-foreground'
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

                    {/* Row 2: Condition & Target Level + Compact Inline Controls */}
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <p className="text-[11px] text-muted-foreground leading-tight truncate min-w-0">
                        <span>{cMeta.label}</span>
                        {cMeta.needsThreshold && (
                          <strong className="ml-1.5 font-mono-tabular text-primary">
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
                                          evaluateTrendlinePriceAt(alert.trendline, Date.now()) ??
                                            alert.thresholdValue,
                                          priceScale
                                        )}`
                                      : typeof alert.thresholdUpper === 'number' &&
                                          Number.isFinite(alert.thresholdUpper) &&
                                          alert.thresholdUpper > 0
                                        ? ` @ ${formatPrice(
                                            Math.min(alert.thresholdValue, alert.thresholdUpper),
                                            priceScale
                                          )}–${formatPrice(
                                            Math.max(alert.thresholdValue, alert.thresholdUpper),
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
                          className="h-7 px-2 bg-emerald-500/15 border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 font-semibold text-[10.5px]"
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
                              ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-500 hover:bg-emerald-500/20 hover:text-emerald-500'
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
                      <div className="rounded bg-background/80 border border-border px-2 py-1 text-[10.5px] text-foreground/90 break-words">
                        Note: {alert.note}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Telegram Bot & Android Push Settings */}
          <div className="rounded-xl bg-card border border-border p-3 space-y-2.5 min-w-0 w-full overflow-hidden">
            <button
              type="button"
              onClick={() => setTelegramOpen((v) => !v)}
              className="w-full min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 font-sentinel text-xs font-bold uppercase tracking-wider text-foreground min-w-0">
                <Send className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                <span className="truncate">Telegram &amp; Push Channels</span>
              </span>
              <span className="text-[10.5px] text-primary shrink-0">
                {telegramOpen ? 'Hide' : 'Configure'}
              </span>
            </button>

            {telegramOpen && (
              <div className="space-y-2 pt-1 min-w-0">
                {!user && (
                  <div className="rounded-lg bg-background border border-primary/35 p-2 flex items-center justify-between gap-2 text-[11px] min-w-0">
                    <span className="text-primary min-w-0">Sign in to sync channels across devices</span>
                    <Button
                      type="button"
                      size="xs"
                      onClick={onOpenAuth}
                      className="text-[10px] font-bold shrink-0"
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
                    Add your bot as Admin with <b>Manage Topics</b> + <b>Pin Messages</b> (or <b>Change Group Info</b>) in a Supergroup with Topics ON. Topics are created once and remembered automatically across Render restarts — no <code className="font-mono-tabular">TELEGRAM_TOPICS</code> env var needed.
                  </p>
                </div>

                {/* Auto-Create & Sort Telegram Forum Topics Toggle */}
                <label className="flex items-start justify-between gap-2 rounded-lg bg-background border border-border px-2.5 py-2 cursor-pointer min-w-0">
                  <span className="min-w-0">
                    <span className="block text-[11px] font-semibold text-foreground">
                      Auto-Create &amp; Sort Forum Topics
                    </span>
                    <span className="block text-[10px] text-muted-foreground leading-snug mt-0.5 break-words">
                      Creates missing &lt;TF&gt; Bullish / Bearish &amp; Price Alerts topics once and saves their IDs inside your Telegram supergroup.
                    </span>
                  </span>
                  <Checkbox
                    checked={telegramAutoTopics}
                    onCheckedChange={(checked) => setTelegramAutoTopics(Boolean(checked))}
                    className="mt-0.5 shrink-0"
                  />
                </label>

                {/* Android & Web/PWA Outside-App Notifications Status & Test */}
                <div className="rounded-lg bg-background border border-border p-2.5 space-y-2 min-w-0">
                  <div className="flex items-center justify-between gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-foreground min-w-0">
                      <Smartphone className="w-3.5 h-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
                      <span className="truncate">
                        {isNativeAndroid() ? 'Android Outside-App Alerts' : 'Background Web Push'}
                      </span>
                    </span>
                    <Badge
                      variant="secondary"
                      className={`h-4 px-1.5 rounded font-mono-tabular text-[9.5px] font-bold uppercase shrink-0 ${
                        deviceNotifPerm === 'granted' &&
                        (isNativeAndroid()
                          ? androidBgDiag?.lastPollHttpCode === 401 ||
                            androidBgDiag?.lastPollHttpCode === 403
                            ? false
                            : Boolean(androidBgDiag?.foregroundServiceActive) ||
                              androidBgDiag?.ignoringBatteryOptimizations !== false
                          : webPushCount > 0)
                          ? 'bg-emerald-500/15 text-emerald-500'
                          : 'bg-primary/15 text-primary'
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
                  <p className="text-[10px] text-muted-foreground leading-snug break-words">
                    {isNativeAndroid() ? (
                      androidFcmReady && notificationSettings.fcmServerConfigured ? (
                        'Real-time Android FCM push & silent background sync are active for outside-app alerts.'
                      ) : (
                        <>
                          {androidBgDiag?.foregroundServiceActive
                            ? 'Silent background alert stream + 30s Doze-proof wakeup alarms are active (no ongoing notification card).'
                            : 'Silent background alarm & job polling is active (30s–60s Doze-aware wakeup). Keep Sentinel Battery on Unrestricted in Android App Info for reliable alerts.'}
                          {androidBgDiag && androidBgDiag.lastPollAtMs > 0 && (
                            <span className="block mt-1 font-mono-tabular text-[9.5px] text-foreground/80">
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
                      'Sends real-time OS notifications through your browser/PWA Service Worker even when the tab or app is closed.'
                    ) : (
                      'Open Sentinel over HTTPS (or install as Chrome/Safari Home Screen PWA) to receive outside-app push alerts.'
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
                      className="w-full min-h-[32px] bg-amber-500/15 border-amber-500/45 text-amber-400 hover:bg-amber-500/20 font-semibold text-[11px]"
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
                      className="w-full min-h-[32px] bg-primary/15 border border-primary/40 text-primary font-semibold text-[11px]"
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
                                  text: sub.reason || 'Permission granted, but browser push subscription could not be registered.',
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
                        className="flex-1 min-h-[34px] bg-emerald-500/15 border-emerald-500/50 text-emerald-500 hover:bg-emerald-500/20 font-semibold text-[11px]"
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

                          const fired = await dispatchDeviceAlertNotification({
                            id: `device_test_${Date.now()}`,
                            symbol,
                            title: `Sentinel Test · ${symbol}`,
                            body: 'Device alert notifications are active.',
                            allowForegroundWebNotification: true,
                          });
                          if (isNativeAndroid() && user && notificationSettings.fcmToken && notificationSettings.fcmServerConfigured) {
                            await sendTestDevicePush(symbol).catch(() => null);
                          }
                          setTgStatus({
                            tone: fired ? 'success' : 'warn',
                            text: fired
                              ? 'Device test notification posted. Check your Android/system notification shade.'
                              : 'Could not post notification on this browser/device.',
                          });
                        } finally {
                          setTestingDevicePush(false);
                        }
                      }}
                      className="flex-1 min-h-[34px] bg-primary/15 border border-primary/45 text-primary hover:bg-primary/25 font-semibold text-[11px]"
                    >
                      <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                      <span>{testingDevicePush ? 'Sending...' : 'Test Device Alert'}</span>
                    </Button>
                  </div>
                </div>

                <div className="space-y-1 min-w-0">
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

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 min-w-0">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={verifyingTg || settingUpTopics}
                    onClick={() => void handleSaveTelegramAndTest()}
                    className="min-h-[36px] bg-primary/15 border border-primary/50 text-primary hover:bg-primary/25 font-semibold text-[11px]"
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
                        <Zap className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                      )}
                      <span>Setup Topics</span>
                    </Button>
                  )}
                </div>

                {/* Live Synced Telegram Forum Topics */}
                {notificationSettings.telegramTopics &&
                  Object.keys(notificationSettings.telegramTopics).length > 0 && (
                    <div className="rounded-lg bg-background border border-border p-2 space-y-1.5 min-w-0">
                      <div className="flex items-center justify-between gap-2 text-[10px] font-mono-tabular uppercase tracking-wider text-muted-foreground">
                        <span>
                          Synced Forum Topics ({Object.keys(notificationSettings.telegramTopics).length})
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
                                  text: 'Copied topic map JSON (optional backup — topics are already persisted automatically inside your Telegram supergroup).',
                                });
                              });
                            }
                          }}
                          className="h-5 px-1.5 text-[9.5px] font-semibold text-primary normal-case tracking-normal"
                          title="Copy optional JSON backup of topic IDs"
                        >
                          Copy JSON Backup
                        </Button>
                      </div>
                      <div className="flex flex-wrap gap-1 min-w-0">
                        {Object.entries(notificationSettings.telegramTopics).map(([key, info]) => {
                          const isPrice = key === 'price';
                          const isBull = key.endsWith('_bullish') || key.endsWith('_bull');
                          const badgeTone = isPrice
                            ? 'bg-primary/15 border-primary/40 text-primary'
                            : isBull
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-500'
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
                        })}
                      </div>
                    </div>
                  )}

                {tgStatus && (
                  <div
                    className={`rounded-lg px-2.5 py-2 text-[11px] flex items-start gap-1.5 border min-w-0 ${
                      tgStatus.tone === 'success'
                        ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-500'
                        : tgStatus.tone === 'warn'
                          ? 'bg-primary/10 border-primary/40 text-primary'
                          : 'bg-destructive/10 border-destructive/40 text-destructive'
                    }`}
                  >
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="min-w-0 break-words">{tgStatus.text}</span>
                  </div>
                )}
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
            <DialogTitle className="font-sentinel text-sm font-bold uppercase tracking-wider text-foreground">
              Alert Pairs · {activeRule?.name}
            </DialogTitle>
          </DialogHeader>

          <div className="p-3 space-y-2 border-b border-border shrink-0">
            <Input
              type="text"
              value={pairsModalFilter}
              onChange={(e) => setPairsModalFilter(e.target.value)}
              placeholder="Search separate alerts watchlist..."
              className="w-full h-9 text-xs"
            />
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
                          ? 'bg-primary/15 border-primary text-primary'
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
              className="font-sentinel text-xs font-bold uppercase"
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
          <DialogHeader className="px-4 py-3 border-b border-border shrink-0">
            <DialogTitle className="font-sentinel text-sm font-bold uppercase tracking-wider text-primary">
              SMC Sentinel Event Guide
            </DialogTitle>
          </DialogHeader>

          <ScrollArea className="flex-1 min-h-0">
            <div className="p-4 space-y-4">
              {[...SMC_EVENT_GROUPS]
                .sort((a, b) => b.events.length - a.events.length)
                .map((grp) => (
                  <div key={grp.id} className="space-y-1.5">
                    <div
                      className="text-xs font-sentinel font-bold tracking-wider uppercase flex items-center justify-between"
                      style={{ color: grp.accent }}
                    >
                      <span>
                        {grp.glyph} {grp.label}
                      </span>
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
