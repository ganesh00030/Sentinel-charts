import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  compareAppVersions,
  formatApkSize,
  getDefaultGithubRepo,
  isNewerAppVersion,
  isSafeGithubReleaseUrl,
  normalizeGithubRepoSlug,
  normalizeVersionString,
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

  it('accepts only HTTPS GitHub release and asset hosts', () => {
    assert.equal(
      isSafeGithubReleaseUrl('https://github.com/owner/repo/releases/download/v1.0.1/app.apk'),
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
      isSafeGithubReleaseUrl('https://evilgithubusercontent.com/payload.apk'),
      false
    );
    assert.equal(isSafeGithubReleaseUrl('javascript:alert(1)'), false);
  });

  it('selects preferred safe Sentinel APK asset from GitHub release assets', () => {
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
  });
});
