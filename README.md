# SENTINEL CHART — Bybit Linear Perpetual Futures Terminal

Production-grade TradingView-class crypto futures terminal powered **exclusively by Bybit V5 Linear Perpetual Futures** (`category=linear`, `contractType=LinearPerpetual`, `status=Trading`), featuring Firebase Cloud Firestore real-time workspace sync, a shared Node.js + SQLite backend, a Desktop Web Workstation, and a native Capacitor Android App.

## Key Capabilities
- **Bybit V5 Linear Perpetual Data Only:** Direct browser-to-Bybit public REST & WebSocket market feeds (`kline`, `tickers`, `orderbook.50`, `allLiquidation`) with automatic server fallback — keeping server bandwidth minimal.
- **Firebase Cloud Firestore Sync & Direct Google Sign-In:** Real-time cross-device sync of charts, layouts, watchlists, drawings, notes, and alerts across Desktop, Mobile Web, and Android via Google Sign-In.
- **SMC Sentinel Overlays & Indicators:** Swing/Internal `BOS` & `CHoCH`, Order Blocks, FVG, Equal Highs/Lows, `PDH/PDL`, `PWH/PWL`, `PMH/PML`, multi-timeframe bias table, EMA/SMA/RSI/MACD/VWAP/BB/ATR, plus Custom JS Indicator scripting.
- **24/7 Server-Side Alerts & Personal Notes:** Price crosses, SMC structure breaks, RSI/EMA alerts with **In-App**, **Telegram Bot Webhook**, and **Android Push (FCM)** delivery.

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

