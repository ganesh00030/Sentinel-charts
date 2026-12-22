import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Check,
  ChevronRight,
  Clock,
  Download,
  Globe,
  HardDrive,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type {
  TradingSessionSettings,
  WorkspaceBackupPayload,
} from '../../shared/types';
import { fetchAiBotStatus } from '../lib/api';
import {
  checkForAppUpdate,
  formatApkSize,
  getBundledAppVersion,
  getDefaultGithubRepo,
  isSafeGithubReleaseUrl,
  loadAppUpdaterSettings,
  resolveInstalledAppVersion,
  saveAppUpdaterSettings,
  type AppUpdateCheckResult,
  type InstalledAppVersion,
} from '../lib/appUpdater';
import {
  canInstallAndroidApkUpdates,
  cancelAndroidApkUpdateDownload,
  downloadAndVerifyAndroidApkUpdate,
  installDownloadedAndroidApkUpdate,
  isNativeAndroid,
  openAndroidReleaseDownload,
  openAndroidUnknownAppSourcesSettings,
  type ApkUpdateDownloadProgress,
} from '../lib/nativeBridge';
import { ConnectivityDiagnosticsModal } from './ConnectivityDiagnosticsModal';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';

interface WorkspaceSettingsModalProps {
  open: boolean;
  showAppUpdater?: boolean;
  focusSection?: 'updates' | null;
  lastAutoSaveAt: string | null;
  autoSaveEnabled: boolean;
  sessionSettings: TradingSessionSettings;
  aiBotEnabled: boolean;
  latestUpdateResult?: AppUpdateCheckResult | null;
  onUpdateResultChange?: (result: AppUpdateCheckResult | null) => void;
  onToggleAiBot: (enabled: boolean) => void;
  onToggleAutoSave: () => void;
  onTriggerAutoSaveNow: () => void;
  onChangeSessionSettings: (next: TradingSessionSettings) => void;
  onDownloadBackup: () => Promise<string | void> | void;
  onRestoreBackup: (payload: WorkspaceBackupPayload) => void;
  onClose: () => void;
}

function SectionDivider({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 px-0.5">
      <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.11em] text-muted-foreground/85 shrink-0">
        {label}
      </h3>
      <span
        aria-hidden="true"
        className="h-px flex-1 bg-gradient-to-r from-white/[0.12] via-white/[0.05] to-transparent"
      />
    </div>
  );
}

function IconWell({
  children,
  tone,
  size = 'md',
}: {
  children: React.ReactNode;
  tone: 'indigo' | 'sky' | 'emerald' | 'amber';
  size?: 'md' | 'lg';
}) {
  const toneClass =
    tone === 'emerald'
      ? 'bg-emerald-500/12 text-emerald-400 ring-emerald-400/20'
      : tone === 'sky'
        ? 'bg-sky-500/12 text-sky-400 ring-sky-400/20'
        : tone === 'amber'
          ? 'bg-amber-500/12 text-amber-400 ring-amber-400/20'
          : 'bg-chart-2/14 text-chart-1 ring-chart-1/25';

  const sizeClass = size === 'lg' ? 'size-9 rounded-xl' : 'size-8 rounded-[10px]';

  return (
    <div
      aria-hidden="true"
      className={`shrink-0 ring-1 ring-inset flex items-center justify-center ${sizeClass} ${toneClass}`}
    >
      {children}
    </div>
  );
}

function GlassCard({
  children,
  className = '',
  interactive = false,
  innerClassName = '',
}: {
  children: React.ReactNode;
  className?: string;
  interactive?: boolean;
  innerClassName?: string;
}) {
  const borderClass = interactive
    ? 'bg-gradient-to-b from-white/[0.14] via-white/[0.06] to-white/[0.02] hover:from-chart-1/40 hover:via-white/[0.12] hover:to-white/[0.03]'
    : 'bg-gradient-to-b from-white/[0.12] via-white/[0.05] to-white/[0.02]';

  return (
    <div className={`p-px rounded-2xl transition-colors duration-200 ${borderClass} ${className}`}>
      <div
        className={`relative h-full rounded-[15px] bg-popover/72 backdrop-blur-md p-4 flex flex-col overflow-hidden ${innerClassName}`}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-white/[0.14] to-transparent"
        />
        {children}
      </div>
    </div>
  );
}

