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
    token?: string;
  }): Promise<{ configured: boolean }>;
  getBackgroundAlertDiagnostics(): Promise<{
    hasCredentials: boolean;
    notificationsEnabled: boolean;
    ignoringBatteryOptimizations: boolean;
    foregroundServiceActive?: boolean;
    exactAlarmAllowed?: boolean;
    lastPollAtMs: number;
    lastPollHttpCode: number;
    lastPollError: string;
    lastPollDelivered: number;
  }>;
  openBatteryOptimizationSettings(): Promise<{ opened: boolean }>;
  openExactAlarmSettings(): Promise<{ opened: boolean }>;
  saveAuthToken(options: { token: string }): Promise<{ saved: boolean }>;
  getAuthToken(): Promise<{ token: string | null }>;
  clearAuthToken(): Promise<{ cleared: boolean }>;
  saveSnapshotToGallery(options: {
    dataUrl: string;
    filename: string;
  }): Promise<{ saved: boolean; uri?: string; location?: string }>;
  saveJsonBackupFile(options: {
    jsonText: string;
    filename: string;
  }): Promise<{ saved: boolean; uri?: string; location?: string }>;
  shareSnapshotImage(options: {
    dataUrl: string;
    filename: string;
    title?: string;
    text?: string;
  }): Promise<{ shared: boolean }>;
  copySnapshotImage(options: {
    dataUrl: string;
    filename: string;
  }): Promise<{ copied: boolean }>;
  tickHaptic(): Promise<{ performed: boolean }>;
  getAppVersion(): Promise<{
    versionName: string;
    versionCode: number;
    packageName: string;
  }>;
  openReleaseDownloadUrl(options: { url: string }): Promise<{ opened: boolean }>;
  canInstallApkUpdates(): Promise<{ allowed: boolean }>;
  openUnknownAppSourcesSettings(): Promise<{ opened: boolean }>;
  cancelApkUpdateDownload(): Promise<{ cancelled: boolean }>;
  downloadAndVerifyApkUpdate(options: { url: string }): Promise<{
    downloaded: boolean;
    versionName: string;
    versionCode: number;
    size: number;
    canInstallPackages: boolean;
  }>;
  installDownloadedApkUpdate(): Promise<{
    started: boolean;
    needsPermission: boolean;
  }>;
  openInAppAuthTab(options: { url: string }): Promise<{
    opened: boolean;
    mode?: 'custom_tab' | 'browser_fallback';
  }>;
  addListener(
    eventName: 'updateDownloadProgress',
    listenerFunc: (event: ApkUpdateDownloadProgress) => void
  ): Promise<{ remove: () => Promise<void> }>;
}

export type ApkUpdateDownloadPhase =
  | 'downloading'
  | 'verifying'
  | 'ready'
  | 'installing'
  | 'cancelled'
  | 'error';

export interface ApkUpdateDownloadProgress {
  phase: ApkUpdateDownloadPhase;
  progress: number;
  bytesDownloaded: number;
  totalBytes: number;
  message: string;
}

export type NativeTradeHapticPattern = 'tick' | 'order_fill' | 'alert' | 'error';

export interface NativeDevicePerformanceInfo {
  totalRamMb: number;
  availableRamMb: number;
  isLowRamDevice: boolean;
  isPowerSaveMode: boolean;
  refreshRateHz: number;
  sdkInt: number;
  networkType: 'wifi' | 'cellular' | 'ethernet' | 'other' | 'none' | 'unknown';
}

