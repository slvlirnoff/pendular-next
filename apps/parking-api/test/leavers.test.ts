/**
 * T13 (fix plan 2): leavers and mid-year joiners. The seed's three leavers and three joiners
 * (data/demo/employment.json), a last day set by the desk after a publish (the space goes down
 * the new waitlist from the day after), the payroll proration, joiners asking before their first
 * day, and an upload that shows who joins and who leaves.
 */
import { describe, expect, it } from 'vitest';
import type { LeaveResult, PrepublishCheck, SurveyView, UploadResult, WeekCheckView } from '@pareto/parking/contract';
import type { Grant, ParkingRequest, Round } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const ROUND = 'round-yearly-2027-lhq';
const story = (s: string) => fx.employees.employees.find((e) => e.employment && JSON.stringify(e.employment).includes(s))!;
const PERMIT_LEAVER = story('2026-12-18'); // L1: 2026 permit, asked for 2027
const WAITLIST_LEAVER = story('2027-01-29'); // L2: on the 2027 waitlist
const PT_LEAVER = story('2026-12-17'); // L3: 2026 PT subsidy
const JOINERS = fx.employees.employees.filter((e) => e.employment?.from).sort((a, b) => a.employment!.from!.localeCompare(b.employment!.from!));

function client() {
  const app = createApp(fx);
  return async <T = any>(method: string, path: string, user: string = DESK, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Audit-Reason': 'test', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: ((res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text) as T };
  };
}

describe('T13 seed: three leavers, three joiners', () => {
  it('has them, none of them a story person', () => {
    expect([PERMIT_LEAVER, WAITLIST_LEAVER, PT_LEAVER].every(Boolean)).toBe(true);
    expect(JOINERS.map((e) => e.employment!.from)).toEqual(['2027-01-04', '2027-01-11', '2027-01-18']);
    for (const e of [PERMIT_LEAVER, WAITLIST_LEAVER, PT_LEAVER, ...JOINERS]) expect(Number(e.id.slice(2))).toBeGreaterThan(20);
  });

  it('the space holder: space ends on the last day, the 2027 request is closed with the reason', async () => {
    const call = client();
    const d = (await call('GET', `/api/employees/${PERMIT_LEAVER.id}`)).body;
    const permit = d.grants.find((g: Grant) => g.offerId === 'yearly-permit-lhq' && g.employeeId === PERMIT_LEAVER.id);
    expect(permit.endedOn).toBe('2026-12-18');
    const r2027 = d.requests.find((r: ParkingRequest) => r.roundId === ROUND);
    expect(r2027.status).toBe('cancelled');
    expect(r2027.decision.sentence.en).toContain('last working day');
    // Nothing of it held after the last day: the employee side says so.
    const home = (await call('GET', '/api/me/home', PERMIT_LEAVER.id)).body;
    expect(home.employee.employment.to).toBe('2026-12-18');
  });

  it('the waitlisted one: the 2027 request is cut to the last day, and the pre-publish check lists it', async () => {
    const call = client();
    const d = (await call('GET', `/api/employees/${WAITLIST_LEAVER.id}`)).body;
    const r = d.requests.find((x: ParkingRequest) => x.roundId === ROUND);
    expect(r.period).toEqual({ from: '2027-01-01', to: '2027-01-29' });
    const check = (await call<PrepublishCheck>('GET', `/api/rounds/${ROUND}/prepublish`)).body;
    expect(check.leavers?.map((x) => [x.employee.id, x.lastDay])).toEqual([[WAITLIST_LEAVER.id, '2027-01-29']]);
  });

  it('the PT subsidy: December is paid for 17 of 31 days', async () => {
    const call = client();
    const g = (await call('GET', `/api/employees/${PT_LEAVER.id}`)).body.grants.find((x: Grant) => x.kind === 'subsidy') as Grant;
    expect(g.endedOn).toBe('2026-12-17');
    const dec = await call<string>('GET', '/api/exports/payroll.csv?month=2026-12');
    const row = dec.body.split('\n').find((l) => l.includes(PT_LEAVER.id))!.split(';');
    const nov = (await call<string>('GET', '/api/exports/payroll.csv?month=2026-11')).body.split('\n').find((l) => l.includes(PT_LEAVER.id))!.split(';');
    // subsidies_chf: a full month in November, 17/31 of it in December.
    expect(Number(row[6])).toBeCloseTo((Number(nov[6]) * 17) / 31, 1);
  });
});

