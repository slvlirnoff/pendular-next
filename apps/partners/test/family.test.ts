import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOsdmClient } from '@pareto/osdm';
import type { BookingResponse, FulfillmentCollectionResponse, OfferCollectionResponse } from '@pareto/osdm/smapi';
import { stopRef, SWISS_CARDS } from '@pareto/osdm/smapi';
import type { TripCollectionResponse } from '@pareto/osdm/ondemand';
import { startPartners } from './helpers.js';

let p: Awaited<ReturnType<typeof startPartners>>;
beforeAll(async () => { p = await startPartners(18400); });
afterAll(async () => { await p.close(); });

// One parent books for the family: two adults (one with Half Fare, one with a GA), children of 9 and 4.
const family = [
  { externalRef: 'anna', type: 'PERSON', dateOfBirth: '1988-04-12', cards: [SWISS_CARDS.halfFare] },
  { externalRef: 'marc', type: 'PERSON', dateOfBirth: '1986-11-02', cards: [SWISS_CARDS.ga2] },
  { externalRef: 'lea', type: 'PERSON', dateOfBirth: '2017-05-20' },
  { externalRef: 'tim', type: 'PERSON', dateOfBirth: '2022-08-01' },
];
const details: Record<string, { firstName: string; lastName: string }> = { anna: { firstName: 'Anna', lastName: 'Muster' }, marc: { firstName: 'Marc', lastName: 'Muster' }, lea: { firstName: 'Lea', lastName: 'Muster' }, tim: { firstName: 'Tim', lastName: 'Muster' } };
const specs = family.map((f) => ({ ...f, detail: details[f.externalRef] }));
const purchaser = { detail: { firstName: 'Anna', lastName: 'Muster', email: 'anna.muster@example.ch', phoneNumber: '+41 79 555 01 12' } };
const at = () => { const d = new Date(Date.now() + 2 * 86400_000); d.setUTCHours(9, 30, 0, 0); return d; };