interface SentinelTerminalEnhancementsPlugin {
  setKeepScreenOn(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  setPreferredRefreshRate(options: { highRefresh: boolean }): Promise<{
    applied: boolean;
    refreshRateHz: number;
  }>;
  getDevicePerformanceInfo(): Promise<NativeDevicePerformanceInfo>;
  getRuntimeServerInfo(): Promise<{
    liveServerUrl: string;
    isLiveRemote: boolean;
  }>;
  clearWebCacheAndReload(): Promise<{ reloaded: boolean }>;
  performTradeHaptic(options: { pattern: NativeTradeHapticPattern }): Promise<{
    performed: boolean;
  }>;
}

const SentinelDevice = registerPlugin<SentinelDevicePlugin>('SentinelDevice');
const SentinelTerminalEnhancements = registerPlugin<SentinelTerminalEnhancementsPlugin>(
  'SentinelTerminalEnhancements'
);

/**
 * Native Android & Render Backend runtime bridge for SENTINEL CHART TERMINAL.
 * On Web, uses same-origin relative URLs (/api/* and /ws).
 * On Capacitor Android APK, routes API & WebSocket traffic to VITE_API_BASE_URL (Render Web Service).
 */

const DEFAULT_ANDROID_API_BASE_URL = '';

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
  try {
    const perf = await getNativeDevicePerformanceInfo();
    if (!perf?.isPowerSaveMode) {
      await setNativeHighRefreshRate(true);
    }
  } catch {
    // Older APK shells without SentinelTerminalEnhancementsPlugin safely ignore this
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

export interface AndroidBackgroundAlertDiagnostics {
  supported: boolean;
  hasCredentials: boolean;
  notificationsEnabled: boolean;
  ignoringBatteryOptimizations: boolean;
  foregroundServiceActive: boolean;
  exactAlarmAllowed: boolean;
  lastPollAtMs: number;
  lastPollHttpCode: number;
  lastPollError: string;
  lastPollDelivered: number;
}

export async function syncAndroidBackgroundAlertPoller(
  enabled: boolean,
  token?: string
): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const apiBaseUrl = getApiBaseUrl() || DEFAULT_ANDROID_API_BASE_URL;
    if (!apiBaseUrl) return false;
    const res = await SentinelDevice.configureBackgroundAlertSync({
      apiBaseUrl,
      enabled,
      ...(token && token.trim() ? { token: token.trim() } : {}),
    });
    return Boolean(res?.configured);
  } catch {
    return false;
  }
}

export async function getAndroidBackgroundAlertDiagnostics(): Promise<AndroidBackgroundAlertDiagnostics> {
  if (!isNativeAndroid()) {
    return {
      supported: false,
      hasCredentials: false,
      notificationsEnabled: false,
      ignoringBatteryOptimizations: true,
      foregroundServiceActive: false,
      exactAlarmAllowed: true,
      lastPollAtMs: 0,
      lastPollHttpCode: 0,
      lastPollError: '',
      lastPollDelivered: 0,
    };
  }
  try {
    const res = await SentinelDevice.getBackgroundAlertDiagnostics();
    return {
      supported: true,
      hasCredentials: Boolean(res?.hasCredentials),
      notificationsEnabled: Boolean(res?.notificationsEnabled),
      ignoringBatteryOptimizations: Boolean(res?.ignoringBatteryOptimizations),
      foregroundServiceActive: Boolean(res?.foregroundServiceActive),
      exactAlarmAllowed:
        typeof res?.exactAlarmAllowed === 'boolean' ? res.exactAlarmAllowed : true,
      lastPollAtMs: typeof res?.lastPollAtMs === 'number' ? res.lastPollAtMs : 0,
      lastPollHttpCode: typeof res?.lastPollHttpCode === 'number' ? res.lastPollHttpCode : 0,
      lastPollError: typeof res?.lastPollError === 'string' ? res.lastPollError : '',
      lastPollDelivered: typeof res?.lastPollDelivered === 'number' ? res.lastPollDelivered : 0,
    };
  } catch {
    return {
      supported: false,
      hasCredentials: false,
      notificationsEnabled: false,
      ignoringBatteryOptimizations: true,
      foregroundServiceActive: false,
      exactAlarmAllowed: true,
      lastPollAtMs: 0,
      lastPollHttpCode: 0,
      lastPollError: '',
      lastPollDelivered: 0,
    };
  }
}

