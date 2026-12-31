import {
  evaluateTrendlinePriceAt,
  isCryptocapUsdtD,
  isTrendlineAlertCondition,
  type AlertConditionType,
  type AlertRuleRecord,
} from '../../shared/types.ts';
import type { AppDatabase } from '../db/database.ts';

export const TELEGRAM_PRICE_TOPIC_COLOR = 16766590; // yellow
export const TELEGRAM_LIMIT_TOPIC_COLOR = 7322096; // cyan/blue
export const TELEGRAM_TOPIC_COLORS = {
  bullish: 9367192, // green
  bearish: 16478047, // red
} as const;

export type TelegramDirection = 'bullish' | 'bearish';

export interface TelegramTopicSpec {
  kind: 'price' | 'tf_dir' | 'auto_limits' | 'desk_brief';
  key: string;
  name: string;
  color: number;
  tf?: string;
  direction?: TelegramDirection;
}

export interface TelegramTopicRecord {
  threadId: number;
  topicName: string;
}

export interface TelegramDiagnostics {
  ok: boolean;
  botUsername?: string;
  chatTitle?: string;
  chatType?: string;
  isForum?: boolean;
  error?: string;
  hint?: string;
}

const BYBIT_TO_BOT_TF: Record<string, string> = {
  '1': '1m',
  '1m': '1m',
  m1: '1m',
  '1min': '1m',
  '3': '3m',
  '3m': '3m',
  m3: '3m',
  '5': '5m',
  '5m': '5m',
  m5: '5m',
  '15': '15m',
  '15m': '15m',
  m15: '15m',
  '30': '30m',
  '30m': '30m',
  m30: '30m',
  '60': '1h',
  '1h': '1h',
  h1: '1h',
  '120': '2h',
  '2h': '2h',
  h2: '2h',
  '240': '4h',
  '4h': '4h',
  h4: '4h',
  '360': '6h',
  '6h': '6h',
  h6: '6h',
  '720': '12h',
  '12h': '12h',
  h12: '12h',
  d: '1d',
  '1d': '1d',
  d1: '1d',
  daily: '1d',
  '1day': '1d',
  w: '1w',
  '1w': '1w',
  w1: '1w',
  weekly: '1w',
  '1week': '1w',
  m: 'M',
  mo: 'M',
  '1mo': 'M',
  monthly: 'M',
  '1m_month': 'M',
};

const TF_SORT_MS: Record<string, number> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '6h': 21_600_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '1w': 604_800_000,
  M: 2_592_000_000,
};

const TF_LABEL: Record<string, string> = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': 'H1',
  '2h': 'H2',
  '4h': 'H4',
  '6h': 'H6',
  '12h': 'H12',
  '1d': 'D',
  '1w': 'W',
  M: 'M',
};

export const DEFAULT_SETUP_TIMEFRAMES = ['15m', '1h', '4h', '1d'] as const;

const PRICE_CONDITIONS = new Set<AlertConditionType>([
  'price_above',
  'price_below',
  'candle_close_above',
  'candle_close_below',
  'rect_enter',
  'rect_exit',
  'rect_inside',
  'rect_outside',
  'trendline_cross',
  'trendline_cross_up',
  'trendline_cross_down',
  'trendline_above',
  'trendline_below',
]);
const BULLISH_CONDITIONS = new Set<AlertConditionType>([
  'smc_bos_bull',
  'smc_choch_bull',
  'ema_cross_bull',
  'rsi_above',
]);
const BEARISH_CONDITIONS = new Set<AlertConditionType>([
  'smc_bos_bear',
  'smc_choch_bear',
  'ema_cross_bear',
  'rsi_below',
]);

const CONDITION_LABELS: Record<string, string> = {
  price_above: 'Price Cross Above',
  price_below: 'Price Cross Below',
  rect_enter: 'Entering rectangle',
  rect_exit: 'Exiting rectangle',
  rect_inside: 'Inside rectangle',
  rect_outside: 'Outside rectangle',
  trendline_cross: 'Crossing trendline',
  trendline_cross_up: 'Crossing Up trendline',
  trendline_cross_down: 'Crossing Down trendline',
  trendline_above: 'Greater Than trendline',
  trendline_below: 'Less Than trendline',
  candle_close_above: 'Candle Close Above',
  candle_close_below: 'Candle Close Below',
  rsi_above: 'RSI-14 Above',
  rsi_below: 'RSI-14 Below',
  ema_cross_bull: 'EMA 20/50 Bullish Cross',
  ema_cross_bear: 'EMA 20/50 Bearish Cross',
  smc_bos_bull: 'SMC Bullish BOS',
  smc_bos_bear: 'SMC Bearish BOS',
  smc_choch_bull: 'SMC Bullish CHoCH',
  smc_choch_bear: 'SMC Bearish CHoCH',
  smc_ob_tap: 'SMC Order Block Tap',
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatFetchError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const cause = (err as Error & { cause?: unknown }).cause;
  if (cause && typeof cause === 'object') {
    const c = cause as { code?: unknown; message?: unknown };
    const parts: string[] = [];
    if (typeof c.code === 'string' && c.code) parts.push(c.code);
    if (typeof c.message === 'string' && c.message && c.message !== err.message) {
      parts.push(c.message);
    }
    if (parts.length > 0) {
      return `${err.message} (${parts.join(': ')})`;
    }
  }
  return err.message || fallback;
}

export function cleanTelegramToken(raw: string | undefined | null): string {
  let t = String(raw ?? '').replace(/\s+/g, '').replace(/^['"]|['"]$/g, '');
  if (t.toLowerCase().startsWith('bot') && t.includes(':')) {
    t = t.slice(3);
  }
  return t;
}

const VALID_BOT_TOKEN_RE = /^[0-9]{5,20}:[A-Za-z0-9_-]{10,120}$/;

function buildTelegramApiBase(rawToken: string | undefined | null): string | null {
  const tok = cleanTelegramToken(rawToken);
  if (!VALID_BOT_TOKEN_RE.test(tok)) return null;
  // Telegram's HTTP router requires a literal ':' between bot ID and secret (never %3A).
  return `https://api.telegram.org/bot${tok}`;
}

export function resolveKnownTelegramTf(tf: string | undefined | null): string | null {
  const trimmed = String(tf ?? '').trim();
  if (!trimmed) return null;
  if (trimmed === 'M' || trimmed === '1M') return 'M';
  return BYBIT_TO_BOT_TF[trimmed.toLowerCase()] ?? null;
}

export function normalizeTelegramTf(tf: string | undefined | null): string {
  return resolveKnownTelegramTf(tf) ?? '15m';
}

export function formatTelegramTfLabel(tf: string): string {
  const norm = normalizeTelegramTf(tf);
  return TF_LABEL[norm] ?? norm;
}

export function buildTopicKey(tf: string, direction: TelegramDirection): string {
  return `${normalizeTelegramTf(tf)}_${direction}`;
}

export function buildTopicName(tf: string, direction: TelegramDirection): string {
  const label = formatTelegramTfLabel(tf);
  return `${label} ${direction === 'bullish' ? 'Bullish' : 'Bearish'}`;
}

export function escapeTelegramHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function extractThreadIdValue(value: unknown): number | null {
  if (typeof value === 'number' || typeof value === 'string') {
    const n = Number(String(value).trim());
    return Number.isInteger(n) && n > 0 ? n : null;
  }
  if (value && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    return (
      extractThreadIdValue(rec.threadId) ??
      extractThreadIdValue(rec.message_thread_id) ??
      extractThreadIdValue(rec.topicId) ??
      extractThreadIdValue(rec.id)
    );
  }
  return null;
}

function normalizeParsedTopicKey(rawKey: string): string | null {
  const cleanKey = rawKey
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/[|:\-\/\s]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleanKey) return null;

  const lowerKey = cleanKey.toLowerCase();
  if (
    lowerKey === 'price' ||
    lowerKey === 'price_alerts' ||
    lowerKey === 'pricealerts' ||
    lowerKey === 'price_alert' ||
    lowerKey === 'pricealert'
  ) {
    return 'price';
  }
  if (
    lowerKey === 'auto_limits' ||
    lowerKey === 'auto_limit' ||
    lowerKey === 'auto_limit_orders' ||
    lowerKey === 'limit_orders'
  ) {
    return 'auto_limits';
  }

  const sepIdx = cleanKey.lastIndexOf('_');
  if (sepIdx <= 0) return null;
  const rawTf = cleanKey.slice(0, sepIdx);
  const rawDirRaw = cleanKey.slice(sepIdx + 1).toLowerCase();
  const rawDir: TelegramDirection | null =
    rawDirRaw === 'bullish' || rawDirRaw === 'bull'
      ? 'bullish'
      : rawDirRaw === 'bearish' || rawDirRaw === 'bear'
        ? 'bearish'
        : null;
  if (!rawDir) return null;

  const normTf = resolveKnownTelegramTf(rawTf);
  if (!normTf) return null;
  return buildTopicKey(normTf, rawDir);
}

export function parseTelegramTopicsEnv(raw: string | undefined | null): Record<string, number> {
  let trimmed = String(raw ?? '').trim();
  if (!trimmed) return {};

  // Strip outer single/double quotes commonly pasted in Render/Docker env dashboards
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    const inner = trimmed.slice(1, -1).trim();
    if (trimmed.startsWith('"') && inner.includes('\\"')) {
      trimmed = inner.replace(/\\"/g, '"');
    } else {
      trimmed = inner;
    }
  }

  const entries: Array<[string, unknown]> = [];
  let parsedAsJson = false;
  try {
    let parsed: unknown = JSON.parse(trimmed);
    // Handle double-encoded JSON strings (e.g. "\"{\\\"15m_bullish\\\":2}\"")
    if (typeof parsed === 'string') {
      parsed = JSON.parse(parsed);
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      entries.push(...Object.entries(parsed as Record<string, unknown>));
      parsedAsJson = true;
    }
  } catch {
    parsedAsJson = false;
  }

  // Fallback parser for simple key=id,key=id or key:id;key:id env formats
  if (!parsedAsJson) {
    const cleaned = trimmed.replace(/^\{|\}$/g, '');
    for (const part of cleaned.split(/[,;\n]+/)) {
      const seg = part.trim();
      if (!seg) continue;
      const eqIdx = seg.lastIndexOf('=');
      const sepIdx = eqIdx > 0 ? eqIdx : seg.lastIndexOf(':');
      if (sepIdx <= 0) continue;
      const k = seg.slice(0, sepIdx).trim();
      const v = seg.slice(sepIdx + 1).trim();
      entries.push([k, v]);
    }
  }

  const out: Record<string, number> = {};
  for (const [k, v] of entries) {
    const threadId = extractThreadIdValue(v);
    if (!threadId) continue;
    const normalizedKey = normalizeParsedTopicKey(k);
    if (!normalizedKey) continue;
    out[normalizedKey] = threadId;
  }
  return out;
}

const CHAT_DESC_TOPICS_RE = /\[ST:([^\]]+)\]/i;
export const SENTINEL_TOPIC_REGISTRY_HEADER = 'Sentinel Topic Registry';

function sortTopicKeysCanonical(keys: string[]): string[] {
  return [...keys].sort((a, b) => {
    if (a === 'price' && b !== 'price') return 1;
    if (b === 'price' && a !== 'price') return -1;
    const sepA = a.lastIndexOf('_');
    const sepB = b.lastIndexOf('_');
    const tfA = sepA > 0 ? a.slice(0, sepA) : a;
    const tfB = sepB > 0 ? b.slice(0, sepB) : b;
    const dirA = sepA > 0 ? a.slice(sepA + 1) : '';
    const dirB = sepB > 0 ? b.slice(sepB + 1) : '';
    const msA = TF_SORT_MS[tfA] ?? 900_000;
    const msB = TF_SORT_MS[tfB] ?? 900_000;
    if (msA !== msB) return msA - msB;
    return (dirA === 'bearish' ? 1 : 0) - (dirB === 'bearish' ? 1 : 0);
  });
}

export function encodeTopicsToChatDescriptionTag(
  topics: Record<string, TelegramTopicRecord | number>
): string {
  const normalized = new Map<string, number>();
  for (const [rawKey, val] of Object.entries(topics)) {
    const normKey = normalizeParsedTopicKey(rawKey);
    const threadId = typeof val === 'number' ? val : val?.threadId;
    if (!normKey || !threadId || !Number.isInteger(threadId) || threadId <= 0) continue;
    normalized.set(normKey, threadId);
  }
  const parts: string[] = [];
  for (const normKey of sortTopicKeysCanonical(Array.from(normalized.keys()))) {
    const threadId = normalized.get(normKey)!;
    const shortKey = normKey
      .replace(/_bullish$/, '_bull')
      .replace(/_bearish$/, '_bear');
    parts.push(`${shortKey}=${threadId}`);
  }
  return parts.length > 0 ? `[ST:${parts.join(',')}]` : '';
}

export function parseTopicsFromChatDescription(
  description: string | undefined | null
): Record<string, number> {
  if (!description || typeof description !== 'string') return {};
  const match = CHAT_DESC_TOPICS_RE.exec(description);
  if (!match || !match[1]) return {};
  return parseTelegramTopicsEnv(match[1]);
}

const BOT_DESC_SCOPED_RE = /\[ST:(-?\d+):([^\]]+)\]/gi;

export function encodeTopicsToBotDescriptionTag(
  chatId: string,
  topics: Record<string, TelegramTopicRecord | number>
): string {
  const trimmedChat = chatId.trim();
  const baseTag = encodeTopicsToChatDescriptionTag(topics);
  if (!trimmedChat || !baseTag.startsWith('[ST:') || !baseTag.endsWith(']')) return '';
  const inner = baseTag.slice(4, -1);
  return inner ? `[ST:${trimmedChat}:${inner}]` : '';
}

