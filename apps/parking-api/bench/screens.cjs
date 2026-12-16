// Times desk and employee screens in a browser (Playwright, against the dev servers on :5177 / :5178).
// node apps/parking-api/bench/screens.cjs out.json
const { chromium } = require('playwright');
const out = process.argv[2] || '/tmp/screens.json';
const DESK = [
  'inbox', 'requests', 'requests/R-00001', 'rounds', 'rounds/round-yearly-2027-lhq', 'offers', 'employees', 'people/E-0001', 'grants',
  'occupancy', 'finance', 'payroll', 'insights', 'climate', 'reception', 'travel', 'fleet', 'fleet-report', 'outbox', 'crews', 'company', 'setup',
];
const ME = ['today', 'commute', 'benefits', 'trips', 'me'];
(async () => {
  const browser = await chromium.launch();
  const results = [];
  async function run(base, user, paths) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    let inflight = new Map();
    let log = [];
    page.on('request', (r) => { if (r.url().includes('/api/')) inflight.set(r, performance.now()); });
    const done = async (r) => {
      const s = inflight.get(r);
      if (s === undefined) return;
      inflight.delete(r);
      let bytes = 0;
      try { const res = await r.response(); bytes = res ? (await res.body()).length : 0; } catch {}
      log.push({ url: r.url().replace(/^https?:\/\/[^/]+/, ''), ms: Math.round(performance.now() - s), bytes, end: performance.now() });
    };
    page.on('requestfinished', done);
    page.on('requestfailed', done);
    // Warm up: load the app once (Vite compiles modules on first load).
    await page.goto(`${base}/?as=${user}#${paths[0]}`, { waitUntil: 'networkidle', timeout: 120000 });
    await page.waitForTimeout(500);
    // The first screen, on a fresh load (the app keeps it when the hash comes back).
    log = [];
    const s0 = performance.now();
    await page.reload({ waitUntil: 'networkidle', timeout: 120000 });
    {
      const ms = log.length ? Math.round(Math.max(...log.map((l) => l.end)) - s0) : 0;
      const sorted = log.sort((a, b) => b.ms - a.ms);
      results.push({ app: base.includes('5178') ? 'me' : 'desk', screen: `${paths[0]} (page load)`, ms, calls: log.length, slowestCall: sorted[0]?.ms ?? 0, bytes: log.reduce((a, l) => a + l.bytes, 0), log: sorted.map(({ end, ...l }) => l) });
      console.error(`${String(ms).padStart(7)} ms ${String(log.length).padStart(3)} calls  ${paths[0]} (page load) slowest: ${sorted[0]?.url} ${sorted[0]?.ms}ms`);
    }
    for (const p of paths) {
      log = [];
      const t0 = performance.now();
      if (p === paths[0]) { await page.evaluate(() => { location.hash = '#' + 'nothing-here'; }); await page.waitForTimeout(800); log = []; }
      const start = performance.now();
      await page.evaluate((h) => { location.hash = h; }, `#${p}`);
      // Settled: no API call in flight for 400 ms.
      let quietSince = performance.now();
      while (performance.now() - start < 120000) {
        await page.waitForTimeout(50);
        if (inflight.size) quietSince = performance.now();
        else if (performance.now() - quietSince > 400) break;
      }
      const last = log.length ? Math.max(...log.map((l) => l.ms)) : 0;
      const totalBytes = log.reduce((a, l) => a + l.bytes, 0);
      const ms = log.length ? Math.round(Math.max(...log.map((l) => l.end)) - start) : 0;
      for (const l of log) delete l.end;
      results.push({ app: base.includes('5178') ? 'me' : 'desk', screen: p, ms, calls: log.length, slowestCall: last, bytes: totalBytes, log: log.sort((a, b) => b.ms - a.ms) });
      console.error(`${String(ms).padStart(7)} ms ${String(log.length).padStart(3)} calls ${String(Math.round(totalBytes / 1024)).padStart(6)} KB  ${p}  slowest: ${log[0]?.url} ${log[0]?.ms}ms`);
      void t0;
    }
    await page.close();
  }
  await run('http://localhost:5177', 'desk-mobility', DESK);
  await run('http://localhost:5178', 'E-0001', ME);
  require('fs').writeFileSync(out, JSON.stringify(results, null, 1));
  await browser.close();
})();
