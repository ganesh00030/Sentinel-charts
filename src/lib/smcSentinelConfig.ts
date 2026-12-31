import {
  DEFAULT_ALERT_CHANNELS,
  DEFAULT_WATCHLIST_SYMBOLS,
  type AlertChannel,
  type SmcCombineMode,
  type SmcDirection,
  type SmcSentinelAlertRule,
  type SmcSentinelTimeframe,
  type SmcTrendFilter,
} from '../../shared/types.ts';

export type {
  SmcCombineMode,
  SmcDirection,
  SmcSentinelAlertRule,
  SmcSentinelTimeframe,
  SmcTrendFilter,
};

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
      {
        id: 'cisd',
        label: 'CISD',
        shortLabel: 'CISD',
        group: 'market_structure',
        description:
          'ICT Change in State of Delivery: decisive candle body close beyond the open of the preceding opposing delivery sequence.',
      },
      {
        id: 'cisd_after_sweep',
        label: 'CISD after Liquidity Sweep',
        shortLabel: 'CISD + Sweep',
        group: 'market_structure',
        description: 'Confirmed CISD occurring within 0–8 closed candles after a matching-direction liquidity sweep.',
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
        description:
          '1st HTF candle taps FVG, next HTF candle sweeps its H/L, triggers on LTF CHoCH or CISD. Select LTF (15m→4H, 1H→1D, 4H→1W, 1D→M).',
      },
      {
        id: 'htf_gap_dtap',
        label: 'HTF Gap D-Tap',
        shortLabel: 'HTF Gap D-Tap',
        group: 'mtf_strategies',
        description:
          'HTF open/liquidity gap double-tap sweep confirmed on LTF CHoCH or CISD. Select LTF (15m→4H, 1H→1D, 4H→1W, 1D→M).',
      },
      {
        id: 'mtf_event_1',
        label: 'MTF Event 1 (Core)',
        shortLabel: 'MTF Event 1',
        group: 'mtf_strategies',
        description: 'Core MTF SMC setup (15m→4H, 1H→1D, 4H→1W, 1D→M) confirmed on LTF CHoCH or CISD.',
      },
      {
        id: 'mtf_ote',
        label: 'MTF OTE',
        shortLabel: 'MTF OTE',
        group: 'mtf_strategies',
        description:
          'HTF 61.8%–79% Optimal Trade Entry retracement confirmed on LTF CHoCH or CISD. Select LTF (15m→4H, 1H→1D, 4H→1W, 1D→M).',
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
      {
        id: 'rsi_div_structure_rsi',
        label: 'RSI Div + CH/BOS + RSI Up/Down',
        shortLabel: 'RSI Div+BOS',
        group: 'rsi',
        description:
          'Confirmed Regular RSI-14 divergence followed later by Internal CHoCH / 1st BOS / BOS plus RSI Up/Down (60/40 cross). Fires on the structure-break candle close.',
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
      {
        id: 'ema_rsi_trend',
        label: 'EMA 20/50/200 + RSI Trend',
        shortLabel: 'EMA 20/50/200',
        group: 'ema',
        description:
          'Single-TF closed-candle signal: EMA 20 > 50, close > EMA 200, RSI(14) crosses up through 48 on bullish close (inverse for bearish).',
      },
      {
        id: 'ema_above_200',
        label: 'Price Above EMA 200',
        shortLabel: 'Above EMA200',
        group: 'ema',
        description: 'Confirmed candle closes strictly above the 200 EMA (bullish regime filter).',
      },
      {
        id: 'ema_below_200',
        label: 'Price Below EMA 200',
        shortLabel: 'Below EMA200',
        group: 'ema',
        description: 'Confirmed candle closes strictly below the 200 EMA (bearish regime filter).',
      },
      {
        id: 'ema_above_20_50',
        label: 'Price Above EMA 20 + EMA 50',
        shortLabel: 'Above EMA 20+50',
        group: 'ema',
        description: 'Confirmed candle closes strictly above both the 20 EMA and 50 EMA.',
      },
      {
        id: 'ema_below_20_50',
        label: 'Price Below EMA 20 + EMA 50',
        shortLabel: 'Below EMA 20+50',
        group: 'ema',
        description: 'Confirmed candle closes strictly below both the 20 EMA and 50 EMA.',
      },
    ],
  },
  {
    id: 'ob',
    glyph: '⬡',
    label: 'OB',
    accent: '#00e0ff',
    events: [
      {
        id: 'internal_ob_tap',
        label: 'OB tap',
        shortLabel: 'OB tap',
        group: 'ob',
        description: 'Single-TF tap of one of the latest 5 unmitigated internal Order Blocks (hold mode).',
      },
      {
        id: 'internal_ob_tap_cisd',
        label: 'OB tap CISD',
        shortLabel: 'OB tap CISD',
        group: 'ob',
        description:
          'Single-TF Order Block tap followed by a sharp CISD reversal candle close while holding the OB.',
      },
      {
        id: 'internal_ob_tap_bos',
        label: 'OB tap · BOS',
        shortLabel: 'OB tap · BOS',
        group: 'ob',
        description: 'Price taps an internal Order Block originated by a continuation BOS.',
      },
      {
        id: 'internal_ob_tap_choch',
        label: 'OB tap · CHoCH',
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
      {
        id: 'fib_zone_reversal',
        label: 'Fib 62–79 · Sharp Reversal',
        shortLabel: 'Fib 62–79 Rev',
        group: 'fib',
        description:
          'Single-timeframe tap of the 0.618–0.786 Fib zone followed by a sharp CHoCH or CISD reversal.',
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
        label: '3 Drive',
        shortLabel: '3 Drive',
        group: 'three_drive',
        description:
          'Single-TF 3-Drive exhaustion followed by a sharp CHoCH or CISD reversal candle close.',
      },
      {
        id: 'three_drive_rsi',
        label: '3 Drive RSI',
        shortLabel: '3 Drive RSI',
        group: 'three_drive',
        description:
          'Single-TF 3-Drive with Wilder RSI-14 divergence followed by a sharp CHoCH or CISD reversal candle close.',
      },
    ],
  },
] as const;

