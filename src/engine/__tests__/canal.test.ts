import { beforeAll, describe, expect, it } from 'vitest';
import { computeSetbacks, evaluateScenario, initEngine } from '../index';
import type { CanalSide, Pt, ScenarioInput, TransitAccess } from '../types';

const frame = { lon0: 100.66590869, lat0: 13.823024, kx: 108090, ky: 110574 };
const rect = (w: number, d: number): Pt[] => [
  [0, 0],
  [w, 0],
  [w, d],
  [0, d],
];
const road = (width: number) => ({ width, gap: 0, widthSource: 'assumed' as const, junctions: [] as Pt[] });
const input = (ring: Pt[], canals: CanalSide[], over: Partial<ScenarioInput> = {}): ScenarioInput => ({
  plot: { ring, frontEdge: 0, frame, canals },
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
const canal = (edge: number, width: number, gap = 0): CanalSide => ({ edge, name: 'Khlong Test', width, widthSource: 'assumed', gap });
const near: TransitAccess = { station: 'Outer Ring Road-Ram Inthra', line: 'MRT Pink Line', distance: 496 };
const far: TransitAccess = { ...near, distance: 780 };
const sq = rect(30, 40);

beforeAll(async () => {
  await initEngine();
});

describe('canal setback, Ministerial Regulation No. 55 clause 42', () => {
  it('takes 6 m from the bank of a canal 10 m or wider', () => {
    const s = computeSetbacks(input(sq, [canal(2, 10)]), 12);
    expect(s[2]).toMatchObject({ type: 'canal', applied: 6 });
    expect(s[2].distances[0].rule).toMatch(/10 m wide, 6 m from its bank/);
    expect(s.map((x) => x.type)).toEqual(['road', 'private', 'canal', 'private']);
  });
  it('takes 3 m from the bank of a canal under 10 m wide', () => {
    const s = computeSetbacks(input(sq, [canal(2, 9.5)]), 12);
    expect(s[2].applied).toBe(3);
    expect(s[2].distances[0].rule).toMatch(/under 10 m wide, 3 m/);
  });
  it('counts a gap between the plot and the bank toward the setback', () => {
    expect(computeSetbacks(input(sq, [canal(2, 10, 2)]), 12)[2].applied).toBe(4);
    expect(computeSetbacks(input(sq, [canal(2, 5, 4)]), 12)[2].applied).toBe(1);
  });
  it('shrinks the buildable area by the extra metres the canal needs', () => {
    const withCanal = evaluateScenario(input(sq, [canal(2, 10)])).envelope;
    const without = evaluateScenario(input(sq, [])).envelope;
    expect(without.buildableArea).toBeCloseTo(24 * 35, 5);
    expect(withCanal.buildableArea).toBeCloseTo(24 * 32, 5);
  });
  it('adds a canal row to every scheme, with the width assumption spelled out', () => {
    const r = evaluateScenario(input(sq, [canal(2, 10)]));
    expect(r.designs.length).toBeGreaterThan(0);
    for (const d of r.designs) {
      const row = d.checks.find((c) => c.id === 'SET_CANAL');
      expect(row).toMatchObject({ status: 'pass', required: 6, actual: 6 });
      expect(row?.note).toMatch(/Khlong Test runs along edge 3, taken as 10 m wide/);
      expect(row?.note).toMatch(/6 m from its bank/);
      expect(row?.source?.clause).toBe('Clause 42');
    }
  });
  it('narrows to 3 m when the canal is known to be under 10 m wide', () => {
    const d = evaluateScenario(input(sq, [canal(2, 6)])).designs[0];
    expect(d.checks.find((c) => c.id === 'SET_CANAL')).toMatchObject({ required: 3, actual: 3 });
  });
  it('has no canal row when no canal is applied', () => {
    expect(evaluateScenario(input(sq, [])).designs[0].checks.some((c) => c.id === 'SET_CANAL')).toBe(false);
  });
  it('keeps the private-boundary row about private boundaries', () => {
    const d = evaluateScenario(input(sq, [canal(1, 10)])).designs[0];
    const row = d.checks.find((c) => c.id === 'SET_PRIVATE');
    expect(row?.actual).toBeLessThanOrEqual(3);
    expect(d.privateSetback).toBeLessThanOrEqual(3);
  });
  it('says so when the canal and road leave too little depth for any building', () => {
    const r = evaluateScenario(input(rect(40, 9), [canal(2, 10)]));
    expect(r.designs).toHaveLength(0);
    expect(r.messages[0]).toMatch(/less than 6 m of depth/);
  });
});

describe('station exception, plan clause 13', () => {
  it('reports the nearest station once per scenario', () => {
    const row = evaluateScenario(input(sq, [], { transit: near })).checks.find((c) => c.id === 'TRANSIT');
    expect(row).toMatchObject({ status: 'info', actual: 496, group: 'zone' });
    expect(row?.note).toMatch(/within 500 m/);
    const farRow = evaluateScenario(input(sq, [], { transit: far })).checks.find((c) => c.id === 'TRANSIT');
    expect(farRow).toMatchObject({ status: 'na', actual: 780 });
    expect(farRow?.note).toMatch(/over 500 m/);
    expect(evaluateScenario(input(sq, [], { transit: null })).checks.find((c) => c.id === 'TRANSIT')?.status).toBe('na');
  });
  it('lets an office over 1,000 m² pass on a narrow road within 500 m of a station', () => {
    const office = (transit: TransitAccess) => evaluateScenario(input(sq, [], { use: 'office', floorHeight: 3.6, parking: 'capacity', transit }));
    const byStation = office(near);
    expect(byStation.designs.length).toBeGreaterThan(0);
    for (const d of byStation.designs) {
      expect(d.operating).toBeGreaterThan(1000);
      expect(d.operating).toBeLessThanOrEqual(5000);
      expect(d.checks.find((c) => c.id === 'USE_OFFICE')).toMatchObject({ status: 'pass', required: 500, actual: 496, unit: 'm to the station' });
      expect(d.checks.find((c) => c.id === 'USE_OFFICE')?.note).toMatch(/Outer Ring Road-Ram Inthra is 496 m away, within 500 m of a station, so the (16|30) m road condition does not apply/);
      expect(d.feasible).toBe(true);
    }
    // Far from the station the same plot can only hold an office of 1,000 m² or less.
    const farR = office(far);
    expect(farR.designs.length).toBeGreaterThan(0);
    expect(farR.designs[0].operating).toBeLessThanOrEqual(1000);
    for (const d of farR.designs) {
      const row = d.checks.find((c) => c.id === 'USE_OFFICE');
      if (d.operating > 1000) expect(row).toMatchObject({ status: 'fail', actual: 8, unit: 'm of road' });
    }
  });
  it('does not rescue an office over 5,000 m², which Y.6 does not permit at all', () => {
    const r = evaluateScenario(input(rect(160, 160), [], { use: 'office', floorHeight: 3.6, parking: 'capacity', transit: near }));
    expect(r.designs.length).toBeGreaterThan(0);
    for (const d of r.designs) {
      expect(d.operating).toBeGreaterThan(5000);
      const row = d.checks.find((c) => c.id === 'USE_OFFICE');
      expect(row).toMatchObject({ status: 'fail', required: 5000, unit: 'm²' });
      expect(row?.note).toMatch(/not permitted in Y.6 on any road/);
    }
  });
  it('lets a condominium over 10,000 m² pass by the station', () => {
    const condo = (transit: TransitAccess, width = 8) => evaluateScenario(input(rect(70, 60), [], { parking: 'capacity', transit, road: road(width) }));
    const a = condo(near).designs[0];
    expect(a.gfa).toBeGreaterThan(10000);
    expect(a.checks.find((c) => c.id === 'USE_CONDO')).toMatchObject({ status: 'pass', required: 500, actual: 496, unit: 'm to the station' });
    const byRoad = condo(far, 30).designs[0];
    expect(byRoad.gfa).toBeGreaterThan(10000);
    expect(byRoad.checks.find((c) => c.id === 'USE_CONDO')).toMatchObject({ status: 'pass', required: 10000 });
    expect(byRoad.checks.find((c) => c.id === 'USE_CONDO')?.note).toMatch(/allowed on a 30 m road/);
  });
  it('fails a large condominium on a narrow road far from any station', () => {
    const r = evaluateScenario(input(rect(100, 90), [], { parking: 'capacity', transit: far }));
    expect(r.designs.length).toBeGreaterThan(0);
    for (const d of r.designs) {
      expect(d.gfa).toBeGreaterThan(10000);
      expect(d.checks.find((c) => c.id === 'USE_CONDO')).toMatchObject({ status: 'fail', required: 10000 });
      expect(d.checks.find((c) => c.id === 'USE_CONDO')?.note).toMatch(/needs a 30 m road or a station within 500 m/);
    }
  });
});
