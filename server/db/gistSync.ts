import type { AppDatabase, PersistedDbSnapshot } from './database.ts';

const VALID_GIST_ID_RE = /^[a-fA-F0-9]{10,64}$/;
const DEFAULT_GIST_FILENAME = 'sentinel-charts-state.json';
const PUSH_DEBOUNCE_MS = 1500;
const REQUEST_TIMEOUT_MS = 10_000;

export interface GistSyncOptions {
  token?: string;
  gistId?: string;
  filename?: string;
  debounceMs?: number;
  fetchImpl?: typeof fetch;
}

export interface GistSyncStatus {
  configured: boolean;
  hydrated: boolean;
  canPush: boolean;
  lastSyncedAt: string | null;
  lastError: string | null;
}

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

/**
 * Accepts either a raw hexadecimal GitHub Gist ID or an official https://gist.github.com/<user>/<id> URL,
 * returning the strict validated hexadecimal Gist ID or empty string if invalid.
 */
export function extractGistId(raw: string | undefined): string {
  const cleaned = cleanEnvValue(raw);
  if (!cleaned) return '';
  if (VALID_GIST_ID_RE.test(cleaned)) return cleaned;

  if (cleaned.startsWith('https://') || cleaned.startsWith('http://')) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'https:' || parsed.hostname !== 'gist.github.com') {
        return '';
      }
      const segments = parsed.pathname.split('/').filter(Boolean);
      const candidate = segments[segments.length - 1] ?? '';
      return VALID_GIST_ID_RE.test(candidate) ? candidate : '';
    } catch {
      return '';
    }
  }
  return '';
}

export function isValidGistId(gistId: string): boolean {
  return extractGistId(gistId).length > 0;
}

function describeHttpError(status: number, action: 'read' | 'write'): string {
  if (status === 401) {
    return `GitHub Gist ${action} rejected (HTTP 401 — check GITHUB_GIST_TOKEN)`;
  }
  if (status === 403) {
    return `GitHub Gist ${action} forbidden (HTTP 403 — ensure token has "gist" scope)`;
  }
  if (status === 404) {
    return `GitHub Gist not found (HTTP 404 — check GITHUB_GIST_ID and token "gist" scope)`;
  }
  return `GitHub Gist ${action} failed (HTTP ${status})`;
}

/**
 * Lightweight GitHub Gist persistence layer for stateless deployments (e.g., Render Free Tier).
 * - Hydrates SQLite from a private GitHub Gist on server startup before serving requests.
 * - Supports on-demand re-hydration (throttled) during auth login/register so multi-device and
 *   multi-instance logins always see freshly registered accounts.
 * - Debounce-syncs compact JSON snapshots back to the Gist whenever persistent tables mutate,
 *   and allows immediate awaited pushes right after account creation.
 * - Safety guard: never overwrites a remote Gist if initial startup hydration failed.
 */
export class GistSyncService {
  private readonly db: AppDatabase;
  private readonly token: string;
  private readonly gistId: string;
  private readonly rawGistIdProvided: boolean;
  private readonly rawTokenProvided: boolean;
  private readonly filename: string;
  private readonly debounceMs: number;
  private readonly fetchFn: typeof fetch;

  private hydrated = false;
  private canPush = false;
  private lastSyncedAt: string | null = null;
  private lastError: string | null = null;
  private lastHydrateAttemptAt = 0;
  private hydrateInFlight: Promise<{ ok: boolean; usersImported: number }> | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pushInFlight: Promise<boolean> | null = null;
  private dirtyWhilePushing = false;

