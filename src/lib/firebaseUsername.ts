export const FIREBASE_USERNAME_MIN_LENGTH = 2;
export const FIREBASE_USERNAME_MAX_LENGTH = 32;
export const FIREBASE_USERNAME_PATTERN = /^[a-zA-Z0-9._ -]+$/;

const FIREBASE_USERNAME_CACHE_KEY = 'sentinel_firebase_username_v1';

export function normalizeFirebaseUsernameInput(raw: string): string {
  return raw
    .trim()
    .replace(/^@+/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function validateFirebaseUsername(
  raw: string
): { ok: true; username: string } | { ok: false; error: string } {
  const normalized = normalizeFirebaseUsernameInput(raw);
  if (!normalized) {
    return { ok: false, error: 'Enter a username (2–32 characters).' };
  }
  if (normalized.length < FIREBASE_USERNAME_MIN_LENGTH) {
    return {
      ok: false,
      error: `Username must be at least ${FIREBASE_USERNAME_MIN_LENGTH} characters.`,
    };
  }
  if (normalized.length > FIREBASE_USERNAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `Username must be ${FIREBASE_USERNAME_MAX_LENGTH} characters or fewer.`,
    };
  }
  if (!FIREBASE_USERNAME_PATTERN.test(normalized)) {
    return {
      ok: false,
      error: 'Use only letters, numbers, spaces, dots (.), underscores (_), or hyphens (-).',
    };
  }
  return { ok: true, username: normalized };
}

export function sanitizeStoredFirebaseUsername(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const res = validateFirebaseUsername(raw);
  return res.ok ? res.username : null;
}

export function loadCachedFirebaseUsername(uid: string | null | undefined): string | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(FIREBASE_USERNAME_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { uid?: string; username?: string };
    if (!parsed || parsed.uid !== uid) return null;
    return sanitizeStoredFirebaseUsername(parsed.username);
  } catch {
    return null;
  }
}

export function saveCachedFirebaseUsername(
  uid: string | null | undefined,
  username: string | null
): void {
  if (typeof window === 'undefined') return;
  try {
    if (!uid || !username) {
      window.localStorage.removeItem(FIREBASE_USERNAME_CACHE_KEY);
      return;
    }
    const clean = sanitizeStoredFirebaseUsername(username);
    if (!clean) {
      window.localStorage.removeItem(FIREBASE_USERNAME_CACHE_KEY);
      return;
    }
    window.localStorage.setItem(
      FIREBASE_USERNAME_CACHE_KEY,
      JSON.stringify({ uid, username: clean })
    );
  } catch {
    // ignore storage limits
  }
}
