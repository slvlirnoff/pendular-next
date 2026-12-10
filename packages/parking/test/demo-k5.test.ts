/**
 * Demo data for space types and carpool (fix plan 2, K5): vehicles with kinds, opted-in carpool
 * profiles along two corridors that really match, Sofia's driver-led crew, pools with features,
 * needs and wishes on the 2027 requests.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { carpoolPlan, isMatch, LEO, SOFIA } from '../../../data/demo/profiles.js';
import type { EmployeesFile, ProfilesFile } from '../src/fixtures.js';
import { DEMO_DIR, loadFixtures } from '../src/node/loadFixtures.js';
import type { Employee } from '../src/types.js';

const fx = loadFixtures();
const staff = fx.employees.employees;
const byId = new Map(staff.map((e) => [e.id, e]));
const rec = new Map(fx.commutes.records.map((r) => [r.employeeId, r]));
const story = (id: string) => Number(id.slice(2)) <= 20;
const opted = staff.filter((e) => e.carpool?.optedIn);
const drivers = opted.filter((e) => e.carpool!.role !== 'passenger' && e.carpool!.plate);
const pair = (e: Employee) => ({ e, r: rec.get(e.id)! });

describe('K5 vehicles', () => {
  it('live in profiles.json, apart from the recorded staff list, and the loader merges them', () => {
    const raw = JSON.parse(readFileSync(join(DEMO_DIR, 'employees.json'), 'utf8')) as EmployeesFile;
    expect(raw.employees.some((e) => e.vehicles || e.carpool)).toBe(false);
    const file = JSON.parse(readFileSync(join(DEMO_DIR, 'profiles.json'), 'utf8')) as ProfilesFile;
    expect(file.source).toBe('synthetic');
    for (const p of file.profiles) expect(byId.get(p.employeeId)).toMatchObject({ ...(p.vehicles ? { vehicles: p.vehicles } : {}), ...(p.carpool ? { carpool: p.carpool } : {}) });
  });

  it('every declared plate is a vehicle, with EVs, plug-in hybrids, a few motorbikes and one 7-seater', () => {
    for (const e of staff) for (const p of e.declared.plates ?? []) expect(e.vehicles?.some((v) => v.plate === p), e.id).toBe(true);
    const all = staff.flatMap((e) => e.vehicles ?? []);
    const n = (k: string) => all.filter((v) => v.kind === k).length;
    expect(n('ev')).toBeGreaterThan(30);
    expect(n('phev')).toBeGreaterThan(20);
    expect(n('motorbike')).toBeGreaterThanOrEqual(5);
    expect(n('motorbike')).toBeLessThanOrEqual(20);
    expect(all.filter((v) => (v.seats ?? 5) === 7)).toHaveLength(1);
    expect(byId.get(SOFIA)!.vehicles).toEqual([{ plate: 'VD 771 204', kind: 'car', seats: 5 }]);
    // Personas keep their cars (and their stories).
    for (const id of ['E-0001', 'E-0002', 'E-0003', 'E-0004']) expect(byId.get(id)!.vehicles?.map((v) => v.kind)).toEqual(['car']);
  });
});

describe('K5 carpool profiles', () => {
  it('about 25 people opted in at HQ, on two corridors, and only Sofia and Léo of the story people', () => {
    expect(opted.length).toBeGreaterThanOrEqual(20);
    expect(opted.length).toBeLessThanOrEqual(30);
    expect(opted.every((e) => e.siteId === 'lausanne-hq')).toBe(true);
    expect(opted.filter((e) => story(e.id)).map((e) => e.id).sort()).toEqual([SOFIA, LEO]);
    const plan = carpoolPlan(staff, fx.commutes.records);
    const corridors = new Map<string, number>();
    for (const e of opted) corridors.set(plan.corridorOf.get(e.id)!, (corridors.get(plan.corridorOf.get(e.id)!) ?? 0) + 1);
    expect([...corridors.keys()].sort()).toEqual(['gros-de-vaud', 'la-cote']);
    for (const n of corridors.values()) expect(n).toBeGreaterThanOrEqual(10);
  });

  it('every passenger matches at least one opted-in driver (direction, detour, both windows)', () => {
    for (const p of opted.filter((e) => e.carpool!.role !== 'driver')) {
      expect(drivers.some((d) => isMatch(pair(d), pair(p))), `${p.id} ${p.home.town}`).toBe(true);
    }
  });

  it('a driver offers seats of a car they declared, at most its seats - 1', () => {
    for (const d of drivers) {
      const car = d.vehicles!.find((v) => v.plate === d.carpool!.plate)!;
      expect(car, d.id).toBeTruthy();
      expect(car.kind).not.toBe('motorbike');
      expect(d.carpool!.seatsOffered!).toBeLessThanOrEqual((car.seats ?? 5) - 1);
    }
    const seven = staff.find((e) => e.vehicles?.some((v) => v.seats === 7))!;
    expect(seven.carpool?.role).toBe('driver');
    expect(seven.carpool!.seatsOffered).toBeGreaterThan(2);
  });

  it('windows come from the work pattern and no profile names a pick-up location', () => {
    for (const e of opted) {
      expect(e.carpool!.arrive.to).toBe(e.workPattern.start);
      expect(e.carpool!.depart.from).toBe(e.workPattern.end);
      expect(e.carpool!.days).toEqual(e.workPattern.weekdays);
      expect(e.carpool!.pickUp).toEqual({ kind: 'home' });
    }
  });
});

describe("K5 Sofia's crew", () => {
  const crews = fx.seed.crews ?? [];
  const crew = crews.find((c) => c.driverId === SOFIA)!;
  const request = fx.seed.requests.find((r) => r.id === crew?.permitRequestId)!;

  it('Sofia drives and has invited Léo (by email) and one more matched passenger; nobody has answered', () => {
    // Sofia's is the one crew still forming; the others run since 2026 (dataset rebuild, 10 Dec).
    expect(crews.filter((c) => c.status === 'forming')).toEqual([crew]);
    expect(crew).toMatchObject({ id: 'CREW-0001', siteId: 'lausanne-hq', plate: 'VD 771 204', seats: 3, status: 'forming' });
    expect(crew.grantId).toBeUndefined();
    expect(request).toMatchObject({ employeeId: SOFIA, offerId: 'carpool', crewId: 'CREW-0001', status: 'needsCheck' });
    const [leo, third] = crew.passengers;
    // Granted once one confirms (K2): a seed with a confirmed passenger and no grant cannot happen.
    expect(leo).toMatchObject({ employeeId: LEO, state: 'invited', invitedVia: 'email' });
    expect(third).toMatchObject({ state: 'invited', invitedVia: 'match' });
    for (const p of crew.passengers) expect(p.answeredAt ?? p.joinedOn).toBeUndefined();
    expect(request.inbox).toEqual(['carpoolPartner']);
    expect(crew.passengers.length).toBeLessThanOrEqual(byId.get(SOFIA)!.carpool!.seatsOffered!);
    const t = byId.get(third!.employeeId)!;
    expect(t.carpool?.optedIn).toBe(true);
    expect(isMatch(pair(byId.get(SOFIA)!), pair(t))).toBeTruthy();
    expect(isMatch(pair(byId.get(SOFIA)!), pair(byId.get(LEO)!))).toBeTruthy();
  });

  it('nobody in the crew asks for or holds a 2027 permit of their own', () => {
    for (const id of [SOFIA, ...crew.passengers.map((p) => p.employeeId)]) {
      expect(fx.seed.requests.filter((r) => r.employeeId === id && r.offerId === 'yearly-permit-lhq' && r.period?.from === '2027-01-01'), id).toEqual([]);
      expect(fx.seed.grants.filter((g) => g.employeeId === id && g.from >= '2027-01-01' && g.offerId !== 'pt-subsidy'), id).toEqual([]);
    }
  });
});

describe('K5 pools and requests', () => {
  it('pool features fit their pools and car park totals are unchanged', () => {
    for (const p of fx.company.pools) {
      expect(p.purpose, p.id).toBeTruthy();
      for (const f of p.features ?? []) {
        expect(f.spaces, `${p.id} ${f.feature}`).toBeLessThanOrEqual(p.spaces);
        if (f.namedSpaces) expect(f.namedSpaces).toHaveLength(f.spaces);
      }
    }
    const hq = fx.company.pools.filter((p) => p.carParkId === 'lhq-garage');
    expect(hq.reduce((a, p) => a + p.spaces, 0)).toBe(366); // F1: 6 fleet spaces added
    const feature = (f: string) => hq.filter((p) => p.purpose !== 'fleet').flatMap((p) => p.features ?? []).filter((x) => x.feature === f).reduce((a, x) => a + x.spaces, 0);
    expect(feature('accessible')).toBe(8);
    expect(feature('ev')).toBe(20);
    expect(feature('motorbike')).toBe(10);
    // 10 Dec: no reduced-mobility or EV pools; accessible spaces sit in the yearly, occasional and
    // visitor pools, kept free for reduced mobility. Marco holds an accessible space by feature.
    expect(fx.company.pools.filter((p) => p.category === 'reducedMobility' || p.category === 'ev')).toEqual([]);
    for (const p of fx.company.pools.filter((x) => x.features?.some((f) => f.feature === 'accessible'))) expect(p.unusedGoesTo?.accessible ?? 'keep').toBe('keep');
    expect(hq.filter((p) => p.features?.some((f) => f.feature === 'accessible')).map((p) => p.purpose).sort()).toEqual(['occasional', 'visitor', 'yearly']);
    // Named spaces are a todo (Cyprien, 10 Dec): the demo gives nobody a space name.
    expect(fx.seed.grants.filter((g) => g.space && g.poolId && !g.poolId.endsWith('-fleet'))).toEqual([]);
  });

  it('EV wishes come only with an EV or plug-in hybrid; reduced mobility is a need', () => {
    const round = fx.seed.requests.filter((r) => r.roundId === 'round-yearly-2027-lhq');
    expect(round.filter((r) => r.wishes?.ev).length).toBeGreaterThan(20);
    for (const r of round) {
      const e = byId.get(r.employeeId)!;
      const car = e.vehicles?.find((v) => v.plate === r.plate);
      if (r.wishes?.ev) expect(['ev', 'phev']).toContain(car?.kind);
      expect(!!r.needs?.reducedMobility, r.id).toBe(!!e.declared.reducedMobility);
      expect(r.wishes?.carParkPrefs).toEqual(['lhq-garage']);
    }
  });
});
