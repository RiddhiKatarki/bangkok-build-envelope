import zoneJson from '../data/zone.json';

interface ZoneFile {
  name: string;
  source: string;
  toleranceM: number;
  label: { lon: number; lat: number };
  geometry: { type: 'Polygon'; coordinates: [number, number][][] };
}

const zone = zoneJson as unknown as ZoneFile;

export const ZONE_INFO = { name: zone.name, toleranceM: zone.toleranceM, source: zone.source };
/** Outer ring first, then any holes (non-residential pockets inside the area). */
export const zoneRings: [number, number][][] = zone.geometry.coordinates;
const closeRing = (ring: [number, number][]) => (ring.length > 1 && (ring[0][0] !== ring.at(-1)![0] || ring[0][1] !== ring.at(-1)![1]) ? [...ring, ring[0]] : ring);
export const zoneFeature = { type: 'Feature', properties: { name: zone.name }, geometry: { type: 'Polygon', coordinates: zone.geometry.coordinates.map(closeRing) } };
export const zoneLabelFeature = { type: 'Feature', properties: { name: zone.name }, geometry: { type: 'Point', coordinates: [zone.label.lon, zone.label.lat] } };
