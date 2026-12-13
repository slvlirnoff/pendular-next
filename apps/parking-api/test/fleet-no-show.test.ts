/**
 * Ticket T-012 (usage simulation run 5): a pool-car booking nobody took out kept reading "Booked"
 * in the person's app after its end. When the clock moves past a booking's end and it was never
 * taken out, it closes as a no-show ("Not picked up"), as the API and in mock mode.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Res = { status: number; body: any };
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<Res>;

const real = (): Call => {
  const app = createApp(fx);
  return async (path, user = 'desk-fleet', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
};
const mock = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (url, user = 'desk-fleet', method = 'GET', body) => {
    const r = await api.handle({ method, url, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body };
  };
};

describe.each([
  ['api', real],
  ['mock', mock],
])('A booking nobody took out closes as a no-show (%s)', (_, make) => {
  it('reads "Not picked up" once its end has passed, not before', async () => {
    const call = make();
    const status = async () => (await call('/api/me/fleet-bookings/FB-00424', 'E-0185')).body.booking.status;
    const noShows = async () => (await call('/api/fleet/vehicles/FV-02')).body.last90.noShows;
    const before = await noShows();
    await call('/api/demo/clock', 'desk-mobility', 'POST', { now: '2026-12-09T14:00:00+01:00' });
    expect(await status()).toBe('confirmed');
    await call('/api/demo/clock', 'desk-mobility', 'POST', { now: '2026-12-09T15:00:00+01:00' });
    expect(await status()).toBe('noShow');
    expect(await noShows()).toBe(before + 1);
    const later = (await call('/api/me/fleet-bookings', 'E-0185')).body;
    expect(JSON.stringify(later)).toContain('"noShow"');
  });
});
