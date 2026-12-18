import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOsdmClient } from '@pareto/osdm';
import type { BookingResponse, FulfillmentCollectionResponse, OfferCollectionResponse } from '@pareto/osdm/smapi';
import { fareRideOf, rideSpec, SWISS_CARDS, type FareRide } from '@pareto/osdm/smapi';
import { OsdmFares } from '../../../packages/paths/src/osdmFares.js';
import { fareFor } from '../src/smapi/fares.js';
import { startPartners } from './helpers.js';

/** A stand-in for the otd gateway's POST /fares (apps/otd-gateway): NOVA's prices, a saver in 2nd class full fare. */
const asked: { halfFare: boolean; legs: FareRide[] }[] = [];
let answer: 'ok' | 'fail' | 'none' = 'ok';
const gateway: Server = createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    const q = JSON.parse(body) as { trips: { id: string; legs: FareRide[] }[]; halfFare: boolean };
    asked.push({ halfFare: q.halfFare, legs: q.trips[0]!.legs });
    if (answer === 'fail') return void res.writeHead(502).end();
    const fare = answer === 'none' ? {} : q.halfFare ? { second: { chf: 12.5 }, first: { chf: 21.3 } } : { second: { chf: 19.9, saver: true }, first: { chf: 42.6 } };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ fares: answer === 'none' ? {} : { [q.trips[0]!.id]: fare } }));
  });
});

let p: Awaited<ReturnType<typeof startPartners>>;
beforeAll(async () => {
  await new Promise<void>((r) => gateway.listen(18596, '127.0.0.1', r));
  process.env.OTD_FARES_URL = 'http://127.0.0.1:18596';
  p = await startPartners(18500);
});
afterAll(async () => {
  delete process.env.OTD_FARES_URL;
  await p.close();
  gateway.close();
});

const at = () => { const d = new Date(Date.now() + 2 * 86400_000); d.setUTCHours(8, 51, 0, 0); return d; };
const ride = (dep: Date): FareRide => ({
  from: '8505004', to: '8505119', via: ['8505112', '8505113', '8505114'],
  departure: dep.toISOString(), arrival: new Date(dep.getTime() + 61 * 60_000).toISOString(), date: dep.toISOString().slice(0, 10),
  operator: '11', category: 'IR', number: '2311', mode: 'rail', line: 'IR 26',
});
const smapi = () => createOsdmClient({ base: p.url(3), tokenUrl: `${p.url(3)}/oauth2/v2.0/token`, clientId: 'plaza-demo', clientSecret: 'plaza-demo-secret', headers: { 'X-Plaza-Basket': 'B-OJP' } });
const byPax = (o: OfferCollectionResponse, cls: 'FIRST' | 'SECOND') => {
  const offer = o.offers!.find((x) => x.products?.[0]?.travelClass === cls)!;
  return { offer, by: Object.fromEntries(offer.admissionOfferParts!.map((a) => [a.passengerRefs[0], a.price.amount / 100])) };
};

describe('a ride for the national fares in OSDM', () => {
  it('rideSpec and fareRideOf carry the stops in between, the operator, the category and the train', () => {
    const r = ride(at());
    const spec = rideSpec(r);
    expect(spec.intermediates).toHaveLength(3);
    expect(spec.service.carriers).toEqual([{ ref: 'urn:x_swiss:carrier:11' }]);
    expect(fareRideOf(spec)).toEqual(r);
    // Plaza's older form (no operator number, no category): not for the national fares.
    expect(fareRideOf({ ...spec, service: { carriers: [{ ref: 'urn:uic:rics:1185' }], vehicleNumbers: [] } })).toBeNull();
  });
});

