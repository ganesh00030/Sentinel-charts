import 'dotenv/config';
import express from 'express';
import compression from 'compression';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import http from 'node:http';
import type { Socket } from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { AppDatabase } from './server/db/database.ts';
import { BybitRestClient } from './server/bybit/restClient.ts';
import { BybitWsHub } from './server/bybit/wsHub.ts';
import { createAuthRouter } from './server/routes/authRoutes.ts';
import { assertAuthConfig, initAuthSigningSecret } from './server/auth/authService.ts';
import { createMarketRouter } from './server/routes/marketRoutes.ts';
import { createUserRouter } from './server/routes/userRoutes.ts';
import { createTradeRouter } from './server/routes/tradeRoutes.ts';
import { createPropGuardRouter } from './server/routes/propGuardRoutes.ts';
import { createAiRouter } from './server/routes/aiRoutes.ts';
import { createDeskRouter } from './server/routes/deskRoutes.ts';
import { createMcpRouter } from './server/routes/mcpRoutes.ts';
import { DeskStore } from './server/db/deskStore.ts';
import { MultiVenueMarketService } from './server/market/multiVenueData.ts';
import { AlertWorker } from './server/alerts/alertWorker.ts';
import { TelegramService } from './server/alerts/telegramService.ts';
import { PaperTradingWorker } from './server/trading/paperTradingWorker.ts';
import { BybitOrderFillMonitor } from './server/trading/bybitOrderFillMonitor.ts';
import { PropFirmGuardService } from './server/trading/propFirmGuardService.ts';
import { CryptocapUsdtDFeed } from './server/market/cryptocapFeed.ts';
import {
  renderRuntimeFirebaseConfigScript,
  resolveServerFirebasePublicConfig,
} from './server/auth/runtimeFirebaseConfig.ts';
import { loadRenderSecretFilesIntoEnv } from './server/auth/renderSecrets.ts';

