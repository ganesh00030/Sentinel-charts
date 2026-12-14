import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALERT_CHIME_TONES,
  renderAlertChimeWavBytes,
} from '../../src/lib/alertChimeTones.ts';

test('renderAlertChimeWavBytes generates valid 44.1kHz 16-bit mono PCM WAV files without clipping', () => {
  assert.equal(ALERT_CHIME_TONES.length, 4);

  for (const tone of ALERT_CHIME_TONES) {
    const bytes = renderAlertChimeWavBytes(tone.id);
    assert.ok(bytes.length > 44, `${tone.id} WAV must contain PCM frames`);

    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const ascii = (start: number, len: number) =>
      Buffer.from(bytes.subarray(start, start + len)).toString('ascii');

    assert.equal(ascii(0, 4), 'RIFF');
    assert.equal(view.getUint32(4, true), bytes.length - 8);
    assert.equal(ascii(8, 4), 'WAVE');
    assert.equal(ascii(12, 4), 'fmt ');
    assert.equal(view.getUint32(16, true), 16);
    assert.equal(view.getUint16(20, true), 1); // PCM
    assert.equal(view.getUint16(22, true), 1); // Mono
    assert.equal(view.getUint32(24, true), 44100);
    assert.equal(view.getUint16(34, true), 16);
    assert.equal(ascii(36, 4), 'data');

    const dataLen = view.getUint32(40, true);
    assert.equal(dataLen, bytes.length - 44);

    let peak = 0;
    for (let offset = 44; offset + 1 < bytes.length; offset += 2) {
      const sample = Math.abs(view.getInt16(offset, true));
      if (sample > peak) peak = sample;
    }
    assert.ok(peak > 15000 && peak <= 30000, `${tone.id} peak (${peak}) should be loud and clip-free`);
  }
});

test('public/sounds static WAV assets match generated chime tones', () => {
  const soundsDir = path.resolve(process.cwd(), 'public/sounds');
  for (const tone of ALERT_CHIME_TONES) {
    const filePath = path.join(soundsDir, tone.filename);
    assert.ok(fs.existsSync(filePath), `Expected static chime WAV at ${filePath}`);
    const onDisk = fs.readFileSync(filePath);
    const rendered = Buffer.from(renderAlertChimeWavBytes(tone.id));
    assert.deepEqual(onDisk, rendered, `${tone.filename} on disk must match synthesized WAV bytes`);
  }
});
