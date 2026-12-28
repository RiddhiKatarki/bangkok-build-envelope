import * as maplibregl from 'maplibre-gl';
import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { EnvelopeLayer } from './EnvelopeLayer';
import { Handles } from './Handles';
import type { SchemePart } from './EnvelopeLayer';
import { buildStyle, LAYER_GROUPS } from './style';
import { OrbitController, ORBIT, orbitFit } from './orbit';
import { DEMO_CENTER } from '../data/site';
import { multiOutline, multiToFC, multiToFeature, platesToFC, ringToFeature, llOf } from './geojson';
import { leftNormal, toLocal, toLonLat, unit } from '../engine/geometry';
import { nearestSnap } from '../engine/conflicts';
import { context, siteFrame } from './context';
import { difference, union } from '../engine/clipper';
import { clipToFront, frontHalf } from '../engine/envelope';
import type { Conflict, Envelope, Frame, MultiPoly, Pt, Ring, ScenarioResult, Street } from '../engine/types';

export type LayerGroup = 'zone' | 'base' | 'context' | 'saved' | 'neighbors' | 'setbacks' | 'envelope' | 'designs' | 'works' | 'clearMarks';
export interface ViewState {
  mode: '3d' | 'top';
  satellite: boolean;
  show: Record<LayerGroup, boolean>;
  selected: 'A' | 'B' | 'none';
  compare: boolean;
  /** Draw the selected scheme opaque, with a band at every floor, instead of see-through. */
  solid: boolean;
  /** The 360° view: the stage takes the full width and the camera turns around the plot. */
  orbit: boolean;
}
export interface PlotState {
  ring: Ring;
  frame: Frame;
  frontEdge: number;
}

interface Props {
  plot: PlotState | null;
  pending: { ring: Ring; frame: Frame } | null;
  drawing: boolean;
  envelope: Envelope | null;
  result: ScenarioResult | null;
  dragging: boolean;
  plotBuildings: { id: number; areaInside: number; center: [number, number] }[];
  keptIds: number[];
  keptExclusion: MultiPoly;
  onToggleBuilding: (id: number) => void;
  view: ViewState;
  /** Whether the 360° view should turn on its own when nothing is touching it. */
  orbitSpin: boolean;
  fitToken: number;
  conflicts: Conflict[];
  pendingConflict: boolean;
  snapStreets: Street[];
  /** Plots saved in this browser other than the active one, drawn as outlines. */
  savedOutlines: { id: string; name: string; lonlat: [number, number][] }[];
  focus: { id: string; n: number } | null;
  onAddPoint: (lng: number, lat: number) => void;
  onFinishDraw: () => void;
  onCancelDraw: () => void;
  onMoveVertex: (i: number, lng: number, lat: number) => void;
  onEndDrag: () => void;
  onDeleteVertex: (i: number) => void;
  selectedVertex: number | null;
  onSelectVertex: (i: number | null) => void;
  onRemoveLastPoint: () => void;
  onSetFrontEdge: (i: number) => void;
  onInsertVertex: (edge: number, lng: number, lat: number) => void;
}

const EMPTY = { type: 'FeatureCollection', features: [] };

