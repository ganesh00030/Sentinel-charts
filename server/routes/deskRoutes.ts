import { Router } from 'express';
import { createAuthMiddleware, type AuthenticatedRequest } from '../auth/authService.ts';
import type { AppDatabase } from '../db/database.ts';
import type { DeskStore } from '../db/deskStore.ts';
import type { MultiVenueMarketService } from '../market/multiVenueData.ts';
import type { TelegramService } from '../alerts/telegramService.ts';
import type { BybitWsHub } from '../bybit/wsHub.ts';
import { BybitPrivateClient } from '../bybit/privateClient.ts';
import { resolveBybitTradeCredentials } from './tradeRoutes.ts';
import {
  computeWeeklyTearSheet,
  detectAntiLooseningViolations,
  evaluateStopVsLiquidationGate,
  formatTearSheetHtml,
  testCandidateFilter,
} from '../trading/deskRiskEngine.ts';
import { runGoogleAiDeskAgent } from '../mcp/sentinelMcpServer.ts';
import type { BybitAccountSlot } from '../../shared/types.ts';
import type {
  DeskCounterfactualOutcome,
  DeskEmergencyActionResult,
  DeskEmergencyMode,
  DeskFilterField,
  DeskFilterOperator,
  DeskRulesConfig,
  DeskTradeGrade,
} from '../../shared/deskTypes.ts';
import { createDefaultPaperAccount } from '../../src/lib/paperTrading.ts';