export function WorkspaceSettingsModal({
  open,
  showAppUpdater = true,
  focusSection = null,
  lastAutoSaveAt,
  autoSaveEnabled,
  sessionSettings,
  aiBotEnabled,
  latestUpdateResult = null,
  onUpdateResultChange,
  onToggleAiBot,
  onToggleAutoSave,
  onTriggerAutoSaveNow,
  onChangeSessionSettings,
  onDownloadBackup,
  onRestoreBackup,
  onClose,
}: WorkspaceSettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const updaterSectionRef = useRef<HTMLElement | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [aiKeyConfigured, setAiKeyConfigured] = useState<boolean | null>(null);

  const [installedVersion, setInstalledVersion] = useState<InstalledAppVersion>(() =>
    getBundledAppVersion()
  );
  const [updaterSettings, setUpdaterSettings] = useState(() => loadAppUpdaterSettings());
  const githubRepo = updaterSettings.githubRepo || getDefaultGithubRepo();
  const [updateCheckResult, setUpdateCheckResult] = useState<AppUpdateCheckResult | null>(
    latestUpdateResult
  );
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [updateStatus, setUpdateStatus] = useState<string | null>(null);
  const [downloadingApk, setDownloadingApk] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<ApkUpdateDownloadProgress | null>(null);
  const [downloadedApkReady, setDownloadedApkReady] = useState(false);
  const [downloadedApkVersion, setDownloadedApkVersion] = useState<string | null>(null);
  const [needsInstallPermission, setNeedsInstallPermission] = useState(false);
  const [installingApk, setInstallingApk] = useState(false);
  const [showBrowserFallback, setShowBrowserFallback] = useState(false);

  const nativeAndroid = isNativeAndroid();

  useEffect(() => {
    if (latestUpdateResult) {
      setUpdateCheckResult(latestUpdateResult);
    }
  }, [latestUpdateResult]);

  useEffect(() => {
    if (!open) return;
    setStatus(null);
    setError(null);
    setUpdateError(null);
    setUpdateStatus(null);
    const loaded = loadAppUpdaterSettings();
    setUpdaterSettings(loaded);

    let cancelled = false;
    void fetchAiBotStatus()
      .then((res) => {
        if (!cancelled) setAiKeyConfigured(Boolean(res?.configured));
      })
      .catch(() => {
        if (!cancelled) setAiKeyConfigured(null);
      });

    if (showAppUpdater) {
      void resolveInstalledAppVersion().then((ver) => {
        if (!cancelled) {
          setInstalledVersion(ver);
        }
      });

      if (focusSection === 'updates') {
        window.setTimeout(() => {
          updaterSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      }
    }

    return () => {
      cancelled = true;
    };
  }, [open, focusSection, nativeAndroid, showAppUpdater]);

  // Automatically re-check "Install unknown apps" permission when returning from Android Settings
  useEffect(() => {
    if (!open || !nativeAndroid || !needsInstallPermission) return;
    let active = true;
    const recheck = async () => {
      const allowed = await canInstallAndroidApkUpdates();
      if (!active || !allowed) return;
      setNeedsInstallPermission(false);
      setUpdateStatus('Install permission enabled. Tap Install Update to finish updating.');
    };
    const onFocusOrVisible = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void recheck();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      active = false;
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [open, nativeAndroid, needsInstallPermission]);

  const handleToggleAutoCheck = (checked: boolean) => {
    const saved = saveAppUpdaterSettings({
      ...updaterSettings,
      githubRepo,
      autoCheckEnabled: checked,
    });
    setUpdaterSettings(saved);
  };

  const handleCheckForUpdates = async () => {
    setUpdateError(null);
    setUpdateStatus(null);
    const updatedPrefs = saveAppUpdaterSettings({
      ...updaterSettings,
      githubRepo,
    });
    setUpdaterSettings(updatedPrefs);
    setCheckingUpdates(true);

    try {
      const result = await checkForAppUpdate(githubRepo);
      const stamped = saveAppUpdaterSettings({
        ...updatedPrefs,
        lastCheckedAtMs: result.checkedAtMs,
      });
      setUpdaterSettings(stamped);
      setUpdateCheckResult(result);
      onUpdateResultChange?.(result);

      if (result.updateAvailable) {
        setUpdateStatus(`New release v${result.latest.version} is available.`);
      } else {
        setUpdateStatus(`You are on the latest release (v${result.current.versionName}).`);
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : 'Unable to check GitHub Releases.');
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleLaunchInstaller = async () => {
    setUpdateError(null);
    setInstallingApk(true);
    try {
      const installRes = await installDownloadedAndroidApkUpdate();
      if (installRes.needsPermission) {
        setNeedsInstallPermission(true);
        setUpdateStatus(
          'Allow "Install unknown apps" for Sentinel Chart Terminal once to complete the in-app update.'
        );
        return;
      }
      if (installRes.started) {
        setNeedsInstallPermission(false);
        setUpdateStatus('Android installer opened — tap Update to install.');
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : 'Unable to launch Android installer.');
    } finally {
      setInstallingApk(false);
    }
  };

  const handleCancelApkDownload = async () => {
    await cancelAndroidApkUpdateDownload();
    setDownloadingApk(false);
    setDownloadProgress(null);
    setUpdateStatus('Update download cancelled.');
  };

  const handleOpenBrowserFallback = async () => {
    const asset = updateCheckResult?.latest.apkAsset;
    if (!asset || !isSafeGithubReleaseUrl(asset.downloadUrl)) return;
    setUpdateError(null);
    if (nativeAndroid) {
      const res = await openAndroidReleaseDownload(asset.downloadUrl);
      if (res.opened) {
        setUpdateStatus('Opened APK download in browser.');
        return;
      }
    }
    const anchor = document.createElement('a');
    anchor.href = asset.downloadUrl;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setUpdateStatus('APK download started in browser.');
  };

  const handleDownloadUpdateApk = async () => {
    const asset = updateCheckResult?.latest.apkAsset;
    if (!asset || !isSafeGithubReleaseUrl(asset.downloadUrl)) {
      setUpdateError('Latest release does not contain a valid APK download link.');
      return;
    }

    setUpdateError(null);
    setUpdateStatus(null);
    setShowBrowserFallback(false);

    if (!nativeAndroid) {
      const anchor = document.createElement('a');
      anchor.href = asset.downloadUrl;
      anchor.target = '_blank';
      anchor.rel = 'noopener noreferrer';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      setUpdateStatus('APK download started in browser.');
      return;
    }

    setDownloadingApk(true);
    setDownloadedApkReady(false);
    setNeedsInstallPermission(false);
    setDownloadProgress({
      phase: 'downloading',
      progress: 0,
      bytesDownloaded: 0,
      totalBytes: asset.size || 0,
      message: 'Starting in-app download...',
    });

    try {
      const res = await downloadAndVerifyAndroidApkUpdate(asset.downloadUrl, (evt) => {
        setDownloadProgress(evt);
      });
      if (!res.downloaded) {
        throw new Error('Download did not complete.');
      }
      setDownloadedApkReady(true);
      setDownloadedApkVersion(res.versionName || updateCheckResult?.latest.version || null);
      setDownloadingApk(false);

      if (!res.canInstallPackages) {
        setNeedsInstallPermission(true);
        setUpdateStatus(
          'Update verified. Allow "Install unknown apps" once to finish installing inside the app.'
        );
        return;
      }

      await handleLaunchInstaller();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to download update.';
      if (/cancelled/i.test(message)) {
        setUpdateStatus('Update download cancelled.');
      } else {
        setUpdateError(message);
        setShowBrowserFallback(true);
      }
      setDownloadProgress(null);
      setDownloadingApk(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setStatus(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as WorkspaceBackupPayload;
      if (
        !parsed ||
        parsed.version !== 1 ||
        !Array.isArray(parsed.watchlist) ||
        !Array.isArray(parsed.panes) ||
        !parsed.indicators
      ) {
        throw new Error('Invalid Sentinel Chart Terminal backup JSON file.');
      }
      onRestoreBackup(parsed);
      setStatus(`Restored workspace backup from ${file.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse backup JSON.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const lastCheckedLabel =
    updaterSettings.lastCheckedAtMs > 0
      ? new Date(updaterSettings.lastCheckedAtMs).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : 'Not checked yet';

  const lastAutoSaveLabel = lastAutoSaveAt
    ? new Date(lastAutoSaveAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : 'Pending';

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
        <DialogContent
          showCloseButton={false}
          aria-label="Workspace Settings and Backup"
          className="fixed top-auto bottom-0 left-0 right-0 translate-x-0 translate-y-0 max-w-none w-full rounded-t-[24px] rounded-b-none p-px pb-0 sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:right-auto sm:-translate-x-1/2 sm:-translate-y-1/2 sm:max-w-[680px] sm:rounded-[22px] sm:p-px bg-gradient-to-b from-white/[0.22] via-white/[0.08] to-white/[0.04] border-0 ring-0 gap-0 overflow-hidden shadow-[0_32px_90px_-20px_rgba(0,0,0,0.92)] max-h-[90dvh] sm:max-h-[86dvh] flex flex-col"
        >
          <div className="relative flex flex-col min-h-0 flex-1 rounded-t-[23px] sm:rounded-[21px] bg-background/88 backdrop-blur-2xl overflow-hidden">
            {/* Subtle top atmospheric glow */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-[radial-gradient(ellipse_75%_65%_at_50%_0%,rgba(129,140,248,0.12),transparent_72%)]"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-chart-1/40 to-transparent"
            />

            {/* Mobile sheet grab handle */}
            <div aria-hidden="true" className="sm:hidden relative flex justify-center pt-2.5 pb-1 shrink-0">
              <span className="h-1 w-9 rounded-full bg-white/20" />
            </div>

            <DialogHeader className="relative px-4 sm:px-6 pt-2 pb-3.5 sm:py-4 border-b border-white/[0.07] flex-row items-center justify-between gap-3 space-y-0 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <IconWell tone="indigo" size="lg">
                  <SlidersHorizontal className="size-4" />
                </IconWell>
                <div className="min-w-0">
                  <DialogTitle className="text-[15.5px] font-semibold tracking-[-0.015em] text-foreground leading-tight">
                    App Settings &amp; Backup
                  </DialogTitle>
                  <p className="text-[11.5px] text-muted-foreground mt-0.5 leading-tight truncate">
                    Terminal preferences, session overlays, backups &amp; diagnostics
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={onClose}
                aria-label="Close app settings"
                className="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/[0.08] shrink-0 transition-colors"
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </DialogHeader>

            <div className="relative px-4 sm:px-6 pt-4 pb-6 pb-safe space-y-5 overflow-y-auto overscroll-contain touch-pan-y [scrollbar-width:thin]">
              {/* System & Updates (Mobile & Tablet only) */}
              {showAppUpdater && (
                <section
                  ref={updaterSectionRef}
                  data-testid="app-updater-section"
                  className="space-y-2.5"
                >
                  <SectionDivider label="System & Updates" />
                  <GlassCard innerClassName="gap-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <IconWell tone="indigo">
                          <Sparkles className="size-4" />
                        </IconWell>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-foreground leading-snug tracking-[-0.01em]">
                            App Auto-Updater
                          </div>
                          <div className="text-[11px] font-mono-tabular text-muted-foreground mt-0.5">
                            Installed v{installedVersion.versionName} · Build {installedVersion.versionCode}
                          </div>
                        </div>
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        data-testid="check-updates-btn"
                        disabled={checkingUpdates || downloadingApk}
                        onClick={() => void handleCheckForUpdates()}
                        className="h-8 px-3 rounded-lg text-[11.5px] font-medium gap-1.5 shrink-0 whitespace-nowrap border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.08] hover:border-chart-1/50 transition-colors"
                      >
                        <RefreshCw
                          className={`size-3.5 ${checkingUpdates ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>{checkingUpdates ? 'Checking...' : 'Check Updates'}</span>
                      </Button>
                    </div>

                    <div className="h-px bg-gradient-to-r from-white/[0.08] via-white/[0.06] to-transparent" />

                    <label className="flex items-center justify-between gap-3 min-h-[36px] cursor-pointer">
                      <div className="min-w-0">
                        <div className="text-[12.5px] font-medium text-foreground leading-snug">
                          Auto-check on launch
                        </div>
                        <div className="text-[11px] font-mono-tabular text-muted-foreground mt-0.5">
                          Last checked: {lastCheckedLabel}
                        </div>
                      </div>
                      <Switch
                        size="sm"
                        data-testid="toggle-auto-updater"
                        checked={updaterSettings.autoCheckEnabled}
                        onCheckedChange={handleToggleAutoCheck}
                        className="shrink-0"
                      />
                    </label>

                    {(updateCheckResult || updateStatus || updateError) && (
                      <div className="space-y-2.5 pt-0.5">
                        {updateCheckResult && (
                          <div
                            data-testid="updater-release-card"
                            className={`rounded-xl border p-3 space-y-2 ${
                              updateCheckResult.updateAvailable
                                ? 'bg-emerald-500/[0.08] border-emerald-500/30'
                                : 'bg-white/[0.03] border-white/[0.08]'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="text-[12.5px] font-semibold text-foreground truncate">
                                {updateCheckResult.updateAvailable
                                  ? `Update available · v${updateCheckResult.latest.version}`
                                  : `Latest release · v${updateCheckResult.latest.version}`}
                              </div>
                              <div className="text-[11px] text-muted-foreground font-mono-tabular mt-0.5 truncate">
                                {updateCheckResult.latest.apkAsset
                                  ? `${updateCheckResult.latest.apkAsset.name} · ${formatApkSize(updateCheckResult.latest.apkAsset.size)}`
                                  : 'No APK file attached to this release'}
                              </div>
                            </div>

                            {updateCheckResult.latest.notes && (
                              <p className="text-[11px] text-muted-foreground whitespace-pre-line line-clamp-4 leading-relaxed">
                                {updateCheckResult.latest.notes.replace(/[*`]/g, '')}
                              </p>
                            )}

                            {updateCheckResult.latest.apkAsset && (
                              <div className="pt-1 space-y-2.5">
                                {nativeAndroid ? (
                                  <>
                                    {downloadingApk && downloadProgress && (
                                      <div className="rounded-xl bg-black/28 border border-white/[0.08] p-2.5 space-y-2">
                                        <div className="flex items-center justify-between gap-2 text-[11px]">
                                          <span className="font-medium text-foreground/95 truncate">
                                            {downloadProgress.phase === 'verifying'
                                              ? 'Verifying signature...'
                                              : 'Downloading inside app...'}
                                          </span>
                                          <span className="font-mono-tabular font-semibold text-emerald-400 shrink-0">
                                            {Math.max(0, Math.min(100, Math.round(downloadProgress.progress)))}%
                                          </span>
                                        </div>
                                        <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                                          <div
                                            className="h-full w-full origin-left rounded-full bg-gradient-to-r from-emerald-500 to-teal-300 transition-transform duration-150 ease-out"
                                            style={{
                                              transform: `scaleX(${Math.max(
                                                0.03,
                                                Math.min(1, (downloadProgress.progress || 0) / 100)
                                              )})`,
                                            }}
                                          />
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono-tabular text-muted-foreground">
                                          <span className="truncate">
                                            {formatApkSize(downloadProgress.bytesDownloaded)}
                                            {downloadProgress.totalBytes > 0
                                              ? ` / ${formatApkSize(downloadProgress.totalBytes)}`
                                              : ''}
                                          </span>
                                          <button
                                            type="button"
                                            onClick={() => void handleCancelApkDownload()}
                                            className="text-muted-foreground hover:text-destructive font-sans font-medium cursor-pointer shrink-0 transition-colors"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      </div>
                                    )}

                                    {!downloadingApk && downloadedApkReady && needsInstallPermission && (
                                      <div className="rounded-xl bg-amber-500/[0.08] border border-amber-500/30 p-3 space-y-2.5">
                                        <p className="text-[11px] text-amber-200/95 leading-relaxed">
                                          One-time setup: allow Sentinel Chart Terminal to install app
                                          updates in Android Settings, then return here.
                                        </p>
                                        <div className="flex items-center gap-2">
                                          <Button
                                            type="button"
                                            size="sm"
                                            onClick={() => void openAndroidUnknownAppSourcesSettings()}
                                            className="flex-1 h-8 rounded-lg text-[11.5px] font-semibold bg-amber-500/20 border border-amber-400/40 text-amber-200 hover:bg-amber-500/30"
                                          >
                                            Allow App Installs
                                          </Button>
                                          <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            onClick={() => void handleLaunchInstaller()}
                                            className="h-8 px-3 rounded-lg text-[11.5px] font-medium border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.08]"
                                          >
                                            Retry
                                          </Button>
                                        </div>
                                      </div>
                                    )}

                                    {!downloadingApk && downloadedApkReady && !needsInstallPermission && (
                                      <Button
                                        type="button"
                                        size="sm"
                                        data-testid="install-apk-update-btn"
                                        disabled={installingApk}
                                        onClick={() => void handleLaunchInstaller()}
                                        className="w-full h-9 rounded-lg text-xs font-semibold gap-1.5 bg-emerald-500/20 border border-emerald-500/45 text-emerald-300 hover:bg-emerald-500/30"
                                      >
                                        <Download className="size-3.5" aria-hidden="true" />
                                        <span>
                                          {installingApk
                                            ? 'Opening Installer...'
                                            : `Install Update v${downloadedApkVersion || updateCheckResult.latest.version}`}
                                        </span>
                                      </Button>
                                    )}

                                    {!downloadingApk && !downloadedApkReady && (
                                      <Button
                                        type="button"
                                        size="sm"
                                        data-testid="install-apk-update-btn"
                                        onClick={() => void handleDownloadUpdateApk()}
                                        className="w-full h-9 rounded-lg text-xs font-semibold gap-1.5 bg-emerald-500/18 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/28"
                                      >
                                        <Download className="size-3.5" aria-hidden="true" />
                                        <span>
                                          {updateCheckResult.updateAvailable
                                            ? `Update In-App · v${updateCheckResult.latest.version}`
                                            : `Download v${updateCheckResult.latest.version} In-App`}
                                        </span>
                                      </Button>
                                    )}

                                    {showBrowserFallback && !downloadingApk && (
                                      <button
                                        type="button"
                                        onClick={() => void handleOpenBrowserFallback()}
                                        className="w-full text-center text-[11px] text-muted-foreground hover:text-foreground underline underline-offset-2 cursor-pointer transition-colors"
                                      >
                                        Open in browser instead
                                      </button>
                                    )}
                                  </>
                                ) : isSafeGithubReleaseUrl(
                                    updateCheckResult.latest.apkAsset.downloadUrl
                                  ) ? (
                                  <a
                                    href={updateCheckResult.latest.apkAsset.downloadUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    data-testid="download-release-apk-link"
                                    className="inline-flex items-center justify-center gap-1.5 w-full h-9 px-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/25 text-xs font-semibold transition-colors"
                                  >
                                    <Download className="size-3.5" aria-hidden="true" />
                                    <span>Download {updateCheckResult.latest.tagName} APK</span>
                                  </a>
                                ) : null}
                              </div>
                            )}
                          </div>
                        )}

                        {updateStatus && (
                          <div className="flex items-start gap-2 text-[11.5px] text-emerald-400">
                            <Check className="size-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                            <span className="leading-snug">{updateStatus}</span>
                          </div>
                        )}

                        {updateError && (
                          <div
                            role="alert"
                            className="text-[11.5px] text-destructive leading-snug"
                          >
                            {updateError}
                          </div>
                        )}
                      </div>
                    )}
                  </GlassCard>
                </section>
              )}

              {/* Chart & Intelligence */}
              <section className="space-y-2.5">
                <SectionDivider label="Chart & Intelligence" />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Trading Sessions Card */}
                  <GlassCard innerClassName="gap-3.5">
                    <div className="flex items-start gap-3">
                      <IconWell tone="sky">
                        <Globe className="size-4" />
                      </IconWell>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-foreground leading-snug tracking-[-0.01em]">
                          Trading Sessions
                        </div>
                        <div className="text-[11px] font-mono-tabular text-muted-foreground mt-0.5 leading-snug">
                          Asia 00–09 · London 08–17 · NY 13–22 UTC
                        </div>
                      </div>
                    </div>

                    <div className="mt-auto pt-3 border-t border-white/[0.07] space-y-2">
                      <label className="flex items-center justify-between gap-3 min-h-[34px] text-[12.5px] text-foreground/95 cursor-pointer">
                        <span>Session progress pill</span>
                        <Switch
                          size="sm"
                          data-testid="toggle-session-clock"
                          checked={sessionSettings.showClock}
                          onCheckedChange={(checked) =>
                            onChangeSessionSettings({
                              ...sessionSettings,
                              showClock: checked,
                            })
                          }
                        />
                      </label>

                      <label className="flex items-center justify-between gap-3 min-h-[34px] text-[12.5px] text-foreground/95 cursor-pointer">
                        <span>Session boxes on chart</span>
                        <Switch
                          size="sm"
                          data-testid="toggle-session-boxes"
                          checked={sessionSettings.showSessionBoxes}
                          onCheckedChange={(checked) =>
                            onChangeSessionSettings({
                              ...sessionSettings,
                              showSessionBoxes: checked,
                            })
                          }
                        />
                      </label>
                    </div>
                  </GlassCard>

                  {/* AI Chart Bot Card */}
                  <GlassCard innerClassName="gap-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <IconWell tone="emerald">
                          <Bot className="size-4" />
                        </IconWell>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-foreground leading-snug tracking-[-0.01em]">
                            AI Chart Bot
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                            Optional assistant kept off by default to stay lightweight.
                          </p>
                        </div>
                      </div>
                      <Switch
                        size="sm"
                        data-testid="toggle-ai-chart-bot"
                        aria-label="Enable AI Chart Bot"
                        checked={aiBotEnabled}
                        onCheckedChange={onToggleAiBot}
                        className="shrink-0 mt-0.5"
                      />
                    </div>

                    <div className="mt-auto pt-3 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px]">
                      <span className="text-muted-foreground truncate">Server API secret</span>
                      <span
                        className={`font-mono-tabular font-medium shrink-0 ${
                          aiKeyConfigured === true
                            ? 'text-emerald-400'
                            : aiKeyConfigured === false
                              ? 'text-amber-300'
                              : 'text-muted-foreground'
                        }`}
                      >
                        {aiKeyConfigured === true
                          ? 'Configured'
                          : aiKeyConfigured === false
                            ? 'Missing key'
                            : 'Checking...'}
                      </span>
                    </div>
                  </GlassCard>
                </div>
              </section>

              {/* Backup & Auto-Save */}
              <section className="space-y-2.5">
                <SectionDivider label="Backup & Sync" />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Workspace Backup Card */}
                  <GlassCard innerClassName="gap-3.5">
                    <div className="flex items-start gap-3">
                      <IconWell tone="emerald">
                        <HardDrive className="size-4" />
                      </IconWell>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-foreground leading-snug tracking-[-0.01em]">
                          Workspace Backup
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                          Export or restore layout, watchlists, indicators &amp; drawings as JSON.
                        </p>
                      </div>
                    </div>

                    <div className="mt-auto pt-1 grid grid-cols-2 gap-2">
                      <Button
                        type="button"
                        data-testid="workspace-backup-btn"
                        onClick={() => {
                          void (async () => {
                            try {
                              const msg = await onDownloadBackup();
                              setError(null);
                              setStatus(msg || 'Workspace backup JSON downloaded.');
                            } catch (err) {
                              setStatus(null);
                              setError(
                                err instanceof Error
                                  ? err.message
                                  : 'Failed to save workspace backup JSON.'
                              );
                            }
                          })();
                        }}
                        className="h-9 rounded-xl bg-emerald-500/14 border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/22 hover:text-emerald-200 text-xs font-semibold gap-1.5 whitespace-nowrap"
                      >
                        <Download className="size-3.5" aria-hidden="true" />
                        <span>Backup</span>
                      </Button>

                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => fileInputRef.current?.click()}
                        className="h-9 rounded-xl border-white/[0.14] bg-white/[0.04] hover:bg-white/[0.08] text-xs font-semibold gap-1.5 whitespace-nowrap"
                      >
                        <Upload className="size-3.5" aria-hidden="true" />
                        <span>Restore JSON</span>
                      </Button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="application/json,.json"
                        onChange={(e) => void handleFileChange(e)}
                        className="hidden"
                      />
                    </div>
                  </GlassCard>

                  {/* 15-Minute Auto-Save Card */}
                  <GlassCard innerClassName="gap-3.5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <IconWell tone="indigo">
                          <Clock className="size-4" />
                        </IconWell>
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-foreground leading-snug tracking-[-0.01em]">
                            15-min Auto-Save
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                            Background snapshots of your layout, indicators &amp; watchlists.
                          </p>
                        </div>
                      </div>
                      <Switch
                        size="sm"
                        aria-label="Enable 15-minute background auto-save"
                        checked={autoSaveEnabled}
                        onCheckedChange={() => onToggleAutoSave()}
                        className="shrink-0 mt-0.5"
                      />
                    </div>

                    <div className="mt-auto pt-3 border-t border-white/[0.07] flex items-center justify-between gap-2 text-[11px] font-mono-tabular">
                      <span className="text-muted-foreground truncate">
                        Last: <strong className="text-foreground font-medium">{lastAutoSaveLabel}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onTriggerAutoSaveNow();
                          setError(null);
                          setStatus('Workspace auto-saved just now.');
                        }}
                        className="text-emerald-400 hover:text-emerald-300 font-medium cursor-pointer shrink-0 whitespace-nowrap transition-colors"
                      >
                        Save now
                      </button>
                    </div>
                  </GlassCard>
                </div>
              </section>

              {/* Network & Diagnostics */}
              <section className="space-y-2.5">
                <SectionDivider label="Network" />
                <GlassCard interactive innerClassName="p-0">
                  <button
                    type="button"
                    onClick={() => setShowDiagnostics(true)}
                    className="group w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] active:bg-white/[0.05] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <IconWell tone="amber">
                        <Activity className="size-4" />
                      </IconWell>
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold text-foreground leading-snug tracking-[-0.01em]">
                          Bybit &amp; API Diagnostics
                        </div>
                        <div className="text-[11px] text-muted-foreground mt-0.5 truncate">
                          Probe REST latency and live WebSocket connectivity
                        </div>
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-chart-1 shrink-0 whitespace-nowrap">
                      <span>Test Latency</span>
                      <ChevronRight
                        aria-hidden="true"
                        className="size-3.5 text-muted-foreground group-hover:text-chart-1 group-hover:translate-x-0.5 transition-all"
                      />
                    </span>
                  </button>
                </GlassCard>
              </section>

              {status && (
                <div className="flex items-start gap-2 text-xs text-emerald-400 bg-emerald-500/[0.08] border border-emerald-500/30 rounded-xl px-3.5 py-2.5">
                  <Check className="size-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                  <span className="leading-snug">{status}</span>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="text-xs text-destructive bg-destructive/[0.08] border border-destructive/30 rounded-xl px-3.5 py-2.5 leading-snug"
                >
                  {error}
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConnectivityDiagnosticsModal
        open={showDiagnostics}
        onClose={() => setShowDiagnostics(false)}
      />
    </>
  );
}
