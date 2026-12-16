# SENTINEL CHART — Bybit Linear Perpetual Futures Terminal

Production-grade TradingView-class crypto futures terminal powered **exclusively by Bybit V5 Linear Perpetual Futures** (`category=linear`, `contractType=LinearPerpetual`, `status=Trading`), featuring Firebase Cloud Firestore real-time workspace sync, a shared Node.js + SQLite backend, a Desktop Web Workstation, and a native Capacitor Android App.

## Key Capabilities
- **Bybit V5 Linear Perpetual Data Only:** Direct browser-to-Bybit public REST & WebSocket market feeds (`kline`, `tickers`, `orderbook.50`, `allLiquidation`) with automatic server fallback — keeping server bandwidth minimal.
- **Firebase Cloud Firestore Sync & Direct Google Sign-In:** Real-time cross-device sync of charts, layouts, watchlists, drawings, notes, and alerts across Desktop, Mobile Web, and Android via Google Sign-In.
- **SMC Sentinel Overlays & Indicators:** Swing/Internal `BOS` & `CHoCH`, Order Blocks, FVG, Equal Highs/Lows, `PDH/PDL`, `PWH/PWL`, `PMH/PML`, multi-timeframe bias table, EMA/SMA/RSI/MACD/VWAP/BB/ATR, plus Custom JS Indicator scripting.
- **24/7 Hybrid Alerts & Live-Account Journaling:** Price, Trendline, Rectangle, RSI/EMA, and non-repainting closed-candle SMC alerts delivered via **In-App (SSE + Web Push)**, **Telegram Bot**, and **Android Push (FCM / background monitor)**, plus automated trade journaling for live `bybit_1` and `bybit_2` accounts.

## Hybrid Alert & Bandwidth Architecture
- **Charts Unchanged (Real-Time Live):** Open desktop, mobile web, and Android charts continue streaming real-time 60fps candles, tickers, and order books directly from Bybit WebSockets.
- **Instant Price & Drawing Alerts:** Armed Price Cross, Trendline, and Rectangle alerts stay pinned on live WebSocket `tickers.*` streams for tick-by-tick triggers; per-symbol non-SMC candle rules keep a 30s fallback catch-up check.
- **5-Minute UTC SMC Watchlist Sweeps:** Watchlist SMC scanning no longer pins 24/7 `kline.*` WebSocket streams across every coin and timeframe; closed bars are evaluated on aligned 5-minute UTC sweeps (`:00:06`, `:05:06`, `:10:06`, ...) fetching only `limit=5` (skipping open/evaluated symbols and auto-healing gaps >4 bars).
- **5-Minute Client Catch-Up:** Foreground web (`pullMissedAlertLogs`) and Android background wakeups (`BackgroundAlertStreamManager`, `AlertPollAlarmReceiver`, `AlertPollJobService`) run REST catch-up every 5 minutes while instant delivery remains active via SSE, Web Push, and FCM.

## Deploy to Render Web Service (from GitHub)
1. Push this repository to GitHub.
2. In **Render Dashboard**, click **New → Web Service** (Docker runtime via `Dockerfile`) or **New → Blueprint** (`render.yaml`) connected to your repo.
3. Configure environment variables (`JWT_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `GEMINI_API_KEY`, and Firebase `VITE_FIREBASE_*` keys as needed).

## UI & Design System
- **SENTINEL Theme (`SENTINEL_THEME.md`):** Built on shadcn (`base-nova` / Base UI + Tailwind CSS v4) with dark OKLCH design tokens, `Roboto Variable` typography, and native `@luxalgo/vela` chart dialog bindings defined in `src/index.css` and `components.json`.

## Build the Android App (Capacitor + Gradle)
1. Point the Android build to your own Render URL (via local env or GitHub Repository Secret `RENDER_API_BASE_URL`):
   ```bash
   export VITE_API_BASE_URL="https://your-service.onrender.com"
   npm run android:sync
   ```
2. Open in Android Studio (`npm run android:open`) or run the GitHub Actions workflow **Build Sentinel Chart Terminal Android APK** (`.github/workflows/android-apk.yml`) with your `render_url` input or `RENDER_API_BASE_URL` secret.

