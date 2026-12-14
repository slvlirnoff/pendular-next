/**
 * sim-world-1 (14 Dec): fixes from the first simulation on the year-run data.
 * - a year-run upload (file record kept, bytes not) opens as its sample document, not 410;
 * - results are promised two working days after the round runs;
 * - a visitor day takes its plate later, and is cancelled from the offer page.
 */
import { describe, expect, it } from 'vitest';
import { defaultCampaign } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const START = new URL('../../../data/demo/world/state.json.gz', import.meta.url).pathname;

describe('sim-world-1', () => {
  it('a file of the saved start state opens as a sample PDF', async () => {
    const app = createApp(fx, { startState: START });
    const res = await app.request('/api/files/F-E-0007-0001?reason=check', { headers: { 'X-Demo-User': 'desk-mobility' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/pdf');
  });

  it('results are promised two working days after the run', () => {
    const c = defaultCampaign({ id: 'r', opensAt: '2026-10-01T00:00:00+02:00', closesAt: '2026-12-14T23:59:00+01:00', runsAt: '2026-12-15T06:00:00+01:00' });
    expect(c.dates.find((d) => d.step === 'results')?.on).toBe('2026-12-17');
    // A Thursday run: the Monday after.
    const t = defaultCampaign({ id: 'r', opensAt: '2026-10-01T00:00:00+02:00', closesAt: '2026-12-16T23:59:00+01:00', runsAt: '2026-12-17T06:00:00+01:00' });
    expect(t.dates.find((d) => d.step === 'results')?.on).toBe('2026-12-21');
  });

  it('a visitor day: booked over several days, plate given later, cancelled', async () => {
    const app = createApp(fx);
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': 'E-0001' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const made = await call('POST', '/api/me/bookings', { carParkId: 'lhq-garage', dates: ['2026-12-17', '2026-12-18'], part: 'full', visitor: 'Net Plus Nettoyage, team 3' });
    expect(made.status, JSON.stringify(made.body)).toBe(200);
    expect(made.body).toHaveLength(2);
    const id = made.body[0].id as string;
    const plated = await call('PUT', `/api/me/bookings/${id}/visitor`, { plate: 'vd 512 330', arrival: '07:00' });
    expect(plated.status, JSON.stringify(plated.body)).toBe(200);
    expect(plated.body).toMatchObject({ plate: 'VD 512 330', arrival: '07:00' });
    expect((await call('PUT', `/api/me/bookings/${id}/visitor`, { arrival: '7h' })).status).toBe(400);
    const offers = await call('GET', '/api/me/offers');
    const held = (offers.body as { offer: { type: string }; heldDays?: { bookingId?: string; plate?: string }[] }[]).find((o) => o.offer.type === 'visitor')?.heldDays ?? [];
    expect(held.find((d) => d.bookingId === id)).toMatchObject({ plate: 'VD 512 330' });
    expect((await call('DELETE', `/api/me/bookings/${id}`)).body.status).toBe('cancelled');
    expect((await call('PUT', `/api/me/bookings/${id}/visitor`, { plate: 'VD 1' })).status).toBe(409);
  });
});
