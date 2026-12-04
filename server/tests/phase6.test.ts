import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ChartDrawing } from '../../shared/types';
import { computeDrawingBounds, DrawingQuadtree } from '../../src/chart/quadtree';
import {
  computeSessionBoxes,
  formatSessionDuration,
  getTradingSessionsSnapshot,
} from '../../src/lib/sessions';

function makeDrawing(overrides: Partial<ChartDrawing> & { id: string }): ChartDrawing {
  return {
    symbol: 'BTCUSDT',
    timeframe: '15',
    toolType: 'trendline',
    points: [
      { time: 1_700_000_000, price: 60000 },
      { time: 1_700_003_600, price: 60500 },
    ],
    color: '#38bdf8',
    visible: true,
    locked: false,
    updatedAt: '2026-11-26T00:00:00.000Z',
    ...overrides,
  };
}

describe('Phase 6 — Spatial Quadtree Indexing for Chart Drawings', () => {
  it('culls 600+ drawings across timeframes cleanly to the active visible viewport', () => {
    const drawings: ChartDrawing[] = [];
    const baseTime = 1_700_000_000;

    // Generate 600 distributed trendlines & rectangles across 60 days and multiple timeframes
    for (let i = 0; i < 600; i += 1) {
      const t1 = baseTime + i * 7200;
      const t2 = t1 + 3600;
      const p1 = 50_000 + (i % 40) * 500;
      const p2 = p1 + 300;
      drawings.push(
        makeDrawing({
          id: `d-${i}`,
          timeframe: i % 3 === 0 ? '15' : i % 3 === 1 ? '60' : '240',
          toolType: i % 2 === 0 ? 'trendline' : 'rect',
          points: [
            { time: t1, price: p1 },
            { time: t2, price: p2 },
          ],
        })
      );
    }

    // Add infinite-axis hline, vline, and long_rr drawings
    drawings.push(
      makeDrawing({
        id: 'hline-in-view',
        toolType: 'hline',
        points: [{ time: baseTime, price: 52_100 }],
      }),
      makeDrawing({
        id: 'hline-out-of-view',
        toolType: 'hline',
        points: [{ time: baseTime, price: 95_000 }],
      }),
      makeDrawing({
        id: 'vline-in-view',
        toolType: 'vline',
        points: [{ time: baseTime + 5 * 7200, price: 52_000 }],
      }),
      makeDrawing({
        id: 'long-rr-in-view',
        toolType: 'long_rr',
        points: [
          { time: baseTime + 4 * 7200, price: 52_000 },
          { time: baseTime + 6 * 7200, price: 53_000 },
        ],
      })
    );

    const tree = new DrawingQuadtree(drawings);
    assert.equal(tree.size, 604);

    // Narrow viewport around indices 3..7 and prices 51,000..53,500
    const viewport = {
      minTime: baseTime + 3 * 7200,
      maxTime: baseTime + 7 * 7200,
      minPrice: 51_000,
      maxPrice: 53_500,
    };

    const start = performance.now();
    const visible = tree.query(viewport);
    const elapsedMs = performance.now() - start;

    assert.ok(elapsedMs < 25, `Quadtree query should be fast (took ${elapsedMs.toFixed(2)}ms)`);
    assert.ok(visible.length > 0 && visible.length < 30, `Expected tight cull, got ${visible.length}`);

    const ids = new Set(visible.map((d) => d.id));
    assert.ok(ids.has('hline-in-view'));
    assert.ok(!ids.has('hline-out-of-view'));
    assert.ok(ids.has('vline-in-view'));
    assert.ok(ids.has('long-rr-in-view'));

    // Timeframe-filtered query returns only matching timeframe drawings
    const only15m = tree.query(viewport, '15');
    assert.ok(only15m.every((d) => d.timeframe === '15'));
  });

  it('includes inferred stop-loss bounds for long_rr / short_rr and hit-tests accurately', () => {
    const rr = makeDrawing({
      id: 'rr-1',
      toolType: 'long_rr',
      points: [
        { time: 1_000, price: 100 },
        { time: 2_000, price: 120 },
      ],
    });
    const bounds = computeDrawingBounds(rr);
    assert.ok(bounds !== null);
    // Inferred SL = 100 - 0.5 * 20 = 90
    assert.equal(bounds.minPrice, 90);
    assert.equal(bounds.maxPrice, 120);

    const trend = makeDrawing({
      id: 'tl-1',
      toolType: 'trendline',
      points: [
        { time: 10_000, price: 500 },
        { time: 11_000, price: 600 },
      ],
    });
    const tree = new DrawingQuadtree([rr, trend]);

    const hitTrend = tree.findNearestDrawing(10_500, 550, 200, 15);
    assert.equal(hitTrend?.id, 'tl-1');

    const miss = tree.findNearestDrawing(50_000, 1200, 200, 15);
    assert.equal(miss, null);
  });
});

