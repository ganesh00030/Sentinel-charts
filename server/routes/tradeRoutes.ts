import { Router } from 'express';
import { createAuthMiddleware, type AuthenticatedRequest } from '../auth/authService.ts';
import type { AppDatabase } from '../db/database.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import {
  BybitApiError,
  BybitPrivateClient,
  decryptVaultSecret,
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
  type BybitTradeStatus,
  type PlaceBybitOrderRequest,
} from '../../shared/types.ts';
import type { BybitOrderFillMonitor } from '../trading/bybitOrderFillMonitor.ts';

const SYMBOL_RE = /^[A-Z0-9]{2,20}$/;

function extractAccountSlot(req: AuthenticatedRequest): BybitAccountSlot {
  const fromQuery = req.query.accountSlot ?? req.query.account;
  const fromBody =
    req.body && typeof req.body === 'object'
      ? (req.body as Record<string, unknown>).accountSlot
      : undefined;
  return normalizeBybitAccountSlot(fromQuery ?? fromBody);
}

export function resolveBybitTradeCredentials(
  db: AppDatabase,
  userId: string,
  accountSlot: BybitAccountSlot = 'bybit_1'
): { creds: BybitPrivateCredentials; status: BybitTradeStatus } {
  const slot = normalizeBybitAccountSlot(accountSlot);
  const labels = db.getTradeAccountLabels(userId);
  const accountName = labels[slot];

  const stored = db.getTradeCredentials(userId, slot);
  if (stored) {
    try {
      const apiKey = decryptVaultSecret(stored.apiKeyEnc);
      const apiSecret = decryptVaultSecret(stored.apiSecretEnc);
      const environment = resolveBybitEnvironment(stored.environment, stored.testnet);
      const testnet = environment === 'testnet';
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
      // Fall through
    }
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

  return {
    creds: { apiKey: '', apiSecret: '', testnet: false, environment: 'demo' },
    status: {
      connected: false,
      source: 'none',
      testnet: false,
      environment: 'demo',
      apiKeyMask: null,
      updatedAt: null,
      accountSlot: slot,
      accountName,
    },
  };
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

export function createTradeRouter(
  db: AppDatabase,
  bybitRest?: BybitRestClient,
  orderFillMonitor?: BybitOrderFillMonitor
): Router {
  const router = Router();
  router.use(createAuthMiddleware(db));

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
    const accountSlot = extractAccountSlot(req);
    const rawName = typeof req.body?.name === 'string' ? req.body.name : '';
    const accountName = db.setTradeAccountLabel(
      req.user!.id,
      accountSlot,
      sanitizeBybitAccountName(rawName, accountSlot)
    );
    res.json({ accountSlot, accountName });
  });

  router.get('/status', (req: AuthenticatedRequest, res) => {
    const accountSlot = extractAccountSlot(req);
    const { status } = resolveCredentials(db, req.user!.id, accountSlot);
    res.json(status);
  });

  router.put('/credentials', async (req: AuthenticatedRequest, res) => {
    const accountSlot = extractAccountSlot(req);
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

      if (verify) {
        const probe = new BybitPrivateClient({ apiKey, apiSecret, testnet, environment });
        await probe.verifyCredentials();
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
      const status: BybitTradeStatus = {
        connected: true,
        source: 'user',
        testnet: saved.testnet,
        environment: saved.environment,
        apiKeyMask: saved.apiKeyMask,
        updatedAt: saved.updatedAt,
        accountSlot,
        accountName: labels[accountSlot],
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
    const accountSlot = extractAccountSlot(req);
    db.deleteTradeCredentials(req.user!.id, accountSlot);
    orderFillMonitor?.resetAccount(req.user!.id, accountSlot);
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

    try {
      const client = new BybitPrivateClient(creds);
      const dashboard = await client.getDashboard(symbol);
      void orderFillMonitor?.processDashboardSnapshot(req.user!.id, accountSlot, dashboard).catch(() => {});
      res.json({ ...dashboard, accountSlot });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch Bybit trade dashboard';
      res.status(502).json({ error: message });
    }
  });

  router.post('/order', async (req: AuthenticatedRequest, res) => {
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
    const qty = Number(req.body?.qty);
    const price = req.body?.price !== undefined && req.body?.price !== '' ? Number(req.body.price) : undefined;
    const rawTriggerPrice =
      req.body?.triggerPrice !== undefined && req.body?.triggerPrice !== ''
        ? Number(req.body.triggerPrice)
        : orderType === 'Stop'
          ? price
          : undefined;
    const rawTriggerDir = req.body?.triggerDirection !== undefined ? Number(req.body.triggerDirection) : undefined;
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
    const takeProfit =
      req.body?.takeProfit !== undefined && req.body?.takeProfit !== ''
        ? Number(req.body.takeProfit)
        : undefined;
    const stopLoss =
      req.body?.stopLoss !== undefined && req.body?.stopLoss !== ''
        ? Number(req.body.stopLoss)
        : undefined;
    const reduceOnly = Boolean(req.body?.reduceOnly);
    const postOnly = Boolean(req.body?.postOnly);
    const rawTif = req.body?.timeInForce;
    const timeInForce =
      rawTif === 'GTC' || rawTif === 'IOC' || rawTif === 'FOK' || rawTif === 'PostOnly'
        ? rawTif
        : undefined;

    if (!SYMBOL_RE.test(symbol)) {
      res.status(400).json({ error: 'Valid linear perpetual symbol is required (e.g. BTCUSDT).' });
      return;
    }
    if (!side || !orderType) {
      res.status(400).json({ error: 'side (Buy/Sell) and orderType (Market/Limit/Stop) are required.' });
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      res.status(400).json({ error: 'Order quantity must be a positive number.' });
      return;
    }
    if (orderType === 'Limit' && (price === undefined || !Number.isFinite(price) || price <= 0)) {
      res.status(400).json({ error: 'Limit orders require a valid positive price.' });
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

    const orderReq: PlaceBybitOrderRequest = {
      symbol,
      side,
      orderType,
      qty,
      price: orderType === 'Limit' ? price : undefined,
      triggerPrice: orderType === 'Stop' ? rawTriggerPrice : undefined,
      triggerDirection,
      triggerBy,
      takeProfit,
      stopLoss,
      reduceOnly,
      postOnly,
      ...(timeInForce ? { timeInForce } : {}),
      accountSlot,
    };

    try {
      const client = new BybitPrivateClient(creds);
      const placed = await client.placeOrder(orderReq);
      if (orderFillMonitor && placed.orderId && (orderType === 'Limit' || orderType === 'Stop')) {
        orderFillMonitor.recordPlacedOrder(req.user!.id, accountSlot, {
          orderId: placed.orderId,
          symbol,
          side,
          orderType,
          price: (orderType === 'Stop' ? rawTriggerPrice : price) ?? 0,
          qty,
        });
        const checkTimer = setTimeout(() => {
          void orderFillMonitor.checkAccountNow(req.user!.id, accountSlot).catch(() => {});
        }, 2_000);
        checkTimer.unref?.();
      }
      res.status(201).json(placed);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bybit order submission failed';
      res.status(502).json({ error: message });
    }
  });

  router.post('/order/cancel', async (req: AuthenticatedRequest, res) => {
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

    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : '';
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';

    if (!SYMBOL_RE.test(symbol) || !orderId || orderId.length > 80) {
      res.status(400).json({ error: 'Valid symbol and orderId are required.' });
      return;
    }

    try {
      const client = new BybitPrivateClient(creds);
      const result = await client.cancelOrder(symbol, orderId);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to cancel Bybit order';
      res.status(502).json({ error: message });
    }
  });

  router.post('/order/amend', async (req: AuthenticatedRequest, res) => {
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

    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : '';
    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    const qty = req.body?.qty !== undefined && req.body?.qty !== '' ? Number(req.body.qty) : undefined;
    const price = req.body?.price !== undefined && req.body?.price !== '' ? Number(req.body.price) : undefined;
    const takeProfit =
      req.body?.takeProfit === null
        ? null
        : req.body?.takeProfit !== undefined && req.body?.takeProfit !== ''
          ? Number(req.body.takeProfit)
          : undefined;
    const stopLoss =
      req.body?.stopLoss === null
        ? null
        : req.body?.stopLoss !== undefined && req.body?.stopLoss !== ''
          ? Number(req.body.stopLoss)
          : undefined;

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
      const client = new BybitPrivateClient(creds);
      const result = await client.amendOrder({
        symbol,
        orderId,
        qty,
        price,
        takeProfit,
        stopLoss,
      });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to amend Bybit order';
      res.status(502).json({ error: message });
    }
  });

  router.post('/position/trading-stop', async (req: AuthenticatedRequest, res) => {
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
        const parsed = Number(body.takeProfit);
        if (!Number.isFinite(parsed) || parsed <= 0) {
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
        const parsed = Number(body.stopLoss);
        if (!Number.isFinite(parsed) || parsed <= 0) {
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
        const parsed = Number(body.trailingStop);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          res.status(400).json({ error: 'Trailing Stop distance must be a positive number or null.' });
          return;
        }
        trailingStop = parsed;
      }
    }

    let activePrice: number | null | undefined;
    if (Object.prototype.hasOwnProperty.call(body, 'activePrice')) {
      if (body.activePrice !== null && body.activePrice !== '') {
        const parsed = Number(body.activePrice);
        if (!Number.isFinite(parsed) || parsed <= 0) {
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
        bybitRest &&
        ((typeof snappedTp === 'number' && snappedTp > 0) ||
          (typeof snappedSl === 'number' && snappedSl > 0) ||
          (typeof snappedActivePrice === 'number' && snappedActivePrice > 0))
      ) {
        try {
          const instruments = await bybitRest.getLinearPerpInstruments();
          const inst = instruments.find((item) => item.symbol === symbol);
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
        } catch {
          // Non-fatal: proceed with client-supplied precision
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
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update Bybit position TP/SL';
      res.status(502).json({ error: message });
    }
  });

  return router;
}

