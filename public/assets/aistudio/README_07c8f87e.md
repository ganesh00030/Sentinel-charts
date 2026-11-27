================================================================================
                                 SMC SENTINEL
        Smart Money Concepts (SMC) & Multi-Timeframe (MTF) Alert System
                Bybit Market Scanner + Telegram Bot + Web App
================================================================================

1. OVERVIEW
--------------------------------------------------------------------------------
SMC Sentinel is a full-stack crypto market monitoring system made up of two
connected parts:

  1) Python Scanner & Telegram Bot (bot.py, smc.py, bybit.py, config.yaml)
     Scans Bybit USDT Perpetual (linear) or Spot markets on closed candles
     using LuxAlgo-style Smart Money Concepts, classic indicators (RSI, EMA,
     Fibonacci, 3 Drive), and 6 Multi-Timeframe (MTF) institutional strategies,
     then delivers grouped alerts to Telegram. Also runs a dedicated live
     thread for real-time Price Alerts.

  2) SMC Sentinel Web App (React + TypeScript SPA, compiled to standalone
     index.html)
     A responsive desktop & mobile command center for managing Alert Rules,
     Watchlist pairs, live Price Alerts, Trade Notes (with chart screenshots),
     Market Overview (BTC, ETH, SOL), and the Strategy Glossary. It connects
     directly to the running Python bot's local/remote Web API and can also
     operate in standalone browser mode.


2. SYSTEM ARCHITECTURE & FILE STRUCTURE
--------------------------------------------------------------------------------
Core Bot & Deployment Files:
  bot.py          Main runner: config loader, Bybit scheduler, rule evaluator,
                  live price-alert monitor thread, Telegram sender, CLI tools.
  smc.py          Analysis engine: 25 classic SMC/technical events + 6 MTF
                  strategies (HTF -> LTF pipelines, sweep & invalidation logic).
  bybit.py        Lightweight Bybit v5 REST API client (requests only, no ccxt),
                  shared multi-thread rate limiter, 429/403 backoff, and
                  calendar-aware Monthly ("M") candle close calculation.
  config.yaml     Initial settings: Telegram credentials (or env vars), display
                  timezone, exchange market, web UI host/port/password, initial
                  watchlist, SMC/MTF/RSI/EMA/Fib/3-Drive tuning, and starter rules.
  index.html      Self-contained single-file production build of the Web UI
                  served directly by the bot (no build step needed on server).
  test_smc_mtf.py Automated Python unit test suite verifying all MTF strategies,
                  sweep detection, routing, and Telegram formatting.

Runtime / Persistence Files (created automatically by the bot):
  data.json       Live user state edited via the Web UI (watchlist, alert rules,
                  price alerts, and trade notes). Seeded from config.yaml on
                  first run; afterwards data.json takes precedence.
  state.json      Tracks the last scanned closed candle timestamp per
                  (symbol, timeframe) to guarantee zero duplicate alerts and
                  controlled catch-up after restarts.
  webapp.py / store.py / persist.py (host repo modules)
                  HTTP server for index.html + JSON API, thread-safe data.json
                  store with instant wake-up events, and optional GitHub Gist
                  persistence for ephemeral cloud hosts (e.g. Render free tier).

Frontend Source (Web App):
  src/App.tsx                 Main workspace state, live ticker engine, and
                              bot API / standalone sync bridge.
  src/utils/botBridge.ts      Two-way schema translator between Web UI rules,
                              timeframes, notes, price alerts, and bot JSON API.
  src/data/defaults.ts        Timeframes, event groups, starter presets, and
                              strategy glossary definitions.
  src/components/             HomeView, AlertManagerView, WatchlistView,
                              PriceAlertsView, NotesPanel, LeftSidebar, TopBar,
                              and Modals (Pairs Selector, Glossary, Push, Lightbox).


3. END-TO-END WORKING PROCESS
--------------------------------------------------------------------------------
Below is the exact step-by-step lifecycle of how the bot and web app operate
together from startup to Telegram alert delivery.

