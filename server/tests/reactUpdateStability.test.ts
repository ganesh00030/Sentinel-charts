import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const SRC_DIR = path.resolve(process.cwd(), 'src');

test('every useEffect in src/ specifies an explicit dependency array', () => {
  const files = collectSourceFiles(SRC_DIR);
  const violations: string[] = [];

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    let idx = 0;
    while ((idx = src.indexOf('useEffect(', idx)) !== -1) {
      if (idx > 0 && /[a-zA-Z0-9_$]/.test(src[idx - 1])) {
        idx += 9;
        continue;
      }
      const startLine = src.slice(0, idx).split('\n').length;
      let depth = 0;
      let i = idx + 'useEffect'.length;
      let inStr: string | null = null;
      let inLine = false;
      let inBlock = false;
      let topCommaPos = -1;

      for (; i < src.length; i += 1) {
        const ch = src[i];
        const next = src[i + 1];
        if (inLine) {
          if (ch === '\n') inLine = false;
          continue;
        }
        if (inBlock) {
          if (ch === '*' && next === '/') {
            inBlock = false;
            i += 1;
          }
          continue;
        }
        if (inStr) {
          if (ch === '\\') {
            i += 1;
            continue;
          }
          if (ch === inStr) inStr = null;
          continue;
        }
        if (ch === '/' && next === '/') {
          inLine = true;
          i += 1;
          continue;
        }
        if (ch === '/' && next === '*') {
          inBlock = true;
          i += 1;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
          inStr = ch;
          continue;
        }
        if (ch === '(' || ch === '{' || ch === '[') {
          depth += 1;
        } else if (ch === ')' || ch === '}' || ch === ']') {
          depth -= 1;
          if (depth === 0) break;
        } else if (ch === ',' && depth === 1) {
          topCommaPos = i;
        }
      }

      if (topCommaPos === -1) {
        violations.push(`${path.relative(process.cwd(), file)}:${startLine}`);
      }
      idx = i + 1;
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found useEffect without dependency array: ${violations.join(', ')}`
  );
});

test('no React setState updater callback in src/ invokes another state setter synchronously', () => {
  const files = collectSourceFiles(SRC_DIR);
  const violations: string[] = [];
  const updaterRe = /\bset[A-Z][a-zA-Z0-9_]*\(\s*\(\s*[a-zA-Z0-9_]+\s*\)\s*=>\s*\{/g;

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    let match: RegExpExecArray | null;
    while ((match = updaterRe.exec(src)) !== null) {
      const startLine = src.slice(0, match.index).split('\n').length;
      let depth = 0;
      let i = match.index + match[0].length - 1;
      for (; i < src.length; i += 1) {
        if (src[i] === '{') depth += 1;
        else if (src[i] === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
      }
      const body = src.slice(match.index + match[0].length, i);
      const innerSets = Array.from(
        new Set(
          (body.match(/\bset[A-Z][a-zA-Z0-9_]*\s*\(/g) ?? []).map((s) => s.replace(/\s*\($/, ''))
        )
      ).filter((name) => !['setTimeout', 'setInterval', 'setItem'].includes(name));

      if (innerSets.length > 0) {
        violations.push(
          `${path.relative(process.cwd(), file)}:${startLine} -> [${innerSets.join(', ')}]`
        );
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Found nested setState inside React state updater: ${violations.join('; ')}`
  );
});

test('TradingChartPane guards cross-pane drawing template sync against re-entrant broadcast loops', () => {
  const paneSrc = fs.readFileSync(path.join(SRC_DIR, 'chart/TradingChartPane.tsx'), 'utf8');
  assert.match(paneSrc, /suppressTemplatesBroadcastRef/);
  assert.match(paneSrc, /lastTemplatesSigRef/);
  assert.match(
    paneSrc,
    /chart\.on\('drawing:templates',\s*\(\)\s*=>\s*\{\s*if\s*\(suppressTemplatesBroadcastRef\.current\)\s*return;/
  );
  assert.match(
    paneSrc,
    /suppressTemplatesBroadcastRef\.current\s*=\s*true;[\s\S]*?chart\.drawings\.setToolTemplates\(incoming\);[\s\S]*?finally\s*\{\s*suppressTemplatesBroadcastRef\.current\s*=\s*false;/
  );
});

test('App gates mobile dedicated views and desktop right sidebar on isDesktopViewport', () => {
  const appSrc = fs.readFileSync(path.join(SRC_DIR, 'App.tsx'), 'utf8');
  for (const tab of ['markets', 'trade', 'positions', 'presets', 'alerts', 'heatmap', 'notes', 'depth']) {
    assert.match(
      appSrc,
      new RegExp(`!isDesktopViewport && (!chartFullscreen && )?mobileTab === '${tab}'`),
      `Expected mobile tab '${tab}' to be gated on !isDesktopViewport`
    );
  }
  assert.ok(
    appSrc.includes('{isDesktopViewport && rightSidebarOpen && !chartFullscreen && ('),
    'Expected desktop right sidebar to be gated on isDesktopViewport'
  );
});
