export type SmcSentinelTimeframe =
  | '15m'
  | '30m'
  | '1H'
  | '2H'
  | '4H'
  | '6H'
  | '12H'
  | '1D'
  | '1W'
  | 'M';

export const SMC_SENTINEL_TIMEFRAMES: readonly SmcSentinelTimeframe[] = [
  '15m',
  '30m',
  '1H',
  '2H',
  '4H',
  '6H',
  '12H',
  '1D',
  '1W',
  'M',
] as const;

export type SmcEventGroupId =
  | 'market_structure'
  | 'fvg'
  | 'mtf_strategies'
  | 'rsi'
  | 'ema'
  | 'ob'
  | 'fib'
  | 'three_drive';

export interface SmcEventDefinition {
  id: string;
  label: string;
  shortLabel: string;
  group: SmcEventGroupId;
  description: string;
}

export interface SmcEventGroupDefinition {
  id: SmcEventGroupId;
  glyph: string;
  label: string;
  accent: string;
  events: SmcEventDefinition[];
}

export const SMC_EVENT_GROUPS: readonly SmcEventGroupDefinition[] = [
  {
    id: 'market_structure',
    glyph: '⌗',
    label: 'MARKET STRUCTURE',
    accent: '#00e0ff',
    events: [
      {
        id: 'internal_bos_first',
        label: 'Internal 1st BOS',
        shortLabel: 'Internal 1st BOS',
        group: 'market_structure',
        description: 'First internal Break of Structure immediately following an internal CHoCH.',
      },
      {
        id: 'internal_bos',
        label: 'Internal BOS',
        shortLabel: 'Internal BOS',
        group: 'market_structure',
        description: 'Internal continuation Break of Structure (internal_len=5, excluding swing pivot).',
      },
      {
        id: 'internal_choch',
        label: 'Internal CHoCH',
        shortLabel: 'Internal CHoCH',
        group: 'market_structure',
        description: 'Internal Change of Character signalling a short-term structural shift.',
      },
      {
        id: 'swing_bos_first',
        label: 'Swing 1st BOS',
        shortLabel: 'Swing 1st BOS',
        group: 'market_structure',
        description: 'First major swing BOS confirming trend continuation after a Swing CHoCH.',
      },
      {
        id: 'swing_bos',
        label: 'Swing BOS',
        shortLabel: 'Swing BOS',
        group: 'market_structure',
        description: 'Major swing Break of Structure (swing_len=50).',
      },
      {
        id: 'swing_choch',
        label: 'Swing CHoCH',
        shortLabel: 'Swing CHoCH',
        group: 'market_structure',
        description: 'Major swing Change of Character reversing primary trend bias.',
      },
      {
        id: 'liquidity_sweep',
        label: 'Liquidity Sweep (LS)',
        shortLabel: 'LS',
        group: 'market_structure',
        description: 'Long-wick sweep above/below local high/low followed by immediate reversal close.',
      },
    ],
  },
  {
    id: 'fvg',
    glyph: '◇',
    label: 'FVG',
    accent: '#00e0ff',
    events: [
      {
        id: 'fvg_tap',
        label: 'FVG tap',
        shortLabel: 'FVG tap',
        group: 'fvg',
        description: 'Price wicks into an unmitigated auto-threshold Fair Value Gap for the first time.',
      },
      {
        id: 'fvg_formed',
        label: 'New FVG',
        shortLabel: 'New FVG',
        group: 'fvg',
        description: 'Fresh 3-candle Fair Value Gap exceeding 2x cumulative average impulse delta.',
      },
    ],
  },
  {
    id: 'mtf_strategies',
    glyph: '⟐',
    label: 'MTF STRATEGIES',
    accent: '#8b5cf6',
    events: [
      {
        id: 'htf_fvg_dtap',
        label: 'HTF FVG D-Tap',
        shortLabel: 'HTF FVG D-Tap',
        group: 'mtf_strategies',
        description: '1st HTF candle taps FVG, next HTF candle sweeps its H/L, then LTF CHoCH or CISD confirms.',
      },
      {
        id: 'htf_gap_dtap',
        label: 'HTF Gap D-Tap',
        shortLabel: 'HTF Gap D-Tap',
        group: 'mtf_strategies',
        description: 'HTF open/liquidity gap double-tap sweep with LTF displacement shift.',
      },
      {
        id: 'mtf_event_1',
        label: 'MTF Event 1 (Core)',
        shortLabel: 'MTF Event 1',
        group: 'mtf_strategies',
        description: '8-stage Core MTF SMC strategy (4H→15m, 1D→1H, 1W→4H, M→1D) with 1:2.1+ R:R.',
      },
      {
        id: 'mtf_ote',
        label: 'MTF OTE',
        shortLabel: 'MTF OTE',
        group: 'mtf_strategies',
        description: 'HTF 61.8%–79% Optimal Trade Entry zone retracement paired with LTF shift.',
      },
      {
        id: 'mtf_pd_sweep',
        label: 'PD Sweep (MTF)',
        shortLabel: 'PD Sweep',
        group: 'mtf_strategies',
        description: 'Previous Day High/Low liquidity sweep confirmed by LTF CHoCH/CISD.',
      },
      {
        id: 'mtf_pm_sweep',
        label: 'PM Sweep (MTF)',
        shortLabel: 'PM Sweep',
        group: 'mtf_strategies',
        description: 'Previous Month High/Low sweep with lower-timeframe reversal confirmation.',
      },
      {
        id: 'mtf_pw_sweep',
        label: 'PW Sweep (MTF)',
        shortLabel: 'PW Sweep',
        group: 'mtf_strategies',
        description: 'Previous Week High/Low sweep confirmed on lower timeframe.',
      },
    ],
  },
  {
    id: 'rsi',
    glyph: '∿',
    label: 'RSI',
    accent: '#00ff9d',
    events: [
      {
        id: 'rsi_down',
        label: 'RSI Down',
        shortLabel: 'RSI Down',
        group: 'rsi',
        description: 'Wilder RSI-14 crosses below 40 after previously trading above 60.',
      },
      {
        id: 'rsi_up',
        label: 'RSI Up',
        shortLabel: 'RSI Up',
        group: 'rsi',
        description: 'Wilder RSI-14 crosses above 60 after previously trading below 40.',
      },
    ],
  },
  {
    id: 'ema',
    glyph: 'Λ',
    label: 'EMA',
    accent: '#38bdf8',
    events: [
      {
        id: 'ema_bear',
        label: 'EMA Bear (20/200)',
        shortLabel: 'EMA Bear',
        group: 'ema',
        description: 'Fast EMA 20 crosses below Slow EMA 200.',
      },
      {
        id: 'ema_bull',
        label: 'EMA Bull (20/200)',
        shortLabel: 'EMA Bull',
        group: 'ema',
        description: 'Fast EMA 20 crosses above Slow EMA 200.',
      },
      {
        id: 'ema_cross_down',
        label: 'EMA200 Cross Down',
        shortLabel: 'EMA200 Down',
        group: 'ema',
        description: 'Candle closes below the 200 EMA from above.',
      },
      {
        id: 'ema_cross_up',
        label: 'EMA200 Cross Up',
        shortLabel: 'EMA200 Up',
        group: 'ema',
        description: 'Candle closes above the 200 EMA from below.',
      },
      {
        id: 'ema_touch',
        label: 'EMA200 Touch',
        shortLabel: 'EMA200 Touch',
        group: 'ema',
        description: 'Candle range touches or retests the 200 EMA dynamic level.',
      },
    ],
  },
  {
    id: 'ob',
    glyph: '⬡',
    label: 'OB',
    accent: '#f5bf35',
    events: [
      {
        id: 'internal_ob_tap',
        label: 'Internal OB tap',
        shortLabel: 'Internal OB tap',
        group: 'ob',
        description: 'Price taps one of the latest 5 unmitigated internal Order Blocks (hold mode).',
      },
      {
        id: 'internal_ob_tap_bos',
        label: 'Internal OB tap · BOS',
        shortLabel: 'OB tap · BOS',
        group: 'ob',
        description: 'Price taps an internal Order Block originated by a continuation BOS.',
      },
      {
        id: 'internal_ob_tap_choch',
        label: 'Internal OB tap · CHoCH',
        shortLabel: 'OB tap · CHoCH',
        group: 'ob',
        description: 'Price taps an internal Order Block originated by a reversal CHoCH.',
      },
    ],
  },
  {
    id: 'fib',
    glyph: '◈',
    label: 'FIB',
    accent: '#a78bfa',
    events: [
      {
        id: 'fib_tap_50',
        label: 'Fib 50 tap',
        shortLabel: 'Fib 50',
        group: 'fib',
        description: 'Retracement tap of the 0.50 equilibrium level of the latest swing wave.',
      },
      {
        id: 'fib_tap_62',
        label: 'Fib 62 tap',
        shortLabel: 'Fib 62',
        group: 'fib',
        description: 'Retracement tap of the 0.618 golden pocket ratio.',
      },
      {
        id: 'fib_tap_71',
        label: 'Fib 71 tap',
        shortLabel: 'Fib 71',
        group: 'fib',
        description: 'Retracement tap of the 0.705 institutional OTE sweet spot.',
      },
      {
        id: 'fib_tap_79',
        label: 'Fib 79 tap',
        shortLabel: 'Fib 79',
        group: 'fib',
        description: 'Deep retracement tap of the 0.786 OTE boundary.',
      },
      {
        id: 'fib_zone',
        label: 'Fib 62–79 zone',
        shortLabel: 'Fib 62–79',
        group: 'fib',
        description: 'Candle enters the 0.618–0.786 Optimal Trade Entry zone.',
      },
    ],
  },
  {
    id: 'three_drive',
    glyph: '⇉',
    label: '3 DRIVE',
    accent: '#ff4d6d',
    events: [
      {
        id: 'three_drive',
        label: '3 Drive (3 push)',
        shortLabel: '3 Drive',
        group: 'three_drive',
        description: 'Three consecutive symmetrical pushes into exhaustion liquidity.',
      },
      {
        id: 'three_drive_rsi',
        label: '3 Drive + RSI divergence',
        shortLabel: '3 Drive + RSI',
        group: 'three_drive',
        description: 'Three Drive exhaustion pattern confirmed by regular RSI-14 divergence.',
      },
    ],
  },
] as const;

