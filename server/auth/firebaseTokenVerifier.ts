import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

let cachedProjectId: string | null = null;
let cachedCerts: { certs: Record<string, string>; expiresAtMs: number } | null = null;

export function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  const envId =
    process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (envId) {
    cachedProjectId = envId;
    return envId;
  }
  const envJson = process.env.FIREBASE_CONFIG_JSON || process.env.VITE_FIREBASE_CONFIG_JSON;
  if (envJson) {
    try {
      const parsed = JSON.parse(envJson) as { projectId?: unknown };
      if (typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
        cachedProjectId = parsed.projectId.trim();
        return cachedProjectId;
      }
    } catch {
      // ignore invalid JSON env
    }
  }
  try {
    const cfgPath = path.resolve(__dirname, '../../firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as { projectId?: unknown };
    if (typeof parsed.projectId === 'string' && parsed.projectId.trim()) {
      cachedProjectId = parsed.projectId.trim();
      return cachedProjectId;
    }
  } catch {
    // fallback below
  }
  cachedProjectId = '';
  return cachedProjectId;
}

function parseMaxAgeMs(cacheControl: string | null): number {
  if (!cacheControl) return 300_000;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return 300_000;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return 60_000;
  return Math.min(seconds * 1000, 6 * 60 * 60 * 1000);
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && cachedCerts && now < cachedCerts.expiresAtMs) {
    return cachedCerts.certs;
  }

  const res = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) {
    if (cachedCerts) return cachedCerts.certs;
    throw new Error(`Failed to fetch Firebase public certificates (${res.status})`);
  }
  const json = (await res.json()) as Record<string, unknown>;
  const certs: Record<string, string> = {};
  for (const [kid, pem] of Object.entries(json)) {
    if (typeof pem === 'string' && pem.includes('BEGIN CERTIFICATE')) {
      certs[kid] = pem;
    }
  }
  if (Object.keys(certs).length === 0) {
    throw new Error('Firebase public certificate list was empty');
  }
  cachedCerts = {
    certs,
    expiresAtMs: now + parseMaxAgeMs(res.headers.get('cache-control')),
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T | null {
  try {
    const raw = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as T) : null;
  } catch {
    return null;
  }
}

export async function verifyFirebaseIdToken(
  idToken: string,
  options?: {
    projectId?: string;
    certsOverride?: Record<string, string>;
    nowSec?: number;
  }
): Promise<VerifiedFirebaseToken> {
  const trimmed = typeof idToken === 'string' ? idToken.trim() : '';
  const parts = trimmed.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token');
  }

  const [headerB64, payloadB64, sigB64] = parts;
  const header = decodeBase64UrlJson<{ alg?: unknown; kid?: unknown }>(headerB64);
  const payload = decodeBase64UrlJson<Record<string, unknown>>(payloadB64);
  if (!header || !payload) {
    throw new Error('Malformed Firebase ID token payload');
  }

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    throw new Error('Unsupported Firebase token header');
  }

  const projectId = (options?.projectId ?? getFirebaseProjectId()).trim();
  if (!projectId) {
    throw new Error('Firebase project ID is not configured on this server');
  }

  let certPem = options?.certsOverride?.[header.kid];
  if (!certPem && !options?.certsOverride) {
    let certs = await fetchGooglePublicCerts(false);
    certPem = certs[header.kid];
    if (!certPem) {
      certs = await fetchGooglePublicCerts(true);
      certPem = certs[header.kid];
    }
  }
  if (!certPem) {
    throw new Error('Unknown Firebase signing key ID');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = Buffer.from(sigB64, 'base64url');
  if (!verifier.verify(certPem, signature)) {
    throw new Error('Invalid Firebase token signature');
  }

  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === 'number' ? payload.exp : Number(payload.exp);
  const iat = typeof payload.iat === 'number' ? payload.iat : Number(payload.iat);
  const authTime =
    payload.auth_time === undefined
      ? iat
      : typeof payload.auth_time === 'number'
        ? payload.auth_time
        : Number(payload.auth_time);

  if (!Number.isFinite(exp) || exp <= nowSec) {
    throw new Error('Firebase token expired');
  }
  if (!Number.isFinite(iat) || iat > nowSec + 300) {
    throw new Error('Firebase token issued in the future');
  }
  if (!Number.isFinite(authTime) || authTime > nowSec + 300) {
    throw new Error('Firebase token auth_time invalid');
  }
  if (payload.aud !== projectId) {
    throw new Error('Firebase token audience mismatch');
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Firebase token issuer mismatch');
  }
  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!sub || sub.length > 128) {
    throw new Error('Firebase token subject invalid');
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailVerified = payload.email_verified === true;
  if (!email || !emailVerified) {
    throw new Error('Firebase account must have a verified email address');
  }

  const rawName = typeof payload.name === 'string' ? payload.name.trim() : '';
  const fallbackName = email.split('@')[0] || 'Trader';
  const name = (rawName || fallbackName).slice(0, 48);

  return {
    uid: sub,
    email,
    emailVerified,
    name,
  };
}
