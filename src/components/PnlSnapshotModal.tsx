import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AtSign,
  Check,
  Clock,
  Copy,
  Download,
  Share2,
  X,
} from 'lucide-react';
import type { BybitPerpInstrument, ChartSettings } from '../../shared/types';
import {
  classifyPnlOutcome,
  composePnlSnapshotCanvas,
  formatSignedPnlUsd,
  formatSignedRoi,
  formatTradeDuration,
  resolveOutcomeStatusLabel,
  resolveTradeDurationMs,
  type PnlSnapshotPayload,
} from '../chart/pnlSnapshotComposer';
import { SentinelBotLogo } from './SentinelLogoIcon';
import {
  copySnapshotImageToClipboard,
  isNativeAndroid,
  saveSnapshotImageToDevice,
  shareSnapshotImageToApps,
} from '../lib/nativeBridge';

interface PnlSnapshotModalProps {
  open: boolean;
  payload: PnlSnapshotPayload | null;
  instrument?: BybitPerpInstrument | null;
  precisionSetting?: ChartSettings['symbol']['precision'];
  timezone?: string;
  firebaseSignedIn?: boolean;
  snapshotUsername?: string | null;
  onSaveUsername?: (username: string | null) => Promise<string | null>;
  onOpenAuth?: () => void;
  onClose: () => void;
}

