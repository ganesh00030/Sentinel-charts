import type { ChartDrawing } from '../../shared/types';

export interface Bounds2D {
  minTime: number;
  maxTime: number;
  minPrice: number;
  maxPrice: number;
}

interface IndexedDrawing {
  drawing: ChartDrawing;
  bounds: Bounds2D;
}

const DEFAULT_CAPACITY = 8;
const DEFAULT_MAX_DEPTH = 8;

function boundsIntersect(a: Bounds2D, b: Bounds2D): boolean {
  return (
    a.minTime <= b.maxTime &&
    a.maxTime >= b.minTime &&
    a.minPrice <= b.maxPrice &&
    a.maxPrice >= b.minPrice
  );
}

/**
 * Computes the 2D (time × price) bounding box for finite-span chart drawings.
 * Returns null for infinite-axis tools (`hline`, `vline`, `ray`) which are
 * stored in dedicated axis-indexed buckets so they are never erroneously culled.
 */
export function computeDrawingBounds(drawing: ChartDrawing): Bounds2D | null {
  const pts = drawing.points;
  if (!pts || pts.length === 0) return null;

  if (
    drawing.toolType === 'hline' ||
    drawing.toolType === 'vline' ||
    drawing.toolType === 'ray'
  ) {
    return null;
  }

  let minTime = Infinity;
  let maxTime = -Infinity;
  let minPrice = Infinity;
  let maxPrice = -Infinity;

  for (const pt of pts) {
    if (!Number.isFinite(pt.time) || !Number.isFinite(pt.price)) continue;
    if (pt.time < minTime) minTime = pt.time;
    if (pt.time > maxTime) maxTime = pt.time;
    if (pt.price < minPrice) minPrice = pt.price;
    if (pt.price > maxPrice) maxPrice = pt.price;
  }

  if (!Number.isFinite(minTime) || !Number.isFinite(minPrice)) return null;

  // Include inferred Stop-Loss level for Long/Short Risk-Reward drawings
  if ((drawing.toolType === 'long_rr' || drawing.toolType === 'short_rr') && pts.length >= 2) {
    const entry = pts[0].price;
    const target = pts[1].price;
    const isLong = drawing.toolType === 'long_rr';
    const stop =
      pts[2]?.price ??
      (isLong
        ? entry - Math.abs(target - entry) * 0.5
        : entry + Math.abs(entry - target) * 0.5);
    if (stop < minPrice) minPrice = stop;
    if (stop > maxPrice) maxPrice = stop;
  }

  // Pad degenerate 0-area point drawings (e.g. text labels) slightly so point queries match cleanly
  const timePad = maxTime === minTime ? 1 : 0;
  const pricePad = maxPrice === minPrice ? Math.max(1e-6, Math.abs(minPrice) * 1e-4) : 0;

  return {
    minTime: minTime - timePad,
    maxTime: maxTime + timePad,
    minPrice: minPrice - pricePad,
    maxPrice: maxPrice + pricePad,
  };
}

class QuadtreeNode {
  readonly bounds: Bounds2D;
  readonly depth: number;
  readonly capacity: number;
  readonly maxDepth: number;
  items: IndexedDrawing[] = [];
  children: [QuadtreeNode, QuadtreeNode, QuadtreeNode, QuadtreeNode] | null = null;

  constructor(bounds: Bounds2D, depth: number, capacity: number, maxDepth: number) {
    this.bounds = bounds;
    this.depth = depth;
    this.capacity = capacity;
    this.maxDepth = maxDepth;
  }

  private subdivide(): [QuadtreeNode, QuadtreeNode, QuadtreeNode, QuadtreeNode] {
    const midTime = (this.bounds.minTime + this.bounds.maxTime) / 2;
    const midPrice = (this.bounds.minPrice + this.bounds.maxPrice) / 2;
    const nextDepth = this.depth + 1;

    const kids: [QuadtreeNode, QuadtreeNode, QuadtreeNode, QuadtreeNode] = [
      // NW (early time, high price)
      new QuadtreeNode(
        {
          minTime: this.bounds.minTime,
          maxTime: midTime,
          minPrice: midPrice,
          maxPrice: this.bounds.maxPrice,
        },
        nextDepth,
        this.capacity,
        this.maxDepth
      ),
      // NE (late time, high price)
      new QuadtreeNode(
        {
          minTime: midTime,
          maxTime: this.bounds.maxTime,
          minPrice: midPrice,
          maxPrice: this.bounds.maxPrice,
        },
        nextDepth,
        this.capacity,
        this.maxDepth
      ),
      // SW (early time, low price)
      new QuadtreeNode(
        {
          minTime: this.bounds.minTime,
          maxTime: midTime,
          minPrice: this.bounds.minPrice,
          maxPrice: midPrice,
        },
        nextDepth,
        this.capacity,
        this.maxDepth
      ),
      // SE (late time, low price)
      new QuadtreeNode(
        {
          minTime: midTime,
          maxTime: this.bounds.maxTime,
          minPrice: this.bounds.minPrice,
          maxPrice: midPrice,
        },
        nextDepth,
        this.capacity,
        this.maxDepth
      ),
    ];
    this.children = kids;
    return kids;
  }

