import { describe, expect, it } from 'vitest';
import { MAX_SAVED, defaultName, fromSaved, isSavedPlot, loadSaved, storeSaved, toSaved, upsertSaved, type PlotStore, type SavedPlot } from '../savedPlots';
import { area, makeFrame, toLocal, toLonLat } from '../../engine/geometry';
import type { Pt } from '../../engine/types';
import type { Options, RoadState } from '../../ui/Panels';
import type { PlotState } from '../../map/MapCanvas';

const DEMO: Pt[] = [
  [0, 0],
  [28, 0],
  [28, 39],
  [22, 48],
  [0, 48],
];
const options: Options = { use: 'condo', floorHeight: 3, maxFloors: null, parking: 'surface', unitSize: 70, efficiency: 0.75, officeRatio: 0.8, solidWalls: false };
const road: RoadState = { width: 8, widthSource: 'assumed' };
const inputs = (plot: PlotState = { ring: DEMO, frame: makeFrame(100.66590869, 13.823024), frontEdge: 3 }) => ({ plot, road, options, kept: [12, 40], release: 'r1', second: { on: true, width: null }, canal: { on: false, width: 6 } });
const fixed = () => toSaved(inputs(), 'Site A', 'id-1', new Date('2026-12-28T06:00:00Z'));

/** A stand-in for the browser's storage that can also be made to fail. */
const fakeStore = (initial: Record<string, string> = {}) => {
  const data = new Map(Object.entries(initial));
  const store: PlotStore & { fail: boolean } = {
    fail: false,
    getItem: (key) => {
      if (store.fail) throw new Error('blocked');
      return data.get(key) ?? null;
    },
    setItem: (key, value) => {
      if (store.fail) throw new Error('quota');
      data.set(key, value);
    },
  };
  return Object.assign(store, {
    raw: () => data.get('plotform.plots') ?? null,
    write: (value: string) => data.set('plotform.plots', value),
  });
};