function toFinite(val: unknown, fallback: number, min: number, max: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function createDeskRouter(deps: {
  db: AppDatabase;
  deskStore: DeskStore;
  multiVenue: MultiVenueMarketService;
  telegramService: TelegramService;
  wsHub: BybitWsHub;
  getOpenPositionsCount: (userId: string) => number;
}): Router {
  const router = Router();
  router.use(createAuthMiddleware(deps.db));
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  router.use((req: AuthenticatedRequest, res, next) => {
    if (req.claims?.scope !== 'full') {
      res.status(403).json({ error: 'Full session scope required for Sentinel Desk routes.' });
      return;
    }
    next();
  });

  // ── Full Desk Status Snapshot ─────────────────────────────────────────────
  router.get('/status', (req: AuthenticatedRequest, res) => {
    try {
      const userId = req.user!.id;
      res.json(deps.deskStore.getStatusSnapshot(userId, deps.getOpenPositionsCount(userId)));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load desk status' });
    }
  });

  // ── Update Desk Rules (with Anti-Loosening Guard & Weekly Budget) ─────────
  router.put('/rules', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const prev = deps.deskStore.getRules(userId);
    const overrideReason =
      typeof body.overrideReason === 'string' && body.overrideReason.trim()
        ? body.overrideReason.trim().slice(0, 240)
        : null;

    const next: DeskRulesConfig = {
      ...prev,
      riskPerTradePct: toFinite(body.riskPerTradePct, prev.riskPerTradePct, 0.05, 10),
      maxLeverage: Math.round(toFinite(body.maxLeverage, prev.maxLeverage, 1, 100)),
      liqSafetyBufferPct: toFinite(body.liqSafetyBufferPct, prev.liqSafetyBufferPct, 0, 10),
      dailyLossLimitPct: toFinite(body.dailyLossLimitPct, prev.dailyLossLimitPct, 0.25, 25),
      maxOpenPositions: Math.round(toFinite(body.maxOpenPositions, prev.maxOpenPositions, 1, 20)),
      maxPerSymbol: Math.round(toFinite(body.maxPerSymbol, prev.maxPerSymbol, 1, 5)),
      losingStreakTrigger: Math.round(toFinite(body.losingStreakTrigger, prev.losingStreakTrigger, 1, 15)),
      losingStreakThrottleFactor: toFinite(
        body.losingStreakThrottleFactor,
        prev.losingStreakThrottleFactor,
        0.1,
        1
      ),
      losingStreakThrottleTrades: Math.round(
        toFinite(body.losingStreakThrottleTrades, prev.losingStreakThrottleTrades, 1, 50)
      ),
      macroBlackoutEnabled:
        typeof body.macroBlackoutEnabled === 'boolean'
          ? body.macroBlackoutEnabled
          : prev.macroBlackoutEnabled,
      macroWindowBeforeMin: Math.round(
        toFinite(body.macroWindowBeforeMin, prev.macroWindowBeforeMin, 0, 120)
      ),
      macroWindowAfterMin: Math.round(
        toFinite(body.macroWindowAfterMin, prev.macroWindowAfterMin, 0, 120)
      ),
      macroEvents: Array.isArray(body.macroEvents)
        ? body.macroEvents.slice(0, 30).map((e, idx) => {
            const ev = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>;
            const cat = String(ev.category ?? 'OTHER');
            return {
              id: typeof ev.id === 'string' && ev.id.trim() ? ev.id.trim().slice(0, 48) : `ev-${idx}`,
              label: typeof ev.label === 'string' ? ev.label.trim().slice(0, 80) : 'Macro Release',
              category:
                cat === 'CPI' || cat === 'NFP' || cat === 'FOMC' ? cat : ('OTHER' as const),
              timestampUtcIso:
                typeof ev.timestampUtcIso === 'string' && Number.isFinite(Date.parse(ev.timestampUtcIso))
                  ? new Date(ev.timestampUtcIso).toISOString()
                  : new Date().toISOString(),
              windowBeforeMin: Math.round(toFinite(ev.windowBeforeMin, 15, 0, 120)),
              windowAfterMin: Math.round(toFinite(ev.windowAfterMin, 15, 0, 120)),
              enabled: typeof ev.enabled === 'boolean' ? ev.enabled : true,
            };
          })
        : prev.macroEvents,
      antiLooseningEnabled:
        typeof body.antiLooseningEnabled === 'boolean'
          ? body.antiLooseningEnabled
          : prev.antiLooseningEnabled,
      blockSlWidening:
        typeof body.blockSlWidening === 'boolean' ? body.blockSlWidening : prev.blockSlWidening,
      blockAddToLoser:
        typeof body.blockAddToLoser === 'boolean' ? body.blockAddToLoser : prev.blockAddToLoser,
      maxRuleChangesPerWeek: Math.round(
        toFinite(body.maxRuleChangesPerWeek, prev.maxRuleChangesPerWeek, 1, 20)
      ),
      shadowModeEnabled:
        typeof body.shadowModeEnabled === 'boolean' ? body.shadowModeEnabled : prev.shadowModeEnabled,
      shadowDaysRequired: Math.round(
        toFinite(body.shadowDaysRequired, prev.shadowDaysRequired, 1, 30)
      ),
      flushOiDropThresholdPct: toFinite(
        body.flushOiDropThresholdPct,
        prev.flushOiDropThresholdPct,
        1,
        40
      ),
      flushPriceMoveThresholdPct: toFinite(
        body.flushPriceMoveThresholdPct,
        prev.flushPriceMoveThresholdPct,
        1,
        40
      ),
      flushFreezeMinutes: Math.round(
        toFinite(body.flushFreezeMinutes, prev.flushFreezeMinutes, 5, 240)
      ),
    };

    const since7dIso = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const changesThisWeek = deps.deskStore.countRuleChangesSince(userId, since7dIso);
    const violations = detectAntiLooseningViolations(prev, next, changesThisWeek);

    if (prev.antiLooseningEnabled && violations.length > 0 && !overrideReason) {
      res.status(409).json({
        error: 'Anti-loosening rule lock blocked this change. Provide an explicit override reason to proceed.',
        violations,
      });
      return;
    }

    const summary =
      typeof body.summary === 'string' && body.summary.trim()
        ? body.summary.trim()
        : violations.length > 0
          ? `Override: ${violations.join('; ')}`
          : 'Desk rules updated';

    const saved = deps.deskStore.saveRules(userId, next, {
      summary,
      before: prev,
      isLoosening: violations.length > 0,
      overrideReason,
    });
    res.json({ rules: saved, violations });
  });

  // ── 3-State Emergency Commands: active / stop / flat / kill ───────────────
  router.post('/emergency', async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const rawMode = String(req.body?.mode ?? '').toLowerCase();
    if (rawMode !== 'active' && rawMode !== 'stop' && rawMode !== 'flat' && rawMode !== 'kill') {
      res.status(400).json({ error: 'mode must be one of: active, stop, flat, kill.' });
      return;
    }
    const mode = rawMode as DeskEmergencyMode;
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 160)
        : `Manual ${mode.toUpperCase()} command`;

    const prevRules = deps.deskStore.getRules(userId);
    const nowIso = new Date().toISOString();
    let paperOrdersCancelled = 0;
    let paperPositionsClosed = 0;
    let autoTradeDisarmed = false;
    const bybitResults: DeskEmergencyActionResult['bybitResults'] = [];

    if (mode === 'flat' || mode === 'kill') {
      // 1. Cancel all Paper orders & flatten Paper positions immediately
      try {
        const loaded = deps.db.getPaperAccount(userId);
        const paper = loaded?.state ?? createDefaultPaperAccount();
        paperOrdersCancelled = paper.orders.length;
        paperPositionsClosed = paper.positions.length;
        if (paperOrdersCancelled > 0 || paperPositionsClosed > 0) {
          const nextMs = Date.now();
          const saved = deps.db.savePaperAccount(
            userId,
            {
              ...paper,
              orders: [],
              positions: [],
              updatedAt: nextMs,
            },
            nextMs
          );
          deps.wsHub.sendToUser(userId, {
            type: 'paper_account_updated',
            state: saved.state,
            updatedAt: saved.updatedAt,
          });
        }
      } catch (err) {
        console.warn('[DeskEmergency] Paper flatten warning:', err);
      }

      // 2. Cancel open orders & market-close positions on connected Bybit accounts
      for (const slot of ['bybit_1', 'bybit_2'] as BybitAccountSlot[]) {
        const resolved = resolveBybitTradeCredentials(deps.db, userId, slot);
        if (!resolved?.creds) continue;
        const client = new BybitPrivateClient(resolved.creds);
        let cancelled = 0;
        let closed = 0;
        try {
          const openOrders = await client.getOpenOrders();
          for (const o of openOrders) {
            try {
              await client.cancelOrder(o.symbol, o.orderId);
              cancelled += 1;
            } catch {
              // continue closing remaining orders
            }
          }
          const positions = await client.getPositions();
          for (const pos of positions) {
            const qtyNum = Number(pos.size);
            if (!Number.isFinite(qtyNum) || qtyNum <= 0) continue;
            try {
              await client.placeOrder({
                symbol: pos.symbol,
                side: pos.side === 'Buy' ? 'Sell' : 'Buy',
                orderType: 'Market',
                qty: qtyNum,
                reduceOnly: true,
              });
              closed += 1;
            } catch {
              // continue closing remaining positions
            }
          }
          bybitResults.push({ accountId: slot, ok: true, ordersCancelled: cancelled, positionsClosed: closed });
        } catch (err) {
          bybitResults.push({
            accountId: slot,
            ok: false,
            ordersCancelled: cancelled,
            positionsClosed: closed,
            error: err instanceof Error ? err.message : 'Bybit flatten failed',
          });
        }
      }
    }

    if (mode === 'kill') {
      try {
        const autoSnap = deps.db.getAutoTradeStateSnapshot(userId);
        if (autoSnap?.configJson) {
          const parsedCfg = JSON.parse(autoSnap.configJson) as Record<string, unknown>;
          const disarmed = {
            ...parsedCfg,
            enabled: false,
            armedAccounts: { paper: false, bybit_1: false, bybit_2: false },
          };
          deps.db.saveAutoTradeStateSnapshot(
            userId,
            JSON.stringify(disarmed),
            autoSnap.logsJson,
            Date.now()
          );
          autoTradeDisarmed = true;
        }
      } catch (err) {
        console.warn('[DeskEmergency] Auto-trade disarm warning:', err);
      }
    }

    deps.deskStore.saveRules(
      userId,
      {
        ...prevRules,
        emergencyMode: mode,
        emergencyUpdatedAt: nowIso,
        emergencyReason: mode === 'active' ? null : reason,
      },
      {
        summary: `Emergency state → ${mode.toUpperCase()} (${reason})`,
        before: prevRules,
        isLoosening: false,
      }
    );

    const summary =
      mode === 'active'
        ? 'Desk resumed (ACTIVE). New entries allowed within risk rules.'
        : mode === 'stop'
          ? 'STOP active: new entries paused. Existing positions keep their stops.'
          : mode === 'flat'
            ? `FLAT executed: cancelled ${paperOrdersCancelled} paper orders, closed ${paperPositionsClosed} paper positions; ${bybitResults.length} Bybit slot(s) processed.`
            : `KILL executed: flattened paper (${paperOrdersCancelled} ord / ${paperPositionsClosed} pos), processed ${bybitResults.length} Bybit slot(s), auto-trade disarmed=${autoTradeDisarmed}.`;

    // Best-effort Telegram notice
    try {
      const pushCfg = deps.db.getUserPushConfig(userId);
      const chatId = (pushCfg.telegramChatId || deps.telegramService.getDefaultChatId()).trim();
      if (chatId && mode !== 'active') {
        void deps.telegramService.sendDeskBriefAlert(
          chatId,
          { title: `🚨 DESK ${mode.toUpperCase()}`, bodyText: summary },
          {
            autoTopics: pushCfg.telegramChatId.trim()
              ? pushCfg.telegramAutoTopics
              : deps.telegramService.isEnvAutoTopicsEnabled(),
          }
        );
      }
    } catch {
      // non-fatal
    }

    const result: DeskEmergencyActionResult = {
      mode,
      executedAt: nowIso,
      autoTradeDisarmed,
      paperOrdersCancelled,
      paperPositionsClosed,
      bybitResults,
      summary,
    };
    res.json(result);
  });

  // ── Losing Streak Reset ───────────────────────────────────────────────────
  router.post('/streak/reset', (req: AuthenticatedRequest, res) => {
    deps.deskStore.resetLosingStreak(req.user!.id);
    res.json({ ok: true });
  });

  // ── Stop-vs-Liquidation Gate Calculator ───────────────────────────────────
  router.post('/liq-gate', (req: AuthenticatedRequest, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rules = deps.deskStore.getRules(req.user!.id);
    const result = evaluateStopVsLiquidationGate({
      side: body.side === 'Sell' ? 'Sell' : 'Buy',
      entryPrice: Number(body.entryPrice),
      stopLoss: Number(body.stopLoss),
      leverage: Number(body.leverage),
      accountBalanceUsd:
        body.accountBalanceUsd !== undefined ? Number(body.accountBalanceUsd) : undefined,
      riskPct: body.riskPct !== undefined ? Number(body.riskPct) : rules.riskPerTradePct,
      safetyBufferPct:
        body.safetyBufferPct !== undefined ? Number(body.safetyBufferPct) : rules.liqSafetyBufferPct,
    });
    res.json(result);
  });

  // ── Trade Journal & Grading (A–D) ─────────────────────────────────────────
  router.get('/journal', (req: AuthenticatedRequest, res) => {
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 200));
    res.json({ entries: deps.deskStore.listJournal(req.user!.id, limit) });
  });

  router.post('/journal', (req: AuthenticatedRequest, res) => {
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const symbol = String(b.symbol ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9]{2,20}$/.test(symbol)) {
      res.status(400).json({ error: 'Valid symbol is required.' });
      return;
    }
    const platformRaw = String(b.platform ?? 'paper');
    const platform =
      platformRaw === 'bybit_1' || platformRaw === 'bybit_2' || platformRaw === 'shadow'
        ? platformRaw
        : 'paper';
    const gradeRaw = b.grade ? String(b.grade).toUpperCase() : null;
    const grade: DeskTradeGrade | null =
      gradeRaw === 'A' || gradeRaw === 'B' || gradeRaw === 'C' || gradeRaw === 'D' ? gradeRaw : null;
    const nowIso = new Date().toISOString();

    const entry = deps.deskStore.addJournalEntry(req.user!.id, {
      tradeRefId: typeof b.tradeRefId === 'string' ? b.tradeRefId.slice(0, 80) : null,
      platform,
      symbol,
      side: b.side === 'Sell' ? 'Sell' : 'Buy',
      timeframe: typeof b.timeframe === 'string' ? b.timeframe.slice(0, 12) : '15m',
      entryPrice: Number(b.entryPrice) || 0,
      exitPrice: Number(b.exitPrice) || 0,
      stopLoss: b.stopLoss !== undefined && b.stopLoss !== null ? Number(b.stopLoss) : null,
      qty: Number(b.qty) || 0,
      leverage: Math.max(1, Number(b.leverage) || 1),
      pnlUsd: Number(b.pnlUsd) || 0,
      rMultiple: Number(b.rMultiple) || 0,
      feesUsd: Number(b.feesUsd) || 0,
      fundingUsd: Number(b.fundingUsd) || 0,
      minutesHeld: Math.max(0, Number(b.minutesHeld) || 0),
      closingRule: typeof b.closingRule === 'string' ? b.closingRule.slice(0, 80) : 'manual',
      grade,
      notes: typeof b.notes === 'string' ? b.notes.slice(0, 1000) : '',
      isShadow: Boolean(b.isShadow || platform === 'shadow'),
      context: b.context && typeof b.context === 'object' ? (b.context as Record<string, never>) : {},
      openedAt: typeof b.openedAt === 'string' ? b.openedAt : nowIso,
      closedAt: typeof b.closedAt === 'string' ? b.closedAt : nowIso,
    });
    res.status(201).json({ entry });
  });

  router.patch('/journal/:id/grade', (req: AuthenticatedRequest, res) => {
    const rawGrade = req.body?.grade;
    const grade: DeskTradeGrade | null =
      rawGrade === 'A' || rawGrade === 'B' || rawGrade === 'C' || rawGrade === 'D'
        ? rawGrade
        : rawGrade === null
          ? null
          : null;
    const notes = typeof req.body?.notes === 'string' ? req.body.notes : undefined;
    const updated = deps.deskStore.updateJournalGrade(req.user!.id, req.params.id, grade, notes);
    if (!updated) {
      res.status(404).json({ error: 'Journal entry not found.' });
      return;
    }
    res.json({ entry: updated });
  });

  // ── Blocked-Signal Counterfactual Tracker ─────────────────────────────────
  router.get('/blocked', (req: AuthenticatedRequest, res) => {
    const limit = Math.max(1, Math.min(300, Number(req.query.limit) || 150));
    res.json({ signals: deps.deskStore.listBlockedSignals(req.user!.id, limit) });
  });

  router.post('/blocked', (req: AuthenticatedRequest, res) => {
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const symbol = String(b.symbol ?? '').trim().toUpperCase();
    if (!/^[A-Z0-9]{2,20}$/.test(symbol)) {
      res.status(400).json({ error: 'Valid symbol is required.' });
      return;
    }
    const signal = deps.deskStore.addBlockedSignal(req.user!.id, {
      symbol,
      side: b.side === 'Sell' ? 'Sell' : 'Buy',
      timeframe: typeof b.timeframe === 'string' ? b.timeframe.slice(0, 12) : '15m',
      reasonCode: typeof b.reasonCode === 'string' ? b.reasonCode.slice(0, 64) : 'RISK_GUARD',
      reasonDetail: typeof b.reasonDetail === 'string' ? b.reasonDetail.slice(0, 300) : '',
      entryPrice: b.entryPrice !== undefined && b.entryPrice !== null ? Number(b.entryPrice) : null,
      stopLoss: b.stopLoss !== undefined && b.stopLoss !== null ? Number(b.stopLoss) : null,
      takeProfit: b.takeProfit !== undefined && b.takeProfit !== null ? Number(b.takeProfit) : null,
      counterfactualOutcome: 'pending',
      counterfactualR: null,
    });
    res.status(201).json({ signal });
  });

  router.patch('/blocked/:id/resolve', (req: AuthenticatedRequest, res) => {
    const rawOutcome = String(req.body?.outcome ?? 'pending');
    const outcome: DeskCounterfactualOutcome =
      rawOutcome === 'would_win' || rawOutcome === 'would_lose' || rawOutcome === 'scratch'
        ? rawOutcome
        : 'pending';
    const rRaw = req.body?.counterfactualR;
    const counterfactualR =
      rRaw === null || rRaw === undefined || rRaw === ''
        ? null
        : Number.isFinite(Number(rRaw))
          ? Number(rRaw)
          : null;
    const updated = deps.deskStore.resolveBlockedSignal(
      req.user!.id,
      req.params.id,
      outcome,
      counterfactualR
    );
    if (!updated) {
      res.status(404).json({ error: 'Blocked signal not found.' });
      return;
    }
    res.json({ signal: updated });
  });

  // ── Shadow / Dual-Run Strategy Mode ───────────────────────────────────────
  router.put('/shadow', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const enabled = Boolean(req.body?.enabled);
    const candidateLabel =
      typeof req.body?.candidateLabel === 'string' && req.body.candidateLabel.trim()
        ? req.body.candidateLabel.trim()
        : 'Candidate Strategy';
    const candidateConfigJson =
      typeof req.body?.candidateConfigJson === 'string'
        ? req.body.candidateConfigJson
        : JSON.stringify(req.body?.candidateConfig ?? {});
    deps.deskStore.saveShadowConfig(userId, {
      enabled,
      candidateLabel,
      candidateConfigJson,
      resetTimer: Boolean(req.body?.resetTimer),
    });
    const rules = deps.deskStore.getRules(userId);
    deps.deskStore.saveRules(userId, { ...rules, shadowModeEnabled: enabled });
    res.json({ shadow: deps.deskStore.getShadowComparison(userId, rules.shadowDaysRequired) });
  });

  router.post('/shadow/promote', (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const rules = deps.deskStore.getRules(userId);
    const shadow = deps.deskStore.getShadowComparison(userId, rules.shadowDaysRequired);
    deps.deskStore.saveRules(
      userId,
      { ...rules, shadowModeEnabled: false },
      {
        summary: `Promoted shadow strategy "${shadow.candidateLabel}" (${shadow.shadowStats.trades} trades, ${shadow.shadowStats.totalR >= 0 ? '+' : ''}${shadow.shadowStats.totalR}R)`,
        before: rules,
        isLoosening: false,
      }
    );
    deps.deskStore.saveShadowConfig(userId, {
      enabled: false,
      candidateLabel: shadow.candidateLabel,
      candidateConfigJson: shadow.candidateConfigJson,
    });
    res.json({
      ok: true,
      promotedLabel: shadow.candidateLabel,
      shadow: deps.deskStore.getShadowComparison(userId, rules.shadowDaysRequired),
    });
  });

  // ── Proposed Rule Filter Tester ───────────────────────────────────────────
  router.post('/filter-test', (req: AuthenticatedRequest, res) => {
    const field = String(req.body?.field ?? 'fundingRate') as DeskFilterField;
    const operator = String(req.body?.operator ?? '>') as DeskFilterOperator;
    const rawVal = req.body?.value;
    let value: string | number | boolean = '';
    if (typeof rawVal === 'number' || typeof rawVal === 'boolean') {
      value = rawVal;
    } else {
      const s = String(rawVal ?? '').trim();
      if (s.toLowerCase() === 'true') value = true;
      else if (s.toLowerCase() === 'false') value = false;
      else if (s !== '' && Number.isFinite(Number(s))) value = Number(s);
      else value = s;
    }
    const result = testCandidateFilter(deps.deskStore.listJournal(req.user!.id, 500), {
      field,
      operator,
      value,
    });
    res.json(result);
  });

  // ── Send Morning Brief to Telegram "Desk Brief" Topic ─────────────────────
  router.post('/brief/telegram', async (req: AuthenticatedRequest, res) => {
    const userId = req.user!.id;
    const snap = deps.deskStore.getStatusSnapshot(userId, deps.getOpenPositionsCount(userId));
    const pushCfg = deps.db.getUserPushConfig(userId);
    const targetChatId = (pushCfg.telegramChatId || deps.telegramService.getDefaultChatId()).trim();
    if (!targetChatId) {
      res.status(400).json({ error: 'Telegram chat ID is not configured.' });
      return;
    }
    const result = await deps.telegramService.sendDeskBriefAlert(
      targetChatId,
      { title: '📋 SENTINEL MORNING BRIEF', bodyText: snap.morningBrief.text },
      {
        autoTopics: pushCfg.telegramChatId.trim()
          ? pushCfg.telegramAutoTopics
          : deps.telegramService.isEnvAutoTopicsEnabled(),
      }
    );
    if (!result.ok) {
      res.status(502).json({ error: result.error ?? 'Failed to deliver Telegram brief.' });
      return;
    }
    res.json({ ok: true, topicId: result.topicId ?? null, sentAt: new Date().toISOString() });
  });

  // ── Weekly Tear Sheet Export (HTML / JSON / CSV) ──────────────────────────
  router.get('/tear-sheet/export', (req: AuthenticatedRequest, res) => {
    const format = String(req.query.format ?? 'html').toLowerCase();
    const days = Math.max(1, Math.min(365, Number(req.query.days) || 30));
    const sheet = computeWeeklyTearSheet(
      deps.deskStore.listJournal(req.user!.id, 500),
      deps.deskStore.listBlockedSignals(req.user!.id, 500),
      days
    );

    if (format === 'json') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="sentinel-tear-sheet.json"');
      res.send(JSON.stringify(sheet, null, 2));
      return;
    }
    if (format === 'csv') {
      const header = 'date_utc,trades,pnl_usd,total_r';
      const rows = sheet.dailyReturns.map((d) => `${d.dateUtc},${d.trades},${d.pnlUsd},${d.totalR}`);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="sentinel-tear-sheet.csv"');
      res.send([header, ...rows].join('\n'));
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="sentinel-tear-sheet.html"');
    res.send(formatTearSheetHtml(sheet));
  });

  // ── Multi-Venue Perps Data (Bybit / OKX / Binance) & Flush Regime ─────────
  router.get('/multi-venue/:symbol', async (req: AuthenticatedRequest, res) => {
    const rules = deps.deskStore.getRules(req.user!.id);
    const data = await deps.multiVenue.getSymbolSnapshot(req.params.symbol, {
      oiDropThresholdPct: rules.flushOiDropThresholdPct,
      priceMoveThresholdPct: rules.flushPriceMoveThresholdPct,
      freezeMinutes: rules.flushFreezeMinutes,
      force: req.query.force === '1',
    });
    res.json(data);
  });

  // ── Market Mood (Fear & Greed Index) ──────────────────────────────────────
  router.get('/mood', async (req: AuthenticatedRequest, res) => {
    const data = await deps.multiVenue.getMarketMood(req.query.force === '1');
    res.json(data);
  });

  // ── Read-Only MCP Token Management ────────────────────────────────────────
  router.get('/mcp/tokens', (req: AuthenticatedRequest, res) => {
    res.json({ tokens: deps.deskStore.listMcpTokens(req.user!.id) });
  });

  router.post('/mcp/tokens', (req: AuthenticatedRequest, res) => {
    const label =
      typeof req.body?.label === 'string' && req.body.label.trim()
        ? req.body.label.trim()
        : 'Google AI MCP Client';
    const created = deps.deskStore.createMcpToken(req.user!.id, label);
    res.status(201).json(created);
  });

  router.delete('/mcp/tokens/:id', (req: AuthenticatedRequest, res) => {
    const ok = deps.deskStore.revokeMcpToken(req.user!.id, req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Token not found or already revoked.' });
      return;
    }
    res.json({ ok: true });
  });

  // ── Google AI Powered Desk Operator (Uses MCP Tools via Interactions API) ─
  router.post('/ai-agent', async (req: AuthenticatedRequest, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt || prompt.length > 2000) {
      res.status(400).json({ error: 'Prompt must be between 1 and 2000 characters.' });
      return;
    }
    const useGoogleSearch = Boolean(req.body?.useGoogleSearch);
    try {
      const response = await runGoogleAiDeskAgent({
        prompt,
        useGoogleSearch,
        ctx: {
          userId: req.user!.id,
          deskStore: deps.deskStore,
          multiVenue: deps.multiVenue,
          getOpenPositionsCount: deps.getOpenPositionsCount,
        },
      });
      res.json(response);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google AI Desk Agent failed.';
      const status = msg.includes('GEMINI_API_KEY') ? 503 : msg.includes('429') ? 429 : 502;
      res.status(status).json({ error: msg });
    }
  });

  return router;
}