describe('Phase 6 — UTC Trading Sessions Engine', () => {
  it('computes Asia session progress %, remaining time, and next London open at 03:46 UTC', () => {
    const ts = Date.UTC(2026, 10, 26, 3, 46, 0);
    const snap = getTradingSessionsSnapshot(ts);

    assert.equal(snap.utcClockLabel, '03:46');
    assert.equal(snap.pillSession.id, 'asia');
    assert.equal(snap.pillSession.name, 'Asia');
    assert.equal(snap.pillSession.active, true);
    assert.equal(Math.round(snap.pillSession.progressPct), 42);
    assert.equal(snap.pillSession.timeLabel, '5h 14m');
    assert.equal(
      snap.summaryText,
      'Asia session, 42% through. London opens in 4h 14m.'
    );
  });

  it('detects London / New York overlap at 14:30 UTC', () => {
    const ts = Date.UTC(2026, 10, 26, 14, 30, 0);
    const snap = getTradingSessionsSnapshot(ts);

    assert.deepEqual(
      snap.activeSessions.map((s) => s.id),
      ['london', 'new_york']
    );
    assert.equal(snap.pillSession.id, 'new_york');
    assert.ok(snap.summaryText.includes('London / New York overlap'));
  });

  it('handles 22:00–00:00 UTC rollover window before Asia opens', () => {
    const ts = Date.UTC(2026, 10, 26, 23, 0, 0);
    const snap = getTradingSessionsSnapshot(ts);

    assert.equal(snap.activeSessions.length, 0);
    assert.equal(snap.pillSession.active, false);
    assert.equal(snap.pillSession.name, 'Asia');
    assert.equal(snap.pillSession.timeLabel, 'in 1h');
    assert.equal(Math.round(snap.pillSession.progressPct), 50);
    assert.equal(formatSessionDuration(75), '1h 15m');
  });

  it('auto-switches London (GMT vs BST) and New York (EST vs EDT) DST and formats clocks/windows in UTC+5:30', () => {
    // Winter (Nov 26, 2026): London GMT (08-17 UTC -> 13:30-22:30 IST), NY EST (13-22 UTC -> 18:30-03:30 IST)
    const winterSnap = getTradingSessionsSnapshot(Date.UTC(2026, 10, 26, 14, 30, 0));
    assert.equal(winterSnap.displayOffsetLabel, 'UTC+5:30');
    assert.equal(winterSnap.istClockLabel, '20:00');
    const winterLondon = winterSnap.sessions.find((s) => s.id === 'london')!;
    const winterNy = winterSnap.sessions.find((s) => s.id === 'new_york')!;
    assert.equal(winterLondon.tzAbbr, 'GMT');
    assert.equal(winterLondon.isDst, false);
    assert.equal(winterLondon.timeWindowLabel, '13:30–22:30');
    assert.equal(winterNy.tzAbbr, 'EST');
    assert.equal(winterNy.isDst, false);
    assert.equal(winterNy.timeWindowLabel, '18:30–03:30');

    // Summer (Jul 15, 2026): London BST (07-16 UTC -> 12:30-21:30 IST), NY EDT (12-21 UTC -> 17:30-02:30 IST)
    const summerSnap = getTradingSessionsSnapshot(Date.UTC(2026, 6, 15, 12, 30, 0));
    assert.equal(summerSnap.istClockLabel, '18:00');
    const summerLondon = summerSnap.sessions.find((s) => s.id === 'london')!;
    const summerNy = summerSnap.sessions.find((s) => s.id === 'new_york')!;
    assert.equal(summerLondon.tzAbbr, 'BST');
    assert.equal(summerLondon.isDst, true);
    assert.equal(summerLondon.startHour, 7);
    assert.equal(summerLondon.endHour, 16);
    assert.equal(summerLondon.timeWindowLabel, '12:30–21:30');
    assert.equal(summerNy.tzAbbr, 'EDT');
    assert.equal(summerNy.isDst, true);
    assert.equal(summerNy.startHour, 12);
    assert.equal(summerNy.endHour, 21);
    assert.equal(summerNy.timeWindowLabel, '17:30–02:30');
    assert.deepEqual(
      summerSnap.activeSessions.map((s) => s.id),
      ['london', 'new_york']
    );

    // Per-day DST-adjusted session boxes for Jul 15, 2026
    const dayStart = Date.UTC(2026, 6, 15, 0, 0, 0) / 1000;
    const klines = Array.from({ length: 24 }, (_, hr) => {
      const t = dayStart + hr * 3600;
      return {
        startTimeMs: t * 1000,
        time: t,
        open: 100,
        high: 105 + (hr % 3),
        low: 95 - (hr % 2),
        close: 102,
        volume: 1000,
        turnover: 100000,
        confirm: true,
      };
    });
    const boxes = computeSessionBoxes(klines);
    const londonBox = boxes.find((b) => b.sessionId === 'london');
    const nyBox = boxes.find((b) => b.sessionId === 'new_york');
    assert.ok(londonBox);
    assert.ok(nyBox);
    assert.equal(londonBox.startTime, dayStart + 7 * 3600);
    assert.equal(nyBox.startTime, dayStart + 12 * 3600);
  });
});