export function parseTopicsFromBotDescription(
  description: string | undefined | null,
  chatId: string
): Record<string, number> {
  if (!description || typeof description !== 'string') return {};
  const trimmedChat = chatId.trim();
  if (trimmedChat) {
    BOT_DESC_SCOPED_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = BOT_DESC_SCOPED_RE.exec(description)) !== null) {
      if (m[1]?.trim() === trimmedChat && m[2]) {
        return parseTelegramTopicsEnv(m[2]);
      }
    }
  }
  // Fallback to unscoped [ST:key=id,...] tag if present
  const unscoped = CHAT_DESC_TOPICS_RE.exec(description);
  if (unscoped && unscoped[1] && !unscoped[1].startsWith('-100')) {
    return parseTelegramTopicsEnv(unscoped[1]);
  }
  return {};
}

export function isSentinelTopicRegistryMessage(text: string | undefined | null): boolean {
  return (
    typeof text === 'string' &&
    text.includes(SENTINEL_TOPIC_REGISTRY_HEADER) &&
    CHAT_DESC_TOPICS_RE.test(text)
  );
}

export function parseTopicsFromPinnedMessage(
  text: string | undefined | null
): Record<string, number> {
  if (!text || typeof text !== 'string') return {};
  return parseTopicsFromChatDescription(text);
}

export function formatPinnedTopicsRegistryHtml(
  topics: Record<string, TelegramTopicRecord | number>
): string {
  const tag = encodeTopicsToChatDescriptionTag(topics);
  if (!tag) return '';
  const count = Object.keys(parseTopicsFromChatDescription(tag)).length;
  return [
    `📌 <b>${SENTINEL_TOPIC_REGISTRY_HEADER}</b> (${count})`,
    '<i>Auto-managed topic map — keep pinned so forum topics are created once and reused across restarts.</i>',
    '',
    `<code>${escapeTelegramHtml(tag)}</code>`,
  ].join('\n');
}

function resolveTopicDisplayName(key: string): string {
  if (key === 'price') return 'Price Alerts';
  if (key === 'auto_limits') return 'Auto Limit Orders';
  const idx = key.lastIndexOf('_');
  if (idx <= 0) return key;
  const tf = key.slice(0, idx);
  const dir = key.slice(idx + 1) === 'bearish' ? 'bearish' : 'bullish';
  return buildTopicName(tf, dir);
}

export function topicErrorHint(errText: string): string {
  const low = errText.toLowerCase();
  if (low.includes('not enough rights') || low.includes('administrator') || low.includes('rights')) {
    return 'Make the bot an admin of the supergroup with the "Manage Topics" permission enabled.';
  }
  if (low.includes('forum') || low.includes('topic')) {
    return 'Enable Group Settings -> Topics in your Telegram supergroup (chat ID starts with -100).';
  }
  return '';
}

export function isSupergroupChatId(chatId: string): boolean {
  return /^-100\d{5,}$/.test(chatId.trim());
}

export function isValidTelegramChatId(chatId: string): boolean {
  return /^(-?\d{4,20}|@[A-Za-z0-9_]{5,32})$/.test(chatId.trim());
}

export function resolveAlertTopicSpec(
  conditionType: AlertConditionType,
  timeframe: string,
  message?: string
): TelegramTopicSpec {
  if (PRICE_CONDITIONS.has(conditionType)) {
    return {
      kind: 'price',
      key: 'price',
      name: 'Price Alerts',
      color: TELEGRAM_PRICE_TOPIC_COLOR,
    };
  }

  let direction: TelegramDirection = 'bullish';
  if (BEARISH_CONDITIONS.has(conditionType)) {
    direction = 'bearish';
  } else if (BULLISH_CONDITIONS.has(conditionType)) {
    direction = 'bullish';
  } else if (conditionType === 'smc_ob_tap') {
    direction = message && /\bbearish\b/i.test(message) ? 'bearish' : 'bullish';
  }

  const normTf = normalizeTelegramTf(timeframe);
  return {
    kind: 'tf_dir',
    tf: normTf,
    direction,
    key: buildTopicKey(normTf, direction),
    name: buildTopicName(normTf, direction),
    color: TELEGRAM_TOPIC_COLORS[direction],
  };
}

export function formatDisplayTime(ms = Date.now()): string {
  const raw = (process.env.DISPLAY_TIMEZONE ?? '+05:30').trim();
  let offsetMin = 330; // Default +05:30 IST (matching smc_bot)
  const match = /^([+-]?)(\d{1,2})(?::?(\d{2}))?$/.exec(raw);
  if (match) {
    const sign = match[1] === '-' ? -1 : 1;
    const hh = Number(match[2] ?? 0);
    const mm = Number(match[3] ?? 0);
    if (hh <= 14 && mm < 60) {
      offsetMin = sign * (hh * 60 + mm);
    }
  }
  const shifted = new Date(ms + offsetMin * 60_000);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  const mon = months[shifted.getUTCMonth()];
  const yyyy = shifted.getUTCFullYear();
  const h24 = shifted.getUTCHours();
  const ampm = h24 >= 12 ? 'PM' : 'AM';
  const h12 = String(h24 % 12 || 12).padStart(2, '0');
  const min = String(shifted.getUTCMinutes()).padStart(2, '0');
  const label =
    offsetMin === 330
      ? 'IST'
      : offsetMin === 0
        ? 'UTC'
        : `UTC${raw.startsWith('+') || raw.startsWith('-') ? raw : `+${raw}`}`;
  return `${dd} ${mon} ${yyyy}, ${h12}:${min} ${ampm} ${label}`;
}

function formatPriceNum(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (Math.abs(val) >= 1000) return val.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return val.toLocaleString('en-US', { maximumFractionDigits: 8 });
}

export function formatTelegramAlertHtml(params: {
  rule: Pick<
    AlertRuleRecord,
    'symbol' | 'timeframe' | 'conditionType' | 'thresholdValue' | 'thresholdUpper' | 'trendline' | 'note'
  >;
  triggerPrice: number;
  message: string;
  spec: TelegramTopicSpec;
  isTest?: boolean;
}): string {
  const { rule, triggerPrice, message, spec, isTest } = params;
  const isUsdtD = isCryptocapUsdtD(rule.symbol);
  const pairLabel = escapeTelegramHtml(isUsdtD ? 'CRYPTOCAP:USDT.D' : `${rule.symbol}.P`);
  const testTag = isTest ? ' [TEST]' : '';
  const cleanNote = typeof rule.note === 'string' && rule.note.trim() ? rule.note.trim() : '';

  if (spec.kind === 'price') {
    const isRect =
      rule.conditionType === 'rect_enter' ||
      rule.conditionType === 'rect_exit' ||
      rule.conditionType === 'rect_inside' ||
      rule.conditionType === 'rect_outside';
    const isTrendline = isTrendlineAlertCondition(rule.conditionType);
    const hitStr = formatPriceNum(triggerPrice);
    if (isRect) {
      const upperVal =
        typeof rule.thresholdUpper === 'number' && Number.isFinite(rule.thresholdUpper) && rule.thresholdUpper > 0
          ? rule.thresholdUpper
          : rule.thresholdValue;
      const lowStr = formatPriceNum(Math.min(rule.thresholdValue, upperVal));
      const highStr = formatPriceNum(Math.max(rule.thresholdValue, upperVal));
      const condLabel = CONDITION_LABELS[rule.conditionType] ?? rule.conditionType;
      const lines = [
        `🔔 <u><b>Rectangle alert${testTag}: ${pairLabel}</b></u>`,
        '',
        `${escapeTelegramHtml(condLabel)}: <b>${escapeTelegramHtml(lowStr)} – ${escapeTelegramHtml(highStr)}</b>`,
        `Triggered at: <b>${escapeTelegramHtml(hitStr)}</b>`,
      ];
      if (cleanNote) {
        lines.push(`📝 Note: <i>${escapeTelegramHtml(cleanNote)}</i>`);
      }
      lines.push('', `🕒 ${escapeTelegramHtml(formatDisplayTime())}`);
      return lines.join('\n');
    }
    if (isTrendline) {
      const lineLevel =
        evaluateTrendlinePriceAt(rule.trendline, Date.now()) ?? rule.thresholdValue;
      const levelStr = formatPriceNum(lineLevel);
      const condLabel = CONDITION_LABELS[rule.conditionType] ?? rule.conditionType;
      const lines = [
        `🔔 <u><b>Trendline alert${testTag}: ${pairLabel}</b></u>`,
        '',
        `${escapeTelegramHtml(condLabel)}: <b>${escapeTelegramHtml(levelStr)}</b>`,
        `Triggered at: <b>${escapeTelegramHtml(hitStr)}</b>`,
      ];
      if (cleanNote) {
        lines.push(`📝 Note: <i>${escapeTelegramHtml(cleanNote)}</i>`);
      }
      lines.push('', `🕒 ${escapeTelegramHtml(formatDisplayTime())}`);
      return lines.join('\n');
    }

    const isCandleClose =
      rule.conditionType === 'candle_close_above' || rule.conditionType === 'candle_close_below';
    if (isCandleClose) {
      const tfShort = formatTelegramTfShort(rule.timeframe);
      const word = rule.conditionType === 'candle_close_above' ? 'closed above' : 'closed below';
      const targetStr = formatPriceNum(rule.thresholdValue);
      const lines = [
        `🔔 <u><b>Price alert${testTag}: ${pairLabel} (${escapeTelegramHtml(tfShort)})</b></u>`,
        '',
        `${escapeTelegramHtml(tfShort)} Candle ${word} <b>${escapeTelegramHtml(targetStr)}</b>`,
        `Triggered at: <b>${escapeTelegramHtml(hitStr)}</b>`,
      ];
      if (cleanNote) {
        lines.push(`📝 Note: <i>${escapeTelegramHtml(cleanNote)}</i>`);
      }
      lines.push('', `🕒 ${escapeTelegramHtml(formatDisplayTime())}`);
      return lines.join('\n');
    }

    const word = rule.conditionType === 'price_above' ? 'rose to/above' : 'fell to/below';
    const targetStr = formatPriceNum(rule.thresholdValue);
    const lines = [
      `🔔 <u><b>Price alert${testTag}: ${pairLabel}</b></u>`,
      '',
      `Price ${word} <b>${escapeTelegramHtml(targetStr)}</b>`,
      `Triggered at: <b>${escapeTelegramHtml(hitStr)}</b>`,
    ];
    if (cleanNote) {
      lines.push(`📝 Note: <i>${escapeTelegramHtml(cleanNote)}</i>`);
    }
    lines.push('', `🕒 ${escapeTelegramHtml(formatDisplayTime())}`);
    return lines.join('\n');
  }

  const dir = spec.direction ?? 'bullish';
  const icon = dir === 'bullish' ? '🟢' : '🔴';
  const tfLabel = formatTelegramTfLabel(rule.timeframe);
  const condLabel = CONDITION_LABELS[rule.conditionType] ?? rule.conditionType;
  const tfShort = formatTelegramTfShort(rule.timeframe);

  const lines = [
    `${icon} <u><b> # ${escapeTelegramHtml(tfLabel)} ${escapeTelegramHtml(condLabel)}${testTag}:</b></u>`,
    '',
    `▶️ ${pairLabel} - ${escapeTelegramHtml(tfShort)}`,
    `Details: ${escapeTelegramHtml(message)}`,
    `Price: <b>${escapeTelegramHtml(formatPriceNum(triggerPrice))}</b>`,
  ];
  if (cleanNote) {
    lines.push(`📝 Note: <i>${escapeTelegramHtml(cleanNote)}</i>`);
  }
  lines.push('', `🕒 ${escapeTelegramHtml(formatDisplayTime())}`);
  return lines.join('\n');
}

export function formatTelegramTfShort(tf: string): string {
  const norm = normalizeTelegramTf(tf);
  if (norm === 'M') return 'M';
  return norm.endsWith('m') ? norm : norm.toUpperCase(); // 1h -> 1H, 4h -> 4H, 1d -> 1D, 1w -> 1W, M -> M
}

const GROUP_EVENT_LABELS: Record<string, string> = {
  internal_choch: 'Internal CHoCH',
  internal_bos: 'Internal BOS',
  internal_bos_first: 'Internal 1st BOS',
  swing_choch: 'Swing CHoCH',
  swing_bos: 'Swing BOS',
  swing_bos_first: 'Swing 1st BOS',
  liquidity_sweep: 'Liquidity Sweep',
  cisd: 'CISD',
  cisd_after_sweep: 'CISD after Liquidity Sweep',
  fvg_tap: 'FVG tap',
  fvg_formed: 'New FVG',
  htf_fvg_dtap: 'HTF FVG D-Tap',
  htf_gap_dtap: 'HTF Gap D-Tap',
  mtf_event_1: 'MTF Event 1 (Core)',
  mtf_pd_sweep: 'PD Sweep (MTF)',
  mtf_pw_sweep: 'PW Sweep (MTF)',
  mtf_pm_sweep: 'PM Sweep (MTF)',
  mtf_ote: 'MTF OTE',
  rsi_up: 'RSI Up',
  rsi_down: 'RSI Down',
  rsi_div_structure_rsi: 'RSI Div + CH/BOS + RSI Up/Down',
  ema_touch: 'EMA200 Touch',
  ema_cross_up: 'EMA200 Cross Up',
  ema_cross_down: 'EMA200 Cross Down',
  ema_bull: 'EMA Bull (20/200)',
  ema_bear: 'EMA Bear (20/200)',
  ema_rsi_trend: 'EMA 20/50/200 + RSI Trend',
  ema_above_200: 'Price Above EMA 200',
  ema_below_200: 'Price Below EMA 200',
  ema_above_20_50: 'Price Above EMA 20 + EMA 50',
  ema_below_20_50: 'Price Below EMA 20 + EMA 50',
  internal_ob_tap: 'OB tap',
  internal_ob_tap_cisd: 'OB tap CISD',
  internal_ob_tap_choch: 'OB tap · CHoCH',
  internal_ob_tap_bos: 'OB tap · BOS',
  fib_tap_50: 'Fib 50 tap',
  fib_tap_62: 'Fib 62 tap',
  fib_tap_71: 'Fib 71 tap',
  fib_tap_79: 'Fib 79 tap',
  fib_zone: 'Fib 62–79 zone',
  fib_zone_reversal: 'Fib 62–79 · Sharp Reversal',
  three_drive: '3 Drive',
  three_drive_rsi: '3 Drive RSI',
};

