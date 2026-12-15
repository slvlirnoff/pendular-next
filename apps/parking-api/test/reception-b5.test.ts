/**
 * B5 (run 4 Y4, Y5, QW1): reception finds a holder who released today and lets them in (Q3), finds
 * names and later plates; HR writes staff records (Q2); employees report a taken space or a full area.
 * Each case runs on the API and on the mock (fixture API).
 */
import { describe, expect, it } from 'vitest';
import { carrySuspensions } from '@pareto/parking';
import { createFixtureApi, routeAccess, type Inbox, type LetInResult, type MeIncidentResult, type PlateLookup, type StaffRecord, type TakeSpaceResult } from '@pareto/parking/contract';
import type { Grant } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const RECEPTION = 'desk-reception';
const HR = 'desk-hr';
const INES = 'E-0001';
const INES_PLATE = 'VD 482 117';

type Call = <T = any>(method: string, path: string, user?: string, body?: unknown) => Promise<{ status: number; body: T }>;

function api(): Call {
  const app = createApp(fx);
  return async (method, path, user = DESK, body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : null) as never };
  };
}
function mock(): Call {
  const m = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (method, path, user = DESK, body) => {
    const r = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
    return { status: r.status, body: r.body as never };
  };
}

describe('B5 role rules (Q2)', () => {
  it('HR writes staff records and long leaves, not attributions, rounds or decisions', () => {
    for (const k of ['POST /api/employees/upload', 'POST /api/employees/:id/leave', 'PUT /api/employees/:id/record', 'POST /api/desk/people/:id/requests', 'POST /api/grants/:id/actions'] as const) expect(routeAccess('hr', k).ok, k).toBe(true);
    for (const k of ['POST /api/desk/decide', 'POST /api/rounds/:id/publish', 'PUT /api/offers/:id', 'POST /api/desk/people/:id/bookings'] as const) expect(routeAccess('hr', k).ok, k).toBe(false);
    expect(routeAccess('finance', 'PUT /api/employees/:id/record').ok).toBe(false);
  });

  it('a long leave past the last attribution held carries on to the next attribution', () => {
    const old: Grant = { id: 'G-a', requestId: 'R-a', employeeId: 'E-9', offerId: 'permit', kind: 'permit', from: '2026-01-01', to: '2026-12-31', suspensions: [{ from: '2026-12-01', to: '2026-12-31', carriesTo: '2027-03-31', reason: 'Maternity leave', at: 'x', by: HR }] };
    const next: Grant = { id: 'G-b', requestId: 'R-b', employeeId: 'E-9', offerId: 'permit', kind: 'permit', from: '2027-01-01', to: '2027-12-31' };
    expect(carrySuspensions(next, [old]).suspensions).toEqual([{ from: '2027-01-01', to: '2027-03-31', reason: 'Maternity leave', at: 'x', by: HR }]);
    expect(carrySuspensions({ ...next, employeeId: 'E-8' }, [old]).suspensions).toBeUndefined();
  });
});

