import { useEffect, useMemo, useRef, useState } from 'react';
import { MapCanvas, type LayerGroup, type PlotState, type ViewState } from './map/MapCanvas';
import { context, siteFrame } from './map/context';
import { FRONTAGE_SEARCH, ROAD_TOLERANCE, area, bbox, checkZone, computeEnvelope, dedupeRing, detectConflicts, detectFrontage, ensureCCW, evaluateScenario, frontageStreetFor, initEngine, intersection, makeFrame, multiArea, pointInMulti, repairFrontEdge, roadHalfWidth, toLocal, toLonLat, validateRing } from './engine';
import { canalEdgesFor, junctionsNear, nearestStation, streetsNear } from './map/site';
import { ZONE_INFO, zoneRings } from './map/zone';
import { CANAL_PLOT_LONLAT, DEMO_PLOT_LONLAT, ROAD, SITE, TRANSIT_PLOT_LONLAT, type PresetKind } from './data/site';
import { MAX_SAVED, browserStore, defaultName, fromSaved, loadSaved, storeSaved, toSaved, upsertSaved, type SavedPlot } from './data/savedPlots';
import { Checklist, DesignCards, InputPanel, Metrics, Messages, RulesList, StageTools, type RoadState, type Options } from './ui/Panels';
import type { CanalSide, Conflict, Design, Envelope, Frame, KeptBuilding, MultiPoly, Pt, Ring, ScenarioInput, ScenarioResult, Street } from './engine/types';

const buildingBoxes = context.buildings.map((b) => {
  const xs = b.r.map((p) => p[0]);
  const ys = b.r.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as [number, number, number, number];
});

const toFrame = (frame: Frame, x: number, y: number): Pt => {
  const [lon, lat] = toLonLat(siteFrame, x, y);
  return toLocal(frame, lon, lat);
};

const pip = (p: Pt, r: Ring) => {
  let c = false;
  for (let i = 0; i < r.length; i++) {
    const [x1, y1] = r[i];
    const [x2, y2] = r[(i + 1) % r.length];
    if (y1 > p[1] !== y2 > p[1] && p[0] < ((x2 - x1) * (p[1] - y1)) / (y2 - y1) + x1) c = !c;
  }
  return c;
};

function demoPlot(): PlotState {
  const [lon, lat] = DEMO_PLOT_LONLAT[0];
  const frame = makeFrame(lon, lat);
  const ring = DEMO_PLOT_LONLAT.map(([lo, la]) => toLocal(frame, lo, la));
  return { ring: ensureCCW(dedupeRing(ring)), frame, frontEdge: 0 };
}

// The covered zone in a plot's own metre grid: outer ring first, then its non-residential pockets.
function zoneIn(frame: Frame): MultiPoly {
  const convert = (ring: [number, number][]) => ring.map(([lon, lat]) => toLocal(frame, lon, lat));
  return [{ outer: convert(zoneRings[0]), holes: zoneRings.slice(1).map(convert) }];
}

export interface PlotBuilding {
  id: number;
  ring: Ring;
  height: number;
  areaInside: number;
  center: [number, number];
}

const defaultOptions: Options = { use: 'condo', floorHeight: 3, maxFloors: null, parking: 'surface', unitSize: 70, efficiency: 0.75, officeRatio: 0.8, solidWalls: false };
const defaultRoad: RoadState = { width: ROAD.width, widthSource: ROAD.widthSource };

