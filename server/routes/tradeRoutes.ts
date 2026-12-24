import { Router, type Response } from 'express';
import { createAuthMiddleware, type AuthenticatedRequest } from '../auth/authService.ts';
import type { AppDatabase } from '../db/database.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import {
  BybitApiError,
  BybitPrivateClient,
  decryptVaultSecretWithInfo,
  detectAlternateBybitEnvironment,
  encryptVaultSecret,
  formatBybitEnvironmentLabel,
  maskApiKey,
  resolveBybitEnvironment,
  sanitizeApiCredential,
  type BybitPrivateCredentials,
} from '../bybit/privateClient.ts';
import {
  normalizeBybitAccountSlot,
  sanitizeBybitAccountName,
  type BybitAccountSlot,
  type BybitPerpInstrument,
  type BybitTradeStatus,
  type PlaceBybitOrderRequest,
} from '../../shared/types.ts';
import type { BybitOrderFillMonitor } from '../trading/bybitOrderFillMonitor.ts';
import type { PropFirmGuardService } from '../trading/propFirmGuardService.ts';

const SYMBOL_RE = /^[A-Z0-9]{2,20}$/;
const ORDER_LINK_ID_RE = /^[a-zA-Z0-9_-]{1,36}$/;

function getServerBybitOwnerIds(): Set<string> {
  return new Set(
    (process.env.SERVER_BYBIT_OWNER_USER_IDS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

function isTradingDisabled(): boolean {
  return process.env.TRADING_ENABLED === 'false';
}

function parseStrictNum(v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v === 'number') return Number.isFinite(v) ? v : Number.NaN;
  if (typeof v === 'string' && /^\d+(\.\d+)?$/.test(v.trim())) return Number(v.trim());
  return Number.NaN;
}

function extractAccountSlot(req: AuthenticatedRequest): BybitAccountSlot {
  const fromBody =
    req.body && typeof req.body === 'object'
      ? (req.body as Record<string, unknown>).accountSlot
      : undefined;
  const fromQuery = req.query.accountSlot ?? req.query.account;
  return normalizeBybitAccountSlot(fromBody ?? fromQuery);
}

function requireExplicitBodySlot(req: AuthenticatedRequest, res: Response): BybitAccountSlot | null {
  const raw =
    req.body && typeof req.body === 'object'
      ? (req.body as Record<string, unknown>).accountSlot
      : undefined;
  if (raw !== 'bybit_1' && raw !== 'bybit_2') {
    res.status(400).json({ error: 'accountSlot must be explicitly set to bybit_1 or bybit_2.' });
    return null;
  }
  return raw;
}

function requireExplicitSlot(req: AuthenticatedRequest, res: Response): BybitAccountSlot | null {
  const fromBody =
    req.body && typeof req.body === 'object'
      ? (req.body as Record<string, unknown>).accountSlot
      : undefined;
  const raw = fromBody ?? req.query.accountSlot ?? req.query.account;
  if (raw !== 'bybit_1' && raw !== 'bybit_2') {
    res.status(400).json({ error: 'accountSlot must be explicitly set to bybit_1 or bybit_2.' });
    return null;
  }
  return raw;
}

function auditTradeAction(req: AuthenticatedRequest, action: string, meta: Record<string, unknown>): void {
  console.log(
    JSON.stringify({
      evt: 'trade',
      action,
      userId: req.user?.id ?? 'unknown',
      ip: req.ip ?? 'unknown',
      ts: new Date().toISOString(),
      ...meta,
    })
  );
}

function mapBybitUpstreamError(err: unknown, fallbackMessage: string): { status: number; error: string } {
  if (err instanceof BybitApiError) {
    if (typeof err.retCode === 'number' && err.retCode !== 0) {
      return { status: 400, error: err.message };
    }
    return { status: 502, error: fallbackMessage };
  }
  return { status: 502, error: fallbackMessage };
}

export function resolveBybitTradeCredentials(
  db: AppDatabase,
  userId: string,
  accountSlot: BybitAccountSlot = 'bybit_1'
): { creds: BybitPrivateCredentials; status: BybitTradeStatus } {
  const slot = normalizeBybitAccountSlot(accountSlot);
  const labels = db.getTradeAccountLabels(userId);
  const accountName = labels[slot];
  const notConnected = () => ({
    creds: { apiKey: '', apiSecret: '', testnet: false, environment: 'demo' as const },
    status: {
      connected: false,
      source: 'none' as const,
      testnet: false,
      environment: 'demo' as const,
      apiKeyMask: null,
      updatedAt: null,
      accountSlot: slot,
      accountName,
    },
  });

  const stored = db.getTradeCredentials(userId, slot);
  if (stored) {
    try {
      const keyInfo = decryptVaultSecretWithInfo(stored.apiKeyEnc);
      const secretInfo = decryptVaultSecretWithInfo(stored.apiSecretEnc);
      const apiKey = keyInfo.plaintext;
      const apiSecret = secretInfo.plaintext;
      const environment = resolveBybitEnvironment(stored.environment, stored.testnet);
      const testnet = environment === 'testnet';
      if (!keyInfo.usedPrimaryKey || !secretInfo.usedPrimaryKey) {
        try {
          db.upsertTradeCredentials(userId, {
            apiKeyEnc: encryptVaultSecret(apiKey),
            apiSecretEnc: encryptVaultSecret(apiSecret),
            apiKeyMask: stored.apiKeyMask,
            testnet,
            environment,
            accountSlot: slot,
          });
        } catch (migrateErr) {
          console.warn('[trade] vault key migration failed', { userId, slot, err: migrateErr });
        }
      }
      return {
        creds: { apiKey, apiSecret, testnet, environment },
        status: {
          connected: true,
          source: 'user',
          testnet,
          environment,
          apiKeyMask: stored.apiKeyMask,
          updatedAt: stored.updatedAt,
          accountSlot: slot,
          accountName,
        },
      };
    } catch {
      console.error('[trade] vault decrypt failed', { userId, slot });
      // Never fall through to server env keys when a user's stored vault fails to decrypt
      return notConnected();
    }
  }

  // Only explicitly allowlisted owner user IDs may fall back to server env Bybit keys
  if (!getServerBybitOwnerIds().has(userId)) {
    return notConnected();
  }

  const rawEnvKey = slot === 'bybit_2' ? process.env.BYBIT_API_KEY_2 : process.env.BYBIT_API_KEY;
  const rawEnvSecret =
    slot === 'bybit_2' ? process.env.BYBIT_API_SECRET_2 : process.env.BYBIT_API_SECRET;
  const rawEnvNetwork =
    slot === 'bybit_2' ? process.env.BYBIT_ENVIRONMENT_2 : process.env.BYBIT_ENVIRONMENT;
  const rawEnvTestnet =
    slot === 'bybit_2' ? process.env.BYBIT_TESTNET_2 : process.env.BYBIT_TESTNET;

  const envKey = rawEnvKey ? sanitizeApiCredential(rawEnvKey) : '';
  const envSecret = rawEnvSecret ? sanitizeApiCredential(rawEnvSecret) : '';
  const envEnvironment = resolveBybitEnvironment(rawEnvNetwork, rawEnvTestnet === 'true');
  const envTestnet = envEnvironment === 'testnet';
  if (envKey && envSecret) {
    return {
      creds: {
        apiKey: envKey,
        apiSecret: envSecret,
        testnet: envTestnet,
        environment: envEnvironment,
      },
      status: {
        connected: true,
        source: 'server_env',
        testnet: envTestnet,
        environment: envEnvironment,
        apiKeyMask: maskApiKey(envKey),
        updatedAt: null,
        accountSlot: slot,
        accountName,
      },
    };
  }

  return notConnected();
}

const resolveCredentials = resolveBybitTradeCredentials;

function snapPriceToTick(price: number, tickSize: number): number {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(tickSize) || tickSize <= 0) {
    return price;
  }
  const fixedTick = tickSize.toFixed(10).replace(/0+$/, '');
  const dot = fixedTick.indexOf('.');
  const decimals = dot === -1 ? 0 : Math.min(8, fixedTick.length - dot - 1);
  const ticks = Math.round(price / tickSize);
  const snapped = Math.max(tickSize, ticks * tickSize);
  return Number(snapped.toFixed(decimals));
}

function snapQtyToStep(qty: number, qtyStep: number, minOrderQty?: number): number {
  if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(qtyStep) || qtyStep <= 0) {
    return qty;
  }
  const fixedStep = qtyStep.toFixed(10).replace(/0+$/, '');
  const dot = fixedStep.indexOf('.');
  const decimals = dot === -1 ? 0 : Math.min(8, fixedStep.length - dot - 1);
  const steps = Math.floor((qty + qtyStep * 1e-9) / qtyStep);
  const snapped = Math.max(minOrderQty && minOrderQty > 0 ? minOrderQty : qtyStep, steps * qtyStep);
  return Number(snapped.toFixed(decimals));
}

