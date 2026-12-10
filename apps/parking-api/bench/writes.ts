/** Times a few writes (with afterWrite and settleGrants): pnpm tsx apps/parking-api/bench/writes.ts [--staff k --years y] */
import { loadFixtures } from '@pareto/parking/node';
import { openScaled } from './scale.js';
const arg = (n: string, d: string) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]!; };
const { app } = await openScaled(loadFixtures(), Number(arg('staff', '1')), Number(arg('years', '1')));
const call = async (label: string, method: string, url: string, user: string, body?: unknown) => {
  const s = performance.now();
  const r = await app.request(url, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const t = await r.text();
  console.log(`${(performance.now() - s).toFixed(0).padStart(6)} ms ${r.status} ${label} ${r.status >= 400 ? t.slice(0, 120) : ''}`);
};
await call('employee releases a day', 'POST', '/api/me/releases', 'E-0001', { dates: ['2026-12-14'] });
await call('employee books a day', 'POST', '/api/me/bookings', 'E-0002', { carParkId: 'lhq-garage', dates: ['2026-12-15'] });
await call('employee books another day', 'POST', '/api/me/bookings', 'E-0007', { carParkId: 'lhq-garage', dates: ['2026-12-16'] });
await call('desk note', 'PUT', '/api/desk/notes/person/E-0002', 'desk-mobility', { text: 'x' });
const rounds = await (await app.request('/api/rounds', { headers: { 'X-Demo-User': 'desk-mobility' } })).json();
const y = (rounds.rounds ?? rounds).find((r: { kind: string; status: string }) => r.kind === 'yearly' && r.status !== 'published');
if (y) {
  await call(`simulate ${y.id}`, 'POST', `/api/rounds/${y.id}/simulate`, 'desk-mobility', {});
  await call(`run ${y.id}`, 'POST', `/api/rounds/${y.id}/run`, 'desk-mobility', {});
}
process.exit(0);
