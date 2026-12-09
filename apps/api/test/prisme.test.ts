import { describe, expect, it } from 'vitest';
import { decodeEvent, gridFrom, lv95ToWgs84, type ReachDeps, type ReachRouting } from '@pareto/reach';
import { prismeRoutes } from '../src/prisme.js';

// Two hectares east of the site, a stop in the second.
const E0 = 2_500_000;
const N0 = 1_150_000;
const site = lv95ToWgs84(E0 + 10_050, N0 + 2_050);
const stop = lv95ToWgs84(E0 + 11_050, N0 + 2_050);

function fake(): { deps: ReachDeps; calls: () => number } {
  let calls = 0;
  const routing: ReachRouting = {
    async transit() {
      calls++;
      return [{ key: 's', name: 'Stop', ...stop, minutes: 12 }];
    },
    street: async (_mode, _one, many) => many.map(() => 9),
    car: async (_one, many) => many.map(() => 6),
  };
  const ids = [20 * 1000 + 102, 20 * 1000 + 110];
  const grid = gridFrom(
    { format: 'pareto-density/1', cellM: 100, e0: E0, n0: N0, width: 1000, radiusM: 1000, sources: { residents: { name: 'test', year: 2024 }, jobs: null }, key: [ids[0]!, ids[1]! - ids[0]!], res: [40, 80] },
    { working: [20, 50], young: [5, 10], senior: [8, 16] },
  );
  return { deps: { grid, routing, parkRail: [], cityParkRide: [], drives: {}, parkingMinutes: () => 5 }, calls: () => calls };
}

const ask = (app: ReturnType<typeof prismeRoutes>, body: unknown) => app.request('/field', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const REQ = { ...site, dir: 'to', day: 'weekday', from: '07:00', to: '08:00' };

describe('POST /api/prisme/field', () => {
  it('streams the computation, line by line, and ends with the field', async () => {
    const f = fake();
    const app = prismeRoutes({ motisUrl: 'http://motis.test' }, () => f.deps);
    const res = await ask(app, REQ);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('ndjson');
    const events = (await res.text()).trim().split('\n').map(decodeEvent);
    expect(events[0]!.t).toBe('start');
    expect(events.some((e) => e.t === 'progress')).toBe(true);
    expect(events.some((e) => e.t === 'cells')).toBe(true);
    const last = events.at(-1)!;
    expect(last.t).toBe('field');
    if (last.t === 'field') {
      expect(last.field.n).toBe(2);
      expect(Array.from(last.field.car)).toEqual([11, 11]);
      expect(Array.from(last.field.wa)).toEqual([20, 50]);
    }
  });

  it('answers the same request again from memory', async () => {
    const f = fake();
    const app = prismeRoutes({ motisUrl: 'http://motis.test' }, () => f.deps);
    await (await ask(app, REQ)).text();
    const asked = f.calls();
    const again = (await (await ask(app, REQ)).text()).trim().split('\n').map(decodeEvent);
    expect(f.calls()).toBe(asked);
    expect(again.map((e) => e.t)).toEqual(['start', 'field']);
  });

  it('says so when the routing fails, and tries again the next time', async () => {
    const f = fake();
    f.deps.routing.car = async () => {
      throw new Error('valhalla is down');
    };
    const app = prismeRoutes({ motisUrl: 'http://motis.test' }, () => f.deps);
    const events = (await (await ask(app, REQ)).text()).trim().split('\n').map(decodeEvent);
    expect(events.at(-1)).toEqual({ t: 'error', message: 'routing' });
    f.deps.routing.car = async (_one, many) => many.map(() => 6);
    const again = (await (await ask(app, REQ)).text()).trim().split('\n').map(decodeEvent);
    expect(again.at(-1)!.t).toBe('field');
  });

  it('refuses a request it cannot compute', async () => {
    const app = prismeRoutes({ motisUrl: 'http://motis.test' }, () => fake().deps);
    expect((await ask(app, { ...REQ, lat: 48.86, lon: 2.35 })).status).toBe(400);
    expect((await ask(app, { ...REQ, from: '09:00', to: '08:00' })).status).toBe(400);
    expect((await ask(app, 'x')).status).toBe(400);
  });
});
