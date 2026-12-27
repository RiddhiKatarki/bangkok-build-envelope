import { beforeAll, describe, expect, it } from 'vitest';
import { checkZone, initEngine, multiArea } from '../index';
import type { MultiPoly, Pt } from '../types';

const square = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const zone: MultiPoly = [{ outer: square(0, 0, 100, 100), holes: [] }];

beforeAll(async () => {
  await initEngine();
});

describe('zone check', () => {
  it('accepts a plot inside the zone', () => {
    const r = checkZone(square(10, 10, 40, 40), zone, 16);
    expect(r.outsideArea).toBe(0);
    expect(r.centroidInside).toBe(true);
    expect(r.outside).toHaveLength(0);
  });
  it('allows for the map accuracy: 10 m past the line passes, 20 m does not', () => {
    expect(checkZone(square(80, 10, 110, 30), zone, 16).outsideArea).toBe(0);
    const far = checkZone(square(80, 10, 120, 30), zone, 16);
    expect(far.outsideArea).toBeCloseTo(4 * 20, 5);
    expect(far.centroidInside).toBe(true);
    expect(multiArea(far.outside)).toBeCloseTo(far.outsideArea, 5);
  });
  it('reports the share of a straddling plot that is outside', () => {
    const ring = square(90, 10, 130, 30);
    const r = checkZone(ring, zone, 0);
    expect(r.outsideArea).toBeCloseTo(30 * 20, 5);
    expect(r.outsideArea / (40 * 20)).toBeCloseTo(0.75, 5);
    expect(r.centroidInside).toBe(true);
  });
  it('flags a plot entirely outside', () => {
    const r = checkZone(square(200, 10, 220, 30), zone, 16);
    expect(r.centroidInside).toBe(false);
    expect(r.outsideArea).toBeCloseTo(400, 5);
  });
  it('treats a non-residential pocket inside the zone as outside', () => {
    const withHole: MultiPoly = [{ outer: square(0, 0, 100, 100), holes: [square(40, 40, 60, 60)] }];
    const r = checkZone(square(44, 44, 56, 56), withHole, 0);
    expect(r.outsideArea).toBeCloseTo(144, 5);
    expect(r.centroidInside).toBe(false);
  });
  it('blocks everything when no zone is given', () => {
    const r = checkZone(square(10, 10, 40, 40), [], 16);
    expect(r.centroidInside).toBe(false);
    expect(r.outsideArea).toBeCloseTo(900, 5);
  });
});
