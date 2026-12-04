import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_WATCHLIST_SYMBOLS,
  type AlertLogRecord,
  type AlertRuleRecord,
  type AnalysisNoteRecord,
  type ChartLayoutRecord,
  type DrawingRecord,
  type PaperAccountState,
  type SmcSentinelAlertRule,
  type UserProfile,
} from '../../shared/types.ts';

export interface DbUserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  created_at: string;
}

export interface PersistedDbSnapshot {
  version: 1;
  exportedAt: string;
  users: DbUserRow[];
  user_watchlists: Array<{ user_id: string; symbols_json: string; updated_at: string }>;
  chart_layouts: Array<{
    id: string;
    user_id: string;
    name: string;
    layout_type: string;
    config_json: string;
    updated_at: string;
  }>;
  chart_drawings: Array<{
    id: string;
    user_id: string;
    symbol: string;
    timeframe: string;
    tool_type: string;
    payload_json: string;
    visible: number;
    locked: number;
    updated_at: string;
  }>;
  analysis_notes: Array<{
    id: string;
    user_id: string;
    symbol: string;
    timeframe: string;
    title: string;
    content: string;
    snapshot_data_url: string | null;
    created_at: string;
    updated_at: string;
  }>;
  indicator_scripts: Array<{
    id: string;
    user_id: string;
    name: string;
    source_code: string;
    enabled: number;
    updated_at: string;
  }>;
  alert_rules: Array<{
    id: string;
    user_id: string;
    symbol: string;
    timeframe: string;
    condition_type: string;
    threshold_value: number;
    channels_json: string;
    active: number;
    triggered_count: number;
    last_triggered_at: string | null;
    created_at: string;
  }>;
  push_devices: Array<{
    id: string;
    user_id: string;
    platform: string;
    fcm_token: string;
    telegram_chat_id: string | null;
    telegram_auto_topics: number;
    updated_at: string;
  }>;
  telegram_topics: Array<{
    chat_id: string;
    topic_key: string;
    thread_id: number;
    topic_name: string;
    updated_at: string;
  }>;
  bybit_trade_credentials: Array<{
    user_id: string;
    api_key_enc: string;
    api_secret_enc: string;
    api_key_mask: string;
    testnet: number;
    updated_at: string;
  }>;
  smc_event_configs?: Array<{
    user_id: string;
    rules_json: string;
    watchlist_json: string;
    updated_at: string;
  }>;
  user_paper_accounts?: Array<{
    user_id: string;
    state_json: string;
    updated_at: number;
  }>;
}

const MAX_GIST_NOTE_SNAPSHOT_CHARS = 150_000;

export class AppDatabase {
  public readonly db: Database.Database;
  private readonly mutationListeners = new Set<() => void>();
  private suppressMutationEvents = false;

  public onMutate(listener: () => void): () => void {
    this.mutationListeners.add(listener);
    return () => {
      this.mutationListeners.delete(listener);
    };
  }

