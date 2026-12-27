import { beforeAll, describe, expect, it } from 'vitest';
import { initEngine, evaluateScenario, computeSetbacks, area, multiArea, ensureCCW } from '../index';
import { buildableRegion } from '../envelope';
import { intersection } from '../clipper';
import type { Pt, ScenarioInput } from '../types';

const PLOT: Pt[] = [
  [0, 0],
  [28, 0],
  [28, 39],
  [22, 48],
  [0, 48],
];
const frame = { lon0: 100.66590869, lat0: 13.823024, kx: 108090, ky: 110574 };
const road = (width: number) => ({ width, gap: 0, widthSource: 'assumed' as const, junctions: [] as Pt[] });
const base = (over: Partial<ScenarioInput> = {}): ScenarioInput => ({
  plot: { ring: PLOT, frontEdge: 0, frame },
  road: road(8),
  use: 'condo',
  floorHeight: 3,
  parking: 'surface',
  unitSize: 70,
  efficiency: 0.75,
  officeRatio: 0.8,
  keptBuildings: [],
  solidWalls: false,
  ...over,
});
const rotate = (r: Pt[], deg: number): Pt[] => {
  const a = (deg * Math.PI) / 180;
  return r.map(([x, y]) => [x * Math.cos(a) - y * Math.sin(a) + 123.4, x * Math.sin(a) + y * Math.cos(a) - 77.7]);
};

beforeAll(async () => {
  await initEngine();
});

describe('plot geometry', () => {
  it('measures the demo plot at 1,317 m²', () => {
    expect(area(PLOT)).toBeCloseTo(1317, 6);
    expect(area(ensureCCW([...PLOT].reverse()))).toBeCloseTo(1317, 6);
  });
  it('gives the same setback polygon after rotation and reordering', () => {
    const r = rotate(PLOT, 37);
    const a = multiArea(buildableRegion(PLOT, computeSetbacks(base(), 12)));
    const b = multiArea(buildableRegion(ensureCCW(r), computeSetbacks(base({ plot: { ring: r, frontEdge: 0, frame } }), 12)));
    expect(a).toBeCloseTo(930.0917, 1);
    expect(b).toBeCloseTo(a, 1);
  });
  it('insets uniformly by 3 m to 908.09 m²', () => {
    const s = computeSetbacks(base(), 12).map((e) => ({ ...e, applied: 3 }));
    expect(multiArea(buildableRegion(PLOT, s))).toBeCloseTo(908.0917, 1);
  });
  it('handles a concave plot', () => {
    const L: Pt[] = [
      [0, 0],
      [30, 0],
      [30, 10],
      [10, 10],
      [10, 20],
      [0, 20],
    ];
    const s = computeSetbacks(base({ plot: { ring: L, frontEdge: 0, frame } }), 12).map((e) => ({ ...e, applied: 2 }));
    expect(multiArea(buildableRegion(L, s))).toBeCloseTo(216, 0);
  });
  it('returns nothing when setbacks swallow a thin plot', () => {
    const thin: Pt[] = [
      [0, 0],
      [5, 0],
      [5, 30],
      [0, 30],
    ];
    const r = evaluateScenario(base({ plot: { ring: thin, frontEdge: 0, frame } }));
    expect(r.envelope.buildableArea).toBe(0);
    expect(r.designs).toHaveLength(0);
    expect(r.messages.length).toBeGreaterThan(0);
  });
});

describe('setback rules', () => {
  it('applies 6 m from the centreline on a road under 10 m', () => {
    const s = computeSetbacks(base(), 12);
    expect(s[0].type).toBe('road');
    expect(s[0].applied).toBeCloseTo(2, 6);
    expect(s[1].applied).toBe(3);
    expect(s[0].distances[0].rule).toMatch(/centreline/);
  });
  it('uses 10% of the width for 10-20 m roads and 2 m above that', () => {
    expect(computeSetbacks(base({ road: road(10) }), 12)[0].applied).toBeCloseTo(1, 6);
    expect(computeSetbacks(base({ road: road(10) }), 18)[0].applied).toBeCloseTo(2, 6);
    expect(computeSetbacks(base({ road: road(12) }), 18)[0].applied).toBeCloseTo(2, 6);
    expect(computeSetbacks(base({ road: road(16) }), 18)[0].applied).toBeCloseTo(2, 6);
    expect(computeSetbacks(base({ road: road(30) }), 18)[0].applied).toBeCloseTo(2, 6);
    expect(computeSetbacks(base({ road: road(6) }), 12)[0].applied).toBeCloseTo(3, 6);
    expect(computeSetbacks(base({ road: road(4) }), 12)[0].applied).toBeCloseTo(4, 6);
  });
  it('measures the road rule from the road boundary when the plot is set back', () => {
    const s = computeSetbacks(base({ road: { width: 8, gap: 3, widthSource: 'user', junctions: [] } }), 12);
    expect(s[0].applied).toBeCloseTo(1, 6);
  });
  it('uses 2 m for private walls up to 9 m and 3 m above', () => {
    expect(computeSetbacks(base(), 9)[1].applied).toBe(2);
    expect(computeSetbacks(base(), 9.1)[1].applied).toBe(3);
    expect(computeSetbacks(base(), 16)[1].applied).toBe(3);
  });
});