/** The arrow on a panel tab: it points the way the panel will go. */
const Chevron = ({ dir }: { dir: 'left' | 'right' }) => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
    <path d={dir === 'left' ? 'M7.5 2.5 4 6l3.5 3.5' : 'M4.5 2.5 8 6l-3.5 3.5'} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export default function App() {
  const [engineReady, setEngineReady] = useState(false);
  const [plot, setPlot] = useState<PlotState | null>(null);
  const [pending, setPending] = useState<{ ring: Ring; frame: Frame } | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [road, setRoad] = useState<RoadState>(defaultRoad);
  const [options, setOptions] = useState<Options>(defaultOptions);
  const [result, setResult] = useState<ScenarioResult | null>(null);
  const [dragging, setDragging] = useState(false);
  const [fitToken, setFitToken] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [intro, setIntro] = useState(true);
  const [orbitSpin, setOrbitSpin] = useState(true);
  const [panels, setPanels] = useState({ left: true, right: true });
  // Saved plots live in this browser only; the map data release tells whether their kept buildings still apply.
  const store = useMemo(() => browserStore(), []);
  const [saved, setSaved] = useState<SavedPlot[]>(() => loadSaved(browserStore()));
  const [activeSavedId, setActiveSavedId] = useState<string | null>(null);
  const [keptIds, setKeptIds] = useState<Set<number>>(() => new Set());
  const [secondOverride, setSecondOverride] = useState<boolean | null>(null);
  const [secondWidth, setSecondWidth] = useState<number | null>(null);
  const [canalOverride, setCanalOverride] = useState<boolean | null>(null);
  const [canalWidth, setCanalWidth] = useState<number | null>(null);
  const [selectedVertex, setSelectedVertex] = useState<number | null>(null);
  const [view, setView] = useState<ViewState>({
    mode: '3d',
    satellite: false,
    show: { base: true, context: true, saved: true, neighbors: true, setbacks: true, envelope: true, designs: true, works: true, clearMarks: true, zone: true },
    selected: 'A',
    compare: false,
    solid: false,
    orbit: false,
  });
  const previousPlot = useRef<PlotState | null>(null);

  useEffect(() => {
    initEngine().then(() => {
      setEngineReady(true);
      setPlot(demoPlot());
    });
  }, []);

  const streets = useMemo(() => (plot ? streetsNear(plot.frame, plot.ring, 'roads') : []), [plot]);
  const canals = useMemo(() => (plot ? streetsNear(plot.frame, plot.ring, 'canals') : []), [plot]);
  const report = useMemo(() => {
    if (!plot || !engineReady) return null;
    const ring = ensureCCW(plot.ring);
    const front = frontageStreetFor(ring, plot.frontEdge, streets);
    // Street corridors use mapped street classes, not the user-set width: a wider road changes the rules, never the plot.
    const conflicts = detectConflicts(ring, streets, canals);
    const sameStreet = (c: { kind: string; id: number; name: string }) =>
      c.kind === 'road' && (c.id === front.street?.id || (!!front.street?.name && !/^(residential|service|unclassified|tertiary|secondary|primary)$/.test(front.street.name) && c.name === front.street.name));
    const fixable = conflicts.length > 0 && conflicts.every(sameStreet);
    return { conflicts, frontage: front.street, gap: front.gap, fixable };
  }, [plot, streets, canals, road.width, engineReady]);
  const zoneReport = useMemo(() => (plot && engineReady ? checkZone(ensureCCW(plot.ring), zoneIn(plot.frame), ZONE_INFO.toleranceM) : null), [plot, engineReady]);
  const validity = useMemo(() => {
    const shape = plot && engineReady ? validateRing(plot.ring) : { ok: true as boolean, reason: undefined };
    if (shape.ok && plot && zoneReport && zoneReport.outsideArea > 0.5) {
      const share = Math.round((100 * zoneReport.outsideArea) / Math.max(1, area(plot.ring)));
      return {
        ok: false,
        reason: zoneReport.centroidInside
          ? `About ${share}% of this plot lies outside the ${ZONE_INFO.name} area (its boundary is mapped to about ${ZONE_INFO.toleranceM} m). This tool evaluates one zone, so the plot must sit entirely inside the shaded area.`
          : `This plot is outside the ${ZONE_INFO.name} area, the one zone this tool covers. Draw it inside the shaded area.`,
      };
    }
    const c = report?.conflicts[0];
    if (c) {
      const uniq = [...new Map(report!.conflicts.map((x) => [x.name, x])).values()].slice(0, 3);
      const what = uniq.map((x) => `${x.name} by up to ${x.depth.toFixed(1)} m`).join(', and ');
      return { ok: false, reason: `Plot covers part of ${what}. A plot cannot include a public street.` };
    }
    return shape;
  }, [plot, report, engineReady, zoneReport]);
  const streetEdges = useMemo(() => {
    if (!plot || !engineReady || !validity.ok) return [] as { edge: number; id: number; name: string; width: number; gap: number; adjacent: boolean }[];
    const ring = ensureCCW(plot.ring);
    const n = ring.length;
    const out: { edge: number; id: number; name: string; width: number; gap: number; adjacent: boolean }[] = [];
    for (let e = 0; e < n; e++) {
      if (e === plot.frontEdge) continue;
      const { street, gap } = frontageStreetFor(ring, e, streets);
      if (!street || gap > ROAD_TOLERANCE + 0.5) continue;
      out.push({ edge: e, id: street.id, name: street.name, width: street.halfWidth * 2, gap, adjacent: e === (plot.frontEdge + 1) % n || e === (plot.frontEdge - 1 + n) % n });
    }
    // A corner plot is the more useful finding, so it sorts first; then the closest street.
    return out.sort((a, b) => Number(b.adjacent) - Number(a.adjacent) || a.gap - b.gap);
  }, [plot, streets, engineReady, validity.ok]);
  const secondCandidate = streetEdges[0] ?? null;
  const secondEnabled = secondOverride ?? true;
  const secondStreet = secondCandidate && secondEnabled ? { edge: secondCandidate.edge, name: secondCandidate.name, width: secondWidth ?? secondCandidate.width, widthSource: secondWidth === null ? ('assumed' as const) : ('user' as const) } : null;
  // A canal along an edge gets its own setback (MR55 clause 42).
  const canalEdges = useMemo(() => (plot && engineReady && validity.ok ? canalEdgesFor(ensureCCW(plot.ring), plot.frontEdge, canals, streetEdges.map((s) => s.edge)) : []), [plot, canals, engineReady, validity.ok, streetEdges]);
  const canalEnabled = canalOverride ?? true;
  const canalSides = useMemo<CanalSide[]>(() => (canalEnabled ? canalEdges.map((c) => ({ edge: c.edge, name: c.name, width: canalWidth ?? c.width, widthSource: canalWidth === null ? (c.mapped ? ('mapped' as const) : ('assumed' as const)) : ('user' as const), gap: c.gap })) : []), [canalEnabled, canalEdges, canalWidth]);
  // The plan waives its road-width conditions within 500 m of a rapid-transit station.
  const transit = useMemo(() => (plot ? nearestStation(plot.frame, plot.ring) : null), [plot]);
  const pendingConflict = useMemo(() => {
    if (!pending || pending.ring.length < 3 || !engineReady) return false;
    const ring = ensureCCW(dedupeRing(pending.ring));
    if (ring.length < 3 || !validateRing(ring).ok) return false;
    const zone = zoneIn(pending.frame);
    if (ring.length >= 3 ? checkZone(ring, zone, ZONE_INFO.toleranceM).outsideArea > 0.5 : ring.some((p) => !pointInMulti(p, zone))) return true;
    return detectConflicts(ring, streetsNear(pending.frame, ring, 'roads'), streetsNear(pending.frame, ring, 'canals')).length > 0;
  }, [pending, engineReady]);
  const snapStreets = useMemo<Street[]>(() => {
    const frame = plot?.frame ?? pending?.frame;
    let o: Pt = [0, 0];
    if (frame) {
      const [lon, lat] = toLonLat(frame, 0, 0);
      o = toLocal(siteFrame, lon, lat);
    }
    const R = 450;
    return context.roads
      .map((r, i) => ({ r, i, b: bbox(r.g) }))
      .filter(({ b }) => b[2] >= o[0] - R && b[0] <= o[0] + R && b[3] >= o[1] - R && b[1] <= o[1] + R)
      .map(({ r, i }) => ({ id: i, name: r.n || r.c, cls: r.c, halfWidth: roadHalfWidth(r.c), g: r.g }));
  }, [plot, pending]);

  const plotBuildings = useMemo<PlotBuilding[]>(() => {
    if (!plot || !engineReady) return [];
    const ringSite = plot.ring.map((p) => {
      const [lon, lat] = toLonLat(plot.frame, p[0], p[1]);
      return toLocal(siteFrame, lon, lat);
    });
    const xs = ringSite.map((p) => p[0]);
    const ys = ringSite.map((p) => p[1]);
    const bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    const out: PlotBuilding[] = [];
    context.buildings.forEach((b, i) => {
      const bx = buildingBoxes[i];
      if (bx[2] < bb[0] || bx[0] > bb[2] || bx[3] < bb[1] || bx[1] > bb[3]) return;
      if (!(b.r.some((p) => pip(p, ringSite)) || ringSite.some((p) => pip(p, b.r)))) return;
      const part = intersection([{ outer: ringSite, holes: [] }], [{ outer: b.r, holes: [] }]);
      const c = b.r.reduce((s, p) => [s[0] + p[0] / b.r.length, s[1] + p[1] / b.r.length], [0, 0]);
      out.push({
        id: i,
        ring: b.r.map(([x, y]) => toFrame(plot.frame, x, y)),
        height: b.h,
        areaInside: multiArea(part),
        center: [siteFrame.lon0 + c[0] / siteFrame.kx, siteFrame.lat0 + c[1] / siteFrame.ky],
      });
    });
    return out;
  }, [plot, engineReady]);
  const keptBuildings = useMemo<KeptBuilding[]>(() => plotBuildings.filter((b) => keptIds.has(b.id)).map((b) => ({ id: b.id, ring: b.ring, height: b.height, areaInside: b.areaInside })), [plotBuildings, keptIds]);
  useEffect(() => {
    (window as unknown as { __plotBuildings?: PlotBuilding[] }).__plotBuildings = plotBuildings;
  }, [plotBuildings]);

  const scenario: ScenarioInput | null = useMemo(() => {
    if (!plot || !engineReady || !validity.ok) return null;
    const junctions = junctionsNear(plot.frame, plot.ring);
    const cleared = plotBuildings.filter((b) => !keptIds.has(b.id));
    return {
      plot: { ...plot, secondStreet, canals: canalSides },
      road: { ...road, gap: 0, junctions },
      transit,
      ...options,
      solidWalls: options.solidWalls,
      keptBuildings,
      clearedCount: cleared.length,
      clearedArea: cleared.reduce((s, b) => s + b.areaInside, 0),
    };
  }, [plot, road, options, engineReady, validity.ok, plotBuildings, keptIds, keptBuildings, secondStreet, canalSides, transit]);

  const envelope: Envelope | null = useMemo(() => (scenario ? computeEnvelope(scenario) : null), [scenario]);

  // Read by the browser smoke test to tell a paused evaluation from a missing one.
  useEffect(() => {
    (window as unknown as { __dragging?: boolean }).__dragging = dragging;
  }, [dragging]);

  useEffect(() => {
    if (!scenario) {
      setResult(null);
      return;
    }
    if (dragging) return;
    const t = window.setTimeout(() => setResult(evaluateScenario(scenario)), 40);
    return () => window.clearTimeout(t);
  }, [scenario, dragging]);

  useEffect(() => {
    if (result && !result.designs.some((d) => d.id === view.selected)) {
      setView((v) => ({ ...v, selected: (result.designs[0]?.id ?? 'none') as ViewState['selected'] }));
    }
  }, [result, view.selected]);


  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
      if (e.key === 'Enter' && drawing) finishDraw();
      if (e.key === 'Escape' && drawing) cancelDraw();
      if (e.key === 'Escape' && !drawing) setSelectedVertex(null);
      if (e.key === 'Escape' && view.orbit) setView((v) => ({ ...v, orbit: false }));
      // Backspace or Delete takes back the last corner while drawing, and the selected one afterwards.
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (drawing) {
          e.preventDefault();
          removeLastPoint();
        } else if (selectedVertex !== null) {
          e.preventDefault();
          deleteVertex(selectedVertex);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Street and canal detections go back to automatic whenever the plot itself is replaced.
  const resetOverrides = () => {
    setSecondOverride(null);
    setSecondWidth(null);
    setCanalOverride(null);
    setCanalWidth(null);
    setSelectedVertex(null);
  };

  // The 360° view starts turning on its own; it is for looking, so changing the plot leaves it first.
  const setOrbit = (on: boolean) => {
    if (on) setOrbitSpin(true);
    setView((v) => ({ ...v, orbit: on }));
  };
  const leaveOrbit = () => setView((v) => (v.orbit ? { ...v, orbit: false } : v));

  const startDraw = () => {
    previousPlot.current = plot;
    leaveOrbit();
    setActiveSavedId(null);
    setPlot(null);
    setKeptIds(new Set());
    resetOverrides();
    setPending(null);
    setResult(null);
    setDrawing(true);
    setNotice('Click the map to add corners.');
  };

  const cancelDraw = () => {
    setDrawing(false);
    setPending(null);
    setNotice(null);
    if (previousPlot.current) {
      setPlot(previousPlot.current);
      setFitToken((t) => t + 1);
    }
  };

  const finishDraw = () => {
    if (!pending || pending.ring.length < 3) {
      setNotice('Add at least three corners.');
      return;
    }
    const ring = ensureCCW(dedupeRing(pending.ring));
    const v = validateRing(ring);
    if (!v.ok) {
      setNotice(v.reason ?? 'This outline cannot be used.');
      return;
    }
    const zone = checkZone(ring, zoneIn(pending.frame), ZONE_INFO.toleranceM);
    if (zone.outsideArea > 0.5) {
      setNotice(
        zone.centroidInside
          ? `Part of this outline lies outside the ${ZONE_INFO.name} area, the one zone this tool covers. Finish drawing inside the shaded area.`
          : `This outline is outside the ${ZONE_INFO.name} area, the one zone this tool covers. Draw it inside the shaded area.`,
      );
      return;
    }
    const frontage = detectFrontage(ring, streetsNear(pending.frame, ring, 'roads'));
    setPlot({ ring, frame: pending.frame, frontEdge: frontage.street ? frontage.index : 0 });
    setKeptIds(new Set());
    resetOverrides();
    setPending(null);
    setDrawing(false);
    setActiveSavedId(null);
    setNotice(null);
    setFitToken((t) => t + 1);
  };

  const addPoint = (lng: number, lat: number) => {
    setPending((p) => {
      if (!p) {
        const frame = makeFrame(lng, lat);
        return { ring: [[0, 0]] as Ring, frame };
      }
      const pt = toLocal(p.frame, lng, lat);
      const last = p.ring[p.ring.length - 1];
      if (Math.hypot(last[0] - pt[0], last[1] - pt[1]) < 0.5) return p;
      return { ...p, ring: [...p.ring, pt] };
    });
  };

  const moveVertex = (i: number, lng: number, lat: number) => {
    setPlot((p) => {
      if (!p) return p;
      const ring = p.ring.map((q, k) => (k === i ? toLocal(p.frame, lng, lat) : q)) as Ring;
      return { ...p, ring };
    });
    setDragging(true);
  };

  // Takes back the last corner placed while drawing.
  const removeLastPoint = () => setPending((p) => (p && p.ring.length > 1 ? { ...p, ring: p.ring.slice(0, -1) } : p));

  const deleteVertex = (i: number) => {
    if (!plot) return;
    if (plot.ring.length <= 3) {
      setNotice('A plot needs three corners.');
      return;
    }
    setNotice(null);
    setSelectedVertex(null);
    setPlot((p) => {
      if (!p) return p;
      const n = p.ring.length;
      const ring = p.ring.filter((_, k) => k !== i) as Ring;
      let frontEdge = p.frontEdge;
      if (frontEdge === i) frontEdge = i === 0 ? n - 2 : i - 1;
      else if (frontEdge > i) frontEdge -= 1;
      return { ...p, ring, frontEdge };
    });
  };

  const loadPreset = (kind: PresetKind) => {
    const demo = demoPlot();
    const shapes: Record<string, Ring> = {
      demo: demo.ring,
      lshape: [[0, 0], [32, 0], [32, 22], [14, 22], [14, 40], [0, 40]],
      narrow: [[0, 0], [12, 0], [12, 50], [0, 50]],
      office: demo.ring,
      // East of the side lane that meets Soi Ram Inthra 62: frontage on the lane, the soi along the south edge.
      corner: [[40.5, 0], [64, 0], [64, 38], [40.5, 38]],
    };
    const a = demo.ring[0];
    const b = demo.ring[1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const u: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    const n: Pt = [-u[1], u[0]];
    // Presets are written along the street (x along the front edge, y back from it) and rotated into the plot frame.
    const ring = (shapes[kind] ?? demo.ring).map(([x, y]) => [a[0] + x * u[0] + y * n[0], a[1] + x * u[1] + y * n[1]] as Pt);
    let plot: PlotState = { ring, frame: demo.frame, frontEdge: kind === 'corner' ? 3 : 0 };
    let road: RoadState = defaultRoad;
    let options: Options = defaultOptions;
    if (kind === 'transit' || kind === 'canal') {
      // Plots elsewhere in the zone: a 7 m soi is assumed for both, as the street class suggests.
      const lonlat = kind === 'transit' ? TRANSIT_PLOT_LONLAT : CANAL_PLOT_LONLAT;
      const frame = makeFrame(lonlat[0][0], lonlat[0][1]);
      const r = ensureCCW(dedupeRing(lonlat.map(([lo, la]) => toLocal(frame, lo, la))));
      const frontage = detectFrontage(r, streetsNear(frame, r, 'roads'));
      plot = { ring: r, frame, frontEdge: frontage.street ? frontage.index : 0 };
      road = { width: 7, widthSource: 'assumed' };
      if (kind === 'transit') options = { ...defaultOptions, use: 'office', floorHeight: 3.6, parking: 'capacity' };
    } else if (kind === 'corner') road = { width: 5, widthSource: 'user' };
    if (kind === 'office') options = { ...defaultOptions, use: 'office', floorHeight: 3.6 };
    leaveOrbit();
    setActiveSavedId(null);
    setPlot(plot);
    setKeptIds(new Set());
    resetOverrides();
    setRoad(road);
    setPending(null);
    setDrawing(false);
    setNotice(null);
    setOptions(options);
    setFitToken((t) => t + 1);
  };

  const mapConflicts = useMemo<Conflict[]>(() => {
    const list: Conflict[] = [...(report?.conflicts ?? [])];
    if (plot && zoneReport && zoneReport.outsideArea > 0.5) {
      list.push({ kind: 'road', id: -1, name: 'zone', cls: '', depth: 0, area: zoneReport.outsideArea, poly: zoneReport.outside, centerlineInside: false });
    }
    return list;
  }, [report, plot, zoneReport]);
  const showClearance = !!plot && plotBuildings.length > 0 && view.show.clearMarks && !drawing && !dragging;
  const clearedBuildings = plotBuildings.filter((b) => !keptIds.has(b.id));

  const repairFront = () =>
    setPlot((p) => (p && report?.frontage ? { ...p, ring: repairFrontEdge(p.ring, p.frontEdge, report.frontage as Street) } : p));

  const insertVertex = (edge: number, lng: number, lat: number) => {
    setSelectedVertex(null);
    setPlot((p) => {
      if (!p) return p;
      const pt = toLocal(p.frame, lng, lat);
      const n = p.ring.length;
      const a = p.ring[edge];
      const b = p.ring[(edge + 1) % n];
      if (!a || !b) return p;
      const ring = [...p.ring.slice(0, edge + 1), pt, ...p.ring.slice(edge + 1)] as Ring;
      let frontEdge = p.frontEdge;
      if (frontEdge > edge) frontEdge += 1;
      else if (frontEdge === edge) {
        const first = Math.hypot(pt[0] - a[0], pt[1] - a[1]);
        const second = Math.hypot(b[0] - pt[0], b[1] - pt[1]);
        frontEdge = first >= second ? edge : edge + 1;
      }
      return { ...p, ring, frontEdge };
    });
  };

  const resetDemo = () => {
    leaveOrbit();
    setActiveSavedId(null);
    setPlot(demoPlot());
    setKeptIds(new Set());
    resetOverrides();
    setRoad(defaultRoad);
    setOptions(defaultOptions);
    setPending(null);
    setDrawing(false);
    setNotice(null);
    setFitToken((t) => t + 1);
  };

  // Saving the plot that came from a saved entry updates that entry; otherwise it adds one.
  const persistSaved = (next: SavedPlot[]): boolean => {
    setSaved(next);
    // The entry stays in the list for this session; the warning says it will not survive a reload.
    const ok = storeSaved(store, next);
    if (!ok) setNotice('This browser could not save the plot: its storage is full or blocked. It stays in the list for now, but not after a reload.');
    return ok;
  };
  const savePlot = (name: string | null) => {
    if (!plot || drawing || !validity.ok) return;
    const existing = saved.find((s) => s.id === activeSavedId) ?? null;
    if (!existing && saved.length >= MAX_SAVED) {
      setNotice(`${MAX_SAVED} saved plots is the most this browser keeps. Delete one first.`);
      return;
    }
    const entry = toSaved(
      { plot, road, options, kept: [...keptIds], release: context.release, second: { on: secondEnabled, width: secondWidth }, canal: { on: canalEnabled, width: canalWidth } },
      name ?? existing?.name ?? defaultName(saved),
      existing?.id,
    );
    const stored = persistSaved(upsertSaved(saved, entry));
    setActiveSavedId(entry.id);
    if (stored) setNotice(null);
  };
  const openSaved = (id: string) => {
    const entry = saved.find((s) => s.id === id);
    if (!entry) return;
    const r = fromSaved(entry, context.release, defaultOptions);
    leaveOrbit();
    setPlot(r.plot);
    setRoad(r.road);
    setOptions(r.options);
    setKeptIds(new Set(r.kept));
    setSecondOverride(r.second.on);
    setSecondWidth(r.second.width);
    setCanalOverride(r.canal.on);
    setCanalWidth(r.canal.width);
    setSelectedVertex(null);
    setPending(null);
    setDrawing(false);
    setActiveSavedId(id);
    setNotice(r.keptDropped ? 'The map data has changed since this plot was saved, so its kept buildings were not restored.' : null);
    setFitToken((t) => t + 1);
  };
  const deleteSaved = (id: string) => {
    persistSaved(saved.filter((s) => s.id !== id));
    if (activeSavedId === id) setActiveSavedId(null);
  };
  // The other saved plots are outlined on the map; the active one is drawn in full.
  const savedOutlines = useMemo(() => saved.filter((s) => s.id !== activeSavedId).map((s) => ({ id: s.id, name: s.name, lonlat: s.lonlat })), [saved, activeSavedId]);

  const selected: Design | null = result?.designs.find((d) => d.id === view.selected) ?? null;

  return (
    <div className={`app${view.orbit ? ' orbiting' : ''}${panels.left ? '' : ' fold-left'}${panels.right ? '' : ' fold-right'}`}>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark" />
          <div>
            <h1>
              Plotform <span className="brand-what">3D build-envelope mapper</span>
            </h1>
            <p>
              {SITE.area} · {SITE.road} · Zone <b>{SITE.zone}</b>
            </p>
          </div>
        </div>
        <div className="topbar-right">
          <span className="tag">Concept-stage check · not a permit review</span>
        </div>
      </header>
      <div className="workspace">
        <aside className="panel left">
          <InputPanel
            plot={plot}
            road={road}
            options={options}
            onRoad={setRoad}
            onOptions={setOptions}
            onDraw={startDraw}
            onReset={resetDemo}
            onPreset={loadPreset}
            drawing={drawing}
            onCancel={cancelDraw}
            onFinish={finishDraw}
            corner={
              secondCandidate
                ? { name: secondCandidate.name, edge: secondCandidate.edge, throughLot: !secondCandidate.adjacent, enabled: secondEnabled, width: secondWidth ?? secondCandidate.width, assumed: secondWidth === null }
                : null
            }
            onCornerToggle={(on) => setSecondOverride(on)}
            onCornerWidth={(w) => setSecondWidth(w)}
            canal={
              canalEdges.length
                ? { names: [...new Set(canalEdges.map((c) => c.name))].join(' and '), edges: canalEdges.map((c) => c.edge), enabled: canalEnabled, width: canalWidth ?? canalEdges[0].width, assumed: canalWidth === null, mapped: canalEdges[0].mapped }
                : null
            }
            onCanalToggle={(on) => setCanalOverride(on)}
            onCanalWidth={(w) => setCanalWidth(w)}
            saved={saved}
            activeSavedId={activeSavedId}
            canSave={!!plot && !drawing && validity.ok}
            defaultName={defaultName(saved)}
            onSave={savePlot}
            onOpenSaved={openSaved}
            onDeleteSaved={deleteSaved}
            transit={transit}
            buildings={{ total: plotBuildings.length, kept: keptBuildings.length, clearedArea: plotBuildings.filter((b) => !keptIds.has(b.id)).reduce((t, b) => t + b.areaInside, 0) }}
          />
        </aside>
        <main className="stage">
          {!engineReady && <div className="loading">Loading geometry engine…</div>}
          <MapCanvas
            plot={plot}
            pending={pending}
            drawing={drawing}
            envelope={envelope}
            result={result}
            dragging={dragging}
            plotBuildings={plotBuildings}
            keptIds={[...keptIds]}
            keptExclusion={envelope?.exclusion ?? []}
            onToggleBuilding={(id) =>
              setKeptIds((k) => {
                const next = new Set(k);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            view={view}
            orbitSpin={orbitSpin}
            fitToken={fitToken}
            focus={focus}
            conflicts={mapConflicts}
            pendingConflict={pendingConflict}
            snapStreets={snapStreets}
            savedOutlines={savedOutlines}
            onAddPoint={addPoint}
            onFinishDraw={finishDraw}
            onCancelDraw={cancelDraw}
            onMoveVertex={moveVertex}
            onEndDrag={() => setDragging(false)}
            onDeleteVertex={deleteVertex}
            selectedVertex={selectedVertex}
            onSelectVertex={setSelectedVertex}
            onRemoveLastPoint={removeLastPoint}
            onSetFrontEdge={(i) => setPlot((p) => (p ? { ...p, frontEdge: i } : p))}
            onInsertVertex={insertVertex}
          />
          <button
            type="button"
            className="panel-toggle left"
            aria-label={panels.left ? 'Hide the input panel' : 'Show the input panel'}
            aria-expanded={panels.left}
            onClick={() => setPanels((p) => ({ ...p, left: !p.left }))}
          >
            <Chevron dir={panels.left ? 'left' : 'right'} />
          </button>
          <button
            type="button"
            className="panel-toggle right"
            aria-label={panels.right ? 'Hide the results panel' : 'Show the results panel'}
            aria-expanded={panels.right}
            onClick={() => setPanels((p) => ({ ...p, right: !p.right }))}
          >
            <Chevron dir={panels.right ? 'right' : 'left'} />
          </button>
          <StageTools view={view} onView={setView} onOrbit={setOrbit} canOrbit={!!plot && !drawing} />
          {view.orbit && (
            <div className="orbit-bar" role="group" aria-label="360° view">
              <span>360° view · {orbitSpin ? 'turning' : 'paused'}</span>
              <span className="orbit-help">Drag to turn · scroll to zoom · Esc to leave</span>
              <button className="btn small" onClick={() => setOrbitSpin(!orbitSpin)}>
                {orbitSpin ? 'Pause' : 'Resume'}
              </button>
              <button className="btn small" onClick={leaveOrbit}>
                Exit 360°
              </button>
            </div>
          )}
          <div className="map-notes">
          <div className="legend">
            <span><i className="sw envelope" />Allowed envelope</span>
            <span><i className="sw front" />Road setback</span>
            <span><i className="sw private" />Private setback</span>
            <span><i className="sw second" />Second street setback</span>
            <span><i className="sw canal" />Canal setback</span>
            <span><i className="sw chamfer" />Corner cut</span>
            <span><i className="sw zone" />Y.6-7 area (covered)</span>
            <span><i className="sw station" />Rapid-transit station</span>
            <span><i className="sw saved" />Saved plot</span>
            <span><i className="sw scheme" />Scheme</span>
            <span><i className="sw planting" />Planting</span>
            <span><i className="sw parking" />Parking</span>
          </div>
          {showClearance && (
            <div className="clearance-label" role="status">
              <b>{clearedBuildings.length}</b> to be cleared <span>· about {Math.round(clearedBuildings.reduce((t, b) => t + b.areaInside, 0))} m²</span>
              {keptBuildings.length ? (
                <>
                  {' · '}
                  <b className="kept">{keptBuildings.length}</b> kept
                </>
              ) : null}
            </div>
          )}
          {selected && (
            <div className="floors-label" role="status">
              <b>{selected.floors}</b> floor{selected.floors === 1 ? '' : 's'} <span>· Scheme {selected.id} · {selected.height.toFixed(1)} m{selected.feasible ? '' : ' · closest fit'}</span>
            </div>
          )}
          </div>
          {intro && (
            <div className="intro" onClick={() => setIntro(false)} role="dialog" aria-label="How to use">
              <div className="intro-card">
                <h2>What can be built on this plot?</h2>
                <ol>
                  <li><b>Shape the plot.</b> Drag its corners, or draw a new one. Click an edge to choose which side faces the road.</li>
                  <li><b>Set the inputs.</b> Road width, building type, parking and, if you want one, a floor limit. Rules, envelope and schemes update as you change them.</li>
                  <li><b>Read the result.</b> Compare Scheme A and B. Click any checklist row to see the rule, the numbers and the Thai source.</li>
                </ol>
                <p>The orange volume is where a building may go. Neighbour heights are estimates; this is a concept-stage check, not a permit review.</p>
                <button className="btn primary" onClick={() => setIntro(false)}>Start</button>
              </div>
            </div>
          )}
          <div className={`stage-hint ${drawing ? 'active' : ''}`}>
            {view.orbit
              ? 'Drag to turn · scroll to zoom · Esc to leave the 360° view'
              : drawing
                ? `${pending?.ring.length ?? 0} corner${(pending?.ring.length ?? 0) === 1 ? '' : 's'}. Click to add, right-click to undo, double-click or press Enter to finish, Esc to cancel.`
                : 'Drag corners to reshape · drag a + on an edge to add a corner · click an edge to set the frontage · right-click a corner to remove it, or click it and press Delete'}
          </div>
        </main>
        <aside className="panel right">
          <Metrics envelope={envelope} design={selected} result={result} plot={plot} />
          <Messages
            result={result}
            notice={notice}
            validity={validity}
            action={report?.fixable ? { label: 'Move front edge to the street boundary', run: repairFront } : null}
            noFrontage={!!report && report.conflicts.length === 0 && report.gap > FRONTAGE_SEARCH}
          />
          <DesignCards designs={result?.designs ?? []} selected={view.selected} compare={view.compare} onSelect={(id) => setView((v) => ({ ...v, selected: id }))} onCompare={(c) => setView((v) => ({ ...v, compare: c }))} dragging={dragging} />
          <Checklist design={selected} scenario={result?.checks ?? []} onFocus={(id) => setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }))} />
          <RulesList />
        </aside>
      </div>
    </div>
  );
}
