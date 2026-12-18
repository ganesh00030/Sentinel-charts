import test from 'node:test';
import assert from 'node:assert/strict';
import type { DrawingsDocument, SerializedDrawing } from '@luxalgo/vela';
import type { TradeChartPreview } from '../../shared/types.ts';
import {
  buildDefaultDrawingResetPatch,
  buildDrawingPatchFromTemplate,
  clampPositionAnchors,
  computeAutoLockBulkPatches,
  computeHandleAnimState,
  computePriceScaleHoverLabel,
  computeVelaPlusButtonState,
  drawingHasStyleSupport,
  enforceAutoLockOnDoc,
  extractDrawingTemplateSettings,
  extractTemplatePreviewColor,
  filterDeletableDrawingIds,
  findPositionDrawingAtPoint,
  formatPositionBadges,
  getContrastTextColor,
  installVelaAutoLockSupport,
  installVelaHandleHighlightSupport,
  mergeDrawingTemplatesUnion,
  mergeVelaToolTemplatesPreservingText,
  registerSentinelDrawingIcons,
  removeDrawingTemplate,
  resolveLiveSelectedDrawingAxisTags,
  resolveMobileTemplatesMenuPlacement,
  resolveOpaqueAxisTagColor,
  resolveSelectedDrawingAxisTags,
  resolveSelectedPositionAxisLevels,
  resolveVisibleTradePreview,
  shouldRenderPositionDetails,
  spreadSelectedAxisTagPositions,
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
    candles: [
      { time: 1_700_000_000, open: 1685, high: 1686, low: 1680, close: 1681 },
      { time: 1_700_001_800, open: 1681, high: 1682, low: 1652, close: 1652.9 },
    ],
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
    xOf: (t: number) =>
      220 + ((t - 1_700_000_000_000) / 3_600_000) * 140,
    yOf: (p: number) =>
      p === 1682.91 ? 200 : p === 1701.22 ? 140 : p === 1644.46 ? 320 : 293,
    paneRect: () => ({ left: 0, top: 0, width: 900, height: 600 }),
  };

  // Unselected: zones, active progress band, live price-synced diagonal arrow, and horizontal lines paint; detail pills stay hidden
  painter.paintPosition(fakeCtx, fakeDrawing, fakeVelaProj, {});

  assert.ok(ops.includes('fillRect:140x120'), 'Expected profit zone fillRect to be painted');
  assert.ok(ops.includes('fillRect:140x60'), 'Expected loss zone fillRect to be painted');
  assert.ok(ops.includes('fillRect:70x120'), 'Expected active price progress highlight band to be painted');
  assert.ok(ops.filter((o) => o === 'stroke').length >= 5, 'Expected TP, SL, live diagonal arrow + arrowhead, and entry lines to be stroked');
  assert.equal(ops.some((o) => o.startsWith('text:')), false, 'Expected details hidden when unselected');

  // Selected: detail badges paint cleanly
  ops.length = 0;
  painter.targets = { selected: new Set(['pos-live-1']) };
  painter.paintPosition(fakeCtx, fakeDrawing, fakeVelaProj, {});

  assert.ok(ops.some((o) => o.startsWith('text:38.45')), 'Expected target badge text when selected');
  assert.ok(ops.some((o) => o.startsWith('text:18.31')), 'Expected stop badge text when selected');
});