STEP 1 — STARTUP & INITIALIZATION
  1. `bot.py` reads `config.yaml` and applies any environment variable overrides:
     TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, WEB_PASSWORD, WEB_HOST, PORT/WEB_PORT,
     BYBIT_HOSTNAME, DISPLAY_TIMEZONE, DATA_DIR.
  2. If optional `persist` is present, it restores `data.json`, `state.json`,
     and saved note images before loading state.
  3. Connects to Bybit v5 (`/v5/market/instruments-info`) and loads all active
     USDT pairs (LinearPerpetual by default, or Spot). If the network is not
     ready yet (e.g. after a device reboot), it retries with backoff.
  4. Initializes `Store(data.json)` seeded with the watchlist and alert rules
     from `config.yaml` on first launch.
  5. Starts the embedded Web UI server (`index.html` + REST API) on the
     configured host/port (default `http://127.0.0.1:8080`). For security,
     exposing `0.0.0.0` requires `web.password` to be set.
  6. Starts the background `price-monitor` daemon thread.
  7. Optionally sends a single startup confirmation message to Telegram
     (throttled so rapid crash/restarts within 5 minutes do not spam).

STEP 2 — LIVE PRICE ALERT THREAD (CONTINUOUS, EVERY 5 SECONDS)
  - Runs independently from candle scans so slow multi-pair scans never delay
    price alerts.
  - Groups all active Price Alerts by symbol and fetches the last 5 live
    1-minute candles (`/v5/market/kline`, interval `1`).
  - Checks both the live last price and the 1-minute candle High/Low wick for
    minutes opened *after* the alert was armed (`armed_at`). This catches quick
    price spikes between 5-second polls without false triggers from old candles.
  - When a target is touched (`above` or `below`), the alert is marked triggered
    in `data.json` (one-shot) and an instant Telegram message is sent with the
    target, reached price, current price, optional note, and timestamp.
  - Wakes immediately whenever a user adds or re-arms a price alert in the UI.

STEP 3 — MAIN CANDLE-CLOSE SCANNER LOOP (EVERY 30 SECONDS)
  - Wakes every `scan_interval_seconds` (default 30s) or immediately when the
    user saves changes in the Web UI (`store.changed` event).
  - Determines which timeframes are needed across all enabled Alert Rules.
    For PD / PW / PM Sweep rules, `effective_rule_tfs()` automatically maps
    either HTF selection (`1D`, `1W`, `M`) or LTF selection (`1H`, `4H`, `1D`)
    to the canonical HTF -> LTF scan pair.
  - Schedules each timeframe to scan only after a new candle has actually
    closed on Bybit (`_close_ms(open_ms, tf) <= now_ms`), including exact
    calendar-month boundaries for the Monthly (`M`) timeframe.
  - Fetches up to `candles` (default 1000) closed candles per symbol via the
    shared rate-limited `Bybit` client (default 5 req/sec, automatic retry and
    global pause on HTTP 429 / Bybit rate-limit codes 10006 & 10018).
  - Never uses the still-forming candle for SMC/MTF evaluation, preventing
    mid-candle repainting and false signals.

STEP 4 — SINGLE-TIMEFRAME SMC & INDICATOR ANALYSIS (`smc.py`)
  - When a rule includes classic single-timeframe events, `run_smc()` evaluates
    the closed OHLC arrays in a single pass for:
      * LuxAlgo-style Internal & Swing Market Structure (CHoCH, BOS, 1st BOS)
      * Fair Value Gaps (New FVG & FVG Tap, with optional auto-threshold)
      * Internal Order Blocks (ATR or CMR volatility filter; `hold` or `touch`
        tap mode; tracks the latest 5 internal OBs, tagged by BOS/CHoCH origin)
      * RSI momentum threshold crossovers (`rsi_up`, `rsi_down`, default 14/60/40)
      * EMA trend/touch/cross signals (default 20/200)
      * Fibonacci retracement taps (50 / 62 / 71 / 79) & 62–79 zone entries
      * 3 Drive exhaustion patterns (plain and + RSI divergence)

