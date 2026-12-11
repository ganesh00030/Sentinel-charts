import * as webpushModule from 'web-push';
import type { AppDatabase } from '../db/database.ts';

const webpush =
  (webpushModule as unknown as { default?: typeof webpushModule }).default ?? webpushModule;

export interface StoredWebPushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string;
  updatedAt: string;
}

export interface WebPushPayload {
  id: string;
  title: string;
  body: string;
  symbol?: string;
  triggeredAt?: string;
  url?: string;
  tag?: string;
}

export interface WebPushDeliveryResult {
  attempted: number;
  delivered: number;
  removed: number;
  failed: number;
}

const VAPID_PUBLIC_SETTING_KEY = 'web_push_vapid_public_v1';
const VAPID_PRIVATE_SETTING_KEY = 'web_push_vapid_private_v1';
const DEFAULT_VAPID_SUBJECT = 'mailto:alerts@sentinelchart.io';

const EXACT_ALLOWED_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'android.googleapis.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
  'web.push.apple.com',
]);

const SUFFIX_ALLOWED_PUSH_HOSTS = [
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
  '.push.samsungosp.com',
  '.push.heytapmobile.com',
  '.push.oppo.com',
  '.vivoglobal.com',
  '.xiaomi.com',
  '.googleapis.com',
];

const IPV4_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;

/**
 * Validates that a browser-supplied PushSubscription endpoint belongs to a known public
 * HTTPS Web Push service, preventing SSRF to loopback/private/internal addresses.
 */
export function isAllowedWebPushEndpoint(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 1024) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;

  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }
  if (host.includes(':') || IPV4_PATTERN.test(host)) {
    return false;
  }

  if (EXACT_ALLOWED_PUSH_HOSTS.has(host)) return true;
  return SUFFIX_ALLOWED_PUSH_HOSTS.some((suffix) => host.endsWith(suffix) && host.length > suffix.length);
}

export function sanitizeWebPushSubscription(raw: unknown): {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const endpoint = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
  if (!isAllowedWebPushEndpoint(endpoint)) return null;

  const keys = obj.keys && typeof obj.keys === 'object' ? (obj.keys as Record<string, unknown>) : null;
  const p256dh = typeof keys?.p256dh === 'string' ? keys.p256dh.trim() : '';
  const auth = typeof keys?.auth === 'string' ? keys.auth.trim() : '';

  if (!BASE64URL_PATTERN.test(p256dh) || !BASE64URL_PATTERN.test(auth)) {
    return null;
  }

  const userAgent =
    typeof obj.userAgent === 'string' ? obj.userAgent.trim().slice(0, 240) : '';

  return { endpoint, p256dh, auth, userAgent };
}

export class WebPushService {
  private readonly db: AppDatabase;
  private vapidPublicKey = '';
  private vapidPrivateKey = '';
  private vapidSubject = DEFAULT_VAPID_SUBJECT;
  private configured = false;

  constructor(db: AppDatabase) {
    this.db = db;
    this.ensureVapidKeys();
  }

  private ensureVapidKeys(): void {
    const envPublic = process.env.VAPID_PUBLIC_KEY?.trim() ?? '';
    const envPrivate = process.env.VAPID_PRIVATE_KEY?.trim() ?? '';
    const envSubject = process.env.VAPID_SUBJECT?.trim() ?? '';
    this.vapidSubject =
      envSubject && (envSubject.startsWith('mailto:') || envSubject.startsWith('https://'))
        ? envSubject
        : DEFAULT_VAPID_SUBJECT;

    if (envPublic && envPrivate) {
      this.vapidPublicKey = envPublic;
      this.vapidPrivateKey = envPrivate;
      this.configured = true;
      return;
    }

    try {
      let storedPublic = this.db.getAppSetting(VAPID_PUBLIC_SETTING_KEY);
      let storedPrivate = this.db.getAppSetting(VAPID_PRIVATE_SETTING_KEY);
      if (!storedPublic || !storedPrivate) {
        const generated = webpush.generateVAPIDKeys();
        storedPublic = generated.publicKey;
        storedPrivate = generated.privateKey;
        this.db.setAppSetting(VAPID_PUBLIC_SETTING_KEY, storedPublic);
        this.db.setAppSetting(VAPID_PRIVATE_SETTING_KEY, storedPrivate);
      }
      this.vapidPublicKey = storedPublic;
      this.vapidPrivateKey = storedPrivate;
      this.configured = Boolean(this.vapidPublicKey && this.vapidPrivateKey);
    } catch (err) {
      console.warn('[WebPush] Failed to initialize VAPID keys:', err);
      this.configured = false;
    }
  }

  public isConfigured(): boolean {
    return this.configured && Boolean(this.vapidPublicKey && this.vapidPrivateKey);
  }

  public getPublicKey(): string {
    return this.vapidPublicKey;
  }

  public async sendToUser(userId: string, payload: WebPushPayload): Promise<WebPushDeliveryResult> {
    if (!this.isConfigured() || !userId) {
      return { attempted: 0, delivered: 0, removed: 0, failed: 0 };
    }

    const subscriptions = this.db.listWebPushSubscriptions(userId);
    if (subscriptions.length === 0) {
      return { attempted: 0, delivered: 0, removed: 0, failed: 0 };
    }

    const serializedPayload = JSON.stringify({
      id: payload.id,
      title: payload.title,
      body: payload.body,
      symbol: payload.symbol ?? '',
      triggeredAt: payload.triggeredAt ?? new Date().toISOString(),
      url: payload.url ?? '/',
      tag: payload.tag ?? payload.id,
    });

    const options: webpushModule.RequestOptions = {
      TTL: 300,
      urgency: 'high',
      vapidDetails: {
        subject: this.vapidSubject,
        publicKey: this.vapidPublicKey,
        privateKey: this.vapidPrivateKey,
      },
    };

    let delivered = 0;
    let removed = 0;
    let failed = 0;

    await Promise.all(
      subscriptions.map(async (sub) => {
        if (!isAllowedWebPushEndpoint(sub.endpoint)) {
          this.db.deleteWebPushSubscription(userId, sub.endpoint);
          removed += 1;
          return;
        }
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: {
                p256dh: sub.p256dh,
                auth: sub.auth,
              },
            },
            serializedPayload,
            options
          );
          delivered += 1;
        } catch (err) {
          const statusCode = Number((err as { statusCode?: number } | null)?.statusCode ?? 0);
          if (statusCode === 404 || statusCode === 410) {
            this.db.deleteWebPushSubscription(userId, sub.endpoint);
            removed += 1;
          } else {
            console.warn(
              `[WebPush] Delivery error (status ${statusCode || 'unknown'}):`,
              err instanceof Error ? err.message : String(err)
            );
            failed += 1;
          }
        }
      })
    );

    return {
      attempted: subscriptions.length,
      delivered,
      removed,
      failed,
    };
  }
}
