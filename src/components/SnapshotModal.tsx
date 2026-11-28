import { useState } from 'react';
import { Check, Download, FileText, Share2, X } from 'lucide-react';
import type { BybitInterval } from '../../shared/types';
import { INTERVAL_LABELS } from '../lib/format';

interface SnapshotModalProps {
  open: boolean;
  dataUrl: string | null;
  symbol: string;
  interval: BybitInterval;
  onSaveToNote: () => void;
  onClose: () => void;
}

async function dataUrlToPngFile(dataUrl: string, filename: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  return new File([blob], filename, { type: 'image/png' });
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
  const [sharing, setSharing] = useState(false);

  if (!open) return null;

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `sentinel-${symbol}-${INTERVAL_LABELS[interval]}-${stamp}.png`;

  const handleSaveImage = () => {
    if (!dataUrl) return;
    const link = document.createElement('a');
    link.href = dataUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setStatus('Chart PNG saved to device.');
  };

  const handleShareImage = async () => {
    if (!dataUrl) return;
    setSharing(true);
    setStatus(null);
    try {
      const file = await dataUrlToPngFile(dataUrl, filename);
      const nav = navigator as Navigator & {
        canShare?: (data?: ShareData) => boolean;
      };

      if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
        await nav.share({
          title: `Sentinel Chart Terminal · ${symbol} (${INTERVAL_LABELS[interval]})`,
          text: `${symbol} ${INTERVAL_LABELS[interval]} Bybit Linear Perpetual snapshot from Sentinel Chart Terminal`,
          files: [file],
        });
        setStatus('Shared snapshot to selected app.');
      } else if (
        typeof navigator.clipboard?.write === 'function' &&
        typeof ClipboardItem !== 'undefined'
      ) {
        const blob = await (await fetch(dataUrl)).blob();
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        setStatus('Snapshot copied to clipboard — paste into Telegram, X, or Discord.');
      } else {
        handleSaveImage();
        setStatus('System share sheet unavailable here — PNG downloaded so you can share it.');
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setStatus(null);
      } else {
        handleSaveImage();
        setStatus('Share fallback: PNG downloaded to your device.');
      }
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
        className="w-full max-w-2xl bg-[#0d1118] border border-[#1e293b] rounded-xl overflow-hidden shadow-2xl flex flex-col max-h-[90dvh]"
      >
        <div className="px-4 py-3 border-b border-[#1a2232] flex items-center justify-between">
          <div>
            <h2 className="font-sentinel text-sm font-bold tracking-wider uppercase text-[#f1f5f9]">
              Chart Snapshot · {symbol} ({INTERVAL_LABELS[interval]})
            </h2>
            <p className="text-[11px] text-[#8b96a8]">
              Save high-res PNG or share directly to other apps
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close snapshot modal"
            className="p-1 text-[#8b96a8] hover:text-[#f1f5f9] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4">
          <div className="rounded-lg border border-[#1a2232] bg-[#07090e] overflow-hidden flex items-center justify-center min-h-[180px]">
            {dataUrl ? (
              <img
                src={dataUrl}
                alt={`${symbol} ${INTERVAL_LABELS[interval]} chart snapshot`}
                className="w-full h-auto max-h-[52dvh] object-contain"
              />
            ) : (
              <span className="text-xs text-[#8b96a8]">Capturing chart canvas...</span>
            )}
          </div>

          {status && (
            <div className="flex items-center gap-2 text-xs text-[#10b981] bg-[#10b981]/10 border border-[#10b981]/35 rounded-md px-3 py-2">
              <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{status}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              disabled={!dataUrl}
              onClick={handleSaveImage}
              className="py-2.5 px-3 rounded-lg bg-[#10b981] text-[#07090e] font-semibold text-xs inline-flex items-center justify-center gap-1.5 hover:bg-[#0ea572] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" aria-hidden="true" />
              <span>Save Image</span>
            </button>

            <button
              type="button"
              disabled={!dataUrl || sharing}
              onClick={() => void handleShareImage()}
              className="py-2.5 px-3 rounded-lg bg-[#1e293b] text-[#f1f5f9] border border-[#334155] font-semibold text-xs inline-flex items-center justify-center gap-1.5 hover:border-[#10b981] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Share2 className="w-4 h-4 text-[#38bdf8]" aria-hidden="true" />
              <span>{sharing ? 'Opening Share...' : 'Share Image'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onSaveToNote();
              }}
              className="py-2.5 px-3 rounded-lg bg-[#07090e] text-[#cbd5e1] border border-[#1e293b] font-semibold text-xs inline-flex items-center justify-center gap-1.5 hover:border-[#f59e0b] hover:text-[#f59e0b] transition-colors cursor-pointer"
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
