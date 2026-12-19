import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_INDICATOR_STYLES,
  clampIndicatorLineWidth,
  hexToRgba,
  normalizeIndicatorStyles,
  sanitizeHexColor,
} from '../../shared/types.ts';

test('normalizeIndicatorStyles returns cloned defaults when omitted', () => {
  const styles = normalizeIndicatorStyles();
  assert.deepEqual(styles, DEFAULT_INDICATOR_STYLES);
  styles.ema20.color = '#123456';
  assert.notEqual(DEFAULT_INDICATOR_STYLES.ema20.color, '#123456');
});

test('normalizeIndicatorStyles preserves valid colors and clamps line widths', () => {
  const styles = normalizeIndicatorStyles({
    ema20: { color: '#ff00aa', lineWidth: 3 },
    ema50: { color: 'not-a-color', lineWidth: 99 },
    ema200: { color: '#00ff88', lineWidth: 0.1 },
    bb: {
      upperColor: '#112233',
      middleColor: '#445566',
      lowerColor: 'invalid',
      lineWidth: 2.5,
    },
    macd: {
      macdColor: '#abcdef',
      signalColor: '#fedcba',
      histUpColor: '#00aa55',
      histDownColor: '#cc2244',
      macdLineWidth: 4,
      signalLineWidth: 0,
    },
    atr: { color: '#facc15', lineWidth: 2 },
  });

  assert.deepEqual(styles.ema20, { color: '#ff00aa', lineWidth: 3 });
  assert.deepEqual(styles.ema50, {
    color: DEFAULT_INDICATOR_STYLES.ema50.color,
    lineWidth: 6,
  });
  assert.deepEqual(styles.ema200, { color: '#00ff88', lineWidth: 0.5 });
  assert.deepEqual(styles.bb, {
    upperColor: '#112233',
    middleColor: '#445566',
    lowerColor: DEFAULT_INDICATOR_STYLES.bb.lowerColor,
    lineWidth: 2.5,
  });
  assert.deepEqual(styles.macd, {
    macdColor: '#abcdef',
    signalColor: '#fedcba',
    histUpColor: '#00aa55',
    histDownColor: '#cc2244',
    macdLineWidth: 4,
    signalLineWidth: 0.5,
  });
  assert.deepEqual(styles.atr, { color: '#facc15', lineWidth: 2 });
});

test('sanitizeHexColor expands 3-digit hex and falls back for invalid strings', () => {
  assert.equal(sanitizeHexColor('#abc', '#000000'), '#aabbcc');
  assert.equal(sanitizeHexColor('#12AB34', '#000000'), '#12ab34');
  assert.equal(sanitizeHexColor('rgb(1,2,3)', '#ef4444'), '#ef4444');
});

test('clampIndicatorLineWidth enforces 0.5..6 bounds and handles non-finite inputs', () => {
  assert.equal(clampIndicatorLineWidth(Number.NaN, 1.5), 1.5);
  assert.equal(clampIndicatorLineWidth(0.2, 1.5), 0.5);
  assert.equal(clampIndicatorLineWidth(12, 1.5), 6);
  assert.equal(clampIndicatorLineWidth(2.74, 1.5), 2.75);
});

test('hexToRgba converts hex colors with clamped alpha', () => {
  assert.equal(hexToRgba('#10b981', 0.55), 'rgba(16, 185, 129, 0.55)');
  assert.equal(hexToRgba('#fff', 2), 'rgba(255, 255, 255, 1)');
  assert.equal(hexToRgba('invalid', -1), 'rgba(0, 0, 0, 0)');
});