describe('T13: the desk sets a last day', () => {
  it('a dry run changes nothing; the real one ends attributions and hands the space on from the day after', async () => {
    const call = client();
    // Publish the 2027 round first: there is a waitlist to promote from.
    const sim = await call<Round>('POST', `/api/rounds/${ROUND}/simulate`, DESK, {});
    expect((await call('POST', `/api/rounds/${ROUND}/publish`, DESK, { simulationId: (sim.body as unknown as { simulationId: string }).simulationId, confirmOpenItems: true })).status).toBe(200);
    const all = (await call<{ rows: { id: string; holds: string[] }[] }>('GET', '/api/employees?pageSize=500&siteId=lausanne-hq')).body.rows;
    // Someone granted a 2027 permit at the HQ garage (not a story person).
    let holder: { id: string; grant: Grant } | null = null;
    for (const r of all.filter((x) => Number(x.id.slice(2)) > 20 && x.holds.includes('permit'))) {
      const g = (await call('GET', `/api/employees/${r.id}`)).body.grants.find((x: Grant) => x.from === '2027-01-01' && x.kind === 'permit' && x.carParkId === 'lhq-garage');
      if (g) {
        holder = { id: r.id, grant: g };
        break;
      }
    }
    expect(holder).not.toBeNull();
    const first = (await call<{ requests: ParkingRequest[] }>('GET', `/api/employees/${holder!.id}`)).body;

    const dry = await call<LeaveResult>('POST', `/api/employees/${holder!.id}/leave`, DESK, { lastDay: '2027-02-26', dryRun: true });
    expect(dry.status).toBe(200);
    expect(dry.body.grantsEnded.map((g) => [g.grantId, g.endedOn])).toContainEqual([holder!.grant.id, '2027-02-26']);
    expect(dry.body.freed).toContainEqual({ carParkId: 'lhq-garage', from: '2027-02-27' });
    expect((await call('GET', `/api/employees/${holder!.id}`)).body.grants.find((g: Grant) => g.id === holder!.grant.id).endedOn).toBeUndefined();

    // Finance reads only (B5, Q2: HR sets last days, tested in reception-b5).
    expect((await call('POST', `/api/employees/${holder!.id}/leave`, 'desk-finance', { lastDay: '2027-02-26' })).status).toBe(403);

    const real = await call<LeaveResult>('POST', `/api/employees/${holder!.id}/leave`, DESK, { lastDay: '2027-02-26' });
    expect(real.status).toBe(200);
    expect(real.body.promoted).toHaveLength(1);
    const p = real.body.promoted[0]!;
    expect(p.from).toBe('2027-02-27');
    // The first on the published waitlist, with a sentence that names the date, not the leaver.
    const req = (await call<ParkingRequest>('GET', `/api/requests/${p.requestId}`)).body as unknown as { request?: ParkingRequest } & ParkingRequest;
    const promoted = req.request ?? req;
    expect(promoted.status).toBe('granted');
    expect(promoted.decision!.sentence.en).toContain('27 Feb 2027');
    expect(JSON.stringify(promoted.decision!.sentence)).not.toContain(fx.employees.employees.find((e) => e.id === holder!.id)!.lastName);
    const mine = (await call<ParkingRequest[]>('GET', '/api/me/grants', p.employeeId)).body as unknown as Grant[];
    expect(mine.find((g) => g.requestId === p.requestId)).toMatchObject({ from: '2027-02-27', to: '2027-12-31', carParkId: 'lhq-garage' });
    // Settled: a second run changes nothing (no second promotion).
    const again = await call<LeaveResult>('POST', `/api/employees/${holder!.id}/leave`, DESK, { lastDay: '2027-02-26' });
    expect(again.body.grantsEnded).toEqual([]);
    expect(again.body.promoted).toEqual([]);
    expect(first.requests.length).toBeGreaterThan(0);
  });

  it('refuses a last day before the first day', async () => {
    const call = client();
    expect((await call('POST', `/api/employees/${JOINERS[0]!.id}/leave`, DESK, { lastDay: '2026-12-31' })).status).toBe(400);
  });
});

