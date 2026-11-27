import { createElement, useMemo, type ReactNode } from 'react';

const ALLOWED_TAGS = new Set([
  'path',
  'line',
  'rect',
  'circle',
  'polyline',
  'polygon',
  'ellipse',
  'g',
  'text',
]);

const ATTR_MAP: Record<string, string> = {
  d: 'd',
  x: 'x',
  y: 'y',
  x1: 'x1',
  y1: 'y1',
  x2: 'x2',
  y2: 'y2',
  cx: 'cx',
  cy: 'cy',
  r: 'r',
  rx: 'rx',
  ry: 'ry',
  width: 'width',
  height: 'height',
  points: 'points',
  transform: 'transform',
  opacity: 'opacity',
  fill: 'fill',
  'fill-opacity': 'fillOpacity',
  stroke: 'stroke',
  'stroke-width': 'strokeWidth',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-opacity': 'strokeOpacity',
  'text-anchor': 'textAnchor',
  'font-size': 'fontSize',
  'font-weight': 'fontWeight',
};

function convertElement(el: Element, key: string): ReactNode {
  const tag = el.tagName.toLowerCase();
  if (!ALLOWED_TAGS.has(tag)) return null;
  const props: Record<string, string> = { key };
  for (let i = 0; i < el.attributes.length; i += 1) {
    const attr = el.attributes[i];
    const mapped = ATTR_MAP[attr.name];
    if (mapped) {
      props[mapped] = attr.value;
    }
  }
  const children: ReactNode[] = [];
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const node = el.childNodes[i];
    if (node.nodeType === 1) {
      children.push(convertElement(node as Element, `${key}-${i}`));
    } else if (node.nodeType === 3 && tag === 'text' && node.textContent) {
      children.push(node.textContent);
    }
  }
  return createElement(tag, props, children.length > 0 ? children : undefined);
}

interface ParsedSvg {
  viewBox: string;
  children: ReactNode[];
}

const svgCache = new Map<string, ParsedSvg>();

function parseVelaSvg(svgMarkup: string): ParsedSvg | null {
  if (!svgMarkup || typeof DOMParser === 'undefined') return null;
  const hit = svgCache.get(svgMarkup);
  if (hit) return hit;
  try {
    const doc = new DOMParser().parseFromString(svgMarkup, 'image/svg+xml');
    const root = doc.documentElement;
    if (!root || root.tagName.toLowerCase() !== 'svg') return null;
    const viewBox = root.getAttribute('viewBox') || '0 0 24 24';
    const children: ReactNode[] = [];
    for (let i = 0; i < root.children.length; i += 1) {
      const node = convertElement(root.children[i], `n-${i}`);
      if (node) children.push(node);
    }
    const parsed = { viewBox, children };
    svgCache.set(svgMarkup, parsed);
    return parsed;
  } catch {
    return null;
  }
}

interface VelaToolIconProps {
  svg: string;
  className?: string;
}

export function VelaToolIcon({ svg, className = 'w-4 h-4' }: VelaToolIconProps) {
  const parsed = useMemo(() => parseVelaSvg(svg), [svg]);
  if (!parsed) {
    return (
      <svg
        viewBox="0 0 24 24"
        className={className}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <line x1="4" y1="20" x2="20" y2="4" />
      </svg>
    );
  }
  return (
    <svg
      viewBox={parsed.viewBox}
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {parsed.children}
    </svg>
  );
}
