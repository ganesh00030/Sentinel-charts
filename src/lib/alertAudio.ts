import type { AlertChimeSoundId, AlertLogRecord, ChartAlertSettings } from '../../shared/types.ts';

export interface AlertChimeOption {
  id: AlertChimeSoundId;
  label: string;
  description: string;
}

export const ALERT_CHIME_SOUND_OPTIONS: readonly AlertChimeOption[] = [
  {
    id: 'sentinel_chime',
    label: 'Sentinel Chime',
    description: 'Crisp dual-tone glass bell (C6 → G6)',
  },
  {
    id: 'soft_bell',
    label: 'Soft Bell',
    description: 'Warm single harmonic bell (A5)',
  },
  {
    id: 'triple_pulse',
    label: 'Triple Pulse',
    description: '3-note rising trading signal (E5 → G5 → B5)',
  },
  {
    id: 'radar_ping',
    label: 'Radar Ping',
    description: 'Clean high-clarity sonar ping (D6)',
  },
  {
    id: 'none',
    label: 'Muted (Silent)',
    description: 'Visual & push notifications only',
  },
];

export type AlertSoundSource = 'smc' | 'user' | 'order_fill';

export function classifyAlertSoundSource(
  log: Pick<AlertLogRecord, 'alertId' | 'ruleIds' | 'eventIds'>
): AlertSoundSource {
  if (log.alertId === 'order_filled') {
    return 'order_fill';
  }
  if (
    log.alertId.startsWith('smc_event_') ||
    (Array.isArray(log.ruleIds) && log.ruleIds.length > 0) ||
    (Array.isArray(log.eventIds) && log.eventIds.length > 0)
  ) {
    return 'smc';
  }
  return 'user';
}

export function shouldPlayAlertChimeForLog(
  log: Pick<AlertLogRecord, 'alertId' | 'ruleIds' | 'eventIds'>,
  settings: Pick<
    ChartAlertSettings,
    | 'alertChimeEnabled'
    | 'alertChimeSound'
    | 'alertSoundVolume'
    | 'alertChimeUserAlerts'
    | 'alertChimeSmcAlerts'
  >
): boolean {
  if (!settings.alertChimeEnabled) return false;
  if (settings.alertChimeSound === 'none') return false;
  if (!Number.isFinite(settings.alertSoundVolume) || settings.alertSoundVolume <= 0) {
    return false;
  }

  const source = classifyAlertSoundSource(log);
  if (source === 'order_fill') return false;
  if (source === 'smc') return Boolean(settings.alertChimeSmcAlerts);
  return Boolean(settings.alertChimeUserAlerts);
}

interface ChimeNote {
  freqHz: number;
  delaySec: number;
  durationSec: number;
  gainScale: number;
  type: OscillatorType;
  overtoneHz?: number;
  overtoneGain?: number;
}

const CHIME_SEQUENCES: Record<Exclude<AlertChimeSoundId, 'none'>, readonly ChimeNote[]> = {
  sentinel_chime: [
    {
      freqHz: 1046.5, // C6
      delaySec: 0,
      durationSec: 0.24,
      gainScale: 0.9,
      type: 'sine',
      overtoneHz: 2093.0,
      overtoneGain: 0.22,
    },
    {
      freqHz: 1567.98, // G6
      delaySec: 0.11,
      durationSec: 0.42,
      gainScale: 1.0,
      type: 'sine',
      overtoneHz: 3135.96,
      overtoneGain: 0.18,
    },
  ],
  soft_bell: [
    {
      freqHz: 880.0, // A5
      delaySec: 0,
      durationSec: 0.48,
      gainScale: 1.0,
      type: 'sine',
      overtoneHz: 1318.51, // E6 fifth shimmer
      overtoneGain: 0.24,
    },
  ],
  triple_pulse: [
    {
      freqHz: 659.25, // E5
      delaySec: 0,
      durationSec: 0.13,
      gainScale: 0.85,
      type: 'triangle',
    },
    {
      freqHz: 783.99, // G5
      delaySec: 0.11,
      durationSec: 0.13,
      gainScale: 0.9,
      type: 'triangle',
    },
    {
      freqHz: 987.77, // B5
      delaySec: 0.22,
      durationSec: 0.34,
      gainScale: 1.0,
      type: 'sine',
      overtoneHz: 1975.53,
      overtoneGain: 0.2,
    },
  ],
  radar_ping: [
    {
      freqHz: 1174.66, // D6
      delaySec: 0,
      durationSec: 0.36,
      gainScale: 1.0,
      type: 'sine',
      overtoneHz: 2349.32,
      overtoneGain: 0.14,
    },
  ],
};

let sharedAudioCtx: AudioContext | null = null;
let unlockInstalled = false;
const playedLogIds = new Set<string>();
const MAX_TRACKED_PLAYED_IDS = 250;
let lastBurstChimeAtMs = 0;
const CHIME_BURST_COOLDOWN_MS = 450;