test('drawing templates preserve non-empty labels (e.g. trend lines), keep target label for unlabeled templates, and delete cleanly', () => {
  // 1) Trend line WITH label saved to template -> applies label & styling to a fresh unlabeled trend line
  const sourceTrend: SerializedDrawing = {
    id: 'tl-1',
    type: 'trendline',
    paneId: 'price',
    anchors: [
      { time: 1_700_000_000_000, price: 100 },
      { time: 1_700_003_600_000, price: 120 },
    ],
    style: { lineColor: '#00e0ff', lineWidth: 2, lineStyle: 'dashed' },
    text: { value: 'BSL Liquidity', size: 'large', hAlign: 'center', vAlign: 'top', color: '#00e0ff' },
    locked: false,
    visible: true,
    zIndex: 1,
    createdAt: 1_700_000_000_000,
  };

  const trendSettings = extractDrawingTemplateSettings(sourceTrend);
  assert.equal(trendSettings.style?.lineColor, '#00e0ff');
  assert.equal(trendSettings.text?.value, 'BSL Liquidity');
  assert.equal(trendSettings.text?.size, 'large');
  assert.equal(trendSettings.text?.hAlign, 'center');

  let map = upsertDrawingTemplate({}, 'trendline', 'BSL Preset', trendSettings);
  assert.equal(map.trendline?.length, 1);
  assert.equal(map.trendline?.[0].name, 'BSL Preset');

  const freshTrend: SerializedDrawing = {
    ...sourceTrend,
    id: 'tl-2',
    style: { lineColor: '#ffffff', lineWidth: 1, lineStyle: 'solid' },
    text: undefined,
  };
  const trendPatch = buildDrawingPatchFromTemplate(freshTrend, map.trendline[0].settings);
  assert.equal(trendPatch.style?.lineColor, '#00e0ff');
  assert.equal(trendPatch.text?.value, 'BSL Liquidity');
  assert.equal(trendPatch.text?.size, 'large');
  assert.equal(trendPatch.text?.hAlign, 'center');
  assert.equal(trendPatch.text?.vAlign, 'top');

  // 2) Simulating Vela stripping text.value internally: merge preserves saved label without resurrecting deleted templates
  const velaStripped = {
    trendline: [
      {
        name: 'BSL Preset',
        settings: {
          style: { lineColor: '#00e0ff', lineWidth: 2, lineStyle: 'dashed' },
          text: { size: 'large', hAlign: 'center', vAlign: 'top', color: '#00e0ff' },
        },
      },
    ],
  };
  const merged = mergeVelaToolTemplatesPreservingText(velaStripped, map);
  assert.equal(merged.trendline?.[0].settings.text?.value, 'BSL Liquidity');
  assert.deepEqual(mergeVelaToolTemplatesPreservingText({}, map), {});

  // 3) Unlabeled template omits value and preserves target drawing's existing label
  const unlabeledFib: SerializedDrawing = {
    id: 'fib-1',
    type: 'fibretracement',
    paneId: 'price',
    anchors: [
      { time: 1_700_000_000_000, price: 100 },
      { time: 1_700_003_600_000, price: 200 },
    ],
    style: { lineColor: '#00e0ff', lineWidth: 2, lineStyle: 'dashed' },
    text: { value: '', size: 'large', hAlign: 'left', vAlign: 'top' },
    props: { levels: [0, 0.5, 0.618, 0.786, 1] },
    locked: false,
    visible: true,
    zIndex: 1,
    createdAt: 1_700_000_000_000,
  };

  const fibSettings = extractDrawingTemplateSettings(unlabeledFib);
  assert.equal(fibSettings.style?.lineColor, '#00e0ff');
  assert.equal(fibSettings.text?.size, 'large');
  assert.equal((fibSettings.text as Record<string, unknown>)?.value, undefined);
  assert.deepEqual(fibSettings.props?.levels, [0, 0.5, 0.618, 0.786, 1]);

  map = upsertDrawingTemplate(map, 'fibretracement', 'SMC OTE', fibSettings);
  const targetFib: SerializedDrawing = {
    ...unlabeledFib,
    id: 'fib-2',
    style: { lineColor: '#ffffff', lineWidth: 1, lineStyle: 'solid' },
    text: { value: 'Keep My Label', size: 'small', hAlign: 'center', vAlign: 'bottom' },
    props: { levels: [0, 1] },
  };
  const fibPatch = buildDrawingPatchFromTemplate(targetFib, map.fibretracement[0].settings);
  assert.equal(fibPatch.style?.lineColor, '#00e0ff');
  assert.equal(fibPatch.text?.value, 'Keep My Label');
  assert.equal(fibPatch.text?.size, 'large');
  assert.deepEqual(fibPatch.props?.levels, [0, 0.5, 0.618, 0.786, 1]);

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

test('buildPriceAlertGuideLines emits diagonal Sentinel Cyan guide lines with extendLine=false for trendline alerts', () => {
  const now = Date.now();
  const sampleAlerts = [
    {
      id: 'tl-alert-1',
      symbol: 'BTCUSDT',
      active: true,
      conditionType: 'trendline_cross_up',
      thresholdValue: 61500,
      trendline: {
        t1Ms: now - 3_600_000,
        p1: 60000,
        t2Ms: now,
        p2: 62000,
        extendLeft: false,
        extendRight: true,
      },
    },
  ];

  const lines = buildPriceAlertGuideLines(sampleAlerts, 'BTCUSDT', true, (p) => p.toFixed(2));
  assert.equal(lines.length, 1);
  assert.equal(lines[0].id, 'tl-alert-1');
  assert.equal(lines[0].color, '#00e0ff');
  assert.equal(lines[0].lineStyle, 'dashed');
  assert.equal(lines[0].extendLine, false);
  assert.equal(lines[0].pin, true);
  assert.equal(lines[0].pinDirection, 'up');
  assert.ok(lines[0].trendline);
  assert.equal(lines[0].trendline?.p1, 60000);
  assert.equal(lines[0].trendline?.p2, 62000);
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

test('resolveActiveHandleReadout and computeHandleReadoutPosition compute exact price/time readouts and clamp near chart edges', async () => {
  const { resolveActiveHandleReadout, computeHandleReadoutPosition } = await import(
    '../../src/chart/velaDrawings.ts'
  );

  const projector = () => ({
    xOf: (time: number) => (time - 1_000_000) / 1_000,
    yOf: (price: number) => 400 - price,
  });

  const longDrawing = {
    id: 'pos-1',
    type: 'longposition',
    paneId: 'price',
    locked: false,
    anchors: [
      { time: 1_100_000, price: 100 }, // Entry -> (100, 300)
      { time: 1_200_000, price: 95 },  // SL -> (200, 305), -5%
      { time: 1_200_000, price: 112 }, // TP -> (200, 288), +12%
    ],
  };
  const trendDrawing = {
    id: 'tl-1',
    type: 'trendline',
    paneId: 'price',
    locked: false,
    anchors: [
      { time: 1_050_000, price: 120 },
      { time: 1_250_000, price: 140 },
    ],
  };

  let st: Record<string, unknown> = { kind: 'idle' };
  const fakeChart = {
    rendererPort: {
      userDrawings: {
        drawings: [longDrawing, trendDrawing],
        deps: { projector },
        interaction: {
          get state() {
            return st;
          },
          deps: { projector },
        },
      },
    },
  };

  // Dragging SL handle -> shows SL tag, exact price/time, and -5% delta from Entry
  st = { kind: 'pressed', id: 'pos-1', handle: 1, moved: true };
  const slReadout = resolveActiveHandleReadout(fakeChart);
  assert.ok(slReadout);
  assert.equal(slReadout.roleLabel, 'SL');
  assert.equal(slReadout.price, 95);
  assert.equal(slReadout.timeMs, 1_200_000);
  assert.equal(slReadout.deltaPct, -5);

  // Dragging TP handle -> shows TP tag and +12% delta from Entry
  st = { kind: 'pressed', id: 'pos-1', handle: 2, moved: true };
  const tpReadout = resolveActiveHandleReadout(fakeChart);
  assert.ok(tpReadout);
  assert.equal(tpReadout.roleLabel, 'TP');
  assert.equal(tpReadout.deltaPct, 12);

  // Dragging Trendline handle 1 -> shows PT 2 and exact anchor price/time
  st = { kind: 'pressed', id: 'tl-1', handle: 1, moved: true };
  const tlReadout = resolveActiveHandleReadout(fakeChart);
  assert.ok(tlReadout);
  assert.equal(tlReadout.roleLabel, 'PT 2');
  assert.equal(tlReadout.price, 140);
  assert.equal(tlReadout.timeMs, 1_250_000);
  assert.equal(tlReadout.deltaPct, null);

  // Body drag on non-position drawing -> returns null (no unwanted clutter)
  st = { kind: 'pressed', id: 'tl-1', handle: -1, moved: true };
  assert.equal(resolveActiveHandleReadout(fakeChart), null);

  // Positioning: flips left near right edge and flips below near top HUD
  const nearRightTop = computeHandleReadoutPosition({
    x: 560,
    y: 30,
    plotWidth: 600,
    plotHeight: 400,
    gutterWidth: 44,
    tooltipWidth: 140,
    tooltipHeight: 38,
    isTouch: false,
  });
  assert.ok(nearRightTop.left < 44 + 560, 'Should flip left when near right price axis');
  assert.ok(nearRightTop.top >= 42, 'Should stay below top HUD margin');

  // Positioning on touch lifts higher above fingertip
  const desktopPos = computeHandleReadoutPosition({
    x: 200,
    y: 250,
    plotWidth: 600,
    plotHeight: 400,
    gutterWidth: 0,
    tooltipWidth: 130,
    tooltipHeight: 38,
    isTouch: false,
  });
  const touchPos = computeHandleReadoutPosition({
    x: 200,
    y: 250,
    plotWidth: 600,
    plotHeight: 400,
    gutterWidth: 0,
    tooltipWidth: 130,
    tooltipHeight: 38,
    isTouch: true,
  });
  assert.ok(touchPos.top < desktopPos.top, 'Touch readout should sit higher to clear fingertip');
});

test('installVelaDoubleTapGuard toggles chart panel maximize (hiding RSI pane) and deduplicates touch synthetic dblclick', async () => {
  const { installVelaDoubleTapGuard } = await import('../../src/chart/velaDrawings.ts');

  let dataDblClickCount = 0;
  let axisResetCount = 0;
  let ignoreDataDbl = false;
  const hookEvents: Array<{ isTouch: boolean; maximizedPaneId: string | null }> = [];

  const nativeRenderer = {
    maximizedPaneId: null as string | null,
    dataDblClick(_x: number, _y: number) {
      dataDblClickCount += 1;
      this.maximizedPaneId = this.maximizedPaneId === 'price' ? null : 'price';
    },
    input: {
      deps: {
        dataDblClick(x: number, y: number) {
          nativeRenderer.dataDblClick(x, y);
        },
        resetPriceScale() {
          axisResetCount += 1;
        },
      },
      lastTapT: 0,
      registerTap(t: number, x: number, y: number) {
        if (this.lastTapT > 0 && t - this.lastTapT <= 350) {
          this.lastTapT = 0;
          this.doubleActivate(x, y);
          return;
        }
        this.lastTapT = t;
      },
      doubleActivate(x: number, y: number) {
        if (x > 500) {
          this.deps.resetPriceScale();
        } else {
          this.deps.dataDblClick(x, y);
        }
      },
    },
  };

  const fakeChart = { rendererPort: nativeRenderer };
  const uninstall = installVelaDoubleTapGuard(fakeChart, {
    shouldIgnoreDataDoubleActivate: () => ignoreDataDbl,
    onDataDoubleActivate: (_x, _y, meta) => {
      hookEvents.push(meta);
    },
  });

  // 1. Touch double-tap (within 420ms/36px) maximizes chart pane ONCE even when followed by synthetic dblclick
  nativeRenderer.input.registerTap(100, 200, 150);
  nativeRenderer.input.registerTap(490, 224, 162);
  // Follow-up synthetic browser dblclick must be deduplicated so RSI stays hidden
  nativeRenderer.input.doubleActivate(224, 162);
  assert.equal(dataDblClickCount, 1);
  assert.equal(nativeRenderer.maximizedPaneId, 'price');
  assert.deepEqual(hookEvents[0], { isTouch: true, maximizedPaneId: 'price' });

  // 2. Desktop double-click restores RSI sub-pane
  nativeRenderer.input.doubleActivate(200, 150);
  assert.equal(dataDblClickCount, 2);
  assert.equal(nativeRenderer.maximizedPaneId, null);
  assert.deepEqual(hookEvents[1], { isTouch: false, maximizedPaneId: null });

  // 3. Guard suppression blocks data-area toggle when drawing/crosshair tool is active
  ignoreDataDbl = true;
  nativeRenderer.input.doubleActivate(200, 150);
  assert.equal(dataDblClickCount, 2);
  assert.equal(nativeRenderer.maximizedPaneId, null);
  ignoreDataDbl = false;

  // 4. Touch double-tap on right price axis fires resetPriceScale ONCE even when followed by synthetic dblclick
  nativeRenderer.input.registerTap(900, 560, 150);
  nativeRenderer.input.registerTap(1020, 560, 150);
  assert.equal(axisResetCount, 1);
  nativeRenderer.input.doubleActivate(560, 150);
  assert.equal(axisResetCount, 1);

  // Desktop double-click on price axis still works normally
  nativeRenderer.input.doubleActivate(560, 150);
  assert.equal(axisResetCount, 2);

  // Uninstall cleanly restores original behavior
  uninstall();
  nativeRenderer.dataDblClick(200, 150);
  assert.equal(dataDblClickCount, 3);
});

test('resolveSmcBoxStyle defaults OB/FVG/OTE box opacity to 50% and FVG to blue fill with green/red outlines', async () => {
  const { DEFAULT_SMC_CONFIG } = await import('../../shared/types.ts');
  const { resolveSmcBoxStyle } = await import('../../src/chart/canvasRenderer.ts');

  const defaults = resolveSmcBoxStyle(DEFAULT_SMC_CONFIG);
  assert.equal(defaults.obScale, 0.5);
  assert.equal(defaults.fvgScale, 0.5);
  assert.equal(defaults.oteScale, 0.5);
  assert.equal(defaults.fvgFillColor, '#2962ff');
  assert.equal(defaults.fvgBullOutlineColor, '#10b981');
  assert.equal(defaults.fvgBearOutlineColor, '#f43f5e');

  // Legacy saved layouts without opacity/FVG keys also inherit 50% default & new FVG colors
  const legacy = resolveSmcBoxStyle({
    ...DEFAULT_SMC_CONFIG,
    obBoxOpacity: undefined,
    fvgBoxOpacity: undefined,
    oteBoxOpacity: undefined,
    fvgFillColor: undefined,
    fvgBullOutlineColor: undefined,
    fvgBearOutlineColor: undefined,
  });
  assert.equal(legacy.obScale, 0.5);
  assert.equal(legacy.fvgScale, 0.5);
  assert.equal(legacy.oteScale, 0.5);
  assert.equal(legacy.fvgFillColor, '#2962ff');

  // Custom user settings and clamping
  const custom = resolveSmcBoxStyle({
    ...DEFAULT_SMC_CONFIG,
    obBoxOpacity: 80,
    fvgBoxOpacity: 120,
    oteBoxOpacity: -10,
    fvgFillColor: '#3b82f6',
    fvgBullOutlineColor: '#22c55e',
    fvgBearOutlineColor: '#ef4444',
  });
  assert.equal(custom.obScale, 0.8);
  assert.equal(custom.fvgScale, 1);
  assert.equal(custom.oteScale, 0);
  assert.equal(custom.fvgFillColor, '#3b82f6');
  assert.equal(custom.fvgBullOutlineColor, '#22c55e');
  assert.equal(custom.fvgBearOutlineColor, '#ef4444');
});

test('installVelaCrosshairSmoothing magnetically sticks vertical crosshair X to individual candle centers', async () => {
  const { installVelaCrosshairSmoothing } = await import('../../src/chart/velaDrawings.ts');

  const g = globalThis as unknown as {
    requestAnimationFrame?: (cb: () => void) => number;
    cancelAnimationFrame?: (id: number) => void;
  };
  const prevRaf = g.requestAnimationFrame;
  const prevCaf = g.cancelAnimationFrame;
  g.requestAnimationFrame = () => 1;
  g.cancelAnimationFrame = () => {};

  try {
    const renderedPositions: Array<{ x: number; y: number } | null> = [];
    let passedCoordsRef: Record<string, unknown> | null = null;
    const origCoords = {
      width: 600,
      height: 400,
      xToLogical: (px: number) => px / 20, // candle centers at 0, 20, 40, 60, 80, 100...
      logicalToX: (logical: number) => logical * 20,
    };

    const fakeChart = {
      rendererPort: {
        crosshairLayer: {
          render(
            _scene: Record<string, unknown>,
            coords: Record<string, unknown>
          ) {
            passedCoordsRef = coords;
          },
        },
        renderCrosshairLayer() {},
      },
    };

    const uninstall = installVelaCrosshairSmoothing(fakeChart, {
      tauMs: 42,
      onSmoothedPosition: (pos) => renderedPositions.push(pos ? { ...pos } : null),
    });

    // First move near candle 5 (x=100, cursor at x=104)
    fakeChart.rendererPort.crosshairLayer.render(
      { crosshair: { x: 104, y: 120 } },
      origCoords
    );
    assert.equal(renderedPositions[0]?.x, 100);
    assert.equal(passedCoordsRef, origCoords);

    // Immediately move near candle 8 (x=160, cursor at x=156) — vertical X must snap instantly to 160 (zero X drift)
    fakeChart.rendererPort.crosshairLayer.render(
      { crosshair: { x: 156, y: 200 } },
      origCoords
    );
    assert.equal(renderedPositions[1]?.x, 160);
    assert.equal(passedCoordsRef, origCoords);

    uninstall();
  } finally {
    g.requestAnimationFrame = prevRaf;
    g.cancelAnimationFrame = prevCaf;
  }
});

test('enforceAutoLockOnDoc locks unlocked drawings without cloning already-locked docs', () => {
  const lockedPos = {
    ...makePositionDrawing('pos-locked', [1000, 100], [2000, 95], [2000, 110]),
    locked: true,
  };
  const unlockedPos = makePositionDrawing('pos-open', [1000, 100], [2000, 95], [2000, 110]);

  const mixedDoc: DrawingsDocument = { version: 1, drawings: [lockedPos, unlockedPos] };
  const enforced = enforceAutoLockOnDoc(mixedDoc);
  assert.notEqual(enforced, mixedDoc);
  assert.equal(enforced.drawings[0]?.locked, true);
  assert.equal(enforced.drawings[1]?.locked, true);

  // Calling again when all drawings are already locked returns the exact same doc reference
  assert.equal(enforceAutoLockOnDoc(enforced), enforced);

  const emptyDoc: DrawingsDocument = { version: 1, drawings: [] };
  assert.equal(enforceAutoLockOnDoc(emptyDoc), emptyDoc);
});

test('filterDeletableDrawingIds blocks single locked, filters mixed selections, and deduplicates', () => {
  const drawings = [
    { id: 'd-locked-1', locked: true },
    { id: 'd-open-1', locked: false },
    { id: 'd-open-2' },
    { id: 'd-locked-2', locked: true },
  ];

  // Single locked drawing MUST be blocked (fixes Vela native single-selection bypass)
  assert.deepEqual(filterDeletableDrawingIds(['d-locked-1'], drawings), []);

  // Mixed selection only keeps existing unlocked IDs, preserving order and deduplicating
  assert.deepEqual(
    filterDeletableDrawingIds(['d-locked-1', 'd-open-1', 'd-open-1', 'missing', 'd-open-2', 'd-locked-2'], drawings),
    ['d-open-1', 'd-open-2']
  );
});

test('computeAutoLockBulkPatches computes minimal patches for toggling Auto-Lock ON and OFF', () => {
  const drawings = [
    { id: 'a', locked: true },
    { id: 'b', locked: false },
    { id: 'c' },
  ];

  assert.deepEqual(computeAutoLockBulkPatches(drawings, true), [
    { id: 'b', patch: { locked: true } },
    { id: 'c', patch: { locked: true } },
  ]);

  assert.deepEqual(computeAutoLockBulkPatches(drawings, false), [
    { id: 'a', patch: { locked: false } },
  ]);
});

test('installVelaAutoLockSupport auto-locks creates/clones and blocks deleting locked drawings across emit, deletableSelection, and handleKey', () => {
  let autoLockOn = true;
  const emittedIntents: Array<Record<string, unknown>> = [];
  const baseKeyCalls: string[] = [];

  const drawingsList: Array<{ id: string; locked?: boolean }> = [
    { id: 'locked-1', locked: true },
    { id: 'unlocked-1', locked: false },
  ];

  const ud = {
    drawings: drawingsList,
    selectedIds: new Set<string>(['locked-1']),
    hoveredId: null as string | null,
    emit(intent: Record<string, unknown>) {
      emittedIntents.push(intent);
    },
    deletableSelection() {
      // Simulate Vela's buggy native implementation (`if (ids.length < 2) return ids`)
      const ids = Array.from(this.selectedIds);
      return ids.length < 2 ? ids : ids.filter((id) => !this.drawings.find((d) => d.id === id)?.locked);
    },
    handleKey(e: KeyboardEvent) {
      baseKeyCalls.push(e.key);
      return false;
    },
  };

  const fakeChart = {
    rendererPort: {
      userDrawings: ud,
    },
  };

  const handle = installVelaAutoLockSupport(fakeChart, {
    getAutoLock: () => autoLockOn,
    onToggleAutoLock: (next) => {
      autoLockOn = next;
    },
  });

  // 1. New drawing & cloned drawings get locked: true when Auto-Lock is ON
  ud.emit({ kind: 'create', doc: { id: 'new-1', locked: false } });
  assert.equal((emittedIntents[0]?.doc as { locked?: boolean }).locked, true);

  ud.emit({ kind: 'clone', docs: [{ id: 'c1', locked: false }, { id: 'c2' }] });
  const clonedDocs = emittedIntents[1]?.docs as Array<{ locked?: boolean }>;
  assert.equal(clonedDocs[0]?.locked, true);
  assert.equal(clonedDocs[1]?.locked, true);

  // 2. Single-selected locked drawing is NOT deletable
  assert.deepEqual(ud.deletableSelection(), []);

  // Delete intent on single locked drawing is dropped cleanly
  ud.emit({ kind: 'delete', ids: ['locked-1'] });
  assert.equal(emittedIntents.length, 2);

  // Mixed delete intent strips locked-1 and passes only unlocked-1
  ud.emit({ kind: 'delete', ids: ['locked-1', 'unlocked-1'] });
  assert.equal(emittedIntents.length, 3);
  assert.deepEqual(emittedIntents[2]?.ids, ['unlocked-1']);

  // 3. Delete / Backspace keys are blocked on selected locked drawing without delegating to Vela
  const consumedSelected = ud.handleKey({
    key: 'Delete',
    ctrlKey: false,
    metaKey: false,
    target: { tagName: 'DIV', isContentEditable: false },
  } as unknown as KeyboardEvent);
  assert.equal(consumedSelected, true);
  assert.equal(baseKeyCalls.length, 0);

  // Also blocked on hovered locked drawing when nothing is selected
  ud.selectedIds.clear();
  ud.hoveredId = 'locked-1';
  const consumedHovered = ud.handleKey({
    key: 'Backspace',
    ctrlKey: false,
    metaKey: false,
    target: { tagName: 'DIV', isContentEditable: false },
  } as unknown as KeyboardEvent);
  assert.equal(consumedHovered, true);
  assert.equal(baseKeyCalls.length, 0);

  // Backspace inside <input> is NOT intercepted
  ud.handleKey({
    key: 'Backspace',
    ctrlKey: false,
    metaKey: false,
    target: { tagName: 'INPUT', isContentEditable: false },
  } as unknown as KeyboardEvent);
  assert.deepEqual(baseKeyCalls, ['Backspace']);

  // 4. Once manually unlocked, deletableSelection & Delete key & emit work normally
  drawingsList[0].locked = false;
  ud.selectedIds.add('locked-1');
  assert.deepEqual(ud.deletableSelection(), ['locked-1']);

  ud.handleKey({
    key: 'Delete',
    ctrlKey: false,
    metaKey: false,
    target: { tagName: 'DIV', isContentEditable: false },
  } as unknown as KeyboardEvent);
  assert.deepEqual(baseKeyCalls, ['Backspace', 'Delete']);

  // 5. With Auto-Lock OFF, new creates remain unlocked
  autoLockOn = false;
  ud.emit({ kind: 'create', doc: { id: 'new-2', locked: false } });
  assert.equal((emittedIntents[3]?.doc as { locked?: boolean }).locked, false);

  handle.uninstall();
});

test('installVelaAutoLockSupport deletes unlocked drawings immediately and asks Yes/No confirmation for locked drawings when onRequestDeleteLocked is provided', () => {
  let autoLockOn = true;
  const emittedIntents: Array<Record<string, unknown>> = [];
  const baseKeyCalls: string[] = [];
  const confirmRequests: Array<{ ids: string[]; confirmDelete: () => void }> = [];

  const drawingsList: Array<{ id: string; locked?: boolean }> = [
    { id: 'locked-1', locked: true },
    { id: 'unlocked-1', locked: false },
  ];

  const ud = {
    drawings: drawingsList,
    selectedIds: new Set<string>(['locked-1']),
    hoveredId: null as string | null,
    emit(intent: Record<string, unknown>) {
      emittedIntents.push(intent);
    },
    deletableSelection() {
      return Array.from(this.selectedIds);
    },
    handleKey(e: KeyboardEvent) {
      baseKeyCalls.push(e.key);
      return false;
    },
  };

  const fakeChart = {
    rendererPort: {
      userDrawings: ud,
    },
  };

  const handle = installVelaAutoLockSupport(fakeChart, {
    getAutoLock: () => autoLockOn,
    onToggleAutoLock: (next) => {
      autoLockOn = next;
    },
    onRequestDeleteLocked: (ids, confirmDelete) => {
      confirmRequests.push({ ids, confirmDelete });
    },
  });

  // 1. Unlocked drawing deletes immediately via emit without asking confirmation
  ud.emit({ kind: 'delete', ids: ['unlocked-1'] });
  assert.equal(confirmRequests.length, 0);
  assert.equal(emittedIntents.length, 1);
  assert.deepEqual(emittedIntents[0]?.ids, ['unlocked-1']);

  // 2. Unlocked drawing Delete key passes straight through without asking confirmation
  ud.selectedIds = new Set(['unlocked-1']);
  ud.handleKey({
    key: 'Delete',
    ctrlKey: false,
    metaKey: false,
    target: { tagName: 'DIV', isContentEditable: false },
  } as unknown as KeyboardEvent);
  assert.equal(confirmRequests.length, 0);
  assert.deepEqual(baseKeyCalls, ['Delete']);

  // 3. Locked drawing Delete key triggers Yes/No confirmation callback and does NOT delete until confirmed
  ud.selectedIds = new Set(['locked-1']);
  const consumed = ud.handleKey({
    key: 'Delete',
    ctrlKey: false,
    metaKey: false,
    target: { tagName: 'DIV', isContentEditable: false },
  } as unknown as KeyboardEvent);
  assert.equal(consumed, true);
  assert.equal(confirmRequests.length, 1);
  assert.deepEqual(confirmRequests[0].ids, ['locked-1']);
  assert.equal(emittedIntents.length, 1, 'Locked drawing must not be deleted before user clicks Yes');

  // 4. User clicks Yes -> confirmDelete() emits delete for locked-1
  confirmRequests[0].confirmDelete();
  assert.equal(emittedIntents.length, 2);
  assert.deepEqual(emittedIntents[1]?.ids, ['locked-1']);

  handle.uninstall();
});

test('renderChartOverlay renders OB and FVG boxes without drawing text labels on them', async () => {
  const { DEFAULT_SMC_CONFIG } = await import('../../shared/types.ts');
  const { renderChartOverlay } = await import('../../src/chart/canvasRenderer.ts');

  const drawnTexts: string[] = [];
  let fillRectCount = 0;
  const fakeCtx = {
    save() {},
    restore() {},
    clearRect() {},
    fillRect() {
      fillRectCount += 1;
    },
    strokeRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    setLineDash() {},
    fillText(text: string) {
      drawnTexts.push(text);
    },
    measureText(text: string) {
      return { width: text.length * 6 };
    },
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
  } as unknown as CanvasRenderingContext2D;

  const mapper = {
    width: 800,
    height: 400,
    priceScale: 2,
    timeToX: (t: number) => t,
    priceToY: (p: number) => 400 - p,
  };

  const smc = {
    orderBlocks: [
      {
        id: 'ob-bull',
        tier: 'internal' as const,
        origin: 'bos' as const,
        direction: 'bull' as const,
        top: 160,
        bottom: 120,
        startTime: 100,
        endTime: 300,
        mitigatedTime: null,
      },
    ],
    invalidatedOrderBlocks: [
      {
        id: 'ob-inv',
        tier: 'internal' as const,
        origin: 'choch' as const,
        direction: 'bear' as const,
        top: 260,
        bottom: 220,
        startTime: 100,
        endTime: 300,
        mitigatedTime: 250,
      },
    ],
    fvgs: [
      {
        id: 'fvg-1',
        direction: 'bull' as const,
        top: 200,
        bottom: 170,
        startTime: 320,
        endTime: 460,
        mitigatedTime: null,
      },
    ],
    structureBreaks: [],
    cisdLevels: [],
    oteZone: null,
    threeDrives: [],
    equalLevels: [],
    periodLevels: [],
    swingLabels: [],
    strongWeakLevels: [],
    liquiditySweeps: [],
    events: [],
    mtfBias: [],
    firstBosSignal: null,
  };

  renderChartOverlay(
    fakeCtx,
    mapper,
    smc as never,
    {
      ...DEFAULT_SMC_CONFIG,
      enabled: true,
      showOrderBlocks: true,
      showObInvalidation: true,
      showFvg: true,
      showOteZone: false,
      showPeriodLevels: false,
      showInternalStructure: false,
      showSwingStructure: false,
      showCisd: false,
      showThreeDrive: false,
      showEqualHL: false,
      showSwingLabels: false,
      showStrongWeak: false,
      showLiquiditySweeps: false,
    },
    [],
    null,
    null
  );

  assert.equal(fillRectCount, 3);
  assert.deepEqual(drawnTexts, ['® Gani Trades']);
});

test('smcPulse detects HTF alerts/breaks, filters scroll-back history, and computes smooth breathing pulse curve', async () => {
  const {
    SMC_PULSE_DURATION_MS,
    computeSmcPulseIntensity,
    detectNewLiveStructureBreaks,
    findMatchingStructureBreakIds,
    isHighTimeframe,
    isSmcStructureChangeAlert,
    pruneExpiredSmcPulses,
  } = await import('../../src/chart/smcPulse.ts');

  assert.equal(isHighTimeframe('60'), true);
  assert.equal(isHighTimeframe('240'), true);
  assert.equal(isHighTimeframe('D'), true);
  assert.equal(isHighTimeframe('W'), true);
  assert.equal(isHighTimeframe('M'), true);
  assert.equal(isHighTimeframe('1H'), true);
  assert.equal(isHighTimeframe('4H'), true);
  assert.equal(isHighTimeframe('15'), false);
  assert.equal(isHighTimeframe('15m'), false);
  assert.equal(isHighTimeframe('30m'), false);
  assert.equal(isHighTimeframe('1m'), false);

  assert.equal(
    isSmcStructureChangeAlert({
      timeframe: '1H',
      eventIds: ['internal_choch'],
      message: '1H Internal CHoCH Bullish',
    }),
    true
  );
  assert.equal(
    isSmcStructureChangeAlert({
      timeframe: '15m',
      eventIds: ['internal_choch'],
      message: '15m Internal CHoCH Bullish',
    }),
    false
  );
  assert.equal(
    isSmcStructureChangeAlert({
      timeframe: '4H',
      eventIds: ['fvg_tap'],
      message: '4H FVG tap Bearish',
    }),
    false
  );

  // Scroll-back bar added far in the past must NEVER trigger pulse; live bar must trigger
  const added = detectNewLiveStructureBreaks({
    prevIds: new Set(['old-1']),
    currentBreaks: [
      {
        id: 'old-1',
        tier: 'internal',
        kind: 'BOS',
        direction: 'bull',
        price: 100,
        startTime: 1000,
        endTime: 2000,
      },
      {
        id: 'scrollback-left',
        tier: 'swing',
        kind: 'CHoCH',
        direction: 'bear',
        price: 90,
        startTime: 100,
        endTime: 500,
      },
      {
        id: 'live-htf-break',
        tier: 'internal',
        kind: 'CHoCH',
        direction: 'bull',
        price: 112,
        startTime: 9000,
        endTime: 10_000,
      },
    ],
    latestCandleTimeSec: 10_000,
    intervalSec: 3600,
  });
  assert.deepEqual(
    added.map((b) => b.id),
    ['live-htf-break']
  );

  const matched = findMatchingStructureBreakIds({
    structureBreaks: [
      {
        id: 'int-bos-bear',
        tier: 'internal',
        kind: 'BOS',
        direction: 'bear',
        price: 95,
        startTime: 200,
        endTime: 300,
      },
      {
        id: 'swg-choch-bull',
        tier: 'swing',
        kind: 'CHoCH',
        direction: 'bull',
        price: 110,
        startTime: 300,
        endTime: 400,
      },
    ],
    smcConfig: { showSwingStructure: true, showInternalStructure: true },
    eventIds: ['swing_choch'],
    direction: 'bullish',
  });
  assert.deepEqual(matched, ['swg-choch-bull']);

  // Pulse envelope: active during duration, expires cleanly
  const entry = {
    breakId: 'swg-choch-bull',
    startedAtMs: 1000,
    durationMs: SMC_PULSE_DURATION_MS,
    sourceTimeframe: '1H',
    direction: 'bull' as const,
  };
  const mid = computeSmcPulseIntensity(entry, 1500);
  assert.equal(mid.active, true);
  assert.ok(mid.intensity > 0 && mid.intensity <= 1);
  const done = computeSmcPulseIntensity(entry, 1000 + SMC_PULSE_DURATION_MS + 10);
  assert.equal(done.active, false);
  assert.equal(done.intensity, 0);

  const map = new Map([['swg-choch-bull', entry]]);
  assert.equal(pruneExpiredSmcPulses(map, 1500), 1);
  assert.equal(pruneExpiredSmcPulses(map, 1000 + SMC_PULSE_DURATION_MS), 0);
});

test('renderChartOverlay paints subtle line glow, endpoint ripple, and label highlight pill during active smcPulse', async () => {
  const { DEFAULT_SMC_CONFIG } = await import('../../shared/types.ts');
  const { renderChartOverlay } = await import('../../src/chart/canvasRenderer.ts');

  let arcCount = 0;
  let strokeCount = 0;
  let roundRectCount = 0;
  const drawnTexts: string[] = [];

  const fakeCtx = {
    save() {},
    restore() {},
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    fill() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    roundRect() {
      roundRectCount += 1;
    },
    rect() {},
    arc() {
      arcCount += 1;
    },
    stroke() {
      strokeCount += 1;
    },
    setLineDash() {},
    fillText(text: string) {
      drawnTexts.push(text);
    },
    measureText(text: string) {
      return { width: text.length * 6 };
    },
    fillStyle: '',
    strokeStyle: '',
    shadowColor: '',
    shadowBlur: 0,
    lineWidth: 1,
    font: '',
  } as unknown as CanvasRenderingContext2D;

  const mapper = {
    width: 800,
    height: 400,
    priceScale: 2,
    timeToX: (t: number) => t,
    priceToY: (p: number) => 400 - p,
  };

  const smc = {
    orderBlocks: [],
    invalidatedOrderBlocks: [],
    fvgs: [],
    structureBreaks: [
      {
        id: 'brk-pulse',
        tier: 'swing' as const,
        kind: 'CHoCH' as const,
        direction: 'bull' as const,
        price: 200,
        startTime: 100,
        endTime: 400,
      },
      {
        id: 'brk-static',
        tier: 'internal' as const,
        kind: 'BOS' as const,
        direction: 'bear' as const,
        price: 150,
        startTime: 120,
        endTime: 360,
      },
    ],
    cisdLevels: [],
    oteZone: null,
    threeDrives: [],
    equalLevels: [],
    periodLevels: [],
    swingLabels: [],
    strongWeakLevels: [],
    liquiditySweeps: [],
    events: [],
    barBiases: [],
    swingOrderBlocks: [],
    premiumDiscountZones: null,
    bias: 'Bullish' as const,
    internalBias: 'Bullish' as const,
  };

  const activePulses = new Map([
    [
      'brk-pulse',
      {
        breakId: 'brk-pulse',
        startedAtMs: 1000,
        durationMs: 2600,
        sourceTimeframe: '1H',
        direction: 'bull' as const,
      },
    ],
  ]);

  renderChartOverlay(
    fakeCtx,
    mapper,
    smc,
    {
      ...DEFAULT_SMC_CONFIG,
      enabled: true,
      showOrderBlocks: false,
      showFvg: false,
      showOteZone: false,
      showPeriodLevels: false,
      showInternalStructure: true,
      showSwingStructure: true,
      showCisd: false,
      showThreeDrive: false,
      showEqualHL: false,
      showSwingLabels: false,
      showStrongWeak: false,
      showLiquiditySweeps: false,
    },
    [],
    null,
    null,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { pulsesByBreakId: activePulses, nowMs: 1433 }
  );

  assert.equal(roundRectCount, 1, 'Only pulsing break label should draw a highlight pill');
  assert.equal(arcCount, 1, 'Only pulsing break should draw confirmation ripple ring');
  assert.ok(strokeCount >= 4, 'Pulsing break draws halo glow, ripple ring, and pill outline');
  assert.ok(drawnTexts.includes('CH'));
  assert.ok(drawnTexts.includes('BS'));
});

test('computeAdaptivePriceAxisWidth tightens panel width for short prices and expands for high-digit prices', async () => {
  const { computeAdaptivePriceAxisWidth } = await import('../../src/chart/velaDrawings.ts');

  const compactTwoDec = computeAdaptivePriceAxisWidth({
    samplePrices: [71.92, 74.15],
    priceScale: 2,
    countdownText: '04:21',
    fontSize: 11,
  });
  assert.ok(
    compactTwoDec >= 40 && compactTwoDec <= 46,
    `Expected compact width 40..46 for 71.92, got ${compactTwoDec}`
  );

  const fourDecAlt = computeAdaptivePriceAxisWidth({
    samplePrices: [0.1744, 0.1812],
    priceScale: 4,
    countdownText: '04:21',
    fontSize: 11,
  });
  assert.ok(
    fourDecAlt >= 44 && fourDecAlt <= 52,
    `Expected narrower width 44..52 for 0.1744 vs legacy 64px, got ${fourDecAlt}`
  );

  const btcHighPrice = computeAdaptivePriceAxisWidth({
    samplePrices: [88420.5, 91250.25],
    priceScale: 2,
    countdownText: '04:21',
    fontSize: 11,
  });
  assert.ok(
    btcHighPrice > fourDecAlt && btcHighPrice <= 88,
    `Expected BTC price width (${btcHighPrice}) > 4-dec alt (${fourDecAlt})`
  );

  const microCap = computeAdaptivePriceAxisWidth({
    samplePrices: [0.00012345],
    priceScale: 8,
    fontSize: 11,
  });
  assert.ok(
    microCap >= 68 && microCap <= 88,
    `Expected microcap 8-dec width 68..88, got ${microCap}`
  );
});

test('applyAdaptivePriceAxisWidth updates Vela NativeRenderer rightAxisW, syncSize, axisScaleButtons, and survives refreshAxisWidth', async () => {
  const { applyAdaptivePriceAxisWidth } = await import('../../src/chart/velaDrawings.ts');

  let syncCount = 0;
  let gutterCount = 0;
  let scrollBtnCount = 0;
  let ownCols = 0;
  const clusterStyle: Record<string, string> = { display: 'flex', width: '63px', right: '0px', gap: '3px' };
  const btnChildren = [
    { tagName: 'BUTTON', style: {} as Record<string, string> },
    { tagName: 'BUTTON', style: {} as Record<string, string> },
    { tagName: 'BUTTON', style: {} as Record<string, string> },
  ];

  const fakeNative = {
    rightAxisW: 64,
    coords: { width: 320 },
    maxOwnScaleColumns: () => ownCols,
    publishGutters: () => {
      gutterCount += 1;
    },
    repositionScrollButton: () => {
      scrollBtnCount += 1;
    },
    syncSize: () => {
      syncCount += 1;
    },
    refreshAxisWidth: () => {
      fakeNative.rightAxisW = 64 + 56 * ownCols;
      return true;
    },
    axisScaleButtons: {
      cluster: {
        style: clusterStyle,
        children: btnChildren,
      },
      reposition() {
        clusterStyle.right = `${fakeNative.rightAxisW - 64}px`;
      },
    },
  };

  const fakeChart = { rendererPort: fakeNative };

  const applied = applyAdaptivePriceAxisWidth(fakeChart, 44);
  assert.equal(applied, 44);
  assert.equal(fakeNative.rightAxisW, 44);
  assert.equal(syncCount, 1);
  assert.equal(gutterCount, 1);
  assert.equal(scrollBtnCount, 1);
  assert.equal(clusterStyle.width, '43px');
  assert.equal(clusterStyle.right, '0px');
  assert.equal(btnChildren[0].style.width, '12px');

  // Calling Vela's internal refreshAxisWidth when adding an own-scale column preserves dynamic master width (44 + 56 = 100)
  ownCols = 1;
  fakeNative.refreshAxisWidth();
  assert.equal(fakeNative.rightAxisW, 100);
  assert.equal(syncCount, 2);
});

test('computeExponentialBackoffMs and evaluateStreamStallState implement exponential backoff and stalled stream heartbeat detection', async () => {
  const {
    computeExponentialBackoffMs,
    evaluateStreamStallState,
    WS_BASE_RETRY_MS,
    WS_MAX_RETRY_MS,
    WS_STALLED_STREAM_MS,
    WS_STALLED_FORCE_RECONNECT_MS,
  } = await import('../../src/lib/wsClient.ts');

  // Exponential backoff doubles deterministically when jitter=0 and caps at WS_MAX_RETRY_MS (30s)
  assert.equal(computeExponentialBackoffMs(0, WS_BASE_RETRY_MS, WS_MAX_RETRY_MS, 0), 1_000);
  assert.equal(computeExponentialBackoffMs(1, WS_BASE_RETRY_MS, WS_MAX_RETRY_MS, 0), 2_000);
  assert.equal(computeExponentialBackoffMs(2, WS_BASE_RETRY_MS, WS_MAX_RETRY_MS, 0), 4_000);
  assert.equal(computeExponentialBackoffMs(3, WS_BASE_RETRY_MS, WS_MAX_RETRY_MS, 0), 8_000);
  assert.equal(computeExponentialBackoffMs(10, WS_BASE_RETRY_MS, WS_MAX_RETRY_MS, 0), 30_000);

  // Jitter stays within [baseDelay, WS_MAX_RETRY_MS]
  const jittered = computeExponentialBackoffMs(2, WS_BASE_RETRY_MS, WS_MAX_RETRY_MS, 0.75);
  assert.ok(jittered >= 4_000 && jittered <= 4_400, `Expected jittered 4000..4400, got ${jittered}`);

  // Freshly receiving data -> healthy (not stalled)
  const healthy = evaluateStreamStallState({
    socketOpen: true,
    upstreamConnected: true,
    activeTopicCount: 5,
    connectedAtMs: 90_000,
    lastDataAtMs: 100_000,
    lastPingSentAtMs: 95_000,
    lastPongReceivedAtMs: 95_020,
    nowMs: 105_000,
  });
  assert.deepEqual(healthy, {
    stalled: false,
    shouldResubscribe: false,
    shouldForceReconnect: false,
  });

  // Open socket + subscribed topics + no data for >12s -> stalled=true (status indicator warns user & triggers resubscribe)
  const stalled = evaluateStreamStallState({
    socketOpen: true,
    upstreamConnected: true,
    activeTopicCount: 5,
    connectedAtMs: 90_000,
    lastDataAtMs: 100_000,
    lastPingSentAtMs: 95_000,
    lastPongReceivedAtMs: 95_020,
    nowMs: 100_000 + WS_STALLED_STREAM_MS + 500,
  });
  assert.deepEqual(stalled, {
    stalled: true,
    shouldResubscribe: true,
    shouldForceReconnect: false,
  });

  // Open socket + subscribed topics + no data for >28s -> stalled=true & shouldForceReconnect=true
  const deadStream = evaluateStreamStallState({
    socketOpen: true,
    upstreamConnected: true,
    activeTopicCount: 5,
    connectedAtMs: 90_000,
    lastDataAtMs: 100_000,
    lastPingSentAtMs: 95_000,
    lastPongReceivedAtMs: 95_020,
    nowMs: 100_000 + WS_STALLED_FORCE_RECONNECT_MS + 500,
  });
  assert.deepEqual(deadStream, {
    stalled: true,
    shouldResubscribe: false,
    shouldForceReconnect: true,
  });
});

test('installVelaPositionPainter paints R:R, TP points/%, and SL points/% detail pills onto top canvas when an interleaved Long/Short drawing is clicked', async () => {
  const { installVelaPositionPainter } = await import('../../src/chart/velaDrawings.ts');

  const drawnTexts: string[] = [];
  const makeFakeCtx = () =>
    ({
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      moveTo: () => {},
      lineTo: () => {},
      quadraticCurveTo: () => {},
      closePath: () => {},
      fill: () => {},
      stroke: () => {},
      fillRect: () => {},
      setLineDash: () => {},
      measureText: (txt: string) => ({ width: txt.length * 7 }),
      fillText: (txt: string) => {
        drawnTexts.push(txt);
      },
    }) as unknown as CanvasRenderingContext2D;

  const topCtx = makeFakeCtx();
  const longDrawing = {
    id: 'pos-clicked-1',
    type: 'longposition',
    paneId: 'price',
    visible: true,
    anchors: [
      { time: 1_000, price: 1724.22 }, // Entry
      { time: 2_000, price: 1714.64 }, // SL (-9.58 / 0.556%)
      { time: 2_000, price: 1743.07 }, // TP (+18.85 / 1.093%, R:R 1.97)
    ],
  };

  const selectedSet = new Set<string>();
  const fakeChart = {
    rendererPort: {
      userDrawings: {
        ctx: topCtx,
        drawings: [longDrawing],
        selectedIds: selectedSet,
        lifted: new Set<string>(),
        isInterleaved: () => true,
        deps: {
          projector: () => ({
            width: 800,
            height: 500,
            xOf: (t: number) => (t === 1_000 ? 120 : 320),
            yOf: (p: number) => 2000 - p,
          }),
        },
        painter: {
          targets: { selected: selectedSet, dragged: null },
          paintPosition: () => {},
        },
        render() {
          // Simulates Vela's UserDrawingController.render() when drawing is interleaved and NOT lifted:
          // Vela only paints highlight dots on topCtx and does NOT call painter.paintPosition!
        },
      },
    },
  };

  installVelaPositionPainter(fakeChart, () => ({
    priceScale: 2,
    tickSize: 0.01,
    livePrice: 1726.45,
  }));

  // 1. Unselected -> details stay hidden
  fakeChart.rendererPort.userDrawings.render();
  assert.equal(drawnTexts.length, 0, 'Unselected position drawing should keep detail pills hidden');

  // 2. Clicked / Selected (even while interleaved & not lifted) -> paints Target, Stop, and R:R pills on topCtx!
  selectedSet.add('pos-clicked-1');
  fakeChart.rendererPort.userDrawings.render();
  assert.ok(
    drawnTexts.includes('18.85 (1.093%) 1,885 5098.38'),
    `Expected Target TP points/% pill in ${JSON.stringify(drawnTexts)}`
  );
  assert.ok(
    drawnTexts.includes('9.58 (0.556%) 958 4950'),
    `Expected Stop SL points/% pill in ${JSON.stringify(drawnTexts)}`
  );
  assert.ok(
    drawnTexts.includes('1.97'),
    `Expected Center R:R pill in ${JSON.stringify(drawnTexts)}`
  );
});

test('saveFloatingToolbarPosition, loadSavedFloatingToolbarPosition, and resolveFloatingToolbarPosition persist movable .vela-dpop location across drawings', async () => {
  const {
    saveFloatingToolbarPosition,
    loadSavedFloatingToolbarPosition,
    clearSavedFloatingToolbarPosition,
    resolveFloatingToolbarPosition,
  } = await import('../../src/chart/velaDrawings.ts');

  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
    removeItem: (k: string) => {
      mem.delete(k);
    },
  };

  // Without saved position -> positions relative to drawing anchor
  assert.equal(loadSavedFloatingToolbarPosition(mockStorage), null);
  const initialPos = resolveFloatingToolbarPosition({
    saved: null,
    anchor: { x: 300, y: 200, w: 100, h: 80 },
    hostWidth: 1000,
    hostHeight: 600,
    popupWidth: 260,
    popupHeight: 38,
    isMobile: false,
  });
  assert.equal(initialPos.fromSaved, false);
  assert.equal(initialPos.left, 220);
  assert.equal(initialPos.top, 152);

  // User drags floating toolbar to top-right area (e.g. left=640, top=54 on 1000x600 chart)
  saveFloatingToolbarPosition(
    {
      xRatio: 640 / (1000 - 260),
      yRatio: 54 / (600 - 38),
      leftPx: 640,
      topPx: 54,
    },
    mockStorage
  );

  const loaded = loadSavedFloatingToolbarPosition(mockStorage);
  assert.ok(loaded);
  assert.equal(loaded.leftPx, 640);
  assert.equal(loaded.topPx, 54);

  // Next drawing at a completely different anchor (x=120, y=450) opens at the user's saved location!
  const nextDrawingPos = resolveFloatingToolbarPosition({
    saved: loaded,
    anchor: { x: 120, y: 450, w: 80, h: 60 },
    hostWidth: 1000,
    hostHeight: 600,
    popupWidth: 260,
    popupHeight: 38,
    isMobile: false,
  });
  assert.equal(nextDrawingPos.fromSaved, true);
  assert.equal(nextDrawingPos.left, 640);
  assert.equal(nextDrawingPos.top, 54);

  clearSavedFloatingToolbarPosition(mockStorage);
  assert.equal(loadSavedFloatingToolbarPosition(mockStorage), null);
});

test('drawingHasStyleSupport, resolveTemplateTargetType, sortDrawingTemplates, and extractTemplatePreviewColor power the TradingView ⊞+ template dropdown', async () => {
  const {
    drawingHasStyleSupport,
    resolveTemplateTargetType,
    sortDrawingTemplates,
    extractTemplatePreviewColor,
    registerSentinelDrawingIcons,
  } = await import('../../src/chart/velaDrawings.ts');

  registerSentinelDrawingIcons();

  assert.equal(drawingHasStyleSupport(null), false);
  assert.equal(drawingHasStyleSupport({ type: 'trendline', style: { lineColor: '#ff4d6d' } }), true);
  assert.equal(drawingHasStyleSupport({ type: 'longposition', props: { profitColor: '#10b981' } }), true);

  assert.equal(
    resolveTemplateTargetType([
      { type: 'trendline', style: { lineColor: '#ff4d6d' } },
      { type: 'trendline', style: { lineColor: '#00e0ff' } },
    ]),
    'trendline'
  );
  // Mixed drawing types cannot share a single tool template list
  assert.equal(
    resolveTemplateTargetType([
      { type: 'trendline', style: { lineColor: '#ff4d6d' } },
      { type: 'box', style: { lineColor: '#00e0ff' } },
    ]),
    null
  );

  const unsorted = [
    { name: 'Swing Low', settings: { style: { lineColor: '#ff4d6d' } } },
    { name: '$$$', settings: { style: { lineColor: '#00ff9d' } } },
    { name: '2nd Tap $$$', settings: { style: { lineColor: '#00e0ff' } } },
    { name: 'Csd', settings: { style: { lineColor: '#f5bf35' } } },
    { name: 'iFVG', settings: { style: { fillColor: '#8b5cf6' } } },
  ];
  const sorted = sortDrawingTemplates(unsorted);
  assert.deepEqual(
    sorted.map((s) => s.name),
    ['$$$', '2nd Tap $$$', 'Csd', 'iFVG', 'Swing Low']
  );
  assert.equal(extractTemplatePreviewColor(sorted[0].settings), '#00ff9d');
  assert.equal(extractTemplatePreviewColor(sorted[3].settings), '#8b5cf6');
});

test('selectNextStreamTransport and parseDirectBybitWsFrame handle 3-tier ws -> sse -> direct-bybit failover', async () => {
  const { selectNextStreamTransport, parseDirectBybitWsFrame } = await import(
    '../../src/lib/wsClient.ts'
  );

  // Handshake failure (failedWithoutOpen === true) fails over immediately to next tier
  assert.equal(selectNextStreamTransport('ws', true, 1), 'sse');
  assert.equal(selectNextStreamTransport('sse', true, 1), 'direct-bybit');
  assert.equal(selectNextStreamTransport('direct-bybit', true, 3), 'ws');

  // If connection previously opened (failedWithoutOpen === false), retries same transport once before failing over
  assert.equal(selectNextStreamTransport('ws', false, 1), 'ws');
  assert.equal(selectNextStreamTransport('ws', false, 2), 'sse');

  // Direct Bybit kline frame parses into standard ServerWsMessage[]
  const klineFrame = JSON.stringify({
    topic: 'kline.5.BTCUSDT',
    ts: 1710000005000,
    data: [
      {
        start: 1710000000000,
        end: 1710000299999,
        interval: '5',
        open: '84000.5',
        high: '84250.0',
        low: '83910.0',
        close: '84120.5',
        volume: '142.35',
        turnover: '11975000.25',
        confirm: false,
      },
    ],
  });
  const parsedKlines = parseDirectBybitWsFrame(klineFrame);
  assert.equal(parsedKlines.length, 1);
  const parsedKline = parsedKlines[0];
  assert.ok(parsedKline && parsedKline.type === 'kline');
  assert.equal(parsedKline.symbol, 'BTCUSDT');
  assert.equal(parsedKline.interval, '5');
  assert.equal(parsedKline.data.close, 84120.5);

  // Direct Bybit ticker frame parses into standard ServerWsMessage[]
  const tickerFrame = JSON.stringify({
    topic: 'tickers.BTCUSDT',
    ts: 1710000006000,
    data: {
      symbol: 'BTCUSDT',
      lastPrice: '84125.0',
      price24hPcnt: '0.0245',
      highPrice24h: '85000.0',
      lowPrice24h: '82000.0',
      turnover24h: '4500000000',
      volume24h: '54000',
      fundingRate: '0.0001',
      nextFundingTime: '1710028800000',
      openInterestValue: '2100000000',
      markPrice: '84124.5',
      indexPrice: '84120.0',
    },
  });
  const parsedTickers = parseDirectBybitWsFrame(tickerFrame);
  assert.equal(parsedTickers.length, 1);
  const parsedTicker = parsedTickers[0];
  assert.ok(parsedTicker && parsedTicker.type === 'ticker');
  assert.equal(parsedTicker.symbol, 'BTCUSDT');
  assert.equal(parsedTicker.data.lastPrice, 84125);
  assert.equal(parsedTicker.data.markPrice, 84124.5);
});

test('AppDatabase persists user_paper_accounts across SQLite reopen', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { AppDatabase } = await import('../db/database.ts');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-paper-db-'));
  const dbPath1 = path.join(tmpDir, 'db1.sqlite');

  const db1 = new AppDatabase(dbPath1);
  const user = db1.createUser('trader@sentinel.test', 'Trader', 'hash123');

  let acct = createDefaultPaperAccount(10_000);
  acct = placePaperOrder(acct, {
    id: 'sync-ord-1',
    symbol: 'BTCUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 0.5,
    entryPrice: 80000,
    livePrice: 83000,
    leverage: 10,
    takeProfit: 86000,
    stopLoss: 78500,
  });

  const saved = db1.savePaperAccount(user.id, acct, 1_710_555_000_000);
  assert.equal(saved.updatedAt, 1_710_555_000_000);
  assert.equal(saved.state.orders.length, 1);
  assert.equal(saved.state.orders[0].id, 'sync-ord-1');

  const loaded = db1.getPaperAccount(user.id);
  assert.ok(loaded);
  assert.equal(loaded.state.orders.length, 1);
  assert.equal(loaded.state.orders[0].price, 80000);
  assert.equal(loaded.updatedAt, 1_710_555_000_000);
  db1.close();

  const db2 = new AppDatabase(dbPath1);
  const restored = db2.getPaperAccount(user.id);
  assert.ok(restored);
  assert.equal(restored.state.orders.length, 1);
  assert.equal(restored.state.orders[0].id, 'sync-ord-1');
  assert.equal(restored.updatedAt, 1_710_555_000_000);

  db2.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Long/Short position width handle (index 3) resizes width without modifying Entry, SL, or TP prices', async () => {
  const {
    clampPositionAnchors,
    registerSentinelDrawingIcons,
    VELA_LONG_POSITION_TYPE,
  } = await import('../../src/chart/velaDrawings.ts');
  const { getDrawingType } = await import('@luxalgo/vela');

  registerSentinelDrawingIcons();
  const longMeta = getDrawingType(VELA_LONG_POSITION_TYPE);
  assert.ok(longMeta, 'longposition tool should be registered');

  const drawing = longMeta.create({
    id: 'pos-width-1',
    type: VELA_LONG_POSITION_TYPE,
    paneId: 'price',
    anchors: [
      { time: 1_700_000_000_000, price: 100 },
      { time: 1_700_003_600_000, price: 95 },
      { time: 1_700_003_600_000, price: 110.5 },
    ],
    style: longMeta.defaultStyle,
    zIndex: 0,
    visible: true,
    locked: false,
  }) as unknown as {
    anchors: Array<{ time: number; price: number }>;
    handlePoints: (proj: unknown) => Array<[number, number]>;
    hitHandle: (px: number, py: number, proj: unknown, tol: number) => number;
    dragHandle: (index: number, pt: { time: number; price: number }) => void;
    constrainHandleDrag: (index: number) => void;
  };

  const proj = {
    xOf: (t: number) => (t - 1_700_000_000_000) / 60_000, // 1px per minute -> x1=0, x2=60
    yOf: (p: number) => 200 - p, // ey=100, sy=105, ty=89.5
  };

  const pts = drawing.handlePoints(proj);
  assert.equal(pts.length, 4, 'Position drawing must expose 4 TradingView handles');
  assert.deepEqual(pts[0], [0, 100]); // Left Entry
  assert.deepEqual(pts[1], [0, 105]); // Left SL
  assert.deepEqual(pts[2], [0, 89.5]); // Left TP
  assert.deepEqual(pts[3], [60, 100]); // Right Entry width touch point

  // Hit-testing right-edge Entry touch point returns handle index 3
  assert.equal(drawing.hitHandle(60, 100, proj, 6), 3);
  assert.equal(drawing.hitHandle(0, 100, proj, 6), 0);

  // Dragging handle 3 horizontally changes width ONLY (even if cursor Y moves vertically)
  drawing.dragHandle(3, { time: 1_700_007_200_000, price: 125 });
  drawing.constrainHandleDrag(3);
  assert.equal(drawing.anchors[0].time, 1_700_000_000_000);
  assert.equal(drawing.anchors[0].price, 100);
  assert.equal(drawing.anchors[1].time, 1_700_007_200_000);
  assert.equal(drawing.anchors[1].price, 95);
  assert.equal(drawing.anchors[2].time, 1_700_007_200_000);
  assert.equal(drawing.anchors[2].price, 110.5);

  // Dragging SL (handle 1) vertically preserves exact box width
  drawing.dragHandle(1, { time: 1_700_000_000_000, price: 96 });
  drawing.constrainHandleDrag(1);
  assert.equal(drawing.anchors[1].price, 96);
  assert.equal(drawing.anchors[1].time, 1_700_007_200_000);
  assert.equal(drawing.anchors[2].time, 1_700_007_200_000);

  // Width clamp enforces minimum time span when dragged left of entry
  const clampedMin = clampPositionAnchors(
    [
      { time: 1_700_000_000_000, price: 100 },
      { time: 1_699_999_000_000, price: 95 },
      { time: 1_699_999_000_000, price: 110 },
    ],
    'long',
    { draggedIndex: 3, minTimeSpanMs: 60_000 }
  );
  assert.equal(clampedMin[1].time, 1_700_000_060_000);
  assert.equal(clampedMin[2].time, 1_700_000_060_000);
  assert.equal(clampedMin[0].price, 100);
  assert.equal(clampedMin[1].price, 95);
  assert.equal(clampedMin[2].price, 110);
});

test('computePositionPriceProgress tracks pending, live open price movement, TP hit, and SL hit for Long & Short', async () => {
  const { computePositionPriceProgress } = await import('../../src/chart/velaDrawings.ts');

  const baseSec = 1_700_000_000;
  const candles = [
    { time: baseSec, open: 105, high: 106, low: 102, close: 103 }, // above entry 100
    { time: baseSec + 900, open: 103, high: 103, low: 99.5, close: 101 }, // touches entry 100!
    { time: baseSec + 1800, open: 101, high: 104, low: 100.5, close: 103.5 }, // open in profit
    { time: baseSec + 2700, open: 103.5, high: 111, low: 103, close: 109 }, // hits TP 110!
    { time: baseSec + 3600, open: 109, high: 109, low: 94, close: 95 }, // later drops past SL (must stay frozen at TP!)
  ];

  // 1. Pending (box starts after all candles)
  const pending = computePositionPriceProgress({
    direction: 'long',
    entryTimeMs: (baseSec + 10_000) * 1000,
    rightTimeMs: (baseSec + 20_000) * 1000,
    entryPrice: 100,
    stopPrice: 95,
    targetPrice: 110,
    candles,
    livePrice: 102,
  });
  assert.equal(pending.status, 'pending');

  // 2. Live open trade updates dynamically when livePrice changes
  const openCandles = candles.slice(0, 3);
  const open1 = computePositionPriceProgress({
    direction: 'long',
    entryTimeMs: baseSec * 1000,
    rightTimeMs: (baseSec + 7200) * 1000,
    entryPrice: 100,
    stopPrice: 95,
    targetPrice: 110,
    candles: openCandles,
    livePrice: 104.25,
  });
  assert.equal(open1.status, 'open');
  assert.equal(open1.entryTimeMs, (baseSec + 900) * 1000);
  assert.equal(open1.endTimeMs, (baseSec + 1800) * 1000);
  assert.equal(open1.endPrice, 104.25);
  assert.equal(open1.pnlPoints, 4.25);

  const open2 = computePositionPriceProgress({
    direction: 'long',
    entryTimeMs: baseSec * 1000,
    rightTimeMs: (baseSec + 7200) * 1000,
    entryPrice: 100,
    stopPrice: 95,
    targetPrice: 110,
    candles: openCandles,
    livePrice: 98.5,
  });
  assert.equal(open2.status, 'open');
  assert.equal(open2.endPrice, 98.5);
  assert.equal(open2.pnlPoints, -1.5);

  // 3. Target hit freezes diagonal arrow at TP candle even when later candles fall
  const hitTp = computePositionPriceProgress({
    direction: 'long',
    entryTimeMs: baseSec * 1000,
    rightTimeMs: (baseSec + 7200) * 1000,
    entryPrice: 100,
    stopPrice: 95,
    targetPrice: 110,
    candles,
    livePrice: 95,
  });
  assert.equal(hitTp.status, 'target');
  assert.equal(hitTp.entryTimeMs, (baseSec + 900) * 1000);
  assert.equal(hitTp.endTimeMs, (baseSec + 2700) * 1000);
  assert.equal(hitTp.endPrice, 110);
  assert.equal(hitTp.pnlPoints, 10);

  // 4. Short position hitting Stop Loss freezes at SL candle
  const shortHitSl = computePositionPriceProgress({
    direction: 'short',
    entryTimeMs: baseSec * 1000,
    rightTimeMs: (baseSec + 7200) * 1000,
    entryPrice: 102,
    stopPrice: 108,
    targetPrice: 92,
    candles,
    livePrice: 95,
  });
  assert.equal(shortHitSl.status, 'stop');
  assert.equal(shortHitSl.entryTimeMs, baseSec * 1000);
  assert.equal(shortHitSl.endTimeMs, (baseSec + 2700) * 1000);
  assert.equal(shortHitSl.endPrice, 108);
  assert.equal(shortHitSl.pnlPoints, -6);
});

test('computeAdaptivePriceAxisWidth normalizes proportional digits to 8 and applies hysteresis to prevent drag wiggling', async () => {
  const { computeAdaptivePriceAxisWidth, normalizeNumericTemplateForWidth } = await import(
    '../../src/chart/velaDrawings.ts'
  );

  assert.equal(normalizeNumericTemplateForWidth('68111.11'), '88888.88');
  assert.equal(normalizeNumericTemplateForWidth('01:11'), '88:88');

  // Simulate proportional font like Chakra Petch where '1' is 4.5px wide and '8' is 6.8px wide
  const proportionalMeasure = (text: string): number => {
    let w = 0;
    for (const ch of text) {
      if (ch === '1') w += 4.5;
      else if (ch === '.') w += 3.2;
      else w += 6.8;
    }
    return w;
  };

  const wNarrowDigits = computeAdaptivePriceAxisWidth({
    samplePrices: [61111.11, 61115.11],
    priceScale: 2,
    measureTextPx: proportionalMeasure,
  });
  const wWideDigits = computeAdaptivePriceAxisWidth({
    samplePrices: [68888.88, 68899.88],
    priceScale: 2,
    measureTextPx: proportionalMeasure,
  });

  // Because digits are normalized to '8', 61111.11 and 68888.88 produce the EXACT same axis width (0px wiggle!)
  assert.equal(wNarrowDigits, wWideDigits);

  // Hysteresis: small 1-5px decreases keep previousWidthPx, while increases or >=6px full-digit drops update immediately
  const heldWidth = computeAdaptivePriceAxisWidth({
    samplePrices: [68888.88],
    priceScale: 2,
    measureTextPx: proportionalMeasure,
    previousWidthPx: wWideDigits + 3,
  });
  assert.equal(heldWidth, wWideDigits + 3);

  const shrunkWidth = computeAdaptivePriceAxisWidth({
    samplePrices: [88.88],
    priceScale: 2,
    measureTextPx: proportionalMeasure,
    previousWidthPx: wWideDigits,
  });
  assert.ok(shrunkWidth < wWideDigits);
});

test('installVelaSmoothDragSupport eliminates 2px DRAG_SLOP autoscale snap, syncs startRightOffset, and eases autoscale steps during drag', async () => {
  const {
    installVelaSmoothDragSupport,
    isVelaChartDragging,
    invalidateVelaScene,
  } = await import('../../src/chart/velaDrawings.ts');

  let beginPricePanCalls: Array<{ y: number; createIfAuto?: boolean }> = [];
  let invalidatedLevels: number[] = [];
  let autoScaleLocked = false;

  const fakeNative = {
    input: {
      dragging: false,
      verticalPan: false,
      freePending: false,
      startX: 0,
      startY: 0,
      startRightOffset: 0,
      deps: {
        getViewport: () => ({ barSpacing: 10, rightOffset: 12.5 }),
        beginPricePan: (y: number, createIfAuto?: boolean) => {
          beginPricePanCalls.push({ y, createIfAuto });
          return true;
        },
      },
      onDown(_e: PointerEvent) {
        // Simulate Vela's native InputController.onDown reading an unclamped rightOffset (18)
        // and deferring verticalPan behind freePending = true when manualScale is null
        this.dragging = true;
        this.startX = 200;
        this.startY = 140;
        this.startRightOffset = 18;
        this.verticalPan = false;
        this.freePending = true;
      },
    },
    panes: [
      {
        kind: 'price',
        heightPx: 400,
        scale: { min: 100, max: 200 },
        scaleTarget: { min: 100, max: 200 },
        manualScale: null as { min: number; max: number } | null,
      },
    ],
    computeScales() {
      // Simulate Vela's native computeScales snapping pane.scale to scaleTarget when an edge candle enters view
      for (const p of this.panes) {
        if (p.manualScale === null) {
          p.scale = { ...p.scaleTarget };
        }
      }
    },
    scheduler: {
      invalidate(lvl: number) {
        invalidatedLevels.push(lvl);
      },
    },
  };

  const fakeChart = { rendererPort: fakeNative };

  assert.equal(isVelaChartDragging(fakeChart), false);
  assert.equal(invalidateVelaScene(fakeChart, 3), true);
  assert.deepEqual(invalidatedLevels, [3]);

  const uninstall = installVelaSmoothDragSupport(fakeChart, {
    isAutoScaleLocked: () => autoScaleLocked,
  });

  // 1. When Auto-Scale is OFF (free 2D pan mode), pointerdown immediately locks startRightOffset to 12.5
  // and activates beginPricePan(140, true) with 0px slop (freePending = false, verticalPan = true)
  fakeNative.input.onDown({} as PointerEvent);
  assert.equal(isVelaChartDragging(fakeChart), true);
  assert.equal(fakeNative.input.startRightOffset, 12.5);
  assert.equal(fakeNative.input.verticalPan, true);
  assert.equal(fakeNative.input.freePending, false);
  assert.deepEqual(beginPricePanCalls, [{ y: 140, createIfAuto: true }]);

  // 2. When Auto-Scale is locked ON, pointerdown keeps Auto-Scale active (verticalPan = false, freePending = false)
  // and computeScales smoothly interpolates pane.scale instead of snapping 100% in 1 frame
  autoScaleLocked = true;
  beginPricePanCalls = [];
  fakeNative.input.onDown({} as PointerEvent);
  assert.equal(fakeNative.input.verticalPan, false);
  assert.equal(fakeNative.input.freePending, false);
  assert.equal(beginPricePanCalls.length, 0);

  fakeNative.panes[0].scale = { min: 100, max: 200 };
  fakeNative.panes[0].scaleTarget = { min: 90, max: 220 };
  fakeNative.computeScales();

  // Eased scale moves 32% toward target instead of jumping directly to [90, 220]
  assert.ok(fakeNative.panes[0].scale.min < 100 && fakeNative.panes[0].scale.min > 90);
  assert.ok(fakeNative.panes[0].scale.max > 200 && fakeNative.panes[0].scale.max < 220);

  uninstall();
});

test('resolveSelectedDrawingAxisTags shows price levels strictly for selected drawings (including boxes) and hides unselected/time-only/subpane drawings', () => {
  const box: SerializedDrawing = {
    id: 'box-1',
    type: 'box',
    paneId: 'price',
    anchors: [
      { time: 1000, price: 95.5 },
      { time: 2000, price: 102.25 },
    ],
    style: { lineColor: '#38bdf880', fillColor: 'rgba(56, 189, 248, 0.15)', lineWidth: 1, lineStyle: 'solid' },
    zIndex: 1,
    visible: true,
    locked: false,
    createdAt: 1_700_000_000_000,
  };
  const flatBox: SerializedDrawing = {
    id: 'box-flat',
    type: 'box',
    paneId: 'price',
    anchors: [
      { time: 1000, price: 100 },
      { time: 2000, price: 100 },
    ],
    style: { lineColor: '#f59e0b', lineWidth: 1, lineStyle: 'solid' },
    zIndex: 1,
    visible: true,
    locked: false,
    createdAt: 1_700_000_000_001,
  };
  const hline: SerializedDrawing = {
    id: 'hl-1',
    type: 'hline',
    paneId: 'price',
    anchors: [{ time: 1000, price: 88.4 }],
    style: { lineColor: '#10b981', lineWidth: 1, lineStyle: 'solid' },
    zIndex: 1,
    visible: true,
    locked: false,
    createdAt: 1_700_000_000_002,
  };
  const vline: SerializedDrawing = {
    id: 'vl-1',
    type: 'vline',
    paneId: 'price',
    anchors: [{ time: 1500, price: 99 }],
    style: { lineColor: '#ffffff', lineWidth: 1, lineStyle: 'solid' },
    zIndex: 1,
    visible: true,
    locked: false,
    createdAt: 1_700_000_000_003,
  };
  const rsiLine: SerializedDrawing = {
    id: 'rsi-hl',
    type: 'hline',
    paneId: 'rsi',
    anchors: [{ time: 1000, price: 70 }],
    style: { lineColor: '#a855f7', lineWidth: 1, lineStyle: 'solid' },
    zIndex: 1,
    visible: true,
    locked: false,
    createdAt: 1_700_000_000_004,
  };
  const hiddenBox: SerializedDrawing = {
    ...box,
    id: 'box-hidden',
    visible: false,
  };

  const all = [box, flatBox, hline, vline, rsiLine, hiddenBox];

  // Unselected returns nothing
  assert.deepEqual(resolveSelectedDrawingAxisTags(all, []), []);

  // Selected box returns [top, bottom] with opaque border color and readable ink
  const boxTags = resolveSelectedDrawingAxisTags(all, ['box-1']);
  assert.equal(boxTags.length, 2);
  assert.deepEqual(
    boxTags.map((t) => t.price),
    [102.25, 95.5]
  );
  assert.equal(boxTags[0].bgColor, '#38bdf8');
  assert.equal(boxTags[0].textColor, getContrastTextColor('#38bdf8'));

  // Zero-height box deduplicates to 1 price level
  const flatTags = resolveSelectedDrawingAxisTags(all, ['box-flat']);
  assert.equal(flatTags.length, 1);
  assert.equal(flatTags[0].price, 100);

  // hline works; vline (time-only), rsi-pane drawing, and hidden drawing produce zero tags
  const mixedTags = resolveSelectedDrawingAxisTags(all, ['hl-1', 'vl-1', 'rsi-hl', 'box-hidden']);
  assert.equal(mixedTags.length, 1);
  assert.equal(mixedTags[0].drawingId, 'hl-1');
  assert.equal(mixedTags[0].price, 88.4);
  assert.equal(mixedTags[0].bgColor, '#10b981');
});

test('resolveOpaqueAxisTagColor strips translucency and handles transparent fallbacks', () => {
  assert.equal(resolveOpaqueAxisTagColor('#2962FF26'), '#2962ff');
  assert.equal(resolveOpaqueAxisTagColor('rgba(16, 185, 129, 0.25)'), '#10b981');
  assert.equal(resolveOpaqueAxisTagColor('#fff'), '#ffffff');
  assert.equal(resolveOpaqueAxisTagColor('rgba(0, 0, 0, 0)', '#f43f5e'), '#f43f5e');
  assert.equal(resolveOpaqueAxisTagColor('transparent', '#38bdf8'), '#38bdf8');
});

test('resolveLiveSelectedDrawingAxisTags tracks live drags and Ctrl+drag clones while ignoring hover-only drawings', () => {
  const liveBox = {
    id: 'box-live',
    type: 'box',
    paneId: 'price',
    visible: true,
    anchors: [
      { time: 1000, price: 210 },
      { time: 2000, price: 230 },
    ],
    style: { lineColor: '#38bdf8', fillColor: '#38bdf826' },
  };
  const hoveredOnlyTrend = {
    id: 'tl-hovered',
    type: 'trendline',
    paneId: 'price',
    visible: true,
    anchors: [
      { time: 1000, price: 205 },
      { time: 2000, price: 225 },
    ],
    style: { lineColor: '#f59e0b' },
  };
  const selectedPos = {
    id: 'pos-live',
    type: 'longposition',
    paneId: 'price',
    visible: true,
    anchors: [
      { time: 1000, price: 200 },
      { time: 2000, price: 190 },
      { time: 2000, price: 240 },
    ],
  };

  const fakeChart = {
    rendererPort: {
      userDrawings: {
        drawings: [liveBox, hoveredOnlyTrend, selectedPos],
        selectedIds: new Set<string>(),
        painter: { targets: { hovered: 'tl-hovered', selected: new Set<string>() } },
        interaction: { state: { kind: 'idle' } as Record<string, unknown> },
      },
    },
  };

  // Hover-only must produce zero tags
  assert.deepEqual(resolveLiveSelectedDrawingAxisTags(fakeChart, ['box-live']), []);

  // Selecting box-live + pos-live excludes pos-live when requested and tracks live anchor mutations
  fakeChart.rendererPort.userDrawings.selectedIds = new Set(['box-live', 'pos-live']);
  liveBox.anchors[1].price = 236.5;

  const tags = resolveLiveSelectedDrawingAxisTags(fakeChart, undefined, {
    excludeDrawingIds: ['pos-live'],
  });
  assert.deepEqual(
    tags.map((t) => [t.drawingId, t.price]),
    [
      ['box-live', 236.5],
      ['box-live', 210],
    ]
  );

  // Active Ctrl+drag clone overrides source geometry mid-drag
  fakeChart.rendererPort.userDrawings.interaction.state = {
    kind: 'pressed',
    moved: true,
    clones: [
      {
        d: {
          id: 'box-clone',
          type: 'box',
          paneId: 'price',
          visible: true,
          anchors: [
            { time: 1000, price: 250 },
            { time: 2000, price: 265 },
          ],
          style: { lineColor: '#10b981' },
        },
      },
    ],
  };

  const cloneTags = resolveLiveSelectedDrawingAxisTags(fakeChart);
  assert.deepEqual(
    cloneTags.map((t) => [t.drawingId, t.price, t.bgColor]),
    [
      ['box-clone', 265, '#10b981'],
      ['box-clone', 250, '#10b981'],
    ]
  );
});

test('spreadSelectedAxisTagPositions separates colliding box/level badges cleanly within pane bounds', () => {
  const spaced = spreadSelectedAxisTagPositions(
    [{ id: 'a', y: 100 }, { id: 'b', y: 160 }],
    9,
    400,
    19
  );
  assert.equal(spaced[0].adjustedY, 100);
  assert.equal(spaced[1].adjustedY, 160);

  const colliding = spreadSelectedAxisTagPositions(
    [{ id: 'top', y: 120 }, { id: 'bot', y: 124 }],
    9,
    400,
    19
  );
  assert.ok(colliding[1].adjustedY - colliding[0].adjustedY >= 19);

  const bottomEdge = spreadSelectedAxisTagPositions(
    [{ id: 'a', y: 394 }, { id: 'b', y: 398 }],
    9,
    400,
    19
  );
  assert.ok(bottomEdge[1].adjustedY <= 400);
  assert.ok(bottomEdge[0].adjustedY >= 9);
  assert.ok(bottomEdge[1].adjustedY - bottomEdge[0].adjustedY >= 19);
});

test('installVelaSmoothDragSupport locks pan, pinch, fling, wheel, and dblclick when mobile crosshair is active even when invoked with DOM element as this', async () => {
  const { installVelaSmoothDragSupport } = await import('../../src/chart/velaDrawings.ts');

  let viewportLocked = false;
  let downCalls = 0;
  let moveCalls = 0;
  let upCalls = 0;
  let cancelCalls = 0;
  let wheelCalls = 0;
  let dblClickCalls = 0;
  let detachCalls = 0;
  let attachCalls = 0;
  let cancelLongPressCalls = 0;
  let endGestureCalls = 0;
  const pointerMoveArgs: Array<[number | null, number | null]> = [];
  const fakeEl = {} as HTMLElement;
  const touches = new Map<number, { x: number; y: number }>([[1, { x: 100, y: 120 }]]);

  const input: Record<string, unknown> = {
    el: fakeEl,
    dragging: false,
    region: 'data',
    verticalPan: false,
    freePending: false,
    startX: 0,
    startY: 0,
    startRightOffset: 0,
    touches,
    deps: {
      getViewport: () => ({ barSpacing: 10, rightOffset: 5 }),
      beginPricePan: () => true,
      onPointerMove: (x: number | null, y: number | null) => {
        pointerMoveArgs.push([x, y]);
      },
    },
    cancelLongPress() {
      cancelLongPressCalls += 1;
    },
    endGesture() {
      endGestureCalls += 1;
      (this as { dragging: boolean; freePending: boolean }).dragging = false;
      (this as { dragging: boolean; freePending: boolean }).freePending = false;
    },
    attach(el: HTMLElement) {
      attachCalls += 1;
      (this as { el: HTMLElement }).el = el;
    },
    detach() {
      detachCalls += 1;
    },
    onDown() {
      assert.equal(this, input);
      downCalls += 1;
      (this as { dragging: boolean }).dragging = true;
    },
    onMove() {
      assert.equal(this, input);
      moveCalls += 1;
    },
    onUp() {
      assert.equal(this, input);
      upCalls += 1;
      (this as { dragging: boolean }).dragging = false;
    },
    onCancel() {
      assert.equal(this, input);
      cancelCalls += 1;
      (this as { dragging: boolean }).dragging = false;
    },
    onWheel() {
      assert.equal(this, input);
      wheelCalls += 1;
    },
    onDblClick() {
      assert.equal(this, input);
      dblClickCalls += 1;
    },
  };

  const uninstall = installVelaSmoothDragSupport(
    { rendererPort: { input } },
    {
      isAutoScaleLocked: () => false,
      isViewportLocked: () => viewportLocked,
    }
  );

  assert.equal(detachCalls, 1);
  assert.equal(attachCalls, 1);

  // Invoke listeners with `fakeEl` as `this` (exact browser DOM addEventListener semantics)
  const invokeAsDomListener = <E,>(fn: unknown, ev: E) =>
    (fn as (this: HTMLElement, e: E) => void).call(fakeEl, ev);

  // 1. Unlocked (crosshair invisible): normal drag passes through with `this === input`
  invokeAsDomListener(input.onDown, {} as PointerEvent);
  invokeAsDomListener(input.onMove, {} as PointerEvent);
  assert.equal(downCalls, 1);
  assert.equal(moveCalls, 1);
  assert.equal(input.dragging, true);
  assert.equal(input.verticalPan, true);

  // 2. Crosshair turns visible mid-gesture -> onMove resets `input` (NOT `fakeEl`) immediately
  viewportLocked = true;
  invokeAsDomListener(input.onMove, {} as PointerEvent);
  assert.equal(moveCalls, 1);
  assert.equal(input.dragging, false);
  assert.equal(endGestureCalls, 1);
  assert.equal(cancelLongPressCalls, 1);
  assert.equal(touches.size, 0);
  assert.deepEqual(pointerMoveArgs.at(-1), [null, null]);

  // 3. Subsequent touch/drag/pinch/cancel/wheel/dblclick while crosshair is visible stay locked
  invokeAsDomListener(input.onDown, {} as PointerEvent);
  invokeAsDomListener(input.onMove, {} as PointerEvent);
  invokeAsDomListener(input.onUp, {} as PointerEvent);
  invokeAsDomListener(input.onCancel, {} as PointerEvent);
  let wheelPrevented = false;
  invokeAsDomListener(input.onWheel, {
    preventDefault: () => {
      wheelPrevented = true;
    },
  } as unknown as WheelEvent);
  invokeAsDomListener(input.onDblClick, {} as MouseEvent);

  assert.equal(downCalls, 1);
  assert.equal(moveCalls, 1);
  assert.equal(upCalls, 0);
  assert.equal(cancelCalls, 0);
  assert.equal(wheelCalls, 0);
  assert.equal(wheelPrevented, true);
  assert.equal(dblClickCalls, 0);

  // 4. Crosshair turns invisible -> chart automatically unlocks on the very next interaction
  viewportLocked = false;
  invokeAsDomListener(input.onDown, {} as PointerEvent);
  invokeAsDomListener(input.onMove, {} as PointerEvent);
  invokeAsDomListener(input.onUp, {} as PointerEvent);
  assert.equal(downCalls, 2);
  assert.equal(moveCalls, 2);
  assert.equal(upCalls, 1);
  assert.equal(input.dragging, false);

  uninstall();
  assert.equal(detachCalls, 2);
  assert.equal(attachCalls, 2);
});

test('resolveInstrumentPricePrecision respects activeInstrument.priceScale across diverse crypto pairs and overrides', async () => {
  const { resolveInstrumentPricePrecision, formatPrice } = await import('../../src/lib/format.ts');

  // BTCUSDT (priceScale: 1, tickSize: 0.1)
  const btc = resolveInstrumentPricePrecision({
    activeInstrument: { priceScale: 1, tickSize: 0.1 },
    symbol: 'BTCUSDT',
    precisionSetting: 'default',
  });
  assert.equal(btc.priceScale, 1);
  assert.equal(btc.tickSize, 0.1);
  assert.equal(formatPrice(94250.5, btc.priceScale), '94,250.5');

  // DOGEUSDT (priceScale: 5, tickSize: 0.00001)
  const doge = resolveInstrumentPricePrecision({
    activeInstrument: { priceScale: 5, tickSize: 0.00001 },
    symbol: 'DOGEUSDT',
    precisionSetting: 'default',
  });
  assert.equal(doge.priceScale, 5);
  assert.equal(doge.tickSize, 0.00001);
  assert.equal(formatPrice(0.18452, doge.priceScale), '0.18452');

  // 1000PEPEUSDT (priceScale: 7, tickSize: 0.0000001)
  const pepe = resolveInstrumentPricePrecision({
    activeInstrument: { priceScale: 7, tickSize: 0.0000001 },
    symbol: '1000PEPEUSDT',
    precisionSetting: 'default',
  });
  assert.equal(pepe.priceScale, 7);
  assert.equal(formatPrice(0.0084123, pepe.priceScale), '0.0084123');

  // Zero-decimal pair (priceScale: 0, tickSize: 1)
  const zeroDec = resolveInstrumentPricePrecision({
    activeInstrument: { priceScale: 0, tickSize: 1 },
    symbol: 'SHIB1000USDT',
    precisionSetting: 'default',
  });
  assert.equal(zeroDec.priceScale, 0);
  assert.equal(formatPrice(1234, zeroDec.priceScale), '1,234');

  // Explicit chart settings override wins over instrument default
  const overridden = resolveInstrumentPricePrecision({
    activeInstrument: { priceScale: 5, tickSize: 0.00001 },
    symbol: 'DOGEUSDT',
    precisionSetting: '3',
  });
  assert.equal(overridden.priceScale, 3);
  assert.equal(formatPrice(0.18452, overridden.priceScale), '0.185');

  // CRYPTOCAP:USDT.D fallback before instruments load
  const usdtD = resolveInstrumentPricePrecision({
    activeInstrument: undefined,
    symbol: 'CRYPTOCAP:USDT.D',
    precisionSetting: 'default',
  });
  assert.equal(usdtD.priceScale, 3);
  assert.equal(formatPrice(4.567, usdtD.priceScale), '4.567');
});

test('formatVelaPriceSurface and formatVelaPriceAxisTicks enforce priceScale on price pane while preserving study & percent modes', async () => {
  const { formatVelaPriceAxisTicks, formatVelaPriceSurface } = await import('../../src/chart/velaDrawings.ts');

  const fallback = () => 'FALLBACK';

  // Price pane surfaces use activeInstrument priceScale
  assert.equal(
    formatVelaPriceSurface({
      value: 0.18452,
      priceScale: 5,
      mode: 'price',
      surface: 'crosshair',
      crosshairPaneKind: 'price',
      fallback,
    }),
    '0.18452'
  );
  assert.equal(
    formatVelaPriceSurface({
      value: 94250.5,
      priceScale: 1,
      mode: 'price',
      surface: 'lastPrice',
      crosshairPaneKind: null,
      fallback,
    }),
    '94,250.5'
  );
  assert.equal(
    formatVelaPriceSurface({
      value: 2.3456,
      priceScale: 4,
      mode: 'price',
      surface: 'drawing',
      crosshairPaneKind: 'price',
      fallback,
    }),
    '2.3456'
  );

  // Study pane crosshair & percent/indexed modes delegate cleanly to Vela fallback
  assert.equal(
    formatVelaPriceSurface({
      value: 62.4,
      priceScale: 5,
      mode: 'price',
      surface: 'crosshair',
      crosshairPaneKind: 'study',
      fallback,
    }),
    'FALLBACK'
  );
  assert.equal(
    formatVelaPriceSurface({
      value: 12.34,
      priceScale: 5,
      mode: 'percent',
      surface: 'crosshair',
      crosshairPaneKind: 'price',
      fallback,
    }),
    'FALLBACK'
  );

  // Axis ticks format price pane ticks using instrument priceScale
  const priceTicks = formatVelaPriceAxisTicks(
    {
      pane: { kind: 'price' },
      min: 0.18,
      max: 0.19,
      mode: 'price',
      defaults: [
        { price: 0.182, label: '0.18', major: true },
        { price: 0.18654, label: '0.19' },
      ],
    },
    5,
    { upperLevel: 60, lowerLevel: 40 }
  );
  assert.deepEqual(priceTicks, [
    { price: 0.182, label: '0.18200', major: true },
    { price: 0.18654, label: '0.18654', major: undefined },
  ]);

  // RSI study pane still formats integer ticks and omits upper/lower bands
  const rsiTicks = formatVelaPriceAxisTicks(
    {
      pane: { kind: 'study' },
      min: 0,
      max: 100,
      mode: 'price',
      defaults: [
        { price: 20, label: '20.00' },
        { price: 40, label: '40.00' },
        { price: 60, label: '60.00' },
        { price: 80, label: '80.00', major: true },
      ],
    },
    5,
    { upperLevel: 60, lowerLevel: 40 }
  );
  assert.deepEqual(rsiTicks, [
    { price: 20, label: '20', major: undefined },
    { price: 80, label: '80', major: true },
  ]);

  // Percent mode or non-RSI study panes return null for native Vela rendering
  assert.equal(
    formatVelaPriceAxisTicks(
      {
        pane: { kind: 'price' },
        min: -5,
        max: 5,
        mode: 'percent',
        defaults: [{ price: 1, label: '+1.00%' }],
      },
      5,
      { upperLevel: 60, lowerLevel: 40 }
    ),
    null
  );
});

test('mobile crosshair spans full multi-pane height (price + RSI panel) aligned to snapped candle X', async () => {
  const {
    installVelaCrosshairSmoothing,
    resolveVelaPaneAtY,
    formatStudyCrosshairValue,
  } = await import('../../src/chart/velaDrawings.ts');

  const moves: Array<[number, number]> = [];
  const lines: Array<[number, number]> = [];
  const arcs: Array<[number, number, number]> = [];
  const seenPaneKinds: Array<'price' | 'study' | null> = [];

  const fakeCtx = {
    save() {},
    restore() {},
    setTransform() {},
    clearRect() {},
    beginPath() {},
    moveTo(x: number, y: number) {
      moves.push([x, y]);
    },
    lineTo(x: number, y: number) {
      lines.push([x, y]);
    },
    arc(x: number, y: number, r: number) {
      arcs.push([x, y, r]);
    },
    stroke() {},
    fill() {},
    setLineDash() {},
    direction: 'ltr',
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D;

  const fakeCanvas = { width: 800, height: 1000 } as unknown as HTMLCanvasElement;
  let origCalls = 0;

  const panes = new Map([
    ['price', { id: 'price', kind: 'price' as const, bounds: { top: 0, height: 360 }, scale: { min: 100, max: 200 } }],
    ['study-rsi', { id: 'study-rsi', kind: 'study' as const, bounds: { top: 361, height: 139 }, scale: { min: 0, max: 100 } }],
  ]);

  const crosshairLayer = {
    ctx: fakeCtx,
    canvas: fakeCanvas,
    render: (..._args: unknown[]) => {
      origCalls += 1;
    },
  };

  let mobileTarget: { x: number; y: number; color: string; style: 'dashed' } | null = {
    x: 122.4, // snaps to bar 12 at x=120
    y: 420,   // inside RSI study pane
    color: '#64748b',
    style: 'dashed',
  };

  const fakeChart = {
    rendererPort: {
      crosshairLayer,
      renderCrosshairLayer: () => {},
    },
  };

  const uninstall = installVelaCrosshairSmoothing(fakeChart, {
    getMobileCrosshair: () => mobileTarget,
    onRenderPaneKind: (kind) => seenPaneKinds.push(kind),
  });

  const coords = {
    width: 400,
    height: 500, // full height across price (0..360) + RSI (361..500)
    dpr: 2,
    xToLogical: (px: number) => px / 10,
    logicalToX: (logical: number) => logical * 10,
  };

  crosshairLayer.render({ panes, crosshair: null }, coords, {}, null, null);

  // Vertical crosshair spans full height 0 -> 500 (aligned through both price pane AND RSI panel)
  assert.equal(origCalls, 0);
  assert.deepEqual(moves[0], [120.5, 0]);
  assert.deepEqual(lines[0], [120.5, 500]);
  // Horizontal crosshair sits inside RSI panel at y=420.5
  assert.deepEqual(moves[1], [0, 420.5]);
  assert.deepEqual(lines[1], [400, 420.5]);
  assert.deepEqual(arcs[0], [120.5, 420.5, 3]);
  assert.equal(seenPaneKinds[0], 'study');

  // Verify resolveVelaPaneAtY and formatStudyCrosshairValue
  assert.equal(resolveVelaPaneAtY(panes, 200)?.kind, 'price');
  assert.equal(resolveVelaPaneAtY(panes, 420)?.kind, 'study');
  assert.equal(formatStudyCrosshairValue(54.26, { min: 0, max: 100 }), '54.3');

  // Desktop hover inside RSI panel syncs paneKind to 'study' right before origRender
  mobileTarget = null;
  crosshairLayer.render({ panes, crosshair: { x: 122, y: 410 } }, coords, {}, null, null);
  assert.equal(origCalls, 1);
  assert.equal(seenPaneKinds[seenPaneKinds.length - 1], 'study');

  uninstall();
});

test('findVelaDrawingAtPoint & openVelaDrawingSettingsPanel open settings modal for any drawing (selected or locked) on long-press', async () => {
  const { findVelaDrawingAtPoint, openVelaDrawingSettingsPanel } = await import(
    '../../src/chart/velaDrawings.ts'
  );

  let openedId: string | null = null;
  let panelOpened = false;
  let finishedEditor = false;

  const interaction = {
    state: { kind: 'pressed', id: 'trend-1', moved: false } as { kind: string; id?: string; moved?: boolean },
  };

  const fakeChart = {
    rendererPort: {
      userDrawings: {
        drawings: [
          {
            id: 'hidden-1',
            type: 'trendline',
            paneId: 'price',
            visible: false,
            locked: false,
            hitTest: () => true,
            hitHandle: () => -1,
          },
          {
            id: 'trend-1',
            type: 'trendline',
            paneId: 'price',
            visible: true,
            locked: true,
            hitTest: (px: number, py: number) => Math.abs(px - 150) <= 24 && Math.abs(py - 200) <= 24,
            hitHandle: () => -1,
          },
        ],
        deps: {
          projector: () => ({
            paneRect: () => ({ top: 0, width: 400, height: 360 }),
          }),
        },
        interaction,
        finishTextEditor: () => {
          finishedEditor = true;
        },
        openSettingsById: (id: string) => {
          openedId = id;
        },
        popup: {
          openPanel: () => {
            panelOpened = true;
            return true;
          },
        },
      },
    },
  };

  const hit = findVelaDrawingAtPoint(fakeChart, 155, 205, 24);
  assert.deepEqual(hit, { id: 'trend-1', type: 'trendline', locked: true });
  assert.equal(findVelaDrawingAtPoint(fakeChart, 20, 20, 24), null);

  const ok = openVelaDrawingSettingsPanel(fakeChart, 'trend-1');
  assert.equal(ok, true);
  assert.equal(interaction.state.kind, 'idle');
  assert.equal(finishedEditor, true);
  assert.equal(openedId, 'trend-1');
  assert.equal(panelOpened, true);
});

test('INTERVAL_LABELS preserves case-sensitive timeframe units (1m, 5m, 15m, 1H, 4H, 1D, 1W, 1M)', async () => {
  const { INTERVAL_LABELS } = await import('../../src/lib/format.ts');
  assert.equal(INTERVAL_LABELS['1'], '1m');
  assert.equal(INTERVAL_LABELS['5'], '5m');
  assert.equal(INTERVAL_LABELS['15'], '15m');
  assert.equal(INTERVAL_LABELS['60'], '1H');
  assert.equal(INTERVAL_LABELS['240'], '4H');
  assert.equal(INTERVAL_LABELS.D, '1D');
  assert.equal(INTERVAL_LABELS.W, '1W');
  assert.equal(INTERVAL_LABELS.M, '1M');
});

test('installVelaTextDrawingFix keeps text editor & settings modal alive on keyboard resize and supports all text drawing types (text, callout, note, comment, signpost)', async () => {
  const {
    cancelVelaDrawingInteraction,
    getVelaDrawingDisplayLabel,
    installVelaTextDrawingFix,
    isEditableTextDrawingType,
    openVelaTextEditor,
  } = await import('../../src/chart/velaDrawings.ts');

  for (const t of ['text', 'callout', 'note', 'comment', 'signpost']) {
    assert.equal(isEditableTextDrawingType(t), true);
  }
  assert.equal(isEditableTextDrawingType('trendline'), false);
  assert.equal(isEditableTextDrawingType('pricelabel'), false);
  assert.equal(getVelaDrawingDisplayLabel('callout'), 'CALLOUT');
  assert.equal(getVelaDrawingDisplayLabel('note'), 'NOTE');
  assert.equal(getVelaDrawingDisplayLabel('comment'), 'COMMENT');
  assert.equal(getVelaDrawingDisplayLabel('signpost'), 'SIGNPOST');
  assert.equal(getVelaDrawingDisplayLabel('fib'), 'FIB RETRACEMENT');

  let origResizeCalls = 0;
  let origFinishCalls = 0;
  let origClearTransientCalls = 0;
  let layoutCalls = 0;
  let renderCalls = 0;
  let panelOpen = false;
  const emitted: Array<Record<string, unknown>> = [];
  const editedIds: string[] = [];

  const listeners = new Map<string, Array<(ev: unknown) => void>>();
  const fakeTextarea = {
    value: 'Note',
    style: { left: '350px', top: '12px', width: '140px', height: '36px' } as Record<string, string>,
    classList: {
      classes: new Set<string>(),
      add(c: string) {
        this.classes.add(c);
      },
    },
    parentElement: { clientWidth: 360, clientHeight: 300 },
    offsetWidth: 140,
    offsetHeight: 36,
    addEventListener(type: string, fn: (ev: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(fn);
      listeners.set(type, list);
    },
    focus() {},
    select() {},
    setSelectionRange() {},
  } as unknown as HTMLTextAreaElement;

  const noteDrawing = {
    id: 'note-1',
    type: 'note',
    paneId: 'price',
    visible: true,
    locked: false,
    text: { value: 'Note', color: '#f8fafc' },
    box: () => ({ x: 100, y: 120, w: 120, h: 32 }),
    hitTest: (px: number, py: number) => Math.abs(px - 140) <= 20 && Math.abs(py - 135) <= 20,
    hitHandle: () => -1,
  };
  const commentDrawing = {
    id: 'comment-1',
    type: 'comment',
    paneId: 'price',
    visible: true,
    locked: false,
    text: { value: 'Comment', color: '#f8fafc' },
    box: () => ({ x: 50, y: 80, w: 110, h: 30 }),
    hitTest: () => false,
    hitHandle: () => -1,
  };
  const signpostDrawing = {
    id: 'signpost-1',
    type: 'signpost',
    paneId: 'price',
    visible: true,
    locked: false,
    text: { value: 'Signpost', color: '#f8fafc' },
    box: () => ({ x: 60, y: 90, w: 115, h: 30 }),
    hitTest: () => false,
    hitHandle: () => -1,
  };

  const ud = {
    drawings: [noteDrawing, commentDrawing, signpostDrawing],
    textEditor: null as { el: HTMLTextAreaElement; id: string; initial: string; stored: string } | null,
    deps: {
      projector: () => ({
        paneRect: () => ({ top: 0, width: 360, height: 300 }),
      }),
    },
    interaction: {
      state: { kind: 'pressed' } as { kind: string },
    },
    popup: {
      isOpen: () => true,
      isOwnChrome: () => false,
      panel: {
        isOpen: () => panelOpen,
      },
    },
    editedDrawing: (_id: string) => null as Record<string, unknown> | null,
    inlineEditorCss: (_d: Record<string, unknown>, _v: string) => 'left:10px;top:10px;',
    layoutTextEditor() {
      layoutCalls += 1;
      // Simulate Vela resetting cssText on every tick
      if (this.textEditor) {
        this.textEditor.el.style.zIndex = '24';
        this.textEditor.el.style.left = '350px';
      }
    },
    editTextInline(id: string) {
      editedIds.push(id);
      this.textEditor = { el: fakeTextarea, id, initial: 'Note', stored: 'Note' };
    },
    finishTextEditor(_commit: boolean) {
      origFinishCalls += 1;
      this.textEditor = null;
    },
    closeTextEditor() {
      this.textEditor = null;
    },
    clearTransient() {
      origClearTransientCalls += 1;
    },
    dblClick(_x: number, _y: number) {
      return false;
    },
    emit(intent: Record<string, unknown>) {
      emitted.push(intent);
    },
    onResize() {
      origResizeCalls += 1;
      this.finishTextEditor(true);
    },
    render() {
      renderCalls += 1;
    },
  };

  const fakeChart = { rendererPort: { userDrawings: ud } };
  const uninstall = installVelaTextDrawingFix(fakeChart);

  // 1. editedDrawing resolves Note, Comment, and Signpost even though Vela's built-in returns null
  assert.equal(ud.editedDrawing('note-1'), noteDrawing);
  assert.equal(ud.editedDrawing('comment-1'), commentDrawing);
  assert.equal(ud.editedDrawing('signpost-1'), signpostDrawing);

  // 2. inlineEditorCss produces box-aligned CSS for Note, Comment, Signpost
  const noteCss = ud.inlineEditorCss(noteDrawing, 'Note');
  assert.ok(noteCss && noteCss.includes('left:100px') && noteCss.includes('top:120px'));

  // 3. emit seeds default placeholder text for empty note/comment/signpost/text/callout
  ud.emit({ kind: 'create', doc: { type: 'comment', text: { value: '' } } });
  const createdDoc = emitted[0]?.doc as { text?: { value?: string } } | undefined;
  assert.equal(createdDoc?.text?.value, 'Comment');

  // 4. Double-clicking a Note opens inline text editor directly
  assert.equal(ud.dblClick(140, 135), true);
  assert.deepEqual(editedIds, ['note-1']);
  assert.ok(ud.textEditor);

  // 5. Mobile virtual keyboard resize (onResize) MUST NOT close the active text editor
  ud.onResize();
  assert.equal(origResizeCalls, 0);
  assert.equal(origFinishCalls, 0);
  assert.ok(ud.textEditor, 'textEditor must remain open across virtual keyboard resize');
  assert.ok(layoutCalls >= 1 && renderCalls >= 1);
  // layoutTextEditor re-applies zIndex=42 and clamps left within 360px host width
  assert.equal(fakeTextarea.style.zIndex, '42');
  assert.ok(parseFloat(fakeTextarea.style.left) <= 360 - 132);

  // 6. clearTransient and premature finishTextEditor(true) immediately after clicking text box do not close it
  ud.clearTransient();
  assert.equal(origClearTransientCalls, 0);
  ud.finishTextEditor(true);
  assert.equal(origFinishCalls, 0);

  // 7. Closing text editor and opening settings modal: onResize MUST NOT close settings modal either
  ud.closeTextEditor();
  panelOpen = true;
  ud.onResize();
  assert.equal(origResizeCalls, 0);

  // 8. When neither text editor nor settings modal is open, onResize delegates normally
  panelOpen = false;
  ud.onResize();
  assert.equal(origResizeCalls, 1);

  // 9. cancelVelaDrawingInteraction and openVelaTextEditor cancel pending press and open editor
  ud.interaction.state = { kind: 'pressed' };
  cancelVelaDrawingInteraction(fakeChart);
  assert.equal(ud.interaction.state.kind, 'idle');
  assert.equal(openVelaTextEditor(fakeChart, 'signpost-1'), true);
  assert.equal(editedIds[editedIds.length - 1], 'signpost-1');

  uninstall();
});

test('Paper and Bybit execution arrows record Buy/Sell fills separately, hit-test accurately, and clear on reset', async () => {
  const {
    createDefaultPaperAccount,
    placePaperOrder,
    evaluatePaperAccountOnPrice,
    closePaperPosition,
  } = await import('../../src/lib/paperTrading.ts');
  const {
    derivePaperExecutionMarkers,
    mapBybitExecutionsToMarkers,
    mergeBybitExecutionMarkers,
    clusterExecutionArrows,
    hitTestExecutionArrow,
    formatExecutionQty,
    formatExecutionTimestamp,
  } = await import('../../src/chart/executionArrows.ts');
  const { DEFAULT_CHART_SETTINGS } = await import('../../shared/types.ts');

  // 1. Default chart trading settings: left alignment + no extended price lines across chart width
  assert.equal(DEFAULT_CHART_SETTINGS.trading.orderPositionAlignment, 'left');
  assert.equal(DEFAULT_CHART_SETTINGS.trading.extendedPriceLines, false);

  // 2. Paper Market Long -> immediate Buy entry arrow; Limit Short -> no arrow until triggered
  let acct = createDefaultPaperAccount(10_000);
  assert.equal(derivePaperExecutionMarkers(acct).length, 0);

  acct = placePaperOrder(acct, {
    id: 'ord-long-1',
    symbol: 'HBARUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 16129,
    entryPrice: 0.3363,
    livePrice: 0.3363,
    leverage: 10,
    takeProfit: 0.346,
    stopLoss: 0.33,
    sourceDrawingId: 'long-box-1',
  });
  let paperMarkers = derivePaperExecutionMarkers(acct);
  assert.equal(paperMarkers.length, 1);
  assert.equal(paperMarkers[0].broker, 'paper');
  assert.equal(paperMarkers[0].side, 'Buy');
  assert.equal(paperMarkers[0].action, 'entry');
  assert.equal(paperMarkers[0].qty, 16129);
  assert.equal(paperMarkers[0].price, 0.3363);

  // Pending Limit order creates zero arrows until triggered
  acct = placePaperOrder(acct, {
    id: 'ord-short-limit',
    symbol: 'HBARUSDT',
    side: 'Sell',
    orderType: 'Limit',
    qty: 5000,
    entryPrice: 0.355,
    livePrice: 0.3363,
    leverage: 10,
    takeProfit: 0.34,
    stopLoss: 0.36,
  });
  assert.equal(derivePaperExecutionMarkers(acct).length, 1);

  // TP hit closes Long position -> records Sell exit arrow with positive realized PnL
  const tpRes = evaluatePaperAccountOnPrice(acct, 'HBARUSDT', 0.346);
  assert.equal(tpRes.changed, true);
  acct = tpRes.next;
  paperMarkers = derivePaperExecutionMarkers(acct);
  assert.equal(paperMarkers.length, 2);
  const exitFill = paperMarkers.find((m) => m.action === 'exit');
  assert.ok(exitFill);
  assert.equal(exitFill.side, 'Sell');
  assert.equal(exitFill.reason, 'take_profit');
  assert.ok((exitFill.pnlUsd ?? 0) > 0);

  // Manual close of a Short position records a Buy exit arrow
  acct = placePaperOrder(acct, {
    id: 'ord-short-mkt',
    symbol: 'HBARUSDT',
    side: 'Sell',
    orderType: 'Market',
    qty: 1000,
    entryPrice: 0.346,
    livePrice: 0.346,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
  });
  const shortPos = acct.positions.find((p) => p.side === 'Sell');
  assert.ok(shortPos);
  acct = closePaperPosition(acct, shortPos.id, 0.341);
  const buyClose = derivePaperExecutionMarkers(acct).find(
    (m) => m.action === 'exit' && m.side === 'Buy'
  );
  assert.ok(buyClose);
  assert.equal(buyClose.reason, 'manual');

  // 3. Paper account Reset immediately deletes all Paper execution arrows
  const resetAcct = createDefaultPaperAccount(10_000);
  assert.equal(derivePaperExecutionMarkers(resetAcct).length, 0);

  // 4. Bybit execution markers stay strictly separated (broker: 'bybit') and deduplicate cleanly
  const execTsMs = Date.UTC(2026, 10, 27, 3, 41, 0);
  const bybitMapped = mapBybitExecutionsToMarkers([
    {
      execId: 'ex-1',
      orderId: 'byb-1',
      symbol: 'HBARUSDT',
      side: 'Buy',
      orderType: 'Market',
      execPrice: 0.3363,
      execQty: 16129,
      execPnl: 0,
      closedSize: 0,
      execTime: execTsMs,
    },
  ]);
  assert.equal(bybitMapped.length, 1);
  assert.equal(bybitMapped[0].broker, 'bybit');
  const merged = mergeBybitExecutionMarkers(bybitMapped, [
    {
      id: 'optimistic-dup',
      broker: 'bybit',
      symbol: 'HBARUSDT',
      side: 'Buy',
      action: 'entry',
      qty: 16129,
      price: 0.3363,
      execTimeMs: execTsMs + 1200,
    },
  ]);
  assert.equal(merged.length, 1);

  // 5. Clustering positions Buy arrow below candle low and Sell arrow above candle high + hit-testing
  const candleSec = Math.floor(execTsMs / 1000) - 60;
  const klines = [
    {
      time: candleSec,
      startTimeMs: candleSec * 1000,
      open: 0.336,
      high: 0.339,
      low: 0.334,
      close: 0.338,
      volume: 1000,
      turnover: 338,
    },
    {
      time: candleSec + 300,
      startTimeMs: (candleSec + 300) * 1000,
      open: 0.338,
      high: 0.348,
      low: 0.337,
      close: 0.346,
      volume: 1200,
      turnover: 415,
    },
  ];
  const clusters = clusterExecutionArrows(
    [
      {
        id: 'b1',
        broker: 'paper',
        symbol: 'HBARUSDT',
        side: 'Buy',
        action: 'entry',
        qty: 16129,
        price: 0.3363,
        execTimeMs: (candleSec + 30) * 1000,
      },
      {
        id: 's1',
        broker: 'paper',
        symbol: 'HBARUSDT',
        side: 'Sell',
        action: 'exit',
        qty: 16129,
        price: 0.346,
        execTimeMs: (candleSec + 360) * 1000,
      },
    ],
    'HBARUSDT',
    klines,
    {
      width: 600,
      height: 400,
      timeToX: (t) => (t === candleSec ? 200 : 260),
      priceToY: (p) => 400 - (p - 0.33) * 10_000,
    },
    300
  );
  assert.equal(clusters.length, 2);
  const buyCluster = clusters.find((c) => c.side === 'Buy')!;
  const sellCluster = clusters.find((c) => c.side === 'Sell')!;
  const lowY = 400 - (0.334 - 0.33) * 10_000;
  const highY = 400 - (0.348 - 0.33) * 10_000;
  assert.ok(buyCluster.y > lowY, 'Buy arrow must sit cleanly below candle low wick');
  assert.ok(sellCluster.y < highY, 'Sell arrow must sit cleanly above candle high wick');

  const hit = hitTestExecutionArrow(clusters, buyCluster.x + 3, buyCluster.y - 2, 18);
  assert.equal(hit?.id, buyCluster.id);
  assert.equal(hitTestExecutionArrow(clusters, 10, 10, 18), null);

  // 6. Quantity & timestamp formatting
  assert.equal(formatExecutionQty(16129), '16129');
  assert.equal(formatExecutionQty(0.25), '0.25');
  assert.equal(formatExecutionTimestamp(execTsMs, 'UTC'), 'Fri, Nov 27, 03:41');
});

test('orderBracketDraft stages TP/SL drags with live USDT, keeps TP/SL fixed while dragging pending order entry, and tracks dirty/revert/remove state', async () => {
  const {
    createOrderBracketDraft,
    applyBracketDragPrice,
    removeBracketDraftLevel,
    hasBracketDraftChanges,
    computeBracketLevelUsdt,
    formatSignedUsdt,
  } = await import('../../src/chart/orderBracketDraft.ts');
  const {
    createDefaultPaperAccount,
    placePaperOrder,
    updatePaperOrderLevels,
  } = await import('../../src/lib/paperTrading.ts');

  // 1. Open Long Position: drag new TP & SL, verify live USDT profit & risk, re-drag placed TP, remove SL
  let posDraft = createOrderBracketDraft({
    kind: 'position',
    id: 'pos-1',
    side: 'Buy',
    qty: 0.1,
    entryPrice: 47_000,
    takeProfit: null,
    stopLoss: null,
  });
  assert.equal(hasBracketDraftChanges(posDraft), false);

  // Drag TP from ghost tag to 47,691 -> +69.10 USDT
  posDraft = applyBracketDragPrice(posDraft, 'tp', 47_691, 0.1, 1);
  assert.equal(posDraft.takeProfit, 47_691);
  assert.equal(posDraft.stopLoss, null);
  assert.equal(hasBracketDraftChanges(posDraft), true);
  assert.equal(
    formatSignedUsdt(computeBracketLevelUsdt('Buy', 0.1, posDraft.entryPrice, posDraft.takeProfit!)),
    '+69.10 USDT'
  );

  // Drag SL from ghost tag to 46,345.3 -> -65.47 USDT
  posDraft = applyBracketDragPrice(posDraft, 'sl', 46_345.3, 0.1, 1);
  assert.equal(posDraft.stopLoss, 46_345.3);
  assert.equal(
    formatSignedUsdt(computeBracketLevelUsdt('Buy', 0.1, posDraft.entryPrice, posDraft.stopLoss!)),
    '-65.47 USDT'
  );

  // Position entry is immutable (already executed)
  const unchangedEntry = applyBracketDragPrice(posDraft, 'entry', 46_900, 0.1, 1);
  assert.equal(unchangedEntry.entryPrice, 47_000);

  // Already placed TP can be re-dragged again to a new price
  const redraggedTp = applyBracketDragPrice(posDraft, 'tp', 47_706.7, 0.1, 1);
  assert.equal(redraggedTp.takeProfit, 47_706.7);
  assert.equal(
    formatSignedUsdt(
      computeBracketLevelUsdt('Buy', 0.1, redraggedTp.entryPrice, redraggedTp.takeProfit!)
    ),
    '+70.67 USDT'
  );

  // Removing TP & SL from a fresh draft clears dirty flag cleanly
  let cleared = removeBracketDraftLevel(redraggedTp, 'tp');
  assert.equal(cleared.takeProfit, null);
  assert.equal(hasBracketDraftChanges(cleared), true);
  cleared = removeBracketDraftLevel(cleared, 'sl');
  assert.equal(cleared.stopLoss, null);
  assert.equal(hasBracketDraftChanges(cleared), false);

  // 2. Unexecuted Pending Order: dragging Entry moves ONLY Entry; TP & SL stay fixed & USDT updates live!
  let ordDraft = createOrderBracketDraft({
    kind: 'order',
    id: 'ord-1',
    side: 'Buy',
    qty: 2,
    entryPrice: 100,
    takeProfit: 110,
    stopLoss: 95,
  });
  assert.equal(
    formatSignedUsdt(computeBracketLevelUsdt('Buy', 2, ordDraft.entryPrice, ordDraft.takeProfit!)),
    '+20.00 USDT'
  );
  assert.equal(
    formatSignedUsdt(computeBracketLevelUsdt('Buy', 2, ordDraft.entryPrice, ordDraft.stopLoss!)),
    '-10.00 USDT'
  );

  // Drag Entry down to 98: TP stays 110 (+24.00 USDT), SL stays 95 (-6.00 USDT)
  ordDraft = applyBracketDragPrice(ordDraft, 'entry', 98, 0.1, 1);
  assert.equal(ordDraft.entryPrice, 98);
  assert.equal(ordDraft.takeProfit, 110, 'TP must NOT move when order entry is dragged');
  assert.equal(ordDraft.stopLoss, 95, 'SL must NOT move when order entry is dragged');
  assert.equal(
    formatSignedUsdt(computeBracketLevelUsdt('Buy', 2, ordDraft.entryPrice, ordDraft.takeProfit!)),
    '+24.00 USDT'
  );
  assert.equal(
    formatSignedUsdt(computeBracketLevelUsdt('Buy', 2, ordDraft.entryPrice, ordDraft.stopLoss!)),
    '-6.00 USDT'
  );

  // Atomic commit via updatePaperOrderLevels persists updated entry with fixed TP/SL
  let acct = createDefaultPaperAccount(10_000);
  acct = placePaperOrder(acct, {
    id: 'ord-1',
    symbol: 'SOLUSDT',
    side: 'Buy',
    orderType: 'Limit',
    qty: 2,
    entryPrice: 100,
    livePrice: 105,
    leverage: 10,
    takeProfit: 110,
    stopLoss: 95,
  });
  acct = updatePaperOrderLevels(acct, 'ord-1', {
    price: ordDraft.entryPrice,
    takeProfit: ordDraft.takeProfit,
    stopLoss: ordDraft.stopLoss,
  });
  assert.equal(acct.orders[0].price, 98);
  assert.equal(acct.orders[0].takeProfit, 110);
  assert.equal(acct.orders[0].stopLoss, 95);

  // 3. Short side signs: TP below entry is positive USDT, SL above entry is negative USDT
  let shortDraft = createOrderBracketDraft({
    kind: 'order',
    id: 'ord-s',
    side: 'Sell',
    qty: 1,
    entryPrice: 200,
    takeProfit: 185,
    stopLoss: 210,
  });
  shortDraft = applyBracketDragPrice(shortDraft, 'entry', 205, 0.5, 1);
  assert.equal(shortDraft.entryPrice, 205);
  assert.equal(shortDraft.takeProfit, 185);
  assert.equal(shortDraft.stopLoss, 210);
  assert.equal(
    formatSignedUsdt(
      computeBracketLevelUsdt('Sell', 1, shortDraft.entryPrice, shortDraft.takeProfit!)
    ),
    '+20.00 USDT'
  );
  assert.equal(
    formatSignedUsdt(
      computeBracketLevelUsdt('Sell', 1, shortDraft.entryPrice, shortDraft.stopLoss!)
    ),
    '-5.00 USDT'
  );
});

test('Default chart & candle colors use pure black canvas (#000000), white up candles (#ffffff), and blue down candles (#5a96ff)', async () => {
  const {
    DEFAULT_CANDLE_STYLE,
    DEFAULT_CHART_SETTINGS,
    CURRENT_CHART_COLOR_DEFAULTS_VERSION,
    mergeChartSettings,
    upgradeLegacyCandleStyle,
  } = await import('../../shared/types.ts');

  assert.equal(DEFAULT_CHART_SETTINGS.colorDefaultsVersion, CURRENT_CHART_COLOR_DEFAULTS_VERSION);
  assert.equal(DEFAULT_CANDLE_STYLE.upColor, '#ffffff');
  assert.equal(DEFAULT_CANDLE_STYLE.downColor, '#5a96ff');

  assert.equal(DEFAULT_CHART_SETTINGS.symbol.bodyUpColor, '#ffffff');
  assert.equal(DEFAULT_CHART_SETTINGS.symbol.borderUpColor, '#ffffff');
  assert.equal(DEFAULT_CHART_SETTINGS.symbol.wickUpColor, '#ffffff');
  assert.equal(DEFAULT_CHART_SETTINGS.symbol.bodyDownColor, '#5a96ff');
  assert.equal(DEFAULT_CHART_SETTINGS.symbol.borderDownColor, '#5a96ff');
  assert.equal(DEFAULT_CHART_SETTINGS.symbol.wickDownColor, '#5a96ff');

  assert.equal(DEFAULT_CHART_SETTINGS.canvas.bgType, 'solid');
  assert.equal(DEFAULT_CHART_SETTINGS.canvas.bgColor, '#000000');
  assert.equal(DEFAULT_CHART_SETTINGS.canvas.bgColorBottom, '#000000');
  assert.equal(DEFAULT_CHART_SETTINGS.canvas.showVertGrid, false);
  assert.equal(DEFAULT_CHART_SETTINGS.canvas.showHorzGrid, false);

  // Legacy saved defaults (no colorDefaultsVersion) upgrade cleanly
  const upgraded = mergeChartSettings({
    symbol: {
      ...DEFAULT_CHART_SETTINGS.symbol,
      bodyUpColor: '#00ff9d',
      bodyDownColor: '#ff4d6d',
      borderUpColor: '#00ff9d',
      borderDownColor: '#ff4d6d',
      wickUpColor: '#00ff9d',
      wickDownColor: '#ff4d6d',
    },
    canvas: {
      ...DEFAULT_CHART_SETTINGS.canvas,
      bgType: 'gradient',
      bgColor: '#04060d',
      bgColorBottom: '#070d1c',
      showVertGrid: true,
      showHorzGrid: true,
      vertGridColor: '#0c1529',
      horzGridColor: '#0c1529',
    },
  });
  assert.equal(upgraded.colorDefaultsVersion, CURRENT_CHART_COLOR_DEFAULTS_VERSION);
  assert.equal(upgraded.symbol.bodyUpColor, '#ffffff');
  assert.equal(upgraded.symbol.bodyDownColor, '#5a96ff');
  assert.equal(upgraded.canvas.bgType, 'solid');
  assert.equal(upgraded.canvas.bgColor, '#000000');
  assert.equal(upgraded.canvas.showVertGrid, false);
  assert.equal(upgraded.canvas.showHorzGrid, false);

  // Explicit custom colors and already-migrated user selections are preserved
  const preservedCustom = mergeChartSettings({
    colorDefaultsVersion: CURRENT_CHART_COLOR_DEFAULTS_VERSION,
    symbol: {
      ...DEFAULT_CHART_SETTINGS.symbol,
      bodyUpColor: '#00ff9d',
      bodyDownColor: '#ff4d6d',
    },
    canvas: {
      ...DEFAULT_CHART_SETTINGS.canvas,
      bgType: 'gradient',
      bgColor: '#04060d',
      bgColorBottom: '#070d1c',
    },
  });
  assert.equal(preservedCustom.symbol.bodyUpColor, '#00ff9d');
  assert.equal(preservedCustom.symbol.bodyDownColor, '#ff4d6d');
  assert.equal(preservedCustom.canvas.bgType, 'gradient');
  assert.equal(preservedCustom.canvas.bgColor, '#04060d');

  // Legacy candleStyle upgrades once, custom candleStyle preserved
  assert.deepEqual(upgradeLegacyCandleStyle({ upColor: '#10b981', downColor: '#f43f5e' }), {
    upColor: '#ffffff',
    downColor: '#5a96ff',
  });
  assert.deepEqual(
    upgradeLegacyCandleStyle({ upColor: '#10b981', downColor: '#f43f5e' }, CURRENT_CHART_COLOR_DEFAULTS_VERSION),
    { upColor: '#10b981', downColor: '#f43f5e' }
  );
  assert.deepEqual(upgradeLegacyCandleStyle({ upColor: '#facc15', downColor: '#a855f7' }), {
    upColor: '#facc15',
    downColor: '#a855f7',
  });
});

test('resolveActiveBracketAxisTags shows Entry/TP/SL price-panel badges on click or live drag and hides when idle', async () => {
  const {
    createOrderBracketDraft,
    applyBracketDragPrice,
    formatSignedUsdtParts,
    resolveActiveBracketAxisTags,
  } = await import('../../src/chart/orderBracketDraft.ts');

  assert.deepEqual(formatSignedUsdtParts(59.84), { amount: '+59.84', unit: 'USDT' });
  assert.deepEqual(formatSignedUsdtParts(-40.09), { amount: '-40.09', unit: 'USDT' });

  const positions = [
    {
      id: 'pos-short',
      side: 'Sell' as const,
      entryPrice: 47162.9,
      takeProfit: 46600.0,
      stopLoss: 47600.0,
    },
  ];
  const orders = [
    {
      id: 'ord-buy',
      side: 'Buy' as const,
      price: 46500.0,
      takeProfit: 47500.0,
      stopLoss: null,
    },
  ];

  // Idle (nothing clicked, nothing dragged): zero price-panel tags
  assert.deepEqual(
    resolveActiveBracketAxisTags({
      selectedEntityKey: null,
      draggingEntityKey: null,
      draft: null,
      positions,
      orders,
    }),
    []
  );

  // Clicked position: Entry (red for Sell), TP (green), SL (cyan)
  const clickedPosTags = resolveActiveBracketAxisTags({
    selectedEntityKey: 'position:pos-short',
    draggingEntityKey: null,
    draft: null,
    positions,
    orders,
  });
  assert.equal(clickedPosTags.length, 3);
  assert.deepEqual(clickedPosTags[0], {
    level: 'entry',
    price: 47162.9,
    bgColor: '#f43f5e',
    textColor: '#ffffff',
  });
  assert.deepEqual(clickedPosTags[1], {
    level: 'tp',
    price: 46600.0,
    bgColor: '#10b981',
    textColor: '#04060d',
  });
  assert.deepEqual(clickedPosTags[2], {
    level: 'sl',
    price: 47600.0,
    bgColor: '#00e0ff',
    textColor: '#04060d',
  });

  // Live drag on Buy pending order updates Entry price live while keeping Buy blue & TP green
  let draft = createOrderBracketDraft({
    kind: 'order',
    id: 'ord-buy',
    side: 'Buy',
    qty: 0.1,
    entryPrice: 46500.0,
    takeProfit: 47500.0,
    stopLoss: null,
  });
  draft = applyBracketDragPrice(draft, 'entry', 46825.5, 0.1, 1);
  const draggingOrderTags = resolveActiveBracketAxisTags({
    selectedEntityKey: null,
    draggingEntityKey: 'order:ord-buy',
    draft,
    positions,
    orders,
  });
  assert.equal(draggingOrderTags.length, 2);
  assert.deepEqual(draggingOrderTags[0], {
    level: 'entry',
    price: 46825.5,
    bgColor: '#2563eb',
    textColor: '#ffffff',
  });
  assert.deepEqual(draggingOrderTags[1], {
    level: 'tp',
    price: 47500.0,
    bgColor: '#10b981',
    textColor: '#04060d',
  });
});

test('Watchlist custom reordering supports drag up/down, cross-section drop placement, sorted-view materialization, and nudge up/down', async () => {
  const {
    createWatchlistSection,
    moveSymbolToWatchlistSection,
    nudgeSymbolInWatchlistCollection,
    reorderSymbolInWatchlistCollection,
    getUngroupedWatchlistSymbols,
  } = await import('../../src/lib/watchlistSort.ts');

  let col: import('../../shared/types.ts').WatchlistCollection = {
    id: 'list-1',
    label: '1',
    symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'],
  };

  // Drag XRPUSDT above ETHUSDT
  col = reorderSymbolInWatchlistCollection(col, 'XRPUSDT', 'ETHUSDT', null, 'before');
  assert.deepEqual(col.symbols, ['BTCUSDT', 'XRPUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT']);

  // Drag BTCUSDT below SOLUSDT
  col = reorderSymbolInWatchlistCollection(col, 'BTCUSDT', 'SOLUSDT', null, 'after');
  assert.deepEqual(col.symbols, ['XRPUSDT', 'ETHUSDT', 'SOLUSDT', 'BTCUSDT', 'BNBUSDT']);

  // Nudge BTCUSDT up and down with boundary clamping
  col = nudgeSymbolInWatchlistCollection(col, 'BTCUSDT', 'up');
  assert.deepEqual(col.symbols, ['XRPUSDT', 'ETHUSDT', 'BTCUSDT', 'SOLUSDT', 'BNBUSDT']);
  col = nudgeSymbolInWatchlistCollection(col, 'XRPUSDT', 'up'); // already top -> unchanged
  assert.deepEqual(col.symbols, ['XRPUSDT', 'ETHUSDT', 'BTCUSDT', 'SOLUSDT', 'BNBUSDT']);
  col = nudgeSymbolInWatchlistCollection(col, 'BNBUSDT', 'down'); // already bottom -> unchanged
  assert.deepEqual(col.symbols, ['XRPUSDT', 'ETHUSDT', 'BTCUSDT', 'SOLUSDT', 'BNBUSDT']);

  // Materialize a column-sorted snapshot before nudging so list doesn't jump
  const sortedSnapshot = {
    ungrouped: ['BNBUSDT', 'BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT'],
  };
  col = nudgeSymbolInWatchlistCollection(col, 'ETHUSDT', 'up', sortedSnapshot);
  assert.deepEqual(col.symbols, ['BNBUSDT', 'ETHUSDT', 'BTCUSDT', 'SOLUSDT', 'XRPUSDT']);

  // Cross-section drag placement & in-section reordering
  col = createWatchlistSection(col, 'CORE', 'sec-core');
  col = moveSymbolToWatchlistSection(col, 'BTCUSDT', 'sec-core');
  col = moveSymbolToWatchlistSection(col, 'SOLUSDT', 'sec-core');
  // Drag ETHUSDT directly before SOLUSDT inside sec-core
  col = reorderSymbolInWatchlistCollection(col, 'ETHUSDT', 'SOLUSDT', 'sec-core', 'before');
  assert.deepEqual(col.sections?.[0].symbols, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
  assert.deepEqual(getUngroupedWatchlistSymbols(col), ['BNBUSDT', 'XRPUSDT']);
  // Nudge SOLUSDT up inside sec-core
  col = nudgeSymbolInWatchlistCollection(col, 'SOLUSDT', 'up');
  assert.deepEqual(col.sections?.[0].symbols, ['BTCUSDT', 'SOLUSDT', 'ETHUSDT']);
});

test('resolveMobileTemplatesMenuPlacement uses side flyout on tablet/landscape and inline dropdown on narrow mobile portrait', () => {
  // 1. Narrow portrait phone (390x700) -> inline dropdown mode, clamped inside viewport
  const mobilePortrait = resolveMobileTemplatesMenuPlacement({
    containerW: 390,
    containerH: 700,
    anchorX: 340,
    anchorY: 540,
    menuW: 224,
    menuH: 360,
    subW: 224,
    templatesOpen: true,
  });
  assert.equal(mobilePortrait.mode, 'dropdown');
  assert.ok(mobilePortrait.menuLeft >= 8 && mobilePortrait.menuLeft + 224 <= 390 - 8);
  assert.ok(mobilePortrait.menuTop >= 40);
  assert.equal(mobilePortrait.subWidth, 224);

  // 2. Tablet / landscape with plenty of room on the right -> side-right flyout
  const tabletRight = resolveMobileTemplatesMenuPlacement({
    containerW: 768,
    containerH: 900,
    anchorX: 200,
    anchorY: 300,
    menuW: 224,
    menuH: 360,
    subW: 224,
    templatesOpen: true,
  });
  assert.equal(tabletRight.mode, 'side-right');
  assert.ok(tabletRight.menuLeft + 224 + 6 + tabletRight.subWidth <= 768 - 8);

  // 3. Tablet near right edge -> flips Templates flyout to side-left so it never clips
  const tabletLeft = resolveMobileTemplatesMenuPlacement({
    containerW: 768,
    containerH: 900,
    anchorX: 680,
    anchorY: 300,
    menuW: 224,
    menuH: 360,
    subW: 224,
    templatesOpen: true,
  });
  assert.equal(tabletLeft.mode, 'side-left');
  assert.ok(tabletLeft.menuLeft - 6 - tabletLeft.subWidth >= 8);

  // 4. Tight landscape (480px wide, anchored in center) -> shifts menuLeft left so side-right fits cleanly
  const tightLandscape = resolveMobileTemplatesMenuPlacement({
    containerW: 480,
    containerH: 420,
    anchorX: 240,
    anchorY: 180,
    menuW: 224,
    menuH: 360,
    subW: 224,
    templatesOpen: true,
  });
  assert.equal(tightLandscape.mode, 'side-right');
  assert.ok(tightLandscape.menuLeft >= 8);
  assert.ok(tightLandscape.menuLeft + 224 + 6 + tightLandscape.subWidth <= 480 - 8);
});

test('mergeDrawingTemplatesUnion preserves Fib and all drawing types without dropping stored entries or text labels', () => {
  const stored = {
    fibretracement: [
      {
        name: 'SMC OTE Fib',
        settings: {
          props: {
            reverse: false,
            levels: [
              { ratio: 0, color: '#94a3b8', enabled: true },
              { ratio: 0.618, color: '#f59e0b', enabled: true },
              { ratio: 0.786, color: '#00e0ff', enabled: true },
            ],
          },
        },
      },
    ],
    trendline: [
      {
        name: 'Liquidity Line',
        settings: {
          style: { lineColor: '#00e0ff', lineWidth: 2, lineStyle: 'dashed' },
          text: { value: 'BSL', color: '#00e0ff', size: 'normal' },
        },
      },
    ],
    longposition: [
      {
        name: 'A+ Setup',
        settings: { props: { profitColor: '#10b981', lossColor: '#f43f5e' } },
      },
    ],
  };

  // Simulate chart.drawings.toolTemplates() having only trendline (with Vela stripping text.value) plus a new box template
  const fromChart = {
    trendline: [
      {
        name: 'Liquidity Line',
        settings: {
          style: { lineColor: '#00e0ff', lineWidth: 2, lineStyle: 'dashed' },
          text: { color: '#00e0ff', size: 'normal' },
        },
      },
    ],
    box: [
      {
        name: 'OB Demand',
        settings: { style: { lineColor: '#10b981', fillColor: '#10b98133' } },
      },
    ],
  };

  const merged = mergeDrawingTemplatesUnion(stored, fromChart);
  assert.equal(merged.fibretracement?.length, 1);
  assert.equal(merged.fibretracement?.[0].name, 'SMC OTE Fib');
  assert.equal(merged.trendline?.[0].settings.text?.value, 'BSL');
  assert.equal(merged.longposition?.length, 1);
  assert.equal(merged.box?.length, 1);
  assert.equal(extractTemplatePreviewColor(merged.fibretracement?.[0].settings), '#94a3b8');
});

test('buildDefaultDrawingResetPatch and drawingHasStyleSupport work across Fib, Trendline, Box, Channels, and Long/Short Position drawings', () => {
  registerSentinelDrawingIcons();

  const sampleTypes = [
    'trendline',
    'hline',
    'ray',
    'extendedline',
    'box',
    'parallelchannel',
    'fibretracement',
    'fibextension',
    'fibextensiontrend',
    'fibchannel',
    'fibtimezones',
    'fibfan',
    'fibarcs',
    'fibcircles',
    'fibwedge',
    'fibspiral',
    'text',
    'callout',
    'longposition',
    'shortposition',
  ];

  for (const type of sampleTypes) {
    const drawing: SerializedDrawing = {
      id: `d-${type}`,
      type: type as SerializedDrawing['type'],
      paneId: 'price',
      anchors: [
        { time: 1_700_000_000_000, price: 100 },
        { time: 1_700_003_600_000, price: 120 },
        { time: 1_700_007_200_000, price: 90 },
      ],
      style: { lineColor: '#ff00ff', lineWidth: 4, lineStyle: 'dotted' },
      text:
        type === 'trendline'
          ? { value: 'Keep Label', size: 'large', hAlign: 'left', vAlign: 'top' }
          : undefined,
      props: type === 'fibretracement' ? { reverse: true, levels: [] } : undefined,
      locked: false,
      visible: true,
      zIndex: 1,
      createdAt: 1_700_000_000_000,
    };

    assert.equal(drawingHasStyleSupport(drawing), true, `Expected templates support for ${type}`);
    const resetPatch = buildDefaultDrawingResetPatch(drawing);
    assert.ok(resetPatch, `Expected factory default reset patch for ${type}`);
    if (type === 'fibretracement') {
      assert.ok(Array.isArray(resetPatch.props?.levels), 'Fib default reset should restore levels array');
      assert.equal(resetPatch.props?.reverse, false, 'Fib default reset should restore reverse=false');
    }
    if (type === 'trendline' && resetPatch.text) {
      assert.equal(resetPatch.text.value, 'Keep Label');
    }
  }
});

test('buildPriceAlertGuideLines emits shaded rectangle band and range badge for active rectangle alerts', () => {
  const guidelines = buildPriceAlertGuideLines(
    [
      {
        id: 'rect-alert-1',
        symbol: 'BTCUSDT',
        active: true,
        conditionType: 'rect_enter',
        thresholdValue: 62000,
        thresholdUpper: 60000,
      },
      {
        id: 'rect-alert-inactive',
        symbol: 'BTCUSDT',
        active: false,
        conditionType: 'rect_exit',
        thresholdValue: 59000,
        thresholdUpper: 58000,
      },
    ],
    'BTCUSDT',
    true,
    (p) => p.toFixed(0)
  );

  assert.equal(guidelines.length, 2);
  assert.equal(guidelines[0].id, 'rect-alert-1:low');
  assert.equal(guidelines[0].price, 60000);
  assert.equal(guidelines[0].bandUpperPrice, 62000);
  assert.equal(guidelines[0].bandFillColor, 'rgba(0, 224, 255, 0.08)');
  assert.equal(guidelines[1].id, 'rect-alert-1:high');
  assert.equal(guidelines[1].price, 62000);
  assert.equal(guidelines[1].pin, true);
  assert.equal(guidelines[1].pinText, '60000–62000');
});

test('AppDatabase preserves paper executions (Buy & Sell arrows) and derivePaperExecutionMarkers backfills legacy Buy positions/history', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const fs = await import('node:fs');
  const { AppDatabase } = await import('../db/database.ts');
  const {
    createDefaultPaperAccount,
    placePaperOrder,
    closePaperPosition,
  } = await import('../../src/lib/paperTrading.ts');
  const { derivePaperExecutionMarkers } = await import('../../src/chart/executionArrows.ts');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sentinel-paper-exec-'));
  const dbPath = path.join(tmpDir, 'exec.sqlite');
  const db = new AppDatabase(dbPath);
  const user = db.createUser('arrows@sentinel.test', 'Arrows', 'hash123');

  let acct = createDefaultPaperAccount(10_000);
  acct = placePaperOrder(acct, {
    id: 'buy-open-1',
    symbol: 'AUCTIONUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 100,
    entryPrice: 2.02,
    livePrice: 2.02,
    leverage: 10,
    takeProfit: 2.2,
    stopLoss: 1.98,
    nowMs: 1_765_350_000_000,
  });
  acct = placePaperOrder(acct, {
    id: 'buy-closed-1',
    symbol: 'AUCTIONUSDT',
    side: 'Buy',
    orderType: 'Market',
    qty: 50,
    entryPrice: 2.04,
    livePrice: 2.04,
    leverage: 10,
    takeProfit: null,
    stopLoss: null,
    nowMs: 1_765_350_900_000,
  });
  acct = closePaperPosition(acct, 'buy-closed-1', 2.155, 'manual', 1_765_351_800_000);

  db.savePaperAccount(user.id, acct, 1_765_351_800_000);
  const loaded = db.getPaperAccount(user.id);
  assert.ok(loaded);
  assert.equal(loaded.state.executions?.length, 3);
  assert.equal(
    loaded.state.executions?.filter((m) => m.side === 'Buy').length,
    2,
    'DB must preserve both Buy entry execution markers'
  );
  assert.equal(loaded.state.history[0]?.openedAt, 1_765_350_900_000);

  // Even if legacy/remote state had only the Sell exit in `executions`,
  // derivePaperExecutionMarkers must still reconstruct the missing Buy arrows from positions & history!
  const partialLegacyState = {
    ...acct,
    executions: acct.executions?.filter((m) => m.side === 'Sell') ?? [],
  };
  const recovered = derivePaperExecutionMarkers(partialLegacyState);
  const buyMarkers = recovered.filter((m) => m.side === 'Buy');
  const sellMarkers = recovered.filter((m) => m.side === 'Sell');
  assert.equal(buyMarkers.length, 2, 'Expected both open and closed Buy entry arrows to be restored');
  assert.equal(sellMarkers.length, 1);

  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('dataUrlToPngBlob decodes base64 PNG snapshot cleanly for save & share', async () => {
  const { dataUrlToPngBlob } = await import('../../src/lib/nativeBridge.ts');
  const samplePngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const blob = dataUrlToPngBlob(`data:image/png;base64,${samplePngBase64}`);
  assert.equal(blob.type, 'image/png');
  assert.equal(blob.size, Buffer.from(samplePngBase64, 'base64').length);
});

test('snapshotComposer formats USDT pair, timeframe, price/change, timezone, and Sentinel Charts brand', async () => {
  const {
    buildSnapshotPairSummary,
    formatSnapshotTimestamp,
    resolveSnapshotLayoutMetrics,
    SENTINEL_BRAND_FONT,
    SENTINEL_BRAND_TEXT,
  } = await import('../../src/chart/snapshotComposer.ts');

  assert.equal(SENTINEL_BRAND_TEXT, 'SENTINEL CHARTS');
  assert.ok(SENTINEL_BRAND_FONT.includes('Orbitron'));

  const summary = buildSnapshotPairSummary({
    symbol: 'AAVEUSDT',
    interval: '15',
    instrument: {
      symbol: 'AAVEUSDT',
      baseCoin: 'AAVE',
      quoteCoin: 'USDT',
      settleCoin: 'USDT',
      contractType: 'LinearPerpetual',
      status: 'Trading',
      priceScale: 2,
      tickSize: 0.01,
      minOrderQty: 0.1,
      qtyStep: 0.1,
      maxLeverage: 50,
      fundingIntervalMinutes: 480,
      launchTime: 1600000000000,
    },
    ticker: {
      symbol: 'AAVEUSDT',
      lastPrice: 97.75,
      prevPrice24h: 97.97,
      price24hPcnt: -0.0022,
      highPrice24h: 102,
      lowPrice24h: 94,
      turnover24h: 50000000,
      volume24h: 500000,
      fundingRate: 0.0001,
      nextFundingTime: Date.now() + 3600000,
      openInterest: 100000,
      openInterestValue: 9775000,
      markPrice: 97.75,
      indexPrice: 97.74,
      bid1Price: 97.74,
      ask1Price: 97.76,
      updatedAt: Date.now(),
    },
  });

  assert.equal(summary.symbol, 'AAVEUSDT');
  assert.equal(summary.timeframeLabel, '15m');
  assert.equal(summary.quoteCoin, 'USDT');
  assert.equal(summary.contractLabel, 'AAVEUSDT Perpetual Contract · 15m · Bybit');
  assert.equal(summary.priceText, '97.75');
  assert.equal(summary.changeText, '-0.22 (-0.22%)');
  assert.equal(summary.isPositive, false);

  const formattedTime = formatSnapshotTimestamp(Date.UTC(2026, 11, 10, 4, 4, 0), 'Asia/Kolkata');
  assert.match(formattedTime, /Dec 10, 2026 09:34 UTC\+5:30/);

  const oneLine = resolveSnapshotLayoutMetrics(1080, 1800, 3, false);
  const twoLine = resolveSnapshotLayoutMetrics(1080, 1800, 3, true);
  assert.ok(oneLine.totalWidth > 1080);
  assert.ok(oneLine.totalHeight > 1800);
  assert.ok(twoLine.headerHeight > oneLine.headerHeight);
});

test('firebaseUsername helpers normalize, validate, and sanitize custom snapshot usernames safely', async () => {
  const {
    normalizeFirebaseUsernameInput,
    validateFirebaseUsername,
    sanitizeStoredFirebaseUsername,
  } = await import('../../src/lib/firebaseUsername.ts');

  assert.equal(normalizeFirebaseUsernameInput('  @Gani_Trades  '), 'Gani_Trades');
  assert.equal(normalizeFirebaseUsernameInput('  Gani   Trades  '), 'Gani Trades');

  assert.deepEqual(validateFirebaseUsername('@@Gani_Trades'), {
    ok: true,
    username: 'Gani_Trades',
  });
  assert.deepEqual(validateFirebaseUsername('Sentinel-01.pro'), {
    ok: true,
    username: 'Sentinel-01.pro',
  });

  const emptyRes = validateFirebaseUsername('   ');
  assert.equal(emptyRes.ok, false);

  const shortRes = validateFirebaseUsername('A');
  assert.equal(shortRes.ok, false);

  const longRes = validateFirebaseUsername('A'.repeat(33));
  assert.equal(longRes.ok, false);

  const xssRes = validateFirebaseUsername('<script>alert(1)</script>');
  assert.equal(xssRes.ok, false);

  assert.equal(sanitizeStoredFirebaseUsername('@Gani_Trades'), 'Gani_Trades');
  assert.equal(sanitizeStoredFirebaseUsername('<bad>'), null);
  assert.equal(sanitizeStoredFirebaseUsername(123), null);
});

test('resolveOrthoSnappedPoint and snapTrendlineAnchorsOrtho snap strictly Horizontal or Vertical in screen space', async () => {
  const { resolveOrthoSnappedPoint, snapTrendlineAnchorsOrtho } = await import(
    '../../src/chart/velaDrawings.ts'
  );

  // Linear mock projector: 1 sec = 1 px on X, 1 price unit = 1 px inverted on Y (y = 500 - price)
  const proj = {
    xOf: (time: number) => time,
    yOf: (price: number, _paneId: string) => 500 - price,
    pxToPoint: (x: number, y: number, _paneId: string) => ({ time: x, price: 500 - y }),
  };

  const pivot = { time: 100, price: 200 }; // pixel (100, 300)

  // Mostly horizontal drag: dx = 80, dy = 20 -> locks strictly horizontal (exact pivot.price = 200)
  const horiz = resolveOrthoSnappedPoint(pivot, 'price', 180, 280, proj);
  assert.deepEqual(horiz, { time: 180, price: 200 });

  // Mostly vertical drag: dx = 15, dy = 90 -> locks strictly vertical (exact pivot.time = 100)
  const vert = resolveOrthoSnappedPoint(pivot, 'price', 115, 210, proj);
  assert.deepEqual(vert, { time: 100, price: 290 });

  // Anchor snapping preserves exact anchorA price (horizontal) or time (vertical)
  const snappedH = snapTrendlineAnchorsOrtho({ time: 100, price: 200 }, { time: 220, price: 215 }, proj);
  assert.equal(snappedH.axis, 'horizontal');
  assert.deepEqual(snappedH.anchorB, { time: 220, price: 200 });

  const snappedV = snapTrendlineAnchorsOrtho({ time: 100, price: 200 }, { time: 112, price: 320 }, proj);
  assert.equal(snappedV.axis, 'vertical');
  assert.deepEqual(snappedV.anchorB, { time: 100, price: 320 });

  // Left-to-right endpoint snapping always anchors the left-most endpoint and moves the right-most endpoint,
  // even when anchors[0] was placed on the right (e.g. aligning left endpoint to CISD at 343.75).
  const { snapTrendlineEndpointsOrtho } = await import('../../src/chart/velaDrawings.ts');
  const rtlHorizontal = snapTrendlineEndpointsOrtho(
    { time: 220, price: 343.0 }, // right endpoint (anchors[0])
    { time: 100, price: 343.75 }, // left endpoint (anchors[1])
    proj
  );
  assert.equal(rtlHorizontal.axis, 'horizontal');
  assert.equal(rtlHorizontal.leftIndex, 1);
  assert.deepEqual(rtlHorizontal.anchors, [
    { time: 220, price: 343.75 }, // right moves to match left
    { time: 100, price: 343.75 }, // left stays anchored
  ]);

  const rtlVertical = snapTrendlineEndpointsOrtho(
    { time: 112, price: 320 }, // right endpoint (anchors[0])
    { time: 100, price: 200 }, // left endpoint (anchors[1])
    proj
  );
  assert.equal(rtlVertical.axis, 'vertical');
  assert.equal(rtlVertical.leftIndex, 1);
  assert.deepEqual(rtlVertical.anchors, [
    { time: 100, price: 320 }, // right moves horizontally onto left's time
    { time: 100, price: 200 }, // left stays anchored
  ]);
});

test('installVelaTrendlineOrthoSupport locks trendline placement/handle drags when ON and allows free angles when OFF', async () => {
  const { installVelaTrendlineOrthoSupport } = await import('../../src/chart/velaDrawings.ts');

  const proj = {
    xOf: (time: number) => time,
    yOf: (price: number, _paneId: string) => 500 - price,
    pxToPoint: (x: number, y: number, _paneId: string) => ({ time: x, price: 500 - y }),
  };

  let enabled = false;
  let lastResolved: { time: number; price: number } | null = null;
  let alignedCount = 0;

  const liveTrendline = {
    id: 'tl-1',
    type: 'trendline',
    paneId: 'price',
    locked: false,
    anchors: [
      { time: 100, price: 200 },
      { time: 200, price: 230 },
    ],
    serialize() {
      return { id: this.id, type: this.type, anchors: this.anchors };
    },
  };

  const rtlTrendline = {
    id: 'tl-rtl',
    type: 'trendline',
    paneId: 'price',
    locked: false,
    anchors: [
      { time: 220, price: 343.0 }, // right endpoint placed first
      { time: 100, price: 343.75 }, // left endpoint aligned to CISD
    ],
    serialize() {
      return { id: this.id, type: this.type, anchors: this.anchors };
    },
  };

  const interaction = {
    state: {
      kind: 'placing',
      draft: {
        type: 'trendline',
        paneId: 'price',
        anchors: [{ time: 100, price: 200 }],
      },
    } as Record<string, unknown>,
    snapAt: null as unknown,
    deps: { projector: () => proj },
    byId: (id: string) =>
      id === 'tl-1' ? liveTrendline : id === 'tl-rtl' ? rtlTrendline : undefined,
    resolveAngleSnapped(_pivot: { time: number; price: number }, _paneId: string, x: number, y: number) {
      // Native Vela 45° fallback (simulated)
      return { time: x, price: 500 - y };
    },
    move(x: number, y: number, _mode = 'off', shift = false) {
      const pivot = { time: 100, price: 200 };
      lastResolved = shift
        ? this.resolveAngleSnapped(pivot, 'price', x, y)
        : proj.pxToPoint(x, y, 'price');
    },
    down(x: number, y: number, _mode = 'off', shift = false) {
      const pivot = { time: 100, price: 200 };
      lastResolved = shift
        ? this.resolveAngleSnapped(pivot, 'price', x, y)
        : proj.pxToPoint(x, y, 'price');
    },
  };

  const updates: Array<{ id: string; anchors: Array<{ time: number; price: number }> }> = [];
  const fakeChart = {
    drawings: {
      update(id: string, patch: { anchors: Array<{ time: number; price: number }> }) {
        updates.push({ id, anchors: patch.anchors });
        if (id === 'tl-1') liveTrendline.anchors = patch.anchors;
        if (id === 'tl-rtl') rtlTrendline.anchors = patch.anchors;
      },
    },
    rendererPort: {
      userDrawings: {
        drawings: [liveTrendline, rtlTrendline],
        interaction,
        deps: { projector: () => proj },
      },
    },
  };

  const handle = installVelaTrendlineOrthoSupport(fakeChart, {
    getEnabled: () => enabled,
    onChange: (next) => {
      enabled = next;
    },
    onDrawingsAligned: () => {
      alignedCount += 1;
    },
  });

  // 1. Unselected (OFF): moves freely at any user-intended angle (x=180, y=260 => time 180, price 240)
  interaction.move(180, 260, 'off', false);
  assert.deepEqual(lastResolved, { time: 180, price: 240 });

  // 2. Toggle ON for selected trendline: aligns existing trendline strictly horizontal & locks future moves
  assert.equal(handle.toggle(['tl-1', 'tl-rtl']), true);
  assert.equal(enabled, true);
  assert.equal(alignedCount, 1);
  assert.deepEqual(updates[0]?.anchors, [
    { time: 100, price: 200 },
    { time: 200, price: 200 },
  ]);
  // Right-to-left trendline keeps left endpoint at 343.75 and moves right endpoint to 343.75
  assert.deepEqual(updates[1]?.anchors, [
    { time: 220, price: 343.75 },
    { time: 100, price: 343.75 },
  ]);

  // Placing with ON: mostly horizontal -> exact price 200
  interaction.move(180, 260, 'off', false);
  assert.deepEqual(lastResolved, { time: 180, price: 200 });

  // Placing with ON: mostly vertical -> exact time 100
  interaction.down(112, 180, 'off', false);
  assert.deepEqual(lastResolved, { time: 100, price: 320 });

  // Handle drag on existing trendline with ON: snaps strictly vertical
  interaction.state = { kind: 'pressed', id: 'tl-1', handle: 1 };
  interaction.move(110, 190, 'off', false);
  assert.deepEqual(lastResolved, { time: 100, price: 310 });

  // 3. Toggle OFF: returns immediately to free angle
  assert.equal(handle.toggle(['tl-1']), false);
  assert.equal(enabled, false);
  interaction.move(180, 260, 'off', false);
  assert.deepEqual(lastResolved, { time: 180, price: 240 });

  handle.uninstall();
});

test('resolveVelaCanvasCursor returns arrow for editable drawings, grabbing for chart drag, and crosshair otherwise', async () => {
  const { resolveVelaCanvasCursor } = await import('../../src/chart/velaDrawings.ts');

  // 1. Hovering an editable (unlocked) drawing -> arrow ('default')
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'hover',
      pointerType: 'mouse',
      dragging: false,
      region: 'data',
      drawingsInteractive: true,
      activeTool: null,
      eraserMode: false,
      hoveredDrawingLocked: false,
    }),
    'default'
  );

  // 2. Pressing & dragging an editable drawing or its handles -> arrow ('default')
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'down',
      pointerType: 'mouse',
      dragging: true,
      region: 'drawing',
      interactionKind: 'pressed',
      pressedDrawingLocked: false,
    }),
    'default'
  );
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'move',
      pointerType: 'mouse',
      dragging: true,
      region: 'drawing',
      interactionKind: 'pressed',
      pressedDrawingLocked: false,
    }),
    'default'
  );

  // 3. Locked drawings cannot be edited/dragged -> stay crosshair ('')
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'hover',
      pointerType: 'mouse',
      dragging: false,
      region: 'data',
      drawingsInteractive: true,
      activeTool: null,
      hoveredDrawingLocked: true,
    }),
    ''
  );
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'move',
      pointerType: 'mouse',
      dragging: true,
      region: 'drawing',
      interactionKind: 'pressed',
      pressedDrawingLocked: true,
    }),
    ''
  );

  // 4. Armed/placing drawing tool -> stays crosshair ('')
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'hover',
      pointerType: 'mouse',
      dragging: false,
      region: 'data',
      drawingsInteractive: true,
      activeTool: 'trendline',
      hoveredDrawingLocked: false,
    }),
    ''
  );
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'move',
      pointerType: 'mouse',
      dragging: true,
      region: 'drawing',
      interactionKind: 'placing',
    }),
    ''
  );

  // 5. Dragging/panning the chart plot -> hand-hold ('grabbing')
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'move',
      pointerType: 'mouse',
      dragging: true,
      region: 'data',
    }),
    'grabbing'
  );

  // 6. Releasing chart drag restores hover cursor (crosshair over empty chart, arrow if over editable drawing)
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'up',
      pointerType: 'mouse',
      dragging: false,
      region: 'data',
      hoveredDrawingLocked: null,
    }),
    ''
  );
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'up',
      pointerType: 'mouse',
      dragging: false,
      region: 'data',
      hoveredDrawingLocked: false,
    }),
    'default'
  );

  // 7. Axes & separators keep resize cursors
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'hover',
      pointerType: 'mouse',
      dragging: false,
      region: 'price',
    }),
    'ns-resize'
  );
  assert.equal(
    resolveVelaCanvasCursor({
      phase: 'move',
      pointerType: 'mouse',
      dragging: true,
      region: 'time',
    }),
    'ew-resize'
  );
});

