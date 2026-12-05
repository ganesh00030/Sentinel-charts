import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CRYPTOCAP_USDTD_INSTRUMENT,
  CRYPTOCAP_USDTD_SYMBOL,
  formatDisplaySymbol,
  isCryptocapUsdtD,
} from '../../shared/types.ts';
import {
  isCryptocapTopic,
  isValidBybitTopic,
  isValidSymbol,
  normalizeSymbol,
  parseKlineTopic,
} from '../bybit/parser.ts';
import net from 'node:net';
import WebSocket from 'ws';
import {
  CryptocapUsdtDFeed,
  decodeTradingViewFrames,
  encodeTradingViewPacket,
  parseTradingViewBars,
  safeCloseWebSocket,
  scannerRowToTicker,
  toTradingViewInterval,
} from '../market/cryptocapFeed.ts';
import {
  formatTabSymbolLabel,
  parseDesktopTabsStorage,
} from '../../src/lib/desktopTabs';
import {
  DEFAULT_DESKTOP_SHORTCUTS_CONFIG,
  findShortcutConflict,
  formatShortcutCombo,
  matchesShortcutEvent,
  parseDesktopShortcutsConfig,
} from '../../src/lib/desktopShortcuts';

test('CRYPTOCAP:USDT.D shared metadata & helpers match Symbol Info specification', () => {
  assert.equal(CRYPTOCAP_USDTD_SYMBOL, 'CRYPTOCAP:USDT.D');
  assert.equal(CRYPTOCAP_USDTD_INSTRUMENT.priceScale, 3);
  assert.equal(CRYPTOCAP_USDTD_INSTRUMENT.tickSize, 0.001);
  assert.equal(CRYPTOCAP_USDTD_INSTRUMENT.exchange, 'CRYPTOCAP');
  assert.equal(CRYPTOCAP_USDTD_INSTRUMENT.instrumentType, 'Index crypto');
  assert.equal(CRYPTOCAP_USDTD_INSTRUMENT.measure, 'Percent');
  assert.equal(CRYPTOCAP_USDTD_INSTRUMENT.contractType, 'IndexCrypto');
  assert.equal(CRYPTOCAP_USDTD_INSTRUMENT.fullName, 'Market Cap USDT Dominance, %');

  assert.equal(isCryptocapUsdtD('CRYPTOCAP:USDT.D'), true);
  assert.equal(isCryptocapUsdtD('usdt.d'), true);
  assert.equal(isCryptocapUsdtD('BTCUSDT'), false);
  assert.equal(isCryptocapUsdtD('CRYPTOCAP:BTC.D'), false);

  assert.equal(formatDisplaySymbol('CRYPTOCAP:USDT.D'), 'USDT.D');
  assert.equal(formatDisplaySymbol('BTCUSDT'), 'BTCUSDT');
});

test('Bybit parser cleanly isolates and validates CRYPTOCAP:USDT.D topics', () => {
  assert.equal(isValidSymbol('CRYPTOCAP:USDT.D'), true);
  assert.equal(isValidSymbol('CRYPTOCAP:BTC.D'), false);
  assert.equal(normalizeSymbol('usdt.d'), 'CRYPTOCAP:USDT.D');
  assert.equal(normalizeSymbol('cryptocap:usdt.d'), 'CRYPTOCAP:USDT.D');

  assert.equal(isValidBybitTopic('kline.15.CRYPTOCAP:USDT.D'), true);
  assert.equal(isValidBybitTopic('tickers.CRYPTOCAP:USDT.D'), true);
  assert.equal(isValidBybitTopic('kline.60.CRYPTOCAP:BTC.D'), false);

  assert.deepEqual(parseKlineTopic('kline.240.CRYPTOCAP:USDT.D'), {
    interval: '240',
    symbol: 'CRYPTOCAP:USDT.D',
  });
  assert.equal(isCryptocapTopic('kline.15.CRYPTOCAP:USDT.D'), true);
  assert.equal(isCryptocapTopic('tickers.CRYPTOCAP:USDT.D'), true);
  assert.equal(isCryptocapTopic('kline.15.BTCUSDT'), false);
});

test('TradingView framing, interval mapping, bars, and scanner conversion work cleanly', () => {
  assert.equal(toTradingViewInterval('15'), '15');
  assert.equal(toTradingViewInterval('D'), '1D');
  assert.equal(toTradingViewInterval('W'), '1W');
  assert.equal(toTradingViewInterval('M'), '1M');

  const packet = encodeTradingViewPacket('quote_add_symbols', ['qs_1', CRYPTOCAP_USDTD_SYMBOL]);
  const decoded = decodeTradingViewFrames(`${packet}~m~5~m~hello`);
  assert.equal(decoded.frames.length, 2);
  assert.equal(decoded.remainder, '');

  const partial = decodeTradingViewFrames('~m~10~m~abc');
  assert.equal(partial.frames.length, 0);
  assert.equal(partial.remainder, '~m~10~m~abc');

  const bars = parseTradingViewBars([
    { i: 1, v: [1733300400, 4.12, 4.18, 4.10, 4.165, 0] },
    { i: 0, v: [1733299500, 4.10, 4.15, 4.09, 4.12, 0] },
  ]);
  assert.equal(bars.length, 2);
  assert.equal(bars[0].time, 1733299500);
  assert.equal(bars[1].close, 4.165);

  const ticker = scannerRowToTicker(['USDT.D', 'Market Cap USDT Dominance, %', 4.321, 4.2, 4.4, 4.15, 2.5, 0.105, 0]);
  assert.ok(ticker);
  assert.equal(ticker.symbol, CRYPTOCAP_USDTD_SYMBOL);
  assert.equal(ticker.lastPrice, 4.321);
  assert.equal(ticker.price24hPcnt, 0.025);
});

