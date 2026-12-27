import { beforeAll, describe, expect, it } from 'vitest';
import { HEIGHT, evaluateScenario, initEngine } from '../index';
import type { Pt, ScenarioInput } from '../types';

const PLOT: Pt[] = [
  [0, 0],
  [28, 0],
  [28, 39],
  [22, 48],
  [0, 48],
];
const frame = { lon0: 100.66590869, lat0: 13.823024, kx: 108090, ky: 110574 };
const base = (over: Partial<ScenarioInput> = {}): ScenarioInput => ({
  plot: { ring: PLOT, frontEdge: 0, frame },
  road: { width: 8, gap: 0, widthSource: 'assumed', junctions: [] },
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
const shape = (r: ReturnType<typeof evaluateScenario>) => r.designs.map((d) => [d.id, d.floors, Math.round(d.gfa)]);

beforeAll(async () => {
  await initEngine();
});

describe('floor limit', () => {
  it('counts the most floors under 23 m from the floor height', () => {
    expect(HEIGHT.maxFloors(3)).toBe(7);
    expect(HEIGHT.maxFloors(3.6)).toBe(6);
    expect(HEIGHT.maxFloors(2.6)).toBe(8);
    expect(evaluateScenario(base()).envelope.regime.floors).toBe(HEIGHT.maxFloors(3));
  });
  it('leaves the automatic choice alone when the limit is null, 0 or at or above the rule cap', () => {
    const automatic = evaluateScenario(base());
    for (const maxFloors of [null, 0, 7, 12]) {
      const r = evaluateScenario(base({ maxFloors }));
      expect(shape(r)).toEqual(shape(automatic));
      expect(r.messages).toEqual(automatic.messages);
    }
  });
  it('leads with the most floor area at the limit and says what the rules would allow', () => {
    const r = evaluateScenario(base({ parking: 'capacity', maxFloors: 4 }));
    expect(shape(r)[0]).toEqual(['A', 4, 3632]);
    expect(r.designs.every((d) => d.floors <= 4)).toBe(true);
    expect(r.designs[0].label).toBe('Scheme A · most floor area at 4 floors');
    expect(r.messages).toEqual(['Limited to 4 floors by your setting. The rules alone would allow up to 7 floors.']);
  });
  it('answers for the height that was asked for, even when a lower scheme has more floor area', () => {
    // On surface parking a 3-floor scheme holds more floor area than a 4-floor one, which needs a bigger yard to park.
    const r = evaluateScenario(base({ maxFloors: 4 }));
    expect(shape(r)[0]).toEqual(['A', 4, 1168]);
    expect(r.messages).toEqual([]);
  });
  it('says when the limit cannot be met, and which check stops it', () => {
    const r = evaluateScenario(base({ maxFloors: 5 }));
    expect(shape(r)[0]).toEqual(['A', 4, 1168]);
    expect(r.messages).toEqual(['No scheme with 5 floors passes every checked rule; the tallest that does has 4 floors. The closest scheme with 5 floors fails on Parking spaces.']);
  });
  it('pairs Scheme A with a more open layout at the same height', () => {
    for (const parking of ['surface', 'capacity'] as const) {
      const [a, b] = evaluateScenario(base({ parking, maxFloors: 3 })).designs;
      expect(a.floors).toBe(3);
      expect(b.floors).toBe(3);
      expect(b.openRatio).toBeGreaterThan(a.openRatio);
      expect(b.gfa).toBeGreaterThanOrEqual(0.5 * a.gfa);
      expect(b.label).toBe('Scheme B · same height, more open');
    }
  });
  it('falls back to a lower scheme when no second layout at that height passes', () => {
    const r = evaluateScenario(base({ maxFloors: 4 }));
    expect(r.designs[1].floors).toBeLessThan(4);
    expect(r.designs[1].label).toBe('Scheme B · lower, larger footprint');
  });
  it('keeps every scheme within the limit', () => {
    for (const parking of ['surface', 'capacity'] as const) {
      for (const maxFloors of [1, 2, 3, 4, 5, 6]) {
        const r = evaluateScenario(base({ parking, maxFloors }));
        expect(r.designs.length).toBeGreaterThan(0);
        for (const d of r.designs) expect(d.floors).toBeLessThanOrEqual(maxFloors);
      }
    }
  });
  it('works down to a single floor', () => {
    const r = evaluateScenario(base({ maxFloors: 1 }));
    expect(shape(r)[0]).toEqual(['A', 1, 689]);
    expect(r.messages).toEqual(['Limited to 1 floor by your setting. The rules alone would allow up to 4 floors.']);
  });
  it('shows the closest fits at or below the limit when nothing passes', () => {
    const big: Pt[] = [
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ];
    const r = evaluateScenario(base({ plot: { ring: big, frontEdge: 0, frame }, use: 'office', floorHeight: 3.6, parking: 'capacity', maxFloors: 2 }));
    expect(r.designs.map((d) => d.floors)).toEqual([2, 2]);
    expect(r.designs.every((d) => !d.feasible)).toBe(true);
    expect(r.messages).toEqual(['No scheme with 2 floors or fewer satisfies every checked rule on this plot. The closest options are shown with their failing checks.']);
  });
});
