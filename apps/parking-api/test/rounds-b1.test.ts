/**
 * B1 (run 4 setup tests S7, S8, S13-S17, R6): rounds for a company set up from blank in December.
 * Y13 the offer's dates set the yearly round, which covers 1 January and takes requests made
 * before it existed; Y14 occasional days (first come at once, or a daily round per site);
 * QW4 what a pending yearly request says. Through the API and in mock mode.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, demoStaffCsv, firstDaysOf, nextYearlyPeriod, roundWindow, withRoundDates, type MyRequest } from '@pareto/parking/contract';
import { pullIntoRound, roundOf, withDailyPolicy } from '@pareto/parking';
import { loadFixtures } from '@pareto/parking/node';
import type { ParkingRequest, Round } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';

type Call = <T = any>(method: string, path: string, body?: unknown, user?: string) => Promise<{ status: number; body: T }>;
async function real(): Promise<Call> {
  const { app } = await openApp(fx);
  return async (method, path, body, user = DESK) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
  };
}
async function mock(): Promise<Call> {
  const m = createFixtureApi(fx);
  return async (method, path, body, user = DESK) => {
    const res = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
    return { status: res.status, body: res.body as any };
  };
}

type Cal = { opensOn?: string; closesOn?: string; runsOn?: string };
const SITE = fx.company.sites[0]!;
const CP = 'lhq-garage';

/**
 * A blank company (demo clock 10 Dec 2026): one site, its garage (yearly, occasional, motorbike and
 * pool-vehicle spaces), the yearly and daily policies, a yearly permit offer (dates as given) and
 * an occasional offer, and ten staff.
 */
async function blankCompany(call: Call, opts: { calendar?: Cal; occasional?: 'firstCome' | 'tieredRound'; yearlyPolicy?: boolean } = {}) {
  const ok = async <T = any>(m: string, p: string, b?: unknown, user?: string): Promise<T> => {
    const r = await call<T>(m, p, b, user);
    expect(r.status, `${m} ${p} ${JSON.stringify(r.body).slice(0, 300)}`).toBe(200);
    return r.body;
  };
  const c = fx.company;
  await ok('POST', '/api/demo/blank', { name: 'Yverdon SA' });
  await ok('POST', '/api/sites', SITE);
  const cp = c.carParks.find((x) => x.id === CP)!;
  const pools = c.pools.filter((p) => p.carParkId === cp.id && ['yearly', 'occasional', 'motorbike', 'fleet'].includes(p.category)).map(({ id: _id, carParkId: _c, ...p }) => p);
  await ok('POST', '/api/carparks', { ...cp, pools });
  if (opts.yearlyPolicy !== false) await ok('PUT', '/api/round-policies/policy-yearly-lhq', c.roundPolicies.find((p) => p.id === 'policy-yearly-lhq'));
  await ok('PUT', '/api/round-policies/policy-daily', c.roundPolicies.find((p) => p.id === 'policy-daily'));
  const yearly = c.offers.find((o) => o.id === 'yearly-permit-lhq')!;
  const { opensOn: _o, closesOn: _c2, runsOn: _r, ...bare } = yearly.calendar;
  // Eligibility without a commute (none is computed offline for uploaded staff).
  await ok('POST', '/api/offers', { ...yearly, eligibility: { all: [{ field: 'contractPct', op: 'gte', value: 40 }] }, calendar: { ...bare, ...(opts.calendar ?? {}) } });
  const occ = c.offers.find((o) => o.id === 'occasional')!;
  const process = opts.occasional ?? 'firstCome';
  const { roundPolicyId: _p, roundPolicyBySite: _s, ...occBare } = occ;
  await ok('POST', '/api/offers', { ...(process === 'tieredRound' ? occ : occBare), siteIds: [SITE.id], carParkIds: [CP], process });
  const staff = fx.employees.employees.filter((e) => e.siteId === SITE.id && !e.workPattern.shiftId).slice(0, 10);
  await ok('POST', '/api/employees/upload', { csv: demoStaffCsv(staff, c.company.config!, () => SITE.name) });
  return { ok, staff };
}

