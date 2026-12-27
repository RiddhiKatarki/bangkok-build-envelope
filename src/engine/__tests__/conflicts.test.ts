import { beforeAll, describe, expect, it } from 'vitest';
import { FRONTAGE_SEARCH, detectConflicts, detectFrontage, frontageStreetFor, initEngine, nearestSnap, repairFrontEdge } from '../index';
import type { Ring, Street } from '../types';

const road: Street = { id: 0, name: 'Soi Test', cls: 'residential', halfWidth: 4, g: [[-200, -4], [200, -4]] };
const side: Street = { id: 1, name: 'Soi Side', cls: 'residential', halfWidth: 3.5, g: [[14, -200], [14, 200]] };
const square = (front: number, depth = 40): Ring => [
  [0, front],
  [28, front],
  [28, front + depth],
  [0, front + depth],
];

beforeAll(async () => {
  await initEngine();
});

describe('street conflicts', () => {
  it('accepts a plot whose front edge sits on the street boundary', () => {
    expect(detectConflicts(square(0), [road])).toHaveLength(0);
    expect(detectConflicts(square(2), [road])).toHaveLength(0);
  });
  it('tolerates centrelines that are off by less than the tolerance', () => {
    expect(detectConflicts(square(-1), [road])).toHaveLength(0);
  });
  it('rejects a plot that reaches into the street', () => {
    const c = detectConflicts(square(-3), [road]);
    expect(c).toHaveLength(1);
    expect(c[0].depth).toBeCloseTo(3, 1);
    expect(c[0].centerlineInside).toBe(false);
    expect(c[0].name).toBe('Soi Test');
    expect(c[0].poly.length).toBeGreaterThan(0);
  });
  it('rejects a plot covering the centreline', () => {
    const c = detectConflicts(square(-10), [road]);
    expect(c[0].centerlineInside).toBe(true);
    expect(c[0].depth).toBeGreaterThan(8);
  });
  it('rejects a plot crossed by a side street', () => {
    const c = detectConflicts(square(0), [road, side]);
    expect(c.map((x) => x.id)).toEqual([1]);
    expect(c[0].centerlineInside).toBe(true);
  });
  it('ignores streets that do not touch the plot', () => {
    expect(detectConflicts(square(0), [{ ...road, g: [[-200, 60], [200, 60]] }])).toHaveLength(0);
  });
  it('applies canals with their own corridor', () => {
    const canal: Street = { id: 7, name: 'Khlong Test', cls: 'canal', halfWidth: 5, g: [[-200, 30], [200, 30]] };
    expect(detectConflicts(square(0, 20), [], [canal])).toHaveLength(0);
    expect(detectConflicts(square(0, 28), [], [canal]).map((c) => c.kind)).toEqual(['canal']);
  });
});

describe('frontage detection', () => {
  it('picks the edge along the street', () => {
    const f = detectFrontage(square(0), [road]);
    expect(f.index).toBe(0);
    expect(f.street?.id).toBe(0);
    expect(f.gap).toBeCloseTo(0, 5);
  });
  it('prefers a parallel edge over a closer crossing one', () => {
    expect(detectFrontage(square(-3), [road]).index).toBe(0);
    expect(detectFrontage(square(0), [road, side]).index).toBe(0);
  });
  it('finds the street nearest a chosen edge', () => {
    const far: Street = { ...side, g: [[60, -200], [60, 200]] };
    expect(frontageStreetFor(square(0), 0, [far, road]).street?.id).toBe(0);
    expect(frontageStreetFor(square(0), 0, [far, road]).gap).toBeCloseTo(0, 5);
  });
  it('reports when no street is near', () => {
    expect(detectFrontage(square(100), [road]).gap).toBeGreaterThan(FRONTAGE_SEARCH);
  });
});

describe('repair', () => {
  it('moves the front corners onto the street boundary on the plot side', () => {
    const ring = square(-3);
    const fixed = repairFrontEdge(ring, 0, road);
    expect(fixed[0][1]).toBeCloseTo(0, 2);
    expect(fixed[1][1]).toBeCloseTo(0, 2);
    expect(fixed[2]).toEqual(ring[2]);
    expect(detectConflicts(fixed, [road])).toHaveLength(0);
  });
  it('works when the plot is on the other side of the street', () => {
    const ring: Ring = [
      [0, -5],
      [28, -5],
      [28, -60],
      [0, -60],
    ];
    const fixed = repairFrontEdge(ring, 0, road);
    expect(fixed[0][1]).toBeCloseTo(-8, 2);
    expect(detectConflicts(fixed, [road])).toHaveLength(0);
  });
});

describe('snapping', () => {
  it('snaps to the nearest boundary within range', () => {
    const near = nearestSnap([5, -1.2], [road], 4)?.point;
    const far = nearestSnap([5, -6.8], [road], 4)?.point;
    expect(near?.[0]).toBeCloseTo(5, 6);
    expect(near?.[1]).toBeCloseTo(0, 6);
    expect(far?.[1]).toBeCloseTo(-8, 6);
  });
  it('does not snap beyond range', () => {
    expect(nearestSnap([5, 5], [road], 4)).toBeNull();
  });
});
