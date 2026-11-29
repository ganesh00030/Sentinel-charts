import test from 'node:test';
import assert from 'node:assert/strict';
import type { SerializedDrawing } from '@luxalgo/vela';
import type { TradeChartPreview } from '../../shared/types.ts';
import {
  buildDrawingPatchFromTemplate,
  clampPositionAnchors,
  computePriceScaleHoverLabel,
  computeVelaPlusButtonState,
  extractDrawingTemplateSettings,
  findPositionDrawingAtPoint,
  formatPositionBadges,
  getContrastTextColor,
  removeDrawingTemplate,
  resolveSelectedPositionAxisLevels,
  resolveVisibleTradePreview,
  shouldRenderPositionDetails,
  stepSmoothedCrosshair,
  upsertDrawingTemplate,
} from '../../src/chart/velaDrawings.ts';
import { buildPriceAlertGuideLines } from '../../src/chart/velaPlugins.ts';
import { computeReplayStartCount } from '../../src/chart/replay.ts';
import {
  createDefaultPaperAccount,
  placePaperOrder,
  updatePaperOrderLevels,
  updatePaperPositionLevels,
} from '../../src/lib/paperTrading.ts';

function makePositionDrawing(
  id: string,
  entry: [number, number],
  stop: [number, number],
  target: [number, number],
  opts?: { visible?: boolean }
): SerializedDrawing {
  return {
    id,
    type: 'position',
    paneId: 'price',
    anchors: [
      { time: entry[0], price: entry[1] },
      { time: stop[0], price: stop[1] },
      { time: target[0], price: target[1] },
    ],
    style: { lineColor: '#38bdf8', lineWidth: 1, lineStyle: 'solid' },
    zIndex: 1,
    visible: opts?.visible ?? true,
    locked: false,
    createdAt: 1_700_000_000_000,
  };
}

function makePreview(overrides?: Partial<TradeChartPreview>): TradeChartPreview {
  return {
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    entryPrice: 60000,
    takeProfit: 63000,
    stopLoss: 59000,
    qty: 0.1,
    riskUsd: 100,
    rewardUsd: 300,
    riskReward: 3,
    ...overrides,
  };
}

test('resolveVisibleTradePreview suppresses duplicate preview when sourceDrawingId matches a placed position drawing', () => {
  const placed = makePositionDrawing('pos-1', [1000, 60000], [2000, 59000], [2000, 63000]);
  const preview = makePreview({ sourceDrawingId: 'pos-1' });

  const resolved = resolveVisibleTradePreview(preview, 'BTCUSDT', true, [placed]);
  assert.equal(resolved, null);
});

test('resolveVisibleTradePreview shows preview when not linked to an active position drawing', () => {
  const placed = makePositionDrawing('pos-1', [1000, 60000], [2000, 59000], [2000, 63000]);

  const unlinked = makePreview();
  assert.equal(resolveVisibleTradePreview(unlinked, 'BTCUSDT', true, [placed]), unlinked);

  const deletedDrawing = makePreview({ sourceDrawingId: 'pos-deleted' });
  assert.equal(resolveVisibleTradePreview(deletedDrawing, 'BTCUSDT', true, [placed]), deletedDrawing);

  assert.equal(resolveVisibleTradePreview(unlinked, 'ETHUSDT', true, [placed]), null);
  assert.equal(resolveVisibleTradePreview(unlinked, 'BTCUSDT', false, [placed]), null);
});