STEP 5 — MULTI-TIMEFRAME (MTF) STRATEGY ENGINE (`smc.py`)
  - When a rule includes any of the 6 MTF strategies, `bot.py` pre-fetches the
    required Higher-Timeframe (HTF) closed candle arrays (`htf_candles: 250`)
    using the fixed non-repainting hierarchy:
        Monthly (M)  -> Daily  (1D)
        Weekly  (1W) -> 4 Hour (4H)
        Daily   (1D) -> 1 Hour (1H)
        4 Hour  (4H) -> 15 Min (15m)
  - Every HTF level/zone is projected onto LTF bars strictly *after* that HTF
    candle has closed (no look-ahead bias).
  - Runs only the enabled MTF strategies for that timeframe/symbol.

STEP 6 — RULE MATCHING & DEDUPLICATION (`bot.py`)
  - For each `(symbol, timeframe)`, `state.json` stores `floor` (the last
    processed closed candle open timestamp). Catch-up after downtime is capped
    to the last 3 candles (`3 * TF_MS[tf]`) so an offline restart cannot flood
    Telegram with stale history.
  - Each enabled Alert Rule checks:
      * Symbol scope (All watchlist pairs, or a custom subset)
      * Allowed directions (`bullish`, `bearish`)
      * Combine mode:
          - `all`: Every selected event category in the rule must qualify on
            the candle (with optional ±`rsi.window` candle tolerance for RSI).
          - `any`: Fires when any selected event qualifies.
  - Multiple matching symbols for the same `(timeframe, event combo, direction,
    candle)` are collected into a single alert batch.

STEP 7 — GROUPED TELEGRAM ALERT DELIVERY
  - `format_group()` formats one clean HTML message per alert batch (chunked at
    80 pairs max per message to stay within Telegram limits):
      * Header: Direction icon (green/red) + Timeframe + Event name(s) +
        Direction + `[HTF->LTF]` badge (for MTF strategies).
      * Rows:
          - Standard SMC events:  `▶️ BTCUSDT.P - 4H`
          - Core MTF / D-Tap / OTE (when `include_trade_levels: true`):
            `▶️ BTCUSDT.P - 15m | E:... · SL:... · TP:...`
          - PD / PW / PM Sweep (no Entry / SL / TP):
            `▶️ BTCUSDT.P - 1H · Internal CHoCH`
            `▶️ ETHUSDT.P - 4H · CISD`
            `▶️ SOLUSDT.P - 1D · Internal CHoCH + CISD`
      * Footer: Exact candle close time in `display_timezone` (default IST +05:30).
  - Sends messages via Telegram Bot API at ~1 message/second and respects
    Telegram 429 `retry_after` flood control.
  - Persists updated `state.json` after each scanned timeframe.

STEP 8 — WEB APP INTERACTION & LIVE SYNC
  - On load, the Web App probes the bot's local/remote API (`/api/state`,
    `/api/meta`, `/api/symbols`, `/api/prices`).
  - When connected to the bot:
      * Edits to Alert Rules, Watchlist, Price Alerts, or Notes are saved
        directly to the bot (`PUT /api/alerts`, `PUT /api/watchlist`,
        `POST/DELETE /api/price-alerts`, `PUT /api/notes`), which immediately
        writes `data.json` and wakes the scanner/price-monitor threads.
      * Live prices and 24h changes refresh from Bybit / the bot's 5s PriceFeed.
  - When opened standalone (without the Python server):
      * Runs fully in the browser using Bybit public 24h ticker data (with
        graceful offline fallback) and persists your rules/watchlist/notes in
        `localStorage`, plus optional browser desktop push notifications & chime.


