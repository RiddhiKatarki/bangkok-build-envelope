import { CANAL, ROAD_TOLERANCE, bbox, distToRing, frontageStreetFor, roadHalfWidth, toLocal, toLonLat } from '../engine';
import { context, siteFrame } from './context';
import type { Frame, Pt, Ring, Street, TransitAccess } from '../engine/types';

// Boxes are computed once: the map data holds several thousand streets and junctions.
const boxes = { roads: context.roads.map((r) => bbox(r.g)), canals: context.canals.map((c) => bbox(c.g)) };

/** Streets and canals within 220 m of a plot, in the plot's own metre grid. */
export function streetsNear(frame: Frame, ring: Ring, kind: 'roads' | 'canals'): Street[] {
  const ringSite = ring.map((p) => {
    const [lon, lat] = toLonLat(frame, p[0], p[1]);
    return toLocal(siteFrame, lon, lat);
  });
  const [x0, y0, x1, y1] = bbox(ringSite);
  const R = 220;
  const out: Street[] = [];
  if (kind === 'roads') {
    context.roads.forEach((r, i) => {
      const b = boxes.roads[i];
      if (b[2] < x0 - R || b[0] > x1 + R || b[3] < y0 - R || b[1] > y1 + R) return;
      out.push({ id: i, name: r.n || r.c, cls: r.c, halfWidth: roadHalfWidth(r.c), g: toFrame(r.g) });
    });
  } else {
    context.canals.forEach((r, i) => {
      const b = boxes.canals[i];
      if (b[2] < x0 - R || b[0] > x1 + R || b[3] < y0 - R || b[1] > y1 + R) return;
      out.push({ id: i, name: r.n || 'canal', cls: 'canal', halfWidth: (r.w ?? CANAL.assumedWidth) / 2, g: toFrame(r.g) });
    });
  }
  return out;

  function toFrame(line: Ring): Ring {
    return line.map(([x, y]) => {
      const [lon, lat] = toLonLat(siteFrame, x, y);
      return toLocal(frame, lon, lat);
    });
  }
}

export interface CanalCandidate {
  edge: number;
  id: number;
  name: string;
  width: number;
  gap: number;
  mapped: boolean;
}

/** Edges of the plot that run along a canal, nearest first. An edge that fronts a street is left to the street rules. */
export function canalEdgesFor(ring: Ring, frontEdge: number, canals: Street[], streetEdges: number[]): CanalCandidate[] {
  const out: CanalCandidate[] = [];
  for (let e = 0; e < ring.length; e++) {
    if (e === frontEdge || streetEdges.includes(e)) continue;
    const { street, gap } = frontageStreetFor(ring, e, canals);
    if (!street || gap > ROAD_TOLERANCE + 0.5) continue;
    const mapped = context.canals[street.id].w !== undefined;
    out.push({ edge: e, id: street.id, name: context.canals[street.id].n || 'canal', width: mapped ? context.canals[street.id].w! : CANAL.assumedWidth, gap, mapped });
  }
  return out.sort((a, b) => a.gap - b.gap);
}

/** The nearest open rapid-transit station as the crow flies, when one is within a kilometre. */
export function nearestStation(frame: Frame, ring: Ring): TransitAccess | null {
  let best: TransitAccess | null = null;
  for (const s of context.transit) {
    const [lon, lat] = toLonLat(siteFrame, s.g[0], s.g[1]);
    const distance = distToRing(toLocal(frame, lon, lat), ring);
    if (!best || distance < best.distance) best = { station: s.n, line: s.l, distance };
  }
  return best && best.distance <= 1000 ? best : null;
}

/** Street junctions within 250 m of the plot: only these can bear on the driveway rule. */
export function junctionsNear(frame: Frame, ring: Ring): Pt[] {
  const [x0, y0, x1, y1] = bbox(ring);
  const out: Pt[] = [];
  for (const j of context.junctions) {
    const [lon, lat] = toLonLat(siteFrame, j[0], j[1]);
    const p = toLocal(frame, lon, lat);
    if (p[0] >= x0 - 250 && p[0] <= x1 + 250 && p[1] >= y0 - 250 && p[1] <= y1 + 250) out.push(p);
  }
  return out;
}
