import type { CapacitorConfig } from '@capacitor/cli';

const LIVE_SERVER_URL = (process.env.VITE_API_BASE_URL?.trim() || '').replace(/\/+$/, '');
const LIVE_SERVER_HOST = LIVE_SERVER_URL ? new URL(LIVE_SERVER_URL).hostname : '';

const config: CapacitorConfig = {
  appId: 'io.sentinelchart.perpview',
  appName: 'Sentinel Chart Terminal',
  webDir: 'dist',
  backgroundColor: '#07090e',
  server: LIVE_SERVER_URL
    ? {
        url: LIVE_SERVER_URL,
        cleartext: false,
        androidScheme: 'https',
        allowNavigation: [LIVE_SERVER_HOST],
        errorPath: 'offline-retry.html',
      }
    : {
        androidScheme: 'https',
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
