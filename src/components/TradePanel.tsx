import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Pencil,
  RefreshCw,
  RotateCcw,
  Share2,
  ShieldCheck,
  Trash2,
  Unplug,
  X,
} from 'lucide-react';
import {
  DEFAULT_BYBIT_ACCOUNT_NAMES,
  isCryptocapUsdtD,
  type BybitAccountEnvironment,
  type BybitAccountSlot,
  type BybitExecutionFill,
  type BybitPerpInstrument,
  type BybitTicker,
  type BybitTradeDashboard,
  type BybitTradeStatus,
  type PaperAccountState,
  type PaperTrailingStopConfig,
  type TradeBrokerMode,
  type TradeChartPreview,
  type TradeExecutionMarker,
  type TradeSetupDraft,
  type TradeSizingMode,
  type UserProfile,
} from '../../shared/types';
import {
  ApiError,
  amendBybitOrder,
  cancelBybitOrder,
  deleteTradeCredentials,
  fetchTradeDashboard,
  fetchTradeStatus,
  placeBybitOrder,
  saveTradeCredentials,
  updateBybitTradingStop,
} from '../lib/api';
import { useFirebase } from '../contexts/FirebaseContext';
import {
  clearBybitCredentialsFromFirebaseVault,
  persistBybitCredentialsToFirebaseVault,
  restoreBybitCredentialsFromFirebaseVault,
} from '../lib/bybitVaultSync';
import {
  estimateBybitTradeOpenedAt,
  type PnlSnapshotPayload,
} from '../chart/pnlSnapshotComposer';
import { formatPrice } from '../lib/format';
import { calculateTradeRisk } from '../lib/riskCalculator';
import {
  computeLiveBybitPositionPnl,
  computeLiveBybitWalletSummary,
} from '../lib/bybitPnl';
import { PaperPnlStatsPanel } from './PaperPnlStatsPanel';
import {
  cancelAllPaperOrders,
  cancelPaperOrder,
  canPlacePostOnlyLimitOrder,
  closePaperPosition,
  closePartialPaperPosition,
  computePaperPortfolioUnrealizedPnl,
  computePaperPositionPnl,
  createDefaultPaperAccount,
  DEFAULT_PAPER_BALANCE_USD,
  evaluatePaperAccountOnPrice,
  formatPaperTradeTimestamp,
  getPaperExitTimingLabel,
  loadPaperAccount,
  placePaperOcoOrders,
  placePaperOrder,
  resolvePaperPositionMarkPrice,
  sanitizeTrailingStopConfig,
  savePaperAccount,
  updatePaperOrderLevels,
  updatePaperPositionLevels,
} from '../lib/paperTrading';
import { BrokerAccountDropdownMenu } from './BrokerAccountDropdownMenu';
import { LivePnlPulseBadge } from './LivePnlPulseBadge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { BybitLogoIcon, SentinelBotLogo } from './SentinelLogoIcon';

export interface TradeLevelDragPatch {
  level: 'entry' | 'tp' | 'sl';
  price: number;
  nonce: number;
}

interface TradePanelProps {
  symbol: string;
  currentPrice?: number;
  currentPricesBySymbol?: Record<string, number>;
  ticker?: BybitTicker;
  instrument?: BybitPerpInstrument;
  timezone?: string;
  user: UserProfile | null;
  brokerMode?: TradeBrokerMode;
  onBrokerModeChange?: (mode: TradeBrokerMode) => void;
  activeBybitSlot?: BybitAccountSlot;
  bybitAccountNames?: Record<BybitAccountSlot, string>;
  bybitStatuses?: Partial<Record<BybitAccountSlot, BybitTradeStatus | null>>;
  bybitDashboards?: Partial<Record<BybitAccountSlot, BybitTradeDashboard | null>>;
  onSelectBybitSlot?: (slot: BybitAccountSlot) => void;
  onRenameBybitAccount?: (slot: BybitAccountSlot, nextName: string) => void;
  paperAccount?: PaperAccountState;
  onPaperAccountChange?: (updater: (prev: PaperAccountState) => PaperAccountState) => void;
  onBybitExecutionsSync?: (fills: BybitExecutionFill[], slot?: BybitAccountSlot) => void;
  onBybitExecutionRecord?: (marker: TradeExecutionMarker, slot?: BybitAccountSlot) => void;
  onResetBybitExecutions?: (slot?: BybitAccountSlot) => void;
  onBybitAccountSync?: (state: {
    slot: BybitAccountSlot;
    status: BybitTradeStatus | null;
    dashboard: BybitTradeDashboard | null;
  }) => void;
  externalBybitStatus?: BybitTradeStatus | null;
  externalBybitDashboard?: BybitTradeDashboard | null;
  tradeDraft?: TradeSetupDraft | null;
  tradeLevelPatch?: TradeLevelDragPatch | null;
  onPreviewChange?: (preview: TradeChartPreview | null) => void;
  onOpenAuth: () => void;
  onSharePnl?: (payload: PnlSnapshotPayload) => void;
  onClose?: () => void;
}

const SIZING_MODES: ReadonlyArray<{
  id: TradeSizingMode;
  label: string;
  unitTag: string;
  hint: string;
}> = [
  {
    id: 'risk_usd',
    label: 'Risk USD',
    unitTag: 'USD',
    hint: 'Calculates units so Entry -> SL equals exact USD risk',
  },
  {
    id: 'risk_pct_balance',
    label: 'Risk % balance',
    unitTag: '%',
    hint: 'Calculates units so Entry -> SL equals % of balance',
  },
  { id: 'pct_balance', label: '% balance', unitTag: '%', hint: '% of account balance as margin' },
  { id: 'usd_margin', label: 'USD margin', unitTag: 'USD', hint: 'Margin USD committed at leverage' },
  { id: 'units', label: 'Units', unitTag: 'QTY', hint: 'Exact base contract quantity' },
];

const QUICK_RR_PRESETS = [1, 1.5, 2, 2.1, 3, 5] as const;
const BROKER_MODE_STORAGE_KEY = 'sentinel_trade_broker_mode_v1';

