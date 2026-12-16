export interface ResolvedFirebaseConfig {
  apiKey?: string;
  authDomain?: string;
  databaseURL?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  firestoreDatabaseId?: string;
  measurementId?: string;
  oAuthClientId?: string;
  recaptchaSiteKey?: string;
}

export const FIREBASE_PUBLIC_CONFIG_FIELDS: readonly (keyof ResolvedFirebaseConfig)[] = [
  'apiKey',
  'authDomain',
  'databaseURL',
  'projectId',
  'storageBucket',
  'messagingSenderId',
  'appId',
  'firestoreDatabaseId',
  'measurementId',
  'oAuthClientId',
  'recaptchaSiteKey',
] as const;

export function readTrimmedConfigString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function stripOuterMatchingQuotes(raw: string): string {
  let current = raw.trim();
  for (let i = 0; i < 2; i += 1) {
    if (current.length < 2) break;
    const first = current[0];
    const last = current[current.length - 1];
    if ((first === "'" && last === "'") || (first === '`' && last === '`')) {
      current = current.slice(1, -1).trim();
      continue;
    }
    break;
  }
  return current;
}

function mapObjectToFirebaseConfig(parsed: Record<string, unknown>): ResolvedFirebaseConfig {
  const getAny = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const val = readTrimmedConfigString(parsed[key]);
      if (val) return val;
    }
    return undefined;
  };

  return {
    apiKey: getAny('apiKey', 'api_key', 'VITE_FIREBASE_API_KEY', 'FIREBASE_API_KEY'),
    authDomain: getAny('authDomain', 'auth_domain', 'VITE_FIREBASE_AUTH_DOMAIN', 'FIREBASE_AUTH_DOMAIN'),
    databaseURL: getAny(
      'databaseURL',
      'databaseUrl',
      'database_url',
      'VITE_FIREBASE_DATABASE_URL',
      'FIREBASE_DATABASE_URL'
    ),
    projectId: getAny('projectId', 'project_id', 'VITE_FIREBASE_PROJECT_ID', 'FIREBASE_PROJECT_ID'),
    storageBucket: getAny(
      'storageBucket',
      'storage_bucket',
      'VITE_FIREBASE_STORAGE_BUCKET',
      'FIREBASE_STORAGE_BUCKET'
    ),
    messagingSenderId: getAny(
      'messagingSenderId',
      'messaging_sender_id',
      'VITE_FIREBASE_MESSAGING_SENDER_ID',
      'FIREBASE_MESSAGING_SENDER_ID'
    ),
    appId: getAny('appId', 'app_id', 'VITE_FIREBASE_APP_ID', 'FIREBASE_APP_ID'),
    firestoreDatabaseId: getAny(
      'firestoreDatabaseId',
      'firestore_database_id',
      'VITE_FIREBASE_FIRESTORE_DATABASE_ID',
      'FIREBASE_FIRESTORE_DATABASE_ID'
    ),
    measurementId: getAny(
      'measurementId',
      'measurement_id',
      'VITE_FIREBASE_MEASUREMENT_ID',
      'FIREBASE_MEASUREMENT_ID'
    ),
    oAuthClientId: getAny(
      'oAuthClientId',
      'oauthClientId',
      'oauth_client_id',
      'VITE_FIREBASE_OAUTH_CLIENT_ID'
    ),
    recaptchaSiteKey: getAny(
      'recaptchaSiteKey',
      'recaptcha_site_key',
      'VITE_FIREBASE_RECAPTCHA_SITE_KEY'
    ),
  };
}

export function parseFirebaseConfigJson(raw: unknown): ResolvedFirebaseConfig {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return mapObjectToFirebaseConfig(raw as Record<string, unknown>);
  }
  const initial = readTrimmedConfigString(raw);
  if (!initial) return {};

  const candidate = stripOuterMatchingQuotes(initial);
  try {
    let parsed: unknown = JSON.parse(candidate);
    if (typeof parsed === 'string') {
      parsed = JSON.parse(stripOuterMatchingQuotes(parsed));
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return mapObjectToFirebaseConfig(parsed as Record<string, unknown>);
  } catch {
    return {};
  }
}