export const ALL_SMC_EVENTS_MAP: Record<string, SmcEventDefinition> = Object.fromEntries(
  SMC_EVENT_GROUPS.flatMap((g) => g.events.map((ev) => [ev.id, ev]))
);

export type SmcCombineMode = 'all' | 'any';
export type SmcTrendFilter = 'any' | 'strong_65' | 'htf_aligned';
export type SmcDirection = 'bullish' | 'bearish';

export interface SmcSentinelAlertRule {
  id: string;
  name: string;
  enabled: boolean;
  timeframes: SmcSentinelTimeframe[];
  events: string[];
  combine: SmcCombineMode;
  directions: SmcDirection[];
  trendFilter: SmcTrendFilter;
  /** Empty array = all pairs on the Separate Alerts Watchlist */
  symbols: string[];
  updatedAt: number;
}

/** Exact 72 Bybit USDT linear perpetual pairs from user's config.yaml (SEPARATE from Charts Watchlist) */
export const DEFAULT_ALERTS_WATCHLIST: string[] = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'AAVEUSDT',
  'ARUSDT',
  'AVAXUSDT',
  'AUCTIONUSDT',
  'ATOMUSDT',
  'AXSUSDT',
  'ADAUSDT',
  'BANANAUSDT',
  'BCHUSDT',
  'BSVUSDT',
  'CAKEUSDT',
  'COMPUSDT',
  'CVXUSDT',
  'DASHUSDT',
  'DOTUSDT',
  'DOGEUSDT',
  'ETCUSDT',
  'EGLDUSDT',
  'ENSUSDT',
  'FILUSDT',
  'GMXUSDT',
  'GASUSDT',
  'GRAMUSDT',
  'GRASSUSDT',
  'HYPEUSDT',
  'ILVUSDT',
  'INJUSDT',
  'HBARUSDT',
  'ICPUSDT',
  'KSMUSDT',
  'LINKUSDT',
  'LPTUSDT',
  'LTCUSDT',
  'LITUSDT',
  'MOVRUSDT',
  'METISUSDT',
  'NMRUSDT',
  'NEARUSDT',
  'NEOUSDT',
  'ORDIUSDT',
  'OPUSDT',
  'PENDLEUSDT',
  'QNTUSDT',
  'RENDERUSDT',
  'RIVERUSDT',
  'RPLUSDT',
  'RAYDIUMUSDT',
  'SSVUSDT',
  'SUIUSDT',
  'SHIB1000USDT',
  'TAOUSDT',
  'TRUMPUSDT',
  'TRXUSDT',
  'TRBUSDT',
  '1000TURBOUSDT',
  'TIAUSDT',
  'UNIUSDT',
  'XRPUSDT',
  'XMRUSDT',
  'XVSUSDT',
  'ZECUSDT',
  'ZENUSDT',
  'VVVUSDT',
  'ASTERUSDT',
  'FLUIDUSDT',
  'API3USDT',
  '1000FLOKIUSDT',
  'WLDUSDT',
];