test('findPositionDrawingAtPoint hit-tests visible Long/Short drawings in topmost paint order', () => {
  const coords = {
    timeToX: (t: number) => t,
    priceToY: (p: number) => 500 - p,
  };

  const trendline: SerializedDrawing = {
    id: 'tl-1',
    type: 'trendline',
    paneId: 'price',
    anchors: [
      { time: 100, price: 200 },
      { time: 200, price: 300 },
    ],
    style: { lineColor: '#38bdf8', lineWidth: 2, lineStyle: 'solid' },
    zIndex: 1,
    visible: true,
    locked: false,
    createdAt: 1_700_000_000_000,
  };
  const posBottom = makePositionDrawing('pos-bottom', [100, 200], [220, 150], [220, 300]);
  const posTop = makePositionDrawing('pos-top', [120, 220], [200, 180], [200, 260]);
  const posHidden = makePositionDrawing(
    'pos-hidden',
    [120, 220],
    [200, 180],
    [200, 260],
    { visible: false }
  );

  const drawings = [trendline, posBottom, posTop, posHidden];

  // Inside both posBottom and posTop -> topmost visible posTop wins
  const hitTop = findPositionDrawingAtPoint(drawings, coords, 150, 280);
  assert.equal(hitTop?.id, 'pos-top');

  // Inside posBottom only (within edge tolerance)
  const hitBottom = findPositionDrawingAtPoint(drawings, coords, 102, 345, 10);
  assert.equal(hitBottom?.id, 'pos-bottom');

  // Outside all boxes
  const miss = findPositionDrawingAtPoint(drawings, coords, 400, 50, 10);
  assert.equal(miss, null);
});

test('formatPositionBadges formats Target/Stop units (%) ticks balance and Center Entry/R:R badges accurately', () => {
  const badges = formatPositionBadges({
    entryPrice: 1724.22,
    stopPrice: 1714.64,
    targetPrice: 1743.07,
    priceScale: 2,
    tickSize: 0.01,
    livePrice: 1726.45,
    accountBalance: 5000,
    riskPercent: 1,
  });

  assert.equal(badges.targetText, '18.85 (1.093%) 1,885 5098.38');
  assert.equal(badges.stopText, '9.58 (0.556%) 958 4950');
  assert.equal(badges.centerTopText, '2.23 ~ 5.219');
  assert.equal(badges.centerBottomText, '1.97');
});

test('resolveSelectedPositionAxisLevels returns TP, Entry, and SL right-axis badge levels for selected position drawing', () => {
  const pos = makePositionDrawing('pos-axis', [1000, 1724.22], [2000, 1714.64], [2000, 1743.07]);

  assert.equal(resolveSelectedPositionAxisLevels([pos], []), null);

  const levels = resolveSelectedPositionAxisLevels([pos], ['pos-axis']);
  assert.ok(levels);
  assert.equal(levels.targetPrice, 1743.07);
  assert.equal(levels.entryPrice, 1724.22);
  assert.equal(levels.stopPrice, 1714.64);
  assert.equal(levels.tpBgColor, '#2962FF');
  assert.equal(levels.entryBgColor, '#787B86');
  assert.equal(levels.slBgColor, '#b2b5be');
  assert.equal(levels.slTextColor, '#0b0e14');
});

test('stepSmoothedCrosshair jumps on first entry, eases smoothly toward cursor, and settles within epsilon', () => {
  // First entry jumps directly to cursor (no corner fly-in)
  const first = stepSmoothedCrosshair(null, { x: 240, y: 180 }, 16, 42);
  assert.deepEqual(first, { x: 240, y: 180, settled: true });

  // Subsequent move eases partially toward target
  const mid = stepSmoothedCrosshair({ x: 240, y: 180 }, { x: 340, y: 280 }, 16, 42);
  assert.equal(mid.settled, false);
  assert.ok(mid.x > 240 && mid.x < 340, `Expected smoothed x between 240 and 340, got ${mid.x}`);
  assert.ok(mid.y > 180 && mid.y < 280, `Expected smoothed y between 180 and 280, got ${mid.y}`);

  // Converges within epsilon and marks settled=true
  let cur = { x: mid.x, y: mid.y };
  let settled = false;
  for (let i = 0; i < 40; i += 1) {
    const step = stepSmoothedCrosshair(cur, { x: 340, y: 280 }, 16, 42);
    cur = { x: step.x, y: step.y };
    if (step.settled) {
      settled = true;
      break;
    }
  }
  assert.equal(settled, true);
  assert.deepEqual(cur, { x: 340, y: 280 });
});

