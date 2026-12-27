import { describe, expect, it } from 'vitest';
import { context } from '../context';
import { zoneRings } from '../zone';

const distToLine = (p: number[], line: number[][]) => {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1];
    const [bx, by] = line[i];
    const dx = bx - ax;
    const dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2));
    best = Math.min(best, Math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy)));
  }
  return best;
};

describe('extracted map data', () => {
  it('covers the whole zone with a margin around it', () => {
    const [w, s, e, n] = context.extent;
    for (const [lon, lat] of zoneRings[0]) {
      expect(lon).toBeGreaterThan(w);
      expect(lon).toBeLessThan(e);
      expect(lat).toBeGreaterThan(s);
      expect(lat).toBeLessThan(n);
    }
    expect(context.marginM).toBeGreaterThanOrEqual(100);
    expect(context.buildings.length).toBeGreaterThan(5000);
    expect(context.roads.length).toBeGreaterThan(500);
  });
  it('lists junctions for every street, each on a road', () => {
    expect(context.junctions.length).toBeGreaterThan(300);
    expect(context.junctions.every((j) => context.roads.some((r) => distToLine(j, r.g) < 1.5))).toBe(true);
  });
  it('lists the open rapid-transit stations near the zone', () => {
    expect(context.transit.map((t) => t.n)).toEqual(expect.arrayContaining(['Outer Ring Road-Ram Inthra']));
    expect(context.transit.every((t) => /MRT|BTS|SRT|Rail Link/i.test(t.l))).toBe(true);
  });
  it('maps the canals that cross the zone', () => {
    expect(context.canals.map((c) => c.n)).toEqual(expect.arrayContaining(['Khlong Khru', 'Khlong Nong Khaem', 'Khlong Don Ika']));
  });
});
