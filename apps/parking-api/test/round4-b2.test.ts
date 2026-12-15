/**
 * Fix round 4, B2 (engine and data): U1, U2, U5, U6, U8, U10, Q3, Q4 from usability run 3.
 */
import { describe, expect, it } from 'vitest';
import type { UploadResult } from '@pareto/parking/contract';
import type { Contact, ParkingRequest } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { readXlsx, values } from '../../../packages/parking/test/report/readXlsx.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';

function client() {
  const app = createApp(fx);
  return async <T = any>(method: string, path: string, user: string = DESK, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Audit-Reason': 'test', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: ((res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text) as T };
  };
}

const PAUL_CSV = 'id;first_name;last_name;site;department;address;postcode;town;contract_pct;hired_on;reduced_mobility\nE-9101;Paul;Test;lausanne-hq;R&D;Avenue de Cour 30;1007;Lausanne;100;2027-01-04;yes';
const PAUL_MAP = { id: 'id', first_name: 'firstName', last_name: 'lastName', site: 'site', department: 'department', address: 'address', postcode: 'postcode', town: 'town', contract_pct: 'contractPct', hired_on: 'hiredOn', reduced_mobility: 'reducedMobility' };

describe('U1: reduced-mobility exception on desk-made requests (run 3, L-13)', () => {
  it('upload names Paul as added; the desk-made 2027 space waits for the desk, never refused', async () => {
    const call = client();
    const up = await call<UploadResult>('POST', '/api/employees/upload', DESK, { csv: PAUL_CSV, mapping: PAUL_MAP });
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({ added: 1, updated: 0 });
    expect(up.body.lines).toEqual([{ line: 2, id: 'E-9101', outcome: 'added' }]);
    const contact = (await call<Contact>('POST', '/api/desk/contacts', DESK, { employeeId: 'E-9101', channel: 'email', summary: 'Reduced mobility card attached', files: [{ kind: 'other', fileName: 'carte.pdf', mimeType: 'application/pdf', dataBase64: 'JVBERi0xLjQK' }] })).body;
    const r = await call<ParkingRequest>('POST', '/api/desk/people/E-9101/requests', DESK, { offerId: 'yearly-permit-lhq', contactId: contact.id, carParkId: 'lhq-garage', period: { from: '2027-01-04', to: '2027-12-31' }, needs: { reducedMobility: true } });
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('needsCheck');
    expect(r.body.decision).toBeUndefined();
    expect(r.body.countsOnTime).toBe('need');
    expect(r.body.roundId).toBe('round-yearly-2027-lhq');
    expect(r.body.inbox).toContain('proofToCheck');
    // The desk checks the card: the request counts in the round, in the reduced-mobility tier.
    const ok = await call('POST', '/api/desk/decide', DESK, { requestIds: [r.body.id], decision: 'proofValid' });
    expect(ok.status).toBe(200);
    expect((await call<any>('GET', `/api/requests/${r.body.id}`)).body.request.status).toBe('submitted');
    const ran = (await call<any>('POST', '/api/rounds/round-yearly-2027-lhq/run')).body;
    const tier = ran.result.tiers.find((t: any) => t.placements.some((p: any) => p.employeeId === 'E-9101'));
    expect(tier?.tierId ?? tier?.id).toMatch(/reduced|mobility|need/i);
  });

  it('an employee whose OR rule fails is told which branch failed, not the rule as if met', async () => {
    const { evaluate, subjectFor } = await import('@pareto/parking');
    const e = fx.employees.employees.find((x) => x.id === 'E-0001')!;
    const cond = { any: [{ field: 'outsideExclusionZone' as const, op: 'isTrue' as const }, { field: 'reducedMobility' as const, op: 'isTrue' as const }] };
    const commute = { employeeId: e.id, siteId: e.siteId, homeKm: 0.9, modes: { pt: { minutes: 15 }, walk: { minutes: 14 } }, ptCarRatio: 1 } as any;
    const s = subjectFor({ employee: e, commute, grants: [], config: { exclusionZone: { maxWalkMin: 30 }, shiftArrivalBufferMin: 10, trustedDeclarations: [] } });
    const out = evaluate(cond, s);
    expect(out.pass).toBe(false);
    expect(out.failing[0]!.en).toMatch(/^None of these is met: /);
    expect(out.failing[0]!.en).toContain('14 min on foot');
    // Y7 (X-NINA): never "yes" for a condition the person does not meet.
    expect(out.failing[0]!.en).not.toMatch(/: yes\b/);
    expect(out.failing[0]!.en).toContain('reduced mobility card checked by the desk: none on file');
  });

  it('HR’s flag counts as checked when the company trusts HR', async () => {
    const { evaluate, subjectFor } = await import('@pareto/parking');
    const e = { ...fx.employees.employees.find((x) => x.id === 'E-0001')!, hr: { ...fx.employees.employees[0]!.hr, reducedMobility: true } } as any;
    const cond = { field: 'reducedMobility' as const, op: 'isTrue' as const };
    const cfg = { exclusionZone: { maxWalkMin: 30 }, shiftArrivalBufferMin: 10, trustedDeclarations: [] };
    expect(evaluate(cond, subjectFor({ employee: e, commute: null, grants: [], config: { ...cfg, reducedMobility: { source: 'hr' } } })).pass).toBe(true);
    // With the desk's check only, HR's flag is a declaration the desk still checks.
    expect(evaluate(cond, subjectFor({ employee: e, commute: null, grants: [], config: { ...cfg, reducedMobility: { source: 'declaredProof' } } })).needsCheck).toEqual(['reducedMobility']);
  });
});