  private getChildQuadrant(b: Bounds2D): number {
    if (!this.children) return -1;
    const midTime = (this.bounds.minTime + this.bounds.maxTime) / 2;
    const midPrice = (this.bounds.minPrice + this.bounds.maxPrice) / 2;

    const fitsLeft = b.maxTime <= midTime;
    const fitsRight = b.minTime >= midTime;
    const fitsTop = b.minPrice >= midPrice;
    const fitsBottom = b.maxPrice <= midPrice;

    if (fitsLeft && fitsTop) return 0;
    if (fitsRight && fitsTop) return 1;
    if (fitsLeft && fitsBottom) return 2;
    if (fitsRight && fitsBottom) return 3;
    return -1; // Spans multiple quadrants — retain on this node
  }

  insert(entry: IndexedDrawing): void {
    if (this.children) {
      const quad = this.getChildQuadrant(entry.bounds);
      if (quad !== -1) {
        this.children[quad].insert(entry);
        return;
      }
    }

    this.items.push(entry);

    if (
      this.items.length > this.capacity &&
      this.depth < this.maxDepth &&
      !this.children &&
      this.bounds.maxTime > this.bounds.minTime &&
      this.bounds.maxPrice > this.bounds.minPrice
    ) {
      const kids = this.subdivide();
      const retained: IndexedDrawing[] = [];
      for (const item of this.items) {
        const quad = this.getChildQuadrant(item.bounds);
        if (quad !== -1) {
          kids[quad].insert(item);
        } else {
          retained.push(item);
        }
      }
      this.items = retained;
    }
  }

  query(range: Bounds2D, out: ChartDrawing[], seen: Set<string>, timeframe?: string): void {
    if (!boundsIntersect(this.bounds, range)) return;

    for (const entry of this.items) {
      if (timeframe && entry.drawing.timeframe !== timeframe) continue;
      if (boundsIntersect(entry.bounds, range) && !seen.has(entry.drawing.id)) {
        seen.add(entry.drawing.id);
        out.push(entry.drawing);
      }
    }

    if (this.children) {
      for (const child of this.children) {
        child.query(range, out, seen, timeframe);
      }
    }
  }
}

/**
 * Spatial Quadtree index over chart drawings (time × price coordinates) for
 * O(log N) viewport culling and click hit-testing across hundreds of annotations
 * and multiple timeframes.
 */
export class DrawingQuadtree {
  private root: QuadtreeNode | null = null;
  private unboundedHlines: ChartDrawing[] = [];
  private unboundedVlines: ChartDrawing[] = [];
  private unboundedRays: ChartDrawing[] = [];
  private totalCount = 0;

  constructor(
    drawings: ChartDrawing[] = [],
    private readonly capacity = DEFAULT_CAPACITY,
    private readonly maxDepth = DEFAULT_MAX_DEPTH
  ) {
    if (drawings.length > 0) {
      this.rebuild(drawings);
    }
  }

  get size(): number {
    return this.totalCount;
  }

  rebuild(drawings: ChartDrawing[]): void {
    this.unboundedHlines = [];
    this.unboundedVlines = [];
    this.unboundedRays = [];
    this.totalCount = 0;

    const finiteEntries: IndexedDrawing[] = [];
    let minTime = Infinity;
    let maxTime = -Infinity;
    let minPrice = Infinity;
    let maxPrice = -Infinity;

    for (const drawing of drawings) {
      if (!drawing.points || drawing.points.length === 0) continue;
      this.totalCount += 1;

      if (drawing.toolType === 'hline') {
        this.unboundedHlines.push(drawing);
        continue;
      }
      if (drawing.toolType === 'vline') {
        this.unboundedVlines.push(drawing);
        continue;
      }
      if (drawing.toolType === 'ray') {
        this.unboundedRays.push(drawing);
        continue;
      }

      const b = computeDrawingBounds(drawing);
      if (!b) continue;
      finiteEntries.push({ drawing, bounds: b });

      if (b.minTime < minTime) minTime = b.minTime;
      if (b.maxTime > maxTime) maxTime = b.maxTime;
      if (b.minPrice < minPrice) minPrice = b.minPrice;
      if (b.maxPrice > maxPrice) maxPrice = b.maxPrice;
    }

    if (finiteEntries.length === 0) {
      this.root = null;
      return;
    }

    const timeSpan = Math.max(60, maxTime - minTime);
    const priceSpan = Math.max(1e-4, maxPrice - minPrice);

    const rootBounds: Bounds2D = {
      minTime: minTime - timeSpan * 0.05,
      maxTime: maxTime + timeSpan * 0.05,
      minPrice: minPrice - priceSpan * 0.05,
      maxPrice: maxPrice + priceSpan * 0.05,
    };

    const root = new QuadtreeNode(rootBounds, 0, this.capacity, this.maxDepth);
    for (const entry of finiteEntries) {
      root.insert(entry);
    }
    this.root = root;
  }

