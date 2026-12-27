import { beforeAll, describe, expect, it } from 'vitest';
import { ROAD_TOLERANCE, area, bbox, checkZone, detectConflicts, detectFrontage, dedupeRing, ensureCCW, evaluateScenario, frontageStreetFor, initEngine, makeFrame, toLocal } from '../../engine';
import { canalEdgesFor, junctionsNear, nearestStation, streetsNear } from '../site';
import { zoneRings } from '../zone';
import { CANAL_PLOT_LONLAT, DEMO_PLOT_LONLAT, TRANSIT_PLOT_LONLAT } from '../../data/site';
import type { MultiPoly, ScenarioInput } from '../../engine/types';

const plotOf = (lonlat: [number, number][]) => {
  const frame = makeFrame(lonlat[0][0], lonlat[0][1]);
  const ring = ensureCCW(dedupeRing(lonlat.map(([lo, la]) => toLocal(frame, lo, la))));
  const frontage = detectFrontage(ring, streetsNear(frame, ring, 'roads'));
  return { ring, frame, frontEdge: frontage.street ? frontage.index : 0, front: frontage.street ? { name: frontage.street.name, gap: frontage.gap } : null };
};
const zoneIn = (frame: ReturnType<typeof makeFrame>): MultiPoly => {
  const convert = (ring: [number, number][]) => ring.map(([lon, lat]) => toLocal(frame, lon, lat));
  return [{ outer: convert(zoneRings[0]), holes: zoneRings.slice(1).map(convert) }];
};
const scenario = (p: ReturnType<typeof plotOf>, over: Partial<ScenarioInput> = {}): ScenarioInput => ({
  plot: { ...p, canals: canalEdgesFor(p.ring, p.frontEdge, streetsNear(p.frame, p.ring, 'canals'), []).map((c) => ({ edge: c.edge, name: c.name, width: c.width, widthSource: 'assumed' as const, gap: c.gap })) },
  road: { width: 7, gap: 0, widthSource: 'assumed', junctions: junctionsNear(p.frame, p.ring) },
  transit: nearestStation(p.frame, p.ring),
  use: 'condo',
  floorHeight: 3,
  parking: 'surface',
  unitSize: 70,
  efficiency: 0.75,
  officeRatio: 0.8,
  keptBuildings: [],
  solidWalls: false,
  ...over,
});

beforeAll(async () => {
  await initEngine();
});

describe('plot site lookups against the extracted map', () => {
  const demo = plotOf(DEMO_PLOT_LONLAT);
  it('still finds the demo frontage and junctions along it', () => {
    expect(demo.front?.name).toBe('Soi Ram Inthra 62');
    const [x0, y0, x1, y1] = bbox(demo.ring);
    const junctions = junctionsNear(demo.frame, demo.ring);
    expect(junctions.length).toBeGreaterThan(5);
    for (const [x, y] of junctions) {
      expect(x).toBeGreaterThanOrEqual(x0 - 250);
      expect(x).toBeLessThanOrEqual(x1 + 250);
      expect(y).toBeGreaterThanOrEqual(y0 - 250);
      expect(y).toBeLessThanOrEqual(y1 + 250);
    }
  });
  it('finds no canal at the demo plot, and no station within a kilometre', () => {
    expect(canalEdgesFor(demo.ring, demo.frontEdge, streetsNear(demo.frame, demo.ring, 'canals'), [])).toEqual([]);
    expect(nearestStation(demo.frame, demo.ring)).toBeNull();
  });
  it('reports a station that is near but over 500 m away', () => {
    const p = plotOf(CANAL_PLOT_LONLAT);
    const station = nearestStation(p.frame, p.ring)!;
    expect(station.station).toBe('Outer Ring Road-Ram Inthra');
    expect(station.line).toBe('MRT Pink Line');
    expect(station.distance).toBeGreaterThan(500);
    expect(station.distance).toBeLessThan(1000);
  });
});

describe('the two presets elsewhere in the zone', () => {
  it('office by the station: inside the zone, on its soi, 496 m from the monorail', () => {
    const p = plotOf(TRANSIT_PLOT_LONLAT);
    expect(area(p.ring)).toBeCloseTo(616, 0);
    expect(checkZone(p.ring, zoneIn(p.frame), 16).outsideArea).toBe(0);
    expect(detectConflicts(p.ring, streetsNear(p.frame, p.ring, 'roads'), streetsNear(p.frame, p.ring, 'canals'))).toEqual([]);
    expect(p.frontEdge).toBe(2);
    expect(p.front?.gap).toBeLessThan(ROAD_TOLERANCE);
    const station = nearestStation(p.frame, p.ring)!;
    expect(station.station).toBe('Outer Ring Road-Ram Inthra');
    expect(Math.round(station.distance)).toBe(496);
    const r = evaluateScenario(scenario(p, { use: 'office', floorHeight: 3.6, parking: 'capacity' }));
    expect(r.designs.length).toBeGreaterThan(0);
    expect(r.designs[0].feasible).toBe(true);
    expect(r.designs[0].operating).toBeGreaterThan(1000);
    expect(r.designs[0].checks.find((c) => c.id === 'USE_OFFICE')).toMatchObject({ status: 'pass', unit: 'm to the station' });
  });
  it('canal-side plot: Khlong Khru along the back edge, inside the zone', () => {
    const p = plotOf(CANAL_PLOT_LONLAT);
    expect(checkZone(p.ring, zoneIn(p.frame), 16).outsideArea).toBe(0);
    expect(p.front?.name).toBe('Soi Nawamin 74');
    const canals = streetsNear(p.frame, p.ring, 'canals');
    expect(detectConflicts(p.ring, streetsNear(p.frame, p.ring, 'roads'), canals)).toEqual([]);
    const edges = canalEdgesFor(p.ring, p.frontEdge, canals, []);
    expect(edges.map((e) => [e.name, e.edge])).toEqual([['Khlong Khru', 2]]);
    expect(Math.abs(edges[0].gap)).toBeLessThan(ROAD_TOLERANCE);
    expect(frontageStreetFor(p.ring, 3, canals).street?.name).toBe('Khlong Khru');
    const r = evaluateScenario(scenario(p));
    expect(r.envelope.setbacks[2]).toMatchObject({ type: 'canal' });
    expect(r.envelope.setbacks[2].applied).toBeCloseTo(6 - edges[0].gap, 5);
    expect(r.designs.length).toBeGreaterThan(0);
    for (const d of r.designs) expect(d.checks.find((c) => c.id === 'SET_CANAL')).toMatchObject({ status: 'pass', required: 6 });
  });
});
