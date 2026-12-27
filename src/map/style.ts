import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';
import { contextGeo, EMPTY_FC } from './context';

const M_PER_PX0 = 152010;
const widths: Record<string, number> = {
  motorway: 22,
  trunk: 22,
  motorway_link: 12,
  trunk_link: 12,
  primary: 18,
  primary_link: 11,
  secondary: 15,
  secondary_link: 10,
  tertiary: 12,
  tertiary_link: 9,
  residential: 7,
  unclassified: 7,
  living_street: 6,
  service: 4,
  road: 6,
  pedestrian: 5,
};
const expr = (e: unknown) => e as ExpressionSpecification;
const widthExpr: ExpressionSpecification = expr(['match', ['get', 'c'], ...Object.entries(widths).flatMap(([k, v]) => [k, v]), 5]);
const px = (e: ExpressionSpecification): ExpressionSpecification => expr(['interpolate', ['exponential', 2], ['zoom'], 12, ['/', ['*', e, 4096], M_PER_PX0], 21, ['/', ['*', e, 2097152], M_PER_PX0]]);
const major = expr(['match', ['get', 'c'], ['motorway', 'trunk', 'motorway_link', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link'], true, false]);
const named = expr(['match', ['get', 'c'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'residential', 'unclassified', 'living_street', 'road'], true, false]);
const minorLine = expr(['match', ['get', 'c'], ['service', 'pedestrian'], '#eceef1', '#fbfbfc']);

export const LAYER_GROUPS = {
  base: ['landuse', 'water', 'canal-line'],
  context: ['road-casing', 'road-line', 'road-label'],
  neighbors: ['ctx-buildings'],
  setbacks: ['setback-front', 'setback-private'],
  envelope: ['buildable-fill', 'buildable-line'],
  designs: ['design-B-floors', 'design-A-floors', 'design-B-line', 'design-A-line'],
  works: ['paved', 'planting', 'bays-fill', 'bays-line'],
  clearMarks: ['cleared-buildings', 'cleared-footprints', 'cleared-outline'],
};

export function buildStyle(satellite: boolean): StyleSpecification {
  return {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      satellite: {
        type: 'raster',
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        tileSize: 256,
        maxzoom: 19,
        attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
      },
      'ctx-landuse': { type: 'geojson', data: contextGeo.landuse as never },
      'ctx-water': { type: 'geojson', data: contextGeo.water as never },
      'ctx-canals': { type: 'geojson', data: contextGeo.canals as never },
      'ctx-roads': { type: 'geojson', data: contextGeo.roads as never },
      'ctx-buildings': { type: 'geojson', data: contextGeo.buildings as never, promoteId: 'id' },
      plot: { type: 'geojson', data: EMPTY_FC as never },
      conflict: { type: 'geojson', data: EMPTY_FC as never },
      snap: { type: 'geojson', data: EMPTY_FC as never },
      midpoints: { type: 'geojson', data: EMPTY_FC as never },
      'kept-exclusion': { type: 'geojson', data: EMPTY_FC as never },
      pending: { type: 'geojson', data: EMPTY_FC as never },
      vertices: { type: 'geojson', data: EMPTY_FC as never },
      'front-edge': { type: 'geojson', data: EMPTY_FC as never },
      'edge-hit': { type: 'geojson', data: EMPTY_FC as never },
      setbacks: { type: 'geojson', data: EMPTY_FC as never },
      buildable: { type: 'geojson', data: EMPTY_FC as never },
      'design-A': { type: 'geojson', data: EMPTY_FC as never },
      'design-B': { type: 'geojson', data: EMPTY_FC as never },
      works: { type: 'geojson', data: EMPTY_FC as never },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': satellite ? '#1b1f24' : '#e9ebef' } },
      { id: 'satellite', type: 'raster', source: 'satellite', layout: { visibility: satellite ? 'visible' : 'none' }, paint: { 'raster-opacity': 1, 'raster-fade-duration': 0 } },
      {
        id: 'landuse',
        type: 'fill',
        source: 'ctx-landuse',
        paint: {
          'fill-color': expr([
            'match',
            ['get', 't'],
            ['landuse=residential'],
            '#e2e4e9',
            ['landuse=commercial', 'landuse=retail'],
            '#e8e1e6',
            ['landuse=construction'],
            '#ebe4da',
            ['leisure=park', 'leisure=garden', 'leisure=pitch', 'natural=wood', 'natural=scrub', 'natural=grassland', 'landuse=grass'],
            '#d6e5d2',
            ['amenity=school', 'amenity=college', 'amenity=university'],
            '#e1ddec',
            '#e4e6ea',
          ]),
          'fill-opacity': 0.9,
        },
      },
      { id: 'water', type: 'fill', source: 'ctx-water', paint: { 'fill-color': '#c4d9e8', 'fill-opacity': 1 } },
      { id: 'canal-line', type: 'line', source: 'ctx-canals', paint: { 'line-color': '#aecfe4', 'line-width': px(expr(9)) } },
      {
        id: 'road-casing',
        type: 'line',
        source: 'ctx-roads',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['match', ['get', 'c'], ['service', 'pedestrian'], 'rgba(0,0,0,0)', satellite ? 'rgba(20,24,30,0.55)' : '#bfc4cc'], 'line-width': px(expr(['*', widthExpr, satellite ? 1.25 : 1.3])), 'line-opacity': ['case', ['==', ['get', 'l'], 't'], 0.3, 1] },
      },
      {
        id: 'road-line',
        type: 'line',
        source: 'ctx-roads',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': satellite ? 'rgba(255,255,255,0.85)' : minorLine, 'line-width': px(widthExpr), 'line-opacity': ['case', ['==', ['get', 'l'], 't'], 0.3, 1] },
      },
      {
        id: 'road-label',
        type: 'symbol',
        source: 'ctx-roads',
        filter: expr(['all', ['!', ['match', ['get', 'n'], '', true, false]], named, ['>=', ['zoom'], 14]]),
        layout: { 'symbol-placement': 'line', 'symbol-spacing': 220, 'text-field': ['get', 'n'], 'text-size': 11, 'text-font': ['Noto Sans Regular'], 'text-padding': 2 },
        paint: { 'text-color': satellite ? '#ffffff' : '#4a5160', 'text-halo-color': satellite ? 'rgba(0,0,0,0.7)' : 'rgba(255,255,255,0.85)', 'text-halo-width': 1.2 },
      },
      {
        id: 'ctx-buildings',
        type: 'fill-extrusion',
        source: 'ctx-buildings',
        paint: {
          'fill-extrusion-color': ['interpolate', ['linear'], ['get', 'h'], 0, '#cdd1d7', 6, '#bcc1c9', 9, '#a9aeb8', 18, '#8d939f', 30, '#707682'],
          'fill-extrusion-height': ['get', 'h'],
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': satellite ? 0.78 : 0.93,
          'fill-extrusion-vertical-gradient': true,
        },
      },
      { id: 'kept-exclusion', type: 'fill', source: 'kept-exclusion', paint: { 'fill-color': '#c2185b', 'fill-opacity': 0.16 } },
      { id: 'kept-exclusion-line', type: 'line', source: 'kept-exclusion', paint: { 'line-color': '#c2185b', 'line-width': 1.5, 'line-dasharray': [3, 2] } },
      { id: 'cleared-footprints', type: 'fill', source: 'ctx-buildings', filter: expr(['in', ['id'], ['literal', []]]), paint: { 'fill-pattern': 'hatch-red', 'fill-opacity': 0.8 } },
      { id: 'cleared-outline', type: 'line', source: 'ctx-buildings', filter: expr(['in', ['id'], ['literal', []]]), paint: { 'line-color': '#d64545', 'line-width': 2, 'line-dasharray': [2, 1.5] } },
      { id: 'kept-outline', type: 'line', source: 'ctx-buildings', filter: expr(['in', ['id'], ['literal', []]]), paint: { 'line-color': '#0d5c49', 'line-width': 2.5 } },
      { id: 'cleared-buildings', type: 'fill-extrusion', source: 'ctx-buildings', filter: expr(['in', ['id'], ['literal', []]]), paint: { 'fill-extrusion-color': '#d64545', 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.55, 'fill-extrusion-vertical-gradient': false } },
      { id: 'kept-buildings', type: 'fill-extrusion', source: 'ctx-buildings', filter: expr(['in', ['id'], ['literal', []]]), paint: { 'fill-extrusion-color': '#2f8f83', 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': 0, 'fill-extrusion-opacity': 0.98, 'fill-extrusion-vertical-gradient': true } },
      { id: 'setback-front', type: 'fill', source: 'setbacks', filter: ['==', ['get', 'kind'], 'front'], paint: { 'fill-color': '#f08a2b', 'fill-opacity': 0.32 } },
      { id: 'setback-private', type: 'fill', source: 'setbacks', filter: ['==', ['get', 'kind'], 'private'], paint: { 'fill-color': '#3b6fd6', 'fill-opacity': 0.2 } },
      { id: 'buildable-fill', type: 'fill', source: 'buildable', paint: { 'fill-color': '#f08a2b', 'fill-opacity': 0.14 } },
      { id: 'buildable-line', type: 'line', source: 'buildable', paint: { 'line-color': '#f08a2b', 'line-width': 2, 'line-dasharray': [3, 2] } },
      { id: 'paved', type: 'fill', source: 'works', filter: ['==', ['get', 'kind'], 'paved'], paint: { 'fill-color': '#7b828c', 'fill-opacity': 0.45 } },
      { id: 'planting', type: 'fill', source: 'works', filter: ['==', ['get', 'kind'], 'planting'], paint: { 'fill-color': '#3f9d5a', 'fill-opacity': 0.55 } },
      { id: 'bays-fill', type: 'fill', source: 'works', filter: ['==', ['get', 'kind'], 'bay'], paint: { 'fill-color': '#e9ecef', 'fill-opacity': 0.95 } },
      { id: 'bays-line', type: 'line', source: 'works', filter: ['==', ['get', 'kind'], 'bay'], paint: { 'line-color': '#3f454d', 'line-width': 1 } },
      {
        id: 'design-B-floors',
        type: 'fill-extrusion',
        source: 'design-B',
        filter: expr(['!=', ['get', 'kind'], 'base']),
        paint: { 'fill-extrusion-color': '#5b6ee1', 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': 0.42, 'fill-extrusion-vertical-gradient': true },
      },
      {
        id: 'design-A-floors',
        type: 'fill-extrusion',
        source: 'design-A',
        filter: expr(['!=', ['get', 'kind'], 'base']),
        paint: { 'fill-extrusion-color': '#1d8a70', 'fill-extrusion-base': ['get', 'base'], 'fill-extrusion-height': ['get', 'height'], 'fill-extrusion-opacity': 0.96, 'fill-extrusion-vertical-gradient': true },
      },
      { id: 'design-B-line', type: 'line', source: 'design-B', filter: expr(['==', ['get', 'kind'], 'base']), paint: { 'line-color': '#2d3aa3', 'line-width': 1.2 } },
      { id: 'design-A-line', type: 'line', source: 'design-A', filter: expr(['==', ['get', 'kind'], 'base']), paint: { 'line-color': '#0d5c49', 'line-width': 1.4 } },
      { id: 'conflict-fill', type: 'fill', source: 'conflict', paint: { 'fill-color': '#d64545', 'fill-opacity': 0.5 } },
      { id: 'conflict-line', type: 'line', source: 'conflict', paint: { 'line-color': '#a83232', 'line-width': 2 } },
      { id: 'pending-line', type: 'line', source: 'pending', paint: { 'line-color': ['case', ['==', ['get', 'conflict'], 1], '#d64545', '#111418'], 'line-width': 2, 'line-dasharray': [2, 2] } },
      { id: 'plot-fill', type: 'fill', source: 'plot', paint: { 'fill-color': '#ffffff', 'fill-opacity': 0.08 } },
      { id: 'plot-line', type: 'line', source: 'plot', paint: { 'line-color': '#111418', 'line-width': 2.5 } },
      { id: 'front-edge', type: 'line', source: 'front-edge', paint: { 'line-color': '#f08a2b', 'line-width': 6, 'line-opacity': 0.95 } },
      { id: 'edge-hit', type: 'fill', source: 'edge-hit', paint: { 'fill-color': '#f08a2b', 'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.35, 0.08] } },
      { id: 'plot-vertices', type: 'circle', source: 'vertices', paint: { 'circle-radius': 5.5, 'circle-color': '#ffffff', 'circle-stroke-color': '#111418', 'circle-stroke-width': 2 } },
      { id: 'midpoint-fallback', type: 'circle', source: 'midpoints', paint: { 'circle-radius': ['case', ['boolean', ['feature-state', 'hover'], false], 12, 9], 'circle-color': ['case', ['boolean', ['feature-state', 'hover'], false], '#f08a2b', '#ffffff'], 'circle-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.55, 0.75] } },
      { id: 'midpoint-handles', type: 'symbol', source: 'midpoints', layout: { 'icon-image': 'plus-handle', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': 1 } },
      { id: 'snap-marker', type: 'circle', source: 'snap', paint: { 'circle-radius': 7, 'circle-color': '#f08a2b', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2.5 } },
    ],
  };
}

export const SATELLITE = { id: 'satellite' };
export const MAJOR = major;
