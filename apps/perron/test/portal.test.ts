/**
 * mybuxi's portal on its Perron: the vans and runs from mybuxi's dispatch, the search over riders (name, SwissPass,
 * booking, place, time), and cancelling a whole booking or a van run. In the public demo a visitor sees and cancels
 * only their own basket's riders.
 */
import { serve } from '@hono/node-server';
import { createOsdmClient } from '@pareto/osdm';
import type { BookingResponse, OfferCollectionResponse } from '@pareto/osdm/smapi';
import { stopRef } from '@pareto/osdm/smapi';
import type { TripCollectionResponse } from '@pareto/osdm/ondemand';
import type { Ticket } from '@pareto/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { configFromEnv, createPartners } from '../../partners/src/partners.js';
import { createPerron } from '../src/perron.js';
import type { OpsRun } from '../src/portal.js';

const BASE = 19250;
const url = (n: number) => `http://127.0.0.1:${BASE + n}`;
let close: () => void;

beforeAll(async () => {
  process.env.ONDEMAND_WEBHOOK_URL = `${url(12)}/x-perron/webhooks/osdm`;
  const cfg = configFromEnv({ PARTNERS_HUB_PORT: String(BASE), SWISSPASS_PORT: String(BASE + 1), STRIPE_MOCK_PORT: String(BASE + 2), SMAPI_PORT: String(BASE + 3), ONDEMAND_PORT: String(BASE + 4), ONDEMAND_PUBLIC_URL: url(4), MAILPIT_API: 'http://127.0.0.1:9', DEMO_RESET_EVERY_S: '0' });
  const p = createPartners(cfg);
  const mock = serve({ fetch: p.byName.ondemand.app.fetch, port: BASE + 4, hostname: '127.0.0.1' });
  const common = { id: 'mybuxi' as const, name: 'mybuxi', code: '9039', upstream: url(4), tokenUrl: `${url(4)}/oauth/token`, client: { id: 'perron', secret: 'perron-demo-secret' }, portal: true, marketplaces: [{ name: 'Plaza', key: 'k' }] };
  // The public demo's Perron (one basket per visitor) and an operator's own (everything).
  const pub = createPerron({ ...common, publicUrl: url(12), demoPublic: true });
  const own = createPerron({ ...common, publicUrl: url(13) });
  const a = serve({ fetch: pub.app.fetch, port: BASE + 12, hostname: '127.0.0.1' });
  const b = serve({ fetch: own.app.fetch, port: BASE + 13, hostname: '127.0.0.1' });
  close = () => { mock.close(); a.close(); b.close(); };
});
afterAll(() => close());

const key = { 'X-Perron-Key': 'k' };
/** Tomorrow 10:00 in Zurich (09:00 UTC in winter): in service hours, beyond the seeded rides of the next hours. */
const at = (() => { const d = new Date(Date.now() + 86400_000); d.setUTCHours(9, 0, 0, 0); return d; })();
const day = at.toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' });