const yearlyRound = async (call: Call) => (await call<Round[]>('GET', '/api/rounds?kind=yearly')).body.find((r) => r.id.startsWith('round-yearly-2027'))!;
const full = async (call: Call, id: string) => (await call<Round>('GET', `/api/rounds/${id}`)).body;

describe('roundWindow and the early-start rule (pure)', () => {
  const offer = (cal: Cal) => ({ calendar: { period: 'calendarYear' as const, ...cal } });

  it('the offer’s dates set the round; the period start never moves', () => {
    expect(roundWindow(offer({ opensOn: '2026-12-09', closesOn: '2026-12-18', runsOn: '2026-12-21' }), '2027-01-01', '2026-12-10')).toEqual({ opensOn: '2026-12-09', closesOn: '2026-12-18', runsOn: '2026-12-21', late: false });
    const n = nextYearlyPeriod({ offer: { id: 'y', calendar: offer({}).calendar }, siteId: 's', rounds: [], carParks: [], today: '2026-12-10' });
    expect(n).toMatchObject({ covers: { from: '2027-01-01', to: '2027-12-31' }, opensOn: '2026-12-10', closesOn: '2026-12-31', runsOn: '2027-01-03', late: true });
  });

  it('fills only the dates the offer leaves empty, and drops dates whose window closed', () => {
    // Only the run date given: opens today, closes the day before the run.
    expect(roundWindow(offer({ runsOn: '2026-12-21' }), '2027-01-01', '2026-12-10')).toMatchObject({ opensOn: '2026-12-10', closesOn: '2026-12-20', runsOn: '2026-12-21' });
    // Last year's template (closed 31 Oct): the late-setup rule.
    expect(roundWindow(offer({ opensOn: '2026-10-01', closesOn: '2026-10-31', runsOn: '2026-11-15' }), '2027-01-01', '2026-12-10')).toMatchObject({ opensOn: '2026-12-10', closesOn: '2026-12-31', runsOn: '2027-01-03', late: true });
    // Dates written for 2027 serve 2028, moved a year.
    expect(roundWindow(offer({ opensOn: '2026-10-01', closesOn: '2026-10-31', runsOn: '2026-11-15' }), '2028-01-01', '2026-12-10')).toMatchObject({ opensOn: '2027-10-01', closesOn: '2027-10-31', runsOn: '2027-11-15', late: false });
  });

  it('a request starting before the round’s first day belongs to it; waiting requests join it', () => {
    const round = { id: 'r', kind: 'yearly', offerId: 'y', siteId: 's', carParkIds: ['a'], covers: { from: '2027-01-10', to: '2027-12-31' }, status: 'open' } as Round;
    expect(roundOf({ offerId: 'y', carParkId: 'a', period: { from: '2027-01-01', to: '2027-12-31' } }, [round])?.id).toBe('r');
    expect(roundOf({ offerId: 'y', carParkId: 'a', period: { from: '2026-01-01', to: '2026-12-31' } }, [round])).toBeUndefined();
    const waiting = { id: 'R1', offerId: 'y', employeeId: 'E', status: 'submitted', carParkId: 'a', period: { from: '2027-01-01', to: '2027-12-31' }, awaitsRound: true, inbox: [], history: [], proofs: [], declared: {}, createdAt: '2026-12-10T10:00:00+01:00' } as unknown as ParkingRequest;
    const pulled = pullIntoRound(round, [waiting, { ...waiting, id: 'R2', offerId: 'z' }], [{ id: 'a', siteId: 's' }]);
    expect(pulled.map((r) => [r.id, r.roundId, r.awaitsRound])).toEqual([['R1', 'r', undefined]]);
    expect(pullIntoRound({ ...round, status: 'published' }, [waiting], [{ id: 'a', siteId: 's' }])).toEqual([]);
  });

  it('moving the dates moves the campaign with them', () => {
    const r = { id: 'r', opensAt: '2026-12-10T00:00:00+01:00', closesAt: '2026-12-31T23:59:00+01:00', runsAt: '2027-01-03T06:00:00+01:00', covers: { from: '2027-01-01', to: '2027-12-31' }, campaign: { dates: [{ id: 'a', step: 'announce' as const, on: '2026-12-10' }, { id: 'b', step: 'reminder' as const, on: '2026-12-28' }, { id: 'c', step: 'close' as const, on: '2026-12-31' }, { id: 'd', step: 'results' as const, on: '2027-01-03' }] } };
    const m = withRoundDates(r, { opensAt: '2026-12-09T00:00:00+01:00', closesAt: '2026-12-18T23:59:00+01:00', runsAt: '2026-12-21T06:00:00+01:00', covers: r.covers });
    expect(m.campaign!.dates.map((d) => [d.step, d.on])).toEqual([['announce', '2026-12-09'], ['close', '2026-12-18'], ['results', '2027-01-03']]);
  });
});