test('Desktop tabs support USDT.D label and valid per-tab maximizedPaneId persistence', () => {
  assert.equal(formatTabSymbolLabel('CRYPTOCAP:USDT.D'), 'USDT.D');
  assert.equal(formatTabSymbolLabel('BTCUSDT'), 'BTC');

  const fallbackPanes = [
    { id: 'pane-1', symbol: 'BTCUSDT', interval: '15' as const, chartType: 'candles' as const },
    { id: 'pane-2', symbol: 'ETHUSDT', interval: '15' as const, chartType: 'candles' as const },
    { id: 'pane-3', symbol: 'SOLUSDT', interval: '60' as const, chartType: 'candles' as const },
    { id: 'pane-4', symbol: 'CRYPTOCAP:USDT.D', interval: '240' as const, chartType: 'candles' as const },
  ];

  const stored = JSON.stringify({
    activeTabId: 'dtab-1',
    tabs: [
      {
        id: 'dtab-1',
        slot: 1,
        layoutType: '2x2',
        panes: fallbackPanes,
        activePaneId: 'pane-2',
        maximizedPaneId: 'pane-2',
      },
      {
        id: 'dtab-2',
        slot: 2,
        layoutType: '1x1',
        panes: fallbackPanes.map((p, idx) => ({ ...p, id: `dtab-2-pane-${idx + 1}` })),
        activePaneId: 'dtab-2-pane-1',
        maximizedPaneId: 'dtab-2-pane-1',
      },
    ],
  });

  const parsed = parseDesktopTabsStorage(stored, fallbackPanes);
  assert.equal(parsed.tabs[0].maximizedPaneId, 'pane-2');
  assert.equal(parsed.tabs[1].maximizedPaneId, null);
});

test('Desktop shortcuts match Shift+Digit codes, Alt combos, conflicts, and config parsing', () => {
  assert.equal(
    matchesShortcutEvent(
      { key: 'm', code: 'KeyM', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false },
      'Alt+M'
    ),
    true
  );

  // macOS Option+M produces 'µ' in e.key while physical code remains KeyM
  assert.equal(
    matchesShortcutEvent(
      { key: 'µ', code: 'KeyM', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false },
      'Alt+M'
    ),
    true
  );

  // Shift+2 produces '@' in e.key while physical code remains Digit2
  assert.equal(
    matchesShortcutEvent(
      { key: '@', code: 'Digit2', altKey: true, ctrlKey: false, metaKey: false, shiftKey: true },
      'Alt+Shift+2'
    ),
    true
  );

  assert.equal(formatShortcutCombo('Alt+M'), 'Alt + M');
  assert.equal(formatShortcutCombo('Escape'), 'Esc');
  assert.equal(formatShortcutCombo(''), 'Unbound');

  const drawingConflict = findShortcutConflict(
    DEFAULT_DESKTOP_SHORTCUTS_CONFIG.bindings,
    'toggleMaximizePane',
    'Alt+H'
  );
  assert.deepEqual(drawingConflict, { type: 'drawing', label: 'Horizontal Line' });

  const parsed = parseDesktopShortcutsConfig(
    JSON.stringify({
      bindings: { toggleMaximizePane: 'ctrl+shift+m' },
      options: { singleKeyPanelMode: true },
    })
  );
  assert.equal(parsed.bindings.toggleMaximizePane, 'Ctrl+Shift+M');
  assert.equal(parsed.options.singleKeyPanelMode, true);
  assert.equal(parsed.options.doubleClickHudToMaximize, true);

  // macOS Option+P produces 'π' while physical code is KeyP — drawing hotkey must still match
  assert.equal(
    matchesShortcutEvent(
      { key: 'π', code: 'KeyP', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false },
      'Alt+P'
    ),
    true
  );

  // Slash & Shift+? shortcuts match cleanly via physical code
  assert.equal(
    matchesShortcutEvent(
      { key: '/', code: 'Slash', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false },
      '/'
    ),
    true
  );
  assert.equal(
    matchesShortcutEvent(
      { key: '?', code: 'Slash', altKey: false, ctrlKey: false, metaKey: false, shiftKey: true },
      'Shift+?'
    ),
    true
  );

  // Alt+NumpadEnter & Tab match panel shortcuts cleanly
  assert.equal(
    matchesShortcutEvent(
      { key: 'Enter', code: 'NumpadEnter', altKey: true, ctrlKey: false, metaKey: false, shiftKey: false },
      'Alt+Enter'
    ),
    true
  );
  assert.equal(
    matchesShortcutEvent(
      { key: 'Tab', code: 'Tab', altKey: false, ctrlKey: false, metaKey: false, shiftKey: false },
      'Tab'
    ),
    true
  );
});

test('safeCloseWebSocket and CryptocapUsdtDFeed teardown while CONNECTING do not crash with unhandled error', async () => {
  // Open a local TCP server that accepts connections without completing the WS HTTP upgrade,
  // keeping the client socket in WebSocket.CONNECTING until closed.
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');

  try {
    const ws = new WebSocket(`ws://127.0.0.1:${address.port}`);
    assert.equal(ws.readyState, WebSocket.CONNECTING);
    safeCloseWebSocket(ws);

    const feed = new CryptocapUsdtDFeed();
    feed.syncDesiredTopics([`tickers.${CRYPTOCAP_USDTD_SYMBOL}`]);
    feed.syncDesiredTopics([]);
    feed.dispose();

    // Yield to nextTick and I/O timers so async abortHandshake error events flush cleanly
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

