import { Router } from 'express';
import type { AppDatabase } from '../db/database.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import type { AlertWorker } from '../alerts/alertWorker.ts';
import type { PaperTradingWorker } from '../trading/paperTradingWorker.ts';
import {
  TelegramService,
  TELEGRAM_PRICE_TOPIC_COLOR,
  escapeTelegramHtml,
  formatDisplayTime,
  isSupergroupChatId,
  isValidTelegramChatId,
} from '../alerts/telegramService.ts';
import { WebPushService, sanitizeWebPushSubscription } from '../alerts/webPushService.ts';
import { createAuthMiddleware, type AuthenticatedRequest } from '../auth/authService.ts';
import { isValidInterval, normalizeSymbol } from '../bybit/parser.ts';
import {
  CRYPTOCAP_USDTD_SYMBOL,
  DEFAULT_ALERT_CHANNELS,
  evaluateTrendlinePriceAt,
  isCryptocapUsdtD,
  isTrendlineAlertCondition,
  normalizeTrendlineGeometry,
} from '../../shared/types.ts';
import { extractFilledPaperOrders } from '../../shared/orderFillAlerts.ts';
import {
  MAX_PAPER_EXECUTIONS,
  MAX_PAPER_HISTORY,
  arePaperAccountsEquivalent,
  dedupePaperExecutions,
  reconcilePaperAccountState,
  sanitizeCancelledOrderIds,
} from '../../src/lib/paperTrading.ts';
import type {
  AlertChannel,
  AlertConditionType,
  PaperAccountState,
  PaperClosedTrade,
  PaperOrder,
  PaperPosition,
  SmcCombineMode,
  SmcDirection,
  SmcSentinelAlertRule,
  SmcSentinelTimeframe,
  SmcTrendFilter,
  TradeExecutionMarker,
} from '../../shared/types.ts';

const ALLOWED_SMC_TIMEFRAMES = new Set<SmcSentinelTimeframe>([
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
]);
const ALLOWED_SMC_COMBINE = new Set<SmcCombineMode>(['all', 'any']);
const ALLOWED_SMC_TREND = new Set<SmcTrendFilter>(['any', 'strong_65', 'htf_aligned']);
const ALLOWED_SMC_DIRECTIONS = new Set<SmcDirection>(['bullish', 'bearish']);

