/** Calls one URL a few times (for node --cpu-prof): pnpm tsx apps/parking-api/bench/hot.ts <url> [user] [n] [--staff k --years y] */
import { loadFixtures } from '@pareto/parking/node';
import { openScaled } from './scale.js';
const arg = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]!; };
const [url, user = 'desk-mobility', n = '3'] = process.argv.slice(2).filter((x, i, a) => !x.startsWith('--') && !a[i - 1]?.startsWith('--'));
const { app } = await openScaled(loadFixtures(), Number(arg('staff', '1')), Number(arg('years', '1')));
const touch = process.argv.includes('--touch');
for (let i = 0; i < Number(n); i++) {
  if (touch) await app.request('/api/desk/notes/person/E-0002', { method: 'PUT', headers: { 'content-type': 'application/json', 'X-Demo-User': 'desk-mobility' }, body: JSON.stringify({ text: `t${i}` }) });
  const s = performance.now();
  const r = await app.request(url!, { headers: { 'X-Demo-User': user } });
  const b = await r.arrayBuffer();
  console.log(r.status, b.byteLength, (performance.now() - s).toFixed(0), 'ms');
}
process.exit(0);
