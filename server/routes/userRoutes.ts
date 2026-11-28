import { Router } from 'express';
import type { AppDatabase } from '../db/database.ts';
import type { BybitRestClient } from '../bybit/restClient.ts';
import type { AlertWorker } from '../alerts/alertWorker.ts';
import {
  TelegramService,
  escapeTelegramHtml,
  formatDisplayTime,
  isSupergroupChatId,
  isValidTelegramChatId,
} from '../alerts/telegramService.ts';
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
  alertWorker?: AlertWorker,
  telegramService?: TelegramService
): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  const tg = telegramService ?? alertWorker?.telegram ?? new TelegramService(db);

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

  // --- Notification Delivery Settings (Telegram Chat ID, Forum Topics & Android FCM Token) ---
  router.get('/notifications', (req: AuthenticatedRequest, res) => {
    const cfg = db.getUserPushConfig(req.user!.id);
    const effectiveChatId = cfg.telegramChatId || tg.getDefaultChatId();
    res.json({
      telegramChatId: cfg.telegramChatId,
      telegramAutoTopics: cfg.telegramAutoTopics,
      telegramTopics: effectiveChatId ? tg.getMergedTopics(effectiveChatId) : {},
      fcmToken: cfg.fcmToken,
      telegramServerConfigured: tg.isServerConfigured(),
      fcmServerConfigured: Boolean(process.env.FCM_SERVER_KEY?.trim()),
    });
  });

  router.put('/notifications', (req: AuthenticatedRequest, res) => {
    const telegramChatId =
      typeof req.body?.telegramChatId === 'string' ? req.body.telegramChatId.trim().slice(0, 64) : '';
    const telegramAutoTopics =
      typeof req.body?.telegramAutoTopics === 'boolean' ? req.body.telegramAutoTopics : true;
    const fcmToken =
      typeof req.body?.fcmToken === 'string' ? req.body.fcmToken.trim().slice(0, 512) : '';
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

    if (saved.telegramChatId && saved.telegramAutoTopics && isSupergroupChatId(saved.telegramChatId)) {
      const userRules = db.listAlerts(req.user!.id).filter((a) => a.active);
      const specs = tg.collectTopicSpecsFromRules(userRules);
      if (specs.length > 0) {
        void tg.ensureTopics(saved.telegramChatId, specs, { allowAuto: true });
      }
    }

    const effectiveChatId = saved.telegramChatId || tg.getDefaultChatId();
    res.json({
      telegramChatId: saved.telegramChatId,
      telegramAutoTopics: saved.telegramAutoTopics,
      telegramTopics: effectiveChatId ? tg.getMergedTopics(effectiveChatId) : {},
      fcmToken: saved.fcmToken,
      telegramServerConfigured: tg.isServerConfigured(),
      fcmServerConfigured: Boolean(process.env.FCM_SERVER_KEY?.trim()),
    });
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

    let topics = tg.getMergedTopics(chatId);
    let topicWarning = '';
    if (telegramAutoTopics && isSupergroupChatId(chatId) && diag.isForum) {
      const userRules = db.listAlerts(req.user!.id).filter((a) => a.active);
      const specs = tg.collectTopicSpecsFromRules(userRules);
      if (!specs.some((s) => s.key === 'price')) {
        specs.push(...tg.buildSetupTopicSpecs([], true).filter((s) => s.key === 'price'));
      }
      const ensured = await tg.ensureTopics(chatId, specs, { allowAuto: true, forceRetry: true });
      topics = ensured.topics;
      if (ensured.error) {
        topicWarning = ensured.hint ? ` (${ensured.hint})` : ` (${ensured.error})`;
      }
    }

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
      }.${topicWarning}`,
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
