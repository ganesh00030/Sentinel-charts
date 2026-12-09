import { Capacitor, registerPlugin } from '@capacitor/core';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';
import { PushNotifications } from '@capacitor/push-notifications';

interface SentinelDevicePlugin {
  isFcmConfigured(): Promise<{ configured: boolean }>;
  checkNotificationPermission(): Promise<{
    granted: boolean;
    enabled: boolean;
    state: 'granted' | 'prompt' | 'denied';
  }>;
  requestNotificationPermission(): Promise<{
    granted: boolean;
    enabled: boolean;
    state: 'granted' | 'prompt' | 'denied';
  }>;
  showAlertNotification(options: {
    id: string;
    title: string;
    body: string;
    symbol?: string;
    triggeredAt?: string;
  }): Promise<{ shown: boolean }>;
  configureBackgroundAlertSync(options: {
    apiBaseUrl: string;
    enabled: boolean;
  }): Promise<{ configured: boolean }>;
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

const DEFAULT_ANDROID_API_BASE_URL = 'https://sentinelcharts.onrender.com';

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

export const HAPTIC_COOLDOWN_MS = 120;
export const SCROLL_TICK_HAPTIC_COOLDOWN_MS = 110;

let lastHapticAt = 0;
let lastScrollTickHapticAt = 0;

export function shouldAllowHapticTick(
  now: number,
  lastAt: number,
  cooldownMs: number
): boolean {
  return now - lastAt >= cooldownMs;
}

export async function triggerHaptic(intensity: 'light' | 'medium' = 'light'): Promise<void> {
  if (!isNativeAndroid()) return;
  const now = Date.now();
  if (!shouldAllowHapticTick(now, lastHapticAt, HAPTIC_COOLDOWN_MS)) return;
  lastHapticAt = now;

  if (intensity === 'light') {
    try {
      await SentinelDevice.tickHaptic();
      return;
    } catch {
      // Fallback for older native APK shells
    }
  }

  try {
    await Haptics.impact({
      style: ImpactStyle.Light,
    });
  } catch {
    // Ignore unsupported devices
  }
}

/**
 * Subtle, heavily throttled tick vibration for vertical scroll wheel detents (USDT pairs & timeframes).
 * Uses Android's native VibrationEffect.EFFECT_TICK (with 3ms Capacitor Haptics fallback
 * for older APK shells) and navigator.vibrate(2) on mobile web/PWA browsers.
 */
export async function triggerScrollTickHaptic(): Promise<void> {
  const now = Date.now();
  if (!shouldAllowHapticTick(now, lastScrollTickHapticAt, SCROLL_TICK_HAPTIC_COOLDOWN_MS)) {
    return;
  }
  lastScrollTickHapticAt = now;

  if (isNativeAndroid()) {
    try {
      await SentinelDevice.tickHaptic();
      return;
    } catch {
      // Fallback for older native APK builds without tickHaptic()
    }
    try {
      await Haptics.vibrate({ duration: 3 });
    } catch {
      // Ignore unsupported devices
    }
    return;
  }

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(2);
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

const DISPATCHED_DEVICE_NOTIF_IDS_KEY = 'sentinel_dispatched_device_notifs_v1';
const dispatchedDeviceNotifIdsMemory = new Set<string>();

function markDeviceNotificationDispatched(id: string): boolean {
  const clean = id.trim();
  if (!clean) return true;
  if (dispatchedDeviceNotifIdsMemory.has(clean)) return false;
  dispatchedDeviceNotifIdsMemory.add(clean);
  if (dispatchedDeviceNotifIdsMemory.size > 150) {
    const first = dispatchedDeviceNotifIdsMemory.values().next().value;
    if (first) dispatchedDeviceNotifIdsMemory.delete(first);
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(DISPATCHED_DEVICE_NOTIF_IDS_KEY);
      const parsed: string[] = raw ? (JSON.parse(raw) as string[]) : [];
      if (Array.isArray(parsed) && parsed.includes(clean)) {
        return false;
      }
      const next = [...(Array.isArray(parsed) ? parsed : []), clean].slice(-120);
      window.localStorage.setItem(DISPATCHED_DEVICE_NOTIF_IDS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage limits
  }
  return true;
}

export async function getDeviceNotificationPermissionState(): Promise<{
  supported: boolean;
  granted: boolean;
  state: 'granted' | 'prompt' | 'denied';
}> {
  if (isNativeAndroid()) {
    try {
      const res = await SentinelDevice.checkNotificationPermission();
      return {
        supported: true,
        granted: Boolean(res?.granted),
        state: res?.state ?? (res?.granted ? 'granted' : 'prompt'),
      };
    } catch {
      return { supported: true, granted: false, state: 'prompt' };
    }
  }
  if (typeof window !== 'undefined' && typeof Notification !== 'undefined') {
    const perm = Notification.permission;
    return {
      supported: true,
      granted: perm === 'granted',
      state: perm === 'granted' ? 'granted' : perm === 'denied' ? 'denied' : 'prompt',
    };
  }
  return { supported: false, granted: false, state: 'denied' };
}

export async function requestDeviceNotificationPermission(): Promise<{
  supported: boolean;
  granted: boolean;
  state: 'granted' | 'prompt' | 'denied';
}> {
  if (isNativeAndroid()) {
    try {
      const res = await SentinelDevice.requestNotificationPermission();
      return {
        supported: true,
        granted: Boolean(res?.granted),
        state: res?.state ?? (res?.granted ? 'granted' : 'prompt'),
      };
    } catch {
      return { supported: true, granted: false, state: 'prompt' };
    }
  }
  if (typeof window !== 'undefined' && typeof Notification !== 'undefined') {
    if (Notification.permission === 'granted') {
      return { supported: true, granted: true, state: 'granted' };
    }
    if (Notification.permission === 'denied') {
      return { supported: true, granted: false, state: 'denied' };
    }
    try {
      const next = await Notification.requestPermission();
      return {
        supported: true,
        granted: next === 'granted',
        state: next === 'granted' ? 'granted' : next === 'denied' ? 'denied' : 'prompt',
      };
    } catch {
      return { supported: true, granted: false, state: 'prompt' };
    }
  }
  return { supported: false, granted: false, state: 'denied' };
}

export async function syncAndroidBackgroundAlertPoller(enabled: boolean): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const apiBaseUrl = getApiBaseUrl() || DEFAULT_ANDROID_API_BASE_URL;
    const res = await SentinelDevice.configureBackgroundAlertSync({ apiBaseUrl, enabled });
    return Boolean(res?.configured);
  } catch {
    return false;
  }
}

export async function dispatchDeviceAlertNotification(input: {
  id: string;
  symbol: string;
  title: string;
  body: string;
  triggeredAt?: string;
  allowForegroundWebNotification?: boolean;
}): Promise<boolean> {
  if (!markDeviceNotificationDispatched(input.id)) {
    return false;
  }

  if (isNativeAndroid()) {
    try {
      const res = await SentinelDevice.showAlertNotification({
        id: input.id,
        title: input.title,
        body: input.body,
        symbol: input.symbol,
        triggeredAt: input.triggeredAt,
      });
      return Boolean(res?.shown);
    } catch {
      return false;
    }
  }

  try {
    if (
      typeof window !== 'undefined' &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted' &&
      (input.allowForegroundWebNotification ||
        (typeof document !== 'undefined' && document.visibilityState !== 'visible'))
    ) {
      new Notification(input.title, {
        body: input.body,
        tag: input.id,
      });
      return true;
    }
  } catch {
    // Ignore restricted browser Notification constructor contexts
  }
  return false;
}

export async function registerAndroidFcmPush(
  onTokenReceived: (token: string) => void
): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};

  try {
    // Always ensure Android OS notification channel & runtime permission are enabled even without google-services.json
    await requestDeviceNotificationPermission().catch(() => {});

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
