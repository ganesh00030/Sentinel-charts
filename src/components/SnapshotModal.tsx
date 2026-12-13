import { useEffect, useState } from 'react';
import { AlertCircle, AtSign, Check, Copy, Download, FileText, Share2, X } from 'lucide-react';
import type { BybitInterval } from '../../shared/types';
import { INTERVAL_LABELS } from '../lib/format';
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
import { Input } from '@/components/ui/input';

interface SnapshotModalProps {
  open: boolean;
  dataUrl: string | null;
  symbol: string;
  interval: BybitInterval;
  firebaseSignedIn?: boolean;
  snapshotUsername?: string | null;
  onSaveUsername?: (username: string | null) => Promise<string | null>;
  onOpenAuth?: () => void;
  onSaveToNote: () => void;
  onClose: () => void;
}

export function SnapshotModal({
  open,
  dataUrl,
  symbol,
  interval,
  firebaseSignedIn = false,
  snapshotUsername = null,
  onSaveUsername,
  onOpenAuth,
  onSaveToNote,
  onClose,
}: SnapshotModalProps) {
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [editingUsername, setEditingUsername] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState(snapshotUsername ?? '');
  const [savingUsername, setSavingUsername] = useState(false);

  useEffect(() => {
    setStatus(null);
    setError(null);
    setSaving(false);
    setSharing(false);
    setCopying(false);
    setEditingUsername(false);
  }, [open]);

  useEffect(() => {
    setUsernameDraft(snapshotUsername ?? '');
  }, [snapshotUsername]);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `sentinel-${symbol}-${INTERVAL_LABELS[interval]}-${stamp}.png`;
  const nativeAndroid = isNativeAndroid();

  const handleSaveImage = async () => {
    if (!dataUrl || saving) return;
    setSaving(true);
    setStatus(null);
    setError(null);
    try {
      const res = await saveSnapshotImageToDevice(dataUrl, filename);
      setStatus(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save snapshot image.');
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
      const res = await shareSnapshotImageToApps({
        dataUrl,
        filename,
        title: `Sentinel Chart Terminal · ${symbol} (${INTERVAL_LABELS[interval]})`,
        text: `${symbol} ${INTERVAL_LABELS[interval]} Bybit Linear Perpetual snapshot from Sentinel Chart Terminal`,
      });
      if (res.message) {
        setStatus(res.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to share snapshot image.');
    } finally {
      setSharing(false);
    }
  };

  const handleCopyImage = async () => {
    if (!dataUrl || copying) return;
    setCopying(true);
    setStatus(null);
    setError(null);
    try {
      const res = await copySnapshotImageToClipboard(dataUrl, filename);
      setStatus(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to copy image to clipboard.');
    } finally {
      setCopying(false);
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
          ? `Snapshot updated with Firebase username "${saved}".`
          : 'Snapshot updated without username.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Firebase username.');
    } finally {
      setSavingUsername(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-label="Chart Snapshot Save and Share"
        className="sm:max-w-2xl bg-popover border border-border rounded-xl p-0 gap-0 overflow-hidden shadow-2xl flex flex-col max-h-[92dvh]"
      >
        <DialogHeader className="px-4 py-3 border-b border-border flex-row items-center justify-between gap-2 space-y-0 bg-card/50">
          <div className="min-w-0">
            <DialogTitle className="text-xs sm:text-sm font-semibold tracking-wide text-foreground">
              Chart Snapshot · <span className="text-chart-1">{symbol}</span> ({INTERVAL_LABELS[interval]})
            </DialogTitle>
            <p className="text-[11px] text-muted-foreground mt-0.5">
              {nativeAndroid
                ? 'Save high-res Sentinel PNG to Gallery or share directly to other apps'
                : 'Save high-res Sentinel PNG or share directly to other apps'}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close snapshot modal"
            className="text-muted-foreground hover:text-foreground shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </Button>
        </DialogHeader>

        <div className="p-4 overflow-y-auto overscroll-contain touch-pan-y space-y-3">
          <div className="rounded-lg border border-border bg-background overflow-hidden flex items-center justify-center min-h-[180px] p-1">
            {dataUrl ? (
              <img
                src={dataUrl}
                alt={`${symbol} ${INTERVAL_LABELS[interval]} chart snapshot`}
                className="w-full h-auto max-h-[55dvh] object-contain rounded"
              />
            ) : (
              <span className="text-xs text-muted-foreground">Capturing chart canvas...</span>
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
                    Snapshot username:{' '}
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

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <Button
              type="button"
              disabled={!dataUrl || copying}
              onClick={() => void handleCopyImage()}
              className="h-9 bg-primary text-primary-foreground hover:bg-primary/90 font-semibold text-xs gap-1.5"
            >
              <Copy className="w-4 h-4" aria-hidden="true" />
              <span>{copying ? 'Copying...' : 'Copy Image'}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={!dataUrl || saving}
              onClick={() => void handleSaveImage()}
              className="h-9 font-semibold text-xs gap-1.5"
            >
              <Download className="w-4 h-4 text-chart-2" aria-hidden="true" />
              <span>{saving ? 'Saving...' : nativeAndroid ? 'Save Gallery' : 'Save PNG'}</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={!dataUrl || sharing}
              onClick={() => void handleShareImage()}
              className="h-9 font-semibold text-xs gap-1.5"
            >
              <Share2 className="w-4 h-4 text-chart-2" aria-hidden="true" />
              <span>{sharing ? 'Opening Share...' : 'Share Image'}</span>
            </Button>

            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                onClose();
                onSaveToNote();
              }}
              className="h-9 font-semibold text-xs gap-1.5"
            >
              <FileText className="w-4 h-4" aria-hidden="true" />
              <span>Attach Note</span>
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