test('installVelaCursorSupport updates Vela interaction cursorAt and canvas cursor across drag lifecycle', async () => {
  const { installVelaCursorSupport } = await import('../../src/chart/velaDrawings.ts');

  const canvasEl = { style: { cursor: '' } } as unknown as HTMLElement;
  let activeTool: string | null = null;
  let hitDrawing: { id: string; locked: boolean } | null = { id: 'd1', locked: false };

  const interaction = {
    state: { kind: 'idle', id: undefined as string | undefined },
    deps: { activeTool: () => activeTool },
    hitAt: () => hitDrawing,
    byId: (id: string) => (id === 'd1' ? hitDrawing : null),
    cursorAt(_x: number, _y: number) {
      return activeTool == null && hitDrawing ? 'pointer' : null;
    },
  };

  const input = {
    el: canvasEl,
    dragging: false,
    region: 'data',
    local: (e: PointerEvent) => ({ x: e.clientX, y: e.clientY }),
    regionAt: (x: number, _y: number) => (x > 500 ? 'price' : 'data'),
    detach() {},
    attach(el: HTMLElement) {
      this.el = el;
    },
    onDown(e: PointerEvent) {
      this.dragging = true;
      if (hitDrawing && !hitDrawing.locked && e.clientX < 200) {
        this.region = 'drawing';
        interaction.state = { kind: 'pressed', id: hitDrawing.id };
      } else {
        this.region = 'data';
        interaction.state = { kind: 'idle', id: undefined };
      }
    },
    onMove(e: PointerEvent) {
      if (!this.dragging && this.el) {
        const dc = interaction.cursorAt(e.clientX, e.clientY);
        const r = this.regionAt(e.clientX, e.clientY);
        this.el.style.cursor = dc ?? (r === 'price' ? 'ns-resize' : '');
      }
    },
    onUp(_e: PointerEvent) {
      this.dragging = false;
      interaction.state = { kind: 'idle', id: undefined };
    },
    onCancel(_e: PointerEvent) {
      this.dragging = false;
      interaction.state = { kind: 'idle', id: undefined };
    },
    onLeave() {},
  };

  const fakeChart = {
    rendererPort: {
      drawingsInteractive: true,
      input,
      userDrawings: {
        eraserMode: false,
        activeTool: null,
        interaction,
        magnifierChipAt: () => false,
      },
      chrome: {
        markGlyphAt: () => false,
      },
    },
  };

  const uninstall = installVelaCursorSupport(fakeChart);

  // Hovering editable drawing -> arrow ('default')
  input.onMove({ clientX: 100, clientY: 100, pointerType: 'mouse' } as PointerEvent);
  assert.equal(canvasEl.style.cursor, 'default');

  // Dragging editable drawing -> stays arrow ('default')
  input.onDown({ clientX: 100, clientY: 100, pointerType: 'mouse' } as PointerEvent);
  assert.equal(canvasEl.style.cursor, 'default');
  input.onMove({ clientX: 120, clientY: 110, pointerType: 'mouse' } as PointerEvent);
  assert.equal(canvasEl.style.cursor, 'default');
  input.onUp({ clientX: 120, clientY: 110, pointerType: 'mouse' } as PointerEvent);
  assert.equal(canvasEl.style.cursor, 'default');

  // Hovering locked drawing -> crosshair ('')
  hitDrawing = { id: 'd1', locked: true };
  input.onMove({ clientX: 100, clientY: 100, pointerType: 'mouse' } as PointerEvent);
  assert.equal(canvasEl.style.cursor, '');

  // Dragging empty chart -> hand-hold ('grabbing'), release -> crosshair ('')
  hitDrawing = null;
  input.onDown({ clientX: 300, clientY: 200, pointerType: 'mouse' } as PointerEvent);
  input.onMove({ clientX: 325, clientY: 205, pointerType: 'mouse' } as PointerEvent);
  assert.equal(canvasEl.style.cursor, 'grabbing');
  input.onUp({ clientX: 325, clientY: 205, pointerType: 'mouse' } as PointerEvent);
  assert.equal(canvasEl.style.cursor, '');

  uninstall();
});