// Mock mode stores no staff upload: the request flows run on the API, the round dates in both.
const both = [['API', real], ['mock', mock]] as const;
describe.each(both)('B1 yearly round of a new company (%s)', (_name, open) => {
  it('Y13: the round covers 1 January, follows the offer’s dates and counts car spaces only (S7, S8, R6)', async () => {
    const call = await open();
    const { ok } = await blankCompany(call);
    let r = await full(call, (await yearlyRound(call)).id);
    // Offer saved without dates in December: opens today, runs late, still covers 1 January.
    expect(r.covers).toEqual({ from: '2027-01-01', to: '2027-12-31' });
    expect([r.opensAt.slice(0, 10), r.closesAt.slice(0, 10), r.runsAt.slice(0, 10)]).toEqual(['2026-12-09', '2026-12-30', '2027-01-02']);
    // R6: the 10 motorbike spaces are not handed out by the yearly round.
    expect(r.capacity).toBe(258);
    // S8: the desk then sets the offer's dates: the round follows.
    const offer = await ok('GET', '/api/offers/yearly-permit-lhq');
    await ok('PUT', '/api/offers/yearly-permit-lhq', { ...offer, calendar: { ...offer.calendar, opensOn: '2026-12-09', closesOn: '2026-12-18', runsOn: '2026-12-21' } });
    r = await full(call, r.id);
    expect([r.opensAt.slice(0, 10), r.closesAt.slice(0, 10), r.runsAt.slice(0, 10)]).toEqual(['2026-12-09', '2026-12-18', '2026-12-21']);
    expect(r.covers.from).toBe('2027-01-01');
    // The desk moves the dates on the round page; an offer saved again without a date change leaves them.
    const moved = await call<Round>('PUT', `/api/rounds/${r.id}/dates`, { opensAt: '2026-12-09T00:00:00+01:00', closesAt: '2026-12-20T23:59:00+01:00', runsAt: '2026-12-22T06:00:00+01:00' });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    await ok('PUT', '/api/offers/yearly-permit-lhq', await ok('GET', '/api/offers/yearly-permit-lhq'));
    expect((await full(call, r.id)).runsAt.slice(0, 10)).toBe('2026-12-22');
    expect((await call('PUT', `/api/rounds/${r.id}/dates`, { opensAt: '2026-12-21T00:00:00+01:00' })).status).toBe(400);
  });

  it('Y13: a published round’s dates do not move; a daily round has none to set', async () => {
    const call = await open();
    const daily = fx.seed.rounds.find((r) => r.kind === 'daily')!;
    expect((await call('PUT', `/api/rounds/${daily.id}/dates`, { runsAt: daily.runsAt })).status).toBe(400);
    const ROUND = 'round-yearly-2027-lhq';
    const sim = (await call<{ simulationId: string }>('POST', `/api/rounds/${ROUND}/simulate`, {})).body;
    expect((await call('POST', `/api/rounds/${ROUND}/publish`, { simulationId: sim.simulationId ?? (await full(call, ROUND)).result?.simulationId, confirmOpenItems: true })).status).toBe(200);
    expect((await call('PUT', `/api/rounds/${ROUND}/dates`, {})).status).toBe(409);
  });
});

