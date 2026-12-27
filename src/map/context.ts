import rawJson from '../data/context.json';
import { makeFrame, toLonLat } from '../engine/geometry';
import type { Frame, Pt, Ring } from '../engine/types';

export interface ContextData {
  center: [number, number];
  radius: number;
  generated: string;
  release: string;
  frontage: { id: number; name: string; g: Ring };
  junctions: Pt[];
  sources: Record<string, string>;
  counts: { overtureRows: number; mergedBuildings: number };
  buildings: { r: Ring; h: number; o: boolean }[];
  roads: { c: string; n: string; l: string; g: Ring }[];
  canals: { n: string; g: Ring }[];
  water: Ring[];
  landuse: { t: string; n: string; g: Ring }[];
}

export const context = rawJson as unknown as ContextData;
export const siteFrame: Frame = makeFrame(context.center[0], context.center[1]);

const r7 = (v: number) => Math.round(v * 1e7) / 1e7;
export const ll = (p: Pt): [number, number] => {
  const [lon, lat] = toLonLat(siteFrame, p[0], p[1]);
  return [r7(lon), r7(lat)];
};
const line = (r: Ring) => r.map(ll);
const closeRing = (ring: [number, number][]) => (ring.length > 1 && (ring[0][0] !== ring.at(-1)![0] || ring[0][1] !== ring.at(-1)![1]) ? [...ring, ring[0]] : ring);
const poly = (r: Ring) => [closeRing(line(r))];
const fc = (features: unknown[]) => ({ type: 'FeatureCollection', features });

export const contextGeo = {
  buildings: fc(
    context.buildings.map((b, i) => ({
      type: 'Feature',
      id: i,
      properties: { id: i, h: b.h, o: b.o ? 1 : 0 },
      geometry: { type: 'Polygon', coordinates: poly(b.r) },
    })),
  ),
  roads: fc(
    context.roads.map((r, i) => ({
      type: 'Feature',
      id: i,
      properties: { c: r.c, n: r.n, l: r.l },
      geometry: { type: 'LineString', coordinates: line(r.g) },
    })),
  ),
  canals: fc(context.canals.map((c) => ({ type: 'Feature', properties: { n: c.n }, geometry: { type: 'LineString', coordinates: line(c.g) } }))),
  water: fc(context.water.map((g) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: poly(g) } }))),
  landuse: fc(
    context.landuse.map((l) => ({ type: 'Feature', properties: { t: l.t, n: l.n }, geometry: { type: 'Polygon', coordinates: poly(l.g) } })),
  ),
  frontage: { type: 'Feature', properties: { n: context.frontage.name }, geometry: { type: 'LineString', coordinates: line(context.frontage.g) } },
};

export const EMPTY_FC = { type: 'FeatureCollection', features: [] as unknown[] };
