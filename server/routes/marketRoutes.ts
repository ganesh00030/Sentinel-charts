import { Router, type Response } from 'express';
import { BybitRateLimitError, type BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import { isValidInterval, normalizeSymbol } from '../bybit/parser.ts';
import { CRYPTOCAP_USDTD_INSTRUMENT } from '../../shared/types.ts';
import {
  getLiquidationHeatmapData,
  parseHeatmapModel,
  parseHeatmapRange,
  parseHeatmapScope,
} from '../market/coinglassHeatmap.ts';

function sendMarketError(res: Response, err: unknown, fallbackMessage: string): void {
  const message = err instanceof Error ? err.message : fallbackMessage;
  if (
    err instanceof BybitRateLimitError ||
    message.includes('(10006)') ||
    message.includes('HTTP 429')
  ) {
    res.setHeader('Retry-After', '3');
    res.status(429).json({
      error: 'Bybit API rate limit reached briefly — retrying automatically…',
      code: 10006,
    });
    return;
  }
  res.status(502).json({ error: message });
}

export function createMarketRouter(bybitRest: BybitRestClient, wsHub: BybitWsHub): Router {
  const router = Router();

  router.get('/instruments', async (req, res) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toUpperCase() : '';
      const quote = typeof req.query.quote === 'string' ? req.query.quote.trim().toUpperCase() : '';

      const bybitList = await bybitRest.getLinearPerpInstruments();
      let list = [...bybitList, CRYPTOCAP_USDTD_INSTRUMENT];
      if (quote === 'USDT' || quote === 'USDC') {
        list = list.filter((i) => i.quoteCoin === quote);
      } else if (quote === 'CRYPTOCAP' || quote === '%') {
        list = list.filter((i) => i.exchange === 'CRYPTOCAP');
      }
      if (search) {
        list = list.filter(
          (i) =>
            i.symbol.includes(search) ||
            i.baseCoin.includes(search) ||
            Boolean(i.fullName && i.fullName.toUpperCase().includes(search))
        );
      }

      res.json({
        exchange: 'Bybit V5 Linear Perpetual',
        count: list.length,
        instruments: list,
      });
    } catch (err) {
      sendMarketError(res, err, 'Failed to load Bybit instruments');
    }
  });

  router.get('/tickers', async (req, res) => {
    try {
      const rawSymbols = typeof req.query.symbols === 'string' ? req.query.symbols : '';
      const symbols = rawSymbols
        ? rawSymbols
            .split(',')
            .map((s) => normalizeSymbol(s))
            .filter((s): s is string => s !== null)
            .slice(0, 100)
        : undefined;

      const tickers = await bybitRest.getTickers(symbols);
      res.json({ count: tickers.length, tickers });
    } catch (err) {
      sendMarketError(res, err, 'Failed to load Bybit tickers');
    }
  });

  router.get('/klines', async (req, res) => {
    const symbol = normalizeSymbol(req.query.symbol);
    const interval = typeof req.query.interval === 'string' ? req.query.interval : '15';
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 200;
    const start = req.query.start !== undefined ? Number(req.query.start) : undefined;
    const end = req.query.end !== undefined ? Number(req.query.end) : undefined;

    if (!symbol) {
      res.status(400).json({ error: 'Valid Bybit linear perpetual symbol is required (e.g. BTCUSDT).' });
      return;
    }
    if (!isValidInterval(interval)) {
      res.status(400).json({ error: 'Unsupported Bybit V5 interval.' });
      return;
    }

    try {
      const supported = await bybitRest.isSupportedMarketSymbol(symbol);
      if (!supported) {
        res.status(404).json({ error: `${symbol} is not a supported Bybit Perpetual or CRYPTOCAP:USDT.D market.` });
        return;
      }

      const data = await bybitRest.getKlines({ symbol, interval, limit, start, end });
      res.json(data);
    } catch (err) {
      sendMarketError(res, err, 'Failed to fetch Bybit klines');
    }
  });

  router.get('/orderbook', async (req, res) => {
    const symbol = normalizeSymbol(req.query.symbol);
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 50;

    if (!symbol) {
      res.status(400).json({ error: 'Valid Bybit linear perpetual symbol is required.' });
      return;
    }

    try {
      const snapshot = await bybitRest.getOrderbook(symbol, limit);
      res.json(snapshot);
    } catch (err) {
      sendMarketError(res, err, 'Failed to fetch Bybit orderbook');
    }
  });

  router.get('/recent-trades', async (req, res) => {
    const symbol = normalizeSymbol(req.query.symbol);
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : 1000;

    if (!symbol) {
      res.status(400).json({ error: 'Valid Bybit linear perpetual symbol is required.' });
      return;
    }

    try {
      const trades = await bybitRest.getRecentTrades(symbol, limit);
      res.json({ symbol, count: trades.length, trades });
    } catch (err) {
      sendMarketError(res, err, 'Failed to fetch recent Bybit trades');
    }
  });

  router.get('/coinglass/liquidation-heatmap', async (req, res) => {
    const symbol = normalizeSymbol(req.query.symbol) ?? 'BTCUSDT';
    const model = parseHeatmapModel(req.query.model);
    const scope = parseHeatmapScope(req.query.scope);
    const range = parseHeatmapRange(req.query.range);
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    try {
      const isPerp = await bybitRest.isKnownLinearPerp(symbol);
      const resolvedSymbol = isPerp ? symbol : 'BTCUSDT';
      const data = await getLiquidationHeatmapData(bybitRest, {
        symbol: resolvedSymbol,
        model,
        scope,
        range,
        forceRefresh,
      });
      res.json(data);
    } catch (err) {
      sendMarketError(res, err, 'Failed to fetch liquidation heatmap');
    }
  });

  router.get('/stream', (req, res) => {
    const rawClientId = typeof req.query.clientId === 'string' ? req.query.clientId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(rawClientId)) {
      res.status(400).json({ error: 'Valid clientId query parameter is required.' });
      return;
    }

    const rawTopics = typeof req.query.topics === 'string' ? req.query.topics : '';
    const initialTopics = rawTopics
      ? rawTopics
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 64)
      : [];

    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const authToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : undefined;

    const detach = wsHub.attachSseClient(res, {
      clientId: rawClientId,
      initialTopics,
      authToken,
    });

    req.on('close', detach);
    res.on('close', detach);
    res.on('error', detach);
  });

  router.post('/stream/control', (req, res) => {
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId.trim() : '';
    const op = req.body?.op;
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(clientId) || typeof op !== 'string') {
      res.status(400).json({ error: 'Valid clientId and op are required.' });
      return;
    }

    let ok = false;
    if (op === 'ping') {
      ok = wsHub.handleSseControl(clientId, { op: 'ping' });
    } else if (op === 'auth' && typeof req.body?.token === 'string') {
      ok = wsHub.handleSseControl(clientId, { op: 'auth', token: req.body.token });
    } else if ((op === 'subscribe' || op === 'unsubscribe') && Array.isArray(req.body?.topics)) {
      const topics = req.body.topics
        .filter((t: unknown): t is string => typeof t === 'string')
        .slice(0, 64);
      ok = wsHub.handleSseControl(clientId, { op, topics });
    } else {
      res.status(400).json({ error: 'Unsupported stream control operation.' });
      return;
    }

    if (!ok) {
      res.status(404).json({ error: 'SSE stream session not active.' });
      return;
    }
    res.json({ ok: true });
  });

  router.get('/stream-status', (_req, res) => {
    res.json(wsHub.getStatus());
  });

  // Server-Sent Events fallback stream for environments where WebSocket /ws upgrades are blocked or redirected
  router.get('/stream', (req, res) => {
    const rawClientId = typeof req.query.clientId === 'string' ? req.query.clientId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(rawClientId)) {
      res.status(400).json({ error: 'Valid clientId query parameter is required.' });
      return;
    }

    const rawTopics = typeof req.query.topics === 'string' ? req.query.topics : '';
    const initialTopics = rawTopics
      ? rawTopics
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .slice(0, 64)
      : [];

    const authHeader = req.headers.authorization;
    const authToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : undefined;

    const detach = wsHub.attachSseClient(res, {
      clientId: rawClientId,
      initialTopics,
      authToken,
    });

    req.on('close', detach);
    res.on('close', detach);
    res.on('error', detach);
  });

  router.post('/stream/control', (req, res) => {
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId.trim() : '';
    const op = req.body?.op;
    if (!/^[a-zA-Z0-9_-]{8,64}$/.test(clientId)) {
      res.status(400).json({ error: 'Valid clientId is required.' });
      return;
    }

    let ok = false;
    if (op === 'ping') {
      ok = wsHub.handleSseControl(clientId, { op: 'ping' });
    } else if (op === 'auth' && typeof req.body?.token === 'string') {
      ok = wsHub.handleSseControl(clientId, { op: 'auth', token: req.body.token });
    } else if ((op === 'subscribe' || op === 'unsubscribe') && Array.isArray(req.body?.topics)) {
      const topics = req.body.topics
        .filter((t: unknown): t is string => typeof t === 'string')
        .slice(0, 64);
      ok = wsHub.handleSseControl(clientId, { op, topics });
    } else {
      res.status(400).json({ error: 'Invalid stream control op.' });
      return;
    }

    if (!ok) {
      res.status(404).json({ error: 'Stream session not active.' });
      return;
    }
    res.json({ ok: true });
  });

  return router;
}
