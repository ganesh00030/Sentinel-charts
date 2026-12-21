import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Bot,
  Check,
  Clock,
  Download,
  Globe,
  HardDrive,
  RefreshCw,
  ShieldAlert,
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
  loadAppUpdaterSettings,
  resolveInstalledAppVersion,
  saveAppUpdaterSettings,
  type AppUpdateCheckResult,
  type InstalledAppVersion,
} from '../lib/appUpdater';
import {
  canAndroidInstallPackages,
  downloadAndInstallAndroidApk,
  isNativeAndroid,
  openAndroidInstallUnknownAppsSettings,
  type ApkDownloadProgressEvent,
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
import { Separator } from '@/components/ui/separator';

interface WorkspaceSettingsModalProps {
  open: boolean;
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

export function WorkspaceSettingsModal({
  open,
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
  const [canInstallApk, setCanInstallApk] = useState<boolean>(true);
  const [downloadingApk, setDownloadingApk] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState<ApkDownloadProgressEvent | null>(null);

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

    void resolveInstalledAppVersion().then((ver) => {
      if (!cancelled) setInstalledVersion(ver);
    });

    if (nativeAndroid) {
      void canAndroidInstallPackages().then((allowed) => {
        if (!cancelled) setCanInstallApk(allowed);
      });
    }

    if (focusSection === 'updates') {
      window.setTimeout(() => {
        updaterSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 60);
    }

    return () => {
      cancelled = true;
    };
  }, [open, focusSection, nativeAndroid]);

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

  const handleInstallAndroidUpdate = async () => {
    const asset = updateCheckResult?.latest.apkAsset;
    if (!asset) {
      setUpdateError('Latest GitHub Release does not contain an .apk asset.');
      return;
    }

    setUpdateError(null);
    setUpdateStatus(null);

    if (nativeAndroid) {
      const allowed = await canAndroidInstallPackages();
      setCanInstallApk(allowed);
      if (!allowed) {
        await openAndroidInstallUnknownAppsSettings();
        setUpdateStatus(
          'Allow "Install unknown apps" for Sentinel Chart Terminal in Android settings, then tap Install APK again.'
        );
        return;
      }
    }

    setDownloadingApk(true);
    setDownloadProgress({
      progressPct: 0,
      downloadedBytes: 0,
      totalBytes: asset.size || 0,
      stage: 'connecting',
    });

    try {
      const res = await downloadAndInstallAndroidApk({
        url: asset.downloadUrl,
        filename: asset.name,
        onProgress: (ev) => {
          setDownloadProgress(ev);
        },
      });
      if (res.permissionRequired) {
        setCanInstallApk(false);
        setUpdateStatus(
          'APK downloaded. Enable "Install unknown apps" permission and tap Install APK again.'
        );
      } else if (res.installed) {
        setUpdateStatus('Android installer opened — confirm installation to finish updating.');
      }
    } catch (err) {
      setUpdateError(err instanceof Error ? err.message : 'Failed to download APK update.');
    } finally {
      setDownloadingApk(false);
    }
  };

  const handleOpenUnknownSources = async () => {
    await openAndroidInstallUnknownAppsSettings();
    window.setTimeout(() => {
      void canAndroidInstallPackages().then(setCanInstallApk);
    }, 800);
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

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
        <DialogContent
          showCloseButton={false}
          aria-label="Workspace Settings and Backup"
          className="sm:max-w-md bg-popover border border-border rounded-xl p-0 gap-0 overflow-hidden shadow-2xl max-h-[90dvh] flex flex-col"
        >
          <DialogHeader className="px-4 py-3 border-b border-border flex-row items-center justify-between space-y-0">
            <DialogTitle className="text-sm font-semibold tracking-wide text-foreground">
              App Settings &amp; Backup
            </DialogTitle>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close app settings"
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </Button>
          </DialogHeader>

          <div className="p-4 space-y-3.5 overflow-y-auto overscroll-contain touch-pan-y">
            {/* App Auto-Updater & GitHub Release APK */}
            <section
              ref={updaterSectionRef}
              data-testid="app-updater-section"
              className="bg-background/70 border border-border rounded-lg p-3.5 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-foreground">
                      App Auto-Updater (APK Releases)
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Automatically check for and install newer app updates.
                    </p>
                  </div>
                </div>
                <span className="shrink-0 rounded border border-border bg-muted/40 px-1.5 py-0.5 text-[10px] font-mono-tabular font-semibold text-foreground">
                  v{installedVersion.versionName} · #{installedVersion.versionCode}
                </span>
              </div>

              <label className="flex items-center justify-between gap-2 text-xs text-foreground cursor-pointer pt-2 border-t border-border">
                <span>Auto-check for updates on launch</span>
                <Switch
                  size="sm"
                  data-testid="toggle-auto-updater"
                  checked={updaterSettings.autoCheckEnabled}
                  onCheckedChange={handleToggleAutoCheck}
                />
              </label>

              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[10px] text-muted-foreground font-mono-tabular">
                    {updaterSettings.lastCheckedAtMs > 0
                      ? `Last checked: ${new Date(updaterSettings.lastCheckedAtMs).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`
                      : 'Not checked yet'}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  data-testid="check-updates-btn"
                  disabled={checkingUpdates || downloadingApk}
                  onClick={() => void handleCheckForUpdates()}
                  className="h-8 px-3 text-xs font-semibold gap-1.5 shrink-0 border-border hover:border-chart-2"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{checkingUpdates ? 'Checking...' : 'Check Updates'}</span>
                </Button>
              </div>

              {updateCheckResult && (
                <div
                  data-testid="updater-release-card"
                  className={`rounded-md border p-2.5 space-y-2 ${
                    updateCheckResult.updateAvailable
                      ? 'bg-emerald-500/10 border-emerald-500/40'
                      : 'bg-muted/25 border-border'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground truncate">
                      {updateCheckResult.updateAvailable
                        ? `Update Available: v${updateCheckResult.latest.version}`
                        : `Latest Release: v${updateCheckResult.latest.version}`}
                    </div>
                    <div className="text-[10px] text-muted-foreground font-mono-tabular">
                      {updateCheckResult.latest.apkAsset
                        ? `${updateCheckResult.latest.apkAsset.name} (${formatApkSize(updateCheckResult.latest.apkAsset.size)})`
                        : 'No APK file attached to this release'}
                    </div>
                  </div>

                  {updateCheckResult.latest.notes && (
                    <p className="text-[11px] text-muted-foreground whitespace-pre-line line-clamp-4">
                      {updateCheckResult.latest.notes}
                    </p>
                  )}

                  {downloadingApk && downloadProgress && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] font-mono-tabular text-foreground">
                        <span>
                          {downloadProgress.stage === 'connecting'
                            ? 'Connecting to GitHub...'
                            : downloadProgress.stage === 'ready'
                              ? 'Launching Android installer...'
                              : 'Downloading APK...'}
                        </span>
                        <span>
                          {downloadProgress.progressPct >= 0
                            ? `${downloadProgress.progressPct}%`
                            : formatApkSize(downloadProgress.downloadedBytes)}
                        </span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-background overflow-hidden">
                        <div
                          className="h-full bg-emerald-500 transition-all duration-150"
                          style={{
                            width: `${
                              downloadProgress.progressPct >= 0
                                ? Math.min(100, Math.max(4, downloadProgress.progressPct))
                                : 50
                            }%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {updateCheckResult.latest.apkAsset && (
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {nativeAndroid ? (
                        <>
                          {!canInstallApk && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void handleOpenUnknownSources()}
                              className="h-8 text-xs gap-1.5 border-amber-500/45 text-amber-300 hover:bg-amber-500/15"
                            >
                              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Allow Unknown Apps</span>
                            </Button>
                          )}
                          <Button
                            type="button"
                            size="sm"
                            data-testid="install-apk-update-btn"
                            disabled={downloadingApk}
                            onClick={() => void handleInstallAndroidUpdate()}
                            className="h-8 text-xs font-semibold gap-1.5 bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/30"
                          >
                            <Download className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>
                              {downloadingApk
                                ? 'Downloading APK...'
                                : updateCheckResult.updateAvailable
                                  ? `Download & Install v${updateCheckResult.latest.version}`
                                  : `Reinstall v${updateCheckResult.latest.version} APK`}
                            </span>
                          </Button>
                        </>
                      ) : (
                        <a
                          href={updateCheckResult.latest.apkAsset.downloadUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="download-release-apk-link"
                          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-emerald-500/15 border border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 text-xs font-semibold"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            Download {updateCheckResult.latest.tagName} APK
                          </span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              )}

              {updateStatus && (
                <div className="flex items-center gap-1.5 text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/35 rounded-md px-2.5 py-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{updateStatus}</span>
                </div>
              )}

              {updateError && (
                <div
                  role="alert"
                  className="text-[11px] text-destructive bg-destructive/10 border border-destructive/35 rounded-md px-2.5 py-1.5"
                >
                  {updateError}
                </div>
              )}
            </section>

            {/* Trading Sessions Overlay & Progress Pill */}
            <section className="bg-background/70 border border-border rounded-lg p-3.5 space-y-3">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-xs font-semibold text-foreground">Trading Sessions (UTC)</h3>
                  <p className="text-[11px] text-muted-foreground">
                    Asia (00:00–09:00), London (08:00–17:00), and New York (13:00–22:00).
                  </p>
                </div>
              </div>

              <div className="space-y-2.5 pt-2 border-t border-border">
                <label className="flex items-center justify-between gap-2 text-xs text-foreground cursor-pointer">
                  <span>Show Session Progress Pill on Chart</span>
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

                <label className="flex items-center justify-between gap-2 text-xs text-foreground cursor-pointer">
                  <span>Session Boxes on Chart</span>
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
            </section>

            {/* AI Chart Bot (Server-Side API Key) */}
            <section className="bg-background/70 border border-border rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Bot className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-foreground">AI Chart Bot</h3>
                    <p className="text-[11px] text-muted-foreground">
                      Disabled by default to keep the terminal lightweight.
                    </p>
                  </div>
                </div>
                <Switch
                  size="sm"
                  data-testid="toggle-ai-chart-bot"
                  aria-label="Enable AI Chart Bot"
                  checked={aiBotEnabled}
                  onCheckedChange={onToggleAiBot}
                />
              </div>

              <div className="pt-2 border-t border-border flex items-center justify-between gap-2 text-[11px]">
                <span className="text-muted-foreground">
                  Gemini API key stays securely in server environment secrets.
                </span>
                <span
                  className={`font-mono-tabular font-semibold shrink-0 ${
                    aiKeyConfigured === true
                      ? 'text-emerald-400'
                      : aiKeyConfigured === false
                        ? 'text-amber-300'
                        : 'text-muted-foreground'
                  }`}
                >
                  {aiKeyConfigured === true
                    ? 'Configured on Server'
                    : aiKeyConfigured === false
                      ? 'Add GEMINI_API_KEY in Render Env'
                      : 'Checking...'}
                </span>
              </div>
            </section>

            {/* JSON Backup & Restore */}
            <section className="bg-background/70 border border-border rounded-lg p-3.5 space-y-3">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-xs font-semibold text-foreground">Workspace Backup (JSON)</h3>
                  <p className="text-[11px] text-muted-foreground">
                    Export or restore layout, indicator presets, watchlists, sessions &amp; drawings.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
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
                          err instanceof Error ? err.message : 'Failed to save workspace backup JSON.'
                        );
                      }
                    })();
                  }}
                  className="bg-emerald-500/15 border border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 text-xs font-semibold gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Backup</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-xs font-semibold gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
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
            </section>

            {/* 15-Minute Background Auto-Save */}
            <section className="bg-background/70 border border-border rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-chart-1 shrink-0" aria-hidden="true" />
                  <div>
                    <h3 className="text-xs font-semibold text-foreground">15-Minute Auto-Save</h3>
                    <p className="text-[11px] text-muted-foreground">
                      Automatically saves layout, indicators &amp; watchlists every 15 minutes.
                    </p>
                  </div>
                </div>
                <Switch
                  size="sm"
                  aria-label="Enable 15-minute background auto-save"
                  checked={autoSaveEnabled}
                  onCheckedChange={() => onToggleAutoSave()}
                />
              </div>

              <Separator />

              <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                <span className="text-muted-foreground">
                  Last Auto-Save:{' '}
                  <strong className="text-foreground">
                    {lastAutoSaveAt
                      ? new Date(lastAutoSaveAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })
                      : 'Pending'}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onTriggerAutoSaveNow();
                    setError(null);
                    setStatus('Workspace auto-saved just now.');
                  }}
                  className="text-emerald-400 hover:underline font-medium cursor-pointer"
                >
                  Save Now
                </button>
              </div>
            </section>

            {/* Connectivity Diagnostics Panel Link */}
            <section className="bg-background/70 border border-border rounded-lg p-3.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Activity className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 className="text-xs font-semibold text-foreground">Bybit &amp; API Diagnostics</h3>
                  <p className="text-[11px] text-muted-foreground truncate">
                    Test REST latency and WebSocket connection.
                  </p>
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setShowDiagnostics(true)}
                className="text-chart-1 border-border hover:border-chart-2 text-xs font-semibold shrink-0"
              >
                Test Latency
              </Button>
            </section>

            {status && (
              <div className="flex items-center gap-1.5 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/40 rounded-md px-3 py-2">
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{status}</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="text-xs text-destructive bg-destructive/10 border border-destructive/40 rounded-md px-3 py-2"
              >
                {error}
              </div>
            )}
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
