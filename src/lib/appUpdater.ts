import { getNativeAppVersionInfo, isNativeAndroid } from './nativeBridge';

export interface InstalledAppVersion {
  versionName: string;
  versionCode: number;
  source: 'android' | 'web';
}

export interface GithubReleaseAsset {
  name: string;
  size: number;
  downloadUrl: string;
  contentType: string;
}

export interface GithubReleaseInfo {
  repo: string;
  tagName: string;
  version: string;
  title: string;
  notes: string;
  htmlUrl: string;
  publishedAt: string;
  apkAsset: GithubReleaseAsset | null;
}

export interface AppUpdaterSettings {
  autoCheckEnabled: boolean;
  githubRepo: string;
  lastCheckedAtMs: number;
  dismissedVersion: string;
}

export interface AppUpdateCheckResult {
  checkedAtMs: number;
  current: InstalledAppVersion;
  latest: GithubReleaseInfo;
  updateAvailable: boolean;
  hasApkAsset: boolean;
}

export const APP_UPDATER_STORAGE_KEY = 'sentinel_app_updater_settings_v1';
export const AUTO_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

const GITHUB_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function readEnvValue(key: string): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, unknown> })?.env;
    const raw = env?.[key];
    return typeof raw === 'string' ? raw.trim() : '';
  } catch {
    return '';
  }
}

export function normalizeVersionString(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .replace(/^[vV]+/, '')
    .replace(/\+.*$/, '');
}

interface ParsedSemver {
  nums: number[];
  prerelease: string;
}

function parseSemver(raw: string): ParsedSemver {
  const cleaned = normalizeVersionString(raw);
  const dashIdx = cleaned.indexOf('-');
  const corePart = dashIdx >= 0 ? cleaned.slice(0, dashIdx) : cleaned;
  const prerelease = dashIdx >= 0 ? cleaned.slice(dashIdx + 1).trim().toLowerCase() : '';
  const nums = corePart
    .split('.')
    .map((part) => {
      const m = part.match(/^\d+/);
      return m ? Number.parseInt(m[0], 10) : 0;
    });
  while (nums.length < 3) nums.push(0);
  return { nums, prerelease };
}

export function compareAppVersions(aRaw: string, bRaw: string): -1 | 0 | 1 {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  const len = Math.max(a.nums.length, b.nums.length);
  for (let i = 0; i < len; i++) {
    const av = a.nums[i] ?? 0;
    const bv = b.nums[i] ?? 0;
    if (av > bv) return 1;
    if (av < bv) return -1;
  }
  if (!a.prerelease && b.prerelease) return 1;
  if (a.prerelease && !b.prerelease) return -1;
  if (a.prerelease !== b.prerelease) {
    return a.prerelease > b.prerelease ? 1 : -1;
  }
  return 0;
}

export function isNewerAppVersion(remoteVersion: string, currentVersion: string): boolean {
  if (!normalizeVersionString(remoteVersion)) return false;
  return compareAppVersions(remoteVersion, currentVersion) > 0;
}

export function normalizeGithubRepoSlug(raw: string | null | undefined): string | null {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (/^https?:\/\//i.test(candidate)) {
    try {
      const parsed = new URL(candidate);
      if (parsed.hostname.toLowerCase() !== 'github.com') return null;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length < 2) return null;
      candidate = `${parts[0]}/${parts[1]}`;
    } catch {
      return null;
    }
  }

  candidate = candidate.replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  if (!GITHUB_SLUG_RE.test(candidate)) return null;
  if (candidate.includes('..')) return null;
  return candidate;
}

export function isSafeGithubReleaseUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== '443') return false;
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname || '';
    if (pathname.includes('..')) return false;
    if (host === 'github.com') {
      return /^\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases(?:\/|$)/.test(pathname);
    }
    if (host === 'api.github.com') {
      return /^\/repos\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/releases(?:\/|$)/.test(pathname);
    }
    return host === 'githubusercontent.com' || host.endsWith('.githubusercontent.com');
  } catch {
    return false;
  }
}

