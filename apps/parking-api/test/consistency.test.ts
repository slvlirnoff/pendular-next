/**
 * Demo data and rules that must agree (usability run 1, task T5): one capacity truth, no
 * impossible states in the seed, the same eligibility on the offer card and on submit, quotas,
 * exclusivity, occupancy cells for the full day. Each block names the run 1 step it covers.
 */
import { describe, expect, it } from 'vitest';
import type { Booking, Grant, OccupancyCell, ParkingRequest, Round } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import type { PrepublishCheck } from '@pareto/parking/contract';
import { createApp } from '../src/app.js';
import { buildSeed } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const MAIN = ['yearly-permit-lhq', 'carpool', 'pt-subsidy'];
const LIVE: ParkingRequest['status'][] = ['submitted', 'needsCheck', 'waitlisted'];
const weekend = (d: string) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay());
const end = (g: Grant) => (g.endedOn ? g.endedOn : g.to);
const overlap = (a: { from: string; to: string }, b: { from: string; to: string }) => a.from <= b.to && b.from <= a.to;

function client() {
  const app = createApp(fx);
  const call = async <T = any>(method: string, path: string, user: string = DESK, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Audit-Reason': 'test', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: ((res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text) as T };
  };
  return call;
}

const seed = buildSeed(fx);
const C = seed.collections;
const today = seed.meta.demoToday;
const byEmp = <T extends { employeeId: string }>(xs: T[]) => {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(x.employeeId, [...(m.get(x.employeeId) ?? []), x]);
  return m;
};

describe('B1-01, B8-01: one capacity truth', () => {
  it('car park totals are the sums of their pools, and the inbox tile counts each space once', async () => {
    for (const cp of C.carParks) expect(C.pools.filter((p) => p.carParkId === cp.id).reduce((a, p) => a + p.spaces, 0), cp.id).toBe(cp.totalSpaces);
    const call = client();
    const inbox = await call('GET', '/api/desk/inbox');
    // B1 (Y14): pool-vehicle spaces are not in the dashboard's occupancy.
    const fleet = C.pools.filter((p) => p.category === 'fleet' && C.carParks.some((c) => c.id === p.carParkId && c.siteId === 'lausanne-hq' && c.kind === 'owned')).reduce((a, p) => a + p.spaces, 0);
    const hqOwned = C.carParks.filter((c) => c.siteId === 'lausanne-hq' && c.kind === 'owned').reduce((a, c) => a + c.totalSpaces, 0) - fleet;
    expect(inbox.body.stats.occupancyToday.capacity).toBe(hqOwned);
    expect(inbox.body.stats.occupancyToday.used).toBeLessThanOrEqual(hqOwned);
  });

  it('never holds more permits in a pool than it has spaces', () => {
    for (const d of ['2026-01-05', '2026-06-15', today, '2027-01-04']) {
      const held = new Map<string, number>();
      for (const g of C.grants) if ((g.kind === 'permit' || g.kind === 'carpoolPermit') && g.poolId && g.from <= d && (g.endedOn ? g.endedOn > d : g.to >= d)) held.set(g.poolId, (held.get(g.poolId) ?? 0) + 1);
      for (const [pool, n] of held) expect(n, `${pool} on ${d}`).toBeLessThanOrEqual(C.pools.find((p) => p.id === pool)!.spaces);
    }
  });
});

