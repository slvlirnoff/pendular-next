import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOsdmClient } from '@pareto/osdm';
import type { BookingResponse, OfferCollectionResponse } from '@pareto/osdm/smapi';
import { stopRef, SWISS_CARDS } from '@pareto/osdm/smapi';
import type { TripCollectionResponse } from '@pareto/osdm/ondemand';
import { pickupWindowAsked } from '../src/ondemand/index.js';
import { OsdmFares } from '../../../packages/paths/src/osdmFares.js';
import { bus } from '../src/shared/log.js';
import { startPartners } from './helpers.js';

let p: Awaited<ReturnType<typeof startPartners>>;
beforeAll(async () => { p = await startPartners(19500); });
afterAll(async () => { await p.close(); });

const at = () => { const d = new Date(Date.now() + 2 * 86400_000); d.setUTCHours(9, 30, 0, 0); return d; };
const pax = [{ externalRef: 'anna', type: 'PERSON', dateOfBirth: '1988-04-12' }];
const specs = [{ ...pax[0]!, detail: { firstName: 'Anna', lastName: 'Muster' } }];
const min = 60_000;

describe('the pick-up window a shop shows is the one booked', () => {
  it('keeps the window of x-pickupWindow on the booking, the ride (portal) and after narrowing', async () => {
    const od = createOsdmClient({ base: p.url(4), tokenUrl: `${p.url(4)}/oauth/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': 'B-WIN' } });
    const t = await od.post<TripCollectionResponse>('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505163') }, departureTime: at().toISOString(), parameters: { numberOfPassengers: 1 } });
    const trip = t.trips[0]!;
    const leg = trip.legs[0]!.continuousLeg!;
    const pickup = Date.parse(trip.startTime);
    // The operator's own window is wider (±15 min, from the time asked).
    expect(Date.parse(leg.timeWindowEnd!) - pickup).toBe(15 * min);
    const o = await od.post<OfferCollectionResponse>('/offers', { tripIds: [trip.id], anonymousPassengerSpecifications: pax });
    const shown = { start: new Date(pickup).toISOString(), end: new Date(pickup + 10 * min).toISOString() };
    const b = await od.post<BookingResponse>('/bookings', { offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: ['anna'], 'x-pickupWindow': shown }], passengerSpecifications: specs });
    const booked = b.booking!.trips![0]!.legs[0]!.continuousLeg!;
    expect([booked.timeWindowStart, booked.timeWindowEnd]).toEqual([shown.start, shown.end]);
    // The trip the offer was made for keeps the operator's window (another shop may book it differently).
    const st = await (await fetch(`${p.url(0)}/state?basket=B-WIN`)).json();
    const ride = st.ondemand.rides.find((r: { bookingId: string }) => r.bookingId === b.booking!.id);
    expect([ride.windowStart, ride.windowEnd]).toEqual([shown.start, shown.end]);

    await od.post(`/bookings/${b.booking!.id}/fulfillments`, {});
    // The dispatcher narrows the window: never outside the one booked.
    await fetch(`${p.url(4)}/console/rides/${b.booking!.id}/advance`, { method: 'POST' });
    const again = await od.get<BookingResponse>(`/bookings/${b.booking!.id}`);
    const narrowed = again.booking!.trips![0]!.legs[0]!.continuousLeg!;
    expect(Date.parse(narrowed.timeWindowStart!)).toBeGreaterThanOrEqual(Date.parse(shown.start));
    expect(Date.parse(narrowed.timeWindowEnd!)).toBeLessThanOrEqual(Date.parse(shown.end));
    expect(Date.parse(narrowed.timeWindowEnd!)).toBeLessThan(Date.parse(shown.end));
  });

  it('accepts only a window that holds the pick-up, within 15 min of it', () => {
    const p0 = '2027-01-20T09:30:00.000Z';
    const w = (s: number, e: number) => ({ offers: [{ offerId: 'o1', 'x-pickupWindow': { start: new Date(Date.parse(p0) + s * min).toISOString(), end: new Date(Date.parse(p0) + e * min).toISOString() } }] });
    expect(pickupWindowAsked(w(-10, 0), 'o1', p0)).toEqual({ start: '2027-01-20T09:20:00.000Z', end: p0 });
    expect(pickupWindowAsked(w(0, 10), 'o1', p0)).toBeTruthy();
    expect(pickupWindowAsked(w(1, 10), 'o1', p0)).toBeUndefined();
    expect(pickupWindowAsked(w(-20, 0), 'o1', p0)).toBeUndefined();
    expect(pickupWindowAsked(w(0, 10), 'o2', p0)).toBeUndefined();
    expect(pickupWindowAsked({ offers: [{ offerId: 'o1' }] }, 'o1', p0)).toBeUndefined();
  });
});

describe('SBB mock prices a trip as one ticket', () => {
  it('costs the same with a change of train as without', async () => {
    const smapi = createOsdmClient({ base: p.url(3), tokenUrl: `${p.url(3)}/oauth2/v2.0/token`, clientId: 'paths', clientSecret: 'paths-demo-secret' });
    const dep = at();
    const leg = (from: string, to: string, d: number, a: number) => ({ timedLeg: {
      start: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(from) }, serviceDeparture: { timetabledTime: new Date(dep.getTime() + d * min).toISOString() } },
      end: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(to) }, serviceArrival: { timetabledTime: new Date(dep.getTime() + a * min).toISOString() } },
      service: { carriers: [{ ref: 'SBB' }], vehicleNumbers: [], publishedServiceName: 'IR' } } });
    const half = [{ externalRef: 'anna', type: 'PERSON', dateOfBirth: '1988-04-12', cards: [SWISS_CARDS.halfFare] }];
    const price = async (legs: unknown[]) => {
      const r = await smapi.post<OfferCollectionResponse>('/offers', { tripSpecifications: [{ legs }], anonymousPassengerSpecifications: half });
      return r.offers!.find((o) => o.products?.[0]?.travelClass === 'SECOND')!.offerSummary!.minimalPrice.amount / 100;
    };
    // Zürich HB → Göschenen direct, and with a change at Arth-Goldau (the IC 2 then the IR 26).
    const direct = await price([leg('8503000', '8505119', 0, 100)]);
    const change = await price([leg('8503000', '8505004', 0, 45), leg('8505004', '8505119', 49, 110)]);
    expect(change).toBe(direct);
    expect(direct).toBe(20);
  });
});

describe('Paths asks the SBB mock for the price the shop charges (FARES_OSDM)', () => {
  it('gets the Half Fare price of the trip, marked as the shop\'s, and keeps it', async () => {
    let calls = 0;
    const fares = new OsdmFares({ base: p.url(3), clientId: 'paths', clientSecret: 'paths-demo-secret', fetch: (u, i) => { if (String(u).endsWith('/offers')) calls++; return fetch(u, i); } });
    const dep = at();
    const iso = (m: number) => new Date(dep.getTime() + m * min).toISOString();
    const leg = (from: string, to: string, d: number, a: number) => ({ from, to, departure: iso(d), arrival: iso(a), date: iso(d).slice(0, 10), operator: '11', category: 'IR', number: '2317', mode: 'rail' });
    const trips = [
      { id: 'tdirect', legs: [leg('8503000', '8505119', 0, 100)] },
      { id: 'tchange', legs: [leg('8503000', '8505004', 0, 45), leg('8505004', '8505119', 49, 110)] },
    ];
    const got = await fares.fares(trips, true);
    expect(got.tdirect).toMatchObject({ shop: true, second: { chf: 20 } });
    expect(got.tchange?.second?.chf).toBe(20);
    expect(got.tdirect?.first?.chf).toBeGreaterThan(20);
    const full = await fares.fares([trips[0]!], false);
    expect(full.tdirect?.second?.chf).toBe(40);
    const before = calls;
    await fares.fares(trips, true);
    expect(calls).toBe(before);
  });

  it('asks one token for trips priced at once, and stays out of the mock\'s log', async () => {
    let tokens = 0;
    const since = Date.now();
    const fares = new OsdmFares({ base: p.url(3), clientId: 'paths', clientSecret: 'paths-demo-secret', fetch: (u, i) => { if (String(u).includes('/token')) tokens++; return fetch(u, i); } });
    const dep = at();
    const iso = (m: number) => new Date(dep.getTime() + m * min).toISOString();
    const trips = Array.from({ length: 12 }, (_, k) => ({ id: `t${k}`, legs: [{ from: '8503000', to: '8505119', departure: iso(k * 60), arrival: iso(k * 60 + 100), date: iso(0).slice(0, 10), operator: '11', category: 'IR', number: String(k), mode: 'rail' }] }));
    const got = await fares.fares(trips, true);
    expect(Object.values(got).every((f) => f?.second?.chf === 20)).toBe(true);
    expect(tokens).toBe(1);
    // Neither the token nor the 12 price requests are in the log the consoles and the hub show.
    const lines = bus.list({ partner: 'smapi' }).filter((e) => Date.parse(e.ts) >= since);
    expect(lines).toEqual([]);
  });

  it('answers nothing when the seller refuses (wrong client)', async () => {
    const fares = new OsdmFares({ base: p.url(3), clientId: 'paths', clientSecret: 'wrong' });
    const dep = at().toISOString();
    expect(await fares.fares([{ id: 't1', legs: [{ from: '8503000', to: '8505119', departure: dep, arrival: dep, date: dep.slice(0, 10), operator: '11', category: 'IR', number: '1', mode: 'rail' }] }], true)).toEqual({ t1: null });
  });
});
