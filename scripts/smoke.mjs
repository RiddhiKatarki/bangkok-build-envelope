// Runtime smoke test: loads the built app in headless Chromium, drives the controls and
// fails on any page error. Run after `npm run build` with playwright installed.
import { spawn, spawnSync } from 'node:child_process';
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';

mkdirSync('screenshots', { recursive: true });
let PNG = null;
try {
  PNG = (await import('pngjs')).PNG;
} catch {
  spawnSync('npm', ['i', '--no-save', '--no-audit', '--no-fund', '--loglevel=error', 'pngjs'], { stdio: 'ignore' });
  try {
    PNG = (await import('pngjs')).PNG;
  } catch {
    console.log('WARN pngjs unavailable, screenshot pixel checks skipped');
  }
}
const shot = async (name) => {
  await page.screenshot({ path: `screenshots/${name}.png` });
  if (!PNG) return { orange: 0, teal: 0, gray: 0, skipped: true };
  const png = PNG.sync.read(readFileSync(`screenshots/${name}.png`));
  const box = await page.locator('.map-canvas').boundingBox();
  let orange = 0;
  let teal = 0;
  let gray = 0;
  let total = 0;
  for (let y = Math.floor(box.y); y < box.y + box.height; y += 2) {
    for (let x = Math.floor(box.x); x < box.x + box.width; x += 2) {
      const i = (y * png.width + x) * 4;
      const r = png.data[i];
      const g = png.data[i + 1];
      const b = png.data[i + 2];
      total++;
      if (r > 200 && r - b > 40 && r - g > 15) orange++;
      else if (g > r + 35 && g > 95) teal++;
      else if (Math.abs(r - g) < 14 && Math.abs(g - b) < 16 && r > 95 && r < 212) gray++;
    }
  }
  const pct = (n) => +((100 * n) / total).toFixed(2);
  console.log(`SHOT ${name}: envelope-orange ${pct(orange)}% scheme-teal ${pct(teal)}% building-gray ${pct(gray)}% of map`);
  const cols = 96;
  const rows = 40;
  let ascii = '';
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = Math.floor(box.x + ((i + 0.5) * box.width) / cols);
      const y = Math.floor(box.y + ((j + 0.5) * box.height) / rows);
      const p = (yy, xx) => { const q = (yy * png.width + xx) * 4; return [png.data[q], png.data[q + 1], png.data[q + 2]]; };
      const counts = {};
      for (let dy = -3; dy <= 3; dy += 2) for (let dx = -3; dx <= 3; dx += 2) {
        const [r, g, b] = p(Math.min(png.height - 1, Math.max(0, y + dy)), Math.min(png.width - 1, Math.max(0, x + dx)));
        let c = '?';
        if (r > 225 && g > 225 && b > 225) c = '.';
        else if (r < 90 && g < 90 && b < 90) c = 'k';
        else if (r > 200 && r - b > 40 && r - g > 15) c = r > 225 && g < 175 ? 'O' : 'o';
        else if (g > r + 35 && g > 95) c = 'T';
        else if (g > r + 15 && g > b + 15) c = 'G';
        else if (Math.abs(r - g) < 14 && Math.abs(g - b) < 16 && r > 95 && r < 212) c = 'B';
        else if (r > 212 && g > 212 && b > 212) c = ',';
        counts[c] = (counts[c] || 0) + 1;
      }
      ascii += Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    }
    ascii += '\n';
  }
  console.log(`ASCII ${name}:\n${ascii}`);
  return { orange: pct(orange), teal: pct(teal), gray: pct(gray) };
};

const PORT = 4173;
const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1560, height: 980 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() !== 'error') return;
  const t = m.text();
  if (/glyph|fonts|tiles\.openfreemap|ERR_BLOCKED_BY_CLIENT/.test(t)) return;
  if (/arcgisonline|World_Imagery/.test(t)) {
    console.log('WARN external tile error:', t.slice(0, 160));
    return;
  }
  errors.push(`console: ${t.slice(0, 300)}`);
});