const GROUP_FIXED_DIRECTION = new Set<string>([
  'rsi_up',
  'rsi_down',
  'ema_cross_up',
  'ema_cross_down',
  'ema_bull',
  'ema_bear',
  'ema_above_200',
  'ema_below_200',
  'ema_above_20_50',
  'ema_below_20_50',
]);

const GROUP_FIB_EVENTS = new Set<string>([
  'fib_tap_50',
  'fib_tap_62',
  'fib_tap_71',
  'fib_tap_79',
  'fib_zone',
  'fib_zone_reversal',
]);

const GROUP_MTF_EVENTS = new Set<string>([
  'htf_fvg_dtap',
  'htf_gap_dtap',
  'mtf_event_1',
  'mtf_pd_sweep',
  'mtf_pw_sweep',
  'mtf_pm_sweep',
  'mtf_ote',
]);

const GROUP_MTF_MAP: Record<string, string> = {
  '15m': '4h',
  '1h': '1d',
  '4h': '1w',
  '1d': 'M',
};

/**
 * Exact smc_bot `format_group()` HTML formatter:
 * Groups all pairs firing the same (timeframe, event combo, direction, candle close) into one message
 * (chunked into batches of 80 pairs per message).
 */
export function formatTelegramSmcGroupHtml(params: {
  timeframe: string;
  combo: string[];
  direction: TelegramDirection;
  symbols: string[];
  closeTimeMs: number;
  isTest?: boolean;
  rowGap?: boolean;
}): string[] {
  const { timeframe, combo, direction, symbols, closeTimeMs, isTest = false, rowGap = false } = params;
  const normTf = normalizeTelegramTf(timeframe);
  const tfLabel = TF_LABEL[normTf] ?? normTf;
  const tfShort = formatTelegramTfShort(normTf);
  const icon = direction === 'bullish' ? '🟢' : '🔴';

  const cleanCombo = combo.length > 0 ? combo : ['internal_choch'];
  const name = cleanCombo.map((e) => GROUP_EVENT_LABELS[e] ?? e).join(' + ');

  let word = '';
  if (cleanCombo.every((e) => GROUP_FIB_EVENTS.has(e))) {
    word = direction === 'bullish' ? ' Bull wave' : ' Bear wave';
  } else if (!cleanCombo.every((e) => GROUP_FIXED_DIRECTION.has(e))) {
    word = direction === 'bullish' ? ' Bullish' : ' Bearish';
  }

  let mtfTag = '';
  if (cleanCombo.some((e) => GROUP_MTF_EVENTS.has(e))) {
    let htf: string | undefined = GROUP_MTF_MAP[normTf];
    if (cleanCombo.length === 1 && cleanCombo[0] === 'mtf_pd_sweep') htf = '1d';
    else if (cleanCombo.length === 1 && cleanCombo[0] === 'mtf_pw_sweep') htf = '1w';
    else if (cleanCombo.length === 1 && cleanCombo[0] === 'mtf_pm_sweep') htf = 'M';
    if (htf) {
      const htfLabel = TF_LABEL[htf] ?? htf;
      mtfTag = ` [${htfLabel}→${tfLabel}]`;
    }
  }

  const testTag = isTest ? ' [TEST]' : '';
  const header = `${icon} <u><b> # ${escapeTelegramHtml(tfLabel)} ${escapeTelegramHtml(name)}${escapeTelegramHtml(word)}${escapeTelegramHtml(mtfTag)}${testTag}:</b></u>`;
  const footer = `🕒 Candle close: ${escapeTelegramHtml(formatDisplayTime(closeTimeMs))}`;

  const sortedSyms = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean))).sort();
  if (sortedSyms.length === 0) return [];

  const rows = sortedSyms.map((s) => {
    const label = isCryptocapUsdtD(s) ? 'CRYPTOCAP:USDT.D' : `${s}.P`;
    return `▶️ ${escapeTelegramHtml(label)} - ${escapeTelegramHtml(tfShort)}`;
  });
  const sep = rowGap ? '\n\n' : '\n';
  const chunks: string[] = [];
  for (let k = 0; k < rows.length; k += 80) {
    chunks.push(`${header}\n\n${rows.slice(k, k + 80).join(sep)}\n\n${footer}`);
  }
  return chunks;
}

const DIGEST_EVENT_LABELS: Record<string, string> = {
  internal_choch: 'CHoCH',
  internal_bos_first: '1st BOS',
  internal_bos: 'BOS',
  swing_choch: 'Sw CHoCH',
  swing_bos_first: 'Sw 1st BOS',
  swing_bos: 'Sw BOS',
  liquidity_sweep: 'Sweep',
  cisd: 'CISD',
  cisd_after_sweep: 'CISD+Swp',
  fvg_tap: 'FVG',
  fvg_formed: 'New FVG',
  htf_fvg_dtap: 'FVG D-Tap',
  htf_gap_dtap: 'Gap D-Tap',
  mtf_event_1: 'MTF Core',
  mtf_pd_sweep: 'PD Swp',
  mtf_pw_sweep: 'PW Swp',
  mtf_pm_sweep: 'PM Swp',
  mtf_ote: 'MTF OTE',
  rsi_up: 'RSI↑',
  rsi_down: 'RSI↓',
  rsi_div_structure_rsi: 'RSI Div+BOS',
  ema_touch: 'EMA200',
  ema_cross_up: 'EMA200↑',
  ema_cross_down: 'EMA200↓',
  ema_bull: 'EMA Bull',
  ema_bear: 'EMA Bear',
  ema_rsi_trend: 'EMA+RSI',
  ema_above_200: '>EMA200',
  ema_below_200: '<EMA200',
  ema_above_20_50: '>EMA20/50',
  ema_below_20_50: '<EMA20/50',
  internal_ob_tap: 'OB',
  internal_ob_tap_cisd: 'OB CISD',
  internal_ob_tap_choch: 'OB CHoCH',
  internal_ob_tap_bos: 'OB BOS',
  fib_tap_50: 'Fib50',
  fib_tap_62: 'Fib62',
  fib_tap_71: 'Fib71',
  fib_tap_79: 'Fib79',
  fib_zone: 'Fib 62-79',
  fib_zone_reversal: 'Fib 62-79',
  three_drive: '3-Drive',
  three_drive_rsi: '3-Drive RSI',
};

const DIGEST_EVENT_PRIORITY: readonly string[] = [
  'internal_ob_tap_cisd',
  'internal_ob_tap_choch',
  'internal_ob_tap_bos',
  'mtf_ote',
  'mtf_event_1',
  'htf_fvg_dtap',
  'htf_gap_dtap',
  'fib_zone_reversal',
  'three_drive_rsi',
  'rsi_div_structure_rsi',
  'three_drive',
  'cisd_after_sweep',
  'internal_choch',
  'internal_bos_first',
  'internal_bos',
  'swing_choch',
  'swing_bos_first',
  'swing_bos',
  'mtf_pd_sweep',
  'mtf_pw_sweep',
  'mtf_pm_sweep',
  'cisd',
  'liquidity_sweep',
  'internal_ob_tap',
  'fvg_tap',
  'fvg_formed',
  'fib_zone',
  'fib_tap_79',
  'fib_tap_71',
  'fib_tap_62',
  'fib_tap_50',
  'rsi_up',
  'rsi_down',
  'ema_above_200',
  'ema_below_200',
  'ema_above_20_50',
  'ema_below_20_50',
  'ema_cross_up',
  'ema_cross_down',
  'ema_bull',
  'ema_bear',
  'ema_rsi_trend',
  'ema_touch',
];

const DIGEST_EVENT_RANK = new Map<string, number>(
  DIGEST_EVENT_PRIORITY.map((id, idx) => [id, idx])
);

const TELEGRAM_DIGEST_MAX_CHARS = 3_800;

/**
 * Formats ALL SMC hits for the same (timeframe, direction, candle close) into 1 compact,
 * scannable digest message grouped by coin and sorted by confluence count descending.
 * Splits into extra messages only if Telegram's safe character limit would be exceeded.
 */
export function formatTelegramSmcDigestHtml(params: {
  timeframe: string;
  direction: TelegramDirection;
  signalsBySymbol: Record<string, readonly string[]>;
  closeTimeMs: number;
  isTest?: boolean;
}): string[] {
  const { timeframe, direction, signalsBySymbol, closeTimeMs, isTest = false } = params;
  const normTf = normalizeTelegramTf(timeframe);
  const tfLabel = TF_LABEL[normTf] ?? normTf;
  const icon = direction === 'bullish' ? '🟢' : '🔴';
  const dirWord = direction === 'bullish' ? 'Bullish' : 'Bearish';
  const testTag = isTest ? ' [TEST]' : '';

  const entries: Array<{ symbol: string; events: string[] }> = [];
  for (const [rawSym, rawEvents] of Object.entries(signalsBySymbol)) {
    const sym = rawSym.trim().toUpperCase();
    if (!sym) continue;
    const dedupedEvents = Array.from(
      new Set(
        (rawEvents ?? [])
          .map((e) => String(e ?? '').trim())
          .filter(Boolean)
      )
    ).sort((a, b) => {
      const ra = DIGEST_EVENT_RANK.get(a) ?? 999;
      const rb = DIGEST_EVENT_RANK.get(b) ?? 999;
      return ra !== rb ? ra - rb : a.localeCompare(b);
    });
    if (dedupedEvents.length === 0) continue;
    entries.push({ symbol: sym, events: dedupedEvents });
  }

  if (entries.length === 0) return [];

  // Rank highest confluence first, then alphabetical for deterministic output
  entries.sort((a, b) => {
    if (b.events.length !== a.events.length) return b.events.length - a.events.length;
    return a.symbol.localeCompare(b.symbol);
  });

  const pairCountLabel = entries.length === 1 ? '1 pair' : `${entries.length} pairs`;
  const timeText = escapeTelegramHtml(formatDisplayTime(closeTimeMs));
  const baseHeader = `${icon} <b>${escapeTelegramHtml(tfLabel)} ${dirWord}</b> · ${pairCountLabel}${testTag}\n🕒 ${timeText}`;

  const lines = entries.map(({ symbol, events }) => {
    const symLabel = isCryptocapUsdtD(symbol) ? 'CRYPTOCAP:USDT.D' : `${symbol}.P`;
    const labels = events.map((e) => escapeTelegramHtml(DIGEST_EVENT_LABELS[e] ?? GROUP_EVENT_LABELS[e] ?? e));
    return `<b>${events.length}×</b> ${escapeTelegramHtml(symLabel)} — ${labels.join(' · ')}`;
  });

  const buckets: string[][] = [];
  let current: string[] = [];
  let currentLen = baseHeader.length + 24;
  for (const line of lines) {
    const addedLen = line.length + 1;
    if (current.length > 0 && currentLen + addedLen > TELEGRAM_DIGEST_MAX_CHARS) {
      buckets.push(current);
      current = [line];
      currentLen = baseHeader.length + 24 + addedLen;
    } else {
      current.push(line);
      currentLen += addedLen;
    }
  }
  if (current.length > 0) buckets.push(current);

  if (buckets.length === 1) {
    return [`${baseHeader}\n\n${buckets[0].join('\n')}`];
  }
  return buckets.map(
    (rows, idx) => `${baseHeader} (${idx + 1}/${buckets.length})\n\n${rows.join('\n')}`
  );
}

export interface TelegramTopicDiagnostics {
  autoTopicsEnabled: boolean;
  defaultChatIsSupergroup: boolean;
  envTopicsRawSet: boolean;
  envTopicsParsedCount: number;
  mergedTopicsCount: number;
  staleEnvTopicCount: number;
  hydratedFromTelegram: boolean;
  hasPinnedRegistry: boolean;
  lastTopicError: {
    chatId: string;
    topicKey: string;
    error: string;
    hint?: string;
    at: string;
  } | null;
}

interface TelegramGetChatResult {
  title?: string;
  first_name?: string;
  type?: string;
  is_forum?: boolean;
  description?: string;
  pinned_message?: {
    message_id?: number;
    text?: string;
    caption?: string;
  };
}

interface TelegramChatMeta {
  isForum: boolean;
  chatType?: string;
  chatTitle?: string;
  description?: string;
  botDescription?: string;
  pinnedRegistryMessageId?: number;
  pinnedRegistryText?: string;
}

export interface TelegramHydrationResult {
  ok: boolean;
  isForum: boolean;
  recoveredCount: number;
  alreadyHydrated?: boolean;
  error?: string;
}

export class TelegramService {
  private readonly db: AppDatabase;
  private readonly disabledAutoChats = new Map<string, number>();
  private readonly ensureLocks = new Map<
    string,
    Promise<{
      topics: Record<string, TelegramTopicRecord>;
      created: string[];
      error?: string;
      hint?: string;
    }>
  >();
  private readonly hydratedChats = new Set<string>();
  private readonly hydrateLocks = new Map<string, Promise<TelegramHydrationResult>>();
  private readonly persistLocks = new Map<
    string,
    Promise<{ ok: boolean; pinned: boolean; description: boolean; botDescription?: boolean }>
  >();
  private readonly chatMetaCache = new Map<string, TelegramChatMeta>();
  private readonly warnedNoPersistChats = new Set<string>();
  /** Tracks (chatId:key:threadId) entries rejected by Telegram as missing/deleted */
  private readonly staleEnvTopicKeys = new Set<string>();
  /** Tracks freshly created (chatId:key:threadId) -> timestampMs so Telegram propagation lag never triggers duplicate recreation */
  private readonly recentlyCreatedTopics = new Map<string, number>();
  private lastTopicError: TelegramTopicDiagnostics['lastTopicError'] = null;

  constructor(db: AppDatabase) {
    this.db = db;
  }

  private static readonly RECENT_TOPIC_GRACE_MS = 60_000;

