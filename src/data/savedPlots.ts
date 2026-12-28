import { area, ensureCCW, dedupeRing, makeFrame, toLocal, toLonLat } from '../engine/geometry';
import type { Ring } from '../engine/types';
import type { Options, RoadState } from '../ui/Panels';
import type { PlotState } from '../map/MapCanvas';

/** The most plots one browser keeps. */
export const MAX_SAVED = 40;
const KEY = 'plotform.plots';
const VERSION = 1;

/** A plot with everything needed to evaluate it again. The outline is stored in longitude and latitude, so it does not depend on the local metre grid. */
export interface SavedPlot {
  id: string;
  name: string;
  lonlat: [number, number][];
  frontEdge: number;
  road: RoadState;
  options: Options;
  /** Buildings kept on the plot, as ids into the map data, with the release of that data. */
  kept: number[];
  release: string;
  second: { on: boolean; width: number | null };
  canal: { on: boolean; width: number | null };
  area: number;
  savedAt: string;
}

export interface PlotInputs {
  plot: PlotState;
  road: RoadState;
  options: Options;
  kept: number[];
  release: string;
  second: { on: boolean; width: number | null };
  canal: { on: boolean; width: number | null };
}

/** Enough of the browser's storage to read and write the list; a fake stands in for tests. */
export interface PlotStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const newId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Longitude and latitude to nine places: about a millimetre, so a restored plot keeps its area to the square centimetre. */
const round = (v: number) => Math.round(v * 1e9) / 1e9;

export function toSaved(inputs: PlotInputs, name: string, id: string = newId(), now: Date = new Date()): SavedPlot {
  return {
    id,
    name,
    lonlat: inputs.plot.ring.map((p) => {
      const [lng, lat] = toLonLat(inputs.plot.frame, p[0], p[1]);
      return [round(lng), round(lat)];
    }),
    frontEdge: inputs.plot.frontEdge,
    road: { width: inputs.road.width, widthSource: inputs.road.widthSource },
    options: { ...inputs.options },
    kept: [...inputs.kept],
    release: inputs.release,
    second: { ...inputs.second },
    canal: { ...inputs.canal },
    area: area(inputs.plot.ring),
    savedAt: now.toISOString(),
  };
}

/**
 * The plot as it was saved. Kept buildings are ids into the map data, so they are only restored when that data is
 * the release they were taken from; otherwise they are dropped and the caller is told.
 */
export function fromSaved(s: SavedPlot, release: string, defaultOptions: Options): { plot: PlotState; road: RoadState; options: Options; kept: number[]; keptDropped: boolean; second: { on: boolean; width: number | null }; canal: { on: boolean; width: number | null } } {
  const [lng0, lat0] = s.lonlat[0];
  const frame = makeFrame(lng0, lat0);
  const ring: Ring = ensureCCW(dedupeRing(s.lonlat.map(([lng, lat]) => toLocal(frame, lng, lat))));
  const keptDropped = s.release !== release;
  return {
    plot: { ring, frame, frontEdge: Math.min(ring.length - 1, Math.max(0, Math.floor(s.frontEdge))) },
    road: { width: s.road.width, widthSource: s.road.widthSource },
    options: { ...defaultOptions, ...s.options },
    kept: keptDropped ? [] : [...s.kept],
    keptDropped,
    second: { ...s.second },
    canal: { ...s.canal },
  };
}

/** "Plot 1", "Plot 2", …: the first number not already in use. */
export function defaultName(plots: Pick<SavedPlot, 'name'>[]): string {
  const used = new Set(plots.map((p) => p.name));
  for (let n = 1; ; n++) if (!used.has(`Plot ${n}`)) return `Plot ${n}`;
}

/** Replaces the entry with the same id, or adds the entry at the end. */
export function upsertSaved(plots: SavedPlot[], entry: SavedPlot): SavedPlot[] {
  return plots.some((p) => p.id === entry.id) ? plots.map((p) => (p.id === entry.id ? entry : p)) : [...plots, entry];
}

export function savedDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** A stored entry is used only if it has everything a plot needs; anything else is left out rather than guessed at. */
export function isSavedPlot(v: unknown): v is SavedPlot {
  if (!record(v)) return false;
  const { id, name, lonlat, frontEdge, road, options, kept, release, second, canal } = v as Partial<SavedPlot>;
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    typeof name === 'string' &&
    Array.isArray(lonlat) &&
    lonlat.length >= 3 &&
    lonlat.every((p) => Array.isArray(p) && p.length === 2 && p.every((c) => typeof c === 'number' && Number.isFinite(c))) &&
    typeof frontEdge === 'number' &&
    Number.isInteger(frontEdge) &&
    frontEdge >= 0 &&
    !!road &&
    typeof road.width === 'number' &&
    Number.isFinite(road.width) &&
    road.width > 0 &&
    !!options &&
    (options.use === 'condo' || options.use === 'office') &&
    Array.isArray(kept) &&
    kept.every((k) => Number.isInteger(k)) &&
    typeof release === 'string' &&
    !!second &&
    !!canal
  );
}

/** The browser's storage, or null where it is blocked; reading it can itself throw in some privacy modes. */
export function browserStore(): PlotStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function loadSaved(store: PlotStore | null = browserStore()): SavedPlot[] {
  if (!store) return [];
  let raw: string | null = null;
  try {
    raw = store.getItem(KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!record(parsed) || parsed.v !== VERSION || !Array.isArray(parsed.plots)) return [];
  return parsed.plots.filter(isSavedPlot).slice(0, MAX_SAVED);
}

/** Returns false when the list could not be written, so the caller can say so. */
export function storeSaved(store: PlotStore | null, plots: SavedPlot[]): boolean {
  if (!store) return false;
  try {
    store.setItem(KEY, JSON.stringify({ v: VERSION, plots: plots.slice(0, MAX_SAVED) }));
    return true;
  } catch {
    return false;
  }
}
