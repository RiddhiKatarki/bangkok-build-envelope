// Builds src/data/context.json: real buildings, streets, canals and land use around the demo site.
// Sources: Overture Maps buildings (Google + Microsoft + OSM footprints) and OpenStreetMap.
// Requires `npm i --no-save @duckdb/node-api` (not a project dependency).
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const CENTER = { lon: 100.6660422, lat: 13.82325 };
const RADIUS = 650;
const FRONTAGE_WAY = (process.argv.find((a) => a.startsWith('--road=')) ?? '--road=186698761').split('=')[1];
const KX = 111320 * Math.cos((CENTER.lat * Math.PI) / 180);
const KY = 110574;
const toM = (lon, lat) => [Math.round((lon - CENTER.lon) * KX * 10) / 10, Math.round((lat - CENTER.lat) * KY * 10) / 10];
const W = CENTER.lon - RADIUS / KX;
const E = CENTER.lon + RADIUS / KX;
const S = CENTER.lat - RADIUS / KY;
const N = CENTER.lat + RADIUS / KY;
const r1 = (v) => Math.round(v * 10) / 10;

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
const osm = await (await fetch(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${W},${S},${E},${N}`)).json();
const nodes = new Map(osm.elements.filter((e) => e.type === 'node').map((e) => [e.id, e]));
const ways = osm.elements.filter((e) => e.type === 'way' && e.tags);
const geom = (w) => w.nodes.map((id) => nodes.get(id)).filter(Boolean).map((n) => toM(n.lon, n.lat));
const dedupe = (g) => g.filter((p, i) => i === 0 || Math.hypot(p[0] - g[i - 1][0], p[1] - g[i - 1][1]) > 0.05);
const skipHighway = new Set(['footway', 'path', 'cycleway', 'steps', 'track', 'corridor', 'bridleway', 'via_ferrata', 'rest_area', 'bus_stop', 'platform']);
const roads = [];
const waterLines = [];
const waterPolys = [];
const landuse = [];
const frontageNodes = new Set();
for (const w of ways) {
  const t = w.tags;
  const g = dedupe(geom(w));
  if (g.length < 2) continue;
  if (String(w.id) === String(FRONTAGE_WAY)) for (const id of w.nodes) frontageNodes.add(id);
  if (t.highway && !skipHighway.has(t.highway)) {
    roads.push({ c: t.highway, n: t['name:en'] ?? t.name ?? '', l: t.tunnel ? 't' : t.bridge ? 'b' : '', g });
  } else if (t.waterway && !t.tunnel) {
    waterLines.push({ c: t.waterway, n: t['name:en'] ?? t.name ?? '', g });
  } else if (t.natural === 'water' || t.water === 'riverbank' || t.waterway === 'riverbank') {
    if (g.length >= 3) waterPolys.push(g);
  }
  const kind = t.landuse ?? t.leisure ?? t.natural ?? t.amenity;
  if (kind && g.length >= 3 && !t.building) {
    landuse.push({ t: `${t.landuse ? 'landuse' : t.leisure ? 'leisure' : t.amenity ? 'amenity' : 'natural'}=${kind}`, n: t['name:en'] ?? t.name ?? '', g });
  }
}
const junctions = [];
for (const w of ways) {
  if (w.tags?.highway && String(w.id) !== String(FRONTAGE_WAY)) {
    for (const id of w.nodes) {
      if (frontageNodes.has(id)) {
        const n = nodes.get(id);
        if (n) junctions.push(toM(n.lon, n.lat));
      }
    }
  }
}
const frontage = ways.find((w) => String(w.id) === String(FRONTAGE_WAY));
console.log('OSM roads', roads.length, 'canals', waterLines.length, 'landuse', landuse.length, 'junctions', junctions.length);

// 3. Merge overlapping footprints from the three sources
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
const [bx0, by0, bx1, by1] = [-RADIUS, -RADIUS, RADIUS, RADIUS];
merged = merged.filter((r) => ringArea(r) > 2);
for (const r of raw) {
  const c = centroid(r.outer);
  if (c[0] < bx0 || c[0] > bx1 || c[1] < by0 || c[1] > by1) continue;
  for (let i = 0; i < merged.length; i++) {
    const b = merged[i];
    const xs = b.map((p) => p[0]);
    const ys = b.map((p) => p[1]);
    if (c[0] < Math.min(...xs) || c[0] > Math.max(...xs) || c[1] < Math.min(...ys) || c[1] > Math.max(...ys)) continue;
    if (pip(c, b)) {
      heights[i] = Math.max(heights[i], r.h ?? r.est);
      osmFlags[i] ||= r.osm;
      break;
    }
  }
}
const buildings = merged.map((r, i) => ({ r: r.map(([x, y]) => [r1(x), r1(y)]), h: heights[i] || 3.5, o: osmFlags[i] }));
const within = (d) => buildings.filter((b) => pip([0, 0], [[-d, -d], [d, -d], [d, d], [-d, d]]) && b.r.some(([x, y]) => Math.hypot(x, y) < d)).length;
console.log('buildings written', buildings.length, 'sample heights', buildings.slice(0, 5).map((b) => b.h).join(','));

const out = {
  center: [CENTER.lon, CENTER.lat],
  radius: RADIUS,
  generated: new Date().toISOString().slice(0, 10),
  release,
  frontage: { id: Number(FRONTAGE_WAY), name: frontage?.tags?.['name:en'] ?? frontage?.tags?.name ?? '', g: frontage ? dedupe(geom(frontage)).map(([x, y]) => [r1(x), r1(y)]) : [] },
  junctions: junctions.map(([x, y]) => [r1(x), r1(y)]),
  sources: { buildings: 'Overture Maps ' + release + ' buildings theme (Google Open Buildings, Microsoft ML Buildings, OpenStreetMap)', streets: '© OpenStreetMap contributors', heights: 'estimated from footprint size and type; no open height data exists for this area' },
  counts: { overtureRows: raw.length, mergedBuildings: buildings.length },
  buildings,
  roads: roads.map((r) => ({ c: r.c, n: r.n, l: r.l, g: r.g.map(([x, y]) => [r1(x), r1(y)]) })),
  canals: waterLines.map((r) => ({ n: r.n, g: r.g.map(([x, y]) => [r1(x), r1(y)]) })),
  water: waterPolys.map((g) => g.map(([x, y]) => [r1(x), r1(y)])),
  landuse: landuse.map((l) => ({ t: l.t, n: l.n, g: l.g.map(([x, y]) => [r1(x), r1(y)]) })),
};
writeFileSync(new URL('../src/data/context.json', import.meta.url), JSON.stringify(out));
console.log('wrote src/data/context.json', (JSON.stringify(out).length / 1024).toFixed(0), 'KB');
