import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadRenderSecretFilesIntoEnv } from '../auth/renderSecrets.ts';

test('loadRenderSecretFilesIntoEnv loads uppercase secret files without overwriting existing env vars', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'render-secrets-test-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'GEMINI_API_KEY'), '  ai-secret-value\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'TELEGRAM_BOT_TOKEN'), '123:abc\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'notes.txt'), 'ignored', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'EMPTY_KEY'), '   \n', 'utf8');

    const env: Record<string, string | undefined> = {
      TELEGRAM_BOT_TOKEN: 'already-set-in-env',
    };

    const loaded = loadRenderSecretFilesIntoEnv(tmpDir, env);
    assert.deepEqual(loaded.sort(), ['GEMINI_API_KEY']);
    assert.equal(env.GEMINI_API_KEY, 'ai-secret-value');
    assert.equal(env.TELEGRAM_BOT_TOKEN, 'already-set-in-env');
    assert.equal(env['notes.txt'], undefined);
    assert.equal(env.EMPTY_KEY, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