  private isRecentlyCreatedTopic(chatId: string, topicKey: string | undefined, threadId: number | null): boolean {
    if (!topicKey || !threadId) return false;
    const createdAt = this.recentlyCreatedTopics.get(`${chatId}:${topicKey}:${threadId}`);
    if (createdAt === undefined) return false;
    if (Date.now() - createdAt <= TelegramService.RECENT_TOPIC_GRACE_MS) {
      return true;
    }
    this.recentlyCreatedTopics.delete(`${chatId}:${topicKey}:${threadId}`);
    return false;
  }

  public getBotToken(): string {
    return cleanTelegramToken(
      process.env.TELEGRAM_BOT_TOKEN ||
        process.env.TELEGRAM_BOT_ID ||
        process.env.TELEGRAM_TOKEN ||
        process.env.BOT_TOKEN
    );
  }

  public isServerConfigured(): boolean {
    return Boolean(this.getBotToken());
  }

  public getDefaultChatId(): string {
    const raw =
      process.env.TELEGRAM_CHAT_ID ||
      process.env.TELEGRAM_SUPERGROUP_ID ||
      process.env.TELEGRAM_GROUP_ID ||
      process.env.CHAT_ID ||
      '';
    return raw.trim().replace(/^['"]|['"]$/g, '');
  }

  public isEnvAutoTopicsEnabled(): boolean {
    const raw = process.env.TELEGRAM_AUTO_TOPICS;
    if (raw === undefined || raw.trim() === '') return true;
    return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
  }

  public getEnvTopics(): Record<string, number> {
    return parseTelegramTopicsEnv(process.env.TELEGRAM_TOPICS);
  }

  public getTopicDiagnostics(chatId?: string): TelegramTopicDiagnostics {
    const targetChat = (chatId ?? this.getDefaultChatId()).trim();
    const envRaw = (process.env.TELEGRAM_TOPICS ?? '').trim();
    const envParsed = this.getEnvTopics();
    const merged = targetChat ? this.getMergedTopics(targetChat) : {};
    const meta = targetChat ? this.chatMetaCache.get(targetChat) : undefined;
    return {
      autoTopicsEnabled: this.isEnvAutoTopicsEnabled(),
      defaultChatIsSupergroup: isSupergroupChatId(targetChat),
      envTopicsRawSet: envRaw.length > 0,
      envTopicsParsedCount: Object.keys(envParsed).length,
      mergedTopicsCount: Object.keys(merged).length,
      staleEnvTopicCount: this.staleEnvTopicKeys.size,
      hydratedFromTelegram: Boolean(targetChat && this.hydratedChats.has(targetChat)),
      hasPinnedRegistry: Boolean(meta?.pinnedRegistryMessageId),
      lastTopicError: this.lastTopicError,
    };
  }

  public getMergedTopics(chatId: string): Record<string, TelegramTopicRecord> {
    const trimmed = chatId.trim();
    if (!trimmed) return {};
    const merged: Record<string, TelegramTopicRecord> = {};

    // 1. Local SQLite stored topics (populated from Telegram hydration: getChat, getMyDescription, getUpdates, or Setup Topics)
    const stored = this.db.getTelegramTopics(trimmed);
    for (const [key, rec] of Object.entries(stored)) {
      if (this.staleEnvTopicKeys.has(`${trimmed}:${key}:${rec.threadId}`)) {
        continue;
      }
      merged[key] = rec;
    }

    // 2. Optional TELEGRAM_TOPICS env overrides win unless Telegram already rejected that exact threadId as stale/deleted
    for (const [key, threadId] of Object.entries(this.getEnvTopics())) {
      if (this.staleEnvTopicKeys.has(`${trimmed}:${key}:${threadId}`)) {
        continue;
      }
      merged[key] = { threadId, topicName: resolveTopicDisplayName(key) };
    }
    return merged;
  }

  private redact(text: string): string {
    const tok = this.getBotToken();
    return tok ? text.split(tok).join('***') : text;
  }

  private async fetchWithNetworkRetry(
    url: string,
    init: RequestInit,
    retries: number,
    retryDelayMs: number
  ): Promise<Response> {
    let lastErr: unknown;
    const totalAttempts = Math.max(1, 1 + retries);
    for (let attempt = 0; attempt < totalAttempts; attempt += 1) {
      try {
        return await fetch(url, init);
      } catch (err) {
        lastErr = err;
        if (attempt + 1 < totalAttempts) {
          await sleep(retryDelayMs * (attempt + 1));
        }
      }
    }
    throw lastErr;
  }

  public async diagnose(
    chatId: string,
    options?: { retries?: number; retryDelayMs?: number }
  ): Promise<TelegramDiagnostics> {
    const tok = this.getBotToken();
    if (!tok) {
      return { ok: false, error: 'TELEGRAM_BOT_TOKEN is not configured on the server.' };
    }

    const base = buildTelegramApiBase(tok);
    if (!base) {
      return {
        ok: false,
        error: 'TELEGRAM_BOT_TOKEN has an invalid format (expected <digits>:<secret> from @BotFather).',
      };
    }

    const retries = Math.max(0, options?.retries ?? 0);
    const retryDelayMs = Math.max(50, options?.retryDelayMs ?? 1500);

    let botUsername: string | undefined;
    try {
      const meRes = await this.fetchWithNetworkRetry(
        `${base}/getMe`,
        { method: 'GET' },
        retries,
        retryDelayMs
      );
      const meJson = (await meRes.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        result?: { username?: string };
      };
      if (!meRes.ok || meJson.ok === false) {
        return {
          ok: false,
          error: meJson.description || `Telegram rejected TELEGRAM_BOT_TOKEN (HTTP ${meRes.status}).`,
        };
      }
      botUsername = meJson.result?.username;
    } catch (err) {
      return {
        ok: false,
        error: this.redact(formatFetchError(err, 'Cannot reach api.telegram.org')),
      };
    }

    const trimmedChat = chatId.trim();
    if (!trimmedChat) {
      return { ok: true, botUsername };
    }

    try {
      const chatRes = await this.fetchWithNetworkRetry(
        `${base}/getChat?chat_id=${encodeURIComponent(trimmedChat)}`,
        { method: 'GET' },
        retries,
        retryDelayMs
      );
      const chatJson = (await chatRes.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        result?: TelegramGetChatResult;
      };
      if (!chatRes.ok || chatJson.ok === false) {
        const desc = chatJson.description || `HTTP ${chatRes.status}`;
        return {
          ok: false,
          botUsername,
          error: `Telegram chat ${trimmedChat} is not reachable (${desc}).`,
          hint: 'Confirm the Chat ID (supergroups start with -100) and that the bot is an admin in the group/channel.',
        };
      }
      const c = chatJson.result ?? {};
      this.applyChatResultMetadata(trimmedChat, c);
      return {
        ok: true,
        botUsername,
        chatTitle: c.title || c.first_name || trimmedChat,
        chatType: c.type,
        isForum: Boolean(c.is_forum),
      };
    } catch (err) {
      return {
        ok: false,
        botUsername,
        error: this.redact(formatFetchError(err, 'getChat request failed')),
      };
    }
  }

  private applyChatResultMetadata(
    chatId: string,
    c: TelegramGetChatResult,
    markHydrated = false,
    extraSources?: {
      botDescriptionTopics?: Record<string, number>;
      updatesTopics?: Record<string, number>;
    }
  ): { recoveredCount: number; isForum: boolean } {
    const pinnedText = c.pinned_message?.text ?? c.pinned_message?.caption ?? '';
    const hasSentinelPin = isSentinelTopicRegistryMessage(pinnedText);
    const prevMeta = this.chatMetaCache.get(chatId);

    const existingDbTopics = this.db.getTelegramTopics(chatId);
    const descTopics = parseTopicsFromChatDescription(c.description);
    const botDescTopics = extraSources?.botDescriptionTopics ?? {};
    const updatesTopics = extraSources?.updatesTopics ?? {};
    const pinnedTopics = hasSentinelPin ? parseTopicsFromPinnedMessage(pinnedText) : {};

    // Authoritative merge precedence (lowest -> highest):
    // 1. getUpdates (only fills keys missing from all registries & existing DB)
    // 2. chat.description [ST:...] (255-char cap; only fills missing keys on diagnose, or overlaid by botDesc/pinned on full hydration)
    // 3. botDescription [ST:<chatId>:...] (512-char cap; never truncated by 255-char group description or displaced by user pins)
    // 4. pinned_message Sentinel Topic Registry (4096-char lossless source of truth)
    const mergedRecovered: Record<string, number> = {};

    for (const [topicKey, threadId] of Object.entries(updatesTopics)) {
      if (!existingDbTopics[topicKey] && !this.staleEnvTopicKeys.has(`${chatId}:${topicKey}:${threadId}`)) {
        mergedRecovered[topicKey] = threadId;
      }
    }
    for (const [topicKey, threadId] of Object.entries(descTopics)) {
      if (this.staleEnvTopicKeys.has(`${chatId}:${topicKey}:${threadId}`)) continue;
      // On non-hydrating diagnose() calls, do not let a potentially stale 255-char description overwrite a fresher SQLite entry
      if (!markHydrated && existingDbTopics[topicKey]) continue;
      mergedRecovered[topicKey] = threadId;
    }
    for (const [topicKey, threadId] of Object.entries(botDescTopics)) {
      if (!this.staleEnvTopicKeys.has(`${chatId}:${topicKey}:${threadId}`)) {
        mergedRecovered[topicKey] = threadId;
      }
    }
    for (const [topicKey, threadId] of Object.entries(pinnedTopics)) {
      if (!this.staleEnvTopicKeys.has(`${chatId}:${topicKey}:${threadId}`)) {
        mergedRecovered[topicKey] = threadId;
      }
    }

    let recoveredCount = 0;
    for (const [topicKey, threadId] of Object.entries(mergedRecovered)) {
      this.db.upsertTelegramTopic(
        chatId,
        topicKey,
        threadId,
        resolveTopicDisplayName(topicKey)
      );
      recoveredCount += 1;
    }

    const pinnedMsgId =
      hasSentinelPin &&
      typeof c.pinned_message?.message_id === 'number' &&
      Number.isInteger(c.pinned_message.message_id)
        ? c.pinned_message.message_id
        : prevMeta?.pinnedRegistryMessageId;

    this.chatMetaCache.set(chatId, {
      isForum: Boolean(c.is_forum),
      chatType: c.type,
      chatTitle: c.title || c.first_name || chatId,
      description: typeof c.description === 'string' ? c.description : prevMeta?.description,
      botDescription: prevMeta?.botDescription,
      pinnedRegistryMessageId: pinnedMsgId,
      pinnedRegistryText: hasSentinelPin ? pinnedText : prevMeta?.pinnedRegistryText,
    });
    if (markHydrated) {
      this.hydratedChats.add(chatId);
    }

    if (recoveredCount > 0) {
      console.log(
        `[Telegram] Restored ${recoveredCount} forum topic(s) from Telegram supergroup ${chatId}`
      );
    }
    return { recoveredCount, isForum: Boolean(c.is_forum) };
  }

  private async tryRecoverTopicsFromBotDescription(
    base: string,
    chatId: string
  ): Promise<Record<string, number>> {
    try {
      const res = await this.fetchWithNetworkRetry(
        `${base}/getMyDescription`,
        { method: 'GET' },
        1,
        400
      );
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        result?: { description?: string };
      };
      if (!res.ok || json.ok === false) return {};
      const botDesc = typeof json.result?.description === 'string' ? json.result.description : '';
      const prevMeta = this.chatMetaCache.get(chatId);
      this.chatMetaCache.set(chatId, {
        ...(prevMeta ?? { isForum: true }),
        botDescription: botDesc,
      });
      return parseTopicsFromBotDescription(botDesc, chatId);
    } catch {
      return {};
    }
  }

  private async tryDiscoverTopicsFromUpdates(
    base: string,
    chatId: string
  ): Promise<Record<string, number>> {
    try {
      const res = await fetch(`${base}/getUpdates?timeout=0&limit=100`, { method: 'GET' });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        result?: Array<{
          message?: {
            chat?: { id?: number | string };
            message_thread_id?: number;
            forum_topic_created?: { name?: string };
            forum_topic_edited?: { name?: string };
            reply_to_message?: {
              message_thread_id?: number;
              forum_topic_created?: { name?: string };
              forum_topic_edited?: { name?: string };
            };
          };
          edited_message?: {
            chat?: { id?: number | string };
            message_thread_id?: number;
            forum_topic_created?: { name?: string };
            forum_topic_edited?: { name?: string };
          };
        }>;
      };
      if (!res.ok || json.ok === false || !Array.isArray(json.result)) return {};

      const discovered: Record<string, number> = {};
      for (const upd of json.result) {
        const msg = upd.message ?? upd.edited_message;
        if (!msg || String(msg.chat?.id ?? '') !== chatId) continue;
        const threadId =
          typeof msg.message_thread_id === 'number' && msg.message_thread_id > 0
            ? msg.message_thread_id
            : typeof upd.message?.reply_to_message?.message_thread_id === 'number' &&
                upd.message.reply_to_message.message_thread_id > 0
              ? upd.message.reply_to_message.message_thread_id
              : null;
        if (!threadId) continue;

        const rawTopicName =
          msg.forum_topic_created?.name ??
          msg.forum_topic_edited?.name ??
          upd.message?.reply_to_message?.forum_topic_created?.name ??
          upd.message?.reply_to_message?.forum_topic_edited?.name;
        if (!rawTopicName || typeof rawTopicName !== 'string') continue;

        const normKey = normalizeParsedTopicKey(rawTopicName);
        if (!normKey) continue;
        if (!this.staleEnvTopicKeys.has(`${chatId}:${normKey}:${threadId}`)) {
          // If multiple updates exist for the same topic name, prefer the highest/newest non-stale threadId
          const prev = discovered[normKey];
          if (prev === undefined || threadId > prev) {
            discovered[normKey] = threadId;
          }
        }
      }

      return discovered;
    } catch {
      return {};
    }
  }