test('installVelaSmoothDragSupport prevents extended drawings from blocking price-axis scaling and hands off locked-drawing drags to 2D pan', async () => {
  const { installVelaSmoothDragSupport } = await import('../../src/chart/velaDrawings.ts');

  const plotW = 320;
  const plotH = 500;
  let beginPricePanCalls = 0;
  let origClaimCalls = 0;
  let origDblClickCalls = 0;
  let origCursorCalls = 0;
  const moveRegions: string[] = [];

  const interaction: { state: { kind: string; id?: string } } = {
    state: { kind: 'idle' },
  };

  const fakeEl = {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 530 }),
  } as unknown as HTMLElement;

  const input = {
    el: fakeEl,
    dragging: false,
    moved: false,
    region: 'data',
    lastPressDrawing: false,
    verticalPan: false,
    freePending: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastT: 0,
    vx: 0,
    startRightOffset: 0,
    touches: new Map(),
    regionAt: (x: number, y: number) => {
      if (x > plotW && y <= plotH) return 'price';
      if (y > plotH && x <= plotW) return 'time';
      return 'data';
    },
    deps: {
      getCoords: () => ({
        width: plotW,
        height: plotH,
        getViewport: () => ({ barSpacing: 8, rightOffset: 12 }),
      }),
      getViewport: () => ({ barSpacing: 8, rightOffset: 12 }),
      beginPricePan: (_y: number, _unlock?: boolean) => {
        beginPricePanCalls += 1;
        return true;
      },
      panPriceBy: () => {},
      onPointerMove: () => {},
      drawingsClaim: (_x: number, _y: number) => {
        origClaimCalls += 1;
        return true; // Simulate HorizontalLine / extended drawing matching everywhere
      },
      drawingsCursor: (_x: number, _y: number) => {
        origCursorCalls += 1;
        return 'pointer';
      },
      drawingsDblClick: (_x: number, _y: number) => {
        origDblClickCalls += 1;
        return true;
      },
    },
    onDown(e: PointerEvent) {
      if (this.deps.drawingsClaim(e.clientX, e.clientY)) {
        this.dragging = true;
        this.region = 'drawing';
        this.startX = e.clientX;
        this.startY = e.clientY;
        interaction.state = { kind: 'pressed', id: 'locked-hline' };
        return;
      }
      this.dragging = true;
      this.region = this.regionAt(e.clientX, e.clientY);
      this.startX = e.clientX;
      this.startY = e.clientY;
    },
    onMove(_e: PointerEvent) {
      moveRegions.push(this.region);
    },
    onUp() {
      this.dragging = false;
    },
    onCancel() {
      this.dragging = false;
    },
    onWheel() {},
    onDblClick() {},
    cancelLongPress() {},
    endGesture() {
      this.dragging = false;
    },
    attach() {},
    detach() {},
  };

  const fakeChart = {
    rendererPort: {
      input,
      userDrawings: {
        activeTool: null,
        drawings: [{ id: 'locked-hline', locked: true }],
        interaction,
      },
      panes: [],
    },
  };

  const uninstall = installVelaSmoothDragSupport(fakeChart, {
    isAutoScaleLocked: () => false,
    isViewportLocked: () => false,
  });

  // 1. Touching the price level bar (x > plotW) must NEVER be stolen by extended drawings
  assert.equal(input.deps.drawingsClaim(350, 200), false);
  assert.equal(input.deps.drawingsCursor(350, 200), null);
  assert.equal(input.deps.drawingsDblClick(350, 200), false);
  assert.equal(origClaimCalls, 0);
  assert.equal(origCursorCalls, 0);
  assert.equal(origDblClickCalls, 0);

  // Touching the time axis (y > plotH) must also bypass drawings
  assert.equal(input.deps.drawingsClaim(150, 515), false);
  assert.equal(input.deps.drawingsCursor(150, 515), null);
  assert.equal(input.deps.drawingsDblClick(150, 515), false);

  // Price bar pointerdown lands in 'price' region (allows vertical scaling)
  input.onDown({ clientX: 350, clientY: 200, pointerType: 'touch' } as PointerEvent);
  assert.equal(input.region, 'price');
  input.onUp();

  // While actively placing a drawing, drawingsClaim remains allowed
  interaction.state = { kind: 'placing' };
  assert.equal(input.deps.drawingsClaim(350, 200), true);
  assert.equal(origClaimCalls, 1);
  interaction.state = { kind: 'idle' };

  // 2. Inside data area, touching a locked drawing keeps tap-to-select possible on small move,
  //    but dragging past mobile slop (8px) smoothly hands off to 2D chart pan!
  input.onDown({ clientX: 280, clientY: 240, pointerType: 'touch' } as PointerEvent);
  assert.equal(input.region, 'drawing');
  assert.equal(interaction.state.kind, 'pressed');

  input.onMove({ clientX: 280, clientY: 244, pointerType: 'touch', timeStamp: 10 } as PointerEvent);
  assert.equal(input.region, 'drawing'); // <8px slop keeps tap intact

  input.onMove({ clientX: 280, clientY: 268, pointerType: 'touch', timeStamp: 20 } as PointerEvent);
  assert.equal(input.region, 'data');
  assert.equal(interaction.state.kind, 'idle');
  assert.equal(input.verticalPan, true);
  assert.equal(beginPricePanCalls, 1);
  assert.equal(moveRegions[moveRegions.length - 1], 'data');

  uninstall();

  // Cleanup restores original callbacks
  assert.equal(input.deps.drawingsClaim(350, 200), true);
  assert.equal(input.deps.drawingsCursor(350, 200), 'pointer');
  assert.equal(input.deps.drawingsDblClick(350, 200), true);
});