export function PnlSnapshotModal({
  open,
  payload,
  instrument = null,
  precisionSetting = 'default',
  timezone = 'UTC',
  firebaseSignedIn = false,
  snapshotUsername = null,
  onSaveUsername,
  onOpenAuth,
  onClose,
}: PnlSnapshotModalProps) {
  const [showRoi, setShowRoi] = useState(true);
  const [showDuration, setShowDuration] = useState(true);
  const [showAccount, setShowAccount] = useState(true);
  const [showUsername, setShowUsername] = useState(true);
  const [customDurationText, setCustomDurationText] = useState('');
  const [brandIcon, setBrandIcon] = useState<HTMLImageElement | null>(null);
  const [capturedNowMs, setCapturedNowMs] = useState<number>(() => Date.now());

  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);

  const [editingUsername, setEditingUsername] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState(snapshotUsername ?? '');
  const [savingUsername, setSavingUsername] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const loadIcon = (src: string, fallbackSrc?: string) => {
      const img = new Image();
      img.onload = () => {
        if (!cancelled) setBrandIcon(img);
      };
      img.onerror = () => {
        if (!cancelled && fallbackSrc) {
          loadIcon(fallbackSrc);
        }
      };
      img.src = src;
    };
    loadIcon('/icons/icon-512x512.png', '/icons/icon-192x192.png');
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setCapturedNowMs(Date.now());
    setCustomDurationText('');
    setStatus(null);
    setError(null);
    setCopying(false);
    setSaving(false);
    setSharing(false);
    setEditingUsername(false);
  }, [open, payload]);

  useEffect(() => {
    setUsernameDraft(snapshotUsername ?? '');
  }, [snapshotUsername]);

  const effectiveOutcome = useMemo(() => {
    if (!payload) return 'closed_profit' as const;
    return classifyPnlOutcome(payload);
  }, [payload]);

  const autoDurationText = useMemo(() => {
    if (!payload) return null;
    return formatTradeDuration(resolveTradeDurationMs(payload, capturedNowMs));
  }, [payload, capturedNowMs]);

  useEffect(() => {
    if (!open || !payload) {
      setDataUrl(null);
      return;
    }
    const canvas = composePnlSnapshotCanvas(payload, {
      username: snapshotUsername,
      showUsername,
      showAccount,
      showRoi,
      showDuration,
      customDurationText,
      timezone,
      instrument,
      precisionSetting,
      nowMs: capturedNowMs,
      brandIcon,
    });
    if (!canvas) {
      setDataUrl(null);
      return;
    }
    try {
      setDataUrl(canvas.toDataURL('image/png'));
    } catch {
      setDataUrl(null);
    }
  }, [
    open,
    payload,
    snapshotUsername,
    showUsername,
    showAccount,
    showRoi,
    showDuration,
    customDurationText,
    timezone,
    instrument,
    precisionSetting,
    capturedNowMs,
    brandIcon,
  ]);

  if (!open || !payload) return null;

  const nativeAndroid = isNativeAndroid();
  const stamp = new Date(capturedNowMs).toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const sideSlug = payload.side === 'long' ? 'LONG' : 'SHORT';
  const filename = `sentinel-pnl-${payload.symbol}-${sideSlug}-${stamp}.png`;
  const outcomeTitle = resolveOutcomeStatusLabel(effectiveOutcome, payload.closeReason);

  const handleCopyImage = async () => {
    if (!dataUrl || copying) return;
    setCopying(true);
    setStatus(null);
    setError(null);
    try {
      const res = await copySnapshotImageToClipboard(dataUrl, filename);
      setStatus(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to copy PnL image to clipboard.');
    } finally {
      setCopying(false);
    }
  };

  const handleSaveImage = async () => {
    if (!dataUrl || saving) return;
    setSaving(true);
    setStatus(null);
    setError(null);
    try {
      const res = await saveSnapshotImageToDevice(dataUrl, filename);
      setStatus(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save PnL snapshot.');
    } finally {
      setSaving(false);
    }
  };

  const handleShareImage = async () => {
    if (!dataUrl || sharing) return;
    setSharing(true);
    setStatus(null);
    setError(null);
    try {
      const isBe = effectiveOutcome === 'closed_be' || effectiveOutcome === 'open_be';
      const pnlSigned = formatSignedPnlUsd(payload.pnlUsd, isBe);
      const roiSigned = formatSignedRoi(payload.roiPct, isBe);
      const res = await shareSnapshotImageToApps({
        dataUrl,
        filename,
        title: `Sentinel PnL · ${payload.symbol} ${sideSlug} ${payload.leverage}x (${pnlSigned})`,
        text: `${payload.symbol} ${sideSlug} ${payload.leverage}x · PnL ${pnlSigned}${showRoi ? ` · ROI ${roiSigned}` : ''} · Shared from Sentinel Charts`,
      });
      if (res.message) {
        setStatus(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to share PnL snapshot.');
    } finally {
      setSharing(false);
    }
  };

  const handleSaveInlineUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveUsername || savingUsername) return;
    setError(null);
    setStatus(null);
    setSavingUsername(true);
    try {
      const saved = await onSaveUsername(usernameDraft);
      setEditingUsername(false);
      setStatus(
        saved
          ? `PnL card updated with username "${saved}".`
          : 'PnL card updated without username.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update username.');
    } finally {
      setSavingUsername(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Share PnL Snapshot"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-2.5 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-[#090f1e] border border-[#1e2d4a] rounded-xl overflow-hidden shadow-2xl flex flex-col max-h-[94dvh]"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#18243c] flex items-center justify-between bg-[#0c1326] gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <SentinelBotLogo className="w-7 h-7 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-sentinel-brand text-xs sm:text-sm font-bold tracking-wider uppercase text-[#e6eefc] truncate">
                PnL Snapshot · <span className="text-[#00e0ff]">{payload.symbol}</span>{' '}
                <span className={payload.side === 'long' ? 'text-[#00ff9d]' : 'text-[#ff4d6d]'}>
                  {sideSlug} {payload.leverage}x
                </span>
              </h2>
              <p className="text-[11px] text-[#93a7c8] truncate">
                {outcomeTitle} · {payload.accountLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PnL snapshot modal"
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#93a7c8] hover:text-[#00e0ff] hover:bg-[#131d36] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-3.5 sm:p-4 overflow-y-auto space-y-3">
          {/* Live Rendered 1:1 Square Obsidian PNG Preview */}
          <div className="rounded-lg border border-[#18243c] bg-[#04060d] overflow-hidden flex items-center justify-center p-2">
            {dataUrl ? (
              <img
                src={dataUrl}
                alt={`${payload.symbol} ${sideSlug} Sentinel PnL snapshot`}
                className="w-full max-w-[380px] sm:max-w-[420px] aspect-square object-contain rounded"
              />
            ) : (
              <div className="w-full max-w-[380px] aspect-square flex items-center justify-center">
                <span className="text-xs text-[#93a7c8]">Rendering Sentinel PnL card...</span>
              </div>
            )}
          </div>

          {/* Display Details Toggles + Optional Duration Input when exchange lacks open timestamp */}
          <div className="rounded-lg border border-[#18243c] bg-[#070b16] p-2.5 space-y-2.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              <label className="inline-flex items-center gap-1.5 text-[#cbd5e1] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showRoi}
                  onChange={(e) => setShowRoi(e.target.checked)}
                  className="accent-[#00e0ff] rounded cursor-pointer"
                />
                <span>ROI %</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[#cbd5e1] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showDuration}
                  onChange={(e) => setShowDuration(e.target.checked)}
                  className="accent-[#00e0ff] rounded cursor-pointer"
                />
                <span>Duration</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[#cbd5e1] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showAccount}
                  onChange={(e) => setShowAccount(e.target.checked)}
                  className="accent-[#00e0ff] rounded cursor-pointer"
                />
                <span>Account</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[#cbd5e1] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showUsername}
                  onChange={(e) => setShowUsername(e.target.checked)}
                  className="accent-[#00e0ff] rounded cursor-pointer"
                />
                <span>Username</span>
              </label>
            </div>

            {showDuration && (
              <div className="flex items-center gap-2 pt-1.5 border-t border-[#141e33]">
                <Clock className="w-3.5 h-3.5 text-[#00e0ff] shrink-0" aria-hidden="true" />
                <span className="text-[11px] text-[#93a7c8] shrink-0">Duration:</span>
                <input
                  type="text"
                  value={customDurationText}
                  onChange={(e) => setCustomDurationText(e.target.value)}
                  placeholder={autoDurationText ? `Auto (${autoDurationText})` : 'e.g. 2h 15m'}
                  maxLength={24}
                  aria-label="Trade duration override"
                  className="flex-1 min-w-0 px-2 py-1 rounded bg-[#04060d] border border-[#1e2d4a] focus:border-[#00e0ff] outline-none text-xs font-mono-tabular text-[#e6eefc] placeholder:text-[#64779a]"
                />
              </div>
            )}
          </div>

          {/* Firebase Snapshot Username Bar */}
          <div className="rounded-lg border border-[#18243c] bg-[#070b16] px-3 py-2">
            {editingUsername && firebaseSignedIn && onSaveUsername ? (
              <form onSubmit={(e) => void handleSaveInlineUsername(e)} className="flex items-center gap-2">
                <AtSign className="w-3.5 h-3.5 text-[#00e0ff] shrink-0" aria-hidden="true" />
                <input
                  type="text"
                  value={usernameDraft}
                  onChange={(e) => setUsernameDraft(e.target.value)}
                  placeholder="Enter Firebase username (e.g. Gani_Trades)"
                  maxLength={32}
                  disabled={savingUsername}
                  autoFocus
                  className="flex-1 min-w-0 px-2.5 py-1 rounded bg-[#04060d] border border-[#1e2d4a] focus:border-[#00e0ff] outline-none text-xs text-[#e6eefc] placeholder:text-[#64779a]"
                />
                <button
                  type="submit"
                  disabled={savingUsername}
                  className="px-2.5 py-1 rounded sentinel-grad-btn text-xs font-semibold cursor-pointer shrink-0"
                >
                  {savingUsername ? 'Saving...' : 'Save'}
                </button>
                <button
                  type="button"
                  disabled={savingUsername}
                  onClick={() => {
                    setEditingUsername(false);
                    setUsernameDraft(snapshotUsername ?? '');
                  }}
                  className="px-2 py-1 rounded text-xs text-[#93a7c8] hover:text-[#e6eefc] cursor-pointer shrink-0"
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <AtSign className="w-3.5 h-3.5 text-[#00e0ff] shrink-0" aria-hidden="true" />
                  <span className="text-[#93a7c8] truncate">
                    Username:{' '}
                    <strong className="text-[#e6eefc]">
                      {snapshotUsername ? snapshotUsername : 'None (Gmail name hidden)'}
                    </strong>
                  </span>
                </div>
                {firebaseSignedIn && onSaveUsername ? (
                  <button
                    type="button"
                    onClick={() => setEditingUsername(true)}
                    className="text-[#00e0ff] hover:underline font-medium shrink-0 cursor-pointer"
                  >
                    {snapshotUsername ? 'Edit Username' : 'Create Username'}
                  </button>
                ) : onOpenAuth ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAuth();
                    }}
                    className="text-[#00e0ff] hover:underline font-medium shrink-0 cursor-pointer"
                  >
                    Sign in to set username
                  </button>
                ) : null}
              </div>
            )}
          </div>

          {status && (
            <div className="flex items-center gap-2 text-xs text-[#00ff9d] bg-[#00ff9d]/10 border border-[#00ff9d]/35 rounded-md px-3 py-2">
              <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{status}</span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 text-xs text-[#ff4d6d] bg-[#ff4d6d]/10 border border-[#ff4d6d]/35 rounded-md px-3 py-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Action Bar: Copy Image, Save, Share */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-0.5">
            <button
              type="button"
              disabled={!dataUrl || copying}
              onClick={() => void handleCopyImage()}
              className="min-h-[42px] py-2.5 px-3 rounded-lg sentinel-grad-btn font-semibold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-40 transition-all cursor-pointer"
            >
              <Copy className="w-4 h-4" aria-hidden="true" />
              <span>{copying ? 'Copying...' : 'Copy Image'}</span>
            </button>

            <button
              type="button"
              disabled={!dataUrl || saving}
              onClick={() => void handleSaveImage()}
              className="min-h-[42px] py-2.5 px-3 rounded-lg bg-[#0c1326] text-[#e6eefc] border border-[#1e2d4a] font-semibold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:border-[#00e0ff] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 text-[#00e0ff]" aria-hidden="true" />
              <span>{saving ? 'Saving...' : nativeAndroid ? 'Save to Gallery' : 'Save Image'}</span>
            </button>

            <button
              type="button"
              disabled={!dataUrl || sharing}
              onClick={() => void handleShareImage()}
              className="min-h-[42px] py-2.5 px-3 rounded-lg bg-[#0c1326] text-[#e6eefc] border border-[#1e2d4a] font-semibold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:border-[#00e0ff] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Share2 className="w-4 h-4 text-[#00e0ff]" aria-hidden="true" />
              <span>{sharing ? 'Opening Share...' : 'Share Image'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