describe('A7-03, A8-04, A9-01: exclusivity and once-every-n-years in the seed', () => {
  it('holds no two main commute benefits over the same days', () => {
    // M2: a carpool passenger's ride sits beside their own permit, which is on leave while they ride.
    for (const [emp, gs] of byEmp(C.grants.filter((g) => MAIN.includes(g.offerId) && g.crewRole !== 'passenger'))) {
      for (let i = 0; i < gs.length; i++) for (let j = i + 1; j < gs.length; j++) expect(overlap({ from: gs[i]!.from, to: end(gs[i]!) }, { from: gs[j]!.from, to: end(gs[j]!) }), `${emp}: ${gs[i]!.offerId} and ${gs[j]!.offerId}`).toBe(false);
    }
  });

  it('has no live request for one main benefit next to another one held or asked for the same period', () => {
    const grants = byEmp(C.grants.filter((g) => MAIN.includes(g.offerId)));
    for (const [emp, rs] of byEmp(C.requests.filter((r) => MAIN.includes(r.offerId) && LIVE.includes(r.status) && r.period))) {
      for (const r of rs) {
        for (const g of grants.get(emp) ?? []) if (g.offerId !== r.offerId) expect(overlap(r.period!, { from: g.from, to: end(g) }), `${emp}: asks ${r.offerId}, holds ${g.offerId}`).toBe(false);
        for (const o of rs) if (o.offerId !== r.offerId) expect(overlap(r.period!, o.period!), `${emp}: ${r.offerId} and ${o.offerId}`).toBe(false);
      }
    }
  });

  it('gives a bike subsidy at most once every 3 years, and Nina’s invoice is her first', () => {
    for (const [emp, gs] of byEmp(C.grants.filter((g) => g.offerId === 'bike-subsidy'))) expect(gs.length, emp).toBe(1);
    expect(C.grants.some((g) => g.employeeId === 'E-0007' && g.offerId === 'bike-subsidy')).toBe(false);
  });

  it('A8-04: the PT spot checks are 2027 subsidies with their grant, outside the permit round', () => {
    const spot = C.requests.filter((r) => r.inbox.includes('spotCheck'));
    expect(spot.length).toBeGreaterThan(0);
    for (const r of spot) {
      expect(C.grants.some((g) => g.requestId === r.id && g.from === '2027-01-01'), r.id).toBe(true);
      expect(C.requests.some((x) => x.employeeId === r.employeeId && x.roundId === 'round-yearly-2027-lhq'), r.employeeId).toBe(false);
    }
  });

  // K2 story (crews come with K5's demo data): Sofia drives, Léo is invited.
  const sofiaCrew = fx.seed.crews?.find((c) => c.driverId === 'E-0005');
  it('A7-03: once Léo confirms, Sofia holds the carpool permit and Léo a passenger grant', async () => {
    const call = client();
    const sofia = C.requests.find((r) => r.employeeId === 'E-0005' && r.offerId === 'carpool')!;
    const confirmed = await call<ParkingRequest>('POST', `/api/me/requests/${sofia.id}/confirm-carpool`, 'E-0006');
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe('granted');
    const grants = (await call<Grant[]>('GET', '/api/me/grants', 'E-0005')).body.filter((g) => MAIN.includes(g.offerId) && !g.endedOn);
    expect(grants.map((g) => [g.offerId, g.crewRole, g.priceChf])).toEqual([['carpool', 'driver', 55]]);
    const leo = (await call<Grant[]>('GET', '/api/me/grants', 'E-0006')).body.filter((g) => g.requestId === sofia.id);
    expect(leo.map((g) => [g.crewRole, g.priceChf ?? null])).toEqual([['passenger', null]]);
  });

  it('ends a passenger’s own PT subsidy only where the company puts passengers in its group', async () => {
    const call = client();
    const pt = await call<ParkingRequest>('POST', '/api/me/requests', 'E-0006', { offerId: 'pt-subsidy', period: { from: '2027-01-01', to: '2027-12-31' } });
    expect(pt.body.status).toBe('granted');
    const sofia = C.requests.find((r) => r.employeeId === 'E-0005' && r.offerId === 'carpool')!;
    await call('POST', `/api/me/requests/${sofia.id}/confirm-carpool`, 'E-0006');
    const leo = (await call<Grant[]>('GET', '/api/me/grants', 'E-0006')).body;
    // The demo company does not name the carpoolPassenger role: Léo keeps his PT subsidy (Cyprien, Q5).
    expect(leo.find((g) => g.requestId === pt.body.id)!.endedOn).toBeUndefined();
    expect(leo.find((g) => g.requestId === sofia.id)!.crewRole).toBe('passenger');
  });
});

