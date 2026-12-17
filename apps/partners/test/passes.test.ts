import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOsdmClient } from '@pareto/osdm';
import type { BookingResponse, FulfillmentCollectionResponse, OfferCollectionResponse, RefundOfferCollectionResponse } from '@pareto/osdm/smapi';
import { stopRef } from '@pareto/osdm/smapi';
import type { TripCollectionResponse } from '@pareto/osdm/ondemand';
import { startPartners } from './helpers.js';

let p: Awaited<ReturnType<typeof startPartners>>;
beforeAll(async () => { p = await startPartners(18600); });
afterAll(async () => { await p.close(); });

const od = () => createOsdmClient({ base: p.url(4), tokenUrl: `${p.url(4)}/oauth/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': 'B-PASS' } });
const at = (h: number) => { const d = new Date(Date.now() + 2 * 86400_000); d.setUTCHours(h, 0, 0, 0); return d; };
const anna = { externalRef: 'anna', type: 'PERSON', dateOfBirth: '1988-04-12' };
const annaSpec = { ...anna, detail: { firstName: 'Anna', lastName: 'Muster' } };

async function buy(product: string, who = annaSpec, validFrom = new Date().toISOString()) {
  const c = od();
  const o = await c.post<OfferCollectionResponse>('/offers', { nonTripSearchCriteria: { validFrom }, offerSearchCriteria: { productTags: [product] }, anonymousPassengerSpecifications: [{ externalRef: who.externalRef, type: who.type, dateOfBirth: who.dateOfBirth }] });
  const offer = o.offers![0]!;
  const b = await c.post<BookingResponse>('/bookings', { offers: [{ offerId: offer.offerId, passengerRefs: [who.externalRef] }], passengerSpecifications: [who] });
  const ff = await c.post<FulfillmentCollectionResponse>(`/bookings/${b.booking!.id}/fulfillments`, {});
  return { offer, booking: b.booking!, number: ff.fulfillments![0]!.controlNumber! };
}
async function rideOffer(pax: object[], hour: number) {
  const c = od();
  const t = await c.post<TripCollectionResponse>('/trips-collection', { origin: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505165') }, destination: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef('8505163') }, departureTime: at(hour).toISOString(), parameters: { numberOfPassengers: pax.length } });
  return c.post<OfferCollectionResponse>('/offers', { tripIds: [t.trips[0]!.id], anonymousPassengerSpecifications: pax });
}

describe('mybuxi passes', () => {
  it('sells the Gotthard passes at the published prices', async () => {
    const o = await od().post<OfferCollectionResponse>('/offers', { nonTripSearchCriteria: { validFrom: new Date().toISOString() }, anonymousPassengerSpecifications: [anna] });
    const by = Object.fromEntries(o.offers!.map((x) => [x.products![0]!.code, x.offerSummary!.minimalPrice.amount]));
    expect(by).toEqual({ MYBUXI_WEEK: 6000, MYBUXI_MONTH: 9000, MYBUXI_10: 5500 });
  });

  it('a weekly pass covers its holder only; a 10 % card takes 80 centimes off', async () => {
    const { number } = await buy('MYBUXI_WEEK');
    expect(number).toMatch(/^MBX-W-/);
    const marc = { externalRef: 'marc', type: 'PERSON', dateOfBirth: '1986-11-02', cards: [{ type: 'LOYALTY_CARD', code: 'GOTTHARD_MEMBER', issuer: '9039', number: 'GMC-12345' }] };
    const o = await rideOffer([{ ...anna, cards: [{ type: 'TRAVEL_PASS', code: 'MYBUXI_WEEK', issuer: '9039', number }] }, marc], 9);
    const parts = o.offers![0]!.admissionOfferParts!;
    expect(parts.map((x) => x.price.amount)).toEqual([0, 720]);
    expect(parts[0]!.summary).toContain(number);
    // Someone else with Anna's pass: the date of birth does not match, full fare and the reason.
    const other = await rideOffer([{ externalRef: 'x', type: 'PERSON', dateOfBirth: '1970-01-01', cards: [{ type: 'TRAVEL_PASS', code: 'MYBUXI_WEEK', issuer: '9039', number }] }], 10);
    const part = other.offers![0]!.admissionOfferParts![0]! as { price: { amount: number }; 'x-cardRefused'?: string };
    expect(part.price.amount).toBe(800);
    expect(part['x-cardRefused']).toContain('someone else');
    const unknown = await rideOffer([{ ...anna, cards: [{ type: 'TRAVEL_PASS', code: 'MYBUXI_WEEK', issuer: '9039', number: 'MBX-W-NOPE' }] }], 11);
    expect((unknown.offers![0]!.admissionOfferParts![0] as { 'x-cardRefused'?: string })['x-cardRefused']).toContain('not found');
  });

  it('a 10-ride card takes one field per rider on booking and gives it back on a refund', async () => {
    const { number, booking: cardBooking } = await buy('MYBUXI_10');
    const card = [{ type: 'MULTI_RIDE', code: 'MYBUXI_10', issuer: '9039', number }];
    const pax = [{ ...anna, cards: card }, { externalRef: 'ben', type: 'PERSON', dateOfBirth: '1990-02-02', cards: card }];
    const o = await rideOffer(pax, 13);
    expect(o.offers![0]!.offerSummary!.minimalPrice.amount).toBe(0);
    const c = od();
    const b = await c.post<BookingResponse>('/bookings', { offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: ['anna', 'ben'] }], passengerSpecifications: [{ ...pax[0], detail: { firstName: 'Anna', lastName: 'Muster' } }, { ...pax[1], detail: { firstName: 'Ben', lastName: 'Muster' } }] });
    expect((await c.get<{ left: number }>(`/x-passes/${number}`)).left).toBe(8);
    // A used card can no longer be refunded.
    await expect(c.post(`/bookings/${cardBooking.id}/refund-offers`, {})).rejects.toMatchObject({ status: 409 });
    const ff = await c.post<FulfillmentCollectionResponse>(`/bookings/${b.booking!.id}/fulfillments`, {});
    const ben = ff.fulfillments!.find((f) => f.fulfillmentParts?.[0]?.passengerRef === 'pax_2')!;
    const ro = await c.post<RefundOfferCollectionResponse>(`/bookings/${b.booking!.id}/refund-offers`, { fulfillmentIds: [ben.id] });
    await c.patch(`/bookings/${b.booking!.id}/refund-offers/${ro.refundOffers![0]!.id}`, { status: 'CONFIRMED' });
    expect((await c.get<{ left: number }>(`/x-passes/${number}`)).left).toBe(9);
  });

  it('refuses a booking where the name is not the pass holder, without naming the holder', async () => {
    const { number } = await buy('MYBUXI_MONTH');
    const pax = [{ ...anna, cards: [{ type: 'TRAVEL_PASS', code: 'MYBUXI_MONTH', issuer: '9039', number }] }];
    const o = await rideOffer(pax, 15);
    const e = await od().post('/bookings', { offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: ['anna'] }], passengerSpecifications: [{ ...pax[0], detail: { firstName: 'Eva', lastName: 'Other' } }] }).catch((x: { status: number; message: string; problems?: { detail?: string; title?: string }[] }) => x);
    expect(e).toMatchObject({ status: 409 });
    expect(JSON.stringify(e)).not.toMatch(/Anna|Muster/);
  });

  it('a pass the offer refused does not block the booking at full fare', async () => {
    const { number } = await buy('MYBUXI_WEEK');
    // Someone else's pass: refused on the offer (full fare), then booked under their own name.
    const pax = [{ externalRef: 'eva', type: 'PERSON', dateOfBirth: '1991-01-01', cards: [{ type: 'TRAVEL_PASS', code: 'MYBUXI_WEEK', issuer: '9039', number }] }];
    const o = await rideOffer(pax, 16);
    expect(o.offers![0]!.offerSummary!.minimalPrice.amount).toBe(800);
    expect((o.offers![0]!.admissionOfferParts![0] as { 'x-cardRefused'?: string })['x-cardRefused']).not.toMatch(/Anna|Muster|birth/);
    const b = await od().post<BookingResponse>('/bookings', { offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: ['eva'] }], passengerSpecifications: [{ ...pax[0], detail: { firstName: 'Eva', lastName: 'Other' } }] });
    expect(b.booking!.id).toBeDefined();
  });

  it('a personal pass covers one rider of a ride', async () => {
    const { number } = await buy('MYBUXI_WEEK');
    const card = [{ type: 'TRAVEL_PASS', code: 'MYBUXI_WEEK', issuer: '9039', number }];
    const o = await rideOffer([{ ...anna, cards: card }, { ...anna, externalRef: 'twin', cards: card }], 17);
    const parts = o.offers![0]!.admissionOfferParts! as { price: { amount: number }; 'x-cardRefused'?: string }[];
    expect(parts.map((x) => x.price.amount)).toEqual([0, 800]);
    expect(parts[1]!['x-cardRefused']).toMatch(/another rider/);
  });

  it('a weekly pass is not refunded while a ride uses it; it is once the ride is refunded', async () => {
    const start = at(6); // a fixed hour of the ride day (the exact time now + 2 days is the next Zurich day after 23:00 UTC)
    const { number, booking: passBooking } = await buy('MYBUXI_WEEK', annaSpec, start.toISOString());
    const pax = [{ ...anna, cards: [{ type: 'TRAVEL_PASS', code: 'MYBUXI_WEEK', issuer: '9039', number }] }];
    const o = await rideOffer(pax, 12);
    expect(o.offers![0]!.offerSummary!.minimalPrice.amount).toBe(0);
    const c = od();
    const ride = await c.post<BookingResponse>('/bookings', { offers: [{ offerId: o.offers![0]!.offerId, passengerRefs: ['anna'] }], passengerSpecifications: [{ ...pax[0], detail: annaSpec.detail }] });
    await c.post(`/bookings/${ride.booking!.id}/fulfillments`, {});
    await expect(c.post(`/bookings/${passBooking.id}/refund-offers`, {})).rejects.toMatchObject({ status: 409 });
    const ro = await c.post<RefundOfferCollectionResponse>(`/bookings/${ride.booking!.id}/refund-offers`, {});
    await c.patch(`/bookings/${ride.booking!.id}/refund-offers/${ro.refundOffers![0]!.id}`, { status: 'CONFIRMED' });
    const back = await c.post<RefundOfferCollectionResponse>(`/bookings/${passBooking.id}/refund-offers`, {});
    expect(back.refundOffers![0]!.refundableAmount!.amount).toBe(6000);
  });

  it('starts a pass on the Zurich day, also just after midnight there', async () => {
    // 23:30 UTC on 31 Dec is 00:30 on 1 Jan in Zurich.
    const { validity } = await import('../src/ondemand/tariff.js');
    expect(validity('MYBUXI_WEEK', '2026-12-31T23:30:00Z')).toEqual({ validFrom: '2026-12-31T23:00:00.000Z', validUntil: '2027-01-07T23:00:00.000Z' });
  });
});
