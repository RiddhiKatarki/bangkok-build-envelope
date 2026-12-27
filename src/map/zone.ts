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
export const zoneFeature = { type: 'Feature', properties: { name: zone.name }, geometry: zone.geometry };
export const zoneLabelFeature = { type: 'Feature', properties: { name: zone.name }, geometry: { type: 'Point', coordinates: [zone.label.lon, zone.label.lat] } };
