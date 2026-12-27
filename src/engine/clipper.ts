import createClipperModule from 'clipper2-wasm/dist/es/clipper2z.js';
import wasmUrl from 'clipper2-wasm/dist/es/clipper2z.wasm?url';
import type { MultiPoly, Pt, Ring } from './types';

interface EmbPoint {
  x: bigint;
  y: bigint;
  delete(): void;
}
interface EmbPath {
  size(): number;
  get(i: number): EmbPoint;
  delete(): void;
}
interface EmbPaths {
  size(): number;
  get(i: number): EmbPath;
  push_back(p: EmbPath): void;
  delete(): void;
}

export interface ClipperLib {
  Paths64: new () => EmbPaths;
  MakePath64(flat: number[]): EmbPath;
  InflatePaths64(paths: EmbPaths, delta: number, join: number, end: number, miterLimit?: number, arcTolerance?: number): EmbPaths;
  Union64(a: EmbPaths, b: EmbPaths, fill: number): EmbPaths;
  Difference64(a: EmbPaths, b: EmbPaths, fill: number): EmbPaths;
  Intersect64(a: EmbPaths, b: EmbPaths, fill: number): EmbPaths;
  JoinType: Record<string, number>;
  EndType: Record<string, number>;
  FillRule: Record<string, number>;
}

export const SCALE = 1000;
let libPromise: Promise<ClipperLib> | null = null;

function resolveWasm(): string {
  const proc = (globalThis as { process?: { versions?: { node?: string }; cwd?: () => string } }).process;
  if (proc?.versions?.node && proc.cwd && wasmUrl.startsWith('/')) return proc.cwd() + wasmUrl;
  return wasmUrl;
}

export function loadClipper(): Promise<ClipperLib> {
  libPromise ??= createClipperModule({ locateFile: () => resolveWasm() }) as unknown as Promise<ClipperLib>;
  return libPromise;
}

export function signedAreaRing(r: Ring): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const [x, y] = r[i];
    const [u, v] = r[(i + 1) % r.length];
    s += x * v - u * y;
  }
  return s / 2;
}

export function pointInRing(p: Pt, r: Ring): boolean {
  let c = false;
  for (let i = 0; i < r.length; i++) {
    const [x1, y1] = r[i];
    const [x2, y2] = r[(i + 1) % r.length];
    if (y1 > p[1] !== y2 > p[1] && p[0] < ((x2 - x1) * (p[1] - y1)) / (y2 - y1) + x1) c = !c;
  }
  return c;
}

function toPaths(multi: MultiPoly): EmbPaths {
  const ps = new (lib().Paths64)();
  for (const poly of multi) {
    for (const [i, ring] of [poly.outer, ...poly.holes].entries()) {
      if (ring.length < 3) continue;
      // Outers must wind one way and holes the other, or the hole would count as solid ground.
      const positive = signedAreaRing(ring) > 0;
      const source = i === 0 ? (positive ? ring : [...ring].reverse()) : positive ? [...ring].reverse() : ring;
      const flat: number[] = [];
      for (const [x, y] of source) flat.push(Math.round(x * SCALE), Math.round(y * SCALE));
      const p = lib().MakePath64(flat);
      ps.push_back(p);
      p.delete();
    }
  }
  return ps;
}

function fromPaths(paths: EmbPaths): MultiPoly {
  const out: MultiPoly = [];
  const outers: Ring[] = [];
  const holes: Ring[] = [];
  for (let i = 0; i < paths.size(); i++) {
    const p = paths.get(i);
    const ring: Ring = [];
    for (let j = 0; j < p.size(); j++) {
      const pt = p.get(j);
      ring.push([Number(pt.x) / SCALE, Number(pt.y) / SCALE]);
      pt.delete();
    }
    p.delete();
    if (ring.length >= 3) {
      if (signedAreaRing(ring) > 0) {
        outers.push(ring);
        out.push({ outer: ring, holes: [] });
      } else {
        holes.push(ring);
      }
    }
  }
  paths.delete();
  for (const h of holes) {
    const owner = out.find((poly) => pointInRing(h[0], poly.outer));
    if (owner) owner.holes.push(h);
  }
  out.sort((a, b) => Math.abs(signedAreaRing(b.outer)) - Math.abs(signedAreaRing(a.outer)));
  return out;
}

let current: ClipperLib | null = null;

export function setClipper(L: ClipperLib): void {
  current = L;
}

export function getClipper(): ClipperLib {
  if (!current) throw new Error('Clipper not initialised: call loadClipper() first');
  return current;
}

function lib(): ClipperLib {
  return getClipper();
}

export function inflate(multi: MultiPoly, delta: number, join: 'miter' | 'round' | 'square' | 'bevel' = 'miter'): MultiPoly {
  const L = lib();
  const a = toPaths(multi);
  const r = L.InflatePaths64(a, delta * SCALE, L.JoinType[join === 'round' ? 'Round' : join === 'square' ? 'Square' : join === 'bevel' ? 'Bevel' : 'Miter'], L.EndType.Polygon, 2, 0.25);
  a.delete();
  return fromPaths(r);
}

export function capsule(a: Pt, b: Pt, d: number): MultiPoly {
  const L = lib();
  const p = L.MakePath64([a[0] * SCALE, a[1] * SCALE, b[0] * SCALE, b[1] * SCALE].map(Math.round));
  const ps = new L.Paths64();
  ps.push_back(p);
  p.delete();
  const r = L.InflatePaths64(ps, d * SCALE, L.JoinType.Round, L.EndType.Round, 2, 0.25);
  ps.delete();
  return fromPaths(r);
}

export function bufferLine(line: Ring, d: number): MultiPoly {
  if (line.length < 2 || d <= 0) return [];
  const L = lib();
  const p = L.MakePath64(line.flatMap(([x, y]) => [Math.round(x * SCALE), Math.round(y * SCALE)]));
  const ps = new L.Paths64();
  ps.push_back(p);
  p.delete();
  const r = L.InflatePaths64(ps, d * SCALE, L.JoinType.Round, L.EndType.Joined, 2, 0.25);
  ps.delete();
  return fromPaths(r);
}

function boolOp(op: 'Union64' | 'Difference64' | 'Intersect64', a: MultiPoly, b: MultiPoly): MultiPoly {
  const L = lib();
  const pa = toPaths(a);
  const pb = toPaths(b);
  const r = L[op](pa, pb, L.FillRule.NonZero);
  pa.delete();
  pb.delete();
  return fromPaths(r);
}

export const union = (a: MultiPoly, b: MultiPoly) => boolOp('Union64', a, b);
export const difference = (a: MultiPoly, b: MultiPoly) => boolOp('Difference64', a, b);
export const intersection = (a: MultiPoly, b: MultiPoly) => boolOp('Intersect64', a, b);
