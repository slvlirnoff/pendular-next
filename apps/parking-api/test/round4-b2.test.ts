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
