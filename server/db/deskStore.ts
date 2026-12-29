import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  DeskBlockedSignalRecord,
  DeskCounterfactualOutcome,
  DeskMcpTokenMeta,
  DeskRuleChangeLogEntry,
  DeskRulesConfig,
  DeskShadowComparison,
  DeskTradeContextSnapshot,
  DeskTradeGrade,
  DeskTradeJournalEntry,
} from '../../shared/deskTypes.ts';
import {
  buildMorningBrief,
  computeShadowStats,
  computeWeeklyTearSheet,
  createDefaultDeskRulesConfig,
  evaluateLosingStreakThrottle,
  evaluateMacroBlackout,
} from '../trading/deskRiskEngine.ts';

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw, 'utf8').digest('hex');
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class DeskStore {
  private readonly db: Database.Database;

  constructor(db: Database.Database) {
    this.db = db;
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS desk_rules (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        config_json TEXT NOT NULL,
        streak_reset_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS desk_rule_change_log (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        summary TEXT NOT NULL,
        before_json TEXT NOT NULL,
        after_json TEXT NOT NULL,
        is_loosening INTEGER NOT NULL DEFAULT 0,
        override_reason TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_desk_rule_changes_user_time
        ON desk_rule_change_log(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS desk_trade_journal (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        trade_ref_id TEXT,
        platform TEXT NOT NULL,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        entry_price REAL NOT NULL,
        exit_price REAL NOT NULL,
        stop_loss REAL,
        qty REAL NOT NULL,
        leverage REAL NOT NULL,
        pnl_usd REAL NOT NULL,
        r_multiple REAL NOT NULL,
        fees_usd REAL NOT NULL DEFAULT 0,
        funding_usd REAL NOT NULL DEFAULT 0,
        minutes_held REAL NOT NULL DEFAULT 0,
        closing_rule TEXT NOT NULL DEFAULT 'manual',
        grade TEXT,
        notes TEXT NOT NULL DEFAULT '',
        is_shadow INTEGER NOT NULL DEFAULT 0,
        context_json TEXT NOT NULL DEFAULT '{}',
        opened_at TEXT NOT NULL,
        closed_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_desk_journal_user_closed
        ON desk_trade_journal(user_id, closed_at DESC);

      CREATE TABLE IF NOT EXISTS desk_blocked_signals (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        reason_code TEXT NOT NULL,
        reason_detail TEXT NOT NULL,
        entry_price REAL,
        stop_loss REAL,
        take_profit REAL,
        counterfactual_outcome TEXT NOT NULL DEFAULT 'pending',
        counterfactual_r REAL,
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_desk_blocked_user_created
        ON desk_blocked_signals(user_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS desk_shadow_config (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        enabled INTEGER NOT NULL DEFAULT 0,
        candidate_label TEXT NOT NULL DEFAULT 'Candidate Strategy',
        candidate_config_json TEXT NOT NULL DEFAULT '{}',
        started_at TEXT,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS desk_mcp_tokens (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'read_only',
        prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_desk_mcp_tokens_user
        ON desk_mcp_tokens(user_id, created_at DESC);
    `);
  }

  public getRules(userId: string): DeskRulesConfig {
    const row = this.db
      .prepare('SELECT config_json FROM desk_rules WHERE user_id = ?')
      .get(userId) as { config_json?: string } | undefined;
    const def = createDefaultDeskRulesConfig();
    if (!row?.config_json) return def;
    const parsed = safeJsonParse<Partial<DeskRulesConfig>>(row.config_json, {});
    return {
      ...def,
      ...parsed,
      macroEvents: Array.isArray(parsed.macroEvents) ? parsed.macroEvents : def.macroEvents,
    };
  }

  public getStreakResetAt(userId: string): string | null {
    const row = this.db
      .prepare('SELECT streak_reset_at FROM desk_rules WHERE user_id = ?')
      .get(userId) as { streak_reset_at?: string | null } | undefined;
    return row?.streak_reset_at ?? null;
  }

  public resetLosingStreak(userId: string): void {
    const nowIso = new Date().toISOString();
    const existing = this.getRules(userId);
    this.db
      .prepare(
        `INSERT INTO desk_rules (user_id, config_json, streak_reset_at, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           streak_reset_at = excluded.streak_reset_at,
           updated_at = excluded.updated_at`
      )
      .run(userId, JSON.stringify(existing), nowIso, nowIso);
  }

  public saveRules(
    userId: string,
    next: DeskRulesConfig,
    audit?: { summary: string; before: DeskRulesConfig; isLoosening: boolean; overrideReason?: string | null }
  ): DeskRulesConfig {
    const nowIso = new Date().toISOString();
    const saved: DeskRulesConfig = { ...next, updatedAt: nowIso };
    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO desk_rules (user_id, config_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             config_json = excluded.config_json,
             updated_at = excluded.updated_at`
        )
        .run(userId, JSON.stringify(saved), nowIso);

      if (audit) {
        this.db
          .prepare(
            `INSERT INTO desk_rule_change_log (id, user_id, summary, before_json, after_json, is_loosening, override_reason, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            crypto.randomUUID(),
            userId,
            audit.summary.slice(0, 300),
            JSON.stringify(audit.before),
            JSON.stringify(saved),
            audit.isLoosening ? 1 : 0,
            audit.overrideReason ? audit.overrideReason.slice(0, 300) : null,
            nowIso
          );
      }
    });
    tx();
    return saved;
  }

  public countRuleChangesSince(userId: string, sinceIso: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM desk_rule_change_log WHERE user_id = ? AND created_at >= ?')
      .get(userId, sinceIso) as { count?: number } | undefined;
    return Number(row?.count ?? 0);
  }

  public listRuleChanges(userId: string, limit = 25): DeskRuleChangeLogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, summary, before_json, after_json, is_loosening, override_reason, created_at
         FROM desk_rule_change_log
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(userId, Math.max(1, Math.min(100, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      summary: String(r.summary),
      beforeJson: String(r.before_json),
      afterJson: String(r.after_json),
      isLoosening: Number(r.is_loosening) === 1,
      overrideReason: r.override_reason ? String(r.override_reason) : null,
      createdAt: String(r.created_at),
    }));
  }

  public listJournal(userId: string, limit = 200): DeskTradeJournalEntry[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM desk_trade_journal
         WHERE user_id = ?
         ORDER BY closed_at DESC
         LIMIT ?`
      )
      .all(userId, Math.max(1, Math.min(1000, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapJournalRow(r));
  }

  private mapJournalRow(r: Record<string, unknown>): DeskTradeJournalEntry {
    const gradeRaw = r.grade ? String(r.grade) : null;
    const grade: DeskTradeGrade | null =
      gradeRaw === 'A' || gradeRaw === 'B' || gradeRaw === 'C' || gradeRaw === 'D' ? gradeRaw : null;
    const platformRaw = String(r.platform ?? 'paper');
    const platform =
      platformRaw === 'bybit_1' || platformRaw === 'bybit_2' || platformRaw === 'shadow'
        ? platformRaw
        : 'paper';
    return {
      id: String(r.id),
      tradeRefId: r.trade_ref_id ? String(r.trade_ref_id) : null,
      platform,
      symbol: String(r.symbol),
      side: String(r.side) === 'Sell' ? 'Sell' : 'Buy',
      timeframe: String(r.timeframe ?? '15m'),
      entryPrice: Number(r.entry_price ?? 0),
      exitPrice: Number(r.exit_price ?? 0),
      stopLoss: r.stop_loss === null || r.stop_loss === undefined ? null : Number(r.stop_loss),
      qty: Number(r.qty ?? 0),
      leverage: Number(r.leverage ?? 1),
      pnlUsd: Number(r.pnl_usd ?? 0),
      rMultiple: Number(r.r_multiple ?? 0),
      feesUsd: Number(r.fees_usd ?? 0),
      fundingUsd: Number(r.funding_usd ?? 0),
      minutesHeld: Number(r.minutes_held ?? 0),
      closingRule: String(r.closing_rule ?? 'manual'),
      grade,
      notes: String(r.notes ?? ''),
      isShadow: Number(r.is_shadow) === 1,
      context: safeJsonParse<DeskTradeContextSnapshot>(
        r.context_json ? String(r.context_json) : '{}',
        {}
      ),
      openedAt: String(r.opened_at),
      closedAt: String(r.closed_at),
    };
  }

  public addJournalEntry(
    userId: string,
    input: Omit<DeskTradeJournalEntry, 'id'>
  ): DeskTradeJournalEntry {
    const id = crypto.randomUUID();
    this.db
      .prepare(
        `INSERT INTO desk_trade_journal (
          id, user_id, trade_ref_id, platform, symbol, side, timeframe,
          entry_price, exit_price, stop_loss, qty, leverage, pnl_usd, r_multiple,
          fees_usd, funding_usd, minutes_held, closing_rule, grade, notes,
          is_shadow, context_json, opened_at, closed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        userId,
        input.tradeRefId ?? null,
        input.platform,
        input.symbol.toUpperCase(),
        input.side,
        input.timeframe,
        input.entryPrice,
        input.exitPrice,
        input.stopLoss ?? null,
        input.qty,
        input.leverage,
        input.pnlUsd,
        input.rMultiple,
        input.feesUsd ?? 0,
        input.fundingUsd ?? 0,
        input.minutesHeld ?? 0,
        input.closingRule.slice(0, 80),
        input.grade ?? null,
        (input.notes ?? '').slice(0, 1000),
        input.isShadow ? 1 : 0,
        JSON.stringify(input.context ?? {}),
        input.openedAt,
        input.closedAt
      );
    return { id, ...input, symbol: input.symbol.toUpperCase() };
  }

  public updateJournalGrade(
    userId: string,
    entryId: string,
    grade: DeskTradeGrade | null,
    notes?: string
  ): DeskTradeJournalEntry | null {
    const existing = this.db
      .prepare('SELECT * FROM desk_trade_journal WHERE id = ? AND user_id = ?')
      .get(entryId, userId) as Record<string, unknown> | undefined;
    if (!existing) return null;
    const nextNotes = notes !== undefined ? notes.slice(0, 1000) : String(existing.notes ?? '');
    this.db
      .prepare('UPDATE desk_trade_journal SET grade = ?, notes = ? WHERE id = ? AND user_id = ?')
      .run(grade, nextNotes, entryId, userId);
    const updated = this.db
      .prepare('SELECT * FROM desk_trade_journal WHERE id = ? AND user_id = ?')
      .get(entryId, userId) as Record<string, unknown>;
    return this.mapJournalRow(updated);
  }

  public listBlockedSignals(userId: string, limit = 150): DeskBlockedSignalRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM desk_blocked_signals
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(userId, Math.max(1, Math.min(500, limit))) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapBlockedRow(r));
  }

  private mapBlockedRow(r: Record<string, unknown>): DeskBlockedSignalRecord {
    const outcomeRaw = String(r.counterfactual_outcome ?? 'pending');
    const counterfactualOutcome: DeskCounterfactualOutcome =
      outcomeRaw === 'would_win' || outcomeRaw === 'would_lose' || outcomeRaw === 'scratch'
        ? outcomeRaw
        : 'pending';
    return {
      id: String(r.id),
      symbol: String(r.symbol),
      side: String(r.side) === 'Sell' ? 'Sell' : 'Buy',
      timeframe: String(r.timeframe ?? '15m'),
      reasonCode: String(r.reason_code),
      reasonDetail: String(r.reason_detail ?? ''),
      entryPrice: r.entry_price === null || r.entry_price === undefined ? null : Number(r.entry_price),
      stopLoss: r.stop_loss === null || r.stop_loss === undefined ? null : Number(r.stop_loss),
      takeProfit: r.take_profit === null || r.take_profit === undefined ? null : Number(r.take_profit),
      counterfactualOutcome,
      counterfactualR:
        r.counterfactual_r === null || r.counterfactual_r === undefined
          ? null
          : Number(r.counterfactual_r),
      createdAt: String(r.created_at),
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
    };
  }

  public addBlockedSignal(
    userId: string,
    input: Omit<DeskBlockedSignalRecord, 'id' | 'createdAt' | 'resolvedAt'>
  ): DeskBlockedSignalRecord {
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO desk_blocked_signals (
          id, user_id, symbol, side, timeframe, reason_code, reason_detail,
          entry_price, stop_loss, take_profit, counterfactual_outcome, counterfactual_r,
          created_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        userId,
        input.symbol.toUpperCase(),
        input.side,
        input.timeframe,
        input.reasonCode.slice(0, 64),
        input.reasonDetail.slice(0, 300),
        input.entryPrice ?? null,
        input.stopLoss ?? null,
        input.takeProfit ?? null,
        input.counterfactualOutcome ?? 'pending',
        input.counterfactualR ?? null,
        nowIso,
        input.counterfactualOutcome && input.counterfactualOutcome !== 'pending' ? nowIso : null
      );
    return {
      id,
      ...input,
      symbol: input.symbol.toUpperCase(),
      createdAt: nowIso,
      resolvedAt: input.counterfactualOutcome && input.counterfactualOutcome !== 'pending' ? nowIso : null,
    };
  }

  public resolveBlockedSignal(
    userId: string,
    signalId: string,
    outcome: DeskCounterfactualOutcome,
    counterfactualR: number | null
  ): DeskBlockedSignalRecord | null {
    const existing = this.db
      .prepare('SELECT id FROM desk_blocked_signals WHERE id = ? AND user_id = ?')
      .get(signalId, userId);
    if (!existing) return null;
    const resolvedAt = outcome === 'pending' ? null : new Date().toISOString();
    this.db
      .prepare(
        `UPDATE desk_blocked_signals
         SET counterfactual_outcome = ?, counterfactual_r = ?, resolved_at = ?
         WHERE id = ? AND user_id = ?`
      )
      .run(outcome, counterfactualR, resolvedAt, signalId, userId);
    const updated = this.db
      .prepare('SELECT * FROM desk_blocked_signals WHERE id = ? AND user_id = ?')
      .get(signalId, userId) as Record<string, unknown>;
    return this.mapBlockedRow(updated);
  }

  public getShadowComparison(userId: string, daysRequired: number): DeskShadowComparison {
    const cfgRow = this.db
      .prepare('SELECT * FROM desk_shadow_config WHERE user_id = ?')
      .get(userId) as Record<string, unknown> | undefined;
    const enabled = Number(cfgRow?.enabled ?? 0) === 1;
    const startedAt = cfgRow?.started_at ? String(cfgRow.started_at) : null;
    const candidateLabel = cfgRow?.candidate_label
      ? String(cfgRow.candidate_label)
      : 'Candidate Strategy';
    const candidateConfigJson = cfgRow?.candidate_config_json
      ? String(cfgRow.candidate_config_json)
      : '{}';

    const journal = this.listJournal(userId, 500);
    const sinceMs = startedAt ? Date.parse(startedAt) : 0;
    const liveTrades = journal.filter((t) => !t.isShadow && Date.parse(t.closedAt) >= sinceMs);
    const shadowTrades = journal.filter((t) => t.isShadow && Date.parse(t.closedAt) >= sinceMs);
    const liveDaysElapsed = startedAt
      ? Math.max(0, Math.round(((Date.now() - Date.parse(startedAt)) / 86_400_000) * 10) / 10)
      : 0;

    return {
      enabled,
      daysRequired,
      liveDaysElapsed,
      candidateLabel,
      candidateConfigJson,
      startedAt,
      liveStats: computeShadowStats(liveTrades),
      shadowStats: computeShadowStats(shadowTrades),
      readyToPromote: enabled && liveDaysElapsed >= daysRequired && shadowTrades.length > 0,
    };
  }

  public saveShadowConfig(
    userId: string,
    input: { enabled: boolean; candidateLabel: string; candidateConfigJson: string; resetTimer?: boolean }
  ): void {
    const nowIso = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT started_at FROM desk_shadow_config WHERE user_id = ?')
      .get(userId) as { started_at?: string | null } | undefined;
    const startedAt = input.enabled
      ? input.resetTimer || !existing?.started_at
        ? nowIso
        : existing.started_at
      : null;
    this.db
      .prepare(
        `INSERT INTO desk_shadow_config (user_id, enabled, candidate_label, candidate_config_json, started_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           enabled = excluded.enabled,
           candidate_label = excluded.candidate_label,
           candidate_config_json = excluded.candidate_config_json,
           started_at = excluded.started_at,
           updated_at = excluded.updated_at`
      )
      .run(
        userId,
        input.enabled ? 1 : 0,
        input.candidateLabel.slice(0, 80),
        input.candidateConfigJson.slice(0, 4000),
        startedAt,
        nowIso
      );
  }

  public createMcpToken(
    userId: string,
    label: string
  ): { meta: DeskMcpTokenMeta; rawToken: string } {
    const id = crypto.randomUUID();
    const secret = crypto.randomBytes(24).toString('base64url');
    const rawToken = `snt_mcp_${secret}`;
    const prefix = rawToken.slice(0, 14);
    const nowIso = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO desk_mcp_tokens (id, user_id, label, scope, prefix, token_hash, created_at)
         VALUES (?, ?, ?, 'read_only', ?, ?, ?)`
      )
      .run(id, userId, label.trim().slice(0, 60) || 'Google AI MCP Token', prefix, sha256Hex(rawToken), nowIso);

    return {
      rawToken,
      meta: {
        id,
        label: label.trim().slice(0, 60) || 'Google AI MCP Token',
        scope: 'read_only',
        prefix,
        createdAt: nowIso,
        lastUsedAt: null,
        revokedAt: null,
      },
    };
  }

  public listMcpTokens(userId: string): DeskMcpTokenMeta[] {
    const rows = this.db
      .prepare(
        `SELECT id, label, scope, prefix, created_at, last_used_at, revoked_at
         FROM desk_mcp_tokens
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 50`
      )
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      label: String(r.label),
      scope: 'read_only',
      prefix: String(r.prefix),
      createdAt: String(r.created_at),
      lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
      revokedAt: r.revoked_at ? String(r.revoked_at) : null,
    }));
  }

  public revokeMcpToken(userId: string, tokenId: string): boolean {
    const info = this.db
      .prepare(
        'UPDATE desk_mcp_tokens SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL'
      )
      .run(new Date().toISOString(), tokenId, userId);
    return info.changes > 0;
  }

  public verifyMcpToken(rawToken: string): { userId: string; tokenId: string } | null {
    const clean = rawToken.trim();
    if (!clean.startsWith('snt_mcp_')) return null;
    const hash = sha256Hex(clean);
    const row = this.db
      .prepare(
        'SELECT id, user_id, revoked_at FROM desk_mcp_tokens WHERE token_hash = ?'
      )
      .get(hash) as { id?: string; user_id?: string; revoked_at?: string | null } | undefined;
    if (!row?.id || !row.user_id || row.revoked_at) return null;
    this.db
      .prepare('UPDATE desk_mcp_tokens SET last_used_at = ? WHERE id = ?')
      .run(new Date().toISOString(), row.id);
    return { userId: String(row.user_id), tokenId: String(row.id) };
  }

  public getStatusSnapshot(userId: string, openPositionsCount = 0) {
    const nowMs = Date.now();
    const rules = this.getRules(userId);
    const macroStatus = evaluateMacroBlackout(
      nowMs,
      rules.macroEvents,
      rules.macroWindowBeforeMin,
      rules.macroWindowAfterMin,
      rules.macroBlackoutEnabled
    );
    const journal = this.listJournal(userId, 250);
    const blockedSignals = this.listBlockedSignals(userId, 150);
    const losingStreak = evaluateLosingStreakThrottle(
      journal.filter((t) => !t.isShadow),
      rules,
      this.getStreakResetAt(userId)
    );
    const since7dIso = new Date(nowMs - 7 * 86_400_000).toISOString();
    const ruleChangesThisWeek = this.countRuleChangesSince(userId, since7dIso);
    const recentRuleChanges = this.listRuleChanges(userId, 20);
    const shadow = this.getShadowComparison(userId, rules.shadowDaysRequired);
    const morningBrief = buildMorningBrief({
      rules,
      journal,
      blockedSignals,
      openPositionsCount,
      recentRuleChanges: ruleChangesThisWeek,
      nowMs,
    });
    const weeklyTearSheet = computeWeeklyTearSheet(journal, blockedSignals, 30, nowMs);
    const mcpTokens = this.listMcpTokens(userId);

    return {
      rules,
      macroStatus,
      losingStreak,
      ruleChangesThisWeek,
      recentRuleChanges,
      journal,
      blockedSignals,
      shadow,
      morningBrief,
      weeklyTearSheet,
      mcpTokens,
    };
  }
}