  /**
   * Returns all drawings intersecting the visible chart viewport (plus axis-filtered
   * infinite drawings such as `hline`, `vline`, and `ray`).
   */
  query(viewport: Bounds2D, timeframeFilter?: string): ChartDrawing[] {
    const result: ChartDrawing[] = [];
    const seen = new Set<string>();

    if (this.root) {
      this.root.query(viewport, result, seen, timeframeFilter);
    }

    // Axis-filtered infinite horizontal lines
    for (const d of this.unboundedHlines) {
      if (timeframeFilter && d.timeframe !== timeframeFilter) continue;
      const p = d.points[0]?.price;
      if (p !== undefined && p >= viewport.minPrice && p <= viewport.maxPrice && !seen.has(d.id)) {
        seen.add(d.id);
        result.push(d);
      }
    }

    // Axis-filtered infinite vertical lines
    for (const d of this.unboundedVlines) {
      if (timeframeFilter && d.timeframe !== timeframeFilter) continue;
      const t = d.points[0]?.time;
      if (t !== undefined && t >= viewport.minTime && t <= viewport.maxTime && !seen.has(d.id)) {
        seen.add(d.id);
        result.push(d);
      }
    }

    // Rays extend infinitely past p2 — include if origin/direction can cross viewport
    for (const d of this.unboundedRays) {
      if (timeframeFilter && d.timeframe !== timeframeFilter) continue;
      if (!seen.has(d.id)) {
        seen.add(d.id);
        result.push(d);
      }
    }

    return result;
  }

  /**
   * Fast spatial hit-test for selecting a visible drawing near a chart click (time, price).
   */
  findNearestDrawing(
    time: number,
    price: number,
    timeTolerance: number,
    priceTolerance: number,
    timeframeFilter?: string
  ): ChartDrawing | null {
    const probe: Bounds2D = {
      minTime: time - timeTolerance,
      maxTime: time + timeTolerance,
      minPrice: price - priceTolerance,
      maxPrice: price + priceTolerance,
    };

    const candidates = this.query(probe, timeframeFilter).filter((d) => d.visible);
    if (candidates.length === 0) return null;

    const safeT = Math.max(1, timeTolerance);
    const safeP = Math.max(1e-8, priceTolerance);

    let best: ChartDrawing | null = null;
    let bestScore = Infinity;

    for (const d of candidates) {
      const score = normalizedDistanceToDrawing(d, time, price, safeT, safeP);
      if (score <= 1.35 && score < bestScore) {
        bestScore = score;
        best = d;
      }
    }

    return best;
  }
}

function normalizedDistanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-12) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function normalizedDistanceToDrawing(
  drawing: ChartDrawing,
  time: number,
  price: number,
  timeTol: number,
  priceTol: number
): number {
  const pts = drawing.points;
  if (pts.length === 0) return Infinity;

  if (drawing.toolType === 'hline') {
    return Math.abs(price - pts[0].price) / priceTol;
  }
  if (drawing.toolType === 'vline') {
    return Math.abs(time - pts[0].time) / timeTol;
  }
  if (drawing.toolType === 'text' || pts.length === 1) {
    return Math.hypot((time - pts[0].time) / timeTol, (price - pts[0].price) / priceTol);
  }

  const p1 = pts[0];
  const p2 = pts[1];

  if (drawing.toolType === 'trendline') {
    return normalizedDistanceToSegment(
      time / timeTol,
      price / priceTol,
      p1.time / timeTol,
      p1.price / priceTol,
      p2.time / timeTol,
      p2.price / priceTol
    );
  }

  if (drawing.toolType === 'ray') {
    const dx = (p2.time - p1.time) / timeTol;
    const dy = (p2.price - p1.price) / priceTol;
    const lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-12) {
      return Math.hypot((time - p1.time) / timeTol, (price - p1.price) / priceTol);
    }
    const proj = (((time - p1.time) / timeTol) * dx + ((price - p1.price) / priceTol) * dy) / lenSq;
    const clamped = Math.max(0, proj);
    const rx = p1.time / timeTol + clamped * dx;
    const ry = p1.price / priceTol + clamped * dy;
    return Math.hypot(time / timeTol - rx, price / priceTol - ry);
  }

  // Box-like drawings: rect, fib, long_rr, short_rr
  const b = computeDrawingBounds(drawing);
  if (!b) return Infinity;
  const inside =
    time >= b.minTime && time <= b.maxTime && price >= b.minPrice && price <= b.maxPrice;
  if (inside) return 0.35;

  const clampedT = Math.max(b.minTime, Math.min(b.maxTime, time));
  const clampedP = Math.max(b.minPrice, Math.min(b.maxPrice, price));
  return Math.hypot((time - clampedT) / timeTol, (price - clampedP) / priceTol);
}