describe('U2: attributions that start later, and actions over a renewal (run 3, D-09, D-21, L-12, L-06, L-11)', () => {
  const ANNE = 'E-0010'; // 2026 PT subsidy G-00302, 2027 PT subsidy G-00607
  it('the person page lists coming attributions with their actions and allowed dates', async () => {
    const call = client();
    const p = (await call<any>('GET', `/api/desk/people/${ANNE}`)).body;
    expect(p.holds.map((h: any) => h.grant.id)).toEqual(['G-00302']);
    expect(p.coming.map((h: any) => h.grant.id)).toEqual(['G-00607']);
    expect(p.coming[0].actions).toContain('suspend');
    expect(p.holds[0].dates.end).toEqual({ min: '2026-12-08', max: '2027-12-30' });
    // B5 (Y5): a long leave may run past the renewal (two years from its first day), the next grant carries it.
    expect(p.holds[0].dates.suspendTo.max).toBe('2028-12-08');
    const g = (await call<any>('GET', '/api/grants/G-00302')).body;
    expect(g.dates.suspend).toEqual({ min: '2026-12-09', max: '2026-12-31' });
  });

  it('a suspension runs on into the renewal; an end in January ends the renewal then', async () => {
    const call = client();
    const s = await call<any>('POST', '/api/grants/G-00302/actions', DESK, { action: 'suspend', from: '2026-12-14', to: '2027-01-31', reason: 'Sabbatical' });
    expect(s.status).toBe(200);
    expect(s.body.sentence.en).toContain('31 Jan');
    expect(s.body.effects.map((e: any) => e.key)).toContain('grant.effect.renewalSuspended');
    const next = (await call<any>('GET', '/api/grants/G-00607')).body.grant;
    expect(next.suspensions).toEqual([expect.objectContaining({ from: '2027-01-01', to: '2027-01-31' })]);
    const e = await call<any>('POST', '/api/grants/G-00302/actions', DESK, { action: 'end', lastDay: '2027-02-28', reason: 'Leaves' });
    expect(e.status).toBe(200);
    expect((await call<any>('GET', '/api/grants/G-00302')).body.grant.endedOn).toBeUndefined();
    expect((await call<any>('GET', '/api/grants/G-00607')).body.grant.endedOn).toBe('2027-02-28');
  });

  it('ending an attribution early before its renewal starts stops the renewal too', async () => {
    const call = client();
    const e = await call<any>('POST', '/api/grants/G-00302/actions', DESK, { action: 'end', lastDay: '2026-12-20', reason: 'Leaves' });
    expect(e.status).toBe(200);
    expect(e.body.effects.map((x: any) => x.key)).toContain('grant.effect.renewalNeverRuns');
    expect((await call<any>('GET', '/api/grants/G-00607')).body.grant.endedOn).toBe('2026-12-31');
  });

  it('the leave preview names each attribution and request', async () => {
    const call = client();
    const r = (await call<any>('POST', `/api/employees/${ANNE}/leave`, DESK, { lastDay: '2027-01-31', dryRun: true })).body;
    expect(r.named).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'grant', id: 'G-00607', change: 'ends', on: '2027-01-31', offerName: expect.objectContaining({ en: expect.any(String) }) })]));
  });

  it('the employee calendar shows suspended days as suspended, not as my space', async () => {
    const call = client();
    const ines = (await call<any>('GET', '/api/desk/people/E-0001')).body;
    const permit = ines.holds.find((h: any) => h.grant.kind === 'permit').grant;
    expect((await call('POST', `/api/grants/${permit.id}/actions`, DESK, { action: 'suspend', from: '2026-12-21', to: '2026-12-31', reason: 'Leave' })).status).toBe(200);
    const cal = (await call<any>('GET', '/api/me/calendar?month=2026-12', 'E-0001')).body;
    expect(cal.days.find((d: any) => d.date === '2026-12-22').mine.state).toBe('suspended');
    expect(cal.days.find((d: any) => d.date === '2026-12-18').mine.state).not.toBe('suspended');
  });

  it('the pre-publish check flags a waitlisted leaver whose last day falls in 2027', async () => {
    const call = client();
    const leaver = fx.employees.employees.find((e) => e.employment?.to === '2027-01-29')!;
    const pre = (await call<any>('GET', '/api/rounds/round-yearly-2027-lhq/prepublish')).body;
    expect(pre.leavers?.map((l: any) => l.employee.id)).toContain(leaver.id);
  });
});