describe('B1 requests of a new company (API)', () => {
  const open = real;

  it('Y13: requests reach the round; a round moved later still takes them; requests made before any round join it (S15, S17)', async () => {
    const call = await open();
    const { ok, staff } = await blankCompany(call, { calendar: { opensOn: '2026-12-09', closesOn: '2026-12-18', runsOn: '2026-12-21' } });
    const round = await yearlyRound(call);
    const ask = (who: string) => call<ParkingRequest>('POST', '/api/me/requests', { offerId: 'yearly-permit-lhq', carParkId: CP, declared: { plates: ['VD 1'] }, plate: 'VD 1' }, who);
    const a = await ask(staff[0]!.id);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body).toMatchObject({ roundId: round.id, status: 'submitted' });
    expect(a.body.inbox).not.toContain('manualProcess');
    // The desk moves the period start (a request asked for 1 January still belongs to it).
    const moved = await call<Round>('PUT', `/api/rounds/${round.id}/dates`, { covers: { from: '2027-01-10', to: '2027-12-31' } });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    const b = await call<ParkingRequest>('POST', '/api/me/requests', { offerId: 'yearly-permit-lhq', carParkId: CP, period: { from: '2027-01-01', to: '2027-12-31' }, declared: {}, plate: 'VD 2' }, staff[1]!.id);
    expect(b.body.roundId).toBe(round.id);
    // Dates out of order are refused.
    expect((await call('PUT', `/api/rounds/${round.id}/dates`, { opensAt: '2026-12-20T00:00:00+01:00' })).status).toBe(400);
    // The simulation counts both.
    const sim = await call<{ round: Round }>('POST', `/api/rounds/${round.id}/simulate`, {});
    expect(sim.status).toBe(200);
    const summary = (await call<{ id: string; requests: number }[]>('GET', '/api/rounds')).body.find((x) => x.id === round.id)!;
    expect(summary.requests).toBe(2);
    await ok('GET', '/api/rounds');
  });

  it('Y13: a request made before the site has a round waits for it, then joins it', async () => {
    const call = await open();
    const { ok, staff } = await blankCompany(call, { yearlyPolicy: false });
    expect((await call<Round[]>('GET', '/api/rounds?kind=yearly')).body).toEqual([]);
    const a = await call<ParkingRequest>('POST', '/api/me/requests', { offerId: 'yearly-permit-lhq', carParkId: CP, declared: {}, plate: 'VD 1' }, staff[0]!.id);
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body).toMatchObject({ status: 'submitted', awaitsRound: true });
    expect(a.body.roundId).toBeUndefined();
    expect(a.body.inbox).toEqual([]);
    await ok('PUT', '/api/round-policies/policy-yearly-lhq', fx.company.roundPolicies.find((p) => p.id === 'policy-yearly-lhq'));
    const round = await yearlyRound(call);
    const mine = (await call<MyRequest[]>('GET', '/api/me/requests', undefined, staff[0]!.id)).body.find((x) => x.request.id === a.body.id)!;
    expect(mine.request.roundId).toBe(round.id);
    expect(mine.request.awaitsRound).toBeUndefined();
  });
});

describe('B1 occasional days of a new company (API)', () => {
  it('Y14: first come occasional days are attributed at once; nothing waits for a round (S16)', async () => {
    const call = await real();
    const { staff } = await blankCompany(call, { occasional: 'firstCome' });
    const b = await call<any[]>('POST', '/api/me/bookings', { carParkId: CP, dates: ['2026-12-10', '2026-12-11'], part: 'full' }, staff[0]!.id);
    expect(b.status).toBe(200);
    expect(b.body.map((x) => x.status)).toEqual(['granted', 'granted']);
    expect((await call<any[]>('GET', '/api/rounds?kind=daily')).body).toEqual([]);
    // Today (9 Dec, 10:00) is still bookable first come, and never "round ran".
    const cal = (await call<any>('GET', '/api/me/calendar?month=2026-12', undefined, staff[1]!.id)).body;
    const today = cal.days.find((d: any) => d.date === '2026-12-09');
    expect(today.book.roundRan).toBeUndefined();
  });

  it('Y14: a tier-based occasional offer gets a daily policy and its daily round at once; the dashboard shows it (R6)', async () => {
    const call = await real();
    const { ok } = await blankCompany(call, { occasional: 'firstCome' });
    // The desk switches occasional parking to rounds by tiers, with no policy named: a daily policy is made.
    const occ = (await ok<any>('GET', '/api/offers')).offers.find((o: any) => o.type === 'occasional');
    const { roundPolicyId: _p, ...bare } = occ;
    const saved = await ok<any>('PUT', `/api/offers/${occ.id}`, { ...bare, process: 'tieredRound' });
    expect(saved.roundPolicyId).toMatch(/^policy-daily/);
    const daily = (await call<any[]>('GET', '/api/rounds?kind=daily')).body;
    expect(daily.map((r) => r.covers.from)).toEqual(['2026-12-10']);
    const dash = (await ok<any>('GET', '/api/desk/inbox'));
    expect(dash.stats.nextRound?.roundId).toBe(daily[0].id);
    expect(dash.sites[0].daily?.roundId).toBe(daily[0].id);
    // Pool-vehicle spaces are not in today's occupancy (6 fleet spaces, nobody parked).
    expect(dash.stats.occupancyToday.used).toBe(0);
    expect(dash.stats.occupancyToday.capacity).toBe(258 + 51 + 10);
  });
});