  private notifyMutated(): void {
    if (this.suppressMutationEvents) return;
    for (const listener of this.mutationListeners) {
      try {
        listener();
      } catch {
        // Keep DB operations resilient to listener errors
      }
    }
  }

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      const resolved = path.resolve(dbPath);
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      this.db = new Database(resolved);
    } else {
      this.db = new Database(':memory:');
    }

    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS user_watchlists (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        symbols_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS chart_layouts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        layout_type TEXT NOT NULL DEFAULT '1x1',
        config_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_chart_layouts_user ON chart_layouts(user_id);

      CREATE TABLE IF NOT EXISTS chart_drawings (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        tool_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        visible INTEGER NOT NULL DEFAULT 1,
        locked INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_chart_drawings_user_symbol ON chart_drawings(user_id, symbol);

      CREATE TABLE IF NOT EXISTS analysis_notes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        snapshot_data_url TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_analysis_notes_user_symbol ON analysis_notes(user_id, symbol);

      CREATE TABLE IF NOT EXISTS indicator_scripts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        source_code TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_indicator_scripts_user ON indicator_scripts(user_id);

      CREATE TABLE IF NOT EXISTS alert_rules (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        condition_type TEXT NOT NULL,
        threshold_value REAL NOT NULL,
        channels_json TEXT NOT NULL DEFAULT '["in_app"]',
        active INTEGER NOT NULL DEFAULT 1,
        triggered_count INTEGER NOT NULL DEFAULT 0,
        last_triggered_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_alert_rules_active ON alert_rules(active, symbol);
      CREATE INDEX IF NOT EXISTS idx_alert_rules_user ON alert_rules(user_id);

      CREATE TABLE IF NOT EXISTS alert_logs (
        id TEXT PRIMARY KEY,
        alert_id TEXT NOT NULL REFERENCES alert_rules(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        trigger_price REAL NOT NULL,
        message TEXT NOT NULL,
        delivered_channels_json TEXT NOT NULL,
        triggered_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_alert_logs_user ON alert_logs(user_id, triggered_at DESC);

      CREATE TABLE IF NOT EXISTS push_devices (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        fcm_token TEXT NOT NULL UNIQUE,
        telegram_chat_id TEXT,
        telegram_auto_topics INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS telegram_topics (
        chat_id TEXT NOT NULL,
        topic_key TEXT NOT NULL,
        thread_id INTEGER NOT NULL,
        topic_name TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (chat_id, topic_key)
      );

      CREATE TABLE IF NOT EXISTS smc_event_configs (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        rules_json TEXT NOT NULL,
        watchlist_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS smc_event_logs (
        id TEXT PRIMARY KEY,
        rule_id TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        trigger_price REAL NOT NULL,
        message TEXT NOT NULL,
        delivered_channels_json TEXT NOT NULL,
        triggered_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_smc_event_logs_user ON smc_event_logs(user_id, triggered_at DESC);

      CREATE TABLE IF NOT EXISTS bybit_trade_credentials (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        api_key_enc TEXT NOT NULL,
        api_secret_enc TEXT NOT NULL,
        api_key_mask TEXT NOT NULL,
        testnet INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS user_paper_accounts (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    // Non-destructive column migration for existing SQLite databases
    const pushCols = this.db.prepare('PRAGMA table_info(push_devices)').all() as Array<{ name: string }>;
    if (!pushCols.some((c) => c.name === 'telegram_auto_topics')) {
      this.db.exec('ALTER TABLE push_devices ADD COLUMN telegram_auto_topics INTEGER NOT NULL DEFAULT 1');
    }
  }

  public createUser(email: string, displayName: string, passwordHash: string): UserProfile {
    const id = randomUUID();
    const now = new Date().toISOString();
    const normalizedEmail = email.trim().toLowerCase();

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          'INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(id, normalizedEmail, displayName.trim(), passwordHash, now);

      this.db
        .prepare(
          'INSERT INTO user_watchlists (user_id, symbols_json, updated_at) VALUES (?, ?, ?)'
        )
        .run(id, JSON.stringify([...DEFAULT_WATCHLIST_SYMBOLS]), now);
    });
    tx();
    this.notifyMutated();

    return {
      id,
      email: normalizedEmail,
      displayName: displayName.trim(),
      createdAt: now,
    };
  }

  public findUserByEmail(email: string): DbUserRow | undefined {
    return this.db
      .prepare('SELECT id, email, display_name, password_hash, created_at FROM users WHERE email = ?')
      .get(email.trim().toLowerCase()) as DbUserRow | undefined;
  }

  public findUserById(userId: string): UserProfile | undefined {
    const row = this.db
      .prepare('SELECT id, email, display_name, created_at FROM users WHERE id = ?')
      .get(userId) as Omit<DbUserRow, 'password_hash'> | undefined;
    if (!row) return undefined;
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      createdAt: row.created_at,
    };
  }

  public updateUserPassword(userId: string, passwordHash: string): boolean {
    const result = this.db
      .prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .run(passwordHash, userId);
    if (result.changes > 0) {
      this.notifyMutated();
      return true;
    }
    return false;
  }

  public getWatchlist(userId: string): { symbols: string[]; updatedAt: string } {
    const row = this.db
      .prepare('SELECT symbols_json, updated_at FROM user_watchlists WHERE user_id = ?')
      .get(userId) as { symbols_json: string; updated_at: string } | undefined;

    if (!row) {
      return { symbols: [...DEFAULT_WATCHLIST_SYMBOLS], updatedAt: new Date().toISOString() };
    }

    try {
      const parsed = JSON.parse(row.symbols_json);
      return {
        symbols: Array.isArray(parsed) ? parsed : [...DEFAULT_WATCHLIST_SYMBOLS],
        updatedAt: row.updated_at,
      };
    } catch {
      return { symbols: [...DEFAULT_WATCHLIST_SYMBOLS], updatedAt: row.updated_at };
    }
  }

  public saveWatchlist(userId: string, symbols: string[]): { symbols: string[]; updatedAt: string } {
    const deduped = Array.from(new Set(symbols));
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO user_watchlists (user_id, symbols_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET symbols_json = excluded.symbols_json, updated_at = excluded.updated_at`
      )
      .run(userId, JSON.stringify(deduped), now);
    this.notifyMutated();
    return { symbols: deduped, updatedAt: now };
  }

  public listLayouts(userId: string): ChartLayoutRecord[] {
    const rows = this.db
      .prepare(
        'SELECT id, name, layout_type, config_json, updated_at FROM chart_layouts WHERE user_id = ? ORDER BY updated_at DESC'
      )
      .all(userId) as Array<{
      id: string;
      name: string;
      layout_type: ChartLayoutRecord['layoutType'];
      config_json: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      layoutType: r.layout_type,
      configJson: r.config_json,
      updatedAt: r.updated_at,
    }));
  }

  public upsertLayout(
    userId: string,
    input: { id?: string; name: string; layoutType: ChartLayoutRecord['layoutType']; configJson: string }
  ): ChartLayoutRecord {
    let id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    let existing = this.db
      .prepare('SELECT user_id FROM chart_layouts WHERE id = ?')
      .get(id) as { user_id: string } | undefined;

    // Legacy clients sent a shared literal 'default-workstation' ID for every user.
    // Namespace it per user whenever it doesn't already belong to this user so multiple
    // accounts can each save their own default layout without hitting a 403 collision.
    if (id === 'default-workstation' && (!existing || existing.user_id !== userId)) {
      id = `default-workstation:${userId}`;
      existing = this.db
        .prepare('SELECT user_id FROM chart_layouts WHERE id = ?')
        .get(id) as { user_id: string } | undefined;
    }

    if (existing && existing.user_id !== userId) {
      throw new Error('FORBIDDEN_RESOURCE');
    }

    this.db
      .prepare(
        `INSERT INTO chart_layouts (id, user_id, name, layout_type, config_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, layout_type = excluded.layout_type, config_json = excluded.config_json, updated_at = excluded.updated_at`
      )
      .run(id, userId, input.name, input.layoutType, input.configJson, now);
    this.notifyMutated();

    return {
      id,
      name: input.name,
      layoutType: input.layoutType,
      configJson: input.configJson,
      updatedAt: now,
    };
  }

  public listDrawings(userId: string, symbol?: string): DrawingRecord[] {
    const rows = symbol
      ? (this.db
          .prepare(
            'SELECT id, symbol, timeframe, tool_type, payload_json, visible, locked, updated_at FROM chart_drawings WHERE user_id = ? AND symbol = ? ORDER BY updated_at DESC'
          )
          .all(userId, symbol) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            'SELECT id, symbol, timeframe, tool_type, payload_json, visible, locked, updated_at FROM chart_drawings WHERE user_id = ? ORDER BY updated_at DESC'
          )
          .all(userId) as Array<Record<string, unknown>>);

    return rows.map((r) => ({
      id: String(r.id),
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      toolType: String(r.tool_type),
      payloadJson: String(r.payload_json),
      visible: Boolean(r.visible),
      locked: Boolean(r.locked),
      updatedAt: String(r.updated_at),
    }));
  }

  public upsertDrawing(
    userId: string,
    input: {
      id?: string;
      symbol: string;
      timeframe: string;
      toolType: string;
      payloadJson: string;
      visible: boolean;
      locked: boolean;
    }
  ): DrawingRecord {
    const id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT user_id FROM chart_drawings WHERE id = ?')
      .get(id) as { user_id: string } | undefined;

    if (existing && existing.user_id !== userId) {
      throw new Error('FORBIDDEN_RESOURCE');
    }

    this.db
      .prepare(
        `INSERT INTO chart_drawings (id, user_id, symbol, timeframe, tool_type, payload_json, visible, locked, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           timeframe = excluded.timeframe,
           tool_type = excluded.tool_type,
           payload_json = excluded.payload_json,
           visible = excluded.visible,
           locked = excluded.locked,
           updated_at = excluded.updated_at`
      )
      .run(
        id,
        userId,
        input.symbol,
        input.timeframe,
        input.toolType,
        input.payloadJson,
        input.visible ? 1 : 0,
        input.locked ? 1 : 0,
        now
      );
    this.notifyMutated();

    return {
      id,
      symbol: input.symbol,
      timeframe: input.timeframe,
      toolType: input.toolType,
      payloadJson: input.payloadJson,
      visible: input.visible,
      locked: input.locked,
      updatedAt: now,
    };
  }

  public deleteDrawing(userId: string, drawingId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM chart_drawings WHERE id = ? AND user_id = ?')
      .run(drawingId, userId);
    if (result.changes > 0) this.notifyMutated();
    return result.changes > 0;
  }

  public deleteLayout(userId: string, layoutId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM chart_layouts WHERE id = ? AND user_id = ?')
      .run(layoutId, userId);
    if (result.changes > 0) this.notifyMutated();
    return result.changes > 0;
  }

  public listIndicatorScripts(userId: string): Array<{
    id: string;
    name: string;
    sourceCode: string;
    enabled: boolean;
    updatedAt: string;
  }> {
    const rows = this.db
      .prepare(
        'SELECT id, name, source_code, enabled, updated_at FROM indicator_scripts WHERE user_id = ? ORDER BY updated_at DESC'
      )
      .all(userId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      sourceCode: String(r.source_code),
      enabled: Boolean(r.enabled),
      updatedAt: String(r.updated_at),
    }));
  }

  public upsertIndicatorScript(
    userId: string,
    input: { id?: string; name: string; sourceCode: string; enabled: boolean }
  ): { id: string; name: string; sourceCode: string; enabled: boolean; updatedAt: string } {
    let id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    let existing = this.db
      .prepare('SELECT user_id FROM indicator_scripts WHERE id = ?')
      .get(id) as { user_id: string } | undefined;

    // Namespace the built-in starter template ID per user so multiple accounts can toggle/save it safely.
    if (id === 'starter-ema-midline' && (!existing || existing.user_id !== userId)) {
      id = `starter-ema-midline:${userId}`;
      existing = this.db
        .prepare('SELECT user_id FROM indicator_scripts WHERE id = ?')
        .get(id) as { user_id: string } | undefined;
    }

    if (existing && existing.user_id !== userId) {
      throw new Error('FORBIDDEN_RESOURCE');
    }

    this.db
      .prepare(
        `INSERT INTO indicator_scripts (id, user_id, name, source_code, enabled, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           source_code = excluded.source_code,
           enabled = excluded.enabled,
           updated_at = excluded.updated_at`
      )
      .run(id, userId, input.name, input.sourceCode, input.enabled ? 1 : 0, now);
    this.notifyMutated();

    return {
      id,
      name: input.name,
      sourceCode: input.sourceCode,
      enabled: input.enabled,
      updatedAt: now,
    };
  }

  public deleteIndicatorScript(userId: string, scriptId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM indicator_scripts WHERE id = ? AND user_id = ?')
      .run(scriptId, userId);
    if (result.changes > 0) this.notifyMutated();
    return result.changes > 0;
  }

  public listNotes(userId: string, symbol?: string): AnalysisNoteRecord[] {
    const rows = symbol
      ? (this.db
          .prepare(
            'SELECT id, symbol, timeframe, title, content, snapshot_data_url, created_at, updated_at FROM analysis_notes WHERE user_id = ? AND symbol = ? ORDER BY updated_at DESC'
          )
          .all(userId, symbol) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            'SELECT id, symbol, timeframe, title, content, snapshot_data_url, created_at, updated_at FROM analysis_notes WHERE user_id = ? ORDER BY updated_at DESC'
          )
          .all(userId) as Array<Record<string, unknown>>);

    return rows.map((r) => ({
      id: String(r.id),
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      title: String(r.title),
      content: String(r.content),
      snapshotDataUrl: r.snapshot_data_url ? String(r.snapshot_data_url) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  public upsertNote(
    userId: string,
    input: {
      id?: string;
      symbol: string;
      timeframe: string;
      title: string;
      content: string;
      snapshotDataUrl: string | null;
    }
  ): AnalysisNoteRecord {
    const id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    const existing = this.db
      .prepare('SELECT user_id, created_at FROM analysis_notes WHERE id = ?')
      .get(id) as { user_id: string; created_at: string } | undefined;

    if (existing && existing.user_id !== userId) {
      throw new Error('FORBIDDEN_RESOURCE');
    }

    const createdAt = existing?.created_at ?? now;
    this.db
      .prepare(
        `INSERT INTO analysis_notes (id, user_id, symbol, timeframe, title, content, snapshot_data_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           timeframe = excluded.timeframe,
           title = excluded.title,
           content = excluded.content,
           snapshot_data_url = excluded.snapshot_data_url,
           updated_at = excluded.updated_at`
      )
      .run(
        id,
        userId,
        input.symbol,
        input.timeframe,
        input.title,
        input.content,
        input.snapshotDataUrl,
        createdAt,
        now
      );
    this.notifyMutated();

    return {
      id,
      symbol: input.symbol,
      timeframe: input.timeframe,
      title: input.title,
      content: input.content,
      snapshotDataUrl: input.snapshotDataUrl,
      createdAt,
      updatedAt: now,
    };
  }

  public deleteNote(userId: string, noteId: string): boolean {
    const result = this.db
      .prepare('DELETE FROM analysis_notes WHERE id = ? AND user_id = ?')
      .run(noteId, userId);
    if (result.changes > 0) this.notifyMutated();
    return result.changes > 0;
  }

  public listAlerts(userId: string): AlertRuleRecord[] {
    const rows = this.db
      .prepare(
        'SELECT id, user_id, symbol, timeframe, condition_type, threshold_value, channels_json, active, triggered_count, last_triggered_at, created_at FROM alert_rules WHERE user_id = ? ORDER BY created_at DESC'
      )
      .all(userId) as Array<Record<string, unknown>>;

    return rows.map((r) => this.mapAlertRow(r));
  }

  public listAllActiveAlerts(): Array<AlertRuleRecord & { userId: string }> {
    const rows = this.db
      .prepare(
        'SELECT id, user_id, symbol, timeframe, condition_type, threshold_value, channels_json, active, triggered_count, last_triggered_at, created_at FROM alert_rules WHERE active = 1'
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => ({ ...this.mapAlertRow(r), userId: String(r.user_id) }));
  }

  public findAlertById(userId: string, alertId: string): AlertRuleRecord | undefined {
    const row = this.db
      .prepare(
        'SELECT id, user_id, symbol, timeframe, condition_type, threshold_value, channels_json, active, triggered_count, last_triggered_at, created_at FROM alert_rules WHERE id = ? AND user_id = ?'
      )
      .get(alertId, userId) as Record<string, unknown> | undefined;
    return row ? this.mapAlertRow(row) : undefined;
  }

  private mapAlertRow(r: Record<string, unknown>): AlertRuleRecord {
    return {
      id: String(r.id),
      userId: r.user_id ? String(r.user_id) : undefined,
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      conditionType: String(r.condition_type) as AlertRuleRecord['conditionType'],
      thresholdValue: Number(r.threshold_value),
      channelsJson: String(r.channels_json),
      active: Boolean(r.active),
      triggeredCount: Number(r.triggered_count),
      lastTriggeredAt: r.last_triggered_at ? String(r.last_triggered_at) : null,
      createdAt: String(r.created_at),
    };
  }

  public createAlert(
    userId: string,
    input: {
      symbol: string;
      timeframe: string;
      conditionType: AlertRuleRecord['conditionType'];
      thresholdValue: number;
      channels: string[];
    }
  ): AlertRuleRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    const channelsJson = JSON.stringify(input.channels);

    this.db
      .prepare(
        `INSERT INTO alert_rules (id, user_id, symbol, timeframe, condition_type, threshold_value, channels_json, active, triggered_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
      )
      .run(
        id,
        userId,
        input.symbol,
        input.timeframe,
        input.conditionType,
        input.thresholdValue,
        channelsJson,
        now
      );
    this.notifyMutated();

    return {
      id,
      userId,
      symbol: input.symbol,
      timeframe: input.timeframe,
      conditionType: input.conditionType,
      thresholdValue: input.thresholdValue,
      channelsJson,
      active: true,
      triggeredCount: 0,
      lastTriggeredAt: null,
      createdAt: now,
    };
  }

  public toggleAlert(userId: string, alertId: string, active: boolean): AlertRuleRecord | null {
    const res = this.db
      .prepare('UPDATE alert_rules SET active = ? WHERE id = ? AND user_id = ?')
      .run(active ? 1 : 0, alertId, userId);
    if (res.changes === 0) return null;
    this.notifyMutated();
    return this.findAlertById(userId, alertId) ?? null;
  }

  public deleteAlert(userId: string, alertId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM alert_rules WHERE id = ? AND user_id = ?')
      .run(alertId, userId);
    if (res.changes > 0) this.notifyMutated();
    return res.changes > 0;
  }

  public recordAlertTrigger(input: {
    alertId: string;
    userId: string;
    symbol: string;
    triggerPrice: number;
    message: string;
    deliveredChannels: string[];
  }): {
    id: string;
    alertId: string;
    symbol: string;
    triggerPrice: number;
    message: string;
    deliveredChannels: string[];
    triggeredAt: string;
  } {
    const id = randomUUID();
    const now = new Date().toISOString();
    const channelsJson = JSON.stringify(input.deliveredChannels);

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO alert_logs (id, alert_id, user_id, symbol, trigger_price, message, delivered_channels_json, triggered_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.alertId,
          input.userId,
          input.symbol,
          input.triggerPrice,
          input.message,
          channelsJson,
          now
        );

      this.db
        .prepare(
          `UPDATE alert_rules
           SET triggered_count = triggered_count + 1, last_triggered_at = ?
           WHERE id = ?`
        )
        .run(now, input.alertId);
    });
    tx();

    return {
      id,
      alertId: input.alertId,
      symbol: input.symbol,
      triggerPrice: input.triggerPrice,
      message: input.message,
      deliveredChannels: input.deliveredChannels,
      triggeredAt: now,
    };
  }

  public recordSmcEventTrigger(input: {
    ruleId: string;
    userId: string;
    symbol: string;
    triggerPrice: number;
    message: string;
    deliveredChannels: string[];
  }): AlertLogRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    const channelsJson = JSON.stringify(input.deliveredChannels);

    this.db
      .prepare(
        `INSERT INTO smc_event_logs (id, rule_id, user_id, symbol, trigger_price, message, delivered_channels_json, triggered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.ruleId,
        input.userId,
        input.symbol,
        input.triggerPrice,
        input.message,
        channelsJson,
        now
      );

    return {
      id,
      alertId: input.ruleId,
      symbol: input.symbol,
      triggerPrice: input.triggerPrice,
      message: input.message,
      deliveredChannels: input.deliveredChannels,
      triggeredAt: now,
    };
  }

  public getSmcEventConfig(userId: string): {
    rules: SmcSentinelAlertRule[];
    watchlist: string[];
    updatedAt: string;
  } | null {
    const row = this.db
      .prepare('SELECT rules_json, watchlist_json, updated_at FROM smc_event_configs WHERE user_id = ?')
      .get(userId) as
      | { rules_json: string; watchlist_json: string; updated_at: string }
      | undefined;
    if (!row) return null;

    let rules: SmcSentinelAlertRule[] = [];
    let watchlist: string[] = [];
    try {
      const parsedRules = JSON.parse(row.rules_json);
      if (Array.isArray(parsedRules)) rules = parsedRules as SmcSentinelAlertRule[];
    } catch {
      rules = [];
    }
    try {
      const parsedWl = JSON.parse(row.watchlist_json);
      if (Array.isArray(parsedWl)) {
        watchlist = parsedWl.map((s) => String(s).trim().toUpperCase()).filter(Boolean);
      }
    } catch {
      watchlist = [];
    }
    return { rules, watchlist, updatedAt: String(row.updated_at) };
  }

  public upsertSmcEventConfig(
    userId: string,
    rules: SmcSentinelAlertRule[],
    watchlist: string[]
  ): {
    rules: SmcSentinelAlertRule[];
    watchlist: string[];
    updatedAt: string;
  } {
    const now = new Date().toISOString();
    const cleanWl = Array.from(
      new Set(watchlist.map((s) => String(s).trim().toUpperCase()).filter(Boolean))
    );
    this.db
      .prepare(
        `INSERT INTO smc_event_configs (user_id, rules_json, watchlist_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           rules_json = excluded.rules_json,
           watchlist_json = excluded.watchlist_json,
           updated_at = excluded.updated_at`
      )
      .run(userId, JSON.stringify(rules), JSON.stringify(cleanWl), now);
    this.notifyMutated();
    return { rules, watchlist: cleanWl, updatedAt: now };
  }

  public listAllSmcEventConfigs(): Array<{
    userId: string;
    rules: SmcSentinelAlertRule[];
    watchlist: string[];
  }> {
    const rows = this.db
      .prepare('SELECT user_id, rules_json, watchlist_json FROM smc_event_configs')
      .all() as Array<{ user_id: string; rules_json: string; watchlist_json: string }>;

    return rows.map((row) => {
      let rules: SmcSentinelAlertRule[] = [];
      let watchlist: string[] = [];
      try {
        const parsedRules = JSON.parse(row.rules_json);
        if (Array.isArray(parsedRules)) rules = parsedRules as SmcSentinelAlertRule[];
      } catch {
        rules = [];
      }
      try {
        const parsedWl = JSON.parse(row.watchlist_json);
        if (Array.isArray(parsedWl)) {
          watchlist = parsedWl.map((s) => String(s).trim().toUpperCase()).filter(Boolean);
        }
      } catch {
        watchlist = [];
      }
      return {
        userId: String(row.user_id),
        rules,
        watchlist,
      };
    });
  }

  public listAlertLogs(userId: string, limit = 50): Array<{
    id: string;
    alertId: string;
    symbol: string;
    triggerPrice: number;
    message: string;
    deliveredChannels: string[];
    triggeredAt: string;
  }> {
    const rows = this.db
      .prepare(
        `SELECT id, alert_id, symbol, trigger_price, message, delivered_channels_json, triggered_at
         FROM (
           SELECT id, alert_id, symbol, trigger_price, message, delivered_channels_json, triggered_at
           FROM alert_logs
           WHERE user_id = ?
           UNION ALL
           SELECT id, rule_id AS alert_id, symbol, trigger_price, message, delivered_channels_json, triggered_at
           FROM smc_event_logs
           WHERE user_id = ?
         )
         ORDER BY triggered_at DESC
         LIMIT ?`
      )
      .all(userId, userId, Math.max(1, Math.min(200, limit))) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      let deliveredChannels: string[] = ['in_app'];
      try {
        const parsed = JSON.parse(String(r.delivered_channels_json));
        if (Array.isArray(parsed)) deliveredChannels = parsed.map(String);
      } catch {
        // Fallback
      }
      return {
        id: String(r.id),
        alertId: String(r.alert_id),
        symbol: String(r.symbol),
        triggerPrice: Number(r.trigger_price),
        message: String(r.message),
        deliveredChannels,
        triggeredAt: String(r.triggered_at),
      };
    });
  }

  public upsertPushConfig(
    userId: string,
    input: { platform?: string; fcmToken?: string; telegramChatId?: string; telegramAutoTopics?: boolean }
  ): { fcmToken: string; telegramChatId: string; telegramAutoTopics: boolean } {
    const now = new Date().toISOString();
    const id = `device-${userId}`;
    const safeToken = (input.fcmToken ?? '').trim() || `web-session-${userId}`;
    const safeChat = (input.telegramChatId ?? '').trim() || null;
    const autoTopics = input.telegramAutoTopics !== false;

    // If the same physical device switches accounts with an identical FCM token,
    // reset the previous row's token placeholder so the UNIQUE constraint never throws.
    if (!safeToken.startsWith('web-session-')) {
      this.db
        .prepare(
          `UPDATE push_devices
           SET fcm_token = 'web-session-' || user_id
           WHERE fcm_token = ? AND id != ?`
        )
        .run(safeToken, id);
    }

    this.db
      .prepare(
        `INSERT INTO push_devices (id, user_id, platform, fcm_token, telegram_chat_id, telegram_auto_topics, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           platform = excluded.platform,
           fcm_token = excluded.fcm_token,
           telegram_chat_id = excluded.telegram_chat_id,
           telegram_auto_topics = excluded.telegram_auto_topics,
           updated_at = excluded.updated_at`
      )
      .run(id, userId, input.platform ?? 'web', safeToken, safeChat, autoTopics ? 1 : 0, now);
    this.notifyMutated();

    return {
      fcmToken: safeToken.startsWith('web-session-') ? '' : safeToken,
      telegramChatId: safeChat ?? '',
      telegramAutoTopics: autoTopics,
    };
  }

  public getUserPushConfig(userId: string): {
    fcmToken: string;
    telegramChatId: string;
    telegramAutoTopics: boolean;
  } {
    const row = this.db
      .prepare(
        'SELECT fcm_token, telegram_chat_id, telegram_auto_topics FROM push_devices WHERE user_id = ? ORDER BY updated_at DESC LIMIT 1'
      )
      .get(userId) as
      | { fcm_token?: string; telegram_chat_id?: string | null; telegram_auto_topics?: number | null }
      | undefined;

    const rawToken = row?.fcm_token ?? '';
    return {
      fcmToken: rawToken.startsWith('web-session-') ? '' : rawToken,
      telegramChatId: row?.telegram_chat_id ?? '',
      telegramAutoTopics: row?.telegram_auto_topics !== 0,
    };
  }

  public listConfiguredTelegramChats(): Array<{
    userId: string;
    telegramChatId: string;
    autoTopics: boolean;
  }> {
    const rows = this.db
      .prepare(
        `SELECT user_id, telegram_chat_id, telegram_auto_topics
         FROM push_devices
         WHERE telegram_chat_id IS NOT NULL AND TRIM(telegram_chat_id) != ''`
      )
      .all() as Array<{
      user_id: string;
      telegram_chat_id: string;
      telegram_auto_topics?: number | null;
    }>;

    return rows.map((r) => ({
      userId: String(r.user_id),
      telegramChatId: String(r.telegram_chat_id).trim(),
      autoTopics: r.telegram_auto_topics !== 0,
    }));
  }

  public getTelegramTopics(chatId: string): Record<string, { threadId: number; topicName: string }> {
    const rows = this.db
      .prepare('SELECT topic_key, thread_id, topic_name FROM telegram_topics WHERE chat_id = ?')
      .all(chatId.trim()) as Array<{ topic_key: string; thread_id: number; topic_name: string }>;

    const out: Record<string, { threadId: number; topicName: string }> = {};
    for (const r of rows) {
      out[String(r.topic_key)] = {
        threadId: Number(r.thread_id),
        topicName: String(r.topic_name),
      };
    }
    return out;
  }

  public upsertTelegramTopic(
    chatId: string,
    topicKey: string,
    threadId: number,
    topicName: string
  ): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO telegram_topics (chat_id, topic_key, thread_id, topic_name, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(chat_id, topic_key) DO UPDATE SET
           thread_id = excluded.thread_id,
           topic_name = excluded.topic_name,
           updated_at = excluded.updated_at`
      )
      .run(chatId.trim(), topicKey.trim(), threadId, topicName.trim(), now);
    this.notifyMutated();
  }

  public deleteTelegramTopic(chatId: string, topicKey: string): void {
    const res = this.db
      .prepare('DELETE FROM telegram_topics WHERE chat_id = ? AND topic_key = ?')
      .run(chatId.trim(), topicKey.trim());
    if (res.changes > 0) this.notifyMutated();
  }

  public upsertTradeCredentials(
    userId: string,
    input: {
      apiKeyEnc: string;
      apiSecretEnc: string;
      apiKeyMask: string;
      testnet: boolean;
    }
  ): { apiKeyMask: string; testnet: boolean; updatedAt: string } {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO bybit_trade_credentials (user_id, api_key_enc, api_secret_enc, api_key_mask, testnet, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           api_key_enc = excluded.api_key_enc,
           api_secret_enc = excluded.api_secret_enc,
           api_key_mask = excluded.api_key_mask,
           testnet = excluded.testnet,
           updated_at = excluded.updated_at`
      )
      .run(
        userId,
        input.apiKeyEnc,
        input.apiSecretEnc,
        input.apiKeyMask,
        input.testnet ? 1 : 0,
        now
      );
    this.notifyMutated();

    return {
      apiKeyMask: input.apiKeyMask,
      testnet: input.testnet,
      updatedAt: now,
    };
  }

  public getTradeCredentials(userId: string): {
    apiKeyEnc: string;
    apiSecretEnc: string;
    apiKeyMask: string;
    testnet: boolean;
    updatedAt: string;
  } | null {
    const row = this.db
      .prepare(
        'SELECT api_key_enc, api_secret_enc, api_key_mask, testnet, updated_at FROM bybit_trade_credentials WHERE user_id = ?'
      )
      .get(userId) as
      | {
          api_key_enc: string;
          api_secret_enc: string;
          api_key_mask: string;
          testnet: number;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      apiKeyEnc: row.api_key_enc,
      apiSecretEnc: row.api_secret_enc,
      apiKeyMask: row.api_key_mask,
      testnet: Boolean(row.testnet),
      updatedAt: row.updated_at,
    };
  }

  public deleteTradeCredentials(userId: string): boolean {
    const res = this.db
      .prepare('DELETE FROM bybit_trade_credentials WHERE user_id = ?')
      .run(userId);
    if (res.changes > 0) this.notifyMutated();
    return res.changes > 0;
  }

  public hasAnyUsers(): boolean {
    const row = this.db.prepare('SELECT 1 AS found FROM users LIMIT 1').get() as
      | { found?: number }
      | undefined;
    return Boolean(row?.found);
  }

  public exportSnapshot(): PersistedDbSnapshot {
    const users = this.db
      .prepare('SELECT id, email, display_name, password_hash, created_at FROM users ORDER BY created_at ASC')
      .all() as DbUserRow[];
    const user_watchlists = this.db
      .prepare('SELECT user_id, symbols_json, updated_at FROM user_watchlists')
      .all() as PersistedDbSnapshot['user_watchlists'];
    const chart_layouts = this.db
      .prepare('SELECT id, user_id, name, layout_type, config_json, updated_at FROM chart_layouts')
      .all() as PersistedDbSnapshot['chart_layouts'];
    const chart_drawings = this.db
      .prepare('SELECT id, user_id, symbol, timeframe, tool_type, payload_json, visible, locked, updated_at FROM chart_drawings')
      .all() as PersistedDbSnapshot['chart_drawings'];
    const rawNotes = this.db
      .prepare('SELECT id, user_id, symbol, timeframe, title, content, snapshot_data_url, created_at, updated_at FROM analysis_notes')
      .all() as PersistedDbSnapshot['analysis_notes'];
    const analysis_notes = rawNotes.map((n) => ({
      ...n,
      snapshot_data_url:
        n.snapshot_data_url && n.snapshot_data_url.length <= MAX_GIST_NOTE_SNAPSHOT_CHARS
          ? n.snapshot_data_url
          : null,
    }));
    const indicator_scripts = this.db
      .prepare('SELECT id, user_id, name, source_code, enabled, updated_at FROM indicator_scripts')
      .all() as PersistedDbSnapshot['indicator_scripts'];
    const alert_rules = this.db
      .prepare('SELECT id, user_id, symbol, timeframe, condition_type, threshold_value, channels_json, active, triggered_count, last_triggered_at, created_at FROM alert_rules')
      .all() as PersistedDbSnapshot['alert_rules'];
    const push_devices = this.db
      .prepare('SELECT id, user_id, platform, fcm_token, telegram_chat_id, telegram_auto_topics, updated_at FROM push_devices')
      .all() as PersistedDbSnapshot['push_devices'];
    const telegram_topics = this.db
      .prepare('SELECT chat_id, topic_key, thread_id, topic_name, updated_at FROM telegram_topics')
      .all() as PersistedDbSnapshot['telegram_topics'];
    const bybit_trade_credentials = this.db
      .prepare('SELECT user_id, api_key_enc, api_secret_enc, api_key_mask, testnet, updated_at FROM bybit_trade_credentials')
      .all() as PersistedDbSnapshot['bybit_trade_credentials'];
    const smc_event_configs = this.db
      .prepare('SELECT user_id, rules_json, watchlist_json, updated_at FROM smc_event_configs')
      .all() as NonNullable<PersistedDbSnapshot['smc_event_configs']>;
    const user_paper_accounts = this.db
      .prepare('SELECT user_id, state_json, updated_at FROM user_paper_accounts')
      .all() as NonNullable<PersistedDbSnapshot['user_paper_accounts']>;

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      users,
      user_watchlists,
      chart_layouts,
      chart_drawings,
      analysis_notes,
      indicator_scripts,
      alert_rules,
      push_devices,
      telegram_topics,
      bybit_trade_credentials,
      smc_event_configs,
      user_paper_accounts,
    };
  }

  public getPaperAccount(userId: string): { state: PaperAccountState; updatedAt: number } | null {
    const row = this.db
      .prepare('SELECT state_json, updated_at FROM user_paper_accounts WHERE user_id = ?')
      .get(userId) as { state_json: string; updated_at: number } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.state_json) as PaperAccountState;
      if (!parsed || typeof parsed !== 'object') return null;
      const updatedAt = Number(row.updated_at) || Date.now();
      return {
        state: {
          ...parsed,
          updatedAt,
        },
        updatedAt,
      };
    } catch {
      return null;
    }
  }

  public savePaperAccount(
    userId: string,
    state: PaperAccountState,
    updatedAt?: number
  ): { state: PaperAccountState; updatedAt: number } {
    const ts =
      typeof updatedAt === 'number' && Number.isFinite(updatedAt) && updatedAt > 0
        ? Math.round(updatedAt)
        : Date.now();
    const normalized: PaperAccountState = {
      balanceUsd:
        typeof state.balanceUsd === 'number' && Number.isFinite(state.balanceUsd)
          ? state.balanceUsd
          : 10_000,
      startingBalanceUsd:
        typeof state.startingBalanceUsd === 'number' && Number.isFinite(state.startingBalanceUsd)
          ? state.startingBalanceUsd
          : 10_000,
      positions: Array.isArray(state.positions) ? state.positions.slice(0, 100) : [],
      orders: Array.isArray(state.orders) ? state.orders.slice(0, 100) : [],
      history: Array.isArray(state.history) ? state.history.slice(0, 200) : [],
      updatedAt: ts,
    };
    this.db
      .prepare(
        `INSERT INTO user_paper_accounts (user_id, state_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           state_json = excluded.state_json,
           updated_at = excluded.updated_at`
      )
      .run(userId, JSON.stringify(normalized), ts);
    this.notifyMutated();
    return { state: normalized, updatedAt: ts };
  }

  public countUsers(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM users').get() as
      | { count?: number }
      | undefined;
    return Number(row?.count ?? 0);
  }

  public importSnapshot(snapshot: Partial<PersistedDbSnapshot>): { usersImported: number } {
    this.suppressMutationEvents = true;
    try {
      let usersImported = 0;
      const tx = this.db.transaction(() => {
        const users = Array.isArray(snapshot.users) ? snapshot.users : [];
        const findByEmail = this.db.prepare('SELECT id FROM users WHERE email = ?');
        const deleteById = this.db.prepare('DELETE FROM users WHERE id = ?');
        const insertUser = this.db.prepare(
          `INSERT INTO users (id, email, display_name, password_hash, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             email = excluded.email,
             display_name = excluded.display_name,
             password_hash = excluded.password_hash`
        );
        for (const u of users) {
          if (!u?.id || !u?.email || !u?.password_hash) continue;
          const uid = String(u.id);
          const normalizedEmail = String(u.email).trim().toLowerCase();
          // If a duplicate local account was created with the same email under a different UUID
          // before Gist sync completed, remove the conflicting local row so the canonical Gist
          // user ID & password hash import cleanly without throwing UNIQUE constraint failed.
          const existingByEmail = findByEmail.get(normalizedEmail) as { id: string } | undefined;
          if (existingByEmail && existingByEmail.id !== uid) {
            deleteById.run(existingByEmail.id);
          }
          insertUser.run(
            uid,
            normalizedEmail,
            String(u.display_name ?? 'Trader'),
            String(u.password_hash),
            String(u.created_at ?? new Date().toISOString())
          );
          usersImported += 1;
        }

        const validUserIds = new Set(
          (this.db.prepare('SELECT id FROM users').all() as Array<{ id: string }>).map((r) => r.id)
        );

        const insertWl = this.db.prepare(
          `INSERT INTO user_watchlists (user_id, symbols_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             symbols_json = excluded.symbols_json,
             updated_at = excluded.updated_at`
        );
        for (const w of Array.isArray(snapshot.user_watchlists) ? snapshot.user_watchlists : []) {
          if (!w?.user_id || !validUserIds.has(w.user_id)) continue;
          insertWl.run(String(w.user_id), String(w.symbols_json ?? '[]'), String(w.updated_at ?? new Date().toISOString()));
        }

        const insertLayout = this.db.prepare(
          `INSERT INTO chart_layouts (id, user_id, name, layout_type, config_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             layout_type = excluded.layout_type,
             config_json = excluded.config_json,
             updated_at = excluded.updated_at`
        );
        for (const l of Array.isArray(snapshot.chart_layouts) ? snapshot.chart_layouts : []) {
          if (!l?.id || !l?.user_id || !validUserIds.has(l.user_id)) continue;
          insertLayout.run(
            String(l.id),
            String(l.user_id),
            String(l.name ?? 'Layout'),
            String(l.layout_type ?? '1x1'),
            String(l.config_json ?? '{}'),
            String(l.updated_at ?? new Date().toISOString())
          );
        }

        const insertDrawing = this.db.prepare(
          `INSERT INTO chart_drawings (id, user_id, symbol, timeframe, tool_type, payload_json, visible, locked, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             timeframe = excluded.timeframe,
             tool_type = excluded.tool_type,
             payload_json = excluded.payload_json,
             visible = excluded.visible,
             locked = excluded.locked,
             updated_at = excluded.updated_at`
        );
        for (const d of Array.isArray(snapshot.chart_drawings) ? snapshot.chart_drawings : []) {
          if (!d?.id || !d?.user_id || !validUserIds.has(d.user_id)) continue;
          insertDrawing.run(
            String(d.id),
            String(d.user_id),
            String(d.symbol),
            String(d.timeframe ?? '15'),
            String(d.tool_type ?? 'trendline'),
            String(d.payload_json ?? '{}'),
            d.visible ? 1 : 0,
            d.locked ? 1 : 0,
            String(d.updated_at ?? new Date().toISOString())
          );
        }

        const insertNote = this.db.prepare(
          `INSERT INTO analysis_notes (id, user_id, symbol, timeframe, title, content, snapshot_data_url, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title,
             content = excluded.content,
             snapshot_data_url = excluded.snapshot_data_url,
             updated_at = excluded.updated_at`
        );
        for (const n of Array.isArray(snapshot.analysis_notes) ? snapshot.analysis_notes : []) {
          if (!n?.id || !n?.user_id || !validUserIds.has(n.user_id)) continue;
          insertNote.run(
            String(n.id),
            String(n.user_id),
            String(n.symbol),
            String(n.timeframe ?? '15'),
            String(n.title ?? ''),
            String(n.content ?? ''),
            n.snapshot_data_url ? String(n.snapshot_data_url) : null,
            String(n.created_at ?? new Date().toISOString()),
            String(n.updated_at ?? new Date().toISOString())
          );
        }

        const insertScript = this.db.prepare(
          `INSERT INTO indicator_scripts (id, user_id, name, source_code, enabled, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             source_code = excluded.source_code,
             enabled = excluded.enabled,
             updated_at = excluded.updated_at`
        );
        for (const s of Array.isArray(snapshot.indicator_scripts) ? snapshot.indicator_scripts : []) {
          if (!s?.id || !s?.user_id || !validUserIds.has(s.user_id)) continue;
          insertScript.run(
            String(s.id),
            String(s.user_id),
            String(s.name ?? 'Script'),
            String(s.source_code ?? ''),
            s.enabled ? 1 : 0,
            String(s.updated_at ?? new Date().toISOString())
          );
        }

        const insertAlert = this.db.prepare(
          `INSERT INTO alert_rules (id, user_id, symbol, timeframe, condition_type, threshold_value, channels_json, active, triggered_count, last_triggered_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             active = excluded.active,
             threshold_value = excluded.threshold_value,
             channels_json = excluded.channels_json,
             triggered_count = excluded.triggered_count,
             last_triggered_at = excluded.last_triggered_at`
        );
        for (const a of Array.isArray(snapshot.alert_rules) ? snapshot.alert_rules : []) {
          if (!a?.id || !a?.user_id || !validUserIds.has(a.user_id)) continue;
          insertAlert.run(
            String(a.id),
            String(a.user_id),
            String(a.symbol),
            String(a.timeframe ?? '15'),
            String(a.condition_type),
            Number(a.threshold_value ?? 0),
            String(a.channels_json ?? '["in_app"]'),
            a.active ? 1 : 0,
            Number(a.triggered_count ?? 0),
            a.last_triggered_at ? String(a.last_triggered_at) : null,
            String(a.created_at ?? new Date().toISOString())
          );
        }

        const insertPush = this.db.prepare(
          `INSERT INTO push_devices (id, user_id, platform, fcm_token, telegram_chat_id, telegram_auto_topics, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             platform = excluded.platform,
             fcm_token = excluded.fcm_token,
             telegram_chat_id = excluded.telegram_chat_id,
             telegram_auto_topics = excluded.telegram_auto_topics,
             updated_at = excluded.updated_at`
        );
        for (const p of Array.isArray(snapshot.push_devices) ? snapshot.push_devices : []) {
          if (!p?.id || !p?.user_id || !validUserIds.has(p.user_id)) continue;
          insertPush.run(
            String(p.id),
            String(p.user_id),
            String(p.platform ?? 'web'),
            String(p.fcm_token || `web-session-${p.user_id}`),
            p.telegram_chat_id ? String(p.telegram_chat_id) : null,
            p.telegram_auto_topics === 0 ? 0 : 1,
            String(p.updated_at ?? new Date().toISOString())
          );
        }

        const insertTopic = this.db.prepare(
          `INSERT INTO telegram_topics (chat_id, topic_key, thread_id, topic_name, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(chat_id, topic_key) DO UPDATE SET
             thread_id = excluded.thread_id,
             topic_name = excluded.topic_name,
             updated_at = excluded.updated_at`
        );
        for (const t of Array.isArray(snapshot.telegram_topics) ? snapshot.telegram_topics : []) {
          if (!t?.chat_id || !t?.topic_key || !Number.isFinite(Number(t.thread_id))) continue;
          insertTopic.run(
            String(t.chat_id),
            String(t.topic_key),
            Number(t.thread_id),
            String(t.topic_name ?? t.topic_key),
            String(t.updated_at ?? new Date().toISOString())
          );
        }

        const insertCreds = this.db.prepare(
          `INSERT INTO bybit_trade_credentials (user_id, api_key_enc, api_secret_enc, api_key_mask, testnet, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             api_key_enc = excluded.api_key_enc,
             api_secret_enc = excluded.api_secret_enc,
             api_key_mask = excluded.api_key_mask,
             testnet = excluded.testnet,
             updated_at = excluded.updated_at`
        );
        for (const c of Array.isArray(snapshot.bybit_trade_credentials) ? snapshot.bybit_trade_credentials : []) {
          if (!c?.user_id || !validUserIds.has(c.user_id) || !c?.api_key_enc || !c?.api_secret_enc) continue;
          insertCreds.run(
            String(c.user_id),
            String(c.api_key_enc),
            String(c.api_secret_enc),
            String(c.api_key_mask ?? '****'),
            c.testnet ? 1 : 0,
            String(c.updated_at ?? new Date().toISOString())
          );
        }

        const insertSmcConfig = this.db.prepare(
          `INSERT INTO smc_event_configs (user_id, rules_json, watchlist_json, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             rules_json = excluded.rules_json,
             watchlist_json = excluded.watchlist_json,
             updated_at = excluded.updated_at`
        );
        for (const cfg of Array.isArray(snapshot.smc_event_configs) ? snapshot.smc_event_configs : []) {
          if (!cfg?.user_id || !validUserIds.has(cfg.user_id)) continue;
          insertSmcConfig.run(
            String(cfg.user_id),
            String(cfg.rules_json ?? '[]'),
            String(cfg.watchlist_json ?? '[]'),
            String(cfg.updated_at ?? new Date().toISOString())
          );
        }

        const insertPaper = this.db.prepare(
          `INSERT INTO user_paper_accounts (user_id, state_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             state_json = CASE WHEN excluded.updated_at >= user_paper_accounts.updated_at THEN excluded.state_json ELSE user_paper_accounts.state_json END,
             updated_at = MAX(user_paper_accounts.updated_at, excluded.updated_at)`
        );
        for (const p of Array.isArray(snapshot.user_paper_accounts) ? snapshot.user_paper_accounts : []) {
          if (!p?.user_id || !validUserIds.has(p.user_id) || typeof p.state_json !== 'string') continue;
          insertPaper.run(
            String(p.user_id),
            p.state_json,
            Number.isFinite(Number(p.updated_at)) ? Number(p.updated_at) : Date.now()
          );
        }
      });
      tx();
      return { usersImported };
    } finally {
      this.suppressMutationEvents = false;
    }
  }

  public close(): void {
    this.db.close();
  }
}
