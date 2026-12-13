import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  DEFAULT_BYBIT_ACCOUNT_NAMES,
  DEFAULT_WATCHLIST_SYMBOLS,
  normalizeBybitAccountSlot,
  normalizeTrendlineGeometry,
  sanitizeBybitAccountName,
  upgradeDefaultWatchlistSymbolsIfNeeded,
  type AlertLogRecord,
  type AlertRuleRecord,
  type AlertTriggerFrequency,
  type AiTradeRuleRecord,
  type AiTradeRuleStatus,
  type AnalysisNoteRecord,
  type BybitAccountSlot,
  type ChartLayoutRecord,
  type DrawingRecord,
  type HeatmapAlertConfig,
  type PaperAccountState,
  type SmcSentinelAlertRule,
  type TrendlineAlertGeometry,
  type UserProfile,
} from '../../shared/types.ts';
import { sanitizeHeatmapAlertConfig } from '../alerts/heatmapEvaluator.ts';

export interface DbUserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  created_at: string;
}

function openSqliteWithFallback(dbPath: string): Database.Database {
  if (dbPath === ':memory:') {
    return new Database(':memory:');
  }

  const filename = path.basename(dbPath) || 'perpview.sqlite';
  const candidates = Array.from(
    new Set([
      path.resolve(dbPath),
      path.resolve(process.cwd(), 'data', filename),
      path.join('/tmp', filename),
    ])
  );

  let lastErr: unknown;
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    try {
      fs.mkdirSync(path.dirname(candidate), { recursive: true });
      const db = new Database(candidate);
      if (i > 0) {
        console.warn(
          `[PerpView] Primary SQLITE_DB_PATH (${candidates[0]}) was not writable; using fallback database at ${candidate}`
        );
      }
      return db;
    } catch (err) {
      lastErr = err;
      const code = (err as { code?: string } | null)?.code;
      if (
        code === 'EACCES' ||
        code === 'EPERM' ||
        code === 'EROFS' ||
        code === 'SQLITE_CANTOPEN'
      ) {
        continue;
      }
      throw err;
    }
  }

  throw lastErr;
}

export class AppDatabase {
  public readonly db: Database.Database;

  private notifyMutated(): void {
    // User workspace persistence is handled by Firebase Cloud Firestore + local SQLite
  }

