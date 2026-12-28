import { describe, expect, it } from 'vitest';
import { ORBIT, orbitFit, wrapBearing } from '../orbit';
import { toLonLat } from '../../engine/geometry';
import type { Pt } from '../../engine/types';

const frame = { lon0: 100.66590869, lat0: 13.823024, kx: 108090, ky: 110574 };
const DEMO: Pt[] = [
  [0, 0],
  [28, 0],
  [28, 39],
  [22, 48],
  [0, 48],
];
const M_PER_PX0 = 78271.517;
/** Screen pixels between the circle's near edge and the building top over its far edge, at a given zoom and tilt. */
const extent = (zoom: number, lat: number, r: number, h: number, height: number, pitchDeg = ORBIT.pitch) => {
  const f = 1.5 * height;
  const cos = Math.cos((pitchDeg * Math.PI) / 180);
  const sin = Math.sin((pitchDeg * Math.PI) / 180);
  const d = f * ((M_PER_PX0 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom);
  return { near: (f * cos * r) / (d - sin * r), far: (f * (cos * r + sin * h)) / (d + sin * r), across: (2 * r) / (d / f) };
};

describe('360° orbit', () => {
  it('folds any bearing into the range the map reports', () => {
    expect(wrapBearing(190)).toBeCloseTo(-170);
    expect(wrapBearing(-181)).toBeCloseTo(179);
    expect(wrapBearing(359.5)).toBeCloseTo(-0.5);
    expect(wrapBearing(12.3)).toBeCloseTo(12.3);
    expect(wrapBearing(-180)).toBeCloseTo(-180);
  });

  it('uses the metres-per-pixel scale MapLibre reports (512-pixel tiles)', () => {
    // Measured in the browser: at zoom 20 on the demo site, 200 px span 14.5 m.
    expect((M_PER_PX0 * Math.cos((13.823024 * Math.PI) / 180)) / 2 ** 20).toBeCloseTo(0.07248, 4);
  });

  it('centres on the plot and fits its bounding circle, with surroundings, up the stage as the camera sees it', () => {
    const f = orbitFit(DEMO, frame, 1560, 900, ORBIT.pitch, 23);
    const [lng, lat] = toLonLat(frame, 14, 24);
    expect(f.center[0]).toBeCloseTo(lng, 8);
    expect(f.center[1]).toBeCloseTo(lat, 8);
    // The circle round the demo plot: its farthest corner, (0, 0), is 27.78 m from the centre; the context ring is added.
    const r = Math.hypot(14, 24) + ORBIT.contextM;
    const e = extent(f.zoom, lat, r, 23, 900);
    const innerW = 1560 - 2 * ORBIT.marginPx;
    const innerH = 900 - 2 * ORBIT.marginPx;
    // The near ground, enlarged by perspective, and the building over the far ground together fill the height exactly.
    expect(e.near + e.far).toBeCloseTo(innerH, 6);
    expect(e.near).toBeGreaterThan(e.far);
    expect(e.across).toBeLessThan(innerW);
  });

  it('fits across the stage when a narrow, tall stage leaves the height slack', () => {
    const square: Pt[] = [
      [0, 0],
      [120, 0],
      [120, 120],
      [0, 120],
    ];
    const f = orbitFit(square, frame, 600, 1200, ORBIT.pitch, 23);
    const [lng, lat] = toLonLat(frame, 60, 60);
    expect(f.center).toEqual([lng, lat]);
    const e = extent(f.zoom, lat, Math.hypot(60, 60) + ORBIT.contextM, 23, 1200);
    expect(e.across).toBeCloseTo(600 - 2 * ORBIT.marginPx, 6);
    expect(e.near + e.far).toBeLessThan(1200 - 2 * ORBIT.marginPx);
  });

  it('comes closer on a larger stage and stands further back for a taller building or a larger plot', () => {
    const base = orbitFit(DEMO, frame, 1200, 800, ORBIT.pitch, 23);
    expect(orbitFit(DEMO, frame, 1560, 900, ORBIT.pitch, 23).zoom).toBeGreaterThan(base.zoom);
    expect(orbitFit(DEMO, frame, 1200, 800, ORBIT.pitch, 60).zoom).toBeLessThan(base.zoom);
    const big: Pt[] = [
      [0, 0],
      [120, 0],
      [120, 80],
      [0, 80],
    ];
    expect(orbitFit(big, frame, 1200, 800, ORBIT.pitch, 23).zoom).toBeLessThan(base.zoom);
  });

  it('drops the plot by what the near ground gains over the building, so the mass sits mid-stage', () => {
    const f = orbitFit(DEMO, frame, 1560, 900, ORBIT.pitch, 23);
    const e = extent(f.zoom, f.center[1], Math.hypot(14, 24) + ORBIT.contextM, 23, 900);
    expect(f.paddingTop).toBeCloseTo(e.near - e.far, 6);
    expect(f.paddingBottom).toBe(0);
    expect(f.paddingTop).toBeGreaterThan(0);
  });

  it('lifts the plot instead for a building tall enough to outweigh the near ground', () => {
    const f = orbitFit(DEMO, frame, 1560, 900, ORBIT.pitch, 150);
    expect(f.paddingTop).toBe(0);
    expect(f.paddingBottom).toBeGreaterThan(100);
    expect(f.paddingBottom).toBeLessThanOrEqual(450 - ORBIT.marginPx);
  });

  it('seen from straight above, fits the circle to the stage and needs no padding', () => {
    const f = orbitFit(DEMO, frame, 1560, 900, 0, 23);
    const e = extent(f.zoom, f.center[1], Math.hypot(14, 24) + ORBIT.contextM, 23, 900, 0);
    expect(e.near).toBeCloseTo((900 - 2 * ORBIT.marginPx) / 2, 6);
    expect(e.far).toBeCloseTo(e.near, 6);
    expect(f.paddingTop).toBe(0);
    expect(f.paddingBottom).toBe(0);
  });
});
