import { inflate, intersection, union } from './clipper';
import { distToRing, pointInRing } from './geometry';
import { SOURCES } from './rules';
import type { KeptBuilding, MultiPoly, Ring } from './types';

/** Ministerial Regulation No. 55, Clause 48: buildings on land with one owner. */
export const SEPARATION_SOURCE = { ...SOURCES.mr55, clause: 'Clause 48' };

// "not exceeding 9 m" is class 0, "over 9 m but under 23 m" is class 1, 23 m or more is class 2 (out of scope).
const heightClass = (h: number): 0 | 1 | 2 => (h <= 9 ? 0 : h < 23 ? 1 : 2);

/** Minimum distance between the new building's wall and another building's wall, in metres. */
export function requiredSeparation(newHeight: number, otherHeight: number, solid: boolean): number {
  const a = heightClass(newHeight);
  const b = heightClass(otherHeight);
  if (!solid) {
    if (a === 0 && b === 0) return 4;
    if (a === 1 && b === 1) return 6;
    if (a === 2 || b === 2) return 6;
    return 5;
  }
  if (newHeight <= 15) return b === 0 ? 2 : 3;
  if (newHeight < 23) return b === 0 ? 2.5 : 3.5;
  return 6;
}

/** Ground the new building must leave free around every kept building. */
export function keptExclusion(kept: KeptBuilding[], newHeight: number, solid: boolean): MultiPoly {
  let out: MultiPoly = [];
  for (const k of kept) {
    const d = requiredSeparation(newHeight, k.height, solid);
    const buffer = inflate([{ outer: k.ring, holes: [] }], d, 'round');
    if (!buffer.length) continue;
    out = out.length ? union(out, buffer) : buffer;
  }
  return out;
}

/** Parts of the kept buildings that lie inside the plot; they count against open space. */
export function keptFootprintsInside(kept: KeptBuilding[], plot: Ring): MultiPoly {
  let out: MultiPoly = [];
  for (const k of kept) {
    const part = intersection([{ outer: plot, holes: [] }], [{ outer: k.ring, holes: [] }]);
    if (!part.length) continue;
    out = out.length ? union(out, part) : part;
  }
  return out;
}

/** Shortest wall-to-wall distance between a building's polygons and some rings; 0 when they touch or overlap. */
export function minDistance(mp: MultiPoly, rings: Ring[]): number {
  let best = Infinity;
  for (const poly of mp) {
    for (const a of [poly.outer, ...poly.holes]) for (const v of a) for (const r of rings) best = Math.min(best, distToRing(v, r));
    for (const r of rings) {
      for (const v of r) best = Math.min(best, distToRing(v, poly.outer));
      if (r.some((v) => pointInRing(v, poly.outer))) return 0;
    }
  }
  return best;
}
