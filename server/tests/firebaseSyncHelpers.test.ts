import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBoundedDrawingsJson,
  buildBoundedDrawingsPayload,
  buildBoundedUiStateJson,
  buildCanonicalDrawingsSig,
  buildCanonicalDrawingsSyncSig,
  buildCanonicalWorkspaceSig,
  normalizeHiddenIndicatorKeys,
  normalizeScopedChartViewportState,
  normalizeWorkspacePanesForSync,
  parseFirebaseUiStateJson,
  reconcileCrossDeviceDrawingsMaps,
  resolveScopedWorkspaceChartUpdate,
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
    '': { version: 1, drawings: [{ id: 'invalid' }] },
    EMPTY: { version: 1, drawings: [] },
    BTCUSDT: { version: 1, drawings: [{ id: 'btc', payload: big }], updatedAtMs: 300 },
    ETHUSDT: { version: 1, drawings: [{ id: 'eth', payload: big }], updatedAtMs: 200 },
    SOLUSDT: { version: 1, drawings: [{ id: 'sol', payload: 'small' }], updatedAtMs: 100 },
  };
  const serialized = buildBoundedDrawingsJson(input, 480);
  assert.ok(serialized.length <= 480, `expected <= 480 bytes, got ${serialized.length}`);
  const parsed = JSON.parse(serialized) as Record<string, unknown>;
  assert.equal(parsed[''], undefined);
  assert.equal(parsed.EMPTY, undefined);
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