  /**
   * Multi-source Telegram topic discovery before any auto-topic creation runs:
   * 1. `getChat`: reads supergroup description `[ST:...]` and pinned Sentinel Topic Registry message.
   * 2. `getMyDescription`: reads bot's own description `[ST:<chatId>:...]` (works with zero group admin pin/info rights).
   * 3. `getUpdates`: inspects recent `forum_topic_created` / `forum_topic_edited` events in the supergroup by topic name.
   * Available topics are merged in strict authoritative precedence (pinned > botDesc > chatDesc > updates);
   * only truly missing topics are ever created.
   */
  public async hydrateTopicsFromTelegram(
    chatId: string,
    options?: { force?: boolean; retries?: number; retryDelayMs?: number }
  ): Promise<TelegramHydrationResult> {
    const trimmed = chatId.trim();
    const base = buildTelegramApiBase(this.getBotToken());
    if (!base || !isSupergroupChatId(trimmed)) {
      return { ok: false, isForum: false, recoveredCount: 0, error: 'Not a configured forum supergroup' };
    }

    if (!options?.force && this.hydratedChats.has(trimmed)) {
      const meta = this.chatMetaCache.get(trimmed);
      return {
        ok: true,
        isForum: meta?.isForum ?? true,
        recoveredCount: 0,
        alreadyHydrated: true,
      };
    }

    const inFlight = this.hydrateLocks.get(trimmed);
    if (inFlight && !options?.force) {
      return inFlight;
    }

    const retries = Math.max(0, options?.retries ?? 2);
    const retryDelayMs = Math.max(50, options?.retryDelayMs ?? 800);

    const work = (async (): Promise<TelegramHydrationResult> => {
      try {
        const res = await this.fetchWithNetworkRetry(
          `${base}/getChat?chat_id=${encodeURIComponent(trimmed)}`,
          { method: 'GET' },
          retries,
          retryDelayMs
        );
        const json = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          description?: string;
          result?: TelegramGetChatResult;
        };
        if (!res.ok || json.ok === false) {
          return {
            ok: false,
            isForum: false,
            recoveredCount: 0,
            error: json.description || `HTTP ${res.status}`,
          };
        }
        // Collect all auxiliary sources first, then merge once in strict priority order:
        // pinned registry (4096) > bot description (512) > chat description (255) > getUpdates
        const botDescriptionTopics = await this.tryRecoverTopicsFromBotDescription(base, trimmed);
        const updatesTopics = await this.tryDiscoverTopicsFromUpdates(base, trimmed);
        const applied = this.applyChatResultMetadata(trimmed, json.result ?? {}, true, {
          botDescriptionTopics,
          updatesTopics,
        });
        const totalRecovered = Object.keys(this.db.getTelegramTopics(trimmed)).length;
        return {
          ok: true,
          isForum: applied.isForum,
          recoveredCount: totalRecovered,
        };
      } catch (err) {
        return {
          ok: false,
          isForum: false,
          recoveredCount: 0,
          error: this.redact(formatFetchError(err, 'getChat request failed')),
        };
      }
    })();