export function MapCanvas(props: Props) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const envelopeLayer = useRef(new EnvelopeLayer());
  const propsRef = useRef(props);
  propsRef.current = props;
  const handles = useRef<Handles | null>(null);
  const nav = useRef<maplibregl.NavigationControl | null>(null);
  const orbit = useRef<OrbitController | null>(null);
  const layerOnTop = useRef(false);
  const snapPoint = useRef<{ lng: number; lat: number } | null>(null);
  const [ready, setReady] = useState(false);
  const { plot, pending, drawing, envelope, result, dragging, plotBuildings, keptIds, keptExclusion, view, orbitSpin, fitToken, focus, conflicts, pendingConflict, savedOutlines } = props;

  useEffect(() => {
    const map = new maplibregl.Map({
      container: container.current!,
      style: buildStyle(false),
      center: DEMO_CENTER,
      zoom: 16.6,
      pitch: 52,
      bearing: -12,
      canvasContextAttributes: { antialias: true },
      maxPitch: 72,
      attributionControl: {
        compact: false,
        customAttribution: `Buildings: Overture Maps ${context.release.slice(0, 7)} (Google Open Buildings, Microsoft, OpenStreetMap contributors), heights estimated · Streets, canals and stations: © OpenStreetMap contributors`,
      },
    });
    nav.current = new maplibregl.NavigationControl({ visualizePitch: true });
    map.addControl(nav.current, 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    map.doubleClickZoom.disable();
    map.on('load', () => {
      const hatch = document.createElement('canvas');
      hatch.width = 16;
      hatch.height = 16;
      const g = hatch.getContext('2d');
      if (g) {
        g.strokeStyle = 'rgba(214, 69, 69, 0.9)';
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(-4, 20);
        g.lineTo(20, -4);
        g.moveTo(-4, 4);
        g.lineTo(4, -4);
        g.moveTo(12, 20);
        g.lineTo(20, 12);
        g.stroke();
      }
      try {
        map.addImage('hatch-red', { width: 16, height: 16, data: g ? g.getImageData(0, 0, 16, 16).data : new Uint8Array(16 * 16 * 4) }, { pixelRatio: 2 });
      } catch {
        /* the solid fill below is the fallback */
      }
      map.addLayer(envelopeLayer.current, 'plot-fill');
      setReady(true);
    });

    // One click can hit several building layers at once, so toggling is handled in a single place.
    const buildingLayers = new Set(['cleared-buildings', 'kept-buildings', 'cleared-footprints']);
    map.on('click', (e) => {
      // The 360° view is for looking: no building is kept or cleared, no frontage chosen.
      if (propsRef.current.view.orbit) return;
      if (!propsRef.current.drawing) {
        propsRef.current.onSelectVertex(null);
        if (!map.getLayer('cleared-buildings')) return;
        const hit = map.queryRenderedFeatures(e.point, { layers: [...buildingLayers] })[0];
        const id = hit?.properties?.id;
        if (typeof id === 'number') propsRef.current.onToggleBuilding(id);
        return;
      }
      if ((e.originalEvent as MouseEvent).detail > 1) return;
      const ll = snapPoint.current ?? e.lngLat;
      propsRef.current.onAddPoint(ll.lng, ll.lat);
    });
    map.on('dblclick', (e) => {
      if (!propsRef.current.drawing) return;
      e.preventDefault();
      propsRef.current.onFinishDraw();
    });
    const clearSnap = () => {
      snapPoint.current = null;
      (map.getSource('snap') as GeoJSONSource | undefined)?.setData(EMPTY);
    };
    map.on('mousemove', (e) => {
      if (!propsRef.current.drawing) {
        if (snapPoint.current) clearSnap();
        return;
      }
      const p = toLocal(siteFrame, e.lngLat.lng, e.lngLat.lat);
      const hit = nearestSnap(p, propsRef.current.snapStreets, 4);
      const source = map.getSource('snap') as GeoJSONSource | undefined;
      if (hit) {
        const [lng, lat] = toLonLat(siteFrame, hit.point[0], hit.point[1]);
        snapPoint.current = { lng, lat };
        source?.setData({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lng, lat] } }] });
      } else {
        snapPoint.current = null;
        source?.setData(EMPTY);
      }
    });
    map.on('mouseout', clearSnap);
    // While drawing, a right-click takes back the last corner.
    map.on('contextmenu', (e) => {
      e.preventDefault();
      if (propsRef.current.drawing) propsRef.current.onRemoveLastPoint();
    });
    // One click can hit several building layers at once, so toggling is handled in a single place.
    for (const layer of buildingLayers) {
      map.on('mousemove', layer, () => {
        if (!propsRef.current.view.orbit) map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', layer, () => {
        map.getCanvas().style.cursor = propsRef.current.drawing ? 'crosshair' : '';
      });
    }
    map.on('click', 'edge-hit', (e) => {
      if (propsRef.current.drawing || propsRef.current.view.orbit) return;
      // A click on a building keeps or clears it; it must not also change the frontage.
      if (map.getLayer('cleared-buildings') && map.queryRenderedFeatures(e.point, { layers: [...buildingLayers] }).length) return;
      const i = e.features?.[0]?.properties?.i;
      if (typeof i !== 'number') return;
      propsRef.current.onSetFrontEdge(i);
    });
    let hoveredEdge: number | null = null;
    map.on('mousemove', 'edge-hit', (e) => {
      if (propsRef.current.view.orbit) return;
      map.getCanvas().style.cursor = propsRef.current.drawing ? 'crosshair' : 'pointer';
      const i = e.features?.[0]?.properties?.i;
      if (typeof i === 'number' && i !== hoveredEdge) {
        if (hoveredEdge !== null) map.setFeatureState({ source: 'edge-hit', id: hoveredEdge }, { hover: false });
        hoveredEdge = i;
        map.setFeatureState({ source: 'edge-hit', id: i }, { hover: true });
      }
    });
    map.on('mouseleave', 'edge-hit', () => {
      map.getCanvas().style.cursor = '';
      if (hoveredEdge !== null) map.setFeatureState({ source: 'edge-hit', id: hoveredEdge }, { hover: false });
      hoveredEdge = null;
    });
    map.on('mousemove', () => {
      if (map.getCanvas().style.cursor !== 'pointer') map.getCanvas().style.cursor = propsRef.current.drawing ? 'crosshair' : propsRef.current.view.orbit ? 'grab' : '';
    });
    mapRef.current = map;
    (window as unknown as { __map?: MLMap }).__map = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const src = (id: string): GeoJSONSource | undefined => (mapRef.current?.getSource(id) as GeoJSONSource | undefined) ?? undefined;

  // Corners and + marks are page elements above the map; the map itself never sees their presses.
  useEffect(() => {
    if (!ready) return;
    const handlesLayer = new Handles(mapRef.current!, {
      move: (i, lng, lat) => propsRef.current.onMoveVertex(i, lng, lat),
      endDrag: () => propsRef.current.onEndDrag(),
      remove: (i) => propsRef.current.onDeleteVertex(i),
      select: (i) => propsRef.current.onSelectVertex(i),
      insert: (edge, lng, lat) => propsRef.current.onInsertVertex(edge, lng, lat),
      snap: (lng, lat, maxDist) => {
        const hit = nearestSnap(toLocal(siteFrame, lng, lat), propsRef.current.snapStreets, maxDist);
        return hit ? toLonLat(siteFrame, hit.point[0], hit.point[1]) : [lng, lat];
      },
    });
    handles.current = handlesLayer;
    return () => {
      handlesLayer.destroy();
      handles.current = null;
    };
  }, [ready]);

  // Keeps the last finished plot so the handles can be hidden, not dropped, while a new one is drawn.
  const lastPlot = useRef<PlotState | null>(null);
  useEffect(() => {
    if (plot) lastPlot.current = plot;
  }, [plot]);
  useEffect(() => {
    if (!ready || !handles.current || !lastPlot.current) return;
    handles.current.setPlot(lastPlot.current.frame, lastPlot.current.ring, !!plot && !drawing && !view.orbit, propsRef.current.selectedVertex);
  }, [plot, drawing, view.orbit, ready, props.selectedVertex]);

  useEffect(() => {
    if (!ready) return;
    const ll = plot ? llOf(plot.frame) : null;
    if (plot && ll) {
      src('plot')?.setData(multiToFC(plot.frame, [{ outer: plot.ring, holes: [] }]));
      const n = plot.ring.length;
      const b = plot.ring[(plot.frontEdge + 1) % n];
      src('front-edge')?.setData(ringToFeature(plot.frame, [plot.ring[plot.frontEdge], b], {}, false));
      const hits = [];
      for (let i = 0; i < n; i++) {
        const a = plot.ring[i];
        const c = plot.ring[(i + 1) % n];
        const u = unit(a, c);
        const m = leftNormal(a, c);
        const w = 1.6;
        const q: Ring = [
          [a[0] + m[0] * w, a[1] + m[1] * w],
          [c[0] + m[0] * w, c[1] + m[1] * w],
          [c[0] - m[0] * w, c[1] - m[1] * w],
          [a[0] - m[0] * w, a[1] - m[1] * w],
        ];
        hits.push(multiToFeature(plot.frame, [{ outer: q, holes: [] }], { i }));
      }
      src('edge-hit')?.setData({ type: 'FeatureCollection', features: hits.filter(Boolean) });
    } else {
      src('plot')?.setData(EMPTY);
      src('front-edge')?.setData(EMPTY);
      src('canal-edge')?.setData(EMPTY);
      src('edge-hit')?.setData(EMPTY);
    }
    if (drawing && pending && pending.ring.length) {
      const r = pending.ring.length >= 3 ? [...pending.ring, pending.ring[0]] : pending.ring;
      const line = ringToFeature(pending.frame, r, { conflict: pendingConflict ? 1 : 0 }, false);
      const pts = pending.ring.map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: llOf(pending.frame)(p) } }));
      src('pending')?.setData({ type: 'FeatureCollection', features: [line, ...pts] });
    } else {
      src('pending')?.setData(EMPTY);
    }
  }, [plot, pending, drawing, pendingConflict, ready]);

  useEffect(() => {
    if (!ready) return;
    const frame = plot?.frame;
    const features = frame ? conflicts.flatMap((c) => {
      const f = multiToFeature(frame, c.poly, { kind: 'conflict' });
      return f ? [f] : [];
    }) : [];
    src('conflict')?.setData({ type: 'FeatureCollection', features });
  }, [conflicts, plot, ready]);

  useEffect(() => {
    if (!ready) return;
    src('saved-plots')?.setData({
      type: 'FeatureCollection',
      features: savedOutlines.map((s) => ({ type: 'Feature', id: s.id, properties: { id: s.id, name: s.name }, geometry: { type: 'Polygon', coordinates: [[...s.lonlat, s.lonlat[0]]] } })),
    });
  }, [savedOutlines, ready]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current!;
    if (envelope && plot) {
      const n = plot.ring.length;
      const fe = plot.frontEdge;
      const sFront = envelope.setbacks[fe]?.applied ?? 0;
      const plotPoly: MultiPoly = [{ outer: plot.ring, holes: [] }];
      const frontStrip = sFront > 0 ? difference(plotPoly, frontHalf(plot.ring, fe, sFront)) : [];
      const second = envelope.second;
      const secondStrip = second ? difference(difference(plotPoly, frontHalf(plot.ring, second.edge, second.applied)), frontStrip) : [];
      const chamfer = envelope.corner?.chamfer.length ? difference(difference(envelope.corner.chamfer, frontStrip), secondStrip) : [];
      // Each canal edge gets its own strip; where it meets a private boundary the canal colour wins.
      const canalEdges = envelope.setbacks.filter((s) => s.type === 'canal');
      let canalStrips: MultiPoly = [];
      for (const s of canalEdges) {
        const strip = difference(difference(difference(plotPoly, frontHalf(plot.ring, s.index, s.applied)), frontStrip), union(secondStrip, chamfer));
        canalStrips = union(canalStrips, strip);
      }
      const privateStrips = difference(difference(difference(difference(plotPoly, envelope.buildable), frontStrip), union(union(secondStrip, chamfer), canalStrips)), keptExclusion);
      const keptPoly = multiToFeature(plot.frame, keptExclusion, { kind: 'kept' });
      src('kept-exclusion')?.setData({ type: 'FeatureCollection', features: keptPoly ? [keptPoly] : [] });
      const f = multiToFeature(plot.frame, frontStrip, { kind: 'front' });
      const s = multiToFeature(plot.frame, secondStrip, { kind: 'second' });
      const c = multiToFeature(plot.frame, chamfer, { kind: 'chamfer' });
      const k = multiToFeature(plot.frame, canalStrips, { kind: 'canal' });
      const p = multiToFeature(plot.frame, privateStrips, { kind: 'private' });
      src('setbacks')?.setData({ type: 'FeatureCollection', features: [f, s, c, k, p].filter(Boolean) });
      if (second) {
        const n = plot.ring.length;
        src('second-edge')?.setData(ringToFeature(plot.frame, [plot.ring[second.edge], plot.ring[(second.edge + 1) % n]], {}, false));
      } else {
        src('second-edge')?.setData(EMPTY);
      }
      src('canal-edge')?.setData({ type: 'FeatureCollection', features: canalEdges.map((s) => ringToFeature(plot.frame, [plot.ring[s.index], plot.ring[(s.index + 1) % n]], {}, false)) });
      src('buildable')?.setData(multiToFC(plot.frame, envelope.buildable));
      const { width, gap, cap } = envelope.heightPlane;
      const sCap = cap / 2 - width - gap;
      const flat = sCap > sFront ? clipToFront(envelope.buildable, plot.ring, fe, sCap) : envelope.buildable;
      const ramp = sCap > sFront ? difference(envelope.buildable, flat) : [];
      envelopeLayer.current.setGeometry({
        flat,
        ramp,
        frame: plot.frame,
        front: { a: plot.ring[fe], b: plot.ring[(fe + 1) % n] },
        roadWidth: width,
        gap,
        cap,
      });
    } else {
      src('setbacks')?.setData(EMPTY);
      src('second-edge')?.setData(EMPTY);
      src('canal-edge')?.setData(EMPTY);
      src('buildable')?.setData(EMPTY);
      envelopeLayer.current.setGeometry(null);
    }
    map.triggerRepaint();
  }, [envelope, plot, keptExclusion, ready]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current!;
    const frame = plot?.frame;
    for (const id of ['A', 'B'] as const) {
      const d = result?.designs.find((x) => x.id === id) ?? null;
      const source = src(id === 'A' ? 'design-A' : 'design-B');
      if (!d || !frame) {
        source?.setData(EMPTY);
        continue;
      }
      const baseOutline = multiOutline(frame, d.base, { kind: 'base' }).features;
      source?.setData({ type: 'FeatureCollection', features: [...platesToFC(frame, d.plates, d.floorHeight).features, ...baseOutline] });
    }
    // In solid mode the 3D layer draws the scheme itself, floor by floor, with a line at the top of every floor.
    const floors = (id: 'A' | 'B'): SchemePart[] => {
      const d = result?.designs.find((x) => x.id === id);
      return d ? d.plates.map((p) => ({ poly: p.poly, base: p.top - d.floorHeight, top: p.top })) : [];
    };
    envelopeLayer.current.setScheme(view.solid && frame ? { frame, a: floors('A'), b: view.compare ? floors('B') : [] } : null);
    const sel = result?.designs.find((x) => x.id === view.selected) ?? null;
    const works: unknown[] = [];
    if (sel && frame) {
      if (sel.parking) {
        const paved = multiToFeature(frame, sel.parking.paved, { kind: 'paved' });
        if (paved) works.push(paved);
        for (const bay of sel.parking.bays) {
          const b = multiToFeature(frame, [{ outer: bay, holes: [] }], { kind: 'bay' });
          if (b) works.push(b);
        }
      }
      const planting = multiToFeature(frame, sel.planting, { kind: 'planting' });
      if (planting) works.push(planting);
    }
    src('works')?.setData({ type: 'FeatureCollection', features: works });
  }, [result, view.selected, view.solid, view.compare, dragging, plot, ready]);

  const clearance = useMemo(() => {
    const inside = plotBuildings.map((b) => b.id);
    const kept = keptIds.filter((id) => inside.includes(id));
    const cleared = plotBuildings.filter((b) => !kept.includes(b.id));
    return { inside, kept, cleared, area: cleared.reduce((t, b) => t + b.areaInside, 0) };
  }, [plotBuildings, keptIds]);
  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current!;
    map.setFilter('ctx-buildings', ['!', ['in', ['id'], ['literal', clearance.inside]]]);
    for (const layer of ['cleared-buildings', 'cleared-footprints', 'cleared-outline']) map.setFilter(layer, ['in', ['id'], ['literal', clearance.cleared.map((b) => b.id)]]);
    for (const layer of ['kept-buildings', 'kept-outline']) map.setFilter(layer, ['in', ['id'], ['literal', clearance.kept]]);
  }, [clearance, ready]);


  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current!;
    const designsOn = view.show.designs && view.selected !== 'none' && !dragging;
    const showB = view.compare && designsOn;
    for (const group of Object.keys(LAYER_GROUPS) as LayerGroup[]) {
      let on = view.show[group];
      if (group === 'designs') on = designsOn;
      for (const id of LAYER_GROUPS[group]) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    }
    // Solid reads as an architect's massing model: light opaque walls with a dark line at every floor, and no orange volume over it.
    map.setLayoutProperty('design-A-floors', 'visibility', designsOn && !view.solid ? 'visible' : 'none');
    map.setLayoutProperty('design-B-floors', 'visibility', showB && !view.solid ? 'visible' : 'none');
    map.setPaintProperty('design-A-floors', 'fill-extrusion-opacity', view.solid ? 1 : 0.96);
    map.setPaintProperty('design-A-floors', 'fill-extrusion-color', view.solid ? '#d8d2c4' : '#1d8a70');
    map.setPaintProperty('design-B-floors', 'fill-extrusion-color', view.solid ? '#c9d2dd' : '#5b6ee1');
    envelopeLayer.current.setVisible(view.show.envelope && !view.solid);
    envelopeLayer.current.setSchemeVisible(designsOn && view.solid);
    // The 3D layer sits under the plot markings normally, and on top while the scheme is solid so ground lines drawn
    // after MapLibre's own extrusions no longer run across its roof.
    if (layerOnTop.current !== view.solid) {
      layerOnTop.current = view.solid;
      map.moveLayer('envelope-3d', view.solid ? undefined : 'plot-fill');
    }
    envelopeLayer.current.setOpacity(view.selected === 'none' ? 1 : 0.55);
    // While a corner is being moved the red markings fade, so edges and + handles stay readable.
    map.setPaintProperty('cleared-buildings', 'fill-extrusion-opacity', dragging ? 0.12 : 0.5);
    map.setPaintProperty('cleared-footprints', 'fill-opacity', dragging ? 0.1 : 0.45);
    map.setPaintProperty('cleared-outline', 'line-opacity', dragging ? 0.25 : 1);

    map.setLayoutProperty('design-B-line', 'visibility', showB ? 'visible' : 'none');
    map.setLayoutProperty('satellite', 'visibility', view.satellite ? 'visible' : 'none');
    map.setPaintProperty('background', 'background-color', view.satellite ? '#1b1f24' : '#e9ebef');
    for (const id of ['landuse', 'water', 'canal-line']) map.setLayoutProperty(id, 'visibility', view.satellite ? 'none' : view.show.base ? 'visible' : 'none');
    for (const id of ['road-label', 'transit-label', 'transit-station']) map.setLayoutProperty(id, 'visibility', view.show.context ? 'visible' : 'none');
    map.triggerRepaint();
  }, [view, dragging, ready]);

  useEffect(() => {
    if (!ready || !focus) return;
    const map = mapRef.current!;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => timers.push(window.setTimeout(fn, ms));
    const paint = (layer: string, prop: string, value: unknown) => {
      if (map.getLayer(layer)) map.setPaintProperty(layer, prop as never, value as never);
    };
    const baseEnvelope = view.selected === 'none' ? 1 : 0.55;
    switch (focus.id) {
      case 'SET_ROAD':
        paint('setback-front', 'fill-opacity', 0.8);
        paint('setback-private', 'fill-opacity', 0.04);
        paint('setback-canal', 'fill-opacity', 0.08);
        later(() => { paint('setback-front', 'fill-opacity', 0.32); paint('setback-private', 'fill-opacity', 0.2); paint('setback-canal', 'fill-opacity', 0.42); }, 2200);
        break;
      case 'SET_PRIVATE':
        paint('setback-private', 'fill-opacity', 0.6);
        paint('setback-front', 'fill-opacity', 0.04);
        paint('setback-canal', 'fill-opacity', 0.08);
        later(() => { paint('setback-front', 'fill-opacity', 0.32); paint('setback-private', 'fill-opacity', 0.2); paint('setback-canal', 'fill-opacity', 0.42); }, 2200);
        break;
      case 'SET_CANAL':
        paint('setback-canal', 'fill-opacity', 0.9);
        paint('setback-front', 'fill-opacity', 0.04);
        paint('setback-private', 'fill-opacity', 0.04);
        later(() => { paint('setback-front', 'fill-opacity', 0.32); paint('setback-private', 'fill-opacity', 0.2); paint('setback-canal', 'fill-opacity', 0.42); }, 2200);
        break;
      case 'HEIGHT_ROAD':
        envelopeLayer.current.setOpacity(1);
        later(() => envelopeLayer.current.setOpacity(baseEnvelope), 2400);
        break;
      case 'PARK_COUNT':
      case 'PARK_ROAD':
      case 'DRIVE_JUNCTION':
        paint('bays-fill', 'fill-color', '#f08a2b');
        paint('paved', 'fill-opacity', 0.85);
        later(() => { paint('bays-fill', 'fill-color', '#e9ecef'); paint('paved', 'fill-opacity', 0.45); }, 2200);
        break;
      case 'PERMEABLE':
        paint('planting', 'fill-opacity', 0.95);
        later(() => paint('planting', 'fill-opacity', 0.55), 2200);
        break;
      case 'OPEN_LAND':
      case 'OPEN_PLATE':
        paint('planting', 'fill-opacity', 0.95);
        paint('paved', 'fill-opacity', 0.85);
        later(() => { paint('planting', 'fill-opacity', 0.55); paint('paved', 'fill-opacity', 0.45); }, 2200);
        break;
      default:
        paint('plot-line', 'line-color', '#f08a2b');
        later(() => paint('plot-line', 'line-color', '#111418'), 1600);
    }
    return () => {
      timers.forEach((t) => clearTimeout(t));
      paint('setback-front', 'fill-opacity', 0.32);
      paint('setback-private', 'fill-opacity', 0.2);
      paint('setback-canal', 'fill-opacity', 0.42);
      paint('bays-fill', 'fill-color', '#e9ecef');
      paint('paved', 'fill-opacity', 0.45);
      paint('planting', 'fill-opacity', 0.55);
      paint('plot-line', 'line-color', '#111418');
      envelopeLayer.current.setOpacity(baseEnvelope);
    };
  }, [focus, ready]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current!;
    map.easeTo(view.mode === 'top' ? { pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 500 } : { pitch: 52, bearing: -12, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 500 });
  }, [view.mode, ready]);

  useEffect(() => {
    if (!ready) return;
    const map = mapRef.current!;
    // A new plot is framed for editing; while the 360° view is on, its own framing stands.
    if (orbit.current) return;
    if (plot) {
      const xs = plot.ring.map((p) => p[0]);
      const ys = plot.ring.map((p) => p[1]);
      const pad = 24;
      const [w, s] = llOf(plot.frame)([Math.min(...xs) - pad, Math.min(...ys) - pad]);
      const [e, n] = llOf(plot.frame)([Math.max(...xs) + pad, Math.max(...ys) + pad]);
      map.fitBounds(
        [
          [w, s],
          [e, n],
        ],
        { padding: 110, duration: 700, maxZoom: 20.4 },
      );
    } else {
      map.easeTo({ center: DEMO_CENTER, zoom: 16.6, duration: 600 });
    }
  }, [fitToken, ready]);

  // The 360° view: the camera keeps the plot as its pivot. It saves the camera on the way in and eases back to it on the way out.
  useEffect(() => {
    if (!ready || !view.orbit) return;
    const map = mapRef.current!;
    const p = plot;
    if (!p) return;
    const saved = { center: map.getCenter(), zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
    map.resize();
    const box = map.getContainer().getBoundingClientRect();
    const cap = propsRef.current.envelope?.heightPlane.cap ?? 12;
    const fit = orbitFit(p.ring, p.frame, box.width, box.height, ORBIT.pitch, Math.max(3, cap));
    // While the orbit runs, the map's own gestures are off: the orbit takes the pointer and the wheel, and the
    // compass would flatten the tilt.
    const handlers = [map.dragPan, map.dragRotate, map.scrollZoom, map.keyboard, map.boxZoom];
    for (const h of handlers) h.disable();
    if (nav.current) map.removeControl(nav.current);
    const controller = new OrbitController(map, [fit.zoom - ORBIT.zoomOut, Math.min(fit.zoom + ORBIT.zoomIn, map.getMaxZoom())]);
    orbit.current = controller;
    controller.setSpin(orbitSpin);
    map.easeTo({ center: fit.center, zoom: fit.zoom, pitch: ORBIT.pitch, padding: { top: fit.paddingTop, bottom: fit.paddingBottom, left: 0, right: 0 }, duration: 700 });
    map.getCanvas().style.cursor = 'grab';
    // The turn starts once the camera has arrived: a jump would cut the ease short.
    map.once('moveend', () => {
      if (orbit.current === controller) controller.start();
    });
    return () => {
      controller.destroy();
      orbit.current = null;
      for (const h of handlers) h.enable();
      if (nav.current) map.addControl(nav.current, 'bottom-right');
      map.getCanvas().style.cursor = '';
      map.resize();
      map.easeTo({ ...saved, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 600 });
    };
  }, [view.orbit, ready]);

  useEffect(() => {
    orbit.current?.setSpin(orbitSpin);
  }, [orbitSpin]);

  return <div ref={container} className="map-canvas" />;
}
