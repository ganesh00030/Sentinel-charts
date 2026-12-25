# SentinelCharts — Oracle Cloud Migration Runbook

Complete guide for moving SentinelCharts off Render (`https://sentinelcharts.onrender.com`) onto Oracle Cloud (`ap-hyderabad-1`) — starting on the temporary **`VM.Standard.E2.1.Micro` (1 OCPU / 1 GB RAM)** and migrating cleanly to **`VM.Standard.A1.Flex` (Ampere ARM)** once capacity opens.

---

## Current Status & Architecture

- **Temporary Server:** Oracle `VM.Standard.E2.1.Micro` (`ap-hyderabad-1`, Ubuntu)
  - Public IPv4: `140.245.213.229`
  - SSH Key (Windows): `$HOME\.ssh\oci.key` (copied from `E:\Sentinel charts\Oracle\ssh-key-2026-12-25.key`)
  - SSH Command:
    ```powershell
    ssh -i "$HOME\.ssh\oci.key" ubuntu@140.245.213.229
    ```
- **Target Server:** Oracle `VM.Standard.A1.Flex` (Always Free ARM)
  - Auto-retry script running in Android Termux (`~/retry.sh`, log at `~/retry.log`, 4-min interval)
  - Stack OCID: `ocid1.ormstack.oc1.ap-hyderabad-1.amaaaaaaydmfczyay5d6y5jh24r7esav4ri46laysk4apxproxeol73gthtq`
  - Note: Stack has `assign_public_ip = "false"` — after creation, attach a free Ephemeral Public IPv4 via **Instance details → Attached VNICs → IPv4 Addresses → Edit**.
- **Runtime Requirements (from repo `package.json`, `Dockerfile`, `render.yaml`):**
  - **Node.js 22** (`"start": "node server.ts"`)
  - Native build tools for `better-sqlite3`: `python3`, `make`, `g++`
  - Health endpoint: `GET /api/health`
  - Default port: `3000`
  - Persistent SQLite DB: `/opt/sentinelcharts/data/perpview.sqlite`
  - Process manager: `pm2`

---

## Part 1 — Temporary Deployment on `VM.Standard.E2.1.Micro`

### 1.1 Swapfile (4 GB — Required on 1 GB RAM)
Prevents OOM kills during `npm ci` and `vite build`:

```bash
sudo fallocate -l 4G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h
```

### 1.2 System Dependencies, Node 22 & PM2
```bash
sudo apt-get update
sudo apt-get install -y curl git python3 make g++ iptables-persistent
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs
sudo npm install -g pm2
node -v   # must be v22.x
```

### 1.3 Firewall Ports (80, 443, and 3000 for HTTP test)
1. **OCI Console:** **Networking → Virtual cloud networks → your VCN → your Subnet → Default Security List → Add Ingress Rules**
   - Source CIDR: `0.0.0.0/0`
   - IP Protocol: `TCP`
   - Destination Port Range: `80,443,3000`
2. **Ubuntu `iptables` (blocks ports by default on OCI images):**
   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 3000 -j ACCEPT
   sudo netfilter-persistent save
   ```

### 1.4 Clone Repo & Configure `.env` (Before Building)
`VITE_*` variables are embedded into `dist/` during `npm run build`, so create `.env` first.

```bash
sudo mkdir -p /opt/sentinelcharts
sudo chown -R ubuntu:ubuntu /opt/sentinelcharts
git clone https://github.com/YOUR_USERNAME/sentinelcharts.git /opt/sentinelcharts
cd /opt/sentinelcharts
mkdir -p data
nano .env
```

Copy real values from **Render → Environment** (never commit `.env` to git):

```env
NODE_ENV=production
PORT=3000
APP_URL="http://140.245.213.229:3000"
SQLITE_DB_PATH="/opt/sentinelcharts/data/perpview.sqlite"
CORS_ORIGINS="https://localhost,capacitor://localhost"

JWT_SECRET="<copy-from-render>"
TRADE_ENCRYPTION_KEY="<copy-from-render>"

