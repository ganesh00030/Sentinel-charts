import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppDatabase } from './server/db/database.ts';
import { BybitRestClient } from './server/bybit/restClient.ts';
import { BybitWsHub } from './server/bybit/wsHub.ts';
import { createAuthRouter } from './server/routes/authRoutes.ts';
import { createMarketRouter } from './server/routes/marketRoutes.ts';
import { createUserRouter } from './server/routes/userRoutes.ts';
import { createTradeRouter } from './server/routes/tradeRoutes.ts';
import { createAiRouter } from './server/routes/aiRoutes.ts';
import { AlertWorker } from './server/alerts/alertWorker.ts';
import { TelegramService } from './server/alerts/telegramService.ts';
import { GistSyncService } from './server/db/gistSync.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT ?? 3000);
const NODE_ENV = process.env.NODE_ENV ?? 'development';
const SQLITE_DB_PATH = process.env.SQLITE_DB_PATH ?? path.join(__dirname, 'data', 'perpview.sqlite');

const ALLOWED_ORIGINS = new Set(
  (process.env.CORS_ORIGINS ?? 'https://localhost,capacitor://localhost')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
);

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));

  // Scoped CORS for mobile Capacitor origins & Render deployment (never wildcard on authenticated routes)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    const host = req.headers['x-forwarded-host'] ?? req.headers.host;
    const sameOriginMatch =
      typeof origin === 'string' &&
      typeof host === 'string' &&
      (origin === `https://${host}` || origin === `http://${host}`);

    if (typeof origin === 'string' && (sameOriginMatch || ALLOWED_ORIGINS.has(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const db = new AppDatabase(SQLITE_DB_PATH);
  const gistSync = new GistSyncService(db);
  if (gistSync.isConfigured()) {
    await gistSync.hydrateFromGist();
    db.onMutate(() => gistSync.schedulePush());
  }

  const bybitRest = new BybitRestClient();
  const wsHub = new BybitWsHub();
  const telegramService = new TelegramService(db);
  const alertWorker = new AlertWorker(db, bybitRest, wsHub, telegramService);

  app.get('/api/health', (_req, res) => {
    const wsStatus = wsHub.getStatus();
    const gistStatus = gistSync.getStatus();
    const alertDiag = alertWorker.getDiagnostics();
    res.json({
      ok: true,
      service: 'sentinel-chart-bybit-backend',
      brand: 'SENTINEL CHART',
      phase: 4,
      androidReady: true,
      exchange: 'Bybit V5 Linear Perpetual',
      bybitStreamConnected: wsStatus.upstreamConnected,
      subscribedTopics: wsStatus.subscribedTopics.length,
      activeAlertRules: alertWorker.getActiveCount(),
      ...alertDiag,
      gistSyncConfigured: gistStatus.configured,
      gistHydrated: gistStatus.hydrated,
      gistCanPush: gistStatus.canPush,
      gistLastSyncedAt: gistStatus.lastSyncedAt,
      gistLastError: gistStatus.lastError,
      hasRegisteredAccounts: db.hasAnyUsers(),
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', createAuthRouter(db, gistSync));
  app.use('/api/market', createMarketRouter(bybitRest, wsHub));
  app.use('/api/user', createUserRouter(db, bybitRest, alertWorker, telegramService, gistSync, wsHub));
  app.use('/api/trade', createTradeRouter(db));
  app.use('/api/ai', createAiRouter());

  // Express JSON error guard for /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  const httpServer = http.createServer(app);
  wsHub.attach(httpServer);
  alertWorker.start();

  if (NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[PerpView] Server listening on http://0.0.0.0:${PORT} (${NODE_ENV})`);
  });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    alertWorker.stop();
    wsHub.close();
    try {
      await Promise.race([
        gistSync.flushNow(),
        new Promise((resolve) => setTimeout(resolve, 4000)),
      ]);
    } catch {
      // ignore flush errors during shutdown
    }
    db.close();
    httpServer.close(() => process.exit(0));
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

startServer().catch((err) => {
  console.error('[PerpView] Fatal startup error:', err);
  process.exit(1);
});
