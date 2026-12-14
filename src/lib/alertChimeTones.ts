export type AlertChimeToneId =
  | 'sentinel_chime'
  | 'soft_bell'
  | 'triple_pulse'
  | 'radar_ping';

export interface AlertChimeToneMeta {
  id: AlertChimeToneId;
  label: string;
  description: string;
  filename: string;
  durationLabel: string;
}

export const ALERT_CHIME_TONES: readonly AlertChimeToneMeta[] = [
  {
    id: 'sentinel_chime',
    label: 'Sentinel Chime',
    description: 'Crisp dual-tone glass bell (C6 -> G6)',
    filename: 'sentinel-chime.wav',
    durationLabel: '0.6s',
  },
  {
    id: 'soft_bell',
    label: 'Soft Bell',
    description: 'Warm single harmonic bell (A5)',
    filename: 'soft-bell.wav',
    durationLabel: '0.6s',
  },
  {
    id: 'triple_pulse',
    label: 'Triple Pulse',
    description: '3-note rising trading signal (E5 -> G5 -> B5)',
    filename: 'triple-pulse.wav',
    durationLabel: '0.7s',
  },
  {
    id: 'radar_ping',
    label: 'Radar Ping',
    description: 'Clean high-clarity sonar ping (D6)',
    filename: 'radar-ping.wav',
    durationLabel: '0.5s',
  },
];

interface ToneNote {
  freqHz: number;
  delaySec: number;
  durationSec: number;
  gainScale: number;
  wave: 'sine' | 'triangle';
  overtoneHz?: number;
  overtoneGain?: number;
}

const TONE_DEFINITIONS: Record<
  AlertChimeToneId,
  { totalDurationSec: number; notes: readonly ToneNote[] }
> = {
  sentinel_chime: {
    totalDurationSec: 0.62,
    notes: [
      {
        freqHz: 1046.5, // C6
        delaySec: 0.01,
        durationSec: 0.26,
        gainScale: 0.85,
        wave: 'sine',
        overtoneHz: 2093.0,
        overtoneGain: 0.22,
      },
      {
        freqHz: 1567.98, // G6
        delaySec: 0.12,
        durationSec: 0.45,
        gainScale: 1.0,
        wave: 'sine',
        overtoneHz: 3135.96,
        overtoneGain: 0.18,
      },
    ],
  },
  soft_bell: {
    totalDurationSec: 0.6,
    notes: [
      {
        freqHz: 880.0, // A5
        delaySec: 0.01,
        durationSec: 0.54,
        gainScale: 1.0,
        wave: 'sine',
        overtoneHz: 1318.51, // E6
        overtoneGain: 0.24,
      },
    ],
  },
  triple_pulse: {
    totalDurationSec: 0.68,
    notes: [
      {
        freqHz: 659.25, // E5
        delaySec: 0.01,
        durationSec: 0.14,
        gainScale: 0.82,
        wave: 'triangle',
      },
      {
        freqHz: 783.99, // G5
        delaySec: 0.12,
        durationSec: 0.14,
        gainScale: 0.88,
        wave: 'triangle',
      },
      {
        freqHz: 987.77, // B5
        delaySec: 0.24,
        durationSec: 0.38,
        gainScale: 1.0,
        wave: 'sine',
        overtoneHz: 1975.53,
        overtoneGain: 0.2,
      },
    ],
  },
  radar_ping: {
    totalDurationSec: 0.5,
    notes: [
      {
        freqHz: 1174.66, // D6
        delaySec: 0.01,
        durationSec: 0.44,
        gainScale: 1.0,
        wave: 'sine',
        overtoneHz: 2349.32,
        overtoneGain: 0.15,
      },
    ],
  },
};

function sampleWave(wave: 'sine' | 'triangle', phaseRad: number): number {
  if (wave === 'sine') {
    return Math.sin(phaseRad);
  }
  const cycles = phaseRad / (2 * Math.PI);
  const frac = cycles - Math.floor(cycles);
  return 4 * Math.abs(frac - 0.5) - 1;
}

/**
 * Renders a crisp 44.1 kHz, 16-bit mono PCM WAV file for any Sentinel chime tone.
 */
