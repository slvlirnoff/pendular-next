import { describe, expect, it } from 'vitest';
import { fareRideOf, type FareRide } from '@pareto/osdm/smapi';
import { smapiGateway } from '../src/partners/osdm.js';
import { decodePayload, segmentsOf } from '../src/paths.js';
import type { Traveller } from '../src/domain/types.js';

const dep = new Date(Date.now() + 2 * 86400_000).toISOString();
const arr = new Date(Date.parse(dep) + 61 * 60_000).toISOString();
const fare: FareRide = { from: '8505004', to: '8505119', via: ['8505112', '8505113', '8505114'], departure: dep, arrival: arr, date: dep.slice(0, 10), operator: '11', category: 'IR', number: '2311', mode: 'rail', line: 'IR 26' };
const leg = (f?: unknown) => ({ line: 'IR 26', operator: 'SBB', from: 'Arth-Goldau', to: 'Göschenen', fromStop: '8505004', toStop: '8505119', departure: dep, arrival: arr, ...(f ? { fare: f } : {}) });
const link = (legs: unknown[]) => Buffer.from(JSON.stringify({ from: { name: 'Arth-Goldau', stop: '8505004' }, to: { name: 'Göschenen', stop: '8505119' }, departure: dep, arrival: arr, via: [], legs })).toString('base64url');

describe('the fare details of a Paths ride', () => {
  it('are kept on the ride when well formed, dropped otherwise', () => {
    expect(segmentsOf(decodePayload(link([leg(fare)])))[0]!.rides[0]!.fare).toEqual(fare);
    for (const bad of [{ ...fare, via: ['abc'] }, { ...fare, operator: '' }, { ...fare, date: 'today' }, 'x']) {
      const s = segmentsOf(decodePayload(link([leg(bad)])));
      expect(s[0]!.rides[0]).not.toHaveProperty('fare');
    }
  });

  it('go to SBB in the trip specification, so that it prices from the national fares; a saver offer is marked train-bound', async () => {
    const saver = { offerId: 'of_1', summary: 'saver', offerSummary: { minimalPrice: { currency: 'CHF', amount: 1990, scale: 2 } }, products: [{ id: 'SBB-SPAR-2', code: 'SBB-SPAR-2', travelClass: 'SECOND', isTrainBound: true }] };
    let body: { tripSpecifications?: { legs: { timedLeg: Parameters<typeof fareRideOf>[0] }[] }[] } = {};
    const fetchStub: typeof fetch = async (_u, init) => {
      body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ offers: [saver] }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const gw = smapiGateway({ base: 'http://smapi.test', fetch: fetchStub });
    const seg = segmentsOf(decodePayload(link([leg(fare)])))[0]!;
    const t: Traveller = { id: 'T1', firstName: 'Anna', lastName: 'Muster', birthDate: '1988-04-12', card: 'half-fare' } as unknown as Traveller;
    const offer = await gw.offer('B1', seg, [t]);
    expect(fareRideOf(body.tripSpecifications![0]!.legs[0]!.timedLeg)).toEqual(fare);
    // A saver: the basket says it holds only on these trains before the customer pays.
    expect(offer).toMatchObject({ price: { amount: 1990 }, trainBound: true });
  });
});