export function selectPreferredApkAsset(
  assets: Array<{
    name?: unknown;
    size?: unknown;
    browser_download_url?: unknown;
    content_type?: unknown;
  }>
): GithubReleaseAsset | null {
  const candidates: GithubReleaseAsset[] = [];
  for (const item of assets) {
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    const downloadUrl =
      typeof item?.browser_download_url === 'string' ? item.browser_download_url.trim() : '';
    const lowerName = name.toLowerCase();
    if (!lowerName.endsWith('.apk')) continue;
    if (lowerName.includes('unsigned')) continue;
    if (!isSafeGithubReleaseUrl(downloadUrl)) continue;
    candidates.push({
      name,
      size: typeof item?.size === 'number' && Number.isFinite(item.size) ? item.size : 0,
      downloadUrl,
      contentType:
        typeof item?.content_type === 'string'
          ? item.content_type
          : 'application/vnd.android.package-archive',
    });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const aPreferred = a.name.toLowerCase().includes('sentinel') ? 1 : 0;
    const bPreferred = b.name.toLowerCase().includes('sentinel') ? 1 : 0;
    return bPreferred - aPreferred;
  });
  return candidates[0];
}

export const DEFAULT_GITHUB_REPO = 'ganesh00030/Sentinel-charts';

export function getDefaultGithubRepo(): string {
  const envRepo = normalizeGithubRepoSlug(readEnvValue('VITE_GITHUB_REPO'));
  return envRepo ?? DEFAULT_GITHUB_REPO;
}

export function getBundledAppVersion(): InstalledAppVersion {
  const versionName = normalizeVersionString(readEnvValue('VITE_APP_VERSION')) || '1.0.0';
  const rawCode = Number.parseInt(readEnvValue('VITE_APP_BUILD_CODE') || '1', 10);
  const versionCode = Number.isFinite(rawCode) && rawCode > 0 ? rawCode : 1;
  return {
    versionName,
    versionCode,
    source: 'web',
  };
}

export async function resolveInstalledAppVersion(): Promise<InstalledAppVersion> {
  const bundled = getBundledAppVersion();
  if (!isNativeAndroid()) {
    return bundled;
  }
  const nativeInfo = await getNativeAppVersionInfo();
  if (!nativeInfo) {
    return bundled;
  }
  const nativeVersionName = normalizeVersionString(nativeInfo.versionName) || bundled.versionName;
  const nativeVersionCode =
    typeof nativeInfo.versionCode === 'number' && nativeInfo.versionCode > 0
      ? nativeInfo.versionCode
      : bundled.versionCode;
  return {
    versionName: nativeVersionName,
    versionCode: nativeVersionCode,
    source: 'android',
  };
}

export function loadAppUpdaterSettings(): AppUpdaterSettings {
  const defaultRepo = getDefaultGithubRepo();
  if (typeof window === 'undefined' || !window.localStorage) {
    return {
      autoCheckEnabled: true,
      githubRepo: defaultRepo,
      lastCheckedAtMs: 0,
      dismissedVersion: '',
    };
  }
  try {
    const raw = window.localStorage.getItem(APP_UPDATER_STORAGE_KEY);
    if (!raw) {
      return {
        autoCheckEnabled: true,
        githubRepo: defaultRepo,
        lastCheckedAtMs: 0,
        dismissedVersion: '',
      };
    }
    const parsed = JSON.parse(raw) as Partial<AppUpdaterSettings>;
    const savedRepo = normalizeGithubRepoSlug(parsed?.githubRepo);
    return {
      autoCheckEnabled:
        typeof parsed?.autoCheckEnabled === 'boolean' ? parsed.autoCheckEnabled : true,
      githubRepo: savedRepo ?? defaultRepo,
      lastCheckedAtMs:
        typeof parsed?.lastCheckedAtMs === 'number' && Number.isFinite(parsed.lastCheckedAtMs)
          ? parsed.lastCheckedAtMs
          : 0,
      dismissedVersion:
        typeof parsed?.dismissedVersion === 'string' ? parsed.dismissedVersion.trim() : '',
    };
  } catch {
    return {
      autoCheckEnabled: true,
      githubRepo: defaultRepo,
      lastCheckedAtMs: 0,
      dismissedVersion: '',
    };
  }
}

export function saveAppUpdaterSettings(next: AppUpdaterSettings): AppUpdaterSettings {
  const normalized: AppUpdaterSettings = {
    autoCheckEnabled: Boolean(next.autoCheckEnabled),
    githubRepo: normalizeGithubRepoSlug(next.githubRepo) ?? getDefaultGithubRepo(),
    lastCheckedAtMs:
      typeof next.lastCheckedAtMs === 'number' && Number.isFinite(next.lastCheckedAtMs)
        ? next.lastCheckedAtMs
        : 0,
    dismissedVersion: String(next.dismissedVersion ?? '').trim(),
  };
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(APP_UPDATER_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage quota issues
    }
  }
  return normalized;
}

