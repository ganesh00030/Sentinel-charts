import { Router } from 'express';
import { createAuthMiddleware, type AuthenticatedRequest } from '../auth/authService.ts';
import type { AppDatabase } from '../db/database.ts';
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
import type { BybitTradeStatus, PlaceBybitOrderRequest } from '../../shared/types.ts';

const SYMBOL_RE = /^[A-Z0-9]{2,20}$/;

function resolveCredentials(
  db: AppDatabase,
  userId: string
): { creds: BybitPrivateCredentials; status: BybitTradeStatus } {
  const stored = db.getTradeCredentials(userId);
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
        },
      };
    } catch {
      // Fall through if key cannot be decrypted
    }
  }

  const envKey = process.env.BYBIT_API_KEY ? sanitizeApiCredential(process.env.BYBIT_API_KEY) : '';
  const envSecret = process.env.BYBIT_API_SECRET
    ? sanitizeApiCredential(process.env.BYBIT_API_SECRET)
    : '';
  const envEnvironment = resolveBybitEnvironment(
    process.env.BYBIT_ENVIRONMENT,
    process.env.BYBIT_TESTNET === 'true'
  );
  const envTestnet = envEnvironment === 'testnet';
  if (envKey && envSecret) {
    return {
      creds: { apiKey: envKey, apiSecret: envSecret, testnet: envTestnet, environment: envEnvironment },
      status: {
        connected: true,
        source: 'server_env',
        testnet: envTestnet,
        environment: envEnvironment,
        apiKeyMask: maskApiKey(envKey),
        updatedAt: null,
      },
    };
  }

  return {
    creds: { apiKey: '', apiSecret: '', testnet: false, environment: 'mainnet' },
    status: {
      connected: false,
      source: 'none',
      testnet: false,
      environment: 'mainnet',
      apiKeyMask: null,
      updatedAt: null,
    },
  };
}

export function createTradeRouter(db: AppDatabase): Router {
  const router = Router();
  router.use(createAuthMiddleware(db));

  router.get('/status', (req: AuthenticatedRequest, res) => {
    const { status } = resolveCredentials(db, req.user!.id);
    res.json(status);
  });

  router.put('/credentials', async (req: AuthenticatedRequest, res) => {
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
      });

      const status: BybitTradeStatus = {
        connected: true,
        source: 'user',
        testnet: saved.testnet,
        environment: saved.environment,
        apiKeyMask: saved.apiKeyMask,
        updatedAt: saved.updatedAt,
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
    db.deleteTradeCredentials(req.user!.id);
    const { status } = resolveCredentials(db, req.user!.id);
    res.json(status);
  });

  router.get('/dashboard', async (req: AuthenticatedRequest, res) => {
    const { creds, status } = resolveCredentials(db, req.user!.id);
    if (!status.connected) {
      res.status(400).json({
        error: 'Connect your Bybit API Key & API Secret first.',
        code: 'BYBIT_NOT_CONNECTED',
      });
      return;
    }

    const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim().toUpperCase() : '';
    const symbol = rawSymbol && SYMBOL_RE.test(rawSymbol) ? rawSymbol : undefined;

    try {
      const client = new BybitPrivateClient(creds);
      const dashboard = await client.getDashboard(symbol);
      res.json(dashboard);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch Bybit trade dashboard';
      res.status(502).json({ error: message });
    }
  });

  router.post('/order', async (req: AuthenticatedRequest, res) => {
    const { creds, status } = resolveCredentials(db, req.user!.id);
    if (!status.connected) {
      res.status(400).json({
        error: 'Connect your Bybit API Key & API Secret first.',
        code: 'BYBIT_NOT_CONNECTED',
      });
      return;
    }

    const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol.trim().toUpperCase() : '';
    const side = req.body?.side === 'Sell' ? 'Sell' : req.body?.side === 'Buy' ? 'Buy' : null;
    const orderType =
      req.body?.orderType === 'Limit' ? 'Limit' : req.body?.orderType === 'Market' ? 'Market' : null;
    const qty = Number(req.body?.qty);
    const price = req.body?.price !== undefined && req.body?.price !== '' ? Number(req.body.price) : undefined;
    const takeProfit =
      req.body?.takeProfit !== undefined && req.body?.takeProfit !== ''
        ? Number(req.body.takeProfit)
        : undefined;
    const stopLoss =
      req.body?.stopLoss !== undefined && req.body?.stopLoss !== ''
        ? Number(req.body.stopLoss)
        : undefined;
    const reduceOnly = Boolean(req.body?.reduceOnly);

    if (!SYMBOL_RE.test(symbol)) {
      res.status(400).json({ error: 'Valid linear perpetual symbol is required (e.g. BTCUSDT).' });
      return;
    }
    if (!side || !orderType) {
      res.status(400).json({ error: 'side (Buy/Sell) and orderType (Market/Limit) are required.' });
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
      price,
      takeProfit,
      stopLoss,
      reduceOnly,
    };

    try {
      const client = new BybitPrivateClient(creds);
      const placed = await client.placeOrder(orderReq);
      res.status(201).json(placed);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bybit order submission failed';
      res.status(502).json({ error: message });
    }
  });

  router.post('/order/cancel', async (req: AuthenticatedRequest, res) => {
    const { creds, status } = resolveCredentials(db, req.user!.id);
    if (!status.connected) {
      res.status(400).json({
        error: 'Connect your Bybit API Key & API Secret first.',
        code: 'BYBIT_NOT_CONNECTED',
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
    const { creds, status } = resolveCredentials(db, req.user!.id);
    if (!status.connected) {
      res.status(400).json({
        error: 'Connect your Bybit API Key & API Secret first.',
        code: 'BYBIT_NOT_CONNECTED',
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
    const { creds, status } = resolveCredentials(db, req.user!.id);
    if (!status.connected) {
      res.status(400).json({
        error: 'Connect your Bybit API Key & API Secret first.',
        code: 'BYBIT_NOT_CONNECTED',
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
    if (!hasTp && !hasSl) {
      res.status(400).json({ error: 'Provide takeProfit and/or stopLoss.' });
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

    const rawPosIdx = body.positionIdx;
    const positionIdx =
      typeof rawPosIdx === 'number' && Number.isInteger(rawPosIdx) && rawPosIdx >= 0 && rawPosIdx <= 2
        ? rawPosIdx
        : undefined;

    try {
      const client = new BybitPrivateClient(creds);
      const result = await client.setTradingStop({ symbol, takeProfit, stopLoss, positionIdx });
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to update Bybit position TP/SL';
      res.status(502).json({ error: message });
    }
  });

  return router;
}