test('computePriceScaleHoverLabel returns formatted floating price label only when hovering over the price scale', () => {
  const yToPrice = (py: number) => 70000 - py * 10;

  // Hovering inside the candle plot (x <= plotWidth) returns null
  const insidePlot = computePriceScaleHoverLabel({
    x: 400,
    y: 120,
    plotWidth: 800,
    plotHeight: 500,
    rightScaleWidth: 68,
    priceScale: 2,
    yToPrice,
  });
  assert.equal(insidePlot, null);

  // Hovering over the right price scale (plotWidth < x <= plotWidth + rightScaleWidth) returns floating label
  const overPriceScale = computePriceScaleHoverLabel({
    x: 830,
    y: 125,
    plotWidth: 800,
    plotHeight: 500,
    rightScaleWidth: 68,
    priceScale: 2,
    yToPrice,
  });
  assert.ok(overPriceScale);
  assert.equal(overPriceScale.price, 68750);
  assert.equal(overPriceScale.formattedPrice, '68,750.00');
  assert.equal(overPriceScale.translateY, 115);
  assert.equal(overPriceScale.widthPx, 68);

  // Outside right edge returns null
  const outsideRight = computePriceScaleHoverLabel({
    x: 880,
    y: 125,
    plotWidth: 800,
    plotHeight: 500,
    rightScaleWidth: 68,
    priceScale: 2,
    yToPrice,
  });
  assert.equal(outsideRight, null);
});

test('computeVelaPlusButtonState tracks across plot & price scale and locks when button is hovered or menu is open', () => {
  const yToPrice = (py: number) => 70000 - py * 10;

  // 1. Tracks inside the candle plot
  const inPlot = computeVelaPlusButtonState({
    x: 450,
    y: 150,
    plotWidth: 800,
    plotHeight: 500,
    rightScaleWidth: 68,
    isIdle: true,
    isButtonHovered: false,
    isMenuOpen: false,
    previous: null,
    yToPrice,
  });
  assert.ok(inPlot);
  assert.equal(inPlot.visible, true);
  assert.equal(inPlot.locked, false);
  assert.equal(inPlot.price, 68500);
  assert.equal(inPlot.translateY, 142);
  assert.equal(inPlot.rightPx, 71);

  // 2. Tracks over the right price scale as well
  const onScale = computeVelaPlusButtonState({
    x: 835,
    y: 200,
    plotWidth: 800,
    plotHeight: 500,
    rightScaleWidth: 68,
    isIdle: true,
    isButtonHovered: false,
    isMenuOpen: false,
    previous: inPlot,
    yToPrice,
  });
  assert.ok(onScale);
  assert.equal(onScale.locked, false);
  assert.equal(onScale.price, 68000);
  assert.equal(onScale.translateY, 192);

  // 3. Locks position and price when hovering the (+) button or while the (+) menu is open
  const hoveredBtn = computeVelaPlusButtonState({
    x: 790,
    y: 204,
    plotWidth: 800,
    plotHeight: 500,
    rightScaleWidth: 68,
    isIdle: true,
    isButtonHovered: true,
    isMenuOpen: false,
    previous: onScale,
    yToPrice,
  });
  assert.ok(hoveredBtn);
  assert.equal(hoveredBtn.locked, true);
  assert.equal(hoveredBtn.price, 68000);
  assert.equal(hoveredBtn.translateY, 192);

  // 4. Returns null when a drawing tool is armed (isIdle = false)
  const armedTool = computeVelaPlusButtonState({
    x: 450,
    y: 150,
    plotWidth: 800,
    plotHeight: 500,
    rightScaleWidth: 68,
    isIdle: false,
    isButtonHovered: false,
    isMenuOpen: false,
    previous: onScale,
    yToPrice,
  });
  assert.equal(armedTool, null);
});