4. THE 6 MTF STRATEGIES (DETAILED LOGIC)
--------------------------------------------------------------------------------
All MTF strategies use OR logic inside a stage and sequential AND logic across
stages on strictly closed candles:

  1) HTF FVG D-Tap (`htf_fvg_dtap`) — Core Strategy
     - Hierarchy: M->1D, 1W->4H, 1D->1H, 4H->15m
     - Process: Detects an unmitigated HTF Fair Value Gap that gets tapped
       twice (double-tap liquidity sweep into the HTF FVG), then waits for LTF
       CISD or Internal CHoCH plus a displacement FVG.
     - Strict Invalidation: Immediately invalidates the HTF FVG if any closed
       HTF candle closes beyond the open of the middle FVG-forming candle.
     - Output: Includes Entry, SL (beyond protected internal swing + buffer),
       and TP (1:2.1 R:R).

  2) MTF Event 1 (`mtf_event_1`) — Core 8-Stage MTF Strategy
     - Hierarchy: M->1D, 1W->4H, 1D->1H, 4H->15m
     - Process: Full 8-stage sequential pipeline:
       (1) HTF internal structure -> (2) HTF liquidity sweep ->
       (3) HTF PD array (FVG/OB) -> (4) HTF OTE/alignment ->
       (5) LTF zone tap -> (6) LTF structure shift ->
       (7) LTF displacement/FVG -> (8) LTF entry confluence.
     - Output: Includes Entry, SL, and TP (1:2.1 R:R).

  3) PD Sweep (`mtf_pd_sweep`) — Previous Day Sweep
     - Fixed Pair: HTF Daily (D) -> LTF 1 Hour (1H)
     - Process: Detects when price sweeps the Previous Day High (bearish) or
       Previous Day Low (bullish) — supports both single-bar wick-reclaims,
       multi-bar sweeps closing outside PDL/PDH before reversing, and newly
       closed Daily sweep candles. Fires immediately when the 1H LTF prints
       an Internal CHoCH or CISD in the reversal direction.
     - Output: Alerts directly on `Internal CHoCH`, `CISD`, or
       `Internal CHoCH + CISD`. No Entry, SL, or TP fields.
     - Rule Tip: Works whether you select `1D` or `1H` in Alert Manager.

  4) PW Sweep (`mtf_pw_sweep`) — Previous Week Sweep
     - Fixed Pair: HTF Weekly (W) -> LTF 4 Hour (4H)
     - Process: Same sweep & direct LTF Internal CHoCH / CISD trigger engine as
       PD Sweep, tracking Previous Week High / Low on 4H candles.
     - Output: Direct trigger label only (no Entry / SL / TP).
     - Rule Tip: Works whether you select `1W` or `4H` in Alert Manager.

  5) PM Sweep (`mtf_pm_sweep`) — Previous Month Sweep
     - Fixed Pair: HTF Monthly (M) -> LTF Daily (1D)
     - Process: Same sweep & direct LTF Internal CHoCH / CISD trigger engine as
       PD Sweep, tracking Previous Month High / Low on Daily candles.
     - Output: Direct trigger label only (no Entry / SL / TP).
     - Rule Tip: Works whether you select `M` or `1D` in Alert Manager.

  6) MTF OTE (`mtf_ote`) — Optimal Trade Entry
     - Hierarchy: M->1D, 1W->4H, 1D->1H, 4H->15m
     - Process: Detects HTF retracement into the 61.8%–79% Optimal Trade Entry
       Fibonacci zone, followed by LTF confirmation (CISD / BOS / OB / FVG /
       IFVG / CHoCH).
     - Output: Includes Entry, SL, and TP (1:2.1 R:R).


5. CLASSIC SINGLE-TIMEFRAME EVENTS (25 EVENTS)
--------------------------------------------------------------------------------
  Market Structure : internal_choch, internal_bos, internal_bos_first,
                     swing_choch, swing_bos, swing_bos_first
  FVG              : fvg_tap, fvg_formed
  Order Blocks     : internal_ob_tap, internal_ob_tap_choch, internal_ob_tap_bos
  RSI              : rsi_up, rsi_down
  EMA              : ema_touch, ema_cross_up, ema_cross_down, ema_bull, ema_bear
  Fibonacci        : fib_tap_50, fib_tap_62, fib_tap_71, fib_tap_79, fib_zone
  3 Drive          : three_drive, three_drive_rsi


