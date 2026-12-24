import test from 'node:test';
import assert from 'node:assert/strict';
import type { BybitKline } from '../../shared/types.ts';
import {
  DEFAULT_VOLUME_BUBBLES_CONFIG,
  VOLUME_BUBBLE_COLOR_PRESETS,
  computeVolumeBubbles,
  formatVolumeBubbleNum,
  formatVolumeBubbleRatio,
  normalizeVolumeBubblesConfig,
  percentileLinearInterpolationWindow,
  resolveVolumeBubbleColors,
  resolveVolumeBubbleLtfInterval,
} from './volumeBubbles.ts';

function makeBar(
  time: number,
  open: number,
  high: number,
  low: number,
  close: number,
  volume: number
): BybitKline {
  return {
    time,
    startTimeMs: time * 1000,
    open,
    high,
    low,
    close,
    volume,
    turnover: volume * close,
  };
}

test('resolveVolumeBubbleLtfInterval matches Pine auto rules and custom override', () => {
  assert.equal(resolveVolumeBubbleLtfInterval('1'), null);
  assert.equal(resolveVolumeBubbleLtfInterval('3'), '1');
  assert.equal(resolveVolumeBubbleLtfInterval('5'), '1');
  assert.equal(resolveVolumeBubbleLtfInterval('60'), '1');
  assert.equal(resolveVolumeBubbleLtfInterval('240'), '1');
  assert.equal(resolveVolumeBubbleLtfInterval('D'), '5');
  assert.equal(resolveVolumeBubbleLtfInterval('W'), '60');
  assert.equal(resolveVolumeBubbleLtfInterval('M'), '60');

  // Custom override applies when strictly lower than chart interval
  assert.equal(resolveVolumeBubbleLtfInterval('240', { useCustomTF: true, customTF: '15' }), '15');
  // Custom override ignored when >= chart interval -> falls back to auto
  assert.equal(resolveVolumeBubbleLtfInterval('60', { useCustomTF: true, customTF: '60' }), '1');
  assert.equal(resolveVolumeBubbleLtfInterval('15', { useCustomTF: true, customTF: '60' }), '1');
});

test('formatVolumeBubbleNum and formatVolumeBubbleRatio match Pine f_formatNum', () => {
  assert.equal(formatVolumeBubbleNum(0), '0');
  assert.equal(formatVolumeBubbleNum(425.7), '426');
  assert.equal(formatVolumeBubbleNum(1500), '1.5K');
  assert.equal(formatVolumeBubbleNum(-12340), '-12.34K');
  assert.equal(formatVolumeBubbleNum(2_500_000), '2.5M');
  assert.equal(formatVolumeBubbleNum(3_456_000_000), '3.46B');
  assert.equal(formatVolumeBubbleRatio(2.5), '2.5x');
  assert.equal(formatVolumeBubbleRatio(3.0), '3x');
});

test('percentileLinearInterpolationWindow matches Pine ta.percentile_linear_interpolation', () => {
  const arr = [10, 20, 30, 40, 50];
  assert.ok(Number.isNaN(percentileLinearInterpolationWindow(arr, 2, 5, 50)));
  assert.equal(percentileLinearInterpolationWindow(arr, 4, 5, 0), 10);
  assert.equal(percentileLinearInterpolationWindow(arr, 4, 5, 50), 30);
  assert.equal(percentileLinearInterpolationWindow(arr, 4, 5, 75), 40);
  assert.equal(percentileLinearInterpolationWindow(arr, 4, 5, 90), 46);
  assert.equal(percentileLinearInterpolationWindow(arr, 4, 5, 100), 50);
});

test('normalizeVolumeBubblesConfig sanitizes inputs and resolves color presets', () => {
  const def = normalizeVolumeBubblesConfig(null);
  assert.deepEqual(def, DEFAULT_VOLUME_BUBBLES_CONFIG);

  const norm = normalizeVolumeBubblesConfig({
    enabled: true,
    smallPct: 120,
    mediumPct: 0,
    shortLen: 1,
    longLen: 5000,
    buyTransparency: 99,
    colorPreset: 'aqua',
    buyColor: 'bad-color',
    labelContent: 'vol_delta',
  });
  assert.equal(norm.enabled, true);
  assert.equal(norm.smallPct, 100);
  assert.equal(norm.mediumPct, 1);
  assert.equal(norm.shortLen, 2);
  assert.equal(norm.longLen, 1000);
  assert.equal(norm.buyTransparency, 95);
  assert.equal(norm.buyColor, DEFAULT_VOLUME_BUBBLES_CONFIG.buyColor);
  assert.equal(norm.labelContent, 'vol_delta');

  const resolvedAqua = resolveVolumeBubbleColors(norm);
  assert.deepEqual(resolvedAqua, VOLUME_BUBBLE_COLOR_PRESETS.aqua);
});

test('computeVolumeBubbles detects zero-volume symbols with noVolumeData warning', () => {
  const klines = Array.from({ length: 120 }, (_, i) =>
    makeBar(1700000000 + i * 300, 100, 101, 99, 100.5, 0)
  );
  const res = computeVolumeBubbles({
    chartKlines: klines,
    ltfKlines: [],
    chartInterval: '5',
    config: { ...DEFAULT_VOLUME_BUBBLES_CONFIG, enabled: true },
  });
  assert.equal(res.noVolumeData, true);
  assert.equal(res.bubbles.length, 0);
});