export function renderAlertChimeWavBytes(toneId: AlertChimeToneId): Uint8Array {
  const sampleRate = 44100;
  const def = TONE_DEFINITIONS[toneId] ?? TONE_DEFINITIONS.sentinel_chime;
  const numSamples = Math.max(1, Math.round(def.totalDurationSec * sampleRate));
  const floatSamples = new Float32Array(numSamples);

  for (const note of def.notes) {
    const startSample = Math.max(0, Math.round(note.delaySec * sampleRate));
    const noteSamples = Math.max(1, Math.round(note.durationSec * sampleRate));
    const endSample = Math.min(numSamples, startSample + noteSamples);
    const attackSec = 0.01;
    const attackSamples = Math.max(1, Math.round(attackSec * sampleRate));
    // Exponential decay constant so signal fades smoothly to ~ -80dB at note end
    const decayRate = 8.5 / Math.max(0.05, note.durationSec);

    for (let i = startSample; i < endSample; i += 1) {
      const localIdx = i - startSample;
      const t = localIdx / sampleRate;
      const attackEnv = localIdx < attackSamples ? localIdx / attackSamples : 1;
      const decayEnv = Math.exp(-decayRate * t);
      const env = attackEnv * decayEnv * note.gainScale;

      let value = sampleWave(note.wave, 2 * Math.PI * note.freqHz * t);
      if (note.overtoneHz && note.overtoneGain) {
        const overDecay = Math.exp(-(decayRate * 1.45) * t);
        value +=
          note.overtoneGain *
          overDecay *
          Math.sin(2 * Math.PI * note.overtoneHz * t);
      }

      floatSamples[i] += value * env;
    }
  }

  // Normalize peak to ~0.82 (-1.7 dBFS) so OS notification volume stays loud, clean, and clip-free
  let maxAbs = 0;
  for (let i = 0; i < numSamples; i += 1) {
    const a = Math.abs(floatSamples[i]);
    if (a > maxAbs) maxAbs = a;
  }
  const normScale = maxAbs > 0 ? 0.82 / maxAbs : 0;

  const dataByteLength = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataByteLength, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true); // NumChannels = 1 (Mono)
  view.setUint32(24, sampleRate, true); // SampleRate
  view.setUint32(28, sampleRate * 2, true); // ByteRate = SampleRate * NumChannels * BitsPerSample/8
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(36, 'data');
  view.setUint32(40, dataByteLength, true);

  let byteOffset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const scaled = Math.max(-1, Math.min(1, floatSamples[i] * normScale));
    const int16 = scaled < 0 ? Math.round(scaled * 32768) : Math.round(scaled * 32767);
    view.setInt16(byteOffset, int16, true);
    byteOffset += 2;
  }

  return new Uint8Array(buffer);
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

let previewAudioCtx: AudioContext | null = null;

export async function playAlertChimePreview(
  toneId: AlertChimeToneId,
  volumePct = 80
): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    AudioContext?: new () => AudioContext;
    webkitAudioContext?: new () => AudioContext;
  };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return false;

  if (!previewAudioCtx || previewAudioCtx.state === 'closed') {
    try {
      previewAudioCtx = new Ctor();
    } catch {
      return false;
    }
  }
  if (previewAudioCtx.state === 'suspended') {
    try {
      await previewAudioCtx.resume();
    } catch {
      return false;
    }
  }
  if (previewAudioCtx.state !== 'running') return false;

  const wavBytes = renderAlertChimeWavBytes(toneId);
  const copy = wavBytes.slice().buffer;
  const decoded = await previewAudioCtx.decodeAudioData(copy);
  const source = previewAudioCtx.createBufferSource();
  source.buffer = decoded;
  const gainNode = previewAudioCtx.createGain();
  gainNode.gain.setValueAtTime(
    Math.max(0.05, Math.min(1, volumePct / 100)) * 0.45,
    previewAudioCtx.currentTime
  );
  source.connect(gainNode);
  gainNode.connect(previewAudioCtx.destination);
  source.start(0);
  return true;
}