export async function fetchLatestGithubRelease(
  repoInput: string,
  signal?: AbortSignal
): Promise<GithubReleaseInfo> {
  const repo = normalizeGithubRepoSlug(repoInput);
  if (!repo) {
    throw new Error('Enter a valid GitHub repository (e.g. owner/sentinel-chart-terminal).');
  }

  const endpoint = `https://api.github.com/repos/${repo}/releases/latest`;
  const resp = await fetch(endpoint, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
    },
    cache: 'no-store',
    signal,
  });

  if (resp.status === 404) {
    throw new Error(
      `No GitHub Releases found for ${repo}. Run the manual APK workflow with "Publish APK as a GitHub Release" enabled.`
    );
  }
  if (resp.status === 403 || resp.status === 429) {
    throw new Error('GitHub API rate limit reached. Try checking again in a few minutes.');
  }
  if (!resp.ok) {
    throw new Error(`GitHub Release check failed (HTTP ${resp.status}).`);
  }

  const payload = (await resp.json()) as {
    tag_name?: unknown;
    name?: unknown;
    body?: unknown;
    html_url?: unknown;
    published_at?: unknown;
    assets?: unknown;
  };

  const tagName = typeof payload.tag_name === 'string' ? payload.tag_name.trim() : '';
  const version = normalizeVersionString(tagName || (typeof payload.name === 'string' ? payload.name : ''));
  if (!version) {
    throw new Error('Latest GitHub Release is missing a valid version tag.');
  }

  const rawHtmlUrl = typeof payload.html_url === 'string' ? payload.html_url.trim() : '';
  const htmlUrl = isSafeGithubReleaseUrl(rawHtmlUrl)
    ? rawHtmlUrl
    : `https://github.com/${repo}/releases`;

  const rawAssets = Array.isArray(payload.assets)
    ? (payload.assets as Array<{
        name?: unknown;
        size?: unknown;
        browser_download_url?: unknown;
        content_type?: unknown;
      }>)
    : [];

  return {
    repo,
    tagName: tagName || `v${version}`,
    version,
    title:
      typeof payload.name === 'string' && payload.name.trim()
        ? payload.name.trim()
        : `Release v${version}`,
    notes: typeof payload.body === 'string' ? payload.body.trim() : '',
    htmlUrl,
    publishedAt: typeof payload.published_at === 'string' ? payload.published_at : '',
    apkAsset: selectPreferredApkAsset(rawAssets),
  };
}

export async function checkForAppUpdate(
  repoInput: string,
  signal?: AbortSignal
): Promise<AppUpdateCheckResult> {
  const [current, latest] = await Promise.all([
    resolveInstalledAppVersion(),
    fetchLatestGithubRelease(repoInput, signal),
  ]);
  const updateAvailable = isNewerAppVersion(latest.version, current.versionName);
  return {
    checkedAtMs: Date.now(),
    current,
    latest,
    updateAvailable,
    hasApkAsset: Boolean(latest.apkAsset),
  };
}

export function formatApkSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'Unknown size';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  const kb = Math.max(1, Math.round(bytes / 1024));
  return `${kb} KB`;
}

export interface ApkUpdaterDeviceContext {
  isNativeAndroid: boolean;
  viewportWidth: number;
  userAgent: string;
  maxTouchPoints?: number;
  isCoarsePrimaryPointer?: boolean;
  isHoverNone?: boolean;
}

export function isMobileOrTabletMode(ctx: ApkUpdaterDeviceContext): boolean {
  if (ctx.isNativeAndroid) return true;
  if (Number.isFinite(ctx.viewportWidth) && ctx.viewportWidth < 1024) return true;

  const ua = String(ctx.userAgent || '');
  if (/android|ipad|tablet|silk|playbook|kindle|mobile/i.test(ua)) return true;

  // iPadOS 13+ reports Macintosh UA with multi-touch support
  if (/macintosh/i.test(ua) && (ctx.maxTouchPoints ?? 0) > 1) return true;

  // Touch-primary device without hover (e.g. wide tablets using desktop UA)
  if (ctx.isCoarsePrimaryPointer && ctx.isHoverNone) return true;

  return false;
}

export function detectMobileOrTabletMode(viewportWidth?: number): boolean {
  if (typeof window === 'undefined') return false;
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const isCoarsePrimaryPointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;
  const isHoverNone =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(hover: none)').matches
      : false;
  return isMobileOrTabletMode({
    isNativeAndroid: isNativeAndroid(),
    viewportWidth: viewportWidth ?? window.innerWidth,
    userAgent: nav?.userAgent ?? '',
    maxTouchPoints: nav?.maxTouchPoints ?? 0,
    isCoarsePrimaryPointer,
    isHoverNone,
  });
}
