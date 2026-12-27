// Builds src/data/context.json: real buildings, streets, canals, junctions and rapid-transit stations over the
// whole covered zone. Sources: Overture Maps buildings (Google + Microsoft + OSM footprints) and OpenStreetMap.
// Requires `npm i --no-save @duckdb/node-api` (not a project dependency).
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
// Origin of the metre grid. It stays at the demo site so nothing already written against it moves.
const CENTER = { lon: 100.6660422, lat: 13.82325 };
// Context is taken this far beyond the zone outline.
const MARGIN = 150;
// Stations are looked for further out: the plan waives road widths within 500 m of one.
const TRANSIT_MARGIN = 600;
const KX = 111320 * Math.cos((CENTER.lat * Math.PI) / 180);
const KY = 110574;
const toM = (lon, lat) => [Math.round((lon - CENTER.lon) * KX * 10) / 10, Math.round((lat - CENTER.lat) * KY * 10) / 10];
const r1 = (v) => Math.round(v * 10) / 10;

const zone = JSON.parse(readFileSync(new URL('../src/data/zone.json', import.meta.url), 'utf8'));
const zonePts = zone.geometry.coordinates.flat();
const zoneBox = [Math.min(...zonePts.map((p) => p[0])), Math.min(...zonePts.map((p) => p[1])), Math.max(...zonePts.map((p) => p[0])), Math.max(...zonePts.map((p) => p[1]))];
const W = zoneBox[0] - MARGIN / KX;
const E = zoneBox[2] + MARGIN / KX;
const S = zoneBox[1] - MARGIN / KY;
const N = zoneBox[3] + MARGIN / KY;
console.log('zone bbox', zoneBox.map((v) => v.toFixed(5)).join(','), 'data bbox', [W, S, E, N].map((v) => v.toFixed(5)).join(','));

let DuckDBInstance;
try {
  ({ DuckDBInstance } = require('@duckdb/node-api'));
} catch {
  console.error('Missing DuckDB. Run: npm i --no-save @duckdb/node-api');
  process.exit(1);
}

// 1. Overture buildings
const s3 = 'https://overturemaps-us-west-2.s3.amazonaws.com';
const listing = await (await fetch(`${s3}/?list-type=2&delimiter=/&prefix=release/`)).text();
const release = [...listing.matchAll(/<Prefix>release\/([^<]+)<\/Prefix>/g)].map((m) => m[1].replace(/\/$/, '')).filter((p) => /^20\d\d/.test(p)).sort().at(-1);
console.log('Overture release', release);
const conn = await (await DuckDBInstance.create(':memory:')).connect();
await conn.runAndReadAll("SET s3_region='us-west-2'");
const reader = await conn.runAndReadAll(`SELECT id, class, subtype, height, num_floors, to_json(sources) src, ST_AsGeoJSON(geometry) geom
  FROM read_parquet('s3://overturemaps-us-west-2/release/${release}/theme=buildings/type=building/*.parquet')
  WHERE bbox.xmin >= ${W} AND bbox.xmax <= ${E} AND bbox.ymin >= ${S} AND bbox.ymax <= ${N}`);
const rows = reader.getRowObjects();
console.log('Overture rows', rows.length);

