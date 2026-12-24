import { Router, type Response } from 'express';
import { createAuthMiddleware, type AuthenticatedRequest } from '../auth/authService.ts';
import type { AppDatabase } from '../db/database.ts';
import type { PropFirmGuardService } from '../trading/propFirmGuardService.ts';
import type {
  BybitAccountSlot,
  PropGuardCopyTradeRequest,
  PropGuardRoutingMode,
  UpdateExchangeAccountGuardInput,
} from '../../shared/types.ts';

const SYMBOL_RE = /^[A-Z0-9]{2,20}$/;
const CUTOFF_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function parseAccountId(raw: unknown, res: Response): BybitAccountSlot | null {
  if (raw === 'bybit_1' || raw === 'bybit_2') return raw;
  res.status(400).json({ error: 'accountId must be explicitly set to bybit_1 or bybit_2.' });
  return null;
}

function parseOptionalNullableNonNegNum(
  body: Record<string, unknown>,
  key: string,
  maxVal: number
): { ok: true; value: number | null | undefined } | { ok: false; error: string } {
  if (!Object.prototype.hasOwnProperty.call(body, key)) {
    return { ok: true, value: undefined };
  }
  const raw = body[key];
  if (raw === null || raw === '') return { ok: true, value: null };
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > maxVal) {
    return { ok: false, error: `${key} must be a finite number between 0 and ${maxVal} (or null).` };
  }
  return { ok: true, value: num };
}

function parseRoutingMode(raw: unknown): PropGuardRoutingMode | null {
  if (raw === 'ALLOW_BOTH_COPY' || raw === 'ROTATE_ALTERNATING' || raw === 'PRIMARY_ONLY') {
    return raw;
  }
  return null;
}