test('installVelaPositionPainter paints Long/Short zones, lines, and badges using Vela layout(proj) and paneRect API', async () => {
  const { installVelaPositionPainter } = await import('../../src/chart/velaDrawings.ts');

  const ops: string[] = [];
  const fakeCtx = {
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textBaseline: 'alphabetic',
    textAlign: 'left',
    save: () => ops.push('save'),
    restore: () => ops.push('restore'),
    fillRect: (_x: number, _y: number, w: number, h: number) => ops.push(`fillRect:${w}x${h}`),
    beginPath: () => ops.push('beginPath'),
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    closePath: () => {},
    stroke: () => ops.push('stroke'),
    fill: () => ops.push('fill'),
    setLineDash: () => {},
    measureText: (txt: string) => ({ width: txt.length * 7 }),
    fillText: (txt: string) => ops.push(`text:${txt}`),
  } as unknown as CanvasRenderingContext2D;

  const painter: {
    targets?: { selected?: ReadonlySet<string> | null; dragged?: string | null };
    paintPosition: (...args: unknown[]) => void;
  } = {
    targets: {},
    paintPosition: () => {},
  };
  const fakeChart = {
    rendererPort: {
      userDrawings: {
        painter,
        selectedIds: new Set<string>(),
        render: () => {},
      },
    },
  };

  installVelaPositionPainter(fakeChart, () => ({
    priceScale: 2,
    tickSize: 0.01,
    livePrice: 1652.9,
  }));

  // Simulate Vela's real PositionTool + Projection object (no anchor/priceToY/plotRect methods)
  const fakeDrawing = {
    id: 'pos-live-1',
    type: 'position',
    paneId: 'price',
    anchors: [
      { time: 1_700_000_000_000, price: 1682.91 },
      { time: 1_700_003_600_000, price: 1701.22 },
      { time: 1_700_003_600_000, price: 1644.46 },
    ],
    profitColor: '#2962FF',
    lossColor: '#787B86',
    style: { lineColor: '#787B86', lineWidth: 1, lineStyle: 'solid' },
    showText: true,
    layout: () => ({ x1: 220, x2: 360, ey: 200, sy: 140, ty: 320 }),
    prices: () => ({ entry: 1682.91, stop: 1701.22, target: 1644.46 }),
  };

  const fakeVelaProj = {
    width: 900,
    height: 600,
    xOf: (t: number) => (t === 1_700_000_000_000 ? 220 : 360),
    yOf: (p: number) => (p === 1682.91 ? 200 : p === 1701.22 ? 140 : 320),
    paneRect: () => ({ left: 0, top: 0, width: 900, height: 600 }),
  };

  // Unselected: zones and horizontal lines paint, detail pills stay hidden
  painter.paintPosition(fakeCtx, fakeDrawing, fakeVelaProj, {});

  assert.ok(ops.includes('fillRect:140x120'), 'Expected profit zone fillRect to be painted');
  assert.ok(ops.includes('fillRect:140x60'), 'Expected loss zone fillRect to be painted');
  assert.ok(ops.filter((o) => o === 'stroke').length >= 4, 'Expected TP, SL, diagonal, and entry lines to be stroked');
  assert.equal(ops.some((o) => o.startsWith('text:')), false, 'Expected details hidden when unselected');

  // Selected: detail badges paint cleanly
  ops.length = 0;
  painter.targets = { selected: new Set(['pos-live-1']) };
  painter.paintPosition(fakeCtx, fakeDrawing, fakeVelaProj, {});

  assert.ok(ops.some((o) => o.startsWith('text:38.45')), 'Expected target badge text when selected');
  assert.ok(ops.some((o) => o.startsWith('text:18.31')), 'Expected stop badge text when selected');
});