export const DEFAULT_SMC_SENTINEL_RULES: SmcSentinelAlertRule[] = [
  {
    id: 'smc-rule-fvg-htf',
    name: 'FVG taps on HTFs',
    enabled: true,
    timeframes: ['4H', '1D', '1W', 'M'],
    events: ['fvg_tap'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now() - 3600_000,
  },
  {
    id: 'smc-rule-15m-cb-rsi',
    name: '15m C/B wt Rsi',
    enabled: true,
    timeframes: ['15m'],
    events: ['internal_choch', 'internal_bos_first', 'rsi_up', 'rsi_down'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now() - 7200_000,
  },
  {
    id: 'smc-rule-wd41-cb-rsi',
    name: 'WD41 C/B + Rsi',
    enabled: true,
    timeframes: ['1H', '4H', '1D', '1W'],
    events: ['internal_choch', 'internal_bos', 'rsi_up', 'rsi_down'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    updatedAt: Date.now() - 10800_000,
  },
  {
    id: 'smc-rule-htf-fvg-dtap',
    name: 'HTF FVG D-Tap (MTF)',
    enabled: true,
    timeframes: ['15m', '1H', '4H', '1D'],
    events: ['htf_fvg_dtap'],
    combine: 'any',
    directions: ['bullish', 'bearish'],
    trendFilter: 'htf_aligned',
    symbols: [],
    updatedAt: Date.now() - 14400_000,
  },
];

const RULES_STORAGE_KEY = 'sentinel_smc_event_rules_v1';
const ALERTS_WATCHLIST_STORAGE_KEY = 'sentinel_smc_alerts_watchlist_v1';

export function loadSmcSentinelRules(): SmcSentinelAlertRule[] {
  try {
    const raw = localStorage.getItem(RULES_STORAGE_KEY);
    if (!raw) return DEFAULT_SMC_SENTINEL_RULES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_SMC_SENTINEL_RULES;
}

export function saveSmcSentinelRules(rules: SmcSentinelAlertRule[]): void {
  try {
    localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(rules));
  } catch {
    // Ignore storage errors
  }
}

export function loadAlertsWatchlist(): string[] {
  try {
    const raw = localStorage.getItem(ALERTS_WATCHLIST_STORAGE_KEY);
    if (!raw) return [...DEFAULT_ALERTS_WATCHLIST];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const cleaned = parsed
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().toUpperCase());
      return cleaned.length > 0 ? Array.from(new Set(cleaned)) : [...DEFAULT_ALERTS_WATCHLIST];
    }
  } catch {
    // Ignore storage errors
  }
  return [...DEFAULT_ALERTS_WATCHLIST];
}

export function saveAlertsWatchlist(symbols: string[]): void {
  try {
    localStorage.setItem(ALERTS_WATCHLIST_STORAGE_KEY, JSON.stringify(symbols));
  } catch {
    // Ignore storage errors
  }
}

export function describeSmcRule(rule: SmcSentinelAlertRule, watchlistCount: number): string {
  const tfText =
    rule.timeframes.length > 0 ? rule.timeframes.join(' or ') : 'any timeframe';
  const dirText =
    rule.directions.length === 2
      ? 'a bullish or bearish'
      : rule.directions[0] === 'bullish'
        ? 'a bullish'
        : 'a bearish';
  const evNames = rule.events
    .map((id) => ALL_SMC_EVENTS_MAP[id]?.label ?? id)
    .slice(0, 4);
  const evText =
    evNames.length === 0
      ? 'selected SMC conditions'
      : evNames.length === 1
        ? evNames[0]
        : `${evNames.join(', ')}${rule.events.length > 4 ? ` +${rule.events.length - 4}` : ''}`;
  const combineText =
    rule.combine === 'all' ? 'happen together on the same candle' : 'fire individually';
  const pairScope =
    rule.symbols.length === 0
      ? `all ${watchlistCount} on your alerts watchlist`
      : `${rule.symbols.length} selected alert pair${rule.symbols.length === 1 ? '' : 's'}`;

  return `Fires on the ${tfText} chart when ${dirText} ${evText} ${combineText}. Pairs: ${pairScope}.`;
}