async function book(port: number, basket: string, people: { first: string; last: string; born: string; swisspass?: string }[], from = '8505165', to = '8505163') {
  const od = createOsdmClient({ base: url(port), tokenUrl: `${url(port)}/oauth/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': basket } });
  const riders = people.map((p, i) => ({ externalRef: `T${i + 1}`, type: 'PERSON', dateOfBirth: p.born }));
  const t = await od.post<TripCollectionResponse>('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(from) }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(to) }, departureTime: at.toISOString(), parameters: { numberOfPassengers: people.length } });
  const o = await od.post<OfferCollectionResponse>('/offers', { tripIds: [t.trips[0]!.id], anonymousPassengerSpecifications: riders });
  const b = await od.post<BookingResponse>('/bookings', {
    offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: riders.map((r) => r.externalRef) }],
    passengerSpecifications: people.map((p, i) => ({ ...riders[i], detail: { firstName: p.first, lastName: p.last }, ...(p.swisspass ? { 'x-swisspass': p.swisspass } : {}) })),
    purchaser: { externalRef: 'purchaser', detail: { firstName: people[0]!.first, lastName: people[0]!.last, email: 'demo@example.ch' } },
  });
  await od.post(`/bookings/${b.booking!.id}/fulfillments`, {});
  return { id: b.booking!.id, od };
}
const records = async (port: number, booking: string) => ((await (await fetch(`${url(port)}/x-perron/tickets?booking=${booking}`, { headers: key })).json()) as { records: { value: Ticket }[] }).records.map((r) => r.value);
/** mybuxi's back office, as its Perron reaches it (the Perron's own client). */
const backOffice = () => createOsdmClient({ base: url(4), tokenUrl: `${url(4)}/oauth/token`, clientId: 'perron', clientSecret: 'perron-demo-secret' });
const cancel = (port: number, f: Record<string, string>) => fetch(`${url(port)}/portal/cancel`, { method: 'POST', body: new URLSearchParams(f), redirect: 'manual' });

describe('mybuxi portal', () => {
  it('keeps the back office (dispatch, cancellations) to the Perron\'s own client', async () => {
    for (const [id, secret] of [['plaza-demo', 'plaza-demo-secret'], ['paths', 'paths-demo-secret']]) {
      const od = createOsdmClient({ base: url(4), tokenUrl: `${url(4)}/oauth/token`, clientId: id!, clientSecret: secret! });
      await expect(od.get('/x-operations')).rejects.toMatchObject({ status: 403 });
      await expect(od.post('/x-operator-cancel', { reason: 'service_disruption', runs: ['pool_1'] })).rejects.toMatchObject({ status: 403 });
      await expect(od.post('/bookings/x/fulfillments/y/x-operator-cancel', { reason: 'service_disruption' })).rejects.toMatchObject({ status: 403 });
      await expect(od.post('/x-passes/MBX-W-AAAAAA/x-cancel', {})).rejects.toMatchObject({ status: 403 });
    }
    expect((await backOffice().get<{ runs: OpsRun[] }>('/x-operations')).runs).toBeDefined();
  });


  it('shows the day: vans, runs, seats and the basket\'s riders, and finds them by SwissPass, name, booking or place', async () => {
    const keller = await book(12, 'B-KELLER', [{ first: 'Anna', last: 'Keller', born: '1984-03-02', swisspass: '508-114-772' }, { first: 'Mia', last: 'Keller', born: '2016-06-21' }]);
    await book(12, 'B-OTHER', [{ first: 'Luca', last: 'Bianchi', born: '1990-01-01' }]);
    const page = await (await fetch(`${url(12)}/portal?basket=B-KELLER`)).text();
    // Lands on the day of the basket's ride, with the vans.
    expect(page).toContain(`value="${day}"`);
    expect(page).toContain('Bus 1');
    expect(page).toContain('Anna Keller');
    expect(page).toContain('SwissPass 508-114-772');
    expect(page).toContain('child 10');
    expect(page).toContain('Cancel booking (2)');
    // Another visitor's rider never shows by name.
    expect(page).not.toContain('Bianchi');

    const search = async (q: Record<string, string>) => (await fetch(`${url(12)}/portal?${new URLSearchParams({ basket: 'B-KELLER', ...q })}`)).text();
    expect(await search({ q: '508114772' })).toContain('Anna Keller');
    expect(await search({ q: 'keller realp' })).toContain('Mia Keller');
    expect(await search({ q: keller.id })).toContain('Anna Keller');
    expect(await search({ q: 'bianchi' })).toContain('No booking matches');
    expect(await search({ day, from: '09:30', to: '10:30' })).toContain('Anna Keller');
    expect(await search({ day, from: '13:00', to: '14:00' })).toContain('No booking matches');
    // A run of seeded rides only is not the visitor's to cancel, and the refusal keeps their basket and day.
    const ops = await backOffice().get<{ runs: OpsRun[] }>('/x-operations');
    const seeded = ops.runs.find((r) => Date.parse(r.end) > Date.now() && new Date(r.start).toLocaleDateString('sv-SE', { timeZone: 'Europe/Zurich' }) === day && r.rides.every((x) => x.kind === 'background'));
    if (seeded) {
      const r = await cancel(12, { scope: 'run', id: seeded.id, basket: 'B-KELLER', reason: 'vehicle_unavailable', back: `day=${day}` });
      expect(r.status).toBe(409);
      const html = await r.text();
      expect(html).toContain('None of your bookings is on this run');
      expect(html).toContain('Anna Keller');
      expect(html).toContain(`value="${day}"`);
    }
    // Without a basket the public portal names no one.
    expect(await (await fetch(`${url(12)}/portal`)).text()).not.toContain('Keller');
  });

  it('cancels a whole booking in one step, and only the visitor\'s own in the public demo', async () => {
    const mine = await book(12, 'B-FAM', [{ first: 'Eva', last: 'Roth', born: '1980-05-05' }, { first: 'Jon', last: 'Roth', born: '1979-02-02' }], '8505119', '8505165');
    const theirs = await book(12, 'B-STRANGER', [{ first: 'Ida', last: 'Frei', born: '1970-07-07' }], '8505119', '8505165');
    expect((await cancel(12, { scope: 'booking', id: theirs.id, basket: 'B-FAM', reason: 'service_disruption' })).status).toBe(404);
    const r = await cancel(12, { scope: 'booking', id: mine.id, basket: 'B-FAM', reason: 'service_disruption', back: `day=${day}` });
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toContain('cancelled=2');
    for (const t of await records(12, mine.id)) expect(t).toMatchObject({ status: 'cancelled', cancelledBy: 'operator', cancelReason: 'service_disruption' });
    expect((await records(12, theirs.id))[0]!.status).toBe('active');
  });

  it('cancels a van run and a van\'s day; the public demo refuses a run other visitors share', async () => {
    const a = await book(13, 'B-RUN1', [{ first: 'Max', last: 'Arnold', born: '1975-01-01' }], '8505164', '8505165');
    const b = await book(13, 'B-RUN2', [{ first: 'Zoe', last: 'Baumann', born: '1999-01-01' }], '8505164', '8505165');
    const ops = await backOffice().get<{ runs: OpsRun[] }>(`/x-operations?from=${encodeURIComponent(new Date(at.getTime() - 3600_000).toISOString())}`);
    const run = ops.runs.find((x) => x.rides.some((r) => r.bookingId === a.id))!;
    expect(run.rides.find((r) => r.bookingId === a.id)!.riders![0]!.fulfillmentId).toBeTruthy();
    const page = await (await fetch(`${url(13)}/portal?day=${day}`)).text();
    expect(page).toContain('Max Arnold');
    expect(page).toContain('Cancel run');
    const pooled = run.rides.some((r) => r.bookingId === b.id);
    if (pooled) {
      // The public Perron would not cancel it for one visitor (its records hold none of these; still a refusal, not a cancel).
      expect((await cancel(12, { scope: 'run', id: run.id, basket: 'B-RUN1', reason: 'vehicle_unavailable', back: `day=${day}` })).status).toBe(409);
    }
    const r = await cancel(13, { scope: 'run', id: run.id, reason: 'vehicle_unavailable', back: `day=${day}` });
    expect(r.status).toBe(303);
    expect((await records(13, a.id))[0]).toMatchObject({ status: 'cancelled', cancelReason: 'vehicle_unavailable' });
    if (pooled) expect((await records(13, b.id))[0]!.status).toBe('cancelled');
    const after = await backOffice().get<{ runs: OpsRun[] }>(`/x-operations?from=${encodeURIComponent(new Date(at.getTime() - 3600_000).toISOString())}`);
    expect(after.runs.some((x) => x.id === run.id)).toBe(false);

    // Van out of service: every run it has left that day.
    const c = await book(13, 'B-VAN', [{ first: 'Lia', last: 'Gerber', born: '1988-01-01' }], '8505163', '8505165');
    const ops2 = await backOffice().get<{ runs: OpsRun[] }>(`/x-operations?from=${encodeURIComponent(new Date(at.getTime() - 3600_000).toISOString())}`);
    const van = ops2.runs.find((x) => x.rides.some((r) => r.bookingId === c.id))!.vehicleId;
    expect((await cancel(13, { scope: 'van', id: van, reason: 'vehicle_unavailable', back: `day=${day}` })).status).toBe(303);
    expect((await records(13, c.id))[0]!.status).toBe('cancelled');
    const ops3 = await backOffice().get<{ runs: OpsRun[] }>(`/x-operations?from=${encodeURIComponent(new Date(at.getTime() - 3600_000).toISOString())}&to=${encodeURIComponent(new Date(at.getTime() + 15 * 3600_000).toISOString())}`);
    expect(ops3.runs.filter((x) => x.vehicleId === van && Date.parse(x.end) > Date.now())).toHaveLength(0);
  });
});