describe('A1-01: the offer card and the submit read the same rules', () => {
  it('counts a disability card checked on another request, whatever the new form says', async () => {
    const call = client();
    // Sara (0.7 km away) passes only by reduced mobility; her card was checked on her 2027 request.
    const sara = C.requests.find((r) => r.employeeId === 'E-0009' && r.roundId === 'round-yearly-2027-lhq')!;
    expect(sara.proofs.some((p) => p.kind === 'disabilityCard' && p.ok)).toBe(true);
    const offers = await call<{ offer: { id: string }; status: string }[]>('GET', '/api/me/offers', 'E-0009');
    expect(offers.body.find((o) => o.offer.id === 'yearly-permit-lhq')!.status).toBe('requested');
    // A colleague asks by mistake for another car park: same rules, same outcome as the card.
    const card = (await call<{ offer: { id: string }; status: string }[]>('GET', '/api/me/offers', 'E-0009')).body.find((o) => o.offer.id === 'temporary-medical')!;
    const sent = await call<ParkingRequest>('POST', '/api/me/requests', 'E-0009', { offerId: 'temporary-medical', carParkId: 'lhq-garage', plate: 'VD 500 511', declared: {} });
    expect(card.status === 'notEligible').toBe(sent.body.status === 'refused');
    // Cancel her 2027 request and ask again with the box unticked: still eligible (not refused).
    await call('POST', `/api/me/requests/${sara.id}/cancel`, 'E-0009');
    const again = await call<ParkingRequest>('POST', '/api/me/requests', 'E-0009', { offerId: 'yearly-permit-lhq', carParkId: 'lhq-garage', plate: 'VD 500 511', declared: { reducedMobility: false } });
    expect(again.status).toBe(200);
    expect(again.body.status).not.toBe('refused');
  });

  it('puts in the 2027 round only requests the offer accepts, and the counts agree', async () => {
    const call = client();
    const list = await call<{ id: string; requests: number }[]>('GET', '/api/rounds');
    const round = await call<Round>('GET', '/api/rounds/round-yearly-2027-lhq');
    const onPage = round.body.result!.tiers.reduce((a, t) => a + t.candidates, 0);
    // R6: a request with a proof still to check is counted as a request but left out of the run (Marco).
    const check = await call<PrepublishCheck>('GET', '/api/rounds/round-yearly-2027-lhq/prepublish');
    const leftOut = check.body.counts.proofToCheck;
    expect(leftOut).toBeGreaterThanOrEqual(1);
    // Sim run 3: Marta's request (address not found, no commute figures) is in the round and listed under
    // the check's addresses, but has no tier until the desk places her home.
    const noFigures = (check.body.addresses ?? []).filter((a) => a.why === 'doubtfulHome' && a.requestId === 'R-01027').length;
    expect(noFigures).toBe(1);
    expect(list.body.find((r) => r.id === 'round-yearly-2027-lhq')!.requests).toBe(onPage + leftOut + noFigures);
  });
});

describe('A3-01: decisions before appeals', () => {
  it('appeals only follow a published decision, and the unpublished round decides nothing yet', () => {
    const appeals = C.requests.filter((r) => r.appeal);
    expect(appeals.map((r) => r.employeeId)).toContain('E-0004');
    for (const r of appeals) {
      const placed = r.history.find((h) => h.kind === 'placed');
      expect(placed, r.id).toBeDefined();
      expect(placed!.at < r.appeal!.at, r.id).toBe(true);
      expect(C.rounds.find((x) => x.id === r.roundId)?.status, r.id).toBe('published');
      // A refused appeal leaves the waitlist place; an upheld one grants.
      expect(['needsCheck', 'waitlisted', 'granted'], r.id).toContain(r.status);
    }
    // T13: a leaver's request is closed before the round runs (their last day is before 2027).
    const leaving = new Set(C.employees.filter((e) => e.employment?.to).map((e) => e.id));
    for (const r of C.requests.filter((x) => x.roundId === 'round-yearly-2027-lhq')) {
      expect(leaving.has(r.employeeId) ? ['submitted', 'needsCheck', 'cancelled'] : ['submitted', 'needsCheck'], r.id).toContain(r.status);
      expect(r.placement, r.id).toBeUndefined();
    }
  });

  it('Camille holds no permit and appeals her waitlist place with her recorded first PT arrival', () => {
    const camille = C.requests.find((r) => r.employeeId === 'E-0004' && r.appeal)!;
    expect(C.grants.some((g) => g.employeeId === 'E-0004' && g.offerId === 'yearly-permit-lhq' && g.from <= today && end(g) >= today)).toBe(false);
    const first = C.commutes.find((c) => c.employeeId === 'E-0004')!.firstPtArrival!;
    expect(camille.appeal!.text).toContain(first);
  });
});

