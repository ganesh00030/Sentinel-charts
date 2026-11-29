import test from 'node:test';
import assert from 'node:assert/strict';
import type { AlertLogRecord } from '../../shared/types.ts';
import {
  EMPTY_MUTED_ALERT_FILTERS,
  extractEventIdsFromAlertLog,
  formatAlertToastDisplay,
  isAlertLogMuted,
  muteAlertEvent,
  muteAlertRule,
  unmuteAlertEvent,
  unmuteAlertRule,
} from '../../src/lib/alertToastFilters.ts';

test('alertToastFilters mutes and unmutes specific alert rules and event types accurately', () => {
  const smcLog: AlertLogRecord = {
    id: 'log-1',
    alertId: 'rule-fvg',
    ruleIds: ['rule-fvg'],
    ruleName: 'FVG taps on HTFs',
    symbol: 'ETCUSDT',
    symbols: ['ADAUSDT', 'ETCUSDT', 'LINKUSDT'],
    timeframe: '1W',
    direction: 'bearish',
    eventIds: ['fvg_tap'],
    triggerPrice: 25.4,
    message: '1W FVG tap Bearish · ADAUSDT, ETCUSDT, LINKUSDT [FVG taps on HTFs]',
    deliveredChannels: ['in_app', 'telegram'],
    triggeredAt: '2026-11-29T06:00:00.000Z',
    closeTimeMs: Date.UTC(2026, 10, 29, 6, 0, 0),
  };

  assert.equal(isAlertLogMuted(smcLog, EMPTY_MUTED_ALERT_FILTERS), false);

  // Mute specific rule
  const mutedByRule = muteAlertRule(EMPTY_MUTED_ALERT_FILTERS, 'rule-fvg', 'FVG taps on HTFs');
  assert.equal(isAlertLogMuted(smcLog, mutedByRule), true);
  assert.equal(mutedByRule.ruleLabels['rule-fvg'], 'FVG taps on HTFs');

  const unmutedRule = unmuteAlertRule(mutedByRule, 'rule-fvg');
  assert.equal(isAlertLogMuted(smcLog, unmutedRule), false);

  // Mute specific event type
  const mutedByEvent = muteAlertEvent(EMPTY_MUTED_ALERT_FILTERS, 'fvg_tap');
  assert.equal(isAlertLogMuted(smcLog, mutedByEvent), true);

  // Different event type remains unmuted
  const chochLog: AlertLogRecord = {
    ...smcLog,
    id: 'log-2',
    alertId: 'rule-choch',
    ruleIds: ['rule-choch'],
    eventIds: ['internal_choch'],
  };
  assert.equal(isAlertLogMuted(chochLog, mutedByEvent), false);

  const unmutedEvent = unmuteAlertEvent(mutedByEvent, 'fvg_tap');
  assert.equal(isAlertLogMuted(smcLog, unmutedEvent), false);
});

test('formatAlertToastDisplay renders SMC_bot grouped headers and extracts legacy event IDs cleanly', () => {
  const groupedLog: AlertLogRecord = {
    id: 'log-g1',
    alertId: 'rule-1',
    ruleIds: ['rule-1'],
    ruleName: 'WD41 C/B',
    symbol: 'HYPEUSDT',
    symbols: ['HYPEUSDT', 'LINKUSDT', 'WLDUSDT'],
    timeframe: '1H',
    direction: 'bullish',
    eventIds: ['internal_choch'],
    triggerPrice: 28.1,
    message: '1H Internal CHoCH Bullish · HYPEUSDT, LINKUSDT, WLDUSDT [WD41 C/B]',
    deliveredChannels: ['in_app', 'telegram'],
    triggeredAt: '2026-11-29T06:00:00.000Z',
    closeTimeMs: Date.UTC(2026, 10, 29, 6, 0, 0),
  };

  const view = formatAlertToastDisplay(groupedLog);
  assert.equal(view.kind, 'bullish');
  assert.equal(view.headerTitle, '# H1 Internal CHoCH Bullish:');
  assert.equal(view.tfShort, '1H');
  assert.deepEqual(view.pairs, ['HYPEUSDT', 'LINKUSDT', 'WLDUSDT']);
  assert.equal(view.ruleDisplayName, 'WD41 C/B');

  const legacyPriceLog: AlertLogRecord = {
    id: 'log-p1',
    alertId: 'price-1',
    symbol: 'BTCUSDT',
    triggerPrice: 98500,
    message: 'BTCUSDT (15m) · Price Cross Above @ 98500',
    deliveredChannels: ['in_app'],
    triggeredAt: '2026-11-29T06:00:00.000Z',
  };
  assert.deepEqual(extractEventIdsFromAlertLog(legacyPriceLog), ['price_above']);
  const priceView = formatAlertToastDisplay(legacyPriceLog);
  assert.equal(priceView.kind, 'price');
  assert.equal(priceView.headerTitle, 'Price alert: BTCUSDT.P');
});