export async function requestIgnoreAndroidBatteryOptimizations(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await SentinelDevice.openBatteryOptimizationSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function requestAndroidExactAlarmPermission(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await SentinelDevice.openExactAlarmSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export function isWebPushSupported(): boolean {
  if (isNativeAndroid()) return false;
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof Notification !== 'undefined' &&
    window.isSecureContext
  );
}

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export async function ensureNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (isNativeAndroid()) return null;
  if (typeof window === 'undefined' || !('serviceWorker' in navigator) || !window.isSecureContext) {
    return null;
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = (async () => {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        try {
          await navigator.serviceWorker.ready;
        } catch {
          // Return initial registration even if ready lags
        }
        return reg;
      } catch {
        swRegistrationPromise = null;
        return null;
      }
    })();
  }
  return swRegistrationPromise;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputBuffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(outputBuffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function registerWebPushSubscription(options: {
  fetchPublicKey: () => Promise<{ configured: boolean; publicKey: string }>;
  saveSubscription: (sub: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    userAgent?: string;
  }) => Promise<{ ok: boolean; webPushSubscriptionCount: number }>;
  requestPermission?: boolean;
}): Promise<{
  supported: boolean;
  subscribed: boolean;
  subscriptionCount?: number;
  reason?: string;
}> {
  if (!isWebPushSupported()) {
    return { supported: false, subscribed: false, reason: 'Web Push unavailable in this context.' };
  }

  let perm = Notification.permission;
  if (perm === 'default' && options.requestPermission) {
    try {
      perm = await Notification.requestPermission();
    } catch {
      perm = Notification.permission;
    }
  }
  if (perm !== 'granted') {
    return {
      supported: true,
      subscribed: false,
      reason: perm === 'denied' ? 'Browser notifications are blocked.' : 'Notification permission not granted yet.',
    };
  }

  try {
    const reg = await ensureNotificationServiceWorker();
    if (!reg || !reg.pushManager) {
      return { supported: false, subscribed: false, reason: 'Service Worker push manager unavailable.' };
    }

    const vapid = await options.fetchPublicKey();
    if (!vapid?.configured || !vapid.publicKey) {
      return { supported: true, subscribed: false, reason: 'Server Web Push VAPID key unavailable.' };
    }

    const applicationServerKey = urlBase64ToUint8Array(vapid.publicKey);
    let existing = await reg.pushManager.getSubscription();
    if (existing) {
      // If VAPID public key rotated on the server, re-subscribe cleanly
      const existingKey = existing.options?.applicationServerKey;
      if (existingKey) {
        const existingBytes = new Uint8Array(existingKey);
        const mismatch =
          existingBytes.length !== applicationServerKey.length ||
          existingBytes.some((b, idx) => b !== applicationServerKey[idx]);
        if (mismatch) {
          await existing.unsubscribe().catch(() => {});
          existing = null;
        }
      }
    }

    const subscription =
      existing ??
      (await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey,
      }));

    const serialized = subscription.toJSON();
    const endpoint = typeof serialized.endpoint === 'string' ? serialized.endpoint : subscription.endpoint;
    const p256dh = serialized.keys?.p256dh ?? '';
    const auth = serialized.keys?.auth ?? '';
    if (!endpoint || !p256dh || !auth) {
      return { supported: true, subscribed: false, reason: 'Incomplete browser push subscription.' };
    }

    const saved = await options.saveSubscription({
      endpoint,
      keys: { p256dh, auth },
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : '',
    });

    return {
      supported: true,
      subscribed: Boolean(saved?.ok),
      subscriptionCount: saved?.webPushSubscriptionCount,
    };
  } catch (err) {
    return {
      supported: true,
      subscribed: false,
      reason: err instanceof Error ? err.message : 'Failed to subscribe browser to push alerts.',
    };
  }
}

