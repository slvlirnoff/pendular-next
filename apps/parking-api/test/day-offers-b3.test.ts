/**
 * B3 (run 4 fixes Y1, Y6, QW2, QW3, QW11), on the parking API and the fixture API (`?mock=1`):
 * - Y1: day offers are never "held": a rider with motorbike days and a host with a visitor can ask again, days listed;
 * - Y6: a half day shows as one in the calendar and counts its weight (0.5) in the quota;
 * - QW2: a permit holder asks a day at the other site; granted, it releases their own space that day; cancelled, it gives it back;
 *   with a daily round the release is made at the ask and held back until the day is decided; not granted, it is taken back;
 * - QW3: a temporary car (From–Until) is the plate at the gate on its days, the usual car on the others;
 * - QW11: a charger wish gets an EV space when one is free, and the answer says so.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type CalendarView, type GateList, type MyOffer } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Fixtures } from '@pareto/parking/fixtures';
import type { Booking, ParkingRequest, Release, Vehicle } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const RIDER = 'E-0513'; // motorbike days granted (R-01249..51)
const HOLDER = 'E-0001'; // permit at the Lausanne HQ garage
const DAY = '2026-12-14';
const permitHolders = new Set(fx.seed.grants.filter((g) => (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.to >= DAY).map((g) => g.employeeId));
const NO_PERMIT = fx.employees.employees.find((e) => e.siteId === 'lausanne-hq' && !permitHolders.has(e.id) && !(e.vehicles ?? []).some((v) => v.kind === 'ev' || v.kind === 'phev') && !(e.employment?.to && e.employment.to < '2027-01-01'))!.id;

/** The demo with first come occasional days (granted at once, Q8), to see a day granted in one step. */
const firstCome = (): Fixtures => {
  return { ...fx, company: { ...fx.company, offers: fx.company.offers.map((o) => (o.type === 'occasional' ? { ...o, process: 'firstCome' as const } : o)) } };
};

type Call = <T = any>(method: string, path: string, user?: string, body?: unknown) => Promise<{ status: number; body: T }>;
async function real(f: Fixtures = fx): Promise<Call> {
  const p = await openApp(f);
  return async (method, path, user = DESK, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as never };
  };
}
async function mock(f: Fixtures = fx): Promise<Call> {
  const m = createFixtureApi(f);
  return async (method, path, user = DESK, body) => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body as never };
  };
}
const cal = (call: Call, who: string, q: string) => call<CalendarView>('GET', `/api/me/calendar?month=2026-12&${q}`, who);
const day = (c: CalendarView, d = DAY) => c.days.find((x) => x.date === d)!;