    this.hydrateLocks.set(trimmed, work);
    try {
      return await work;
    } finally {
      if (this.hydrateLocks.get(trimmed) === work) {
        this.hydrateLocks.delete(trimmed);
      }
    }
  }

  private async pinChatMessageSilent(chatId: string, messageId: number): Promise<boolean> {
    const base = buildTelegramApiBase(this.getBotToken());
    if (!base || !Number.isInteger(messageId) || messageId <= 0) return false;
    try {
      const res = await fetch(`${base}/pinChatMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId.trim(),
          message_id: messageId,
          disable_notification: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean };
      return Boolean(res.ok && data.ok !== false);
    } catch {
      return false;
    }
  }

  private async deleteMessageBestEffort(chatId: string, messageId: number): Promise<void> {
    const base = buildTelegramApiBase(this.getBotToken());
    if (!base || !Number.isInteger(messageId) || messageId <= 0) return;
    try {
      await fetch(`${base}/deleteMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId.trim(),
          message_id: messageId,
        }),
      });
    } catch {
      // ignore cleanup failures
    }
  }

  public async syncTopicsToBotDescription(
    chatId: string,
    existingBotDescription?: string
  ): Promise<boolean> {
    const base = buildTelegramApiBase(this.getBotToken());
    const trimmed = chatId.trim();
    if (!base || !isSupergroupChatId(trimmed)) return false;

    const merged = this.getMergedTopics(trimmed);
    const scopedTag = encodeTopicsToBotDescriptionTag(trimmed, merged);
    if (!scopedTag) return false;

    const meta = this.chatMetaCache.get(trimmed);
    const baseDesc = existingBotDescription ?? meta?.botDescription ?? '';
    const escapedChat = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const scopedRe = new RegExp(`\\[ST:${escapedChat}:[^\\]]+\\]`, 'gi');
    // Only strip this chat's scoped tag and any legacy unscoped tag — preserve other supergroups' scoped tags
    const unscopedTagRe = /\[ST:(?!-100\d+:)[^\]]+\]/gi;
    const cleanBase = baseDesc
      .replace(scopedRe, '')
      .replace(unscopedTagRe, '')
      .trim();
    const maxPrefixLen = Math.max(0, 511 - scopedTag.length);
    const nextDescription = cleanBase
      ? `${cleanBase.slice(0, maxPrefixLen).trim()} ${scopedTag}`.trim()
      : scopedTag;
    if (nextDescription.length > 512) return false;

    if (meta?.botDescription && meta.botDescription.trim() === nextDescription.trim()) {
      return true;
    }

    try {
      const res = await fetch(`${base}/setMyDescription`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: nextDescription }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      const ok = Boolean(
        (res.ok && data.ok !== false) ||
          (data.description ?? '').toLowerCase().includes('not modified')
      );
      if (ok) {
        this.chatMetaCache.set(trimmed, {
          ...(this.chatMetaCache.get(trimmed) ?? { isForum: true }),
          botDescription: nextDescription,
        });
      }
      return ok;
    } catch {
      return false;
    }
  }

  public async syncTopicsToChatDescription(
    chatId: string,
    existingDescription?: string
  ): Promise<boolean> {
    const base = buildTelegramApiBase(this.getBotToken());
    const trimmed = chatId.trim();
    if (!base || !isSupergroupChatId(trimmed)) return false;

    const merged = this.getMergedTopics(trimmed);
    const tag = encodeTopicsToChatDescriptionTag(merged);
    if (!tag) return false;

    const meta = this.chatMetaCache.get(trimmed);
    const baseDesc = existingDescription ?? meta?.description ?? '';
    const cleanBase = baseDesc.replace(CHAT_DESC_TOPICS_RE, '').trim();
    const maxPrefixLen = Math.max(0, 254 - tag.length);
    const nextDescription = cleanBase
      ? `${cleanBase.slice(0, maxPrefixLen).trim()} ${tag}`.trim()
      : tag;
    if (nextDescription.length > 255) return false;

    // Skip no-op write if Telegram already holds this exact description
    if (meta?.description && meta.description.trim() === nextDescription.trim()) {
      return true;
    }

    try {
      const res = await fetch(`${base}/setChatDescription`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: trimmed,
          description: nextDescription,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      const ok = Boolean(
        (res.ok && data.ok !== false) ||
          (data.description ?? '').toLowerCase().includes('not modified')
      );
      if (ok) {
        this.chatMetaCache.set(trimmed, {
          ...(this.chatMetaCache.get(trimmed) ?? { isForum: true }),
          description: nextDescription,
        });
      }
      return ok;
    } catch {
      return false;
    }
  }

  /**
   * Persists the complete supergroup topic map directly inside Telegram so it survives every
   * ephemeral Render redeploy with zero TELEGRAM_TOPICS env vars and zero hardcoded IDs:
   * 1. Primary (4096 chars): edits an existing pinned Sentinel Topic Registry message in-place,
   *    or sends & silently pins one in General.
   * 2. Supergroup description mirror (255 chars): updates `[ST:...]` inside the supergroup description.
   * 3. Bot description mirror (512 chars): updates `[ST:<chatId>:...]` via `setMyDescription`
   *    (requires zero supergroup pin/info admin rights and cannot be displaced by user pins).
   */
  public async persistTopicsToTelegram(chatId: string): Promise<{
    ok: boolean;
    pinned: boolean;
    description: boolean;
    botDescription?: boolean;
  }> {
    const trimmed = chatId.trim();
    if (!this.isServerConfigured() || !isSupergroupChatId(trimmed)) {
      return { ok: false, pinned: false, description: false, botDescription: false };
    }

    // Strictly serialize per-chat Telegram registry writes so concurrent callers never pin duplicate registry messages
    const prevPersist =
      this.persistLocks.get(trimmed) ??
      Promise.resolve({ ok: false, pinned: false, description: false, botDescription: false });

    const work = prevPersist
      .catch(() => ({ ok: false, pinned: false, description: false, botDescription: false }))
      .then(async () => {
        const merged = this.getMergedTopics(trimmed);
        const expectedTag = encodeTopicsToChatDescriptionTag(merged);
        const registryHtml = formatPinnedTopicsRegistryHtml(merged);
        if (!registryHtml) {
          return { ok: true, pinned: false, description: false, botDescription: false };
        }

        let pinned = false;
        const meta = this.chatMetaCache.get(trimmed);
        const existingPinId = meta?.pinnedRegistryMessageId;

        if (existingPinId) {
          if (expectedTag && meta?.pinnedRegistryText && meta.pinnedRegistryText.includes(expectedTag)) {
            pinned = true;
          } else {
            const edited = await this.editMessageText(trimmed, existingPinId, registryHtml);
            if (edited.ok) {
              pinned = true;
              this.chatMetaCache.set(trimmed, {
                ...(this.chatMetaCache.get(trimmed) ?? { isForum: true }),
                pinnedRegistryMessageId: existingPinId,
                pinnedRegistryText: registryHtml,
              });
            }
          }
        }

        if (!pinned) {
          const sent = await this.sendMessage(trimmed, registryHtml, {
            disableNotification: true,
            allowFallbackToMain: true,
          });
          if (sent.ok && typeof sent.messageId === 'number') {
            const didPin = await this.pinChatMessageSilent(trimmed, sent.messageId);
            if (didPin) {
              pinned = true;
              this.chatMetaCache.set(trimmed, {
                ...(this.chatMetaCache.get(trimmed) ?? { isForum: true }),
                pinnedRegistryMessageId: sent.messageId,
                pinnedRegistryText: registryHtml,
              });
            } else {
              // Bot lacks Pin Messages right — remove the unpinned registry message to keep General clean
              await this.deleteMessageBestEffort(trimmed, sent.messageId);
            }
          }
        }

        const description = await this.syncTopicsToChatDescription(
          trimmed,
          this.chatMetaCache.get(trimmed)?.description
        );
        const botDescription = await this.syncTopicsToBotDescription(
          trimmed,
          this.chatMetaCache.get(trimmed)?.botDescription
        );

        if (!pinned && !description && !botDescription && !this.warnedNoPersistChats.has(trimmed)) {
          this.warnedNoPersistChats.add(trimmed);
          console.warn(
            `[Telegram] Could not persist topic map inside ${trimmed} — grant the bot "Pin Messages" or "Change Group Info" admin right so topics are never duplicated across Render redeploys.`
          );
        }

        return {
          ok: pinned || description || botDescription,
          pinned,
          description,
          botDescription,
        };
      });

    this.persistLocks.set(trimmed, work);
    try {
      return await work;
    } finally {
      if (this.persistLocks.get(trimmed) === work) {
        this.persistLocks.delete(trimmed);
      }
    }
  }

  public async createForumTopic(
    chatId: string,
    name: string,
    iconColor: number
  ): Promise<{ threadId: number | null; error?: string }> {
    const base = buildTelegramApiBase(this.getBotToken());
    if (!base) return { threadId: null, error: 'TELEGRAM_BOT_TOKEN not configured or invalid format' };

    const url = `${base}/createForumTopic`;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId.trim(),
            name,
            icon_color: iconColor,
          }),
        });
      } catch (err) {
        return {
          threadId: null,
          error: this.redact(err instanceof Error ? err.message : 'createForumTopic request failed'),
        };
      }

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        parameters?: { retry_after?: number };
        result?: { message_thread_id?: number };
      };

      if (res.status === 429) {
        const waitSec = Math.min(Number(data.parameters?.retry_after ?? 5) + 1, 30);
        await sleep(waitSec * 1000);
        continue;
      }

      if (!res.ok || data.ok === false || !data.result?.message_thread_id) {
        return {
          threadId: null,
          error: data.description || `HTTP ${res.status}`,
        };
      }

      return { threadId: Number(data.result.message_thread_id) };
    }
    return { threadId: null, error: 'Rate-limited while creating Telegram topic' };
  }

  public async reopenForumTopic(chatId: string, threadId: number): Promise<boolean> {
    const base = buildTelegramApiBase(this.getBotToken());
    if (!base || !Number.isInteger(threadId) || threadId <= 0) return false;
    try {
      const res = await fetch(`${base}/reopenForumTopic`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId.trim(),
          message_thread_id: threadId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (res.ok && data.ok !== false) return true;
      // Already open is effectively a success
      if ((data.description ?? '').toLowerCase().includes('topic_not_modified')) return true;
      return false;
    } catch {
      return false;
    }
  }

  public async reopenGeneralForumTopic(chatId: string): Promise<boolean> {
    const base = buildTelegramApiBase(this.getBotToken());
    if (!base || !isSupergroupChatId(chatId)) return false;
    try {
      const res = await fetch(`${base}/reopenGeneralForumTopic`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (res.ok && data.ok !== false) return true;
      if ((data.description ?? '').toLowerCase().includes('topic_not_modified')) return true;
      return false;
    } catch {
      return false;
    }
  }

  public async ensureTopics(
    chatId: string,
    specs: TelegramTopicSpec[],
    options?: { allowAuto?: boolean; forceRetry?: boolean; createDelayMs?: number }
  ): Promise<{
    topics: Record<string, TelegramTopicRecord>;
    created: string[];
    error?: string;
    hint?: string;
  }> {
    const trimmed = chatId.trim();
    const existing = this.getMergedTopics(trimmed);
    const allowAuto = options?.allowAuto ?? this.isEnvAutoTopicsEnabled();

    if (!this.isServerConfigured() || !allowAuto || !isSupergroupChatId(trimmed)) {
      return { topics: existing, created: [] };
    }

    if (options?.forceRetry) {
      this.disabledAutoChats.delete(trimmed);
    }
    const disabledUntil = this.disabledAutoChats.get(trimmed);
    if (disabledUntil !== undefined && Date.now() < disabledUntil) {
      return { topics: existing, created: [] };
    }
    if (disabledUntil !== undefined) {
      this.disabledAutoChats.delete(trimmed);
    }

    // Strictly chain per-chat topic discovery & creation so concurrent callers never race or create duplicate topics
    const prevLock = this.ensureLocks.get(trimmed) ?? Promise.resolve({ topics: existing, created: [] });
    const createDelayMs = Math.max(0, options?.createDelayMs ?? 1500);

    const work = prevLock
      .catch(() => ({ topics: this.getMergedTopics(trimmed), created: [] as string[] }))
      .then(async () => {
        const created: string[] = [];
        let lastErr: string | undefined;
        let lastHint: string | undefined;

        // Mandatory hydration gate: always verify existing persisted/available topics from Telegram
        // (getChat pinned registry + description, getMyDescription, and getUpdates) BEFORE creating any topic.
        if (!this.hydratedChats.has(trimmed)) {
          const hydrated = await this.hydrateTopicsFromTelegram(trimmed);
          if (!hydrated.ok) {
            lastErr = hydrated.error ?? 'Could not verify existing Telegram topic registry';
            console.warn(
              `[Telegram] Skipping auto-topic creation in ${trimmed}: could not read Telegram chat state (${lastErr}) — preventing duplicates.`
            );
            return { topics: this.getMergedTopics(trimmed), created, error: lastErr };
          }
          if (!hydrated.isForum) {
            lastErr = 'Supergroup does not have Topics enabled';
            lastHint = topicErrorHint('forum');
            this.disabledAutoChats.set(trimmed, Date.now() + 30_000);
            return {
              topics: this.getMergedTopics(trimmed),
              created,
              error: lastErr,
              hint: lastHint,
            };
          }
        }

        const current = this.getMergedTopics(trimmed);
        const existingNames = new Set(
          Object.values(current).map((rec) => rec.topicName.trim().toLowerCase())
        );
        const uniqueSpecs = new Map<string, TelegramTopicSpec>();
        for (const spec of specs) {
          const normKey = normalizeParsedTopicKey(spec.key) ?? spec.key;
          const normName = spec.name.trim().toLowerCase();
          if (current[normKey] || existingNames.has(normName) || uniqueSpecs.has(normKey)) {
            continue;
          }
          uniqueSpecs.set(normKey, normKey === spec.key ? spec : { ...spec, key: normKey });
          existingNames.add(normName);
        }

        const ordered = Array.from(uniqueSpecs.values()).sort((a, b) => {
          if (a.kind === 'auto_limits' && b.kind !== 'auto_limits') return 1;
          if (b.kind === 'auto_limits' && a.kind !== 'auto_limits') return -1;
          if (a.kind === 'price' && b.kind !== 'price') return 1;
          if (b.kind === 'price' && a.kind !== 'price') return -1;
          const msA = TF_SORT_MS[a.tf ?? '15m'] ?? 900_000;
          const msB = TF_SORT_MS[b.tf ?? '15m'] ?? 900_000;
          if (msA !== msB) return msA - msB;
          return (a.direction === 'bearish' ? 1 : 0) - (b.direction === 'bearish' ? 1 : 0);
        });

        try {
          for (let i = 0; i < ordered.length; i += 1) {
            const spec = ordered[i];
            const res = await this.createForumTopic(trimmed, spec.name, spec.color);
            if (res.threadId === null) {
              lastErr = res.error;
              lastHint = res.error ? topicErrorHint(res.error) : undefined;
              this.lastTopicError = {
                chatId: trimmed,
                topicKey: spec.key,
                error: res.error ?? 'Unknown createForumTopic error',
                hint: lastHint || undefined,
                at: new Date().toISOString(),
              };
              // Short cooldown (30s) so transient errors recover without permanently blocking topic routing
              this.disabledAutoChats.set(trimmed, Date.now() + 30_000);
              console.warn(
                `[Telegram] Could not create topic '${spec.name}' in ${trimmed}: ${res.error}${
                  lastHint ? ` -> ${lastHint}` : ''
                }`
              );
              break;
            }
            this.db.upsertTelegramTopic(trimmed, spec.key, res.threadId, spec.name);
            this.recentlyCreatedTopics.set(`${trimmed}:${spec.key}:${res.threadId}`, Date.now());
            current[spec.key] = { threadId: res.threadId, topicName: spec.name };
            this.lastTopicError = null;
            created.push(spec.name);
            console.log(`[Telegram] Created forum topic '${spec.name}' (thread ${res.threadId}) in ${trimmed}`);
            if (ordered.length > 1 && i < ordered.length - 1 && createDelayMs > 0) {
              await sleep(createDelayMs);
            }
          }
        } finally {
          const meta = this.chatMetaCache.get(trimmed);
          const expectedChatTag = encodeTopicsToChatDescriptionTag(current);
          const expectedBotTag = encodeTopicsToBotDescriptionTag(trimmed, current);
          const hasSyncedChatStore =
            Boolean(
              expectedChatTag &&
                meta?.pinnedRegistryMessageId &&
                meta?.pinnedRegistryText &&
                meta.pinnedRegistryText.includes(expectedChatTag)
            ) ||
            Boolean(expectedChatTag && meta?.description && meta.description.includes(expectedChatTag)) ||
            Boolean(expectedBotTag && meta?.botDescription && meta.botDescription.includes(expectedBotTag));
          const needsInitialTelegramPersist = Object.keys(current).length > 0 && !hasSyncedChatStore;
          if (created.length > 0 || needsInitialTelegramPersist) {
            await this.persistTopicsToTelegram(trimmed).catch(() => {});
          }
        }

        return { topics: current, created, error: lastErr, hint: lastHint };
      });

    this.ensureLocks.set(trimmed, work);
    try {
      return await work;
    } finally {
      if (this.ensureLocks.get(trimmed) === work) {
        this.ensureLocks.delete(trimmed);
      }
    }
  }

  public collectTopicSpecsFromRules(rules: AlertRuleRecord[]): TelegramTopicSpec[] {
    const specs: TelegramTopicSpec[] = [];
    const seen = new Set<string>();

    for (const rule of rules) {
      if (PRICE_CONDITIONS.has(rule.conditionType)) {
        if (!seen.has('price')) {
          seen.add('price');
          specs.push({
            kind: 'price',
            key: 'price',
            name: 'Price Alerts',
            color: TELEGRAM_PRICE_TOPIC_COLOR,
          });
        }
        continue;
      }

      if (rule.conditionType === 'smc_ob_tap') {
        // Order Block taps can fire in either Bullish or Bearish direction
        for (const dir of ['bullish', 'bearish'] as const) {
          const normTf = normalizeTelegramTf(rule.timeframe);
          const key = buildTopicKey(normTf, dir);
          if (!seen.has(key)) {
            seen.add(key);
            specs.push({
              kind: 'tf_dir',
              tf: normTf,
              direction: dir,
              key,
              name: buildTopicName(normTf, dir),
              color: TELEGRAM_TOPIC_COLORS[dir],
            });
          }
        }
        continue;
      }

      const spec = resolveAlertTopicSpec(rule.conditionType, rule.timeframe);
      if (!seen.has(spec.key)) {
        seen.add(spec.key);
        specs.push(spec);
      }
    }

    return specs;
  }

  public buildSetupTopicSpecs(
    timeframes?: string[],
    includePrice = true
  ): TelegramTopicSpec[] {
    const tfs =
      timeframes && timeframes.length > 0
        ? Array.from(new Set(timeframes.map((t) => normalizeTelegramTf(t))))
        : [...DEFAULT_SETUP_TIMEFRAMES];

    const specs: TelegramTopicSpec[] = [];
    for (const tf of tfs) {
      for (const dir of ['bullish', 'bearish'] as const) {
        specs.push({
          kind: 'tf_dir',
          tf,
          direction: dir,
          key: buildTopicKey(tf, dir),
          name: buildTopicName(tf, dir),
          color: TELEGRAM_TOPIC_COLORS[dir],
        });
      }
    }
    if (includePrice) {
      specs.push({
        kind: 'price',
        key: 'price',
        name: 'Price Alerts',
        color: TELEGRAM_PRICE_TOPIC_COLOR,
      });
    }
    return specs;
  }

  public async sendMessage(
    chatId: string,
    htmlText: string,
    options?: {
      topicId?: number | null;
      topicKey?: string;
      allowFallbackToMain?: boolean;
      disableNotification?: boolean;
    }
  ): Promise<{
    ok: boolean;
    messageId?: number;
    fellBackToMain?: boolean;
    staleTopic?: boolean;
    error?: string;
  }> {
    const base = buildTelegramApiBase(this.getBotToken());
    const trimmedChat = chatId.trim();
    if (!base || !trimmedChat) {
      return { ok: false, error: 'Telegram bot token or chat ID is not configured.' };
    }

    let topicId = options?.topicId ?? null;
    let fellBackToMain = false;
    let triedReopenTopic = false;
    let triedReopenGeneral = false;
    let triedPlainText = false;
    let triedRecentPropagationRetry = false;
    let useHtml = true;
    const allowFallbackToMain = options?.allowFallbackToMain !== false;

    const url = `${base}/sendMessage`;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const textToSend = useHtml
        ? htmlText
        : htmlText
            .replace(/<[^>]+>/g, '')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&amp;/g, '&');
      const payload: Record<string, unknown> = {
        chat_id: trimmedChat,
        text: textToSend,
        disable_web_page_preview: true,
      };
      if (useHtml) {
        payload.parse_mode = 'HTML';
      }
      if (options?.disableNotification) {
        payload.disable_notification = true;
      }
      if (topicId && Number.isInteger(topicId) && topicId > 0) {
        payload.message_thread_id = topicId;
      }

      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } catch (err) {
        const msg = this.redact(err instanceof Error ? err.message : 'Telegram request failed');
        if (attempt < 3) {
          await sleep((attempt + 1) * 1000);
          continue;
        }
        return {
          ok: false,
          error: msg,
        };
      }

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        parameters?: { retry_after?: number };
        result?: { message_id?: number };
      };

      if (res.status === 429) {
        const waitSec = Math.min(Number(data.parameters?.retry_after ?? 5) + 1, 30);
        await sleep(waitSec * 1000);
        continue;
      }

      if (!res.ok || data.ok === false) {
        const desc = data.description || `HTTP ${res.status}`;
        const lowDesc = desc.toLowerCase();
        if (useHtml && !triedPlainText && lowDesc.includes("can't parse entities")) {
          triedPlainText = true;
          useHtml = false;
          continue;
        }
        const isClosedTopic =
          Boolean(topicId) && (lowDesc.includes('topic_closed') || lowDesc.includes('topic is closed'));
        if (isClosedTopic && topicId && !triedReopenTopic) {
          triedReopenTopic = true;
          const reopened = await this.reopenForumTopic(trimmedChat, topicId);
          if (reopened) {
            console.log(`[Telegram] Reopened closed forum topic ${topicId} in ${trimmedChat}`);
            continue;
          }
        }
        const isClosedGeneral =
          !topicId && (lowDesc.includes('topic_closed') || lowDesc.includes('topic is closed'));
        if (isClosedGeneral && !triedReopenGeneral && isSupergroupChatId(trimmedChat)) {
          triedReopenGeneral = true;
          const reopened = await this.reopenGeneralForumTopic(trimmedChat);
          if (reopened) {
            console.log(`[Telegram] Reopened closed General topic in ${trimmedChat}`);
            continue;
          }
        }
        const isDeletedOrMissingTopic =
          Boolean(topicId) &&
          !isClosedTopic &&
          (lowDesc.includes('message thread not found') ||
            lowDesc.includes('topic_deleted') ||
            lowDesc.includes('topic_not_found') ||
            lowDesc.includes('topic_id_invalid') ||
            lowDesc.includes('forum_topic_not_found'));
        const isFreshlyCreated =
          isDeletedOrMissingTopic &&
          this.isRecentlyCreatedTopic(trimmedChat, options?.topicKey, topicId);
        if (isFreshlyCreated && !triedRecentPropagationRetry) {
          triedRecentPropagationRetry = true;
          await sleep(750);
          continue;
        }
        const isUnusableTopic = isDeletedOrMissingTopic || isClosedTopic;
        if (isUnusableTopic) {
          // Never delete or mark stale a topic that was just created within the grace window (prevents duplicates on Telegram DC lag)
          const markAsStale = isDeletedOrMissingTopic && !isFreshlyCreated;
          if (markAsStale && options?.topicKey && topicId) {
            this.staleEnvTopicKeys.add(`${trimmedChat}:${options.topicKey}:${topicId}`);
            // Conditional delete by exact thread_id so concurrent stale failures never delete a newly created replacement topic
            this.db.deleteTelegramTopic(trimmedChat, options.topicKey, topicId);
            this.disabledAutoChats.delete(trimmedChat);
            this.lastTopicError = {
              chatId: trimmedChat,
              topicKey: options.topicKey,
              error: desc,
              hint: topicErrorHint(desc) || undefined,
              at: new Date().toISOString(),
            };
          }
          if (!allowFallbackToMain) {
            return { ok: false, staleTopic: markAsStale, error: desc };
          }
          console.warn(
            `[Telegram] Topic ${topicId} unusable in ${trimmedChat} (${desc}) — falling back to General`
          );
          topicId = null;
          fellBackToMain = true;
          continue;
        }
        return { ok: false, error: desc };
      }

      const messageId =
        typeof data.result?.message_id === 'number' && Number.isInteger(data.result.message_id)
          ? data.result.message_id
          : undefined;
      return { ok: true, messageId, fellBackToMain };
    }

    return { ok: false, error: 'Telegram sendMessage exhausted retries' };
  }

  public async editMessageText(
    chatId: string,
    messageId: number,
    htmlText: string
  ): Promise<{ ok: boolean; error?: string }> {
    const base = buildTelegramApiBase(this.getBotToken());
    const trimmedChat = chatId.trim();
    if (!base || !trimmedChat || !Number.isInteger(messageId) || messageId <= 0) {
      return { ok: false, error: 'Telegram bot token, chat ID, or message ID is invalid.' };
    }

    const url = `${base}/editMessageText`;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      let res: Response;
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: trimmedChat,
            message_id: messageId,
            text: htmlText,
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          }),
        });
      } catch (err) {
        const msg = this.redact(err instanceof Error ? err.message : 'Telegram editMessageText failed');
        if (attempt < 3) {
          await sleep((attempt + 1) * 1000);
          continue;
        }
        return { ok: false, error: msg };
      }

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        parameters?: { retry_after?: number };
      };

      if (res.status === 429) {
        const waitSec = Math.min(Number(data.parameters?.retry_after ?? 5) + 1, 30);
        await sleep(waitSec * 1000);
        continue;
      }

      if (!res.ok || data.ok === false) {
        const desc = data.description || `HTTP ${res.status}`;
        if (desc.toLowerCase().includes('message is not modified')) {
          return { ok: true };
        }
        return { ok: false, error: desc };
      }

      return { ok: true };
    }

    return { ok: false, error: 'Telegram editMessageText exhausted retries' };
  }

  public async sendAlert(params: {
    chatId: string;
    autoTopics: boolean;
    rule: Pick<
      AlertRuleRecord,
      'symbol' | 'timeframe' | 'conditionType' | 'thresholdValue' | 'thresholdUpper' | 'trendline' | 'note'
    >;
    triggerPrice: number;
    message: string;
    isTest?: boolean;
  }): Promise<boolean> {
    const trimmedChat = (params.chatId || this.getDefaultChatId()).trim();
    if (!this.isServerConfigured() || !trimmedChat) {
      console.warn(
        `[Telegram] Skipping alert (${params.rule.symbol} ${params.rule.conditionType}): ${
          !this.isServerConfigured() ? 'TELEGRAM_BOT_TOKEN not configured' : 'No Telegram Chat ID configured'
        }`
      );
      return false;
    }

    const spec = resolveAlertTopicSpec(params.rule.conditionType, params.rule.timeframe, params.message);
    const canUseTopics = params.autoTopics && isSupergroupChatId(trimmedChat);
    let topics = this.getMergedTopics(trimmedChat);

    if (!topics[spec.key] && isSupergroupChatId(trimmedChat)) {
      if (canUseTopics) {
        const ensured = await this.ensureTopics(trimmedChat, [spec], {
          allowAuto: true,
          forceRetry: true,
        });
        topics = ensured.topics;
      } else if (!this.hydratedChats.has(trimmedChat)) {
        await this.hydrateTopicsFromTelegram(trimmedChat);
        topics = this.getMergedTopics(trimmedChat);
      }
    }

    let threadId: number | null = topics[spec.key]?.threadId ?? null;
    if (!threadId) {
      const reason = !isSupergroupChatId(trimmedChat)
        ? `chatId '${trimmedChat}' is not a supergroup (-100...)`
        : !params.autoTopics
          ? `autoTopics disabled and '${spec.key}' missing from TELEGRAM_TOPICS`
          : this.lastTopicError?.error ?? 'topic creation failed';
      console.warn(
        `[Telegram] Routing '${spec.name}' (${spec.key}) to General in ${trimmedChat}: ${reason}`
      );
    }
    const html = formatTelegramAlertHtml({
      rule: params.rule,
      triggerPrice: params.triggerPrice,
      message: params.message,
      spec,
      isTest: params.isTest,
    });

    let fallbackThreadId: number | null = threadId;
    // When a forum topic is expected, fail over to any backup candidate or recreate a stale/deleted topic BEFORE falling back to General
    if (threadId && canUseTopics) {
      const firstTry = await this.sendMessage(trimmedChat, html, {
        topicId: threadId,
        topicKey: spec.key,
        allowFallbackToMain: false,
      });
      if (firstTry.ok) return true;
      if (firstTry.staleTopic) {
        const failoverCandidate = this.getMergedTopics(trimmedChat)[spec.key]?.threadId ?? null;
        if (failoverCandidate && failoverCandidate !== threadId) {
          threadId = failoverCandidate;
        } else {
          const recreated = await this.ensureTopics(trimmedChat, [spec], {
            allowAuto: true,
            forceRetry: true,
          });
          threadId = recreated.topics[spec.key]?.threadId ?? null;
        }
        fallbackThreadId = threadId;
        if (threadId) {
          const secondTry = await this.sendMessage(trimmedChat, html, {
            topicId: threadId,
            topicKey: spec.key,
            allowFallbackToMain: true,
          });
          if (secondTry.ok && !secondTry.fellBackToMain) {
            this.db.upsertTelegramTopic(trimmedChat, spec.key, threadId, spec.name);
            if (failoverCandidate && failoverCandidate === threadId) {
              void this.persistTopicsToTelegram(trimmedChat).catch(() => {});
            }
          }
          if (!secondTry.ok) {
            console.warn(
              `[Telegram] Price/rule alert failed after topic recovery (${params.rule.symbol} -> ${trimmedChat}): ${secondTry.error ?? 'unknown error'}`
            );
          }
          return secondTry.ok;
        }
      } else {
        // Non-stale failure on topic (e.g. TOPIC_CLOSED when bot lacks reopen rights) -> fall back to General cleanly
        console.warn(
          `[Telegram] Topic ${threadId} (${spec.key}) rejected alert (${firstTry.error ?? 'unknown'}) — retrying in General`
        );
        fallbackThreadId = null;
      }
    }

    const sent = await this.sendMessage(trimmedChat, html, {
      topicId: fallbackThreadId,
      topicKey: spec.key,
      allowFallbackToMain: true,
    });

    if (sent.fellBackToMain && sent.staleTopic && canUseTopics) {
      void this.ensureTopics(trimmedChat, [spec], { allowAuto: true, forceRetry: true });
    }

    if (!sent.ok) {
      console.warn(
        `[Telegram] Failed to send ${spec.name} alert (${params.rule.symbol} -> ${trimmedChat}): ${sent.error ?? 'unknown error'}`
      );
    }

    return sent.ok;
  }

  public async sendSmcGroupAlert(params: {
    chatId: string;
    autoTopics: boolean;
    timeframe: string;
    direction: TelegramDirection;
    combo: string[];
    symbols: string[];
    closeTimeMs: number;
    isTest?: boolean;
  }): Promise<boolean> {
    const res = await this.deliverSmcGroupAlert(params);
    return res.ok;
  }

  public async deliverSmcDigestAlert(params: {
    chatId: string;
    autoTopics: boolean;
    timeframe: string;
    direction: TelegramDirection;
    signalsBySymbol: Record<string, readonly string[]>;
    closeTimeMs: number;
    isTest?: boolean;
  }): Promise<{ ok: boolean; chatId: string; threadId: number | null; messageIds: number[] }> {
    const trimmedChat = (params.chatId || this.getDefaultChatId()).trim();
    if (!this.isServerConfigured() || !trimmedChat) {
      return { ok: false, chatId: trimmedChat, threadId: null, messageIds: [] };
    }
    const chunks = formatTelegramSmcDigestHtml({
      timeframe: params.timeframe,
      direction: params.direction,
      signalsBySymbol: params.signalsBySymbol,
      closeTimeMs: params.closeTimeMs,
      isTest: params.isTest,
    });
    if (chunks.length === 0) {
      return { ok: false, chatId: trimmedChat, threadId: null, messageIds: [] };
    }
    return this.deliverTopicChunks({
      chatId: trimmedChat,
      autoTopics: params.autoTopics,
      timeframe: params.timeframe,
      direction: params.direction,
      chunks,
    });
  }

  public async updateSmcDigestAlert(params: {
    chatId: string;
    threadId: number | null;
    messageIds: number[];
    timeframe: string;
    direction: TelegramDirection;
    signalsBySymbol: Record<string, readonly string[]>;
    closeTimeMs: number;
    isTest?: boolean;
  }): Promise<{ ok: boolean; messageIds: number[] }> {
    const trimmedChat = (params.chatId || this.getDefaultChatId()).trim();
    if (!this.isServerConfigured() || !trimmedChat) {
      return { ok: false, messageIds: params.messageIds };
    }
    const chunks = formatTelegramSmcDigestHtml({
      timeframe: params.timeframe,
      direction: params.direction,
      signalsBySymbol: params.signalsBySymbol,
      closeTimeMs: params.closeTimeMs,
      isTest: params.isTest,
    });
    if (chunks.length === 0) {
      return { ok: false, messageIds: params.messageIds };
    }
    return this.updateTopicChunks({
      chatId: trimmedChat,
      threadId: params.threadId,
      messageIds: params.messageIds,
      timeframe: params.timeframe,
      direction: params.direction,
      chunks,
    });
  }

  private async deliverTopicChunks(params: {
    chatId: string;
    autoTopics: boolean;
    timeframe: string;
    direction: TelegramDirection;
    chunks: string[];
  }): Promise<{ ok: boolean; chatId: string; threadId: number | null; messageIds: number[] }> {
    const trimmedChat = params.chatId;
    const normTf = normalizeTelegramTf(params.timeframe);
    const spec: TelegramTopicSpec = {
      kind: 'tf_dir',
      tf: normTf,
      direction: params.direction,
      key: buildTopicKey(normTf, params.direction),
      name: buildTopicName(normTf, params.direction),
      color: TELEGRAM_TOPIC_COLORS[params.direction],
    };

    const canUseTopics = params.autoTopics && isSupergroupChatId(trimmedChat);
    let topics = this.getMergedTopics(trimmedChat);

    if (!topics[spec.key] && isSupergroupChatId(trimmedChat)) {
      if (canUseTopics) {
        const ensured = await this.ensureTopics(trimmedChat, [spec], {
          allowAuto: true,
          forceRetry: true,
        });
        topics = ensured.topics;
      } else if (!this.hydratedChats.has(trimmedChat)) {
        await this.hydrateTopicsFromTelegram(trimmedChat);
        topics = this.getMergedTopics(trimmedChat);
      }
    }

    let threadId = topics[spec.key]?.threadId ?? null;
    if (!threadId) {
      const reason = !isSupergroupChatId(trimmedChat)
        ? `chatId '${trimmedChat}' is not a supergroup (-100...)`
        : !params.autoTopics
          ? `autoTopics disabled and '${spec.key}' missing from TELEGRAM_TOPICS`
          : this.lastTopicError?.error ?? 'topic creation failed';
      console.warn(
        `[Telegram] Routing SMC alert '${spec.name}' (${spec.key}) to General in ${trimmedChat}: ${reason}`
      );
    }
    let allOk = true;
    const messageIds: number[] = [];

    for (let idx = 0; idx < params.chunks.length; idx += 1) {
      const html = params.chunks[idx];
      let sentOk = false;
      let msgId: number | undefined;

      if (threadId && canUseTopics) {
        const firstTry = await this.sendMessage(trimmedChat, html, {
          topicId: threadId,
          topicKey: spec.key,
          allowFallbackToMain: false,
        });
        if (firstTry.ok) {
          sentOk = true;
          msgId = firstTry.messageId;
        } else if (firstTry.staleTopic) {
          const failoverCandidate = this.getMergedTopics(trimmedChat)[spec.key]?.threadId ?? null;
          if (failoverCandidate && failoverCandidate !== threadId) {
            threadId = failoverCandidate;
          } else {
            const recreated = await this.ensureTopics(trimmedChat, [spec], {
              allowAuto: true,
              forceRetry: true,
            });
            threadId = recreated.topics[spec.key]?.threadId ?? null;
          }
          if (threadId) {
            const secondTry = await this.sendMessage(trimmedChat, html, {
              topicId: threadId,
              topicKey: spec.key,
              allowFallbackToMain: true,
            });
            if (secondTry.ok && !secondTry.fellBackToMain) {
              this.db.upsertTelegramTopic(trimmedChat, spec.key, threadId, spec.name);
              if (failoverCandidate && failoverCandidate === threadId) {
                void this.persistTopicsToTelegram(trimmedChat).catch(() => {});
              }
            }
            sentOk = secondTry.ok;
            msgId = secondTry.messageId;
          }
        }
      }

      if (!sentOk) {
        const sent = await this.sendMessage(trimmedChat, html, {
          topicId: threadId,
          topicKey: spec.key,
          allowFallbackToMain: true,
        });
        sentOk = sent.ok;
        msgId = sent.messageId;
        if (sent.fellBackToMain && sent.staleTopic && canUseTopics) {
          void this.ensureTopics(trimmedChat, [spec], { allowAuto: true, forceRetry: true });
        }
      }

      if (sentOk && typeof msgId === 'number') {
        messageIds.push(msgId);
      }
      if (!sentOk) allOk = false;
      if (params.chunks.length > 1 && idx < params.chunks.length - 1) {
        await sleep(350);
      }
    }

    return { ok: allOk, chatId: trimmedChat, threadId, messageIds };
  }

  private async updateTopicChunks(params: {
    chatId: string;
    threadId: number | null;
    messageIds: number[];
    timeframe: string;
    direction: TelegramDirection;
    chunks: string[];
  }): Promise<{ ok: boolean; messageIds: number[] }> {
    const trimmedChat = params.chatId;
    const normTf = normalizeTelegramTf(params.timeframe);
    const topicKey = buildTopicKey(normTf, params.direction);
    const nextMessageIds: number[] = [];
    let allOk = true;

    for (let idx = 0; idx < params.chunks.length; idx += 1) {
      const html = params.chunks[idx];
      const existingId = params.messageIds[idx];
      if (typeof existingId === 'number' && existingId > 0) {
        const edited = await this.editMessageText(trimmedChat, existingId, html);
        if (edited.ok) {
          nextMessageIds.push(existingId);
          continue;
        }
      }

      const sent = await this.sendMessage(trimmedChat, html, {
        topicId: params.threadId,
        topicKey,
        allowFallbackToMain: true,
      });
      if (sent.ok && typeof sent.messageId === 'number') {
        nextMessageIds.push(sent.messageId);
      } else if (typeof existingId === 'number' && existingId > 0) {
        nextMessageIds.push(existingId);
      }
      if (!sent.ok) allOk = false;
    }

    return { ok: allOk, messageIds: nextMessageIds };
  }

  public async deliverSmcGroupAlert(params: {
    chatId: string;
    autoTopics: boolean;
    timeframe: string;
    direction: TelegramDirection;
    combo: string[];
    symbols: string[];
    closeTimeMs: number;
    isTest?: boolean;
  }): Promise<{ ok: boolean; chatId: string; threadId: number | null; messageIds: number[] }> {
    const trimmedChat = (params.chatId || this.getDefaultChatId()).trim();
    if (!this.isServerConfigured() || !trimmedChat) {
      return { ok: false, chatId: trimmedChat, threadId: null, messageIds: [] };
    }

    const chunks = formatTelegramSmcGroupHtml({
      timeframe: params.timeframe,
      combo: params.combo,
      direction: params.direction,
      symbols: params.symbols,
      closeTimeMs: params.closeTimeMs,
      isTest: params.isTest,
    });
    if (chunks.length === 0) {
      return { ok: false, chatId: trimmedChat, threadId: null, messageIds: [] };
    }

    return this.deliverTopicChunks({
      chatId: trimmedChat,
      autoTopics: params.autoTopics,
      timeframe: params.timeframe,
      direction: params.direction,
      chunks,
    });
  }

  public async updateSmcGroupAlert(params: {
    chatId: string;
    threadId: number | null;
    messageIds: number[];
    timeframe: string;
    direction: TelegramDirection;
    combo: string[];
    symbols: string[];
    closeTimeMs: number;
    isTest?: boolean;
  }): Promise<{ ok: boolean; messageIds: number[] }> {
    const trimmedChat = (params.chatId || this.getDefaultChatId()).trim();
    if (!this.isServerConfigured() || !trimmedChat) {
      return { ok: false, messageIds: params.messageIds };
    }

    const chunks = formatTelegramSmcGroupHtml({
      timeframe: params.timeframe,
      combo: params.combo,
      direction: params.direction,
      symbols: params.symbols,
      closeTimeMs: params.closeTimeMs,
      isTest: params.isTest,
    });
    if (chunks.length === 0) {
      return { ok: false, messageIds: params.messageIds };
    }

    return this.updateTopicChunks({
      chatId: trimmedChat,
      threadId: params.threadId,
      messageIds: params.messageIds,
      timeframe: params.timeframe,
      direction: params.direction,
      chunks,
    });
  }

  /**
   * Runs on every server boot / deploy / restart:
   * - Validates bot token & target chat(s)
   * - Reads already-synced topics from DB / TELEGRAM_TOPICS without creating duplicates
   * - Sends "Sentinel Chart Bot Connected" message to Telegram
   */
  public async notifyStartup(
    activeRules: Array<AlertRuleRecord & { userId: string }>,
    extraActiveCountByChat?: { defaultChat?: number; byUser?: Map<string, number> },
    options?: { retryDelayMs?: number }
  ): Promise<void> {
    if (!this.isServerConfigured()) {
      console.log('[Telegram] TELEGRAM_BOT_TOKEN not set — skipping startup Telegram notification');
      return;
    }

    const startupRetryOpts = {
      retries: 3,
      retryDelayMs: options?.retryDelayMs ?? 1500,
    };

    const chatTargets = new Map<string, { autoTopics: boolean; count: number }>();
    const defaultChat = this.getDefaultChatId();
    if (defaultChat && isValidTelegramChatId(defaultChat)) {
      chatTargets.set(defaultChat, {
        autoTopics: this.isEnvAutoTopicsEnabled(),
        count: activeRules.length + (extraActiveCountByChat?.defaultChat ?? 0),
      });
    }

    const userChats = this.db.listConfiguredTelegramChats();
    for (const item of userChats) {
      if (!item.telegramChatId || !isValidTelegramChatId(item.telegramChatId)) continue;
      const userRulesCount =
        activeRules.filter((r) => r.userId === item.userId).length +
        (extraActiveCountByChat?.byUser?.get(item.userId) ?? 0);
      const existing = chatTargets.get(item.telegramChatId);
      if (existing) {
        existing.autoTopics = existing.autoTopics || item.autoTopics;
      } else {
        chatTargets.set(item.telegramChatId, {
          autoTopics: item.autoTopics && this.isEnvAutoTopicsEnabled(),
          count: userRulesCount,
        });
      }
    }

    if (chatTargets.size === 0) {
      const diag = await this.diagnose('', startupRetryOpts);
      if (diag.ok) {
        console.log(
          `[Telegram] Bot @${diag.botUsername} OK (no TELEGRAM_CHAT_ID or user Chat ID configured yet)`
        );
      } else {
        console.warn(`[Telegram] Bot token check failed: ${diag.error}`);
      }
      return;
    }

    for (const [chatId, target] of chatTargets.entries()) {
      const diag = await this.diagnose(chatId, startupRetryOpts);
      if (!diag.ok) {
        console.log(`[Telegram] Startup check skipped for ${chatId}: ${diag.error}`);
        continue;
      }

      console.log(
        `[Telegram] Bot @${diag.botUsername} connected to ${diag.chatTitle ?? chatId} (${diag.chatType ?? 'chat'}${
          diag.chatType === 'supergroup' ? (diag.isForum ? ' · Topics ON' : ' · Topics OFF') : ''
        })`
      );

      const rawEnvTopics = (process.env.TELEGRAM_TOPICS ?? '').trim();
      const parsedEnvTopics = this.getEnvTopics();
      if (rawEnvTopics && Object.keys(parsedEnvTopics).length === 0) {
        console.warn(
          '[Telegram] TELEGRAM_TOPICS env var is set but parsed 0 valid entries — check JSON format (e.g. {"15m_bullish":2,"1h_bullish":4,"price":6})'
        );
      }

      // Never auto-create forum topics on deploy/restart (Telegram has no listForumTopics API,
      // so creating on startup duplicates topics whenever ephemeral disk resets).
      // Existing topics from SQLite or TELEGRAM_TOPICS are reused, and missing topics
      // are only created on explicit Setup Topics or when an alert is actually triggered.
      const topics = this.getMergedTopics(chatId);
      const topicCount = Object.keys(topics).length;
      const topicStatusLine =
        diag.chatType === 'supergroup'
          ? diag.isForum
            ? topicCount > 0
              ? ` · <b>${topicCount}</b> topic(s) ready`
              : target.autoTopics
                ? ' · Topics ON (auto-create ready)'
                : ' · ⚠️ Topics ON, 0 mapped (set TELEGRAM_TOPICS or enable Auto-Topics)'
            : ' · ⚠️ Group Topics OFF (alerts route to General)'
          : '';
      const html = [
        '✅ <u><b>Sentinel Chart Bot Connected</b></u>',
        '',
        `Feed: Bybit V5 Linear Perpetuals`,
        `Active alerts: <b>${target.count}</b>${topicStatusLine}`,
        '',
        `🕒 ${escapeTelegramHtml(formatDisplayTime())}`,
      ].join('\n');

      const res = await this.sendMessage(chatId, html);
      if (!res.ok) {
        console.warn(`[Telegram] Startup message failed for ${chatId}: ${res.error}`);
      }
    }
  }

  private sentLimitAlertKeys = new Set<string>();

  /**
   * Sends an idempotent Limit auto-trade lifecycle alert (placed / filled / cancelled)
   * into the dedicated "Auto Limit Orders" forum topic (`key: 'auto_limits'`).
   */
  public async sendAutoLimitOrderAlert(
    chatId: string,
    params: {
      orderId: string;
      status: 'placed' | 'filled' | 'cancelled';
      platform: string;
      symbol: string;
      timeframe: string;
      side: 'Buy' | 'Sell';
      entryPrice: number;
      entrySource?: string;
      stopLoss?: number | null;
      takeProfit?: number | null;
      riskReward?: number | null;
      fillDistancePct?: number | null;
      reason?: string;
      expiresAtMs?: number | null;
    },
    options?: { autoTopics?: boolean }
  ): Promise<{ ok: boolean; deduplicated?: boolean; topicId?: number | null; error?: string }> {
    const trimmedChat = chatId.trim();
    if (!this.isServerConfigured() || !trimmedChat || !isValidTelegramChatId(trimmedChat)) {
      return { ok: false, error: 'Telegram not configured' };
    }
    const dedupKey = `${trimmedChat}:${params.orderId}:${params.status}`;
    if (this.sentLimitAlertKeys.has(dedupKey)) {
      return { ok: true, deduplicated: true };
    }

    const topicKey = 'auto_limits';
    const spec: TelegramTopicSpec = {
      kind: 'auto_limits',
      key: topicKey,
      name: 'Auto Limit Orders',
      color: TELEGRAM_LIMIT_TOPIC_COLOR,
    };

    let topicId: number | null = this.getMergedTopics(trimmedChat)[topicKey]?.threadId ?? null;
    if (
      !topicId &&
      isSupergroupChatId(trimmedChat) &&
      (options?.autoTopics ?? this.isEnvAutoTopicsEnabled())
    ) {
      const ensured = await this.ensureTopics(trimmedChat, [spec], {
        allowAuto: true,
        createDelayMs: 250,
      });
      topicId = ensured.topics[topicKey]?.threadId ?? null;
    }

    const statusBadge =
      params.status === 'filled'
        ? '✅ <b>LIMIT FILLED</b>'
        : params.status === 'cancelled'
          ? '⚠️ <b>LIMIT CANCELLED</b>'
          : '🎯 <b>LIMIT PLACED</b>';
    const sideLabel = params.side === 'Buy' ? '🟢 LONG' : '🔴 SHORT';
    const fmtPx = (v?: number | null) =>
      typeof v === 'number' && Number.isFinite(v) && v > 0
        ? v < 1
          ? v.toFixed(5)
          : v < 100
            ? v.toFixed(3)
            : v.toFixed(2)
        : '—';

    const lines = [
      `${statusBadge} · <b>${escapeTelegramHtml(params.symbol)}</b> (${escapeTelegramHtml(params.timeframe)})`,
      `${sideLabel} · <b>${escapeTelegramHtml(params.platform.toUpperCase())}</b>`,
      `Entry: <code>${fmtPx(params.entryPrice)}</code>${
        params.entrySource ? ` (${escapeTelegramHtml(params.entrySource)})` : ''
      }`,
      `SL: <code>${fmtPx(params.stopLoss)}</code> · TP: <code>${fmtPx(params.takeProfit)}</code>${
        typeof params.riskReward === 'number' && Number.isFinite(params.riskReward)
          ? ` · R:R <b>1:${params.riskReward.toFixed(2)}</b>`
          : ''
      }`,
    ];
    if (
      params.status === 'placed' &&
      typeof params.fillDistancePct === 'number' &&
      Number.isFinite(params.fillDistancePct)
    ) {
      lines.push(`Distance to fill: <b>${params.fillDistancePct.toFixed(2)}%</b>`);
    }
    if (params.status === 'placed' && params.expiresAtMs && params.expiresAtMs > 0) {
      lines.push(`Expires: ${escapeTelegramHtml(formatDisplayTime(params.expiresAtMs))}`);
    }
    if (params.reason) {
      lines.push(`Note: <i>${escapeTelegramHtml(params.reason)}</i>`);
    }
    lines.push('', `🕒 ${escapeTelegramHtml(formatDisplayTime())}`);

    const sent = await this.sendMessage(trimmedChat, lines.join('\n'), {
      topicId,
      topicKey,
      allowFallbackToMain: true,
    });
    if (sent.ok) {
      this.sentLimitAlertKeys.add(dedupKey);
      if (this.sentLimitAlertKeys.size > 500) {
        const first = this.sentLimitAlertKeys.values().next().value;
        if (first) this.sentLimitAlertKeys.delete(first);
      }
      return { ok: true, topicId };
    }
    return { ok: false, topicId, error: sent.error };
  }

  /**
   * Sends the daily 10-line Morning Brief or emergency Stop/Flat/Kill notice
   * into a dedicated "Desk Brief" forum topic (`key: 'desk_brief'`).
   */
  public async sendDeskBriefAlert(
    chatId: string,
    params: { title: string; bodyText: string },
    options?: { autoTopics?: boolean }
  ): Promise<{ ok: boolean; topicId?: number | null; error?: string }> {
    const trimmedChat = chatId.trim();
    if (!this.isServerConfigured() || !trimmedChat || !isValidTelegramChatId(trimmedChat)) {
      return { ok: false, error: 'Telegram not configured' };
    }

    const topicKey = 'desk_brief';
    const spec: TelegramTopicSpec = {
      kind: 'desk_brief',
      key: topicKey,
      name: 'Desk Brief',
      color: TELEGRAM_LIMIT_TOPIC_COLOR,
    };

    let topicId: number | null = this.getMergedTopics(trimmedChat)[topicKey]?.threadId ?? null;
    if (
      !topicId &&
      isSupergroupChatId(trimmedChat) &&
      (options?.autoTopics ?? this.isEnvAutoTopicsEnabled())
    ) {
      const ensured = await this.ensureTopics(trimmedChat, [spec], {
        allowAuto: true,
        createDelayMs: 250,
      });
      topicId = ensured.topics[topicKey]?.threadId ?? null;
    }

    const message = [
      `<b>${escapeTelegramHtml(params.title)}</b>`,
      '',
      escapeTelegramHtml(params.bodyText),
      '',
      `🕒 ${escapeTelegramHtml(formatDisplayTime())}`,
    ].join('\n');

    const sent = await this.sendMessage(trimmedChat, message, {
      topicId,
      topicKey,
      allowFallbackToMain: true,
    });
    return sent.ok ? { ok: true, topicId } : { ok: false, topicId, error: sent.error };
  }
}
