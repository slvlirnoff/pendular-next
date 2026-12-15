/**
 * Driver-led carpool end to end (K2), on the parking API and on the fixture API (`?mock=1`), which
 * share the code (`@pareto/parking/contract` carpoolOps, engine runCarpool) and must answer the same.
 *
 * Opt-in profile; the driver asks for the carpool permit and invites opted-in colleagues; granted
 * once ONE passenger confirms; the driver pays the carpool rate (no split), passengers nothing;
 * others join later; last passenger gone = 30 days of grace, then the standard price.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type CarpoolInvitation, type CarpoolMatch, type DeskCrewRow, type MyCrew } from '@pareto/parking/contract';
import type { CarpoolProfile, Grant, ParkingRequest } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
// HQ staff with a car, outside the exclusion zone, no permit request in the seed.
const DRIVER = 'E-0767';
const NINA = 'E-0031';
const SOPHIE = 'E-0187';
const RYAN = 'E-0798';
const emailOf = (id: string) => fx.employees.employees.find((e) => e.id === id)!.email;
const nameOf = (id: string) => {
  const e = fx.employees.employees.find((x) => x.id === id)!;
  return { full: `${e.firstName} ${e.lastName}`, short: `${e.firstName} ${e.lastName[0]}.` };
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

const profile = (role: CarpoolProfile['role'], extra: Partial<CarpoolProfile> = {}) => ({ optedIn: true, role, days: ['mon', 'tue', 'wed', 'thu', 'fri'], arrive: { from: '07:30', to: '08:30' }, depart: { from: '16:30', to: '17:30' }, pickUp: { kind: 'home' }, ...extra });
const PERIOD = { from: '2027-01-01', to: '2027-12-31' };

async function driverWithPermit(call: Call, seatsOffered?: number) {
  expect((await call('PUT', '/api/me/carpool/profile', DRIVER, profile('driver', seatsOffered ? { seatsOffered } : {}))).status).toBe(200);
  for (const p of [NINA, SOPHIE, RYAN]) expect((await call('PUT', '/api/me/carpool/profile', p, profile('passenger'))).status).toBe(200);
  const r = await call<ParkingRequest>('POST', '/api/me/requests', DRIVER, { offerId: 'carpool', carParkId: 'lhq-garage', period: PERIOD, acknowledgedGivesUp: true });
  expect(r.status).toBe(200);
  return r.body;
}

for (const [label, make] of [['parking API', api], ['fixture API (mock mode)', mock]] as const) {
  describe(`carpool on the ${label}`, () => {
    it('keeps a profile, checks it, and opting out keeps the answers but lists nobody', async () => {
      const call = make();
      expect((await call('GET', '/api/me/carpool/profile', NINA)).body).toBeNull();
      expect((await call('PUT', '/api/me/carpool/profile', NINA, { optedIn: true, role: 'pilot' })).status).toBe(400);
      expect((await call('PUT', '/api/me/carpool/profile', NINA, profile('passenger', { pickUp: { kind: 'station' } }))).status).toBe(400);
      const saved = await call<CarpoolProfile>('PUT', '/api/me/carpool/profile', NINA, profile('passenger'));
      expect(saved.body).toMatchObject({ optedIn: true, role: 'passenger' });
      const off = await call<CarpoolProfile>('PUT', '/api/me/carpool/profile', NINA, { optedIn: false });
      expect(off.body).toMatchObject({ optedIn: false, role: 'passenger' });
      expect((await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', NINA)).body).toEqual([]);
    });

    it('only an opted-in driver asks for the space; passengers are never picked from the staff list', async () => {
      const call = make();
      const before = await call('POST', '/api/me/requests', DRIVER, { offerId: 'carpool', carParkId: 'lhq-garage', period: PERIOD, acknowledgedGivesUp: true });
      expect(before.status).toBe(409);
      expect(before.body.error).toBe('notADriver');
      if (label === 'parking API') expect((await call('POST', '/api/me/requests', DRIVER, { offerId: 'carpool', carpoolPartnerIds: [NINA] })).status).toBe(400);
      expect((await call('GET', '/api/me/carpool/crew', DRIVER)).body).toBeNull();
    });

    it('waits for a passenger, then attributes as soon as ONE confirms: carpool rate for the driver, nothing for passengers', async () => {
      const call = make();
      const r = await driverWithPermit(call);
      expect(r).toMatchObject({ status: 'needsCheck', inbox: ['carpoolPartner'] });
      expect(r.crewId).toBeTruthy();
      // By work email: a colleague who has not opted in answers exactly like an unknown email.
      const nobody = await call('POST', '/api/me/carpool/crew/invite', DRIVER, { email: 'nobody@demo-sa.ch' });
      const notIn = await call('POST', '/api/me/carpool/crew/invite', DRIVER, { email: emailOf('E-0001') });
      expect([nobody.status, notIn.status]).toEqual([404, 404]);
      expect(notIn.body.message).toBe(nobody.body.message);
      const crew = await call<MyCrew>('POST', '/api/me/carpool/crew/invite', DRIVER, { email: emailOf(NINA) });
      expect(crew.status).toBe(200);
      await call('POST', '/api/me/carpool/crew/invite', DRIVER, { email: emailOf(SOPHIE) });
      const mine = (await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body;
      expect(mine).toMatchObject({ me: 'driver', crew: { status: 'forming' }, driverPriceChf: 55, seatsLeft: 2 });
      // Invited colleagues show as first name and initial only.
      expect(mine.passengers).toEqual([
        { displayName: nameOf(NINA).short, state: 'invited', invitedAt: expect.any(String) },
        { displayName: nameOf(SOPHIE).short, state: 'invited', invitedAt: expect.any(String) },
      ]);
      expect((await call('POST', '/api/me/carpool/crew/invite', DRIVER, { email: emailOf(NINA) })).body.error).toBe('alreadyInvited');

      // Nina sees the invitation (driver as first name + initial), and what she would give up.
      const inv = (await call<CarpoolInvitation[]>('GET', '/api/me/carpool-invitations', NINA)).body;
      expect(inv).toEqual([expect.objectContaining({ requestId: r.id, from: { employeeId: DRIVER, name: nameOf(DRIVER).short }, status: 'pending', requestStatus: 'needsCheck', period: PERIOD })]);
      expect(inv[0]).not.toHaveProperty('priceShareChf');

      // The desk never confirms for a passenger.
      const desk = await call('POST', '/api/desk/decide', DESK, { requestIds: [r.id], decision: 'grant' });
      expect(desk.status === 409 || (desk.body?.rejected?.length ?? 0) > 0 || desk.status >= 400).toBe(true);

      const seen = await call<ParkingRequest>('POST', `/api/me/requests/${r.id}/confirm-carpool`, NINA);
      expect(seen.status).toBe(200);
      expect(seen.body.status).toBe('granted');
      expect(seen.body.declared).toEqual({});
      expect(seen.body.plate).toBeUndefined();

      const driverGrants = (await call<Grant[]>('GET', '/api/me/grants', DRIVER)).body.filter((g) => g.requestId === r.id);
      expect(driverGrants.map((g) => [g.kind, g.crewRole, g.priceChf, g.from])).toEqual([['carpoolPermit', 'driver', 55, '2027-01-01']]);
      const ninaGrants = (await call<Grant[]>('GET', '/api/me/grants', NINA)).body.filter((g) => g.requestId === r.id);
      expect(ninaGrants.map((g) => [g.kind, g.crewRole, g.priceChf ?? null, g.poolId ?? null])).toEqual([['carpoolPermit', 'passenger', null, null]]);

      // Both accepted: full names. Sophie is still invited and can confirm later.
      const now = (await call<MyCrew>('GET', '/api/me/carpool/crew', NINA)).body;
      expect(now).toMatchObject({ me: 'passenger', driver: { name: nameOf(DRIVER).full }, crew: { status: 'active' }, passengerPerks: { occasionalDaysPerMonth: 6 } });
      expect(now).not.toHaveProperty('driverPriceChf');
      expect(now.passengers.find((p) => p.isMe)).toMatchObject({ name: nameOf(NINA).full, state: 'confirmed', joinedOn: '2027-01-01' });
      expect(now.passengers.find((p) => !p.isMe)).toEqual({ displayName: nameOf(SOPHIE).short, state: 'invited' });

      const rows = (await call<DeskCrewRow[]>('GET', '/api/desk/carpool/crews')).body;
      const row = rows.find((x) => x.crew.permitRequestId === r.id)!;
      expect(row.driver).toEqual({ id: DRIVER, name: nameOf(DRIVER).full });
      expect(row.passengers.map((p) => [p.name, p.state])).toEqual([
        [nameOf(NINA).full, 'confirmed'],
        [nameOf(SOPHIE).full, 'invited'],
      ]);
      expect(row.spacesFreed).toBe(1);
      expect((await call('GET', '/api/desk/carpool/crews', NINA)).status).toBe(403);
    });

    it('caps the crew at the seats offered (seats - 1 at most), and a decline frees the seat', async () => {
      const call = make();
      const r = await driverWithPermit(call, 1);
      await call('POST', '/api/me/carpool/crew/invite', DRIVER, { email: emailOf(NINA) });
      const full = await call('POST', '/api/me/carpool/crew/invite', DRIVER, { email: emailOf(SOPHIE) });
      expect([full.status, full.body.error]).toEqual([409, 'crewFull']);
      const no = await call<ParkingRequest>('POST', `/api/me/requests/${r.id}/decline-carpool`, NINA);
      expect(no.body.status).toBe('needsCheck');
      expect((await call('POST', '/api/me/carpool/crew/invite', DRIVER, { email: emailOf(SOPHIE) })).status).toBe(200);
      expect((await call<CarpoolInvitation[]>('GET', '/api/me/carpool-invitations', NINA)).body[0]!.status).toBe('declined');
    });

    it('when every passenger has gone the driver keeps the rate 30 days, then pays the standard price', async () => {
      const call = make();
      const r = await driverWithPermit(call);
      await call('POST', '/api/demo/clock', DESK, { now: '2027-01-11T09:00:00+01:00' });
      await call('POST', '/api/me/carpool/crew/invite', DRIVER, { email: emailOf(NINA) });
      await call('POST', '/api/me/carpool/crew/invite', DRIVER, { email: emailOf(RYAN) });
      expect((await call<ParkingRequest>('POST', `/api/me/requests/${r.id}/confirm-carpool`, NINA)).body.status).toBe('granted');
      // Ryan joins later: from tomorrow.
      await call('POST', `/api/me/requests/${r.id}/confirm-carpool`, RYAN);
      const ryan = (await call<MyCrew>('GET', '/api/me/carpool/crew', RYAN)).body;
      expect(ryan.passengers.find((p) => p.isMe)!.joinedOn).toBe('2027-01-12');
      // The driver removes Ryan; Nina leaves on Friday: alone, 30 days of grace.
      const removed = await call<MyCrew>('POST', '/api/me/carpool/crew/leave', DRIVER, { passengerDisplayName: nameOf(RYAN).short });
      expect(removed.body.passengers.map((p) => p.state)).toEqual(['confirmed']);
      // R1 (K-06): Nina rides until Friday, so her crew still shows until then.
      expect((await call<MyCrew>('POST', '/api/me/carpool/crew/leave', NINA, { lastDay: '2027-01-15' })).body.leavesOn).toBe('2027-01-15');
      const grace = (await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body;
      expect(grace.crew).toMatchObject({ status: 'grace', graceUntil: '2027-02-14' });
      expect(grace.driverPriceChf).toBe(55);
      const ninaGrant = (await call<Grant[]>('GET', '/api/me/grants', NINA)).body.find((g) => g.requestId === r.id)!;
      expect(ninaGrant.endedOn).toBe('2027-01-15');

      await call('POST', '/api/demo/clock', DESK, { now: '2027-02-15T09:00:00+01:00' });
      const after = (await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body;
      expect(after.crew.status).toBe('standardPrice');
      expect(after.driverPriceChf).toBe(110);
      const grants = (await call<Grant[]>('GET', '/api/me/grants', DRIVER)).body.filter((g) => g.requestId === r.id);
      expect(grants.map((g) => [g.kind, g.from, g.endedOn ?? g.to, g.priceChf])).toEqual([
        ['carpoolPermit', '2027-01-01', '2027-02-14', 55],
        ['permit', '2027-02-15', '2027-12-31', 110],
      ]);
    }, 20_000);

    it('the driver reminds invited passengers once a day; nobody else can', async () => {
      const call = make();
      const r = await driverWithPermit(call);
      await call('POST', '/api/me/carpool/crew/invite', DRIVER, { email: emailOf(NINA) });
      expect((await call('POST', `/api/me/requests/${r.id}/remind-carpool`, DRIVER, {})).status).toBe(200);
      expect((await call('POST', `/api/me/requests/${r.id}/remind-carpool`, DRIVER, {})).status).toBe(429);
      expect((await call('POST', `/api/me/requests/${r.id}/remind-carpool`, NINA, {})).status).toBe(404);
      // Usage sim (run 3): the driver reads when the invitation went out and when it was reminded; the passenger does not.
      const mine = (await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body.passengers.find((p) => p.state === 'invited')!;
      expect(mine.invitedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(mine.remindedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      const hers = (await call<MyCrew | null>('GET', '/api/me/carpool/crew', NINA)).body;
      expect((hers?.passengers ?? []).every((p) => !p.invitedAt && !p.remindedAt)).toBe(true);
    });

    it('a passenger asks a driver on their way; the driver takes them along or declines (10 Dec, Ask to ride)', async () => {
      const call = make();
      expect((await call('PUT', '/api/me/carpool/profile', DRIVER, profile('driver'))).status).toBe(200);
      for (const p of [NINA, SOPHIE, RYAN]) expect((await call('PUT', '/api/me/carpool/profile', p, profile('passenger'))).status).toBe(200);
      // Two colleagues on the driver's way, in no crew.
      const mine = (await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', DRIVER)).body.filter((m) => m.role === 'passenger');
      const crewed = new Set((fx.seed.crews ?? []).flatMap((c) => [c.driverId, ...c.passengers.map((p) => p.employeeId)]));
      // Names can repeat: the one who sees the driver back is the colleague.
      const riders: string[] = [];
      for (const m of mine)
        for (const e of fx.employees.employees.filter((x) => nameOf(x.id).short === m.displayName && !crewed.has(x.id) && x.siteId === fx.employees.employees.find((d) => d.id === DRIVER)!.siteId)) {
          const back = (await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', e.id)).body;
          if (back.some((x) => x.role === 'driver' && x.displayName === nameOf(DRIVER).short) && !riders.includes(e.id)) riders.push(e.id);
        }
      expect(riders.length).toBeGreaterThanOrEqual(2);
      const [A, B] = riders as [string, string];
      const driverMatch = async (who: string) => (await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', who)).body.find((m) => m.role === 'driver' && m.displayName === nameOf(DRIVER).short)!;
      // (B4: asking a driver with no crew yet works too; see carpool-b4.test.ts.)
      const r = await driverWithPermit(call);
      // A asks: they see "asked", the driver sees them asking, as first name and initial.
      expect((await call('POST', '/api/me/carpool/ask', A, { matchId: (await driverMatch(A)).matchId })).status).toBe(200);
      expect((await driverMatch(A)).state).toBe('asked');
      expect((await call('POST', '/api/me/carpool/ask', A, { matchId: (await driverMatch(A)).matchId })).status).toBe(409);
      let crew = (await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body;
      expect(crew.passengers).toEqual([expect.objectContaining({ displayName: nameOf(A).short, state: 'asked' })]);
      expect(crew.passengers[0]!.name).toBeUndefined();
      // Only the driver answers; taking them along is a confirmed invitation: the permit is granted.
      expect((await call('POST', '/api/me/carpool/crew/answer', A, { passengerDisplayName: nameOf(A).short, answer: 'accepted' })).status).toBe(409);
      crew = (await call<MyCrew>('POST', '/api/me/carpool/crew/answer', DRIVER, { passengerDisplayName: nameOf(A).short, answer: 'accepted' })).body;
      expect(crew.passengers).toEqual([expect.objectContaining({ name: nameOf(A).full, state: 'confirmed' })]);
      const after = (await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', DRIVER)).body.find((x) => x.request.id === r.id)!;
      expect(after.request.status).toBe('granted');
      // B asks too; the driver declines: the crew stays as it was.
      expect((await call('POST', '/api/me/carpool/ask', B, { matchId: (await driverMatch(B)).matchId })).status).toBe(200);
      crew = (await call<MyCrew>('POST', '/api/me/carpool/crew/answer', DRIVER, { passengerDisplayName: nameOf(B).short, answer: 'declined' })).body;
      expect(crew.passengers.map((p) => p.state)).toEqual(['confirmed']);
    });
  });
}
