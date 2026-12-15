/**
 * M2 (morning fixes, 11 Dec): the carpool permit runs until the crew stops (renewed each year), a
 * passenger's own permit goes on leave while they ride, any end of a passenger grant leaves the
 * crew, and the desk may offer a space at the other site on medical and yearly requests.
 * Parking API and fixture API (`?mock=1`) answer the same.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type CarpoolInvitation, type MyCrew } from '@pareto/parking/contract';
import type { CarpoolProfile, Grant, ParkingRequest, RequestMessage } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const DRIVER = 'E-0767';
const NINA = 'E-0031';
// An HQ colleague with a 2026 yearly permit and nothing else in the seed.
const LEA = 'E-0674';
const emailOf = (id: string) => fx.employees.employees.find((e) => e.id === id)!.email;
const shortName = (id: string) => {
  const e = fx.employees.employees.find((x) => x.id === id)!;
  return `${e.firstName} ${e.lastName[0]}.`;
};

type Call = <T = any>(method: string, path: string, user?: string, body?: unknown) => Promise<{ status: number; body: T }>;

function api(): Call {
  const app = createApp(fx);
  return async (method, path, user = DESK, body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as never };
  };
}
function mock(): Call {
  const m = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (method, path, user = DESK, body) => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body as never };
  };
}

const profile = (role: CarpoolProfile['role']) => ({ optedIn: true, role, days: ['mon', 'tue', 'wed', 'thu', 'fri'], arrive: { from: '05:30', to: '08:30' }, depart: { from: '14:00', to: '17:30' }, pickUp: { kind: 'home' } });

/** A crew from Mon 14 Dec 2026: the driver asks, `rider` confirms. */
async function crewWith(call: Call, rider: string) {
  expect((await call('PUT', '/api/me/carpool/profile', DRIVER, profile('driver'))).status).toBe(200);
  expect((await call('PUT', '/api/me/carpool/profile', rider, profile('passenger'))).status).toBe(200);
  const r = await call<ParkingRequest>('POST', '/api/me/requests', DRIVER, { offerId: 'carpool', carParkId: 'lhq-garage', period: { from: '2026-12-14', to: '2026-12-31' }, acknowledgedGivesUp: true });
  expect(r.status).toBe(200);
  expect((await call('POST', '/api/me/carpool/crew/invite', DRIVER, { email: emailOf(rider) })).status).toBe(200);
  return r.body;
}
const grantsOf = async (call: Call, who: string) => (await call<Grant[]>('GET', '/api/me/grants', who)).body;
const clock = (call: Call, day: string) => call('POST', '/api/demo/clock', DESK, { now: `${day}T09:00:00+01:00` });

