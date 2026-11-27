import { Router } from 'express';
import type { AppDatabase } from '../db/database.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { AlertWorker } from '../alerts/alertWorker.ts';
import { createAuthMiddleware, type AuthenticatedRequest } from '../auth/authService.ts';
import { isValidInterval, normalizeSymbol } from '../bybit/parser.ts';
import type { AlertConditionType } from '../../shared/types.ts';

const ALLOWED_ALERT_CONDITIONS = new Set<AlertConditionType>([
  'price_above',
  'price_below',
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

export function createUserRouter(
  db: AppDatabase,
  bybitRest: BybitRestClient,
  alertWorker?: AlertWorker
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.use(requireAuth);

  router.get('/watchlist', (req: AuthenticatedRequest, res) => {
    const result = db.getWatchlist(req.user!.id);
    res.json(result);
  });

  router.put('/watchlist', async (req: AuthenticatedRequest, res) => {
    const rawSymbols = req.body?.symbols;
    if (!Array.isArray(rawSymbols) || rawSymbols.length === 0 || rawSymbols.length > 50) {
      res.status(400).json({ error: 'Watchlist must contain between 1 and 50 Bybit perpetual symbols.' });
      return;
    }

    try {
      const validInstruments = await bybitRest.getLinearPerpInstruments();
      const validSet = new Set(validInstruments.map((i) => i.symbol));

      const cleaned: string[] = [];
      for (const item of rawSymbols) {
        const norm = normalizeSymbol(item);
        if (norm && validSet.has(norm)) {
          cleaned.push(norm);
        }
      }

      if (cleaned.length === 0) {
        res.status(400).json({ error: 'No valid Bybit Linear Perpetual symbols provided.' });
        return;
      }

      const saved = db.saveWatchlist(req.user!.id, cleaned);
      res.json(saved);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to validate watchlist symbols';
      res.status(502).json({ error: message });
    }
  });

  router.get('/layouts', (req: AuthenticatedRequest, res) => {
    res.json({ layouts: db.listLayouts(req.user!.id) });
  });

  router.post('/layouts', (req: AuthenticatedRequest, res) => {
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

    try {
      const saved = db.upsertLayout(req.user!.id, {
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        name,
        layoutType,
        configJson,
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
    const thresholdValue = Number(req.body?.thresholdValue ?? 0);
    const rawChannels = Array.isArray(req.body?.channels) ? req.body.channels : ['in_app'];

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
    if (!Number.isFinite(thresholdValue) || thresholdValue < 0) {
      res.status(400).json({ error: 'Threshold value must be a valid non-negative number.' });
      return;
    }

    const channels: string[] = Array.from(
      new Set(
        (rawChannels as unknown[]).filter(
          (c): c is string => typeof c === 'string' && ALLOWED_CHANNELS.has(c)
        )
      )
    );
    if (channels.length === 0) channels.push('in_app');

    const alert = db.createAlert(req.user!.id, {
      symbol,
      timeframe,
      conditionType,
      thresholdValue,
      channels,
    });
    alertWorker?.refresh();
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

  // --- Notification Delivery Settings (Telegram Chat ID & Android FCM Token) ---
  router.get('/notifications', (req: AuthenticatedRequest, res) => {
    const cfg = db.getUserPushConfig(req.user!.id);
    res.json({
      telegramChatId: cfg.telegramChatId,
      fcmToken: cfg.fcmToken,
      telegramServerConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
      fcmServerConfigured: Boolean(process.env.FCM_SERVER_KEY?.trim()),
    });
  });

  router.put('/notifications', (req: AuthenticatedRequest, res) => {
    const telegramChatId =
      typeof req.body?.telegramChatId === 'string' ? req.body.telegramChatId.trim().slice(0, 64) : '';
    const fcmToken =
      typeof req.body?.fcmToken === 'string' ? req.body.fcmToken.trim().slice(0, 512) : '';
    const platform = req.body?.platform === 'android' ? 'android' : 'web';

    const saved = db.upsertPushConfig(req.user!.id, {
      platform,
      fcmToken,
      telegramChatId,
    });

    res.json({
      telegramChatId: saved.telegramChatId,
      fcmToken: saved.fcmToken,
      telegramServerConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN?.trim()),
      fcmServerConfigured: Boolean(process.env.FCM_SERVER_KEY?.trim()),
    });
  });

  router.post('/notifications/verify-telegram', async (req: AuthenticatedRequest, res) => {
    const incomingChatId =
      typeof req.body?.telegramChatId === 'string' ? req.body.telegramChatId.trim().slice(0, 64) : '';
    const existing = db.getUserPushConfig(req.user!.id);
    const chatId = incomingChatId || existing.telegramChatId;

    if (!chatId) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Enter a valid Telegram Chat ID first.',
      });
      return;
    }

    // Validate Telegram chat ID format (numeric ID like -100123456 or @channel_name)
    if (!/^(-?\d{4,20}|@[A-Za-z0-9_]{5,32})$/.test(chatId)) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Invalid Telegram Chat ID format. Use a numeric chat ID (e.g. 123456789) or @channel.',
      });
      return;
    }

    // Persist validated Chat ID for the authenticated user
    db.upsertPushConfig(req.user!.id, {
      platform: 'web',
      fcmToken: existing.fcmToken,
      telegramChatId: chatId,
    });

    const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
    if (!botToken) {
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

    try {
      const tgRes = await fetch(
        `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: `✅ SENTINEL CHARTS · Telegram Bot Connected\nAccount: ${req.user!.displayName}\nFeed: Bybit V5 Linear Perpetuals (24/7 SMC Alert Engine)`,
          }),
        }
      );

      const tgData = (await tgRes.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
      };

      if (!tgRes.ok || tgData.ok === false) {
        res.status(502).json({
          ok: false,
          verified: false,
          serverConfigured: true,
          telegramChatId: chatId,
          error: tgData.description ?? `Telegram API rejected ping (HTTP ${tgRes.status}). Make sure you started a chat with your bot first.`,
        });
        return;
      }

      res.json({
        ok: true,
        verified: true,
        serverConfigured: true,
        telegramChatId: chatId,
        message: `Verified! Ping delivered to Telegram chat ${chatId}.`,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        verified: false,
        serverConfigured: true,
        telegramChatId: chatId,
        error: err instanceof Error ? err.message : 'Failed to reach Telegram Bot API.',
      });
    }
  });

  router.get('/workspace', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const symbol = normalizeSymbol(req.query.symbol) ?? undefined;
    res.json({
      watchlist: db.getWatchlist(userId),
      layouts: db.listLayouts(userId),
      drawings: db.listDrawings(userId, symbol),
      scripts: db.listIndicatorScripts(userId),
      notes: db.listNotes(userId, symbol),
      alerts: db.listAlerts(userId),
      alertLogs: db.listAlertLogs(userId, 50),
    });
  });

  return router;
}
