import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOsdmClient } from '@pareto/osdm';
import type { BookingResponse, FulfillmentCollectionResponse, OfferCollectionResponse, RefundOfferCollectionResponse } from '@pareto/osdm/smapi';
import { stopRef, SWISS_CARDS } from '@pareto/osdm/smapi';
import type { TripCollectionResponse } from '@pareto/osdm/ondemand';
import { startPartners } from './helpers.js';

let p: Awaited<ReturnType<typeof startPartners>>;
beforeAll(async () => { p = await startPartners(18500); });
afterAll(async () => { await p.close(); });

const family = [
  { externalRef: 'anna', type: 'PERSON', dateOfBirth: '1988-04-12' },
  { externalRef: 'marc', type: 'PERSON', dateOfBirth: '1986-11-02' },
  { externalRef: 'lea', type: 'PERSON', dateOfBirth: '2012-05-20' },
  { externalRef: 'ben', type: 'PERSON', dateOfBirth: '2013-08-01', cards: [SWISS_CARDS.halfFare] },
];
const specs = family.map((f) => ({ ...f, detail: { firstName: f.externalRef, lastName: 'Muster' } }));
const at = () => { const d = new Date(Date.now() + 3 * 86400_000); d.setUTCHours(8, 0, 0, 0); return d; };
const client = (n: number, token: string, basket: string) => createOsdmClient({ base: p.url(n), tokenUrl: `${p.url(n)}${token}`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': basket } });
const status = (e: unknown) => (e as { status: number }).status;

describe('refunds and partial parties', () => {
  it('SMAPI: refunding one traveller then the rest never pays out more than the booking', async () => {
    const smapi = client(3, '/oauth2/v2.0/token', 'B-REF');
    const dep = at();
    const res = await smapi.post<OfferCollectionResponse>('/offers', {
      tripSpecifications: [{ legs: [{ timedLeg: {
        start: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8503000') }, serviceDeparture: { timetabledTime: dep.toISOString() } },
        end: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505119') }, serviceArrival: { timetabledTime: new Date(dep.getTime() + 100 * 60_000).toISOString() } },
        service: { carriers: [{ ref: 'SBB' }], vehicleNumbers: [], publishedServiceName: 'IR 26' } } }] }],
      anonymousPassengerSpecifications: family,
    });
    const offer = res.offers!.find((o) => o.products?.[0]?.travelClass === 'SECOND')!;
    const b = await smapi.post<BookingResponse>('/bookings', { offers: [{ offerId: offer.offerId, passengerRefs: family.map((f) => f.externalRef) }], passengerSpecifications: specs });
    const id = b.booking!.id;
    const total = b.booking!.provisionalPrice!.amount;
    const ff = await smapi.post<FulfillmentCollectionResponse>(`/bookings/${id}/fulfillments`, {});
    const first = ff.fulfillments![0]!.id;
    // Two offers over the same ticket: only one can be confirmed.
    const ro1 = await smapi.post<RefundOfferCollectionResponse>(`/bookings/${id}/refund-offers`, { fulfillmentIds: [first] });
    const twin = await smapi.post<RefundOfferCollectionResponse>(`/bookings/${id}/refund-offers`, { fulfillmentIds: [first] });
    await smapi.patch(`/bookings/${id}/refund-offers/${ro1.refundOffers![0]!.id}`, { status: 'CONFIRMED' });
    expect(status(await smapi.patch(`/bookings/${id}/refund-offers/${twin.refundOffers![0]!.id}`, { status: 'CONFIRMED' }).catch((e: unknown) => e))).toBe(409);
    expect(status(await smapi.post(`/bookings/${id}/refund-offers`, { fulfillmentIds: [first] }).catch((e: unknown) => e))).toBe(409);
    // "Refund all" now covers the three tickets left.
    const rest = await smapi.post<RefundOfferCollectionResponse>(`/bookings/${id}/refund-offers`, {});
    expect(rest.refundOffers![0]!.fulfillments).toHaveLength(3);
    await smapi.patch(`/bookings/${id}/refund-offers/${rest.refundOffers![0]!.id}`, { status: 'CONFIRMED' });
    const after = await smapi.get<BookingResponse>(`/bookings/${id}`);
    expect(after.booking!.provisionalRefundAmount!.amount).toBe(total);
    expect(status(await smapi.post(`/bookings/${id}/refund-offers`, {}).catch((e: unknown) => e))).toBe(409);
  });

  it('myBuxi: an offer for two of four travellers holds two seats and issues two tickets; a partial refund frees a seat', async () => {
    const od = client(4, '/oauth/token', 'B-PART');
    const riders = family.slice(0, 2);
    const t = await od.post<TripCollectionResponse>('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505163') }, departureTime: new Date(at().getTime() + 3 * 3600_000).toISOString(), parameters: { numberOfPassengers: 2 } });
    const o = await od.post<OfferCollectionResponse>('/offers', { tripIds: [t.trips[0]!.id], anonymousPassengerSpecifications: riders });
    // The whole family is in passengerSpecifications (one booking for the trip), only two ride.
    const b = await od.post<BookingResponse>('/bookings', { offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: riders.map((r) => r.externalRef) }], passengerSpecifications: specs });
    const ride = async () => ((await (await fetch(`${p.url(0)}/state?basket=B-PART`)).json()).ondemand.rides as { bookingId: string; seats: number }[]).find((r) => r.bookingId === b.booking!.id)!;
    expect((await ride()).seats).toBe(2);
    const ff = await od.post<FulfillmentCollectionResponse>(`/bookings/${b.booking!.id}/fulfillments`, {});
    expect(ff.fulfillments).toHaveLength(2);
    const ro = await od.post<RefundOfferCollectionResponse>(`/bookings/${b.booking!.id}/refund-offers`, { fulfillmentIds: [ff.fulfillments![0]!.id] });
    expect(ro.refundOffers![0]!.refundableAmount.amount).toBe(1300);
    await od.patch(`/bookings/${b.booking!.id}/refund-offers/${ro.refundOffers![0]!.id}`, { status: 'CONFIRMED' });
    expect((await ride()).seats).toBe(1);
  });

  it('public mode: visitors see and switch only their own basket', async () => {
    process.env.DEMO_PUBLIC = '1';
    try {
      expect((await fetch(`${p.url(0)}/state`)).status).toBe(403);
      expect((await fetch(`${p.url(0)}/events`)).status).toBe(403);
      expect((await fetch(`${p.url(3)}/console/state`)).status).toBe(403);
      expect((await fetch(`${p.url(0)}/state?basket=B-PART`)).status).toBe(200);
      expect((await fetch(`${p.url(0)}/reset`, { method: 'POST' })).status).toBe(403);
      const global = await fetch(`${p.url(0)}/faults`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ partner: 'ondemand', name: 'shuttle_full', value: true }) });
      expect(global.status).toBe(403);
      const mine = await fetch(`${p.url(0)}/faults`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ partner: 'ondemand', name: 'shuttle_full', value: true, basket: 'B-ONE' }) });
      expect(mine.status).toBe(200);
      expect(p.byName.ondemand.faults.on('shuttle_full', 'B-ONE')).toBe(true);
      expect(p.byName.ondemand.faults.on('shuttle_full', 'B-TWO')).toBe(false);
      // The switch acts on requests of that basket only.
      const q = { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505119') }, departureTime: new Date(at().getTime() + 6 * 3600_000).toISOString() };
      const one = await client(4, '/oauth/token', 'B-ONE').post<TripCollectionResponse>('/trips-collection', q);
      const two = await client(4, '/oauth/token', 'B-TWO').post<TripCollectionResponse>('/trips-collection', q);
      expect(one.trips[0]!.startTime).not.toBe(two.trips[0]!.startTime);
      expect((await fetch(`${p.url(0)}/reset?basket=B-ONE`, { method: 'POST' })).status).toBe(200);
      expect(p.byName.ondemand.faults.on('shuttle_full', 'B-ONE')).toBe(false);
    } finally {
      delete process.env.DEMO_PUBLIC;
    }
  });
});
