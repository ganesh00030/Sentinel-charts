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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';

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
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Share PnL Snapshot"
        className="sm:max-w-lg bg-popover border border-border rounded-xl p-0 gap-0 overflow-hidden shadow-2xl flex flex-col max-h-[94dvh]"
      >
        {/* Header */}
        <DialogHeader className="px-4 py-3 border-b border-border flex-row items-center justify-between bg-card/50 gap-3 space-y-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <SentinelBotLogo className="w-7 h-7 shrink-0" />
            <div className="min-w-0">
              <DialogTitle className="text-xs sm:text-sm font-semibold tracking-wide text-foreground truncate">
                PnL Snapshot · <span className="text-chart-1">{payload.symbol}</span>{' '}
                <span className={payload.side === 'long' ? 'text-emerald-400' : 'text-rose-400'}>
                  {sideSlug} {payload.leverage}x
                </span>
              </DialogTitle>
              <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                {outcomeTitle} · {payload.accountLabel}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close PnL snapshot modal"
            className="text-muted-foreground hover:text-foreground shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </DialogHeader>

        {/* Scrollable Content */}
        <div className="p-3.5 sm:p-4 overflow-y-auto overscroll-contain touch-pan-y space-y-3">
          {/* Live Rendered 1:1 Square Obsidian PNG Preview */}
          <div className="rounded-lg border border-border bg-background overflow-hidden flex items-center justify-center p-2">
            {dataUrl ? (
              <img
                src={dataUrl}
                alt={`${payload.symbol} ${sideSlug} Sentinel PnL snapshot`}
                className="w-full max-w-[380px] sm:max-w-[420px] aspect-square object-contain rounded"
              />
            ) : (
              <div className="w-full max-w-[380px] aspect-square flex items-center justify-center">
                <span className="text-xs text-muted-foreground">Rendering Sentinel PnL card...</span>
              </div>
            )}
          </div>

          {/* Display Details Toggles + Optional Duration Input */}
          <div className="rounded-lg border border-border bg-background/70 p-2.5 space-y-2.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              <label className="inline-flex items-center gap-1.5 text-foreground cursor-pointer select-none">
                <Checkbox checked={showRoi} onCheckedChange={(c) => setShowRoi(Boolean(c))} />
                <span>ROI %</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-foreground cursor-pointer select-none">
                <Checkbox
                  checked={showDuration}
                  onCheckedChange={(c) => setShowDuration(Boolean(c))}
                />
                <span>Duration</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-foreground cursor-pointer select-none">
                <Checkbox
                  checked={showAccount}
                  onCheckedChange={(c) => setShowAccount(Boolean(c))}
                />
                <span>Account</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-foreground cursor-pointer select-none">
                <Checkbox
                  checked={showUsername}
                  onCheckedChange={(c) => setShowUsername(Boolean(c))}
                />
                <span>Username</span>
              </label>
            </div>

            {showDuration && (
              <div className="flex items-center gap-2 pt-2 border-t border-border">
                <Clock className="w-3.5 h-3.5 text-chart-2 shrink-0" aria-hidden="true" />
                <span className="text-[11px] text-muted-foreground shrink-0">Duration:</span>
                <Input
                  type="text"
                  value={customDurationText}
                  onChange={(e) => setCustomDurationText(e.target.value)}
                  placeholder={autoDurationText ? `Auto (${autoDurationText})` : 'e.g. 2h 15m'}
                  maxLength={24}
                  aria-label="Trade duration override"
                  className="flex-1 min-w-0 h-7 bg-background text-xs font-mono-tabular text-foreground"
                />
              </div>
            )}
          </div>

          {/* Firebase Snapshot Username Bar */}
          <div className="rounded-lg border border-border bg-background/70 px-3 py-2">
            {editingUsername && firebaseSignedIn && onSaveUsername ? (
              <form onSubmit={(e) => void handleSaveInlineUsername(e)} className="flex items-center gap-2">
                <AtSign className="w-3.5 h-3.5 text-chart-2 shrink-0" aria-hidden="true" />
                <Input
                  type="text"
                  value={usernameDraft}
                  onChange={(e) => setUsernameDraft(e.target.value)}
                  placeholder="Enter Firebase username (e.g. Gani_Trades)"
                  maxLength={32}
                  disabled={savingUsername}
                  autoFocus
                  className="flex-1 min-w-0 h-7 bg-background text-xs text-foreground"
                />
                <Button
                  type="submit"
                  size="xs"
                  disabled={savingUsername}
                  className="bg-primary text-primary-foreground hover:bg-primary/90 font-semibold shrink-0"
                >
                  {savingUsername ? 'Saving...' : 'Save'}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={savingUsername}
                  onClick={() => {
                    setEditingUsername(false);
                    setUsernameDraft(snapshotUsername ?? '');
                  }}
                  className="text-muted-foreground hover:text-foreground shrink-0"
                >
                  Cancel
                </Button>
              </form>
            ) : (
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <AtSign className="w-3.5 h-3.5 text-chart-2 shrink-0" aria-hidden="true" />
                  <span className="text-muted-foreground truncate">
                    Username:{' '}
                    <strong className="text-foreground">
                      {snapshotUsername ? snapshotUsername : 'None (Gmail name hidden)'}
                    </strong>
                  </span>
                </div>
                {firebaseSignedIn && onSaveUsername ? (
                  <button
                    type="button"
                    onClick={() => setEditingUsername(true)}
                    className="text-chart-1 hover:underline font-medium shrink-0 cursor-pointer"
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
                    className="text-chart-1 hover:underline font-medium shrink-0 cursor-pointer"
                  >
                    Sign in to set username
                  </button>
                ) : null}
              </div>
            )}
          </div>

          {status && (
            <div className="flex items-center gap-2 text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/35 rounded-md px-3 py-2">
              <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{status}</span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 text-xs text-destructive bg-destructive/10 border border-destructive/35 rounded-md px-3 py-2">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          {/* Action Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-0.5">
            <Button
              type="button"
              disabled={!dataUrl || copying}
              onClick={() => void handleCopyImage()}
              className="h-10 bg-primary text-primary-foreground hover:bg-primary/90 font-semibold text-xs gap-1.5"
            >
              <Copy className="w-4 h-4" aria-hidden="true" />
              <span>{copying ? 'Copying...' : 'Copy Image'}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={!dataUrl || saving}
              onClick={() => void handleSaveImage()}
              className="h-10 font-semibold text-xs gap-1.5"
            >
              <Download className="w-4 h-4 text-chart-2" aria-hidden="true" />
              <span>{saving ? 'Saving...' : nativeAndroid ? 'Save to Gallery' : 'Save Image'}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={!dataUrl || sharing}
              onClick={() => void handleShareImage()}
              className="h-10 font-semibold text-xs gap-1.5"
            >
              <Share2 className="w-4 h-4 text-chart-2" aria-hidden="true" />
              <span>{sharing ? 'Opening Share...' : 'Share Image'}</span>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