describe('U5: the employee is told what the desk did (run 3, D-12, E-03, D-16, L-08, L-09, L-10, E-08, E-10)', () => {
  const news = async (call: ReturnType<typeof client>, id: string) => (await call<any>('GET', '/api/me/notifications', id)).body.items as any[];

  it('desk releases: news says the desk did it, Home marks the day as released by the desk', async () => {
    const call = client();
    const out = await call<any[]>('POST', '/api/desk/people/E-0001/releases', DESK, { dates: ['2026-12-14', '2026-12-15'] });
    expect(out.status).toBe(200);
    const n = (await news(call, 'E-0001')).find((x) => x.kind === 'deskAction');
    expect(n.body.en).toContain('The desk released your space for you: Mon 14 December and Tue 15 December.');
    const home = (await call<any>('GET', '/api/me/home?from=2026-12-14&days=1', 'E-0001')).body;
    expect(JSON.stringify(home)).toContain('"byDesk":true');
  });

  it('an approved address change reaches the employee', async () => {
    const call = client();
    const pending = (await call<any[]>('GET', '/api/desk/address-changes?status=pending')).body[0];
    await call('POST', `/api/desk/address-changes/${pending.id}/decide`, DESK, { approve: false, reason: 'Send the lease first' });
    const n = (await news(call, pending.employeeId)).find((x) => x.kind === 'deskAction');
    expect(n.title.en).toBe('New address not approved');
    expect(n.body.en).toContain('Reason: Send the lease first');
  });

  it('a carpool passenger who confirms is told, and so is the driver; the driver hears when they leave', async () => {
    const call = client();
    const inv = (await call<any[]>('GET', '/api/me/carpool-invitations', 'E-0006')).body[0];
    expect((await call('POST', `/api/me/requests/${inv.requestId}/confirm-carpool`, 'E-0006')).status).toBe(200);
    expect((await news(call, 'E-0006')).some((x) => x.kind === 'carpool' && x.body.en.startsWith('You ride with Sofia'))).toBe(true);
    expect((await news(call, 'E-0005')).some((x) => x.kind === 'carpool' && x.title.en === 'A passenger confirmed')).toBe(true);
    expect((await call('POST', '/api/me/carpool/crew/leave', 'E-0006', {})).status).toBe(200);
    const left = (await news(call, 'E-0005')).find((x) => x.title.en === 'A passenger left your crew');
    expect(left.body.en).toMatch(/Invite someone by .*standard price/);
  });

  it('a quota card lists the refused day as refused, not attributed (Daniel, D-16)', async () => {
    const call = client();
    const inbox = (await call<any>('GET', '/api/inbox')).body;
    const id = JSON.stringify(inbox).match(/"(R-[0-9]+)"[^}]*?"quota"/)?.[1] ?? (await call<any[]>('GET', '/api/me/requests', 'E-0019')).body.find((r) => r.request.inbox?.includes('quota'))!.request.id;
    const t = (await call<any>('GET', `/api/requests/${id}`)).body.task;
    const [d1, d2] = t.quotaDays.map((q: any) => q.date);
    await call('POST', '/api/desk/decide', DESK, { requestIds: [id], decision: 'allowOverQuota', days: [d1] });
    await call('POST', '/api/desk/decide', DESK, { requestIds: [id], decision: 'refuseDays', reason: 'Full that week' });
    const q = (await call<any[]>('GET', '/api/me/requests', 'E-0019')).body.find((r) => r.request.id === id);
    expect(q.days).toEqual([{ date: d1, state: 'granted' }, { date: d2, state: 'refused' }]);
  });

  it('a carpool nudge lands in the outbox; a digest still to go out is listed with its time', async () => {
    const call = client();
    const before = (await call<any[]>('GET', '/api/desk/outbox')).body.length;
    const v = (await call<any>('GET', '/api/insights/lausanne-hq')).body;
    const sent = (await call<any>('POST', '/api/desk/carpool/nudge', DESK, { siteId: 'lausanne-hq', corridorId: v.carpool[0].id })).body;
    expect(sent.sent).toBeGreaterThan(0);
    const after = (await call<any[]>('GET', '/api/desk/outbox')).body;
    expect(after.length).toBeGreaterThanOrEqual(before + 1);
    // Anne takes one e-mail a day; a desk message to her waits in the 17:00 digest.
    expect((await call('PUT', '/api/me/settings', 'E-0010', { email: 'digest' })).status).toBe(200);
    const thread = await call('POST', '/api/desk/people/E-0010/thread', DESK, { body: 'Your certificate arrived, thank you.' });
    expect(thread.status).toBe(200);
    const digest = (await call<any[]>('GET', '/api/desk/outbox?employeeId=E-0010')).body.find((m) => m.scheduled);
    expect(digest?.at).toMatch(/T17:00/);
  });

  it('the attribution condition says what happens without the document', async () => {
    const { termsSentence } = await import('@pareto/parking');
    const g = { id: 'G', requestId: 'R', employeeId: 'E', offerId: 'o', kind: 'permit', carParkId: 'cp', from: '2026-12-14', to: '2027-01-22', condition: { document: 'other', by: '2026-12-11', ifMissing: 'askDesk' } } as any;
    expect(termsSentence(g, 'HQ', { fr: 'x', en: 'x' }, '2026-12-09').en).toContain('Without it, the mobility desk looks at your space again.');
  });
});