function sanitizeSmcRule(raw: unknown): SmcSentinelAlertRule | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 80) : '';
  const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 80) : '';
  if (!id || !name) return null;

  const timeframes = Array.isArray(r.timeframes)
    ? Array.from(
        new Set(
          r.timeframes.filter(
            (t): t is SmcSentinelTimeframe =>
              typeof t === 'string' && ALLOWED_SMC_TIMEFRAMES.has(t as SmcSentinelTimeframe)
          )
        )
      )
    : [];
  if (timeframes.length === 0) timeframes.push('1H');

  const events = Array.isArray(r.events)
    ? Array.from(
        new Set(
          r.events
            .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
            .map((e) => e.trim().slice(0, 64))
        )
      ).slice(0, 40)
    : [];

  const combine: SmcCombineMode =
    typeof r.combine === 'string' && ALLOWED_SMC_COMBINE.has(r.combine as SmcCombineMode)
      ? (r.combine as SmcCombineMode)
      : 'all';

  const directions = Array.isArray(r.directions)
    ? Array.from(
        new Set(
          r.directions.filter(
            (d): d is SmcDirection =>
              typeof d === 'string' && ALLOWED_SMC_DIRECTIONS.has(d as SmcDirection)
          )
        )
      )
    : [];
  if (directions.length === 0) directions.push('bullish', 'bearish');

  const trendFilter: SmcTrendFilter =
    typeof r.trendFilter === 'string' && ALLOWED_SMC_TREND.has(r.trendFilter as SmcTrendFilter)
      ? (r.trendFilter as SmcTrendFilter)
      : 'any';

  const symbols = Array.isArray(r.symbols)
    ? Array.from(
        new Set(
          r.symbols
            .map((s) => normalizeSymbol(s))
            .filter((s): s is string => Boolean(s))
        )
      ).slice(0, 200)
    : [];

  const channels = Array.isArray(r.channels)
    ? Array.from(
        new Set(
          r.channels.filter(
            (c): c is AlertChannel =>
              typeof c === 'string' && ALLOWED_CHANNELS.has(c)
          )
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

function sanitizeSmcWatchlist(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const sym = normalizeSymbol(item);
    if (sym && !seen.has(sym)) {
      seen.add(sym);
      out.push(sym);
      if (out.length >= 200) break;
    }
  }
  return out;
}

const ALLOWED_ALERT_CONDITIONS = new Set<AlertConditionType>([
  'price_above',
  'price_below',
  'rect_enter',
  'rect_exit',
  'rect_inside',
  'rect_outside',
  'trendline_cross',
  'trendline_cross_up',
  'trendline_cross_down',
  'trendline_above',
  'trendline_below',
  'rsi_above',
  'rsi_below',
  'ema_cross_bull',
  'ema_cross_bear',
  'candle_close_above',
  'candle_close_below',
  'smc_bos_bull',
  'smc_bos_bear',
  'smc_choch_bull',
  'smc_choch_bear',
  'smc_ob_tap',
]);

const ALLOWED_CHANNELS = new Set(['in_app', 'telegram', 'fcm']);
const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_SNAPSHOT_BYTES = 2_000_000;

function sanitizeTrailingStopPayload(
  raw: unknown
): PaperPosition['trailingStop'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const t = raw as Record<string, unknown>;
  const callbackDist =
    typeof t.callbackDist === 'number' && Number.isFinite(t.callbackDist) && t.callbackDist > 0
      ? t.callbackDist
      : 0;
  if (callbackDist <= 0) return undefined;
  const activationPrice =
    typeof t.activationPrice === 'number' &&
    Number.isFinite(t.activationPrice) &&
    t.activationPrice > 0
      ? t.activationPrice
      : undefined;
  const stepSize =
    typeof t.stepSize === 'number' && Number.isFinite(t.stepSize) && t.stepSize > 0
      ? t.stepSize
      : undefined;
  const activated = t.activated === true;
  return {
    callbackDist,
    ...(activationPrice !== undefined ? { activationPrice } : {}),
    ...(stepSize !== undefined ? { stepSize } : {}),
    ...(activated ? { activated } : {}),
  };
}

function sanitizePaperAccountPayload(raw: unknown): PaperAccountState | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const balanceUsd =
    typeof r.balanceUsd === 'number' && Number.isFinite(r.balanceUsd) ? r.balanceUsd : 10_000;
  const startingBalanceUsd =
    typeof r.startingBalanceUsd === 'number' &&
    Number.isFinite(r.startingBalanceUsd) &&
    r.startingBalanceUsd > 0
      ? r.startingBalanceUsd
      : 10_000;

  const positions: PaperPosition[] = [];
  if (Array.isArray(r.positions)) {
    for (const item of r.positions.slice(0, 100)) {
      if (!item || typeof item !== 'object') continue;
      const p = item as Record<string, unknown>;
      const id = typeof p.id === 'string' && p.id.trim() ? p.id.trim().slice(0, 80) : '';
      const symbol = normalizeSymbol(p.symbol);
      const side = p.side === 'Buy' || p.side === 'Sell' ? p.side : null;
      const qty = typeof p.qty === 'number' && Number.isFinite(p.qty) && p.qty > 0 ? p.qty : 0;
      const entryPrice =
        typeof p.entryPrice === 'number' && Number.isFinite(p.entryPrice) && p.entryPrice > 0
          ? p.entryPrice
          : 0;
      if (!id || !symbol || !side || !qty || !entryPrice) continue;
      const trailingStop = sanitizeTrailingStopPayload(p.trailingStop);
      const initialQty =
        typeof p.initialQty === 'number' && Number.isFinite(p.initialQty) && p.initialQty > 0
          ? p.initialQty
          : undefined;
      const lastQty =
        typeof p.lastQty === 'number' && Number.isFinite(p.lastQty) && p.lastQty > 0
          ? p.lastQty
          : undefined;
      const entrySource =
        typeof p.entrySource === 'string' && p.entrySource.trim()
          ? p.entrySource.trim().slice(0, 64)
          : undefined;
      const initialRiskDist =
        typeof p.initialRiskDist === 'number' &&
        Number.isFinite(p.initialRiskDist) &&
        p.initialRiskDist > 0
          ? p.initialRiskDist
          : undefined;
      const breakevenTriggerPrice =
        typeof p.breakevenTriggerPrice === 'number' &&
        Number.isFinite(p.breakevenTriggerPrice) &&
        p.breakevenTriggerPrice > 0
          ? p.breakevenTriggerPrice
          : undefined;
      const breakevenStopPrice =
        typeof p.breakevenStopPrice === 'number' &&
        Number.isFinite(p.breakevenStopPrice) &&
        p.breakevenStopPrice > 0
          ? p.breakevenStopPrice
          : undefined;
      positions.push({
        id,
        symbol,
        side,
        qty,
        entryPrice,
        ...(entrySource ? { entrySource } : {}),
        leverage:
          typeof p.leverage === 'number' && Number.isFinite(p.leverage) && p.leverage > 0
            ? p.leverage
            : 10,
        takeProfit:
          typeof p.takeProfit === 'number' && Number.isFinite(p.takeProfit) && p.takeProfit > 0
            ? p.takeProfit
            : null,
        stopLoss:
          typeof p.stopLoss === 'number' && Number.isFinite(p.stopLoss) && p.stopLoss > 0
            ? p.stopLoss
            : null,
        ...(trailingStop ? { trailingStop } : {}),
        ...(initialQty !== undefined ? { initialQty } : {}),
        ...(lastQty !== undefined ? { lastQty } : {}),
        ...(initialRiskDist !== undefined ? { initialRiskDist } : {}),
        ...(breakevenTriggerPrice !== undefined ? { breakevenTriggerPrice } : {}),
        ...(breakevenStopPrice !== undefined ? { breakevenStopPrice } : {}),
        ...(p.breakevenApplied === true ? { breakevenApplied: true } : {}),
        ...(typeof p.orderCreatedAt === 'number' &&
        Number.isFinite(p.orderCreatedAt) &&
        p.orderCreatedAt > 0
          ? { orderCreatedAt: Math.round(p.orderCreatedAt) }
          : {}),
        openedAt:
          typeof p.openedAt === 'number' && Number.isFinite(p.openedAt) ? p.openedAt : Date.now(),
        ...(typeof p.stopLossUpdatedAt === 'number' &&
        Number.isFinite(p.stopLossUpdatedAt) &&
        p.stopLossUpdatedAt > 0
          ? { stopLossUpdatedAt: Math.round(p.stopLossUpdatedAt) }
          : {}),
        ...(typeof p.takeProfitUpdatedAt === 'number' &&
        Number.isFinite(p.takeProfitUpdatedAt) &&
        p.takeProfitUpdatedAt > 0
          ? { takeProfitUpdatedAt: Math.round(p.takeProfitUpdatedAt) }
          : {}),
      });
    }
  }

  const VALID_ORDER_TIMEFRAMES = new Set<SmcSentinelTimeframe>([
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
  ]);
  const orders: PaperOrder[] = [];
  if (Array.isArray(r.orders)) {
    for (const item of r.orders.slice(0, 100)) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const id = typeof o.id === 'string' && o.id.trim() ? o.id.trim().slice(0, 80) : '';
      const symbol = normalizeSymbol(o.symbol);
      const side = o.side === 'Buy' || o.side === 'Sell' ? o.side : null;
      const orderType = o.orderType === 'Limit' || o.orderType === 'Stop' ? o.orderType : null;
      const qty = typeof o.qty === 'number' && Number.isFinite(o.qty) && o.qty > 0 ? o.qty : 0;
      const price =
        typeof o.price === 'number' && Number.isFinite(o.price) && o.price > 0 ? o.price : 0;
      if (!id || !symbol || !side || !orderType || !qty || !price) continue;
      const trailingStop = sanitizeTrailingStopPayload(o.trailingStop);
      const ocoGroupId =
        typeof o.ocoGroupId === 'string' && o.ocoGroupId.trim()
          ? o.ocoGroupId.trim().slice(0, 80)
          : undefined;
      const expiresAtMs =
        typeof o.expiresAtMs === 'number' && Number.isFinite(o.expiresAtMs) && o.expiresAtMs > 0
          ? Math.round(o.expiresAtMs)
          : undefined;
      const entrySource =
        typeof o.entrySource === 'string' && o.entrySource.trim()
          ? o.entrySource.trim().slice(0, 64)
          : undefined;
      const timeframe =
        typeof o.timeframe === 'string' &&
        VALID_ORDER_TIMEFRAMES.has(o.timeframe as SmcSentinelTimeframe)
          ? (o.timeframe as SmcSentinelTimeframe)
          : undefined;
      const strategyTag =
        typeof o.strategyTag === 'string' && o.strategyTag.trim()
          ? o.strategyTag.trim().slice(0, 64)
          : undefined;
      const initialRiskDist =
        typeof o.initialRiskDist === 'number' &&
        Number.isFinite(o.initialRiskDist) &&
        o.initialRiskDist > 0
          ? o.initialRiskDist
          : undefined;
      const breakevenTriggerPrice =
        typeof o.breakevenTriggerPrice === 'number' &&
        Number.isFinite(o.breakevenTriggerPrice) &&
        o.breakevenTriggerPrice > 0
          ? o.breakevenTriggerPrice
          : undefined;
      const breakevenStopPrice =
        typeof o.breakevenStopPrice === 'number' &&
        Number.isFinite(o.breakevenStopPrice) &&
        o.breakevenStopPrice > 0
          ? o.breakevenStopPrice
          : undefined;
      orders.push({
        id,
        symbol,
        side,
        orderType,
        qty,
        price,
        leverage:
          typeof o.leverage === 'number' && Number.isFinite(o.leverage) && o.leverage > 0
            ? o.leverage
            : 10,
        takeProfit:
          typeof o.takeProfit === 'number' && Number.isFinite(o.takeProfit) && o.takeProfit > 0
            ? o.takeProfit
            : null,
        stopLoss:
          typeof o.stopLoss === 'number' && Number.isFinite(o.stopLoss) && o.stopLoss > 0
            ? o.stopLoss
            : null,
        ...(trailingStop ? { trailingStop } : {}),
        ...(o.postOnly === true ? { postOnly: true } : {}),
        ...(o.reduceOnly === true ? { reduceOnly: true } : {}),
        ...(ocoGroupId ? { ocoGroupId } : {}),
        ...(expiresAtMs !== undefined ? { expiresAtMs } : {}),
        ...(entrySource ? { entrySource } : {}),
        ...(timeframe ? { timeframe } : {}),
        ...(typeof o.cancelOnTpHit === 'boolean' ? { cancelOnTpHit: o.cancelOnTpHit } : {}),
        ...(typeof o.cancelOnOppositeBreak === 'boolean'
          ? { cancelOnOppositeBreak: o.cancelOnOppositeBreak }
          : {}),
        ...(o.isAutoTrade === true ? { isAutoTrade: true } : {}),
        ...(strategyTag ? { strategyTag } : {}),
        ...(initialRiskDist !== undefined ? { initialRiskDist } : {}),
        ...(breakevenTriggerPrice !== undefined ? { breakevenTriggerPrice } : {}),
        ...(breakevenStopPrice !== undefined ? { breakevenStopPrice } : {}),
        createdAt:
          typeof o.createdAt === 'number' && Number.isFinite(o.createdAt)
            ? o.createdAt
            : Date.now(),
      });
    }
  }

  const history: PaperClosedTrade[] = [];
  if (Array.isArray(r.history)) {
    for (const item of r.history.slice(0, MAX_PAPER_HISTORY)) {
      if (!item || typeof item !== 'object') continue;
      const h = item as Record<string, unknown>;
      const id = typeof h.id === 'string' && h.id.trim() ? h.id.trim().slice(0, 80) : '';
      const symbol = normalizeSymbol(h.symbol);
      const side = h.side === 'Buy' || h.side === 'Sell' ? h.side : null;
      const qty = typeof h.qty === 'number' && Number.isFinite(h.qty) && h.qty > 0 ? h.qty : 0;
      const entryPrice =
        typeof h.entryPrice === 'number' && Number.isFinite(h.entryPrice) && h.entryPrice > 0
          ? h.entryPrice
          : 0;
      const exitPrice =
        typeof h.exitPrice === 'number' && Number.isFinite(h.exitPrice) && h.exitPrice > 0
          ? h.exitPrice
          : 0;
      const pnlUsd = typeof h.pnlUsd === 'number' && Number.isFinite(h.pnlUsd) ? h.pnlUsd : 0;
      const reason =
        h.reason === 'manual' || h.reason === 'take_profit' || h.reason === 'stop_loss'
          ? h.reason
          : 'manual';
      if (!id || !symbol || !side || !qty || !entryPrice || !exitPrice) continue;
      const orderCreatedAt =
        typeof h.orderCreatedAt === 'number' &&
        Number.isFinite(h.orderCreatedAt) &&
        h.orderCreatedAt > 0
          ? Math.round(h.orderCreatedAt)
          : undefined;
      const openedAt =
        typeof h.openedAt === 'number' && Number.isFinite(h.openedAt) && h.openedAt > 0
          ? Math.round(h.openedAt)
          : undefined;
      const leverage =
        typeof h.leverage === 'number' && Number.isFinite(h.leverage) && h.leverage >= 1 && h.leverage <= 200
          ? Math.round(h.leverage * 100) / 100
          : undefined;
      history.push({
        id,
        symbol,
        side,
        qty,
        entryPrice,
        exitPrice,
        ...(leverage !== undefined ? { leverage } : {}),
        pnlUsd,
        reason,
        ...(h.partial === true ? { partial: true } : {}),
        ...(orderCreatedAt !== undefined ? { orderCreatedAt } : {}),
        ...(openedAt !== undefined ? { openedAt } : {}),
        closedAt:
          typeof h.closedAt === 'number' && Number.isFinite(h.closedAt) ? h.closedAt : Date.now(),
      });
    }
  }

  const executions: TradeExecutionMarker[] = [];
  if (Array.isArray(r.executions)) {
    for (const item of r.executions.slice(0, MAX_PAPER_EXECUTIONS)) {
      if (!item || typeof item !== 'object') continue;
      const e = item as Record<string, unknown>;
      const id = typeof e.id === 'string' && e.id.trim() ? e.id.trim().slice(0, 96) : '';
      const symbol = normalizeSymbol(e.symbol);
      const side = e.side === 'Buy' || e.side === 'Sell' ? e.side : null;
      const action = e.action === 'exit' ? 'exit' : e.action === 'entry' ? 'entry' : null;
      const qty = typeof e.qty === 'number' && Number.isFinite(e.qty) && e.qty > 0 ? e.qty : 0;
      const price =
        typeof e.price === 'number' && Number.isFinite(e.price) && e.price > 0 ? e.price : 0;
      const execTimeMs =
        typeof e.execTimeMs === 'number' && Number.isFinite(e.execTimeMs) && e.execTimeMs > 0
          ? Math.round(e.execTimeMs)
          : 0;
      if (!id || !symbol || !side || !action || !qty || !price || !execTimeMs) continue;
      const orderType =
        e.orderType === 'Market' || e.orderType === 'Limit' || e.orderType === 'Stop'
          ? e.orderType
          : undefined;
      const reason =
        e.reason === 'manual' || e.reason === 'take_profit' || e.reason === 'stop_loss'
          ? e.reason
          : undefined;
      const pnlUsd =
        typeof e.pnlUsd === 'number' && Number.isFinite(e.pnlUsd) ? e.pnlUsd : undefined;
      const sourceDrawingId =
        typeof e.sourceDrawingId === 'string' && e.sourceDrawingId.trim()
          ? e.sourceDrawingId.trim().slice(0, 80)
          : undefined;
      executions.push({
        id,
        broker: 'paper',
        symbol,
        side,
        action,
        qty,
        price,
        execTimeMs,
        ...(orderType ? { orderType } : {}),
        ...(reason ? { reason } : {}),
        ...(pnlUsd !== undefined ? { pnlUsd } : {}),
        ...(sourceDrawingId ? { sourceDrawingId } : {}),
      });
    }
  }

  const dedupedExecutions = dedupePaperExecutions(executions, history, MAX_PAPER_EXECUTIONS);
  const cancelledOrderIds = sanitizeCancelledOrderIds(r.cancelledOrderIds);
  const resetAt =
    typeof r.resetAt === 'number' && Number.isFinite(r.resetAt) && r.resetAt > 0
      ? Math.round(r.resetAt)
      : undefined;
  const updatedAt =
    typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) && r.updatedAt > 0
      ? Math.round(r.updatedAt)
      : Date.now();

  return {
    balanceUsd,
    startingBalanceUsd,
    positions,
    orders,
    history,
    executions: dedupedExecutions,
    ...(cancelledOrderIds ? { cancelledOrderIds } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
    updatedAt,
  };
}