test('normalizeHiddenIndicatorKeys and buildCanonicalWorkspaceSig sync indicator hide/unhide cleanly', () => {
  assert.deepEqual(
    normalizeHiddenIndicatorKeys(['smc', ' rsi ', 'smc', '', 42, 'ema20_50']),
    ['ema20_50', 'rsi', 'smc']
  );

  const base = {
    activeSymbol: 'BTCUSDT',
    activeInterval: '15' as const,
    layoutType: '1x1' as const,
    watchlistSymbols: ['BTCUSDT'],
    redFlagSymbols: [],
  };

  const legacySnap = {
    ...base,
    uiStateJson: JSON.stringify({ indicators: { rsi: true } }),
  };
  const explicitEmpty = {
    ...base,
    uiStateJson: JSON.stringify({ indicators: { rsi: true }, hiddenIndicatorKeys: [] }),
  };
  const hiddenOrderA = {
    ...base,
    uiStateJson: JSON.stringify({ indicators: { rsi: true }, hiddenIndicatorKeys: ['smc', 'rsi'] }),
  };
  const hiddenOrderB = {
    ...base,
    uiStateJson: JSON.stringify({ indicators: { rsi: true }, hiddenIndicatorKeys: ['rsi', 'smc'] }),
  };

  assert.equal(buildCanonicalWorkspaceSig(legacySnap), buildCanonicalWorkspaceSig(explicitEmpty));
  assert.equal(buildCanonicalWorkspaceSig(hiddenOrderA), buildCanonicalWorkspaceSig(hiddenOrderB));
  assert.notEqual(buildCanonicalWorkspaceSig(explicitEmpty), buildCanonicalWorkspaceSig(hiddenOrderA));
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

test('resolveScopedWorkspaceChartUpdate isolates Desktop and Mobile USDT pairs independently', () => {
  const samplePanes = (sym: string, tf: string) => [
    { id: 'pane-1', symbol: sym, interval: tf, chartType: 'candles' },
    { id: 'pane-2', symbol: 'BTCUSDT', interval: '60', chartType: 'candles' },
    { id: 'pane-3', symbol: 'ETHUSDT', interval: '240', chartType: 'candles' },
    { id: 'pane-4', symbol: 'SOLUSDT', interval: 'D', chartType: 'candles' },
  ];

  // 1. Desktop changes to ETHUSDT before Mobile has ever written -> Mobile stays untouched
  const desktopOnlySnapshot = {
    sourceDevice: 'desktop',
    desktopChartState: {
      activeSymbol: 'ETHUSDT',
      activeInterval: '60',
      layoutType: '2x2',
      panes: samplePanes('ETHUSDT', '60'),
    },
  };
  const mobileFromDesktopOnly = resolveScopedWorkspaceChartUpdate({
    rich: desktopOnlySnapshot,
    deviceKind: 'mobile',
    activeSymbol: 'ETHUSDT',
    activeInterval: '60',
    layoutType: '2x2',
  });
  assert.equal(mobileFromDesktopOnly.applyChartState, null);
  assert.equal(mobileFromDesktopOnly.remoteDesktopChartState?.activeSymbol, 'ETHUSDT');
  assert.equal(mobileFromDesktopOnly.remoteMobileChartState, null);

  // 2. Mobile writes SOLUSDT before Desktop has written -> Desktop stays untouched
  const mobileOnlySnapshot = {
    sourceDevice: 'mobile',
    mobileChartState: {
      activeSymbol: 'SOLUSDT',
      activeInterval: '15',
      layoutType: '1x1',
      panes: samplePanes('SOLUSDT', '15'),
    },
  };
  const desktopFromMobileOnly = resolveScopedWorkspaceChartUpdate({
    rich: mobileOnlySnapshot,
    deviceKind: 'desktop',
    activeSymbol: 'SOLUSDT',
    activeInterval: '15',
    layoutType: '1x1',
  });
  assert.equal(desktopFromMobileOnly.applyChartState, null);
  assert.equal(desktopFromMobileOnly.remoteMobileChartState?.activeSymbol, 'SOLUSDT');
  assert.equal(desktopFromMobileOnly.remoteDesktopChartState, null);

  // 3. Both scoped states exist -> Desktop applies desktopChartState, Mobile applies mobileChartState
  const dualSnapshot = {
    sourceDevice: 'desktop',
    desktopChartState: desktopOnlySnapshot.desktopChartState,
    mobileChartState: mobileOnlySnapshot.mobileChartState,
  };
  const desktopRes = resolveScopedWorkspaceChartUpdate({
    rich: dualSnapshot,
    deviceKind: 'desktop',
  });
  const mobileRes = resolveScopedWorkspaceChartUpdate({
    rich: dualSnapshot,
    deviceKind: 'mobile',
  });
  assert.equal(desktopRes.applyChartState?.activeSymbol, 'ETHUSDT');
  assert.equal(desktopRes.applyChartState?.layoutType, '2x2');
  assert.equal(mobileRes.applyChartState?.activeSymbol, 'SOLUSDT');
  assert.equal(mobileRes.applyChartState?.layoutType, '1x1');

  // 4. Legacy pre-upgrade snapshot -> Desktop migrates cleanly while Mobile ignores
  const legacyRich = {
    panes: samplePanes('XRPUSDT', '240'),
    activePaneId: 'pane-1',
  };
  const desktopLegacy = resolveScopedWorkspaceChartUpdate({
    rich: legacyRich,
    deviceKind: 'desktop',
    activeSymbol: 'XRPUSDT',
    activeInterval: '240',
    layoutType: '1x2',
  });
  const mobileLegacy = resolveScopedWorkspaceChartUpdate({
    rich: legacyRich,
    deviceKind: 'mobile',
    activeSymbol: 'XRPUSDT',
    activeInterval: '240',
    layoutType: '1x2',
  });
  assert.equal(desktopLegacy.applyChartState?.activeSymbol, 'XRPUSDT');
  assert.equal(desktopLegacy.applyChartState?.layoutType, '1x2');
  assert.equal(mobileLegacy.applyChartState, null);
});

test('normalizeScopedChartViewportState derives symbol/interval from tabs when missing', () => {
  const normalized = normalizeScopedChartViewportState({
    activeDesktopTabId: 'dtab-2',
    activePaneId: 'dtab-2-pane-2',
    desktopTabs: [
      {
        id: 'dtab-1',
        slot: 1,
        layoutType: '1x1',
        activePaneId: 'pane-1',
        panes: [
          { id: 'pane-1', symbol: 'BTCUSDT', interval: '15', chartType: 'candles' },
          { id: 'pane-2', symbol: 'ETHUSDT', interval: '60', chartType: 'candles' },
          { id: 'pane-3', symbol: 'SOLUSDT', interval: '240', chartType: 'candles' },
          { id: 'pane-4', symbol: 'XRPUSDT', interval: 'D', chartType: 'candles' },
        ],
      },
      {
        id: 'dtab-2',
        slot: 2,
        layoutType: '2x1',
        activePaneId: 'dtab-2-pane-2',
        panes: [
          { id: 'dtab-2-pane-1', symbol: 'AVAXUSDT', interval: '30', chartType: 'candles' },
          { id: 'dtab-2-pane-2', symbol: 'dogeusdt', interval: '60', chartType: 'candles' },
          { id: 'dtab-2-pane-3', symbol: 'LINKUSDT', interval: '240', chartType: 'candles' },
          { id: 'dtab-2-pane-4', symbol: 'ADAUSDT', interval: 'D', chartType: 'candles' },
        ],
      },
    ],
  });
  assert.ok(normalized);
  assert.equal(normalized.activeSymbol, 'DOGEUSDT');
  assert.equal(normalized.activeInterval, '60');
  assert.equal(normalized.layoutType, '2x1');
});

test('buildCanonicalWorkspaceSig ignores sourceDevice to prevent Desktop/Mobile ping-pong', () => {
  const baseUi = {
    desktopChartState: {
      activeSymbol: 'ETHUSDT',
      activeInterval: '60',
      layoutType: '2x2',
    },
    mobileChartState: {
      activeSymbol: 'SOLUSDT',
      activeInterval: '15',
      layoutType: '1x1',
    },
    watchlists: [{ id: 'list-1', name: 'Main', symbols: ['BTCUSDT', 'ETHUSDT'] }],
  };
  const desktopPayload = {
    activeSymbol: 'ETHUSDT',
    activeInterval: '60' as const,
    layoutType: '2x2' as const,
    watchlistSymbols: ['BTCUSDT', 'ETHUSDT'],
    redFlagSymbols: [],
    uiStateJson: JSON.stringify({ ...baseUi, sourceDevice: 'desktop' }),
  };
  const mobilePayload = {
    ...desktopPayload,
    uiStateJson: JSON.stringify({ ...baseUi, sourceDevice: 'mobile' }),
  };
  assert.equal(buildCanonicalWorkspaceSig(desktopPayload), buildCanonicalWorkspaceSig(mobilePayload));

  const mobileChanged = {
    ...mobilePayload,
    uiStateJson: JSON.stringify({
      ...baseUi,
      sourceDevice: 'mobile',
      mobileChartState: { activeSymbol: 'XRPUSDT', activeInterval: '15', layoutType: '1x1' },
    }),
  };
  assert.notEqual(
    buildCanonicalWorkspaceSig(desktopPayload),
    buildCanonicalWorkspaceSig(mobileChanged)
  );
});

test('buildCanonicalWorkspaceSig canonicalizes drawingTemplates across key/entry order for Desktop-Mobile sync', () => {
  const desktopTemplates = {
    trendline: [
      { name: 'Resistance', settings: { style: { lineColor: '#f43f5e' }, text: { value: 'SSL' } } },
      { name: 'Support', settings: { style: { lineColor: '#10b981' }, text: { value: 'BSL' } } },
    ],
    fibretracement: [
      { name: 'OTE', settings: { props: { reverse: false, levels: [{ ratio: 0.62, enabled: true }] } } },
    ],
  };

  const mobileReorderedTemplates = {
    fibretracement: [
      { name: 'OTE', settings: { props: { levels: [{ enabled: true, ratio: 0.62 }], reverse: false } } },
    ],
    trendline: [
      { name: 'Support', settings: { text: { value: 'BSL' }, style: { lineColor: '#10b981' } } },
      { name: 'Resistance', settings: { text: { value: 'SSL' }, style: { lineColor: '#f43f5e' } } },
    ],
  };

  const base = {
    activeSymbol: 'BTCUSDT',
    activeInterval: '15' as const,
    layoutType: '1x1' as const,
    watchlistSymbols: ['BTCUSDT'],
    redFlagSymbols: [],
  };

  const sigDesktop = buildCanonicalWorkspaceSig({
    ...base,
    uiStateJson: JSON.stringify({ sourceDevice: 'desktop', drawingTemplates: desktopTemplates }),
  });
  const sigMobile = buildCanonicalWorkspaceSig({
    ...base,
    uiStateJson: JSON.stringify({ sourceDevice: 'mobile', drawingTemplates: mobileReorderedTemplates }),
  });
  assert.equal(sigDesktop, sigMobile);

  const sigAfterAdd = buildCanonicalWorkspaceSig({
    ...base,
    uiStateJson: JSON.stringify({
      sourceDevice: 'desktop',
      drawingTemplates: {
        ...desktopTemplates,
        box: [{ name: 'Demand', settings: { style: { fillColor: '#10b98133' } } }],
      },
    }),
  });
  assert.notEqual(sigDesktop, sigAfterAdd);
});

test('buildCanonicalDrawingsSyncSig tracks deletion tombstones deterministically', () => {
  const active = {
    BTCUSDT: { version: 1, drawings: [{ id: 'd1', type: 'trendline' }], updatedAtMs: 1000 },
  };
  const tombstoned = {
    BTCUSDT: { version: 1, drawings: [], updatedAtMs: 2000, deletedAtMs: 2000 },
  };
  const empty = {};
  assert.notEqual(buildCanonicalDrawingsSyncSig(active), buildCanonicalDrawingsSyncSig(tombstoned));
  assert.notEqual(buildCanonicalDrawingsSyncSig(tombstoned), buildCanonicalDrawingsSyncSig(empty));
});

test('buildBoundedDrawingsPayload enforces UTF-8 byte limit and reports included symbols', () => {
  const emoji = '🚀'.repeat(40); // 40 UTF-16 pairs = 80 code units, 160 UTF-8 bytes
  const input = {
    BTCUSDT: { version: 1, drawings: [{ id: 'btc', text: { value: emoji } }], updatedAtMs: 200 },
    ETHUSDT: { version: 1, drawings: [{ id: 'eth', text: { value: emoji } }], updatedAtMs: 100 },
  };
  const res = buildBoundedDrawingsPayload(input, 300);
  const byteLen = new TextEncoder().encode(res.json).byteLength;
  assert.ok(byteLen <= 300, `expected <= 300 UTF-8 bytes, got ${byteLen}`);
  assert.deepEqual(res.includedSymbols, ['BTCUSDT']);
});

test('reconcileCrossDeviceDrawingsMaps preserves local tickers missing from partial remote snapshots and protects dirty edits under clock skew', () => {
  const localMap = {
    BTCUSDT: { version: 1, drawings: [{ id: 'btc-local' }], updatedAtMs: 1000 },
    SOLUSDT: { version: 1, drawings: [{ id: 'sol-dirty' }], updatedAtMs: 1000 },
    XRPUSDT: { version: 1, drawings: [{ id: 'xrp-old' }], updatedAtMs: 1000 },
  };
  const remoteMap = {
    // BTCUSDT intentionally omitted (stale or truncated snapshot)
    ETHUSDT: { version: 1, drawings: [{ id: 'eth-remote' }], updatedAtMs: 5000 },
    SOLUSDT: { version: 1, drawings: [{ id: 'sol-remote' }], updatedAtMs: 9999 },
    XRPUSDT: { version: 1, drawings: [], updatedAtMs: 5000, deletedAtMs: 5000 },
  };

  const res = reconcileCrossDeviceDrawingsMaps({
    localMap,
    remoteMap,
    dirtySymbols: ['SOLUSDT'],
    isInitialHydration: false,
    remoteSnapshotTs: 9999,
    localSnapshotTs: 1000,
    lastSyncedMap: {
      XRPUSDT: { version: 1, drawings: [{ id: 'xrp-old' }], updatedAtMs: 1000 },
    },
  });

  // BTCUSDT preserved (never wiped just because missing from remote)
  assert.deepEqual(res.mergedMap.BTCUSDT?.drawings, [{ id: 'btc-local' }]);
  assert.ok(!res.deletedSymbols.includes('BTCUSDT'));
  // SOLUSDT dirty local edit protected despite newer remote timestamp (clock skew)
  assert.deepEqual(res.mergedMap.SOLUSDT?.drawings, [{ id: 'sol-dirty' }]);
  assert.ok(!res.changedSymbols.includes('SOLUSDT'));
  // ETHUSDT pulled in from remote
  assert.deepEqual(res.mergedMap.ETHUSDT?.drawings, [{ id: 'eth-remote' }]);
  assert.ok(res.changedSymbols.includes('ETHUSDT'));
  // XRPUSDT deleted because remote sent an explicit tombstone and local is clean
  assert.ok(res.deletedSymbols.includes('XRPUSDT'));
  // Merged map must be pushed back so remote receives BTCUSDT + dirty SOLUSDT
  assert.equal(res.shouldPushMergedToRemote, true);
});

test('reconcileCrossDeviceDrawingsMaps blocks stale tombstones, empty non-tombstones, and out-of-order overwrites between Desktop and Mobile', () => {
  // 1) Empty object without deletedAtMs is NOT a deletion tombstone
  const emptyWithoutTombstone = reconcileCrossDeviceDrawingsMaps({
    localMap: {
      BTCUSDT: { version: 1, drawings: [{ id: 'btc-1' }], updatedAtMs: 2000 },
    },
    remoteMap: {
      BTCUSDT: { version: 1, drawings: [], updatedAtMs: 5000 },
    },
    isInitialHydration: false,
    remoteSnapshotTs: 5000,
    localSnapshotTs: 2000,
  });
  assert.deepEqual(emptyWithoutTombstone.mergedMap.BTCUSDT?.drawings, [{ id: 'btc-1' }]);
  assert.deepEqual(emptyWithoutTombstone.deletedSymbols, []);

  // 2) Strictly older remote tombstone on non-initial snapshot must NEVER wipe newer local drawings
  const staleRemoteTombstone = reconcileCrossDeviceDrawingsMaps({
    localMap: {
      SOLUSDT: { version: 1, drawings: [{ id: 'sol-new' }], updatedAtMs: 3000 },
    },
    remoteMap: {
      SOLUSDT: { version: 1, drawings: [], updatedAtMs: 1000, deletedAtMs: 1000 },
    },
    isInitialHydration: false,
    remoteSnapshotTs: 9999, // inflated outer doc timestamp must not trump symbol's own deletedAtMs
    localSnapshotTs: 3000,
  });
  assert.deepEqual(staleRemoteTombstone.mergedMap.SOLUSDT?.drawings, [{ id: 'sol-new' }]);
  assert.deepEqual(staleRemoteTombstone.deletedSymbols, []);
  assert.equal(staleRemoteTombstone.shouldPushMergedToRemote, true);

  // 3) Stale dirty local tombstone (Desktop) must NEVER overwrite strictly newer remote drawings (Mobile)
  const staleDirtyLocalTombstone = reconcileCrossDeviceDrawingsMaps({
    localMap: {
      ETHUSDT: { version: 1, drawings: [], updatedAtMs: 1000, deletedAtMs: 1000 },
    },
    remoteMap: {
      ETHUSDT: { version: 1, drawings: [{ id: 'eth-mobile' }], updatedAtMs: 4000 },
    },
    dirtySymbols: ['ETHUSDT'],
    isInitialHydration: false,
    remoteSnapshotTs: 4000,
    localSnapshotTs: 1000,
  });
  assert.deepEqual(staleDirtyLocalTombstone.mergedMap.ETHUSDT?.drawings, [{ id: 'eth-mobile' }]);
  assert.ok(staleDirtyLocalTombstone.changedSymbols.includes('ETHUSDT'));

  // 4) Clean local drawings with strictly newer timestamp beat out-of-order older remote snapshot
  const olderRemoteOverwrite = reconcileCrossDeviceDrawingsMaps({
    localMap: {
      AVAXUSDT: { version: 1, drawings: [{ id: 'avax-v2' }], updatedAtMs: 5000 },
    },
    remoteMap: {
      AVAXUSDT: { version: 1, drawings: [{ id: 'avax-v1' }], updatedAtMs: 2000 },
    },
    isInitialHydration: false,
    remoteSnapshotTs: 2000,
    localSnapshotTs: 5000,
  });
  assert.deepEqual(olderRemoteOverwrite.mergedMap.AVAXUSDT?.drawings, [{ id: 'avax-v2' }]);
  assert.deepEqual(olderRemoteOverwrite.changedSymbols, []);
  assert.equal(olderRemoteOverwrite.shouldPushMergedToRemote, true);
});

test('AppDatabase persists and returns sourceClientId on user_vela_drawings snapshots', async () => {
  const { AppDatabase } = await import('../db/database.ts');
  const db = new AppDatabase(':memory:');
  try {
    const user = db.createUser('draw-sync@sentinel.test', 'Draw Trader', 'hash');
    const saved = db.saveVelaDrawingsSnapshot(
      user.id,
      JSON.stringify({ BTCUSDT: { version: 1, drawings: [{ id: 'd1' }], updatedAtMs: 1234 } }),
      1234,
      'tab_desktop_abc'
    );
    assert.equal(saved.sourceClientId, 'tab_desktop_abc');

    const loaded = db.getVelaDrawingsSnapshot(user.id);
    assert.ok(loaded);
    assert.equal(loaded.sourceClientId, 'tab_desktop_abc');
    assert.equal(loaded.updatedAt, 1234);

    // Older incoming BTCUSDT (ts 1000) must NOT overwrite newer stored BTCUSDT (ts 1234),
    // while new ETHUSDT (ts 2000) IS added cleanly.
    const merged = db.saveVelaDrawingsSnapshot(
      user.id,
      JSON.stringify({
        BTCUSDT: { version: 1, drawings: [{ id: 'stale' }], updatedAtMs: 1000 },
        ETHUSDT: { version: 1, drawings: [{ id: 'eth1' }], updatedAtMs: 2000 },
      }),
      2000,
      'tab_mobile_xyz'
    );
    const mergedMap = JSON.parse(merged.drawingsBySymbolJson) as Record<
      string,
      { drawings: Array<{ id: string }>; updatedAtMs: number }
    >;
    assert.deepEqual(mergedMap.BTCUSDT?.drawings, [{ id: 'd1' }]);
    assert.deepEqual(mergedMap.ETHUSDT?.drawings, [{ id: 'eth1' }]);

    // Partial payload containing only SOLUSDT must preserve BTCUSDT and ETHUSDT
    const partial = db.saveVelaDrawingsSnapshot(
      user.id,
      JSON.stringify({
        SOLUSDT: { version: 1, drawings: [{ id: 'sol1' }], updatedAtMs: 3000 },
      }),
      3000,
      'tab_desktop_abc'
    );
    const partialMap = JSON.parse(partial.drawingsBySymbolJson) as Record<
      string,
      { drawings: Array<{ id: string }>; updatedAtMs: number }
    >;
    assert.deepEqual(partialMap.BTCUSDT?.drawings, [{ id: 'd1' }]);
    assert.deepEqual(partialMap.ETHUSDT?.drawings, [{ id: 'eth1' }]);
    assert.deepEqual(partialMap.SOLUSDT?.drawings, [{ id: 'sol1' }]);

    // Unstamped incoming BTCUSDT (updatedAtMs missing / 0) and empty non-tombstone ETHUSDT
    // must NOT overwrite existing server drawings.
    const guarded = db.saveVelaDrawingsSnapshot(
      user.id,
      JSON.stringify({
        BTCUSDT: { version: 1, drawings: [{ id: 'unstamped-stale' }] },
        ETHUSDT: { version: 1, drawings: [] },
      }),
      4000,
      'tab_old_client'
    );
    const guardedMap = JSON.parse(guarded.drawingsBySymbolJson) as Record<
      string,
      { drawings: Array<{ id: string }>; updatedAtMs?: number }
    >;
    assert.deepEqual(guardedMap.BTCUSDT?.drawings, [{ id: 'd1' }]);
    assert.deepEqual(guardedMap.ETHUSDT?.drawings, [{ id: 'eth1' }]);
  } finally {
    db.close();
  }
});

test('reconcileCrossDeviceDrawingsMaps protects newer local drawings against unstamped remote entries', () => {
  const res = reconcileCrossDeviceDrawingsMaps({
    localMap: {
      BTCUSDT: { version: 1, drawings: [{ id: 'auto-pos-BTCUSDT-15m-long-1-paper' }], updatedAtMs: 5000 },
    },
    remoteMap: {
      BTCUSDT: { version: 1, drawings: [{ id: 'old-manual' }] },
    },
    isInitialHydration: false,
    remoteSnapshotTs: 2000,
    localSnapshotTs: 5000,
  });
  assert.deepEqual(res.mergedMap.BTCUSDT?.drawings, [{ id: 'auto-pos-BTCUSDT-15m-long-1-paper' }]);
  assert.deepEqual(res.changedSymbols, []);
  assert.equal(res.shouldPushMergedToRemote, true);
});

test('buildBoundedUiStateJson trims bulky UI blobs before dropping paperAccount orders or history', () => {
  const bigTemplates = { fib: 'x'.repeat(2_000) };
  const bigPresets = [{ id: 'p1', blob: 'y'.repeat(2_000) }];
  const bigSmcRules = Array.from({ length: 50 }, (_, i) => ({ id: `r-${i}`, pad: 'z'.repeat(80) }));
  const raw = JSON.stringify({
    activeWatchlistId: 'list-1',
    indicatorPresets: bigPresets,
    drawingTemplates: bigTemplates,
    smcRules: bigSmcRules,
    paperAccount: {
      balanceUsd: 10420.5,
      startingBalanceUsd: 10000,
      positions: [{ id: 'pos-1', symbol: 'BTCUSDT' }],
      orders: [{ id: 'ord-1', symbol: 'ETHUSDT' }],
      history: [{ id: 'hist-1', symbol: 'SOLUSDT', pnlUsd: 420.5 }],
      executions: Array.from({ length: 80 }, (_, i) => ({ id: `ex-${i}`, sym: 'BTCUSDT' })),
      updatedAt: 1_700_000_123_000,
    },
  });

  // Constrain maxChars tightly so bulky UI fields must be shed, while paperAccount survives
  const bounded = buildBoundedUiStateJson(raw, 1_500);
  assert.ok(bounded);
  assert.ok(bounded.length <= 1_500);
  const parsed = JSON.parse(bounded) as {
    indicatorPresets?: unknown;
    drawingTemplates?: unknown;
    paperAccount?: {
      positions?: unknown[];
      orders?: unknown[];
      history?: unknown[];
      balanceUsd?: number;
    };
  };
  assert.equal(parsed.indicatorPresets, undefined);
  assert.equal(parsed.drawingTemplates, undefined);
  assert.ok(parsed.paperAccount);
  assert.equal(parsed.paperAccount.balanceUsd, 10420.5);
  assert.equal(parsed.paperAccount.positions?.length, 1);
  assert.equal(parsed.paperAccount.orders?.length, 1);
  assert.equal(parsed.paperAccount.history?.length, 1);
});

test('buildBoundedUiStateJson keeps newest paper executions when compacting newest-first array', () => {
  const executions = Array.from({ length: 140 }, (_, i) => ({
    id: `exec-newest-${i}`,
    symbol: 'BTCUSDT',
    execTimeMs: 1_700_000_000_000 - i * 1_000,
    pad: 'x'.repeat(20),
  }));
  const raw = JSON.stringify({
    activeWatchlistId: 'list-1',
    paperAccount: {
      balanceUsd: 10000,
      startingBalanceUsd: 10000,
      positions: [],
      orders: [],
      history: [{ id: 'hist-newest-0', symbol: 'BTCUSDT', pnlUsd: 10 }],
      executions,
      updatedAt: 1_700_000_123_000,
    },
  });
  // Force the first compactPaper(100, 100) pass without dropping all executions
  const bounded = buildBoundedUiStateJson(raw, raw.length - 500);
  assert.ok(bounded);
  const parsed = JSON.parse(bounded) as {
    paperAccount?: { executions?: Array<{ id: string }> };
  };
  assert.ok(parsed.paperAccount?.executions && parsed.paperAccount.executions.length > 0);
  assert.equal(parsed.paperAccount.executions[0].id, 'exec-newest-0');
});

test('buildBoundedUiStateJson preserves newest cancelledOrderIds before shedding tombstones', () => {
  const cancelledOrderIds: Record<string, number> = {};
  for (let i = 1; i <= 70; i += 1) {
    cancelledOrderIds[`ord-cancel-${String(i).padStart(2, '0')}`] = 1_700_000_000_000 + i * 1_000;
  }
  const raw = JSON.stringify({
    activeWatchlistId: 'list-1',
    paperAccount: {
      balanceUsd: 10000,
      startingBalanceUsd: 10000,
      positions: [{ id: 'pos-1', symbol: 'BTCUSDT' }],
      orders: [{ id: 'ord-open', symbol: 'ETHUSDT' }],
      history: Array.from({ length: 40 }, (_, i) => ({
        id: `hist-${i}`,
        symbol: 'BTCUSDT',
        pnlUsd: 5,
        pad: 'h'.repeat(10),
      })),
      executions: Array.from({ length: 40 }, (_, i) => ({
        id: `ex-${i}`,
        symbol: 'BTCUSDT',
        pad: 'e'.repeat(15),
      })),
      cancelledOrderIds,
      updatedAt: 1_700_000_200_000,
    },
  });

  // Tight enough to enter the post-executions compaction pass, big enough to retain top 50 tombstones
  const targetMax = 2_800;
  assert.ok(raw.length > targetMax);
  const bounded = buildBoundedUiStateJson(raw, targetMax);
  assert.ok(bounded);
  assert.ok(bounded.length <= targetMax, `expected <= ${targetMax}, got ${bounded.length}`);
  const parsed = JSON.parse(bounded) as {
    paperAccount?: {
      executions?: unknown[];
      history?: unknown[];
      cancelledOrderIds?: Record<string, number>;
    };
  };
  assert.deepEqual(parsed.paperAccount?.executions, []);
  assert.ok(parsed.paperAccount?.cancelledOrderIds);
  const keptIds = Object.keys(parsed.paperAccount.cancelledOrderIds);
  assert.ok(keptIds.length <= 50 && keptIds.length > 0);
  assert.ok('ord-cancel-70' in parsed.paperAccount.cancelledOrderIds);
  assert.ok(!('ord-cancel-01' in parsed.paperAccount.cancelledOrderIds));
});

test('AppDatabase heals legacy 3x duplicate exit executions while preserving distinct part-exit rows', async () => {
  const { AppDatabase } = await import('../db/database.ts');
  const db = new AppDatabase(':memory:');
  try {
    const user = db.createUser('paper-heal@sentinel.test', 'Paper Trader', 'hash');
    const legacyState = {
      balanceUsd: 10208,
      startingBalanceUsd: 10000,
      positions: [],
      orders: [],
      history: [
        {
          id: 'nmr-1',
          symbol: 'NMRUSDT',
          side: 'Buy',
          qty: 1162,
          entryPrice: 8.552,
          exitPrice: 8.731,
          leverage: 10,
          pnlUsd: 208,
          reason: 'take_profit',
          closedAt: 1_700_000_060_000,
        },
      ],
      executions: [
        {
          id: 'nmr-1-exit-1700000060001-1700000060900',
          broker: 'paper',
          symbol: 'NMRUSDT',
          side: 'Sell',
          action: 'exit',
          qty: 1162,
          price: 8.731,
          execTimeMs: 1_700_000_060_001,
          reason: 'take_profit',
          pnlUsd: 208,
        },
        {
          id: 'nmr-1-exit-1700000060000-1700000060500',
          broker: 'paper',
          symbol: 'NMRUSDT',
          side: 'Sell',
          action: 'exit',
          qty: 1162,
          price: 8.731,
          execTimeMs: 1_700_000_060_000,
          reason: 'take_profit',
          pnlUsd: 208,
        },
        {
          id: 'nmr-1-exit-1700000060002',
          broker: 'paper',
          symbol: 'NMRUSDT',
          side: 'Sell',
          action: 'exit',
          qty: 1162,
          price: 8.731,
          execTimeMs: 1_700_000_060_002,
          reason: 'take_profit',
          pnlUsd: 208,
        },
        {
          id: 'nmr-1-part-exit-1700000030000',
          broker: 'paper',
          symbol: 'NMRUSDT',
          side: 'Sell',
          action: 'exit',
          qty: 100,
          price: 8.65,
          execTimeMs: 1_700_000_030_000,
          reason: 'manual',
          pnlUsd: 9.8,
        },
      ],
      updatedAt: 5000,
    };

    // Inject raw legacy row directly to simulate pre-fix SQLite state
    db.db
      .prepare('INSERT INTO user_paper_accounts (user_id, state_json, updated_at) VALUES (?, ?, ?)')
      .run(user.id, JSON.stringify(legacyState), 5000);

    const loaded = db.getPaperAccount(user.id);
    assert.ok(loaded);
    assert.equal(loaded.needsHealing, true);
    assert.equal(loaded.state.executions?.length, 2);
    assert.equal(loaded.state.executions?.[0].id, 'nmr-1-exit');
    assert.equal(loaded.state.executions?.[0].execTimeMs, 1_700_000_060_000);
    assert.equal(loaded.state.executions?.[1].id, 'nmr-1-part-exit-1700000030000');

    // Saving permanently heals SQLite so subsequent reads report clean state
    db.savePaperAccount(user.id, loaded.state, loaded.updatedAt);
    const reloaded = db.getPaperAccount(user.id);
    assert.ok(reloaded);
    assert.equal(reloaded.needsHealing, undefined);
    assert.equal(reloaded.state.executions?.length, 2);
    assert.equal(reloaded.state.executions?.[0].id, 'nmr-1-exit');
  } finally {
    db.close();
  }
});

test('PUT /api/user/paper-account guards stale clients, skips no-op broadcasts, and heals dirty SQLite rows', async () => {
  const express = (await import('express')).default;
  const http = await import('node:http');
  const { AppDatabase } = await import('../db/database.ts');
  const { createUserRouter } = await import('../routes/userRoutes.ts');
  const { signAccessToken } = await import('../auth/authService.ts');

  const db = new AppDatabase(':memory:');
  const user = db.createUser('paper-route@sentinel.test', 'Route Trader', 'hash');
  const broadcasts: Array<{ userId: string; message: { type?: string; updatedAt?: number } }> = [];
  const mockWsHub = {
    sendToUser(targetUserId: string, message: { type?: string; updatedAt?: number }) {
      broadcasts.push({ userId: targetUserId, message });
    },
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/user',
    createUserRouter(
      db,
      undefined as unknown as Parameters<typeof createUserRouter>[1],
      undefined,
      undefined,
      mockWsHub as unknown as Parameters<typeof createUserRouter>[4]
    )
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const token = signAccessToken({ id: user.id, email: user.email });

  try {
    // Seed raw dirty row with 2 duplicate legacy exits
    const dirtyRow = {
      balanceUsd: 10208,
      startingBalanceUsd: 10000,
      positions: [
        {
          id: 'pos-open',
          symbol: 'BTCUSDT',
          side: 'Buy',
          qty: 1,
          entryPrice: 50000,
          leverage: 10,
          takeProfit: 52000,
          stopLoss: 49500,
          stopLossUpdatedAt: 2000,
          openedAt: 1000,
        },
      ],
      orders: [],
      history: [
        {
          id: 'nmr-1',
          symbol: 'NMRUSDT',
          side: 'Buy',
          qty: 1162,
          entryPrice: 8.552,
          exitPrice: 8.731,
          pnlUsd: 208,
          reason: 'take_profit',
          closedAt: 1_700_000_060_000,
        },
      ],
      executions: [
        {
          id: 'nmr-1-exit-1700000060000-1700000060111',
          broker: 'paper',
          symbol: 'NMRUSDT',
          side: 'Sell',
          action: 'exit',
          qty: 1162,
          price: 8.731,
          execTimeMs: 1_700_000_060_000,
          reason: 'take_profit',
          pnlUsd: 208,
        },
        {
          id: 'nmr-1-exit-1700000060000-1700000060999',
          broker: 'paper',
          symbol: 'NMRUSDT',
          side: 'Sell',
          action: 'exit',
          qty: 1162,
          price: 8.731,
          execTimeMs: 1_700_000_060_000,
          reason: 'take_profit',
          pnlUsd: 208,
        },
      ],
      updatedAt: 5000,
    };
    db.db
      .prepare('INSERT INTO user_paper_accounts (user_id, state_json, updated_at) VALUES (?, ?, ?)')
      .run(user.id, JSON.stringify(dirtyRow), 5000);

    // 1) Equivalent clean PUT must heal the dirty SQLite row WITHOUT bumping updatedAt or broadcasting
    const healRes = await fetch(`${baseUrl}/api/user/paper-account`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        sourceClientId: 'tab_a',
        state: {
          ...dirtyRow,
          executions: [
            {
              ...dirtyRow.executions[0],
              id: 'nmr-1-exit',
            },
          ],
          updatedAt: 5000,
        },
      }),
    });
    assert.equal(healRes.status, 200);
    const healBody = (await healRes.json()) as {
      updatedAt: number;
      paperAccount: { executions: Array<{ id: string }> };
    };
    assert.equal(healBody.updatedAt, 5000);
    assert.equal(healBody.paperAccount.executions.length, 1);
    assert.equal(healBody.paperAccount.executions[0].id, 'nmr-1-exit');
    assert.equal(broadcasts.length, 0);
    assert.equal(db.getPaperAccount(user.id)?.needsHealing, undefined);

    // 2) Stale client (updatedAt: 1000 < 5000) with old balance/SL and a duplicate legacy exit + new order:
    //    server balance/SL must win, duplicate exit must collapse, new order must union cleanly
    const staleRes = await fetch(`${baseUrl}/api/user/paper-account`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        sourceClientId: 'stale_mobile',
        state: {
          balanceUsd: 10000,
          startingBalanceUsd: 10000,
          positions: [
            {
              ...dirtyRow.positions[0],
              stopLoss: 48000,
              stopLossUpdatedAt: 1000,
            },
          ],
          orders: [
            {
              id: 'ord-new',
              symbol: 'ETHUSDT',
              side: 'Buy',
              orderType: 'Limit',
              qty: 1,
              price: 2500,
              leverage: 10,
              takeProfit: null,
              stopLoss: null,
              createdAt: 4000,
            },
          ],
          history: dirtyRow.history,
          executions: [dirtyRow.executions[1]],
          updatedAt: 1000,
        },
      }),
    });
    assert.equal(staleRes.status, 200);
    const staleBody = (await staleRes.json()) as {
      updatedAt: number;
      paperAccount: {
        balanceUsd: number;
        positions: Array<{ stopLoss: number }>;
        orders: Array<{ id: string }>;
        executions: Array<{ id: string }>;
      };
    };
    assert.ok(staleBody.updatedAt > 5000);
    assert.equal(staleBody.paperAccount.balanceUsd, 10208);
    assert.equal(staleBody.paperAccount.positions[0].stopLoss, 49500);
    assert.deepEqual(
      staleBody.paperAccount.orders.map((o) => o.id),
      ['ord-new']
    );
    assert.deepEqual(
      staleBody.paperAccount.executions.map((e) => e.id),
      ['nmr-1-exit']
    );
    assert.equal(broadcasts.length, 1);

    // 3) Re-sending the exact stale legacy exit again with no new changes is a strict no-op
    const noopRes = await fetch(`${baseUrl}/api/user/paper-account`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        sourceClientId: 'old_apk',
        state: {
          ...staleBody.paperAccount,
          executions: [
            {
              ...dirtyRow.executions[1],
              id: 'nmr-1-exit-1700000060000-1700000077777',
            },
          ],
          updatedAt: staleBody.updatedAt,
        },
      }),
    });
    assert.equal(noopRes.status, 200);
    const noopBody = (await noopRes.json()) as { updatedAt: number };
    assert.equal(noopBody.updatedAt, staleBody.updatedAt);
    assert.equal(broadcasts.length, 1);

    // 4) Explicit reset stamps monotonic resetAt; stale pre-reset pushes never resurrect old trades
    const resetRes = await fetch(`${baseUrl}/api/user/paper-account`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        sourceClientId: 'mobile_app',
        reset: true,
        state: {
          balanceUsd: 10_000,
          startingBalanceUsd: 10_000,
          positions: [],
          orders: [],
          history: [],
          executions: [],
          updatedAt: 1000,
        },
      }),
    });
    assert.equal(resetRes.status, 200);
    const resetBody = (await resetRes.json()) as {
      updatedAt: number;
      paperAccount: { resetAt?: number; positions: Array<{ id: string }> };
    };
    const resetEpoch1 = resetBody.paperAccount.resetAt ?? 0;
    assert.ok(resetEpoch1 > noopBody.updatedAt);

    // Auto-trade opens a new post-reset position carrying resetEpoch1
    const postResetRes = await fetch(`${baseUrl}/api/user/paper-account`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        sourceClientId: 'mobile_app',
        state: {
          balanceUsd: 10_000,
          startingBalanceUsd: 10_000,
          positions: [
            {
              id: 'new-aster',
              symbol: 'ASTERUSDT',
              side: 'Sell',
              qty: 200,
              entryPrice: 0.3929,
              leverage: 50,
              takeProfit: 0.3813,
              stopLoss: 0.3971,
              openedAt: resetEpoch1 + 1000,
            },
          ],
          orders: [],
          history: [],
          executions: [],
          resetAt: resetEpoch1,
          updatedAt: resetEpoch1 + 1000,
        },
      }),
    });
    assert.equal(postResetRes.status, 200);
    const postResetBody = (await postResetRes.json()) as {
      paperAccount: { resetAt?: number; positions: Array<{ id: string }> };
    };
    assert.equal(postResetBody.paperAccount.resetAt, resetEpoch1);
    assert.deepEqual(postResetBody.paperAccount.positions.map((p) => p.id), ['new-aster']);

    const broadcastsBeforeStale = broadcasts.length;
    // Stale desktop (no resetAt, even with future updatedAt) must be rejected without resurrecting old trades
    const stalePreResetRes = await fetch(`${baseUrl}/api/user/paper-account`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        sourceClientId: 'stale_desktop',
        state: {
          balanceUsd: 9_900,
          startingBalanceUsd: 10_000,
          positions: [
            {
              id: 'old-aster',
              symbol: 'ASTERUSDT',
              side: 'Sell',
              qty: 9585,
              entryPrice: 0.4001,
              leverage: 50,
              takeProfit: 0.3796,
              stopLoss: 0.41,
              openedAt: 1000,
            },
            {
              id: 'old-wld',
              symbol: 'WLDUSDT',
              side: 'Sell',
              qty: 8192,
              entryPrice: 0.2549,
              leverage: 50,
              takeProfit: 0.2305,
              stopLoss: 0.2668,
              openedAt: 1000,
            },
          ],
          orders: [],
          history: [],
          executions: [],
          updatedAt: resetEpoch1 + 999_999,
        },
      }),
    });
    assert.equal(stalePreResetRes.status, 200);
    const stalePreResetBody = (await stalePreResetRes.json()) as {
      paperAccount: { resetAt?: number; positions: Array<{ id: string }> };
    };
    assert.equal(stalePreResetBody.paperAccount.resetAt, resetEpoch1);
    assert.deepEqual(stalePreResetBody.paperAccount.positions.map((p) => p.id), ['new-aster']);
    assert.equal(broadcasts.length, broadcastsBeforeStale);

    // Second explicit reset increments resetAt strictly
    const reset2Res = await fetch(`${baseUrl}/api/user/paper-account`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        sourceClientId: 'mobile_app',
        reset: true,
        state: {
          balanceUsd: 10_000,
          startingBalanceUsd: 10_000,
          positions: [],
          orders: [],
          history: [],
          executions: [],
          updatedAt: 1000,
        },
      }),
    });
    assert.equal(reset2Res.status, 200);
    const reset2Body = (await reset2Res.json()) as {
      paperAccount: { resetAt?: number; positions: Array<{ id: string }> };
    };
    assert.ok((reset2Body.paperAccount.resetAt ?? 0) > resetEpoch1);
    assert.equal(reset2Body.paperAccount.positions.length, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});
