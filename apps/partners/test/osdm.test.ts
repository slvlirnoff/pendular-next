import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOsdmClient } from '@pareto/osdm';
import type { BookingResponse, FulfillmentCollectionResponse, OfferCollectionResponse, RefundOfferCollectionResponse } from '@pareto/osdm/smapi';
import { stopRef, SWISS_CARDS } from '@pareto/osdm/smapi';
import type { TripCollectionResponse, RideStatus } from '@pareto/osdm/ondemand';
import { startPartners, waitFor } from './helpers.js';

let p: Awaited<ReturnType<typeof startPartners>>;
beforeAll(async () => { p = await startPartners(18300); });
afterAll(async () => { await p.close(); });

const tomorrowAt = (h: number, m: number) => {
  const d = new Date(Date.now() + 86400_000);
  const local = new Date(d.toLocaleString('en-US', { timeZone: 'Europe/Zurich' }));
  const off = d.getTime() - local.getTime();
  local.setHours(h, m, 0, 0);
  return new Date(local.getTime() + off);
};

describe('SMAPI mock', () => {
  it('prices a Paths train trip from the national tariff, prebooks, confirms with tickets, refunds', async () => {
    const smapi = createOsdmClient({ base: p.url(3), tokenUrl: `${p.url(3)}/tenant-x/oauth2/v2.0/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', requestor: 'plaza-demo', headers: { 'X-Plaza-Basket': 'B-SM1' } });
    const dep = tomorrowAt(8, 9);
    const leg = (a: string, b: string, t0: Date, min: number, line: string) => ({ timedLeg: {
      start: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(a) }, serviceDeparture: { timetabledTime: t0.toISOString() } },
      end: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(b) }, serviceArrival: { timetabledTime: new Date(t0.getTime() + min * 60_000).toISOString() } },
      service: { carriers: [{ ref: 'SBB' }], vehicleNumbers: [], publishedServiceName: line },
    } });
    const res = await smapi.post<OfferCollectionResponse>('/offers', {
      tripSpecifications: [{ legs: [leg('8503000', '8505119', dep, 100, 'IR 26'), leg('8505119', '8505165', new Date(dep.getTime() + 110 * 60_000), 10, 'R 44')] }],
      anonymousPassengerSpecifications: [{ externalRef: 'p1', type: 'PERSON', dateOfBirth: '1988-04-12', cards: [SWISS_CARDS.halfFare] }],
    });
    const second = res.offers!.find((o) => o.products?.[0]?.travelClass === 'SECOND')!;
    const price = second.offerSummary!.minimalPrice.amount / 100;
    expect(price).toBeGreaterThan(15);
    expect(price).toBeLessThan(40);
    expect(res.trips![0]!.legs[0]!.timedLeg!.start.stopPlaceName).toBe('Zürich HB');
    const booked = await smapi.post<BookingResponse>('/bookings', { offers: [{ offerId: second.offerId, passengerRefs: ['p1'] }], passengerSpecifications: [{ externalRef: 'p1', type: 'PERSON', dateOfBirth: '1988-04-12', detail: { firstName: 'Anna', lastName: 'Muster' } }] });
    const id = booked.booking!.id;
    expect(booked.booking!.bookedOffers![0]!.admissions![0]!.status).toBe('PREBOOKED');
    const ff = await smapi.post<FulfillmentCollectionResponse>(`/bookings/${id}/fulfillments`, {});
    expect(ff.fulfillments![0]!.status).toBe('FULFILLED');
    const pdf = await fetch(ff.fulfillments![0]!.fulfillmentDocuments![0]!.downloadLink!);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect((await pdf.text()).startsWith('%PDF-1.4')).toBe(true);
    const ro = await smapi.post<RefundOfferCollectionResponse>(`/bookings/${id}/refund-offers`, { fulfillmentIds: [ff.fulfillments![0]!.id] });
    expect(ro.refundOffers![0]!.refundableAmount.amount / 100).toBe(price);
    await smapi.patch(`/bookings/${id}/refund-offers/${ro.refundOffers![0]!.id}`, { status: 'CONFIRMED' });
    const after = await smapi.get<BookingResponse>(`/bookings/${id}`);
    expect(after.booking!.bookedOffers![0]!.admissions![0]!.status).toBe('REFUNDED');
    // On-hold is not in SMAPI 1.1.29.
    await expect(smapi.post(`/bookings/${id}/on-hold-offer`, {})).rejects.toMatchObject({ status: 501 });
    const cards = await smapi.get<{ reductionCardTypes: { code: string }[] }>('/reduction-cards');
    expect(cards.reductionCardTypes.map((c) => c.code)).toContain('HALBTAX');
    const st = await (await fetch(`${p.url(0)}/state?basket=B-SM1`)).json();
    expect(st.smapi.bookings[0].status).toBe('REFUNDED');
  });

  it('refuses calls without a token', async () => {
    const r = await fetch(`${p.url(3)}/reduction-cards`);
    expect(r.status).toBe(401);
  });
});

describe('mybuxi on-demand mock', () => {
  it('finds a ride, proposes the next run when full, books it, extends the hold, confirms, plays the ride with webhooks', async () => {
    const od = createOsdmClient({ base: p.url(4), tokenUrl: `${p.url(4)}/oauth/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', requestor: 'plaza-demo', headers: { 'X-Plaza-Basket': 'B-OD1' } });
    const zones = await od.get<{ zones: { id: string }[] }>('/zones');
    expect(zones.zones[0]!.id).toBe('odv_31');
    const at = tomorrowAt(10, 0);
    const search = (body: object) => od.post<TripCollectionResponse>('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505163') }, departureTime: at.toISOString(), ...body });
    const free = await search({});
    expect(free.trips.length).toBeGreaterThan(0);
    const leg = free.trips[0]!.legs[0]!.continuousLeg!;
    expect(leg.service.continuousMode).toBe('DEMAND_RESPONSIVE');
    // The window opens at the time asked at the earliest (after a train, the van cannot come sooner), and runs 15 min past the pick-up.
    expect(Date.parse(leg.timeWindowStart!)).toBeGreaterThanOrEqual(at.getTime());
    expect(Date.parse(leg.timeWindowEnd!) - Date.parse(free.trips[0]!.startTime)).toBe(15 * 60_000);
    await fetch(`${p.url(4)}/console/faults`, { method: 'POST', body: JSON.stringify({ shuttle_full: true }) });
    const full = await search({});
    expect(Date.parse(full.trips[0]!.startTime)).toBeGreaterThan(at.getTime());
    await fetch(`${p.url(4)}/console/faults`, { method: 'POST', body: JSON.stringify({ shuttle_full: false }) });
    const outside = await od.post<TripCollectionResponse>('/trips-collection', { origin: { objectType: 'GeoPositionRef', latitude: 47.37, longitude: 8.54 }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505163') }, departureTime: at.toISOString() });
    expect(outside.trips).toHaveLength(0);

    const offers = await od.post<OfferCollectionResponse>('/offers', { tripIds: [full.trips[0]!.id], anonymousPassengerSpecifications: [{ externalRef: 'p1', type: 'PERSON', dateOfBirth: '1988-04-12' }] });
    // Andermatt / Hospental and Realp / Zumdorf: two zones, CHF 8 + 5.
    expect(offers.offers![0]!.offerSummary!.minimalPrice.amount).toBe(1300);
    const b = await od.post<BookingResponse>('/bookings', { offers: [{ offerId: offers.offers![0]!.offerId, passengerRefs: ['p1'] }], passengerSpecifications: [{ externalRef: 'p1', type: 'PERSON', detail: { firstName: 'Anna', lastName: 'Muster' } }] });
    const id = b.booking!.id;
    const limit = Date.parse(b.booking!.confirmationTimeLimit!);
    const oh = await od.post<{ onHoldOffer: { id: string } }>(`/bookings/${id}/on-hold-offer`, { requestedTTL: 'PT15M' });
    const ext = await od.patch<BookingResponse>(`/bookings/${id}/on-hold-offer/${oh.onHoldOffer.id}`, { status: 'CONFIRMED' });
    expect(Date.parse(ext.booking!.confirmationTimeLimit!)).toBe(limit + 15 * 60_000);
    const ff = await od.post<FulfillmentCollectionResponse>(`/bookings/${id}/fulfillments`, {});
    expect(ff.fulfillments![0]!.status).toBe('FULFILLED');
    await waitFor(() => p.received.find((x) => x.body.includes('FULFILLMENT_AVAILABLE')));
    for (let i = 0; i < 5; i++) await fetch(`${p.url(0)}/ondemand/rides/${id}/advance`, { method: 'POST' });
    const rs = await od.get<RideStatus>(`/bookings/${id}/x-ride-status`);
    expect(rs.status).toBe('DROPPED_OFF');
    expect(rs.vehicle?.plate).toMatch(/^UR /);
    await waitFor(() => p.received.filter((x) => x.path === '/api/webhooks/osdm').length >= 6);
    const types = p.received.filter((x) => x.path === '/api/webhooks/osdm').map((x) => JSON.parse(x.body).eventType);
    expect(types).toEqual(expect.arrayContaining(['BOOKING_TRIP_CHANGED', 'BOOKING_TRIP_CONFIRMED', 'BOOKING_REAL_TIME_EVENT_OCCURRED']));
    const after = await od.get<BookingResponse>(`/bookings/${id}`);
    const cl = after.booking!.trips![0]!.legs[0]!.continuousLeg!;
    expect(cl.timeWindowStart).toBe(cl.timeWindowEnd);
  });

  it('pools a second rider going the same way and narrows the first rider\'s window', async () => {
    const od = createOsdmClient({ base: p.url(4), tokenUrl: `${p.url(4)}/oauth/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': 'B-OD2' } });
    const at = tomorrowAt(15, 30);
    const book = async (name: string) => {
      const t = await od.post<TripCollectionResponse>('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505119') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, departureTime: at.toISOString() });
      const o = await od.post<OfferCollectionResponse>('/offers', { tripIds: [t.trips[0]!.id], anonymousPassengerSpecifications: [{ externalRef: 'p', type: 'PERSON' }] });
      const b = await od.post<BookingResponse>('/bookings', { offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: ['p'] }], passengerSpecifications: [{ externalRef: 'p', type: 'PERSON', detail: { firstName: name, lastName: 'Test' } }] });
      await od.post(`/bookings/${b.booking!.id}/fulfillments`, {});
      return b.booking!.id;
    };
    const first = await book('One');
    await book('Two');
    const rs = await od.get<RideStatus>(`/bookings/${first}/x-ride-status`);
    expect(rs.status).toBe('WINDOW_NARROWED');
    expect(rs.coRiders).toBeGreaterThan(0);
  });
});

describe('hub', () => {
  it('serves the panel script and merged events, and resets everything', async () => {
    const js = await fetch(`${p.url(0)}/panel.js`);
    expect(await js.text()).toContain("customElements.define('plaza-demo-panel'");
    const posted = await fetch(`${p.url(0)}/events`, { method: 'POST', body: JSON.stringify({ summary: 'Basket opened from a Paths link', basketId: 'B-HUB' }) });
    expect(posted.status).toBe(201);
    const ctl = new AbortController();
    const r = await fetch(`${p.url(0)}/events?basket=B-HUB`, { signal: ctl.signal });
    const reader = r.body!.getReader();
    const { value } = await reader.read();
    ctl.abort();
    expect(new TextDecoder().decode(value)).toContain('Basket opened from a Paths link');
    const reset = await (await fetch(`${p.url(0)}/reset`, { method: 'POST' })).json();
    expect(reset.ok).toBe(true);
    const st = await (await fetch(`${p.url(0)}/state`)).json();
    expect(st.smapi.bookings).toHaveLength(0);
    expect(Object.keys(st.consoles)).toEqual(['swisspass', 'stripe', 'smapi', 'ondemand']);
  });
});