describe('A5, B2-03: the inbox stories are possible', () => {
  it('no weekend days, the car park of the employee’s site, one space a day per person', () => {
    const siteOf = new Map(C.carParks.map((c) => [c.id, c.siteId]));
    const empSite = new Map(C.employees.map((e) => [e.id, e.siteId]));
    for (const r of C.requests) {
      for (const d of r.dates ?? []) expect(weekend(d), `${r.id} ${d}`).toBe(false);
      if (r.carParkId) expect(siteOf.get(r.carParkId), r.id).toBe(empSite.get(r.employeeId));
    }
    const seen = new Set<string>();
    for (const b of C.bookings.filter((x: Booking) => !x.visitor && x.status === 'granted')) {
      expect(weekend(b.date), b.id).toBe(false);
      const k = `${b.employeeId}|${b.date}`;
      expect(seen.has(k), k).toBe(false);
      seen.add(k);
    }
  });

  it('no granted occasional day after today: those days wait for their round', () => {
    const occasional = new Set(C.pools.filter((p) => p.category === 'occasional').map((p) => p.id));
    expect(C.bookings.filter((b) => b.date > today && b.status === 'granted' && b.poolId && occasional.has(b.poolId))).toEqual([]);
  });

  it('the address to fix is a person whose address really failed, with no other permit request', () => {
    const r = C.requests.find((x) => x.inbox.includes('addressFailed'))!;
    const e = C.employees.find((x) => x.id === r.employeeId)!;
    expect(['failed', 'locality']).toContain(e.home.quality);
    expect(C.requests.filter((x) => x.employeeId === e.id && x.offerId === 'yearly-permit-lhq' && LIVE.includes(x.status))).toHaveLength(1);
  });

  it('Daniel is over his quota: 7 days used, the 8th in the round, two more wait for the desk', async () => {
    const call = client();
    const cal = await call('GET', '/api/me/calendar?month=2026-12', 'E-0019');
    expect(cal.body.quota).toEqual({ perMonth: 8, used: 8 });
    const quota = C.requests.find((r) => r.employeeId === 'E-0019' && r.inbox.includes('quota'))!;
    expect(quota.dates).toHaveLength(2);
    // One more day now goes to the desk too.
    const more = await call<Booking[]>('POST', '/api/me/bookings', 'E-0019', { carParkId: 'lhq-garage', dates: ['2026-12-21'], part: 'full' });
    const mine = await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', 'E-0019');
    const asked = mine.body.find((x) => x.request.dates?.includes('2026-12-21'))!.request;
    expect(more.status).toBe(200);
    expect(asked.inbox).toContain('quota');
  });
});