export async function dispatchDeviceAlertNotification(input: {
  id: string;
  tag?: string;
  symbol: string;
  title: string;
  body: string;
  triggeredAt?: string;
  allowForegroundWebNotification?: boolean;
  forceLocalAndroidNotification?: boolean;
}): Promise<boolean> {
  if (isNativeAndroid()) {
    if (!input.forceLocalAndroidNotification) {
      return false;
    }
    const dedupeKey = input.tag || input.id;
    if (!markDeviceNotificationDispatched(dedupeKey)) {
      return false;
    }
    try {
      const res = await SentinelDevice.showAlertNotification({
        id: dedupeKey,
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

  const dedupeKey = input.tag || input.id;
  if (!markDeviceNotificationDispatched(dedupeKey)) {
    return false;
  }

  if (
    typeof window !== 'undefined' &&
    typeof Notification !== 'undefined' &&
    Notification.permission === 'granted' &&
    (input.allowForegroundWebNotification ||
      (typeof document !== 'undefined' && document.visibilityState !== 'visible'))
  ) {
    // Prefer ServiceWorkerRegistration.showNotification() — required on Android Chrome / mobile PWA
    // where `new Notification(...)` throws `TypeError: Illegal constructor`.
    try {
      const reg = await ensureNotificationServiceWorker();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(input.title, {
          body: input.body,
          icon: '/icons/notification-icon.png',
          badge: '/icons/badge-72x72.png',
          tag: dedupeKey,
          data: {
            id: input.id,
            symbol: input.symbol,
            url: `/?symbol=${encodeURIComponent(input.symbol)}`,
          },
        });
        return true;
      }
    } catch {
      // Fall through to standard Notification constructor on desktop browsers
    }

    try {
      new Notification(input.title, {
        body: input.body,
        icon: '/icons/notification-icon.png',
        tag: input.id,
      });
      return true;
    } catch {
      // Ignore restricted browser Notification constructor contexts
    }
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

export function dataUrlToPngBlob(dataUrl: string): Blob {
  const trimmed = dataUrl.trim();
  const commaIdx = trimmed.indexOf(',');
  if (!trimmed.startsWith('data:image/') || commaIdx <= 0) {
    throw new Error('Invalid image snapshot format.');
  }
  const header = trimmed.slice(0, commaIdx);
  const mimeMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64$/i.exec(header);
  const mimeType = mimeMatch?.[1] || 'image/png';
  const base64Data = trimmed.slice(commaIdx + 1);
  const binary =
    typeof atob === 'function'
      ? atob(base64Data)
      : Buffer.from(base64Data, 'base64').toString('binary');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(objectUrl);
  }, 15_000);
}

export async function saveSnapshotImageToDevice(
  dataUrl: string,
  filename: string
): Promise<{ saved: boolean; message: string }> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    throw new Error('Chart snapshot is not ready yet.');
  }

  if (isNativeAndroid()) {
    const res = await SentinelDevice.saveSnapshotToGallery({ dataUrl, filename });
    if (!res?.saved) {
      throw new Error('Android could not save snapshot to Gallery.');
    }
    const loc = res.location || 'Pictures/Sentinel Chart';
    return {
      saved: true,
      message: `Saved to Gallery (${loc}).`,
    };
  }

  const blob = dataUrlToPngBlob(dataUrl);
  triggerBrowserBlobDownload(blob, filename);
  return {
    saved: true,
    message: 'Chart PNG downloaded to device.',
  };
}

export async function saveJsonBackupToDevice(
  payloadOrJson: unknown,
  filename: string
): Promise<{ saved: boolean; message: string }> {
  const jsonText =
    typeof payloadOrJson === 'string'
      ? payloadOrJson
      : JSON.stringify(payloadOrJson, null, 2);

  if (!jsonText.trim()) {
    throw new Error('JSON backup data is empty.');
  }

  if (isNativeAndroid()) {
    const res = await SentinelDevice.saveJsonBackupFile({ jsonText, filename });
    if (!res?.saved) {
      throw new Error('Android could not save JSON backup to Downloads.');
    }
    const loc = res.location || `Downloads/Sentinel Chart/${filename}`;
    return {
      saved: true,
      message: `Backup saved to ${loc}`,
    };
  }

  const blob = new Blob([jsonText], { type: 'application/json' });
  triggerBrowserBlobDownload(blob, filename);
  return {
    saved: true,
    message: `Backup JSON downloaded (${filename})`,
  };
}

export async function shareSnapshotImageToApps(options: {
  dataUrl: string;
  filename: string;
  title: string;
  text: string;
}): Promise<{ shared: boolean; cancelled?: boolean; message?: string }> {
  const { dataUrl, filename, title, text } = options;
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    throw new Error('Chart snapshot is not ready yet.');
  }

  if (isNativeAndroid()) {
    const res = await SentinelDevice.shareSnapshotImage({
      dataUrl,
      filename,
      title,
      text,
    });
    if (!res?.shared) {
      throw new Error('Could not open Android Share sheet.');
    }
    return {
      shared: true,
      message: 'Opened Android share sheet.',
    };
  }

  const blob = dataUrlToPngBlob(dataUrl);
  const file = new File([blob], filename, { type: 'image/png' });
  const nav = navigator as Navigator & {
    canShare?: (data?: ShareData) => boolean;
  };

  if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
    try {
      await nav.share({
        title,
        text,
        files: [file],
      });
      return {
        shared: true,
        message: 'Shared snapshot to selected app.',
      };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return { shared: false, cancelled: true };
      }
      // Fall through to clipboard or download fallback
    }
  }

  if (typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return {
        shared: true,
        message: 'Snapshot copied to clipboard — paste into Telegram, X, or Discord.',
      };
    } catch {
      // Fall through to download fallback
    }
  }

  triggerBrowserBlobDownload(blob, filename);
  return {
    shared: true,
    message: 'System share unavailable here — PNG downloaded so you can share it.',
  };
}

