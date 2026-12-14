import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_CHART_SETTINGS,
  mergeChartSettings,
  type ChartAlertSettings,
} from '../../shared/types.ts';
import {
  ALERT_CHIME_SOUND_OPTIONS,
  classifyAlertSoundSource,
  maybePlayAlertChimeForLog,
  shouldPlayAlertChimeForLog,
} from '../../src/lib/alertAudio.ts';

test('mergeChartSettings preserves backward compatibility and clamps alert chime preferences', () => {
  assert.equal(DEFAULT_CHART_SETTINGS.alerts.alertChimeEnabled, true);
  assert.equal(DEFAULT_CHART_SETTINGS.alerts.alertChimeSound, 'sentinel_chime');
  assert.equal(DEFAULT_CHART_SETTINGS.alerts.alertSoundVolume, 75);
  assert.equal(DEFAULT_CHART_SETTINGS.alerts.alertChimeUserAlerts, true);
  assert.equal(DEFAULT_CHART_SETTINGS.alerts.alertChimeSmcAlerts, true);

  const legacy = mergeChartSettings({
    alerts: {
      showAlertLines: false,
      onlyActiveAlerts: false,
      alertSoundVolume: 140,
      autoHideToasts: false,
    } as ChartAlertSettings,
  });
  assert.equal(legacy.alerts.showAlertLines, false);
  assert.equal(legacy.alerts.alertSoundVolume, 100);
  assert.equal(legacy.alerts.alertChimeEnabled, true);
  assert.equal(legacy.alerts.alertChimeSound, 'sentinel_chime');
  assert.equal(legacy.alerts.alertChimeUserAlerts, true);
  assert.equal(legacy.alerts.alertChimeSmcAlerts, true);

  const invalidSound = mergeChartSettings({
    alerts: {
      ...DEFAULT_CHART_SETTINGS.alerts,
      alertChimeSound: 'invalid_tone' as ChartAlertSettings['alertChimeSound'],
      alertSoundVolume: -15,
    },
  });
  assert.equal(invalidSound.alerts.alertChimeSound, 'sentinel_chime');
  assert.equal(invalidSound.alerts.alertSoundVolume, 0);
  assert.ok(ALERT_CHIME_SOUND_OPTIONS.some((o) => o.id === 'triple_pulse'));
});

test('classifyAlertSoundSource and shouldPlayAlertChimeForLog filter user alerts, SMC Sentinel alerts, and fills', () => {
  const userPriceLog = {
    alertId: 'alert-price-1',
    ruleIds: undefined,
    eventIds: undefined,
  };
  const smcRuleLog = {
    alertId: 'smc_event_170000',
    ruleIds: ['4jxbizwm'],
    eventIds: ['internal_ob_tap_cisd'],
  };
  const orderFillLog = {
    alertId: 'order_filled',
    ruleIds: ['ord-123'],
    eventIds: undefined,
  };

  assert.equal(classifyAlertSoundSource(userPriceLog), 'user');
  assert.equal(classifyAlertSoundSource(smcRuleLog), 'smc');
  assert.equal(classifyAlertSoundSource(orderFillLog), 'order_fill');

  const allOn = DEFAULT_CHART_SETTINGS.alerts;
  assert.equal(shouldPlayAlertChimeForLog(userPriceLog, allOn), true);
  assert.equal(shouldPlayAlertChimeForLog(smcRuleLog, allOn), true);
  assert.equal(shouldPlayAlertChimeForLog(orderFillLog, allOn), false);

  // Selective scope toggles
  assert.equal(
    shouldPlayAlertChimeForLog(userPriceLog, { ...allOn, alertChimeUserAlerts: false }),
    false
  );
  assert.equal(
    shouldPlayAlertChimeForLog(smcRuleLog, { ...allOn, alertChimeUserAlerts: false }),
    true
  );
  assert.equal(
    shouldPlayAlertChimeForLog(smcRuleLog, { ...allOn, alertChimeSmcAlerts: false }),
    false
  );
  assert.equal(
    shouldPlayAlertChimeForLog(userPriceLog, { ...allOn, alertChimeSmcAlerts: false }),
    true
  );

  // Master mute / none tone / zero volume
  assert.equal(
    shouldPlayAlertChimeForLog(userPriceLog, { ...allOn, alertChimeEnabled: false }),
    false
  );
  assert.equal(
    shouldPlayAlertChimeForLog(smcRuleLog, { ...allOn, alertChimeSound: 'none' }),
    false
  );
  assert.equal(
    shouldPlayAlertChimeForLog(smcRuleLog, { ...allOn, alertSoundVolume: 0 }),
    false
  );
});

test('maybePlayAlertChimeForLog synthesizes audio notes and deduplicates duplicate alert log IDs', async () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  let oscillatorStarts = 0;

  class FakeAudioParam {
    setValueAtTime(): void {}
    linearRampToValueAtTime(): void {}
    exponentialRampToValueAtTime(): void {}
  }

  class FakeGainNode {
    gain = new FakeAudioParam();
    connect(): void {}
  }

  class FakeOscillatorNode {
    type: OscillatorType = 'sine';
    frequency = new FakeAudioParam();
    connect(): void {}
    start(): void {
      oscillatorStarts += 1;
    }
    stop(): void {}
  }

  class FakeAudioContext {
    state: AudioContextState = 'running';
    currentTime = 0;
    destination = {};
    async resume(): Promise<void> {
      this.state = 'running';
    }
    createGain(): GainNode {
      return new FakeGainNode() as unknown as GainNode;
    }
    createOscillator(): OscillatorNode {
      return new FakeOscillatorNode() as unknown as OscillatorNode;
    }
  }

  (globalThis as { window?: unknown }).window = {
    AudioContext: FakeAudioContext,
  };

  try {
    const smcLog = {
      id: `smc-chime-test-${Date.now()}`,
      alertId: 'smc_event_test_1',
      ruleIds: ['4jxbizwm'],
      eventIds: ['internal_ob_tap_cisd'],
      message: 'BTCUSDT OB Tap CISD',
    };

    const firstPlayed = await maybePlayAlertChimeForLog(smcLog, DEFAULT_CHART_SETTINGS.alerts);
    assert.equal(firstPlayed, true);
    assert.ok(oscillatorStarts > 0, 'Expected oscillators to trigger for chime playback');

    const prevCount = oscillatorStarts;
    const duplicatePlayed = await maybePlayAlertChimeForLog(smcLog, DEFAULT_CHART_SETTINGS.alerts);
    assert.equal(duplicatePlayed, false, 'Same log ID must not chime twice');
    assert.equal(oscillatorStarts, prevCount);

    // Manual [TEST] alert bypasses burst cooldown for responsive preview
    const manualUserTestLog = {
      id: `user-chime-test-${Date.now()}`,
      alertId: 'alert-user-1',
      message: '[TEST] BTCUSDT (15m) · Price Cross Above',
    };
    const manualPlayed = await maybePlayAlertChimeForLog(
      manualUserTestLog,
      { ...DEFAULT_CHART_SETTINGS.alerts, alertChimeSound: 'triple_pulse' }
    );
    assert.equal(manualPlayed, true);
    assert.equal(oscillatorStarts, prevCount + 4);
  } finally {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
});