describe('SBB mock prices from OJP Fare through the otd gateway', () => {
  it('uses NOVA full and half fare per traveller: Half Fare, child, GA, GA upgrade; a saver is train-bound', async () => {
    asked.length = 0;
    answer = 'ok';
    const family = [
      { externalRef: 'adult', type: 'PERSON', dateOfBirth: '1980-01-01' },
      { externalRef: 'half', type: 'PERSON', dateOfBirth: '1988-04-12', cards: [SWISS_CARDS.halfFare] },
      { externalRef: 'ga2', type: 'PERSON', dateOfBirth: '1986-11-02', cards: [SWISS_CARDS.ga2] },
      { externalRef: 'child', type: 'PERSON', dateOfBirth: `${new Date().getUTCFullYear() - 9}-05-20` },
    ];
    const res = await smapi().post<OfferCollectionResponse>('/offers', { tripSpecifications: [{ legs: [{ timedLeg: rideSpec(ride(at())) }] }], anonymousPassengerSpecifications: family });
    // Full and half fare asked, once each, with every stop in between.
    expect(asked.map((a) => a.halfFare).sort()).toEqual([false, true]);
    expect(asked[0]!.legs[0]).toMatchObject({ from: '8505004', to: '8505119', via: ['8505112', '8505113', '8505114'], operator: '11', category: 'IR', number: '2311' });
    const second = byPax(res, 'SECOND');
    expect(second.by).toEqual({ adult: 19.9, half: 12.5, ga2: 0, child: 12.5 });
    // The adult's full-fare 2nd class price is a saver: the offer is train-bound.
    expect(second.offer.products![0]).toMatchObject({ isTrainBound: true, flexibility: 'NON_FLEX', code: 'SBB-SPAR-2', tariff: 'NOVA (OJP Fare)' });
    expect(second.offer.admissionOfferParts!.find((a) => a.passengerRefs[0] === 'adult')!.summary).toContain('saver');
    const first = byPax(res, 'FIRST');
    expect(first.by).toEqual({ adult: 42.6, half: 21.3, ga2: Math.round((21.3 - 12.5) * 100) / 100, child: 21.3 });
    expect(first.offer.products![0]).toMatchObject({ isTrainBound: false, code: 'SBB-EINZEL-1' });
  });

  it('asks only the price the travellers need (one Half Fare adult: half fare only)', async () => {
    asked.length = 0;
    await smapi().post<OfferCollectionResponse>('/offers', { tripSpecifications: [{ legs: [{ timedLeg: rideSpec(ride(at())) }] }], anonymousPassengerSpecifications: [{ externalRef: 'P1', type: 'PERSON', dateOfBirth: '1990-01-01', cards: [SWISS_CARDS.halfFare] }] });
    expect(asked.map((a) => a.halfFare)).toEqual([true]);
  });

  it('a saver offer is booked and ticketed like any other', async () => {
    answer = 'ok';
    const c = smapi();
    const pax = [{ externalRef: 'A', type: 'PERSON', dateOfBirth: '1980-01-01' }];
    const res = await c.post<OfferCollectionResponse>('/offers', { tripSpecifications: [{ legs: [{ timedLeg: rideSpec(ride(at())) }] }], anonymousPassengerSpecifications: pax });
    const o = byPax(res, 'SECOND').offer;
    const b = await c.post<BookingResponse>('/bookings', { offers: [{ offerId: o.offerId, passengerRefs: ['A'] }], passengerSpecifications: [{ ...pax[0], detail: { firstName: 'Anna', lastName: 'Muster' } }], purchaser: { detail: { firstName: 'Anna', lastName: 'Muster', email: 'a@example.ch' } } });
    const ff = await c.post<FulfillmentCollectionResponse>(`/bookings/${b.booking!.id}/fulfillments`, {});
    expect(ff.fulfillments).toHaveLength(1);
  });

  it('Paths (FARES_OSDM) sends its rides in full and shows a train-bound price as a saver', async () => {
    answer = 'ok';
    asked.length = 0;
    const fares = new OsdmFares({ base: p.url(3), clientId: 'paths', clientSecret: 'paths-demo-secret' });
    const r = ride(at());
    expect(await fares.fare({ id: 'paths-1', legs: [r] }, false)).toEqual({ shop: true, second: { chf: 19.9, saver: true }, first: { chf: 42.6 } });
    expect(asked[0]!.legs[0]).toEqual(r);
  });

  it('falls back to the T601 table when the gateway fails, has no price, or the ride lacks its details', async () => {
    const pax = [{ externalRef: 'A', type: 'PERSON', dateOfBirth: '1980-01-01' }];
    const spec = rideSpec(ride(at()));
    const table = fareFor({ id: 't', direction: 'OUT_BOUND', startTime: '', endTime: '', duration: '', transfers: 0, origin: spec.start.stopPlaceRef, destination: spec.end.stopPlaceRef, legs: [{ id: 'l', timedLeg: spec as never }] } as never).price(2, false);
    for (const a of ['fail', 'none'] as const) {
      answer = a;
      const res = await smapi().post<OfferCollectionResponse>('/offers', { tripSpecifications: [{ legs: [{ timedLeg: spec }] }], anonymousPassengerSpecifications: pax });
      expect(byPax(res, 'SECOND').by.A).toBe(table);
      expect(byPax(res, 'SECOND').offer.products![0]).toMatchObject({ isTrainBound: false, tariff: 'T601' });
    }
    answer = 'ok';
    asked.length = 0;
    const bare = { ...spec, service: { carriers: [{ ref: 'urn:uic:rics:1185' }], vehicleNumbers: [], publishedServiceName: 'IR 26' } };
    const res = await smapi().post<OfferCollectionResponse>('/offers', { tripSpecifications: [{ legs: [{ timedLeg: bare }] }], anonymousPassengerSpecifications: pax });
    expect(asked).toHaveLength(0);
    expect(byPax(res, 'SECOND').by.A).toBe(table);
  });
});