export async function copySnapshotImageToClipboard(
  dataUrl: string,
  filename: string
): Promise<{ copied: boolean; message: string }> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) {
    throw new Error('Snapshot image is not ready yet.');
  }

  if (isNativeAndroid()) {
    const res = await SentinelDevice.copySnapshotImage({ dataUrl, filename });
    if (!res?.copied) {
      throw new Error('Android could not copy snapshot image to clipboard.');
    }
    return {
      copied: true,
      message: 'Snapshot image copied to clipboard — paste into Telegram, X, WhatsApp, or Discord.',
    };
  }

  if (typeof navigator.clipboard?.write !== 'function' || typeof ClipboardItem === 'undefined') {
    throw new Error('Image clipboard copy is not supported in this browser context.');
  }

  const blob = dataUrlToPngBlob(dataUrl);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
  return {
    copied: true,
    message: 'Snapshot image copied to clipboard — paste directly into Telegram, X, or Discord.',
  };
}

export interface NativeAppVersionInfo {
  versionName: string;
  versionCode: number;
  packageName: string;
}

export async function getNativeAppVersionInfo(): Promise<NativeAppVersionInfo | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await SentinelDevice.getAppVersion();
  } catch {
    return null;
  }
}

export async function openAndroidReleaseDownload(url: string): Promise<{
  opened: boolean;
  usedFallbackBrowser?: boolean;
}> {
  if (!isNativeAndroid()) {
    return { opened: false };
  }
  try {
    const res = await SentinelDevice.openReleaseDownloadUrl({ url });
    return { opened: Boolean(res?.opened) };
  } catch {
    return { opened: false, usedFallbackBrowser: true };
  }
}

export async function canInstallAndroidApkUpdates(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await SentinelDevice.canInstallApkUpdates();
    return Boolean(res?.allowed);
  } catch {
    return false;
  }
}

export async function openAndroidUnknownAppSourcesSettings(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await SentinelDevice.openUnknownAppSourcesSettings();
    return Boolean(res?.opened);
  } catch {
    return false;
  }
}

export async function cancelAndroidApkUpdateDownload(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await SentinelDevice.cancelApkUpdateDownload();
    return Boolean(res?.cancelled);
  } catch {
    return false;
  }
}