for (const [label, open] of [['parking API', real], ['fixture API (mock mode)', mock]] as const) {
  describe(`B3 day offers on the ${label}`, () => {
    it('Y1: a rider with motorbike days still sees the ticket to ask, with the days listed; the motorbike calendar shows them', async () => {
      const call = await open();
      const offers = (await call<MyOffer[]>('GET', '/api/me/offers', RIDER)).body;
      const moto = offers.find((m) => m.offer.type === 'motorbike')!;
      expect(moto.status).toBe('eligible');
      expect(moto.heldDays?.map((d) => d.date)).toEqual(expect.arrayContaining(['2026-12-10', '2026-12-14']));
      const c = (await cal(call, RIDER, 'vehicle=motorbike')).body;
      expect(c.vehicle).toBe('motorbike');
      expect(c.carParkId).toBe('lhq-garage');
      expect(day(c).mine.state).toBe('booked');
      expect(c.quota.perMonth).toBeNull();
      // The car calendar does not show motorbike days as car days.
      expect(day((await cal(call, RIDER, 'carParkId=lhq-garage')).body).mine.state).not.toBe('booked');
      // More days at once (MOT-02).
      const more = await call<ParkingRequest>('POST', '/api/me/requests', RIDER, { offerId: moto.offer.id, dates: ['2026-12-16', '2026-12-21'], carParkId: 'lhq-garage', declared: {} });
      expect(more.status, JSON.stringify(more.body)).toBe(200);
      expect(more.body.status).toBe('granted');
    });

    it('Y1: a host books a second visitor while the first is booked', async () => {
      const call = await open();
      for (const [d, name] of [['2026-12-15', 'Anna Keller'], ['2026-12-16', 'Paul Roux']]) {
        const r = await call<Booking[]>('POST', '/api/me/bookings', NO_PERMIT, { carParkId: 'lhq-garage', dates: [d], visitor: name, plate: 'GE 12345' });
        expect(r.status, JSON.stringify(r.body)).toBe(200);
      }
      const v = (await call<MyOffer[]>('GET', '/api/me/offers', NO_PERMIT)).body.find((m) => m.offer.type === 'visitor')!;
      expect(v.status).not.toBe('held');
    });

    it('Y6: a morning counts as half a day in the calendar and the quota', async () => {
      const call = await open(firstCome());
      const before = (await cal(call, NO_PERMIT, 'carParkId=lhq-garage')).body.quota.used;
      const r = await call<Booking[]>('POST', '/api/me/bookings', NO_PERMIT, { carParkId: 'lhq-garage', dates: [DAY], slotId: 'am' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const c = (await cal(call, NO_PERMIT, 'carParkId=lhq-garage')).body;
      expect(day(c).mine).toMatchObject({ state: 'booked', slotId: 'am', weight: 0.5 });
      expect(c.quota.used - before).toBe(0.5);
    });

    it('QW2: a holder at HQ books a day at Renens; attributed, it releases their HQ space that day; cancelled, gives it back', async () => {
      const call = await open(firstCome());
      const ren = (await cal(call, HOLDER, 'carParkId=renens-lot')).body;
      expect(ren.otherSite?.permitCarParkId).toBe('lhq-garage');
      expect(day(ren).mine.state).toBe('mySpace');
      const r = await call<Booking[]>('POST', '/api/me/bookings', HOLDER, { carParkId: 'renens-lot', dates: [DAY] });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body[0]!.status).toBe('granted');
      const home = (await cal(call, HOLDER, 'carParkId=lhq-garage')).body;
      expect(day(home).mine).toMatchObject({ state: 'released', awayAt: 'renens-lot' });
      expect(day((await cal(call, HOLDER, 'carParkId=renens-lot')).body).mine).toMatchObject({ state: 'booked' });
      expect((await call('DELETE', `/api/me/bookings/${r.body[0]!.id}`, HOLDER)).status).toBe(200);
      expect(day((await cal(call, HOLDER, 'carParkId=lhq-garage')).body).mine.state).toBe('mySpace');
      // Someone without a permit may ask a day at another site too (Cyprien, 11 Dec): a plain day there.
      expect((await call('POST', '/api/me/bookings', NO_PERMIT, { carParkId: 'renens-lot', dates: [DAY] })).status).toBe(200);
    });

    it('QW2 (Cyprien): with a daily round, asking the day at Renens releases the HQ space in the same step', async () => {
      const call = await open();
      const r = await call<Booking[]>('POST', '/api/me/bookings', HOLDER, { carParkId: 'renens-lot', dates: [DAY] });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body[0]!.status).toBe('requested');
      expect(day((await cal(call, HOLDER, 'carParkId=lhq-garage')).body).mine).toMatchObject({ state: 'released', awayAt: 'renens-lot' });
    });

    it('QW3: a temporary car is the plate at the gate on its days only (one car a day)', async () => {
      const call = await open();
      const usual = (await call<Vehicle[]>('GET', '/api/me/vehicles', HOLDER)).body.filter((v) => v.kind !== 'motorbike');
      const temp = { plate: 'FR 4455', kind: 'car', from: '2026-12-14', until: '2026-12-15' };
      const bad = await call('PUT', '/api/me/vehicles', HOLDER, { vehicles: [...usual, { ...temp, from: undefined }] });
      expect(bad.status).toBe(400);
      const overlap = await call('PUT', '/api/me/vehicles', HOLDER, { vehicles: [...usual, temp, { ...temp, plate: 'FR 4456' }] });
      expect(overlap.status).toBe(400);
      const ok = await call<Vehicle[]>('PUT', '/api/me/vehicles', HOLDER, { vehicles: [...usual, temp] });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      const row = async (d: string) => (await call<GateList>('GET', `/api/occupancy/gate?carParkId=lhq-garage&date=${d}`)).body.rows.find((x) => x.employeeId === HOLDER);
      expect((await row('2026-12-14'))?.plate).toBe('FR 4455');
      expect((await row('2026-12-16'))?.plate).not.toBe('FR 4455');
    });
  });
}

