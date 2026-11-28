import { Router, type Response } from 'express';
import { BybitRateLimitError, type BybitRestClient } from '../bybit/restClient.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import { isValidInterval, normalizeSymbol } from '../bybit/parser.ts';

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

      let list = await bybitRest.getLinearPerpInstruments();
      if (quote === 'USDT' || quote === 'USDC') {
        list = list.filter((i) => i.quoteCoin === quote);
      }
      if (search) {
        list = list.filter(
          (i) => i.symbol.includes(search) || i.baseCoin.includes(search)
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
      const isPerp = await bybitRest.isKnownLinearPerp(symbol);
      if (!isPerp) {
        res.status(404).json({ error: `${symbol} is not an active Bybit Linear Perpetual contract.` });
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

  router.get('/stream-status', (_req, res) => {
    res.json(wsHub.getStatus());
  });

  return router;
}
