import { toLonLat } from '../engine/geometry';
import type { Frame, MultiPoly, Pt, Ring } from '../engine/types';

type Json = Record<string, unknown>;

export const llOf = (f: Frame) => {
  const r7 = (v: number) => Math.round(v * 1e7) / 1e7;
  return (p: Pt): [number, number] => {
    const [lon, lat] = toLonLat(f, p[0], p[1]);
    return [r7(lon), r7(lat)];
  };
};

type LngLat = [number, number];
// GeoJSON rings must end where they start; an unclosed ring loses its closing edge when drawn as a line.
const closeRing = (ring: LngLat[]): LngLat[] => {
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first && last && (first[0] !== last[0] || first[1] !== last[1]) ? [...ring, first] : ring;
};

export function multiToFeature(f: Frame, mp: MultiPoly, props: Json = {}) {
  const ll = llOf(f);
  if (!mp.length) return null;
  const coordinates = mp.map((p) => [closeRing(p.outer.map(ll)), ...p.holes.map((h) => closeRing(h.map(ll)))]);
  return {
    type: 'Feature',
    properties: props,
    geometry: mp.length === 1 ? { type: 'Polygon', coordinates: coordinates[0] } : { type: 'MultiPolygon', coordinates },
  };
}

export function ringToFeature(f: Frame, ring: Ring, props: Json = {}, closed = true) {
  const ll = llOf(f);
  const coords = ring.map(ll);
  if (closed && ring.length) coords.push(coords[0]);
  return { type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } };
}

export function multiToFC(f: Frame, mp: MultiPoly, props: Json = {}) {
  const feat = multiToFeature(f, mp, props);
  return { type: 'FeatureCollection', features: feat ? [feat] : [] };
}

export function ringsToFC(f: Frame, rings: { ring: Ring; props?: Json }[]) {
  return {
    type: 'FeatureCollection',
    features: rings.map((r) => multiToFeature(f, [{ outer: r.ring, holes: [] }], r.props ?? {})).filter(Boolean),
  };
}

/** Height of the slab band drawn at the top of every floor when the scheme is solid. */
export const floorBand = (floorHeight: number): number => Math.min(0.6, Math.max(0.3, floorHeight * 0.15));

/** One extrusion per floor; when solid, each floor is a wall plus a dark band up to the next floor. */
export function platesToFC(f: Frame, plates: { poly: MultiPoly; k: number; top: number }[], floorHeight: number, solid = false) {
  const band = floorBand(floorHeight);
  return {
    type: 'FeatureCollection',
    features: plates.flatMap((p) => {
      const base = p.top - floorHeight;
      const parts: [number, number, string][] = solid
        ? [
            [base, floorHeight - band, 'floor'],
            [p.top - band, band, 'band'],
          ]
        : [[base, floorHeight, 'floor']];
      return parts.flatMap(([from, height, kind]) => {
        const feat = multiToFeature(f, p.poly, { base: from, height, k: p.k, kind });
        return feat ? [feat] : [];
      });
    }),
  };
}

export function multiOutline(f: Frame, mp: MultiPoly, props: Json = {}) {
  const ll = llOf(f);
  return {
    type: 'FeatureCollection',
    features: mp.map((p) => {
      const coords = p.outer.map(ll);
      coords.push(coords[0]);
      return { type: 'Feature', properties: props, geometry: { type: 'LineString', coordinates: coords } };
    }),
  };
}