export const TradePanel = memo(function TradePanel({
  symbol,
  currentPrice,
  currentPricesBySymbol,
  ticker,
  instrument,
  timezone = 'UTC',
  user,
  brokerMode: externalBrokerMode,
  onBrokerModeChange,
  activeBybitSlot = 'bybit_1',
  bybitAccountNames,
  bybitStatuses,
  bybitDashboards,
  onSelectBybitSlot,
  onRenameBybitAccount,
  paperAccount: externalPaperAccount,
  onPaperAccountChange,
  onBybitExecutionsSync,
  onBybitExecutionRecord,
  onResetBybitExecutions,
  onBybitAccountSync,
  externalBybitStatus,
  externalBybitDashboard,
  tradeDraft,
  tradeLevelPatch,
  onPreviewChange,
  onOpenAuth,
  onSharePnl,
  onClose,
}: TradePanelProps) {
  // Broker Switcher: Vela Paper Trading vs Bybit Live/Demo/Testnet API (2 simultaneous slots)
  const [localBrokerMode, setLocalBrokerMode] = useState<TradeBrokerMode>(() => {
    try {
      const saved = window.localStorage.getItem(BROKER_MODE_STORAGE_KEY);
      if (saved === 'bybit' || saved === 'paper') return saved;
    } catch {
      // ignore
    }
    return 'paper';
  });
  const brokerMode = externalBrokerMode ?? localBrokerMode;
  const setBrokerMode = useCallback(
    (nextMode: TradeBrokerMode) => {
      if (onBrokerModeChange) {
        onBrokerModeChange(nextMode);
      } else {
        setLocalBrokerMode(nextMode);
      }
    },
    [onBrokerModeChange]
  );
  const [brokerMenuOpen, setBrokerMenuOpen] = useState(false);
  const [localPaperAccount, setLocalPaperAccount] = useState<PaperAccountState>(() =>
    loadPaperAccount(user?.id)
  );
  const paperAccount = externalPaperAccount ?? localPaperAccount;
  const setPaperAccount = useCallback(
    (updater: PaperAccountState | ((prev: PaperAccountState) => PaperAccountState)) => {
      const fn = typeof updater === 'function' ? updater : () => updater;
      if (onPaperAccountChange) {
        onPaperAccountChange(fn);
      } else {
        setLocalPaperAccount(fn);
      }
    },
    [onPaperAccountChange]
  );

  const { firebaseUser } = useFirebase();
  const firebaseUid = firebaseUser?.uid ?? null;
  const [localStatus, setLocalStatus] = useState<BybitTradeStatus | null>(null);
  const [localDashboard, setLocalDashboard] = useState<BybitTradeDashboard | null>(null);
  const status = externalBybitStatus !== undefined ? externalBybitStatus : localStatus;
  const dashboard = externalBybitDashboard !== undefined ? externalBybitDashboard : localDashboard;
  const activeBybitName =
    bybitAccountNames?.[activeBybitSlot] ??
    status?.accountName ??
    DEFAULT_BYBIT_ACCOUNT_NAMES[activeBybitSlot];
  const updateBybitState = useCallback(
    (
      slot: BybitAccountSlot,
      nextStatus: BybitTradeStatus | null,
      nextDashboard: BybitTradeDashboard | null
    ) => {
      setLocalStatus(nextStatus);
      setLocalDashboard(nextDashboard);
      onBybitAccountSync?.({ slot, status: nextStatus, dashboard: nextDashboard });
    },
    [onBybitAccountSync]
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showApiSection, setShowApiSection] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [showApiSecret, setShowApiSecret] = useState(false);
  const [bybitEnv, setBybitEnv] = useState<BybitAccountEnvironment>('demo');
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<{
    message: string;
    suggestedEnvironment?: BybitAccountEnvironment;
    needsReauth?: boolean;
  } | null>(null);

  const priceScale = instrument?.priceScale ?? 2;
  const tickSize = instrument?.tickSize ?? Math.pow(10, -priceScale);
  const qtyStep = instrument?.qtyStep ?? 0.0001;
  const maxLev = instrument?.maxLeverage ?? 50;

  // TradingView-style Order Ticket + Risk Calculator + Freely Editable R:R state
  // Hydrate immediately on mount if tradeDraft was already dispatched when opening the panel
  const hasDraftSl = Boolean(
    tradeDraft && tradeDraft.stopLoss !== null && Number.isFinite(tradeDraft.stopLoss)
  );
  const [side, setSide] = useState<'Buy' | 'Sell'>(() => tradeDraft?.side ?? 'Buy');
  const [orderType, setOrderType] = useState<'Market' | 'Limit' | 'Stop'>(
    () => tradeDraft?.orderType ?? 'Market'
  );
  const [entryPriceStr, setEntryPriceStr] = useState(() =>
    tradeDraft && Number.isFinite(tradeDraft.entryPrice) && tradeDraft.entryPrice > 0
      ? tradeDraft.entryPrice.toFixed(priceScale)
      : ''
  );
  const [sizingMode, setSizingMode] = useState<TradeSizingMode>('risk_usd');
  const [sizingMenuOpen, setSizingMenuOpen] = useState(false);
  const [riskSummaryOpen, setRiskSummaryOpen] = useState(true);
  const [sizingValueStr, setSizingValueStr] = useState('100');
  const [balanceStr, setBalanceStr] = useState(() => {
    const bal = (externalPaperAccount ?? loadPaperAccount(user?.id)).balanceUsd;
    return (Number.isFinite(bal) && bal > 0 ? bal : DEFAULT_PAPER_BALANCE_USD).toFixed(2);
  });
  const [leverage, setLeverage] = useState(10);
  const [tpEnabled, setTpEnabled] = useState(() =>
    tradeDraft ? tradeDraft.takeProfit !== null && Number.isFinite(tradeDraft.takeProfit) : false
  );
  const [tpStr, setTpStr] = useState(() =>
    tradeDraft && tradeDraft.takeProfit !== null && Number.isFinite(tradeDraft.takeProfit)
      ? tradeDraft.takeProfit.toFixed(priceScale)
      : ''
  );
  const [slEnabled, setSlEnabled] = useState(() => hasDraftSl);
  const [slStr, setSlStr] = useState(() =>
    hasDraftSl && tradeDraft?.stopLoss !== null && tradeDraft?.stopLoss !== undefined
      ? tradeDraft.stopLoss.toFixed(priceScale)
      : ''
  );

  // Inline TP/SL & Qty editor state for existing Paper & Bybit Positions and Open Orders
  const [editingTpSlTarget, setEditingTpSlTarget] = useState<{
    kind: 'position' | 'order' | 'bybit_position' | 'bybit_order';
    id: string;
  } | null>(null);
  const [editQtyInput, setEditQtyInput] = useState('');
  const [editTpInput, setEditTpInput] = useState('');
  const [editSlInput, setEditSlInput] = useState('');
  const [editTpSlError, setEditTpSlError] = useState<string | null>(null);
  const [savingBybitTpSl, setSavingBybitTpSl] = useState(false);
  const [customRrInput, setCustomRrInput] = useState('');
  const [editingRr, setEditingRr] = useState(false);
  const [reduceOnly, setReduceOnly] = useState(false);
  const [postOnly, setPostOnly] = useState(false);
  const [trailingEnabled, setTrailingEnabled] = useState(false);
  const [trailingDistStr, setTrailingDistStr] = useState('');
  const [trailingActStr, setTrailingActStr] = useState('');
  const [trailingStepStr, setTrailingStepStr] = useState('');
  const [ocoEnabled, setOcoEnabled] = useState(false);
  const [ocoSide, setOcoSide] = useState<'Buy' | 'Sell'>('Buy');
  const [ocoOrderType, setOcoOrderType] = useState<'Limit' | 'Stop'>('Stop');
  const [ocoPriceStr, setOcoPriceStr] = useState('');
  const [ocoTpStr, setOcoTpStr] = useState('');
  const [ocoSlStr, setOcoSlStr] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [linkedDrawingSymbol, setLinkedDrawingSymbol] = useState<string | null>(() =>
    tradeDraft?.sourceDrawingId ? tradeDraft.symbol : null
  );
  const [linkedDrawingId, setLinkedDrawingId] = useState<string | null>(
    () => tradeDraft?.sourceDrawingId ?? null
  );

  const sizingMenuRef = useRef<HTMLDivElement | null>(null);
  const brokerMenuRef = useRef<HTMLDivElement | null>(null);
  const lastDraftNonceRef = useRef<number>(tradeDraft?.nonce ?? 0);
  const lastLevelPatchNonceRef = useRef<number>(0);
  const sizingModeRef = useRef<TradeSizingMode>(sizingMode);
  sizingModeRef.current = sizingMode;
  const sizingValueStrRef = useRef<string>(sizingValueStr);
  sizingValueStrRef.current = sizingValueStr;

  const bidPrice = ticker?.bid1Price && ticker.bid1Price > 0 ? ticker.bid1Price : currentPrice ?? 0;
  const askPrice = ticker?.ask1Price && ticker.ask1Price > 0 ? ticker.ask1Price : currentPrice ?? 0;
  const liveMarkPrice = currentPrice ?? ticker?.lastPrice ?? 0;
  const spread = Math.max(0, askPrice - bidPrice);

  // Persist broker mode selection
  useEffect(() => {
    try {
      window.localStorage.setItem(BROKER_MODE_STORAGE_KEY, brokerMode);
    } catch {
      // ignore
    }
  }, [brokerMode]);

  // Reset standalone local paper account whenever the signed-in user changes
  useEffect(() => {
    if (!externalPaperAccount) {
      setLocalPaperAccount(loadPaperAccount(user?.id));
    }
  }, [externalPaperAccount, user?.id]);

  // Persist local paper trading account only when running standalone (App.tsx persists when lifted)
  useEffect(() => {
    if (!externalPaperAccount && user?.id) {
      savePaperAccount(localPaperAccount, user.id);
    }
  }, [externalPaperAccount, localPaperAccount, user?.id]);

  // Fallback price evaluation only when standalone (App.tsx evaluates all symbols continuously when lifted)
  useEffect(() => {
    if (externalPaperAccount) return;
    if (!liveMarkPrice || liveMarkPrice <= 0) return;
    setLocalPaperAccount((prev) => {
      if (prev.orders.length === 0 && prev.positions.length === 0) return prev;
      const res = evaluatePaperAccountOnPrice(prev, symbol, liveMarkPrice);
      return res.changed ? res.next : prev;
    });
  }, [externalPaperAccount, symbol, liveMarkPrice]);

  // Sync balance automatically based on selected broker (Vela Paper vs Bybit API)
  // In Bybit mode, NEVER fall back to Paper balance — balance is strictly read-only from Bybit API.
  useEffect(() => {
    if (brokerMode === 'paper') {
      const bal =
        Number.isFinite(paperAccount.balanceUsd) && paperAccount.balanceUsd > 0
          ? paperAccount.balanceUsd
          : DEFAULT_PAPER_BALANCE_USD;
      const nextStr = bal.toFixed(2);
      setBalanceStr((cur) => (cur === nextStr ? cur : nextStr));
    } else if (status?.connected && dashboard) {
      const liveBal =
        dashboard.wallet.totalEquity > 0
          ? dashboard.wallet.totalEquity
          : dashboard.wallet.totalWalletBalance;
      const nextStr = Math.max(0, liveBal).toFixed(2);
      setBalanceStr((cur) => (cur === nextStr ? cur : nextStr));
    } else {
      setBalanceStr((cur) => (cur === '' ? cur : ''));
    }
  }, [
    brokerMode,
    paperAccount.balanceUsd,
    status?.connected,
    dashboard,
  ]);

  // Seed default entry price when symbol loads and no draft active; clear stale drawing link on symbol switch
  useEffect(() => {
    if (linkedDrawingSymbol && linkedDrawingSymbol !== symbol) {
      setLinkedDrawingSymbol(null);
      setLinkedDrawingId(null);
    }
    if (currentPrice && currentPrice > 0) {
      setEntryPriceStr((cur) => (cur ? cur : currentPrice.toFixed(priceScale)));
    }
  }, [symbol, currentPrice, priceScale, linkedDrawingSymbol]);

  // Hydrate exact Entry / TP / SL / Side from Long/Short chart drawing "Trade" button
  // and ensure all position sizing & risk metrics auto-calculate immediately
  useEffect(() => {
    if (!tradeDraft || tradeDraft.nonce === lastDraftNonceRef.current) return;
    lastDraftNonceRef.current = tradeDraft.nonce;
    setSide(tradeDraft.side);
    setOrderType(tradeDraft.orderType);
    setEntryPriceStr(tradeDraft.entryPrice.toFixed(priceScale));
    const hasTp = tradeDraft.takeProfit !== null && Number.isFinite(tradeDraft.takeProfit);
    const hasSl = tradeDraft.stopLoss !== null && Number.isFinite(tradeDraft.stopLoss);

    if (hasTp) {
      setTpEnabled(true);
      setTpStr(tradeDraft.takeProfit!.toFixed(priceScale));
    } else {
      setTpEnabled(false);
      setTpStr('');
    }
    if (hasSl) {
      setSlEnabled(true);
      setSlStr(tradeDraft.stopLoss!.toFixed(priceScale));
    } else {
      setSlEnabled(false);
      setSlStr('');
    }

    // Guarantee positive balance in Paper mode for instant risk & unit calculation
    if (brokerMode === 'paper') {
      setBalanceStr((cur) => {
        const n = Number(cur);
        if (Number.isFinite(n) && n > 0) return cur;
        const fallback =
          paperAccount.balanceUsd > 0 ? paperAccount.balanceUsd : DEFAULT_PAPER_BALANCE_USD;
        return fallback.toFixed(2);
      });
    }

    // When coming from a Long/Short drawing with SL, default to Risk USD sizing if coming from raw units or empty value
    const curSizingMode = sizingModeRef.current;
    const currentSizingNum = Number(sizingValueStrRef.current);
    if (hasSl) {
      if (curSizingMode === 'units' || !Number.isFinite(currentSizingNum) || currentSizingNum <= 0) {
        setSizingMode('risk_usd');
        setSizingValueStr('100');
      }
    } else if (!Number.isFinite(currentSizingNum) || currentSizingNum <= 0) {
      if (curSizingMode === 'risk_usd') {
        setSizingValueStr('100');
      } else if (curSizingMode === 'risk_pct_balance') {
        setSizingValueStr('1');
      } else {
        setSizingMode('pct_balance');
        setSizingValueStr('5');
      }
    }

    setLinkedDrawingSymbol(tradeDraft.sourceDrawingId ? tradeDraft.symbol : null);
    setLinkedDrawingId(tradeDraft.sourceDrawingId ?? null);
    setNotice(
      `Auto-calculated ${tradeDraft.side === 'Buy' ? 'LONG' : 'SHORT'} ${tradeDraft.orderType.toUpperCase()} setup from chart.`
    );
    setError(null);
  }, [tradeDraft, priceScale, brokerMode, dashboard?.wallet.totalEquity, paperAccount.balanceUsd]);

  // Apply real-time interactive chart drag updates for SL, TP, or Entry handles
  useEffect(() => {
    if (!tradeLevelPatch || tradeLevelPatch.nonce === lastLevelPatchNonceRef.current) return;
    lastLevelPatchNonceRef.current = tradeLevelPatch.nonce;
    if (!Number.isFinite(tradeLevelPatch.price) || tradeLevelPatch.price <= 0) return;
    const formatted = tradeLevelPatch.price.toFixed(priceScale);
    if (tradeLevelPatch.level === 'tp') {
      setTpEnabled(true);
      setTpStr(formatted);
    } else if (tradeLevelPatch.level === 'sl') {
      setSlEnabled(true);
      setSlStr(formatted);
    } else if (tradeLevelPatch.level === 'entry') {
      setOrderType((cur) => (cur === 'Market' ? 'Limit' : cur));
      setEntryPriceStr(formatted);
    }
  }, [tradeLevelPatch, priceScale]);

  // Auto-hide Sizing & Broker dropdown menus on outside click / Escape
  useEffect(() => {
    if (!sizingMenuOpen && !brokerMenuOpen) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (sizingMenuOpen && sizingMenuRef.current && !sizingMenuRef.current.contains(target)) {
        setSizingMenuOpen(false);
      }
      if (brokerMenuOpen && brokerMenuRef.current && !brokerMenuRef.current.contains(target)) {
        setBrokerMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSizingMenuOpen(false);
        setBrokerMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown, { passive: true });
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [sizingMenuOpen, brokerMenuOpen]);

  const effectiveEntry =
    orderType === 'Market'
      ? side === 'Buy'
        ? askPrice
        : bidPrice
      : Number(entryPriceStr) || currentPrice || 0;

  const rawTp = tpEnabled && tpStr.trim() ? Number(tpStr) : null;
  const rawSl = slEnabled && slStr.trim() ? Number(slStr) : null;
  const parsedTp = rawTp !== null && Number.isFinite(rawTp) && rawTp > 0 ? rawTp : null;
  const parsedSl = rawSl !== null && Number.isFinite(rawSl) && rawSl > 0 ? rawSl : null;
  const effectivePricesBySymbol = useMemo<Record<string, number>>(() => {
    if (!currentPricesBySymbol) {
      return liveMarkPrice > 0 ? { [symbol]: liveMarkPrice } : {};
    }
    if (liveMarkPrice > 0 && currentPricesBySymbol[symbol] !== liveMarkPrice) {
      return { ...currentPricesBySymbol, [symbol]: liveMarkPrice };
    }
    return currentPricesBySymbol;
  }, [currentPricesBySymbol, symbol, liveMarkPrice]);

  const liveBybitSummary = useMemo(
    () => computeLiveBybitWalletSummary(dashboard, effectivePricesBySymbol),
    [dashboard, effectivePricesBySymbol]
  );

  const liveBybitBalanceUsd =
    status?.connected && dashboard
      ? liveBybitSummary.liveEquity > 0
        ? liveBybitSummary.liveEquity
        : liveBybitSummary.walletBalance
      : 0;
  const accountBalance =
    brokerMode === 'bybit' ? Math.max(0, liveBybitBalanceUsd) : Number(balanceStr) || 0;
  const sizingValue = Number(sizingValueStr) || 0;

  const riskCalc = useMemo(
    () =>
      calculateTradeRisk({
        side,
        entryPrice: effectiveEntry,
        takeProfit: parsedTp,
        stopLoss: parsedSl,
        sizingMode,
        sizingValue,
        accountBalanceUsd: accountBalance,
        leverage,
        tickSize,
        qtyStep,
      }),
    [
      side,
      effectiveEntry,
      parsedTp,
      parsedSl,
      sizingMode,
      sizingValue,
      accountBalance,
      leverage,
      tickSize,
      qtyStep,
    ]
  );

  // Keep R:R text field synced when TP/SL change directly (unless user is actively typing in R:R box)
  useEffect(() => {
    if (!editingRr) {
      const nextRr = riskCalc.riskReward !== null ? riskCalc.riskReward.toFixed(2) : '';
      setCustomRrInput((cur) => (cur === nextRr ? cur : nextRr));
    }
  }, [riskCalc.riskReward, editingRr]);

  // Apply ANY freely chosen R:R ratio (e.g. 1.5, 2.75, 4, 0.8) by recalculating TP from Entry & SL
  const applyFreeRiskRewardRatio = (ratio: number) => {
    if (!Number.isFinite(ratio) || ratio <= 0 || effectiveEntry <= 0) return;
    const riskDist =
      parsedSl !== null && Math.abs(effectiveEntry - parsedSl) > 0
        ? Math.abs(effectiveEntry - parsedSl)
        : Math.max(tickSize * 10, effectiveEntry * 0.01);

    const nextSl =
      parsedSl !== null && Math.abs(effectiveEntry - parsedSl) > 0
        ? parsedSl
        : side === 'Buy'
          ? effectiveEntry - riskDist
          : effectiveEntry + riskDist;

    const nextTp =
      side === 'Buy'
        ? effectiveEntry + riskDist * ratio
        : Math.max(tickSize, effectiveEntry - riskDist * ratio);

    setSlEnabled(true);
    setSlStr(nextSl.toFixed(priceScale));
    setTpEnabled(true);
    setTpStr(nextTp.toFixed(priceScale));
    setCustomRrInput(ratio.toFixed(2));
  };

  const onPreviewChangeRef = useRef(onPreviewChange);
  onPreviewChangeRef.current = onPreviewChange;

  const lastEmittedPreviewSigRef = useRef<string>('');

  // Emit live chart projection lines (Entry / TP / SL) to TradingChartPane
  useEffect(() => {
    const emit = onPreviewChangeRef.current;
    if (!emit) return;
    if (!effectiveEntry || !Number.isFinite(effectiveEntry) || effectiveEntry <= 0) {
      if (lastEmittedPreviewSigRef.current !== 'null') {
        lastEmittedPreviewSigRef.current = 'null';
        emit(null);
      }
      return;
    }
    const nextPreview: TradeChartPreview = {
      symbol,
      side,
      orderType,
      entryPrice: effectiveEntry,
      takeProfit: parsedTp,
      stopLoss: parsedSl,
      qty: riskCalc.units,
      riskUsd: riskCalc.riskUsd,
      rewardUsd: riskCalc.rewardUsd,
      riskReward: riskCalc.riskReward,
      sourceDrawingId: linkedDrawingId ?? undefined,
    };
    const sig = JSON.stringify(nextPreview);
    if (sig === lastEmittedPreviewSigRef.current) return;
    lastEmittedPreviewSigRef.current = sig;
    emit(nextPreview);
  }, [
    symbol,
    side,
    orderType,
    effectiveEntry,
    parsedTp,
    parsedSl,
    riskCalc.units,
    riskCalc.riskUsd,
    riskCalc.rewardUsd,
    riskCalc.riskReward,
    linkedDrawingId,
  ]);

  useEffect(() => {
    return () => {
      onPreviewChangeRef.current?.(null);
    };
  }, []);

  const loadDashboard = useCallback(
    async (slotOverride?: BybitAccountSlot) => {
      if (!user) return;
      const slot = slotOverride ?? activeBybitSlot;
      setLoading(true);
      setError(null);
      try {
        let st = await fetchTradeStatus(slot);
        if (!st.connected && firebaseUid) {
          const restored = await restoreBybitCredentialsFromFirebaseVault(firebaseUid, slot);
          if (restored?.connected) {
            st = restored;
          }
        }
        if (st.connected) {
          const dash = await fetchTradeDashboard(undefined, slot);
          updateBybitState(slot, st, dash);
          if (Array.isArray(dash.executions)) {
            onBybitExecutionsSync?.(dash.executions, slot);
          }
        } else {
          updateBybitState(slot, st, null);
        }
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setConnectError({
            message: 'Your login session expired. Sign in again to connect Bybit.',
            needsReauth: true,
          });
          setError('Your login session expired. Sign in again to connect Bybit.');
        } else {
          setError(err instanceof Error ? err.message : 'Failed to load Bybit account');
        }
      } finally {
        setLoading(false);
      }
    },
    [user, firebaseUid, activeBybitSlot, onBybitExecutionsSync, updateBybitState]
  );

  useEffect(() => {
    if (brokerMode === 'bybit') {
      void loadDashboard(activeBybitSlot);
    }
  }, [brokerMode, activeBybitSlot, loadDashboard]);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    const slot = activeBybitSlot;
    const cleanKey = apiKey.replace(/\s+/g, '');
    const cleanSecret = apiSecret.replace(/\s+/g, '');
    if (cleanKey.length < 8 || cleanSecret.length < 12) {
      const msg = 'Enter your full Bybit API Key and API Secret before connecting.';
      setConnectError({ message: msg });
      setError(msg);
      return;
    }

    setConnecting(true);
    setError(null);
    setConnectError(null);
    setNotice(null);
    try {
      const st = await saveTradeCredentials({
        apiKey: cleanKey,
        apiSecret: cleanSecret,
        testnet: bybitEnv === 'testnet',
        environment: bybitEnv,
        verify: true,
        accountSlot: slot,
      });

      const resolvedEnv: BybitAccountEnvironment =
        st.environment ?? (st.testnet ? 'testnet' : bybitEnv);
      const syncedToCloud = firebaseUid
        ? await persistBybitCredentialsToFirebaseVault(
            firebaseUid,
            {
              apiKey: cleanKey,
              apiSecret: cleanSecret,
              environment: resolvedEnv,
              testnet: resolvedEnv === 'testnet',
            },
            slot
          )
        : false;

      setApiKey('');
      setApiSecret('');
      setShowApiSecret(false);
      setShowApiSection(false);
      setConnectError(null);
      const envLabel =
        resolvedEnv === 'demo'
          ? 'Bybit Demo Trading'
          : resolvedEnv === 'testnet'
            ? 'Bybit Testnet'
            : 'Bybit Mainnet';
      setNotice(
        syncedToCloud
          ? `${activeBybitName} (${envLabel}) connected & backed up to your encrypted Firebase cloud vault.`
          : `${activeBybitName} (${envLabel}) connected & encrypted in server vault.`
      );
      const dash = await fetchTradeDashboard(undefined, slot);
      updateBybitState(slot, st, dash);
      if (Array.isArray(dash.executions)) {
        onBybitExecutionsSync?.(dash.executions, slot);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const msg = 'Your login session expired. Sign in again, then verify your Bybit API keys.';
        setConnectError({ message: msg, needsReauth: true });
        setError(msg);
      } else if (err instanceof ApiError) {
        setConnectError({
          message: err.message,
          suggestedEnvironment: err.suggestedEnvironment,
        });
        setError(err.message);
      } else {
        const msg = err instanceof Error ? err.message : 'Could not verify Bybit API keys';
        setConnectError({ message: msg });
        setError(msg);
      }
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    const slot = activeBybitSlot;
    setError(null);
    setNotice(null);
    try {
      const st = await deleteTradeCredentials(slot);
      if (firebaseUid) {
        await clearBybitCredentialsFromFirebaseVault(firebaseUid, slot);
      }
      updateBybitState(slot, st, null);
      onResetBybitExecutions?.(slot);
      setNotice(`${activeBybitName} API credentials deleted from server & Firebase cloud vault.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect keys');
    }
  };

  const handleSubmitOrder = async () => {
    if (!Number.isFinite(riskCalc.units) || riskCalc.units <= 0) {
      setError(
        sizingMode === 'risk_usd' || sizingMode === 'risk_pct_balance'
          ? 'Set a valid Stop Loss price (or switch sizing mode to % Balance / USD Margin) to calculate Units.'
          : 'Enter a valid positive position size.'
      );
      return;
    }

    if (tpEnabled && parsedTp !== null && !riskCalc.tpValid) {
      setError(
        `Take Profit must be ${side === 'Buy' ? 'above' : 'below'} entry price (${formatPrice(effectiveEntry, priceScale)}).`
      );
      return;
    }

    if (slEnabled && parsedSl !== null && !riskCalc.slValid) {
      setError(
        `Stop Loss must be ${side === 'Buy' ? 'below' : 'above'} entry price (${formatPrice(effectiveEntry, priceScale)}).`
      );
      return;
    }

    // --- Vela Paper Trading Execution (Instant Market, Marketable Limit/Stop, Live Chart Lines) ---
    if (brokerMode === 'paper') {
      const execEntry =
        orderType === 'Market'
          ? (side === 'Buy' ? askPrice : bidPrice) || liveMarkPrice
          : effectiveEntry;
      if (!execEntry || !Number.isFinite(execEntry) || execEntry <= 0) {
        setError('Waiting for live Bybit market price...');
        return;
      }
      const orderId = `pp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const liveRef = liveMarkPrice > 0 ? liveMarkPrice : execEntry;

      if (postOnly && orderType === 'Limit' && !canPlacePostOnlyLimitOrder(side, execEntry, liveRef)) {
        setError(
          `Post-Only ${side} Limit must be ${side === 'Buy' ? 'below' : 'above'} live price (${formatPrice(liveRef, priceScale)}) to stay a maker order.`
        );
        return;
      }

      if (reduceOnly) {
        const opposingQty = paperAccount.positions
          .filter((p) => p.symbol === symbol && p.side !== side)
          .reduce((sum, p) => sum + p.qty, 0);
        if (opposingQty <= 1e-12) {
          setError(`Reduce-Only requires an open opposing position on ${symbol}.`);
          return;
        }
      }

      let trailingConfig: PaperTrailingStopConfig | undefined;
      if (trailingEnabled) {
        const dist = Number(trailingDistStr);
        if (!Number.isFinite(dist) || dist <= 0) {
          setError('Enter a valid positive Trailing SL distance.');
          return;
        }
        const actRaw = trailingActStr.trim() ? Number(trailingActStr) : undefined;
        if (actRaw !== undefined && (!Number.isFinite(actRaw) || actRaw <= 0)) {
          setError('Enter a valid Trailing SL activation price.');
          return;
        }
        const stepRaw = trailingStepStr.trim() ? Number(trailingStepStr) : undefined;
        if (stepRaw !== undefined && (!Number.isFinite(stepRaw) || stepRaw <= 0)) {
          setError('Enter a valid Trailing SL step size.');
          return;
        }
        trailingConfig = sanitizeTrailingStopConfig({
          callbackDist: dist,
          activationPrice: actRaw,
          stepSize: stepRaw,
        });
      }

      if (ocoEnabled && orderType !== 'Market') {
        const leg2Price = Number(ocoPriceStr);
        if (!Number.isFinite(leg2Price) || leg2Price <= 0) {
          setError('Enter a valid price for the OCO secondary leg.');
          return;
        }
        if (
          postOnly &&
          ocoOrderType === 'Limit' &&
          !canPlacePostOnlyLimitOrder(ocoSide, leg2Price, liveRef)
        ) {
          setError(
            `Post-Only OCO ${ocoSide} Limit must stay ${ocoSide === 'Buy' ? 'below' : 'above'} live price (${formatPrice(liveRef, priceScale)}).`
          );
          return;
        }
        const leg2Tp = ocoTpStr.trim() ? Number(ocoTpStr) : null;
        const leg2Sl = ocoSlStr.trim() ? Number(ocoSlStr) : null;
        if (leg2Tp !== null && (!Number.isFinite(leg2Tp) || leg2Tp <= 0)) {
          setError('Enter a valid OCO leg 2 Take Profit price.');
          return;
        }
        if (leg2Sl !== null && (!Number.isFinite(leg2Sl) || leg2Sl <= 0)) {
          setError('Enter a valid OCO leg 2 Stop Loss price.');
          return;
        }
        const ocoGroupId = `oco-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        let ocoResult: { placed: boolean; reason?: string } = { placed: false };
        setPaperAccount((prev) => {
          const res = placePaperOcoOrders(prev, {
            ocoGroupId,
            symbol,
            leverage,
            livePrice: liveRef,
            primary: {
              id: orderId,
              side,
              orderType,
              qty: riskCalc.units,
              entryPrice: execEntry,
              takeProfit: parsedTp,
              stopLoss: parsedSl,
              postOnly: postOnly && orderType === 'Limit',
              reduceOnly,
              trailingStop: trailingConfig,
            },
            secondary: {
              id: `${orderId}-b`,
              side: ocoSide,
              orderType: ocoOrderType,
              qty: riskCalc.units,
              entryPrice: leg2Price,
              takeProfit: leg2Tp,
              stopLoss: leg2Sl,
              postOnly: postOnly && ocoOrderType === 'Limit',
              reduceOnly,
              trailingStop: trailingConfig,
            },
          });
          ocoResult = res;
          return res.next;
        });
        if (!ocoResult.placed && ocoResult.reason) {
          setError(ocoResult.reason);
          return;
        }
        setError(null);
        setNotice(
          `[VELA PAPER] Placed OCO pair (${side} ${orderType} @ ${formatPrice(execEntry, priceScale)} / ${ocoSide} ${ocoOrderType} @ ${formatPrice(leg2Price, priceScale)})`
        );
        return;
      }

      const fillsImmediately =
        orderType === 'Market' ||
        (orderType === 'Limit' && (side === 'Buy' ? execEntry >= liveRef : execEntry <= liveRef)) ||
        (orderType === 'Stop' && (side === 'Buy' ? liveRef >= execEntry : liveRef <= execEntry));

      setPaperAccount((prev) =>
        placePaperOrder(prev, {
          id: orderId,
          symbol,
          side,
          orderType,
          qty: riskCalc.units,
          entryPrice: execEntry,
          livePrice: liveRef,
          leverage,
          takeProfit: parsedTp,
          stopLoss: parsedSl,
          trailingStop: trailingConfig,
          postOnly: postOnly && orderType === 'Limit',
          reduceOnly,
          sourceDrawingId: linkedDrawingId ?? undefined,
        })
      );
      setError(null);
      setNotice(
        fillsImmediately
          ? `[VELA PAPER] Filled ${side === 'Buy' ? 'LONG' : 'SHORT'} ${riskCalc.units} ${symbol} @ ${formatPrice(liveRef, priceScale)}`
          : `[VELA PAPER] Placed ${side === 'Buy' ? 'Buy' : 'Sell'} ${orderType} ${riskCalc.units} ${symbol} @ ${formatPrice(execEntry, priceScale)}`
      );
      return;
    }

    // --- Live Bybit V5 API Execution ---
    if (!user) {
      onOpenAuth();
      return;
    }
    if (!status?.connected) {
      setShowApiSection(true);
      setError('Connect your Bybit V5 API keys below to send live orders.');
      return;
    }

    const liveRef = (side === 'Buy' ? askPrice : bidPrice) || liveMarkPrice;
    if (orderType === 'Limit') {
      if (!effectiveEntry || !Number.isFinite(effectiveEntry) || effectiveEntry <= 0) {
        setError('Enter a valid Limit price.');
        return;
      }
    } else if (orderType === 'Stop') {
      if (!effectiveEntry || !Number.isFinite(effectiveEntry) || effectiveEntry <= 0) {
        setError('Enter a valid Stop trigger price.');
        return;
      }
      if (liveRef > 0 && side === 'Buy' && effectiveEntry <= liveRef) {
        setError(
          `Buy Stop trigger price must be above current price (${formatPrice(liveRef, priceScale)}). Use Limit to buy below market.`
        );
        return;
      }
      if (liveRef > 0 && side === 'Sell' && effectiveEntry >= liveRef) {
        setError(
          `Sell Stop trigger price must be below current price (${formatPrice(liveRef, priceScale)}). Use Limit to sell above market.`
        );
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const usePostOnly = orderType === 'Limit' && postOnly;
      const res = await placeBybitOrder({
        symbol,
        side,
        orderType,
        qty: riskCalc.units,
        price: orderType === 'Limit' ? effectiveEntry : undefined,
        triggerPrice: orderType === 'Stop' ? effectiveEntry : undefined,
        triggerDirection: orderType === 'Stop' ? (side === 'Buy' ? 1 : 2) : undefined,
        triggerBy: orderType === 'Stop' ? 'LastPrice' : undefined,
        takeProfit: parsedTp ?? undefined,
        stopLoss: parsedSl ?? undefined,
        postOnly: usePostOnly ? true : undefined,
        timeInForce: usePostOnly ? 'PostOnly' : undefined,
        reduceOnly,
        accountSlot: activeBybitSlot,
      });
      if (orderType === 'Market') {
        const fillPx = liveRef || effectiveEntry;
        if (fillPx > 0) {
          onBybitExecutionRecord?.(
            {
              id: `bybit-${res.orderId || Date.now()}-${Date.now()}`,
              broker: 'bybit',
              symbol,
              side,
              action: reduceOnly ? 'exit' : 'entry',
              qty: riskCalc.units,
              price: fillPx,
              execTimeMs: Date.now(),
              orderType: 'Market',
              sourceDrawingId: linkedDrawingId ?? undefined,
            },
            activeBybitSlot
          );
        }
      }
      const orderDesc =
        orderType === 'Stop'
          ? `Stop (trigger @ ${formatPrice(effectiveEntry, priceScale)})`
          : orderType === 'Limit'
            ? `Limit (@ ${formatPrice(effectiveEntry, priceScale)})`
            : 'Market';
      setNotice(
        `[${activeBybitName}] ${side === 'Buy' ? 'Buy / Long' : 'Sell / Short'} ${orderDesc} ${riskCalc.units} ${symbol} submitted (#${res.orderId.slice(-6)})`
      );
      await loadDashboard(activeBybitSlot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bybit order failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelOrder = async (ordSymbol: string, orderId: string) => {
    setError(null);
    try {
      await cancelBybitOrder(ordSymbol, orderId, activeBybitSlot);
      setNotice(`Canceled order #${orderId.slice(-6)}`);
      await loadDashboard(activeBybitSlot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel order');
    }
  };

  const handleClosePositionMarket = async (
    posSymbol: string,
    posSide: 'Buy' | 'Sell' | 'None',
    size: number
  ) => {
    if (posSide === 'None' || size <= 0) return;
    setError(null);
    try {
      const closeSide: 'Buy' | 'Sell' = posSide === 'Buy' ? 'Sell' : 'Buy';
      const res = await placeBybitOrder({
        symbol: posSymbol,
        side: closeSide,
        orderType: 'Market',
        qty: size,
        reduceOnly: true,
        accountSlot: activeBybitSlot,
      });
      const fillPx =
        posSymbol === symbol
          ? (closeSide === 'Buy' ? askPrice : bidPrice) || liveMarkPrice
          : liveMarkPrice;
      if (fillPx > 0) {
        onBybitExecutionRecord?.(
          {
            id: `bybit-${res.orderId || Date.now()}-${Date.now()}`,
            broker: 'bybit',
            symbol: posSymbol,
            side: closeSide,
            action: 'exit',
            qty: size,
            price: fillPx,
            execTimeMs: Date.now(),
            orderType: 'Market',
            reason: 'manual',
          },
          activeBybitSlot
        );
      }
      setNotice(`Market close submitted for ${posSymbol}`);
      await loadDashboard(activeBybitSlot);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to close position');
    }
  };

  const activeSizingMeta =
    SIZING_MODES.find((m) => m.id === sizingMode) ?? SIZING_MODES[0];

  const handleSelectSizingMode = (nextMode: TradeSizingMode) => {
    setSizingMode(nextMode);
    setSizingMenuOpen(false);
    if (nextMode === 'units') {
      setSizingValueStr(
        riskCalc.units > 0 ? String(riskCalc.units) : String(instrument?.minOrderQty ?? 0.01)
      );
    } else if (nextMode === 'usd_margin') {
      setSizingValueStr(riskCalc.marginUsd > 0 ? riskCalc.marginUsd.toFixed(2) : '100');
    } else if (nextMode === 'pct_balance') {
      setSizingValueStr(riskCalc.pctBalance > 0 ? riskCalc.pctBalance.toFixed(1) : '5');
    } else if (nextMode === 'risk_usd') {
      setSizingValueStr(riskCalc.riskUsd && riskCalc.riskUsd > 0 ? riskCalc.riskUsd.toFixed(2) : '100');
    } else if (nextMode === 'risk_pct_balance') {
      setSizingValueStr(
        riskCalc.riskPctBalance && riskCalc.riskPctBalance > 0
          ? riskCalc.riskPctBalance.toFixed(2)
          : '1'
      );
    }
  };

  const entryDeltaTicks =
    effectiveEntry > 0 && askPrice > 0
      ? Math.round((effectiveEntry - (side === 'Buy' ? askPrice : bidPrice)) / tickSize)
      : 0;

  const paperUnrealizedPnl = useMemo(
    () =>
      computePaperPortfolioUnrealizedPnl(
        paperAccount.positions,
        effectivePricesBySymbol,
        symbol,
        liveMarkPrice
      ),
    [paperAccount.positions, effectivePricesBySymbol, symbol, liveMarkPrice]
  );

  return (
    <div
      data-testid="trade-panel"
      className="flex flex-col h-full min-h-0 bg-card text-card-foreground"
    >
      {/* Top Broker Switcher Dropdown (Sentinel Paper vs Bybit API) + Symbol */}
      <div className="px-3 py-2 border-b border-border flex items-center justify-between gap-2 shrink-0 bg-sidebar/70">
        <div className="relative min-w-0" ref={brokerMenuRef}>
          <button
            type="button"
            data-testid="broker-mode-trigger"
            onClick={() => setBrokerMenuOpen((v) => !v)}
            aria-expanded={brokerMenuOpen}
            className="inline-flex items-center gap-2 px-2 py-1 rounded-md bg-background border border-border hover:border-primary transition-colors cursor-pointer"
          >
            {brokerMode === 'paper' ? (
              <SentinelBotLogo className="w-5 h-5 shrink-0" />
            ) : (
              <BybitLogoIcon className="w-5 h-5 shrink-0" />
            )}
            <div className="text-left leading-tight min-w-0">
              <div className="font-sentinel text-xs font-bold tracking-wide text-[#f1f5f9] flex items-center gap-1">
                <span className="truncate max-w-[130px]">
                  {brokerMode === 'paper' ? 'Paper Trading' : activeBybitName}
                </span>
                <ChevronDown className="w-3 h-3 text-[#8b96a8] shrink-0" aria-hidden="true" />
              </div>
              <div className="text-[10px] font-mono-tabular text-[#787b86]">
                {isCryptocapUsdtD(symbol) ? `${symbol} (Index)` : `${symbol}.P`} ·{' '}
                {brokerMode === 'paper'
                  ? `$${(paperAccount.balanceUsd + paperUnrealizedPnl).toFixed(2)}`
                  : status?.connected
                    ? `${dashboard ? `$${liveBybitBalanceUsd.toFixed(2)} · ` : ''}${
                        status.environment === 'demo'
                          ? 'DEMO API'
                          : status.environment === 'testnet' || status.testnet
                            ? 'TESTNET'
                            : 'LIVE API'
                      }`
                    : 'API Keys'}
              </div>
            </div>
          </button>

          {brokerMenuOpen && (
            <div
              role="menu"
              data-testid="broker-mode-menu"
              className="absolute left-0 top-full mt-1 z-50 w-64 bg-[#0d1424] border border-[rgba(110,150,215,0.35)] rounded-lg shadow-2xl overflow-hidden"
            >
              <BrokerAccountDropdownMenu
                brokerMode={brokerMode}
                activeBybitSlot={activeBybitSlot}
                bybitAccountNames={bybitAccountNames}
                bybitStatuses={bybitStatuses}
                bybitDashboards={bybitDashboards}
                testIdPrefix="trade-broker"
                onSelectPaper={() => {
                  setBrokerMode('paper');
                  setBrokerMenuOpen(false);
                  setError(null);
                }}
                onSelectBybitSlot={(slot) => {
                  onSelectBybitSlot?.(slot);
                  setBrokerMode('bybit');
                  setBrokerMenuOpen(false);
                  setError(null);
                  setConnectError(null);
                }}
                onRenameBybitAccount={onRenameBybitAccount}
              />
            </div>
          )}
        </div>

        <div className="flex items-center gap-1">
          {brokerMode === 'paper' ? (
            <button
              type="button"
              onClick={() => {
                const reset = createDefaultPaperAccount(DEFAULT_PAPER_BALANCE_USD);
                setPaperAccount(reset);
                setBalanceStr(DEFAULT_PAPER_BALANCE_USD.toFixed(2));
                setNotice('Paper account reset to $10,000.00');
              }}
              title="Reset paper account to $10,000"
              aria-label="Reset paper trading account"
              className="p-1.5 rounded text-[#8b96a8] hover:text-[#10b981] hover:bg-[#1e222d] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setShowApiSection((v) => !v)}
                title="Bybit API Keys & Account"
                aria-label="Toggle Bybit API connection panel"
                className={`p-1.5 rounded text-xs cursor-pointer ${
                  status?.connected
                    ? 'text-[#10b981] hover:bg-[#1e222d]'
                    : 'text-[#8b96a8] hover:text-[#f1f5f9] hover:bg-[#1e222d]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
              {user && status?.connected && (
                <button
                  type="button"
                  onClick={() => void loadDashboard()}
                  aria-label="Refresh Bybit account"
                  className="p-1.5 rounded text-[#8b96a8] hover:text-[#10b981] hover:bg-[#1e222d] cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              )}
            </>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close trade panel"
              className="p-1.5 rounded text-[#8b96a8] hover:text-[#f1f5f9] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Main Scrollable Order Ticket + Risk Calculator */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* Sell / Spread / Buy Dual Header Buttons */}
        <div className="relative grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setSide('Sell')}
            className={`px-3 py-2 rounded-lg text-left transition-all cursor-pointer border ${
              side === 'Sell'
                ? 'bg-rose-600 border-rose-500 text-white shadow-sm'
                : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-rose-500/50'
            }`}
          >
            <div className="text-[11px] opacity-90">Sell</div>
            <div className="font-mono-tabular text-sm font-bold">
              {bidPrice ? formatPrice(bidPrice, priceScale) : '—'}
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSide('Buy')}
            className={`px-3 py-2 rounded-lg text-right transition-all cursor-pointer border ${
              side === 'Buy'
                ? 'bg-emerald-600 border-emerald-500 text-white shadow-sm'
                : 'bg-card border-border text-muted-foreground hover:text-foreground hover:border-emerald-500/50'
            }`}
          >
            <div className="text-[11px] opacity-90">Buy</div>
            <div className="font-mono-tabular text-sm font-bold">
              {askPrice ? formatPrice(askPrice, priceScale) : '—'}
            </div>
          </button>

          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-background border border-border font-mono-tabular text-[10px] text-muted-foreground"
          >
            {spread.toFixed(Math.min(2, priceScale))}
          </span>
        </div>

        {/* Order Type Tabs: Market | Limit | Stop */}
        <div className="grid grid-cols-3 border-b border-border">
          {(['Market', 'Limit', 'Stop'] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => {
                setOrderType(t);
                setError(null);
                if (t === 'Market') {
                  const mkt = (side === 'Buy' ? askPrice : bidPrice) || liveMarkPrice;
                  if (mkt > 0) {
                    const oldEntry = Number(entryPriceStr) || mkt;
                    // Recalibrate TP/SL cleanly around live market price if old Limit levels are now inverted
                    if (tpEnabled && tpStr.trim()) {
                      const oldTp = Number(tpStr);
                      const valid = side === 'Buy' ? oldTp > mkt : oldTp < mkt;
                      if (!valid && Number.isFinite(oldTp) && oldEntry > 0) {
                        const pct = Math.max(0.005, Math.min(0.25, Math.abs(oldTp - oldEntry) / oldEntry));
                        const nextTp = side === 'Buy' ? mkt * (1 + pct) : Math.max(tickSize, mkt * (1 - pct));
                        setTpStr(nextTp.toFixed(priceScale));
                      }
                    }
                    if (slEnabled && slStr.trim()) {
                      const oldSl = Number(slStr);
                      const valid = side === 'Buy' ? oldSl < mkt : oldSl > mkt;
                      if (!valid && Number.isFinite(oldSl) && oldEntry > 0) {
                        const pct = Math.max(0.003, Math.min(0.15, Math.abs(oldSl - oldEntry) / oldEntry));
                        const nextSl = side === 'Buy' ? Math.max(tickSize, mkt * (1 - pct)) : mkt * (1 + pct);
                        setSlStr(nextSl.toFixed(priceScale));
                      }
                    }
                  }
                } else if (!entryPriceStr && liveMarkPrice > 0) {
                  setEntryPriceStr(liveMarkPrice.toFixed(priceScale));
                }
              }}
              className={`py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                orderType === t
                  ? 'border-primary text-foreground'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        {/* Entry Price Input */}
        <Field className="gap-1">
          <FieldLabel htmlFor="tv-trade-price" className="text-[11px] text-muted-foreground">
            {orderType === 'Stop' ? 'Stop trigger price' : 'Price'}
          </FieldLabel>
          <div className="flex items-center bg-background border border-input rounded-md px-2.5 py-1.5 focus-within:border-ring">
            <input
              id="tv-trade-price"
              type="number"
              step="any"
              disabled={orderType === 'Market'}
              value={
                orderType === 'Market'
                  ? effectiveEntry > 0
                    ? effectiveEntry.toFixed(priceScale)
                    : ''
                  : entryPriceStr
              }
              onChange={(e) => setEntryPriceStr(e.target.value)}
              className="w-full bg-transparent text-xs font-mono-tabular text-foreground focus:outline-none disabled:opacity-65"
            />
            <span className="text-[10px] font-mono-tabular text-muted-foreground whitespace-nowrap pl-2">
              {orderType === 'Market'
                ? 'Market'
                : `${side === 'Buy' ? 'Ask' : 'Bid'} ${entryDeltaTicks >= 0 ? '+' : ''}${entryDeltaTicks}`}
            </span>
          </div>
        </Field>

        {/* Risk Calculator Sizing Mode Select */}
        <div className="space-y-1.5" ref={sizingMenuRef}>
          <div className="flex items-center justify-between gap-2">
            <Select
              value={sizingMode}
              onValueChange={(val) => {
                if (val) {
                  handleSelectSizingMode(val as TradeSizingMode);
                  setSizingMenuOpen(false);
                }
              }}
            >
              <SelectTrigger
                size="sm"
                data-testid="sizing-mode-trigger"
                aria-label="Position sizing mode"
                className="h-7 text-xs font-semibold min-w-[138px]"
              >
                <SelectValue>{activeSizingMeta.label}</SelectValue>
              </SelectTrigger>
              <SelectContent data-testid="sizing-mode-menu">
                {SIZING_MODES.map((m) => (
                  <SelectItem key={m.id} value={m.id} className="text-xs">
                    <span className="flex items-center justify-between gap-3 w-full">
                      <span>{m.label}</span>
                      <span className="text-[10px] text-muted-foreground">{m.unitTag}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            <Badge variant="outline" className="text-[10px] font-mono-tabular">
              Lev {leverage}x
            </Badge>
          </div>

          <div className="flex items-center bg-background border border-input rounded-md px-2.5 py-1.5 focus-within:border-ring">
            <input
              type="number"
              step="any"
              aria-label={`Position size in ${activeSizingMeta.label}`}
              data-testid="sizing-value-input"
              value={sizingValueStr}
              onChange={(e) => setSizingValueStr(e.target.value)}
              className="w-full bg-transparent text-xs font-mono-tabular text-foreground focus:outline-none"
            />
            <span className="text-[11px] font-mono-tabular text-muted-foreground whitespace-nowrap pl-2">
              {sizingMode === 'units'
                ? `${riskCalc.marginUsd.toFixed(2)} USD`
                : `${riskCalc.units} ${instrument?.baseCoin ?? 'QTY'}`}
            </span>
          </div>
          {(sizingMode === 'risk_usd' || sizingMode === 'risk_pct_balance') &&
            (!slEnabled || parsedSl === null) && (
              <div className="text-[10px] text-amber-400">
                Enable Stop Loss below to calculate position size from your{' '}
                {sizingMode === 'risk_usd' ? 'USD risk' : '% balance risk'}.
              </div>
            )}

          {/* TradingView-style Quick Risk / Balance Slider */}
          <div className="space-y-1.5 pt-0.5">
            {(() => {
              const isRiskMode = sizingMode === 'risk_pct_balance' || sizingMode === 'risk_usd';
              const sliderMax = isRiskMode ? 10 : 100;
              const sliderStep = isRiskMode ? 0.25 : 1;
              const sliderVal = isRiskMode
                ? Math.min(sliderMax, Math.max(0, riskCalc.riskPctBalance ?? 0))
                : Math.min(sliderMax, Math.max(0, riskCalc.pctBalance));
              const quickStops = isRiskMode ? [0.25, 0.5, 1, 2, 3] : [10, 25, 50, 75, 100];

              const applySliderPct = (pct: number) => {
                if (sizingMode === 'risk_pct_balance') {
                  setSizingValueStr(String(pct));
                } else if (sizingMode === 'risk_usd') {
                  const usd = (accountBalance * pct) / 100;
                  setSizingValueStr(usd > 0 ? usd.toFixed(2) : '0');
                } else if (sizingMode === 'pct_balance') {
                  setSizingValueStr(String(pct));
                } else if (sizingMode === 'usd_margin') {
                  const margin = (accountBalance * pct) / 100;
                  setSizingValueStr(margin > 0 ? margin.toFixed(2) : '0');
                } else if (sizingMode === 'units' && effectiveEntry > 0) {
                  const margin = (accountBalance * pct) / 100;
                  const qty = (margin * leverage) / effectiveEntry;
                  const stepDecimals = Math.max(0, Math.round(-Math.log10(qtyStep || 0.0001)));
                  setSizingValueStr(qty > 0 ? qty.toFixed(Math.min(6, stepDecimals)) : '0');
                }
              };

              return (
                <>
                  <div className="flex items-center gap-2">
                    <Slider
                      min={0}
                      max={sliderMax}
                      step={sliderStep}
                      value={[Number(sliderVal.toFixed(2))]}
                      aria-label={isRiskMode ? 'Risk % of balance slider' : 'Margin % of balance slider'}
                      onValueChange={(val) => {
                        const next = Array.isArray(val) ? val[0] : val;
                        if (typeof next === 'number') applySliderPct(next);
                      }}
                      className="flex-1"
                    />
                    <span className="min-w-[44px] text-right font-mono-tabular text-[10px] px-1.5 py-0.5 rounded bg-background border border-border text-foreground">
                      {sliderVal.toFixed(isRiskMode ? 2 : 0)}%
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {quickStops.map((stop) => (
                      <Button
                        key={stop}
                        type="button"
                        variant={
                          Math.abs(sliderVal - stop) < (isRiskMode ? 0.12 : 1.5)
                            ? 'secondary'
                            : 'outline'
                        }
                        size="xs"
                        onClick={() => applySliderPct(stop)}
                        className="h-6 px-1 font-mono-tabular text-[10px]"
                      >
                        {stop}%
                      </Button>
                    ))}
                  </div>
                </>
              );
            })()}
          </div>

          {/* Account Balance & Leverage Controls (Bybit balance is strictly read-only) */}
          <div className="grid grid-cols-[1fr_92px] gap-2 pt-0.5">
            <div className="flex items-center justify-between bg-background border border-border rounded-md px-2 py-1">
              <span className="text-[10px] text-muted-foreground">
                {brokerMode === 'bybit' ? 'Bybit Bal' : 'Balance'}
              </span>
              {brokerMode === 'paper' ? (
                <input
                  type="number"
                  step="any"
                  aria-label="Account balance USD"
                  value={balanceStr}
                  onChange={(e) => {
                    setBalanceStr(e.target.value);
                    const num = Number(e.target.value);
                    if (Number.isFinite(num) && num >= 0) {
                      setPaperAccount((prev) => ({ ...prev, balanceUsd: num }));
                    }
                  }}
                  className="w-20 bg-transparent text-right text-[11px] font-mono-tabular text-foreground focus:outline-none"
                />
              ) : (
                <span
                  data-testid="bybit-readonly-balance"
                  className="text-right text-[11px] font-mono-tabular font-semibold text-foreground select-text"
                >
                  {status?.connected && dashboard
                    ? `$${liveBybitBalanceUsd.toFixed(2)}`
                    : loading
                      ? 'Loading...'
                      : '—'}
                </span>
              )}
            </div>
            <div className="flex items-center justify-between bg-background border border-border rounded-md px-2 py-1">
              <span className="text-[10px] text-muted-foreground">Lev</span>
              <input
                type="number"
                min={1}
                max={maxLev}
                aria-label="Leverage"
                value={leverage}
                onChange={(e) =>
                  setLeverage(Math.max(1, Math.min(maxLev, Number(e.target.value) || 1)))
                }
                className="w-10 bg-transparent text-right text-[11px] font-mono-tabular text-foreground focus:outline-none"
              />
              <span className="text-[10px] text-muted-foreground">x</span>
            </div>
          </div>

          {brokerMode === 'bybit' && status?.connected && dashboard && (
            <div
              data-testid="bybit-trade-wallet-summary"
              className="grid grid-cols-2 gap-1.5 bg-background border border-primary/25 rounded-lg p-2 font-mono-tabular text-[10.5px]"
            >
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Wallet</span>
                <span className="text-foreground font-semibold">
                  ${liveBybitSummary.walletBalance.toFixed(2)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Equity</span>
                <span className="text-foreground font-bold">
                  ${liveBybitSummary.liveEquity.toFixed(2)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Avail</span>
                <span className="text-foreground">
                  ${liveBybitSummary.availableBalance.toFixed(2)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">Open P&amp;L</span>
                <span
                  className={`font-bold ${
                    liveBybitSummary.liveOpenPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {liveBybitSummary.liveOpenPnl >= 0 ? '+' : ''}$
                  {liveBybitSummary.liveOpenPnl.toFixed(2)}
                </span>
              </div>
            </div>
          )}

          {/* Live Auto-Calculated Position & Risk Summary (Collapsible) */}
          <Collapsible
            open={riskSummaryOpen}
            onOpenChange={setRiskSummaryOpen}
            data-testid="risk-calculator-summary"
            className="bg-background border border-border rounded-lg p-2.5 font-mono-tabular text-[11px]"
          >
            <CollapsibleTrigger className="w-full flex items-center justify-between text-[10.5px] font-sans font-semibold text-muted-foreground hover:text-foreground cursor-pointer">
              <span>
                Position &amp; Risk Breakdown{' '}
                {linkedDrawingSymbol === symbol ? '· Chart Synced' : ''}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${riskSummaryOpen ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-1 pt-2">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Units</span>
                <span className="text-foreground font-semibold">
                  {riskCalc.units} {instrument?.baseCoin ?? ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Order Value</span>
                <span className="text-foreground">${riskCalc.orderValueUsd.toFixed(2)} USD</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">USD Margin ({riskCalc.pctBalance.toFixed(2)}%)</span>
                <span className="text-foreground">${riskCalc.marginUsd.toFixed(2)} USD</span>
              </div>
              {riskCalc.estLiquidationPrice !== null && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Est. Liq. Price</span>
                  <span className="text-primary">
                    {formatPrice(riskCalc.estLiquidationPrice, priceScale)}
                  </span>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-1">
                <span className="text-rose-400">Risk (Entry → SL)</span>
                <span className="text-rose-400 font-bold">
                  {riskCalc.riskUsd !== null
                    ? `-$${riskCalc.riskUsd.toFixed(2)} (${(riskCalc.riskPctBalance ?? 0).toFixed(2)}%)`
                    : 'Set SL'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-emerald-400">Reward (Entry → TP)</span>
                <span className="text-emerald-400 font-bold">
                  {riskCalc.rewardUsd !== null
                    ? `+$${riskCalc.rewardUsd.toFixed(2)} (${(riskCalc.rewardPctBalance ?? 0).toFixed(2)}%)`
                    : 'Set TP'}
                </span>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </div>

        {/* Take Profit, Stop Loss & Freely Changeable Risk/Reward Ratio */}
        <div className="space-y-2.5 pt-1 border-t border-border">
          {/* Take Profit */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="tv-trade-tp" className="text-[11px] font-medium text-foreground">
                Take profit price
              </Label>
              <Switch
                size="sm"
                checked={tpEnabled}
                aria-label="Enable take profit"
                onCheckedChange={(next) => {
                  setTpEnabled(next);
                  if (next && !tpStr.trim() && effectiveEntry > 0) {
                    const parsedSlNum = slEnabled && slStr.trim() ? Number(slStr) : NaN;
                    const riskDist =
                      Number.isFinite(parsedSlNum) && parsedSlNum > 0
                        ? Math.abs(effectiveEntry - parsedSlNum)
                        : effectiveEntry * 0.015;
                    const defaultTp =
                      side === 'Buy'
                        ? effectiveEntry + riskDist * 2
                        : Math.max(tickSize, effectiveEntry - riskDist * 2);
                    setTpStr(defaultTp.toFixed(priceScale));
                  }
                }}
              />
            </div>
            {tpEnabled && (
              <>
                <div
                  className={`flex items-center bg-background border rounded-md px-2.5 py-1.5 ${
                    riskCalc.tpValid
                      ? 'border-input focus-within:border-emerald-500'
                      : 'border-destructive'
                  }`}
                >
                  <input
                    id="tv-trade-tp"
                    type="number"
                    step="any"
                    value={tpStr}
                    onChange={(e) => setTpStr(e.target.value)}
                    placeholder="TP price"
                    className="w-full bg-transparent text-xs font-mono-tabular text-emerald-400 focus:outline-none"
                  />
                  <span className="text-[10px] font-mono-tabular text-muted-foreground whitespace-nowrap pl-2">
                    {riskCalc.tpTicks !== null
                      ? `${riskCalc.tpTicks} ticks (${(riskCalc.tpPct ?? 0).toFixed(2)}%)`
                      : '—'}
                  </span>
                </div>
                {riskCalc.rewardUsd !== null && (
                  <div className="flex items-center justify-between text-[10px] font-mono-tabular px-0.5">
                    <span className={riskCalc.tpValid ? 'text-emerald-400' : 'text-destructive'}>
                      {riskCalc.tpValid
                        ? `Est. Profit +$${riskCalc.rewardUsd.toFixed(2)}`
                        : `TP must be ${side === 'Buy' ? 'above' : 'below'} Entry`}
                    </span>
                    <span className="text-emerald-400/80">
                      +{(riskCalc.rewardPctBalance ?? 0).toFixed(2)}% bal
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Stop Loss */}
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label htmlFor="tv-trade-sl" className="text-[11px] font-medium text-foreground">
                Stop loss price
              </Label>
              <Switch
                size="sm"
                checked={slEnabled}
                aria-label="Enable stop loss"
                onCheckedChange={(next) => {
                  setSlEnabled(next);
                  if (!next && (sizingMode === 'risk_usd' || sizingMode === 'risk_pct_balance')) {
                    setSizingMode('pct_balance');
                    setSizingValueStr('5');
                  } else if (next && !slStr.trim() && effectiveEntry > 0) {
                    const defaultSl =
                      side === 'Buy'
                        ? Math.max(tickSize, effectiveEntry * 0.985)
                        : effectiveEntry * 1.015;
                    setSlStr(defaultSl.toFixed(priceScale));
                  }
                }}
              />
            </div>
            {slEnabled && (
              <>
                <div
                  className={`flex items-center bg-background border rounded-md px-2.5 py-1.5 ${
                    riskCalc.slValid
                      ? 'border-input focus-within:border-destructive'
                      : 'border-destructive'
                  }`}
                >
                  <input
                    id="tv-trade-sl"
                    type="number"
                    step="any"
                    value={slStr}
                    onChange={(e) => setSlStr(e.target.value)}
                    placeholder="SL price"
                    className="w-full bg-transparent text-xs font-mono-tabular text-primary focus:outline-none"
                  />
                  <span className="text-[10px] font-mono-tabular text-muted-foreground whitespace-nowrap pl-2">
                    {riskCalc.slTicks !== null
                      ? `${riskCalc.slTicks} ticks (${(riskCalc.slPct ?? 0).toFixed(2)}%)`
                      : '—'}
                  </span>
                </div>
                {riskCalc.riskUsd !== null && (
                  <div className="flex items-center justify-between text-[10px] font-mono-tabular px-0.5">
                    <span className="text-rose-400">
                      {riskCalc.slValid
                        ? `Est. Loss -$${riskCalc.riskUsd.toFixed(2)}`
                        : `SL must be ${side === 'Buy' ? 'below' : 'above'} Entry`}
                    </span>
                    <span className="text-rose-400/80">
                      -{(riskCalc.riskPctBalance ?? 0).toFixed(2)}% bal
                    </span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Freely Changeable Risk / Reward Ratio (Custom Input + Quick Ratio Presets) */}
          <div className="bg-muted/40 border border-border rounded-md p-2 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <Label htmlFor="tv-trade-rr" className="text-xs text-muted-foreground whitespace-nowrap">
                Risk / Reward
              </Label>
              <div className="flex items-center gap-1 bg-background border border-input focus-within:border-emerald-500 rounded px-2 py-0.5">
                <span className="text-[10px] font-mono-tabular text-muted-foreground">1 :</span>
                <input
                  id="tv-trade-rr"
                  data-testid="trade-panel-rr"
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={customRrInput}
                  onFocus={() => setEditingRr(true)}
                  onBlur={() => setEditingRr(false)}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCustomRrInput(val);
                    const num = Number(val);
                    if (Number.isFinite(num) && num > 0) {
                      applyFreeRiskRewardRatio(num);
                    }
                  }}
                  placeholder="Any"
                  className="w-14 bg-transparent text-right font-mono-tabular text-xs font-bold text-foreground focus:outline-none"
                />
              </div>
            </div>
            <div className="grid grid-cols-5 gap-1">
              {QUICK_RR_PRESETS.map((r) => {
                const isNear =
                  riskCalc.riskReward !== null && Math.abs(riskCalc.riskReward - r) < 0.05;
                return (
                  <Button
                    key={r}
                    type="button"
                    variant={isNear ? 'secondary' : 'outline'}
                    size="xs"
                    onClick={() => applyFreeRiskRewardRatio(r)}
                    className={`h-6 px-1 font-mono-tabular text-[10px] ${
                      isNear ? 'border-emerald-500 text-emerald-400' : ''
                    }`}
                  >
                    1:{r}
                  </Button>
                );
              })}
            </div>
          </div>

          {/* Execution Flags: Reduce-Only, Post-Only (Limit), Trailing SL, & Paper OCO */}
          <div className="space-y-2 pt-0.5">
            <div className="flex flex-wrap items-center justify-between gap-2 py-0.5">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="tv-trade-reduce-only"
                  checked={reduceOnly}
                  onCheckedChange={(checked) => setReduceOnly(Boolean(checked))}
                />
                <Label htmlFor="tv-trade-reduce-only" className="text-[11px] text-muted-foreground cursor-pointer">
                  Reduce Only
                </Label>
              </div>
              {orderType === 'Limit' && (
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="tv-trade-post-only"
                    checked={postOnly}
                    onCheckedChange={(checked) => setPostOnly(Boolean(checked))}
                  />
                  <Label htmlFor="tv-trade-post-only" className="text-[11px] text-muted-foreground cursor-pointer">
                    Post-Only
                  </Label>
                </div>
              )}
            </div>

            {brokerMode === 'paper' && (
              <div className="bg-muted/35 border border-border rounded-md p-2 space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="tv-trade-trailing-sl" className="text-[11px] font-medium text-foreground cursor-pointer">
                    Stepped Trailing SL
                  </Label>
                  <Switch
                    id="tv-trade-trailing-sl"
                    size="sm"
                    checked={trailingEnabled}
                    aria-label="Enable stepped trailing stop loss"
                    onCheckedChange={(next) => {
                      setTrailingEnabled(next);
                      if (next && !trailingDistStr.trim() && effectiveEntry > 0) {
                        const defaultDist = Math.max(tickSize * 5, effectiveEntry * 0.01);
                        setTrailingDistStr(defaultDist.toFixed(priceScale));
                      }
                    }}
                  />
                </div>
                {trailingEnabled && (
                  <div className="grid grid-cols-3 gap-1.5 font-mono-tabular">
                    <label className="space-y-0.5">
                      <span className="block text-[9.5px] text-muted-foreground">Trail Dist</span>
                      <input
                        type="number"
                        step="any"
                        value={trailingDistStr}
                        onChange={(e) => setTrailingDistStr(e.target.value)}
                        placeholder="Dist"
                        aria-label="Trailing stop callback distance"
                        className="w-full bg-background border border-input focus:border-primary rounded px-1.5 py-1 text-[11px] text-foreground focus:outline-none"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="block text-[9.5px] text-muted-foreground">Activation</span>
                      <input
                        type="number"
                        step="any"
                        value={trailingActStr}
                        onChange={(e) => setTrailingActStr(e.target.value)}
                        placeholder="Immediate"
                        aria-label="Trailing stop activation price"
                        className="w-full bg-background border border-input focus:border-primary rounded px-1.5 py-1 text-[11px] text-foreground focus:outline-none"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="block text-[9.5px] text-muted-foreground">Step Size</span>
                      <input
                        type="number"
                        step="any"
                        value={trailingStepStr}
                        onChange={(e) => setTrailingStepStr(e.target.value)}
                        placeholder="Smooth"
                        aria-label="Trailing stop step size"
                        className="w-full bg-background border border-input focus:border-primary rounded px-1.5 py-1 text-[11px] text-foreground focus:outline-none"
                      />
                    </label>
                  </div>
                )}

                {orderType !== 'Market' && (
                  <div className="pt-1.5 border-t border-border/70 space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="tv-trade-oco" className="text-[11px] font-medium text-foreground cursor-pointer">
                        OCO Linked 2nd Order
                      </Label>
                      <Switch
                        id="tv-trade-oco"
                        size="sm"
                        checked={ocoEnabled}
                        aria-label="Enable OCO linked second order"
                        onCheckedChange={(next) => {
                          setOcoEnabled(next);
                          if (next && !ocoPriceStr.trim() && liveMarkPrice > 0) {
                            const suggested =
                              ocoSide === 'Buy'
                                ? liveMarkPrice * 1.01
                                : Math.max(tickSize, liveMarkPrice * 0.99);
                            setOcoPriceStr(suggested.toFixed(priceScale));
                          }
                        }}
                      />
                    </div>
                    {ocoEnabled && (
                      <div className="space-y-1.5 font-mono-tabular">
                        <div className="grid grid-cols-2 gap-1.5">
                          <div className="grid grid-cols-2 gap-1">
                            {(['Buy', 'Sell'] as const).map((s) => (
                              <button
                                key={s}
                                type="button"
                                onClick={() => setOcoSide(s)}
                                className={`py-1 rounded border text-[10px] font-semibold cursor-pointer ${
                                  ocoSide === s
                                    ? s === 'Buy'
                                      ? 'bg-emerald-600/20 border-emerald-500 text-emerald-400'
                                      : 'bg-rose-600/20 border-rose-500 text-rose-400'
                                    : 'bg-background border-border text-muted-foreground'
                                }`}
                              >
                                {s}
                              </button>
                            ))}
                          </div>
                          <div className="grid grid-cols-2 gap-1">
                            {(['Limit', 'Stop'] as const).map((t) => (
                              <button
                                key={t}
                                type="button"
                                onClick={() => setOcoOrderType(t)}
                                className={`py-1 rounded border text-[10px] font-semibold cursor-pointer ${
                                  ocoOrderType === t
                                    ? 'bg-primary/15 border-primary text-primary'
                                    : 'bg-background border-border text-muted-foreground'
                                }`}
                              >
                                {t}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="grid grid-cols-3 gap-1.5">
                          <label className="space-y-0.5">
                            <span className="block text-[9.5px] text-muted-foreground">Leg 2 Px</span>
                            <input
                              type="number"
                              step="any"
                              value={ocoPriceStr}
                              onChange={(e) => setOcoPriceStr(e.target.value)}
                              placeholder="Price"
                              aria-label="OCO second leg price"
                              className="w-full bg-background border border-input focus:border-primary rounded px-1.5 py-1 text-[11px] text-foreground focus:outline-none"
                            />
                          </label>
                          <label className="space-y-0.5">
                            <span className="block text-[9.5px] text-emerald-400">Leg 2 TP</span>
                            <input
                              type="number"
                              step="any"
                              value={ocoTpStr}
                              onChange={(e) => setOcoTpStr(e.target.value)}
                              placeholder="Opt"
                              aria-label="OCO second leg take profit"
                              className="w-full bg-background border border-input focus:border-emerald-500 rounded px-1.5 py-1 text-[11px] text-emerald-400 focus:outline-none"
                            />
                          </label>
                          <label className="space-y-0.5">
                            <span className="block text-[9.5px] text-rose-400">Leg 2 SL</span>
                            <input
                              type="number"
                              step="any"
                              value={ocoSlStr}
                              onChange={(e) => setOcoSlStr(e.target.value)}
                              placeholder="Opt"
                              aria-label="OCO second leg stop loss"
                              className="w-full bg-background border border-input focus:border-rose-500 rounded px-1.5 py-1 text-[11px] text-rose-400 focus:outline-none"
                            />
                          </label>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Sentinel Paper Trading Positions, Pending Orders & History */}
        {brokerMode === 'paper' && (
          <div className="pt-2 border-t border-border space-y-2">
            <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-card border border-border font-mono-tabular">
              <span className="text-muted-foreground">Paper Equity</span>
              <span className="font-bold text-foreground">
                ${(paperAccount.balanceUsd + paperUnrealizedPnl).toFixed(2)}{' '}
                <span
                  className={
                    paperUnrealizedPnl >= 0 ? 'text-emerald-400 text-[10px]' : 'text-rose-400 text-[10px]'
                  }
                >
                  ({paperUnrealizedPnl >= 0 ? '+' : ''}${paperUnrealizedPnl.toFixed(2)})
                </span>
              </span>
            </div>

            <PaperPnlStatsPanel
              history={paperAccount.history}
              unrealizedPnlUsd={paperUnrealizedPnl}
              startingBalanceUsd={paperAccount.startingBalanceUsd}
              openPositionsCount={paperAccount.positions.length}
              variant="mini"
              testId="trade-panel-paper-pnl-stats"
            />

            {paperAccount.positions.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Paper Positions ({paperAccount.positions.length})
                </div>
                {paperAccount.positions.map((pos) => {
                  const mark = resolvePaperPositionMarkPrice(
                    pos,
                    effectivePricesBySymbol,
                    symbol,
                    liveMarkPrice
                  );
                  const posScale =
                    pos.symbol === symbol
                      ? priceScale
                      : pos.entryPrice < 1
                        ? 5
                        : pos.entryPrice < 100
                          ? 3
                          : 2;
                  const pnl = computePaperPositionPnl(pos, mark);
                  const isEditingThis =
                    editingTpSlTarget?.kind === 'position' && editingTpSlTarget.id === pos.id;
                  return (
                    <div
                      key={pos.id}
                      className="bg-card border border-border rounded-lg p-2.5 text-[11px] font-mono-tabular space-y-1.5"
                    >
                      <div className="flex justify-between items-center gap-1.5">
                        <span className="font-bold text-foreground">
                          {pos.symbol} {pos.side === 'Buy' ? 'LONG' : 'SHORT'} {pos.leverage}x
                        </span>
                        <div className="flex items-center gap-1.5">
                          <LivePnlPulseBadge pnlUsd={pnl} showRoi={false} />
                          {onSharePnl && (
                            <button
                              type="button"
                              title="Share PnL Snapshot"
                              aria-label={`Share PnL snapshot for ${pos.symbol}`}
                              onClick={() => {
                                const margin = (pos.entryPrice * pos.qty) / Math.max(1, pos.leverage);
                                const roiPct = margin > 0 ? (pnl / margin) * 100 : 0;
                                onSharePnl({
                                  symbol: pos.symbol,
                                  side: pos.side === 'Buy' ? 'long' : 'short',
                                  isOpen: true,
                                  accountLabel: 'Sentinel Paper',
                                  accountBadge: 'PAPER',
                                  leverage: pos.leverage,
                                  entryPrice: pos.entryPrice,
                                  exitPrice: mark,
                                  roiPct,
                                  pnlUsd: pnl,
                                  openedAtMs: pos.openedAt,
                                });
                              }}
                              className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                            >
                              <Share2 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="flex justify-between items-center text-[10px] text-muted-foreground">
                        <span>
                          {pos.qty} @ {formatPrice(pos.entryPrice, posScale)}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditingThis) {
                                setEditingTpSlTarget(null);
                                setEditTpSlError(null);
                              } else {
                                setEditingTpSlTarget({ kind: 'position', id: pos.id });
                                setEditTpInput(
                                  pos.takeProfit !== null ? pos.takeProfit.toFixed(posScale) : ''
                                );
                                setEditSlInput(
                                  pos.stopLoss !== null ? pos.stopLoss.toFixed(posScale) : ''
                                );
                                setEditTpSlError(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 text-primary hover:underline cursor-pointer"
                          >
                            <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                            <span>
                              {pos.takeProfit !== null || pos.stopLoss !== null
                                ? 'Edit TP/SL'
                                : '+ TP/SL'}
                            </span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditingThis) setEditingTpSlTarget(null);
                              setPaperAccount((prev) =>
                                closePaperPosition(prev, pos.id, mark, 'manual')
                              );
                              setNotice(`Closed paper ${pos.symbol} position.`);
                            }}
                            className="text-rose-400 hover:underline cursor-pointer"
                          >
                            Close Mkt
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                        <span>
                          TP:{' '}
                          <strong className={pos.takeProfit !== null ? 'text-emerald-400' : 'text-muted-foreground/70'}>
                            {pos.takeProfit !== null ? formatPrice(pos.takeProfit, posScale) : 'Not set'}
                          </strong>
                        </span>
                        <span>
                          SL:{' '}
                          <strong className={pos.stopLoss !== null ? 'text-rose-400' : 'text-muted-foreground/70'}>
                            {pos.stopLoss !== null ? formatPrice(pos.stopLoss, posScale) : 'Not set'}
                          </strong>
                          {pos.trailingStop && (
                            <span className="ml-1 px-1 py-0.2 rounded bg-primary/15 text-primary text-[9px]">
                              Trail {pos.trailingStop.callbackDist}
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1 pt-0.5">
                        <span className="text-[9.5px] text-muted-foreground">Scale Out</span>
                        <div className="flex items-center gap-1">
                          {([25, 50, 75] as const).map((pct) => (
                            <button
                              key={pct}
                              type="button"
                              onClick={() => {
                                const instMeta = pos.symbol === symbol ? instrument : undefined;
                                setPaperAccount((prev) =>
                                  closePartialPaperPosition(prev, pos.id, pct, mark, {
                                    qtyStep: instMeta?.qtyStep,
                                    minOrderQty: instMeta?.minOrderQty,
                                  })
                                );
                                setNotice(`Scaled out ${pct}% of ${pos.symbol} paper position.`);
                              }}
                              className="px-1.5 py-0.5 rounded border border-border bg-secondary/70 hover:bg-accent text-[9.5px] font-semibold text-foreground cursor-pointer"
                            >
                              {pct}%
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[9.5px] text-muted-foreground">
                        {pos.orderCreatedAt && pos.orderCreatedAt !== pos.openedAt && (
                          <span>Created: {formatPaperTradeTimestamp(pos.orderCreatedAt, timezone)}</span>
                        )}
                        <span>Entered: {formatPaperTradeTimestamp(pos.openedAt, timezone)}</span>
                      </div>
                      {isEditingThis && (
                        <div className="pt-1.5 border-t border-border space-y-1.5">
                          <div className="grid grid-cols-2 gap-1.5">
                            <label className="space-y-0.5">
                              <span className="block text-[9.5px] text-emerald-400">
                                Take Profit ({pos.side === 'Buy' ? '>' : '<'} {formatPrice(pos.entryPrice, posScale)})
                              </span>
                              <input
                                type="number"
                                step="any"
                                value={editTpInput}
                                onChange={(e) => {
                                  setEditTpInput(e.target.value);
                                  setEditTpSlError(null);
                                }}
                                placeholder="None"
                                className="w-full bg-background border border-input focus:border-emerald-500 rounded-md px-1.5 py-1 text-[11px] text-emerald-400 focus:outline-none"
                              />
                            </label>
                            <label className="space-y-0.5">
                              <span className="block text-[9.5px] text-rose-400">
                                Stop Loss ({pos.side === 'Buy' ? '<' : '>'} {formatPrice(pos.entryPrice, posScale)})
                              </span>
                              <input
                                type="number"
                                step="any"
                                value={editSlInput}
                                onChange={(e) => {
                                  setEditSlInput(e.target.value);
                                  setEditTpSlError(null);
                                }}
                                placeholder="None"
                                className="w-full bg-background border border-input focus:border-rose-500 rounded-md px-1.5 py-1 text-[11px] text-rose-400 focus:outline-none"
                              />
                            </label>
                          </div>
                          {editTpSlError && (
                            <div className="text-[10px] text-rose-400">{editTpSlError}</div>
                          )}
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTpSlTarget(null);
                                setEditTpSlError(null);
                              }}
                              className="px-2 py-0.5 rounded-md text-[10px] text-muted-foreground hover:text-foreground hover:bg-accent border border-border cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const rawTp = editTpInput.trim();
                                const rawSl = editSlInput.trim();
                                const nextTp = rawTp === '' ? null : Number(rawTp);
                                const nextSl = rawSl === '' ? null : Number(rawSl);
                                if (nextTp !== null) {
                                  if (!Number.isFinite(nextTp) || nextTp <= 0) {
                                    setEditTpSlError('Enter a valid Take Profit price.');
                                    return;
                                  }
                                  if (
                                    (pos.side === 'Buy' && nextTp <= pos.entryPrice) ||
                                    (pos.side === 'Sell' && nextTp >= pos.entryPrice)
                                  ) {
                                    setEditTpSlError(
                                      `TP must be ${pos.side === 'Buy' ? 'above' : 'below'} entry (${formatPrice(pos.entryPrice, priceScale)}).`
                                    );
                                    return;
                                  }
                                }
                                if (nextSl !== null) {
                                  if (!Number.isFinite(nextSl) || nextSl <= 0) {
                                    setEditTpSlError('Enter a valid Stop Loss price.');
                                    return;
                                  }
                                  const posMark =
                                    currentPricesBySymbol?.[pos.symbol] ??
                                    (pos.symbol === symbol ? liveMarkPrice : undefined) ??
                                    pos.entryPrice;
                                  const slRef =
                                    pos.side === 'Buy'
                                      ? Math.max(pos.entryPrice, posMark)
                                      : Math.min(pos.entryPrice, posMark);
                                  if (
                                    (pos.side === 'Buy' && nextSl >= slRef) ||
                                    (pos.side === 'Sell' && nextSl <= slRef)
                                  ) {
                                    setEditTpSlError(
                                      `SL must be ${pos.side === 'Buy' ? 'below' : 'above'} ${formatPrice(slRef, priceScale)}.`
                                    );
                                    return;
                                  }
                                }
                                const posLiveMark =
                                  currentPricesBySymbol?.[pos.symbol] ??
                                  (pos.symbol === symbol ? liveMarkPrice : undefined);
                                setPaperAccount((prev) =>
                                  updatePaperPositionLevels(
                                    prev,
                                    pos.id,
                                    {
                                      takeProfit: nextTp,
                                      stopLoss: nextSl,
                                    },
                                    posLiveMark
                                  )
                                );
                                setEditingTpSlTarget(null);
                                setEditTpSlError(null);
                                setNotice(`Updated TP/SL for ${pos.symbol} position.`);
                              }}
                              className="px-2.5 py-0.5 rounded-md text-[10px] font-semibold bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer"
                            >
                              Save TP/SL
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {paperAccount.orders.length > 0 && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <span>Paper Open Orders ({paperAccount.orders.length})</span>
                  {paperAccount.orders.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaperAccount((prev) => cancelAllPaperOrders(prev));
                        setNotice('Canceled all open paper orders.');
                      }}
                      className="text-rose-400 hover:underline cursor-pointer normal-case"
                    >
                      Cancel all
                    </button>
                  )}
                </div>
                {paperAccount.orders.map((ord) => {
                  const isEditingOrd =
                    editingTpSlTarget?.kind === 'order' && editingTpSlTarget.id === ord.id;
                  return (
                    <div
                      key={ord.id}
                      className="bg-card border border-border rounded-lg p-2.5 text-[11px] font-mono-tabular space-y-1"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="truncate text-foreground">
                          {ord.symbol} {ord.side} {ord.orderType} {ord.qty} @{' '}
                          {formatPrice(ord.price, priceScale)}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditingOrd) {
                                setEditingTpSlTarget(null);
                                setEditTpSlError(null);
                              } else {
                                setEditingTpSlTarget({ kind: 'order', id: ord.id });
                                setEditQtyInput(String(ord.qty));
                                setEditTpInput(
                                  ord.takeProfit !== null ? ord.takeProfit.toFixed(priceScale) : ''
                                );
                                setEditSlInput(
                                  ord.stopLoss !== null ? ord.stopLoss.toFixed(priceScale) : ''
                                );
                                setEditTpSlError(null);
                              }
                            }}
                            className="inline-flex items-center gap-0.5 text-[10px] text-primary hover:underline cursor-pointer"
                          >
                            <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                            <span>Edit Qty / TP/SL</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (isEditingOrd) setEditingTpSlTarget(null);
                              setPaperAccount((prev) => cancelPaperOrder(prev, ord.id));
                            }}
                            aria-label={`Cancel paper order ${ord.id}`}
                            className="text-muted-foreground hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                        <span>
                          TP:{' '}
                          <strong className={ord.takeProfit !== null ? 'text-emerald-400' : 'text-muted-foreground/70'}>
                            {ord.takeProfit !== null ? formatPrice(ord.takeProfit, priceScale) : 'Not set'}
                          </strong>
                        </span>
                        <span>
                          SL:{' '}
                          <strong className={ord.stopLoss !== null ? 'text-rose-400' : 'text-muted-foreground/70'}>
                            {ord.stopLoss !== null ? formatPrice(ord.stopLoss, priceScale) : 'Not set'}
                          </strong>
                        </span>
                      </div>
                      <div className="text-[9.5px] text-muted-foreground">
                        Created: {formatPaperTradeTimestamp(ord.createdAt, timezone)}
                      </div>
                      {isEditingOrd && (
                        <div className="pt-1.5 border-t border-border space-y-1.5">
                          <label className="block space-y-0.5">
                            <span className="block text-[9.5px] text-primary">
                              Order Quantity (Qty)
                            </span>
                            <input
                              type="number"
                              step="any"
                              min="0"
                              value={editQtyInput}
                              onChange={(e) => {
                                setEditQtyInput(e.target.value);
                                setEditTpSlError(null);
                              }}
                              placeholder="Order quantity"
                              className="w-full bg-background border border-input focus:border-primary rounded-md px-1.5 py-1 text-[11px] text-foreground focus:outline-none"
                            />
                          </label>
                          <div className="grid grid-cols-2 gap-1.5">
                            <label className="space-y-0.5">
                              <span className="block text-[9.5px] text-emerald-400">
                                Take Profit ({ord.side === 'Buy' ? '>' : '<'} {formatPrice(ord.price, priceScale)})
                              </span>
                              <input
                                type="number"
                                step="any"
                                value={editTpInput}
                                onChange={(e) => {
                                  setEditTpInput(e.target.value);
                                  setEditTpSlError(null);
                                }}
                                placeholder="None"
                                className="w-full bg-background border border-input focus:border-emerald-500 rounded-md px-1.5 py-1 text-[11px] text-emerald-400 focus:outline-none"
                              />
                            </label>
                            <label className="space-y-0.5">
                              <span className="block text-[9.5px] text-rose-400">
                                Stop Loss ({ord.side === 'Buy' ? '<' : '>'} {formatPrice(ord.price, priceScale)})
                              </span>
                              <input
                                type="number"
                                step="any"
                                value={editSlInput}
                                onChange={(e) => {
                                  setEditSlInput(e.target.value);
                                  setEditTpSlError(null);
                                }}
                                placeholder="None"
                                className="w-full bg-background border border-input focus:border-rose-500 rounded-md px-1.5 py-1 text-[11px] text-rose-400 focus:outline-none"
                              />
                            </label>
                          </div>
                          {editTpSlError && (
                            <div className="text-[10px] text-rose-400">{editTpSlError}</div>
                          )}
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTpSlTarget(null);
                                setEditTpSlError(null);
                              }}
                              className="px-2 py-0.5 rounded-md text-[10px] text-muted-foreground hover:text-foreground hover:bg-accent border border-border cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const rawQty = editQtyInput.trim();
                                const nextQty = rawQty === '' ? ord.qty : Number(rawQty);
                                if (!Number.isFinite(nextQty) || nextQty <= 0) {
                                  setEditTpSlError('Enter a valid positive order quantity.');
                                  return;
                                }
                                const rawTp = editTpInput.trim();
                                const rawSl = editSlInput.trim();
                                const nextTp = rawTp === '' ? null : Number(rawTp);
                                const nextSl = rawSl === '' ? null : Number(rawSl);
                                if (nextTp !== null) {
                                  if (!Number.isFinite(nextTp) || nextTp <= 0) {
                                    setEditTpSlError('Enter a valid Take Profit price.');
                                    return;
                                  }
                                  if (
                                    (ord.side === 'Buy' && nextTp <= ord.price) ||
                                    (ord.side === 'Sell' && nextTp >= ord.price)
                                  ) {
                                    setEditTpSlError(
                                      `TP must be ${ord.side === 'Buy' ? 'above' : 'below'} order price (${formatPrice(ord.price, priceScale)}).`
                                    );
                                    return;
                                  }
                                }
                                if (nextSl !== null) {
                                  if (!Number.isFinite(nextSl) || nextSl <= 0) {
                                    setEditTpSlError('Enter a valid Stop Loss price.');
                                    return;
                                  }
                                  if (
                                    (ord.side === 'Buy' && nextSl >= ord.price) ||
                                    (ord.side === 'Sell' && nextSl <= ord.price)
                                  ) {
                                    setEditTpSlError(
                                      `SL must be ${ord.side === 'Buy' ? 'below' : 'above'} order price (${formatPrice(ord.price, priceScale)}).`
                                    );
                                    return;
                                  }
                                }
                                setPaperAccount((prev) =>
                                  updatePaperOrderLevels(prev, ord.id, {
                                    qty: nextQty,
                                    takeProfit: nextTp,
                                    stopLoss: nextSl,
                                  })
                                );
                                setEditingTpSlTarget(null);
                                setEditTpSlError(null);
                                setNotice(`Updated ${ord.symbol} order quantity & levels.`);
                              }}
                              className="px-2.5 py-0.5 rounded-md text-[10px] font-semibold bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer"
                            >
                              Save Order
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {paperAccount.history.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Recent Paper Fills ({paperAccount.history.length})
                </div>
                {paperAccount.history.slice(0, 4).map((tr) => {
                  const createdTs = tr.orderCreatedAt ?? tr.openedAt;
                  const exitLabel = getPaperExitTimingLabel(tr.reason);
                  const exitColorClass =
                    tr.reason === 'take_profit'
                      ? 'text-emerald-400'
                      : tr.reason === 'stop_loss'
                        ? 'text-rose-400'
                        : 'text-foreground/85';
                  return (
                    <div
                      key={tr.id}
                      className="bg-card/80 border border-border rounded-lg px-2.5 py-1.5 space-y-0.5 text-[10px] font-mono-tabular"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-foreground/85">
                          {tr.symbol} {tr.side === 'Buy' ? 'LONG' : 'SHORT'} (
                          {tr.reason.replace('_', ' ').toUpperCase()})
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className={tr.pnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            {tr.pnlUsd >= 0 ? '+' : ''}${tr.pnlUsd.toFixed(2)}
                          </span>
                          {onSharePnl && (
                            <button
                              type="button"
                              title="Share PnL Snapshot"
                              aria-label={`Share PnL snapshot for closed ${tr.symbol} trade`}
                              onClick={() => {
                                const lev = tr.leverage && tr.leverage > 0 ? tr.leverage : 1;
                                const margin = (tr.entryPrice * tr.qty) / lev;
                                const roiPct = margin > 0 ? (tr.pnlUsd / margin) * 100 : 0;
                                onSharePnl({
                                  symbol: tr.symbol,
                                  side: tr.side === 'Buy' ? 'long' : 'short',
                                  isOpen: false,
                                  accountLabel: 'Sentinel Paper',
                                  accountBadge: 'PAPER',
                                  leverage: lev,
                                  entryPrice: tr.entryPrice,
                                  exitPrice: tr.exitPrice,
                                  roiPct,
                                  pnlUsd: tr.pnlUsd,
                                  openedAtMs: tr.openedAt ?? null,
                                  closedAtMs: tr.closedAt,
                                  closeReason: tr.reason,
                                });
                              }}
                              className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                            >
                              <Share2 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[9.5px] text-muted-foreground">
                        <span>Created: {formatPaperTradeTimestamp(createdTs, timezone)}</span>
                        <span>Entered: {formatPaperTradeTimestamp(tr.openedAt, timezone)}</span>
                        <span className={exitColorClass}>
                          {exitLabel}: {formatPaperTradeTimestamp(tr.closedAt, timezone)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Bybit V5 API Key Connection & Live Positions (only when Bybit mode selected) */}
        {brokerMode === 'bybit' && (showApiSection || status?.connected || !status?.connected) && (
          <div className="pt-2 border-t border-border space-y-2.5">
            {!user ? (
              <div className="bg-card border border-border rounded-lg p-3 text-center space-y-2">
                <Lock className="w-4 h-4 text-primary mx-auto" aria-hidden="true" />
                <div className="text-[11px] text-muted-foreground">
                  Sign in to encrypt & connect your Bybit V5 API keys for live execution.
                </div>
                <button
                  type="button"
                  onClick={onOpenAuth}
                  className="w-full py-1.5 rounded-md bg-primary hover:bg-primary/90 text-primary-foreground text-xs font-semibold cursor-pointer"
                >
                  Sign In / Create Account
                </button>
              </div>
            ) : !status?.connected ? (
              <form
                onSubmit={(e) => void handleConnect(e)}
                className="bg-card border border-border rounded-lg p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground min-w-0">
                    <ShieldCheck className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
                    <span className="truncate">Connect {activeBybitName}</span>
                  </div>
                  <span className="text-[9.5px] font-mono-tabular uppercase text-muted-foreground shrink-0">
                    {activeBybitSlot === 'bybit_2' ? 'Account 2' : 'Account 1'}
                  </span>
                </div>

                {/* Network Selector: Mainnet / Demo Trading / Testnet */}
                <RadioGroup
                  value={bybitEnv}
                  onValueChange={(val) => {
                    setBybitEnv(val as BybitAccountEnvironment);
                    setConnectError(null);
                  }}
                  className="grid grid-cols-3 gap-1.5"
                >
                  {(
                    [
                      { id: 'mainnet', label: 'Mainnet' },
                      { id: 'demo', label: 'Demo' },
                      { id: 'testnet', label: 'Testnet' },
                    ] as const
                  ).map((opt) => (
                    <Label
                      key={opt.id}
                      htmlFor={`bybit-env-${opt.id}`}
                      className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer ${
                        bybitEnv === opt.id
                          ? 'bg-primary/15 border-primary text-primary'
                          : 'bg-background border-border text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      <RadioGroupItem id={`bybit-env-${opt.id}`} value={opt.id} className="size-3" />
                      <span>{opt.label}</span>
                    </Label>
                  ))}
                </RadioGroup>

                <Field className="gap-1">
                  <FieldLabel htmlFor="bybit-api-key-input" className="text-[11px]">
                    Bybit API Key
                  </FieldLabel>
                  <Input
                    id="bybit-api-key-input"
                    type="text"
                    required
                    autoComplete="off"
                    spellCheck={false}
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      if (connectError) setConnectError(null);
                    }}
                    placeholder="Bybit API Key"
                    className="h-8 text-xs font-mono-tabular"
                  />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="bybit-api-secret-input" className="text-[11px]">
                    Bybit API Secret
                  </FieldLabel>
                  <div className="relative">
                    <Input
                      id="bybit-api-secret-input"
                      type={showApiSecret ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      spellCheck={false}
                      value={apiSecret}
                      onChange={(e) => {
                        setApiSecret(e.target.value);
                        if (connectError) setConnectError(null);
                      }}
                      placeholder="Bybit API Secret"
                      className="h-8 pr-8 text-xs font-mono-tabular"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiSecret((v) => !v)}
                      aria-label={showApiSecret ? 'Hide API Secret' : 'Show API Secret'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                    >
                      {showApiSecret ? (
                        <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                  <FieldDescription className="text-[10px] leading-snug">
                    Enable Read-Write + Contract Orders &amp; Positions + Wallet Read on Bybit{' '}
                    {bybitEnv === 'demo' ? 'Demo Trading' : bybitEnv === 'testnet' ? 'Testnet' : 'Mainnet'}.
                  </FieldDescription>
                </Field>

                {connectError && (
                  <Alert variant="destructive" className="py-2 px-2.5 text-[11px]">
                    <AlertDescription className="space-y-1.5 text-[11px]">
                      <div>{connectError.message}</div>
                      <div className="flex flex-wrap gap-1.5">
                        {connectError.suggestedEnvironment && (
                          <Button
                            type="button"
                            size="xs"
                            variant="secondary"
                            onClick={() => {
                              setBybitEnv(connectError.suggestedEnvironment!);
                              setConnectError(null);
                              setError(null);
                            }}
                          >
                            Switch to{' '}
                            {connectError.suggestedEnvironment === 'demo'
                              ? 'Demo Trading'
                              : connectError.suggestedEnvironment === 'testnet'
                                ? 'Testnet'
                                : 'Mainnet'}
                          </Button>
                        )}
                        {connectError.needsReauth && (
                          <Button type="button" size="xs" onClick={onOpenAuth}>
                            Sign In Again
                          </Button>
                        )}
                      </div>
                    </AlertDescription>
                  </Alert>
                )}

                <Button
                  type="submit"
                  size="sm"
                  disabled={connecting}
                  className="w-full text-xs font-semibold"
                >
                  {connecting ? 'Verifying...' : 'Verify & Connect'}
                </Button>
              </form>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-card border border-border">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-primary font-semibold truncate">{activeBybitName}</span>
                    <span className="text-emerald-400 font-mono-tabular truncate text-[10px]">
                      {status.apiKeyMask}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-secondary text-[9px] font-semibold uppercase tracking-wide text-foreground shrink-0">
                      {status.environment === 'demo'
                        ? 'DEMO'
                        : status.environment === 'testnet' || status.testnet
                          ? 'TESTNET'
                          : 'MAINNET'}
                    </span>
                  </div>
                  {status.source === 'user' && (
                    <button
                      type="button"
                      onClick={() => void handleDisconnect()}
                      className="inline-flex items-center gap-1 text-rose-400 hover:underline cursor-pointer shrink-0"
                    >
                      <Unplug className="w-3 h-3" aria-hidden="true" />
                      <span>Disconnect</span>
                    </button>
                  )}
                </div>

                {dashboard && dashboard.positions.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Open Positions ({dashboard.positions.length})
                    </div>
                    {dashboard.positions.map((pos) => {
                      const posKey = `${pos.symbol}-${pos.side}`;
                      const posScale = pos.avgPrice < 1 ? 5 : pos.avgPrice < 100 ? 3 : 2;
                      const livePos = computeLiveBybitPositionPnl(
                        pos,
                        effectivePricesBySymbol[pos.symbol]
                      );
                      const isEditingBybit =
                        editingTpSlTarget?.kind === 'bybit_position' &&
                        editingTpSlTarget.id === posKey;
                      return (
                        <div
                          key={posKey}
                          className="bg-card border border-border rounded-lg p-2.5 text-[11px] font-mono-tabular space-y-1"
                        >
                          <div className="flex justify-between items-center gap-1.5">
                            <span className="font-bold text-foreground">
                              {pos.symbol} {pos.side === 'Buy' ? 'LONG' : 'SHORT'} {pos.leverage}x
                            </span>
                            <div className="flex items-center gap-1.5">
                              <LivePnlPulseBadge pnlUsd={livePos.pnlUsd} showRoi={false} />
                              {onSharePnl && (
                                <button
                                  type="button"
                                  title="Share PnL Snapshot"
                                  aria-label={`Share PnL snapshot for ${pos.symbol}`}
                                  onClick={() => {
                                    const envBadge =
                                      status?.environment === 'demo'
                                        ? 'DEMO'
                                        : status?.testnet || status?.environment === 'testnet'
                                          ? 'TESTNET'
                                          : 'LIVE';
                                    const openedAtMs = estimateBybitTradeOpenedAt({
                                      symbol: pos.symbol,
                                      positionSide: pos.side === 'Buy' ? 'Buy' : 'Sell',
                                      endTimeMs: Date.now(),
                                      executions: dashboard?.executions,
                                      fallbackOpenedAtMs: pos.createdTime ?? pos.updatedTime ?? null,
                                    });
                                    onSharePnl({
                                      symbol: pos.symbol,
                                      side: pos.side === 'Buy' ? 'long' : 'short',
                                      isOpen: true,
                                      accountLabel: activeBybitName,
                                      accountBadge: envBadge,
                                      leverage: pos.leverage,
                                      entryPrice: pos.avgPrice,
                                      exitPrice: livePos.markPrice,
                                      roiPct: livePos.roiPct,
                                      pnlUsd: livePos.pnlUsd,
                                      openedAtMs,
                                    });
                                  }}
                                  className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-accent transition-colors cursor-pointer"
                                >
                                  <Share2 className="w-3 h-3" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                            <span>
                              {pos.size} @ {pos.avgPrice}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditingBybit) {
                                    setEditingTpSlTarget(null);
                                    setEditTpSlError(null);
                                  } else {
                                    setEditingTpSlTarget({ kind: 'bybit_position', id: posKey });
                                    setEditTpInput(
                                      pos.takeProfit !== null ? pos.takeProfit.toFixed(posScale) : ''
                                    );
                                    setEditSlInput(
                                      pos.stopLoss !== null ? pos.stopLoss.toFixed(posScale) : ''
                                    );
                                    setEditTpSlError(null);
                                  }
                                }}
                                className="inline-flex items-center gap-0.5 text-primary hover:underline cursor-pointer"
                              >
                                <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                                <span>
                                  {pos.takeProfit !== null || pos.stopLoss !== null
                                    ? 'Edit TP/SL'
                                    : '+ TP/SL'}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleClosePositionMarket(pos.symbol, pos.side, pos.size)
                                }
                                className="text-rose-400 hover:underline cursor-pointer"
                              >
                                Close Mkt
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                            <span>
                              TP:{' '}
                              <strong className={pos.takeProfit !== null ? 'text-emerald-400' : 'text-muted-foreground/70'}>
                                {pos.takeProfit !== null ? formatPrice(pos.takeProfit, posScale) : 'Not set'}
                              </strong>
                            </span>
                            <span>
                              SL:{' '}
                              <strong className={pos.stopLoss !== null ? 'text-rose-400' : 'text-muted-foreground/70'}>
                                {pos.stopLoss !== null ? formatPrice(pos.stopLoss, posScale) : 'Not set'}
                              </strong>
                            </span>
                          </div>
                          {isEditingBybit && (
                            <div className="pt-1.5 border-t border-border space-y-1.5">
                              <div className="grid grid-cols-2 gap-1.5">
                                <label className="space-y-0.5">
                                  <span className="block text-[9.5px] text-emerald-400">
                                    Take Profit ({pos.side === 'Buy' ? '>' : '<'} {formatPrice(pos.avgPrice, posScale)})
                                  </span>
                                  <input
                                    type="number"
                                    step="any"
                                    value={editTpInput}
                                    onChange={(e) => {
                                      setEditTpInput(e.target.value);
                                      setEditTpSlError(null);
                                    }}
                                    placeholder="None"
                                    className="w-full bg-background border border-input focus:border-emerald-500 rounded-md px-1.5 py-1 text-[11px] text-emerald-400 focus:outline-none"
                                  />
                                </label>
                                <label className="space-y-0.5">
                                  <span className="block text-[9.5px] text-rose-400">
                                    Stop Loss ({pos.side === 'Buy' ? '<' : '>'}{' '}
                                    {formatPrice(
                                      pos.side === 'Buy'
                                        ? Math.max(pos.avgPrice, livePos.markPrice)
                                        : Math.min(pos.avgPrice, livePos.markPrice),
                                      posScale
                                    )})
                                  </span>
                                  <input
                                    type="number"
                                    step="any"
                                    value={editSlInput}
                                    onChange={(e) => {
                                      setEditSlInput(e.target.value);
                                      setEditTpSlError(null);
                                    }}
                                    placeholder="None"
                                    className="w-full bg-background border border-input focus:border-rose-500 rounded-md px-1.5 py-1 text-[11px] text-rose-400 focus:outline-none"
                                  />
                                </label>
                              </div>
                              {editTpSlError && (
                                <div className="text-[10px] text-rose-400">{editTpSlError}</div>
                              )}
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={savingBybitTpSl}
                                  onClick={() => {
                                    setEditingTpSlTarget(null);
                                    setEditTpSlError(null);
                                  }}
                                  className="px-2 py-0.5 rounded-md text-[10px] text-muted-foreground hover:text-foreground hover:bg-accent border border-border cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={savingBybitTpSl}
                                  onClick={() => {
                                    void (async () => {
                                      const rawTp = editTpInput.trim();
                                      const rawSl = editSlInput.trim();
                                      const nextTp = rawTp === '' ? null : Number(rawTp);
                                      const nextSl = rawSl === '' ? null : Number(rawSl);
                                      if (nextTp !== null) {
                                        if (!Number.isFinite(nextTp) || nextTp <= 0) {
                                          setEditTpSlError('Enter a valid Take Profit price.');
                                          return;
                                        }
                                        if (
                                          (pos.side === 'Buy' && nextTp <= pos.avgPrice) ||
                                          (pos.side === 'Sell' && nextTp >= pos.avgPrice)
                                        ) {
                                          setEditTpSlError(
                                            `TP must be ${pos.side === 'Buy' ? 'above' : 'below'} entry (${formatPrice(pos.avgPrice, posScale)}).`
                                          );
                                          return;
                                        }
                                      }
                                      if (nextSl !== null) {
                                        if (!Number.isFinite(nextSl) || nextSl <= 0) {
                                          setEditTpSlError('Enter a valid Stop Loss price.');
                                          return;
                                        }
                                        const slRef =
                                          pos.side === 'Buy'
                                            ? Math.max(pos.avgPrice, livePos.markPrice)
                                            : Math.min(pos.avgPrice, livePos.markPrice);
                                        if (
                                          (pos.side === 'Buy' && nextSl >= slRef) ||
                                          (pos.side === 'Sell' && nextSl <= slRef)
                                        ) {
                                          setEditTpSlError(
                                            `SL must be ${pos.side === 'Buy' ? 'below' : 'above'} ${formatPrice(slRef, posScale)}.`
                                          );
                                          return;
                                        }
                                      }
                                      setSavingBybitTpSl(true);
                                      try {
                                        await updateBybitTradingStop({
                                          symbol: pos.symbol,
                                          takeProfit: nextTp,
                                          stopLoss: nextSl,
                                          accountSlot: activeBybitSlot,
                                        });
                                        setEditingTpSlTarget(null);
                                        setEditTpSlError(null);
                                        setNotice(`Updated Bybit TP/SL for ${pos.symbol}.`);
                                        await loadDashboard(activeBybitSlot);
                                      } catch (err) {
                                        setEditTpSlError(
                                          err instanceof Error ? err.message : 'Failed to update Bybit TP/SL'
                                        );
                                      } finally {
                                        setSavingBybitTpSl(false);
                                      }
                                    })();
                                  }}
                                  className="px-2.5 py-0.5 rounded-md text-[10px] font-semibold bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                                >
                                  {savingBybitTpSl ? 'Saving...' : 'Save TP/SL'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {dashboard && dashboard.openOrders.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Open Orders ({dashboard.openOrders.length})
                    </div>
                    {dashboard.openOrders.map((ord) => {
                      const ordScale = ord.price < 0.01 ? 6 : ord.price < 1 ? 5 : ord.price < 100 ? 3 : 2;
                      const isEditingBybitOrder =
                        editingTpSlTarget?.kind === 'bybit_order' &&
                        editingTpSlTarget.id === ord.orderId;
                      return (
                        <div
                          key={ord.orderId}
                          className="bg-card border border-border rounded-lg p-2.5 space-y-1 text-[11px] font-mono-tabular"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-foreground">
                              {ord.symbol} {ord.side} {ord.orderType} {ord.qty} @ {formatPrice(ord.price, ordScale)}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditingBybitOrder) {
                                    setEditingTpSlTarget(null);
                                    setEditTpSlError(null);
                                  } else {
                                    setEditingTpSlTarget({ kind: 'bybit_order', id: ord.orderId });
                                    setEditQtyInput(String(ord.qty));
                                    setEditTpSlError(null);
                                  }
                                }}
                                className="inline-flex items-center gap-0.5 text-[10px] text-primary hover:underline cursor-pointer"
                              >
                                <Pencil className="w-2.5 h-2.5" aria-hidden="true" />
                                <span>Edit Qty</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCancelOrder(ord.symbol, ord.orderId)}
                                aria-label={`Cancel order ${ord.orderId}`}
                                className="text-muted-foreground hover:text-rose-400 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                          {(ord.takeProfit != null || ord.stopLoss != null) && (
                            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                              <span>
                                TP:{' '}
                                <strong className={ord.takeProfit ? 'text-emerald-400' : 'text-muted-foreground/70'}>
                                  {ord.takeProfit ? formatPrice(ord.takeProfit, ordScale) : 'Not set'}
                                </strong>
                              </span>
                              <span>
                                SL:{' '}
                                <strong className={ord.stopLoss ? 'text-rose-400' : 'text-muted-foreground/70'}>
                                  {ord.stopLoss ? formatPrice(ord.stopLoss, ordScale) : 'Not set'}
                                </strong>
                              </span>
                            </div>
                          )}
                          {isEditingBybitOrder && (
                            <div className="pt-1.5 border-t border-border space-y-1.5">
                              <label className="block space-y-0.5">
                                <span className="block text-[9.5px] text-primary">
                                  Order Quantity (Qty)
                                </span>
                                <input
                                  type="number"
                                  step="any"
                                  min="0"
                                  value={editQtyInput}
                                  onChange={(e) => {
                                    setEditQtyInput(e.target.value);
                                    setEditTpSlError(null);
                                  }}
                                  placeholder="Order quantity"
                                  className="w-full bg-background border border-input focus:border-primary rounded-md px-1.5 py-1 text-[11px] text-foreground focus:outline-none"
                                />
                              </label>
                              {editTpSlError && (
                                <div className="text-[10px] text-rose-400">{editTpSlError}</div>
                              )}
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={savingBybitTpSl}
                                  onClick={() => {
                                    setEditingTpSlTarget(null);
                                    setEditTpSlError(null);
                                  }}
                                  className="px-2 py-0.5 rounded-md text-[10px] text-muted-foreground hover:text-foreground hover:bg-accent border border-border cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={savingBybitTpSl}
                                  onClick={() => {
                                    void (async () => {
                                      const nextQty = Number(editQtyInput.trim());
                                      if (!Number.isFinite(nextQty) || nextQty <= 0) {
                                        setEditTpSlError('Enter a valid positive order quantity.');
                                        return;
                                      }
                                      setSavingBybitTpSl(true);
                                      try {
                                        await amendBybitOrder({
                                          symbol: ord.symbol,
                                          orderId: ord.orderId,
                                          qty: nextQty,
                                          accountSlot: activeBybitSlot,
                                        });
                                        setEditingTpSlTarget(null);
                                        setEditTpSlError(null);
                                        setNotice(`Updated Bybit order quantity for ${ord.symbol}.`);
                                        await loadDashboard(activeBybitSlot);
                                      } catch (err) {
                                        setEditTpSlError(
                                          err instanceof Error
                                            ? err.message
                                            : 'Failed to amend Bybit order quantity'
                                        );
                                      } finally {
                                        setSavingBybitTpSl(false);
                                      }
                                    })();
                                  }}
                                  className="px-2.5 py-0.5 rounded-md text-[10px] font-semibold bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50 cursor-pointer"
                                >
                                  {savingBybitTpSl ? 'Saving...' : 'Save Qty'}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

      </div>

      {/* Bottom Sticky Feedback + Submit Action Button (errors & confirmations always visible) */}
      <div className="p-3 border-t border-border bg-card shrink-0 space-y-2">
        {error && (
          <Alert variant="destructive" className="py-1.5 px-2.5 text-[11px]">
            <AlertDescription className="text-[11px]">{error}</AlertDescription>
          </Alert>
        )}
        {notice && !error && (
          <Alert className="py-1.5 px-2.5 border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
            <AlertDescription className="text-[11px] text-emerald-400">{notice}</AlertDescription>
          </Alert>
        )}
        <button
          type="button"
          data-testid="trade-submit-btn"
          disabled={submitting}
          onClick={() => void handleSubmitOrder()}
          className={`w-full py-2.5 px-3 rounded-lg text-white font-semibold transition-colors disabled:opacity-50 cursor-pointer flex flex-col items-center justify-center leading-tight ${
            side === 'Buy'
              ? 'bg-emerald-600 hover:bg-emerald-500'
              : 'bg-rose-600 hover:bg-rose-500'
          }`}
        >
          <span className="text-xs font-bold">
            {submitting
              ? 'Submitting...'
              : `${brokerMode === 'paper' ? 'Paper ' : ''}${side === 'Buy' ? 'Buy' : 'Sell'}`}
          </span>
          <span className="text-[10px] font-mono-tabular opacity-90">
            {riskCalc.units} {isCryptocapUsdtD(symbol) ? symbol : `${symbol}.P`} @{' '}
            {effectiveEntry > 0 ? formatPrice(effectiveEntry, priceScale) : '—'}{' '}
            {orderType.toUpperCase()}
          </span>
        </button>
      </div>
    </div>
  );
});
