/**
 * B4 (run 4 fixes Y2 + QW7), on the parking API and the fixture API (`?mock=1`), which share the
 * carpool code and must answer the same:
 * - a passenger asks a driver with no crew yet (Q1); the driver's one tap asks for the carpool permit with them aboard;
 * - a passenger takes back an ask; match lists only offer actions that can work;
 * - a passenger leaves on a chosen date; a former passenger sees no stale invitation nor "carpool permit held";
 * - the driver does not drive on a day (QW7): their space is released, passengers are told and first in line;
 * - news the tool makes alone is signed by Pendular, not the mobility desk.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, senderOf, type CarpoolInvitation, type CarpoolMatch, type MyCrew, type MyOffer, type NotificationList } from '@pareto/parking/contract';
import { crewDriverAway, fieldValue } from '@pareto/parking';
import { subjectWith } from '../../../packages/parking/src/engine/common.js';
import type { CarpoolCrew, CarpoolProfile, Grant, ParkingRequest } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const DRIVER = 'E-0767';
const PASSENGERS = ['E-0031', 'E-0187', 'E-0798'];
const short = (id: string) => {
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

const profile = (role: CarpoolProfile['role']) => ({ optedIn: true, role, days: ['mon', 'tue', 'wed', 'thu', 'fri'], arrive: { from: '07:30', to: '08:30' }, depart: { from: '16:30', to: '17:30' }, pickUp: { kind: 'home' } });

/** The driver and every colleague who sees them as a driver on their way (and is in no crew). */
async function setUp(call: Call) {
  expect((await call('PUT', '/api/me/carpool/profile', DRIVER, profile('driver'))).status).toBe(200);
  for (const p of PASSENGERS) expect((await call('PUT', '/api/me/carpool/profile', p, profile('passenger'))).status).toBe(200);
  const crewed = new Set((fx.seed.crews ?? []).flatMap((c) => [c.driverId, ...c.passengers.map((p) => p.employeeId)]));
  const site = fx.employees.employees.find((d) => d.id === DRIVER)!.siteId;
  const riders: string[] = [];
  for (const m of (await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', DRIVER)).body.filter((x) => x.role === 'passenger'))
    for (const e of fx.employees.employees.filter((x) => short(x.id) === m.displayName && !crewed.has(x.id) && x.siteId === site)) {
      const back = (await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', e.id)).body;
      if (back.some((x) => x.role === 'driver' && x.displayName === short(DRIVER)) && !riders.includes(e.id)) riders.push(e.id);
    }
  expect(riders.length).toBeGreaterThanOrEqual(2);
  const driverMatch = async (who: string) => (await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', who)).body.find((m) => m.role === 'driver' && m.displayName === short(DRIVER));
  return { riders, driverMatch };
}

const news = async (call: Call, who: string) => (await call<NotificationList>('GET', '/api/me/notifications', who)).body.items;

/** What the app sends for the carpool permit (Carpool.tsx `permitBody`). */
async function askPermit(call: Call) {
  const offer = (await call<MyOffer[]>('GET', '/api/me/offers', DRIVER)).body.find((m) => m.offer.type === 'carpool')!;
  // (The mock's rough eligibility check may say notEligible for this colleague; the API says eligible.)
  return call<ParkingRequest>('POST', '/api/me/requests', DRIVER, { offerId: offer.offer.id, carParkId: offer.offer.carParkIds[0], declared: {}, acknowledgedGivesUp: true });
}

for (const [label, make] of [['parking API', api], ['fixture API (mock mode)', mock]] as const) {
  describe(`B4 carpool on the ${label}`, () => {
    it('review: once a driver takes a passenger along, their asks to other drivers go (no ask the other driver cannot accept)', async () => {
      const call = make();
      // Léa F. (E-0002) rides along; Céline F. (E-0569) and Emma P. (E-1000) drive past her with no crew.
      const LEA = 'E-0002';
      expect((await call('PUT', '/api/me/carpool/profile', LEA, profile('passenger'))).status).toBe(200);
      const drivers = (await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', LEA)).body.filter((m) => m.role === 'driver');
      for (const m of drivers) expect((await call('POST', '/api/me/carpool/ask', LEA, { matchId: m.matchId })).status).toBe(200);
      const asked = async (id: string) => (await call<MyCrew | null>('GET', '/api/me/carpool/crew', id)).body;
      const [one, two] = ['E-0569', 'E-1000'];
      expect((await asked(one!))?.passengers.some((p) => p.displayName === 'Léa F.' && p.state === 'asked')).toBe(true);
      expect((await asked(two!))?.passengers.some((p) => p.displayName === 'Léa F.' && p.state === 'asked')).toBe(true);
      expect((await call('POST', '/api/me/carpool/crew/answer', one, { answer: 'accepted', passengerDisplayName: 'Léa F.' })).status).toBe(200);
      // The other driver's ask is gone, and so is their pending crew (nobody else asked).
      expect(await asked(two!)).toBeNull();
      expect((await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', two)).body.some((m) => m.state === 'asksYou')).toBe(false);
      expect((await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', LEA)).body.map((m) => m.state)).toEqual(['inCrew']);
    });

    it('Q1: a passenger asks a driver with no crew; the driver takes them along and asks for the permit in one go', async () => {
      const call = make();
      const { riders, driverMatch } = await setUp(call);
      const [A, B] = riders as [string, string];
      // No crew: the ask still goes through and waits on the driver.
      expect((await call('POST', '/api/me/carpool/ask', A, { matchId: (await driverMatch(A))!.matchId })).status).toBe(200);
      expect((await driverMatch(A))!.state).toBe('asked');
      let crew = (await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body;
      expect(crew.me).toBe('driver');
      expect(crew.crew.permitRequestId).toBeUndefined();
      expect(crew.passengers).toEqual([expect.objectContaining({ displayName: short(A), state: 'asked' })]);
      // The driver's match list says A asks them (answered on the crew card), not "ask for the permit first".
      expect((await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', DRIVER)).body.find((m) => m.displayName === short(A))?.state).toBe('asksYou');
      // The driver hears it, signed by Pendular.
      const asked = (await news(call, DRIVER)).find((n) => n.kind === 'carpool' && n.title.en?.includes('asks to ride'));
      expect(asked).toBeTruthy();
      expect(senderOf(asked!)).toBe('pendular');
      // Nothing to invite yet: the desk does not list it as a crew.
      expect((await call('POST', '/api/me/carpool/crew/invite', DRIVER, { matchId: 'x' })).status).toBe(409);
      expect((await call<{ crew: CarpoolCrew }[]>('GET', '/api/desk/carpool/crews')).body.some((r) => r.crew.driverId === DRIVER)).toBe(false);
      // B asks too, then takes it back: gone from the driver's card.
      expect((await call('POST', '/api/me/carpool/ask', B, { matchId: (await driverMatch(B))!.matchId })).status).toBe(200);
      expect((await call('POST', '/api/me/carpool/ask/withdraw', B, { matchId: (await driverMatch(B))!.matchId })).status).toBe(200);
      expect((await call('POST', '/api/me/carpool/ask/withdraw', B, { matchId: (await driverMatch(B))!.matchId })).status).toBe(404);
      expect((await driverMatch(B))!.state).toBeUndefined();
      // The one tap: take A along, then the carpool permit request.
      crew = (await call<MyCrew>('POST', '/api/me/carpool/crew/answer', DRIVER, { passengerDisplayName: short(A), answer: 'accepted' })).body;
      expect(crew.passengers).toEqual([expect.objectContaining({ state: 'confirmed' })]);
      // Not told "you are in the crew" before the permit is asked.
      expect((await news(call, A)).some((n) => n.title.en === 'You are in the crew')).toBe(false);
      const r = await askPermit(call);
      expect(r.status).toBe(200);
      expect(r.body.status).toBe('granted');
      crew = (await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body;
      expect(crew.crew.permitRequestId).toBe(r.body.id);
      expect(crew.crew.status).toBe('active');
      const mine = (await call<MyCrew>('GET', '/api/me/carpool/crew', A)).body;
      expect(mine.me).toBe('passenger');
      expect((await news(call, A)).some((n) => n.title.en === 'You are in the crew' && senderOf(n) === 'pendular')).toBe(true);
    });

    it('Y2: a declined ask closes the pending crew; the passenger is told', async () => {
      const call = make();
      const { riders, driverMatch } = await setUp(call);
      const A = riders[0]!;
      expect((await call('POST', '/api/me/carpool/ask', A, { matchId: (await driverMatch(A))!.matchId })).status).toBe(200);
      expect((await call('POST', '/api/me/carpool/crew/answer', DRIVER, { passengerDisplayName: short(A), answer: 'declined' })).status).toBe(200);
      expect((await call('GET', '/api/me/carpool/crew', DRIVER)).body).toBeNull();
      expect((await news(call, A)).some((n) => n.kind === 'carpool' && n.title.en === 'Ride not possible')).toBe(true);
    });

    it('Y2: matches hide colleagues who ride in another crew and drivers whose car is full', async () => {
      const call = make();
      const { riders, driverMatch } = await setUp(call);
      const [A, B] = riders as [string, string];
      // A rides with the driver; the driver offers one seat only: B no longer sees a full car, and A is not offered to others.
      expect((await call('PUT', '/api/me/carpool/profile', DRIVER, { ...profile('driver'), seatsOffered: 1 })).status).toBe(200);
      expect((await call('POST', '/api/me/carpool/ask', A, { matchId: (await driverMatch(A))!.matchId })).status).toBe(200);
      await call('POST', '/api/me/carpool/crew/answer', DRIVER, { passengerDisplayName: short(A), answer: 'accepted' });
      expect((await askPermit(call)).body.status).toBe('granted');
      expect(await driverMatch(B)).toBeUndefined();
      // Every action on the lists works: nobody in another crew is listed for B.
      for (const m of (await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', B)).body) expect(m.displayName).not.toBe(short(A));
    });

    it('Y2: a passenger leaves on a chosen date; afterwards no stale invitation and the carpool permit is askable', async () => {
      const call = make();
      const { riders, driverMatch } = await setUp(call);
      const A = riders[0]!;
      expect((await call('POST', '/api/me/carpool/ask', A, { matchId: (await driverMatch(A))!.matchId })).status).toBe(200);
      await call('POST', '/api/me/carpool/crew/answer', DRIVER, { passengerDisplayName: short(A), answer: 'accepted' });
      expect((await askPermit(call)).body.status).toBe('granted');
      const today = (await call<{ now: string }>('GET', '/api/demo/clock')).body.now.slice(0, 10);
      expect((await call('POST', '/api/me/carpool/crew/leave', A, { lastDay: '2020-01-01' })).status).toBe(400);
      const later = (await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body;
      expect(later.passengers[0]!.state).toBe('confirmed');
      const lastDay = `${Number(today.slice(0, 4)) + 1}-01-15`;
      expect((await call('POST', '/api/me/carpool/crew/leave', A, { lastDay })).status).toBe(200);
      expect((await call<CarpoolInvitation[]>('GET', '/api/me/carpool-invitations', A)).body).toEqual([]);
      const offer = (await call<MyOffer[]>('GET', '/api/me/offers', A)).body.find((m) => m.offer.type === 'carpool');
      if (offer) expect(offer.status).not.toBe('held');
    });

    it('QW7: the driver does not drive on a day: the space is released, passengers are told, taking the day back undoes it', async () => {
      const call = make();
      const { riders, driverMatch } = await setUp(call);
      const A = riders[0]!;
      expect((await call('POST', '/api/me/carpool/ask', A, { matchId: (await driverMatch(A))!.matchId })).status).toBe(200);
      await call('POST', '/api/me/carpool/crew/answer', DRIVER, { passengerDisplayName: short(A), answer: 'accepted' });
      const r = await askPermit(call);
      expect(r.body.status).toBe('granted');
      // A working day inside the driver's permit, after A joined.
      const g = (await call<Grant[]>('GET', '/api/me/grants', DRIVER)).body.find((x) => x.crewRole === 'driver')!;
      const joined = (await call<MyCrew>('GET', '/api/me/carpool/crew', A)).body.passengers.find((p) => p.isMe)?.joinedOn ?? g.from;
      let day = [g.from, joined, new Date(Date.parse(`${(await call<{ now: string }>('GET', '/api/demo/clock')).body.now.slice(0, 10)}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)].sort().at(-1)!;
      while ([0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay())) day = new Date(Date.parse(`${day}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      const rel = await call<{ id: string }[]>('POST', '/api/me/releases', DRIVER, { dates: [day] });
      expect(rel.status).toBe(200);
      expect((await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body.daysOff).toEqual([day]);
      expect((await call<MyCrew>('GET', '/api/me/carpool/crew', A)).body.daysOff).toEqual([day]);
      // R4 (K-03): the passenger's booking calendar says they come first that day.
      const calA = (await call<{ days: { date: string; book: { carpoolFirst?: boolean } }[] }>('GET', `/api/me/calendar?month=${day.slice(0, 7)}`, A)).body;
      expect(calA.days.find((d) => d.date === day)?.book.carpoolFirst).toBe(true);
      expect(calA.days.filter((d) => d.book.carpoolFirst).map((d) => d.date)).toEqual([day]);
      const told = (await news(call, A)).find((n) => n.kind === 'carpool' && n.title.en?.includes('is not driving on'));
      expect(told).toBeTruthy();
      expect(told!.title.en).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(senderOf(told!)).toBe('pendular');
      // Taking the day back: the driver drives again.
      expect((await call('DELETE', `/api/me/releases/${rel.body[0]!.id}`, DRIVER)).status).toBe(200);
      expect((await call<MyCrew>('GET', '/api/me/carpool/crew', DRIVER)).body.daysOff).toBeUndefined();
    });
  });
}

describe('B4 engine', () => {
  const crew: CarpoolCrew = { id: 'C1', driverId: 'D', siteId: 's', permitRequestId: 'R1', grantId: 'G1', seats: 3, status: 'active', createdAt: '2026-12-01T08:00:00Z', passengers: [{ employeeId: 'P', state: 'confirmed', invitedAt: '2026-12-01T08:00:00Z', invitedVia: 'match', joinedOn: '2026-12-02' }], daysOff: ['2026-12-11'] };

  it('QW7: a passenger asking a day their driver does not drive counts as a confirmed carpool (first in line)', () => {
    expect(crewDriverAway([crew], 'P', ['2026-12-11'])?.id).toBe('C1');
    expect(crewDriverAway([crew], 'P', ['2026-12-11', '2026-12-14'])).toBeUndefined();
    expect(crewDriverAway([crew], 'X', ['2026-12-11'])).toBeUndefined();
    expect(crewDriverAway([{ ...crew, status: 'ended' }], 'P', ['2026-12-11'])).toBeUndefined();
    const e = fx.employees.employees[0]!;
    const ctx = { crews: [{ ...crew, passengers: [{ ...crew.passengers[0]!, employeeId: e.id }] }], subject: () => ({ employee: e, commute: null, grants: [], checked: {}, config: { exclusionZone: { maxWalkMin: 10 }, shiftArrivalBufferMin: 0 } }), config: { reducedMobility: { source: 'declared' } } } as never;
    const req = { id: 'R9', employeeId: e.id, dates: ['2026-12-11'], proofs: [] } as unknown as ParkingRequest;
    expect(fieldValue('carpoolConfirmed', subjectWith(ctx, req))).toBe(true);
    expect(fieldValue('carpoolConfirmed', subjectWith(ctx, { ...req, dates: ['2026-12-14'] }))).toBe(false);
  });

  it('Y2: news is signed by the desk only when a desk user acted', () => {
    expect(senderOf({ kind: 'carpool' })).toBe('pendular');
    expect(senderOf({ kind: 'deskMessage' })).toBe('desk');
    expect(senderOf({ kind: 'decision', from: 'pendular' })).toBe('pendular');
    expect(senderOf({ kind: 'decision' })).toBe('desk');
  });
});
