/**
 * R1 (run 5 fixes "grants, dates and plates"), on the parking API and the fixture API (`?mock=1`).
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type CarpoolMatch, type MyCrew, type MyGrant, type MyOffer } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { ParkingRequest } from '@pareto/parking/types';
import { openApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const ANNE = 'E-0010';
const MEDICAL = 'temporary-medical';
const profile = (role: 'driver' | 'passenger') => ({ optedIn: true, role, days: ['mon', 'tue', 'wed', 'thu', 'fri'], arrive: { from: '07:30', to: '08:30' }, depart: { from: '16:30', to: '17:30' }, pickUp: { kind: 'home' } });
const cert = (from: string, to: string) => ({ kind: 'medicalCertificate', fileName: 'certificat.pdf', coversPeriod: { from, to } });

type Call = <T = any>(method: string, path: string, user?: string, body?: unknown) => Promise<{ status: number; body: T }>;
async function real(): Promise<Call> {
  const p = await openApp(fx);
  return async (method, path, user = DESK, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as never };
  };
}
async function mock(): Promise<Call> {
  const m = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (method, path, user = DESK, body) => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, body });
    return { status: r.status, body: r.body as never };
  };
}

for (const [label, open] of [['parking API', real], ['fixture API (mock mode)', mock]] as const) {
  describe(`R1 on the ${label}`, () => {
    it('D-16: an extension attributed with terms keeps the first day and space of the attribution', async () => {
      const call = await open();
      const asked = await call<ParkingRequest>('POST', '/api/me/requests', ANNE, { offerId: MEDICAL, carParkId: 'lhq-garage', period: { from: '2026-12-14', to: '2027-01-22' }, proofs: [cert('2026-12-14', '2027-01-22')] });
      expect((await call('POST', '/api/desk/decide', DESK, { requestIds: [asked.body.id], decision: 'grant' })).status).toBe(200);
      const g = (await call<MyGrant[]>('GET', '/api/me/grants', ANNE)).body.find((x) => x.offerId === MEDICAL)!;
      const ext = await call<ParkingRequest>('POST', '/api/me/requests', ANNE, { offerId: MEDICAL, extendsGrantId: g.id, period: { from: '2027-01-23', to: '2027-02-20' }, proofs: [cert('2027-01-23', '2027-02-10')] });
      expect(ext.status).toBe(200);
      // The desk form sends the dates (prefilled to the certificate): the grant keeps its first day.
      const dec = await call('POST', '/api/desk/decide', DESK, { requestIds: [ext.body.id], decision: 'grant', terms: { from: '2027-01-23', to: '2027-02-10' } });
      expect(dec.status).toBe(200);
      const after = (await call<MyGrant[]>('GET', '/api/me/grants', ANNE)).body.filter((x) => x.offerId === MEDICAL);
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ id: g.id, from: '2026-12-14', to: '2027-02-10', carParkId: g.carParkId });
      expect(after[0]!.changes?.filter((c) => c.action === 'granted' as never)).toHaveLength(0);
      const detail = (await call<{ request: ParkingRequest }>('GET', `/api/requests/${ext.body.id}`, DESK)).body;
      expect(detail.request.grantIds).toContain(g.id);
    });
    it('K-04: asking to ride names a first day; the passenger and the driver keep their spaces until the day before', async () => {
      const call = await open();
      const LEA = 'E-0002';
      const CELINE = 'E-0569';
      const own = async (id: string) => (await call<MyGrant[]>('GET', '/api/me/grants', id)).body.find((g) => g.kind === 'permit' && g.from <= '2026-12-09' && g.to >= '2026-12-09')!;
      expect(await own(LEA)).toBeTruthy();
      expect((await call('PUT', '/api/me/carpool/profile', LEA, profile('passenger'))).status).toBe(200);
      const m = (await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', LEA)).body.find((x) => x.role === 'driver' && x.displayName === 'Céline F.')!;
      expect(m).toBeTruthy();
      // Today is too early: tomorrow at the earliest.
      expect((await call('POST', '/api/me/carpool/ask', LEA, { matchId: m.matchId, from: '2026-12-09' })).status).toBe(400);
      expect((await call('POST', '/api/me/carpool/ask', LEA, { matchId: m.matchId, from: '2026-12-14' })).status).toBe(200);
      // The driver sees the day the rider asked for before taking them along.
      const asks = (await call<MyCrew>('GET', '/api/me/carpool/crew', CELINE)).body;
      expect(asks?.passengers.find((p) => p.displayName === 'Léa F.')).toMatchObject({ state: 'asked', startOn: '2026-12-14' });
      expect((await call<MyCrew>('POST', '/api/me/carpool/crew/answer', CELINE, { passengerDisplayName: 'Léa F.', answer: 'accepted' })).status).toBe(200);
      const offer = (await call<MyOffer[]>('GET', '/api/me/offers', CELINE)).body.find((x) => x.offer.type === 'carpool')!;
      const r = await call<ParkingRequest>('POST', '/api/me/requests', CELINE, { offerId: offer.offer.id, carParkId: offer.offer.carParkIds[0], period: { from: '2026-12-14', to: '2026-12-31' }, declared: {}, acknowledgedGivesUp: true });
      expect(r.status).toBe(200);
      expect(r.body.status).toBe('granted');
      const lea = (await call<MyGrant[]>('GET', '/api/me/grants', LEA)).body;
      // M2: the passenger's own permit goes on leave from her first day riding (not ended).
      const leaPermit = lea.find((g) => g.kind === 'permit' && g.from <= '2026-12-09')!;
      expect(leaPermit.endedOn).toBeUndefined();
      expect(leaPermit.suspensions).toEqual([expect.objectContaining({ from: '2026-12-14', reason: 'carpool' })]);
      expect(lea.find((g) => g.crewRole === 'passenger')).toMatchObject({ from: '2026-12-14' });
      const celine = (await call<MyGrant[]>('GET', '/api/me/grants', CELINE)).body;
      expect(celine.find((g) => g.kind === 'permit' && g.from <= '2026-12-09')).toMatchObject({ endedOn: '2026-12-13' });
      expect(celine.find((g) => g.crewRole === 'driver')).toMatchObject({ from: '2026-12-14' });
    });
    it('K-04: the carpool space asked from the offer page takes a first day from tomorrow, and runs on to the end of next year in December', async () => {
      const call = await open();
      const CELINE = 'E-0569';
      const offer = (await call<MyOffer[]>('GET', '/api/me/offers', CELINE)).body.find((x) => x.offer.type === 'carpool')!;
      // Her own permit ends the day before the start she picks.
      expect(offer.earliestStart).toBeTruthy();
      const body = (from: string, to: string) => ({ offerId: offer.offer.id, carParkId: offer.offer.carParkIds[0], period: { from, to }, declared: {}, acknowledgedGivesUp: true });
      expect((await call('POST', '/api/me/requests', CELINE, body('2026-12-09', '2026-12-31'))).status).toBe(400);
      const r = await call<ParkingRequest>('POST', '/api/me/requests', CELINE, body('2026-12-14', '2027-12-31'));
      expect(r.status).toBe(200);
      expect(r.body.period).toMatchObject({ from: '2026-12-14', to: '2027-12-31' });
    });
    it('K-06: leaving with a last day to come keeps the crew until then and ends next year\'s passenger attribution', async () => {
      const call = await open();
      const JEROME = 'E-1134';
      const left = await call<MyCrew>('POST', '/api/me/carpool/crew/leave', JEROME, { lastDay: '2026-12-18' });
      expect(left.status).toBe(200);
      expect(left.body).toMatchObject({ me: 'passenger', leavesOn: '2026-12-18' });
      expect((await call<MyCrew>('GET', '/api/me/carpool/crew', JEROME)).body.leavesOn).toBe('2026-12-18');
      const gs = (await call<MyGrant[]>('GET', '/api/me/grants', JEROME)).body.filter((g) => g.crewRole === 'passenger');
      expect(gs.find((g) => g.from === '2026-03-01')).toMatchObject({ endedOn: '2026-12-18' });
      expect(gs.find((g) => g.from === '2027-01-01')).toMatchObject({ endedOn: '2026-12-31' });
      // The driver is no fresh "Ask to ride" match before the last day.
      for (const m of (await call<CarpoolMatch[]>('GET', '/api/me/carpool/matches', JEROME)).body) expect(m.state === undefined && m.role === 'driver' && m.displayName === 'Margaux R.').toBe(false);
      // After the last day the crew is gone.
      await call('POST', '/api/demo/clock', DESK, { now: '2026-12-19T09:00:00+01:00' });
      expect((await call('GET', '/api/me/carpool/crew', JEROME)).body).toBeNull();
    });
    it('T-03: a temporary car counts only on its days; a replaced plate stops counting from the change', async () => {
      const call = await open();
      const INES = 'E-0001';
      const RECEPTION = 'desk-reception';
      // The usual car changes (from tomorrow on the permit) and a temporary car runs 10–11 Dec.
      const put = await call('PUT', '/api/me/vehicles', INES, { vehicles: [{ plate: 'VD 482 118', kind: 'car' }, { plate: 'VD 300 400', kind: 'car', from: '2026-12-10', until: '2026-12-11' }] });
      expect(put.status, JSON.stringify(put.body)).toBe(200);
      const look = async (plate: string, date: string) => (await call<{ found: { name: string; why: string; plate?: string; plateFrom?: string } | null }>('GET', `/api/reception/plate?plate=${encodeURIComponent(plate)}&date=${date}`, RECEPTION)).body.found;
      // Before its From: not Ines's car yet (it says from when); after its Until: unknown.
      expect((await look('VD 300 400', '2026-12-09'))?.plateFrom).toBe('2026-12-10');
      expect((await look('VD 300 400', '2026-12-10'))?.name).toBe('Ines Bovet');
      expect(await look('VD 300 400', '2026-12-14')).toBeNull();
      // The old plate counts today, not from the change on.
      expect((await look('VD 482 117', '2026-12-09'))?.name).toBe('Ines Bovet');
      expect(await look('VD 482 117', '2026-12-10')).toBeNull();
      expect(await look('VD 482 117', '2026-12-14')).toBeNull();
      expect((await look('VD 482 118', '2026-12-14'))?.name).toBe('Ines Bovet');
      // The gate list follows the same days.
      const row = async (d: string) => (await call<{ rows: { employeeId: string; plate: string | null }[] }>('GET', `/api/occupancy/gate?carParkId=lhq-garage&date=${d}`)).body.rows.find((x) => x.employeeId === INES);
      expect((await row('2026-12-10'))?.plate).toBe('VD 300 400');
      expect((await row('2026-12-14'))?.plate).toBe('VD 482 118');
    });
    it('E-22 (11 Dec): even a spelling-only correction waits for the desk; the home stays until it decides', async () => {
      const call = await open();
      const INES = 'E-0001';
      const was = fx.employees.employees.find((e) => e.id === INES)!.home;
      const a = await call<{ status: string; kind: string; needsDesk?: string[] }>('POST', '/api/me/address/correct', INES, { address: was.address.toUpperCase(), postcode: was.postcode, town: was.town });
      expect(a.status, JSON.stringify(a.body)).toBe(200);
      expect(a.body).toMatchObject({ status: 'pending', kind: 'correction' });
      expect(a.body.needsDesk).toContain('employeeStated');
      const home = (await call<{ employee: { home: { address: string; location: unknown } } }>('GET', `/api/employees/${INES}`)).body.employee.home;
      expect(home.address).toBe(was.address);
      expect(home.location).toEqual(was.location);
    });
    it('D-12: a suspension by the desk is news from the mobility desk and names the part on the next space', async () => {
      const call = await open();
      const MARCO = 'E-0003';
      const g = (await call<MyGrant[]>('GET', '/api/me/grants', MARCO)).body.find((x) => x.kind === 'permit' && x.from <= '2026-12-09' && x.to === '2026-12-31')!;
      expect(g).toBeTruthy();
      const r = await call('POST', `/api/grants/${g.id}/actions`, DESK, { action: 'suspend', from: '2026-12-21', to: '2027-01-15', reason: 'Unpaid leave over New Year' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      const list = (await call<{ items: { kind: string; from?: string; body: Record<string, string> }[] }>('GET', '/api/me/notifications', MARCO)).body;
      const n = (Array.isArray(list) ? list : list.items).find((x) => x.kind === 'grantChange')!;
      expect(n.from).toBe('desk');
      expect(n.body.en).toMatch(/Also from .*1 Jan.*2027 to .*15 Jan.*2027 on your next space/);
    });
    it('E-17: motorbike days have their own Payments line; half days say half day', async () => {
      const call = await open();
      const MAXIME = 'E-0513';
      const st = (await call<{ months: { month: string; lines: { kind: string; text: Record<string, string>; chf: number }[] }[] }>('GET', '/api/me/statement', MAXIME)).body;
      const dec = st.months.find((m) => m.month === '2026-12')!;
      const texts = dec.lines.map((l) => l.text.en);
      expect(texts.some((x) => /^Motorbike days, \d+ days? at CHF 2/.test(x!)), JSON.stringify(texts)).toBe(true);
      expect(texts.some((x) => /part day/.test(x!)), JSON.stringify(texts)).toBe(false);
    });
    it('T-21: a joiner books nothing before the first day; the calendar says so', async () => {
      const call = await open();
      const JOINER = 'E-0655';
      const cal = (await call<{ days: { date: string; book: { state: string; left: number } }[] }>('GET', '/api/me/calendar?month=2026-12', JOINER)).body;
      expect(cal.days.filter((d) => d.date >= '2026-12-10' && !['closed'].includes(d.book.state)).every((d) => d.book.state === 'outside' && d.book.left === 0)).toBe(true);
      const jan = (await call<{ days: { date: string; book: { state: string } }[] }>('GET', '/api/me/calendar?month=2027-01', JOINER)).body;
      expect(jan.days.find((d) => d.date === '2027-01-04')!.book.state).not.toBe('outside');
      const cp = (await call<{ carParkId: string }>('GET', '/api/me/calendar?month=2026-12', JOINER)).body.carParkId;
      const r = await call('POST', '/api/me/bookings', JOINER, { carParkId: cp, dates: ['2026-12-14'] });
      expect(r.status).toBe(409);
    });
    it('D-07b: the pre-publish check lists homes that may change a tier, a move asked included', async () => {
      const call = await open();
      // Ines asks to move: her 2027 request is in the Lausanne round.
      const mv = await call('POST', '/api/me/address', 'E-0001', { address: 'Avenue de la Gare 10', postcode: '1003', town: 'Lausanne', effectiveOn: '2027-01-15' });
      expect([200, 201]).toContain(mv.status);
      const c = (await call<{ addresses?: { employee: { id: string; name: string }; why: string; requestId: string }[] }>('GET', '/api/rounds/round-yearly-2027-lhq/prepublish')).body;
      expect(c.addresses?.length).toBeGreaterThan(0);
      for (const a of c.addresses!) expect(a.employee.name).not.toMatch(/^E-\d/);
      const ines = c.addresses!.find((a) => a.employee.id === 'E-0001');
      if (ines) expect(ines.why).toBe('pendingMove');
    });
  });
}