TELEGRAM_BOT_TOKEN="<copy-from-render>"
TELEGRAM_CHAT_ID="<copy-from-render>"
TELEGRAM_AUTO_TOPICS="true"
TELEGRAM_TOPICS=""
DISPLAY_TIMEZONE="+05:30"

FCM_SERVER_KEY=""
FCM_SERVICE_ACCOUNT_JSON=""
VAPID_PUBLIC_KEY=""
VAPID_PRIVATE_KEY=""
VAPID_SUBJECT="mailto:alerts@sentinelchart.io"

GEMINI_API_KEY="<copy-from-render>"
GEMINI_API_BASE_URL=""

BYBIT_REST_BASE="https://api.bybit.com"
BYBIT_API_KEY=""
BYBIT_API_SECRET=""
BYBIT_TESTNET="false"
SERVER_BYBIT_OWNER_USER_IDS=""
TRADING_ENABLED="true"
MAX_ORDER_QTY=""

VITE_API_BASE_URL=""
VITE_WS_BASE_URL=""
VITE_APP_VERSION=""
VITE_APP_BUILD_CODE=""
VITE_GITHUB_REPO=""

VITE_FIREBASE_API_KEY="<copy-from-render>"
VITE_FIREBASE_AUTH_DOMAIN="<copy-from-render>"
VITE_FIREBASE_PROJECT_ID="<copy-from-render>"
VITE_FIREBASE_STORAGE_BUCKET="<copy-from-render>"
VITE_FIREBASE_MESSAGING_SENDER_ID="<copy-from-render>"
VITE_FIREBASE_APP_ID="<copy-from-render>"
VITE_FIREBASE_FIRESTORE_DATABASE_ID=""
```

### 1.5 Build & Start with PM2
```bash
cd /opt/sentinelcharts
npm ci --include=dev
NODE_OPTIONS="--max-old-space-size=2048" npm run build
pm2 start "npm start" --name sentinelcharts
pm2 save
pm2 startup
```

Run the `sudo env PATH=...` command printed by `pm2 startup` so PM2 restarts on VM reboot.

Verify:
```bash
curl -sS http://localhost:3000/api/health
pm2 logs sentinelcharts --lines 30
```

### 1.6 HTTPS Reverse Proxy (Required for Web Push / PWA / Android APK)
1. Create a domain or free DuckDNS subdomain (e.g., `sentinelcharts.duckdns.org`) pointing to `140.245.213.229`.
2. Update `APP_URL="https://your-domain"` in `/opt/sentinelcharts/.env` and rebuild:
   ```bash
   cd /opt/sentinelcharts
   NODE_OPTIONS="--max-old-space-size=2048" npm run build
   pm2 restart sentinelcharts
   ```
3. Install Caddy for automatic Let's Encrypt HTTPS:
   ```bash
   sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /etc/caddy/caddy-stable-archive-keyring.gpg
   curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
   sudo apt-get update && sudo apt-get install -y caddy
   printf 'your-domain {\n    reverse_proxy localhost:3000\n}\n' | sudo tee /etc/caddy/Caddyfile
   sudo systemctl reload caddy
   ```
   *(If you use Caddy HTTPS, you can remove the public TCP `3000` ingress rule from OCI Security List and `iptables` so only `80`/`443` are exposed.)*

### 1.7 Updating Code Later (Zero-Pain Deploy Script)
```bash
cd /opt/sentinelcharts
git pull origin main
npm ci --include=dev
NODE_OPTIONS="--max-old-space-size=2048" npm run build
pm2 restart sentinelcharts
curl -sS http://localhost:3000/api/health
```

---

## Part 2 — Cutover Checklist (Render → Oracle)

Do these in order so you never get duplicate Telegram alerts or split data:

1. **Test Oracle first** with `TELEGRAM_BOT_TOKEN` empty (or paused) until `/api/health`, login, charts, WebSockets, and paper trading all load cleanly.
2. **Pause/suspend Render** (or clear `TELEGRAM_BOT_TOKEN` on Render) immediately before enabling `TELEGRAM_BOT_TOKEN` on Oracle.
3. **Update CORS & Firebase Authorized Domains:**
   - In `.env`, include any frontend origins in `CORS_ORIGINS`.
   - In **Firebase Console → Authentication → Settings → Authorized domains**, add your Oracle HTTPS domain.
4. **Update Android Capacitor APK (if pointing to Render):**
   - Set `VITE_API_BASE_URL="https://your-domain"` and `VITE_WS_BASE_URL="wss://your-domain"` before running `npm run android:sync`.
5. **Confirm Telegram bot (`@SentinelChartBot`)** restores topics once in `pm2 logs sentinelcharts`.
6. **Confirm Bybit API keys / IP whitelist** (bonus: Oracle gives you a static IPv4 you can whitelist on Bybit for tighter security).

---

## Part 3 — Migrating from `E2.1.Micro` → Ampere `A1.Flex`

When Termux (`~/retry.log`) prints `SUCCESS! ARM A1.Flex instance created!`:

1. **Stop the Termux retry loop:**
   ```bash
   pkill -f retry.sh && termux-wake-unlock
   ```
2. **Attach Public IPv4** to the new A1.Flex VM in OCI Console (**Instance details → Attached VNICs → IPv4 Addresses → Edit → Ephemeral public IP**).
   - Optional: upgrade the IP to **Reserved Public IP** so it stays permanent even if you recreate the VM.
3. **Prepare the new A1.Flex VM:**
   - Run **Steps 1.2 (Node 22 + build tools + PM2)**, **1.3 (Firewall)**, and **1.4 (`git clone` into `/opt/sentinelcharts`)**.
   - **Skip the 4 GB swapfile** (A1.Flex has 6–24 GB RAM).
4. **Stop E2 Micro & copy `.env` + SQLite DB to Ampere:**
   On the old `E2.1.Micro`:
   ```bash
   pm2 stop sentinelcharts
   ```
   Back up cleanly (avoid copying mid-write):
   ```bash
   tar -czf ~/sentinel-backup.tar.gz -C /opt/sentinelcharts .env data
   ```
   Copy from your PC (or directly VM-to-VM) into the new Ampere VM:
   ```bash
   scp ubuntu@140.245.213.229:~/sentinel-backup.tar.gz .
   scp sentinel-backup.tar.gz ubuntu@NEW_AMPERE_IP:~/
   ```
   Extract on Ampere:
   ```bash
   tar -xzf ~/sentinel-backup.tar.gz -C /opt/sentinelcharts
   ```
5. **Rebuild native modules for ARM64 & start on Ampere:**
   *(Do NOT copy `node_modules` from x86 E2 Micro to ARM64 Ampere — `better-sqlite3` must install/compile for ARM64.)*
   ```bash
   cd /opt/sentinelcharts
   npm ci --include=dev
   npm run build
   pm2 start "npm start" --name sentinelcharts
   pm2 save
   pm2 startup
   curl -sS http://localhost:3000/api/health
   ```
6. **Switch DNS / DuckDNS & Caddy** to `NEW_AMPERE_IP`, verify HTTPS + Telegram + Bybit, then **terminate the temporary `E2.1.Micro`** instance (and delete its boot volume if no longer needed).

---

## Rollback Plan

- Keep the Render service **suspended (not deleted)** until Oracle has run cleanly for 48+ hours.
- To roll back instantly: `pm2 stop sentinelcharts` on Oracle, then resume Render.

---

## Antigravity Quick Checks / Pending Code Improvements

Optional follow-ups you can handle inside Antigravity during migration:
- Silence the harmless `express-rate-limit` deprecation warning (`import { rateLimit } from 'express-rate-limit'`).
- Add a GitHub Actions SSH deploy workflow (or webhook) so `git push main` auto-deploys to Oracle.
- Configure automated daily SQLite backup (`sqlite3 /opt/sentinelcharts/data/perpview.sqlite ".backup ..."` via cron).
- Check Caddy access logs and verify `GET /api/health` returns HTTP `200` continuously.
- Verify Android APK `VITE_API_BASE_URL` / `VITE_WS_BASE_URL` points to your final Oracle HTTPS domain.
- Note on paper trades: close the two old pre-fix `CLANKERUSDT` and `DOGEUSDT` paper positions (opened before the fresh-price / bracket validation fix) if still present in your database.
