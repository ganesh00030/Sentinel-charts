import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  CFT_LIVE_ACCOUNT_PRESETS,
  DEFAULT_BYBIT_ACCOUNT_NAMES,
  DEFAULT_WATCHLIST_SYMBOLS,
  normalizeBybitAccountSlot,
  normalizeTrendlineGeometry,
  sanitizeBybitAccountName,
  upgradeDefaultWatchlistSymbolsIfNeeded,
  type AccountDailyStateRecord,
  type AlertLogRecord,
  type AlertRuleRecord,
  type AlertTriggerFrequency,
  type AnalysisNoteRecord,
  type AutoTradeAuditEventType,
  type AutoTradeAuditLog,
  type AutoTradeExecutionMode,
  type AutoTradeOrderRecord,
  type AutoTradeOrderStatus,
  type AutoTradeSettings,
  type AutoTradeTpMode,
  type AutoTradeWatchlistOverride,
  type BybitAccountSlot,
  type ChartLayoutRecord,
  type DrawingRecord,
  type ExchangeAccountGuardConfig,
  type ExecutionAuditLogRecord,
  type PaperAccountState,
  type PropGuardAuditAction,
  type PropGuardRoutingMode,
  type SmcSentinelAlertRule,
  type SymbolExecutionLockRecord,
  type TrendlineAlertGeometry,
  type UpdateExchangeAccountGuardInput,
  type UserProfile,
} from '../../shared/types.ts';
import {
  DEFAULT_ALERTS_WATCHLIST,
  DEFAULT_SMC_SENTINEL_RULES,
  SMC_JSON_REPLACEMENT_EPOCH,
  dedupeSmcSentinelRules,
} from '../../src/lib/smcSentinelConfig.ts';
import {
  MAX_PAPER_EXECUTIONS,
  MAX_PAPER_HISTORY,
  dedupePaperExecutions,
  sanitizeCancelledOrderIds,
} from '../../src/lib/paperTrading.ts';

export interface DbUserRow {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  created_at: string;
  token_version: number;
}

const VALID_WATCHLIST_SYMBOL_RE = /^(CRYPTOCAP:USDT\.D|[A-Z0-9]{3,24})$/;