test('drawing templates extract, upsert, apply (preserving target text), and delete cleanly', () => {
  const sourceFib: SerializedDrawing = {
    id: 'fib-1',
    type: 'fibretracement',
    paneId: 'price',
    anchors: [
      { time: 1_700_000_000_000, price: 100 },
      { time: 1_700_003_600_000, price: 200 },
    ],
    style: { lineColor: '#00e0ff', lineWidth: 2, lineStyle: 'dashed' },
    text: { value: 'OTE Zone', size: 'large', hAlign: 'left', vAlign: 'top' },
    props: { levels: [0, 0.5, 0.618, 0.786, 1] },
    locked: false,
    visible: true,
    zIndex: 1,
    createdAt: 1_700_000_000_000,
  };

  const settings = extractDrawingTemplateSettings(sourceFib);
  assert.equal(settings.style?.lineColor, '#00e0ff');
  assert.equal(settings.text?.size, 'large');
  assert.equal((settings.text as Record<string, unknown>)?.value, undefined);
  assert.deepEqual(settings.props?.levels, [0, 0.5, 0.618, 0.786, 1]);

  let map = upsertDrawingTemplate({}, 'fibretracement', 'SMC OTE', settings);
  assert.equal(map.fibretracement?.length, 1);
  assert.equal(map.fibretracement?.[0].name, 'SMC OTE');

  const targetFib: SerializedDrawing = {
    ...sourceFib,
    id: 'fib-2',
    style: { lineColor: '#ffffff', lineWidth: 1, lineStyle: 'solid' },
    text: { value: 'Keep My Label', size: 'small', hAlign: 'center', vAlign: 'bottom' },
    props: { levels: [0, 1] },
  };
  const patch = buildDrawingPatchFromTemplate(targetFib, map.fibretracement[0].settings);
  assert.equal(patch.style?.lineColor, '#00e0ff');
  assert.equal(patch.text?.value, 'Keep My Label');
  assert.equal(patch.text?.size, 'large');
  assert.deepEqual(patch.props?.levels, [0, 0.5, 0.618, 0.786, 1]);

  map = removeDrawingTemplate(map, 'fibretracement', 'SMC OTE');
  assert.equal(map.fibretracement, undefined);
});

test('clampPositionAnchors prevents SL and TP from crossing Entry for Long and Short', () => {
  const longAttempt = clampPositionAnchors(
    [
      { time: 1_700_000_000_000, price: 100 },
      { time: 1_700_003_600_000, price: 105 }, // SL dragged above entry (invalid for long)
      { time: 1_700_003_600_000, price: 95 },  // TP dragged below entry (invalid for long)
    ],
    'long',
    { minPriceGap: 0.5 }
  );
  assert.ok(longAttempt[1].price <= longAttempt[0].price - 0.5, 'Long SL must stay below entry');
  assert.ok(longAttempt[2].price >= longAttempt[0].price + 0.5, 'Long TP must stay above entry');

  const shortAttempt = clampPositionAnchors(
    [
      { time: 1_700_000_000_000, price: 100 },
      { time: 1_700_003_600_000, price: 92 },  // SL dragged below entry (invalid for short)
      { time: 1_700_003_600_000, price: 110 }, // TP dragged above entry (invalid for short)
    ],
    'short',
    { minPriceGap: 0.5 }
  );
  assert.ok(shortAttempt[1].price >= shortAttempt[0].price + 0.5, 'Short SL must stay above entry');
  assert.ok(shortAttempt[2].price <= shortAttempt[0].price - 0.5, 'Short TP must stay below entry');
});

test('getContrastTextColor picks legible dark or light text for custom candle colors', () => {
  assert.equal(getContrastTextColor('#00ff9d'), '#04060d');
  assert.equal(getContrastTextColor('#ffffff'), '#04060d');
  assert.equal(getContrastTextColor('#04060d'), '#ffffff');
  assert.equal(getContrastTextColor('#ff4d6d'), '#ffffff');
});

test('computeReplayStartCount computes default start candle bar counts accurately', () => {
  assert.equal(computeReplayStartCount(200, 'last_25'), 175);
  assert.equal(computeReplayStartCount(200, 'last_50'), 150);
  assert.equal(computeReplayStartCount(200, 'last_100'), 100);
  assert.equal(computeReplayStartCount(200, 'last_200'), 20);
  assert.equal(computeReplayStartCount(200, 'pct_25'), 50);
  assert.equal(computeReplayStartCount(200, 'pct_50'), 100);
  assert.equal(computeReplayStartCount(200, 'pct_75'), 150);
  assert.equal(computeReplayStartCount(30, 'last_100'), 20);
});

