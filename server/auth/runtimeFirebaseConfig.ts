import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseFirebaseConfigJson,
  resolveFirebaseConfigFromSources,
  type ResolvedFirebaseConfig,
} from '../../shared/firebasePublicConfig.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_APPLET_CONFIG_PATH = path.resolve(__dirname, '../../firebase-applet-config.json');

export function resolveServerFirebasePublicConfig(
  env: Record<string, unknown> = process.env,
  appletConfigPath: string | null = DEFAULT_APPLET_CONFIG_PATH
): ResolvedFirebaseConfig {
  let fileConfig: ResolvedFirebaseConfig = {};
  if (appletConfigPath) {
    try {
      if (fs.existsSync(appletConfigPath)) {
        const raw = fs.readFileSync(appletConfigPath, 'utf8');
        fileConfig = parseFirebaseConfigJson(raw);
      }
    } catch {
      fileConfig = {};
    }
  }

  return resolveFirebaseConfigFromSources(fileConfig, env);
}

export function renderRuntimeFirebaseConfigScript(config: ResolvedFirebaseConfig): string {
  const safeJson = JSON.stringify(config).replace(/</g, '\\u003c');
  return `window.__SENTINEL_FIREBASE_CONFIG__ = ${safeJson};\n`;
}
