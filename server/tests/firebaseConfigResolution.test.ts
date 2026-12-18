import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  isFirebasePublicConfigComplete,
  parseFirebaseConfigJson,
  resolveFirebaseConfigFromSources,
} from '../../shared/firebasePublicConfig.ts';
import {
  renderRuntimeFirebaseConfigScript,
  resolveServerFirebasePublicConfig,
} from '../auth/runtimeFirebaseConfig.ts';

const SAMPLE_CONFIG = {
  projectId: 'useful-autumn-r4cnq',
  appId: '1:745105728217:web:bec26e68acc081f06f94c8',
  apiKey: 'AIzaSyTestExampleKeyForUnitTestingOnly123',
  authDomain: 'useful-autumn-r4cnq.firebaseapp.com',
  firestoreDatabaseId: 'ai-studio-perpviewbybitper-e2a2e4be-6be6-4a05-887b-557ac4c20e84',
  storageBucket: 'useful-autumn-r4cnq.firebasestorage.app',
  messagingSenderId: '745105728217',
  oAuthClientId: '745105728217-example.apps.googleusercontent.com',
};

test('parseFirebaseConfigJson handles raw JSON, wrapped single quotes, and double-encoded JSON', () => {
  const rawJson = JSON.stringify(SAMPLE_CONFIG);
  assert.equal(parseFirebaseConfigJson(rawJson).projectId, SAMPLE_CONFIG.projectId);
  assert.equal(parseFirebaseConfigJson(`'${rawJson}'`).appId, SAMPLE_CONFIG.appId);
  assert.equal(parseFirebaseConfigJson(JSON.stringify(rawJson)).apiKey, SAMPLE_CONFIG.apiKey);
});

test('resolveFirebaseConfigFromSources uses runtime config when Vite build-time env is empty', () => {
  const runtimeConfig = resolveServerFirebasePublicConfig(
    {
      VITE_FIREBASE_CONFIG_JSON: JSON.stringify(SAMPLE_CONFIG),
      JWT_SECRET: 'must-never-appear',
      TELEGRAM_BOT_TOKEN: 'must-never-appear',
    },
    null
  );

  const clientConfig = resolveFirebaseConfigFromSources({}, {}, runtimeConfig);
  assert.equal(isFirebasePublicConfigComplete(clientConfig), true);
  assert.equal(clientConfig.projectId, SAMPLE_CONFIG.projectId);
  assert.equal(clientConfig.firestoreDatabaseId, SAMPLE_CONFIG.firestoreDatabaseId);

  const script = renderRuntimeFirebaseConfigScript(runtimeConfig);
  assert.ok(script.includes('window.__SENTINEL_FIREBASE_CONFIG__'));
  assert.equal(script.includes('must-never-appear'), false);
});

test('runtime firebase config endpoint serves non-cacheable JS script with public keys only', async () => {
  const app = express();
  app.get('/runtime-firebase-config.js', (_req, res) => {
    const publicConfig = resolveServerFirebasePublicConfig(
      { FIREBASE_CONFIG_JSON: JSON.stringify(SAMPLE_CONFIG) },
      null
    );
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.send(renderRuntimeFirebaseConfigScript(publicConfig));
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');

  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/runtime-firebase-config.js`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /javascript/);
    assert.match(res.headers.get('cache-control') ?? '', /no-store/);
    const body = await res.text();
    assert.match(body, /window\.__SENTINEL_FIREBASE_CONFIG__/);
    assert.match(body, /useful-autumn-r4cnq/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
});

test('resolveFirebaseConfigFromSources drops stale baseConfig databaseId when override switches projectId', () => {
  const resolved = resolveFirebaseConfigFromSources(
    SAMPLE_CONFIG,
    {
      VITE_FIREBASE_CONFIG_JSON: JSON.stringify({
        projectId: 'sentinel-charts-terminal',
        apiKey: 'AIzaSyTestOverrideKey123456',
        appId: '1:230346090546:web:8e0497790982fb86e4f42b',
      }),
    },
    {}
  );

  assert.equal(resolved.projectId, 'sentinel-charts-terminal');
  assert.equal(resolved.authDomain, 'sentinel-charts-terminal.firebaseapp.com');
  assert.equal(resolved.firestoreDatabaseId, undefined);
  assert.equal(resolved.oAuthClientId, undefined);
});

test('vite build config never embeds firebase-applet-config.json and root .gitignore blocks generated Capacitor assets', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const viteCfg = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
  assert.equal(/readFileSync[\s\S]*firebase-applet-config\.json/.test(viteCfg), false);
  assert.ok(viteCfg.includes("return 'export default {};';"));

  const rootGitignore = fs.readFileSync(path.resolve(process.cwd(), '.gitignore'), 'utf8');
  assert.ok(rootGitignore.includes('android/app/src/main/assets/public/'));
  assert.ok(rootGitignore.includes('firebase-applet-config.json'));
});