test('computeHandleAnimState computes pop-in scale, ripple ring, glow, settling, and reduced-motion states', () => {
  const start = computeHandleAnimState('selected', 0, false);
  assert.equal(start.active, true);
  assert.ok(start.scale < 1, 'Expected initial pop-in scale below resting size');
  assert.ok(start.ringAlpha > 0.5, 'Expected visible click ripple ring at t=0');
  assert.ok(start.glowAlpha > 0.5, 'Expected bright click glow burst at t=0');

  const mid = computeHandleAnimState('selected', 110, false);
  assert.equal(mid.active, true);
  assert.ok(mid.scale > 1.14, 'Expected easeOutBack overshoot during pop-in');
  assert.ok(mid.ringRadiusExtra > start.ringRadiusExtra, 'Expected ripple ring to expand over time');
  assert.ok(mid.ringAlpha < start.ringAlpha, 'Expected ripple ring to fade out over time');

  const settled = computeHandleAnimState('selected', 500, false);
  assert.equal(settled.active, false);
  assert.equal(settled.scale, 1.14);
  assert.equal(settled.ringAlpha, 0);
  assert.equal(settled.glowAlpha, 0.22);

  const reduced = computeHandleAnimState('selected', 0, true);
  assert.equal(reduced.active, false);
  assert.equal(reduced.scale, 1.14);
  assert.equal(reduced.ringAlpha, 0);

  const hovered = computeHandleAnimState('hovered', 140, false);
  assert.equal(hovered.active, false);
  assert.ok(hovered.scale > 1.1 && hovered.scale < settled.scale);

  const dragged = computeHandleAnimState('dragged', 0, false);
  assert.equal(dragged.active, true);
  assert.ok(dragged.scale > settled.scale, 'Expected dragged handle to feel elevated above selected');
  assert.equal(dragged.strokeColor, '#60a5fa');

  const locked = computeHandleAnimState('locked', 500, false);
  assert.equal(locked.active, false);
  assert.equal(locked.strokeColor, '#f59e0b');
  assert.equal(locked.ringAlpha, 0);

  const placing = computeHandleAnimState('placing', 0, false);
  assert.equal(placing.active, false);
  assert.equal(placing.strokeColor, '#38bdf8');
});