for (const [label, make] of [['parking API', api], ['fixture API (mock mode)', mock]] as const) {
  describe(`M2 carpool space and passenger leave (${label})`, () => {
    it("a passenger's own space goes on leave while they ride, and comes back the day after they leave", async () => {
      const call = make();
      const r = await crewWith(call, LEA);
      const own = (await grantsOf(call, LEA)).find((g) => g.offerId === 'yearly-permit-lhq')!;
      expect(own).toBeDefined();
      // The invitation says the permit pauses (not ends).
      const inv = (await call<CarpoolInvitation[]>('GET', '/api/me/carpool-invitations', LEA)).body[0]!;
      expect(inv.givesUp).toEqual([expect.objectContaining({ grantId: own.id, onLeave: true })]);
      const ok = await call<ParkingRequest>('POST', `/api/me/requests/${r.id}/confirm-carpool`, LEA, { from: '2026-12-14' });
      expect(ok.body.status).toBe('granted');
      const onLeave = (await grantsOf(call, LEA)).find((g) => g.id === own.id)!;
      expect(onLeave.endedOn).toBeUndefined();
      expect(onLeave.suspensions).toEqual([expect.objectContaining({ from: '2026-12-14', to: '2026-12-31', reason: 'carpool' })]);
      // She leaves on Friday 18: the permit is hers again from Saturday.
      expect((await call('POST', '/api/me/carpool/crew/leave', LEA, { lastDay: '2026-12-18' })).status).toBe(200);
      const back = (await grantsOf(call, LEA)).find((g) => g.id === own.id)!;
      expect(back.suspensions).toEqual([expect.objectContaining({ from: '2026-12-14', to: '2026-12-18', reason: 'carpool' })]);
    }, 20_000);

    it('a yearly space attributed while riding starts on leave, and never ends the ride', async () => {
      const call = make();
      const r = await crewWith(call, NINA);
      expect((await call<ParkingRequest>('POST', `/api/me/requests/${r.id}/confirm-carpool`, NINA, { from: '2026-12-14' })).body.status).toBe('granted');
      const ask = await call<ParkingRequest>('POST', '/api/me/requests', NINA, { offerId: 'yearly-permit-lhq', carParkId: 'lhq-garage', declared: {}, acknowledgedGivesUp: true });
      expect(ask.status).toBe(200);
      const d = await call('POST', '/api/desk/decide', DESK, { requestIds: [ask.body.id], decision: 'grant' });
      expect(d.status).toBe(200);
      expect(d.body.rejected ?? []).toEqual([]);
      const mine = await grantsOf(call, NINA);
      const ride = mine.find((g) => g.crewRole === 'passenger')!;
      expect(ride.endedOn).toBeUndefined();
      const permit = mine.find((g) => g.requestId === ask.body.id)!;
      expect(permit.kind).toBe('permit');
      // On leave from the later of its start and her first day riding, to its end.
      expect(permit.suspensions?.[0]).toMatchObject({ from: permit.from > '2026-12-14' ? permit.from : '2026-12-14', to: permit.to, reason: 'carpool' });
      const crew = (await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body;
      expect(crew.passengers.map((p) => p.state)).toEqual(['confirmed']);
    }, 20_000);

    it('the carpool space is renewed on 1 January while someone rides; after the grace period it runs at the standard price to 31 December, not renewed', async () => {
      const call = make();
      const r = await crewWith(call, NINA);
      await call('POST', `/api/me/requests/${r.id}/confirm-carpool`, NINA, { from: '2026-12-14' });
      // Granted to 31 December, and already extended because the crew rides in the permit's last month
      // (from 1 December, at the next clock step): January days see the space held.
      await clock(call, '2026-12-12');
      const first = (await grantsOf(call, DRIVER)).find((g) => g.requestId === r.id)!;
      expect([first.from, first.to]).toEqual(['2026-12-14', '2027-12-31']);
      await clock(call, '2027-01-04');
      const renewed = (await grantsOf(call, DRIVER)).filter((g) => g.requestId === r.id);
      expect(renewed.map((g) => [g.id, g.kind, g.from, g.endedOn ?? g.to])).toEqual([[first.id, 'carpoolPermit', '2026-12-14', '2027-12-31']]);
      expect((await grantsOf(call, NINA)).find((g) => g.crewRole === 'passenger')!.to).toBe('2027-12-31');
      expect((await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body.crew.status).toBe('active');

      // Nina stops on 8 January: 30 days of grace, then the standard price to 31 December.
      await call('POST', '/api/me/carpool/crew/leave', NINA, { lastDay: '2027-01-08' });
      await clock(call, '2027-02-10');
      const after = (await grantsOf(call, DRIVER)).filter((g) => g.requestId === r.id);
      expect(after.map((g) => [g.kind, g.from, g.endedOn ?? g.to])).toEqual([
        ['carpoolPermit', '2026-12-14', '2027-02-07'],
        ['permit', '2027-02-08', '2027-12-31'],
      ]);
      await clock(call, '2028-01-03');
      expect((await grantsOf(call, DRIVER)).filter((g) => g.requestId === r.id && (g.endedOn ?? g.to) > '2027-12-31')).toEqual([]);
      expect((await call('GET', '/api/me/carpool/crew', DRIVER)).body).toBeNull();
    }, 30_000);

    it('the yearly pre-publish check does not list carpool requests', async () => {
      const call = make();
      await call('PUT', '/api/me/carpool/profile', DRIVER, profile('driver'));
      const r = await call<ParkingRequest>('POST', '/api/me/requests', DRIVER, { offerId: 'carpool', carParkId: 'lhq-garage', period: { from: '2027-01-01', to: '2027-12-31' }, acknowledgedGivesUp: true });
      expect(r.status).toBe(200);
      const rounds = (await call<{ id: string; kind: string; status: string; siteId?: string }[]>('GET', '/api/rounds')).body;
      const yearly = rounds.find((x) => x.kind !== 'daily' && x.status !== 'published' && x.siteId === 'lausanne-hq')!;
      const check = (await call<{ items: { kind: string; requestId: string }[] }>('GET', `/api/rounds/${yearly.id}/prepublish`)).body;
      expect(check.items.filter((i) => i.kind === 'carpoolPending' || i.requestId === r.body.id)).toEqual([]);
    });
  });

  describe(`M2 desk offers a space at the other site (${label})`, () => {
    it('on a yearly request: the offer names the site and its price there; accepting attributes a space at that car park', async () => {
      const call = make();
      const ask = await call<ParkingRequest>('POST', '/api/me/requests', NINA, { offerId: 'yearly-permit-lhq', carParkId: 'lhq-garage', declared: {} });
      expect(ask.status).toBe(200);
      const o = await call<RequestMessage>('POST', `/api/requests/${ask.body.id}/messages`, DESK, { kind: 'offerSpace', body: 'I have a spot in Renens, would that help?', proposal: { carParkId: 'renens-lot', period: { from: '2027-01-01', to: '2027-12-31' }, price: { chf: 1, unit: 'day' } } });
      expect(o.status).toBe(200);
      expect(o.body.proposal).toMatchObject({ carParkId: 'renens-lot', otherSite: 'Renens', price: { chf: 80, unit: 'month' } });
      expect((await call('POST', `/api/requests/${ask.body.id}/messages/${o.body.id}/answer`, NINA, { answer: 'accepted' })).status).toBe(200);
      const g = (await grantsOf(call, NINA)).find((x) => x.requestId === ask.body.id)!;
      expect(g).toMatchObject({ kind: 'permit', carParkId: 'renens-lot', priceChf: 80, from: '2027-01-01' });
    });

    it('on a medical request: the other site can be offered (free)', async () => {
      const call = make();
      const ask = await call<ParkingRequest>('POST', '/api/me/requests', NINA, { offerId: 'temporary-medical', period: { from: '2026-12-14', to: '2027-01-15' }, declared: {}, proofs: [{ kind: 'medicalCertificate', fileName: 'cert.pdf' }] });
      expect(ask.status).toBe(200);
      const o = await call<RequestMessage>('POST', `/api/requests/${ask.body.id}/messages`, DESK, { kind: 'offerSpace', body: '', proposal: { carParkId: 'renens-lot', period: { from: '2026-12-14', to: '2027-01-15' } } });
      expect(o.status).toBe(200);
      expect(o.body.proposal).toMatchObject({ otherSite: 'Renens', price: { chf: 0, unit: 'free' } });
    });

    it('an attributed space still moves within its own site only', async () => {
      const call = make();
      const g = (await grantsOf(call, LEA)).find((x) => x.offerId === 'yearly-permit-lhq')!;
      const o = await call('POST', `/api/requests/${g.requestId}/messages`, DESK, { kind: 'offerSpace', body: '', proposal: { carParkId: 'renens-lot', period: { from: '2026-12-14', to: '2026-12-31' } } });
      expect(o.status).toBe(400);
    });
  });
}

describe('M2 any end of a passenger attribution leaves the crew', () => {
  it('a passenger attribution the desk ends: the crew shows them gone and the driver enters the grace period', async () => {
    const call = api();
    const r = await crewWith(call, NINA);
    await call('POST', `/api/me/requests/${r.id}/confirm-carpool`, NINA, { from: '2026-12-14' });
    const ride = (await grantsOf(call, NINA)).find((g) => g.crewRole === 'passenger')!;
    const end = await call('POST', `/api/grants/${ride.id}/actions`, DESK, { action: 'end', lastDay: '2026-12-15', reason: 'test' });
    expect(end.status).toBe(200);
    await clock(call, '2026-12-16');
    const crew = (await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body;
    expect(crew.crew).toMatchObject({ status: 'grace', graceUntil: '2027-01-14' });
    expect(crew.passengers.find((p) => p.displayName === shortName(NINA))?.state ?? 'gone').not.toBe('confirmed');
  }, 20_000);
});
