import type { CapacitorConfig } from '@capacitor/cli';

const LIVE_SERVER_URL = (
  process.env.VITE_API_BASE_URL?.trim() || 'https://sentinel-charts.onrender.com'
).replace(/\/+$/, '');
const LIVE_SERVER_HOST = new URL(LIVE_SERVER_URL).hostname;

const config: CapacitorConfig = {
  appId: 'io.sentinelchart.perpview',
  appName: 'Sentinel Chart Terminal',
  webDir: 'dist',
  backgroundColor: '#07090e',
  server: {
    url: LIVE_SERVER_URL,
    cleartext: false,
    androidScheme: 'https',
    allowNavigation: [LIVE_SERVER_HOST],
    errorPath: 'offline-retry.html',
  },
  android: {
    backgroundColor: '#07090e',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: 'DARK',
      backgroundColor: '#07090e',
    },
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
};

export default config;