test('computeVolumeBubbles detects consensus tiers, classifies buy/sell/mixed, and anchors sell at high & buy/mixed at low', () => {
  // 120 5-minute bars; bars 0..116 have gentle increasing baseline volume 100..216
  // bar 117: huge bullish spike with positive LTF delta -> BIG BUY at low
  // bar 118: huge bearish spike with negative LTF delta -> BIG SELL at high
  // bar 119: huge bullish candle BUT negative LTF delta -> BIG MIXED at low in 'both' mode
  const chartKlines: BybitKline[] = [];
  const ltfKlines: BybitKline[] = [];
  const baseTime = 1700000000;

  for (let i = 0; i < 120; i += 1) {
    const t = baseTime + i * 300;
    const vol = i < 117 ? 100 + (i % 20) : 5000 + (i - 116) * 500;
    const isBear = i === 118;
    const open = 100;
    const close = isBear ? 98 : 102;
    const high = 105;
    const low = 95;
    chartKlines.push(makeBar(t, open, high, low, close, vol));

    // 5 one-minute intrabars
    const intrabarVol = vol / 5;
    for (let m = 0; m < 5; m += 1) {
      const lt = t + m * 60;
      const intrabarBear = i === 118 || i === 119 ? m < 4 : m === 4;
      ltfKlines.push(
        makeBar(
          lt,
          100,
          101,
          99,
          intrabarBear ? 99.5 : 100.5,
          intrabarVol
        )
      );
    }
  }

  const res = computeVolumeBubbles({
    chartKlines,
    ltfKlines,
    chartInterval: '5',
    config: {
      ...DEFAULT_VOLUME_BUBBLES_CONFIG,
      enabled: true,
      detectMethod: 'volume_and_delta',
      classifyMode: 'both',
      consensusMode: 'all',
      labelContent: 'vol_delta',
    },
  });

  assert.equal(res.noVolumeData, false);
  assert.equal(res.anyDeltaAvailable, true);

  const b117 = res.bubbles.find((b) => b.time === baseTime + 117 * 300);
  const b118 = res.bubbles.find((b) => b.time === baseTime + 118 * 300);
  const b119 = res.bubbles.find((b) => b.time === baseTime + 119 * 300);

  assert.ok(b117, 'bar 117 should produce a bubble');
  assert.equal(b117.level, 'big');
  assert.equal(b117.side, 'buy');
  assert.equal(b117.price, 95); // low
  assert.ok(b117.netDelta > 0);
  assert.equal(b117.labelLines.length, 2);

  assert.ok(b118, 'bar 118 should produce a bubble');
  assert.equal(b118.level, 'big');
  assert.equal(b118.side, 'sell');
  assert.equal(b118.price, 105); // high
  assert.ok(b118.netDelta < 0);

  assert.ok(b119, 'bar 119 should produce a bubble');
  assert.equal(b119.level, 'big');
  assert.equal(b119.side, 'mixed'); // bull candle + negative delta
  assert.equal(b119.price, 95); // low
});

test('computeVolumeBubbles falls back to volume_only and candle direction when LTF delta is unavailable', () => {
  const baseTime = 1700000000;
  const chartKlines: BybitKline[] = [];
  for (let i = 0; i < 60; i += 1) {
    const vol = i === 59 ? 5000 : 100 + (i % 10);
    chartKlines.push(makeBar(baseTime + i * 60, 100, 104, 96, i === 59 ? 98 : 101, vol));
  }

  const res = computeVolumeBubbles({
    chartKlines,
    ltfKlines: [],
    chartInterval: '1',
    config: {
      ...DEFAULT_VOLUME_BUBBLES_CONFIG,
      enabled: true,
      detectMethod: 'delta_only',
      classifyMode: 'delta',
      consensusMode: 'any',
      shortLen: 10,
      midLen: 20,
      longLen: 40,
      labelContent: 'delta',
    },
  });

  const last = res.bubbles.find((b) => b.time === baseTime + 59 * 60);
  assert.ok(last, 'should fall back to volume_only on 1m chart');
  assert.equal(last.deltaAvailable, false);
  assert.equal(last.effectiveMethod, 'volume_only');
  assert.equal(last.side, 'sell'); // candle direction fallback
  assert.equal(last.price, 104); // sell at high
  assert.deepEqual(last.labelLines, ['5K']); // falls back to formatted volume
});

test('computeVolumeBubbles respects showSmall/showMedium/showBig visibility toggles', () => {
  const baseTime = 1700000000;
  const chartKlines: BybitKline[] = [];
  for (let i = 0; i < 110; i += 1) {
    const vol = i === 109 ? 5000 : 100 + (i % 20);
    chartKlines.push(makeBar(baseTime + i * 300, 100, 105, 95, 102, vol));
  }

  const hiddenBig = computeVolumeBubbles({
    chartKlines,
    ltfKlines: [],
    chartInterval: '5',
    config: {
      ...DEFAULT_VOLUME_BUBBLES_CONFIG,
      enabled: true,
      showBig: false,
      showMedium: true,
      showSmall: true,
    },
  });
  assert.equal(
    hiddenBig.bubbles.some((b) => b.time === baseTime + 109 * 300),
    false
  );
});
