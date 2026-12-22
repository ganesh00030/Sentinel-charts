import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareAppVersions,
  formatApkSize,
  getDefaultGithubRepo,
  isMobileOrTabletMode,
  isNewerAppVersion,
  isSafeGithubReleaseUrl,
  normalizeGithubRepoSlug,
  normalizeVersionString,
  saveAppUpdaterSettings,
  selectPreferredApkAsset,
} from './appUpdater';

describe('appUpdater version comparison and URL guards', () => {
  it('uses ganesh00030/Sentinel-charts as default public GitHub repository', () => {
    assert.equal(getDefaultGithubRepo(), 'ganesh00030/Sentinel-charts');
  });
  it('normalizes version tags and compares semver cleanly', () => {
    assert.equal(normalizeVersionString('v1.2.3+45'), '1.2.3');
    assert.equal(compareAppVersions('v1.2.0', '1.1.9'), 1);
    assert.equal(compareAppVersions('1.2.0', '1.2.0'), 0);
    assert.equal(compareAppVersions('1.0.9', '1.1.0'), -1);
    assert.equal(compareAppVersions('1.2.0-beta.1', '1.2.0'), -1);
    assert.equal(isNewerAppVersion('v1.0.2', '1.0.1'), true);
    assert.equal(isNewerAppVersion('1.0.1', '1.0.1'), false);
    assert.equal(isNewerAppVersion('1.0.0', '1.0.1'), false);
  });

  it('normalizes GitHub repository slugs and URLs safely', () => {
    assert.equal(normalizeGithubRepoSlug('owner/sentinel-chart'), 'owner/sentinel-chart');
    assert.equal(
      normalizeGithubRepoSlug('https://github.com/owner/sentinel-chart.git'),
      'owner/sentinel-chart'
    );
    assert.equal(
      normalizeGithubRepoSlug('https://github.com/owner/sentinel-chart/releases'),
      'owner/sentinel-chart'
    );
    assert.equal(normalizeGithubRepoSlug('https://evil.com/owner/repo'), null);
    assert.equal(normalizeGithubRepoSlug('../bad/repo'), null);
    assert.equal(normalizeGithubRepoSlug('singleword'), null);
  });

  it('accepts only HTTPS GitHub release and asset hosts without userInfo or non-443 ports', () => {
    assert.equal(
      isSafeGithubReleaseUrl('https://github.com/owner/repo/releases/download/v1.0.1/app.apk'),
      true
    );
    assert.equal(
      isSafeGithubReleaseUrl('https://github.com/owner/repo/releases'),
      true
    );
    assert.equal(
      isSafeGithubReleaseUrl('https://api.github.com/repos/owner/repo/releases/latest'),
      true
    );
    assert.equal(
      isSafeGithubReleaseUrl('https://objects.githubusercontent.com/github-production-release-asset/123'),
      true
    );
    assert.equal(
      isSafeGithubReleaseUrl('http://github.com/owner/repo/releases/download/v1.0.1/app.apk'),
      false
    );
    assert.equal(
      isSafeGithubReleaseUrl('https://user:pass@github.com/owner/repo/releases/download/v1.0.1/app.apk'),
      false
    );
    assert.equal(
      isSafeGithubReleaseUrl('https://github.com:8443/owner/repo/releases/download/v1.0.1/app.apk'),
      false
    );
    assert.equal(
      isSafeGithubReleaseUrl('https://github.com/owner/repo/raw/main/evil.apk'),
      false
    );
    assert.equal(
      isSafeGithubReleaseUrl('https://api.github.com/repos/owner/repo/contents/evil.apk'),
      false
    );
    assert.equal(
      isSafeGithubReleaseUrl('https://evilgithubusercontent.com/payload.apk'),
      false
    );
    assert.equal(isSafeGithubReleaseUrl('javascript:alert(1)'), false);
  });

  it('selects preferred safe signed Sentinel APK asset and skips unsigned APKs', () => {
    const selected = selectPreferredApkAsset([
      {
        name: 'checksums.txt',
        size: 256,
        browser_download_url: 'https://github.com/owner/repo/releases/download/v1.0.1/checksums.txt',
      },
      {
        name: 'app-unsigned.apk',
        size: 12_000_000,
        browser_download_url: 'https://github.com/owner/repo/releases/download/v1.0.1/app-unsigned.apk',
      },
      {
        name: 'sentinel-chart-terminal-v1.0.1.apk',
        size: 15_500_000,
        browser_download_url:
          'https://github.com/owner/repo/releases/download/v1.0.1/sentinel-chart-terminal-v1.0.1.apk',
      },
      {
        name: 'hijacked.apk',
        size: 1_000_000,
        browser_download_url: 'https://untrusted.example.com/hijacked.apk',
      },
    ]);

    assert.ok(selected);
    assert.equal(selected.name, 'sentinel-chart-terminal-v1.0.1.apk');
    assert.equal(formatApkSize(selected.size), '14.8 MB');

    const onlyUnsigned = selectPreferredApkAsset([
      {
        name: 'sentinel-chart-terminal-v1.0.1-unsigned.apk',
        size: 15_500_000,
        browser_download_url:
          'https://github.com/owner/repo/releases/download/v1.0.1/sentinel-chart-terminal-v1.0.1-unsigned.apk',
      },
    ]);
    assert.equal(onlyUnsigned, null);
  });

  it('falls back to default GitHub repo when saveAppUpdaterSettings gets an invalid slug', () => {
    const saved = saveAppUpdaterSettings({
      autoCheckEnabled: true,
      githubRepo: 'https://evil.example/not/github',
      lastCheckedAtMs: 0,
      dismissedVersion: '',
    });
    assert.equal(saved.githubRepo, 'ganesh00030/Sentinel-charts');
  });

  it('shows APK updater only on mobile and tablet modes, not desktop', () => {
    // Standard desktop browser
    assert.equal(
      isMobileOrTabletMode({
        isNativeAndroid: false,
        viewportWidth: 1440,
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0',
        maxTouchPoints: 0,
        isCoarsePrimaryPointer: false,
        isHoverNone: false,
      }),
      false
    );

    // Touchscreen laptop (desktop mode, fine primary pointer)
    assert.equal(
      isMobileOrTabletMode({
        isNativeAndroid: false,
        viewportWidth: 1536,
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0',
        maxTouchPoints: 10,
        isCoarsePrimaryPointer: false,
        isHoverNone: false,
      }),
      false
    );

    // Mobile phone
    assert.equal(
      isMobileOrTabletMode({
        isNativeAndroid: false,
        viewportWidth: 390,
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Chrome/131.0',
        maxTouchPoints: 5,
        isCoarsePrimaryPointer: true,
        isHoverNone: true,
      }),
      true
    );

    // Landscape Android tablet (>1024px)
    assert.equal(
      isMobileOrTabletMode({
        isNativeAndroid: false,
        viewportWidth: 1280,
        userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X710) Chrome/131.0',
        maxTouchPoints: 10,
        isCoarsePrimaryPointer: true,
        isHoverNone: true,
      }),
      true
    );

    // Tablet portrait viewport even with desktop UA
    assert.equal(
      isMobileOrTabletMode({
        isNativeAndroid: false,
        viewportWidth: 820,
        userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/131.0',
        maxTouchPoints: 0,
        isCoarsePrimaryPointer: false,
        isHoverNone: false,
      }),
      true
    );

    // iPadOS reporting Macintosh UA
    assert.equal(
      isMobileOrTabletMode({
        isNativeAndroid: false,
        viewportWidth: 1180,
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15',
        maxTouchPoints: 5,
        isCoarsePrimaryPointer: true,
        isHoverNone: true,
      }),
      true
    );

    // Native Android app (always show)
    assert.equal(
      isMobileOrTabletMode({
        isNativeAndroid: true,
        viewportWidth: 1440,
        userAgent: 'SentinelChartTerminal',
      }),
      true
    );
  });
});
