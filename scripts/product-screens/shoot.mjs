#!/usr/bin/env node
// Screenshots for the product overview (project files docs/product/). Needs `pnpm dev:parking`
// running (desk :5177, employee :5178) and Playwright with Chromium:
//   npx -y -p playwright@1.49.1 node scripts/product-screens/shoot.mjs [--only a,b] [--out dir] [--scale 2]
// Writes one JPEG per entry of screens.json. Map tiles need internet access from the browser.
import { readFileSync, mkdirSync } from 'node:fs';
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

let chromium;
try { ({ chromium } = await import('playwright')); } catch {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
}

const list = JSON.parse(readFileSync(join(here, 'screens.json'), 'utf8')).filter((s) => !only.length || only.includes(s.name));
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
for (const s of list) {
  const ctx = await browser.newContext({ viewport: s.vp ?? { width: 1440, height: 960 }, deviceScaleFactor: scale, locale: 'en-GB' });
  const page = await ctx.newPage();
  await page.goto(`${s.app === 'desk' ? desk : me}/?as=${s.user}#${s.hash}`);
  await page.waitForTimeout(s.wait ?? 3000);
  if (s.fill) {
    await page.fill(s.fill[0], s.fill[1]);
    if (s.after) await page.click(s.after);
    await page.waitForTimeout(1500);
  } else for (const c of [].concat(s.click ?? [])) {
    try { await page.click(c, { timeout: 3000 }); await page.waitForTimeout(1200); } catch { console.warn(`${s.name}: could not click ${c}`); }
  }
  if (s.settle) await page.waitForTimeout(s.settle);
  await page.screenshot({ path: join(out, `${s.name}.jpeg`), type: 'jpeg', quality: 88 });
  console.log('saved', s.name);
  await ctx.close();
}
await browser.close();
