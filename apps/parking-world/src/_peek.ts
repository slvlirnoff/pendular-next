import { loadFixtures } from '@pareto/parking/node';
import { demoOnboardingCalls, fillPath } from '@pareto/parking/contract';
import { Tool } from './api.js';
const fx = loadFixtures();
const tool = await Tool.open(fx);
console.log((await tool.call('POST', '/api/demo/clock', 'desk-mobility', { now: '2026-01-05T07:00:00+01:00' })).status);
console.log('blank', (await tool.call('POST', '/api/demo/blank', 'desk-mobility', {})).status);
const t0 = Date.now();
for (const c of demoOnboardingCalls(fx)) {
  const [m, p] = c.key.split(' ') as [string, string];
  const r = await tool.call<any>(m, fillPath(p, c.params), 'desk-mobility', c.body);
  if (r.status !== 200) { console.log('FAIL', c.key, r.status, JSON.stringify(r.body).slice(0, 300)); break; }
}
console.log('onboard ms', Date.now() - t0, 'now', tool.now);
const db = tool.db;
for (const k of ['employees','offers','carParks','pools','rounds','requests','grants','bookings','places','fleetVehicles','commutes'] as const) { try { console.log(k, (db.all(k as any) as any[]).length); } catch { console.log(k, '-'); } }
console.log(JSON.stringify((await tool.call<any>('GET', '/api/data-jobs', 'desk-mobility')).body).slice(0, 300));
console.log((db.all('rounds') as any[]).map((r) => `${r.id} ${r.status} ${r.opensAt} ${r.closesAt} ${r.runsAt} ${JSON.stringify(r.covers)}`).join('\n'));
console.log((db.all('offers') as any[]).map((o) => `${o.id} ${o.type} ${o.process} ${o.active}`).join('\n'));
