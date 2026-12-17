import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOsdmClient } from '@pareto/osdm';
import type { BookingResponse, FulfillmentCollectionResponse, OfferCollectionResponse } from '@pareto/osdm/smapi';
import { stopRef } from '@pareto/osdm/smapi';
import type { TripCollectionResponse } from '@pareto/osdm/ondemand';
import { startPartners } from './helpers.js';

/** mybuxi's fare zones and virtual stops in the mock: rides from stop to stop, the walk, zone fares, zone passes. */
let p: Awaited<ReturnType<typeof startPartners>>;
beforeAll(async () => { p = await startPartners(18700); });
afterAll(async () => { await p.close(); });

const od = () => createOsdmClient({ base: p.url(4), tokenUrl: `${p.url(4)}/oauth/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': 'B-ZONES' } });
const at = (h: number) => { const d = new Date(Date.now() + 2 * 86400_000); d.setUTCHours(h, 0, 0, 0); return d; };
const anna = { externalRef: 'anna', type: 'PERSON', dateOfBirth: '1988-04-12' };
const annaSpec = { ...anna, detail: { firstName: 'Anna', lastName: 'Muster' } };
type Ext = { 'x-zones': { id: string; name: string }[]; 'x-walk'?: { toPickup?: { name: string; metres: number; minutes: number }; fromDropOff?: { metres: number } } };
const station = (uic: string) => ({ objectType: 'StopPlaceRef', stopPlaceRef: stopRef(uic) });

async function ride(origin: object, destination: object, hour: number, pax: object[] = [anna]) {
  const c = od();
  const t = await c.post<TripCollectionResponse>('/trips-collection', { origin, destination, departureTime: at(hour).toISOString(), parameters: { numberOfPassengers: pax.length } });
  const trip = t.trips[0]!;
  const o = await c.post<OfferCollectionResponse>('/offers', { tripIds: [trip.id], anonymousPassengerSpecifications: pax });
  return { trip: trip as typeof trip & Ext, offer: o.offers![0]!, problems: t.problems };
}
async function buy(product: string, zones?: string[]) {
  const c = od();
  const o = await c.post<OfferCollectionResponse>('/offers', { nonTripSearchCriteria: { validFrom: new Date().toISOString() }, offerSearchCriteria: { productTags: [product], ...(zones ? { 'x-zones': zones } : {}) }, anonymousPassengerSpecifications: [anna] });
  const offer = o.offers![0]!;
  const b = await c.post<BookingResponse>('/bookings', { offers: [{ offerId: offer.offerId, passengerRefs: ['anna'] }], passengerSpecifications: [annaSpec] });
  const ff = await c.post<FulfillmentCollectionResponse>(`/bookings/${b.booking!.id}/fulfillments`, {});
  return { offer, number: ff.fulfillments![0]!.controlNumber! };
}

describe('mybuxi zones and stops', () => {
  it('prices a ride by the zones the road goes through: CHF 8, then 5 a zone', async () => {
    // Andermatt to Gurtnellen: Andermatt / Hospental, Göschenen, Wassen, Gurtnellen.
    const r = await ride(station('8505165'), { objectType: 'GeoPositionRef', latitude: 46.72874, longitude: 8.62199, name: 'Gurtnellen' }, 9);
    expect(r.trip['x-zones'].map((z) => z.name)).toEqual(['Andermatt / Hospental', 'Göschenen', 'Wassen', 'Gurtnellen']);
    expect(r.offer.offerSummary!.minimalPrice.amount).toBe(800 + 3 * 500);
    // Within one zone: CHF 8; a 12-15 year old half of it.
    const one = await ride(station('8505165'), station('8505164'), 10, [anna, { externalRef: 'teen', type: 'PERSON', dateOfBirth: `${new Date().getFullYear() - 13}-03-01` }]);
    expect(one.trip['x-zones']).toHaveLength(1);
    expect(one.offer.admissionOfferParts!.map((x) => x.price.amount)).toEqual([800, 400]);
  });

  it('picks up at the nearest stop and says the walk', async () => {
    // A chalet above Hospental: the van comes to the stop, the traveller walks there first.
    const r = await ride({ objectType: 'GeoPositionRef', latitude: 46.6215, longitude: 8.579, name: 'Chalet' }, station('8505163'), 11);
    const leg = r.trip.legs[0]!.continuousLeg!;
    expect((leg.start as { name?: string }).name).not.toBe('Chalet');
    expect(r.trip['x-walk']?.toPickup?.name).toBe('Chalet');
    expect(r.trip['x-walk']?.toPickup?.minutes).toBeGreaterThan(3);
    // The van is asked for after the walk.
    expect(Date.parse(r.trip.startTime)).toBeGreaterThanOrEqual(at(11).getTime() + r.trip['x-walk']!.toPickup!.minutes * 60_000);
  });

  it('sells weekly passes for zones and checks a ride against them', async () => {
    const two = await buy('MYBUXI_WEEK', ['andermatt-hospental', 'goeschenen']);
    expect(two.offer.offerSummary!.minimalPrice.amount).toBe(6000 + 3500);
    const one = await buy('MYBUXI_WEEK');
    expect(one.offer.offerSummary!.minimalPrice.amount).toBe(6000);
    const card = (number: string) => [{ type: 'TRAVEL_PASS', code: 'MYBUXI_WEEK', issuer: '9039', number }];
    // Andermatt to Göschenen: covered by the two-zone pass, not by the Andermatt one.
    const covered = await ride(station('8505165'), station('8505119'), 12, [{ ...anna, cards: card(two.number) }]);
    expect(covered.offer.offerSummary!.minimalPrice.amount).toBe(0);
    const short = await ride(station('8505165'), station('8505119'), 13, [{ ...anna, cards: card(one.number) }]);
    const part = short.offer.admissionOfferParts![0] as { price: { amount: number }; 'x-cardRefused'?: string };
    expect(part.price.amount).toBe(1300);
    expect(part['x-cardRefused']).toMatch(/covers Andermatt \/ Hospental, not Göschenen/);
  });

  it('adds the zones between those asked for a pass: Göschenen + Realp takes Andermatt too', async () => {
    const gap = await buy('MYBUXI_WEEK', ['goeschenen', 'realp-zumdorf']);
    expect(gap.offer.offerSummary!.minimalPrice.amount).toBe(6000 + 2 * 3500);
    const card = [{ type: 'TRAVEL_PASS', code: 'MYBUXI_WEEK', issuer: '9039', number: gap.number }];
    const r = await ride(station('8505119'), station('8505163'), 15, [{ ...anna, cards: card }]);
    expect(r.offer.offerSummary!.minimalPrice.amount).toBe(0);
  });

  it('takes one field of a 10-ride card per zone', async () => {
    const { number } = await buy('MYBUXI_10');
    const card = [{ type: 'MULTI_RIDE', code: 'MYBUXI_10', issuer: '9039', number }];
    const r = await ride(station('8505119'), station('8505163'), 14, [{ ...anna, cards: card }]);
    expect(r.trip['x-zones']).toHaveLength(3);
    expect((r.offer.admissionOfferParts![0] as { 'x-use'?: { fields: number } })['x-use']?.fields).toBe(3);
  });

  it('refuses an unknown zone for a pass', async () => {
    await expect(od().post('/offers', { nonTripSearchCriteria: { validFrom: new Date().toISOString() }, offerSearchCriteria: { productTags: ['MYBUXI_WEEK'], 'x-zones': ['mars'] }, anonymousPassengerSpecifications: [anna] })).rejects.toMatchObject({ status: 400 });
  });
});
