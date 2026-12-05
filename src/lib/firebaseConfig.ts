import localAppletConfig from 'virtual:firebase-applet-config';

export interface ResolvedFirebaseConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  firestoreDatabaseId?: string;
  measurementId?: string;
  oAuthClientId?: string;
  recaptchaSiteKey?: string;
}

function readTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseJsonConfig(raw: unknown): ResolvedFirebaseConfig {
  const str = readTrimmedString(raw);
  if (!str) return {};
  try {
    const parsed = JSON.parse(str) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    return {
      apiKey: readTrimmedString(parsed.apiKey),
      authDomain: readTrimmedString(parsed.authDomain),
      projectId: readTrimmedString(parsed.projectId),
      storageBucket: readTrimmedString(parsed.storageBucket),
      messagingSenderId: readTrimmedString(parsed.messagingSenderId),
      appId: readTrimmedString(parsed.appId),
      firestoreDatabaseId: readTrimmedString(parsed.firestoreDatabaseId),
      measurementId: readTrimmedString(parsed.measurementId),
      oAuthClientId: readTrimmedString(parsed.oAuthClientId),
      recaptchaSiteKey: readTrimmedString(parsed.recaptchaSiteKey),
    };
  } catch {
    return {};
  }
}

export function resolveFirebaseConfig(
  baseConfig: ResolvedFirebaseConfig = {},
  env: Record<string, unknown> = {}
): ResolvedFirebaseConfig {
  const fromJsonEnv = parseJsonConfig(env.VITE_FIREBASE_CONFIG_JSON);

  const pick = (envKey: string, field: keyof ResolvedFirebaseConfig): string | undefined =>
    readTrimmedString(env[envKey]) ??
    readTrimmedString(fromJsonEnv[field]) ??
    readTrimmedString(baseConfig[field]);

  const projectId = pick('VITE_FIREBASE_PROJECT_ID', 'projectId');
  const authDomain =
    pick('VITE_FIREBASE_AUTH_DOMAIN', 'authDomain') ??
    (projectId ? `${projectId}.firebaseapp.com` : undefined);

  return {
    apiKey: pick('VITE_FIREBASE_API_KEY', 'apiKey'),
    authDomain,
    projectId,
    storageBucket: pick('VITE_FIREBASE_STORAGE_BUCKET', 'storageBucket'),
    messagingSenderId: pick('VITE_FIREBASE_MESSAGING_SENDER_ID', 'messagingSenderId'),
    appId: pick('VITE_FIREBASE_APP_ID', 'appId'),
    firestoreDatabaseId: pick('VITE_FIREBASE_FIRESTORE_DATABASE_ID', 'firestoreDatabaseId'),
    measurementId: pick('VITE_FIREBASE_MEASUREMENT_ID', 'measurementId'),
    oAuthClientId: pick('VITE_FIREBASE_OAUTH_CLIENT_ID', 'oAuthClientId'),
    recaptchaSiteKey: pick('VITE_FIREBASE_RECAPTCHA_SITE_KEY', 'recaptchaSiteKey'),
  };
}

const viteEnv =
  ((import.meta as ImportMeta & { env?: Record<string, unknown> }).env ?? {}) as Record<
    string,
    unknown
  >;

export const resolvedFirebaseConfig: ResolvedFirebaseConfig = resolveFirebaseConfig(
  localAppletConfig,
  viteEnv
);

export const isFirebaseConfigured: boolean = Boolean(
  resolvedFirebaseConfig.apiKey &&
    resolvedFirebaseConfig.projectId &&
    resolvedFirebaseConfig.appId
);