loadRenderSecretFilesIntoEnv();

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
  assertAuthConfig();
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        reportOnly: true,
        useDefaults: true,
        directives: {
          'script-src': ["'self'", "'unsafe-inline'", 'https://apis.google.com'],
          'connect-src': [
            "'self'",
            'https://api.bybit.com',
            'wss://stream.bybit.com',
            'https://*.googleapis.com',
            'https://*.firebaseio.com',
            'wss://*.firebaseio.com',
          ],
          'img-src': ["'self'", 'data:', 'https:'],
          'frame-src': ["'self'", 'https://*.firebaseapp.com', 'https://accounts.google.com'],
        },
      },
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      crossOriginEmbedderPolicy: false,
    })
  );

  // Non-blocking gzip compression for API payloads (>1KB), skipping SSE stream so events never buffer
  app.use(
    compression({
      threshold: 1024,
      filter: (req, res) =>
        req.path === '/api/market/stream' ? false : compression.filter(req, res),
    })
  );

  app.use((req, res, next) => {
    if (req.path.startsWith('/__/auth') || req.path.startsWith('/__/firebase')) {
      next();
      return;
    }
    express.json({ limit: '4mb' })(req, res, next);
  });

  // Scoped CORS for mobile Capacitor origins & Render deployment (never wildcard on authenticated routes)
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    const host = req.get('host');
    const sameOriginMatch =
      typeof origin === 'string' &&
      typeof host === 'string' &&
      (origin === `https://${host}` || origin === `http://${host}`);

    if (typeof origin === 'string' && (sameOriginMatch || ALLOWED_ORIGINS.has(origin))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With, X-Handoff-Secret'
      );
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const rateLimitMessage = (msg: string) => ({ error: msg });

  const apiLimiter = rateLimit({
    windowMs: 60_000,
    limit: 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitMessage('Too many requests. Please slow down and try again shortly.'),
  });
  // Strict brute-force protection only on password-based / credential auth routes
  const authCredentialLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitMessage('Too many sign-in attempts. Please wait a few minutes and try again.'),
  });
  // Moderate limit for token/handoff session actions (not password brute-force targets)
  const authActionLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitMessage('Too many authentication requests. Please wait a moment and try again.'),
  });
  // High-frequency limit for read-only session checks and Android Google handoff polling
  const authPollLimiter = rateLimit({
    windowMs: 60_000,
    limit: 180,
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitMessage('Too many session checks. Please wait a moment and try again.'),
  });
  const tradeReadLimiter = rateLimit({
    windowMs: 60_000,
    limit: 180,
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitMessage('Too many trade dashboard refreshes. Please wait a moment.'),
  });
  const tradeMutationLimiter = rateLimit({
    windowMs: 60_000,
    limit: 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitMessage('Too many trade requests. Please slow down and try again.'),
  });
  const aiLimiter = rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: rateLimitMessage('AI rate limit reached. Please wait a minute and try again.'),
  });
  app.use('/api', apiLimiter);
  app.use(
    ['/api/auth/login', '/api/auth/register', '/api/auth/terminal-password'],
    authCredentialLimiter
  );
  app.use(
    [
      '/api/auth/firebase-session',
      '/api/auth/google-handoff/start',
      '/api/auth/google-handoff/complete',
      '/api/auth/logout-all',
    ],
    authActionLimiter
  );
  app.use(
    [
      '/api/auth/google-handoff/pending',
      '/api/auth/google-handoff/poll',
      '/api/auth/session',
      '/api/auth/me',
    ],
    authPollLimiter
  );
  app.use('/api/trade', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      tradeReadLimiter(req, res, next);
      return;
    }
    tradeMutationLimiter(req, res, next);
  });
  app.use('/api/ai', aiLimiter);
  app.use('/api/desk/ai-agent', aiLimiter);

  const db = new AppDatabase(SQLITE_DB_PATH);
  const deskStore = new DeskStore(db.getConnection());
  const multiVenueMarket = new MultiVenueMarketService();
  initAuthSigningSecret(db);
  const cryptocapFeed = new CryptocapUsdtDFeed();
  const bybitRest = new BybitRestClient();
  bybitRest.setCryptocapFeed(cryptocapFeed);
  const wsHub = new BybitWsHub();
  wsHub.setAllowedOrigins(ALLOWED_ORIGINS);
  wsHub.setUserValidator((userId, tokenVersion) => {
    const user = db.findUserById(userId);
    if (!user) return false;
    return tokenVersion === undefined || (user.tokenVersion ?? 0) === tokenVersion;
  });
  wsHub.setCryptocapFeed(cryptocapFeed);
  const telegramService = new TelegramService(db);
  const alertWorker = new AlertWorker(db, bybitRest, wsHub, telegramService);
  const paperTradingWorker = new PaperTradingWorker(db, bybitRest, wsHub, {
    onOrderFilled: async (userId, payload) => {
      await alertWorker.dispatchOrderFillNotification(userId, payload);
    },
  });
  const bybitOrderFillMonitor = new BybitOrderFillMonitor(db, {
    bybitRest,
    onOrderFilled: async (userId, payload) => {
      await alertWorker.dispatchOrderFillNotification(userId, payload);
    },
    onOrderCancelled: async (userId, payload) => {
      const pushCfg = db.getUserPushConfig(userId);
      const targetChatId = (pushCfg.telegramChatId || telegramService.getDefaultChatId()).trim();
      if (!targetChatId) return;
      const autoTopics = pushCfg.telegramChatId.trim()
        ? pushCfg.telegramAutoTopics
        : telegramService.isEnvAutoTopicsEnabled();
      await telegramService.sendAutoLimitOrderAlert(
        targetChatId,
        {
          orderId: payload.orderId,
          status: 'cancelled',
          platform: payload.accountName || payload.accountSlot,
          symbol: payload.symbol,
          timeframe: 'AUTO',
          side: payload.side,
          entryPrice: payload.entryPrice,
          stopLoss: payload.stopLoss,
          takeProfit: payload.takeProfit,
          reason: payload.reason,
        },
        { autoTopics }
      );
    },
  });
  const propFirmGuard = new PropFirmGuardService(db, {
    telegramService,
    bybitRest,
    onAccountSnapshot: (userId, accountSlot, snapshot) =>
      bybitOrderFillMonitor.processExternalSnapshot(userId, accountSlot, snapshot),
  });

  app.get('/healthz', (_req, res) => {
    res.status(200).json({ ok: true, service: 'sentinel-chart-bybit-backend' });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/market', createMarketRouter(bybitRest, wsHub, db));
  app.use(
    '/api/user',
    createUserRouter(db, bybitRest, alertWorker, telegramService, wsHub, paperTradingWorker)
  );
  const getOpenPositionsCount = (userId: string): number => {
    try {
      const paperCount = db.getPaperAccount(userId)?.state.positions.length ?? 0;
      return paperCount;
    } catch {
      return 0;
    }
  };

  app.use('/api/trade', createTradeRouter(db, bybitRest, bybitOrderFillMonitor, propFirmGuard));
  app.use('/api/prop-guard', createPropGuardRouter(db, propFirmGuard));
  app.use('/api/ai', createAiRouter(db));
  app.use(
    '/api/desk',
    createDeskRouter({
      db,
      deskStore,
      multiVenue: multiVenueMarket,
      telegramService,
      wsHub,
      getOpenPositionsCount,
    })
  );
  app.use(
    '/api/mcp',
    createMcpRouter({
      db,
      deskStore,
      multiVenue: multiVenueMarket,
      getOpenPositionsCount,
    })
  );

  // Expose strictly public Firebase Web SDK identifiers at runtime so Render deployments
  // work seamlessly with single-JSON/runtime env vars even without a frontend rebuild.
  app.get('/runtime-firebase-config.js', (_req, res) => {
    const publicConfig = resolveServerFirebasePublicConfig();
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send(renderRuntimeFirebaseConfigScript(publicConfig));
  });

  // Reverse-proxy Firebase Auth handler paths (/__/auth/* and /__/firebase/*) so self-hosted
  // deployments can set VITE_FIREBASE_AUTH_DOMAIN=<your-domain> for same-origin OAuth on Brave/Safari.
  let firebaseAuthOrigin = '';
  const resolveAuthHost = (candidate: unknown): string => {
    if (typeof candidate !== 'string') return '';
    const trimmed = candidate.trim();
    return /^[a-z0-9.-]+$/i.test(trimmed) ? trimmed : '';
  };

  const serverFirebaseConfig = resolveServerFirebasePublicConfig();
  const authHost =
    resolveAuthHost(serverFirebaseConfig.authDomain) ||
    (resolveAuthHost(serverFirebaseConfig.projectId)
      ? `${resolveAuthHost(serverFirebaseConfig.projectId)}.firebaseapp.com`
      : '');

  if (authHost) {
    firebaseAuthOrigin = `https://${authHost}`;
  }

  if (firebaseAuthOrigin) {
    app.use(
      ['/__/auth', '/__/firebase'],
      express.raw({ type: '*/*', limit: '1mb' }),
      async (req, res) => {
        try {
          const targetUrl = `${firebaseAuthOrigin}${req.originalUrl}`;
          const hasRawBody =
            req.method !== 'GET' &&
            req.method !== 'HEAD' &&
            Buffer.isBuffer(req.body) &&
            req.body.length > 0;
          const upstreamRes = await fetch(targetUrl, {
            method: req.method,
            headers: {
              accept: req.headers.accept ?? '*/*',
              'user-agent': req.headers['user-agent'] ?? 'SentinelChartProxy',
              ...(req.headers['content-type']
                ? { 'content-type': String(req.headers['content-type']) }
                : {}),
            },
            body: hasRawBody ? new Uint8Array(req.body) : undefined,
            redirect: 'manual',
          });

          res.status(upstreamRes.status);
          upstreamRes.headers.forEach((value, key) => {
            const lower = key.toLowerCase();
            if (
              lower === 'content-encoding' ||
              lower === 'transfer-encoding' ||
              lower === 'connection' ||
              lower === 'content-length' ||
              lower === 'set-cookie'
            ) {
              return;
            }
            res.setHeader(key, value);
          });
          const setCookies =
            typeof upstreamRes.headers.getSetCookie === 'function'
              ? upstreamRes.headers.getSetCookie()
              : [];
          for (const cookie of setCookies) {
            res.append('Set-Cookie', cookie);
          }
          const buf = Buffer.from(await upstreamRes.arrayBuffer());
          res.send(buf);
        } catch (err) {
          console.warn('[FirebaseAuthProxy] Upstream error:', err);
          res.status(502).send('Firebase Auth proxy failed');
        }
      }
    );
  }

  // Express JSON error guard for /api routes
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  const httpServer = http.createServer(app);

  if (NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const GZIP_MIN_BYTES = 1024;
    const GZIP_MAX_BYTES = 16 * 1024 * 1024;
    const STATIC_CONTENT_TYPES: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.svg': 'image/svg+xml; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.webmanifest': 'application/manifest+json; charset=utf-8',
      '.txt': 'text/plain; charset=utf-8',
    };
    const staticGzipCache = new Map<string, { mtimeMs: number; size: number; gzip: Buffer }>();

    const tryServeCompressedFile = (
      req: express.Request,
      res: express.Response,
      resolvedPath: string,
      cacheControl: string
    ): boolean => {
      const acceptEncoding = req.headers['accept-encoding'];
      if (typeof acceptEncoding !== 'string' || !acceptEncoding.includes('gzip')) {
        return false;
      }
      const ext = path.extname(resolvedPath).toLowerCase();
      const contentType = STATIC_CONTENT_TYPES[ext];
      if (!contentType) return false;
      let stat: fs.Stats;
      try {
        stat = fs.statSync(resolvedPath);
      } catch {
        return false;
      }
      if (!stat.isFile() || stat.size < GZIP_MIN_BYTES || stat.size > GZIP_MAX_BYTES) {
        return false;
      }

      let cached = staticGzipCache.get(resolvedPath);
      if (!cached || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
        try {
          const raw = fs.readFileSync(resolvedPath);
          cached = {
            mtimeMs: stat.mtimeMs,
            size: stat.size,
            gzip: zlib.gzipSync(raw),
          };
          if (staticGzipCache.size >= 128) {
            const oldestKey = staticGzipCache.keys().next().value;
            if (oldestKey !== undefined) staticGzipCache.delete(oldestKey);
          }
          staticGzipCache.set(resolvedPath, cached);
        } catch {
          return false;
        }
      }

      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader('Cache-Control', cacheControl);
      res.setHeader('Content-Length', String(cached.gzip.length));
      if (req.method === 'HEAD') {
        res.status(200).end();
      } else {
        res.status(200).send(cached.gzip);
      }
      return true;
    };

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      let decodedPath = '';
      try {
        decodedPath = decodeURIComponent(req.path);
      } catch {
        next();
        return;
      }
      const relativePath = decodedPath.replace(/^\/+/, '');
      if (!relativePath) {
        next();
        return;
      }
      const resolvedPath = path.resolve(distDir, relativePath);
      if (!resolvedPath.startsWith(distDir + path.sep)) {
        next();
        return;
      }
      if (req.path === '/sw.js') {
        res.setHeader('Service-Worker-Allowed', '/');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.sendFile(resolvedPath);
        return;
      }
      const cacheControl = req.path.startsWith('/assets/')
        ? 'public, max-age=31536000, immutable'
        : req.path.startsWith('/icons/')
          ? 'public, max-age=604800'
          : 'public, max-age=3600';
      if (tryServeCompressedFile(req, res, resolvedPath, cacheControl)) {
        return;
      }
      next();
    });

    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '365d',
        immutable: true,
      })
    );
    app.use(
      '/icons',
      express.static(path.join(distDir, 'icons'), {
        maxAge: '7d',
      })
    );
    app.use(express.static(distDir, { maxAge: '1h' }));
    app.get('*', (req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (tryServeCompressedFile(req, res, indexPath, 'public, max-age=300')) {
        return;
      }
      res.sendFile(indexPath);
    });
  }

  // Global error middleware prevents default HTML error pages and unhandled route crashes
  app.use(
    (
      err: { status?: number; message?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      console.error('[unhandled]', err);
      if (res.headersSent) return;
      const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600
        ? err.status
        : 500;
      res.status(status).json({
        error: NODE_ENV === 'production' ? 'Internal error' : String(err?.message ?? 'Internal error'),
      });
    }
  );

  process.on('unhandledRejection', (reason) => {
    console.error('[unhandledRejection]', reason);
  });

  const sockets = new Set<Socket>();
  httpServer.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  let shuttingDown = false;

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[PerpView] Server listening on http://0.0.0.0:${PORT} (${NODE_ENV})`);
    // Start Bybit WS hub and alert hydration right after port 3000 is open so startup health checks never stall
    setImmediate(() => {
      if (shuttingDown) return;
      wsHub.attach(httpServer);
      alertWorker.start();
      paperTradingWorker.start();
      bybitOrderFillMonitor.start();
      propFirmGuard.start();
    });
  });

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    propFirmGuard.stop();
    bybitOrderFillMonitor.stop();
    paperTradingWorker.stop();
    alertWorker.stop();
    cryptocapFeed.dispose();
    wsHub.close();
    httpServer.close(() => {
      try {
        db.close();
      } catch {
        // ignore double-close
      }
      process.exit(0);
    });
    httpServer.closeIdleConnections?.();
    setTimeout(() => {
      sockets.forEach((s) => s.destroy());
    }, 5_000).unref();
    setTimeout(() => process.exit(1), 10_000).unref();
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