describe('envelope', () => {
  it('reproduces the hand calculation for the demo plot', () => {
    const e = evaluateScenario(base()).envelope;
    expect(e.plotArea).toBeCloseTo(1317, 6);
    expect(e.buildableArea).toBeCloseTo(930.0917, 1);
    expect(e.maxFootprint).toBeCloseTo(921.9, 6);
    expect(e.floors).toHaveLength(7);
    expect(e.floors[0].area).toBeCloseTo(930.0917, 1);
    expect(e.floors[5].area).toBeCloseTo(930.0917, 1);
    expect(e.floors[6].area).toBeCloseTo(919.0917, 1);
    expect(e.floors[6].minFront).toBeCloseTo(2.5, 6);
    expect(e.geometricCapacity).toBeCloseTo(6 * 921.9 + 919.0917, 1);
    expect(e.farMax).toBeCloseTo(5926.5, 6);
  });
  it('responds to road width the way the table predicts', () => {
    const first = (w: number) => evaluateScenario(base({ road: road(w) })).envelope;
    expect(first(6).buildableArea).toBeCloseTo(908.0917, 1);
    expect(first(6).floors[6].area).toBeCloseTo(875.0917, 1);
    expect(first(10).buildableArea).toBeCloseTo(930.0917, 1);
    expect(first(10).floors[6].area).toBeCloseTo(930.0917, 1);
  });
  it('caps the non-high-rise regime below 23 m', () => {
    expect(evaluateScenario(base()).envelope.regime.floors).toBe(7);
    expect(evaluateScenario(base({ floorHeight: 3.6 })).envelope.regime.floors).toBe(6);
    expect(evaluateScenario(base({ floorHeight: 3.6 })).envelope.regime.height).toBeCloseTo(21.6, 6);
  });
});

describe('designs', () => {
  it('returns two distinct schemes that pass every checked rule', () => {
    const r = evaluateScenario(base());
    expect(r.designs.length).toBeGreaterThanOrEqual(2);
    for (const d of r.designs) {
      expect(d.feasible).toBe(true);
      expect(d.checks.filter((c) => c.status === 'fail')).toHaveLength(0);
      expect(d.gfa).toBeLessThanOrEqual(r.envelope.farMax + 1e-6);
      expect(d.open + d.footprint).toBeCloseTo(r.envelope.plotArea, 3);
      expect(d.plates.reduce((s, p) => s + p.area, 0)).toBeCloseTo(d.gfa, 3);
      expect(d.parking!.provided).toBeGreaterThanOrEqual(d.parkingRequired);
      expect(d.parking!.bays).toHaveLength(d.parking!.provided);
      expect(d.plantingArea).toBeGreaterThanOrEqual(0.5 * d.open - 1e-6);
    }
    expect(r.designs[0].id).toBe('A');
    expect(r.designs[1].id).toBe('B');
    expect(r.designs[0].floors).not.toBe(r.designs[1].floors);
  });
  it('keeps every floor plate inside the plot, the base and the road height plane', () => {
    for (const d of evaluateScenario(base()).designs) {
      const plot = [{ outer: ensureCCW(PLOT), holes: [] }];
      for (const p of d.plates) {
        expect(multiArea(intersection(p.poly, d.base))).toBeCloseTo(p.area, 1);
        expect(multiArea(intersection(p.poly, plot))).toBeCloseTo(p.area, 1);
        expect(p.top).toBeLessThanOrEqual(2 * (8 + p.minFront) + 1e-6);
      }
      for (const bay of d.parking!.bays) {
        expect(multiArea(intersection([{ outer: bay, holes: [] }], d.base))).toBe(0);
      }
    }
  });
  it('trims the top floor to the FAR budget in a capacity study', () => {
    const r = evaluateScenario(base({ parking: 'capacity' }));
    const a = r.designs[0];
    expect(a.parking).toBeNull();
    expect(a.gfa).toBeLessThanOrEqual(r.envelope.farMax + 1e-6);
    expect(a.floors).toBe(7);
    expect(a.gfa).toBeGreaterThan(r.envelope.farMax * 0.9);
    expect(a.checks.find((c) => c.id === 'PARK_COUNT')?.status).toBe('review');
  });
  it('changes the outcome when the building type changes', () => {
    const condo = evaluateScenario(base());
    const office = evaluateScenario(base({ use: 'office', floorHeight: 3.6 }));
    expect(office.designs[0].gfa).not.toBeCloseTo(condo.designs[0].gfa, 0);
    expect(office.designs[0].checks.find((c) => c.id === 'USE_OFFICE')).toBeDefined();
    expect(office.designs[0].checks.find((c) => c.id === 'OPEN_LAND')?.required).toBe(10);
  });
  it('reports a failing office when the road is too narrow for its size', () => {
    const r = evaluateScenario(base({ use: 'office', floorHeight: 3.6, parking: 'capacity', efficiency: 0.75 }));
    const oversized = r.designs.find((d) => d.operating > 1000);
    if (oversized) expect(oversized.checks.find((c) => c.id === 'USE_OFFICE')?.status).toBe('fail');
  });
  it('flags a nearby side street for driveway review', () => {
    const r = evaluateScenario(base({ road: { width: 8, gap: 0, widthSource: 'assumed', junctions: [[23, -4]] } }));
    const j = r.designs[0].checks.find((c) => c.id === 'DRIVE_JUNCTION');
    expect(j?.status).toBe('review');
    expect(j?.actual).toBeGreaterThan(0);
  });
  it('recomputes quickly enough for live use', () => {
    const t0 = performance.now();
    evaluateScenario(base());
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(1500);
  });
});