export function resolveFirebaseConfigFromSources(
  baseConfig: ResolvedFirebaseConfig = {},
  env: Record<string, unknown> = {},
  runtimeConfig: ResolvedFirebaseConfig = {}
): ResolvedFirebaseConfig {
  const fromViteJsonEnv = parseFirebaseConfigJson(env.VITE_FIREBASE_CONFIG_JSON);
  const fromServerJsonEnv = parseFirebaseConfigJson(env.FIREBASE_CONFIG_JSON);

  const baseProjectId = readTrimmedConfigString(baseConfig.projectId);
  const overrideProjectId =
    readTrimmedConfigString(env.VITE_FIREBASE_PROJECT_ID) ??
    readTrimmedConfigString(env.FIREBASE_PROJECT_ID) ??
    readTrimmedConfigString(fromViteJsonEnv.projectId) ??
    readTrimmedConfigString(fromServerJsonEnv.projectId) ??
    readTrimmedConfigString(runtimeConfig.projectId);

  const effectiveBaseConfig: ResolvedFirebaseConfig =
    overrideProjectId && baseProjectId && overrideProjectId !== baseProjectId ? {} : baseConfig;

  const pick = (
    envKeys: string[],
    field: keyof ResolvedFirebaseConfig
  ): string | undefined => {
    for (const envKey of envKeys) {
      const fromEnv = readTrimmedConfigString(env[envKey]);
      if (fromEnv) return fromEnv;
    }
    return (
      readTrimmedConfigString(fromViteJsonEnv[field]) ??
      readTrimmedConfigString(fromServerJsonEnv[field]) ??
      readTrimmedConfigString(runtimeConfig[field]) ??
      readTrimmedConfigString(effectiveBaseConfig[field])
    );
  };

  const projectId = pick(['VITE_FIREBASE_PROJECT_ID', 'FIREBASE_PROJECT_ID'], 'projectId');
  const authDomain =
    pick(['VITE_FIREBASE_AUTH_DOMAIN', 'FIREBASE_AUTH_DOMAIN'], 'authDomain') ??
    (projectId ? `${projectId}.firebaseapp.com` : undefined);

  const resolved: ResolvedFirebaseConfig = {
    apiKey: pick(['VITE_FIREBASE_API_KEY', 'FIREBASE_API_KEY'], 'apiKey'),
    authDomain,
    databaseURL: pick(['VITE_FIREBASE_DATABASE_URL', 'FIREBASE_DATABASE_URL'], 'databaseURL'),
    projectId,
    storageBucket: pick(['VITE_FIREBASE_STORAGE_BUCKET', 'FIREBASE_STORAGE_BUCKET'], 'storageBucket'),
    messagingSenderId: pick(
      ['VITE_FIREBASE_MESSAGING_SENDER_ID', 'FIREBASE_MESSAGING_SENDER_ID'],
      'messagingSenderId'
    ),
    appId: pick(['VITE_FIREBASE_APP_ID', 'FIREBASE_APP_ID'], 'appId'),
    firestoreDatabaseId: pick(
      ['VITE_FIREBASE_FIRESTORE_DATABASE_ID', 'FIREBASE_FIRESTORE_DATABASE_ID'],
      'firestoreDatabaseId'
    ),
    measurementId: pick(['VITE_FIREBASE_MEASUREMENT_ID', 'FIREBASE_MEASUREMENT_ID'], 'measurementId'),
    oAuthClientId: pick(['VITE_FIREBASE_OAUTH_CLIENT_ID'], 'oAuthClientId'),
    recaptchaSiteKey: pick(['VITE_FIREBASE_RECAPTCHA_SITE_KEY'], 'recaptchaSiteKey'),
  };

  // Strip undefined fields so serialized runtime scripts stay compact and clean
  const compact: ResolvedFirebaseConfig = {};
  for (const field of FIREBASE_PUBLIC_CONFIG_FIELDS) {
    const val = resolved[field];
    if (val) {
      compact[field] = val;
    }
  }
  return compact;
}

export function isFirebasePublicConfigComplete(config: ResolvedFirebaseConfig): boolean {
  return Boolean(
    readTrimmedConfigString(config.apiKey) &&
      readTrimmedConfigString(config.projectId) &&
      readTrimmedConfigString(config.appId)
  );
}
