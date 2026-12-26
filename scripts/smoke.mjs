// Runtime smoke test: loads the built app in headless Chromium, drives the controls and
// fails on any page error. Run after `npm run build` with playwright installed.
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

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
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' :: ' + detail : ''}`);
  if (!ok) process.exitCode = 1;
};

try {
  await page.goto(`http://localhost:${PORT}/`, { waitUntil: 'load' });
  await page.waitForSelector('.card', { timeout: 60000 });
  await wait(1500);
  const metrics = await text('.metric');
  console.log('METRICS:', metrics);
  console.log('CARDS:', await text('.card'));
  console.log('MESSAGES:', await text('.message'));
  console.log('CHECKLIST:', await text('.check-row'));
  check('renders the map canvas', (await page.locator('.maplibregl-canvas').count()) === 1);
  check('renders neighbour buildings layer', (await page.locator('.metric').count()) === 6, `${await page.locator('.metric').count()} metrics`);
  check('shows two concept schemes', (await page.locator('.card').count()) === 2);
  const mapState = await page.evaluate(() => { const m = window.__map; return { loaded: m?.loaded(), styleLoaded: m?.isStyleLoaded(), buildings: m?.querySourceFeatures('ctx-buildings').length }; });
  console.log('MAP:', JSON.stringify(mapState));
  check('map renders building data through the worker', mapState.buildings > 500, JSON.stringify(mapState));
  check('demo plot measures about 1,317 m²', /1,31[5-9]m²/.test(metrics), metrics.slice(0, 60));
  check('checklist lists rules', (await page.locator('.check-row').count()) >= 12, `${await page.locator('.check-row').count()} checks`);

  await setRange(0, 12);
  await wait(900);
  const wider = await text('.metric');
  check('road width change updates the envelope live', wider !== metrics, wider.split('|')[1]?.slice(0, 90));

  const condoMetrics = await text('.metric');
  await page.getByRole('button', { name: 'Office', exact: true }).click();
  await wait(900);
  const office = await text('.check-row');
  const officeMetrics = await text('.metric');
  check('building type change updates the checklist', /Office permitted in Y\.6/.test(office) && officeMetrics !== condoMetrics, officeMetrics.split('|')[2]?.slice(0, 80));
  await page.getByRole('button', { name: 'Condominium', exact: true }).click();
  await wait(700);

  await page.getByRole('button', { name: 'Capacity study', exact: true }).click();
  await wait(900);
  const capacity = await text('.card');
  check('capacity study fills the envelope', /5,9\d\dm² floor area/.test(capacity), capacity.slice(0, 140));
  await page.getByRole('button', { name: 'Surface', exact: true }).click();
  await wait(900);

  await page.getByRole('button', { name: 'Top', exact: true }).click();
  await wait(700);
  await page.getByRole('button', { name: '3D', exact: true }).click();
  await wait(700);
  await page.getByRole('button', { name: 'Scheme B', exact: true }).count();
  await page.locator('.card').nth(1).click();
  await wait(500);
  check('selecting scheme B updates the checklist', /Scheme B checklist/.test(await text('.section-head h3')));
  await page.locator('.card').nth(0).click();

  await page.getByRole('button', { name: 'Draw new plot', exact: true }).click();
  const box = await page.locator('.map-canvas').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  for (const [dx, dy] of [[-90, -120], [110, -110], [95, 130], [-70, 95]]) await page.mouse.click(cx + dx, cy + dy);
  await wait(300);
  console.log('DRAW HINT:', await text('.stage-hint'), 'PENDING:', await page.evaluate(() => JSON.stringify(window.__map?.getSource('pending')?._data?.features?.map((f) => f.geometry.type))));
  await page.mouse.dblclick(cx - 70, cy + 95);
  await wait(1200);
  const drawn = await text('.metric');
  console.log('DRAWN:', drawn.slice(0, 120), 'NOTICE:', await text('.message'));
  check('drawing a new plot recomputes everything', (await page.locator('.card').count()) >= 1 && !drawn.includes('1,317'), drawn.slice(0, 70));

  if (await page.getByRole('button', { name: 'Cancel', exact: true }).count()) await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await wait(600);
  await page.getByRole('button', { name: 'Demo plot', exact: true }).click();
  await wait(1200);
  check('demo plot restores', /1,31[5-9]m²/.test(await text('.metric')));

  await page.getByRole('button', { name: 'Satellite', exact: true }).click();
  await wait(2500);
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