describe('B3 on the parking API only', () => {
  it('QW2 (Cyprien): asking a day at the other site releases the holder’s own space in the same step; attributed by its round, the release stands', async () => {
    const p = await openApp(fx);
    const call: Call = async (method, path, user = DESK, body) => {
      const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      const text = await res.text();
      return { status: res.status, body: (text ? JSON.parse(text) : null) as never };
    };
    const r = await call<Booking[]>('POST', '/api/me/bookings', HOLDER, { carParkId: 'renens-lot', dates: [DAY] });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body[0]!.status).toBe('requested');
    const req = p.service.request(r.body[0]!.requestId!);
    expect(req.pairRelease?.grantId).toBeTruthy();
    // Released in the same step, shown at home; not handed out while the Renens day is undecided.
    const rel = p.service.db.all('releases').find((x: Release) => x.pairedWith === req.id && !x.undoneAt)!;
    expect(rel.carParkId).toBe('lhq-garage');
    expect(p.service.pairUndecided(rel)).toBe(true);
    expect(p.service.ctx().releases.some((x) => x.id === rel.id)).toBe(false);
    expect(day((await cal(call, HOLDER, 'carParkId=lhq-garage')).body).mine).toMatchObject({ state: 'released', awayAt: 'renens-lot' });
    // The rounds of that day run: Renens first (it holds the pair), then the home round may give the space.
    const ran = p.service.setClock(p.service.dailyRunAt(DAY, 'renens-lot'));
    expect(ran.indexOf(p.service.dailyRoundId(DAY, 'renens-lot'))).toBeLessThan(ran.indexOf(p.service.dailyRoundId(DAY, 'lhq-garage')));
    expect(p.service.bookingsOf(HOLDER).find((x) => x.requestId === req.id && x.date === DAY)?.status).toBe('granted');
    const after = p.service.db.get('releases', rel.id)!;
    expect(after.undoneAt).toBeUndefined();
    expect(p.service.ctx().releases.some((x) => x.id === rel.id)).toBe(true);
  });

  it('QW2 (Cyprien): the other-site day not attributed by its round gives the holder their own space back', async () => {
    const p = await openApp(fx);
    const res = await p.app.request('/api/me/bookings', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Demo-User': HOLDER }, body: JSON.stringify({ carParkId: 'renens-lot', dates: [DAY] }) });
    expect(res.status).toBe(200);
    const [b] = (await res.json()) as Booking[];
    const rel = p.service.db.all('releases').find((x: Release) => x.pairedWith === b!.requestId && !x.undoneAt)!;
    expect(rel).toBeTruthy();
    // The Renens round waitlists the day (what publishRound stores for a day with no space left).
    const req = p.service.request(b!.requestId!);
    p.service.apply({ request: { ...req, status: 'waitlisted' }, grants: [], bookings: [{ ...b!, status: 'waitlisted' }] });
    expect(p.service.db.get('releases', rel.id)!.undoneAt).toBeTruthy();
  });

  it('QW11: a charger wish (EV driver) gets a space with a charger, said in words, never ISO dates', async () => {
    const f = firstCome();
    const call = await real(f);
    // An EV driver at HQ with no space of their own that day (the API also seeds desk stories' permits).
    let ev = '';
    let c: CalendarView | undefined;
    for (const e of f.employees.employees.filter((x) => x.siteId === 'lausanne-hq' && (x.vehicles ?? []).some((v) => v.kind === 'ev') && !(x.employment?.to && x.employment.to < '2027-01-01'))) {
      c = (await cal(call, e.id, 'carParkId=lhq-garage')).body;
      if (day(c).mine.state === 'none') {
        ev = e.id;
        break;
      }
    }
    expect(ev).toBeTruthy();
    c = c!;
    expect(c.needs?.ev).toBe(true);
    expect(day(c).book.ev).toBeGreaterThan(0);
    const r = await call<Booking[]>('POST', '/api/me/bookings', ev, { carParkId: 'lhq-garage', dates: [DAY], wishes: { ev: true } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body[0]!.id.endsWith('~ev')).toBe(true);
    expect(day((await cal(call, ev, 'carParkId=lhq-garage')).body).mine.charger).toBe(true);
    const req = (await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', ev)).body.find((x) => x.request.id === r.body[0]!.requestId)!.request;
    expect(req.decision?.sentence.en).toMatch(/^Attributed: Mon 14 December\. With a charger\.$/);
    expect(req.decision?.sentence.fr).not.toMatch(/\d{4}-\d\d-\d\d/);
  });

  it('QW2: the release made by the other-site day carries the request it pairs with', async () => {
    const p = await openApp(firstCome());
    const res = await p.app.request('/api/me/bookings', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Demo-User': HOLDER }, body: JSON.stringify({ carParkId: 'renens-lot', dates: [DAY] }) });
    const [b] = (await res.json()) as Booking[];
    const rel = p.service.db.all('releases').find((x: Release) => x.employeeId === HOLDER && x.date === DAY && !x.undoneAt)!;
    expect(rel.pairedWith).toBe(b!.requestId);
    expect(rel.carParkId).toBe('lhq-garage');
  });
});
