import test from 'node:test';
import assert from 'node:assert/strict';
import type { ChartPaneConfig } from '../../shared/types';
import {
  MAX_DESKTOP_TABS,
  addDesktopTab,
  createInitialDesktopTabs,
  formatTabIntervalLabel,
  formatTabSymbolLabel,
  getTabPrimaryPane,
  parseDesktopTabsStorage,
  removeDesktopTab,
} from './desktopTabs';

const SAMPLE_PANES: ChartPaneConfig[] = [
  { id: 'pane-1', symbol: 'BTCUSDT', interval: '15', chartType: 'candles' },
  { id: 'pane-2', symbol: 'ETHUSDT', interval: '15', chartType: 'candles' },
  { id: 'pane-3', symbol: 'SOLUSDT', interval: '60', chartType: 'candles' },
  { id: 'pane-4', symbol: 'BNBUSDT', interval: '240', chartType: 'candles' },
];

test('formatTabSymbolLabel derives clean base asset names from perp pairs', () => {
  assert.equal(formatTabSymbolLabel('SOLUSDT'), 'SOL');
  assert.equal(formatTabSymbolLabel('ethusdt'), 'ETH');
  assert.equal(formatTabSymbolLabel('BTCUSDT'), 'BTC');
  assert.equal(formatTabSymbolLabel('SUIUSDC'), 'SUI');
  assert.equal(formatTabSymbolLabel('XRP-PERP'), 'XRP');
  assert.equal(formatTabSymbolLabel('1000PEPEUSDT'), '1000PEPE');
  assert.equal(formatTabSymbolLabel(''), 'TAB');
});

test('formatTabIntervalLabel maps Bybit intervals to compact labels', () => {
  assert.equal(formatTabIntervalLabel('15'), '15m');
  assert.equal(formatTabIntervalLabel('60'), '1H');
  assert.equal(formatTabIntervalLabel('240'), '4H');
  assert.equal(formatTabIntervalLabel('D'), '1D');
});

test('addDesktopTab creates up to 4 distinct parallel tabs with unique pane IDs', () => {
  let tabs = createInitialDesktopTabs(SAMPLE_PANES);
  assert.equal(tabs.length, 1);
  assert.equal(getTabPrimaryPane(tabs[0]).symbol, 'BTCUSDT');

  const addedIds = new Set<string>([tabs[0].id]);
  const addedPaneIds = new Set<string>(tabs[0].panes.map((p) => p.id));

  for (let i = 2; i <= MAX_DESKTOP_TABS; i += 1) {
    const res = addDesktopTab(tabs);
    assert.ok(res.addedTab, `Expected tab ${i} to be added`);
    assert.equal(res.tabs.length, i);
    assert.equal(addedIds.has(res.addedTab.id), false);
    addedIds.add(res.addedTab.id);
    for (const p of res.addedTab.panes) {
      assert.equal(addedPaneIds.has(p.id), false, `Duplicate pane id ${p.id}`);
      addedPaneIds.add(p.id);
    }
    tabs = res.tabs;
  }

  // 5th add is rejected cleanly
  const overflow = addDesktopTab(tabs);
  assert.equal(overflow.addedTab, null);
  assert.equal(overflow.tabs.length, MAX_DESKTOP_TABS);
});

test('removeDesktopTab removes target tab, updates active tab safely, and keeps at least 1 tab', () => {
  let tabs = createInitialDesktopTabs(SAMPLE_PANES);
  const r2 = addDesktopTab(tabs);
  tabs = r2.tabs;
  const r3 = addDesktopTab(tabs);
  tabs = r3.tabs;
  assert.equal(tabs.length, 3);

  // Removing active middle tab shifts active to adjacent tab
  const afterRemoveMid = removeDesktopTab(tabs, tabs[1].id, tabs[1].id);
  assert.equal(afterRemoveMid.tabs.length, 2);
  assert.equal(afterRemoveMid.activeTabId, tabs[2].id);

  // Removing inactive tab preserves active tab
  const afterRemoveFirst = removeDesktopTab(
    afterRemoveMid.tabs,
    afterRemoveMid.activeTabId,
    afterRemoveMid.tabs[0].id
  );
  assert.equal(afterRemoveFirst.tabs.length, 1);
  assert.equal(afterRemoveFirst.activeTabId, afterRemoveMid.activeTabId);

  // Removing last remaining tab is a no-op
  const afterRemoveLast = removeDesktopTab(
    afterRemoveFirst.tabs,
    afterRemoveFirst.activeTabId,
    afterRemoveFirst.tabs[0].id
  );
  assert.equal(afterRemoveLast.tabs.length, 1);
  assert.equal(afterRemoveLast.activeTabId, afterRemoveFirst.activeTabId);
});

test('parseDesktopTabsStorage restores valid tabs and falls back safely on malformed JSON', () => {
  const initial = createInitialDesktopTabs(SAMPLE_PANES);
  const { tabs } = addDesktopTab(initial);
  const raw = JSON.stringify({ tabs, activeTabId: tabs[1].id });

  const restored = parseDesktopTabsStorage(raw, SAMPLE_PANES);
  assert.equal(restored.tabs.length, 2);
  assert.equal(restored.activeTabId, tabs[1].id);

  const malformed = parseDesktopTabsStorage('{bad-json', SAMPLE_PANES);
  assert.equal(malformed.tabs.length, 1);
  assert.equal(malformed.activeTabId, malformed.tabs[0].id);
});