describe('U6: closures that follow through (run 3, L-01, L-02, M-08)', () => {
  const shape = { carParkId: 'renens-lot', spaces: 60, from: '2026-12-14', to: '2026-12-15', reason: { fr: 'Travaux', en: 'Works' } };

  it('a new closure never takes the id of the seeded draft', async () => {
    const call = client();
    const made = (await call<any>('POST', '/api/closures', DESK, shape)).body;
    expect(made.id).not.toBe('CL-0001');
    expect((await call<any[]>('GET', '/api/closures')).body.map((c) => c.id)).toEqual(expect.arrayContaining(['CL-0001', made.id]));
  });

  it('a compensated day reaches the statement; the news names the spaces people move to', async () => {
    const call = client();
    const made = (await call<any>('POST', '/api/closures', DESK, { ...shape, apply: true })).body;
    const comp = made.fixes.find((f: any) => f.fix === 'compensate');
    const st = (await call<any>('GET', '/api/me/statement', comp.employeeId)).body;
    const dec = st.months.find((m: any) => m.month === '2026-12');
    expect(dec.lines.find((l: any) => l.kind === 'closureCredit').chf).toBe(comp.dates.length * comp.compensation.chfPerDay);
    const moved = made.fixes.find((f: any) => f.fix === 'move' && f.to.carParkId === 'renens-lot');
    const n = (await call<any>('GET', '/api/me/notifications', moved.employeeId)).body.items.find((x: any) => x.kind === 'closure');
    expect(n.body.en).toMatch(/you park at Renens surface lot, (occasional|reserve) spaces/);
  });

  it('the impact counts next year’s holders of a round not published yet', async () => {
    const call = client();
    await call('POST', '/api/rounds/round-yearly-2027-lhq/run');
    const imp = (await call<any>('POST', '/api/closures/impact', DESK, { carParkId: 'lhq-garage', spaces: 60, from: '2027-01-12', to: '2027-01-15', reason: { fr: 'x' } })).body;
    expect(imp.counts.projected).toBeGreaterThan(0);
    expect(imp.hit.filter((h: any) => h.projected).every((h: any) => !h.grantId)).toBe(true);
    expect(imp.proposed.every((f: any) => f.grantId || f.bookingId)).toBe(true);
  });
});