describe('T13: joiners ask before their first day', () => {
  it('a late space request starts on the first day and waits for the round, unranked', async () => {
    const call = client();
    const j = JOINERS[0]!;
    const r = await call<ParkingRequest>('POST', '/api/me/requests', j.id, { offerId: 'yearly-permit-lhq', carParkId: 'lhq-garage', plate: 'VD 300 300', declared: {} });
    expect(r.status).toBe(200);
    expect(r.body.period).toEqual({ from: j.employment!.from, to: '2027-12-31' });
    // The 2027 round is not published: no waitlist place yet (it ends the waitlist at publish).
    expect(r.body.status).toBe('submitted');
    expect(r.body.late).toBe(true);
    expect(r.body.placement).toBeUndefined();
  });

  it('a PT subsidy runs from the first day; a day before it cannot be booked', async () => {
    const call = client();
    const j = JOINERS[1]!;
    const pt = await call<ParkingRequest>('POST', '/api/me/requests', j.id, { offerId: 'pt-subsidy', declared: {} });
    expect(pt.status).toBe(200);
    expect(pt.body.period?.from).toBe(j.employment!.from);
    const day = await call('POST', '/api/me/requests', j.id, { offerId: 'occasional', dates: ['2026-12-10'], declared: {} });
    expect(day.status).toBe(409);
    expect(day.body.error).toBe('notEmployed');
  });

  it('a joiner after the survey closes is not in it; the week check asks them 4 weeks in (SV3)', async () => {
    const call = client();
    const j = JOINERS[2]!;
    const s = (await call<SurveyView>('GET', '/api/me/survey', j.id)).body;
    expect(s.state).toBe('none');
    expect(s.invitation).toBeUndefined();
    const wc = (await call<WeekCheckView>('GET', '/api/me/week-check', j.id)).body;
    expect(wc.due).toBeNull();
    expect((await call<SurveyView>('GET', '/api/me/survey', 'E-0001')).body.state).toBe('open');
  });

  it('the staff list filters joiners and leavers', async () => {
    const call = client();
    const joining = (await call<{ rows: { id: string; employment?: { from?: string } }[] }>('GET', '/api/employees?employment=joining&pageSize=50')).body.rows;
    expect(joining.map((r) => r.id).sort()).toEqual(JOINERS.map((e) => e.id).sort());
    const leaving = (await call<{ rows: { id: string }[] }>('GET', '/api/employees?employment=leaving&pageSize=50')).body.rows;
    expect(leaving.map((r) => r.id).sort()).toEqual([PERMIT_LEAVER.id, WAITLIST_LEAVER.id, PT_LEAVER.id].sort());
  });
});

describe('T13: an upload shows who joins and who leaves', () => {
  const base = (id: string) => {
    const e = fx.employees.employees.find((x) => x.id === id)!;
    return [e.id, e.firstName, e.lastName, e.siteId, e.home.address, e.home.postcode, e.home.town, '', ''];
  };
  const csv = (rows: string[][]) => ['id;prenom;nom;site;adresse;npa;localite;date_entree;date_sortie', ...rows.map((r) => r.join(';'))].join('\n');
  const rows = () => [
    base('E-0021'),
    [...base('E-0022').slice(0, 8), '2027-02-26'],
    ['E-9001', 'Zoé', 'Nouvelle', 'lausanne-hq', 'Avenue de la Gare 1', '1003', 'Lausanne', '2027-02-01', ''],
  ];

  it('a partial file: 1 joins, 1 leaves, the rest stay (counted as not in the file)', async () => {
    const call = client();
    const r = await call<UploadResult>('POST', '/api/employees/upload', DESK, { csv: csv(rows()), dryRun: true });
    expect(r.status).toBe(200);
    expect(r.body.mapping).toMatchObject({ date_entree: 'hiredOn', date_sortie: 'leavesOn' });
    expect(r.body.diff!.joining).toEqual([{ employeeId: 'E-9001', name: 'Zoé Nouvelle', on: '2027-02-01' }]);
    expect(r.body.diff!.leaving.map((x) => [x.employeeId, x.on])).toEqual([['E-0022', '2027-02-26']]);
    // Everyone else on the list today (the seed's leavers still work here, so they count too).
    expect(r.body.diff!.notInList).toBe(fx.employees.employees.length - 2);
  });

  it('a whole staff list: the people missing leave on the day given, after the desk confirms', async () => {
    const call = client();
    const all = fx.employees.employees.filter((e) => e.id !== 'E-0023').map((e) => base(e.id));
    const dry = await call<UploadResult>('POST', '/api/employees/upload', DESK, { csv: csv(all), dryRun: true, fullList: true, missingLeaveOn: '2027-01-15' });
    expect(dry.body.diff!.leaving.filter((x) => x.missing).map((x) => [x.employeeId, x.on])).toEqual([['E-0023', '2027-01-15']]);
    // The dry run stores nothing.
    expect((await call('GET', '/api/employees/E-0023')).body.employee.employment).toBeUndefined();
    const sent = await call<UploadResult>('POST', '/api/employees/upload', DESK, { csv: csv(all), fullList: true, missingLeaveOn: '2027-01-15' });
    expect(sent.status).toBe(200);
    expect((await call('GET', '/api/employees/E-0023')).body.employee.employment).toEqual({ to: '2027-01-15' });
  });
});
