import { Capacitor, registerPlugin } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';
import { PushNotifications } from '@capacitor/push-notifications';

interface SentinelDevicePlugin {
  isFcmConfigured(): Promise<{ configured: boolean }>;
  saveAuthToken(options: { token: string }): Promise<{ saved: boolean }>;
  getAuthToken(): Promise<{ token: string | null }>;
  clearAuthToken(): Promise<{ cleared: boolean }>;
  tickHaptic(): Promise<{ performed: boolean }>;
}

const SentinelDevice = registerPlugin<SentinelDevicePlugin>('SentinelDevice');

/**
 * Native Android & Render Backend runtime bridge for SENTINEL CHART TERMINAL.
 * On Web, uses same-origin relative URLs (/api/* and /ws).
 * On Capacitor Android APK, routes API & WebSocket traffic to VITE_API_BASE_URL (Render Web Service).
 */

const DEFAULT_ANDROID_API_BASE_URL = 'https://sentinel-charts.onrender.com';

export function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function getApiBaseUrl(): string {
  const configured = (import.meta.env?.VITE_API_BASE_URL as string | undefined)?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined') {
    const origin = window.location.origin;
    if (origin && !origin.startsWith('file://') && !origin.startsWith('capacitor://')) {
      return origin.replace(/\/+$/, '');
    }
  }
  if (isNativeAndroid()) {
    return DEFAULT_ANDROID_API_BASE_URL;
  }
  return '';
}

export function resolveApiUrl(path: string): string {
  const base = getApiBaseUrl();
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

export function resolveWsUrl(): string {
  const configuredWs = (import.meta.env?.VITE_WS_BASE_URL as string | undefined)?.trim();
  if (configuredWs) {
    return configuredWs.replace(/\/+$/, '');
  }

  const base = getApiBaseUrl();
  if (base) {
    try {
      const parsed = new URL(base);
      const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${wsProtocol}//${parsed.host}/ws`;
    } catch {
      // Fallback below
    }
  }

  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export async function initNativeAndroidShell(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: '#07090e' });
  } catch {
    // Non-fatal outside Android WebView
  }
}

export async function triggerHaptic(intensity: 'light' | 'medium' = 'light'): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await Haptics.impact({
      style: intensity === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light,
    });
  } catch {
    // Ignore unsupported devices
  }
}

let lastScrollTickHapticAt = 0;

/**
 * Tiny crisp tick vibration for vertical scroll wheel detents (USDT pairs & timeframes).
 * Uses Android's native VibrationEffect.EFFECT_TICK (with 8ms Capacitor Haptics fallback
 * for older APK shells) and navigator.vibrate(6) on mobile web/PWA browsers.
 */
export async function triggerScrollTickHaptic(): Promise<void> {
  const now = Date.now();
  if (now - lastScrollTickHapticAt < 22) return;
  lastScrollTickHapticAt = now;

  if (isNativeAndroid()) {
    try {
      await SentinelDevice.tickHaptic();
      return;
    } catch {
      // Fallback for older native APK builds without tickHaptic()
    }
    try {
      await Haptics.vibrate({ duration: 8 });
    } catch {
      // Ignore unsupported devices
    }
    return;
  }

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(6);
    }
  } catch {
    // Ignore browsers blocking vibration outside user gesture
  }
}

export async function isAndroidFcmConfigured(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await SentinelDevice.isFcmConfigured();
    return Boolean(res?.configured);
  } catch {
    return false;
  }
}

export async function saveNativeAuthToken(token: string): Promise<void> {
  if (!isNativeAndroid() || !token) return;
  try {
    await SentinelDevice.saveAuthToken({ token });
  } catch {
    // Non-fatal if plugin unavailable
  }
}

export async function getNativeAuthToken(): Promise<string | null> {
  if (!isNativeAndroid()) return null;
  try {
    const res = await SentinelDevice.getAuthToken();
    return typeof res?.token === 'string' && res.token.trim() ? res.token.trim() : null;
  } catch {
    return null;
  }
}

export async function clearNativeAuthToken(): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await SentinelDevice.clearAuthToken();
  } catch {
    // Non-fatal if plugin unavailable
  }
}

export async function registerAndroidFcmPush(
  onTokenReceived: (token: string) => void
): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};

  try {
    // Guard against calling PushNotifications.register() when google-services.json was not
    // bundled into the APK — otherwise @capacitor/push-notifications invokes
    // FirebaseMessaging.getInstance(), throwing a fatal RuntimeException on the Capacitor thread.
    const fcmReady = await isAndroidFcmConfigured();
    if (!fcmReady) return () => {};

    let perm = await PushNotifications.checkPermissions();
    if (perm.receive === 'prompt') {
      perm = await PushNotifications.requestPermissions();
    }
    if (perm.receive !== 'granted') return () => {};

    const regListener = await PushNotifications.addListener('registration', (token) => {
      if (token.value) onTokenReceived(token.value);
    });

    await PushNotifications.register();

    return () => {
      void regListener.remove();
    };
  } catch {
    return () => {};
  }
}