6. SUPPORTED TIMEFRAMES
--------------------------------------------------------------------------------
  UI Labels : 15m, 30m, 1H, 2H, 4H, 6H, 12H, 1D, 1W, M
  Bot Keys  : 15m, 30m, 1h, 2h, 4h, 6h, 12h, 1d, 1w, M  (also accepts 1M)


7. WEB APP WORKSPACE FEATURES
--------------------------------------------------------------------------------
  - Home Dashboard (Default View)
    Displays live BTCUSDT, ETHUSDT, and SOLUSDT prices with 24h % change in a
    clean multi-column layout plus watchlist movers & quick navigation.
    Clicking the SMC Sentinel icon returns to Home on both desktop and mobile.
  - Alert Manager
    Create, edit, toggle, or delete multi-timeframe SMC/indicator rules.
    Desktop sidebar shows a scrollable list of clickable alert cards; supports
    All-groups vs Any-one combine modes, Bullish/Bearish toggles, pair scoping,
    and Trend Filter conditions (Any trend / Strong >= 65 / HTF aligned).
  - Watchlist
    Manage tracked Bybit USDT pairs; sort by 24h price change %, inspect live
    price and composite 0–100 Trend Strength, and filter quickly.
  - Price Alerts
    Clean, chart-free target manager to create above/below alerts with notes,
    pause/resume, re-arm triggered targets, or delete alerts.
  - Trade Notes Panel
    Attach per-pair notes with timeframe, bias (Bullish/Bearish), external
    links, pinning, and automatic JPEG screenshot compression + lightbox viewer.
  - Strategy Glossary & Notifications
    Built-in reference modal explaining every event & MTF pipeline, plus
    configurable browser push notifications and alert chimes.


8. SETUP, CONFIGURATION & CLI COMMANDS
--------------------------------------------------------------------------------
Requirements (Python Bot):
  Python 3.10+ with:  numpy, requests, pyyaml
  (Install via:  pip install numpy requests pyyaml)

Quick Start:
  1. Edit `config.yaml` and fill in your Telegram credentials (or export
     environment variables TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID):
       telegram:
         bot_token: "YOUR_BOT_TOKEN"
         chat_id: "YOUR_CHAT_ID"
  2. Test Telegram connectivity:
       python bot.py --test-telegram
  3. Start the scanner + Web UI:
       python bot.py
  4. Open the Web UI in your browser:
       http://127.0.0.1:8080

Useful CLI Commands:
  python bot.py                                  Run scanner + Web UI
  python bot.py --no-web                         Run headless scanner only
  python bot.py --config /path/to/config.yaml    Use a custom config file
  python bot.py --test-telegram                  Send a Telegram test message
  python bot.py --check BTCUSDT 15m htf_fvg_dtap Inspect historical signals on
                                                 live Bybit candles
  python bot.py --check BTCUSDT 1d mtf_pd_sweep  Inspect PD Sweep (auto-maps to
                                                 D->1H)
  python bot.py --check ETHUSDT 1w mtf_pw_sweep  Inspect PW Sweep (auto-maps to
                                                 W->4H)
  python bot.py --check SOLUSDT M mtf_pm_sweep   Inspect PM Sweep (auto-maps to
                                                 M->1D)
  python -m unittest -v test_smc_mtf.py          Run automated MTF unit tests

Building the Standalone Web UI (Frontend Dev):
  npm install
  npm run dev          Start Vite dev server on port 3000
  npm run build:html   Build single-file standalone index.html for the bot

Notes on Security & Cloud Hosting:
  - Keep `bot_token`, `chat_id`, and `web.password` out of public Git repos
    (use environment variables on Render / VPS / Docker).
  - If binding `web.host: 0.0.0.0` for LAN/phone/cloud access, `web.password`
    (or `WEB_PASSWORD` env var) is required or the bot refuses to expose the UI.
  - If Bybit's default API domain is blocked in your server region, set
    `exchange.hostname: bytick.com` (or `BYBIT_HOSTNAME=bytick.com`).
================================================================================
