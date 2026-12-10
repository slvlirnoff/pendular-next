/**
 * Fix round 4, B2 (engine and data): U1, U2, U5, U6, U8, U10, Q3, Q4 from usability run 3.
 */
import { describe, expect, it } from 'vitest';
import type { UploadResult } from '@pareto/parking/contract';
import type { Contact, ParkingRequest } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';

function client() {
  const app = createApp(fx);
  return async <T = any>(method: string, path: string, user: string = DESK, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: ((res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text) as T };
  };
}

const PAUL_CSV = 'id;first_name;last_name;site;department;address;postcode;town;contract_pct;hired_on;reduced_mobility\nE-9101;Paul;Test;lausanne-hq;R&D;Avenue de Cour 30;1007;Lausanne;100;2027-01-04;yes';
const PAUL_MAP = { id: 'id', first_name: 'firstName', last_name: 'lastName', site: 'site', department: 'department', address: 'address', postcode: 'postcode', town: 'town', contract_pct: 'contractPct', hired_on: 'hiredOn', reduced_mobility: 'reducedMobility' };

describe('U1: reduced-mobility exception on desk-made requests (run 3, L-13)', () => {
  it('upload names Paul as added; the desk-made 2027 permit waits for the desk, never refused', async () => {
    const call = client();
    const up = await call<UploadResult>('POST', '/api/employees/upload', DESK, { csv: PAUL_CSV, mapping: PAUL_MAP });
    expect(up.status).toBe(200);
    expect(up.body).toMatchObject({ added: 1, updated: 0 });
    expect(up.body.lines).toEqual([{ line: 2, id: 'E-9101', outcome: 'added' }]);
    const contact = (await call<Contact>('POST', '/api/desk/contacts', DESK, { employeeId: 'E-9101', channel: 'email', summary: 'Reduced mobility card attached', files: [{ kind: 'other', fileName: 'carte.pdf', mimeType: 'application/pdf', dataBase64: 'JVBERi0xLjQK' }] })).body;
    const r = await call<ParkingRequest>('POST', '/api/desk/people/E-9101/requests', DESK, { offerId: 'yearly-permit', contactId: contact.id, carParkId: 'lhq-garage', period: { from: '2027-01-04', to: '2027-12-31' }, needs: { reducedMobility: true } });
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
    const commute = { employeeId: e.id, siteId: e.siteId, homeKm: 0.9, modes: { pt: { minutes: 15 } }, ptCarRatio: 1 } as any;
    const s = subjectFor({ employee: e, commute, grants: [], config: { exclusionZone: { maxKm: 3, maxPtMin: 25 }, shiftArrivalBufferMin: 10, trustedDeclarations: [] } });
    const out = evaluate(cond, s);
    expect(out.pass).toBe(false);
    expect(out.failing[0]!.en).toMatch(/^None of these is met: /);
    expect(out.failing[0]!.en).toContain('0.9 km');
  });

  it('HR’s flag counts as checked when the company trusts HR', async () => {
    const { evaluate, subjectFor } = await import('@pareto/parking');
    const e = { ...fx.employees.employees.find((x) => x.id === 'E-0001')!, hr: { ...fx.employees.employees[0]!.hr, reducedMobility: true } } as any;
    const cond = { field: 'reducedMobility' as const, op: 'isTrue' as const };
    const cfg = { exclusionZone: { maxKm: 3, maxPtMin: 25 }, shiftArrivalBufferMin: 10, trustedDeclarations: [] };
    expect(evaluate(cond, subjectFor({ employee: e, commute: null, grants: [], config: { ...cfg, reducedMobility: { source: 'hr', dedicatedSpaces: true } } })).pass).toBe(true);
    // With the desk's check only, HR's flag is a declaration the desk still checks.
    expect(evaluate(cond, subjectFor({ employee: e, commute: null, grants: [], config: { ...cfg, reducedMobility: { source: 'declaredProof', dedicatedSpaces: true } } })).needsCheck).toEqual(['reducedMobility']);
  });
});

describe('U2: grants that start later, and actions over a renewal (run 3, D-09, D-21, L-12, L-06, L-11)', () => {
  const ANNE = 'E-0010'; // 2026 PT subsidy G-00302, 2027 PT subsidy G-00607
  it('the person page lists coming grants with their actions and allowed dates', async () => {
    const call = client();
    const p = (await call<any>('GET', `/api/desk/people/${ANNE}`)).body;
    expect(p.holds.map((h: any) => h.grant.id)).toEqual(['G-00302']);
    expect(p.coming.map((h: any) => h.grant.id)).toEqual(['G-00607']);
    expect(p.coming[0].actions).toContain('suspend');
    expect(p.holds[0].dates.end).toEqual({ min: '2026-12-08', max: '2027-12-30' });
    expect(p.holds[0].dates.suspendTo.max).toBe('2027-12-31');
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

  it('ending a grant early before its renewal starts stops the renewal too', async () => {
    const call = client();
    const e = await call<any>('POST', '/api/grants/G-00302/actions', DESK, { action: 'end', lastDay: '2026-12-20', reason: 'Leaves' });
    expect(e.status).toBe(200);
    expect(e.body.effects.map((x: any) => x.key)).toContain('grant.effect.renewalNeverRuns');
    expect((await call<any>('GET', '/api/grants/G-00607')).body.grant.endedOn).toBe('2026-12-31');
  });

  it('the leave preview names each grant and request', async () => {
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

  it('a quota card lists the refused day as refused, not granted (Daniel, D-16)', async () => {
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

  it('the grant condition says what happens without the document', async () => {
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