async function lookupInstrument(
  bybitRest: BybitRestClient | undefined,
  symbol: string
): Promise<BybitPerpInstrument | null> {
  if (!bybitRest) return null;
  try {
    const instruments = await bybitRest.getLinearPerpInstruments();
    return instruments.find((item) => item.symbol === symbol) ?? null;
  } catch {
    return null;
  }
}

export function createTradeRouter(
  db: AppDatabase,
  bybitRest?: BybitRestClient,
  orderFillMonitor?: BybitOrderFillMonitor,
  propGuard?: PropFirmGuardService
): Router {
  const router = Router();
  router.use(createAuthMiddleware(db));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  router.use((req: AuthenticatedRequest, res, next) => {
    if (req.claims?.scope !== 'full') {
      res.status(403).json({ error: 'Full session scope required for trading routes.' });
      return;
    }
    next();
  });

  router.get('/accounts', (req: AuthenticatedRequest, res) => {
    const slot1 = resolveCredentials(db, req.user!.id, 'bybit_1').status;
    const slot2 = resolveCredentials(db, req.user!.id, 'bybit_2').status;
    res.json({
      accounts: {
        bybit_1: slot1,
        bybit_2: slot2,
      },
    });
  });

  router.patch('/account-name', (req: AuthenticatedRequest, res) => {
    const accountSlot = requireExplicitSlot(req, res);
    if (!accountSlot) return;
    const rawName = typeof req.body?.name === 'string' ? req.body.name : '';
    const accountName = db.setTradeAccountLabel(
      req.user!.id,
      accountSlot,
      sanitizeBybitAccountName(rawName, accountSlot)
    );
    auditTradeAction(req, 'account-name', { slot: accountSlot });
    res.json({ accountSlot, accountName });
  });

  router.get('/status', (req: AuthenticatedRequest, res) => {
    const accountSlot = extractAccountSlot(req);
    const { status } = resolveCredentials(db, req.user!.id, accountSlot);
    res.json(status);
  });

  router.put('/credentials', async (req: AuthenticatedRequest, res) => {
    const accountSlot = requireExplicitSlot(req, res);
    if (!accountSlot) return;
    const apiKey =
      typeof req.body?.apiKey === 'string' ? sanitizeApiCredential(req.body.apiKey) : '';
    const apiSecret =
      typeof req.body?.apiSecret === 'string' ? sanitizeApiCredential(req.body.apiSecret) : '';
    const environment = resolveBybitEnvironment(req.body?.environment, Boolean(req.body?.testnet));
    const testnet = environment === 'testnet';
    const verify = req.body?.verify !== false;

    try {
      if (apiKey.length < 8 || apiKey.length > 128 || apiSecret.length < 12 || apiSecret.length > 256) {
        res.status(400).json({ error: 'Valid Bybit API Key and API Secret are required.' });
        return;
      }

      const warnings: string[] = [];
      if (verify) {
        const probe = new BybitPrivateClient({ apiKey, apiSecret, testnet, environment });
        await probe.verifyCredentials();
        const meta = await probe.inspectApiKey();
        if (meta?.canWithdraw) {
          auditTradeAction(req, 'credentials-rejected-withdraw', { slot: accountSlot, environment });
          res.status(400).json({
            error:
              'API keys with withdrawal permission are not allowed. Disable Withdraw permission in Bybit API Management and try again.',
            code: 'BYBIT_KEY_HAS_WITHDRAW',
          });
          return;
        }
        if (meta === null) {
          warnings.push('Could not verify API key permissions; ensure Withdraw is disabled and IP whitelist is enabled.');
        } else {
          if (meta.canTransfer) {
            warnings.push('This API key has transfer permission. Disable transfers if not required.');
          }
          if (!meta.ipRestricted) {
            warnings.push('This API key has no IP whitelist. Restrict it to your server outbound IP in Bybit API Management.');
          }
        }
      }

      const saved = db.upsertTradeCredentials(req.user!.id, {
        apiKeyEnc: encryptVaultSecret(apiKey),
        apiSecretEnc: encryptVaultSecret(apiSecret),
        apiKeyMask: maskApiKey(apiKey),
        testnet,
        environment,
        accountSlot,
      });

      const labels = db.getTradeAccountLabels(req.user!.id);
      orderFillMonitor?.resetAccount(req.user!.id, accountSlot);
      auditTradeAction(req, 'credentials-set', {
        slot: accountSlot,
        environment: saved.environment,
        verified: verify,
        warningCount: warnings.length,
      });
      const status: BybitTradeStatus = {
        connected: true,
        source: 'user',
        testnet: saved.testnet,
        environment: saved.environment,
        apiKeyMask: saved.apiKeyMask,
        updatedAt: saved.updatedAt,
        accountSlot,
        accountName: labels[accountSlot],
        ...(warnings.length > 0 ? { warnings } : {}),
      };
      res.json(status);
    } catch (err) {
      if (
        verify &&
        err instanceof BybitApiError &&
        (err.httpStatus === 401 || err.retCode === 10003)
      ) {
        const suggested = await detectAlternateBybitEnvironment(apiKey, apiSecret, environment);
        if (suggested) {
          res.status(400).json({
            error: `This API key belongs to ${formatBybitEnvironmentLabel(suggested)}, not ${formatBybitEnvironmentLabel(environment)}. Switch network to ${suggested === 'demo' ? 'Demo' : suggested === 'testnet' ? 'Testnet' : 'Mainnet'} and try again.`,
            code: 'BYBIT_WRONG_ENVIRONMENT',
            suggestedEnvironment: suggested,
          });
          return;
        }
      }
      const message = err instanceof Error ? err.message : 'Failed to verify Bybit API credentials';
      res.status(400).json({ error: message });
    }
  });

  router.delete('/credentials', (req: AuthenticatedRequest, res) => {
    const accountSlot = requireExplicitSlot(req, res);
    if (!accountSlot) return;
    db.deleteTradeCredentials(req.user!.id, accountSlot);
    orderFillMonitor?.resetAccount(req.user!.id, accountSlot);
    auditTradeAction(req, 'credentials-delete', { slot: accountSlot });
    const { status } = resolveCredentials(db, req.user!.id, accountSlot);
    res.json(status);
  });

  router.get('/dashboard', async (req: AuthenticatedRequest, res) => {
    const accountSlot = extractAccountSlot(req);
    const { creds, status } = resolveCredentials(db, req.user!.id, accountSlot);
    if (!status.connected) {
      res.status(400).json({
        error: `Connect your ${status.accountName || 'Bybit'} API Key & API Secret first.`,
        code: 'BYBIT_NOT_CONNECTED',
        accountSlot,
      });
      return;
    }

    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : '';
    const symbol = rawSymbol && SYMBOL_RE.test(rawSymbol) ? rawSymbol : undefined;
    const rawIncludeHistory = typeof req.query.includeHistory === 'string' ? req.query.includeHistory.trim().toLowerCase() : '';
    const includeHistory = rawIncludeHistory !== '0' && rawIncludeHistory !== 'false';

    try {
      const client = new BybitPrivateClient(creds);
      const dashboard = await client.getDashboard(symbol, { includeHistory });
      void orderFillMonitor?.processDashboardSnapshot(req.user!.id, accountSlot, dashboard).catch(() => {});
      void propGuard?.processDashboardSnapshot(req.user!.id, accountSlot, dashboard).catch(() => {});
      res.json({ ...dashboard, accountSlot });
    } catch (err) {
      console.error('[trade] dashboard error', { userId: req.user!.id, slot: accountSlot, err });
      const mapped = mapBybitUpstreamError(err, 'Failed to fetch Bybit trade dashboard');
      res.status(mapped.status).json({ error: mapped.error });
    }
  });

  router.post('/order', async (req: AuthenticatedRequest, res) => {
    if (isTradingDisabled()) {
      res.status(503).json({ error: 'Trading is temporarily disabled.' });
      return;
    }
    const accountSlot = requireExplicitBodySlot(req, res);
    if (!accountSlot) return;
    const { creds, status } = resolveCredentials(db, req.user!.id, accountSlot);
    if (!status.connected) {
      res.status(400).json({
        error: `Connect your ${status.accountName || 'Bybit'} API Key & API Secret first.`,
        code: 'BYBIT_NOT_CONNECTED',
        accountSlot,
      });
      return;
    }

    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : '';
    const side = req.body?.side === 'Sell' ? 'Sell' : req.body?.side === 'Buy' ? 'Buy' : null;
    const orderType =
      req.body?.orderType === 'Stop'
        ? 'Stop'
        : req.body?.orderType === 'Limit'
          ? 'Limit'
          : req.body?.orderType === 'Market'
            ? 'Market'
            : null;
    const qty = parseStrictNum(req.body?.qty);
    const price = parseStrictNum(req.body?.price);
    const parsedTriggerPrice = parseStrictNum(req.body?.triggerPrice);
    const rawTriggerPrice =
      parsedTriggerPrice !== undefined
        ? parsedTriggerPrice
        : orderType === 'Stop'
          ? price
          : undefined;
    const rawTriggerDir = parseStrictNum(req.body?.triggerDirection);
    const triggerDirection: 1 | 2 | undefined =
      orderType === 'Stop'
        ? rawTriggerDir === 2
          ? 2
          : rawTriggerDir === 1
            ? 1
            : side === 'Buy'
              ? 1
              : 2
        : undefined;
    const triggerBy =
      req.body?.triggerBy === 'MarkPrice' || req.body?.triggerBy === 'IndexPrice'
        ? req.body.triggerBy
        : orderType === 'Stop'
          ? 'LastPrice'
          : undefined;
    const takeProfit = parseStrictNum(req.body?.takeProfit);
    const stopLoss = parseStrictNum(req.body?.stopLoss);
    const reduceOnly = Boolean(req.body?.reduceOnly);
    const postOnly = Boolean(req.body?.postOnly);
    const rawTif = req.body?.timeInForce;
    const timeInForce =
      rawTif === 'GTC' || rawTif === 'IOC' || rawTif === 'FOK' || rawTif === 'PostOnly'
        ? rawTif
        : undefined;
    const rawOrderLinkId =
      typeof req.body?.orderLinkId === 'string'
        ? req.body.orderLinkId.trim()
        : typeof req.body?.clientOrderId === 'string'
          ? req.body.clientOrderId.trim()
          : '';
    const orderLinkId =
      rawOrderLinkId && ORDER_LINK_ID_RE.test(rawOrderLinkId) ? rawOrderLinkId : undefined;

    if (!SYMBOL_RE.test(symbol)) {
      res.status(400).json({ error: 'Valid linear perpetual symbol is required (e.g. BTCUSDT).' });
      return;
    }
    if (!side || !orderType) {
      res.status(400).json({ error: 'side (Buy/Sell) and orderType (Market/Limit/Stop) are required.' });
      return;
    }
    if (qty === undefined || !Number.isFinite(qty) || qty <= 0) {
      res.status(400).json({ error: 'Order quantity must be a positive number.' });
      return;
    }
    const maxOrderQty = parseStrictNum(process.env.MAX_ORDER_QTY);
    if (maxOrderQty !== undefined && Number.isFinite(maxOrderQty) && maxOrderQty > 0 && qty > maxOrderQty) {
      res.status(400).json({ error: `Order quantity exceeds maximum allowed (${maxOrderQty}).` });
      return;
    }
    if (orderType === 'Limit' && (price === undefined || !Number.isFinite(price) || price <= 0)) {
      res.status(400).json({ error: 'Limit orders require a valid positive price.' });
      return;
    }
    if (price !== undefined && (!Number.isFinite(price) || price <= 0)) {
      res.status(400).json({ error: 'Price must be a positive number.' });
      return;
    }
    if (
      orderType === 'Stop' &&
      (rawTriggerPrice === undefined || !Number.isFinite(rawTriggerPrice) || rawTriggerPrice <= 0)
    ) {
      res.status(400).json({ error: 'Stop orders require a valid positive triggerPrice.' });
      return;
    }
    if (takeProfit !== undefined && (!Number.isFinite(takeProfit) || takeProfit <= 0)) {
      res.status(400).json({ error: 'Take Profit must be a positive number.' });
      return;
    }
    if (stopLoss !== undefined && (!Number.isFinite(stopLoss) || stopLoss <= 0)) {
      res.status(400).json({ error: 'Stop Loss must be a positive number.' });
      return;
    }

    let propGuardLockAcquired = false;
    try {
      // Mandatory Prop-Firm Guard & Cross-Account Same-Ticker Mutex for ALL non-reduceOnly Bybit orders
      // (reduceOnly closing orders always bypass locks so open risk can always be reduced)
      if (!reduceOnly && propGuard) {
        const guardCheck = await propGuard.acquirePreTradeGuardAndLock({
          userId: req.user!.id,
          accountId: accountSlot,
          symbol,
          side,
          smcEventId: orderLinkId ?? null,
        });
        if (!guardCheck.allowed) {
          res.status(409).json({
            error: guardCheck.reason ?? 'Order blocked by Prop-Firm Drawdown / Ticker Conflict Guard.',
            code: guardCheck.auditAction ?? 'PROP_GUARD_BLOCKED',
            accountSlot,
            symbol,
          });
          return;
        }
        propGuardLockAcquired = guardCheck.lockAcquired;
      }

      const inst = await lookupInstrument(bybitRest, symbol);
      const tickSize = inst?.tickSize ?? 0;
      const qtyStep = inst?.qtyStep ?? 0;

      const snappedQty = qtyStep > 0 ? snapQtyToStep(qty, qtyStep, inst?.minOrderQty) : qty;
      const snappedPrice =
        orderType === 'Limit' && price !== undefined
          ? tickSize > 0
            ? snapPriceToTick(price, tickSize)
            : price
          : undefined;
      const snappedTriggerPrice =
        orderType === 'Stop' && rawTriggerPrice !== undefined
          ? tickSize > 0
            ? snapPriceToTick(rawTriggerPrice, tickSize)
            : rawTriggerPrice
          : undefined;
      const snappedTp =
        takeProfit !== undefined ? (tickSize > 0 ? snapPriceToTick(takeProfit, tickSize) : takeProfit) : undefined;
      const snappedSl =
        stopLoss !== undefined ? (tickSize > 0 ? snapPriceToTick(stopLoss, tickSize) : stopLoss) : undefined;

      const orderReq: PlaceBybitOrderRequest = {
        symbol,
        side,
        orderType,
        qty: snappedQty,
        price: snappedPrice,
        triggerPrice: snappedTriggerPrice,
        triggerDirection,
        triggerBy,
        takeProfit: snappedTp,
        stopLoss: snappedSl,
        reduceOnly,
        postOnly,
        ...(timeInForce ? { timeInForce } : {}),
        ...(orderLinkId ? { orderLinkId } : {}),
        accountSlot,
      };

      const client = new BybitPrivateClient(creds);
      const placed = await client.placeOrder(orderReq);
      auditTradeAction(req, 'order', {
        slot: accountSlot,
        symbol,
        side,
        orderType,
        qty: snappedQty,
        reduceOnly,
        orderId: placed.orderId,
      });
      if (orderFillMonitor && placed.orderId && (orderType === 'Limit' || orderType === 'Stop')) {
        orderFillMonitor.recordPlacedOrder(req.user!.id, accountSlot, {
          orderId: placed.orderId,
          symbol,
          side,
          orderType,
          price: (orderType === 'Stop' ? snappedTriggerPrice : snappedPrice) ?? 0,
          qty: snappedQty,
        });
        const checkTimer = setTimeout(() => {
          void orderFillMonitor.checkAccountNow(req.user!.id, accountSlot).catch(() => {});
        }, 2_000);
        checkTimer.unref?.();
      }
      res.status(201).json(placed);
    } catch (err) {
      if (propGuardLockAcquired && propGuard) {
        propGuard.releaseLock(req.user!.id, symbol, accountSlot);
      }
      console.error('[trade] order error', { userId: req.user!.id, slot: accountSlot, symbol, err });
      const mapped = mapBybitUpstreamError(err, 'Bybit order submission failed');
      res.status(mapped.status).json({ error: mapped.error });
    }
  });

  router.post('/order/cancel', async (req: AuthenticatedRequest, res) => {
    const accountSlot = requireExplicitBodySlot(req, res);
    if (!accountSlot) return;
    const { creds, status } = resolveCredentials(db, req.user!.id, accountSlot);
    if (!status.connected) {
      res.status(400).json({
        error: `Connect your ${status.accountName || 'Bybit'} API Key & API Secret first.`,
        code: 'BYBIT_NOT_CONNECTED',
        accountSlot,
      });
      return;
    }

    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : '';
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';

    if (!SYMBOL_RE.test(symbol) || !orderId || orderId.length > 80) {
      res.status(400).json({ error: 'Valid symbol and orderId are required.' });
      return;
    }

    try {
      const client = new BybitPrivateClient(creds);
      const result = await client.cancelOrder(symbol, orderId);
      auditTradeAction(req, 'cancel', { slot: accountSlot, symbol, orderId });
      res.json(result);
    } catch (err) {
      console.error('[trade] cancel error', { userId: req.user!.id, slot: accountSlot, symbol, err });
      const mapped = mapBybitUpstreamError(err, 'Failed to cancel Bybit order');
      res.status(mapped.status).json({ error: mapped.error });
    }
  });

  router.post('/order/amend', async (req: AuthenticatedRequest, res) => {
    if (isTradingDisabled()) {
      res.status(503).json({ error: 'Trading is temporarily disabled.' });
      return;
    }
    const accountSlot = requireExplicitBodySlot(req, res);
    if (!accountSlot) return;
    const { creds, status } = resolveCredentials(db, req.user!.id, accountSlot);
    if (!status.connected) {
      res.status(400).json({
        error: `Connect your ${status.accountName || 'Bybit'} API Key & API Secret first.`,
        code: 'BYBIT_NOT_CONNECTED',
        accountSlot,
      });
      return;
    }

    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : '';
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const qty = parseStrictNum(req.body?.qty);
    const price = parseStrictNum(req.body?.price);
    const takeProfit =
      req.body?.takeProfit === null ? null : parseStrictNum(req.body?.takeProfit);
    const stopLoss = req.body?.stopLoss === null ? null : parseStrictNum(req.body?.stopLoss);

    if (!SYMBOL_RE.test(symbol) || !orderId || orderId.length > 80) {
      res.status(400).json({ error: 'Valid symbol and orderId are required.' });
      return;
    }
    if (qty !== undefined && (!Number.isFinite(qty) || qty <= 0)) {
      res.status(400).json({ error: 'Order quantity must be a positive number.' });
      return;
    }
    if (price !== undefined && (!Number.isFinite(price) || price <= 0)) {
      res.status(400).json({ error: 'Order price must be a positive number.' });
      return;
    }
    if (takeProfit !== undefined && takeProfit !== null && (!Number.isFinite(takeProfit) || takeProfit <= 0)) {
      res.status(400).json({ error: 'Take Profit must be a positive number.' });
      return;
    }
    if (stopLoss !== undefined && stopLoss !== null && (!Number.isFinite(stopLoss) || stopLoss <= 0)) {
      res.status(400).json({ error: 'Stop Loss must be a positive number.' });
      return;
    }
    if (qty === undefined && price === undefined && takeProfit === undefined && stopLoss === undefined) {
      res.status(400).json({ error: 'Provide at least one order field (qty, price, takeProfit, or stopLoss) to amend.' });
      return;
    }

    try {
      const inst = await lookupInstrument(bybitRest, symbol);
      const tickSize = inst?.tickSize ?? 0;
      const qtyStep = inst?.qtyStep ?? 0;
      const snappedQty =
        qty !== undefined ? (qtyStep > 0 ? snapQtyToStep(qty, qtyStep, inst?.minOrderQty) : qty) : undefined;
      const snappedPrice =
        price !== undefined ? (tickSize > 0 ? snapPriceToTick(price, tickSize) : price) : undefined;
      const snappedTp =
        typeof takeProfit === 'number'
          ? tickSize > 0
            ? snapPriceToTick(takeProfit, tickSize)
            : takeProfit
          : takeProfit;
      const snappedSl =
        typeof stopLoss === 'number'
          ? tickSize > 0
            ? snapPriceToTick(stopLoss, tickSize)
            : stopLoss
          : stopLoss;

      const client = new BybitPrivateClient(creds);
      const result = await client.amendOrder({
        symbol,
        orderId,
        qty: snappedQty,
        price: snappedPrice,
        takeProfit: snappedTp,
        stopLoss: snappedSl,
      });
      auditTradeAction(req, 'amend', { slot: accountSlot, symbol, orderId });
      res.json(result);
    } catch (err) {
      console.error('[trade] amend error', { userId: req.user!.id, slot: accountSlot, symbol, err });
      const mapped = mapBybitUpstreamError(err, 'Failed to amend Bybit order');
      res.status(mapped.status).json({ error: mapped.error });
    }
  });

  router.post('/position/trading-stop', async (req: AuthenticatedRequest, res) => {
    if (isTradingDisabled()) {
      res.status(503).json({ error: 'Trading is temporarily disabled.' });
      return;
    }
    const accountSlot = requireExplicitBodySlot(req, res);
    if (!accountSlot) return;
    const { creds, status } = resolveCredentials(db, req.user!.id, accountSlot);
    if (!status.connected) {
      res.status(400).json({
        error: `Connect your ${status.accountName || 'Bybit'} API Key & API Secret first.`,
        code: 'BYBIT_NOT_CONNECTED',
        accountSlot,
      });
      return;
    }

    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : '';
    if (!SYMBOL_RE.test(symbol)) {
      res.status(400).json({ error: 'Valid linear perpetual symbol is required (e.g. BTCUSDT).' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const hasTp = Object.prototype.hasOwnProperty.call(body, 'takeProfit');
    const hasSl = Object.prototype.hasOwnProperty.call(body, 'stopLoss');
    const hasTrail = Object.prototype.hasOwnProperty.call(body, 'trailingStop');
    if (!hasTp && !hasSl && !hasTrail) {
      res.status(400).json({ error: 'Provide takeProfit, stopLoss, and/or trailingStop.' });
      return;
    }

    let takeProfit: number | null | undefined;
    if (hasTp) {
      if (body.takeProfit === null || body.takeProfit === '') {
        takeProfit = null;
      } else {
        const parsed = parseStrictNum(body.takeProfit);
        if (parsed === undefined || !Number.isFinite(parsed) || parsed <= 0) {
          res.status(400).json({ error: 'Take Profit must be a positive number or null.' });
          return;
        }
        takeProfit = parsed;
      }
    }

    let stopLoss: number | null | undefined;
    if (hasSl) {
      if (body.stopLoss === null || body.stopLoss === '') {
        stopLoss = null;
      } else {
        const parsed = parseStrictNum(body.stopLoss);
        if (parsed === undefined || !Number.isFinite(parsed) || parsed <= 0) {
          res.status(400).json({ error: 'Stop Loss must be a positive number or null.' });
          return;
        }
        stopLoss = parsed;
      }
    }

    let trailingStop: number | null | undefined;
    if (hasTrail) {
      if (body.trailingStop === null || body.trailingStop === '') {
        trailingStop = null;
      } else {
        const parsed = parseStrictNum(body.trailingStop);
        if (parsed === undefined || !Number.isFinite(parsed) || parsed <= 0) {
          res.status(400).json({ error: 'Trailing Stop distance must be a positive number or null.' });
          return;
        }
        trailingStop = parsed;
      }
    }

    let activePrice: number | null | undefined;
    if (Object.prototype.hasOwnProperty.call(body, 'activePrice')) {
      if (body.activePrice !== null && body.activePrice !== '') {
        const parsed = parseStrictNum(body.activePrice);
        if (parsed === undefined || !Number.isFinite(parsed) || parsed <= 0) {
          res.status(400).json({ error: 'Activation Price must be a positive number.' });
          return;
        }
        activePrice = parsed;
      }
    }

    const rawPosIdx = body.positionIdx;
    const positionIdx =
      typeof rawPosIdx === 'number' && Number.isInteger(rawPosIdx) && rawPosIdx >= 0 && rawPosIdx <= 2
        ? rawPosIdx
        : undefined;

    try {
      let snappedTp = takeProfit;
      let snappedSl = stopLoss;
      let snappedActivePrice = activePrice;
      if (
        (typeof snappedTp === 'number' && snappedTp > 0) ||
        (typeof snappedSl === 'number' && snappedSl > 0) ||
        (typeof snappedActivePrice === 'number' && snappedActivePrice > 0)
      ) {
        const inst = await lookupInstrument(bybitRest, symbol);
        if (inst && Number.isFinite(inst.tickSize) && inst.tickSize > 0) {
          if (typeof snappedTp === 'number' && snappedTp > 0) {
            snappedTp = snapPriceToTick(snappedTp, inst.tickSize);
          }
          if (typeof snappedSl === 'number' && snappedSl > 0) {
            snappedSl = snapPriceToTick(snappedSl, inst.tickSize);
          }
          if (typeof snappedActivePrice === 'number' && snappedActivePrice > 0) {
            snappedActivePrice = snapPriceToTick(snappedActivePrice, inst.tickSize);
          }
        }
      }
      const client = new BybitPrivateClient(creds);
      const result = await client.setTradingStop({
        symbol,
        takeProfit: snappedTp,
        stopLoss: snappedSl,
        trailingStop,
        activePrice: snappedActivePrice,
        positionIdx,
      });
      auditTradeAction(req, 'trading-stop', { slot: accountSlot, symbol });
      res.json(result);
    } catch (err) {
      console.error('[trade] trading-stop error', { userId: req.user!.id, slot: accountSlot, symbol, err });
      const mapped = mapBybitUpstreamError(err, 'Failed to update Bybit position TP/SL');
      res.status(mapped.status).json({ error: mapped.error });
    }
  });

  return router;
}