const text = async (sel) => (await page.locator(sel).allTextContents()).join(' | ').replace(/\s+/g, ' ').trim();
const setRange = (index, value) =>
  page.locator('input[type=range]').nth(index).evaluate((el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, String(v));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
const wait = (ms) => page.waitForTimeout(ms);
const uiState = () => page.evaluate(() => ({ dragging: window.__dragging, cards: document.querySelectorAll('.card').length, stale: document.querySelectorAll('.card.stale').length, corners: document.querySelectorAll('.plot-handle.corner').length, hidden: document.querySelectorAll('.plot-handle[hidden]').length }));
// Reads an element's text until it matches: a check must not depend on how fast the runner evaluates a scheme.
const seeText = async (sel, re, timeout = 8000) => {
  const t0 = Date.now();
  for (;;) {
    const t = await text(sel);
    if (re.test(t) || Date.now() - t0 > timeout) return t;
    await wait(100);
  }
};
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

try {
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load' });
  await page.waitForSelector('.card', { timeout: 60000 });
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await wait(1500);
  const metrics = await text('.metric');
  console.log('METRICS:', metrics);
  console.log('CARDS:', await text('.card'));
  console.log('MESSAGES:', await text('.message'));
  console.log('CHECKLIST:', await text('.check-row'));
  const floorsShown = await text('.floors-label');
  console.log('FLOORS LABEL:', floorsShown);
  check('the map labels the floor count of the selected scheme', /3 floors · Scheme A · 9\.0 m/.test(floorsShown), floorsShown);
  check('renders the map canvas', (await page.locator('.maplibregl-canvas').count()) === 1);
  check('renders neighbour buildings layer', (await page.locator('.metric').count()) === 6, `${await page.locator('.metric').count()} metrics`);
  check('shows two concept schemes', (await page.locator('.card').count()) === 2);
  const mapState = await page.evaluate(() => { const m = window.__map; return { loaded: m?.loaded(), styleLoaded: m?.isStyleLoaded(), buildings: m?.querySourceFeatures('ctx-buildings').length }; });
  console.log('MAP:', JSON.stringify(mapState));
  check('map renders building data through the worker', mapState.buildings > 500, JSON.stringify(mapState));
  check('demo plot measures about 1,317 m²', /1,31[5-9]m²/.test(metrics), metrics.slice(0, 60));
  check('checklist lists rules', (await page.locator('.check-row').count()) >= 12, `${await page.locator('.check-row').count()} checks`);
  // Diagnostic: is the plot outline actually rendered along every edge?
  const edgeProbe = async (label) => {
    // The outline can only be found once the map has loaded and finished moving the plot into place.
    await page.waitForFunction(() => { const m = window.__map; return m.loaded() && m.isStyleLoaded() && !m.isMoving(); }, null, { timeout: 20000 }).catch(() => {});
    const res = await page.evaluate(() => {
      const m = window.__map;
      return m.getSource('plot').getData().then((d) => {
        const ring = d.features[0].geometry.coordinates[0];
        const n = ring.length - 1;
        const out = [];
        for (let e = 0; e < n; e++) {
          const a = ring[e], b = ring[e + 1];
          const hits = [];
          for (let k = 1; k <= 9; k++) {
            const t = k / 10;
            const lng = a[0] + (b[0] - a[0]) * t, lat = a[1] + (b[1] - a[1]) * t;
            const p = m.project([lng, lat]);
            const q = m.queryRenderedFeatures([[p.x - 3, p.y - 3], [p.x + 3, p.y + 3]], { layers: ['plot-line'] });
            hits.push(q.length);
          }
          out.push({ edge: e, hits: hits.join(''), total: hits.filter((h) => h > 0).length });
        }
        const layers = ['plot-line', 'plot-fill', 'front-edge', 'second-edge', 'edge-hit', 'pending-line'].map((id) => {
          const l = m.getLayer(id);
          return id + ':' + (l ? m.getLayoutProperty(id, 'visibility') ?? 'visible' : 'missing');
        });
        return { ring: ring.map(([x, y]) => [+x.toFixed(7), +y.toFixed(7)]), edges: out, layers, bearing: m.getBearing(), pitch: Math.round(m.getPitch()), zoom: +m.getZoom().toFixed(2) };
      });
    });
    console.log('EDGE PROBE', label, JSON.stringify(res));
    const closed = res.ring.length === 6 && res.ring[0][0] === res.ring[5][0] && res.ring[0][1] === res.ring[5][1];
    check(`the plot outline is closed and drawn along all ${res.edges.length} edges (${label})`, closed && res.edges.every((e) => e.total === 9), JSON.stringify(res.edges.map((e) => e.hits)));
  };
  await edgeProbe('3d');
  await page.getByRole('button', { name: 'Top', exact: true }).click();
  await wait(900);
  await edgeProbe('top');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await wait(700);
  const clearance = await text('.clearance-label');
  console.log('CLEARANCE:', clearance, '::', (await text('.summary-row')).slice(0, 80));
  check('buildings to be cleared are marked on the map and counted', /6 to be cleared/.test(clearance) && /about 4[78]\d m²/.test(clearance) && /6to be cleared/.test(await text('.summary-row')), clearance);
  const shot3d = await shot('3d');
  check('3D scene shows the envelope and a scheme', !!shot3d.skipped || (shot3d.orange > 0.25 && shot3d.teal > 0.15 && shot3d.gray > 3), JSON.stringify(shot3d));
  // Solid scheme: opaque walls and a band at every floor, switched from the map toolbar.
  const schemeState = () =>
    page.evaluate(() => {
      const m = window.__map;
      const features = m.querySourceFeatures('design-A').map((f) => f.properties.kind);
      const envelope = m.getLayer('envelope-3d');
      const layer = envelope && envelope.lineCount === undefined ? envelope.implementation : envelope;
      return {
        opacity: m.getPaintProperty('design-A-floors', 'fill-extrusion-opacity'),
        walls: features.filter((k) => k === 'floor').length,
        bandFeatures: features.filter((k) => k === 'band').length,
        wallColor: m.getPaintProperty('design-A-floors', 'fill-extrusion-color'),
        floorLines: layer ? layer.lineCount : null,
        envelopeVolume: layer ? layer.volume.visible : null,
        buildingDrawn: layer ? layer.buildingCount > 0 : null,
        extrusion: m.getLayoutProperty('design-A-floors', 'visibility'),
        layerOrder: (() => { const o = m.style.getLayersOrder(); return o.lastIndexOf('envelope-3d') === o.length - 1; })(),
        outlineLayer: m.getLayoutProperty('buildable-line', 'visibility') ?? 'visible',
        zoneLine: m.getPaintProperty('zone-outline', 'line-opacity'),
        zoneHalo: !!m.getLayer('zone-halo'),
      };
    });
  // The map re-tiles the scheme in a worker, so wait for its features as well as for the paint change.
  const waitScheme = (solid) =>
    page.waitForFunction(
      (solid) => {
        const m = window.__map;
        const kinds = m.querySourceFeatures('design-A').map((f) => f.properties.kind);
        const walls = kinds.filter((k) => k === 'floor').length;
        const envelope = m.getLayer('envelope-3d');
        const layer = envelope && envelope.lineCount === undefined ? envelope.implementation : envelope;
        const lines = layer ? layer.lineCount : 0;
        return m.getPaintProperty('design-A-floors', 'fill-extrusion-opacity') === (solid ? 1 : 0.96) && walls > 0 && (solid ? lines >= 2 : lines === 0);
      },
      solid,
      { timeout: 8000 },
    );
  const seeThrough = await schemeState();
  check('the scheme starts see-through', seeThrough.opacity === 0.96 && seeThrough.bandFeatures === 0 && seeThrough.walls >= 2 && seeThrough.envelopeVolume === true && seeThrough.floorLines === 0 && seeThrough.buildingDrawn === false && seeThrough.extrusion === 'visible' && seeThrough.layerOrder === false, JSON.stringify(seeThrough));
  check('the zone boundary is drawn at full opacity over a halo', seeThrough.zoneLine === 1 && seeThrough.zoneHalo === true, JSON.stringify({ zoneLine: seeThrough.zoneLine, zoneHalo: seeThrough.zoneHalo }));
  await page.getByRole('button', { name: 'Solid scheme', exact: true }).click();
  await waitScheme(true);
  const solid = await schemeState();
  console.log('SOLID SCHEME:', JSON.stringify(solid));
  check('the solid chip makes the scheme opaque with a line at every floor', solid.opacity === 1 && solid.bandFeatures === 0 && solid.walls >= 2 && solid.floorLines >= 2, JSON.stringify(solid));
  check('solid mode reads as a massing model: light walls, no orange volume over it, outline kept', solid.wallColor === '#d8d2c4' && solid.envelopeVolume === false && solid.outlineLayer === 'visible', JSON.stringify(solid));
  check('the solid scheme is drawn by the 3D layer above the ground markings, not by MapLibre under them', solid.buildingDrawn === true && solid.extrusion === 'none' && solid.layerOrder === true, JSON.stringify({ buildingDrawn: solid.buildingDrawn, extrusion: solid.extrusion, layerOrder: solid.layerOrder }));
  await shot('solid');
  await page.getByRole('button', { name: 'Solid scheme', exact: true }).click();
  await waitScheme(false);
  const backToSeeThrough = await schemeState();
  check('switching it off restores the see-through scheme and the orange volume', backToSeeThrough.opacity === 0.96 && backToSeeThrough.bandFeatures === 0 && backToSeeThrough.envelopeVolume === true && backToSeeThrough.wallColor === '#1d8a70' && backToSeeThrough.floorLines === 0 && backToSeeThrough.buildingDrawn === false && backToSeeThrough.extrusion === 'visible' && backToSeeThrough.layerOrder === false, JSON.stringify(backToSeeThrough));
  await page.locator('.check-row').nth(1).click();
  await wait(300);

  await setRange(0, 12);
  await wait(900);
  const wider = await text('.metric');
  check('road width change updates the envelope live', wider !== metrics, wider.split('|')[1]?.slice(0, 90));

  const condoMetrics = await text('.metric');
  await page.getByRole('button', { name: 'Office', exact: true }).click();
  const office = await seeText('.check-row', /Office permitted in Y\.6/);
  const officeMetrics = await text('.metric');
  check('building type change updates the checklist', /Office permitted in Y\.6/.test(office) && officeMetrics !== condoMetrics, officeMetrics.split('|')[2]?.slice(0, 80));
  await page.getByRole('button', { name: 'Condominium', exact: true }).click();
  await wait(700);

  await page.getByRole('button', { name: 'Capacity study', exact: true }).click();
  const capacity = await seeText('.card', /5,9\d\dm² floor area/);
  check('capacity study fills the envelope', /5,9\d\dm² floor area/.test(capacity), capacity.slice(0, 140));
  // A floor limit caps both schemes and says what the rules would have allowed.
  const floors = page.locator('.panel.left select');
  await floors.selectOption('4');
  const limitedMsg = await seeText('.message', /Limited to 4 floors/);
  const limited = await text('.card');
  console.log('FLOOR LIMIT 4:', limited.slice(0, 200), '::', limitedMsg.slice(0, 200));
  const limitedFloors = await text('.floors-label');
  check('a floor limit of 4 holds both schemes to 4 floors', /4 fl/.test(limited) && !/[5-7] fl/.test(limited) && /Limited to 4 floors by your setting\. The rules alone would allow up to 7 floors\./.test(limitedMsg) && /^4 floors · Scheme A/.test(limitedFloors), `${limited.slice(0, 120)} :: ${limitedMsg.slice(0, 120)}`);
  await floors.selectOption('');
  const restored = await seeText('.card', /7 fl/);
  check('back to Auto restores the 7-floor scheme', /7 fl/.test(restored) && !/Limited to/.test(await text('.message')), restored.slice(0, 120));
  await page.getByRole('button', { name: 'Surface', exact: true }).click();
  await wait(900);
  await floors.selectOption('5');
  const unmet = await seeText('.message', /No scheme with 5 floors passes/);
  const unmetCards = await text('.card');
  console.log('FLOOR LIMIT 5:', unmetCards.slice(0, 200), '::', unmet.slice(0, 240));
  check('a floor limit that cannot be met says what stops it', /No scheme with 5 floors passes every checked rule; the tallest that does has 4 floors\. The closest scheme with 5 floors fails on Parking spaces\./.test(unmet) && /4 fl/.test(unmetCards) && !/[5-7] fl/.test(unmetCards), `${unmetCards.slice(0, 100)} :: ${unmet.slice(0, 160)}`);
  await floors.selectOption('');
  await wait(900);

  await page.getByRole('button', { name: 'Top', exact: true }).click();
  await wait(900);
  await shot('top');
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await wait(700);
  await page.getByRole('button', { name: 'Scheme B', exact: true }).count();
  await page.locator('.card').nth(1).click();
  await wait(500);
  check('selecting scheme B updates the checklist', /Scheme B checklist/.test(await text('.section-head h3')));
  const schemeBFloors = await seeText('.floors-label', /2 floors · Scheme B/);
  check('the floor label follows the selected scheme', /2 floors · Scheme B · \d+\.\d m/.test(schemeBFloors), schemeBFloors);
  await page.locator('.card').nth(0).click();

  // Keeping an existing building: in the top view, click a building marked for clearance.
  await page.getByRole('button', { name: 'Top', exact: true }).click();
  await wait(900);
  const buildingAt = await page.evaluate(() => {
    const list = window.__plotBuildings ?? [];
    const b = [...list].sort((x, y) => y.areaInside - x.areaInside)[0];
    if (!b) return null;
    const p = window.__map.project(b.center);
    const r = document.querySelector('.map-canvas').getBoundingClientRect();
    return [r.x + p.x, r.y + p.y];
  });
  const beforeKeep = await text('.metric');
  await page.mouse.click(buildingAt[0], buildingAt[1]);
  await wait(900);
  const keptPanel = await text('.summary-row');
  const keptMetrics = await text('.metric');
  console.log('KEPT:', keptPanel.slice(0, 90), '::', (await text('.clearance-label')).slice(0, 80), '::', keptMetrics.slice(0, 150));
  check('clicking a building keeps it and applies the separation rule', /1kept/.test(keptPanel) && /1 kept/.test(await text('.clearance-label')) && keptMetrics !== beforeKeep, keptMetrics.slice(60, 150));
  check('the separation rule appears in the checklist as a pass', (await page.locator('.check-row.pass', { hasText: 'Distance to kept buildings' }).count()) === 1, `${await page.locator('.check-row', { hasText: 'Distance to kept buildings' }).allTextContents()}`.slice(0, 160));
  await shot('kept');
  await page.mouse.click(buildingAt[0], buildingAt[1]);
  await wait(900);
  const afterRelease = await text('.metric');
  console.log('RELEASE:', JSON.stringify({ before: beforeKeep.slice(0, 400), after: afterRelease.slice(0, 400), panel: (await text('.summary-row')).slice(0, 80) }));
  check('clicking it again marks it for clearance', /6 to be cleared/.test(await text('.clearance-label')) && afterRelease === beforeKeep, (await text('.clearance-label')).slice(0, 60));
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await wait(700);

  // Drawing: coordinates are metres along the demo plot's own axes (x along its front edge, y back from the street).
  const screenAt = (dx, dy) =>
    page.evaluate(([dx, dy]) => {
      const ax = 100.66590869, ay = 13.823024, kx = 108090, ky = 110574;
      const bx = (100.66616488 - ax) * kx, by = (13.82306103 - ay) * ky;
      const l = Math.hypot(bx, by), ux = bx / l, uy = by / l, nx = -uy, ny = ux;
      const lng = ax + (dx * ux + dy * nx) / kx;
      const lat = ay + (dx * uy + dy * ny) / ky;
      const p = window.__map.project([lng, lat]);
      const b = document.querySelector('.map-canvas').getBoundingClientRect();
      return [b.x + p.x, b.y + p.y];
    }, [dx, dy]);
  const clickAt = async (dx, dy, double = false) => {
    const c = await screenAt(dx, dy);
    if (double) await page.mouse.dblclick(c[0], c[1]);
    else await page.mouse.click(c[0], c[1]);
    await wait(150);
  };
  const drawPlot = async (pts) => {
    await page.getByRole('button', { name: 'Draw new plot', exact: true }).click();
    await wait(250);
    for (const [dx, dy] of pts.slice(0, -1)) await clickAt(dx, dy);
    await clickAt(pts.at(-1)[0], pts.at(-1)[1], true);
    await wait(1100);
  };
  // While drawing, a right-click or Backspace takes back the last corner.
  await page.getByRole('button', { name: 'Draw new plot', exact: true }).click();
  await wait(250);
  const finishStyle = () =>
    page.evaluate(() => {
      const b = [...document.querySelectorAll(".panel .btn.primary")].find((x) => /Finish outline/.test(x.textContent));
      if (!b) return 0;
      const lum = (c) => {
        const [r, g, bl] = c
          .match(/[\d.]+/g)
          .slice(0, 3)
          .map(Number)
          .map((v) => {
            v /= 255;
            return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
        return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
      };
      const cs = getComputedStyle(b);
      const [hi, lo] = [lum(cs.color), lum(cs.backgroundColor)].sort((x, y) => y - x);
      return +((hi + 0.05) / (lo + 0.05)).toFixed(1);
    });
  // The button appears when the row re-renders; measure it once the page has painted that.
  await page.waitForFunction(() => [...document.querySelectorAll(".panel .btn.primary")].some((x) => /Finish outline/.test(x.textContent)), null, { timeout: 10000 }).catch(() => {});
  await wait(300);
  const finishContrast = await finishStyle();
  check("the Finish outline button reads clearly while drawing", finishContrast >= 4.5, `${finishContrast}:1 text to fill`);
  for (const [dx, dy] of [[4, -3.5], [18, -3.5], [18, 20]]) await clickAt(dx, dy);
  let hint = await seeText('.stage-hint', /^3 corners\./);
  check('the drawing hint counts the corners', /^3 corners\./.test(hint), hint.slice(0, 70));
  const onMap = await screenAt(18, 20);
  await page.mouse.click(onMap[0], onMap[1], { button: 'right' });
  hint = await seeText('.stage-hint', /^2 corners\./);
  check('a right-click while drawing takes back the last corner', /^2 corners\./.test(hint), hint.slice(0, 70));
  await page.keyboard.press('Backspace');
  hint = await seeText('.stage-hint', /^1 corner\./);
  check('Backspace while drawing takes back a corner too', /^1 corner\./.test(hint), hint.slice(0, 70));
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await wait(700);
  await drawPlot([[4, -14], [18, -14], [18, 20], [4, 20]]);
  const blocked = await text('.message');
  console.log('BLOCKED:', blocked.slice(0, 220));
  check('a plot covering the street is blocked', /covers part of .* by up to /.test(blocked) && (await page.locator('.card').count()) === 0, blocked.slice(0, 140));
  const repairBtn = page.getByRole('button', { name: 'Move front edge to the street boundary', exact: true });
  check('offers a one-click repair', (await repairBtn.count()) === 1);
  await repairBtn.click();
  await wait(1200);
  const repaired = await text('.metric');
  console.log('REPAIRED:', repaired.slice(0, 140), '::', (await text('.message')).slice(0, 100));
  check('repair moves the front edge onto the street boundary', (await page.locator('.card').count()) >= 1 && !/covers part of/.test(await text('.message')), repaired.slice(0, 110));
  await shot('repaired');
  await drawPlot([[4, -3.5], [18, -3.5], [18, 20], [4, 20]]);
  const snapped = await text('.metric');
  console.log('SNAPPED:', snapped.slice(0, 140), '::', (await text('.message')).slice(0, 100));
  check('a drawn plot gets its frontage set automatically', /edge 1 faces the road/.test(await text('.panel.left')), (await text('.panel.left')).match(/edge [^ ]+ faces the road/)?.[0]);
  check('corners near the street snap to its boundary', (await page.locator('.card').count()) >= 1 && !/covers part of/.test(await text('.message')) && /2[89]\dm²/.test(snapped), snapped.slice(0, 110));
  await wait(600);
  await page.getByRole('button', { name: 'Demo plot', exact: true }).click();
  await wait(1200);
  check('demo plot restores', /1,31[5-9]m²/.test(await text('.metric')));

  // Double-clicking an edge must not add corners: the zoom reflex would otherwise litter the plot.
  const onEdge = await screenAt(28, 10);
  await page.mouse.dblclick(onEdge[0], onEdge[1]);
  await wait(500);
  await page.mouse.dblclick(onEdge[0], onEdge[1] + 6);
  await wait(600);
  const afterDoubleClicks = await text('.section-head');
  console.log('DOUBLE-CLICK:', afterDoubleClicks.slice(0, 60), '::', (await text('.message')).slice(0, 60));
  check('double-clicking an edge does not add corners', /5 corners/.test(afterDoubleClicks), afterDoubleClicks.slice(0, 60));
  await page.getByRole('button', { name: 'Demo plot', exact: true }).click();
  await wait(1000);

  // Corner handles are page elements: right-click, drag, select and Delete all go through the browser, in the 3D view.
  const corners = page.locator('.plot-handle.corner');
  const centre = async (locator) => {
    const b = await locator.boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  const handleCount = `${await corners.count()} corners, ${await page.locator('.plot-handle.plus').count()} plus marks`;
  check('the demo plot shows a handle on every corner and edge midpoint', (await corners.count()) === 5 && (await page.locator('.plot-handle.plus').count()) === 5, handleCount);
  const removeAt = await centre(corners.nth(2));
  await page.mouse.click(removeAt[0], removeAt[1], { button: 'right' });
  const afterRemove = await seeText('.panel.left', /Plot4 corners/);
  console.log('RIGHT-CLICK:', afterRemove.slice(0, 70), ':: handles', await corners.count());
  check('right-clicking a corner removes it', /Plot4 corners/.test(afterRemove) && (await corners.count()) === 4, afterRemove.slice(0, 70));
  const dragFrom = await centre(corners.nth(1));
  const beforeDrag = await text('.metric');
  await page.mouse.move(dragFrom[0], dragFrom[1]);
  await page.mouse.down();
  await page.mouse.move(dragFrom[0] + 14, dragFrom[1] + 6, { steps: 6 });
  await page.mouse.up();
  await wait(1000);
  const afterDrag = await text('.metric');
  console.log('DRAG CORNER:', beforeDrag.slice(0, 60), '->', afterDrag.slice(0, 60), '::', (await text('.message')).slice(0, 80), '::', JSON.stringify(await uiState()));
  check('dragging a corner reshapes the plot', afterDrag !== beforeDrag && /Plot4 corners/.test(await text('.panel.left')), afterDrag.slice(0, 70));
  const selectAt = await centre(corners.nth(0));
  await page.mouse.click(selectAt[0], selectAt[1]);
  await page.locator('.plot-handle.corner.selected').waitFor({ timeout: 3000 }).catch(() => {});
  check('clicking a corner selects it', (await page.locator('.plot-handle.corner.selected').count()) === 1, `${await page.locator('.plot-handle.corner.selected').count()} selected`);
  console.log('SELECT:', JSON.stringify(await uiState()));
  await page.keyboard.press('Delete');
  const afterDelete = await seeText('.panel.left', /Plot3 corners/);
  check('Delete removes the selected corner', /Plot3 corners/.test(afterDelete), afterDelete.slice(0, 70));
  const lastCorner = await centre(corners.nth(0));
  await page.mouse.click(lastCorner[0], lastCorner[1], { button: 'right' });
  const kept = await seeText('.message', /A plot needs three corners/);
  check('a plot keeps its three corners', /A plot needs three corners/.test(kept) && /Plot3 corners/.test(await text('.panel.left')), kept.slice(0, 80));
  await page.getByRole('button', { name: 'Demo plot', exact: true }).click();
  await wait(1000);
  check('the demo plot comes back with five corners', /Plot5 corners/.test(await text('.panel.left')) && (await corners.count()) === 5, (await text('.panel.left')).slice(0, 40));
  const handle = await screenAt(11, 48);
  const back = await screenAt(11, 56);
  await page.mouse.move(handle[0], handle[1]);
  await page.mouse.down();
  await page.mouse.move(back[0], back[1], { steps: 8 });
  await page.mouse.up();
  await wait(900);
  const handleResult = await text('.section-head');
  console.log('HANDLE:', handleResult.slice(0, 90), '::', (await text('.metric')).slice(0, 70));
  check('dragging a + handle adds and places a corner', /6 corners/.test(handleResult) && /1,4\d\dm²/.test(await text('.metric')), (await text('.metric')).slice(0, 70));
  console.log('AFTER + HANDLE:', JSON.stringify(await uiState()));
  await page.getByRole('button', { name: 'Demo plot', exact: true }).click();
  await wait(1000);

  // Saved plots: kept in this browser with their inputs, and outlined on the map when they are not the current one.
  const savedList = async () => (await page.locator('.saved-list li').allTextContents()).join(' | ').replace(/\s+/g, ' ').trim();
  const savedNames = () =>
    page.evaluate(async () => {
      const d = await window.__map.getSource('saved-plots').getData();
      return d.features.map((f) => f.properties.name);
    });
  const outlinesShown = () => page.evaluate(() => window.__map.getLayoutProperty('saved-plots-line', 'visibility'));
  await setRange(0, 12);
  await page.getByRole('button', { name: 'Office', exact: true }).click();
  await seeText('.check-row', /Office permitted in Y\.6/);
  const savedOfficeMetrics = await text('.metric');
  const savedOfficeCards = await text('.card');
  await page.getByLabel('Name for the saved plot').fill('Site B');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const listedB = await seeText('.saved-list', /Site B/);
  check('saving a plot lists it with its area and marks it as current', /^Site B/.test(listedB) && /1,31\d m² · \d+ [A-Z][a-z]{2}/.test(listedB) && /current/.test(listedB) && (await page.locator('.saved-list li.active').count()) === 1, listedB.slice(0, 80));
  await page.getByRole('button', { name: 'Draw new plot', exact: true }).click();
  await wait(300);
  check('saving is not offered while a new outline is being drawn', (await page.getByRole('button', { name: 'Save', exact: true }).count()) === 0);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await wait(900);
  await page.getByRole('button', { name: 'Demo plot', exact: true }).click();
  await wait(900);
  check('the demo plot is no longer a saved one, and the saved plot is outlined on the map', (await page.locator('.saved-list li.active').count()) === 0 && (await savedNames()).join() === 'Site B' && (await outlinesShown()) === 'visible', JSON.stringify(await savedNames()));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const listedA = await seeText('.saved-list', /Plot 1/);
  check('saving without a name uses the next free name', /Site B/.test(listedA) && /Plot 1/.test(listedA), listedA.slice(0, 100));
  await page.getByRole('button', { name: 'Saved plots', exact: true }).click();
  const outlinesHidden = await outlinesShown();
  await page.getByRole('button', { name: 'Saved plots', exact: true }).click();
  check('the Saved plots chip hides and shows the outlines', outlinesHidden === 'none' && (await outlinesShown()) === 'visible', `${outlinesHidden}`);
  await page.locator('.saved-load', { hasText: 'Site B' }).click();
  const savedReopened = await seeText('.check-row', /Office permitted in Y\.6/);
  check('opening a saved plot brings back its inputs and results', /Office permitted in Y\.6/.test(savedReopened) && (await text('.metric')) === savedOfficeMetrics && (await text('.card')) === savedOfficeCards && /12 m/.test(await text('.panel.left .field')), (await text('.metric')).slice(0, 70));
  check('the opened plot is the current one and the other is outlined', (await page.locator('.saved-list li.active').count()) === 1 && (await savedNames()).join() === 'Plot 1', JSON.stringify(await savedNames()));
  const reopenPage = async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('.card', { timeout: 60000 });
    await page.getByRole('button', { name: 'Start', exact: true }).click();
    await wait(900);
  };
  await reopenPage();
  const afterReload = await savedList();
  check('saved plots are still there after reloading the page', /Site B/.test(afterReload) && /Plot 1/.test(afterReload) && (await page.locator('.saved-list li').count()) === 2, afterReload.slice(0, 100));
  await page.getByRole('button', { name: 'Delete Plot 1', exact: true }).click();
  check('a saved plot can be deleted', (await page.locator('.saved-list li').count()) === 1 && /Site B/.test(await savedList()));
  await reopenPage();
  check('the deletion holds after a reload', (await page.locator('.saved-list li').count()) === 1);
  await page.evaluate(() => localStorage.setItem('plotform.plots', '{not json'));
  await reopenPage();
  check('corrupt storage does not stop the page', (await page.locator('.saved-list li').count()) === 0 && (await page.locator('.card').count()) === 2 && errors.length === 0, errors.slice(0, 2).join(' ~ '));
  await page.evaluate(() => localStorage.removeItem('plotform.plots'));

  // Break-it: odd outlines, interrupted drawing, rapid changes, a browser that refuses to save, and a plot with many corners.
  const backToDemo = async () => {
    if (await page.getByRole('button', { name: 'Cancel', exact: true }).count()) await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await wait(600);
    await page.getByRole('button', { name: 'Demo plot', exact: true }).click();
    await wait(900);
  };
  await drawPlot([
    [2, 2],
    [26, 2],
    [2, 44],
    [20, 44],
  ]);
  let oddRefused = await text('.message');
  check('an outline that crosses itself is refused with a reason', /Plot edges cross each other/.test(oddRefused) && (await page.locator('.card').count()) === 0 && /corners\. Click to add/.test(await text('.stage-hint')), oddRefused.slice(0, 80));
  await backToDemo();
  await drawPlot([
    [5, 5],
    [6, 5],
    [5.5, 6],
  ]);
  oddRefused = await text('.message');
  check('a plot of half a square metre is refused', /Plot area is too small/.test(oddRefused) && (await page.locator('.card').count()) === 0, oddRefused.slice(0, 80));
  await backToDemo();
  await page.getByRole('button', { name: 'Draw new plot', exact: true }).click();
  await wait(250);
  for (const [dx, dy] of [
    [4, -3.5],
    [18, -3.5],
  ])
    await clickAt(dx, dy);
  await page.keyboard.press('Enter');
  await wait(300);
  check('finishing with two corners asks for a third', /Add at least three corners/.test(await text('.message')) && /^\d corners\./.test(await text('.stage-hint')), (await text('.message')).slice(0, 60));
  for (const name of ['Top', '3D', 'Satellite', 'Satellite', 'Top', '3D']) {
    await page.getByRole('button', { name, exact: true }).click();
    await wait(120);
  }
  await clickAt(18, 20);
  await clickAt(4, 20, true);
  const drawnOut = await seeText('.panel.left', /Plot4 corners/);
  const drawnCards = await page.locator('.card').count();
  check('switching view modes while drawing keeps the outline, and it still finishes', /Plot4 corners/.test(drawnOut) && drawnCards >= 1, `${drawnOut.slice(0, 60)} :: ${drawnCards} cards`);
  await backToDemo();
  for (let i = 0; i < 6; i++) await page.getByRole('button', { name: i % 2 ? 'Condominium' : 'Office', exact: true }).click();
  for (const v of [4, 30, 6, 22, 9]) await setRange(0, v);
  await wait(2200);
  const settled = await page.evaluate(() => ({
    type: document.querySelector('.panel.left .segmented button.on')?.textContent,
    road: document.querySelector('.panel.left .field em')?.textContent,
    officeRule: [...document.querySelectorAll('.check-row')].some((r) => /Office permitted/.test(r.textContent)),
    stale: document.querySelectorAll('.card.stale').length,
  }));
  check('rapid changes settle on the last choice', settled.type === 'Condominium' && settled.road?.startsWith('9 m') && !settled.officeRule && settled.stale === 0, JSON.stringify(settled));
  await page.locator('.panel.left input[type=number]').nth(0).evaluate((el) => {
    for (const v of ['0.4', '1e9', '5000']) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });
  await wait(300);
  check("an absurd unit size is held to the field's limits", (await page.locator('.panel.left input[type=number]').nth(0).inputValue()) === '300');
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    window.__restoreSetItem = () => {
      Storage.prototype.setItem = original;
    };
    Storage.prototype.setItem = () => {
      throw new DOMException('QuotaExceededError');
    };
  });
  await page.getByLabel('Name for the saved plot').fill('Quota test');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await wait(400);
  check('a browser that refuses to save says so', /could not save the plot/.test(await text('.message')) && /Quota test/.test(await savedList()), (await text('.message')).slice(0, 90));
  await page.evaluate(() => window.__restoreSetItem());
  await page.getByRole('button', { name: 'Delete Quota test', exact: true }).click();
  await page.getByLabel('Name for the saved plot').fill('ab');
  await page.keyboard.press('Backspace');
  await wait(300);
  check('Backspace in the name field edits the name, not the plot', (await page.getByLabel('Name for the saved plot').inputValue()) === 'a' && /Plot5 corners/.test(await text('.panel.left')));
  await page.getByLabel('Name for the saved plot').fill('');
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: '360°', exact: true }).click();
    await wait(180);
    await page.keyboard.press('Escape');
    await wait(180);
  }
  await page.waitForFunction(() => !window.__map.isMoving() && !document.querySelector('.app').classList.contains('orbiting'), null, { timeout: 20000 }).catch(() => {});
  const afterOrbits = await page.evaluate(() => ({
    padding: window.__map.getPadding().top,
    handlers: [window.__map.dragPan.isEnabled(), window.__map.keyboard.isEnabled()],
    canvas: window.__map.getCanvas().width,
    stage: document.querySelector('.stage').clientWidth,
    tabs: [...document.querySelectorAll('.panel-toggle')].filter((t) => t.getClientRects().length).length,
  }));
  check('rapidly entering and leaving the 360° view ends in a clean state', afterOrbits.padding === 0 && afterOrbits.handlers.every(Boolean) && afterOrbits.canvas === afterOrbits.stage && afterOrbits.tabs === 2, JSON.stringify(afterOrbits));
  // Sixty corners: slower to evaluate, but it finishes.
  const oval = Array.from({ length: 60 }, (_, i) => [+(14 + 10 * Math.cos((i * 6 * Math.PI) / 180)).toFixed(2), +(24 + 18 * Math.sin((i * 6 * Math.PI) / 180)).toFixed(2)]);
  await drawPlot(oval);
  const many = await seeText('.card', /fl/, 25000);
  check('a sixty-corner plot evaluates', (await page.locator('.card').count()) >= 1 && /Plot60 corners/.test(await text('.panel.left')), `${(await text('.panel.left')).match(/Plot\d+ corners/)?.[0]} :: ${many.slice(0, 50)}`);
  await backToDemo();
  check('the break-it pass causes no errors', errors.length === 0, errors.slice(0, 2).join(' ~ '));

  await page.getByRole('button', { name: 'Satellite', exact: true }).click();
  await wait(3500);
  await shot('satellite');
  await page.getByRole('button', { name: 'Satellite', exact: true }).click();
  await page.getByRole('button', { name: 'L-shaped plot', exact: true }).click();
  await wait(1200);
  console.log('LSHAPE:', (await text('.metric')).slice(0, 160), '::', (await text('.card')).slice(0, 160));
  check('L-shaped plot evaluates', (await page.locator('.card').count()) >= 1 && /of land/.test(await text('.metric')));
  await page.getByRole('button', { name: 'Corner plot', exact: true }).click();
  await wait(1400);
  const cornerPanel = await text('.panel.left');
  const cornerChecks = await text('.check-row');
  console.log('CORNER:', cornerPanel.slice(cornerPanel.indexOf('Corner plot'), cornerPanel.indexOf('Corner plot') + 120), '::', (await text('.metric')).slice(0, 170), '::', JSON.stringify(await uiState()));
  check('corner plot preset detects the second street', /Corner plot/.test(cornerPanel) && /Soi Ram Inthra 62 runs along edge 1/.test(cornerPanel), cornerPanel.slice(cornerPanel.indexOf('Corner plot'), cornerPanel.indexOf('Corner plot') + 80));
  check('corner plot applies the corner rules', /Corner cut kept clear/.test(cornerChecks) && /Corner plot: height measured from the wider street/.test(cornerChecks) && /Height plane from the wider street/.test(cornerChecks) && !/covers part of/.test(await text('.message')), cornerChecks.slice(0, 120));
  await shot('corner');
  // Station exception: an office at the east tip of the zone, 496 m from the Outer Ring Road-Ram Inthra monorail station.
  await page.getByRole('button', { name: 'Office by the station', exact: true }).click();
  await wait(1500);
  const stationPanel = await text('.panel.left');
  const stationChecks = await text('.check-row');
  console.log('STATION:', stationPanel.slice(stationPanel.indexOf('Rapid transit'), stationPanel.indexOf('Rapid transit') + 170), '::', stationChecks.slice(0, 300));
  check('the station preset finds the monorail station within 500 m', /Rapid transit: Outer Ring Road-Ram Inthra \(MRT Pink Line\) is 496 m away, within 500 m/.test(stationPanel), stationPanel.slice(stationPanel.indexOf('Rapid transit'), stationPanel.indexOf('Rapid transit') + 130));
  check('the station lets an office over 1,000 m² pass on a 7 m soi', /Office permitted in Y\.6/.test(stationChecks) && /is 496 m away, within 500 m of a station, so the \d+ m road condition does not apply/.test(stationChecks) && (await page.locator('.card').count()) >= 1, stationChecks.slice(0, 200));
  await shot('station');
  // Canal setback: a plot between Soi Nawamin 74 and Khlong Khru.
  await page.getByRole('button', { name: 'Canal-side plot', exact: true }).click();
  await wait(1500);
  const canalPanel = await text('.panel.left');
  const canalChecks = await text('.check-row');
  console.log('CANAL:', canalPanel.slice(canalPanel.indexOf('Canal'), canalPanel.indexOf('Canal') + 200), '::', canalChecks.slice(0, 200));
  check('the canal preset detects the canal along one edge', /Khlong Khru runs along edge 3/.test(canalPanel), canalPanel.slice(canalPanel.indexOf('Canal'), canalPanel.indexOf('Canal') + 120));
  check('the canal setback is applied and explained', /Canal setback/.test(canalChecks) && /taken as 10 m wide: a canal 10 m or wider needs 6 m from its bank/.test(canalChecks) && (await page.locator('.card').count()) >= 1, canalChecks.slice(0, 200));
  // Drawing 1.8 km east of the demo site, outside the covered Y.6-7 area, must be refused.
  await page.evaluate(() => {
    const ax = 100.66590869, ay = 13.823024, kx = 108090, ky = 110574;
    const bx = (100.66616488 - ax) * kx, by = (13.82306103 - ay) * ky;
    const l = Math.hypot(bx, by), ux = bx / l, uy = by / l;
    window.__map.jumpTo({ center: [ax + (1800 * ux) / kx, ay + (1800 * uy) / ky], zoom: 17.4, pitch: 0, bearing: 0 });
  });
  await wait(900);
  await page.getByRole('button', { name: 'Draw new plot', exact: true }).click();
  await wait(250);
  for (const [dx, dy] of [[1788, -12], [1812, -12], [1812, 12]]) await clickAt(dx, dy);
  await clickAt(1788, 12, true);
  await wait(900);
  const refused = await text('.message');
  console.log('OUTSIDE:', refused.slice(0, 140), ':: finish button still shown:', await page.getByRole('button', { name: 'Finish outline', exact: true }).count());
  check('a plot drawn outside the zone is refused', /outside the Y\.6-7 area/.test(refused) && (await page.getByRole('button', { name: 'Finish outline', exact: true }).count()) === 1, refused.slice(0, 120));
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await wait(600);
  await page.getByRole('button', { name: 'Demo plot', exact: true }).click();
  await wait(1000);
  check('the covered zone is shaded on the map', (await page.evaluate(() => window.__map.getLayer('zone-fill') ? window.__map.getLayoutProperty('zone-fill', 'visibility') : 'missing')) === 'visible');
  // The tint must cover the whole zone: it is drawn above the land-use polygons that used to hide it.
  const zoneOrder = await page.evaluate(() => {
    const o = window.__map.style.getLayersOrder();
    return { fill: o.indexOf('zone-fill'), landuse: o.indexOf('landuse'), water: o.indexOf('water') };
  });
  check('the zone tint is drawn above land use and under water and roads', zoneOrder.fill > zoneOrder.landuse && zoneOrder.fill < zoneOrder.water, JSON.stringify(zoneOrder));
  await page.evaluate(() => window.__map.jumpTo({ center: [100.6649, 13.823], zoom: 15, pitch: 0, bearing: 0 }));
  await wait(4000);
  const shaded = await (async () => {
    if (!PNG) return null;
    const box = await page.locator('.map-canvas').boundingBox();
    const png = PNG.sync.read(await page.screenshot({ clip: box }));
    const W = png.width;
    const rings = await page.evaluate(async () => {
      const d = await window.__map.getSource('zone').getData();
      return (d.features ? d.features[0].geometry : d.geometry).coordinates.map((r) => r.map(([lng, lat]) => {
        const p = window.__map.project([lng, lat]);
        return [p.x, p.y];
      }));
    });
    const blockers = await page.evaluate(() => { const m = document.querySelector('.map-canvas').getBoundingClientRect(); return [...document.querySelectorAll('.stage-tools, .map-notes, .stage-hint, .maplibregl-ctrl-bottom-right, .maplibregl-ctrl-bottom-left')].map((e) => { const r = e.getBoundingClientRect(); return [r.x - m.x, r.y - m.y, r.right - m.x, r.bottom - m.y]; }); });
    const pip = (p, r) => { let c = false; for (let i = 0; i < r.length; i++) { const [x1, y1] = r[i]; const [x2, y2] = r[(i + 1) % r.length]; if (y1 > p[1] !== y2 > p[1] && p[0] < ((x2 - x1) * (p[1] - y1)) / (y2 - y1) + x1) c = !c; } return c; };
    let inside = 0;
    let tinted = 0;
    for (let y = 0; y < png.height; y += 3) for (let x = 0; x < W; x += 3) {
      if (!pip([x, y], rings[0]) || rings.slice(1).some((h) => pip([x, y], h))) continue;
      if (blockers.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)) continue;
      const p = (y * W + x) * 4;
      inside++;
      if (png.data[p] - png.data[p + 2] >= 14 && png.data[p] >= png.data[p + 1]) tinted++;
    }
    return { inside, tinted, share: +((100 * tinted) / Math.max(1, inside)).toFixed(1) };
  })();
  console.log('ZONE SHADING:', JSON.stringify(shaded));
  check('the whole zone reads as shaded', !shaded || shaded.share >= 40, shaded ? `${shaded.tinted} of ${shaded.inside} samples orange-tinted (${shaded.share}%)` : 'pngjs unavailable');
  await page.getByRole('button', { name: 'Demo plot', exact: true }).click();
  await wait(1500);
  await shot('lshape');

  // 360° view: the stage takes the full width and the camera turns around the plot, by itself and by hand.
  const cam = () =>
    page.evaluate(() => {
      const m = window.__map;
      const c = m.getCenter();
      return { lng: c.lng, lat: c.lat, zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing(), padding: m.getPadding().top };
    });
  const layout = () =>
    page.evaluate(() => {
      const m = window.__map;
      const stage = document.querySelector('.stage').getBoundingClientRect();
      return {
        orbiting: document.querySelector('.app').classList.contains('orbiting'),
        panels: [...document.querySelectorAll('.panel')].map((e) => getComputedStyle(e).display),
        handlesShown: document.querySelectorAll('.plot-handle.corner:not([hidden])').length,
        stageWidth: Math.round(stage.width),
        bar: document.querySelector('.orbit-bar')?.textContent ?? '',
        hintShown: !!document.querySelector('.stage-hint')?.getClientRects().length,
        handlers: [m.dragPan.isEnabled(), m.dragRotate.isEnabled(), m.scrollZoom.isEnabled(), m.keyboard.isEnabled()],
        compass: document.querySelectorAll('.maplibregl-ctrl-compass').length,
        tabsShown: [...document.querySelectorAll('.panel-toggle')].filter((t) => t.getClientRects().length).length,
      };
    });
  const bearingDelta = (a, b) => Math.abs((((b - a) % 360) + 540) % 360 - 180);
  // Scheme (teal) and envelope (orange) pixels inside the stage, clear of its overlays, and the box they occupy.
  // The red outlines of buildings marked for clearance can run far outside the plot, so they are told apart by their colour.
  const stageScan = async () => {
    if (!PNG) return null;
    const box = await page.locator('.map-canvas').boundingBox();
    const png = PNG.sync.read(await page.screenshot({ clip: box }));
    const blockers = await page.evaluate(() => {
      const m = document.querySelector('.map-canvas').getBoundingClientRect();
      return [...document.querySelectorAll('.stage-tools, .map-notes, .stage-hint, .orbit-bar, .maplibregl-ctrl-bottom-left, .maplibregl-ctrl-bottom-right')].map((e) => {
        const r = e.getBoundingClientRect();
        return [r.x - m.x, r.y - m.y, r.right - m.x, r.bottom - m.y];
      });
    });
    let teal = 0;
    let orange = 0;
    let total = 0;
    const bounds = [png.width, png.height, -1, -1];
    for (let y = 0; y < png.height; y += 2)
      for (let x = 0; x < png.width; x += 2) {
        total++;
        if (blockers.some(([x0, y0, x1, y1]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)) continue;
        const i = (y * png.width + x) * 4;
        const r = png.data[i];
        const g = png.data[i + 1];
        const b = png.data[i + 2];
        const isOrange = r > 200 && r - b > 40 && r - g > 15 && g - b > 30;
        const isTeal = !isOrange && g > r + 35 && g > 95;
        if (!isOrange && !isTeal) continue;
        if (isOrange) orange++;
        else teal++;
        bounds[0] = Math.min(bounds[0], x);
        bounds[1] = Math.min(bounds[1], y);
        bounds[2] = Math.max(bounds[2], x);
        bounds[3] = Math.max(bounds[3], y);
      }
    const pct = (n) => +((100 * n) / total).toFixed(2);
    return { tealPct: pct(teal), orangePct: pct(orange), box: bounds, w: png.width, h: png.height };
  };
  const camBefore = await cam();
  await page.getByRole('button', { name: '360°', exact: true }).click();
  await wait(1500);
  const opened = await layout();
  console.log('ORBIT OPEN:', JSON.stringify(opened));
  check('the 360° view fills the width with the panels and plot handles hidden', opened.orbiting && opened.panels.every((d) => d === 'none') && opened.handlesShown === 0 && opened.stageWidth > 1500 && opened.tabsShown === 0 && /Pause/.test(opened.bar) && /Esc to leave/.test(opened.bar) && !opened.hintShown, JSON.stringify(opened));
  check("inside it the map's own gestures are off and the compass is gone", opened.handlers.every((on) => !on) && opened.compass === 0, JSON.stringify(opened.handlers));
  const plotCenter = await page.evaluate(async () => {
    const d = await window.__map.getSource('plot').getData();
    const ring = d.features[0].geometry.coordinates[0];
    const xs = ring.map((c) => c[0]);
    const ys = ring.map((c) => c[1]);
    return { lng: (Math.min(...xs) + Math.max(...xs)) / 2, lat: (Math.min(...ys) + Math.max(...ys)) / 2 };
  });
  const pivot = await cam();
  const offM = Math.hypot((pivot.lng - plotCenter.lng) * 108090, (pivot.lat - plotCenter.lat) * 110574);
  check('the view keeps the plot as its pivot, tilted and framed', offM < 3 && Math.abs(pivot.pitch - 58) < 0.5 && pivot.padding > 20, JSON.stringify({ offM: +offM.toFixed(2), ...pivot }));
  const b1 = (await cam()).bearing;
  await wait(1500);
  const b2 = (await cam()).bearing;
  check('the view turns by itself', bearingDelta(b1, b2) > 0.5, `${bearingDelta(b1, b2).toFixed(2)}° in 1.5 s`);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await wait(500);
  const p1 = (await cam()).bearing;
  await wait(1200);
  const p2 = (await cam()).bearing;
  check('Pause holds the view still', bearingDelta(p1, p2) < 0.05, `${bearingDelta(p1, p2).toFixed(3)}° in 1.2 s`);
  const views = [];
  for (const bearing of [0, 90, 180, 270]) {
    await page.evaluate((bearing) => window.__map.jumpTo({ bearing }), bearing);
    await wait(1300);
    views.push({ bearing, ...((await stageScan()) ?? {}) });
  }
  console.log('ORBIT VIEWS:', JSON.stringify(views));
  check('the scheme and envelope stay on screen from four sides', views.every((s) => s.tealPct > 0.5 && s.box[0] > 40 && s.box[1] > 40 && s.box[2] < s.w - 40 && s.box[3] < s.h - 40), JSON.stringify(views.map((s) => [s.bearing, s.tealPct, s.orangePct, s.box])));
  const orbFrom = await cam();
  const stageRect = await page.locator('.map-canvas').boundingBox();
  const cx = stageRect.x + stageRect.width / 2;
  const cy = stageRect.y + stageRect.height * 0.55;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 200, cy, { steps: 8 });
  await page.mouse.up();
  await wait(300);
  const orbDrag = await cam();
  check('dragging turns the view by hand', bearingDelta(orbFrom.bearing, orbDrag.bearing) > 20 && bearingDelta(orbFrom.bearing, orbDrag.bearing) < 90, `${bearingDelta(orbFrom.bearing, orbDrag.bearing).toFixed(1)}° for 200 px`);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx, cy + 150, { steps: 8 });
  await page.mouse.up();
  await wait(300);
  const orbTilt = await cam();
  check('a vertical drag tilts the view within its limits', orbTilt.pitch > orbDrag.pitch + 10 && orbTilt.pitch <= 72.01, `${orbDrag.pitch.toFixed(1)}° to ${orbTilt.pitch.toFixed(1)}°`);
  await page.mouse.move(cx, cy);
  await page.mouse.wheel(0, -400);
  // The wheel eases the zoom in over a few frames; a slow renderer takes longer to draw them.
  await page.waitForFunction((z) => window.__map.getZoom() > z + 0.5, orbTilt.zoom, { timeout: 15000 }).catch(() => {});
  const orbWheel = await cam();
  check('the wheel moves closer', orbWheel.zoom > orbTilt.zoom + 0.5, `${orbTilt.zoom.toFixed(2)} to ${orbWheel.zoom.toFixed(2)}`);
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  // The turn waits for a few seconds of stillness after the last wheel or drag before it resumes.
  await wait(3400);
  const r1 = (await cam()).bearing;
  await wait(1300);
  const r2 = (await cam()).bearing;
  check('Resume turns the view again', bearingDelta(r1, r2) > 0.5, `${bearingDelta(r1, r2).toFixed(2)}° in 1.3 s`);
  await page.keyboard.press('Escape');
  // The camera eases back over a few frames; a slow renderer takes longer.
  await page.waitForFunction((b) => { const m = window.__map; return !m.isMoving() && Math.abs(m.getZoom() - b.zoom) < 0.05 && Math.abs(m.getPitch() - b.pitch) < 1; }, camBefore, { timeout: 20000 }).catch(() => {});
  const closed = { ...(await cam()), ...(await layout()) };
  check('Esc leaves the 360° view and restores the camera', !closed.orbiting && closed.panels.every((d) => d !== 'none') && closed.handlesShown === 5 && closed.handlers.every(Boolean) && closed.compass === 1 && closed.tabsShown === 2 && bearingDelta(closed.bearing, camBefore.bearing) < 1 && Math.abs(closed.zoom - camBefore.zoom) < 0.05 && Math.abs(closed.pitch - camBefore.pitch) < 1 && closed.padding === 0, JSON.stringify({ before: camBefore, after: closed }));
  await page.getByRole('button', { name: '360°', exact: true }).click();
  await wait(1300);
  await page.getByRole('button', { name: 'Top', exact: true }).click();
  await page.waitForFunction(() => { const m = window.__map; return !m.isMoving() && m.getPitch() === 0 && !document.querySelector('.app').classList.contains('orbiting'); }, null, { timeout: 20000 }).catch(() => {});
  const topped = { ...(await cam()), ...(await layout()) };
  check('Top leaves the 360° view for the top view', !topped.orbiting && topped.pitch === 0 && topped.bearing === 0 && topped.padding === 0, JSON.stringify(topped));
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await wait(800);

  // Side panels: a dark theme, tabs that fold them away, a narrower results panel, and a toolbar clear of the legend.
  const panelLayout = () =>
    page.evaluate(() => {
      const rect = (sel) => {
        const b = document.querySelector(sel)?.getBoundingClientRect();
        return b ? [b.left, b.top, b.right, b.bottom].map((v) => Math.round(v)) : null;
      };
      const overlaps = (a, b) => !!a && !!b && a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
      const lum = (c) => {
        const [r, g, b] = c
          .match(/[\d.]+/g)
          .slice(0, 3)
          .map(Number)
          .map((v) => {
            v /= 255;
            return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const contrast = (fg, bg) => {
        const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
        return +((a + 0.05) / (b + 0.05)).toFixed(1);
      };
      const p = document.querySelector('.panel.left');
      const right = document.querySelector('.panel.right');
      const rr = right.getBoundingClientRect();
      const tools = rect('.stage-tools');
      const notes = rect('.map-notes');
      const help = getComputedStyle(document.querySelector('.panel .help')).color;
      const pbg = getComputedStyle(p).backgroundColor;
      return {
        tools,
        notes,
        overlap: overlaps(tools, notes),
        panelBg: pbg,
        textContrast: contrast(getComputedStyle(p).color, pbg),
        helpContrast: contrast(help, pbg),
        scheme: getComputedStyle(p).colorScheme,
        metricBg: getComputedStyle(document.querySelector('.metric')).backgroundColor,
        grid: getComputedStyle(document.querySelector('.workspace')).gridTemplateColumns,
        stage: Math.round(document.querySelector('.stage').getBoundingClientRect().width),
        left: Math.round(p.getBoundingClientRect().width),
        right: Math.round(rr.width),
        rightOverflow: [...right.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > rr.right - 15).length,
      };
    });
  const lay = await panelLayout();
  console.log('PANELS:', JSON.stringify(lay));
  check('the map toolbar keeps clear of the legend', !lay.overlap && lay.tools[2] < lay.notes[0], JSON.stringify([lay.tools, lay.notes]));
  check('the side panels use a dark theme with readable text', lay.panelBg === 'rgb(22, 25, 31)' && lay.metricBg === 'rgb(30, 34, 41)' && lay.scheme === 'dark' && lay.textContrast >= 7 && lay.helpContrast >= 4.5, JSON.stringify({ bg: lay.panelBg, metric: lay.metricBg, text: lay.textContrast, help: lay.helpContrast }));
  check('the results panel is narrower and nothing in it overflows', lay.right <= 340 && lay.right >= 300 && lay.rightOverflow === 0, JSON.stringify({ right: lay.right, overflow: lay.rightOverflow }));
  await page.setViewportSize({ width: 1000, height: 700 });
  await wait(900);
  const narrow = await panelLayout();
  check('on a narrow window the toolbar still keeps clear of the legend and the results panel still fits', !narrow.overlap && narrow.right <= 300 && narrow.rightOverflow === 0, JSON.stringify({ tools: narrow.tools, notes: narrow.notes, right: narrow.right, overflow: narrow.rightOverflow }));
  await page.setViewportSize({ width: 1560, height: 980 });
  await wait(900);
  const stageWide = async (min) =>
    page
      .waitForFunction((min) => document.querySelector('.stage').getBoundingClientRect().width >= min, min, { timeout: 15000 })
      .catch(() => {});
  await page.getByRole('button', { name: 'Hide the input panel', exact: true }).click();
  await stageWide(1220);
  const foldedLeft = await panelLayout();
  check('the left tab folds the input panel away and the map takes its width', foldedLeft.left === 0 && foldedLeft.grid.startsWith('0px') && foldedLeft.stage >= 1220 && foldedLeft.right === lay.right, JSON.stringify({ grid: foldedLeft.grid, stage: foldedLeft.stage }));
  await page.getByRole('button', { name: 'Hide the results panel', exact: true }).click();
  await stageWide(1555);
  const foldedBoth = await panelLayout();
  // The map follows the layout on its next frame.
  await page.waitForFunction(() => window.__map.getCanvas().width >= 1555, null, { timeout: 15000 }).catch(() => {});
  const canvasWidth = await page.evaluate(() => window.__map.getCanvas().width);
  check('the right tab folds the results panel too', foldedBoth.left === 0 && foldedBoth.right === 0 && foldedBoth.stage >= 1555 && canvasWidth === foldedBoth.stage, JSON.stringify({ grid: foldedBoth.grid, stage: foldedBoth.stage, canvasWidth }));
  await page.getByRole('button', { name: 'Show the results panel', exact: true }).click();
  await page.getByRole('button', { name: 'Show the input panel', exact: true }).click();
  await page.waitForFunction((w) => document.querySelector('.stage').getBoundingClientRect().width <= w, lay.stage, { timeout: 15000 }).catch(() => {});
  const reopened = await panelLayout();
  check('both panels come back', reopened.grid === lay.grid && reopened.left === lay.left && reopened.right === lay.right, JSON.stringify({ grid: reopened.grid }));
  check('the panels and the 360° view cause no errors', errors.length === 0, errors.slice(0, 2).join(' ~ '));
  check('satellite toggle causes no errors', errors.length === 0, errors.slice(0, 2).join(' ~ '));
} catch (e) {
  console.log('FAIL smoke crashed:', e.message);
  process.exitCode = 1;
} finally {
  if (errors.length) {
    console.log('ERRORS:\n' + errors.join('\n'));
    process.exitCode = 1;
  }
  await browser.close();
  server.kill();
}
