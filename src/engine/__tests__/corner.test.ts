import { beforeAll, describe, expect, it } from 'vitest';
import { cornerBetween, cornerCut, difference, evaluateScenario, initEngine } from '../index';
import type { MultiPoly, Pt, ScenarioInput, SecondStreet } from '../types';
import { multiArea } from '../geometry';

const frame = { lon0: 100.66590869, lat0: 13.823024, kx: 108090, ky: 110574 };
const road = (width: number) => ({ width, gap: 0, widthSource: 'assumed' as const, junctions: [] as Pt[] });
const rect = (w: number, d: number): Pt[] => [
  [0, 0],
  [w, 0],
  [w, d],
  [0, d],
];
const input = (ring: Pt[], frontEdge: number, secondStreet: SecondStreet | null, width: number): ScenarioInput => ({
  plot: { ring, frontEdge, frame, secondStreet },
  road: road(width),
  use: 'condo',
  floorHeight: 3,
  parking: 'surface',
  unitSize: 70,
  efficiency: 0.75,
  officeRatio: 0.8,
  keptBuildings: [],
  solidWalls: false,
});
const side: SecondStreet = { edge: 1, name: 'Soi Side', width: 6, widthSource: 'assumed' };

beforeAll(async () => {
  await initEngine();
});

describe('corner geometry', () => {
  const sq = rect(30, 40);
  it('finds the shared corner of two adjacent street edges', () => {
    expect(cornerBetween(sq, 0, 1)).toEqual({ vertex: 1, angle: 90 });
    expect(cornerBetween(sq, 0, 3)).toEqual({ vertex: 0, angle: 90 });
    expect(cornerBetween(sq, 0, 2)).toBeNull();
  });
  it('measures the corner angle and skips the cut on obtuse corners', () => {
    const obtuse: Pt[] = [
      [0, 0],
      [30, 0],
      [60, 12],
      [60, 40],
      [0, 40],
    ];
    expect(cornerBetween(obtuse, 0, 1)?.angle).toBeGreaterThan(135);
    const r = evaluateScenario(input(obtuse, 0, { ...side, edge: 1 }, 8));
    expect(r.envelope.corner?.chamfer).toHaveLength(0);
  });
  it('cuts 4 m back along each street, never more than half an edge', () => {
    const cut = cornerCut(rect(30, 40), 1, 0, 1, 4);
    expect(cut.legs).toEqual([4, 4]);
    expect([...cut.poly[0].outer].sort((a, b) => a[0] - b[0] || a[1] - b[1])).toEqual([
      [26, 0],
      [30, 0],
      [30, 4],
    ]);
    expect(cornerCut(rect(30, 6), 1, 0, 1, 4).legs).toEqual([4, 3]);
  });
});

describe('two streets', () => {
  const sq = rect(30, 40);
  it('applies each street its own setback', () => {
    const e = evaluateScenario(input(sq, 0, side, 8)).envelope;
    expect(e.setbacks.map((s) => s.applied)).toEqual([2, 3, 3, 3]);
    const wide = evaluateScenario(input(sq, 0, { ...side, width: 12 }, 8)).envelope;
    expect(wide.setbacks.map((s) => s.applied)).toEqual([2, 2, 3, 3]);
  });
  it('records the corner cut, which the road setbacks already cover on a right angle', () => {
    // A 4 m cut on a right angle runs 2.83 m from the corner. Buildings over 15 m need 2 m from each street,
    // so their setbacks already cover it: the rule is met, and no further area is lost.
    const e = evaluateScenario(input(sq, 0, side, 8)).envelope;
    expect(e.corner?.vertex).toBe(1);
    expect(e.corner?.chamfer).toHaveLength(1);
    expect(e.setbacks.map((s) => s.applied)).toEqual([2, 3, 3, 3]);
    expect(e.buildableArea).toBeCloseTo(24 * 35, 1);
    const plain = evaluateScenario(input(sq, 0, null, 8)).envelope;
    expect(plain.corner).toBeNull();
    expect(plain.buildableArea).toBeCloseTo(24 * 35, 1);
  });
  it('subtracts a corner cut that reaches past the setbacks', () => {
    const region: MultiPoly = [{ outer: [[3, 2], [27, 2], [27, 37], [3, 37]], holes: [] }];
    const deep = cornerCut(sq, 1, 0, 1, 6).poly;
    expect(multiArea(difference(region, deep))).toBeCloseTo(24 * 35 - 0.5, 5);
    expect(multiArea(difference(region, cornerCut(sq, 1, 0, 1, 4).poly))).toBeCloseTo(24 * 35, 5);
  });
  it('measures height from the wider street when the frontage is the narrow one', () => {
    const r = evaluateScenario(input(sq, 0, { ...side, edge: 1, width: 12 }, 5));
    const e = r.envelope;
    expect(e.heightPlane).toMatchObject({ frontEdge: 1, width: 12, wider: true, streetName: 'Soi Side' });
    expect(e.floors.every((f) => f.area === e.floors[0].area)).toBe(true);
    const single = evaluateScenario(input(sq, 0, null, 5)).envelope;
    expect(single.floors.at(-1)!.area).toBeLessThan(single.floors[0].area);
    expect(single.heightPlane.wider).toBe(false);
  });
  it('falls back to the nearest street when the plot is over 60 m along the narrow one', () => {
    const long = rect(70, 30);
    const e = evaluateScenario(input(long, 0, { ...side, edge: 1, width: 12 }, 5)).envelope;
    expect(e.heightPlane.wider).toBe(false);
    expect(e.heightPlane.frontEdge).toBe(0);
  });
  it('ignores the wider-street rule when both streets are the same width', () => {
    const e = evaluateScenario(input(sq, 0, side, 6)).envelope;
    expect(e.heightPlane.wider).toBe(false);
    expect(e.heightPlane.frontEdge).toBe(0);
  });
  it('adds the corner rows to every scheme', () => {
    for (const d of evaluateScenario(input(sq, 0, { ...side, width: 12 }, 5)).designs) {
      const h = d.checks.find((c) => c.id === 'CORNER_HEIGHT');
      expect(h?.status).toBe('pass');
      expect(h?.source?.clause).toBe('Clauses 45-46');
      const cut = d.checks.find((c) => c.id === 'CORNER_CUT');
      expect(cut?.status).toBe('pass');
      expect(cut?.required).toBe(4);
      const plane = d.checks.find((c) => c.id === 'HEIGHT_ROAD');
      expect(plane?.title).toBe('Height plane from the wider street');
    }
  });
  it('treats two opposite streets as a through lot and flags it', () => {
    const r = evaluateScenario(input(sq, 0, { ...side, edge: 2 }, 8));
    expect(r.envelope.throughLot).toBe(true);
    expect(r.envelope.corner).toBeNull();
    expect(r.envelope.setbacks.map((s) => s.applied)).toEqual([2, 3, 3, 3]);
    expect(r.designs[0].checks.find((c) => c.id === 'THROUGH_LOT')?.status).toBe('review');
  });
});