for (const [name, make] of [['API', api], ['mock', mock]] as const) {
  describe(`B5 on the ${name}`, () => {
    it('a holder who released today reads "released today"; Let in takes the day back or gives a day space', async () => {
      const call = make();
      const r = (await call<PlateLookup>('GET', `/api/reception/plate?plate=${encodeURIComponent(INES_PLATE)}`, RECEPTION)).body;
      expect(r.found).toMatchObject({ name: 'Ines Bovet', why: 'releasedToday', allowedToday: false, released: { rebooked: true } });
      expect(r.found!.freeDaySpaces).toEqual(expect.any(Number));
      const res = await call<LetInResult>('POST', '/api/reception/let-in', RECEPTION, { carParkId: 'lhq-garage', releaseId: r.found!.released!.id });
      if (r.found!.freeDaySpaces! > 0) {
        expect(res.status, JSON.stringify(res.body)).toBe(200);
        expect(res.body).toMatchObject({ outcome: 'daySpace', name: 'Ines Bovet' });
        const after = (await call<PlateLookup>('GET', `/api/reception/plate?plate=${encodeURIComponent(INES_PLATE)}`, RECEPTION)).body;
        expect(after.found).toMatchObject({ why: 'booking', allowedToday: true });
      } else expect(res.status).toBe(409);
      expect((await call('POST', '/api/reception/let-in', 'desk-finance', { carParkId: 'lhq-garage', releaseId: r.found!.released!.id })).status).toBe(403);
    });

    it('a release not rebooked is taken back: no credit, the holder is on the list again', async () => {
      const call = make();
      const gate = (await call<any>('GET', '/api/occupancy/gate?carParkId=lhq-garage')).body;
      const holder = gate.rows.find((r: any) => r.why === 'permit' && r.plate && !r.visitor);
      const rel = await call<any[]>('POST', `/api/desk/people/${holder.employeeId}/releases`, DESK, { dates: ['2026-12-09'], part: 'full' });
      expect(rel.status, JSON.stringify(rel.body)).toBe(200);
      const r = (await call<PlateLookup>('GET', `/api/reception/plate?plate=${encodeURIComponent(holder.plate)}`, RECEPTION)).body;
      // The API hands a released space to a waiting day ask at once; the mock waits for the round.
      expect(r.found).toMatchObject({ why: 'releasedToday' });
      const res = await call<LetInResult>('POST', '/api/reception/let-in', RECEPTION, { carParkId: 'lhq-garage', releaseId: r.found!.released!.id });
      if (r.found!.released!.rebooked) {
        expect(res.status).toBe(r.found!.freeDaySpaces! > 0 ? 200 : 409);
        return;
      }
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.outcome).toBe('tookBack');
      const after = (await call<PlateLookup>('GET', `/api/reception/plate?plate=${encodeURIComponent(holder.plate)}`, RECEPTION)).body;
      expect(after.found).toMatchObject({ allowedToday: true });
      expect((await call('POST', '/api/reception/let-in', RECEPTION, { carParkId: 'lhq-garage', releaseId: r.found!.released!.id })).status).toBe(409);
    });

    it('a name finds people of reception\'s car parks, with no employee id', async () => {
      const call = make();
      const r = (await call<PlateLookup>('GET', `/api/reception/plate?plate=${encodeURIComponent('ines bov')}`, RECEPTION)).body;
      expect(r.byName).toBe(true);
      expect(r.matches!.map((m) => m.name)).toContain('Ines Bovet');
      expect(JSON.stringify(r)).not.toContain('E-0');
      expect(r.matches!.length).toBeLessThanOrEqual(8);
    });

    it('HR sets a contract % and a first day; finance cannot', async () => {
      const call = make();
      const ok = await call<StaffRecord>('PUT', `/api/employees/${INES}/record`, HR, { contractPct: 80, firstDay: '2027-01-04' });
      expect(ok.status, JSON.stringify(ok.body)).toBe(200);
      expect(ok.body).toMatchObject({ employeeId: INES, contractPct: 80, employment: { from: '2027-01-04' } });
      expect((await call('PUT', `/api/employees/${INES}/record`, HR, { contractPct: 5 })).status).toBe(400);
      expect((await call('PUT', `/api/employees/${INES}/record`, 'desk-finance', { contractPct: 90 })).status).toBe(403);
    });

    it('HR may suspend an attribution, not end it', async () => {
      const call = make();
      const g = (fx.seed.grants as Grant[]).find((x) => x.id === 'G-00302')!;
      expect(g).toBeDefined();
      const end = await call('POST', `/api/grants/${g.id}/actions`, HR, { action: 'end', lastDay: '2026-12-20', reason: 'x', dryRun: true });
      expect(end.status).toBe(403);
      const sus = await call<any>('POST', `/api/grants/${g.id}/actions`, HR, { action: 'suspend', from: '2026-12-14', to: '2028-03-31', reason: 'Maternity leave', dryRun: true });
      expect(sus.status, JSON.stringify(sus.body)).toBe(200);
      expect(sus.body.effects.map((e: { key: string }) => e.key)).toContain('grant.effect.carriesOn');
    });

    it('"Area full": the employee is offered a day space, taken at no charge; the desk sees and closes the incident', async () => {
      const call = make();
      const rep = await call<MeIncidentResult>('POST', '/api/me/incidents', 'E-0002', { kind: 'full', carParkId: 'lhq-garage' });
      expect(rep.status, JSON.stringify(rep.body)).toBe(200);
      expect(rep.body.incident).toMatchObject({ kind: 'full', reportedBy: 'employee', by: 'E-0002' });
      const inbox = (await call<Inbox>('GET', '/api/desk/inbox')).body;
      expect(inbox.incidents!.map((i) => i.incident.id)).toContain(rep.body.incident.id);
      if (rep.body.nearest) {
        const take = await call<TakeSpaceResult>('POST', `/api/me/incidents/${rep.body.incident.id}/take`, 'E-0002');
        expect(take.status, JSON.stringify(take.body)).toBe(200);
        expect(take.body.carParkId).toBe(rep.body.nearest.carParkId);
        expect((await call('POST', `/api/me/incidents/${rep.body.incident.id}/take`, 'E-0002')).status).toBe(409);
      }
      expect((await call('POST', `/api/me/incidents/${rep.body.incident.id}/take`, 'E-0003')).status).toBe(403);
      // Review fix: a second report the same day gives no second free space.
      if (rep.body.nearest) {
        const again = await call<MeIncidentResult>('POST', '/api/me/incidents', 'E-0002', { kind: 'full', carParkId: 'lhq-garage' });
        expect((await call('POST', `/api/me/incidents/${again.body.incident.id}/take`, 'E-0002')).status).toBe(409);
      }
      // sim-world-1: closing needs what was done about it.
      expect((await call('POST', `/api/desk/incidents/${rep.body.incident.id}/close`, undefined, {})).status).toBe(400);
      const closed = await call<{ closeReason?: string }>('POST', `/api/desk/incidents/${rep.body.incident.id}/close`, undefined, { reason: 'Space freed, car moved' });
      expect(closed.status).toBe(200);
      expect(closed.body.closeReason).toBe('Space freed, car moved');
      expect((await call<Inbox>('GET', '/api/desk/inbox')).body.incidents!.map((i) => i.incident.id)).not.toContain(rep.body.incident.id);
    });

    it('a report from someone with no space at the site today is logged, with no free space offered', async () => {
      const call = make();
      // E-0012: Lausanne HQ staff with no permit and no day booked today.
      const rep = await call<MeIncidentResult>('POST', '/api/me/incidents', 'E-0012', { kind: 'full', carParkId: 'lhq-garage' });
      expect(rep.status, JSON.stringify(rep.body)).toBe(200);
      expect(rep.body.nearest).toBeNull();
      expect(rep.body.noRightToday).toBe(true);
      const take = await call<{ code?: string }>('POST', `/api/me/incidents/${rep.body.incident.id}/take`, 'E-0012');
      expect(take.status).toBe(409);
    });
  });
}
