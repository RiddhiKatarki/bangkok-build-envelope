import { bufferLine, intersection, pointInRing } from './clipper';
import { bbox, centroid, distToRing, multiArea, nearestOnPolyline } from './geometry';
import type { Conflict, MultiPoly, Pt, Ring, Street } from './types';

/** Assumed carriageway widths by OpenStreetMap highway class, in metres. */
export const ROAD_WIDTH: Record<string, number> = {
  motorway: 24,
  trunk: 22,
  motorway_link: 12,
  trunk_link: 12,
  primary: 18,
  primary_link: 11,
  secondary: 15,
  secondary_link: 10,
  tertiary: 12,
  tertiary_link: 9,
  residential: 7,
  unclassified: 7,
  living_street: 6,
  service: 4,
  road: 6,
  pedestrian: 5,
};
export const roadHalfWidth = (cls: string): number => (ROAD_WIDTH[cls] ?? 6) / 2;

/** Mapped centrelines are only accurate to a couple of metres, so this much overlap is ignored. */
export const ROAD_TOLERANCE = 1.5;
/** How far from a street an edge may be and still count as frontage. */
export const FRONTAGE_SEARCH = 30;

export function frontageStreetFor(ring: Ring, frontEdge: number, streets: Street[]): { street: Street | null; gap: number } {
  const n = ring.length;
  const a = ring[frontEdge];
  const b = ring[(frontEdge + 1) % n];
  const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let best: { street: Street | null; gap: number } = { street: null, gap: Infinity };
  for (const s of streets) {
    const gap = nearestOnPolyline(m, s.g).dist - s.halfWidth;
    if (gap < best.gap) best = { street: s, gap };
  }
  return best;
}

/** Picks the edge that most looks like a street frontage: close to a street and parallel to it. */
export function detectFrontage(ring: Ring, streets: Street[]): { index: number; street: Street | null; gap: number } {
  let best = { index: 0, street: null as Street | null, gap: Infinity };
  if (!streets.length) return best;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len === 0) continue;
    const m: Pt = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    for (const s of streets) {
      const near = nearestOnPolyline(m, s.g);
      const parallel = Math.abs(ux * near.ux + uy * near.uy);
      const score = near.dist - s.halfWidth + 5 * (1 - parallel);
      if (score < best.gap) best = { index: i, street: s, gap: near.dist - s.halfWidth };
    }
  }
  return best;
}

export function detectConflicts(ring: Ring, streets: Street[], canals: Street[] = []): Conflict[] {
  const plot: MultiPoly = [{ outer: ring, holes: [] }];
  const pb = bbox(ring);
  const out: Conflict[] = [];
  const all: (Street & { kind: 'road' | 'canal' })[] = [
    ...streets.map((x) => ({ ...x, kind: 'road' as const })),
    ...canals.map((x) => ({ ...x, kind: 'canal' as const })),
  ];
  for (const s of all) {
    const h = s.halfWidth;
    const sb = bbox(s.g);
    if (sb[2] < pb[0] - h || sb[0] > pb[2] + h || sb[3] < pb[1] - h || sb[1] > pb[3] + h) continue;
    const corridor = bufferLine(s.g, h);
    if (!corridor.length) continue;
    const overlap = intersection(plot, corridor);
    const area = multiArea(overlap);
    if (area < 0.5) continue;
    let depth = 0;
    for (const poly of overlap) for (const v of poly.outer) depth = Math.max(depth, h - nearestOnPolyline(v, s.g).dist);
    let centerlineInside = false;
    const inside = centerlinePenetration(s.g, h, ring, pb);
    if (inside.depth > 0) {
      centerlineInside = true;
      depth = Math.max(depth, inside.depth);
    }
    if (depth <= ROAD_TOLERANCE && !centerlineInside) continue;
    out.push({ kind: s.kind, id: s.id, name: s.name, cls: s.cls, depth, area, poly: overlap, centerlineInside });
  }
  return out.sort((a, b) => b.depth - a.depth);
}

/** Walks the centreline and measures how far the plot reaches past it. */
function centerlinePenetration(line: Ring, halfWidth: number, ring: Ring, pb: [number, number, number, number]): { depth: number } {
  let depth = 0;
  const step = 2;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const minX = Math.min(a[0], b[0]);
    const maxX = Math.max(a[0], b[0]);
    const minY = Math.min(a[1], b[1]);
    const maxY = Math.max(a[1], b[1]);
    if (maxX < pb[0] - halfWidth || minX > pb[2] + halfWidth || maxY < pb[1] - halfWidth || minY > pb[3] + halfWidth) continue;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(len / step));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      const p: Pt = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      if (pointInRing(p, ring)) depth = Math.max(depth, halfWidth + distToRing(p, ring));
    }
  }
  return { depth };
}

/** Projects the two front corners onto the street boundary on the plot's side. */
export function repairFrontEdge(ring: Ring, frontEdge: number, street: Street): Ring {
  const n = ring.length;
  const c = centroid(ring);
  const project = (p: Pt): Pt => {
    const near = nearestOnPolyline(p, street.g);
    const nx = -near.uy;
    const ny = near.ux;
    const toward = (c[0] - near.point[0]) * nx + (c[1] - near.point[1]) * ny >= 0 ? 1 : -1;
    return [near.point[0] + nx * toward * street.halfWidth, near.point[1] + ny * toward * street.halfWidth];
  };
  const out = ring.map((q) => [q[0], q[1]] as Pt);
  out[frontEdge] = project(ring[frontEdge]);
  out[(frontEdge + 1) % n] = project(ring[(frontEdge + 1) % n]);
  return out;
}

/** Nearest street boundary point within maxDist of p. */
export function nearestSnap(p: Pt, streets: Street[], maxDist: number): { point: Pt; street: Street; dist: number } | null {
  let best: { point: Pt; street: Street; dist: number } | null = null;
  for (const s of streets) {
    const h = s.halfWidth;
    const near = nearestOnPolyline(p, s.g);
    if (near.dist > h + maxDist) continue;
    const nx = -near.uy;
    const ny = near.ux;
    for (const sign of [1, -1]) {
      const q: Pt = [near.point[0] + nx * sign * h, near.point[1] + ny * sign * h];
      const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (d < maxDist && (!best || d < best.dist)) best = { point: q, street: s, dist: d };
    }
  }
  return best;
}
