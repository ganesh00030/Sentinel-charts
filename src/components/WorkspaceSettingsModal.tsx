import { useEffect, useRef, useState } from 'react';
import { Activity, AtSign, Check, Clock, Download, Globe, HardDrive, Upload, X } from 'lucide-react';
import type {
  TradingSessionSettings,
  WorkspaceBackupPayload,
} from '../../shared/types';
import { ConnectivityDiagnosticsModal } from './ConnectivityDiagnosticsModal';

interface WorkspaceSettingsModalProps {
  open: boolean;
  lastAutoSaveAt: string | null;
  autoSaveEnabled: boolean;
  sessionSettings: TradingSessionSettings;
  userEmail?: string | null;
  hasBackendSession?: boolean;
  firebaseSignedIn?: boolean;
  firebaseUsername?: string | null;
  onSaveFirebaseUsername?: (username: string | null) => Promise<string | null>;
  onOpenAuth?: () => void;
  onToggleAutoSave: () => void;
  onTriggerAutoSaveNow: () => void;
  onChangeSessionSettings: (next: TradingSessionSettings) => void;
  onDownloadBackup: () => void;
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

  useEffect(() => {
    if (!open) return;
    setUsernameInput(firebaseUsername ?? '');
    setStatus(null);
    setError(null);
  }, [open, firebaseUsername]);