test('paper positions and orders support setting TP and SL when omitted initially', () => {
  let acct = createDefaultPaperAccount(10_000);
  acct = placePaperOrder(acct, {
    id: 'ord-pos-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 0.1,
    entryPrice: 50_000,
    livePrice: 50_000,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
  });
  assert.equal(acct.positions.length, 1);
  assert.equal(acct.positions[0].takeProfit, null);
  assert.equal(acct.positions[0].stopLoss, null);

  acct = updatePaperPositionLevels(acct, acct.positions[0].id, {
    takeProfit: 53_000,
    stopLoss: 48_500,
  });
  assert.equal(acct.positions[0].takeProfit, 53_000);
  assert.equal(acct.positions[0].stopLoss, 48_500);

  acct = placePaperOrder(acct, {
    id: 'ord-lim-1',
    symbol: 'ETHUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 1,
    entryPrice: 2_800,
    livePrice: 3_000,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
  });
  assert.equal(acct.orders.length, 1);
  acct = updatePaperOrderLevels(acct, 'ord-lim-1', {
    takeProfit: 3_100,
    stopLoss: 2_650,
  });
  assert.equal(acct.orders[0].takeProfit, 3_100);
  assert.equal(acct.orders[0].stopLoss, 2_650);
});

test('shouldRenderPositionDetails shows details only when position drawing is selected or dragged', () => {
  assert.equal(shouldRenderPositionDetails('pos-1', true, {}, new Set()), false);
  assert.equal(shouldRenderPositionDetails('pos-1', true, { selected: new Set(['other']) }), false);
  assert.equal(shouldRenderPositionDetails('pos-1', true, { selected: new Set(['pos-1']) }), true);
  assert.equal(shouldRenderPositionDetails('pos-1', true, { dragged: 'pos-1' }), true);
  assert.equal(shouldRenderPositionDetails('pos-1', true, {}, ['pos-1']), true);
  assert.equal(shouldRenderPositionDetails('pos-1', false, { selected: new Set(['pos-1']) }), false);
});

test('buildPriceAlertGuideLines emits dashed lines and pin badge metadata only for active symbol price alerts', () => {
  const sampleAlerts = [
    { id: 'a1', symbol: 'BTCUSDT', active: true, conditionType: 'price_above', thresholdValue: 95000 },
    { id: 'a2', symbol: 'BTCUSDT', active: true, conditionType: 'price_below', thresholdValue: 88000 },
    { id: 'a3', symbol: 'BTCUSDT', active: false, conditionType: 'price_above', thresholdValue: 97000 },
    { id: 'a4', symbol: 'ETHUSDT', active: true, conditionType: 'price_above', thresholdValue: 3500 },
    { id: 'a5', symbol: 'BTCUSDT', active: true, conditionType: 'rsi_overbought', thresholdValue: 70 },
  ];

  const lines = buildPriceAlertGuideLines(sampleAlerts, 'BTCUSDT', true, (p) => p.toFixed(2));
  assert.equal(lines.length, 2);
  assert.equal(lines[0].id, 'a1');
  assert.equal(lines[0].lineStyle, 'dashed');
  assert.equal(lines[0].pin, true);
  assert.equal(lines[0].pinDirection, 'up');
  assert.equal(lines[0].pinText, '95000.00');
  assert.equal(lines[1].id, 'a2');
  assert.equal(lines[1].pinDirection, 'down');

  assert.deepEqual(
    buildPriceAlertGuideLines(sampleAlerts, 'BTCUSDT', false, (p) => p.toFixed(2)),
    []
  );
});

