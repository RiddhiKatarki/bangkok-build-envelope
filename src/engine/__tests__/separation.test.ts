import { beforeAll, describe, expect, it } from 'vitest';
import { evaluateScenario, initEngine, keptExclusion, keptFootprintsInside, minDistance, multiArea, requiredSeparation } from '../index';
import type { KeptBuilding, Pt, ScenarioInput } from '../types';

const PLOT: Pt[] = [
  [0, 0],
  [40, 0],
  [40, 40],
  [0, 40],
];
const frame = { lon0: 100.66590869, lat0: 13.823024, kx: 108090, ky: 110574 };
const input = (keptBuildings: KeptBuilding[] = [], solidWalls = false): ScenarioInput => ({
  plot: { ring: PLOT, frontEdge: 0, frame },
  road: { width: 8, gap: 0, widthSource: 'assumed', junctions: [] },
  use: 'condo',
  floorHeight: 3,
  parking: 'surface',
  unitSize: 70,
  efficiency: 0.75,
  officeRatio: 0.8,
  keptBuildings,
  solidWalls,
});
const house: KeptBuilding = {
  id: 1,
  ring: [
    [4, 4],
    [12, 4],
    [12, 10],
    [4, 10],
  ],
  height: 6,
  areaInside: 48,
};

beforeAll(async () => {
  await initEngine();
});

describe('clause 48 distances', () => {
  it('walls with openings', () => {
    expect(requiredSeparation(6, 7, false)).toBe(4);
    expect(requiredSeparation(9, 9, false)).toBe(4);
    expect(requiredSeparation(9.1, 9, false)).toBe(5);
    expect(requiredSeparation(12, 7, false)).toBe(5);
    expect(requiredSeparation(12, 12, false)).toBe(6);
    expect(requiredSeparation(22.9, 22.9, false)).toBe(6);
  });
  it('solid walls', () => {
    expect(requiredSeparation(12, 7, true)).toBe(2);
    expect(requiredSeparation(12, 12, true)).toBe(3);
    expect(requiredSeparation(15, 7, true)).toBe(2);
    expect(requiredSeparation(18, 7, true)).toBe(2.5);
    expect(requiredSeparation(18, 12, true)).toBe(3.5);
  });
  it('buffers a kept house by the required distance', () => {
    const area = multiArea(keptExclusion([house], 12, false));
    expect(area).toBeGreaterThan(255);
    expect(area).toBeLessThan(280);
    expect(multiArea(keptExclusion([house], 12, true))).toBeLessThan(multiArea(keptExclusion([house], 12, false)));
  });
  it('measures wall to wall', () => {
    expect(minDistance([{ outer: [[15, 0], [20, 0], [20, 5], [15, 5]], holes: [] }], [[[0, 0], [10, 0], [10, 5], [0, 5]]])).toBeCloseTo(5, 6);
    expect(minDistance([{ outer: [[5, 1], [8, 1], [8, 4], [5, 4]], holes: [] }], [house.ring])).toBe(0);
  });
});

describe('kept buildings on the plot', () => {
  it('clips kept footprints to the plot', () => {
    const across: KeptBuilding = { ...house, ring: [[-4, 20], [4, 20], [4, 28], [-4, 28]] };
    expect(multiArea(keptFootprintsInside([across], PLOT))).toBeCloseTo(32, 5);
  });
  it('shrinks the allowed space and counts the kept footprint against open space', () => {
    const cleared = evaluateScenario(input());
    const kept = evaluateScenario(input([house]));
    expect(kept.envelope.keptFootprintArea).toBeCloseTo(48, 5);
    expect(kept.envelope.buildableArea).toBeLessThan(cleared.envelope.buildableArea - 100);
    expect(kept.envelope.maxFootprint).toBeCloseTo(Math.min(cleared.envelope.maxFootprint - 48, kept.envelope.buildableArea), 5);
    for (const d of kept.designs) {
      const row = d.checks.find((c) => c.id === 'SEPARATION');
      expect(row?.status).toBe('pass');
      expect(d.separationRequired).toBe(requiredSeparation(d.regimeHeight, 6, false));
      expect(d.separationActual).toBeGreaterThanOrEqual(d.separationRequired! - 0.01);
      expect(d.open + d.footprint).toBeCloseTo(1600 - 48, 3);
      expect(d.checks.find((c) => c.id === 'EXISTING')?.note).toMatch(/0 to be cleared, 1 kept/);
    }
  });
  it('is not applicable when everything is cleared', () => {
    const d = evaluateScenario(input()).designs[0];
    expect(d.checks.find((c) => c.id === 'SEPARATION')?.status).toBe('na');
    expect(d.separationRequired).toBeNull();
  });
  it('flags kept heights as estimates', () => {
    expect(evaluateScenario(input([house])).checks.find((c) => c.id === 'KEPT_HEIGHTS')?.status).toBe('review');
  });
});
