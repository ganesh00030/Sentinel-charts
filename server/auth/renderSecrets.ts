import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_SECRETS_DIR = '/etc/secrets';
const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;

/**
 * Render Secret Files are mounted at /etc/secrets/<FILENAME> rather than injected
 * into process.env. When present, populate unset uppercase env vars from those files
 * so both Environment Variables and Render Secret Files work seamlessly.
 */
export function loadRenderSecretFilesIntoEnv(
  secretsDir: string = DEFAULT_SECRETS_DIR,
  targetEnv: Record<string, string | undefined> = process.env
): string[] {
  const loadedKeys: string[] = [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(secretsDir, { withFileTypes: true });
  } catch {
    return loadedKeys;
  }

  for (const entry of entries) {
    if (!ENV_NAME_PATTERN.test(entry.name)) continue;
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    if (targetEnv[entry.name]?.trim()) continue;

    try {
      const fullPath = path.join(secretsDir, entry.name);
      const raw = fs.readFileSync(fullPath, 'utf8').trim();
      if (!raw) continue;
      targetEnv[entry.name] = raw;
      loadedKeys.push(entry.name);
    } catch {
      // Ignore unreadable secret files cleanly
    }
  }

  return loadedKeys;
}