const ringArea = (r) => Math.abs(r.reduce((s, [x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return s + x * v - u * y; }, 0)) / 2;
const estHeight = (area, cls, sub) => {
  if (cls === 'house') return 6.5;
  if (cls === 'apartments') return 18;
  if (cls === 'commercial' || sub === 'commercial') return 9;
  if (area < 45) return 3.5;
  if (area < 160) return 6;
  if (area < 400) return 7;
  return 9;
};
const sources = {};
const raw = [];
for (const r of rows) {
  const g = JSON.parse(r.geom);
  const outer = g.coordinates[0].map(([lon, lat]) => toM(lon, lat));
  if (outer.length < 3) continue;
  let src = [];
  try { src = JSON.parse(r.src).map((x) => x.dataset); } catch { src = []; }
  for (const s of src) sources[s] = (sources[s] ?? 0) + 1;
  const a = ringArea(outer);
  raw.push({ outer, area: a, h: r.height > 0 ? r.height : null, est: estHeight(a, r.class, r.subtype), cls: r.class, osm: src.includes('OpenStreetMap') });
}
console.log('sources', sources, 'with real heights', raw.filter((r) => r.h).length);

// 2. OpenStreetMap
const osm = await (await fetch(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${W},${S},${E},${N}`, { headers: { 'User-Agent': 'bangkok-build-envelope (zoning tool data extract)' } })).json();
if (!osm.elements) throw new Error('OpenStreetMap returned no data');
const nodes = new Map(osm.elements.filter((e) => e.type === 'node').map((e) => [e.id, e]));
const ways = osm.elements.filter((e) => e.type === 'way' && e.tags);
const geom = (w) => w.nodes.map((id) => nodes.get(id)).filter(Boolean).map((n) => toM(n.lon, n.lat));
const dedupe = (g) => g.filter((p, i) => i === 0 || Math.hypot(p[0] - g[i - 1][0], p[1] - g[i - 1][1]) > 0.05);
const skipHighway = new Set(['footway', 'path', 'cycleway', 'steps', 'track', 'corridor', 'bridleway', 'via_ferrata', 'rest_area', 'bus_stop', 'platform']);
const roads = [];
const waterLines = [];
const waterPolys = [];
const landuse = [];
for (const w of ways) {
  const t = w.tags;
  const g = dedupe(geom(w));
  if (g.length < 2) continue;
  if (t.highway && !skipHighway.has(t.highway)) {
    roads.push({ c: t.highway, n: t['name:en'] ?? t.name ?? '', l: t.tunnel ? 't' : t.bridge ? 'b' : '', g });
  } else if (t.waterway && !t.tunnel) {
    const width = parseFloat(t.width);
    waterLines.push({ c: t.waterway, n: t['name:en'] ?? t.name ?? '', w: width > 0 ? width : null, g });
  } else if (t.natural === 'water' || t.water === 'riverbank' || t.waterway === 'riverbank') {
    if (g.length >= 3) waterPolys.push(g);
  }
  const kind = t.landuse ?? t.leisure ?? t.natural ?? t.amenity;
  if (kind && g.length >= 3 && !t.building) {
    landuse.push({ t: `${t.landuse ? 'landuse' : t.leisure ? 'leisure' : t.amenity ? 'amenity' : 'natural'}=${kind}`, n: t['name:en'] ?? t.name ?? '', g });
  }
}

// A junction is where three or more road arms leave one node. Two ways that merely continue the same street
// share nodes too; counting arms keeps those split points out of the driveway-distance rule.
const arms = new Map();
const highwayWays = ways.filter((w) => w.tags.highway && !skipHighway.has(w.tags.highway));
for (const w of highwayWays) {
  for (let i = 0; i < w.nodes.length; i++) {
    const p = nodes.get(w.nodes[i]);
    for (const other of [w.nodes[i - 1], w.nodes[i + 1]]) {
      const q = nodes.get(other);
      if (!p || !q) continue;
      const l = Math.hypot(q.lon - p.lon, q.lat - p.lat) || 1;
      const list = arms.get(p.id) ?? [];
      list.push([(q.lon - p.lon) / l, (q.lat - p.lat) / l]);
      arms.set(p.id, list);
    }
  }
}
const junctions = [];
for (const [id, list] of arms) {
  if (list.length < 3) continue;
  const dirs = [];
  for (const a of list) if (!dirs.some((d) => d[0] * a[0] + d[1] * a[1] > Math.cos((30 * Math.PI) / 180))) dirs.push(a);
  if (dirs.length >= 3) junctions.push(toM(nodes.get(id).lon, nodes.get(id).lat));
}
junctions.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
console.log('OSM roads', roads.length, 'canals', waterLines.length, 'landuse', landuse.length, 'junctions', junctions.length);

// 3. Rapid-transit stations: open rail lines only (a bus stop or a station under construction does not count).
const TW = zoneBox[0] - TRANSIT_MARGIN / KX;
const TE = zoneBox[2] + TRANSIT_MARGIN / KX;
const TS = zoneBox[1] - TRANSIT_MARGIN / KY;
const TN = zoneBox[3] + TRANSIT_MARGIN / KY;
const bbox = `${TS},${TW},${TN},${TE}`;
const rail = (t) => !!t && !t.bus && t.highway !== 'bus_stop' && t.amenity !== 'bus_station' && (t.train === 'yes' || t.monorail === 'yes' || t.light_rail === 'yes' || t.subway === 'yes' || t.tram === 'yes' || t.railway === 'station' || t.railway === 'halt');
const stationPoint = (e) => (e.type === 'node' ? [e.lon, e.lat] : e.center ? [e.center.lon, e.center.lat] : null);
async function overpass(query) {
  for (const ep of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
    try {
      const r = await fetch(ep, { method: 'POST', headers: { 'User-Agent': 'bangkok-build-envelope (zoning tool data extract)' }, body: 'data=' + encodeURIComponent(query), signal: AbortSignal.timeout(90000) });
      if (!r.ok) continue;
      const j = await r.json();
      if (j.elements) return j.elements;
    } catch {
      /* try the next mirror */
    }
  }
  return null;
}
let stationElements = await overpass(`[out:json][timeout:60];
(
  node["railway"~"^(station|halt|stop)$"](${bbox});
  way["railway"~"^(station|halt)$"](${bbox});
  node["public_transport"="station"](${bbox});
  way["public_transport"="station"](${bbox});
);out center;`);
if (!stationElements) {
  // Route relations crossing the data bbox bring their stops along, so those are used when Overpass is unreachable.
  stationElements = osm.elements.filter((e) => e.type === 'node' && e.tags && (e.tags.railway === 'station' || e.tags.railway === 'halt' || e.tags.railway === 'stop' || e.tags.public_transport === 'station'));
  console.log('WARN Overpass unreachable: stations taken from the map extract only');
}
const stationNodes = stationElements.filter((e) => rail(e.tags) && stationPoint(e));
// Both directions of a line get their own stop node; merge them into one station per name.
const stations = [];
for (const e of stationNodes.sort((a, b) => (a.tags['name:en'] ?? a.tags.name ?? '').localeCompare(b.tags['name:en'] ?? b.tags.name ?? ''))) {
  const [lon, lat] = stationPoint(e);
  const name = e.tags['name:en'] ?? e.tags.name ?? 'Station';
  const near = stations.find((s) => s.name === name && Math.hypot((s.lon - lon) * KX, (s.lat - lat) * KY) < 150);
  if (near) {
    near.pts.push([lon, lat]);
    near.lon = near.pts.reduce((t, p) => t + p[0], 0) / near.pts.length;
    near.lat = near.pts.reduce((t, p) => t + p[1], 0) / near.pts.length;
  } else {
    stations.push({ name, lon, lat, pts: [[lon, lat]], ids: [e.id] });
  }
}
// The line a station belongs to comes from the route relations that list its stop nodes.
const lineOf = async (station) => {
  const routes = await overpass(`[out:json][timeout:60];node(${station.ids.join(',')});rel(bn)["route"~"^(train|monorail|light_rail|subway|tram)$"];out tags;`);
  const lines = (routes ?? []).map((r) => r.tags['name:en'] ?? r.tags.name ?? '').filter(Boolean).map((n) => n.replace(/\s*\(.*$/, ''));
  if (lines.length) return [...new Set(lines)].join(' / ');
  const node = stationNodes.find((e) => station.ids.includes(e.id));
  return node?.tags.network ?? 'rapid transit';
};
const transit = [];
for (const s of stations) transit.push({ id: s.ids[0], n: s.name, l: await lineOf(s), g: toM(s.lon, s.lat) });
transit.sort((a, b) => a.g[0] - b.g[0]);
console.log('transit stations', transit.length, transit.map((t) => `${t.n} (${t.l})`).join('; '));

// 4. Merge overlapping footprints from the three sources
const clipper = await require('clipper2-wasm')({ locateFile: () => require.resolve('clipper2-wasm/dist/umd/clipper2z.wasm') });
const SC = 1000;
const toPaths = (rings) => {
  const ps = new clipper.Paths64();
  for (const r of rings) {
    const p = clipper.MakePath64(r.flatMap(([x, y]) => [Math.round(x * SC), Math.round(y * SC)]));
    ps.push_back(p);
    p.delete();
  }
  return ps;
};
const fromPaths = (ps) => {
  const out = [];
  for (let i = 0; i < ps.size(); i++) {
    const p = ps.get(i);
    const ring = [];
    for (let j = 0; j < p.size(); j++) {
      const pt = p.get(j);
      ring.push([Number(pt.x) / SC, Number(pt.y) / SC]);
      pt.delete();
    }
    p.delete();
    out.push(ring);
  }
  ps.delete();
  return out;
};
const pip = (p, r) => { let c = false; for (let i = 0; i < r.length; i++) { const [x1, y1] = r[i]; const [x2, y2] = r[(i + 1) % r.length]; if (y1 > p[1] !== y2 > p[1] && p[0] < ((x2 - x1) * (p[1] - y1)) / (y2 - y1) + x1) c = !c; } return c; };
const t0 = performance.now();
let merged = fromPaths(clipper.Union64(toPaths(raw.map((r) => r.outer)), new clipper.Paths64(), clipper.FillRule.NonZero));
console.log('merged footprints', merged.length, 'in', (performance.now() - t0).toFixed(0), 'ms');
const heights = new Array(merged.length).fill(0);
const osmFlags = new Array(merged.length).fill(false);
const centroid = (r) => { let a = 0; let cx = 0; let cy = 0; for (let i = 0; i < r.length; i++) { const [x, y] = r[i]; const [u, v] = r[(i + 1) % r.length]; const f = x * v - u * y; a += f; cx += (x + u) * f; cy += (y + v) * f; } a /= 2; return a ? [cx / (6 * a), cy / (6 * a)] : r[0]; };
const [bx0, by0, bx1, by1] = [(W - CENTER.lon) * KX, (S - CENTER.lat) * KY, (E - CENTER.lon) * KX, (N - CENTER.lat) * KY];
merged = merged.filter((r) => ringArea(r) > 2);
const boxes = merged.map((r) => {
  const xs = r.map((p) => p[0]);
  const ys = r.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
});
for (const r of raw) {
  const c = centroid(r.outer);
  if (c[0] < bx0 || c[0] > bx1 || c[1] < by0 || c[1] > by1) continue;
  for (let i = 0; i < merged.length; i++) {
    const b = boxes[i];
    if (c[0] < b[0] || c[0] > b[2] || c[1] < b[1] || c[1] > b[3]) continue;
    if (pip(c, merged[i])) {
      heights[i] = Math.max(heights[i], r.h ?? r.est);
      osmFlags[i] ||= r.osm;
      break;
    }
  }
}
const buildings = merged.map((r, i) => ({ r: r.map(([x, y]) => [r1(x), r1(y)]), h: heights[i] || 3.5, o: osmFlags[i] }));
console.log('buildings written', buildings.length, 'sample heights', buildings.slice(0, 5).map((b) => b.h).join(','));

const out = {
  center: [CENTER.lon, CENTER.lat],
  extent: [W, S, E, N],
  marginM: MARGIN,
  generated: new Date().toISOString().slice(0, 10),
  release,
  junctions: junctions.map(([x, y]) => [r1(x), r1(y)]),
  transit,
  sources: {
    buildings: 'Overture Maps ' + release + ' buildings theme (Google Open Buildings, Microsoft ML Buildings, OpenStreetMap)',
    streets: '© OpenStreetMap contributors',
    heights: 'estimated from footprint size and type; no open height data exists for this area',
  },
  counts: { overtureRows: raw.length, mergedBuildings: buildings.length, roads: roads.length, junctions: junctions.length, stations: transit.length },
  buildings,
  roads: roads.map((r) => ({ c: r.c, n: r.n, l: r.l, g: r.g.map(([x, y]) => [r1(x), r1(y)]) })),
  canals: waterLines.map((r) => ({ n: r.n, ...(r.w ? { w: r.w } : {}), g: r.g.map(([x, y]) => [r1(x), r1(y)]) })),
  water: waterPolys.map((g) => g.map(([x, y]) => [r1(x), r1(y)])),
  landuse: landuse.map((l) => ({ t: l.t, n: l.n, g: l.g.map(([x, y]) => [r1(x), r1(y)]) })),
};
writeFileSync(new URL('../src/data/context.json', import.meta.url), JSON.stringify(out));
const size = (k) => (JSON.stringify(out[k]).length / 1024).toFixed(0);
console.log('wrote src/data/context.json', (JSON.stringify(out).length / 1024).toFixed(0), 'KB; buildings', size('buildings'), 'KB, roads', size('roads'), 'KB, landuse', size('landuse'), 'KB');