describe('U10: numbers that add up (run 3, D-21, M-05, D-02, D-16, H-05, S-02)', () => {
  it('every cell stays within its capacity, and the full day is the busier half', async () => {
    const call = client();
    for (const cp of fx.company.carParks.map((c) => c.id)) {
      const o = (await call<{ cells: any[] }>('GET', `/api/occupancy?carParkId=${cp}&from=2026-12-07&to=2026-12-18`)).body;
      const by = new Map<string, any[]>();
      for (const c of o.cells) by.set(c.poolId + c.date, [...(by.get(c.poolId + c.date) ?? []), c]);
      for (const cs of by.values()) {
        for (const c of cs) expect(c.granted + c.booked, `${c.poolId} ${c.date} ${c.part}`).toBeLessThanOrEqual(c.capacity);
        const full = cs.find((c) => c.part === 'full')!;
        const halves = cs.filter((c) => c.part === '07:00-13:00' || c.part === '13:00-19:00');
        for (const h of halves) expect(full.granted + full.booked, `${full.poolId} ${full.date}`).toBeGreaterThanOrEqual(h.granted + h.booked);
      }
    }
  });

  it('the person page splits the quota into charged and waiting days, as the payroll counts them', async () => {
    const call = client();
    const p = (await call<any>('GET', '/api/desk/people/E-0004')).body;
    // B3 (Y6, Q5): days count their slot's weight; Camille's waiting day is her early shift, a full day (1).
    expect(p.quota).toMatchObject({ used: 2, charged: 1, waiting: 1 });
  });

  it('a quota increase says how many days are left this month', async () => {
    const call = client();
    const occ = fx.company.offers.find((o) => o.type === 'occasional')!.id;
    const asked = (await call<ParkingRequest>('POST', '/api/me/quota-increase', 'E-0019', { offerId: occ, askedPerMonth: 9, period: { from: '2026-12-10', to: '2026-12-31' }, reason: 'site audit' })).body;
    const used = (await call<any>('GET', '/api/desk/people/E-0019')).body.quota.used as number;
    expect((await call('POST', '/api/desk/decide', DESK, { requestIds: [asked.id], decision: 'grant' })).status).toBe(200);
    const got = (await call<any>('GET', `/api/requests/${asked.id}`)).body;
    const r: ParkingRequest = got.request ?? got;
    expect(r.decision!.sentence!.en).toContain(used >= 9 ? 'No day left to book in December' : `${9 - used} day`);
  });

  it('a pool save with features over its spaces is refused with the pool and feature named', async () => {
    const call = client();
    const cp = fx.company.carParks.find((c) => c.id === 'lhq-garage')!;
    const pools = fx.company.pools.filter((p) => p.carParkId === cp.id).map(({ id: _i, carParkId: _c, ...p }) => (p.category === 'reserve' ? { ...p, spaces: 2, features: [{ feature: 'covered', spaces: 4 }] } : p));
    const res = await call<{ message: string }>('PUT', `/api/carparks/${cp.id}`, DESK, { ...cp, pools });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('reserve: covered 4 spaces');
  });

  it('a joiner has no history before their first day; the due tile parts add up', async () => {
    const call = client();
    const s = (await call<any>('GET', '/api/desk/people/E-0655/statement?year=2026')).body;
    expect(s.months.flatMap((m: any) => m.lines)).toEqual([]);
    const inbox = (await call<any>('GET', '/api/desk/inbox')).body;
    const d = inbox.tiles.dueThisWeek;
    expect(d.conditions + d.reviews + d.ends + d.followUps).toBe(d.total);
  });
});