  constructor(dbPath: string) {
    this.db = openSqliteWithFallback(dbPath);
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
        threshold_upper REAL,
        trendline_json TEXT,
        note TEXT,
        channels_json TEXT NOT NULL DEFAULT '["in_app","telegram","fcm"]',
        trigger_frequency TEXT NOT NULL DEFAULT 'every_time',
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
        note TEXT,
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

      CREATE TABLE IF NOT EXISTS heatmap_alert_configs (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        config_json TEXT NOT NULL,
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
        environment TEXT NOT NULL DEFAULT 'mainnet',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS bybit_trade_accounts (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        account_slot TEXT NOT NULL,
        api_key_enc TEXT NOT NULL,
        api_secret_enc TEXT NOT NULL,
        api_key_mask TEXT NOT NULL,
        testnet INTEGER NOT NULL DEFAULT 0,
        environment TEXT NOT NULL DEFAULT 'mainnet',
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (user_id, account_slot)
      );

      CREATE TABLE IF NOT EXISTS bybit_account_labels (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        account_slot TEXT NOT NULL,
        label TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (user_id, account_slot)
      );

      CREATE TABLE IF NOT EXISTS user_paper_accounts (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        state_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS web_push_subscriptions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        endpoint TEXT NOT NULL UNIQUE,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_web_push_subscriptions_user ON web_push_subscriptions(user_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS ai_trade_rules (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        account TEXT NOT NULL,
        account_label TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_ai_trade_rules_user_status ON ai_trade_rules(user_id, status, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_ai_trade_rules_active ON ai_trade_rules(status, symbol);
    `);

    // Non-destructive column migration for existing SQLite databases
    const pushCols = this.db.prepare('PRAGMA table_info(push_devices)').all() as Array<{ name: string }>;
    if (!pushCols.some((c) => c.name === 'telegram_auto_topics')) {
      this.db.exec('ALTER TABLE push_devices ADD COLUMN telegram_auto_topics INTEGER NOT NULL DEFAULT 1');
    }
    const alertCols = this.db.prepare('PRAGMA table_info(alert_rules)').all() as Array<{ name: string }>;
    if (!alertCols.some((c) => c.name === 'trigger_frequency')) {
      this.db.exec(
        "ALTER TABLE alert_rules ADD COLUMN trigger_frequency TEXT NOT NULL DEFAULT 'every_time'"
      );
    }
    if (!alertCols.some((c) => c.name === 'note')) {
      this.db.exec('ALTER TABLE alert_rules ADD COLUMN note TEXT');
    }
    if (!alertCols.some((c) => c.name === 'threshold_upper')) {
      this.db.exec('ALTER TABLE alert_rules ADD COLUMN threshold_upper REAL');
    }
    if (!alertCols.some((c) => c.name === 'trendline_json')) {
      this.db.exec('ALTER TABLE alert_rules ADD COLUMN trendline_json TEXT');
    }
    const alertLogCols = this.db.prepare('PRAGMA table_info(alert_logs)').all() as Array<{ name: string }>;
    if (!alertLogCols.some((c) => c.name === 'note')) {
      this.db.exec('ALTER TABLE alert_logs ADD COLUMN note TEXT');
    }
    const tradeCredCols = this.db
      .prepare('PRAGMA table_info(bybit_trade_credentials)')
      .all() as Array<{ name: string }>;
    if (!tradeCredCols.some((c) => c.name === 'environment')) {
      this.db.exec(
        "ALTER TABLE bybit_trade_credentials ADD COLUMN environment TEXT NOT NULL DEFAULT 'mainnet'"
      );
      this.db.exec(
        "UPDATE bybit_trade_credentials SET environment = 'testnet' WHERE testnet = 1"
      );
    }

    // Non-destructive migration from single-account bybit_trade_credentials into slot 'bybit_1'
    this.db.exec(`
      INSERT OR IGNORE INTO bybit_trade_accounts (
        user_id, account_slot, api_key_enc, api_secret_enc, api_key_mask, testnet, environment, updated_at
      )
      SELECT user_id, 'bybit_1', api_key_enc, api_secret_enc, api_key_mask, testnet, environment, updated_at
      FROM bybit_trade_credentials;
    `);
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
      if (Array.isArray(parsed)) {
        const upgraded = upgradeDefaultWatchlistSymbolsIfNeeded(parsed);
        if (upgraded.upgraded) {
          return this.saveWatchlist(userId, upgraded.symbols);
        }
        return {
          symbols: parsed,
          updatedAt: row.updated_at,
        };
      }
      return {
        symbols: [...DEFAULT_WATCHLIST_SYMBOLS],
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
        'SELECT id, user_id, symbol, timeframe, condition_type, threshold_value, threshold_upper, trendline_json, note, channels_json, trigger_frequency, active, triggered_count, last_triggered_at, created_at FROM alert_rules WHERE user_id = ? ORDER BY created_at DESC'
      )
      .all(userId) as Array<Record<string, unknown>>;

    return rows.map((r) => this.mapAlertRow(r));
  }

  public listAllActiveAlerts(): Array<AlertRuleRecord & { userId: string }> {
    const rows = this.db
      .prepare(
        'SELECT id, user_id, symbol, timeframe, condition_type, threshold_value, threshold_upper, trendline_json, note, channels_json, trigger_frequency, active, triggered_count, last_triggered_at, created_at FROM alert_rules WHERE active = 1'
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => ({ ...this.mapAlertRow(r), userId: String(r.user_id) }));
  }

  public findAlertById(userId: string, alertId: string): AlertRuleRecord | undefined {
    const row = this.db
      .prepare(
        'SELECT id, user_id, symbol, timeframe, condition_type, threshold_value, threshold_upper, trendline_json, note, channels_json, trigger_frequency, active, triggered_count, last_triggered_at, created_at FROM alert_rules WHERE id = ? AND user_id = ?'
      )
      .get(alertId, userId) as Record<string, unknown> | undefined;
    return row ? this.mapAlertRow(row) : undefined;
  }

  private mapAlertRow(r: Record<string, unknown>): AlertRuleRecord {
    const cleanNote = typeof r.note === 'string' && r.note.trim() ? r.note.trim() : null;
    const rawUpper = r.threshold_upper;
    const thresholdUpper =
      rawUpper !== null && rawUpper !== undefined && Number.isFinite(Number(rawUpper)) && Number(rawUpper) > 0
        ? Number(rawUpper)
        : null;
    let trendline: TrendlineAlertGeometry | null = null;
    if (typeof r.trendline_json === 'string' && r.trendline_json.trim()) {
      try {
        trendline = normalizeTrendlineGeometry(JSON.parse(r.trendline_json));
      } catch {
        trendline = null;
      }
    }
    return {
      id: String(r.id),
      userId: r.user_id ? String(r.user_id) : undefined,
      symbol: String(r.symbol),
      timeframe: String(r.timeframe),
      conditionType: String(r.condition_type) as AlertRuleRecord['conditionType'],
      thresholdValue: Number(r.threshold_value),
      thresholdUpper,
      trendline,
      note: cleanNote,
      channelsJson: String(r.channels_json),
      frequency: r.trigger_frequency === 'once' ? 'once' : 'every_time',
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
      thresholdUpper?: number | null;
      trendline?: TrendlineAlertGeometry | null;
      note?: string | null;
      channels: string[];
      frequency?: AlertTriggerFrequency;
    }
  ): AlertRuleRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    const channelsJson = JSON.stringify(input.channels);
    const frequency: AlertTriggerFrequency = input.frequency === 'once' ? 'once' : 'every_time';
    const cleanNote =
      typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 240) : null;
    const thresholdUpper =
      typeof input.thresholdUpper === 'number' && Number.isFinite(input.thresholdUpper) && input.thresholdUpper > 0
        ? input.thresholdUpper
        : null;
    const trendline = normalizeTrendlineGeometry(input.trendline);
    const trendlineJson = trendline ? JSON.stringify(trendline) : null;

    this.db
      .prepare(
        `INSERT INTO alert_rules (id, user_id, symbol, timeframe, condition_type, threshold_value, threshold_upper, trendline_json, note, channels_json, trigger_frequency, active, triggered_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?)`
      )
      .run(
        id,
        userId,
        input.symbol,
        input.timeframe,
        input.conditionType,
        input.thresholdValue,
        thresholdUpper,
        trendlineJson,
        cleanNote,
        channelsJson,
        frequency,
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
      thresholdUpper,
      trendline,
      note: cleanNote,
      channelsJson,
      frequency,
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
    note?: string | null;
    deliveredChannels: string[];
    disarmRule?: boolean;
  }): {
    id: string;
    alertId: string;
    symbol: string;
    triggerPrice: number;
    message: string;
    note: string | null;
    deliveredChannels: string[];
    triggeredAt: string;
    disarmed?: boolean;
  } {
    const id = randomUUID();
    const now = new Date().toISOString();
    const channelsJson = JSON.stringify(input.deliveredChannels);
    const shouldDisarm = Boolean(input.disarmRule);
    const cleanNote =
      typeof input.note === 'string' && input.note.trim() ? input.note.trim().slice(0, 240) : null;

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO alert_logs (id, alert_id, user_id, symbol, trigger_price, message, note, delivered_channels_json, triggered_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          input.alertId,
          input.userId,
          input.symbol,
          input.triggerPrice,
          input.message,
          cleanNote,
          channelsJson,
          now
        );

      if (shouldDisarm) {
        this.db
          .prepare(
            `UPDATE alert_rules
             SET triggered_count = triggered_count + 1, last_triggered_at = ?, active = 0
             WHERE id = ?`
          )
          .run(now, input.alertId);
      } else {
        this.db
          .prepare(
            `UPDATE alert_rules
             SET triggered_count = triggered_count + 1, last_triggered_at = ?
             WHERE id = ?`
          )
          .run(now, input.alertId);
      }
    });
    tx();
    this.notifyMutated();

    return {
      id,
      alertId: input.alertId,
      symbol: input.symbol,
      triggerPrice: input.triggerPrice,
      message: input.message,
      note: cleanNote,
      deliveredChannels: input.deliveredChannels,
      triggeredAt: now,
      ...(shouldDisarm ? { disarmed: true } : {}),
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
    this.notifyMutated();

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

  public getHeatmapAlertConfig(userId: string): HeatmapAlertConfig | null {
    const row = this.db
      .prepare('SELECT config_json, updated_at FROM heatmap_alert_configs WHERE user_id = ?')
      .get(userId) as { config_json: string; updated_at: string } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.config_json);
      return sanitizeHeatmapAlertConfig({
        ...(parsed && typeof parsed === 'object' ? parsed : {}),
        updatedAt: String(row.updated_at),
      });
    } catch {
      return null;
    }
  }

  public upsertHeatmapAlertConfig(
    userId: string,
    config: HeatmapAlertConfig
  ): HeatmapAlertConfig {
    const now = new Date().toISOString();
    const clean = sanitizeHeatmapAlertConfig({ ...config, updatedAt: now });
    this.db
      .prepare(
        `INSERT INTO heatmap_alert_configs (user_id, config_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           config_json = excluded.config_json,
           updated_at = excluded.updated_at`
      )
      .run(userId, JSON.stringify(clean), now);
    this.notifyMutated();
    return clean;
  }

  public listAllHeatmapAlertConfigs(): Array<{ userId: string; config: HeatmapAlertConfig }> {
    const rows = this.db
      .prepare('SELECT user_id, config_json, updated_at FROM heatmap_alert_configs')
      .all() as Array<{ user_id: string; config_json: string; updated_at: string }>;
    const out: Array<{ userId: string; config: HeatmapAlertConfig }> = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.config_json);
        out.push({
          userId: String(row.user_id),
          config: sanitizeHeatmapAlertConfig({
            ...(parsed && typeof parsed === 'object' ? parsed : {}),
            updatedAt: String(row.updated_at),
          }),
        });
      } catch {
        // skip malformed row
      }
    }
    return out;
  }

  public listAlertLogs(userId: string, limit = 50): Array<{
    id: string;
    alertId: string;
    symbol: string;
    triggerPrice: number;
    message: string;
    note: string | null;
    deliveredChannels: string[];
    triggeredAt: string;
    disarmed?: boolean;
  }> {
    const rows = this.db
      .prepare(
        `SELECT id, alert_id, symbol, trigger_price, message, note, delivered_channels_json, triggered_at, disarmed
         FROM (
           SELECT al.id, al.alert_id, al.symbol, al.trigger_price, al.message, al.note, al.delivered_channels_json, al.triggered_at,
                  CASE
                    WHEN ar.trigger_frequency = 'once' AND ar.active = 0 AND al.message NOT LIKE '[TEST]%' THEN 1
                    ELSE 0
                  END AS disarmed
           FROM alert_logs al
           LEFT JOIN alert_rules ar ON ar.id = al.alert_id AND ar.user_id = al.user_id
           WHERE al.user_id = ?
           UNION ALL
           SELECT id, rule_id AS alert_id, symbol, trigger_price, message, NULL AS note, delivered_channels_json, triggered_at, 0 AS disarmed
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
      const isDisarmed = Number(r.disarmed) === 1;
      return {
        id: String(r.id),
        alertId: String(r.alert_id),
        symbol: String(r.symbol),
        triggerPrice: Number(r.trigger_price),
        message: String(r.message),
        note: typeof r.note === 'string' && r.note.trim() ? r.note.trim() : null,
        deliveredChannels,
        triggeredAt: String(r.triggered_at),
        ...(isDisarmed ? { disarmed: true } : {}),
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

  public getAppSetting(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value?: string } | undefined;
    return typeof row?.value === 'string' ? row.value : null;
  }

  public setAppSetting(key: string, value: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at`
      )
      .run(key, value, now);
    this.notifyMutated();
  }

  public upsertWebPushSubscription(
    userId: string,
    input: { endpoint: string; p256dh: string; auth: string; userAgent?: string }
  ): number {
    const now = new Date().toISOString();
    const id = randomUUID();
    const ua = (input.userAgent ?? '').trim().slice(0, 240);

    this.db
      .prepare(
        `INSERT INTO web_push_subscriptions (id, user_id, endpoint, p256dh, auth, user_agent, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           user_id = excluded.user_id,
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           user_agent = excluded.user_agent,
           updated_at = excluded.updated_at`
      )
      .run(id, userId, input.endpoint, input.p256dh, input.auth, ua, now);

    // Keep at most 10 active browser/PWA subscriptions per user (evict oldest)
    this.db
      .prepare(
        `DELETE FROM web_push_subscriptions
         WHERE user_id = ?
           AND id NOT IN (
             SELECT id FROM web_push_subscriptions
             WHERE user_id = ?
             ORDER BY updated_at DESC
             LIMIT 10
           )`
      )
      .run(userId, userId);

    this.notifyMutated();
    return this.countWebPushSubscriptions(userId);
  }

  public listWebPushSubscriptions(userId: string): Array<{
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent: string;
    updatedAt: string;
  }> {
    const rows = this.db
      .prepare(
        `SELECT endpoint, p256dh, auth, user_agent, updated_at
         FROM web_push_subscriptions
         WHERE user_id = ?
         ORDER BY updated_at DESC
         LIMIT 10`
      )
      .all(userId) as Array<{
      endpoint: string;
      p256dh: string;
      auth: string;
      user_agent: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      endpoint: String(r.endpoint),
      p256dh: String(r.p256dh),
      auth: String(r.auth),
      userAgent: String(r.user_agent ?? ''),
      updatedAt: String(r.updated_at),
    }));
  }

  public deleteWebPushSubscription(userId: string, endpoint: string): boolean {
    const info = this.db
      .prepare('DELETE FROM web_push_subscriptions WHERE user_id = ? AND endpoint = ?')
      .run(userId, endpoint);
    if (info.changes > 0) this.notifyMutated();
    return info.changes > 0;
  }

  public countWebPushSubscriptions(userId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM web_push_subscriptions WHERE user_id = ?')
      .get(userId) as { count?: number } | undefined;
    return Number(row?.count ?? 0);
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

  public deleteTelegramTopic(
    chatId: string,
    topicKey: string,
    expectedThreadId?: number
  ): void {
    const res =
      typeof expectedThreadId === 'number' && Number.isInteger(expectedThreadId) && expectedThreadId > 0
        ? this.db
            .prepare(
              'DELETE FROM telegram_topics WHERE chat_id = ? AND topic_key = ? AND thread_id = ?'
            )
            .run(chatId.trim(), topicKey.trim(), expectedThreadId)
        : this.db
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
      environment?: 'mainnet' | 'demo' | 'testnet';
      accountSlot?: BybitAccountSlot;
    }
  ): {
    apiKeyMask: string;
    testnet: boolean;
    environment: 'mainnet' | 'demo' | 'testnet';
    updatedAt: string;
  } {
    const slot = normalizeBybitAccountSlot(input.accountSlot);
    const now = new Date().toISOString();
    const environment: 'mainnet' | 'demo' | 'testnet' =
      input.environment === 'demo' || input.environment === 'testnet' || input.environment === 'mainnet'
        ? input.environment
        : input.testnet
          ? 'testnet'
          : 'mainnet';
    const testnet = environment === 'testnet' || (environment !== 'mainnet' && input.testnet);

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO bybit_trade_accounts (user_id, account_slot, api_key_enc, api_secret_enc, api_key_mask, testnet, environment, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id, account_slot) DO UPDATE SET
             api_key_enc = excluded.api_key_enc,
             api_secret_enc = excluded.api_secret_enc,
             api_key_mask = excluded.api_key_mask,
             testnet = excluded.testnet,
             environment = excluded.environment,
             updated_at = excluded.updated_at`
        )
        .run(
          userId,
          slot,
          input.apiKeyEnc,
          input.apiSecretEnc,
          input.apiKeyMask,
          testnet ? 1 : 0,
          environment,
          now
        );

      if (slot === 'bybit_1') {
        this.db
          .prepare(
            `INSERT INTO bybit_trade_credentials (user_id, api_key_enc, api_secret_enc, api_key_mask, testnet, environment, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(user_id) DO UPDATE SET
               api_key_enc = excluded.api_key_enc,
               api_secret_enc = excluded.api_secret_enc,
               api_key_mask = excluded.api_key_mask,
               testnet = excluded.testnet,
               environment = excluded.environment,
               updated_at = excluded.updated_at`
          )
          .run(
            userId,
            input.apiKeyEnc,
            input.apiSecretEnc,
            input.apiKeyMask,
            testnet ? 1 : 0,
            environment,
            now
          );
      }
    });
    tx();
    this.notifyMutated();

    return {
      apiKeyMask: input.apiKeyMask,
      testnet,
      environment,
      updatedAt: now,
    };
  }

  public getTradeCredentials(
    userId: string,
    accountSlot: BybitAccountSlot = 'bybit_1'
  ): {
    apiKeyEnc: string;
    apiSecretEnc: string;
    apiKeyMask: string;
    testnet: boolean;
    environment: 'mainnet' | 'demo' | 'testnet';
    updatedAt: string;
  } | null {
    const slot = normalizeBybitAccountSlot(accountSlot);
    let row = this.db
      .prepare(
        'SELECT api_key_enc, api_secret_enc, api_key_mask, testnet, environment, updated_at FROM bybit_trade_accounts WHERE user_id = ? AND account_slot = ?'
      )
      .get(userId, slot) as
      | {
          api_key_enc: string;
          api_secret_enc: string;
          api_key_mask: string;
          testnet: number;
          environment?: string;
          updated_at: string;
        }
      | undefined;

    if (!row && slot === 'bybit_1') {
      row = this.db
        .prepare(
          'SELECT api_key_enc, api_secret_enc, api_key_mask, testnet, environment, updated_at FROM bybit_trade_credentials WHERE user_id = ?'
        )
        .get(userId) as
        | {
            api_key_enc: string;
            api_secret_enc: string;
            api_key_mask: string;
            testnet: number;
            environment?: string;
            updated_at: string;
          }
        | undefined;
    }

    if (!row) return null;
    const environment: 'mainnet' | 'demo' | 'testnet' =
      row.environment === 'demo' || row.environment === 'testnet' || row.environment === 'mainnet'
        ? row.environment
        : row.testnet
          ? 'testnet'
          : 'mainnet';
    return {
      apiKeyEnc: row.api_key_enc,
      apiSecretEnc: row.api_secret_enc,
      apiKeyMask: row.api_key_mask,
      testnet: environment === 'testnet' || Boolean(row.testnet),
      environment,
      updatedAt: row.updated_at,
    };
  }

  public deleteTradeCredentials(userId: string, accountSlot: BybitAccountSlot = 'bybit_1'): boolean {
    const slot = normalizeBybitAccountSlot(accountSlot);
    let changes = 0;
    const tx = this.db.transaction(() => {
      const res = this.db
        .prepare('DELETE FROM bybit_trade_accounts WHERE user_id = ? AND account_slot = ?')
        .run(userId, slot);
      changes += res.changes;
      if (slot === 'bybit_1') {
        const legacyRes = this.db
          .prepare('DELETE FROM bybit_trade_credentials WHERE user_id = ?')
          .run(userId);
        changes += legacyRes.changes;
      }
    });
    tx();
    if (changes > 0) this.notifyMutated();
    return changes > 0;
  }

  public getTradeAccountLabels(userId: string): Record<BybitAccountSlot, string> {
    const labels: Record<BybitAccountSlot, string> = {
      bybit_1: DEFAULT_BYBIT_ACCOUNT_NAMES.bybit_1,
      bybit_2: DEFAULT_BYBIT_ACCOUNT_NAMES.bybit_2,
    };
    const rows = this.db
      .prepare('SELECT account_slot, label FROM bybit_account_labels WHERE user_id = ?')
      .all(userId) as Array<{ account_slot: string; label: string }>;
    for (const row of rows) {
      const slot = normalizeBybitAccountSlot(row.account_slot);
      labels[slot] = sanitizeBybitAccountName(row.label, slot);
    }
    return labels;
  }

  public setTradeAccountLabel(
    userId: string,
    accountSlot: BybitAccountSlot,
    label: string
  ): string {
    const slot = normalizeBybitAccountSlot(accountSlot);
    const cleanLabel = sanitizeBybitAccountName(label, slot);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO bybit_account_labels (user_id, account_slot, label, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, account_slot) DO UPDATE SET
           label = excluded.label,
           updated_at = excluded.updated_at`
      )
      .run(userId, slot, cleanLabel, now);
    this.notifyMutated();
    return cleanLabel;
  }

  public listConnectedTradeCredentials(): Array<{
    userId: string;
    accountSlot: BybitAccountSlot;
    apiKeyEnc: string;
    apiSecretEnc: string;
    testnet: boolean;
    environment: 'mainnet' | 'demo' | 'testnet';
    accountName: string;
  }> {
    const out: Array<{
      userId: string;
      accountSlot: BybitAccountSlot;
      apiKeyEnc: string;
      apiSecretEnc: string;
      testnet: boolean;
      environment: 'mainnet' | 'demo' | 'testnet';
      accountName: string;
    }> = [];
    const seen = new Set<string>();
    const labelsCache = new Map<string, Record<BybitAccountSlot, string>>();
    const getLabels = (userId: string) => {
      let labels = labelsCache.get(userId);
      if (!labels) {
        labels = this.getTradeAccountLabels(userId);
        labelsCache.set(userId, labels);
      }
      return labels;
    };

    const normalizeRow = (r: {
      user_id: string;
      account_slot: string;
      api_key_enc: string;
      api_secret_enc: string;
      testnet: number;
      environment?: string;
    }) => {
      const slot = normalizeBybitAccountSlot(r.account_slot);
      const key = `${r.user_id}:${slot}`;
      if (seen.has(key)) return;
      seen.add(key);
      const environment: 'mainnet' | 'demo' | 'testnet' =
        r.environment === 'demo' || r.environment === 'testnet' || r.environment === 'mainnet'
          ? r.environment
          : r.testnet
            ? 'testnet'
            : 'mainnet';
      const labels = getLabels(r.user_id);
      out.push({
        userId: r.user_id,
        accountSlot: slot,
        apiKeyEnc: r.api_key_enc,
        apiSecretEnc: r.api_secret_enc,
        testnet: environment === 'testnet' || Boolean(r.testnet),
        environment,
        accountName: labels[slot],
      });
    };

    const accountRows = this.db
      .prepare(
        'SELECT user_id, account_slot, api_key_enc, api_secret_enc, testnet, environment FROM bybit_trade_accounts'
      )
      .all() as Array<{
      user_id: string;
      account_slot: string;
      api_key_enc: string;
      api_secret_enc: string;
      testnet: number;
      environment?: string;
    }>;
    for (const row of accountRows) {
      normalizeRow(row);
    }

    const legacyRows = this.db
      .prepare(
        "SELECT user_id, 'bybit_1' AS account_slot, api_key_enc, api_secret_enc, testnet, environment FROM bybit_trade_credentials"
      )
      .all() as Array<{
      user_id: string;
      account_slot: string;
      api_key_enc: string;
      api_secret_enc: string;
      testnet: number;
      environment?: string;
    }>;
    for (const row of legacyRows) {
      normalizeRow(row);
    }

    return out;
  }

  public getFirstUserId(): string | null {
    const row = this.db
      .prepare('SELECT id FROM users ORDER BY created_at ASC LIMIT 1')
      .get() as { id?: string } | undefined;
    return row?.id ? String(row.id) : null;
  }

  public hasAnyUsers(): boolean {
    const row = this.db.prepare('SELECT 1 AS found FROM users LIMIT 1').get() as
      | { found?: number }
      | undefined;
    return Boolean(row?.found);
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

  public listActivePaperAccounts(): Array<{
    userId: string;
    state: PaperAccountState;
    updatedAt: number;
  }> {
    const rows = this.db
      .prepare('SELECT user_id, state_json, updated_at FROM user_paper_accounts')
      .all() as Array<{ user_id: string; state_json: string; updated_at: number }>;

    const active: Array<{ userId: string; state: PaperAccountState; updatedAt: number }> = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.state_json) as PaperAccountState;
        if (!parsed || typeof parsed !== 'object') continue;
        const ordersCount = Array.isArray(parsed.orders) ? parsed.orders.length : 0;
        const positionsCount = Array.isArray(parsed.positions) ? parsed.positions.length : 0;
        if (ordersCount === 0 && positionsCount === 0) continue;
        const updatedAt = Number(row.updated_at) || Date.now();
        active.push({
          userId: row.user_id,
          state: {
            ...parsed,
            updatedAt,
          },
          updatedAt,
        });
      } catch {
        // Ignore corrupt JSON rows
      }
    }
    return active;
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
      executions: Array.isArray(state.executions) ? state.executions.slice(0, 200) : [],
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

  public createAiTradeRule(
    userId: string,
    input: Omit<AiTradeRuleRecord, 'id' | 'userId' | 'createdAt' | 'updatedAt'> & { id?: string }
  ): AiTradeRuleRecord {
    const nowIso = new Date().toISOString();
    const record: AiTradeRuleRecord = {
      ...input,
      id: input.id ?? randomUUID(),
      userId,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.db
      .prepare(
        `INSERT INTO ai_trade_rules (
          id, user_id, symbol, timeframe, account, account_label, payload_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        userId,
        record.symbol,
        record.timeframe,
        record.account,
        record.accountLabel,
        JSON.stringify(record),
        record.status,
        record.createdAt,
        record.updatedAt
      );
    this.notifyMutated();
    return record;
  }

  private parseAiTradeRuleRow(row: {
    id: string;
    user_id: string;
    payload_json: string;
    status: string;
    created_at: string;
    updated_at: string;
  }): AiTradeRuleRecord | null {
    try {
      const parsed = JSON.parse(row.payload_json) as AiTradeRuleRecord;
      if (!parsed || typeof parsed !== 'object') return null;
      return {
        ...parsed,
        id: row.id,
        userId: row.user_id,
        status: row.status as AiTradeRuleStatus,
        createdAt: parsed.createdAt || row.created_at,
        updatedAt: row.updated_at,
      };
    } catch {
      return null;
    }
  }

  public listAiTradeRules(userId: string): AiTradeRuleRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, user_id, payload_json, status, created_at, updated_at
         FROM ai_trade_rules
         WHERE user_id = ?
         ORDER BY created_at DESC
         LIMIT 100`
      )
      .all(userId) as Array<{
      id: string;
      user_id: string;
      payload_json: string;
      status: string;
      created_at: string;
      updated_at: string;
    }>;

    const out: AiTradeRuleRecord[] = [];
    for (const row of rows) {
      const parsed = this.parseAiTradeRuleRow(row);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  public listActiveAiTradeRules(): AiTradeRuleRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, user_id, payload_json, status, created_at, updated_at
         FROM ai_trade_rules
         WHERE status IN ('waiting_tap', 'waiting_trigger')
         ORDER BY created_at ASC`
      )
      .all() as Array<{
      id: string;
      user_id: string;
      payload_json: string;
      status: string;
      created_at: string;
      updated_at: string;
    }>;

    const out: AiTradeRuleRecord[] = [];
    for (const row of rows) {
      const parsed = this.parseAiTradeRuleRow(row);
      if (parsed) out.push(parsed);
    }
    return out;
  }

  public getAiTradeRule(userId: string, ruleId: string): AiTradeRuleRecord | null {
    const row = this.db
      .prepare(
        `SELECT id, user_id, payload_json, status, created_at, updated_at
         FROM ai_trade_rules
         WHERE id = ? AND user_id = ?`
      )
      .get(ruleId, userId) as
      | {
          id: string;
          user_id: string;
          payload_json: string;
          status: string;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    return row ? this.parseAiTradeRuleRow(row) : null;
  }

  public updateAiTradeRule(
    ruleId: string,
    patch: Partial<AiTradeRuleRecord>,
    userId?: string
  ): AiTradeRuleRecord | null {
    const row = (
      userId
        ? this.db
            .prepare(
              `SELECT id, user_id, payload_json, status, created_at, updated_at
               FROM ai_trade_rules WHERE id = ? AND user_id = ?`
            )
            .get(ruleId, userId)
        : this.db
            .prepare(
              `SELECT id, user_id, payload_json, status, created_at, updated_at
               FROM ai_trade_rules WHERE id = ?`
            )
            .get(ruleId)
    ) as
      | {
          id: string;
          user_id: string;
          payload_json: string;
          status: string;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    const current = this.parseAiTradeRuleRow(row);
    if (!current) return null;

    const nowIso = new Date().toISOString();
    const next: AiTradeRuleRecord = {
      ...current,
      ...patch,
      id: current.id,
      userId: current.userId,
      createdAt: current.createdAt,
      updatedAt: nowIso,
    };

    const sql = userId
      ? `UPDATE ai_trade_rules
         SET symbol = ?, timeframe = ?, account = ?, account_label = ?, payload_json = ?, status = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`
      : `UPDATE ai_trade_rules
         SET symbol = ?, timeframe = ?, account = ?, account_label = ?, payload_json = ?, status = ?, updated_at = ?
         WHERE id = ?`;
    const params = userId
      ? [
          next.symbol,
          next.timeframe,
          next.account,
          next.accountLabel,
          JSON.stringify(next),
          next.status,
          next.updatedAt,
          next.id,
          next.userId,
        ]
      : [
          next.symbol,
          next.timeframe,
          next.account,
          next.accountLabel,
          JSON.stringify(next),
          next.status,
          next.updatedAt,
          next.id,
        ];
    this.db.prepare(sql).run(...params);
    this.notifyMutated();
    return next;
  }

  public claimAiTradeRuleForExecution(
    ruleId: string,
    allowedStatuses: ReadonlyArray<AiTradeRuleStatus>
  ): AiTradeRuleRecord | null {
    const tx = this.db.transaction((): AiTradeRuleRecord | null => {
      const row = this.db
        .prepare(
          `SELECT id, user_id, payload_json, status, created_at, updated_at
           FROM ai_trade_rules
           WHERE id = ?`
        )
        .get(ruleId) as
        | {
            id: string;
            user_id: string;
            payload_json: string;
            status: string;
            created_at: string;
            updated_at: string;
          }
        | undefined;
      if (!row) return null;
      const current = this.parseAiTradeRuleRow(row);
      if (!current || !allowedStatuses.includes(current.status)) {
        return null;
      }
      const nowIso = new Date().toISOString();
      const next: AiTradeRuleRecord = {
        ...current,
        status: 'executing',
        updatedAt: nowIso,
      };
      const info = this.db
        .prepare(
          `UPDATE ai_trade_rules
           SET status = 'executing', payload_json = ?, updated_at = ?
           WHERE id = ? AND status = ?`
        )
        .run(JSON.stringify(next), nowIso, ruleId, current.status);
      return info.changes === 1 ? next : null;
    });
    const claimed = tx();
    if (claimed) this.notifyMutated();
    return claimed;
  }

  public failStaleExecutingAiTradeRules(): number {
    const rows = this.db
      .prepare(
        `SELECT id, user_id, payload_json, status, created_at, updated_at
         FROM ai_trade_rules
         WHERE status = 'executing'`
      )
      .all() as Array<{
      id: string;
      user_id: string;
      payload_json: string;
      status: string;
      created_at: string;
      updated_at: string;
    }>;

    let count = 0;
    for (const row of rows) {
      const parsed = this.parseAiTradeRuleRow(row);
      if (!parsed) continue;
      this.updateAiTradeRule(parsed.id, {
        status: 'failed',
        errorMessage: 'Execution interrupted by server restart; check exchange/paper position before re-arming.',
      });
      count += 1;
    }
    return count;
  }

  public deleteAiTradeRule(userId: string, ruleId: string): boolean {
    const info = this.db
      .prepare('DELETE FROM ai_trade_rules WHERE id = ? AND user_id = ?')
      .run(ruleId, userId);
    if (info.changes > 0) this.notifyMutated();
    return info.changes > 0;
  }

  public countUsers(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM users').get() as
      | { count?: number }
      | undefined;
    return Number(row?.count ?? 0);
  }

  public close(): void {
    this.db.close();
  }
}