  constructor(db: AppDatabase, opts: GistSyncOptions = {}) {
    this.db = db;
    const rawToken = opts.token ?? process.env.GITHUB_GIST_TOKEN ?? '';
    const rawGist = opts.gistId ?? process.env.GITHUB_GIST_ID ?? '';
    this.token = cleanEnvValue(rawToken);
    this.gistId = extractGistId(rawGist);
    this.rawTokenProvided = cleanEnvValue(rawToken).length > 0;
    this.rawGistIdProvided = cleanEnvValue(rawGist).length > 0;
    this.filename =
      cleanEnvValue(opts.filename ?? process.env.GITHUB_GIST_FILENAME ?? DEFAULT_GIST_FILENAME).replace(
        /[^a-zA-Z0-9._-]/g,
        '_'
      ) || DEFAULT_GIST_FILENAME;
    this.debounceMs = opts.debounceMs ?? PUSH_DEBOUNCE_MS;
    this.fetchFn = opts.fetchImpl ?? fetch;

    if (this.rawGistIdProvided && !this.gistId) {
      this.lastError = 'Invalid GITHUB_GIST_ID format (expected hex Gist ID or gist.github.com URL)';
      console.warn(`[GistSync] ${this.lastError}`);
    } else if (this.rawGistIdProvided && !this.rawTokenProvided) {
      this.lastError = 'GITHUB_GIST_ID is set, but GITHUB_GIST_TOKEN is missing';
      console.warn(`[GistSync] ${this.lastError}`);
    } else if (this.rawTokenProvided && !this.rawGistIdProvided) {
      this.lastError = 'GITHUB_GIST_TOKEN is set, but GITHUB_GIST_ID is missing';
      console.warn(`[GistSync] ${this.lastError}`);
    }
  }

  public isConfigured(): boolean {
    return this.token.length > 0 && this.gistId.length > 0;
  }

  public getStatus(): GistSyncStatus {
    return {
      configured: this.isConfigured(),
      hydrated: this.hydrated,
      canPush: this.canPush,
      lastSyncedAt: this.lastSyncedAt,
      lastError: this.lastError,
    };
  }

  private buildGistUrl(): string {
    if (!VALID_GIST_ID_RE.test(this.gistId)) {
      throw new Error('Invalid GitHub Gist ID format');
    }
    return `https://api.github.com/gists/${this.gistId}`;
  }

  private buildHeaders(): Record<string, string> {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${this.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Sentinel-Charts-Server',
      'Content-Type': 'application/json',
    };
  }

  private async readGistFileContent(
    entry: { content?: string; truncated?: boolean; raw_url?: string },
    signal: AbortSignal
  ): Promise<string> {
    let rawContent = entry.content ?? '';
    if (entry.truncated && entry.raw_url) {
      const rawParsed = new URL(entry.raw_url);
      if (rawParsed.protocol === 'https:' && rawParsed.hostname === 'gist.githubusercontent.com') {
        const rawRes = await this.fetchFn(rawParsed.toString(), {
          method: 'GET',
          headers: { Authorization: `Bearer ${this.token}`, 'User-Agent': 'Sentinel-Charts-Server' },
          signal,
        });
        if (rawRes.ok) {
          rawContent = await rawRes.text();
        }
      }
    }
    return rawContent;
  }

  /**
   * Throttled on-demand re-hydration used on auth login misses / register checks so
   * multi-device or multi-instance logins see newly created accounts without spamming GitHub.
   */
  public async hydrateIfStale(minIntervalMs = 3000): Promise<{ ok: boolean; usersImported: number }> {
    if (!this.isConfigured()) {
      return { ok: false, usersImported: 0 };
    }
    if (this.hydrateInFlight) {
      return this.hydrateInFlight;
    }
    const elapsed = Date.now() - this.lastHydrateAttemptAt;
    if (this.hydrated && elapsed < minIntervalMs) {
      return { ok: true, usersImported: 0 };
    }
    return this.hydrateFromGist();
  }