test('resolveActivePositionCrosshair tracks Entry while placing and moving Long/Short drawings and active SL/TP handles', async () => {
  const { resolveActivePositionCrosshair, installVelaCrosshairSmoothing } = await import(
    '../../src/chart/velaDrawings.ts'
  );

  const projector = () => ({
    xOf: (time: number) => (time - 1_000) / 10,
    yOf: (price: number) => 500 - price,
  });

  const longDrawing = {
    id: 'pos-long-1',
    type: 'longposition',
    paneId: 'price',
    locked: false,
    anchors: [
      { time: 2_000, price: 200 }, // Entry -> (100, 300)
      { time: 3_000, price: 180 }, // SL -> (200, 320)
      { time: 3_000, price: 242 }, // TP -> (200, 258)
    ],
  };

  let interactionState: Record<string, unknown> = { kind: 'idle' };
  const fakeChart = {
    rendererPort: {
      userDrawings: {
        activeTool: null as string | null,
        drawings: [longDrawing],
        deps: { projector },
        interaction: {
          get state() {
            return interactionState;
          },
          snapAt: null as { point: { time: number; price: number }; paneId: string } | null,
          deps: { projector },
        },
      },
      crosshairLayer: {
        render: () => {},
      },
      renderCrosshairLayer: () => {},
    },
  };

  // Idle -> null
  assert.equal(resolveActivePositionCrosshair(fakeChart), null);

  // Placing Long Position -> locks onto live cursor Entry
  interactionState = {
    kind: 'placing',
    draft: {
      type: 'longposition',
      paneId: 'price',
      anchors: [{ time: 1_500, price: 150 }],
    },
    cursor: { time: 2_500, price: 225 },
  };
  assert.deepEqual(resolveActivePositionCrosshair(fakeChart), { x: 150, y: 275, instant: true });

  // Pressing Entry handle (handle 0) immediately locks onto Entry even before moved=true
  interactionState = { kind: 'pressed', id: 'pos-long-1', handle: 0, moved: false };
  assert.deepEqual(resolveActivePositionCrosshair(fakeChart), { x: 100, y: 300, instant: true });

  // Dragging Position body (handle -1, moved=true) locks crosshair onto Entry
  interactionState = { kind: 'pressed', id: 'pos-long-1', handle: -1, moved: true };
  assert.deepEqual(resolveActivePositionCrosshair(fakeChart), { x: 100, y: 300, instant: true });

  // Dragging SL handle (handle 1, moved=true) locks onto SL
  interactionState = { kind: 'pressed', id: 'pos-long-1', handle: 1, moved: true };
  assert.deepEqual(resolveActivePositionCrosshair(fakeChart), { x: 200, y: 320, instant: true });

  // Dragging TP handle (handle 2, moved=true) locks onto TP
  interactionState = { kind: 'pressed', id: 'pos-long-1', handle: 2, moved: true };
  assert.deepEqual(resolveActivePositionCrosshair(fakeChart), { x: 200, y: 258, instant: true });

  // Verify installVelaCrosshairSmoothing renders override crosshair even when scene.crosshair is null (touch mode)
  let lastRenderedCrosshair: { x: number; y: number } | null = null;
  fakeChart.rendererPort.crosshairLayer.render = ((scene: { crosshair?: { x: number; y: number } | null }) => {
    lastRenderedCrosshair = scene.crosshair ?? null;
  }) as never;

  const uninstall = installVelaCrosshairSmoothing(fakeChart, {
    getOverrideCrosshair: () => resolveActivePositionCrosshair(fakeChart),
  });

  interactionState = { kind: 'pressed', id: 'pos-long-1', handle: 0, moved: true };
  (fakeChart.rendererPort.crosshairLayer.render as unknown as (
    s: Record<string, unknown>,
    c: Record<string, unknown>,
    t: Record<string, unknown>
  ) => void)(
    { crosshair: null },
    { width: 600, height: 400, xToLogical: (x: number) => x / 10, logicalToX: (l: number) => l * 10 },
    {}
  );
  assert.deepEqual(lastRenderedCrosshair, { x: 100, y: 300 });

  // Release -> returns to idle -> clears crosshair cleanly
  interactionState = { kind: 'idle' };
  (fakeChart.rendererPort.crosshairLayer.render as unknown as (
    s: Record<string, unknown>,
    c: Record<string, unknown>,
    t: Record<string, unknown>
  ) => void)(
    { crosshair: null },
    { width: 600, height: 400, xToLogical: (x: number) => x / 10, logicalToX: (l: number) => l * 10 },
    {}
  );
  assert.equal(lastRenderedCrosshair, null);
  uninstall();
});