describe('A6-05, B7-01: occupancy has full-day cells', () => {
  it('answers a full-day cell per pool and day, the busier half', async () => {
    const call = client();
    const occ = await call<{ cells: OccupancyCell[] }>('GET', '/api/occupancy?carParkId=lhq-garage&from=2026-12-07&to=2026-12-11');
    const full = occ.body.cells.filter((c) => c.part === 'full');
    expect(full).toHaveLength(C.pools.filter((p) => p.carParkId === 'lhq-garage').length * 5);
    for (const f of full) {
      const halves = occ.body.cells.filter((c) => c.poolId === f.poolId && c.date === f.date && c.part !== 'full');
      expect(f.free).toBe(Math.min(...halves.map((h) => h.free)));
    }
    expect(full.some((c) => c.booked > 0)).toBe(true);
  });

  it('B11-01: the access list has one line per person and day', async () => {
    const call = client();
    const csv = await call<string>('GET', `/api/exports/access.csv?carParkId=lhq-garage&date=${today}`);
    const lines = csv.body.trim().split('\n').slice(1);
    expect(new Set(lines).size).toBe(lines.length);
  });
});

describe('B8-01: permits counted per car park', () => {
  it('says where the permits of the finance line are, each within its car park', async () => {
    const call = client();
    const fin = await call('GET', '/api/finance?month=2026-12');
    const basis: string = fin.body.lines.find((l: { kind: string }) => l.kind === 'permitFee').basis;
    const m = /^(\d+) permits \((.+)\)$/.exec(basis)!;
    expect(m, basis).not.toBeNull();
    const parts = m[2]!.split(', ').map((x) => { const i = x.lastIndexOf(' '); return { name: x.slice(0, i), n: Number(x.slice(i + 1)) }; });
    expect(parts.reduce((a, p) => a + p.n, 0)).toBe(Number(m[1]));
    for (const p of parts) {
      const cp = C.carParks.find((c) => c.name === p.name)!;
      const permitSpaces = C.pools.filter((x) => x.carParkId === cp.id && ['yearly', 'reducedMobility', 'reserve', 'carpool'].includes(x.category)).reduce((a, x) => a + x.spaces, 0);
      expect(p.n, p.name).toBeLessThanOrEqual(permitSpaces);
    }
  });
});

describe('endedOn: the last day a grant runs, the same in the engine and the API', () => {
  it('a switch to the PT subsidy ends the permit the day before, and both sides agree on that day', async () => {
    const call = client();
    const held = async (d: string) => (await call<{ cells: OccupancyCell[] }>('GET', `/api/occupancy?carParkId=lhq-garage&from=${d}&to=${d}`)).body.cells.find((c) => c.poolId === 'lhq-garage-yearly' && c.part === 'full')!.granted;
    const before = { d11: await held('2026-12-11'), d14: await held('2026-12-14') };
    const sub = await call<ParkingRequest>('POST', '/api/me/requests', 'E-0002', { offerId: 'pt-subsidy', period: { from: '2026-12-14', to: '2026-12-31' }, acknowledgedGivesUp: true });
    expect(sub.body.status).toBe('granted');
    const permit = (await call<Grant[]>('GET', '/api/me/grants', 'E-0002')).body.find((g) => g.offerId === 'yearly-permit-lhq' && g.from === '2026-01-01')!;
    expect(permit.endedOn).toBe('2026-12-13');
    const gate = async (d: string) => (await call<string>('GET', `/api/exports/access.csv?carParkId=lhq-garage&date=${d}`)).body.includes('E-0002');
    expect(await gate('2026-12-11')).toBe(true);
    expect(await gate('2026-12-14')).toBe(false);
    // The engine's occupancy counts the same permit on the same days.
    expect(await held('2026-12-11')).toBe(before.d11);
    expect(await held('2026-12-14')).toBe(before.d14 - 1);
  });

  it('a permit given back today is not held today, and one not started yet never runs', async () => {
    const call = client();
    const lea = C.requests.find((r) => r.employeeId === 'E-0002' && r.offerId === 'yearly-permit-lhq' && r.status === 'granted')!;
    await call('POST', `/api/me/requests/${lea.id}/cancel`, 'E-0002');
    const g = (await call<Grant[]>('GET', '/api/me/grants', 'E-0002')).body.find((x) => x.requestId === lea.id)!;
    expect(g.endedOn).toBe('2026-12-08');
    expect((await call<string>('GET', `/api/exports/access.csv?carParkId=lhq-garage&date=${today}`)).body.includes('E-0002')).toBe(false);
  });
});