describe('U8 (Q1): a price rise for current holders, from a date (run 3, M-04)', () => {
  it('needs a first day; holders pay the new price from the date and hear it', async () => {
    const call = client();
    const yearly = fx.company.offers.find((o) => o.id === 'yearly-permit-lhq')!;
    const price = { ...yearly.price!, chf: 121, byCarPark: Object.fromEntries(Object.entries(yearly.price!.byCarPark ?? {}).map(([k, v]) => [k, Math.round(v * 1.1)])) };
    expect((await call('POST', '/api/offers/yearly-permit-lhq/versions', DESK, { ...yearly, price })).status).toBe(400);
    // Not before today, nor before the version's first day.
    expect((await call('POST', '/api/offers/yearly-permit-lhq/versions', DESK, { ...yearly, price, validFrom: '2026-12-16', holders: { from: '2026-12-01' } })).status).toBe(400);
    expect((await call('POST', '/api/offers/yearly-permit-lhq/versions', DESK, { ...yearly, price, validFrom: '2026-12-16', holders: { from: '2026-12-15' } })).status).toBe(400);
    const dec = async () => (await call<any>('GET', '/api/finance')).body;
    expect(dec).toBeDefined();
    const made = await call('POST', '/api/offers/yearly-permit-lhq/versions', DESK, { ...yearly, price, validFrom: '2026-12-16', holders: { from: '2026-12-16' } });
    expect(made.status).toBe(200);
    const news = (await call<any>('GET', '/api/me/notifications', 'E-0001')).body.items;
    expect(news.some((n: any) => n.kind === 'grantChange' && /→/.test(n.body.en))).toBe(true);
    const mails = JSON.stringify((await call<any>('GET', '/api/desk/outbox?employeeId=E-0001')).body);
    expect(mails).toMatch(/Your price changes|Votre tarif change/);
    // December is paid at two prices: up to the 15th the old one, from the 16th the new one.
    const st = (await call<any>('GET', '/api/me/statement?year=2026', 'E-0001')).body;
    const decLines = st.months.find((m: any) => m.month === '2026-12');
    expect(decLines).toBeDefined();
    const grants = (await call<any>('GET', '/api/me/grants', 'E-0001')).body;
    const permit = (grants.grants ?? grants).find((g: any) => g.kind === 'permit' && g.priceChanges);
    expect(permit.priceChanges).toEqual([{ from: '2026-12-16', priceChf: expect.any(Number), offerVersion: 2 }]);
    const unit = yearly.price!.unit === 'year' ? 12 : 1;
    const want = Math.round(((permit.priceChf / unit) * 15) / 31 * 100) / 100 + Math.round(((permit.priceChanges[0].priceChf / unit) * 16) / 31 * 100) / 100;
    const fee = decLines.lines.filter((l: any) => l.kind === 'permitFee').reduce((a: number, l: any) => a + Math.abs(l.chf), 0);
    expect(fee).toBeCloseTo(want, 1);
  });

  it('a rise from 1 Jan reaches the 2027 spaces the round attributes afterwards', async () => {
    const call = client();
    const yearly = fx.company.offers.find((o) => o.id === 'yearly-permit-lhq')!;
    const price = { ...yearly.price!, chf: 121, byCarPark: Object.fromEntries(Object.entries(yearly.price!.byCarPark ?? {}).map(([k, v]) => [k, Math.round(v * 1.1)])) };
    expect((await call('POST', '/api/offers/yearly-permit-lhq/versions', DESK, { ...yearly, price, validFrom: '2027-01-01', holders: { from: '2027-01-01' } })).status).toBe(200);
    const sim = (await call<any>('POST', '/api/rounds/round-yearly-2027-lhq/simulate', DESK, {})).body;
    const simulationId = sim.simulationId ?? sim.result?.simulationId;
    const pub = await call('POST', '/api/rounds/round-yearly-2027-lhq/publish', DESK, { simulationId, confirmOpenItems: true });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    const winner = sim.round.result.tiers.flatMap((t: any) => t.placements).find((p: any) => p.granted).employeeId as string;
    const grants = (await call<any>('GET', '/api/me/grants', winner)).body;
    const next = (grants.grants ?? grants).find((g: any) => g.kind === 'permit' && g.from === '2027-01-01');
    expect(next.priceChanges?.[0]).toMatchObject({ from: '2027-01-01', offerVersion: 2 });
  });

  it('mock mode follows the same rule', async () => {
    const { createFixtureApi } = await import('@pareto/parking/contract');
    const m = createFixtureApi(fx);
    const h = (method: string, url: string, body?: unknown, user = DESK) => m.handle({ method, url, headers: { 'X-Audit-Reason': 'test', 'X-Demo-User': user }, body });
    const yearly = fx.company.offers.find((o) => o.id === 'yearly-permit-lhq')!;
    const price = { ...yearly.price!, chf: 121, byCarPark: Object.fromEntries(Object.entries(yearly.price!.byCarPark ?? {}).map(([k, v]) => [k, Math.round(v * 1.1)])) };
    expect((await h('POST', '/api/offers/yearly-permit-lhq/versions', { ...yearly, price })).status).toBe(400);
    expect((await h('POST', '/api/offers/yearly-permit-lhq/versions', { ...yearly, price, validFrom: '2026-12-16', holders: { from: '2026-12-16' } })).status).toBe(200);
    const news = (await h('GET', '/api/me/notifications', undefined, 'E-0001')).body as any;
    expect(news.items.some((n: any) => n.kind === 'grantChange')).toBe(true);
  });
});