describe('saved plots', () => {
  it('stores the outline where it is on earth, and brings it back to the centimetre', () => {
    const s = fixed();
    const r = fromSaved(s, 'r1', options);
    expect(r.plot.ring).toHaveLength(5);
    r.plot.ring.forEach((p, i) => {
      const [lng, lat] = toLonLat(r.plot.frame, p[0], p[1]);
      expect(Math.abs(lng - s.lonlat[i][0])).toBeLessThan(5e-8);
      expect(Math.abs(lat - s.lonlat[i][1])).toBeLessThan(5e-8);
    });
    expect(area(r.plot.ring)).toBeCloseTo(s.area, 2);
    expect(s.area).toBeCloseTo(area(DEMO), 2);
    expect(r.plot.frontEdge).toBe(3);
    expect(r.road).toEqual(road);
    expect(r.options).toEqual(options);
    expect(r.kept).toEqual([12, 40]);
    expect(r.keptDropped).toBe(false);
    expect(r.second).toEqual({ on: true, width: null });
    expect(r.canal).toEqual({ on: false, width: 6 });
  });

  it('does not depend on where the plot\'s own metre grid starts', () => {
    const first = fixed();
    const [lng, lat] = toLonLat(inputs().plot.frame, 0, 0);
    const other = makeFrame(lng + 0.0012, lat - 0.0007);
    const ring = DEMO.map((p) => { const [lo, la] = toLonLat(inputs().plot.frame, p[0], p[1]); return toLocal(other, lo, la); });
    const second = toSaved(inputs({ ring, frame: other, frontEdge: 3 }), 'Site A', 'id-2');
    second.lonlat.forEach((p, i) => {
      expect(Math.abs(p[0] - first.lonlat[i][0])).toBeLessThan(5e-8);
      expect(Math.abs(p[1] - first.lonlat[i][1])).toBeLessThan(5e-8);
    });
  });

  it('drops kept buildings when the map data is not the release they were taken from', () => {
    const r = fromSaved(fixed(), 'r2', options);
    expect(r.kept).toEqual([]);
    expect(r.keptDropped).toBe(true);
  });

  it('fills options a stored plot does not have from the defaults, and keeps a frontage edge that exists', () => {
    const s = { ...fixed(), frontEdge: 99, options: { use: 'office' } as Options };
    const r = fromSaved(s, 'r1', options);
    expect(r.plot.frontEdge).toBe(r.plot.ring.length - 1);
    expect(r.options.use).toBe('office');
    expect(r.options.floorHeight).toBe(3);
  });

  it('names a plot by the first number not in use, and replaces or adds on save', () => {
    expect(defaultName([])).toBe('Plot 1');
    expect(defaultName([{ name: 'Plot 1' }, { name: 'Plot 3' }])).toBe('Plot 2');
    const a = fixed();
    const b = toSaved(inputs(), 'Plot 2', 'id-2');
    const list = upsertSaved(upsertSaved([], a), b);
    expect(list.map((p) => p.id)).toEqual(['id-1', 'id-2']);
    const renamed = upsertSaved(list, { ...a, name: 'Renamed' });
    expect(renamed.map((p) => p.name)).toEqual(['Renamed', 'Plot 2']);
  });

  it('writes the list and reads it back', () => {
    const store = fakeStore();
    expect(storeSaved(store, [fixed()])).toBe(true);
    expect(loadSaved(store)).toEqual([fixed()]);
  });

  it('reads nothing from corrupt, foreign or blocked storage instead of failing', () => {
    expect(loadSaved(fakeStore({ 'plotform.plots': '{not json' }))).toEqual([]);
    expect(loadSaved(fakeStore({ 'plotform.plots': JSON.stringify({ v: 99, plots: [fixed()] }) }))).toEqual([]);
    expect(loadSaved(fakeStore({ 'plotform.plots': JSON.stringify([fixed()]) }))).toEqual([]);
    const blocked = fakeStore();
    blocked.fail = true;
    expect(loadSaved(blocked)).toEqual([]);
    expect(storeSaved(blocked, [fixed()])).toBe(false);
    expect(loadSaved(null)).toEqual([]);
    expect(storeSaved(null, [fixed()])).toBe(false);
    expect(storeSaved(fakeStore(), [fixed()])).toBe(true);
  });

  it('leaves out entries that are not whole plots and keeps the rest', () => {
    const twoPoints = { ...fixed(), id: 'a', lonlat: [
      [100.6, 13.8],
      [100.7, 13.8],
    ] };
    const nan = { ...fixed(), id: 'b', lonlat: [
      [100.6, 13.8],
      [100.7, 13.8],
      [NaN, 13.9],
    ] };
    const oddUse = { ...fixed(), id: 'c', options: { ...options, use: 'hotel' } };
    const noRoad = { ...fixed(), id: 'd', road: { width: 0, widthSource: 'assumed' } };
    for (const bad of [twoPoints, nan, oddUse, noRoad, null, 'plot', {}]) expect(isSavedPlot(bad)).toBe(false);
    const good = fixed();
    const store = fakeStore({ 'plotform.plots': JSON.stringify({ v: 1, plots: [twoPoints, good, nan, oddUse] }) });
    expect(loadSaved(store).map((p) => p.id)).toEqual(['id-1']);
  });

  it('keeps no more than the cap', () => {
    const many = Array.from({ length: MAX_SAVED + 5 }, (_, i) => toSaved(inputs(), `Plot ${i + 1}`, `id-${i}`));
    const store = fakeStore({ 'plotform.plots': JSON.stringify({ v: 1, plots: many }) });
    expect(loadSaved(store)).toHaveLength(MAX_SAVED);
    storeSaved(fakeStore(), many);
    const written = fakeStore();
    storeSaved(written, many);
    expect(JSON.parse(written.raw()!).plots).toHaveLength(MAX_SAVED);
    expect(MAX_SAVED).toBe(40);
  });
});
