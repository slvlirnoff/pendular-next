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