function getAudioContextConstructor(): (new () => AudioContext) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function getOrCreateAudioContext(): AudioContext | null {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  return sharedAudioCtx;
}

export async function unlockAlertAudio(): Promise<boolean> {
  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  }
  return ctx.state === 'running';
}

export function installAlertAudioUnlockListeners(): () => void {
  if (typeof window === 'undefined' || unlockInstalled) {
    return () => {};
  }
  unlockInstalled = true;

  const handleFirstGesture = () => {
    void unlockAlertAudio().then((ready) => {
      if (ready) {
        window.removeEventListener('pointerdown', handleFirstGesture, true);
        window.removeEventListener('keydown', handleFirstGesture, true);
        unlockInstalled = false;
      }
    });
  };

  window.addEventListener('pointerdown', handleFirstGesture, { capture: true, passive: true });
  window.addEventListener('keydown', handleFirstGesture, { capture: true, passive: true });

  return () => {
    window.removeEventListener('pointerdown', handleFirstGesture, true);
    window.removeEventListener('keydown', handleFirstGesture, true);
    unlockInstalled = false;
  };
}

export async function playAlertChime(
  soundId: AlertChimeSoundId = 'sentinel_chime',
  volumePct = 75
): Promise<boolean> {
  if (soundId === 'none') return false;
  const clampedVol = Math.max(0, Math.min(100, Number.isFinite(volumePct) ? volumePct : 75));
  if (clampedVol <= 0) return false;

  const ctx = getOrCreateAudioContext();
  if (!ctx) return false;

  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  }
  if (ctx.state !== 'running') return false;

  const notes = CHIME_SEQUENCES[soundId] ?? CHIME_SEQUENCES.sentinel_chime;
  const masterGain = ctx.createGain();
  // Musical perceptual curve: keep 100% comfortable (~0.24 peak) and clear without harsh clipping
  const peakAmplitude = Math.pow(clampedVol / 100, 1.35) * 0.24;
  masterGain.gain.setValueAtTime(1, ctx.currentTime);
  masterGain.connect(ctx.destination);

  const baseTime = ctx.currentTime + 0.01;
  for (const note of notes) {
    const start = baseTime + note.delaySec;
    const stop = start + note.durationSec + 0.04;
    const noteGain = ctx.createGain();
    const targetPeak = Math.max(0.0005, peakAmplitude * note.gainScale);

    noteGain.gain.setValueAtTime(0.0001, start);
    noteGain.gain.linearRampToValueAtTime(targetPeak, start + 0.012);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, start + note.durationSec);
    noteGain.connect(masterGain);

    const osc = ctx.createOscillator();
    osc.type = note.type;
    osc.frequency.setValueAtTime(note.freqHz, start);
    osc.connect(noteGain);
    osc.start(start);
    osc.stop(stop);

    if (note.overtoneHz && note.overtoneGain) {
      const overGain = ctx.createGain();
      const overPeak = Math.max(0.0002, targetPeak * note.overtoneGain);
      overGain.gain.setValueAtTime(0.0001, start);
      overGain.gain.linearRampToValueAtTime(overPeak, start + 0.008);
      overGain.gain.exponentialRampToValueAtTime(0.0001, start + note.durationSec * 0.65);
      overGain.connect(masterGain);

      const overOsc = ctx.createOscillator();
      overOsc.type = 'sine';
      overOsc.frequency.setValueAtTime(note.overtoneHz, start);
      overOsc.connect(overGain);
      overOsc.start(start);
      overOsc.stop(stop);
    }
  }

  return true;
}

export async function maybePlayAlertChimeForLog(
  log: Pick<AlertLogRecord, 'id' | 'alertId' | 'ruleIds' | 'eventIds' | 'message'>,
  settings: Pick<
    ChartAlertSettings,
    | 'alertChimeEnabled'
    | 'alertChimeSound'
    | 'alertSoundVolume'
    | 'alertChimeUserAlerts'
    | 'alertChimeSmcAlerts'
  >
): Promise<boolean> {
  if (!shouldPlayAlertChimeForLog(log, settings)) {
    return false;
  }

  if (log.id) {
    if (playedLogIds.has(log.id)) {
      return false;
    }
    playedLogIds.add(log.id);
    if (playedLogIds.size > MAX_TRACKED_PLAYED_IDS) {
      const oldest = playedLogIds.values().next().value;
      if (oldest) playedLogIds.delete(oldest);
    }
  }

  const isManualTest = typeof log.message === 'string' && log.message.startsWith('[TEST]');
  const now = Date.now();
  if (!isManualTest && now - lastBurstChimeAtMs < CHIME_BURST_COOLDOWN_MS) {
    return false;
  }
  lastBurstChimeAtMs = now;

  return playAlertChime(settings.alertChimeSound, settings.alertSoundVolume);
}
