#!/usr/bin/env node
// Screenshots for the product overview (project files docs/product/). Needs `pnpm dev:parking`
// running (desk :5177, employee :5178) and Playwright with Chromium:
//   npx -y -p playwright@1.49.1 node scripts/product-screens/shoot.mjs [--only a,b] [--out dir] [--scale 2]
// Writes one JPEG per entry of screens.json. Map tiles need internet access from the browser.
import { readFileSync, mkdirSync, realpathSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const only = arg('--only', '')?.split(',').filter(Boolean) ?? [];
const out = arg('--out', join(here, 'out'));
const scale = Number(arg('--scale', '2'));
const desk = arg('--desk', 'http://localhost:5177');
const me = arg('--me', 'http://localhost:5178');
const keepDemo = process.argv.includes('--keep-demo');

// Playwright from the project, the global install, or the npx cache (`npx -p playwright` puts its
// bin on PATH but does not make the package importable from this folder).
async function loadPlaywright() {
  try { return await import('playwright'); } catch {}
  try { return createRequire(import.meta.url)('playwright'); } catch {}
  for (const dir of (process.env.PATH ?? '').split(':')) {
    const bin = join(dir, 'playwright');
    if (!existsSync(bin)) continue;
    let d = dirname(realpathSync(bin));
    while (d !== '/' && !d.endsWith('/node_modules')) d = dirname(d);
    try { return createRequire(join(d, 'noop.js'))('playwright'); } catch {}
  }
  throw new Error('Playwright not found: run with npx -y -p playwright@1.49.1 node scripts/product-screens/shoot.mjs');
}
const { chromium } = await loadPlaywright();

const list = JSON.parse(readFileSync(arg('--list', join(here, 'screens.json')), 'utf8')).filter((s) => !only.length || only.includes(s.name));
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
for (const s of list) {
  const ctx = await browser.newContext({ viewport: s.vp ?? { width: 1440, height: 960 }, deviceScaleFactor: scale, locale: 'en-GB' });
  const page = await ctx.newPage();
  await page.goto(`${s.app === 'desk' ? desk : me}/?as=${s.user}#${s.hash}`);
  // Demo controls (clock, user switcher, persona picker) are hidden: the shots show the product as a customer sees it.
  if (!keepDemo) await page.addStyleTag({ content: '[data-testid="demo-clock"], .dk-clock, select.dk-top-control, .me-demo { display: none !important; }' });
  await page.waitForTimeout(s.wait ?? 3000);
  if (s.fill) {
    await page.fill(s.fill[0], s.fill[1]);
    if (s.after) await page.click(s.after);
    await page.waitForTimeout(1500);
  } else for (const c of [].concat(s.click ?? [])) {
    try { await page.click(c, { timeout: 3000 }); await page.waitForTimeout(1200); } catch { console.warn(`${s.name}: could not click ${c}`); }
  }
  if (s.settle) await page.waitForTimeout(s.settle);
  // Scroll a part of a long page to the top of the shot (e.g. an offer's details under the list).
  if (s.scrollTo) {
    try { await page.locator(s.scrollTo).first().evaluate((el) => el.scrollIntoView({ block: 'start' })); await page.waitForTimeout(600); } catch { console.warn(`${s.name}: could not scroll to ${s.scrollTo}`); }
  }
  // Fold the map credits to their (i) button so they do not cover a small map; they stay one tap away.
  await page.evaluate(() => {
    for (const el of document.querySelectorAll('.maplibregl-ctrl-attrib, .mapboxgl-ctrl-attrib')) {
      el.classList.add('maplibregl-compact', 'mapboxgl-compact');
      el.classList.remove('maplibregl-compact-show', 'mapboxgl-compact-show');
      el.removeAttribute('open');
    }
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(out, `${s.name}.jpeg`), type: 'jpeg', quality: 88 });
  console.log('saved', s.name);
  await ctx.close();
}
await browser.close();
