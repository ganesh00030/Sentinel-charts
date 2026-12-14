import { useEffect, useRef, useState } from 'react';
import { Activity, AtSign, Bot, Check, Clock, Download, Globe, HardDrive, Upload, X } from 'lucide-react';
import type {
  TradingSessionSettings,
  WorkspaceBackupPayload,
} from '../../shared/types';
import { fetchAiBotStatus } from '../lib/api';
import { ConnectivityDiagnosticsModal } from './ConnectivityDiagnosticsModal';
import { NotificationSoundsCard } from './NotificationSoundsCard';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Separator } from '@/components/ui/separator';

interface WorkspaceSettingsModalProps {
  open: boolean;
  lastAutoSaveAt: string | null;
  autoSaveEnabled: boolean;
  sessionSettings: TradingSessionSettings;
  userEmail?: string | null;
  hasBackendSession?: boolean;
  firebaseSignedIn?: boolean;
  firebaseUsername?: string | null;
  aiBotEnabled: boolean;
  onToggleAiBot: (enabled: boolean) => void;
  onSaveFirebaseUsername?: (username: string | null) => Promise<string | null>;
  onOpenAuth?: () => void;
  onToggleAutoSave: () => void;
  onTriggerAutoSaveNow: () => void;
  onChangeSessionSettings: (next: TradingSessionSettings) => void;
  onDownloadBackup: () => Promise<string | void> | void;
  onRestoreBackup: (payload: WorkspaceBackupPayload) => void;
  onClose: () => void;
}

export function WorkspaceSettingsModal({
  open,
  lastAutoSaveAt,
  autoSaveEnabled,
  sessionSettings,
  userEmail,
  firebaseSignedIn = false,
  firebaseUsername = null,
  aiBotEnabled,
  onToggleAiBot,
  onSaveFirebaseUsername,
  onOpenAuth,
  onToggleAutoSave,
  onTriggerAutoSaveNow,
  onChangeSessionSettings,
  onDownloadBackup,
  onRestoreBackup,
  onClose,
}: WorkspaceSettingsModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [usernameInput, setUsernameInput] = useState(firebaseUsername ?? '');
  const [savingUsername, setSavingUsername] = useState(false);
  const [aiKeyConfigured, setAiKeyConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    if (!open) return;
    setUsernameInput(firebaseUsername ?? '');
    setStatus(null);
    setError(null);
    let cancelled = false;
    void fetchAiBotStatus()
      .then((res) => {
        if (!cancelled) setAiKeyConfigured(Boolean(res?.configured));
      })
      .catch(() => {
        if (!cancelled) setAiKeyConfigured(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, firebaseUsername]);

  const handleSaveUsername = async () => {
    if (!onSaveFirebaseUsername || savingUsername) return;
    setError(null);
    setStatus(null);
    setSavingUsername(true);
    try {
      const saved = await onSaveFirebaseUsername(usernameInput);
      setUsernameInput(saved ?? '');
      setStatus(
        saved
          ? `Firebase snapshot username saved as "${saved}".`
          : 'Firebase snapshot username cleared.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Firebase username.');
    } finally {
      setSavingUsername(false);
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
              Workspace Settings &amp; Backup
            </DialogTitle>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label="Close workspace settings"
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </Button>
          </DialogHeader>

          <div className="p-4 space-y-3.5 overflow-y-auto overscroll-contain touch-pan-y">
            {/* Firebase Snapshot Username */}
            <section className="bg-background/70 border border-border rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AtSign className="w-4 h-4 text-chart-2 shrink-0" aria-hidden="true" />
                  <div>
                    <h3 className="text-xs font-semibold text-foreground">
                      Firebase Snapshot Username
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Shown on exported chart snapshots instead of Gmail full name.
                    </p>
                  </div>
                </div>
                {firebaseUsername && (
                  <span className="text-[11px] font-mono-tabular text-chart-1 shrink-0">
                    @{firebaseUsername}
                  </span>
                )}
              </div>

              {firebaseSignedIn ? (
                <div className="space-y-2 pt-2 border-t border-border">
                  {userEmail && (
                    <div className="text-[10.5px] text-muted-foreground truncate">{userEmail}</div>
                  )}
                  <div className="flex items-center gap-2">
                    <Input
                      type="text"
                      value={usernameInput}
                      onChange={(e) => setUsernameInput(e.target.value)}
                      placeholder="e.g. Gani_Trades"
                      maxLength={32}
                      disabled={savingUsername}
                      className="flex-1 min-w-0 h-8 bg-background/80 border-input text-xs text-foreground"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={savingUsername || !onSaveFirebaseUsername}
                      onClick={() => void handleSaveUsername()}
                      className="bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold shrink-0"
                    >
                      {savingUsername ? 'Saving...' : 'Save'}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                  <span className="text-[11px] text-muted-foreground">
                    Sign in with Firebase to save your snapshot username.
                  </span>
                  {onOpenAuth && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        onClose();
                        onOpenAuth();
                      }}
                      className="text-chart-1 border-border hover:border-chart-2 shrink-0"
                    >
                      Sign In
                    </Button>
                  )}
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

            {/* Notification Chime Sounds (.wav Downloads) */}
            <NotificationSoundsCard />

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
