import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBoundedDrawingsJson,
  buildCanonicalDrawingsSig,
  buildCanonicalWorkspaceSig,
  normalizeWorkspacePanesForSync,
  parseFirebaseUiStateJson,
  sanitizeInterval,
  sanitizeLayout,
  sanitizeSymbol,
  sanitizeSymbolList,
} from '../../src/lib/firebaseSyncHelpers';

test('parseFirebaseUiStateJson parses valid rich UI state objects', () => {
  const payload = {
    activeWatchlistId: 'list-1',
    favoriteTimeframes: ['15', '60', '240', 'D'],
    chartSettings: { watermark: true },
  };
  const parsed = parseFirebaseUiStateJson(JSON.stringify(payload));
  assert.deepEqual(parsed, payload);
});

test('parseFirebaseUiStateJson safely rejects null, malformed JSON, arrays, and primitives', () => {
  assert.equal(parseFirebaseUiStateJson(null), null);
  assert.equal(parseFirebaseUiStateJson(undefined), null);
  assert.equal(parseFirebaseUiStateJson(''), null);
  assert.equal(parseFirebaseUiStateJson('{not valid json'), null);
  assert.equal(parseFirebaseUiStateJson('[1, 2, 3]'), null);
  assert.equal(parseFirebaseUiStateJson('"hello"'), null);
  assert.equal(parseFirebaseUiStateJson('42'), null);
});

test('buildBoundedDrawingsJson preserves per-symbol drawings under maxChars', () => {
  const input = {
    BTCUSDT: { version: 1, drawings: [{ id: 'd1', type: 'trendline' }] },
    ETHUSDT: { version: 1, drawings: [{ id: 'd2', type: 'fib' }] },
  };
  const serialized = buildBoundedDrawingsJson(input, 5000);
  const parsed = JSON.parse(serialized) as Record<string, unknown>;
  assert.deepEqual(parsed, input);
});

test('buildBoundedDrawingsJson filters empty entries and enforces maxChars budget cleanly', () => {
  const big = 'x'.repeat(300);
  const input = {
    '': { invalid: true },
    BTCUSDT: { id: 'btc', payload: big },
    ETHUSDT: { id: 'eth', payload: big },
    SOLUSDT: { id: 'sol', payload: 'small' },
  };
  const serialized = buildBoundedDrawingsJson(input, 420);
  assert.ok(serialized.length <= 420, `expected <= 420 chars, got ${serialized.length}`);
  const parsed = JSON.parse(serialized) as Record<string, unknown>;
  assert.equal(parsed[''], undefined);
  assert.ok('BTCUSDT' in parsed);
  assert.ok(!('ETHUSDT' in parsed));
  assert.ok('SOLUSDT' in parsed);
});

test('sanitizeSymbolList deduplicates and allows up to 200 watchlist symbols', () => {
  const many = Array.from({ length: 220 }, (_, i) => `SYM${i}USDT`);
  const cleaned = sanitizeSymbolList(['btcusdt', 'BTCUSDT', 'CRYPTOCAP:USDT.D', 'usdt.d', 'eth-usdt', ...many]);
  assert.equal(cleaned.length, 200);
  assert.equal(cleaned[0], 'BTCUSDT');
  assert.equal(cleaned[1], 'CRYPTOCAP:USDT.D');
  assert.equal(cleaned[2], 'ETHUSDT');
});

test('sanitizeSymbol, sanitizeInterval, and sanitizeLayout enforce valid defaults', () => {
  assert.equal(sanitizeSymbol('  solusdt '), 'SOLUSDT');
  assert.equal(sanitizeSymbol('CRYPTOCAP:USDT.D'), 'CRYPTOCAP:USDT.D');
  assert.equal(sanitizeSymbol('usdt.d'), 'CRYPTOCAP:USDT.D');
  assert.equal(sanitizeSymbol('!!'), 'BTCUSDT');
  assert.equal(sanitizeInterval('W'), 'W');
  assert.equal(sanitizeInterval('999'), '15');
  assert.equal(sanitizeLayout('2x2'), '2x2');
  assert.equal(sanitizeLayout('9x9'), '1x1');
});