  public async hydrateFromGist(): Promise<{ ok: boolean; usersImported: number }> {
    if (!this.isConfigured()) {
      return { ok: false, usersImported: 0 };
    }
    if (this.hydrateInFlight) {
      return this.hydrateInFlight;
    }

    this.lastHydrateAttemptAt = Date.now();
    const run = (async (): Promise<{ ok: boolean; usersImported: number }> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

      try {
        const res = await this.fetchFn(this.buildGistUrl(), {
          method: 'GET',
          headers: this.buildHeaders(),
          signal: controller.signal,
        });

        if (!res.ok) {
          const reason = describeHttpError(res.status, 'read');
          this.lastError = reason;
          console.warn(`[GistSync] ${reason}. Remote push paused to protect existing Gist data.`);
          this.hydrated = false;
          this.canPush = false;
          return { ok: false, usersImported: 0 };
        }

        const payload = (await res.json()) as {
          files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
        };
        const files = payload.files ?? {};
        let fileEntry = files[this.filename];

        // Fallback: if the user created their secret Gist with a different filename
        // (e.g. gistfile1.txt or state.json) that already holds a v1 Sentinel snapshot, find it.
        if (!fileEntry) {
          for (const candidate of Object.values(files)) {
            if (!candidate?.content) continue;
            try {
              const probe = JSON.parse(candidate.content) as Partial<PersistedDbSnapshot>;
              if (probe && probe.version === 1 && Array.isArray(probe.users)) {
                fileEntry = candidate;
                break;
              }
            } catch {
              // ignore non-JSON files
            }
          }
        }

        if (!fileEntry || !fileEntry.content || !fileEntry.content.trim()) {
          // Freshly created private Gist with no Sentinel snapshot file yet — safe to initialize.
          this.hydrated = true;
          this.canPush = true;
          this.lastError = null;
          if (this.db.hasAnyUsers()) {
            await this.pushSnapshotNow();
          }
          console.log(`[GistSync] Connected to private Gist (initialized fresh state file "${this.filename}").`);
          return { ok: true, usersImported: 0 };
        }

        const rawContent = await this.readGistFileContent(fileEntry, controller.signal);

        let parsed: Partial<PersistedDbSnapshot> | null = null;
        try {
          parsed = JSON.parse(rawContent) as Partial<PersistedDbSnapshot>;
        } catch {
          parsed = null;
        }

        if (parsed && parsed.version === 1) {
          const { usersImported } = this.db.importSnapshot(parsed);
          this.hydrated = true;
          this.canPush = true;
          this.lastError = null;
          this.lastSyncedAt = parsed.exportedAt ?? new Date().toISOString();
          console.log(`[GistSync] Hydrated ${usersImported} user account(s) from GitHub Gist.`);
          return { ok: true, usersImported };
        }

        // Empty JSON object `{}` or fresh placeholder Gist
        this.hydrated = true;
        this.canPush = true;
        this.lastError = null;
        if (this.db.hasAnyUsers()) {
          await this.pushSnapshotNow();
        }
        return { ok: true, usersImported: 0 };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unknown error';
        this.lastError = `GitHub Gist network error (${msg})`;
        console.warn(`[GistSync] Startup hydration error (${msg}). Remote push paused to protect existing Gist data.`);
        this.hydrated = false;
        this.canPush = false;
        return { ok: false, usersImported: 0 };
      } finally {
        clearTimeout(timer);
      }
    })();

    this.hydrateInFlight = run;
    try {
      return await run;
    } finally {
      if (this.hydrateInFlight === run) {
        this.hydrateInFlight = null;
      }
    }
  }

  public schedulePush(): void {
    if (!this.isConfigured() || !this.canPush) return;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.pushSnapshotNow();
    }, this.debounceMs);
  }

  public async pushSnapshotNow(): Promise<boolean> {
    if (!this.isConfigured() || !this.canPush) return false;
    if (this.pushInFlight) {
      this.dirtyWhilePushing = true;
      return this.pushInFlight;
    }

    const execute = async (): Promise<boolean> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const snapshot = this.db.exportSnapshot();
        const res = await this.fetchFn(this.buildGistUrl(), {
          method: 'PATCH',
          headers: this.buildHeaders(),
          body: JSON.stringify({
            files: {
              [this.filename]: {
                content: JSON.stringify(snapshot),
              },
            },
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          this.lastError = describeHttpError(res.status, 'write');
          console.warn(`[GistSync] ${this.lastError}`);
          return false;
        }
        this.lastError = null;
        this.lastSyncedAt = snapshot.exportedAt;
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unknown error';
        this.lastError = `GitHub Gist push error (${msg})`;
        console.warn(`[GistSync] Remote backup push error: ${msg}`);
        return false;
      } finally {
        clearTimeout(timer);
      }
    };

    this.pushInFlight = execute();
    try {
      const ok = await this.pushInFlight;
      return ok;
    } finally {
      this.pushInFlight = null;
      if (this.dirtyWhilePushing) {
        this.dirtyWhilePushing = false;
        void this.pushSnapshotNow();
      }
    }
  }

  public async flushNow(): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (!this.isConfigured() || !this.canPush) return;
    await this.pushSnapshotNow();
  }
}
