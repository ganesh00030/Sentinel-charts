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
}

export function isValidGistId(gistId: string): boolean {
  return VALID_GIST_ID_RE.test(gistId.trim());
}

/**
 * Lightweight GitHub Gist persistence layer for stateless deployments (e.g., Render Free Tier).
 * - Hydrates SQLite from a private GitHub Gist on server startup before serving requests.
 * - Debounce-syncs compact JSON snapshots back to the Gist whenever persistent tables mutate.
 * - Safety guard: never overwrites a remote Gist if initial startup hydration failed.
 */
export class GistSyncService {
  private readonly db: AppDatabase;
  private readonly token: string;
  private readonly gistId: string;
  private readonly filename: string;
  private readonly debounceMs: number;
  private readonly fetchFn: typeof fetch;

  private hydrated = false;
  private canPush = false;
  private lastSyncedAt: string | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pushInFlight: Promise<boolean> | null = null;
  private dirtyWhilePushing = false;

  constructor(db: AppDatabase, opts: GistSyncOptions = {}) {
    this.db = db;
    this.token = (opts.token ?? process.env.GITHUB_GIST_TOKEN ?? '').trim();
    this.gistId = (opts.gistId ?? process.env.GITHUB_GIST_ID ?? '').trim();
    this.filename = (
      opts.filename ??
      process.env.GITHUB_GIST_FILENAME ??
      DEFAULT_GIST_FILENAME
    )
      .trim()
      .replace(/[^a-zA-Z0-9._-]/g, '_') || DEFAULT_GIST_FILENAME;
    this.debounceMs = opts.debounceMs ?? PUSH_DEBOUNCE_MS;
    this.fetchFn = opts.fetchImpl ?? fetch;
  }

  public isConfigured(): boolean {
    return this.token.length > 0 && isValidGistId(this.gistId);
  }

  public getStatus(): GistSyncStatus {
    return {
      configured: this.isConfigured(),
      hydrated: this.hydrated,
      canPush: this.canPush,
      lastSyncedAt: this.lastSyncedAt,
    };
  }

  private buildGistUrl(): string {
    if (!isValidGistId(this.gistId)) {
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

  public async hydrateFromGist(): Promise<{ ok: boolean; usersImported: number }> {
    if (!this.isConfigured()) {
      return { ok: false, usersImported: 0 };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const res = await this.fetchFn(this.buildGistUrl(), {
        method: 'GET',
        headers: this.buildHeaders(),
        signal: controller.signal,
      });

      if (!res.ok) {
        console.warn(`[GistSync] Startup hydration failed with HTTP ${res.status}. Remote push paused to protect existing Gist data.`);
        this.hydrated = false;
        this.canPush = false;
        return { ok: false, usersImported: 0 };
      }

      const payload = (await res.json()) as {
        files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
      };
      const fileEntry = payload.files?.[this.filename];

      if (!fileEntry || !fileEntry.content || !fileEntry.content.trim()) {
        // Freshly created private Gist with no Sentinel snapshot file yet — safe to initialize.
        this.hydrated = true;
        this.canPush = true;
        if (this.db.hasAnyUsers()) {
          await this.pushSnapshotNow();
        }
        console.log(`[GistSync] Connected to private Gist (initialized fresh state file "${this.filename}").`);
        return { ok: true, usersImported: 0 };
      }

      let rawContent = fileEntry.content;
      if (fileEntry.truncated && fileEntry.raw_url) {
        // Only follow official GitHub raw gist host
        const rawParsed = new URL(fileEntry.raw_url);
        if (rawParsed.protocol === 'https:' && rawParsed.hostname === 'gist.githubusercontent.com') {
          const rawRes = await this.fetchFn(rawParsed.toString(), {
            method: 'GET',
            headers: { Authorization: `Bearer ${this.token}`, 'User-Agent': 'Sentinel-Charts-Server' },
            signal: controller.signal,
          });
          if (rawRes.ok) {
            rawContent = await rawRes.text();
          }
        }
      }

      let parsed: Partial<PersistedDbSnapshot> | null = null;
      try {
        parsed = JSON.parse(rawContent) as Partial<PersistedDbSnapshot>;
      } catch {
        // Placeholder non-JSON text in a brand new Gist — treat as empty initial state
        parsed = null;
      }

      if (parsed && parsed.version === 1) {
        const { usersImported } = this.db.importSnapshot(parsed);
        this.hydrated = true;
        this.canPush = true;
        this.lastSyncedAt = parsed.exportedAt ?? new Date().toISOString();
        console.log(`[GistSync] Hydrated ${usersImported} user account(s) from GitHub Gist.`);
        return { ok: true, usersImported };
      }

      // Empty JSON object `{}` or fresh placeholder Gist
      this.hydrated = true;
      this.canPush = true;
      if (this.db.hasAnyUsers()) {
        await this.pushSnapshotNow();
      }
      return { ok: true, usersImported: 0 };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'unknown error';
      console.warn(`[GistSync] Startup hydration error (${msg}). Remote push paused to protect existing Gist data.`);
      this.hydrated = false;
      this.canPush = false;
      return { ok: false, usersImported: 0 };
    } finally {
      clearTimeout(timer);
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
          console.warn(`[GistSync] Remote backup push failed with HTTP ${res.status}.`);
          return false;
        }
        this.lastSyncedAt = snapshot.exportedAt;
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'unknown error';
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