export const ALL_SMC_EVENTS_MAP: Record<string, SmcEventDefinition> = Object.fromEntries(
  SMC_EVENT_GROUPS.flatMap((g) => g.events.map((ev) => [ev.id, ev]))
);

export const SMC_JSON_REPLACEMENT_EPOCH = '2026-12-23-json-13-v1';

/** Exact 76 Bybit USDT linear perpetual pairs from the canonical alerts JSON */
export const DEFAULT_ALERTS_WATCHLIST: string[] = [...DEFAULT_WATCHLIST_SYMBOLS];

export const DEFAULT_SMC_SENTINEL_RULES: SmcSentinelAlertRule[] = [
  {
    id: 'smc-rule-1797618363376',
    name: 'Ema Rsi',
    enabled: true,
    timeframes: ['1H', '4H', '15m', '1D'],
    events: ['ema_rsi_trend'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1797620599369,
  },
  {
    id: 'al_fib_6279_rev',
    name: 'Fib  V ch/csd',
    enabled: true,
    timeframes: ['15m', '1H', '4H', '1D'],
    events: ['fib_zone_reversal'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1797262868658,
  },
  {
    id: 'smc-rule-1797187300790',
    name: 'D41 $$$ + csd',
    enabled: true,
    timeframes: ['1H', '4H', '1D', '15m'],
    events: ['cisd_after_sweep'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1797527648316,
  },
  {
    id: 'c5c0af6e',
    name: 'FVG taps on HTFs',
    enabled: false,
    timeframes: ['4H', '1D', '1W', 'M'],
    events: ['fvg_tap'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1797262181398,
  },
  {
    id: 'f2cqr8vy',
    name: '115m C/B vt Rsi',
    enabled: true,
    timeframes: ['15m', '1H'],
    events: ['internal_choch', 'rsi_up', 'rsi_down', 'internal_bos', 'internal_bos_first'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'strong_65',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1797262225605,
  },
  {
    id: '6dc7fef7',
    name: 'WD4 C/B + Rsi',
    enabled: true,
    timeframes: ['4H', '1D', '1W'],
    events: ['internal_choch', 'internal_bos', 'internal_bos_first', 'rsi_down', 'rsi_up'],
    combine: 'any',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1797273193843,
  },
  {
    id: '4jxbizwm',
    name: 'OB Tap + ch/csd',
    enabled: true,
    timeframes: ['4H', '1D', '1W', '1H', '15m'],
    events: ['internal_ob_tap_cisd'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1797262962702,
  },
  {
    id: 'fbmibhbd',
    name: '4115  1st bos only',
    enabled: true,
    timeframes: ['15m', '1H', '4H'],
    events: ['internal_bos_first'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1797185217385,
  },
  {
    id: 'mxauoet1',
    name: 'WD4115 3drv',
    enabled: true,
    timeframes: ['15m', '1H', '4H', '1D', '1W'],
    events: ['three_drive_rsi', 'three_drive'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1797262449702,
  },
  {
    id: 'al_mwpz4uyg',
    name: 'P-DWM swp',
    enabled: true,
    timeframes: ['1D', '1W', 'M'],
    events: ['mtf_pd_sweep', 'mtf_pw_sweep', 'mtf_pm_sweep'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1795896314680,
  },
  {
    id: 'al_mwpz6ii5',
    name: 'HTF fvg D-tap',
    enabled: true,
    timeframes: ['4H', '1D', '15m', '1H'],
    events: ['htf_fvg_dtap'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1797262716840,
  },
  {
    id: 'al_mwpz7az0',
    name: 'MTF core',
    enabled: true,
    timeframes: ['15m', '1H', '4H', '1D'],
    events: ['mtf_event_1'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1795896314678,
  },
  {
    id: 'al_mwpz86kd',
    name: 'MTF OTE',
    enabled: true,
    timeframes: ['15m', '1H', '4H', '1D'],
    events: ['mtf_ote'],
    combine: 'all',
    directions: ['bullish', 'bearish'],
    trendFilter: 'any',
    symbols: [],
    channels: ['in_app', 'telegram', 'fcm'],
    updatedAt: 1795896314677,
  },
];

/** Exact LTF (selected in rule) -> HTF (automatically evaluated) pairs for MTF strategies */
export const MTF_LTF_TO_HTF_MAP: Partial<Record<SmcSentinelTimeframe, SmcSentinelTimeframe>> = {
  '15m': '4H',
  '1H': '1D',
  '4H': '1W',
  '1D': 'M',
};

export const MTF_HTF_STRAT_EVENT_IDS = new Set<string>([
  'htf_fvg_dtap',
  'htf_gap_dtap',
  'mtf_event_1',
  'mtf_ote',
]);

const DEFAULT_MTF_RULE_IDS = new Set([
  'al_mwpz6ii5',
  'al_mwpz7az0',
  'al_mwpz86kd',
]);

const LEGACY_DEFAULT_RULE_IDS = new Set([
  'smc-rule-fvg-htf',
  'smc-rule-15m-cb-rsi',
  'smc-rule-wd41-cb-rsi',
  'smc-rule-htf-fvg-dtap',
]);

const EVENT_LOOKUP_BY_TEXT: Record<string, string> = (() => {
  const map: Record<string, string> = {
    'internal ob tap': 'internal_ob_tap',
    'internal ob tap · bos': 'internal_ob_tap_bos',
    'internal ob tap · choch': 'internal_ob_tap_choch',
    '3 drive (3 push)': 'three_drive',
    '3 drive + rsi divergence': 'three_drive_rsi',
    'rsi div + choch/bos + rsi up/down': 'rsi_div_structure_rsi',
    'rsi div + internal choch/1bos/bos + rsi up/down': 'rsi_div_structure_rsi',
    'rsi divergence + ch/bos + rsi up/down': 'rsi_div_structure_rsi',
  };
  for (const grp of SMC_EVENT_GROUPS) {
    for (const ev of grp.events) {
      map[ev.id.toLowerCase()] = ev.id;
      map[ev.label.toLowerCase()] = ev.id;
      map[ev.shortLabel.toLowerCase()] = ev.id;
    }
  }
  return map;
})();

const VALID_TIMEFRAME_SET = new Set<SmcSentinelTimeframe>(SMC_SENTINEL_TIMEFRAMES);

export function normalizeSmcSentinelRule(raw: unknown): SmcSentinelAlertRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `smc-rule-${Date.now()}`;
  const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim() : 'SMC Alert';

  const timeframes = Array.isArray(r.timeframes)
    ? Array.from(
        new Set(
          r.timeframes
            .map((t) => String(t).trim())
            .filter((t): t is SmcSentinelTimeframe => VALID_TIMEFRAME_SET.has(t as SmcSentinelTimeframe))
        )
      )
    : [];
  if (timeframes.length === 0) timeframes.push('1H');

  const events = Array.isArray(r.events)
    ? Array.from(
        new Set(
          r.events
            .map((e) => {
              const s = String(e).trim();
              return EVENT_LOOKUP_BY_TEXT[s.toLowerCase()] ?? s;
            })
            .filter(Boolean)
        )
      )
    : [];

  const directions = Array.isArray(r.directions)
    ? Array.from(
        new Set(
          r.directions
            .map((d) => String(d).trim().toLowerCase())
            .filter((d): d is SmcDirection => d === 'bullish' || d === 'bearish')
        )
      )
    : [];
  if (directions.length === 0) directions.push('bullish', 'bearish');

  const combine: SmcCombineMode = r.combine === 'any' ? 'any' : 'all';
  const trendFilter: SmcTrendFilter =
    r.trendFilter === 'strong_65' || r.trendFilter === 'htf_aligned' ? r.trendFilter : 'any';

  const symbols = Array.isArray(r.symbols)
    ? Array.from(
        new Set(
          r.symbols
            .map((s) => String(s).trim().toUpperCase())
            .filter(Boolean)
        )
      )
    : [];

  const allowedChannelSet = new Set<string>(DEFAULT_ALERT_CHANNELS);
  const channels = Array.isArray(r.channels)
    ? Array.from(
        new Set(
          r.channels
            .map((c) => String(c).trim())
            .filter((c): c is AlertChannel => allowedChannelSet.has(c))
        )
      )
    : [...DEFAULT_ALERT_CHANNELS];
  if (channels.length === 0) channels.push(...DEFAULT_ALERT_CHANNELS);

  const updatedAt =
    typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) ? r.updatedAt : Date.now();

  return {
    id,
    name,
    enabled: r.enabled !== false,
    timeframes,
    events,
    combine,
    directions,
    trendFilter,
    symbols,
    channels,
    updatedAt,
  };
}

export function dedupeSmcSentinelRules(
  rules: readonly SmcSentinelAlertRule[]
): SmcSentinelAlertRule[] {
  const seen = new Set<string>();
  const out: SmcSentinelAlertRule[] = [];
  for (const r of rules) {
    if (!r || !r.id || seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

export function upgradeDefaultSmcRulesIfNeeded(
  rules: SmcSentinelAlertRule[],
  _options?: { backfillMissingDefaults?: boolean }
): {
  rules: SmcSentinelAlertRule[];
  upgraded: boolean;
} {
  const deduped = dedupeSmcSentinelRules(rules);
  let upgraded = deduped.length !== rules.length;

  if (
    deduped.length === LEGACY_DEFAULT_RULE_IDS.size &&
    deduped.every((r) => LEGACY_DEFAULT_RULE_IDS.has(r.id))
  ) {
    return { rules: DEFAULT_SMC_SENTINEL_RULES.map((r) => ({ ...r })), upgraded: true };
  }

  // Migrate untouched default MTF rules that previously shipped with HTF timeframes ['4H', '1D', '1W', 'M']
  // to their matching LTF confirmation timeframes ['15m', '1H', '4H', '1D'], and migrate
  // default 'D41 $$$ + csd' from ['cisd', 'cisd_after_sweep'] -> ['cisd_after_sweep'] so plain
  // unswept CISDs never trigger the Liquidity Sweep + CISD rule.
  let migrated = false;
  const nextRules = deduped.map((r) => {
    if (
      r.id === 'smc-rule-1797187300790' &&
      r.events.length === 2 &&
      r.events.includes('cisd') &&
      r.events.includes('cisd_after_sweep')
    ) {
      migrated = true;
      return {
        ...r,
        events: ['cisd_after_sweep'],
      };
    }
    if (
      DEFAULT_MTF_RULE_IDS.has(r.id) &&
      r.events.length === 1 &&
      MTF_HTF_STRAT_EVENT_IDS.has(r.events[0]) &&
      r.timeframes.length === 4 &&
      r.timeframes[0] === '4H' &&
      r.timeframes[1] === '1D' &&
      r.timeframes[2] === '1W' &&
      r.timeframes[3] === 'M'
    ) {
      migrated = true;
      return {
        ...r,
        timeframes: ['15m', '1H', '4H', '1D'] as SmcSentinelTimeframe[],
      };
    }
    return r;
  });

  if (migrated) {
    upgraded = true;
  }

  return { rules: upgraded ? nextRules : rules, upgraded };
}

export function upgradeDefaultAlertsWatchlistIfNeeded(watchlist: string[]): {
  watchlist: string[];
  upgraded: boolean;
} {
  const isLegacyDefaultSize =
    watchlist.length === 72 ||
    watchlist.length === 73 ||
    watchlist.length === 74 ||
    watchlist.length === 75;
  const hasDefaultMarkers =
    watchlist.includes('BTCUSDT') &&
    watchlist.includes('WLDUSDT') &&
    watchlist.includes('FLUIDUSDT');

  if (isLegacyDefaultSize && hasDefaultMarkers) {
    const next = [...watchlist];
    let changed = false;
    for (const sym of ['CLANKERUSDT', 'OKBUSDT']) {
      if (!next.includes(sym)) {
        next.unshift(sym);
        changed = true;
      }
    }
    for (const sym of ['XAUUSDT', 'ZROUSDT']) {
      if (!next.includes(sym)) {
        next.push(sym);
        changed = true;
      }
    }
    if (changed) {
      return { watchlist: next, upgraded: true };
    }
  }
  return { watchlist, upgraded: false };
}

export function parseSmcSentinelBackupJson(rawText: string): {
  smcRules: SmcSentinelAlertRule[] | null;
  alertsWatchlist: string[] | null;
} {
  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  const v2Data =
    parsed.data && typeof parsed.data === 'object'
      ? (parsed.data as Record<string, unknown>)
      : null;

  const rawRules = Array.isArray(parsed.smcRules)
    ? parsed.smcRules
    : Array.isArray(v2Data?.smcSavedAlertsV2)
      ? v2Data.smcSavedAlertsV2
      : null;

  const smcRules = rawRules
    ? dedupeSmcSentinelRules(
        rawRules
          .map((r) => normalizeSmcSentinelRule(r))
          .filter((r): r is SmcSentinelAlertRule => r !== null)
      )
    : null;

  const rawWatchlist = Array.isArray(parsed.alertsWatchlist)
    ? parsed.alertsWatchlist
    : Array.isArray(v2Data?.smcWatchPairs)
      ? v2Data.smcWatchPairs
      : null;

  const alertsWatchlist = rawWatchlist
    ? Array.from(
        new Set(
          rawWatchlist
            .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
            .map((s) => s.trim().toUpperCase())
        )
      )
    : null;

  return {
    smcRules: smcRules && smcRules.length > 0 ? smcRules : null,
    alertsWatchlist: alertsWatchlist && alertsWatchlist.length > 0 ? alertsWatchlist : null,
  };
}

const RULES_STORAGE_KEY = 'sentinel_smc_event_rules_v1';
const RULES_SCHEMA_VERSION_KEY = 'sentinel_smc_event_rules_schema_v2';
const SMC_REPLACEMENT_EPOCH_KEY = 'sentinel_smc_json_replace_epoch_v1';
const ALERTS_WATCHLIST_STORAGE_KEY = 'sentinel_smc_alerts_watchlist_v1';

export function hasCompletedSmcJsonReplacementEpoch(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(SMC_REPLACEMENT_EPOCH_KEY) === SMC_JSON_REPLACEMENT_EPOCH;
  } catch {
    return false;
  }
}

export function ensureStrictJsonSmcReplacementOnce(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (localStorage.getItem(SMC_REPLACEMENT_EPOCH_KEY) === SMC_JSON_REPLACEMENT_EPOCH) {
      return;
    }
    const cleanRules = DEFAULT_SMC_SENTINEL_RULES.map((r) => ({ ...r }));
    const cleanWatchlist = [...DEFAULT_ALERTS_WATCHLIST];
    localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(cleanRules));
    localStorage.setItem(ALERTS_WATCHLIST_STORAGE_KEY, JSON.stringify(cleanWatchlist));
    localStorage.setItem(RULES_SCHEMA_VERSION_KEY, '1');
    localStorage.setItem(SMC_REPLACEMENT_EPOCH_KEY, SMC_JSON_REPLACEMENT_EPOCH);
  } catch {
    // Ignore storage errors
  }
}

export function loadSmcSentinelRules(): SmcSentinelAlertRule[] {
  ensureStrictJsonSmcReplacementOnce();
  try {
    const raw = localStorage.getItem(RULES_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_SMC_SENTINEL_RULES.map((r) => ({ ...r }));
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const normalized = dedupeSmcSentinelRules(
        parsed
          .map((r) => normalizeSmcSentinelRule(r))
          .filter((r): r is SmcSentinelAlertRule => r !== null)
      );
      if (normalized.length > 0) {
        const { rules, upgraded } = upgradeDefaultSmcRulesIfNeeded(normalized);
        if (upgraded) saveSmcSentinelRules(rules);
        return rules;
      }
    }
  } catch {
    // Ignore storage errors
  }
  return DEFAULT_SMC_SENTINEL_RULES.map((r) => ({ ...r }));
}

export function saveSmcSentinelRules(rules: SmcSentinelAlertRule[]): void {
  try {
    const normalized = Array.isArray(rules)
      ? dedupeSmcSentinelRules(
          rules
            .map((r) => normalizeSmcSentinelRule(r))
            .filter((r): r is SmcSentinelAlertRule => r !== null)
        )
      : [];
    const finalRules =
      normalized.length > 0 ? upgradeDefaultSmcRulesIfNeeded(normalized).rules : rules;
    localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(finalRules));
    localStorage.setItem(SMC_REPLACEMENT_EPOCH_KEY, SMC_JSON_REPLACEMENT_EPOCH);
  } catch {
    // Ignore storage errors
  }
}

export function loadAlertsWatchlist(): string[] {
  ensureStrictJsonSmcReplacementOnce();
  try {
    const raw = localStorage.getItem(ALERTS_WATCHLIST_STORAGE_KEY);
    if (!raw) return [...DEFAULT_ALERTS_WATCHLIST];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const cleaned = parsed
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().toUpperCase());
      if (cleaned.length > 0) {
        const deduped = Array.from(new Set(cleaned));
        const { watchlist, upgraded } = upgradeDefaultAlertsWatchlistIfNeeded(deduped);
        if (upgraded) saveAlertsWatchlist(watchlist);
        return watchlist;
      }
    }
  } catch {
    // Ignore storage errors
  }
  return [...DEFAULT_ALERTS_WATCHLIST];
}

export function saveAlertsWatchlist(symbols: string[]): void {
  try {
    const cleaned = Array.isArray(symbols)
      ? symbols
          .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          .map((s) => s.trim().toUpperCase())
      : [];
    const deduped = Array.from(new Set(cleaned));
    const finalWl =
      deduped.length > 0 ? upgradeDefaultAlertsWatchlistIfNeeded(deduped).watchlist : symbols;
    localStorage.setItem(ALERTS_WATCHLIST_STORAGE_KEY, JSON.stringify(finalWl));
    localStorage.setItem(SMC_REPLACEMENT_EPOCH_KEY, SMC_JSON_REPLACEMENT_EPOCH);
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