test('installVelaHandleHighlightSupport animates selected handles, ignores offscreen slice contexts, and cleanly uninstalls', () => {
  const scheduled = new Map<number, FrameRequestCallback>();
  let nextRafId = 1;
  const cancelled: number[] = [];
  const origRaf = globalThis.requestAnimationFrame;
  const origCaf = globalThis.cancelAnimationFrame;

  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
    const id = nextRafId++;
    scheduled.set(id, cb);
    return id;
  }) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((id: number) => {
    cancelled.push(id);
    scheduled.delete(id);
  }) as typeof cancelAnimationFrame;

  try {
    const makeCtx = () => {
      const arcs: Array<{ x: number; y: number; r: number }> = [];
      const ctx = {
        globalAlpha: 1,
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        shadowColor: '',
        shadowBlur: 0,
        save: () => {},
        restore: () => {},
        setLineDash: () => {},
        beginPath: () => {},
        moveTo: () => {},
        arc: (x: number, y: number, r: number) => arcs.push({ x, y, r }),
        fill: () => {},
        stroke: () => {},
      };
      return { ctx: ctx as unknown as CanvasRenderingContext2D, arcs };
    };

    const interactive = makeCtx();
    const offscreen = makeCtx();
    let renderCalls = 0;
    const listenerBox: { onSelected: ((payload: unknown) => void) | null } = { onSelected: null };
    let unsubCalled = false;

    interface MockPainter {
      targets: Record<string, unknown>;
      paintAll: (
        ctx: CanvasRenderingContext2D,
        drawings: unknown[],
        proj: unknown,
        theme: unknown,
        targets?: { selected?: ReadonlySet<string> | null; hovered?: string | null; dragged?: string | null }
      ) => void;
      paintHighlights: (
        ctx: CanvasRenderingContext2D,
        drawings: unknown[],
        proj: unknown,
        highlightIds: ReadonlySet<string>
      ) => void;
      paintHandles: (
        ctx: CanvasRenderingContext2D,
        points: ReadonlyArray<readonly [number, number]>
      ) => void;
    }

    const origPaintAll: MockPainter['paintAll'] = function (
      this: MockPainter,
      ctx,
      drawings,
      proj,
      _theme,
      targets
    ) {
      this.targets = {};
      const ids = new Set<string>(targets?.selected ?? []);
      if (targets?.hovered) ids.add(targets.hovered);
      if (targets?.dragged) ids.add(targets.dragged);
      this.paintHighlights(ctx, drawings, proj, ids);
    };
    const origPaintHighlights: MockPainter['paintHighlights'] = () => {};
    const origPaintHandles: MockPainter['paintHandles'] = () => {};

    const painter: MockPainter = {
      targets: {},
      paintAll: origPaintAll,
      paintHighlights: origPaintHighlights,
      paintHandles: origPaintHandles,
    };

    const selectedIds = new Set<string>();
    const drawing = {
      id: 'tl-1',
      visible: true,
      locked: false,
      handlePoints: () => [
        [100, 200] as const,
        [240, 120] as const,
      ],
    };

    const fakeChart = {
      on: (event: string, listener: (payload: unknown) => void) => {
        if (event === 'drawing:selected') listenerBox.onSelected = listener;
        return () => {
          unsubCalled = true;
        };
      },
      rendererPort: {
        userDrawings: {
          ctx: interactive.ctx,
          painter,
          selectedIds,
          hoveredId: null as string | null,
          interaction: { activeDragId: () => null as string | null },
          render: () => {
            renderCalls += 1;
          },
        },
      },
    };

    const uninstall = installVelaHandleHighlightSupport(fakeChart);

    // Offscreen slice cache paint with empty targets must not schedule RAF or paint handles
    painter.paintAll(offscreen.ctx, [drawing], {}, {}, {});
    assert.equal(scheduled.size, 0);
    assert.equal(offscreen.arcs.length, 0);

    // Selecting a drawing triggers enhanced handle rendering (core + ripple rings) and coalesced RAF
    selectedIds.add('tl-1');
    painter.paintAll(interactive.ctx, [drawing], {}, {}, { selected: selectedIds });
    assert.ok(interactive.arcs.length >= 4, 'Expected both handle cores and expanding ripple rings');
    assert.equal(scheduled.size, 1, 'Expected one coalesced RAF frame while pop/ripple animation runs');

    // Running the scheduled RAF triggers userDrawings.render()
    const [pendingId, pendingCb] = [...scheduled.entries()][0];
    scheduled.delete(pendingId);
    pendingCb(performance.now());
    assert.equal(renderCalls, 1);

    // Calling drawing:selected event schedules a fresh frame
    assert.ok(listenerBox.onSelected);
    listenerBox.onSelected({ id: 'tl-1' });
    assert.equal(scheduled.size, 1);

    // Uninstall cancels pending RAF, unsubscribes listener, and restores original painter methods
    uninstall();
    assert.equal(unsubCalled, true);
    assert.equal(cancelled.length, 1);
    assert.equal(painter.paintAll, origPaintAll);
    assert.equal(painter.paintHighlights, origPaintHighlights);
    assert.equal(painter.paintHandles, origPaintHandles);
  } finally {
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCaf;
  }
});