describe('B1 what a pending yearly request says (QW4, API)', () => {
  it('the request and the Today card name the round’s run and results dates; a joiner gets a first-days card', async () => {
    const call = await real();
    const { ok, staff } = await blankCompany(call, { calendar: { opensOn: '2026-12-09', closesOn: '2026-12-18', runsOn: '2026-12-21' } });
    const who = staff[0]!.id;
    const a = await call<ParkingRequest>('POST', '/api/me/requests', { offerId: 'yearly-permit-lhq', carParkId: CP, declared: {}, plate: 'VD 1' }, who);
    expect(a.status).toBe(200);
    const mine = (await call<MyRequest[]>('GET', '/api/me/requests', undefined, who)).body.find((x) => x.request.id === a.body.id)!;
    // sim-world-1: results are promised two working days after the run (the desk checks before it publishes).
    expect(mine.roundDates).toMatchObject({ status: 'open', resultsOn: '2026-12-23' });
    expect(mine.roundDates!.runsAt.slice(0, 10)).toBe('2026-12-21');
    const home = (await call<any>('GET', '/api/me/home', undefined, who)).body;
    expect(home.yearlyAsk).toMatchObject({ requestId: a.body.id, state: 'round' });
    expect(home.firstDays).toBeUndefined();
  });

  it('first-days card: a joiner within two weeks of the first day and without a space (pure)', () => {
    const dayOffer = { id: 'occasional', name: { fr: 'Parking occasionnel', en: 'Occasional parking' }, process: 'firstCome' as const, price: { chf: 12, unit: 'day' as const } };
    expect(firstDaysOf({ employment: { from: '2026-12-14' }, today: '2026-12-09', hasSpace: false, dayOffer, yearlyRequestId: 'R1' })).toEqual({ from: '2026-12-14', dayOffer: { id: 'occasional', name: dayOffer.name, priceChf: 12, firstCome: true }, yearlyRequestId: 'R1' });
    expect(firstDaysOf({ employment: { from: '2026-12-14' }, today: '2026-12-09', hasSpace: true, dayOffer })).toBeUndefined();
    expect(firstDaysOf({ employment: { from: '2026-01-04' }, today: '2026-12-09', hasSpace: false, dayOffer })).toBeUndefined();
    expect(firstDaysOf({ today: '2026-12-09', hasSpace: false, dayOffer })).toBeUndefined();
  });

  it('a tier-based occasional offer with no daily policy gets a starter one (pure)', () => {
    const occ = { ...fx.company.offers.find((o) => o.type === 'occasional')!, roundPolicyId: undefined };
    const d = withDailyPolicy(occ, fx.company.roundPolicies.filter((p) => p.kind !== 'daily'));
    expect(d.offer.roundPolicyId).toBe('policy-daily');
    expect(d.add).toMatchObject({ id: 'policy-daily', kind: 'daily' });
    expect(withDailyPolicy({ ...occ, process: 'firstCome' }, []).add).toBeUndefined();
  });
});