function sanitizeWatchlistSymbols(raw: unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const sym = item.trim().toUpperCase();
    if (!VALID_WATCHLIST_SYMBOL_RE.test(sym) || seen.has(sym)) continue;
    seen.add(sym);
    out.push(sym);
    if (out.length >= 200) break;
  }
  return out;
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
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        token_version INTEGER NOT NULL DEFAULT 0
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

      CREATE TABLE IF NOT EXISTS user_vela_drawings (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        drawings_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        source_client_id TEXT
      );

      CREATE TABLE IF NOT EXISTS user_auto_trade_state (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        config_json TEXT NOT NULL,
        logs_json TEXT NOT NULL DEFAULT '[]',
        updated_at INTEGER NOT NULL DEFAULT 0,
        source_client_id TEXT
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

      CREATE TABLE IF NOT EXISTS auto_trade_settings (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        enabled INTEGER NOT NULL DEFAULT 0,
        execution_mode TEXT NOT NULL DEFAULT 'paper',
        risk_pct REAL NOT NULL DEFAULT 1.0,
        atr_period INTEGER NOT NULL DEFAULT 14,
        atr_multiplier REAL NOT NULL DEFAULT 1.0,
        tp_mode TEXT NOT NULL DEFAULT 'fixed_rr',
        fixed_rr_ratio REAL NOT NULL DEFAULT 2.1,
        breakeven_trigger_r REAL NOT NULL DEFAULT 1.0,
        trailing_enabled INTEGER NOT NULL DEFAULT 1,
        trailing_activation_r REAL NOT NULL DEFAULT 2.0,
        trailing_callback_r REAL NOT NULL DEFAULT 1.0,
        paper_fee_bps REAL NOT NULL DEFAULT 5.5,
        paper_slippage_bps REAL NOT NULL DEFAULT 2.0,
        leverage INTEGER NOT NULL DEFAULT 10,
        max_concurrent_positions INTEGER NOT NULL DEFAULT 3,
        max_leverage_cap INTEGER NOT NULL DEFAULT 20,
        max_slippage_bps REAL NOT NULL DEFAULT 15.0,
        max_spread_bps REAL NOT NULL DEFAULT 15.0,
        daily_drawdown_limit_pct REAL NOT NULL DEFAULT 3.0,
        max_consecutive_losses INTEGER NOT NULL DEFAULT 3,
        circuit_breaker_paused INTEGER NOT NULL DEFAULT 0,
        circuit_breaker_reason TEXT,
        circuit_breaker_paused_at TEXT,
        allowed_events_json TEXT NOT NULL,
        allowed_timeframes_json TEXT NOT NULL,
        cooldown_minutes INTEGER NOT NULL DEFAULT 15,
        ignore_test_alerts INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE TABLE IF NOT EXISTS auto_trade_watchlist (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        symbol TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        risk_pct_override REAL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (user_id, symbol)
      );

      CREATE TABLE IF NOT EXISTS auto_trade_orders (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        smc_event_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL UNIQUE,
        symbol TEXT NOT NULL,
        side TEXT NOT NULL,
        timeframe TEXT NOT NULL,
        mode TEXT NOT NULL,
        status TEXT NOT NULL,
        broker_order_id TEXT,
        entry_price REAL NOT NULL,
        actual_fill_price REAL,
        slippage_bps REAL,
        stop_loss REAL NOT NULL,
        take_profit REAL,
        qty REAL NOT NULL,
        filled_qty REAL NOT NULL DEFAULT 0,
        risk_pct REAL NOT NULL,
        risk_usd REAL NOT NULL,
        atr_value REAL,
        internal_swing_price REAL,
        opposing_swing_price REAL,
        fees_usd REAL NOT NULL DEFAULT 0,
        realized_pnl_usd REAL,
        broker_response_json TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_auto_trade_orders_user ON auto_trade_orders(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_auto_trade_orders_status ON auto_trade_orders(status, symbol);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_auto_trade_orders_event_sym ON auto_trade_orders(user_id, smc_event_id, symbol);

      CREATE TABLE IF NOT EXISTS auto_trade_execution_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        smc_event_id TEXT NOT NULL,
        order_id TEXT,
        symbol TEXT NOT NULL,
        side TEXT,
        timeframe TEXT,
        mode TEXT NOT NULL,
        event_type TEXT NOT NULL,
        internal_swing_price REAL,
        atr_value REAL,
        atr_multiplier REAL,
        risk_pct_applied REAL,
        entry_price REAL,
        actual_fill_price REAL,
        slippage_bps REAL,
        stop_loss REAL,
        take_profit REAL,
        qty REAL,
        broker_response_json TEXT,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_auto_trade_logs_user ON auto_trade_execution_logs(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_auto_trade_logs_event ON auto_trade_execution_logs(smc_event_id);

      -- Multi-Account Prop-Firm Drawdown & Execution Guard (bybit_1 & bybit_2 ONLY; excludes PAPER)
      CREATE TABLE IF NOT EXISTS exchange_accounts (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL CHECK(account_id IN ('bybit_1', 'bybit_2')),
        label TEXT NOT NULL,
        is_enabled INTEGER NOT NULL DEFAULT 1,
        starting_balance_usdt REAL NOT NULL DEFAULT 10000,
        daily_dd_limit_usdt REAL,
        daily_dd_limit_pct REAL DEFAULT 5.0,
        overall_dd_floor_usdt REAL,
        profit_target_usdt REAL,
        profit_target_pct REAL,
        risk_pct_override REAL,
        daily_reset_cutoff_utc TEXT NOT NULL DEFAULT '00:05',
        routing_mode TEXT NOT NULL DEFAULT 'ROTATE_ALTERNATING' CHECK(routing_mode IN ('ALLOW_BOTH_COPY', 'ROTATE_ALTERNATING', 'PRIMARY_ONLY')),
        primary_account_id TEXT NOT NULL DEFAULT 'bybit_1' CHECK(primary_account_id IN ('bybit_1', 'bybit_2')),
        flatten_on_breach INTEGER NOT NULL DEFAULT 0,
        is_locked INTEGER NOT NULL DEFAULT 0,
        lock_reason TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (user_id, account_id)
      );

      CREATE TABLE IF NOT EXISTS account_daily_state (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL CHECK(account_id IN ('bybit_1', 'bybit_2')),
        trading_date TEXT NOT NULL,
        start_of_day_equity REAL NOT NULL DEFAULT 0,
        current_equity REAL NOT NULL DEFAULT 0,
        realized_pnl REAL NOT NULL DEFAULT 0,
        unrealized_pnl REAL NOT NULL DEFAULT 0,
        daily_dd_used_usdt REAL NOT NULL DEFAULT 0,
        is_daily_locked INTEGER NOT NULL DEFAULT 0,
        is_overall_locked INTEGER NOT NULL DEFAULT 0,
        is_target_reached INTEGER NOT NULL DEFAULT 0,
        soft_warning_sent_at TEXT,
        target_alert_sent_at TEXT,
        lock_alert_sent_at TEXT,
        locked_at TEXT,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (user_id, account_id, trading_date)
      );
      CREATE INDEX IF NOT EXISTS idx_account_daily_state_lookup ON account_daily_state(user_id, account_id, trading_date DESC);

      CREATE TABLE IF NOT EXISTS symbol_execution_locks (
        symbol TEXT NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        owner_account_id TEXT NOT NULL CHECK(owner_account_id IN ('bybit_1', 'bybit_2')),
        smc_event_id TEXT,
        locked_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (user_id, symbol)
      );
      CREATE INDEX IF NOT EXISTS idx_symbol_execution_locks_user ON symbol_execution_locks(user_id, owner_account_id);

      CREATE TABLE IF NOT EXISTS execution_audit_logs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL,
        symbol TEXT,
        side TEXT,
        smc_event_id TEXT,
        action TEXT NOT NULL,
        reason TEXT NOT NULL,
        details_json TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_execution_audit_logs_user ON execution_audit_logs(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_execution_audit_logs_sym ON execution_audit_logs(user_id, symbol, created_at DESC);

      CREATE TABLE IF NOT EXISTS prop_guard_rotation_state (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        last_assigned_account_id TEXT CHECK(last_assigned_account_id IN ('bybit_1', 'bybit_2')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    // Upgrade untouched legacy placeholder rows to verified CFT Live Stage rules
    const cftMigrateNow = new Date().toISOString();
    const b1Preset = CFT_LIVE_ACCOUNT_PRESETS.bybit_1;
    const b2Preset = CFT_LIVE_ACCOUNT_PRESETS.bybit_2;
    this.db
      .prepare(
        `UPDATE exchange_accounts
         SET starting_balance_usdt = ?,
             daily_dd_limit_usdt = ?,
             daily_dd_limit_pct = ?,
             overall_dd_floor_usdt = ?,
             profit_target_usdt = ?,
             profit_target_pct = ?,
             daily_reset_cutoff_utc = ?,
             updated_at = ?
         WHERE account_id = 'bybit_1'
           AND starting_balance_usdt = 10000
           AND daily_dd_limit_usdt IS NULL
           AND daily_dd_limit_pct = 5.0
           AND overall_dd_floor_usdt = 9000
           AND profit_target_usdt IS NULL
           AND profit_target_pct = 10.0
           AND daily_reset_cutoff_utc = '00:00'`
      )
      .run(
        b1Preset.startingBalanceUsdt,
        b1Preset.dailyDdLimitUsdt,
        b1Preset.dailyDdLimitPct,
        b1Preset.overallDdFloorUsdt,
        b1Preset.profitTargetUsdt,
        b1Preset.profitTargetPct,
        b1Preset.dailyResetCutoffUtc,
        cftMigrateNow
      );
    this.db
      .prepare(
        `UPDATE exchange_accounts
         SET starting_balance_usdt = ?,
             daily_dd_limit_usdt = ?,
             daily_dd_limit_pct = ?,
             overall_dd_floor_usdt = ?,
             profit_target_usdt = ?,
             profit_target_pct = ?,
             daily_reset_cutoff_utc = ?,
             updated_at = ?
         WHERE account_id = 'bybit_2'
           AND starting_balance_usdt = 10000
           AND daily_dd_limit_usdt IS NULL
           AND daily_dd_limit_pct = 5.0
           AND overall_dd_floor_usdt = 9000
           AND profit_target_usdt IS NULL
           AND profit_target_pct = 10.0
           AND daily_reset_cutoff_utc = '00:00'`
      )
      .run(
        b2Preset.startingBalanceUsdt,
        b2Preset.dailyDdLimitUsdt,
        b2Preset.dailyDdLimitPct,
        b2Preset.overallDdFloorUsdt,
        b2Preset.profitTargetUsdt,
        b2Preset.profitTargetPct,
        b2Preset.dailyResetCutoffUtc,
        cftMigrateNow
      );

    // Non-destructive column migration for existing SQLite databases
    const layoutCols = this.db.prepare('PRAGMA table_info(chart_layouts)').all() as Array<{ name: string }>;
    if (!layoutCols.some((c) => c.name === 'updated_at_ms')) {
      this.db.exec('ALTER TABLE chart_layouts ADD COLUMN updated_at_ms INTEGER NOT NULL DEFAULT 0');
    }
    const userCols = this.db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
    if (!userCols.some((c) => c.name === 'token_version')) {
      this.db.exec('ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0');
    }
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
    const smcLogCols = this.db.prepare('PRAGMA table_info(smc_event_logs)').all() as Array<{ name: string }>;
    if (!smcLogCols.some((c) => c.name === 'meta_json')) {
      this.db.exec('ALTER TABLE smc_event_logs ADD COLUMN meta_json TEXT');
    }
    const velaDrawingCols = this.db
      .prepare('PRAGMA table_info(user_vela_drawings)')
      .all() as Array<{ name: string }>;
    if (!velaDrawingCols.some((c) => c.name === 'source_client_id')) {
      this.db.exec('ALTER TABLE user_vela_drawings ADD COLUMN source_client_id TEXT');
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

    // Migrate legacy symbol_execution_locks (PRIMARY KEY symbol) to per-user (user_id, symbol)
    const lockCols = this.db
      .prepare('PRAGMA table_info(symbol_execution_locks)')
      .all() as Array<{ name: string; pk: number }>;
    const userIdPkCol = lockCols.find((c) => c.name === 'user_id');
    if (lockCols.length > 0 && (!userIdPkCol || userIdPkCol.pk === 0)) {
      const migrateLocksTx = this.db.transaction(() => {
        this.db.exec(`
          CREATE TABLE symbol_execution_locks_new (
            symbol TEXT NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            owner_account_id TEXT NOT NULL CHECK(owner_account_id IN ('bybit_1', 'bybit_2')),
            smc_event_id TEXT,
            locked_at TEXT NOT NULL DEFAULT (datetime('now')),
            PRIMARY KEY (user_id, symbol)
          );
          INSERT OR IGNORE INTO symbol_execution_locks_new (
            symbol, user_id, owner_account_id, smc_event_id, locked_at
          )
          SELECT symbol, user_id, owner_account_id, smc_event_id, locked_at
          FROM symbol_execution_locks;
          DROP TABLE symbol_execution_locks;
          ALTER TABLE symbol_execution_locks_new RENAME TO symbol_execution_locks;
          CREATE INDEX IF NOT EXISTS idx_symbol_execution_locks_user ON symbol_execution_locks(user_id, owner_account_id);
        `);
      });
      migrateLocksTx();
    }

    // One-time strict replacement of legacy/duplicate SMC rules & watchlist with the canonical JSON backup
    const smcEpochRow = this.db
      .prepare("SELECT value FROM app_settings WHERE key = 'smc_json_replace_epoch'")
      .get() as { value: string } | undefined;
    if (smcEpochRow?.value !== SMC_JSON_REPLACEMENT_EPOCH) {
      const now = new Date().toISOString();
      const canonicalRulesJson = JSON.stringify(DEFAULT_SMC_SENTINEL_RULES);
      const canonicalWatchlistJson = JSON.stringify(DEFAULT_ALERTS_WATCHLIST);
      const tx = this.db.transaction(() => {
        this.db
          .prepare('UPDATE smc_event_configs SET rules_json = ?, watchlist_json = ?, updated_at = ?')
          .run(canonicalRulesJson, canonicalWatchlistJson, now);
        this.db
          .prepare(
            `INSERT INTO app_settings (key, value, updated_at)
             VALUES ('smc_json_replace_epoch', ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
          )
          .run(SMC_JSON_REPLACEMENT_EPOCH, now);
      });
      tx();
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
      tokenVersion: 0,
    };
  }

  public findUserByEmail(email: string): DbUserRow | undefined {
    return this.db
      .prepare(
        'SELECT id, email, display_name, password_hash, created_at, token_version FROM users WHERE email = ?'
      )
      .get(email.trim().toLowerCase()) as DbUserRow | undefined;
  }

  public findUserById(userId: string): UserProfile | undefined {
    const row = this.db
      .prepare(
        'SELECT id, email, display_name, created_at, token_version FROM users WHERE id = ?'
      )
      .get(userId) as Omit<DbUserRow, 'password_hash'> | undefined;
    if (!row) return undefined;
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      createdAt: row.created_at,
      tokenVersion: Number(row.token_version ?? 0) || 0,
    };
  }

  public updateUserPassword(userId: string, passwordHash: string, bumpTokenVersion = true): boolean {
    const stmt = bumpTokenVersion
      ? 'UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?'
      : 'UPDATE users SET password_hash = ? WHERE id = ?';
    const result = this.db.prepare(stmt).run(passwordHash, userId);
    if (result.changes > 0) {
      this.notifyMutated();
      return true;
    }
    return false;
  }

  public bumpUserTokenVersion(userId: string): number | null {
    const result = this.db
      .prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?')
      .run(userId);
    if (result.changes === 0) return null;
    this.notifyMutated();
    const row = this.db
      .prepare('SELECT token_version FROM users WHERE id = ?')
      .get(userId) as { token_version: number } | undefined;
    return row ? Number(row.token_version ?? 0) || 0 : null;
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
        const sanitized = sanitizeWatchlistSymbols(parsed);
        const upgraded = upgradeDefaultWatchlistSymbolsIfNeeded(sanitized);
        if (upgraded.upgraded) {
          return this.saveWatchlist(userId, upgraded.symbols);
        }
        return {
          symbols: sanitized,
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
    const deduped = sanitizeWatchlistSymbols(symbols);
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
        'SELECT id, name, layout_type, config_json, updated_at, updated_at_ms FROM chart_layouts WHERE user_id = ? ORDER BY updated_at_ms DESC, updated_at DESC'
      )
      .all(userId) as Array<{
      id: string;
      name: string;
      layout_type: ChartLayoutRecord['layoutType'];
      config_json: string;
      updated_at: string;
      updated_at_ms?: number;
    }>;

    return rows.map((r) => {
      const parsedIso = Date.parse(r.updated_at);
      const ms =
        typeof r.updated_at_ms === 'number' && Number.isFinite(r.updated_at_ms) && r.updated_at_ms > 0
          ? r.updated_at_ms
          : Number.isFinite(parsedIso) && parsedIso > 0
            ? parsedIso
            : undefined;
      return {
        id: r.id,
        name: r.name,
        layoutType: r.layout_type,
        configJson: r.config_json,
        updatedAt: r.updated_at,
        ...(ms ? { updatedAtMs: ms } : {}),
      };
    });
  }

  public upsertLayout(
    userId: string,
    input: {
      id?: string;
      name: string;
      layoutType: ChartLayoutRecord['layoutType'];
      configJson: string;
      updatedAtMs?: number;
    }
  ): ChartLayoutRecord {
    let id = input.id ?? randomUUID();
    const now = new Date().toISOString();
    let existing = this.db
      .prepare('SELECT user_id, updated_at_ms FROM chart_layouts WHERE id = ?')
      .get(id) as { user_id: string; updated_at_ms?: number } | undefined;

    // Legacy clients sent a shared literal 'default-workstation' ID for every user.
    // Namespace it per user whenever it doesn't already belong to this user so multiple
    // accounts can each save their own default layout without hitting a 403 collision.
    if (id === 'default-workstation' && (!existing || existing.user_id !== userId)) {
      id = `default-workstation:${userId}`;
      existing = this.db
        .prepare('SELECT user_id, updated_at_ms FROM chart_layouts WHERE id = ?')
        .get(id) as { user_id: string; updated_at_ms?: number } | undefined;
    }

    if (existing && existing.user_id !== userId) {
      throw new Error('FORBIDDEN_RESOURCE');
    }

    const incomingTs =
      typeof input.updatedAtMs === 'number' && Number.isFinite(input.updatedAtMs) && input.updatedAtMs > 0
        ? Math.round(input.updatedAtMs)
        : Date.now();
    const prevTs =
      typeof existing?.updated_at_ms === 'number' &&
      Number.isFinite(existing.updated_at_ms) &&
      existing.updated_at_ms > 0
        ? existing.updated_at_ms
        : 0;
    const nextTs = prevTs > 0 ? Math.max(incomingTs, prevTs + 1) : incomingTs;

    this.db
      .prepare(
        `INSERT INTO chart_layouts (id, user_id, name, layout_type, config_json, updated_at, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, layout_type = excluded.layout_type, config_json = excluded.config_json, updated_at = excluded.updated_at, updated_at_ms = excluded.updated_at_ms`
      )
      .run(id, userId, input.name, input.layoutType, input.configJson, now, nextTs);
    this.notifyMutated();

    return {
      id,
      name: input.name,
      layoutType: input.layoutType,
      configJson: input.configJson,
      updatedAt: now,
      updatedAtMs: nextTs,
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
      id?: string;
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
    const requestedId =
      typeof input.id === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(input.id.trim())
        ? input.id.trim()
        : null;
    if (requestedId) {
      const existingRow = this.db
        .prepare(
          'SELECT id, user_id, symbol, timeframe, condition_type, threshold_value, threshold_upper, trendline_json, note, channels_json, trigger_frequency, active, triggered_count, last_triggered_at, created_at FROM alert_rules WHERE id = ?'
        )
        .get(requestedId) as Record<string, unknown> | undefined;
      if (existingRow) {
        if (String(existingRow.user_id) !== userId) {
          throw new Error('FORBIDDEN_RESOURCE');
        }
        return this.mapAlertRow(existingRow);
      }
    }

    const id = requestedId ?? randomUUID();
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
    meta?: Partial<
      Pick<
        AlertLogRecord,
        | 'ruleName'
        | 'ruleIds'
        | 'eventIds'
        | 'timeframe'
        | 'direction'
        | 'symbols'
        | 'closeTimeMs'
        | 'pushRequested'
      >
    >;
  }): AlertLogRecord {
    const id = randomUUID();
    const now = new Date().toISOString();
    const channelsJson = JSON.stringify(input.deliveredChannels);
    const metaJson = input.meta ? JSON.stringify(input.meta) : null;

    this.db
      .prepare(
        `INSERT INTO smc_event_logs (id, rule_id, user_id, symbol, trigger_price, message, delivered_channels_json, meta_json, triggered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.ruleId,
        input.userId,
        input.symbol,
        input.triggerPrice,
        input.message,
        channelsJson,
        metaJson,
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
      ...(input.meta ?? {}),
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
    const dedupedRules = dedupeSmcSentinelRules(rules);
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
      .run(userId, JSON.stringify(dedupedRules), JSON.stringify(cleanWl), now);
    this.notifyMutated();
    return { rules: dedupedRules, watchlist: cleanWl, updatedAt: now };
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

  public listAlertLogs(userId: string, limit = 50): AlertLogRecord[] {
    const smcRulePushMap = new Map<string, boolean>();
    const smcConfig = this.getSmcEventConfig(userId);
    if (smcConfig && Array.isArray(smcConfig.rules)) {
      for (const rule of smcConfig.rules) {
        if (!rule || typeof rule.id !== 'string') continue;
        const rulePush =
          !Array.isArray(rule.channels) ||
          rule.channels.length === 0 ||
          rule.channels.includes('fcm');
        smcRulePushMap.set(rule.id, rulePush);
      }
    }

    const rows = this.db
      .prepare(
        `SELECT id, alert_id, symbol, trigger_price, message, note, delivered_channels_json, channels_json, meta_json, triggered_at, disarmed
         FROM (
           SELECT al.id, al.alert_id, al.symbol, al.trigger_price, al.message, al.note, al.delivered_channels_json, ar.channels_json, NULL AS meta_json, al.triggered_at,
                  CASE
                    WHEN ar.trigger_frequency = 'once' AND ar.active = 0 AND al.message NOT LIKE '[TEST]%' THEN 1
                    ELSE 0
                  END AS disarmed
           FROM alert_logs al
           LEFT JOIN alert_rules ar ON ar.id = al.alert_id AND ar.user_id = al.user_id
           WHERE al.user_id = ?
           UNION ALL
           SELECT id, rule_id AS alert_id, symbol, trigger_price, message, NULL AS note, delivered_channels_json, NULL AS channels_json, meta_json, triggered_at, 0 AS disarmed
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
      let parsedMeta: Partial<
        Pick<
          AlertLogRecord,
          | 'ruleName'
          | 'ruleIds'
          | 'eventIds'
          | 'timeframe'
          | 'direction'
          | 'symbols'
          | 'closeTimeMs'
          | 'pushRequested'
        >
      > = {};
      if (typeof r.meta_json === 'string' && r.meta_json.trim()) {
        try {
          const raw = JSON.parse(r.meta_json) as Record<string, unknown>;
          if (raw && typeof raw === 'object') {
            if (typeof raw.ruleName === 'string' && raw.ruleName.trim()) {
              parsedMeta.ruleName = raw.ruleName.trim();
            }
            if (Array.isArray(raw.ruleIds)) {
              parsedMeta.ruleIds = raw.ruleIds.map(String).filter(Boolean);
            }
            if (Array.isArray(raw.eventIds)) {
              parsedMeta.eventIds = raw.eventIds.map(String).filter(Boolean);
            }
            if (typeof raw.timeframe === 'string' && raw.timeframe.trim()) {
              parsedMeta.timeframe = raw.timeframe.trim();
            }
            if (raw.direction === 'bullish' || raw.direction === 'bearish') {
              parsedMeta.direction = raw.direction;
            }
            if (Array.isArray(raw.symbols)) {
              parsedMeta.symbols = raw.symbols.map(String).filter(Boolean);
            }
            if (typeof raw.closeTimeMs === 'number' && Number.isFinite(raw.closeTimeMs)) {
              parsedMeta.closeTimeMs = raw.closeTimeMs;
            }
            if (typeof raw.pushRequested === 'boolean') {
              parsedMeta.pushRequested = raw.pushRequested;
            }
          }
        } catch {
          parsedMeta = {};
        }
      }
      const alertId = String(r.alert_id);
      let pushRequested =
        parsedMeta.pushRequested !== undefined
          ? parsedMeta.pushRequested
          : deliveredChannels.includes('fcm') || deliveredChannels.includes('web_push');
      if (parsedMeta.pushRequested === undefined && !pushRequested) {
        if (typeof r.channels_json === 'string' && r.channels_json.trim()) {
          try {
            const ruleChans = JSON.parse(r.channels_json);
            if (Array.isArray(ruleChans) && ruleChans.length > 0) {
              pushRequested = ruleChans.map(String).includes('fcm');
            }
          } catch {
            // Keep default
          }
        } else if (smcRulePushMap.has(alertId)) {
          pushRequested = smcRulePushMap.get(alertId) ?? false;
        } else if (alertId === 'order_filled') {
          pushRequested = true;
        }
      }
      const isDisarmed = Number(r.disarmed) === 1;
      return {
        id: String(r.id),
        alertId,
        symbol: String(r.symbol),
        triggerPrice: Number(r.trigger_price),
        message: String(r.message),
        note: typeof r.note === 'string' && r.note.trim() ? r.note.trim() : null,
        deliveredChannels,
        ...parsedMeta,
        pushRequested,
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

  public getPaperAccount(
    userId: string
  ): { state: PaperAccountState; updatedAt: number; needsHealing?: boolean } | null {
    const row = this.db
      .prepare('SELECT state_json, updated_at FROM user_paper_accounts WHERE user_id = ?')
      .get(userId) as { state_json: string; updated_at: number } | undefined;
    if (!row) return null;
    try {
      const parsed = JSON.parse(row.state_json) as PaperAccountState;
      if (!parsed || typeof parsed !== 'object') return null;
      const updatedAt = Number(row.updated_at) || Date.now();
      const history = Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_PAPER_HISTORY) : [];
      const rawExecutions = Array.isArray(parsed.executions) ? parsed.executions : [];
      const executions = dedupePaperExecutions(rawExecutions, history, MAX_PAPER_EXECUTIONS);
      const needsHealing =
        rawExecutions.length !== executions.length ||
        rawExecutions.some((item, idx) => item?.id !== executions[idx]?.id);
      return {
        state: {
          ...parsed,
          history,
          executions,
          updatedAt,
        },
        updatedAt,
        ...(needsHealing ? { needsHealing: true } : {}),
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
        const history = Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_PAPER_HISTORY) : [];
        const rawExecutions = Array.isArray(parsed.executions) ? parsed.executions : [];
        const executions = dedupePaperExecutions(rawExecutions, history, MAX_PAPER_EXECUTIONS);
        active.push({
          userId: row.user_id,
          state: {
            ...parsed,
            history,
            executions,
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
    const cancelledOrderIds = sanitizeCancelledOrderIds(state.cancelledOrderIds);
    const resetAt =
      typeof state.resetAt === 'number' && Number.isFinite(state.resetAt) && state.resetAt > 0
        ? Math.round(state.resetAt)
        : undefined;
    const history = Array.isArray(state.history) ? state.history.slice(0, MAX_PAPER_HISTORY) : [];
    const rawExecutions = Array.isArray(state.executions) ? state.executions : [];
    const executions = dedupePaperExecutions(rawExecutions, history, MAX_PAPER_EXECUTIONS);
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
      history,
      executions,
      ...(cancelledOrderIds ? { cancelledOrderIds } : {}),
      ...(resetAt !== undefined ? { resetAt } : {}),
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

  public getVelaDrawingsSnapshot(
    userId: string
  ): { drawingsBySymbolJson: string; updatedAt: number; sourceClientId?: string } | null {
    const row = this.db
      .prepare('SELECT drawings_json, updated_at, source_client_id FROM user_vela_drawings WHERE user_id = ?')
      .get(userId) as
      | { drawings_json: string; updated_at: number; source_client_id?: string | null }
      | undefined;
    if (!row) return null;
    const sourceClientId =
      typeof row.source_client_id === 'string' && row.source_client_id.trim()
        ? row.source_client_id.trim()
        : undefined;
    return {
      drawingsBySymbolJson: String(row.drawings_json || '{}'),
      updatedAt: Number(row.updated_at) || 0,
      ...(sourceClientId ? { sourceClientId } : {}),
    };
  }

  public saveVelaDrawingsSnapshot(
    userId: string,
    drawingsBySymbolJson: string,
    updatedAt?: number,
    sourceClientId?: string
  ): { drawingsBySymbolJson: string; updatedAt: number; sourceClientId?: string } {
    const existing = this.getVelaDrawingsSnapshot(userId);
    const incomingTs =
      typeof updatedAt === 'number' && Number.isFinite(updatedAt) && updatedAt > 0
        ? Math.round(updatedAt)
        : Date.now();
    const nextTs = existing ? Math.max(incomingTs, existing.updatedAt + 1) : incomingTs;

    let mergedJson = drawingsBySymbolJson;
    if (existing) {
      try {
        const existingMap = JSON.parse(existing.drawingsBySymbolJson) as Record<string, unknown>;
        const incomingMap = JSON.parse(drawingsBySymbolJson) as Record<string, unknown>;
        if (
          existingMap &&
          typeof existingMap === 'object' &&
          !Array.isArray(existingMap) &&
          incomingMap &&
          typeof incomingMap === 'object' &&
          !Array.isArray(incomingMap)
        ) {
          const entryTs = (val: unknown): number => {
            if (!val || typeof val !== 'object' || Array.isArray(val)) return 0;
            const rec = val as { updatedAtMs?: unknown; deletedAtMs?: unknown };
            const u =
              typeof rec.updatedAtMs === 'number' && Number.isFinite(rec.updatedAtMs)
                ? rec.updatedAtMs
                : 0;
            const d =
              typeof rec.deletedAtMs === 'number' && Number.isFinite(rec.deletedAtMs)
                ? rec.deletedAtMs
                : 0;
            return Math.max(u, d);
          };
          const merged: Record<string, unknown> = {};
          const allKeys = new Set([
            ...Object.keys(existingMap).map((k) => k.trim().toUpperCase()),
            ...Object.keys(incomingMap).map((k) => k.trim().toUpperCase()),
          ]);
          const normExisting: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(existingMap)) {
            const sym = k.trim().toUpperCase();
            if (sym) normExisting[sym] = v;
          }
          const normIncoming: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(incomingMap)) {
            const sym = k.trim().toUpperCase();
            if (sym) normIncoming[sym] = v;
          }
          for (const sym of Array.from(allKeys).sort()) {
            if (!sym) continue;
            const exVal = normExisting[sym];
            const inVal = normIncoming[sym];
            if (exVal !== undefined && inVal === undefined) {
              merged[sym] = exVal;
            } else if (exVal === undefined && inVal !== undefined) {
              merged[sym] = inVal;
            } else if (exVal !== undefined && inVal !== undefined) {
              const exTs = entryTs(exVal);
              const inTs = entryTs(inVal);
              const exList =
                exVal && typeof exVal === 'object' && !Array.isArray(exVal) && Array.isArray((exVal as { drawings?: unknown }).drawings)
                  ? (exVal as { drawings: unknown[] }).drawings
                  : [];
              const inList =
                inVal && typeof inVal === 'object' && !Array.isArray(inVal) && Array.isArray((inVal as { drawings?: unknown }).drawings)
                  ? (inVal as { drawings: unknown[] }).drawings
                  : [];
              const inDeletedAt =
                inVal && typeof inVal === 'object' && !Array.isArray(inVal) && typeof (inVal as { deletedAtMs?: unknown }).deletedAtMs === 'number'
                  ? (inVal as { deletedAtMs: number }).deletedAtMs
                  : 0;
              const isEmptyNonTombstone = inList.length === 0 && !(Number.isFinite(inDeletedAt) && inDeletedAt > 0);
              if (exList.length > 0 && isEmptyNonTombstone) {
                merged[sym] = exVal;
              } else {
                merged[sym] = exTs > inTs ? exVal : inVal;
              }
            }
          }
          const serialized = JSON.stringify(merged);
          if (serialized.length <= 1_000_000) {
            mergedJson = serialized;
          }
        }
      } catch {
        mergedJson = drawingsBySymbolJson;
      }
    }

    const safeClientId =
      typeof sourceClientId === 'string' && sourceClientId.trim()
        ? sourceClientId.trim().slice(0, 80)
        : null;
    this.db
      .prepare(
        `INSERT INTO user_vela_drawings (user_id, drawings_json, updated_at, source_client_id)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           drawings_json = excluded.drawings_json,
           updated_at = excluded.updated_at,
           source_client_id = excluded.source_client_id`
      )
      .run(userId, mergedJson, nextTs, safeClientId);
    this.notifyMutated();
    return {
      drawingsBySymbolJson: mergedJson,
      updatedAt: nextTs,
      ...(safeClientId ? { sourceClientId: safeClientId } : {}),
    };
  }

  public getAutoTradeStateSnapshot(userId: string): {
    configJson: string;
    logsJson: string;
    updatedAt: number;
    sourceClientId?: string;
  } | null {
    const row = this.db
      .prepare(
        'SELECT config_json, logs_json, updated_at, source_client_id FROM user_auto_trade_state WHERE user_id = ?'
      )
      .get(userId) as
      | {
          config_json?: unknown;
          logs_json?: unknown;
          updated_at?: unknown;
          source_client_id?: unknown;
        }
      | undefined;
    if (!row || typeof row.config_json !== 'string') return null;
    const updatedAt = Number(row.updated_at);
    const sourceClientId =
      typeof row.source_client_id === 'string' && row.source_client_id.trim()
        ? row.source_client_id.trim()
        : undefined;
    return {
      configJson: row.config_json,
      logsJson: typeof row.logs_json === 'string' ? row.logs_json : '[]',
      updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
      ...(sourceClientId ? { sourceClientId } : {}),
    };
  }

  public saveAutoTradeStateSnapshot(
    userId: string,
    configJson: string,
    logsJson: string,
    updatedAtMs: number,
    sourceClientId?: string
  ): {
    configJson: string;
    logsJson: string;
    updatedAt: number;
    sourceClientId?: string;
    applied: boolean;
  } {
    const existing = this.getAutoTradeStateSnapshot(userId);
    const incomingTs =
      Number.isFinite(updatedAtMs) && updatedAtMs > 0 ? Math.round(updatedAtMs) : Date.now();

    // Reject stale writes so an older tab/device never disarms or overwrites a newer mobile/desktop arm state
    if (existing && incomingTs < existing.updatedAt) {
      return {
        ...existing,
        applied: false,
      };
    }

    const mergeLogsJson = (incomingRaw: string, existingRaw: string | undefined): string => {
      const parseList = (raw: string | undefined): Array<Record<string, unknown>> => {
        if (!raw) return [];
        try {
          const parsed = JSON.parse(raw);
          if (!Array.isArray(parsed)) return [];
          return parsed.filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === 'object' && !Array.isArray(item)
          );
        } catch {
          return [];
        }
      };
      const byKey = new Map<string, Record<string, unknown>>();
      // Incoming wins on colliding ID while preserving unique older/concurrent logs from existing
      for (const item of parseList(incomingRaw)) {
        const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
        const key = id || JSON.stringify(item);
        if (!byKey.has(key)) byKey.set(key, item);
      }
      for (const item of parseList(existingRaw)) {
        const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
        const key = id || JSON.stringify(item);
        if (!byKey.has(key)) byKey.set(key, item);
      }
      const merged = Array.from(byKey.values())
        .sort((a, b) => {
          const ta = typeof a.timestampMs === 'number' && Number.isFinite(a.timestampMs) ? a.timestampMs : 0;
          const tb = typeof b.timestampMs === 'number' && Number.isFinite(b.timestampMs) ? b.timestampMs : 0;
          return tb - ta;
        })
        .slice(0, 50);
      return JSON.stringify(merged);
    };

    const canonicalize = (val: unknown): unknown => {
      if (val === null || typeof val !== 'object') return val;
      if (Array.isArray(val)) return val.map(canonicalize);
      const obj = val as Record<string, unknown>;
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(obj).sort()) {
        if (obj[k] !== undefined) sorted[k] = canonicalize(obj[k]);
      }
      return sorted;
    };
    const isSameJson = (a: string, b: string): boolean => {
      if (a === b) return true;
      try {
        return JSON.stringify(canonicalize(JSON.parse(a))) === JSON.stringify(canonicalize(JSON.parse(b)));
      } catch {
        return false;
      }
    };

    const mergedLogsJson = mergeLogsJson(logsJson, existing?.logsJson);

    // Skip timestamp bump and echo broadcasts when merged config and logs are unchanged
    if (
      existing &&
      isSameJson(configJson, existing.configJson) &&
      isSameJson(mergedLogsJson, existing.logsJson)
    ) {
      return {
        ...existing,
        applied: false,
      };
    }

    const nextTs = existing ? Math.max(incomingTs, existing.updatedAt + 1) : incomingTs;
    const safeClientId =
      typeof sourceClientId === 'string' && sourceClientId.trim()
        ? sourceClientId.trim().slice(0, 80)
        : null;

    this.db
      .prepare(
        `INSERT INTO user_auto_trade_state (user_id, config_json, logs_json, updated_at, source_client_id)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           config_json = excluded.config_json,
           logs_json = excluded.logs_json,
           updated_at = excluded.updated_at,
           source_client_id = excluded.source_client_id`
      )
      .run(userId, configJson, mergedLogsJson, nextTs, safeClientId);
    this.notifyMutated();

    return {
      configJson,
      logsJson: mergedLogsJson,
      updatedAt: nextTs,
      ...(safeClientId ? { sourceClientId: safeClientId } : {}),
      applied: true,
    };
  }

  // ==================== Automated Trade Execution (OMS / Risk / Audit) ====================

  public getAutoTradeSettings(userId: string): AutoTradeSettings | null {
    const row = this.db
      .prepare('SELECT * FROM auto_trade_settings WHERE user_id = ?')
      .get(userId) as Record<string, unknown> | undefined;
    if (!row) return null;

    let allowedEvents: string[] = [];
    let allowedTimeframes: AutoTradeSettings['allowedTimeframes'] = ['15m', '1H', '4H'];
    try {
      const parsed = JSON.parse(String(row.allowed_events_json ?? '[]'));
      if (Array.isArray(parsed)) allowedEvents = parsed.map(String);
    } catch {
      allowedEvents = [];
    }
    try {
      const parsed = JSON.parse(String(row.allowed_timeframes_json ?? '[]'));
      if (Array.isArray(parsed) && parsed.length > 0) {
        allowedTimeframes = parsed.map(String) as AutoTradeSettings['allowedTimeframes'];
      }
    } catch {
      allowedTimeframes = ['15m', '1H', '4H'];
    }

    return {
      enabled: Number(row.enabled) === 1,
      executionMode: (String(row.execution_mode ?? 'paper') as AutoTradeExecutionMode),
      riskPct: Number(row.risk_pct ?? 1),
      atrPeriod: Number(row.atr_period ?? 14),
      atrMultiplier: Number(row.atr_multiplier ?? 1),
      tpMode: (String(row.tp_mode ?? 'fixed_rr') as AutoTradeTpMode),
      fixedRrRatio: Number(row.fixed_rr_ratio ?? 2.1),
      breakevenTriggerR: Number(row.breakeven_trigger_r ?? 1),
      trailingEnabled: Number(row.trailing_enabled) === 1,
      trailingActivationR: Number(row.trailing_activation_r ?? 2),
      trailingCallbackR: Number(row.trailing_callback_r ?? 1),
      paperFeeBps: Number(row.paper_fee_bps ?? 5.5),
      paperSlippageBps: Number(row.paper_slippage_bps ?? 2),
      leverage: Number(row.leverage ?? 10),
      maxConcurrentPositions: Number(row.max_concurrent_positions ?? 3),
      maxLeverageCap: Number(row.max_leverage_cap ?? 20),
      maxSlippageBps: Number(row.max_slippage_bps ?? 15),
      maxSpreadBps: Number(row.max_spread_bps ?? 15),
      dailyDrawdownLimitPct: Number(row.daily_drawdown_limit_pct ?? 3),
      maxConsecutiveLosses: Number(row.max_consecutive_losses ?? 3),
      circuitBreakerPaused: Number(row.circuit_breaker_paused) === 1,
      circuitBreakerReason: row.circuit_breaker_reason ? String(row.circuit_breaker_reason) : null,
      circuitBreakerPausedAt: row.circuit_breaker_paused_at ? String(row.circuit_breaker_paused_at) : null,
      allowedEvents,
      allowedTimeframes,
      cooldownMinutes: Number(row.cooldown_minutes ?? 15),
      ignoreTestAlerts: Number(row.ignore_test_alerts) !== 0,
      updatedAt: String(row.updated_at ?? new Date().toISOString()),
    };
  }

  public upsertAutoTradeSettings(
    userId: string,
    settings: AutoTradeSettings
  ): AutoTradeSettings {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO auto_trade_settings (
          user_id, enabled, execution_mode, risk_pct, atr_period, atr_multiplier,
          tp_mode, fixed_rr_ratio, breakeven_trigger_r, trailing_enabled,
          trailing_activation_r, trailing_callback_r, paper_fee_bps, paper_slippage_bps,
          leverage, max_concurrent_positions, max_leverage_cap, max_slippage_bps,
          max_spread_bps, daily_drawdown_limit_pct, max_consecutive_losses,
          circuit_breaker_paused, circuit_breaker_reason, circuit_breaker_paused_at,
          allowed_events_json, allowed_timeframes_json, cooldown_minutes,
          ignore_test_alerts, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
          enabled = excluded.enabled,
          execution_mode = excluded.execution_mode,
          risk_pct = excluded.risk_pct,
          atr_period = excluded.atr_period,
          atr_multiplier = excluded.atr_multiplier,
          tp_mode = excluded.tp_mode,
          fixed_rr_ratio = excluded.fixed_rr_ratio,
          breakeven_trigger_r = excluded.breakeven_trigger_r,
          trailing_enabled = excluded.trailing_enabled,
          trailing_activation_r = excluded.trailing_activation_r,
          trailing_callback_r = excluded.trailing_callback_r,
          paper_fee_bps = excluded.paper_fee_bps,
          paper_slippage_bps = excluded.paper_slippage_bps,
          leverage = excluded.leverage,
          max_concurrent_positions = excluded.max_concurrent_positions,
          max_leverage_cap = excluded.max_leverage_cap,
          max_slippage_bps = excluded.max_slippage_bps,
          max_spread_bps = excluded.max_spread_bps,
          daily_drawdown_limit_pct = excluded.daily_drawdown_limit_pct,
          max_consecutive_losses = excluded.max_consecutive_losses,
          circuit_breaker_paused = excluded.circuit_breaker_paused,
          circuit_breaker_reason = excluded.circuit_breaker_reason,
          circuit_breaker_paused_at = excluded.circuit_breaker_paused_at,
          allowed_events_json = excluded.allowed_events_json,
          allowed_timeframes_json = excluded.allowed_timeframes_json,
          cooldown_minutes = excluded.cooldown_minutes,
          ignore_test_alerts = excluded.ignore_test_alerts,
          updated_at = excluded.updated_at`
      )
      .run(
        userId,
        settings.enabled ? 1 : 0,
        settings.executionMode,
        settings.riskPct,
        settings.atrPeriod,
        settings.atrMultiplier,
        settings.tpMode,
        settings.fixedRrRatio,
        settings.breakevenTriggerR,
        settings.trailingEnabled ? 1 : 0,
        settings.trailingActivationR,
        settings.trailingCallbackR,
        settings.paperFeeBps,
        settings.paperSlippageBps,
        settings.leverage,
        settings.maxConcurrentPositions,
        settings.maxLeverageCap,
        settings.maxSlippageBps,
        settings.maxSpreadBps,
        settings.dailyDrawdownLimitPct,
        settings.maxConsecutiveLosses,
        settings.circuitBreakerPaused ? 1 : 0,
        settings.circuitBreakerReason,
        settings.circuitBreakerPausedAt,
        JSON.stringify(settings.allowedEvents),
        JSON.stringify(settings.allowedTimeframes),
        settings.cooldownMinutes,
        settings.ignoreTestAlerts ? 1 : 0,
        now
      );
    this.notifyMutated();
    return { ...settings, updatedAt: now };
  }

  public getAutoTradeWatchlistOverrides(userId: string): Record<string, AutoTradeWatchlistOverride> {
    const rows = this.db
      .prepare(
        'SELECT symbol, enabled, risk_pct_override, updated_at FROM auto_trade_watchlist WHERE user_id = ?'
      )
      .all(userId) as Array<{
      symbol: string;
      enabled: number;
      risk_pct_override: number | null;
      updated_at: string;
    }>;
    const out: Record<string, AutoTradeWatchlistOverride> = {};
    for (const r of rows) {
      const sym = String(r.symbol).toUpperCase();
      out[sym] = {
        symbol: sym,
        enabled: Number(r.enabled) === 1,
        riskPctOverride:
          typeof r.risk_pct_override === 'number' && Number.isFinite(r.risk_pct_override)
            ? r.risk_pct_override
            : null,
        updatedAt: String(r.updated_at),
      };
    }
    return out;
  }

  public setAutoTradeWatchlistOverride(
    userId: string,
    symbol: string,
    enabled: boolean,
    riskPctOverride: number | null
  ): AutoTradeWatchlistOverride {
    const sym = symbol.trim().toUpperCase();
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO auto_trade_watchlist (user_id, symbol, enabled, risk_pct_override, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, symbol) DO UPDATE SET
           enabled = excluded.enabled,
           risk_pct_override = excluded.risk_pct_override,
           updated_at = excluded.updated_at`
      )
      .run(userId, sym, enabled ? 1 : 0, riskPctOverride, now);
    this.notifyMutated();
    return { symbol: sym, enabled, riskPctOverride, updatedAt: now };
  }

  private mapAutoTradeOrderRow(row: Record<string, unknown>): AutoTradeOrderRecord {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      smcEventId: String(row.smc_event_id),
      idempotencyKey: String(row.idempotency_key),
      symbol: String(row.symbol),
      side: row.side === 'Sell' ? 'Sell' : 'Buy',
      timeframe: String(row.timeframe),
      mode: String(row.mode) as AutoTradeExecutionMode,
      status: String(row.status) as AutoTradeOrderStatus,
      brokerOrderId: row.broker_order_id ? String(row.broker_order_id) : null,
      entryPrice: Number(row.entry_price),
      actualFillPrice: row.actual_fill_price === null ? null : Number(row.actual_fill_price),
      slippageBps: row.slippage_bps === null ? null : Number(row.slippage_bps),
      stopLoss: Number(row.stop_loss),
      takeProfit: row.take_profit === null ? null : Number(row.take_profit),
      qty: Number(row.qty),
      filledQty: Number(row.filled_qty ?? 0),
      riskPct: Number(row.risk_pct),
      riskUsd: Number(row.risk_usd),
      atrValue: row.atr_value === null ? null : Number(row.atr_value),
      internalSwingPrice: row.internal_swing_price === null ? null : Number(row.internal_swing_price),
      opposingSwingPrice: row.opposing_swing_price === null ? null : Number(row.opposing_swing_price),
      feesUsd: Number(row.fees_usd ?? 0),
      realizedPnlUsd: row.realized_pnl_usd === null ? null : Number(row.realized_pnl_usd),
      brokerResponseJson: row.broker_response_json ? String(row.broker_response_json) : null,
      errorMessage: row.error_message ? String(row.error_message) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  public insertAutoTradeOrderIdempotent(order: Omit<AutoTradeOrderRecord, 'createdAt' | 'updatedAt'>): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `INSERT OR IGNORE INTO auto_trade_orders (
          id, user_id, smc_event_id, idempotency_key, symbol, side, timeframe, mode, status,
          broker_order_id, entry_price, actual_fill_price, slippage_bps, stop_loss, take_profit,
          qty, filled_qty, risk_pct, risk_usd, atr_value, internal_swing_price,
          opposing_swing_price, fees_usd, realized_pnl_usd, broker_response_json,
          error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        order.id,
        order.userId,
        order.smcEventId,
        order.idempotencyKey,
        order.symbol,
        order.side,
        order.timeframe,
        order.mode,
        order.status,
        order.brokerOrderId,
        order.entryPrice,
        order.actualFillPrice,
        order.slippageBps,
        order.stopLoss,
        order.takeProfit,
        order.qty,
        order.filledQty,
        order.riskPct,
        order.riskUsd,
        order.atrValue,
        order.internalSwingPrice,
        order.opposingSwingPrice,
        order.feesUsd,
        order.realizedPnlUsd,
        order.brokerResponseJson,
        order.errorMessage,
        now,
        now
      );
    if (res.changes > 0) this.notifyMutated();
    return res.changes > 0;
  }

  public updateAutoTradeOrder(
    orderId: string,
    patch: Partial<{
      status: AutoTradeOrderStatus;
      brokerOrderId: string | null;
      actualFillPrice: number | null;
      slippageBps: number | null;
      filledQty: number;
      feesUsd: number;
      realizedPnlUsd: number | null;
      brokerResponseJson: string | null;
      errorMessage: string | null;
    }>
  ): void {
    const existing = this.db
      .prepare('SELECT * FROM auto_trade_orders WHERE id = ?')
      .get(orderId) as Record<string, unknown> | undefined;
    if (!existing) return;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE auto_trade_orders SET
          status = ?, broker_order_id = ?, actual_fill_price = ?, slippage_bps = ?,
          filled_qty = ?, fees_usd = ?, realized_pnl_usd = ?, broker_response_json = ?,
          error_message = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.status ?? String(existing.status),
        patch.brokerOrderId !== undefined ? patch.brokerOrderId : existing.broker_order_id,
        patch.actualFillPrice !== undefined ? patch.actualFillPrice : existing.actual_fill_price,
        patch.slippageBps !== undefined ? patch.slippageBps : existing.slippage_bps,
        patch.filledQty !== undefined ? patch.filledQty : Number(existing.filled_qty ?? 0),
        patch.feesUsd !== undefined ? patch.feesUsd : Number(existing.fees_usd ?? 0),
        patch.realizedPnlUsd !== undefined ? patch.realizedPnlUsd : existing.realized_pnl_usd,
        patch.brokerResponseJson !== undefined ? patch.brokerResponseJson : existing.broker_response_json,
        patch.errorMessage !== undefined ? patch.errorMessage : existing.error_message,
        now,
        orderId
      );
    this.notifyMutated();
  }

  public getAutoTradeOrders(userId: string, limit = 50): AutoTradeOrderRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const rows = this.db
      .prepare(
        'SELECT * FROM auto_trade_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
      )
      .all(userId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAutoTradeOrderRow(r));
  }

  public listActiveAutoTradeOrders(userId?: string): AutoTradeOrderRecord[] {
    const rows = userId
      ? (this.db
          .prepare(
            "SELECT * FROM auto_trade_orders WHERE user_id = ? AND status IN ('pending', 'open', 'partially_filled') ORDER BY created_at DESC"
          )
          .all(userId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(
            "SELECT * FROM auto_trade_orders WHERE status IN ('pending', 'open', 'partially_filled') ORDER BY created_at DESC"
          )
          .all() as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapAutoTradeOrderRow(r));
  }

  public insertAutoTradeExecutionLog(
    log: Omit<AutoTradeAuditLog, 'createdAt'>
  ): AutoTradeAuditLog {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO auto_trade_execution_logs (
          id, user_id, smc_event_id, order_id, symbol, side, timeframe, mode, event_type,
          internal_swing_price, atr_value, atr_multiplier, risk_pct_applied,
          entry_price, actual_fill_price, slippage_bps, stop_loss, take_profit, qty,
          broker_response_json, message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        log.id,
        log.userId,
        log.smcEventId,
        log.orderId,
        log.symbol,
        log.side,
        log.timeframe,
        log.mode,
        log.eventType,
        log.internalSwingPrice,
        log.atrValue,
        log.atrMultiplier,
        log.riskPctApplied,
        log.entryPrice,
        log.actualFillPrice,
        log.slippageBps,
        log.stopLoss,
        log.takeProfit,
        log.qty,
        log.brokerResponseJson,
        log.message,
        now
      );
    this.notifyMutated();
    return { ...log, createdAt: now };
  }

  public getAutoTradeExecutionLogs(userId: string, limit = 100): AutoTradeAuditLog[] {
    const safeLimit = Math.max(1, Math.min(300, Math.trunc(limit)));
    const rows = this.db
      .prepare(
        'SELECT * FROM auto_trade_execution_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
      )
      .all(userId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      smcEventId: String(row.smc_event_id),
      orderId: row.order_id ? String(row.order_id) : null,
      symbol: String(row.symbol),
      side: row.side === 'Buy' ? 'Buy' : row.side === 'Sell' ? 'Sell' : null,
      timeframe: row.timeframe ? String(row.timeframe) : null,
      mode: String(row.mode) as AutoTradeExecutionMode,
      eventType: String(row.event_type) as AutoTradeAuditEventType,
      internalSwingPrice: row.internal_swing_price === null ? null : Number(row.internal_swing_price),
      atrValue: row.atr_value === null ? null : Number(row.atr_value),
      atrMultiplier: row.atr_multiplier === null ? null : Number(row.atr_multiplier),
      riskPctApplied: row.risk_pct_applied === null ? null : Number(row.risk_pct_applied),
      entryPrice: row.entry_price === null ? null : Number(row.entry_price),
      actualFillPrice: row.actual_fill_price === null ? null : Number(row.actual_fill_price),
      slippageBps: row.slippage_bps === null ? null : Number(row.slippage_bps),
      stopLoss: row.stop_loss === null ? null : Number(row.stop_loss),
      takeProfit: row.take_profit === null ? null : Number(row.take_profit),
      qty: row.qty === null ? null : Number(row.qty),
      brokerResponseJson: row.broker_response_json ? String(row.broker_response_json) : null,
      message: String(row.message),
      createdAt: String(row.created_at),
    }));
  }

  public getLastAutoTradeTimeForSymbol(userId: string, symbol: string): number {
    const row = this.db
      .prepare(
        "SELECT created_at FROM auto_trade_orders WHERE user_id = ? AND symbol = ? AND status IN ('pending', 'open', 'partially_filled', 'filled') ORDER BY created_at DESC LIMIT 1"
      )
      .get(userId, symbol.toUpperCase()) as { created_at?: string } | undefined;
    if (!row?.created_at) return 0;
    const ms = Date.parse(row.created_at);
    return Number.isFinite(ms) ? ms : 0;
  }

  // ---------------------------------------------------------------------------
  // Multi-Account Prop-Firm Drawdown & Execution Guard (bybit_1 & bybit_2 only)
  // ---------------------------------------------------------------------------

  private mapExchangeAccountRow(row: Record<string, unknown>): ExchangeAccountGuardConfig {
    const accountId: BybitAccountSlot = row.account_id === 'bybit_2' ? 'bybit_2' : 'bybit_1';
    const rawRouting = String(row.routing_mode ?? 'ROTATE_ALTERNATING');
    const routingMode: PropGuardRoutingMode =
      rawRouting === 'ALLOW_BOTH_COPY' || rawRouting === 'PRIMARY_ONLY'
        ? rawRouting
        : 'ROTATE_ALTERNATING';
    const primaryAccountId: BybitAccountSlot =
      row.primary_account_id === 'bybit_2' ? 'bybit_2' : 'bybit_1';
    return {
      accountId,
      label: String(row.label ?? DEFAULT_BYBIT_ACCOUNT_NAMES[accountId]),
      isEnabled: Number(row.is_enabled ?? 1) === 1,
      startingBalanceUsdt: Number(row.starting_balance_usdt ?? 10000) || 10000,
      dailyDdLimitUsdt:
        row.daily_dd_limit_usdt === null || row.daily_dd_limit_usdt === undefined
          ? null
          : Number(row.daily_dd_limit_usdt),
      dailyDdLimitPct:
        row.daily_dd_limit_pct === null || row.daily_dd_limit_pct === undefined
          ? null
          : Number(row.daily_dd_limit_pct),
      overallDdFloorUsdt:
        row.overall_dd_floor_usdt === null || row.overall_dd_floor_usdt === undefined
          ? null
          : Number(row.overall_dd_floor_usdt),
      profitTargetUsdt:
        row.profit_target_usdt === null || row.profit_target_usdt === undefined
          ? null
          : Number(row.profit_target_usdt),
      profitTargetPct:
        row.profit_target_pct === null || row.profit_target_pct === undefined
          ? null
          : Number(row.profit_target_pct),
      riskPctOverride:
        row.risk_pct_override === null || row.risk_pct_override === undefined
          ? null
          : Number(row.risk_pct_override),
      dailyResetCutoffUtc: /^\d{2}:\d{2}$/.test(String(row.daily_reset_cutoff_utc ?? ''))
        ? String(row.daily_reset_cutoff_utc)
        : '00:00',
      routingMode,
      primaryAccountId,
      flattenOnBreach: Number(row.flatten_on_breach ?? 0) === 1,
      isLocked: Number(row.is_locked ?? 0) === 1,
      lockReason: row.lock_reason ? String(row.lock_reason) : null,
      updatedAt: String(row.updated_at ?? new Date().toISOString()),
    };
  }

  public ensureExchangeAccountConfig(
    userId: string,
    accountId: BybitAccountSlot
  ): ExchangeAccountGuardConfig {
    const slot: BybitAccountSlot = accountId === 'bybit_2' ? 'bybit_2' : 'bybit_1';
    const existing = this.db
      .prepare('SELECT * FROM exchange_accounts WHERE user_id = ? AND account_id = ?')
      .get(userId, slot) as Record<string, unknown> | undefined;
    if (existing) {
      return this.mapExchangeAccountRow(existing);
    }

    const preset = CFT_LIVE_ACCOUNT_PRESETS[slot];
    const labels = this.getTradeAccountLabels(userId);
    const defaultLabel = labels[slot] || preset.label;
    // Inherit routing mode from sibling account if already configured
    const siblingSlot: BybitAccountSlot = slot === 'bybit_1' ? 'bybit_2' : 'bybit_1';
    const sibling = this.db
      .prepare(
        'SELECT routing_mode, primary_account_id FROM exchange_accounts WHERE user_id = ? AND account_id = ?'
      )
      .get(userId, siblingSlot) as
      | { routing_mode?: string; primary_account_id?: string }
      | undefined;
    const routingMode =
      sibling?.routing_mode === 'ALLOW_BOTH_COPY' || sibling?.routing_mode === 'PRIMARY_ONLY'
        ? sibling.routing_mode
        : 'ROTATE_ALTERNATING';
    const primaryAccountId = sibling?.primary_account_id === 'bybit_2' ? 'bybit_2' : 'bybit_1';

    this.db
      .prepare(
        `INSERT OR IGNORE INTO exchange_accounts (
          user_id, account_id, label, is_enabled, starting_balance_usdt,
          daily_dd_limit_usdt, daily_dd_limit_pct, overall_dd_floor_usdt,
          profit_target_usdt, profit_target_pct, risk_pct_override,
          daily_reset_cutoff_utc, routing_mode, primary_account_id,
          flatten_on_breach, is_locked, lock_reason, updated_at
        ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, 0, NULL, ?)`
      )
      .run(
        userId,
        slot,
        defaultLabel,
        preset.startingBalanceUsdt,
        preset.dailyDdLimitUsdt,
        preset.dailyDdLimitPct,
        preset.overallDdFloorUsdt,
        preset.profitTargetUsdt,
        preset.profitTargetPct,
        preset.dailyResetCutoffUtc,
        routingMode,
        primaryAccountId,
        new Date().toISOString()
      );

    const row = this.db
      .prepare('SELECT * FROM exchange_accounts WHERE user_id = ? AND account_id = ?')
      .get(userId, slot) as Record<string, unknown>;
    return this.mapExchangeAccountRow(row);
  }

  public getExchangeAccountConfigs(
    userId: string
  ): Record<BybitAccountSlot, ExchangeAccountGuardConfig> {
    return {
      bybit_1: this.ensureExchangeAccountConfig(userId, 'bybit_1'),
      bybit_2: this.ensureExchangeAccountConfig(userId, 'bybit_2'),
    };
  }

  public updateExchangeAccountConfig(
    userId: string,
    accountId: BybitAccountSlot,
    patch: UpdateExchangeAccountGuardInput
  ): ExchangeAccountGuardConfig {
    const current = this.ensureExchangeAccountConfig(userId, accountId);
    const nextLabel =
      typeof patch.label === 'string' && patch.label.trim().length > 0
        ? sanitizeBybitAccountName(patch.label, accountId)
        : current.label;
    const nextEnabled = typeof patch.isEnabled === 'boolean' ? patch.isEnabled : current.isEnabled;
    const nextStart =
      typeof patch.startingBalanceUsdt === 'number' &&
      Number.isFinite(patch.startingBalanceUsdt) &&
      patch.startingBalanceUsdt > 0
        ? patch.startingBalanceUsdt
        : current.startingBalanceUsdt;
    const nextDailyUsdt =
      patch.dailyDdLimitUsdt === undefined
        ? current.dailyDdLimitUsdt
        : patch.dailyDdLimitUsdt === null
          ? null
          : Math.max(0, patch.dailyDdLimitUsdt);
    const nextDailyPct =
      patch.dailyDdLimitPct === undefined
        ? current.dailyDdLimitPct
        : patch.dailyDdLimitPct === null
          ? null
          : Math.max(0, Math.min(100, patch.dailyDdLimitPct));
    const nextFloor =
      patch.overallDdFloorUsdt === undefined
        ? current.overallDdFloorUsdt
        : patch.overallDdFloorUsdt === null
          ? null
          : Math.max(0, patch.overallDdFloorUsdt);
    const nextTargetUsdt =
      patch.profitTargetUsdt === undefined
        ? current.profitTargetUsdt
        : patch.profitTargetUsdt === null
          ? null
          : Math.max(0, patch.profitTargetUsdt);
    const nextTargetPct =
      patch.profitTargetPct === undefined
        ? current.profitTargetPct
        : patch.profitTargetPct === null
          ? null
          : Math.max(0, patch.profitTargetPct);
    const nextRiskOverride =
      patch.riskPctOverride === undefined
        ? current.riskPctOverride
        : patch.riskPctOverride === null
          ? null
          : Math.max(0.05, Math.min(25, patch.riskPctOverride));
    const nextCutoff =
      typeof patch.dailyResetCutoffUtc === 'string' &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(patch.dailyResetCutoffUtc.trim())
        ? patch.dailyResetCutoffUtc.trim()
        : current.dailyResetCutoffUtc;
    const nextRouting: PropGuardRoutingMode =
      patch.routingMode === 'ALLOW_BOTH_COPY' ||
      patch.routingMode === 'ROTATE_ALTERNATING' ||
      patch.routingMode === 'PRIMARY_ONLY'
        ? patch.routingMode
        : current.routingMode;
    const nextPrimary: BybitAccountSlot =
      patch.primaryAccountId === 'bybit_1' || patch.primaryAccountId === 'bybit_2'
        ? patch.primaryAccountId
        : current.primaryAccountId;
    const nextFlatten =
      typeof patch.flattenOnBreach === 'boolean'
        ? patch.flattenOnBreach
        : current.flattenOnBreach;
    const nowIso = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE exchange_accounts SET
          label = ?,
          is_enabled = ?,
          starting_balance_usdt = ?,
          daily_dd_limit_usdt = ?,
          daily_dd_limit_pct = ?,
          overall_dd_floor_usdt = ?,
          profit_target_usdt = ?,
          profit_target_pct = ?,
          risk_pct_override = ?,
          daily_reset_cutoff_utc = ?,
          routing_mode = ?,
          primary_account_id = ?,
          flatten_on_breach = ?,
          updated_at = ?
        WHERE user_id = ? AND account_id = ?`
      )
      .run(
        nextLabel,
        nextEnabled ? 1 : 0,
        nextStart,
        nextDailyUsdt,
        nextDailyPct,
        nextFloor,
        nextTargetUsdt,
        nextTargetPct,
        nextRiskOverride,
        nextCutoff,
        nextRouting,
        nextPrimary,
        nextFlatten ? 1 : 0,
        nowIso,
        userId,
        accountId
      );

    // Keep routing selector synchronized across both accounts
    if (patch.routingMode !== undefined || patch.primaryAccountId !== undefined) {
      this.ensureExchangeAccountConfig(userId, accountId === 'bybit_1' ? 'bybit_2' : 'bybit_1');
      this.db
        .prepare(
          'UPDATE exchange_accounts SET routing_mode = ?, primary_account_id = ?, updated_at = ? WHERE user_id = ?'
        )
        .run(nextRouting, nextPrimary, nowIso, userId);
    }

    return this.ensureExchangeAccountConfig(userId, accountId);
  }

  public setExchangeAccountRouting(
    userId: string,
    routingMode: PropGuardRoutingMode,
    primaryAccountId: BybitAccountSlot
  ): void {
    this.ensureExchangeAccountConfig(userId, 'bybit_1');
    this.ensureExchangeAccountConfig(userId, 'bybit_2');
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        'UPDATE exchange_accounts SET routing_mode = ?, primary_account_id = ?, updated_at = ? WHERE user_id = ?'
      )
      .run(routingMode, primaryAccountId, nowIso, userId);
  }

  public setExchangeAccountLock(
    userId: string,
    accountId: BybitAccountSlot,
    isLocked: boolean,
    lockReason: string | null
  ): void {
    this.ensureExchangeAccountConfig(userId, accountId);
    this.db
      .prepare(
        'UPDATE exchange_accounts SET is_locked = ?, lock_reason = ?, updated_at = ? WHERE user_id = ? AND account_id = ?'
      )
      .run(isLocked ? 1 : 0, lockReason, new Date().toISOString(), userId, accountId);
  }

  private mapAccountDailyStateRow(row: Record<string, unknown>): AccountDailyStateRecord & {
    targetAlertSentAt: string | null;
    lockAlertSentAt: string | null;
  } {
    return {
      accountId: row.account_id === 'bybit_2' ? 'bybit_2' : 'bybit_1',
      tradingDate: String(row.trading_date),
      startOfDayEquity: Number(row.start_of_day_equity ?? 0) || 0,
      currentEquity: Number(row.current_equity ?? 0) || 0,
      realizedPnl: Number(row.realized_pnl ?? 0) || 0,
      unrealizedPnl: Number(row.unrealized_pnl ?? 0) || 0,
      dailyDdUsedUsdt: Number(row.daily_dd_used_usdt ?? 0) || 0,
      isDailyLocked: Number(row.is_daily_locked ?? 0) === 1,
      isOverallLocked: Number(row.is_overall_locked ?? 0) === 1,
      isTargetReached: Number(row.is_target_reached ?? 0) === 1,
      softWarningSentAt: row.soft_warning_sent_at ? String(row.soft_warning_sent_at) : null,
      targetAlertSentAt: row.target_alert_sent_at ? String(row.target_alert_sent_at) : null,
      lockAlertSentAt: row.lock_alert_sent_at ? String(row.lock_alert_sent_at) : null,
      lockedAt: row.locked_at ? String(row.locked_at) : null,
      updatedAt: String(row.updated_at ?? new Date().toISOString()),
    };
  }

  public getAccountDailyState(
    userId: string,
    accountId: BybitAccountSlot,
    tradingDate: string
  ): (AccountDailyStateRecord & {
    targetAlertSentAt: string | null;
    lockAlertSentAt: string | null;
  }) | null {
    const existing = this.db
      .prepare(
        'SELECT * FROM account_daily_state WHERE user_id = ? AND account_id = ? AND trading_date = ?'
      )
      .get(userId, accountId, tradingDate) as Record<string, unknown> | undefined;
    return existing ? this.mapAccountDailyStateRow(existing) : null;
  }

  public getOrCreateAccountDailyState(
    userId: string,
    accountId: BybitAccountSlot,
    tradingDate: string,
    fallbackStartEquity: number
  ): AccountDailyStateRecord & {
    targetAlertSentAt: string | null;
    lockAlertSentAt: string | null;
  } {
    const existing = this.getAccountDailyState(userId, accountId, tradingDate);
    if (existing) {
      return existing;
    }
    const safeStart =
      Number.isFinite(fallbackStartEquity) && fallbackStartEquity > 0 ? fallbackStartEquity : 0;
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT OR IGNORE INTO account_daily_state (
          user_id, account_id, trading_date, start_of_day_equity, current_equity,
          realized_pnl, unrealized_pnl, daily_dd_used_usdt,
          is_daily_locked, is_overall_locked, is_target_reached,
          soft_warning_sent_at, target_alert_sent_at, lock_alert_sent_at, locked_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 0, 0, 0, 0, 0, 0, NULL, NULL, NULL, NULL, ?)`
      )
      .run(userId, accountId, tradingDate, safeStart, safeStart, nowIso);
    const created = this.db
      .prepare(
        'SELECT * FROM account_daily_state WHERE user_id = ? AND account_id = ? AND trading_date = ?'
      )
      .get(userId, accountId, tradingDate) as Record<string, unknown>;
    return this.mapAccountDailyStateRow(created);
  }

  public upsertAccountDailyState(
    userId: string,
    state: AccountDailyStateRecord & {
      targetAlertSentAt?: string | null;
      lockAlertSentAt?: string | null;
    }
  ): void {
    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO account_daily_state (
          user_id, account_id, trading_date, start_of_day_equity, current_equity,
          realized_pnl, unrealized_pnl, daily_dd_used_usdt,
          is_daily_locked, is_overall_locked, is_target_reached,
          soft_warning_sent_at, target_alert_sent_at, lock_alert_sent_at, locked_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, account_id, trading_date) DO UPDATE SET
          start_of_day_equity = excluded.start_of_day_equity,
          current_equity = excluded.current_equity,
          realized_pnl = excluded.realized_pnl,
          unrealized_pnl = excluded.unrealized_pnl,
          daily_dd_used_usdt = excluded.daily_dd_used_usdt,
          is_daily_locked = excluded.is_daily_locked,
          is_overall_locked = excluded.is_overall_locked,
          is_target_reached = excluded.is_target_reached,
          soft_warning_sent_at = COALESCE(excluded.soft_warning_sent_at, account_daily_state.soft_warning_sent_at),
          target_alert_sent_at = COALESCE(excluded.target_alert_sent_at, account_daily_state.target_alert_sent_at),
          lock_alert_sent_at = COALESCE(excluded.lock_alert_sent_at, account_daily_state.lock_alert_sent_at),
          locked_at = excluded.locked_at,
          updated_at = excluded.updated_at`
      )
      .run(
        userId,
        state.accountId,
        state.tradingDate,
        state.startOfDayEquity,
        state.currentEquity,
        state.realizedPnl,
        state.unrealizedPnl,
        state.dailyDdUsedUsdt,
        state.isDailyLocked ? 1 : 0,
        state.isOverallLocked ? 1 : 0,
        state.isTargetReached ? 1 : 0,
        state.softWarningSentAt ?? null,
        state.targetAlertSentAt ?? null,
        state.lockAlertSentAt ?? null,
        state.lockedAt ?? null,
        nowIso
      );
  }

  public clearDailyStateLocks(
    userId: string,
    accountId: BybitAccountSlot,
    tradingDate: string
  ): void {
    this.db
      .prepare(
        `UPDATE account_daily_state
         SET is_daily_locked = 0, is_overall_locked = 0, is_target_reached = 0, locked_at = NULL, updated_at = ?
         WHERE user_id = ? AND account_id = ? AND trading_date = ?`
      )
      .run(new Date().toISOString(), userId, accountId, tradingDate);
  }

  public listSymbolExecutionLocks(userId: string): SymbolExecutionLockRecord[] {
    const rows = this.db
      .prepare(
        'SELECT symbol, owner_account_id, smc_event_id, locked_at FROM symbol_execution_locks WHERE user_id = ? ORDER BY locked_at DESC'
      )
      .all(userId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      symbol: String(r.symbol),
      ownerAccountId: r.owner_account_id === 'bybit_2' ? 'bybit_2' : 'bybit_1',
      smcEventId: r.smc_event_id ? String(r.smc_event_id) : null,
      lockedAt: String(r.locked_at),
    }));
  }

  public getSymbolExecutionLock(
    userId: string,
    symbol: string
  ): (SymbolExecutionLockRecord & { userId: string }) | null {
    const row = this.db
      .prepare(
        'SELECT symbol, user_id, owner_account_id, smc_event_id, locked_at FROM symbol_execution_locks WHERE user_id = ? AND symbol = ?'
      )
      .get(userId, symbol.trim().toUpperCase()) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      symbol: String(row.symbol),
      userId: String(row.user_id),
      ownerAccountId: row.owner_account_id === 'bybit_2' ? 'bybit_2' : 'bybit_1',
      smcEventId: row.smc_event_id ? String(row.smc_event_id) : null,
      lockedAt: String(row.locked_at),
    };
  }

  /**
   * Atomic per-user cross-account mutex acquisition using an immediate SQLite transaction.
   * Ensures a user's bybit_1 and bybit_2 can NEVER simultaneously hold or open the same ticker
   * without blocking other users on the same symbol.
   */
  public tryAcquireSymbolExecutionLock(params: {
    userId: string;
    symbol: string;
    ownerAccountId: BybitAccountSlot;
    smcEventId?: string | null;
  }): { acquired: boolean; existingLock: SymbolExecutionLockRecord | null } {
    const sym = params.symbol.trim().toUpperCase();
    const tx = this.db.transaction(() => {
      const existing = this.db
        .prepare(
          'SELECT symbol, user_id, owner_account_id, smc_event_id, locked_at FROM symbol_execution_locks WHERE user_id = ? AND symbol = ?'
        )
        .get(params.userId, sym) as Record<string, unknown> | undefined;

      if (existing) {
        const owner: BybitAccountSlot =
          existing.owner_account_id === 'bybit_2' ? 'bybit_2' : 'bybit_1';
        return {
          acquired: false,
          existingLock: {
            symbol: String(existing.symbol),
            ownerAccountId: owner,
            smcEventId: existing.smc_event_id ? String(existing.smc_event_id) : null,
            lockedAt: String(existing.locked_at),
          },
        };
      }

      const nowIso = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO symbol_execution_locks (symbol, user_id, owner_account_id, smc_event_id, locked_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(sym, params.userId, params.ownerAccountId, params.smcEventId ?? null, nowIso);
      return { acquired: true, existingLock: null };
    });

    return tx.immediate();
  }

  public releaseSymbolExecutionLock(
    userId: string,
    symbol: string,
    ownerAccountId?: BybitAccountSlot
  ): boolean {
    const sym = symbol.trim().toUpperCase();
    if (ownerAccountId) {
      const res = this.db
        .prepare(
          'DELETE FROM symbol_execution_locks WHERE user_id = ? AND symbol = ? AND owner_account_id = ?'
        )
        .run(userId, sym, ownerAccountId);
      return res.changes > 0;
    }
    const res = this.db
      .prepare('DELETE FROM symbol_execution_locks WHERE user_id = ? AND symbol = ?')
      .run(userId, sym);
    return res.changes > 0;
  }

  public recordExecutionAuditLog(input: {
    userId: string;
    accountId: BybitAccountSlot | 'system';
    symbol?: string | null;
    side?: 'Buy' | 'Sell' | null;
    smcEventId?: string | null;
    action: PropGuardAuditAction;
    reason: string;
    details?: Record<string, unknown> | null;
  }): ExecutionAuditLogRecord {
    const id = `pga-${randomUUID()}`;
    const createdAt = new Date().toISOString();
    const safeSym = input.symbol ? input.symbol.trim().toUpperCase() : null;
    const detailsJson = input.details ? JSON.stringify(input.details) : null;
    this.db
      .prepare(
        `INSERT INTO execution_audit_logs (
          id, user_id, account_id, symbol, side, smc_event_id, action, reason, details_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.userId,
        input.accountId,
        safeSym,
        input.side ?? null,
        input.smcEventId ?? null,
        input.action,
        input.reason.slice(0, 600),
        detailsJson,
        createdAt
      );
    return {
      id,
      accountId: input.accountId,
      symbol: safeSym,
      side: input.side ?? null,
      smcEventId: input.smcEventId ?? null,
      action: input.action,
      reason: input.reason.slice(0, 600),
      detailsJson,
      createdAt,
    };
  }

  public listExecutionAuditLogs(userId: string, limit = 80): ExecutionAuditLogRecord[] {
    const safeLimit = Math.max(1, Math.min(250, Math.round(limit)));
    const rows = this.db
      .prepare(
        'SELECT * FROM execution_audit_logs WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
      )
      .all(userId, safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      accountId:
        r.account_id === 'bybit_1' || r.account_id === 'bybit_2' ? r.account_id : 'system',
      symbol: r.symbol ? String(r.symbol) : null,
      side: r.side === 'Buy' ? 'Buy' : r.side === 'Sell' ? 'Sell' : null,
      smcEventId: r.smc_event_id ? String(r.smc_event_id) : null,
      action: String(r.action) as PropGuardAuditAction,
      reason: String(r.reason),
      detailsJson: r.details_json ? String(r.details_json) : null,
      createdAt: String(r.created_at),
    }));
  }

  public getPropGuardRotationAccount(userId: string): BybitAccountSlot | null {
    const row = this.db
      .prepare(
        'SELECT last_assigned_account_id FROM prop_guard_rotation_state WHERE user_id = ?'
      )
      .get(userId) as { last_assigned_account_id?: string | null } | undefined;
    if (row?.last_assigned_account_id === 'bybit_1' || row?.last_assigned_account_id === 'bybit_2') {
      return row.last_assigned_account_id;
    }
    return null;
  }

  public setPropGuardRotationAccount(userId: string, accountId: BybitAccountSlot): void {
    this.db
      .prepare(
        `INSERT INTO prop_guard_rotation_state (user_id, last_assigned_account_id, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           last_assigned_account_id = excluded.last_assigned_account_id,
           updated_at = excluded.updated_at`
      )
      .run(userId, accountId, new Date().toISOString());
  }

  public listPropGuardCandidateUserIds(): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT user_id FROM bybit_trade_accounts
         UNION
         SELECT DISTINCT user_id FROM exchange_accounts`
      )
      .all() as Array<{ user_id: string }>;
    return rows.map((r) => String(r.user_id)).filter(Boolean);
  }

  public countUsers(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS count FROM users').get() as
      | { count?: number }
      | undefined;
    return Number(row?.count ?? 0);
  }

  public getConnection(): Database.Database {
    return this.db;
  }

  public close(): void {
    this.db.close();
  }
}