test('normalizeWorkspacePanesForSync strips volatile pane IDs and sanitizes invalid values', () => {
  assert.equal(normalizeWorkspacePanesForSync(null), null);
  assert.equal(normalizeWorkspacePanesForSync([]), null);
  const normalized = normalizeWorkspacePanesForSync([
    { id: 'tab-2-pane-1', symbol: 'ethusdt', interval: '60', chartType: 'heikin_ashi' },
    { id: 'tab-2-pane-2', symbol: '!!', interval: 'bad', chartType: 'unknown' },
    { id: 'tab-2-pane-3', symbol: 'SOLUSDT', interval: 'D', chartType: 'candles' },
    { id: 'tab-2-pane-4', symbol: 'XRPUSDT', interval: 'W', chartType: 'area' },
  ]);
  assert.deepEqual(normalized, [
    { symbol: 'ETHUSDT', interval: '60', chartType: 'heikin_ashi' },
    { symbol: 'BTCUSDT', interval: '15', chartType: 'candles' },
    { symbol: 'SOLUSDT', interval: 'D', chartType: 'candles' },
    { symbol: 'XRPUSDT', interval: 'W', chartType: 'area' },
  ]);
});

test('buildCanonicalWorkspaceSig is identical across Desktop vs Mobile pane IDs and key order', () => {
  const desktopWs = {
    activeSymbol: 'BTCUSDT',
    activeInterval: '15' as const,
    layoutType: '1x1' as const,
    watchlistSymbols: ['BTCUSDT', 'ETHUSDT'],
    redFlagSymbols: ['SOLUSDT'],
    uiStateJson: JSON.stringify({
      panes: [
        { id: 'tab-1-pane-1', symbol: 'BTCUSDT', interval: '15', chartType: 'candles' },
        { id: 'tab-1-pane-2', symbol: 'ETHUSDT', interval: '60', chartType: 'candles' },
        { id: 'tab-1-pane-3', symbol: 'SOLUSDT', interval: '240', chartType: 'candles' },
        { id: 'tab-1-pane-4', symbol: 'XRPUSDT', interval: 'D', chartType: 'candles' },
      ],
      indicators: { rsi: true, ema20: false },
      activeWatchlistId: 'list-1',
    }),
  };

  const mobileWs = {
    activeSymbol: 'btcusdt',
    activeInterval: '15' as const,
    layoutType: '1x1' as const,
    watchlistSymbols: ['BTCUSDT', 'ETHUSDT'],
    redFlagSymbols: ['SOLUSDT'],
    uiStateJson: JSON.stringify({
      activeWatchlistId: 'list-1',
      indicators: { ema20: false, rsi: true },
      panes: [
        { id: 'pane-1', symbol: 'BTCUSDT', interval: '15', chartType: 'candles' },
        { id: 'pane-2', symbol: 'ETHUSDT', interval: '60', chartType: 'candles' },
        { id: 'pane-3', symbol: 'SOLUSDT', interval: '240', chartType: 'candles' },
        { id: 'pane-4', symbol: 'XRPUSDT', interval: 'D', chartType: 'candles' },
      ],
    }),
  };

  assert.equal(buildCanonicalWorkspaceSig(desktopWs), buildCanonicalWorkspaceSig(mobileWs));

  const changedWs = { ...mobileWs, activeInterval: '60' as const };
  assert.notEqual(buildCanonicalWorkspaceSig(desktopWs), buildCanonicalWorkspaceSig(changedWs));
});

test('buildCanonicalDrawingsSig is invariant to symbol key insertion order', () => {
  const docA = {
    ETHUSDT: { version: 1, drawings: [{ id: 'd2', type: 'hline', locked: true }] },
    BTCUSDT: { version: 1, drawings: [{ id: 'd1', type: 'trendline', locked: false }] },
  };
  const docB = {
    BTCUSDT: { drawings: [{ locked: false, type: 'trendline', id: 'd1' }], version: 1 },
    ETHUSDT: { drawings: [{ locked: true, type: 'hline', id: 'd2' }], version: 1 },
  };
  assert.equal(buildCanonicalDrawingsSig(docA), buildCanonicalDrawingsSig(docB));
});
