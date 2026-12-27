import { difference, inflate } from './clipper';
import { centroid, multiArea, pointInMulti } from './geometry';
import type { MultiPoly, Ring, ZoneReport } from './types';

/** How much of a plot falls outside the covered zone, allowing for the map's boundary accuracy. */
export function checkZone(ring: Ring, zone: MultiPoly, toleranceM: number): ZoneReport {
  const plot: MultiPoly = [{ outer: ring, holes: [] }];
  const allowed = zone.length ? (toleranceM > 0 ? inflate(zone, toleranceM, 'round') : zone) : [];
  const outside = allowed.length ? difference(plot, allowed) : plot;
  const c = centroid(ring);
  return { outside, outsideArea: multiArea(outside), centroidInside: allowed.length ? pointInMulti(c, allowed) : false };
}