describe('Q3: welcome mails for joiners', () => {
  it('on upload, and 5 working days before the first day (once)', async () => {
    const call = client();
    const up = await call<UploadResult>('POST', '/api/employees/upload', DESK, { csv: PAUL_CSV, mapping: PAUL_MAP });
    expect(up.status).toBe(200);
    const mails = async (id: string) => JSON.stringify((await call<any>('GET', `/api/desk/outbox?employeeId=${id}`)).body);
    expect(await mails('E-9101')).toMatch(/(Welcome|Bienvenue), Paul/);
    expect(await mails('E-0655')).not.toContain('Your first day is coming');
    // Julie (E-0655) starts Mon 4 Jan 2027: 5 working days before is Thu 24 Dec (25, 26 Dec, 1, 2 Jan are holidays).
    await call('POST', '/api/demo/clock', DESK, { now: '2026-12-24T08:00:00+01:00' });
    expect(await mails('E-0655')).toMatch(/Your first day is coming|Votre premier jour approche/);
    await call('POST', '/api/demo/clock', DESK, { now: '2026-12-28T08:00:00+01:00' });
    expect(((await mails('E-0655')).match(/Your first day is coming|Votre premier jour approche/g) ?? []).length).toBe(1);
  }, 120_000);
});

describe('Q4: the viewer role reads the reports only, with no names', () => {
  it('reaches insights, modal split, fleet report and finance; never people, payroll or the staff list', async () => {
    const call = client();
    const V = 'desk-viewer';
    for (const p of ['/api/finance', '/api/insights/lausanne-hq', '/api/modal-split', '/api/reports/fleet', '/api/reports/climate']) {
      const r = await call<any>('GET', p, V);
      expect(r.status, p).toBe(200);
      expect(JSON.stringify(r.body), p).not.toMatch(/E-\d{4}/);
    }
    for (const p of ['/api/desk/people/E-0001', '/api/employees', '/api/payroll/2026-11', '/api/desk/inbox', '/api/desk/carpool/crews', '/api/occupancy?carParkId=lhq-garage&from=2026-12-09&to=2026-12-09']) expect((await call('GET', p, V)).status, p).toBe(403);
    expect((await call('PUT', '/api/rounds/round-yearly-2027-lhq/campaign', V, {})).status).toBe(403);
    const me = (await call<any>('GET', '/api/me', V)).body;
    expect(me.access.write).toEqual([]);
  });

  it('downloads the climate and cat. 6 workbooks with no employee id on the trip lines (the desk keeps them)', async () => {
    const app = createApp(fx);
    const text = async (path: string, user: string) => {
      const res = await app.request(path, { headers: { 'X-Audit-Reason': 'test', 'X-Demo-User': user } });
      expect(res.status, path).toBe(200);
      const { sheets } = readXlsx(new Uint8Array(await res.arrayBuffer()));
      return JSON.stringify(sheets.map((x) => values(x)));
    };
    for (const p of ['/api/exports/climate.xlsx?year=2026', '/api/exports/scope3-cat6.xlsx?year=2026']) {
      expect(await text(p, DESK), p).toMatch(/E-\d{4}/);
      expect(await text(p, 'desk-viewer'), p).not.toMatch(/E-\d{4}/);
    }
  });
});
