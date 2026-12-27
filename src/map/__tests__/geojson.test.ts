import { describe, expect, it } from 'vitest';
import { platesToFC } from '../geojson';
import type { MultiPoly } from '../../engine/types';

const frame = { lon0: 100.66590869, lat0: 13.823024, kx: 108090, ky: 110574 };
const plate: MultiPoly = [{ outer: [[0, 0], [10, 0], [10, 8], [0, 8]], holes: [] }];

describe('scheme floors on the map', () => {
  it('gives each floor one full-height extrusion, tagged as a floor', () => {
    const fc = platesToFC(frame, [{ poly: plate, k: 1, top: 3 }, { poly: plate, k: 2, top: 6 }], 3);
    expect(fc.features.map((f) => f.properties)).toEqual([
      { base: 0, height: 3, k: 1, kind: 'floor' },
      { base: 3, height: 6, k: 2, kind: 'floor' },
    ]);
    expect(fc.features.every((f) => f.geometry.type === 'Polygon')).toBe(true);
  });
});