export async function downloadAndVerifyAndroidApkUpdate(
  url: string,
  onProgress?: (event: ApkUpdateDownloadProgress) => void
): Promise<{
  downloaded: boolean;
  versionName: string;
  versionCode: number;
  size: number;
  canInstallPackages: boolean;
}> {
  if (!isNativeAndroid()) {
    throw new Error('In-app APK updates are only available in the Android app.');
  }
  let handle: { remove: () => Promise<void> } | null = null;
  if (onProgress) {
    try {
      handle = await SentinelDevice.addListener('updateDownloadProgress', (evt) => {
        onProgress({
          phase: evt?.phase ?? 'downloading',
          progress: typeof evt?.progress === 'number' ? evt.progress : 0,
          bytesDownloaded: typeof evt?.bytesDownloaded === 'number' ? evt.bytesDownloaded : 0,
          totalBytes: typeof evt?.totalBytes === 'number' ? evt.totalBytes : 0,
          message: typeof evt?.message === 'string' ? evt.message : '',
        });
      });
    } catch {
      handle = null;
    }
  }
  try {
    return await SentinelDevice.downloadAndVerifyApkUpdate({ url });
  } finally {
    if (handle) {
      await handle.remove().catch(() => {});
    }
  }
}

export async function installDownloadedAndroidApkUpdate(): Promise<{
  started: boolean;
  needsPermission: boolean;
}> {
  if (!isNativeAndroid()) {
    return { started: false, needsPermission: false };
  }
  const res = await SentinelDevice.installDownloadedApkUpdate();
  return {
    started: Boolean(res?.started),
    needsPermission: Boolean(res?.needsPermission),
  };
}

export async function openInAppGoogleAuthTab(url: string): Promise<{
  opened: boolean;
  mode?: 'custom_tab' | 'browser_fallback';
}> {
  if (!isNativeAndroid()) {
    return { opened: false };
  }
  const res = await SentinelDevice.openInAppAuthTab({ url });
  return {
    opened: Boolean(res?.opened),
    mode: res?.mode,
  };
}

export async function setNativeKeepScreenOn(enabled: boolean): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await SentinelTerminalEnhancements.setKeepScreenOn({ enabled });
    return Boolean(res?.enabled);
  } catch {
    return false;
  }
}

export async function setNativeHighRefreshRate(
  highRefresh: boolean
): Promise<{ applied: boolean; refreshRateHz: number }> {
  if (!isNativeAndroid()) return { applied: false, refreshRateHz: 60 };
  try {
    const res = await SentinelTerminalEnhancements.setPreferredRefreshRate({ highRefresh });
    return {
      applied: Boolean(res?.applied),
      refreshRateHz: typeof res?.refreshRateHz === 'number' ? res.refreshRateHz : 60,
    };
  } catch {
    return { applied: false, refreshRateHz: 60 };
  }
}

export async function getNativeDevicePerformanceInfo(): Promise<NativeDevicePerformanceInfo | null> {
  if (!isNativeAndroid()) return null;
  try {
    return await SentinelTerminalEnhancements.getDevicePerformanceInfo();
  } catch {
    return null;
  }
}

export async function getNativeRuntimeServerInfo(): Promise<{
  liveServerUrl: string;
  isLiveRemote: boolean;
}> {
  if (!isNativeAndroid()) {
    return {
      liveServerUrl: typeof window !== 'undefined' ? window.location.origin : '',
      isLiveRemote: false,
    };
  }
  try {
    const res = await SentinelTerminalEnhancements.getRuntimeServerInfo();
    return {
      liveServerUrl: typeof res?.liveServerUrl === 'string' ? res.liveServerUrl : '',
      isLiveRemote: Boolean(res?.isLiveRemote),
    };
  } catch {
    return { liveServerUrl: '', isLiveRemote: false };
  }
}

export async function clearNativeWebCacheAndReload(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await SentinelTerminalEnhancements.clearWebCacheAndReload();
    return Boolean(res?.reloaded);
  } catch {
    return false;
  }
}

export async function triggerNativeTradeHaptic(
  pattern: NativeTradeHapticPattern = 'tick'
): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await SentinelTerminalEnhancements.performTradeHaptic({ pattern });
    return Boolean(res?.performed);
  } catch {
    return false;
  }
}
