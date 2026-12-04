---
title: Sentinel Chart Terminal
emoji: 📈
colorFrom: blue
colorTo: green
sdk: docker
app_port: 7860
---

# SENTINEL CHART — Bybit Linear Perpetual Futures Terminal

Production-grade TradingView-class crypto futures terminal powered **exclusively by Bybit V5 Linear Perpetual Futures** (`category=linear`, `contractType=LinearPerpetual`, `status=Trading`), featuring Firebase Cloud Firestore real-time workspace sync, a shared Node.js + SQLite backend, a Desktop Web Workstation, and a native Capacitor Android App.

## Key Capabilities
- **Bybit V5 Linear Perpetual Data Only:** Direct browser-to-Bybit public REST & WebSocket market feeds (`kline`, `tickers`, `orderbook.50`, `allLiquidation`) with automatic server fallback — keeping server bandwidth near zero.
- **Firebase Cloud Firestore Sync & Direct Google Sign-In:** Real-time cross-device sync of charts, layouts, watchlists, drawings, notes, and alerts across Desktop, Mobile Web, and Android via Google Sign-In.
- **SMC Sentinel Overlays & Indicators:** Swing/Internal `BOS` & `CHoCH`, Order Blocks, FVG, Equal Highs/Lows, `PDH/PDL`, `PWH/PWL`, `PMH/PML`, multi-timeframe bias table, EMA/SMA/RSI/MACD/VWAP/BB/ATR, plus Custom JS Indicator scripting.
- **24/7 Server-Side Alerts & Personal Notes:** Price crosses, SMC structure breaks, RSI/EMA alerts with **In-App**, **Telegram Bot Webhook**, and **Android Push (FCM)** delivery.

## Option A: Deploy Free to Hugging Face Spaces (Recommended — No 5 GB Bandwidth Cap, 2 vCPU + 16 GB RAM)
1. Go to [huggingface.co/new-space](https://huggingface.co/new-space).
2. Enter a Space name (e.g. `sentinel-charts`), choose **Docker** as the Space SDK (select **Blank**), and choose **CPU Basic (Free — 2 vCPU, 16 GB RAM)**.
3. Push or mirror this repository to your Hugging Face Space git remote (the included `Dockerfile` and `app_port: 7860` frontmatter work out-of-the-box).
4. In your Space **Settings → Variables and secrets**, add:
   - `JWT_SECRET` *(Secret)* — any random 32+ character string.
   - `TELEGRAM_BOT_TOKEN` *(Secret, optional)* — your Telegram BotFather token.
   - `TELEGRAM_CHAT_ID` *(Secret, optional)* — default Telegram chat ID.
   - `GEMINI_API_KEY` *(Secret, optional)* — for AI Chart Bot.
5. Your direct Space URL will be `https://<your-hf-username>-<space-name>.hf.space` — add that domain to **Firebase Console → Authentication → Settings → Authorized domains** for Google Sign-In.

## Option B: Deploy to Render Web Service (from GitHub)
1. Push this repository to GitHub.
2. In **Render Dashboard**, click **New → Blueprint** (uses `render.yaml`) or **New → Web Service** connected to your repo.
3. Build command: `npm install && npm run build` · Start command: `npm start`.

## Build the Android App (Capacitor + Gradle)
1. Point the Android build to your live backend URL (Hugging Face Space or Render):
   ```bash
   export VITE_API_BASE_URL="https://<your-hf-username>-<space-name>.hf.space"
   npm run android:sync
   ```
2. Open in Android Studio (`npm run android:open`) or trigger the GitHub Actions workflow **Build SENTINEL CHART Android APK** (`.github/workflows/android-apk.yml`).

