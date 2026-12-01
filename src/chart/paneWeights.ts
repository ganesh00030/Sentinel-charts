export interface PaneIndicatorSummary {
  id: string;
  title: string;
  shorttitle?: string;
}

export interface PaneSummaryLike {
  id: string;
  kind: 'price' | 'study';
  heightWeight?: number;
  indicators: PaneIndicatorSummary[];
}

export interface PaneWeightUpdate {
  paneId: string;
  weight: number;
}

export const MOBILE_BREAKPOINT_PX = 1024;
export const DEFAULT_PRICE_PANE_WEIGHT = 3.6;
export const DEFAULT_RSI_PANE_WEIGHT_DESKTOP = 1.0;
// 0.44 / (3.6 + 0.44) = 10.89% vs desktop 1.0 / (3.6 + 1.0) = 21.74% (50% of desktop height)
export const DEFAULT_RSI_PANE_WEIGHT_MOBILE = 0.44;
export const DEFAULT_ATR_PANE_WEIGHT = 0.85;
export const DEFAULT_STUDY_PANE_WEIGHT = 1.0;

export function isMobileViewportWidth(width: number): boolean {
  return width < MOBILE_BREAKPOINT_PX;
}

export function isRsiStudyPane(
  pane: PaneSummaryLike,
  rsiHandleId?: string
): boolean {
  if (pane.kind === 'price') return false;
  return pane.indicators.some(
    (ind) =>
      (rsiHandleId !== undefined && ind.id === rsiHandleId) ||
      ind.shorttitle === 'RSI' ||
      ind.title === 'Dual RSI'
  );
}

export function isAtrStudyPane(
  pane: PaneSummaryLike,
  atrHandleId?: string
): boolean {
  if (pane.kind === 'price') return false;
  return pane.indicators.some(
    (ind) =>
      (atrHandleId !== undefined && ind.id === atrHandleId) ||
      ind.shorttitle === 'ATR' ||
      ind.title === 'ATR'
  );
}

export function getDefaultStudyPaneWeight(
  pane: PaneSummaryLike,
  isMobile: boolean,
  handles: { rsiId?: string; atrId?: string }
): number {
  if (isRsiStudyPane(pane, handles.rsiId)) {
    return isMobile ? DEFAULT_RSI_PANE_WEIGHT_MOBILE : DEFAULT_RSI_PANE_WEIGHT_DESKTOP;
  }
  if (isAtrStudyPane(pane, handles.atrId)) {
    return DEFAULT_ATR_PANE_WEIGHT;
  }
  return DEFAULT_STUDY_PANE_WEIGHT;
}

/**
 * Computes height-weight updates for newly mounted study panes (or all panes when
 * crossing the mobile/desktop breakpoint via `forceAll`), while preserving manual
 * user pane-separator drags on already-sized panes.
 *
 * Mutates `sizedStudyPaneIds` in place to track sized panes and prune removed ones.
 */
export function computeStudyPaneWeightUpdates(params: {
  panes: PaneSummaryLike[];
  isMobile: boolean;
  sizedStudyPaneIds: Set<string>;
  rsiHandleId?: string;
  atrHandleId?: string;
  forceAll?: boolean;
}): PaneWeightUpdate[] {
  const {
    panes,
    isMobile,
    sizedStudyPaneIds,
    rsiHandleId,
    atrHandleId,
    forceAll = false,
  } = params;

  const liveStudyIds = new Set<string>();
  for (const p of panes) {
    if (p.kind !== 'price') liveStudyIds.add(p.id);
  }
  for (const id of sizedStudyPaneIds) {
    if (!liveStudyIds.has(id)) {
      sizedStudyPaneIds.delete(id);
    }
  }

  const readyStudyPanes = panes.filter(
    (p) => p.kind !== 'price' && p.indicators.length > 0
  );
  if (readyStudyPanes.length === 0) {
    return [];
  }

  const panesToSize = forceAll
    ? readyStudyPanes
    : readyStudyPanes.filter((p) => !sizedStudyPaneIds.has(p.id));

  if (panesToSize.length === 0) {
    return [];
  }

  const updates: PaneWeightUpdate[] = [];
  const pricePane = panes.find((p) => p.kind === 'price');
  if (
    pricePane &&
    (pricePane.heightWeight === undefined ||
      Math.abs(pricePane.heightWeight - DEFAULT_PRICE_PANE_WEIGHT) > 0.001)
  ) {
    updates.push({ paneId: pricePane.id, weight: DEFAULT_PRICE_PANE_WEIGHT });
  }

  for (const p of panesToSize) {
    sizedStudyPaneIds.add(p.id);
    const targetWeight = getDefaultStudyPaneWeight(p, isMobile, {
      rsiId: rsiHandleId,
      atrId: atrHandleId,
    });
    if (
      p.heightWeight === undefined ||
      Math.abs(p.heightWeight - targetWeight) > 0.001
    ) {
      updates.push({ paneId: p.id, weight: targetWeight });
    }
  }

  return updates;
}