describe('a family in one booking', () => {
  it('SMAPI prices each traveller with their own card and age, and issues one ticket each', async () => {
    const smapi = createOsdmClient({ base: p.url(3), tokenUrl: `${p.url(3)}/oauth2/v2.0/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': 'B-FAM' } });
    const dep = at();
    const res = await smapi.post<OfferCollectionResponse>('/offers', {
      tripSpecifications: [{ legs: [{ timedLeg: {
        start: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8503000') }, serviceDeparture: { timetabledTime: dep.toISOString() } },
        end: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505119') }, serviceArrival: { timetabledTime: new Date(dep.getTime() + 100 * 60_000).toISOString() } },
        service: { carriers: [{ ref: 'SBB' }], vehicleNumbers: [], publishedServiceName: 'IR 26' } } }] }],
      anonymousPassengerSpecifications: family,
    });
    const offer = res.offers!.find((o) => o.products?.[0]?.travelClass === 'SECOND')!;
    const by = Object.fromEntries(offer.admissionOfferParts!.map((a) => [a.passengerRefs[0], a.price.amount / 100]));
    expect(by.marc).toBe(0); // GA
    expect(by.tim).toBe(0); // under 6
    expect(by.lea).toBe(by.anna); // child = half fare
    expect(by.anna).toBeGreaterThan(0);
    // An offer naming someone it was not priced for is refused.
    await expect(smapi.post('/bookings', { offers: [{ offerId: offer.offerId, passengerRefs: ['anna', 'ghost'] }], passengerSpecifications: specs })).rejects.toMatchObject({ status: 400 });
    const b = await smapi.post<BookingResponse>('/bookings', { offers: [{ offerId: offer.offerId, passengerRefs: family.map((f) => f.externalRef) }], passengerSpecifications: specs, purchaser });
    expect(b.booking!.passengers).toHaveLength(4);
    expect(b.booking!.purchaser?.detail?.email).toBe('anna.muster@example.ch');
    const ff = await smapi.post<FulfillmentCollectionResponse>(`/bookings/${b.booking!.id}/fulfillments`, {});
    expect(ff.fulfillments).toHaveLength(4);
    expect(new Set(ff.fulfillments!.map((f) => f.fulfillmentParts?.[0]?.passengerRef)).size).toBe(4);
    const st = await (await fetch(`${p.url(0)}/state?basket=B-FAM`)).json();
    expect(st.smapi.bookings[0]).toMatchObject({ purchaser: 'Anna Muster' });
    expect(st.smapi.bookings[0].passengers.map((x: { name: string }) => x.name)).toEqual(['Anna Muster', 'Marc Muster', 'Lea Muster', 'Tim Muster']);
  });

  it('mybuxi seats the whole family in one van and charges per rider', async () => {
    const od = createOsdmClient({ base: p.url(4), tokenUrl: `${p.url(4)}/oauth/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': 'B-FAM' } });
    const t = await od.post<TripCollectionResponse>('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505163') }, departureTime: new Date(at().getTime() + 2 * 3600_000).toISOString(), anonymousPassengerSpecifications: family });
    const o = await od.post<OfferCollectionResponse>('/offers', { tripIds: [t.trips[0]!.id], anonymousPassengerSpecifications: family });
    // mybuxi Gotthard tariff: Andermatt to Realp is two zones (CHF 8 + 5); children under 12 ride free with an
    // adult; Half Fare and GA give nothing.
    expect(o.offers![0]!.offerSummary!.minimalPrice.amount).toBe(1300 + 1300 + 0 + 0);
    const b = await od.post<BookingResponse>('/bookings', { offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: family.map((f) => f.externalRef) }], passengerSpecifications: specs, purchaser });
    const ff = await od.post<FulfillmentCollectionResponse>(`/bookings/${b.booking!.id}/fulfillments`, {});
    expect(ff.fulfillments).toHaveLength(4);
    const st = await (await fetch(`${p.url(0)}/state?basket=B-FAM`)).json();
    const ride = st.ondemand.rides.find((r: { bookingId: string }) => r.bookingId === b.booking!.id);
    expect(ride.seats).toBe(4);
    const big = await od.post('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505163') }, departureTime: at().toISOString(), passengers: 9 }).catch((e: { status: number }) => e);
    expect((big as { status: number }).status).toBe(422);
  });

  it('Plaza request shape: numberOfPassengers sets the seats, trips carry x-seatsAvailable, Junior children ride free', async () => {
    const od = createOsdmClient({ base: p.url(4), tokenUrl: `${p.url(4)}/oauth/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret' });
    const t = await od.post<TripCollectionResponse>('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505119') }, departureTime: new Date(at().getTime() + 5 * 3600_000).toISOString(), parameters: { numberOfPassengers: 3 } });
    const trip = t.trips[0] as (typeof t.trips)[0] & { 'x-seatsAvailable': number };
    expect(trip['x-seatsAvailable']).toBeGreaterThanOrEqual(0);
    expect(trip['x-seatsAvailable']).toBeLessThanOrEqual(4);
    const big = await od.post('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505119') }, departureTime: at().toISOString(), parameters: { numberOfPassengers: 8 } }).catch((e: { status: number }) => e);
    expect((big as { status: number }).status).toBe(422);

    const smapi = createOsdmClient({ base: p.url(3), tokenUrl: `${p.url(3)}/oauth2/v2.0/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret' });
    const cards = await smapi.get<{ reductionCardTypes: { code: string }[] }>('/reduction-cards');
    expect(cards.reductionCardTypes.map((c) => c.code)).toContain('JUNIOR');
    const dep = at();
    const spec = { tripSpecifications: [{ legs: [{ timedLeg: {
      start: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8503000') }, serviceDeparture: { timetabledTime: dep.toISOString() } },
      end: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505119') }, serviceArrival: { timetabledTime: new Date(dep.getTime() + 100 * 60_000).toISOString() } },
      service: { carriers: [{ ref: 'SBB' }], vehicleNumbers: [], publishedServiceName: 'IR 26' } } }] }] };
    const kid = { externalRef: 'lea', type: 'YOUTH', dateOfBirth: '2017-05-20', cards: [SWISS_CARDS.junior] };
    const withParent = await smapi.post<OfferCollectionResponse>('/offers', { ...spec, anonymousPassengerSpecifications: [{ externalRef: 'anna', type: 'PERSON', dateOfBirth: '1988-04-12' }, kid] });
    const parts = withParent.offers![0]!.admissionOfferParts!;
    expect(parts.find((a) => a.passengerRefs[0] === 'lea')!.price.amount).toBe(0);
    const alone = await smapi.post<OfferCollectionResponse>('/offers', { ...spec, anonymousPassengerSpecifications: [kid] });
    expect(alone.offers![0]!.admissionOfferParts![0]!.price.amount).toBeGreaterThan(0);
  });
});
