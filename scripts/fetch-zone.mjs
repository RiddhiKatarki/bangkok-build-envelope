// Builds src/data/zone.json: the outline of the Y.6-7 area (the one zone this tool covers),
// traced from the published Bangkok Comprehensive Plan B.E. 2556 land-use map (a georeferenced
// image hosted on ArcGIS Online). Requires `npm i --no-save jpeg-js`; the output is committed.
// Colour alone cannot separate Y.4, Y.5 and Y.6, which share the
// plan's orange, so the area is taken as the orange region containing the demo site, which carries
// the single label "ย.6-7". Boundary accuracy is the image's pixel size, about 16 m.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const jpeg = require('jpeg-js');
const clipper = await require('clipper2-wasm')({ locateFile: () => require.resolve('clipper2-wasm/dist/umd/clipper2z.wasm') });

const IMAGE = 'https://www.arcgis.com/sharing/rest/content/items/d89e41cd01c7417e9add3180b650611a/resources/media/920a02fa-8172-44b2-bb1f-103d43a484e2.jpeg';
// Georeference published with the image (web mercator metres per pixel and origin).
const KX = 16.278373475464523;
const KY = 16.165230730191862;
const X0 = 11164490.105845721;
const Y0 = 1576881.350917527;
const SITE = { lon: 100.6660422, lat: 13.82325 };
const LABEL_PX = [2551, 1397];

const toPx = (lon, lat) => [((lon * 111319.490793) - X0) / KX, (Y0 - Math.asinh(Math.tan((lat * Math.PI) / 180)) * 6378137) / KY];
const toLonLat = (x, y) => ({
  lon: (x * KX + X0) / 111319.490793,
  lat: (Math.atan(Math.sinh((Y0 - y * KY) / 6378137)) * 180) / Math.PI,
});

const image = jpeg.decode(Buffer.from(await (await fetch(IMAGE)).arrayBuffer()), { useTArray: true });
const { data: d, width: w, height: h } = image;
const orange = (x, y) => {
  const i = (y * w + x) * 4;
  const r = d[i];
  const g = d[i + 1];
  const b = d[i + 2];
  return r > 205 && g > 112 && g < 212 && b < 140 && r - b > 80;
};

// Exact orange, plus a one-pixel dilated copy so roads and label text do not cut the area apart.
const exact = new Uint8Array(w * h);
const dil = new Uint8Array(w * h);
for (let y = 1; y < h - 1; y++) {
  for (let x = 1; x < w - 1; x++) {
    exact[y * w + x] = orange(x, y) ? 1 : 0;
    let o = false;
    for (let dy = -1; dy <= 1 && !o; dy++) for (let dx = -1; dx <= 1; dx++) if (orange(x + dx, y + dy)) { o = true; break; }
    dil[y * w + x] = o ? 1 : 0;
  }
}
const [sx, sy] = toPx(SITE.lon, SITE.lat).map(Math.round);
if (!exact[sy * w + sx]) throw new Error('The demo site is not on the plan\'s residential orange; nothing to trace.');

// Flood fill on the dilated mask from the site pixel.
const seen = new Uint8Array(w * h);
const queue = [sy * w + sx];
seen[sy * w + sx] = 1;
const pixels = [];
while (queue.length) {
  const i = queue.pop();
  const x = i % w;
  const y = (i / w) | 0;
  if (exact[i]) pixels.push([x, y]);
  for (const j of [i - 1, i + 1, i - w, i + w, i - w - 1, i - w + 1, i + w - 1, i + w + 1]) if (dil[j] && !seen[j]) { seen[j] = 1; queue.push(j); }
}
console.log('orange pixels in the block:', pixels.length, '≈', ((pixels.length * KX * KY) / 1e6).toFixed(2), 'km²');

// Union the pixel squares, then close gaps of up to ~2 px (label text, thin roads) and simplify.
const SCALE = 1000;
const paths = new clipper.Paths64();
for (const [x, y] of pixels) {
  const p = clipper.MakePath64([x * SCALE, y * SCALE, (x + 1) * SCALE, y * SCALE, (x + 1) * SCALE, (y + 1) * SCALE, x * SCALE, (y + 1) * SCALE]);
  paths.push_back(p);
  p.delete();
}
let union = clipper.Union64(paths, new clipper.Paths64(), clipper.FillRule.NonZero);
paths.delete();
const grown = clipper.InflatePaths64(union, 1.6 * SCALE, clipper.JoinType.Round, clipper.EndType.Polygon);
union.delete();
const closed = clipper.InflatePaths64(grown, -1.6 * SCALE, clipper.JoinType.Round, clipper.EndType.Polygon);
grown.delete();
const simple = clipper.SimplifyPaths64(closed, 0.7 * SCALE, false);
closed.delete();

const rings = [];
for (let i = 0; i < simple.size(); i++) {
  const path = simple.get(i);
  const ring = [];
  for (let j = 0; j < path.size(); j++) {
    const pt = path.get(j);
    const ll = toLonLat(Number(pt.x) / SCALE, Number(pt.y) / SCALE);
    ring.push([+ll.lon.toFixed(6), +ll.lat.toFixed(6)]);
    pt.delete();
  }
  path.delete();
  if (ring.length >= 4) rings.push(ring);
}
simple.delete();
rings.sort((a, b) => b.length - a.length);
const outer = rings[0];
const holes = rings.slice(1).filter((r) => r.length > 8);
console.log('outline vertices:', outer.length, '| holes:', holes.length);

// Signed area in m² on a local metre grid to report the traced size.
const toM = ([lon, lat]) => [((lon - SITE.lon) * 111319.490793), (Math.asinh(Math.tan((lat * Math.PI) / 180)) - Math.asinh(Math.tan((SITE.lat * Math.PI) / 180))) * 6378137];
const areaM = (ring) => Math.abs(ring.map(toM).reduce((s, [x, y], i) => { const [u, v] = ring.map(toM)[(i + 1) % ring.length]; return s + x * v - u * y; }, 0)) / 2;
const label = toLonLat(LABEL_PX[0], LABEL_PX[1]);

const zone = {
  name: 'Y.6-7',
  source: 'Bangkok Comprehensive Plan B.E. 2556 (2013) land-use map, georeferenced image on ArcGIS Online (item d89e41cd01c7417e9add3180b650611a)',
  method: 'Orange region containing the demo site, which carries the single label ย.6-7; the plan uses one orange for Y.4, Y.5 and Y.6.',
  toleranceM: 16,
  tracedAreaM2: Math.round(areaM(outer) - holes.reduce((s, r) => s + areaM(r), 0)),
  label: { lon: +label.lon.toFixed(6), lat: +label.lat.toFixed(6) },
  geometry: { type: 'Polygon', coordinates: [outer, ...holes] },
};
mkdirSync(new URL('../src/data/', import.meta.url), { recursive: true });
writeFileSync(new URL('../src/data/zone.json', import.meta.url), JSON.stringify(zone));
console.log('traced area:', zone.tracedAreaM2.toLocaleString('en-US'), 'm² | label at', zone.label, '| wrote src/data/zone.json', (JSON.stringify(zone).length / 1024).toFixed(1), 'KB');
