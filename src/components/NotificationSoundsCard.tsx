import { useState } from 'react';
import { Check, Download, Loader2, Play, Volume2 } from 'lucide-react';
import {
  ALERT_CHIME_TONES,
  playAlertChimePreview,
  renderAlertChimeWavBytes,
  type AlertChimeToneMeta,
} from '../lib/alertChimeTones';
import { isNativeAndroid, saveAudioChimeWavToDevice } from '../lib/nativeBridge';
import { Button } from '@/components/ui/button';

interface NotificationSoundsCardProps {
  defaultOpen?: boolean;
}

export function NotificationSoundsCard({ defaultOpen = false }: NotificationSoundsCardProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadingAll, setDownloadingAll] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  const handlePlay = async (tone: AlertChimeToneMeta) => {
    setPlayingId(tone.id);
    try {
      await playAlertChimePreview(tone.id);
    } finally {
      window.setTimeout(() => {
        setPlayingId((cur) => (cur === tone.id ? null : cur));
      }, 650);
    }
  };

  const handleDownloadOne = async (tone: AlertChimeToneMeta) => {
    setDownloadingId(tone.id);
    setNotice(null);
    try {
      const wavBytes = renderAlertChimeWavBytes(tone.id);
      const res = await saveAudioChimeWavToDevice(wavBytes, tone.filename, tone.label);
      setNotice({ tone: 'success', text: res.message });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : `Failed to download ${tone.filename}.`,
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDownloadAll = async () => {
    setDownloadingAll(true);
    setNotice(null);
    try {
      let savedCount = 0;
      for (const tone of ALERT_CHIME_TONES) {
        const wavBytes = renderAlertChimeWavBytes(tone.id);
        await saveAudioChimeWavToDevice(wavBytes, tone.filename, tone.label);
        savedCount += 1;
      }
      setNotice({
        tone: 'success',
        text: isNativeAndroid()
          ? `Saved all ${savedCount} chimes to Notifications/Sentinel Chart — select them in Android App Info -> Notifications -> Sound.`
          : `Downloaded all ${savedCount} .wav chime files.`,
      });
    } catch (err) {
      setNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to download chime sounds.',
      });
    } finally {
      setDownloadingAll(false);
    }
  };

  return (
    <div
      data-testid="notification-sounds-card"
      className="rounded-xl bg-card border border-border p-3 space-y-2.5 min-w-0 w-full overflow-hidden"
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-sentinel text-xs font-bold uppercase tracking-wider text-foreground min-w-0">
          <Volume2 className="w-3.5 h-3.5 text-primary shrink-0" aria-hidden="true" />
          <span className="truncate">Notification Chime Sounds (.wav)</span>
        </span>
        <span className="text-[10.5px] text-primary shrink-0">
          {open ? 'Hide' : 'Download'}
        </span>
      </button>

      {open && (
        <div className="space-y-2 pt-1 min-w-0">
          <p className="text-[10.5px] text-muted-foreground leading-snug break-words">
            {isNativeAndroid()
              ? 'Downloads directly into Notifications/Sentinel Chart so you can select a tone in Android App Info -> Notifications -> Sound.'
              : 'Preview and download crisp .wav chime tones to copy onto your phone and set as your app notification sound.'}
          </p>

          <div className="divide-y divide-border rounded-lg border border-border bg-background overflow-hidden">
            {ALERT_CHIME_TONES.map((tone) => {
              const isPlaying = playingId === tone.id;
              const isSaving = downloadingId === tone.id;
              return (
                <div
                  key={tone.id}
                  className="px-2.5 py-2 flex items-center justify-between gap-2 min-w-0"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-xs font-semibold text-foreground truncate">
                        {tone.label}
                      </span>
                      <span className="font-mono-tabular text-[10px] text-muted-foreground shrink-0">
                        {tone.durationLabel}
                      </span>
                    </div>
                    <div className="text-[10px] text-muted-foreground truncate">
                      {tone.description}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      data-testid={`chime-play-${tone.id}`}
                      onClick={() => void handlePlay(tone)}
                      aria-label={`Play ${tone.label}`}
                      className={`h-7 px-2 text-[10.5px] font-semibold gap-1 ${
                        isPlaying ? 'border-primary text-primary bg-primary/10' : ''
                      }`}
                    >
                      <Play className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
                      <span>Play</span>
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      data-testid={`chime-download-${tone.id}`}
                      disabled={isSaving || downloadingAll}
                      onClick={() => void handleDownloadOne(tone)}
                      aria-label={`Download ${tone.filename}`}
                      className="h-7 px-2 bg-emerald-500/15 border border-emerald-500/45 text-emerald-400 hover:bg-emerald-500/25 hover:text-emerald-300 text-[10.5px] font-semibold gap-1"
                    >
                      {isSaving ? (
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="w-3 h-3" aria-hidden="true" />
                      )}
                      <span>.wav</span>
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="chime-download-all"
            disabled={downloadingAll || downloadingId !== null}
            onClick={() => void handleDownloadAll()}
            className="w-full min-h-[34px] text-xs font-semibold gap-1.5"
          >
            {downloadingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Download className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
            )}
            <span>Download All 4 Chimes (.wav)</span>
          </Button>

          {notice && (
            <div
              role="status"
              className={`rounded-lg px-2.5 py-2 text-[10.5px] flex items-start gap-1.5 border min-w-0 ${
                notice.tone === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-400'
                  : 'bg-destructive/10 border-destructive/40 text-destructive'
              }`}
            >
              {notice.tone === 'success' && (
                <Check className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <span className="min-w-0 break-words">{notice.text}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
