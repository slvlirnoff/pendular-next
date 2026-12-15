/**
 * R6 review (run 5 N-15), API and mock alike, through the routes the desk uses:
 * - publishing keeps a request with a proof still to check (Marco, reduced mobility) out of the result;
 * - publishing leaves a late request the desk granted outside the round (Tobias) as the desk left it.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type PrepublishCheck } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Grant, ParkingRequest, Round } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const ROUND = 'round-yearly-2027-lhq';
const MARCO = 'E-0003';
const MARCO_PROOF = fx.seed.requests.find((r) => r.employeeId === MARCO && r.inbox.includes('proofToCheck') && r.roundId === ROUND)!.id;
/**
 * A Lausanne HQ employee with a car and no request in the 2027 round (stands in for Tobias, a joiner),
 * living outside the exclusion zone (else the request goes to the desk by hand and not on the late list).
 */
const JOINER = fx.employees.employees.find((e) => e.siteId === 'lausanne-hq' && e.vehicles?.length && !fx.seed.requests.some((r) => r.employeeId === e.id) && (fx.commutes.records.find((c) => c.employeeId === e.id)?.homeKm ?? 0) > 5)!.id;
type Call = <T = any>(method: string, path: string, body?: unknown) => Promise<{ status: number; body: T }>;

async function api(): Promise<{ call: Call; grants(id: string): Grant[] }> {
  const p = await openApp(fx);
  const call: Call = async (method, path, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': DESK, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as any };
  };
  return { call, grants: (id) => p.service.grantsOf(id) };
}

function mock(): { call: Call; grants(id: string): Grant[] } {
  const m = createFixtureApi(fx);
  const call: Call = async (method, url, body) => {
    const res = await m.handle({ method, url, headers: { 'X-Demo-User': DESK, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body } : {}) });
    return { status: res.status, body: res.body as any };
  };
  return { call, grants: () => [] };
}

const everyone = (r: Round) => [...r.result!.tiers.flatMap((t) => t.placements), ...r.result!.waitlist, ...(r.result!.late ?? [])];

async function publish(call: Call): Promise<Round> {
  const sim = await call('POST', `/api/rounds/${ROUND}/simulate`, {});
  expect(sim.status).toBe(200);
  const pub = await call<Round>('POST', `/api/rounds/${ROUND}/publish`, { simulationId: sim.body.simulationId, confirmOpenItems: true });
  expect(pub.status, JSON.stringify(pub.body)).toBe(200);
  return pub.body;
}

for (const [name, open] of [['API', api], ['mock', mock]] as const) {
  describe(`R6 review: publish leaves open and decided requests alone (${name})`, () => {
    it('keeps Marco’s request with a proof to check out of the published result', async () => {
      const { call } = await open();
      const before = (await call<{ request: ParkingRequest }>('GET', `/api/requests/${MARCO_PROOF}`)).body.request;
      expect(before.inbox).toContain('proofToCheck');
      const check = (await call<PrepublishCheck>('GET', `/api/rounds/${ROUND}/prepublish`)).body;
      const item = check.items.find((i) => i.requestId === MARCO_PROOF);
      expect(item?.kind).toBe('proofToCheck');
      expect(item?.text.fallback).toMatch(/leaves this request out/);
      const round = await publish(call);
      expect(round.status).toBe('published');
      expect(everyone(round).some((p) => p.requestId === MARCO_PROOF || p.employeeId === MARCO)).toBe(false);
      const after = (await call<{ request: ParkingRequest }>('GET', `/api/requests/${MARCO_PROOF}`)).body.request;
      expect(after.status).toBe(before.status);
      expect(after.inbox).toContain('proofToCheck');
      expect(after.placement).toBeUndefined();
      expect(after.decision).toEqual(before.decision);
    });

    it('leaves a late request the desk attributed outside the round attributed, and its attribution as it was', async () => {
      const { call, grants } = await open();
      // As in run 5 (H-04, N-02): the desk asks a yearly permit for a joiner after the round closed, then grants it outside the round.
      const made = await call<ParkingRequest>('POST', `/api/desk/people/${JOINER}/requests`, { offerId: 'yearly-permit-lhq', period: { from: '2027-01-11', to: '2027-12-31' } });
      expect(made.status, JSON.stringify(made.body)).toBe(200);
      expect(made.body.roundId).toBe(ROUND);
      const late = (await call<{ round: Round }>('POST', `/api/rounds/${ROUND}/simulate`, {})).body.round.result!.late ?? [];
      // The mock reads the stored result, so only the API puts the new request on the late list.
      if (name === 'API') expect(late.some((p) => p.requestId === made.body.id), 'the new request is on the late list').toBe(true);
      const tobias = { requestId: made.body.id, employeeId: JOINER };
      const d = await call('POST', '/api/desk/decide', { requestIds: [tobias.requestId], decision: 'grant', reason: 'Joiner, agreed with HR' });
      expect(d.status, JSON.stringify(d.body)).toBe(200);
      expect(d.body.rejected ?? []).toEqual([]);
      const granted = (await call<{ request: ParkingRequest }>('GET', `/api/requests/${tobias.requestId}`)).body.request;
      expect(granted.status).toBe('granted');
      const grantsBefore = grants(tobias.employeeId).filter((g) => g.requestId === tobias.requestId);

      const check = (await call<PrepublishCheck>('GET', `/api/rounds/${ROUND}/prepublish`)).body;
      expect(check.items.some((i) => i.requestId === tobias.requestId)).toBe(false);
      expect(check.outside?.granted).toBeGreaterThanOrEqual(1);

      const round = await publish(call);
      expect(everyone(round).some((p) => p.requestId === tobias.requestId)).toBe(false);
      const after = (await call<{ request: ParkingRequest }>('GET', `/api/requests/${tobias.requestId}`)).body.request;
      expect(after.status).toBe('granted');
      expect(after.decision?.by).toBe(DESK);
      expect(after.placement).toEqual(granted.placement);
      expect(after.history).toEqual(granted.history);
      expect(grants(tobias.employeeId).filter((g) => g.requestId === tobias.requestId)).toEqual(grantsBefore);
    });
  });
}
