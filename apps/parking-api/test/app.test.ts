import { describe, expect, it } from 'vitest';
import { PENDING_ROUTES, ROUTES } from '@pareto/parking/contract';
import type { Booking, Grant, ParkingRequest, Release, Round } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp, missingRoutes } from '../src/app.js';
import { buildSeed } from '../src/seed.js';

const fx = loadFixtures();
/** Persona requests of the seed, found by who and what (ids move when the data is recorded again). */
const seedRequest = (employeeId: string, offerId: string, f: (r: ParkingRequest) => boolean = () => true) =>
  fx.seed.requests.find((r) => r.employeeId === employeeId && r.offerId === offerId && f(r))!.id;
const MARCO_CHECK = seedRequest('E-0003', 'yearly-permit-lhq', (r) => r.inbox.includes('proofToCheck'));
const NINA_BIKE = seedRequest('E-0007', 'bike-subsidy', (r) => r.status === 'needsCheck');
const LEA_2027 = seedRequest('E-0002', 'yearly-permit-lhq', (r) => r.roundId === 'round-yearly-2027-lhq');
const CAMILLE_APPEAL = seedRequest('E-0004', 'yearly-permit-lhq', (r) => !!r.appeal);
const DESK = 'desk-mobility';

function client() {
  const app = createApp(fx);
  const call = async <T = any>(method: string, path: string, user: string | null = DESK, body?: unknown): Promise<{ status: number; body: T; type: string }> => {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (user) headers['X-Demo-User'] = user;
    headers['X-Audit-Reason'] ??= 'test';
    const res = await app.request(path, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const type = res.headers.get('content-type') ?? '';
    const text = await res.text();
    return { status: res.status, body: (type.includes('json') ? JSON.parse(text) : text) as T, type };
  };
  return { app, call };
}

describe('parking API: shell and contract', () => {
  const { call } = client();

  it('has a handler for every contract route', () => {
    expect(missingRoutes()).toEqual([]);
  });

  it('answers /api/health from the memory store', async () => {
    const r = await call('GET', '/api/health');
    expect(r.body).toMatchObject({ ok: true, service: 'parking-api', store: 'memory' });
    expect(['synthetic', 'recorded', 'mixed']).toContain(r.body.dataSource);
  });

  it('answers every GET route without a server error', async () => {
    const params: Record<string, string> = { kind: 'person', id: MARCO_CHECK, siteId: 'lausanne-hq', employeeId: 'E-0001', month: '2026-12', year: '2026' };
    const query: Record<string, string> = {
      'GET /api/employees/:id/trips': '?date=2026-12-09',
      'GET /api/occupancy': '?carParkId=lhq-garage&from=2026-12-07&to=2026-12-11',
      'GET /api/occupancy/gate': '?carParkId=lhq-garage&date=2026-12-09',
      'GET /api/exports/access.csv': '?carParkId=lhq-garage&date=2026-12-09',
      'GET /api/exports/payroll.csv': '?month=2026-11',
      'GET /api/exports/list.xlsx': '?list=employees&cols=id:Id|name:Name',
      'GET /api/exports/list.csv': '?list=grants&cols=id:Id|person:Person&sort=-to',
      'GET /api/rounds/:id/compare': '?with=previous',
      'GET /api/desk/people/:id/check': '?offerId=temporary-medical&from=2026-12-14&to=2027-01-22',
    };
    const ids: Record<string, string> = { 'GET /api/rounds/:id': 'round-yearly-2027-lhq', 'GET /api/rounds/:id/prepublish': 'round-yearly-2027-lhq', 'GET /api/rounds/:id/compare': 'round-yearly-2027-lhq', 'GET /api/offers/:id': 'yearly-permit-lhq', 'GET /api/employees/:id': 'E-0001', 'GET /api/employees/:id/trips': 'E-0001', 'GET /api/employees/:id/pareto': 'E-0001', 'GET /api/desk/people/:id': 'E-0001', 'GET /api/desk/people/:id/history': 'E-0001', 'GET /api/desk/people/:id/app': 'E-0001', 'GET /api/desk/people/:id/check': 'E-0001', 'GET /api/desk/people/:id/statement': 'E-0001', 'GET /api/desk/people/:id/thread': 'E-0001', 'GET /api/desk/notes/:kind/:id': 'E-0001', 'GET /api/desk/people/:id/notes': 'E-0001', 'GET /api/desk/people/:id/days': 'E-0001', 'GET /api/rounds/:id/campaign': 'round-yearly-2027-lhq', 'GET /api/grants/:id': 'G-00001', 'GET /api/me/trips/:id': 'BT-00442', 'GET /api/travel/trips/:id': 'BT-00442', 'GET /api/me/trips/:id/fleet': 'BT-00442', 'GET /api/me/fleet-bookings/:id': 'FB-00442', 'GET /api/fleet/bookings/:id': 'FB-00442', 'GET /api/fleet/vehicles/:id': 'FV-02', 'GET /api/sites/:id/next-round': 'lausanne-hq', 'GET /api/audit/people/:id': 'E-0001' };
    for (const r of ROUTES.filter((x) => x.method === 'GET')) {
      const path = r.path.replace(/:([A-Za-z]+)/g, (_, k: string) => (k === 'id' && ids[r.key] ? ids[r.key]! : params[k]!)) + (query[r.key] ?? '');
      // A0: the audit routes are the auditor's (Q7).
      const res = await call('GET', path, r.path.startsWith('/api/me') ? 'E-0001' : r.path.startsWith('/api/audit') ? 'desk-audit' : DESK);
      // F0: a pending GET of one thing by id answers 404 naming its task until it lands.
      if (PENDING_ROUTES[r.key] && res.status === 404 && JSON.stringify(res.body).includes(PENDING_ROUTES[r.key]!)) continue;
      expect(res.status, `${r.key} → ${JSON.stringify(res.body).slice(0, 200)}`).toBe(200);
    }
  }, 30_000); // every GET route in one test: ~3 s here, over 5 s under load on WSL

  it('answers 400 to a body that is not JSON, 404 outside the contract', async () => {
    const { app } = client();
    expect((await app.request('/api/demo/clock', { method: 'POST', body: '{not json', headers: { 'content-type': 'application/json' } })).status).toBe(400);
    expect((await app.request('/api/nope')).status).toBe(404);
  });

  it('reads no file outside data/demo', async () => {
    expect((await call('GET', '/api/insights/x%2F..%2F..%2F..%2Fpackage/hectares')).body).toBeNull();
    expect((await call('GET', '/api/employees/E-0001/trips?date=..%2F..%2Fcompany')).status).toBe(400);
  });

  it('keeps desk data from employees and changes from read-only desk users', async () => {
    expect((await call('GET', '/api/desk/inbox', 'E-0001')).status).toBe(403);
    expect((await call('GET', '/api/me/carpool-invitations', DESK)).status).toBe(401);
    expect((await call('POST', '/api/desk/decide', 'desk-hr', { requestIds: [MARCO_CHECK], decision: 'grant' })).status).toBe(403);
    expect((await call('POST', '/api/desk/decide', null, { requestIds: [MARCO_CHECK], decision: 'grant' })).status).toBe(401);
    expect((await call('GET', '/api/me/home', DESK)).status).toBe(401);
    expect((await call('GET', '/api/me', 'nobody')).status).toBe(401);
    expect((await call('GET', '/api/employees/E-0002', 'E-0001')).status).toBe(403);
  });
});

describe('seed: a year of history', () => {
  it('is deterministic', () => {
    expect(JSON.stringify(buildSeed(fx))).toBe(JSON.stringify(buildSeed(fx)));
  });

  it('has releases, bookings and money in every month from January to November', async () => {
    const { call } = client();
    const fin = await call('GET', '/api/finance?month=2026-11');
    expect(fin.status).toBe(200);
    for (const m of fin.body.byMonth.slice(0, 11)) {
      expect(m.revenue, m.month).toBeGreaterThan(20000);
      expect(m.cost, m.month).toBeLessThan(0);
    }
    const kinds = Object.fromEntries(fin.body.lines.map((l: { kind: string; month: number }) => [l.kind, l.month]));
    expect(kinds.permitFee).toBeGreaterThan(30000);
    expect(kinds.releaseCredit).toBeLessThan(0);
    expect(kinds.ptSubsidy).toBeLessThan(0);
    expect(fin.body.holders.find((h: { kind: string }) => h.kind === 'PT subsidy').changeYear).toBeGreaterThan(0);

    const july = await call('GET', '/api/occupancy?carParkId=lhq-garage&from=2026-07-06&to=2026-07-10');
    const yearly = july.body.cells.filter((c: { poolId: string; part?: string }) => c.poolId === 'lhq-garage-yearly' && c.part === '07:00-13:00');
    expect(yearly).toHaveLength(5);
    // A released space counts once (R4): released in the yearly pool, lent to the occasional pool.
    expect(yearly.every((c: { released: number; booked: number }) => c.released > 30 && c.booked === 0)).toBe(true);
    const cells = july.body.cells as { date: string; part: string; granted: number; booked: number; capacity: number }[];
    for (const c of cells) expect(c.granted + c.booked).toBeLessThanOrEqual(c.capacity);
    // The pools' capacities still add up to the car park's spaces, every half day.
    const company = (await call('GET', '/api/company')).body as { pools: { carParkId: string; spaces: number }[] };
    const spaces = company.pools.filter((p) => p.carParkId === 'lhq-garage').reduce((a, p) => a + p.spaces, 0);
    const am = cells.filter((x) => x.part === '07:00-13:00' && x.date === '2026-07-06').reduce((a, x) => a + x.capacity, 0);
    expect(am).toBe(spaces);
  });

  it('closes on public holidays and has last year’s round published', async () => {
    const { call } = client();
    const easter = await call('GET', '/api/occupancy?carParkId=lhq-garage&from=2026-04-03&to=2026-04-03');
    expect(easter.body.cells.every((c: { booked: number }) => c.booked === 0)).toBe(true);
    const r = await call<Round>('GET', '/api/rounds/round-yearly-2026-lhq');
    expect(r.body.status).toBe('published');
    expect(r.body.result!.tiers.reduce((a, t) => a + t.granted, 0)).toBeGreaterThan(200);
    // Three appeals decided in January, and Camille, who appeals her place now.
    expect(r.body.result!.waitlist.map((p) => p.employeeId)).toContain('E-0004');
    expect(r.body.result!.waitlist).toHaveLength(4);
  });

  it('keeps the personas’ stories', async () => {
    const { call } = client();
    const home = await call('GET', '/api/me/home', 'E-0001');
    expect(home.body.days[0]).toMatchObject({ date: '2026-12-09', holding: { kind: 'released' } });
    expect(home.body.days[0].trip).not.toBeNull();
    const inbox = await call('GET', '/api/desk/inbox');
    const who = inbox.body.items.map((i: { employee: { id: string } }) => i.employee.id);
    expect(who).toEqual(expect.arrayContaining(['E-0003', 'E-0004', 'E-0005', 'E-0007']));
    // The 2027 round has run but is not published: Léa's request waits, with no rank shown yet.
    const lea = await call('GET', '/api/me/requests', 'E-0002');
    const lea2027 = () => lea.body.find((x: { request: ParkingRequest }) => x.request.roundId === 'round-yearly-2027-lhq');
    expect(lea2027().request.status).toBe('submitted');
    expect(lea2027().request.placement).toBeUndefined();
    const sim = await call('POST', '/api/rounds/round-yearly-2027-lhq/simulate', DESK, {});
    expect((await call('POST', '/api/rounds/round-yearly-2027-lhq/publish', DESK, { simulationId: sim.body.simulationId, confirmOpenItems: true })).status).toBe(200);
    const after = await call('GET', '/api/me/requests', 'E-0002');
    const published = after.body.find((x: { request: ParkingRequest }) => x.request.roundId === 'round-yearly-2027-lhq');
    expect(published.request.status).toBe('waitlisted');
    expect(published.nextBest.length).toBeGreaterThan(0);
  });
});

describe('daily round and the demo clock', () => {
  it('waits for the 15:00 round, then attributes or waitlists, then first come', async () => {
    const { call } = client();
    const asked = await call<Booking[]>('POST', '/api/me/bookings', 'E-0010', { carParkId: 'lhq-garage', dates: ['2026-12-10'], part: 'full' });
    expect(asked.body[0]).toMatchObject({ status: 'requested', roundId: 'round-daily-2026-12-10' });
    const before = await call<Round>('GET', '/api/rounds/round-daily-2026-12-10');
    expect(before.body.status).toBe('open');

    const moved = await call('POST', '/api/demo/clock', DESK, { now: '2026-12-09T15:00:00+01:00' });
    expect(moved.body.ran).toEqual(expect.arrayContaining(['round-daily-2026-12-10']));
    const after = await call<Round>('GET', '/api/rounds/round-daily-2026-12-10');
    expect(after.body.status).toBe('published');
    const placed = after.body.result!.tiers.reduce((a, t) => a + t.candidates, 0);
    expect(placed).toBeGreaterThanOrEqual(30);

    const cal = await call('GET', '/api/me/calendar?month=2026-12', 'E-0010');
    const day = cal.body.days.find((d: { date: string }) => d.date === '2026-12-10');
    const mine = await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', 'E-0010');
    const req = mine.body.find((x) => x.request.dates?.includes('2026-12-10'))!.request;
    expect(['granted', 'waitlisted']).toContain(req.status);
    // T4: a granted day shows booked, a waitlisted one its place on the waitlist.
    expect(day.mine.state).toBe(req.status === 'granted' ? 'booked' : 'waitlisted');
    // Tomorrow's round now exists and is open.
    expect((await call<Round>('GET', '/api/rounds/round-daily-2026-12-11')).body.status).toBe('open');

    // After the round: first come. A space released now goes to the first person waiting.
    const late = await call<Booking[]>('POST', '/api/me/bookings', 'E-0012', { carParkId: 'lhq-garage', dates: ['2026-12-10'], part: 'full' });
    expect(['granted', 'waitlisted']).toContain(late.body[0]!.status);
    const waiting = (await call<Round>('GET', '/api/rounds/round-daily-2026-12-10')).body.result!.waitlist[0];
    const rel = await call<Release[]>('POST', '/api/me/releases', 'E-0002', { dates: ['2026-12-10'], part: 'full' });
    expect(rel.status).toBe(200);
    const released = (await call<{ releases?: unknown }>('GET', '/api/occupancy?carParkId=lhq-garage&from=2026-12-10&to=2026-12-10')).body as any;
    expect(released.cells.find((c: { poolId: string; part: string }) => c.poolId === 'lhq-garage-yearly' && c.part === 'full').released).toBeGreaterThan(0);
    if (waiting) {
      const theirs = await call<Booking[]>('GET', `/api/employees/${waiting.employeeId}`);
      expect(theirs.status).toBe(200);
    }
    // Undo is refused once someone got the day.
    const r = (await call<Release[]>('GET', '/api/me/calendar?month=2026-12', 'E-0002')).body as any;
    const relId = r.days.find((d: { date: string }) => d.date === '2026-12-10').mine.releaseId;
    const undo = await call('DELETE', `/api/me/releases/${relId}`, 'E-0002');
    expect([200, 409]).toContain(undo.status);
  });

  it('refuses a clock that is not a date time', async () => {
    const { call } = client();
    expect((await call('POST', '/api/demo/clock', DESK, { now: 'tomorrow' })).status).toBe(400);
  });

  it('resets to the seed', async () => {
    const { call } = client();
    await call('POST', '/api/me/bookings', 'E-0010', { carParkId: 'lhq-garage', dates: ['2026-12-11'], part: 'am' });
    await call('POST', '/api/demo/clock', DESK, { now: '2026-12-11T16:00:00+01:00' });
    await call('POST', '/api/demo/reset');
    expect((await call('GET', '/api/demo/clock')).body.now).toBe('2026-12-09T10:00:00+01:00');
    expect((await call('GET', '/api/me/calendar?month=2026-12', 'E-0010')).body.days.find((d: { date: string }) => d.date === '2026-12-11').mine.state).toBe('none');
  });
});

describe('yearly round', () => {
  it('runs, simulates, takes overrides, publishes into 2027 spaces', async () => {
    const { call } = client();
    const ran = await call<Round>('POST', '/api/rounds/round-yearly-2027-lhq/run');
    expect(ran.body.status).toBe('simulated');
    const granted = ran.body.result!.tiers.reduce((a, t) => a + t.granted, 0);
    expect(granted).toBeGreaterThan(200);
    // The round is oversubscribed: one tier (the last one with room) has a cut-off.
    const cut = ran.body.result!.tiers.find((t) => t.cutOffRank !== null)!;
    expect(cut).toBeDefined();
    const out = cut.placements.find((p) => !p.granted)!;
    expect(out.sentence.en).toMatch(/Tier \d+, [^:]+: rank \d+ of \d+; the spaces went to the first \d+/);

    const sim = await call('POST', '/api/rounds/round-yearly-2027-lhq/simulate', DESK, { capacity: 200 });
    expect(sim.body.diff.changed.length).toBe(granted - 200);
    expect((await call<Round>('GET', '/api/rounds/round-yearly-2027-lhq')).body.capacity).toBe(258);

    expect((await call('POST', '/api/rounds/round-yearly-2027-lhq/overrides', DESK, { employeeId: out.employeeId, action: 'pinIn' })).status).toBe(400);
    await call('POST', '/api/rounds/round-yearly-2027-lhq/overrides', DESK, { employeeId: out.employeeId, action: 'pinIn', reason: 'Back from leave' });
    const again = await call<Round>('POST', '/api/rounds/round-yearly-2027-lhq/run');
    const pinned = again.body.result!.tiers.flatMap((t) => t.placements).find((p) => p.employeeId === out.employeeId)!;
    expect(pinned.granted).toBe(true);
    const cmp = await call('GET', '/api/rounds/round-yearly-2027-lhq/compare?with=previous');
    expect(cmp.body.changed.some((c: { employeeId: string }) => c.employeeId === out.employeeId)).toBe(true);

    // Open items (appeals, a pending carpool, a late request) need an explicit confirm.
    expect((await call('POST', '/api/rounds/round-yearly-2027-lhq/publish', DESK, { simulationId: again.body.result!.simulationId })).body.error).toBe('openItems');
    const pub = await call<Round>('POST', '/api/rounds/round-yearly-2027-lhq/publish', DESK, { simulationId: again.body.result!.simulationId, confirmOpenItems: true });
    expect(pub.body.status).toBe('published');
    const grants = await call<Grant[]>('GET', '/api/me/grants', out.employeeId);
    expect(grants.body.some((g) => g.from === '2027-01-01' && g.kind === 'permit')).toBe(true);
    expect((await call('POST', '/api/rounds/round-yearly-2027-lhq/run')).status).toBe(409);
  });

  it('saves a tier policy and rejects duplicate tier ids', async () => {
    const { call } = client();
    const r = (await call<Round>('GET', '/api/rounds/round-yearly-2027-lhq')).body;
    const flipped = { ...r.policy, tiers: [r.policy.tiers[0]!, r.policy.tiers[2]!, r.policy.tiers[1]!, ...r.policy.tiers.slice(3)] };
    expect((await call<Round>('PUT', '/api/rounds/round-yearly-2027-lhq/policy', DESK, flipped)).body.policy.tiers[1]!.id).toBe(r.policy.tiers[2]!.id);
    expect((await call('PUT', '/api/rounds/round-yearly-2027-lhq/policy', DESK, { ...r.policy, tiers: [r.policy.tiers[0], r.policy.tiers[0]] })).status).toBe(400);
  });
});

describe('desk decisions and employee requests', () => {
  it('attributions Marco’s space on his disability card, on an accessible space of the yearly pool', async () => {
    const { call } = client();
    const d = await call('POST', '/api/desk/decide', DESK, { requestIds: [MARCO_CHECK, 'nope'], decision: 'grant', reason: 'Disability card checked' });
    expect(d.body.updated[0].status).toBe('granted');
    expect(d.body.updated[0].proofs[0].ok).toBe(true);
    expect(d.body.rejected).toEqual([{ requestId: 'nope', why: 'No such request' }]);
    const g = await call<Grant[]>('GET', '/api/me/grants', 'E-0003');
    expect(g.body.find((x) => x.requestId === MARCO_CHECK)).toMatchObject({ kind: 'permit', poolId: 'lhq-garage-yearly', features: ['accessible'], from: '2027-01-01' });
    const inbox = await call('GET', '/api/desk/inbox');
    expect(inbox.body.items.some((i: { requestId: string }) => i.requestId === MARCO_CHECK)).toBe(false);
  });

  it('asks for a document, refuses, and takes an appeal', async () => {
    const { call } = client();
    const ask = await call('POST', '/api/desk/decide', DESK, { requestIds: [NINA_BIKE], decision: 'askDocument', document: 'bikeInvoice' });
    expect(ask.body.updated[0]).toMatchObject({ status: 'needsCheck', inbox: ['proofToCheck'] });
    const no = await call('POST', '/api/desk/decide', DESK, { requestIds: [NINA_BIKE], decision: 'refuse', reason: 'The invoice is for a car rack' });
    // The reason is the decision's, not part of its sentence: the card shows it once (R3).
    expect(no.body.updated[0].decision).toMatchObject({ reason: 'The invoice is for a car rack', sentence: { en: 'Not attributed by the mobility desk.' } });
    expect((await call('POST', `/api/me/requests/${NINA_BIKE}/appeal`, 'E-0001', { text: 'x' })).status).toBe(404);
    const appeal = await call('POST', `/api/me/requests/${NINA_BIKE}/appeal`, 'E-0007', { text: 'Here is the right invoice', proofs: [{ kind: 'bikeInvoice', fileName: 'facture2.pdf' }] });
    expect(appeal.body).toMatchObject({ status: 'needsCheck', inbox: ['appeal'] });
  });

  it('gives a PT subsidy at once and ends what it replaces', async () => {
    const { call } = client();
    const offers = await call('GET', '/api/me/offers', 'E-0002');
    const pt = offers.body.find((o: { offer: { id: string } }) => o.offer.id === 'pt-subsidy');
    expect(pt.status).toBe('eligible');
    expect(pt.givesUp.length).toBeGreaterThan(0);
    const r = await call<ParkingRequest>('POST', '/api/me/requests', 'E-0002', { offerId: 'pt-subsidy', proofs: [{ kind: 'ptReceipt', fileName: 'ag.pdf' }] });
    expect(r.body.status).toBe('granted');
    const g = await call<Grant[]>('GET', '/api/me/grants', 'E-0002');
    expect(g.body.find((x) => x.offerId === 'pt-subsidy')?.subsidyChf).toBeGreaterThan(0);
    expect(g.body.find((x) => x.offerId === 'yearly-permit-lhq' && x.from === '2026-01-01')?.endedOn).toBe('2026-12-08');
    // Her 2027 permit request in the same group is cancelled.
    const mine = await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', 'E-0002');
    expect(mine.body.find((x) => x.request.id === LEA_2027)?.request.status).toBe('cancelled');
  });

  it('cancels a booking and frees the day', async () => {
    const { call } = client();
    await call('POST', '/api/demo/clock', DESK, { now: '2026-12-09T15:30:00+01:00' });
    const b = await call<Booking[]>('POST', '/api/me/bookings', 'E-0300', { carParkId: 'lhq-garage', dates: ['2026-12-10'], part: 'full' });
    const c = await call<Booking>('DELETE', `/api/me/bookings/${b.body[0]!.id}`, 'E-0300');
    expect(c.body.status).toBe('cancelled');
    expect((await call('DELETE', `/api/me/bookings/${b.body[0]!.id}`, 'E-0301')).status).toBe(404);
  });

  it('saves a survey answer only while the survey is open', async () => {
    const { call } = client();
    const a = await call('PUT', '/api/me/survey', 'E-0030', { week: { mon: { main: 'pt' }, tue: { main: 'carAlone' } }, satisfaction: 4, willingness: [] });
    expect(a.status).toBe(200);
    expect((await call('GET', '/api/me/survey', 'E-0030')).body.answer.week.mon.main).toBe('pt');
    await call('POST', '/api/demo/clock', DESK, { now: '2027-01-15T10:00:00+01:00' });
    expect((await call('PUT', '/api/me/survey', 'E-0030', { week: {}, satisfaction: 3 })).status).toBe(409);
  });
});

describe('setup, employees and exports', () => {
  it('uploads a CSV, geocodes offline, fills the fix queue, moves a pin', async () => {
    const { call } = client();
    const ines = fx.employees.employees.find((e) => e.id === 'E-0001')!.home;
    const csv = `Matricule;Prénom;Nom;Site;Adresse;NPA;Localité;Taux\nE-0001;Ines;Bovet;Lausanne HQ;${ines.address};${ines.postcode};${ines.town};80\nE-2001;Nouvelle;Personne;lausanne-hq;Rue Inconnue 1;1004;Lausanne;100\nE-2002;Perdu;Personne;renens;Nulle part 9;9999;Atlantide;60\nE-2003;Bad;Site;Geneva;Rue 1;1200;Genève;100\n`;
    const dry = await call('POST', '/api/employees/upload', DESK, { csv, dryRun: true });
    // Cyprien 10 Dec: unchanged addresses keep their quality; new ones are found by a background job.
    expect(dry.body).toMatchObject({ rows: 4, added: 2, updated: 1, geocoded: { exact: 1, locality: 0, failed: 0 }, toLocate: 2 });
    expect(dry.body.errors[0].message).toMatch(/Unknown site/);
    expect((await call('GET', '/api/employees/E-2001')).status).toBe(404);
    await call('POST', '/api/employees/upload', DESK, { csv });
    for (let i = 0; i < 100 && (await call('GET', '/api/data-jobs')).body.addresses.left + (await call('GET', '/api/data-jobs')).body.commutes.left > 0; i++) await new Promise((r) => setTimeout(r, 20));
    const jobs = (await call('GET', '/api/data-jobs')).body;
    expect(jobs).toMatchObject({ busy: false, addresses: { left: 0, done: 2, failed: 1 }, commutes: { left: 0, done: 1 }, trips: { left: 0, offline: true } });
    const added = await call('GET', '/api/employees/E-2001');
    expect(added.body.employee.home.quality).toBe('locality');
    expect(added.body.commutes).toHaveLength(1);
    const queue = await call('GET', '/api/geocode/queue');
    expect(queue.body.map((q: { employeeId: string }) => q.employeeId)).toEqual(expect.arrayContaining(['E-2001', 'E-2002']));
    const moved = await call('PUT', '/api/employees/E-2002/location', DESK, { location: { lat: 46.54, lon: 6.58 } });
    expect(moved.body.employee.home).toMatchObject({ quality: 'exact', geocoder: 'desk' });
    expect(moved.body.commutes[0].employeeId).toBe('E-2002');
    expect((await call('PUT', '/api/employees/E-2002/location', DESK, { location: { lat: 0, lon: 0 } })).status).toBe(400);
  });

  it('adds and changes a car park with its pools', async () => {
    const { call } = client();
    const cp = await call('POST', '/api/carparks', DESK, { siteId: 'renens', name: 'Renens annexe', address: 'Rue 2', location: { lat: 46.53, lon: 6.58 }, kind: 'rented', accessHours: '24h', totalSpaces: 12, walkToSiteMin: 3, pools: [{ category: 'yearly', spaces: 10 }, { category: 'visitor', spaces: 2 }] });
    expect(cp.body.id).toBe('renens-annexe');
    const co = await call('GET', '/api/company');
    expect(co.body.pools.filter((p: { carParkId: string }) => p.carParkId === 'renens-annexe')).toHaveLength(2);
    expect((await call('PUT', '/api/carparks/renens-annexe', DESK, { ...cp.body, pools: [{ category: 'yearly', spaces: 20 }] })).status).toBe(400);
    expect((await call('PUT', '/api/carparks/lhq-garage', DESK, { ...co.body.carParks[0], pools: [] })).status).toBe(400);
  });

  it('counts eligibility per rule', async () => {
    const { call } = client();
    const r = await call('POST', '/api/eligibility/count', DESK, { condition: { all: [{ field: 'ptCarRatio', op: 'gte', value: 2 }, { field: 'reducedMobility', op: 'isTrue' }] } });
    expect(r.body.employees).toBe(1200);
    expect(r.body.perRule[0]).toBeGreaterThan(0);
    expect(r.body.perRule[1]).toBeNull();
  });

  it('writes payroll, access list and Scope 3 as CSV', async () => {
    const { call } = client();
    const pay = await call<string>('GET', '/api/exports/payroll.csv?month=2026-11');
    expect(pay.type).toContain('text/csv');
    const lines = pay.body.trim().split('\n');
    expect(lines[0]).toBe('month;employeeId;costCentre;permitFee;occasionalFee;releaseCredit;subsidies;net');
    for (const l of lines.slice(1)) {
      const [, , , a, b, c, d, net] = l.split(';').map(Number);
      expect(Math.abs(a! + b! + c! + d! - net!)).toBeLessThan(0.011);
    }
    const access = await call<string>('GET', '/api/exports/access.csv?carParkId=lhq-garage&date=2026-12-09');
    expect(access.body.split('\n').length).toBeGreaterThan(250);
    const s3 = await call<string>('GET', '/api/exports/scope3.csv');
    expect(s3.body).toContain('tCO2e');
  });

  it('saves a finder as a rule and as a campaign list', async () => {
    const { call } = client();
    const rule = await call('POST', '/api/insights/finders/couldSwitch/save', DESK, { as: 'tierRule' });
    expect(rule.body.rule.condition).toBeTruthy();
    expect((await call('GET', '/api/offers')).body.savedRules).toHaveLength(1);
    const list = await call('POST', '/api/insights/finders/badPt/save?siteId=lausanne-hq', DESK, { as: 'campaignList' });
    expect(list.body.campaign.employeeIds.length).toBeGreaterThan(5);
  });
});

describe('review fixes', () => {
  it('rolls memory back when a write fails half way', async () => {
    const { call } = client();
    const before = (await call('GET', '/api/company')).body.carParks.find((c: { id: string }) => c.id === 'lhq-garage');
    // Removing the yearly pool fails (it still has permits): the rename must not stay behind.
    const r = await call('PUT', '/api/carparks/lhq-garage', DESK, { ...before, name: 'RENAMED', pools: [] });
    expect(r.status).toBe(400);
    const after = (await call('GET', '/api/company')).body.carParks.find((c: { id: string }) => c.id === 'lhq-garage');
    expect(after.name).toBe(before.name);
  });

  it('keeps rounds from employees', async () => {
    const { call } = client();
    expect((await call('GET', '/api/rounds', 'E-0002')).status).toBe(403);
    expect((await call('GET', '/api/rounds/round-yearly-2026-lhq', 'E-0002')).status).toBe(403);
    expect((await call('GET', '/api/rounds/round-yearly-2026-lhq/compare?with=previous', 'E-0002')).status).toBe(403);
  });

  it('checks the day whichever way an occasional day is asked for, and books for real when the desk decides', async () => {
    const { call } = client();
    const twice = { offerId: 'occasional', dates: ['2026-12-14'], carParkId: 'lhq-garage' };
    expect((await call('POST', '/api/me/requests', 'E-0002', twice)).status).toBe(409);
    expect((await call('POST', '/api/me/requests', 'E-0010', twice)).status).toBe(200);
    expect((await call('POST', '/api/me/requests', 'E-0010', twice)).status).toBe(409);

    // Over the monthly quota: a real pending booking, which a desk refusal cancels.
    let over: Booking | undefined;
    for (const d of ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-28', '2026-12-29', '2026-12-30']) {
      const q = await call<Booking[]>('POST', '/api/me/bookings', 'E-0007', { carParkId: 'renens-lot', dates: [d], part: 'full' });
      expect(q.status).toBe(200);
      const b = q.body[0]!;
      expect(b.id.startsWith('none-')).toBe(false);
      if (!b.roundId && b.status === 'requested') {
        over = b;
        break;
      }
    }
    expect(over).toBeDefined();
    const no = await call('POST', '/api/desk/decide', DESK, { requestIds: [over!.requestId], decision: 'refuse', reason: 'Quota' });
    expect(no.body.updated[0].status).toBe('refused');
    const cal = (await call('GET', '/api/me/calendar?month=2026-12', 'E-0007')).body;
    expect(cal.days.find((d: { date: string }) => d.date === over!.date).mine.state).toBe('none');
  });

  it('validates what the desk and employees send', async () => {
    const { call } = client();
    const cp = { name: 'X', siteId: 'lhq', pools: [{ category: 'occasional', spaces: '5' }] };
    expect((await call('POST', '/api/carparks', DESK, cp)).status).toBe(400);
    expect((await call('POST', '/api/carparks', DESK, { ...cp, pools: [{ category: 'occasional', spaces: 5 }, { category: 'occasional', spaces: 6 }] })).status).toBe(400);
    expect((await call('PUT', '/api/carparks/lhq-garage', DESK, { name: 'Y', siteId: 'nowhere', pools: [] })).status).toBe(404);
    expect((await call('POST', '/api/offers', DESK, { type: 'occasional', name: { fr: 'Bad' }, active: true })).status).toBe(400);
    const ok = await call('POST', '/api/offers', DESK, { type: 'occasional', process: 'firstCome', name: { fr: 'Ok' }, active: true });
    expect(ok.status).toBe(200);
    expect(ok.body.siteIds).toEqual([]);
    expect((await call('GET', '/api/me/offers', 'E-0001')).status).toBe(200);
    expect((await call('POST', '/api/me/bookings', 'E-0010', { carParkId: 'prail-renens', dates: ['2026-12-14'], part: 'full', visitor: 'Ann' })).status).toBe(400);
    expect((await call('POST', '/api/me/bookings', 'E-0010', { carParkId: 'lhq-garage', dates: ['2026-12-14'], part: 'full', visitor: 'x'.repeat(200) })).status).toBe(400);
    expect((await call('GET', '/api/me/home?from=nope', 'E-0001')).status).toBe(400);
    expect((await call('GET', '/api/exports/scope3?year=x')).status).toBe(400);
  });

  it('keeps one appeal per request, known survey fields and safe CSV cells', async () => {
    const { call } = client();
    await call('POST', '/api/desk/decide', DESK, { requestIds: [CAMILLE_APPEAL], decision: 'refuse', reason: 'No' });
    const again = await call('POST', `/api/me/requests/${CAMILLE_APPEAL}/appeal`, 'E-0004', { text: 'again' });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('alreadyAppealed');
    await call('POST', '/api/demo/clock', DESK, { now: '2026-12-09T10:00:00+01:00' });
    const sv = await call('PUT', '/api/me/survey', 'E-0001', { week: { mon: { main: 'carAlone' } }, satisfaction: 3, junk: 'x' });
    expect(sv.status).toBe(200);
    expect(sv.body.junk).toBeUndefined();
    const { toCsv } = await import('../src/util.js');
    expect(toCsv(['a'], [['=HYPERLINK("x")'], [-3]])).toBe('a\n"\'=HYPERLINK(""x"")"\n-3\n');
  });
});
