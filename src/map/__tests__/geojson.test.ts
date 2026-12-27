import { describe, expect, it } from 'vitest';
import { floorBand, platesToFC } from '../geojson';
import type { MultiPoly } from '../../engine/types';

const frame = { lon0: 100.66590869, lat0: 13.823024, kx: 108090, ky: 110574 };
const plate: MultiPoly = [{ outer: [[0, 0], [10, 0], [10, 8], [0, 8]], holes: [] }];

describe('scheme floors on the map', () => {
  it('keeps one full-height extrusion per floor when see-through', () => {
    const fc = platesToFC(frame, [{ poly: plate, k: 1, top: 3 }, { poly: plate, k: 2, top: 6 }], 3);
    expect(fc.features.map((f) => f.properties)).toEqual([
      { base: 0, height: 3, k: 1, kind: 'floor' },
      { base: 3, height: 3, k: 2, kind: 'floor' },
    ]);
  });
  it('splits each floor into a wall and a band when solid', () => {
    const fc = platesToFC(frame, [{ poly: plate, k: 2, top: 6 }], 3, true);
    expect(fc.features.map((f) => f.properties)).toEqual([
      { base: 3, height: 3 - floorBand(3), k: 2, kind: 'floor' },
      { base: 6 - floorBand(3), height: floorBand(3), k: 2, kind: 'band' },
    ]);
  });
  it('scales the band with the floor height, within limits', () => {
    expect(floorBand(3)).toBeCloseTo(0.45, 5);
    expect(floorBand(2.6)).toBeCloseTo(0.39, 5);
    expect(floorBand(3.6)).toBeCloseTo(0.54, 5);
    expect(floorBand(4.6)).toBe(0.6);
  });
});