export function createPropGuardRouter(
  db: AppDatabase,
  propGuard: PropFirmGuardService
): Router {
  const router = Router();
  router.use(createAuthMiddleware(db));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  router.use((req: AuthenticatedRequest, res, next) => {
    if (req.claims?.scope !== 'full') {
      res.status(403).json({ error: 'Full session scope required for prop-firm guard routes.' });
      return;
    }
    next();
  });

  // Live dual-account dashboard snapshot (bybit_1 & bybit_2 only; PAPER strictly excluded)
  router.get('/status', (req: AuthenticatedRequest, res) => {
    try {
      res.json(propGuard.getStatus(req.user!.id));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load prop guard status' });
    }
  });

  // Force live Bybit V5 wallet / position / order / closed-PnL sync
  router.post('/sync', async (req: AuthenticatedRequest, res) => {
    const rawSlot = req.body?.accountId;
    try {
      if (rawSlot === 'bybit_1' || rawSlot === 'bybit_2') {
        await propGuard.syncAccount(req.user!.id, rawSlot, { force: true });
        res.json(propGuard.getStatus(req.user!.id));
        return;
      }
      const status = await propGuard.syncAllUserAccounts(req.user!.id, { force: true });
      res.json(status);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Failed to sync Bybit accounts' });
    }
  });

  // Update per-account guard settings (bybit_1 or bybit_2)
  router.put('/accounts/:accountId', (req: AuthenticatedRequest, res) => {
    const accountId = parseAccountId(req.params.accountId, res);
    if (!accountId) return;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const patch: UpdateExchangeAccountGuardInput = {};

    if (Object.prototype.hasOwnProperty.call(body, 'label')) {
      if (typeof body.label !== 'string' || body.label.trim().length === 0 || body.label.length > 48) {
        res.status(400).json({ error: 'label must be a non-empty string (max 48 chars).' });
        return;
      }
      patch.label = body.label.trim();
    }

    if (Object.prototype.hasOwnProperty.call(body, 'isEnabled')) {
      if (typeof body.isEnabled !== 'boolean') {
        res.status(400).json({ error: 'isEnabled must be a boolean.' });
        return;
      }
      patch.isEnabled = body.isEnabled;
    }

    if (Object.prototype.hasOwnProperty.call(body, 'flattenOnBreach')) {
      if (typeof body.flattenOnBreach !== 'boolean') {
        res.status(400).json({ error: 'flattenOnBreach must be a boolean.' });
        return;
      }
      patch.flattenOnBreach = body.flattenOnBreach;
    }

    if (Object.prototype.hasOwnProperty.call(body, 'startingBalanceUsdt')) {
      const n = typeof body.startingBalanceUsdt === 'number' ? body.startingBalanceUsdt : Number(body.startingBalanceUsdt);
      if (!Number.isFinite(n) || n <= 0 || n > 100_000_000) {
        res.status(400).json({ error: 'startingBalanceUsdt must be a positive number.' });
        return;
      }
      patch.startingBalanceUsdt = n;
    }

    const dailyUsdt = parseOptionalNullableNonNegNum(body, 'dailyDdLimitUsdt', 100_000_000);
    if (!dailyUsdt.ok) { res.status(400).json({ error: dailyUsdt.error }); return; }
    if (dailyUsdt.value !== undefined) patch.dailyDdLimitUsdt = dailyUsdt.value;

    const dailyPct = parseOptionalNullableNonNegNum(body, 'dailyDdLimitPct', 100);
    if (!dailyPct.ok) { res.status(400).json({ error: dailyPct.error }); return; }
    if (dailyPct.value !== undefined) patch.dailyDdLimitPct = dailyPct.value;

    const floorUsdt = parseOptionalNullableNonNegNum(body, 'overallDdFloorUsdt', 100_000_000);
    if (!floorUsdt.ok) { res.status(400).json({ error: floorUsdt.error }); return; }
    if (floorUsdt.value !== undefined) patch.overallDdFloorUsdt = floorUsdt.value;

    const targetUsdt = parseOptionalNullableNonNegNum(body, 'profitTargetUsdt', 100_000_000);
    if (!targetUsdt.ok) { res.status(400).json({ error: targetUsdt.error }); return; }
    if (targetUsdt.value !== undefined) patch.profitTargetUsdt = targetUsdt.value;

    const targetPct = parseOptionalNullableNonNegNum(body, 'profitTargetPct', 1000);
    if (!targetPct.ok) { res.status(400).json({ error: targetPct.error }); return; }
    if (targetPct.value !== undefined) patch.profitTargetPct = targetPct.value;

    const riskOvr = parseOptionalNullableNonNegNum(body, 'riskPctOverride', 25);
    if (!riskOvr.ok) { res.status(400).json({ error: riskOvr.error }); return; }
    if (riskOvr.value !== undefined) {
      if (riskOvr.value !== null && riskOvr.value < 0.05) {
        res.status(400).json({ error: 'riskPctOverride must be at least 0.05% or null.' });
        return;
      }
      patch.riskPctOverride = riskOvr.value;
    }

    if (Object.prototype.hasOwnProperty.call(body, 'dailyResetCutoffUtc')) {
      const raw = typeof body.dailyResetCutoffUtc === 'string' ? body.dailyResetCutoffUtc.trim() : '';
      if (!CUTOFF_RE.test(raw)) {
        res.status(400).json({ error: 'dailyResetCutoffUtc must be UTC HH:MM (e.g. 00:00 or 22:00).' });
        return;
      }
      patch.dailyResetCutoffUtc = raw;
    }

    if (Object.prototype.hasOwnProperty.call(body, 'routingMode')) {
      const mode = parseRoutingMode(body.routingMode);
      if (!mode) {
        res.status(400).json({ error: 'Invalid routingMode.' });
        return;
      }
      patch.routingMode = mode;
    }

    if (Object.prototype.hasOwnProperty.call(body, 'primaryAccountId')) {
      const primary = parseAccountId(body.primaryAccountId, res);
      if (!primary) return;
      patch.primaryAccountId = primary;
    }

    const updated = db.updateExchangeAccountConfig(req.user!.id, accountId, patch);
    db.recordExecutionAuditLog({
      userId: req.user!.id,
      accountId,
      action: 'CONFIG_UPDATED',
      reason: `Updated guard settings for ${updated.label}.`,
      details: patch as Record<string, unknown>,
    });

    res.json(propGuard.getStatus(req.user!.id));
  });

  // Shared routing selector (ALLOW_BOTH_COPY | ROTATE_ALTERNATING | PRIMARY_ONLY)
  router.patch('/routing', (req: AuthenticatedRequest, res) => {
    const mode = parseRoutingMode(req.body?.routingMode);
    if (!mode) {
      res.status(400).json({ error: 'routingMode must be ALLOW_BOTH_COPY, ROTATE_ALTERNATING, or PRIMARY_ONLY.' });
      return;
    }
    const primaryRaw = req.body?.primaryAccountId;
    const primaryAccountId: BybitAccountSlot = primaryRaw === 'bybit_2' ? 'bybit_2' : 'bybit_1';
    db.setExchangeAccountRouting(req.user!.id, mode, primaryAccountId);
    db.recordExecutionAuditLog({
      userId: req.user!.id,
      accountId: 'system',
      action: 'ROUTING_UPDATED',
      reason: `Routing mode set to ${mode}${mode === 'PRIMARY_ONLY' ? ` (${primaryAccountId})` : ''}.`,
    });
    res.json(propGuard.getStatus(req.user!.id));
  });

  // Manual unlock endpoint (requires non-empty audit reason)
  router.post('/accounts/:accountId/unlock', (req: AuthenticatedRequest, res) => {
    const accountId = parseAccountId(req.params.accountId, res);
    if (!accountId) return;
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 300) {
      res.status(400).json({ error: 'An audit reason (5–300 chars) is required to manually unlock.' });
      return;
    }
    try {
      const status = propGuard.manualUnlockAccount({
        userId: req.user!.id,
        accountId,
        reason,
      });
      res.json(status);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Manual unlock failed' });
    }
  });

  // Release a stale symbol mutex lock (only allowed if the symbol has no active position/entry)
  router.post('/locks/:symbol/release', async (req: AuthenticatedRequest, res) => {
    const symbol = typeof req.params.symbol === 'string' ? req.params.symbol.trim().toUpperCase() : '';
    if (!SYMBOL_RE.test(symbol)) {
      res.status(400).json({ error: 'Valid symbol is required.' });
      return;
    }
    const existing = db.getSymbolExecutionLock(req.user!.id, symbol);
    if (!existing) {
      res.status(404).json({ error: `No active mutex lock found for ${symbol}.` });
      return;
    }
    const status = await propGuard.syncAllUserAccounts(req.user!.id);
    const activeOn1 = status.accounts.bybit_1.metrics.activeSymbols.includes(symbol);
    const activeOn2 = status.accounts.bybit_2.metrics.activeSymbols.includes(symbol);
    if (activeOn1 || activeOn2) {
      res.status(409).json({
        error: `Cannot release ${symbol} mutex while an open position or working entry order exists on ${activeOn1 ? 'bybit_1' : 'bybit_2'}.`,
      });
      return;
    }
    db.releaseSymbolExecutionLock(req.user!.id, symbol);
    db.recordExecutionAuditLog({
      userId: req.user!.id,
      accountId: existing.ownerAccountId,
      symbol,
      action: 'LOCK_RELEASED',
      reason: `Manual release of idle mutex lock on ${symbol}.`,
    });
    res.json(propGuard.getStatus(req.user!.id));
  });

  // Execute exact copied/routed SMC trade across enabled Bybit account(s) with strict mutex
  router.post('/execute-copy', async (req: AuthenticatedRequest, res) => {
    if (process.env.TRADING_ENABLED === 'false') {
      res.status(503).json({ error: 'Trading is temporarily disabled.' });
      return;
    }
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const symbol = typeof body.symbol === 'string' ? body.symbol.trim().toUpperCase() : '';
    const side = body.side === 'Sell' ? 'Sell' : body.side === 'Buy' ? 'Buy' : null;
    const orderType = body.orderType === 'Limit' ? 'Limit' : 'Market';
    const entryPrice = Number(body.entryPrice);
    const stopLoss = Number(body.stopLoss);
    const takeProfit =
      body.takeProfit === null || body.takeProfit === undefined || body.takeProfit === ''
        ? null
        : Number(body.takeProfit);
    const globalRiskPct = Number(body.globalRiskPct);
    const trailingStopDist =
      body.trailingStopDist === null || body.trailingStopDist === undefined || body.trailingStopDist === ''
        ? null
        : Number(body.trailingStopDist);
    const trailingActivationPrice =
      body.trailingActivationPrice === null ||
      body.trailingActivationPrice === undefined ||
      body.trailingActivationPrice === ''
        ? null
        : Number(body.trailingActivationPrice);

    if (!SYMBOL_RE.test(symbol)) {
      res.status(400).json({ error: 'Valid symbol is required.' });
      return;
    }
    if (!side) {
      res.status(400).json({ error: 'side must be Buy or Sell.' });
      return;
    }
    if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
      res.status(400).json({ error: 'entryPrice must be a positive number.' });
      return;
    }
    if (!Number.isFinite(stopLoss) || stopLoss <= 0) {
      res.status(400).json({ error: 'stopLoss must be a positive number.' });
      return;
    }
    if ((side === 'Buy' && stopLoss >= entryPrice) || (side === 'Sell' && stopLoss <= entryPrice)) {
      res.status(400).json({ error: 'Stop Loss must sit on the protective side of Entry.' });
      return;
    }
    if (takeProfit !== null && (!Number.isFinite(takeProfit) || takeProfit <= 0)) {
      res.status(400).json({ error: 'takeProfit must be a positive number or null.' });
      return;
    }
    if (!Number.isFinite(globalRiskPct) || globalRiskPct < 0.05 || globalRiskPct > 25) {
      res.status(400).json({ error: 'globalRiskPct must be between 0.05 and 25.' });
      return;
    }

    const rawAllowed = body.allowedAccountIds;
    let allowedAccountIds: BybitAccountSlot[] | undefined;
    if (Array.isArray(rawAllowed)) {
      const valid = Array.from(
        new Set(rawAllowed.filter((v): v is BybitAccountSlot => v === 'bybit_1' || v === 'bybit_2'))
      );
      if (valid.length === 0) {
        res.status(400).json({ error: 'allowedAccountIds must contain bybit_1 and/or bybit_2.' });
        return;
      }
      allowedAccountIds = valid;
    }

    const rawOverrides = body.accountRiskOverrides;
    let accountRiskOverrides: PropGuardCopyTradeRequest['accountRiskOverrides'];
    if (rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides)) {
      const parsedOverrides: NonNullable<PropGuardCopyTradeRequest['accountRiskOverrides']> = {};
      for (const slot of ['bybit_1', 'bybit_2'] as const) {
        const entry = (rawOverrides as Record<string, unknown>)[slot];
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const rec = entry as Record<string, unknown>;
        const riskMode = rec.riskMode === 'risk_usd' ? 'risk_usd' : rec.riskMode === 'risk_pct' ? 'risk_pct' : null;
        const riskValue = Number(rec.riskValue);
        const leverage = rec.leverage === undefined ? undefined : Number(rec.leverage);
        if (!riskMode || !Number.isFinite(riskValue) || riskValue <= 0) {
          res.status(400).json({ error: `Invalid accountRiskOverrides for ${slot}.` });
          return;
        }
        if (riskMode === 'risk_pct' && (riskValue < 0.05 || riskValue > 25)) {
          res.status(400).json({ error: `${slot} risk_pct must be between 0.05 and 25.` });
          return;
        }
        if (riskMode === 'risk_usd' && (riskValue < 0.5 || riskValue > 100_000)) {
          res.status(400).json({ error: `${slot} risk_usd must be between 0.5 and 100000.` });
          return;
        }
        parsedOverrides[slot] = {
          riskMode,
          riskValue,
          ...(typeof leverage === 'number' && Number.isFinite(leverage) && leverage >= 1 && leverage <= 100
            ? { leverage: Math.round(leverage) }
            : {}),
        };
      }
      if (Object.keys(parsedOverrides).length > 0) {
        accountRiskOverrides = parsedOverrides;
      }
    }

    // Enforce server-side Auto Trade kill switch when a persisted auto-trade state exists
    // (does not affect manual orders on /api/trade/order)
    const savedAutoTrade = db.getAutoTradeStateSnapshot(req.user!.id);
    if (savedAutoTrade) {
      try {
        const parsedAuto = JSON.parse(savedAutoTrade.configJson) as {
          enabled?: unknown;
          armedAccounts?: Partial<Record<string, unknown>>;
        };
        if (parsedAuto && typeof parsedAuto === 'object') {
          if (parsedAuto.enabled === false) {
            res.status(409).json({
              error: 'Auto Trade Kill Switch is active (disarmed). Re-arm Auto Trade before executing.',
              code: 'AUTO_TRADE_DISARMED',
            });
            return;
          }
          if (parsedAuto.armedAccounts && typeof parsedAuto.armedAccounts === 'object') {
            const baseSlots: BybitAccountSlot[] = allowedAccountIds ?? ['bybit_1', 'bybit_2'];
            const armedSlots = baseSlots.filter(
              (slot) => parsedAuto.armedAccounts?.[slot] !== false
            );
            if (armedSlots.length === 0) {
              res.status(409).json({
                error: 'No Bybit accounts are armed in Auto Trade.',
                code: 'AUTO_TRADE_DISARMED',
              });
              return;
            }
            allowedAccountIds = armedSlots;
          }
        }
      } catch {
        // Ignore corrupt JSON blob and fall through to prop-guard checks
      }
    }

    const payload: PropGuardCopyTradeRequest = {
      symbol,
      side,
      orderType,
      entryPrice,
      stopLoss,
      takeProfit,
      trailingStopDist:
        trailingStopDist !== null && Number.isFinite(trailingStopDist) && trailingStopDist > 0
          ? trailingStopDist
          : null,
      trailingActivationPrice:
        trailingActivationPrice !== null &&
        Number.isFinite(trailingActivationPrice) &&
        trailingActivationPrice > 0
          ? trailingActivationPrice
          : null,
      globalRiskPct,
      ...(accountRiskOverrides ? { accountRiskOverrides } : {}),
      ...(allowedAccountIds ? { allowedAccountIds } : {}),
      smcEventId: typeof body.smcEventId === 'string' ? body.smcEventId.slice(0, 120) : undefined,
      timeframe: typeof body.timeframe === 'string' ? body.timeframe.slice(0, 16) : undefined,
      ruleName: typeof body.ruleName === 'string' ? body.ruleName.slice(0, 80) : undefined,
    };

    try {
      const result = await propGuard.executeCopiedTrade(req.user!.id, payload);
      res.json(result);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Prop-guard routed execution failed',
      });
    }
  });

  // Audit logs endpoint
  router.get('/audit-logs', (req: AuthenticatedRequest, res) => {
    const rawLimit = Number(req.query.limit ?? 80);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(250, Math.round(rawLimit))) : 80;
    res.json({ logs: db.listExecutionAuditLogs(req.user!.id, limit) });
  });

  return router;
}