  if (!open) return null;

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
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Workspace Settings and Backup"
        onClick={onClose}
        className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md bg-[#0d1118] border border-[#1e293b] rounded-xl overflow-hidden shadow-2xl max-h-[90vh] flex flex-col"
        >
          <div className="px-4 py-3 border-b border-[#1a2232] flex items-center justify-between">
            <h2 className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#f1f5f9]">
              Workspace Settings & Backup
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close workspace settings"
              className="p-1 text-[#8b96a8] hover:text-[#f1f5f9] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="p-4 space-y-4 overflow-y-auto">
            {/* Firebase Snapshot Username */}
            <section className="bg-[#07090e] border border-[#1a2232] rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AtSign className="w-4 h-4 text-[#00e0ff]" aria-hidden="true" />
                  <div>
                    <h3 className="text-xs font-semibold text-[#f1f5f9]">
                      Firebase Snapshot Username
                    </h3>
                    <p className="text-[11px] text-[#8b96a8]">
                      Shown on exported chart snapshots instead of Gmail full name.
                    </p>
                  </div>
                </div>
                {firebaseUsername && (
                  <span className="text-[11px] font-mono-tabular text-[#00e0ff] shrink-0">
                    @{firebaseUsername}
                  </span>
                )}
              </div>

              {firebaseSignedIn ? (
                <div className="space-y-2 pt-1 border-t border-[#141c2a]">
                  {userEmail && (
                    <div className="text-[10.5px] text-[#64779a] truncate">{userEmail}</div>
                  )}
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={usernameInput}
                      onChange={(e) => setUsernameInput(e.target.value)}
                      placeholder="e.g. Gani_Trades"
                      maxLength={32}
                      disabled={savingUsername}
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md bg-[#04060d] border border-[#1e2d4a] focus:border-[#00e0ff] outline-none text-xs text-[#f1f5f9] placeholder:text-[#64779a]"
                    />
                    <button
                      type="button"
                      disabled={savingUsername || !onSaveFirebaseUsername}
                      onClick={() => void handleSaveUsername()}
                      className="px-3 py-1.5 rounded-md sentinel-grad-btn text-xs font-semibold disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      {savingUsername ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="pt-1 border-t border-[#141c2a] flex items-center justify-between gap-2">
                  <span className="text-[11px] text-[#8b96a8]">
                    Sign in with Firebase to save your snapshot username.
                  </span>
                  {onOpenAuth && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAuth();
                      }}
                      className="px-2.5 py-1 rounded bg-[#141c2b] border border-[#243248] text-[#00e0ff] text-xs font-semibold hover:border-[#00e0ff] cursor-pointer shrink-0"
                    >
                      Sign In
                    </button>
                  )}
                </div>
              )}
            </section>

            {/* Trading Sessions Overlay & Progress Pill */}
            <section className="bg-[#07090e] border border-[#1a2232] rounded-lg p-3.5 space-y-3">
              <div className="flex items-center gap-2">
                <Globe className="w-4 h-4 text-[#ec4899]" aria-hidden="true" />
                <div>
                  <h3 className="text-xs font-semibold text-[#f1f5f9]">Trading Sessions (UTC)</h3>
                  <p className="text-[11px] text-[#8b96a8]">
                    Asia (00:00–09:00), London (08:00–17:00), and New York (13:00–22:00).
                  </p>
                </div>
              </div>

              <div className="space-y-2 pt-1 border-t border-[#141c2a]">
                <label className="flex items-center justify-between gap-2 text-xs text-[#e2e8f0] cursor-pointer">
                  <span>Show Session Progress Pill on Chart</span>
                  <input
                    type="checkbox"
                    data-testid="toggle-session-clock"
                    checked={sessionSettings.showClock}
                    onChange={(e) =>
                      onChangeSessionSettings({
                        ...sessionSettings,
                        showClock: e.target.checked,
                      })
                    }
                    className="accent-[#10b981] w-4 h-4 cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 text-xs text-[#e2e8f0] cursor-pointer">
                  <span>Session Boxes on Chart</span>
                  <input
                    type="checkbox"
                    data-testid="toggle-session-boxes"
                    checked={sessionSettings.showSessionBoxes}
                    onChange={(e) =>
                      onChangeSessionSettings({
                        ...sessionSettings,
                        showSessionBoxes: e.target.checked,
                      })
                    }
                    className="accent-[#10b981] w-4 h-4 cursor-pointer"
                  />
                </label>
              </div>
            </section>

            {/* JSON Backup & Restore */}
            <section className="bg-[#07090e] border border-[#1a2232] rounded-lg p-3.5 space-y-3">
              <div className="flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-[#10b981]" aria-hidden="true" />
                <div>
                  <h3 className="text-xs font-semibold text-[#f1f5f9]">Workspace Backup (JSON)</h3>
                  <p className="text-[11px] text-[#8b96a8]">
                    Export or restore layout, indicator presets, watchlists, sessions & drawings.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="workspace-backup-btn"
                  onClick={() => {
                    onDownloadBackup();
                    setError(null);
                    setStatus('Workspace backup JSON downloaded.');
                  }}
                  className="py-2 px-3 rounded-md bg-[#10b981] text-[#07090e] text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-[#0ea572] cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Backup</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="py-2 px-3 rounded-md bg-[#141c2b] border border-[#243248] text-[#e2e8f0] text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:border-[#10b981] cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Restore JSON</span>
                </button>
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
            <section className="bg-[#07090e] border border-[#1a2232] rounded-lg p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#38bdf8]" aria-hidden="true" />
                  <div>
                    <h3 className="text-xs font-semibold text-[#f1f5f9]">15-Minute Auto-Save</h3>
                    <p className="text-[11px] text-[#8b96a8]">
                      Automatically saves layout, indicators & watchlists every 15 minutes.
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  aria-label="Enable 15-minute background auto-save"
                  checked={autoSaveEnabled}
                  onChange={onToggleAutoSave}
                  className="accent-[#10b981] w-4 h-4 cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono-tabular pt-1 border-t border-[#141c2a]">
                <span className="text-[#8b96a8]">
                  Last Auto-Save:{' '}
                  <strong className="text-[#cbd5e1]">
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
                  className="text-[#10b981] hover:underline cursor-pointer"
                >
                  Save Now
                </button>
              </div>
            </section>

            {/* Connectivity Diagnostics Panel Link */}
            <section className="bg-[#07090e] border border-[#1a2232] rounded-lg p-3.5 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-[#38bdf8]" aria-hidden="true" />
                <div>
                  <h3 className="text-xs font-semibold text-[#f1f5f9]">Bybit & API Diagnostics</h3>
                  <p className="text-[11px] text-[#8b96a8]">Test REST latency and WebSocket connection.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowDiagnostics(true)}
                className="py-1.5 px-3 rounded bg-[#141c2b] border border-[#243248] text-[#38bdf8] text-xs font-semibold hover:border-[#38bdf8] cursor-pointer"
              >
                Test Latency
              </button>
            </section>

            {status && (
              <div className="flex items-center gap-1.5 text-xs text-[#10b981] bg-[#10b981]/10 border border-[#10b981]/40 rounded-md px-3 py-2">
                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{status}</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="text-xs text-[#f43f5e] bg-[#f43f5e]/10 border border-[#f43f5e]/40 rounded-md px-3 py-2"
              >
                {error}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConnectivityDiagnosticsModal
        open={showDiagnostics}
        onClose={() => setShowDiagnostics(false)}
      />
    </>
  );
}