export function createUserRouter(
  db: AppDatabase,
  bybitRest: BybitRestClient,
  alertWorker?: AlertWorker,
  telegramService?: TelegramService,
  wsHub?: BybitWsHub,
  paperTradingWorker?: PaperTradingWorker
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  const tg = telegramService ?? alertWorker?.telegram ?? new TelegramService(db);
  const webPush = alertWorker?.webPush ?? new WebPushService(db);

  router.use(requireAuth);

  router.get('/watchlist', (req: AuthenticatedRequest, res) => {
    const result = db.getWatchlist(req.user!.id);
    res.json(result);
  });

  router.put('/watchlist', async (req: AuthenticatedRequest, res) => {
    const rawSymbols = req.body?.symbols;
    if (!Array.isArray(rawSymbols) || rawSymbols.length === 0 || rawSymbols.length > 200) {
      res
        .status(400)
        .json({ error: 'Watchlist must contain between 1 and 200 Bybit perpetual symbols.' });
      return;
    }

    try {
      let validSet: Set<string> | null = null;
      try {
        const validInstruments = await bybitRest.getLinearPerpInstruments();
        if (validInstruments.length > 0) {
          validSet = new Set(validInstruments.map((i) => i.symbol));
          validSet.add(CRYPTOCAP_USDTD_SYMBOL);
        }
      } catch {
        // If Bybit instruments-info is momentarily rate-limited, fall back to strict symbol format validation
        validSet = null;
      }

      const cleaned: string[] = [];
      const seen = new Set<string>();
      for (const item of rawSymbols) {
        const norm = normalizeSymbol(item);
        if (!norm || seen.has(norm)) continue;
        const formatOk = isCryptocapUsdtD(norm) || /^[A-Z0-9]{3,24}$/.test(norm);
        if (!formatOk) continue;
        if (validSet && !validSet.has(norm) && !isCryptocapUsdtD(norm)) continue;
        seen.add(norm);
        cleaned.push(norm);
      }

      if (cleaned.length === 0) {
        res.status(400).json({ error: 'No valid Bybit Linear Perpetual symbols provided.' });
        return;
      }

      const saved = db.saveWatchlist(req.user!.id, cleaned);
      res.json(saved);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to save watchlist symbols';
      res.status(502).json({ error: message });
    }
  });

  router.get('/layouts', (req: AuthenticatedRequest, res) => {
    res.json({ layouts: db.listLayouts(req.user!.id) });
  });

  router.post('/layouts', async (req: AuthenticatedRequest, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const layoutType = req.body?.layoutType;
    const configJson =
      typeof req.body?.configJson === 'string'
        ? req.body.configJson
        : JSON.stringify(req.body?.config ?? {});

    if (!name || name.length > 64) {
      res.status(400).json({ error: 'Layout name is required (max 64 chars).' });
      return;
    }
    if (!['1x1', '1x2', '2x1', '2x2'].includes(layoutType)) {
      res.status(400).json({ error: 'layoutType must be 1x1, 1x2, 2x1, or 2x2.' });
      return;
    }
    if (configJson.length > 2_000_000) {
      res.status(400).json({ error: 'Layout configuration exceeds 2MB limit.' });
      return;
    }

    const sourceClientId =
      typeof req.body?.sourceClientId === 'string' && req.body.sourceClientId.trim()
        ? req.body.sourceClientId.trim().slice(0, 80)
        : undefined;
    const updatedAtMs =
      typeof req.body?.updatedAtMs === 'number' && Number.isFinite(req.body.updatedAtMs)
        ? Math.round(req.body.updatedAtMs)
        : Date.now();

    try {
      const saved = db.upsertLayout(req.user!.id, {
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        name,
        layoutType,
        configJson,
        updatedAtMs,
      });
      const broadcastTs = saved.updatedAtMs ?? updatedAtMs;
      wsHub?.sendToUser(req.user!.id, {
        type: 'workspace_ui_updated',
        layoutType,
        configJson,
        updatedAt: saved.updatedAt,
        updatedAtMs: broadcastTs,
        sourceClientId,
      });
      res.status(201).json({ layout: saved });
    } catch (err) {
      if (err instanceof Error && err.message === 'FORBIDDEN_RESOURCE') {
        res.status(403).json({ error: 'Forbidden layout resource' });
        return;
      }
      res.status(500).json({ error: 'Failed to save layout' });
    }
  });

  router.delete('/layouts/:id', (req: AuthenticatedRequest, res) => {
    const deleted = db.deleteLayout(req.user!.id, String(req.params.id ?? ''));
    if (!deleted) {
      res.status(404).json({ error: 'Layout not found' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/drawings', (req: AuthenticatedRequest, res) => {
    const symbol = normalizeSymbol(req.query.symbol) ?? undefined;
    res.json({ drawings: db.listDrawings(req.user!.id, symbol) });
  });

  router.post('/drawings', (req: AuthenticatedRequest, res) => {
    const symbol = normalizeSymbol(req.body?.symbol);
    const timeframe = typeof req.body?.timeframe === 'string' ? req.body.timeframe.trim() : '15';
    const toolType = typeof req.body?.toolType === 'string' ? req.body.toolType.trim() : '';
    const payloadJson =
      typeof req.body?.payloadJson === 'string'
        ? req.body.payloadJson
        : JSON.stringify(req.body?.payload ?? {});

    const allowedTools = new Set([
      'trendline',
      'ray',
      'hline',
      'vline',
      'fib',
      'rect',
      'long_rr',
      'short_rr',
      'text',
    ]);

    if (!symbol) {
      res.status(400).json({ error: 'Valid Bybit symbol is required.' });
      return;
    }
    if (!allowedTools.has(toolType)) {
      res.status(400).json({ error: 'Unsupported drawing tool type.' });
      return;
    }
    if (payloadJson.length > 32_000) {
      res.status(400).json({ error: 'Drawing payload too large.' });
      return;
    }

    try {
      const saved = db.upsertDrawing(req.user!.id, {
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        symbol,
        timeframe,
        toolType,
        payloadJson,
        visible: req.body?.visible !== false,
        locked: req.body?.locked === true,
      });
      res.status(201).json({ drawing: saved });
    } catch (err) {
      if (err instanceof Error && err.message === 'FORBIDDEN_RESOURCE') {
        res.status(403).json({ error: 'Forbidden drawing resource' });
        return;
      }
      res.status(500).json({ error: 'Failed to save drawing' });
    }
  });

  router.delete('/drawings/:id', (req: AuthenticatedRequest, res) => {
    const deleted = db.deleteDrawing(req.user!.id, String(req.params.id ?? ''));
    if (!deleted) {
      res.status(404).json({ error: 'Drawing not found' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/scripts', (req: AuthenticatedRequest, res) => {
    res.json({ scripts: db.listIndicatorScripts(req.user!.id) });
  });

  router.post('/scripts', (req: AuthenticatedRequest, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const sourceCode = typeof req.body?.sourceCode === 'string' ? req.body.sourceCode : '';
    if (!name || name.length > 64) {
      res.status(400).json({ error: 'Script name is required (max 64 chars).' });
      return;
    }
    if (!sourceCode.trim() || sourceCode.length > 24_000) {
      res.status(400).json({ error: 'Script source code is required (max 24KB).' });
      return;
    }

    try {
      const saved = db.upsertIndicatorScript(req.user!.id, {
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        name,
        sourceCode,
        enabled: req.body?.enabled !== false,
      });
      res.status(201).json({ script: saved });
    } catch (err) {
      if (err instanceof Error && err.message === 'FORBIDDEN_RESOURCE') {
        res.status(403).json({ error: 'Forbidden script resource' });
        return;
      }
      res.status(500).json({ error: 'Failed to save indicator script' });
    }
  });

  router.delete('/scripts/:id', (req: AuthenticatedRequest, res) => {
    const deleted = db.deleteIndicatorScript(req.user!.id, String(req.params.id ?? ''));
    if (!deleted) {
      res.status(404).json({ error: 'Script not found' });
      return;
    }
    res.json({ ok: true });
  });

  // --- Personal Analysis Notes with Chart Snapshot Attachments ---
  router.get('/notes', (req: AuthenticatedRequest, res) => {
    const symbol = normalizeSymbol(req.query.symbol) ?? undefined;
    res.json({ notes: db.listNotes(req.user!.id, symbol) });
  });

  router.post('/notes', (req: AuthenticatedRequest, res) => {
    const symbol = normalizeSymbol(req.body?.symbol);
    const timeframe = typeof req.body?.timeframe === 'string' ? req.body.timeframe.trim() : '15';
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    const rawSnapshot = req.body?.snapshotDataUrl;

    if (!symbol) {
      res.status(400).json({ error: 'Valid Bybit Linear Perpetual symbol is required.' });
      return;
    }
    if (!title || title.length > 120) {
      res.status(400).json({ error: 'Note title is required (max 120 chars).' });
      return;
    }
    if (content.length > 16_000) {
      res.status(400).json({ error: 'Note content exceeds 16KB limit.' });
      return;
    }

    let snapshotDataUrl: string | null = null;
    if (typeof rawSnapshot === 'string' && rawSnapshot.length > 0) {
      if (rawSnapshot.length > MAX_SNAPSHOT_BYTES || !SAFE_DATA_IMAGE_RE.test(rawSnapshot)) {
        res.status(400).json({ error: 'Snapshot must be a valid base64 PNG/JPEG/WEBP image under 2MB.' });
        return;
      }
      snapshotDataUrl = rawSnapshot;
    }

    try {
      const saved = db.upsertNote(req.user!.id, {
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        symbol,
        timeframe,
        title,
        content,
        snapshotDataUrl,
      });
      res.status(201).json({ note: saved });
    } catch (err) {
      if (err instanceof Error && err.message === 'FORBIDDEN_RESOURCE') {
        res.status(403).json({ error: 'Forbidden note resource' });
        return;
      }
      res.status(500).json({ error: 'Failed to save analysis note' });
    }
  });

  router.delete('/notes/:id', (req: AuthenticatedRequest, res) => {
    const deleted = db.deleteNote(req.user!.id, String(req.params.id ?? ''));
    if (!deleted) {
      res.status(404).json({ error: 'Note not found' });
      return;
    }
    res.json({ ok: true });
  });

  // --- 24/7 Server-Side SMC & Price Alerts ---
  router.get('/alerts', (req: AuthenticatedRequest, res) => {
    res.json({ alerts: db.listAlerts(req.user!.id) });
  });

  router.get('/alerts/logs', (req: AuthenticatedRequest, res) => {
    const limit = Number(req.query.limit ?? 50);
    res.json({ logs: db.listAlertLogs(req.user!.id, Number.isFinite(limit) ? limit : 50) });
  });

  router.post('/alerts', (req: AuthenticatedRequest, res) => {
    const symbol = normalizeSymbol(req.body?.symbol);
    const timeframe = typeof req.body?.timeframe === 'string' ? req.body.timeframe.trim() : '15';
    const conditionType = req.body?.conditionType as AlertConditionType;
    const rawThresholdValue = Number(req.body?.thresholdValue ?? 0);
    const rawUpperVal = req.body?.thresholdUpper;
    const parsedUpper =
      rawUpperVal !== undefined && rawUpperVal !== null && rawUpperVal !== ''
        ? Number(rawUpperVal)
        : null;
    const rawChannels = Array.isArray(req.body?.channels)
      ? req.body.channels
      : [...DEFAULT_ALERT_CHANNELS];

    if (!symbol) {
      res.status(400).json({ error: 'Valid Bybit Linear Perpetual symbol is required.' });
      return;
    }
    if (!isValidInterval(timeframe)) {
      res.status(400).json({ error: 'Invalid Bybit timeframe interval.' });
      return;
    }
    if (!ALLOWED_ALERT_CONDITIONS.has(conditionType)) {
      res.status(400).json({ error: 'Unsupported alert condition type.' });
      return;
    }
    if (!Number.isFinite(rawThresholdValue) || rawThresholdValue < 0) {
      res.status(400).json({ error: 'Threshold value must be a valid non-negative number.' });
      return;
    }

    const isRect =
      conditionType === 'rect_enter' ||
      conditionType === 'rect_exit' ||
      conditionType === 'rect_inside' ||
      conditionType === 'rect_outside';
    const isTrendline = isTrendlineAlertCondition(conditionType);
    let thresholdValue = rawThresholdValue;
    let thresholdUpper: number | null = null;
    let trendline = null;
    if (isRect) {
      if (
        rawThresholdValue <= 0 ||
        parsedUpper === null ||
        !Number.isFinite(parsedUpper) ||
        parsedUpper <= 0
      ) {
        res
          .status(400)
          .json({ error: 'Rectangle alerts require valid bottom and top prices above 0.' });
        return;
      }
      thresholdValue = Math.min(rawThresholdValue, parsedUpper);
      thresholdUpper = Math.max(rawThresholdValue, parsedUpper);
    } else if (isTrendline) {
      trendline = normalizeTrendlineGeometry(req.body?.trendline);
      if (!trendline) {
        res.status(400).json({ error: 'Trendline alerts require two valid anchor points.' });
        return;
      }
      if (thresholdValue <= 0) {
        thresholdValue = evaluateTrendlinePriceAt(trendline, Date.now()) ?? trendline.p2;
      }
    }

    const channels: string[] = Array.from(
      new Set(
        (rawChannels as unknown[]).filter(
          (c): c is string => typeof c === 'string' && ALLOWED_CHANNELS.has(c)
        )
      )
    );
    if (channels.length === 0) channels.push(...DEFAULT_ALERT_CHANNELS);
    const frequency = req.body?.frequency === 'once' ? 'once' : 'every_time';
    const note =
      typeof req.body?.note === 'string' && req.body.note.trim()
        ? req.body.note.trim().slice(0, 240)
        : null;

    const requestedId =
      typeof req.body?.id === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(req.body.id.trim())
        ? req.body.id.trim()
        : undefined;

    let alert;
    try {
      alert = db.createAlert(req.user!.id, {
        ...(requestedId ? { id: requestedId } : {}),
        symbol,
        timeframe,
        conditionType,
        thresholdValue,
        thresholdUpper,
        trendline,
        note,
        channels,
        frequency,
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'FORBIDDEN_RESOURCE') {
        res.status(403).json({ error: 'Forbidden alert resource' });
        return;
      }
      throw err;
    }
    if (alert.active) {
      const pushCfg = db.getUserPushConfig(req.user!.id);
      const effectiveChatId = pushCfg.telegramChatId || tg.getDefaultChatId();
      const shouldSyncTopic = Boolean(
        channels.includes('telegram') &&
          isSupergroupChatId(effectiveChatId) &&
          (pushCfg.telegramChatId ? pushCfg.telegramAutoTopics : tg.isEnvAutoTopicsEnabled())
      );
      alertWorker?.refresh(shouldSyncTopic);
    }
    res.status(201).json({ alert });
  });

  router.patch('/alerts/:id/toggle', (req: AuthenticatedRequest, res) => {
    const active = req.body?.active === true;
    const updated = db.toggleAlert(req.user!.id, String(req.params.id ?? ''), active);
    if (!updated) {
      res.status(404).json({ error: 'Alert rule not found' });
      return;
    }
    alertWorker?.refresh();
    res.json({ alert: updated });
  });

  router.delete('/alerts/:id', (req: AuthenticatedRequest, res) => {
    const deleted = db.deleteAlert(req.user!.id, String(req.params.id ?? ''));
    if (!deleted) {
      res.status(404).json({ error: 'Alert rule not found' });
      return;
    }
    alertWorker?.refresh();
    res.json({ ok: true });
  });

  router.post('/alerts/:id/test', async (req: AuthenticatedRequest, res) => {
    if (!alertWorker) {
      res.status(503).json({ error: 'Alert worker unavailable' });
      return;
    }
    const log = await alertWorker.triggerTestAlert(req.user!.id, String(req.params.id ?? ''));
    if (!log) {
      res.status(404).json({ error: 'Alert rule not found' });
      return;
    }
    res.json({ log });
  });

  // --- 24/7 Server-Side SMC Events Alert Manager Config & Test ---
  router.get('/smc-alerts', (req: AuthenticatedRequest, res) => {
    res.json({ smcEventConfig: db.getSmcEventConfig(req.user!.id) });
  });

  router.put('/smc-alerts', (req: AuthenticatedRequest, res) => {
    if (!Array.isArray(req.body?.rules) || !Array.isArray(req.body?.watchlist)) {
      res.status(400).json({ error: 'Both rules and watchlist arrays are required.' });
      return;
    }

    const rules: SmcSentinelAlertRule[] = [];
    const seenRuleIds = new Set<string>();
    for (const rawRule of req.body.rules.slice(0, 50)) {
      const cleaned = sanitizeSmcRule(rawRule);
      if (cleaned && !seenRuleIds.has(cleaned.id)) {
        seenRuleIds.add(cleaned.id);
        rules.push(cleaned);
      }
    }
    const watchlist = sanitizeSmcWatchlist(req.body.watchlist);

    const saved = db.upsertSmcEventConfig(req.user!.id, rules, watchlist);
    alertWorker?.refresh();
    res.json({ smcEventConfig: saved });
  });

  router.post('/smc-alerts/test', async (req: AuthenticatedRequest, res) => {
    if (!alertWorker) {
      res.status(503).json({ error: 'Alert worker unavailable' });
      return;
    }
    const rule = sanitizeSmcRule(req.body?.rule);
    if (!rule) {
      res.status(400).json({ error: 'Valid SMC alert rule is required.' });
      return;
    }
    const symbol = normalizeSymbol(req.body?.symbol) ?? undefined;
    const log = await alertWorker.triggerTestSmcRule(req.user!.id, rule, symbol);
    res.json({ log });
  });

  // --- Notification Delivery Settings (Telegram Chat ID, Forum Topics, Web Push & Android FCM Token) ---
  router.get('/notifications', (req: AuthenticatedRequest, res) => {
    const cfg = db.getUserPushConfig(req.user!.id);
    const effectiveChatId = cfg.telegramChatId || tg.getDefaultChatId();
    res.json({
      telegramChatId: cfg.telegramChatId,
      telegramAutoTopics: cfg.telegramAutoTopics,
      telegramTopics: effectiveChatId ? tg.getMergedTopics(effectiveChatId) : {},
      fcmToken: cfg.fcmToken,
      telegramServerConfigured: tg.isServerConfigured(),
      fcmServerConfigured: Boolean(
        process.env.FCM_SERVICE_ACCOUNT_JSON?.trim() || process.env.FCM_SERVER_KEY?.trim()
      ),
      webPushConfigured: webPush.isConfigured(),
      webPushSubscriptionCount: db.countWebPushSubscriptions(req.user!.id),
    });
  });

  router.get('/notifications/vapid-public-key', (_req: AuthenticatedRequest, res) => {
    res.json({
      configured: webPush.isConfigured(),
      publicKey: webPush.getPublicKey(),
    });
  });

  router.post('/notifications/web-push', (req: AuthenticatedRequest, res) => {
    const sub = sanitizeWebPushSubscription({
      ...((req.body?.subscription && typeof req.body.subscription === 'object'
        ? req.body.subscription
        : req.body) as Record<string, unknown>),
      userAgent:
        typeof req.body?.userAgent === 'string'
          ? req.body.userAgent
          : typeof req.headers['user-agent'] === 'string'
            ? req.headers['user-agent']
            : '',
    });

    if (!sub) {
      res.status(400).json({ error: 'Valid HTTPS browser Web Push subscription is required.' });
      return;
    }

    const subscriptionCount = db.upsertWebPushSubscription(req.user!.id, sub);
    res.status(201).json({
      ok: true,
      webPushConfigured: webPush.isConfigured(),
      webPushSubscriptionCount: subscriptionCount,
    });
  });

  router.delete('/notifications/web-push', (req: AuthenticatedRequest, res) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (!endpoint) {
      res.status(400).json({ error: 'Subscription endpoint is required.' });
      return;
    }
    const removed = db.deleteWebPushSubscription(req.user!.id, endpoint);
    res.json({
      ok: true,
      removed,
      webPushSubscriptionCount: db.countWebPushSubscriptions(req.user!.id),
    });
  });

  router.post('/notifications/test-device', async (req: AuthenticatedRequest, res) => {
    const symbol = normalizeSymbol(req.body?.symbol) ?? 'BTCUSDT';
    if (alertWorker) {
      const result = await alertWorker.sendTestDevicePush(req.user!.id, symbol);
      res.json({
        ok: result.webPushDelivered > 0 || result.fcmDelivered,
        ...result,
      });
      return;
    }
    const wpRes = await webPush.sendToUser(req.user!.id, {
      id: `test_push_${Date.now()}`,
      title: `Sentinel Test Push · ${symbol}`,
      body: `Background device push is active for ${symbol}.`,
      symbol,
      triggeredAt: new Date().toISOString(),
      url: `/?symbol=${encodeURIComponent(symbol)}`,
    });
    res.json({
      ok: wpRes.delivered > 0,
      webPushAttempted: wpRes.attempted,
      webPushDelivered: wpRes.delivered,
      fcmDelivered: false,
    });
  });

  router.put('/notifications', (req: AuthenticatedRequest, res) => {
    const existing = db.getUserPushConfig(req.user!.id);
    const telegramChatId =
      req.body?.telegramChatId === undefined
        ? existing.telegramChatId
        : typeof req.body.telegramChatId === 'string'
          ? req.body.telegramChatId.trim().slice(0, 64)
          : '';
    const telegramAutoTopics =
      typeof req.body?.telegramAutoTopics === 'boolean'
        ? req.body.telegramAutoTopics
        : existing.telegramAutoTopics;
    const fcmToken =
      req.body?.fcmToken === undefined
        ? existing.fcmToken
        : typeof req.body.fcmToken === 'string'
          ? req.body.fcmToken.trim().slice(0, 512)
          : '';
    const platform = req.body?.platform === 'android' ? 'android' : 'web';

    if (telegramChatId && !isValidTelegramChatId(telegramChatId)) {
      res.status(400).json({
        error: 'Invalid Telegram Chat ID format. Use a numeric ID (e.g. -1001234567890) or @channel.',
      });
      return;
    }

    const saved = db.upsertPushConfig(req.user!.id, {
      platform,
      fcmToken,
      telegramChatId,
      telegramAutoTopics,
    });

    alertWorker?.refresh(Boolean(saved.telegramAutoTopics && isSupergroupChatId(saved.telegramChatId || tg.getDefaultChatId())));

    const effectiveChatId = saved.telegramChatId || tg.getDefaultChatId();
    res.json({
      telegramChatId: saved.telegramChatId,
      telegramAutoTopics: saved.telegramAutoTopics,
      telegramTopics: effectiveChatId ? tg.getMergedTopics(effectiveChatId) : {},
      fcmToken: saved.fcmToken,
      telegramServerConfigured: tg.isServerConfigured(),
      fcmServerConfigured: Boolean(
        process.env.FCM_SERVICE_ACCOUNT_JSON?.trim() || process.env.FCM_SERVER_KEY?.trim()
      ),
      webPushConfigured: webPush.isConfigured(),
      webPushSubscriptionCount: db.countWebPushSubscriptions(req.user!.id),
    });
  });

  router.post('/notifications/limit-order-alert', async (req: AuthenticatedRequest, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const orderId = typeof body.orderId === 'string' ? body.orderId.trim().slice(0, 120) : '';
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim().toUpperCase().slice(0, 24) : '';
    const timeframe = typeof body.timeframe === 'string' ? body.timeframe.trim().slice(0, 16) : '';
    const side = body.side === 'Buy' || body.side === 'Sell' ? body.side : null;
    const status =
      body.status === 'placed' || body.status === 'filled' || body.status === 'cancelled'
        ? body.status
        : null;
    const entryPrice = typeof body.entryPrice === 'number' ? body.entryPrice : Number(body.entryPrice);

    if (!orderId || !symbol || !timeframe || !side || !status || !Number.isFinite(entryPrice) || entryPrice <= 0) {
      res.status(400).json({ ok: false, error: 'Missing or invalid limit order alert payload.' });
      return;
    }

    const pushCfg = db.getUserPushConfig(req.user!.id);
    const chatId = pushCfg.telegramChatId || tg.getDefaultChatId();
    if (!chatId || !tg.isServerConfigured()) {
      res.json({ ok: false, skipped: true, reason: 'Telegram not configured' });
      return;
    }

    try {
      const result = await tg.sendAutoLimitOrderAlert(
        chatId,
        {
          orderId,
          status,
          platform: typeof body.platform === 'string' ? body.platform.slice(0, 24) : 'paper',
          symbol,
          timeframe,
          side,
          entryPrice,
          entrySource: typeof body.entrySource === 'string' ? body.entrySource.slice(0, 64) : undefined,
          stopLoss: typeof body.stopLoss === 'number' && Number.isFinite(body.stopLoss) ? body.stopLoss : null,
          takeProfit:
            typeof body.takeProfit === 'number' && Number.isFinite(body.takeProfit) ? body.takeProfit : null,
          riskReward:
            typeof body.riskReward === 'number' && Number.isFinite(body.riskReward) ? body.riskReward : null,
          fillDistancePct:
            typeof body.fillDistancePct === 'number' && Number.isFinite(body.fillDistancePct)
              ? body.fillDistancePct
              : null,
          reason: typeof body.reason === 'string' ? body.reason.slice(0, 160) : undefined,
          expiresAtMs:
            typeof body.expiresAtMs === 'number' && Number.isFinite(body.expiresAtMs)
              ? body.expiresAtMs
              : null,
        },
        { autoTopics: pushCfg.telegramAutoTopics ?? true }
      );
      res.json(result);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to send Telegram limit alert',
      });
    }
  });

  router.post('/notifications/verify-telegram', async (req: AuthenticatedRequest, res) => {
    const incomingChatId =
      typeof req.body?.telegramChatId === 'string' ? req.body.telegramChatId.trim().slice(0, 64) : '';
    const existing = db.getUserPushConfig(req.user!.id);
    const telegramAutoTopics =
      typeof req.body?.telegramAutoTopics === 'boolean'
        ? req.body.telegramAutoTopics
        : existing.telegramAutoTopics;
    const chatId = incomingChatId || existing.telegramChatId || tg.getDefaultChatId();

    if (!chatId) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Enter a valid Telegram Chat ID first (e.g. -1001234567890 for a Forum Supergroup).',
      });
      return;
    }

    if (!isValidTelegramChatId(chatId)) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Invalid Telegram Chat ID format. Use a numeric chat ID (e.g. -1001234567890) or @channel.',
      });
      return;
    }

    // Persist validated Chat ID for the authenticated user
    db.upsertPushConfig(req.user!.id, {
      platform: 'web',
      fcmToken: existing.fcmToken,
      telegramChatId: chatId,
      telegramAutoTopics,
    });

    if (!tg.isServerConfigured()) {
      res.json({
        ok: false,
        verified: false,
        serverConfigured: false,
        telegramChatId: chatId,
        message:
          'Chat ID saved. Add TELEGRAM_BOT_TOKEN in your Render server environment variables to activate live Telegram bot pings.',
      });
      return;
    }

    const diag = await tg.diagnose(chatId);
    if (!diag.ok) {
      res.status(502).json({
        ok: false,
        verified: false,
        serverConfigured: true,
        telegramChatId: chatId,
        error: diag.hint ? `${diag.error} ${diag.hint}` : diag.error ?? 'Failed to reach Telegram chat.',
      });
      return;
    }

    if (diag.isForum && telegramAutoTopics && isSupergroupChatId(chatId)) {
      alertWorker?.refresh(true);
    }

    const topics = tg.getMergedTopics(chatId);
    const topicCount = Object.keys(topics).length;
    const html = [
      '✅ <u><b>Sentinel Chart Bot Connected</b></u>',
      '',
      `Account: <b>${escapeTelegramHtml(req.user!.displayName)}</b>`,
      `Feed: Bybit V5 Linear Perpetuals (24/7 SMC & Price Alert Engine)`,
      diag.chatType === 'supergroup'
        ? `Topics: <b>${diag.isForum ? `ON (${topicCount} ready)` : 'OFF'}</b>`
        : 'Mode: Direct Chat / Channel',
      '',
      `🕒 ${escapeTelegramHtml(formatDisplayTime())}`,
    ].join('\n');

    const sent = await tg.sendMessage(chatId, html);
    if (!sent.ok) {
      res.status(502).json({
        ok: false,
        verified: false,
        serverConfigured: true,
        telegramChatId: chatId,
        error: sent.error ?? 'Telegram API rejected ping.',
      });
      return;
    }

    res.json({
      ok: true,
      verified: true,
      serverConfigured: true,
      telegramChatId: chatId,
      botUsername: diag.botUsername,
      chatTitle: diag.chatTitle,
      isForum: diag.isForum,
      telegramTopics: topics,
      message: `Connected @${diag.botUsername ?? 'bot'} to ${diag.chatTitle ?? chatId}${
        diag.isForum ? ` · Topics ON (${topicCount} ready)` : ''
      }.`,
    });
  });

  // One-click Telegram Forum Topics setup (equivalent to smc_bot/bot.py --setup-topics)
  router.post('/notifications/setup-topics', async (req: AuthenticatedRequest, res) => {
    const incomingChatId =
      typeof req.body?.telegramChatId === 'string' ? req.body.telegramChatId.trim().slice(0, 64) : '';
    const existing = db.getUserPushConfig(req.user!.id);
    const chatId = incomingChatId || existing.telegramChatId || tg.getDefaultChatId();

    if (!chatId || !isSupergroupChatId(chatId)) {
      res.status(400).json({
        ok: false,
        error:
          'Topics require a Telegram Supergroup Chat ID starting with -100 (enable Group Settings -> Topics and make the bot an Admin with "Manage Topics").',
      });
      return;
    }

    if (!tg.isServerConfigured()) {
      res.status(400).json({
        ok: false,
        error: 'Set TELEGRAM_BOT_TOKEN in your Render environment variables first.',
      });
      return;
    }

    db.upsertPushConfig(req.user!.id, {
      platform: 'web',
      fcmToken: existing.fcmToken,
      telegramChatId: chatId,
      telegramAutoTopics: true,
    });

    const rawTfs = Array.isArray(req.body?.timeframes)
      ? req.body.timeframes.filter((t: unknown): t is string => typeof t === 'string').slice(0, 14)
      : undefined;
    const includePrice = req.body?.includePrice !== false;
    const sendWelcomePings = req.body?.sendTestPings === true;

    const specs = tg.buildSetupTopicSpecs(rawTfs, includePrice);
    const result = await tg.ensureTopics(chatId, specs, { allowAuto: true, forceRetry: true });
    if (result.created.length === 0 && Object.keys(result.topics).length > 0) {
      void tg.persistTopicsToTelegram(chatId).catch(() => {});
    }

    if (result.error && result.created.length === 0) {
      res.status(502).json({
        ok: false,
        error: result.hint ? `${result.error} — ${result.hint}` : result.error,
        telegramTopics: result.topics,
      });
      return;
    }

    if (sendWelcomePings) {
      for (const spec of specs) {
        const rec = result.topics[spec.key];
        if (!rec) continue;
        const msg =
          spec.key === 'price'
            ? '✅ <b>Sentinel Chart Bot Connected</b>: Price alerts arrive here.'
            : `✅ <b>Sentinel Chart Bot Connected</b>: ${escapeTelegramHtml(spec.name)} alerts arrive here.`;
        await tg.sendMessage(chatId, msg, { topicId: rec.threadId, topicKey: spec.key });
      }
    }

    const envJsonMap: Record<string, number> = {};
    for (const [key, val] of Object.entries(result.topics)) {
      envJsonMap[key] = val.threadId;
    }

    res.json({
      ok: true,
      created: result.created,
      telegramTopics: result.topics,
      envTopicsJson: JSON.stringify(envJsonMap),
      message:
        result.created.length > 0
          ? `Created ${result.created.length} Telegram topic(s): ${result.created.join(', ')}.`
          : `All ${Object.keys(result.topics).length} Telegram topics are already set up and synced.`,
    });
  });

  router.get('/paper-account', async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    await paperTradingWorker?.reconcileUserNow(userId).catch(() => {});
    const saved = db.getPaperAccount(userId);
    if (saved?.needsHealing) {
      db.savePaperAccount(userId, saved.state, saved.updatedAt);
    }
    res.json({
      paperAccount: saved?.state ?? null,
      updatedAt: saved?.updatedAt ?? 0,
    });
  });

  router.put('/paper-account', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const rawState = req.body?.state ?? req.body?.paperAccount ?? req.body;
    const sanitized = sanitizePaperAccountPayload(rawState);
    if (!sanitized) {
      res.status(400).json({ error: 'Valid paper account state is required.' });
      return;
    }

    const sourceClientId =
      typeof req.body?.sourceClientId === 'string' && req.body.sourceClientId.trim()
        ? req.body.sourceClientId.trim().slice(0, 64)
        : undefined;

    const existing = db.getPaperAccount(userId);
    const isExplicitReset = req.body?.reset === true;
    const existingResetAt = existing?.state.resetAt ?? 0;
    const incomingResetAt = sanitized.resetAt ?? 0;

    // Stale pre-reset device pushing old positions/orders/history: never merge back into a newer reset epoch!
    if (!isExplicitReset && existing && existingResetAt > incomingResetAt) {
      if (existing.needsHealing) {
        db.savePaperAccount(userId, existing.state, existing.updatedAt);
      }
      res.json({
        paperAccount: existing.state,
        updatedAt: existing.updatedAt,
      });
      return;
    }

    const isNewerResetEpoch = isExplicitReset || (existing !== null && incomingResetAt > existingResetAt);
    const isStaleIncoming =
      !isNewerResetEpoch &&
      Boolean(
        existing &&
          typeof sanitized.updatedAt === 'number' &&
          sanitized.updatedAt > 0 &&
          existing.updatedAt > 0 &&
          sanitized.updatedAt < existing.updatedAt
      );
    const nextState: PaperAccountState = isExplicitReset
      ? {
          ...sanitized,
          resetAt: Math.max(
            Date.now(),
            existingResetAt + 1,
            (existing?.updatedAt ?? 0) + 1,
            incomingResetAt
          ),
        }
      : existing && !isNewerResetEpoch
        ? isStaleIncoming
          ? reconcilePaperAccountState(existing.state, sanitized)
          : reconcilePaperAccountState(sanitized, existing.state)
        : sanitized;

    if (!isNewerResetEpoch && existing && arePaperAccountsEquivalent(nextState, existing.state)) {
      if (existing.needsHealing) {
        db.savePaperAccount(userId, existing.state, existing.updatedAt);
      }
      res.json({
        paperAccount: existing.state,
        updatedAt: existing.updatedAt,
      });
      return;
    }

    const incomingTs = nextState.updatedAt ?? Date.now();
    // Monotonic server timestamp so rapid updates never go backwards across devices with slight clock skew
    const nextTs = existing
      ? Math.max(incomingTs, existing.updatedAt + 1, nextState.resetAt ?? 0)
      : Math.max(incomingTs, nextState.resetAt ?? 0);
    const saved = db.savePaperAccount(userId, nextState, nextTs);

    paperTradingWorker?.refreshUser(userId);

    if (alertWorker && !isNewerResetEpoch) {
      const filledOrders = extractFilledPaperOrders(existing?.state ?? null, saved.state, []);
      for (const fill of filledOrders) {
        void alertWorker.dispatchOrderFillNotification(userId, fill).catch(() => {});
      }
    }

    wsHub?.sendToUser(userId, {
      type: 'paper_account_updated',
      state: saved.state,
      updatedAt: saved.updatedAt,
      sourceClientId,
    });

    res.json({
      paperAccount: saved.state,
      updatedAt: saved.updatedAt,
    });
  });

  router.get('/vela-drawings', (req: AuthenticatedRequest, res) => {
    const saved = db.getVelaDrawingsSnapshot(req.user!.id);
    res.json({
      drawingsBySymbolJson: saved?.drawingsBySymbolJson ?? '{}',
      updatedAt: saved?.updatedAt ?? 0,
      ...(saved?.sourceClientId ? { sourceClientId: saved.sourceClientId } : {}),
    });
  });

  router.put('/vela-drawings', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const rawJson = req.body?.drawingsBySymbolJson;
    if (typeof rawJson !== 'string' || rawJson.length === 0 || rawJson.length > 1_000_000) {
      res
        .status(400)
        .json({ error: 'drawingsBySymbolJson must be a JSON object string under 1MB.' });
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      res.status(400).json({ error: 'drawingsBySymbolJson must be valid JSON.' });
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      res.status(400).json({ error: 'drawingsBySymbolJson must serialize an object map.' });
      return;
    }

    const sourceClientId =
      typeof req.body?.sourceClientId === 'string' && req.body.sourceClientId.trim()
        ? req.body.sourceClientId.trim().slice(0, 80)
        : undefined;
    const updatedAtMs =
      typeof req.body?.updatedAtMs === 'number' && Number.isFinite(req.body.updatedAtMs)
        ? Math.round(req.body.updatedAtMs)
        : Date.now();

    const saved = db.saveVelaDrawingsSnapshot(userId, rawJson, updatedAtMs, sourceClientId);
    wsHub?.sendToUser(userId, {
      type: 'drawings_updated',
      drawingsBySymbolJson: saved.drawingsBySymbolJson,
      updatedAt: saved.updatedAt,
      updatedAtMs: saved.updatedAt,
      sourceClientId,
    });

    res.json({
      drawingsBySymbolJson: saved.drawingsBySymbolJson,
      updatedAt: saved.updatedAt,
      ...(saved.sourceClientId ? { sourceClientId: saved.sourceClientId } : {}),
    });
  });

  // --- Cross-Device Auto Trade Config & Logs Sync (Mobile <-> Desktop <-> PWA <-> Android) ---
  router.get('/auto-trade', (req: AuthenticatedRequest, res) => {
    const saved = db.getAutoTradeStateSnapshot(req.user!.id);
    res.json({
      autoTradeState: saved,
    });
  });

  router.put('/auto-trade', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const rawConfigJson = req.body?.configJson;
    if (typeof rawConfigJson !== 'string' || rawConfigJson.length === 0 || rawConfigJson.length > 64_000) {
      res.status(400).json({ error: 'configJson must be a JSON object string under 64KB.' });
      return;
    }
    let parsedConfig: unknown;
    try {
      parsedConfig = JSON.parse(rawConfigJson);
    } catch {
      res.status(400).json({ error: 'configJson must be valid JSON.' });
      return;
    }
    if (!parsedConfig || typeof parsedConfig !== 'object' || Array.isArray(parsedConfig)) {
      res.status(400).json({ error: 'configJson must serialize a JSON object.' });
      return;
    }
    const cfgRec = parsedConfig as Record<string, unknown>;
    if ('enabled' in cfgRec && typeof cfgRec.enabled !== 'boolean') {
      res.status(400).json({ error: 'config.enabled must be a boolean.' });
      return;
    }
    if ('armedAccounts' in cfgRec) {
      if (!cfgRec.armedAccounts || typeof cfgRec.armedAccounts !== 'object' || Array.isArray(cfgRec.armedAccounts)) {
        res.status(400).json({ error: 'config.armedAccounts must be an object.' });
        return;
      }
      const armed = cfgRec.armedAccounts as Record<string, unknown>;
      for (const slot of ['paper', 'bybit_1', 'bybit_2'] as const) {
        if (slot in armed && typeof armed[slot] !== 'boolean') {
          res.status(400).json({ error: `config.armedAccounts.${slot} must be a boolean.` });
          return;
        }
      }
    }
    const numericBounds: Array<[string, number, number]> = [
      ['riskValue', 0.01, 1_000_000],
      ['leverage', 1, 200],
      ['fixedRrRatio', 0.1, 100],
      ['maxConcurrentPositions', 1, 50],
      ['cooldownMinutes', 0, 10_080],
    ];
    for (const [field, minVal, maxVal] of numericBounds) {
      if (field in cfgRec && cfgRec[field] !== undefined && cfgRec[field] !== null) {
        const val = Number(cfgRec[field]);
        if (!Number.isFinite(val) || val < minVal || val > maxVal) {
          res.status(400).json({ error: `config.${field} must be between ${minVal} and ${maxVal}.` });
          return;
        }
      }
    }

    const rawLogsJson = typeof req.body?.logsJson === 'string' ? req.body.logsJson : '[]';
    if (rawLogsJson.length > 256_000) {
      res.status(400).json({ error: 'logsJson must be under 256KB.' });
      return;
    }
    let parsedLogs: unknown;
    try {
      parsedLogs = JSON.parse(rawLogsJson);
    } catch {
      res.status(400).json({ error: 'logsJson must be valid JSON.' });
      return;
    }
    if (!Array.isArray(parsedLogs)) {
      res.status(400).json({ error: 'logsJson must serialize a JSON array.' });
      return;
    }
    const normalizedLogsJson = JSON.stringify(parsedLogs);

    const sourceClientId =
      typeof req.body?.sourceClientId === 'string' && req.body.sourceClientId.trim()
        ? req.body.sourceClientId.trim().slice(0, 80)
        : undefined;
    const updatedAtMs =
      typeof req.body?.updatedAtMs === 'number' && Number.isFinite(req.body.updatedAtMs)
        ? Math.round(req.body.updatedAtMs)
        : Date.now();

    const saved = db.saveAutoTradeStateSnapshot(
      userId,
      JSON.stringify(parsedConfig),
      normalizedLogsJson,
      updatedAtMs,
      sourceClientId
    );

    if (saved.applied) {
      wsHub?.sendToUser(userId, {
        type: 'auto_trade_state_updated',
        configJson: saved.configJson,
        logsJson: saved.logsJson,
        updatedAt: saved.updatedAt,
        ...(saved.sourceClientId ? { sourceClientId: saved.sourceClientId } : {}),
      });
    }

    res.json({
      autoTradeState: {
        configJson: saved.configJson,
        logsJson: saved.logsJson,
        updatedAt: saved.updatedAt,
        ...(saved.sourceClientId ? { sourceClientId: saved.sourceClientId } : {}),
      },
      applied: saved.applied,
    });
  });

  router.get('/workspace', async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const symbol = normalizeSymbol(req.query.symbol) ?? undefined;
    await paperTradingWorker?.reconcileUserNow(userId).catch(() => {});
    const paperSaved = db.getPaperAccount(userId);
    if (paperSaved?.needsHealing) {
      db.savePaperAccount(userId, paperSaved.state, paperSaved.updatedAt);
    }
    const velaDrawingsSaved = db.getVelaDrawingsSnapshot(userId);
    res.json({
      watchlist: db.getWatchlist(userId),
      layouts: db.listLayouts(userId),
      drawings: db.listDrawings(userId, symbol),
      velaDrawings: velaDrawingsSaved,
      scripts: db.listIndicatorScripts(userId),
      notes: db.listNotes(userId, symbol),
      alerts: db.listAlerts(userId),
      alertLogs: db.listAlertLogs(userId, 50),
      smcEventConfig: db.getSmcEventConfig(userId),
      paperAccount: paperSaved?.state ?? null,
      autoTradeState: db.getAutoTradeStateSnapshot(userId),
    });
  });

  return router;
}
