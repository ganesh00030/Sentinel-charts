import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PRICE_PANE_WEIGHT,
  DEFAULT_RSI_PANE_WEIGHT_DESKTOP,
  DEFAULT_RSI_PANE_WEIGHT_MOBILE,
  computeStudyPaneWeightUpdates,
  type PaneSummaryLike,
} from './paneWeights';

test('mobile RSI default height share is 50% of desktop RSI default height share', () => {
  const desktopShare =
    DEFAULT_RSI_PANE_WEIGHT_DESKTOP /
    (DEFAULT_PRICE_PANE_WEIGHT + DEFAULT_RSI_PANE_WEIGHT_DESKTOP);
  const mobileShare =
    DEFAULT_RSI_PANE_WEIGHT_MOBILE /
    (DEFAULT_PRICE_PANE_WEIGHT + DEFAULT_RSI_PANE_WEIGHT_MOBILE);
  const ratio = mobileShare / desktopShare;

  assert.ok(
    ratio > 0.49 && ratio < 0.51,
    `Expected mobile/desktop RSI height ratio near 0.50, got ${ratio.toFixed(4)}`
  );
});

test('handles async Vela RSI pane creation on mobile and desktop', () => {
  const sized = new Set<string>();

  // Before bars arrive, only price pane exists
  const beforeBars: PaneSummaryLike[] = [
    { id: 'price', kind: 'price', heightWeight: 3, indicators: [] },
  ];
  assert.deepEqual(
    computeStudyPaneWeightUpdates({
      panes: beforeBars,
      isMobile: true,
      sizedStudyPaneIds: sized,
      rsiHandleId: 'ind-rsi-1',
    }),
    []
  );

  // First bars arrive: Vela creates RSI study pane with default weight 1 and fires pane:changed
  const afterBars: PaneSummaryLike[] = [
    { id: 'price', kind: 'price', heightWeight: 3, indicators: [] },
    {
      id: 'study-1',
      kind: 'study',
      heightWeight: 1,
      indicators: [{ id: 'ind-rsi-1', title: 'Dual RSI', shorttitle: 'RSI' }],
    },
  ];
  assert.deepEqual(
    computeStudyPaneWeightUpdates({
      panes: afterBars,
      isMobile: true,
      sizedStudyPaneIds: sized,
      rsiHandleId: 'ind-rsi-1',
    }),
    [
      { paneId: 'price', weight: DEFAULT_PRICE_PANE_WEIGHT },
      { paneId: 'study-1', weight: DEFAULT_RSI_PANE_WEIGHT_MOBILE },
    ]
  );

  // Desktop gets full default weight (1.0)
  const sizedDesktop = new Set<string>();
  assert.deepEqual(
    computeStudyPaneWeightUpdates({
      panes: afterBars,
      isMobile: false,
      sizedStudyPaneIds: sizedDesktop,
      rsiHandleId: 'ind-rsi-1',
    }),
    [{ paneId: 'price', weight: DEFAULT_PRICE_PANE_WEIGHT }]
  );
});

test('preserves manual user pane drags and only resizes across breakpoint change', () => {
  const sized = new Set<string>();
  const initialPanes: PaneSummaryLike[] = [
    { id: 'price', kind: 'price', heightWeight: 3, indicators: [] },
    {
      id: 'study-rsi',
      kind: 'study',
      heightWeight: 1,
      indicators: [{ id: 'rsi-handle', title: 'Dual RSI', shorttitle: 'RSI' }],
    },
  ];

  // Initial sizing on mobile
  computeStudyPaneWeightUpdates({
    panes: initialPanes,
    isMobile: true,
    sizedStudyPaneIds: sized,
  });

  // User manually drags RSI pane taller (weight 1.4)
  const draggedPanes: PaneSummaryLike[] = [
    { id: 'price', kind: 'price', heightWeight: 2.6, indicators: [] },
    {
      id: 'study-rsi',
      kind: 'study',
      heightWeight: 1.4,
      indicators: [{ id: 'rsi-handle', title: 'Dual RSI', shorttitle: 'RSI' }],
    },
  ];
  assert.deepEqual(
    computeStudyPaneWeightUpdates({
      panes: draggedPanes,
      isMobile: true,
      sizedStudyPaneIds: sized,
    }),
    []
  );

  // Crossing breakpoint to desktop with forceAll=true resets to desktop default
  assert.deepEqual(
    computeStudyPaneWeightUpdates({
      panes: draggedPanes,
      isMobile: false,
      sizedStudyPaneIds: sized,
      forceAll: true,
    }),
    [
      { paneId: 'price', weight: DEFAULT_PRICE_PANE_WEIGHT },
      { paneId: 'study-rsi', weight: DEFAULT_RSI_PANE_WEIGHT_DESKTOP },
    ]
  );
});

test('toggling RSI off and back on re-applies default mobile height', () => {
  const sized = new Set<string>();
  const withRsi: PaneSummaryLike[] = [
    { id: 'price', kind: 'price', heightWeight: 3.6, indicators: [] },
    {
      id: 'study-rsi',
      kind: 'study',
      heightWeight: 1,
      indicators: [{ id: 'r1', title: 'Dual RSI', shorttitle: 'RSI' }],
    },
  ];

  computeStudyPaneWeightUpdates({
    panes: withRsi,
    isMobile: true,
    sizedStudyPaneIds: sized,
  });
  assert.equal(sized.has('study-rsi'), true);

  // Toggle RSI off -> pane removed
  computeStudyPaneWeightUpdates({
    panes: [{ id: 'price', kind: 'price', heightWeight: 3.6, indicators: [] }],
    isMobile: true,
    sizedStudyPaneIds: sized,
  });
  assert.equal(sized.has('study-rsi'), false);

  // Toggle RSI back on -> re-applies mobile height
  assert.deepEqual(
    computeStudyPaneWeightUpdates({
      panes: withRsi,
      isMobile: true,
      sizedStudyPaneIds: sized,
    }),
    [{ paneId: 'study-rsi', weight: DEFAULT_RSI_PANE_WEIGHT_MOBILE }]
  );
});
