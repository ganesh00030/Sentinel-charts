# SENTINEL CHART — Bybit Linear Perpetual Futures Terminal

Production-grade TradingView-class crypto futures terminal powered **exclusively by Bybit V5 Linear Perpetual Futures** (`category=linear`, `contractType=LinearPerpetual`, `status=Trading`), featuring a shared full-stack Node.js + SQLite backend, a Desktop Web Workstation, and a native Capacitor Android App.

## Key Capabilities
- **Bybit V5 Linear Perpetual Data Only:** Live symbol discovery (900+ USDT/USDC perpetuals), infinite scroll-back historical OHLCV klines, and multiplexed WebSocket feeds (`kline`, `tickers`, `orderbook.50`, `allLiquidation`).
- **Lightweight Charts v5 Engine:** Free X/Y/Z axis scrolling and zooming, Auto-scale (`A`) & Log-scale (`L`) toggles, live **Bar Countdown** timer, floating "Scroll to Present Candle" control, multi-chart layouts (`1x1`, `1x2`, `2x1`, `2x2`), and historical Bar Replay with paper-trading P&L.
- **SMC Sentinel Overlays & Indicators:** Swing/Internal `BOS` & `CHoCH`, Order Blocks, Equal Highs/Lows, `PDH/PDL`, `PWH/PWL`, `PMH/PML`, multi-timeframe bias table, EMA/SMA/RSI/MACD/VWAP/BB/ATR, plus Custom JS Indicator scripting.
- **24/7 Server-Side Alerts & Personal Notes:** Price crosses, SMC structure breaks, RSI/EMA alerts with **In-App**, **Telegram Bot Webhook** (with one-click Chat ID verification ping), and **Android Push (FCM)** delivery, plus per-symbol timestamped notes with composite chart PNG snapshots.
- **Mobile & Android Native Experience:** Vertical rollable USDT pair & timeframe drum pickers, bespoke SMC Sentinel Bot iconography, OLED status bar, haptic feedback, landscape edge-to-edge charting, and instant public market-data offline cache.

## Deploy to Render Web Service (from GitHub)
1. Push this repository to GitHub.
2. In **Render Dashboard**, click **New → Blueprint** (uses `render.yaml`) or **New → Web Service** connected to your repo.
3. Configure environment variables on Render:
   - `JWT_SECRET` — strong random 32+ byte secret (auto-generated in `render.yaml`).
   - `SQLITE_DB_PATH` — `/var/data/perpview.sqlite` (paired with a persistent disk mounted at `/var/data`).
   - `TELEGRAM_BOT_TOKEN` *(optional)* — Telegram BotFather token to enable live Telegram webhook alerts & verification pings.
   - `FCM_SERVER_KEY` *(optional)* — Firebase Cloud Messaging key for Android push notifications.
4. Build command: `npm install && npm run build`
5. Start command: `npm start`

## Build the Android App (Capacitor + Gradle)
1. Point the Android build to your live Render backend URL:
   ```bash
   export VITE_API_BASE_URL="https://your-service.onrender.com"
   npm run android:sync
   ```
2. Open in Android Studio (`npm run android:open`) or build via Gradle:
   ```bash
   cd android && ./gradlew assembleDebug
   ```
3. Or trigger the included GitHub Actions workflow **Build SENTINEL CHART Android APK** (`.github/workflows/android-apk.yml`) to download `app-debug.apk` directly from GitHub Artifacts.
