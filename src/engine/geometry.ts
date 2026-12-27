import type { Frame, MultiPoly, Pt, Ring } from './types';
import { pointInRing, signedAreaRing } from './clipper';

export { signedAreaRing, pointInRing };

export const area = (r: Ring): number => Math.abs(signedAreaRing(r));

export function perimeter(r: Ring): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const [x, y] = r[i];
    const [u, v] = r[(i + 1) % r.length];
    s += Math.hypot(u - x, v - y);
  }
  return s;
}

export function multiArea(m: MultiPoly): number {
  let s = 0;
  for (const p of m) s += area(p.outer) - p.holes.reduce((a, h) => a + area(h), 0);
  return s;
}

export function ensureCCW(r: Ring): Ring {
  return signedAreaRing(r) < 0 ? [...r].reverse() : [...r];
}

export function centroid(r: Ring): Pt {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < r.length; i++) {
    const [x, y] = r[i];
    const [u, v] = r[(i + 1) % r.length];
    const f = x * v - u * y;
    a += f;
    cx += (x + u) * f;
    cy += (y + v) * f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = r.length;
    return [r.reduce((s, p) => s + p[0], 0) / n, r.reduce((s, p) => s + p[1], 0) / n];
  }
  a /= 2;
  return [cx / (6 * a), cy / (6 * a)];
}

export function bbox(r: Ring): [number, number, number, number] {
  let minx = Infinity;
  let miny = Infinity;
  let maxx = -Infinity;
  let maxy = -Infinity;
  for (const [x, y] of r) {
    if (x < minx) minx = x;
    if (y < miny) miny = y;
    if (x > maxx) maxx = x;
    if (y > maxy) maxy = y;
  }
  return [minx, miny, maxx, maxy];
}

export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function signedDistToLine(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy);
  return ((p[0] - a[0]) * -dy + (p[1] - a[1]) * dx) / l;
}

export function leftNormal(a: Pt, b: Pt): Pt {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy);
  return [-dy / l, dx / l];
}

export function unit(a: Pt, b: Pt): Pt {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l = Math.hypot(dx, dy);
  return [dx / l, dy / l];
}

export function ringBBoxRect(r: Ring, pad = 0): Ring {
  const [minx, miny, maxx, maxy] = bbox(r);
  return [
    [minx - pad, miny - pad],
    [maxx + pad, miny - pad],
    [maxx + pad, maxy + pad],
    [minx - pad, maxy + pad],
  ];
}

export function halfPlane(a: Pt, b: Pt, distance: number, reach = 6000): Ring {
  const u = unit(a, b);
  const n = leftNormal(a, b);
  const ax = a[0] + n[0] * distance;
  const ay = a[1] + n[1] * distance;
  const bx = b[0] + n[0] * distance;
  const by = b[1] + n[1] * distance;
  return [
    [ax - u[0] * reach, ay - u[1] * reach],
    [bx + u[0] * reach, by + u[1] * reach],
    [bx + u[0] * reach + n[0] * reach, by + u[1] * reach + n[1] * reach],
    [ax - u[0] * reach + n[0] * reach, ay - u[1] * reach + n[1] * reach],
  ];
}

export function dedupeRing(r: Ring, eps = 0.02): Ring {
  const out: Ring = [];
  for (const p of r) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(last[0] - p[0], last[1] - p[1]) > eps) out.push([p[0], p[1]]);
  }
  if (out.length > 1) {
    const f = out[0];
    const l = out[out.length - 1];
    if (Math.hypot(f[0] - l[0], f[1] - l[1]) <= eps) out.pop();
  }
  return out;
}

function orient(a: Pt, b: Pt, c: Pt): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

export function segmentsCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  const eps = 1e-9;
  if (Math.abs(o1) < eps && Math.abs(o2) < eps) return false;
  return o1 * o2 < -eps && o3 * o4 < -eps;
}

export function ringSelfIntersects(r: Ring): boolean {
  const n = r.length;
  for (let i = 0; i < n; i++) {
    const a = r[i];
    const b = r[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      if (j === i || (j + 1) % n === i || (i + 1) % n === j) continue;
      const c = r[j];
      const d = r[(j + 1) % n];
      if (segmentsCross(a, b, c, d)) return true;
    }
  }
  return false;
}

export function validateRing(r: Ring): { ok: boolean; reason?: string } {
  if (r.length < 3) return { ok: false, reason: 'Plot needs at least three points.' };
  if (area(r) < 5) return { ok: false, reason: 'Plot area is too small to evaluate.' };
  if (ringSelfIntersects(r)) return { ok: false, reason: 'Plot edges cross each other.' };
  const [minx, miny, maxx, maxy] = bbox(r);
  if (maxx - minx > 4000 || maxy - miny > 4000) return { ok: false, reason: 'Plot is larger than this tool supports (4 km).' };
  return { ok: true };
}

export function makeFrame(lon: number, lat: number): Frame {
  return { lon0: lon, lat0: lat, kx: 111320 * Math.cos((lat * Math.PI) / 180), ky: 110574 };
}

export function toLocal(f: Frame, lon: number, lat: number): Pt {
  return [(lon - f.lon0) * f.kx, (lat - f.lat0) * f.ky];
}

export function toLonLat(f: Frame, x: number, y: number): [number, number] {
  return [f.lon0 + x / f.kx, f.lat0 + y / f.ky];
}

export function nearestOnPolyline(p: Pt, line: Ring): { point: Pt; dist: number; ux: number; uy: number } {
  let best = { point: (line[0] ?? p) as Pt, dist: Infinity, ux: 1, uy: 0 };
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    const q: Pt = [a[0] + t * dx, a[1] + t * dy];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < best.dist) {
      const l = Math.sqrt(l2) || 1;
      best = { point: q, dist: d, ux: dx / l, uy: dy / l };
    }
  }
  return best;
}

export function distToRing(p: Pt, r: Ring): number {
  let d = Infinity;
  for (let i = 0; i < r.length; i++) d = Math.min(d, distToSegment(p, r[i], r[(i + 1) % r.length]));
  return d;
}

export function pointInMulti(p: Pt, m: MultiPoly): boolean {
  for (const poly of m) {
    if (pointInRing(p, poly.outer) && !poly.holes.some((h) => pointInRing(p, h))) return true;
  }
  return false;
}

export function allPointsInside(ring: Ring, container: Ring): boolean {
  return ring.every((p) => pointInRing(p, container));
}
