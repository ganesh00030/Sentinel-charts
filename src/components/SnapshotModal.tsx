import { useEffect, useState } from 'react';
import { AlertCircle, Check, Download, FileText, Share2, X } from 'lucide-react';
import type { BybitInterval } from '../../shared/types';
import { INTERVAL_LABELS } from '../lib/format';
import {
  isNativeAndroid,
  saveSnapshotImageToDevice,
  shareSnapshotImageToApps,
} from '../lib/nativeBridge';

interface SnapshotModalProps {
  open: boolean;
  dataUrl: string | null;
  symbol: string;
  interval: BybitInterval;
  onSaveToNote: () => void;
  onClose: () => void;
}

export function SnapshotModal({
  open,
  dataUrl,
  symbol,
  interval,
  onSaveToNote,
  onClose,
}: SnapshotModalProps) {
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    setStatus(null);
    setError(null);
    setSaving(false);
    setSharing(false);
  }, [open, dataUrl]);

  if (!open) return null;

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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Chart Snapshot Save and Share"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl bg-[#090f1e] border border-[#1e2d4a] rounded-xl overflow-hidden shadow-2xl flex flex-col max-h-[92dvh]"
      >
        <div className="px-4 py-3 border-b border-[#18243c] flex items-center justify-between bg-[#0c1326]">
          <div>
            <h2 className="font-sentinel-brand text-xs sm:text-sm font-bold tracking-wider uppercase text-[#e6eefc]">
              Chart Snapshot · <span className="text-[#00e0ff]">{symbol}</span> ({INTERVAL_LABELS[interval]})
            </h2>
            <p className="text-[11px] text-[#93a7c8]">
              {nativeAndroid
                ? 'Save high-res Sentinel PNG to Gallery or share directly to other apps'
                : 'Save high-res Sentinel PNG or share directly to other apps'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close snapshot modal"
            className="p-1 text-[#93a7c8] hover:text-[#00e0ff] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          <div className="rounded-lg border border-[#18243c] bg-[#04060d] overflow-hidden flex items-center justify-center min-h-[180px] p-1">
            {dataUrl ? (
              <img
                src={dataUrl}
                alt={`${symbol} ${INTERVAL_LABELS[interval]} chart snapshot`}
                className="w-full h-auto max-h-[58dvh] object-contain rounded"
              />
            ) : (
              <span className="text-xs text-[#93a7c8]">Capturing chart canvas...</span>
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              disabled={!dataUrl || saving}
              onClick={() => void handleSaveImage()}
              className="py-2.5 px-3 rounded-lg sentinel-grad-btn font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-all cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>{saving ? 'Saving...' : nativeAndroid ? 'Save to Gallery' : 'Save Image'}</span>
            </button>

            <button
              type="button"
              disabled={!dataUrl || sharing}
              onClick={() => void handleShareImage()}
              className="py-2.5 px-3 rounded-lg bg-[#0c1326] text-[#e6eefc] border border-[#1e2d4a] font-semibold text-xs inline-flex items-center justify-center gap-1.5 hover:border-[#00e0ff] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Share2 className="w-4 h-4 text-[#00e0ff]" aria-hidden="true" />
              <span>{sharing ? 'Opening Share...' : 'Share Image'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onSaveToNote();
              }}
              className="py-2.5 px-3 rounded-lg bg-[#04060d] text-[#cbd5e1] border border-[#18243c] font-semibold text-xs inline-flex items-center justify-center gap-1.5 hover:border-[#00e0ff] hover:text-[#00e0ff] transition-colors cursor-pointer"
            >
              <FileText className="w-4 h-4" aria-hidden="true" />
              <span>Attach to Note</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
