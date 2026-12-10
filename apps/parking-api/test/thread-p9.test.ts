/** P9: life events, long-leave suspension, the desk thread and the desk's address change, in the API and in mock mode (same answers). */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type DecideResult, type DeskThread, type GateList, type Inbox, type LifeEventOption, type PersonHistory } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { AddressChangeRequest, DeskThreadMessage, Grant, Notification, ParkingRequest } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const HR = 'desk-hr';
const INES = 'E-0001';
const ANNE = 'E-0010';
const INES_PERMIT = 'G-00001';

type Call = <T = any>(method: string, path: string, user: string, body?: unknown) => Promise<{ status: number; body: T }>;

async function real(): Promise<Call> {
  const p = await openApp(fx);
  return async (method, path, user, body) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
}

async function mock(): Promise<Call> {
  const m = createFixtureApi(fx);
  return async (method, path, user, body) => {
    const res = await m.handle({ method, url: path, headers: { 'X-Demo-User': user }, body });
    return { status: res.status, body: res.body as any };
  };
}

for (const [name, open] of [['API', real], ['mock', mock]] as const) {
  describe(`P9 life events and the desk thread (${name})`, () => {
    it('lists the life events and where each leads', async () => {
      const call = await open();
      const ines = (await call<LifeEventOption[]>('GET', '/api/me/life-events', INES)).body;
      expect(ines.map((o) => o.kind)).toEqual(['moving', 'newVehicle', 'temporaryNeed', 'longLeave', 'carpool']);
      expect(ines.find((o) => o.kind === 'temporaryNeed')).toMatchObject({ available: true, goesTo: 'offer', offerIds: ['temporary-medical'] });
      expect(ines.find((o) => o.kind === 'longLeave')).toMatchObject({ available: true, goesTo: 'suspension', grantIds: expect.arrayContaining([INES_PERMIT]) });
      expect((await call('GET', '/api/me/life-events', DESK)).status).toBeGreaterThanOrEqual(400);
    });

    it('a long leave: asked by the employee, granted by the desk, suspends the permit (P3)', async () => {
      const call = await open();
      const bad = await call('POST', '/api/me/suspensions', INES, { grantId: INES_PERMIT, from: '2026-12-14', to: '2026-12-23', reason: '' });
      expect(bad.status).toBe(400);
      const notMine = await call('POST', '/api/me/suspensions', ANNE, { grantId: INES_PERMIT, from: '2026-12-14', to: '2026-12-23', reason: 'x' });
      expect(notMine.status).toBe(400);
      const asked = await call<ParkingRequest>('POST', '/api/me/suspensions', INES, { grantId: INES_PERMIT, from: '2026-12-14', to: '2026-12-23', reason: 'Parental leave' });
      expect(asked.status).toBe(200);
      expect(asked.body).toMatchObject({ kind: 'suspension', status: 'submitted', inbox: ['manualProcess'], suspension: { grantId: INES_PERMIT, from: '2026-12-14', to: '2026-12-23' } });
      const again = await call('POST', '/api/me/suspensions', INES, { grantId: INES_PERMIT, from: '2026-12-28', to: '2026-12-30', reason: 'More' });
      expect(again.status).toBe(400);
      // Long leave is no longer offered for that grant while the desk looks.
      const opts = (await call<LifeEventOption[]>('GET', '/api/me/life-events', INES)).body;
      expect(opts.find((o) => o.kind === 'longLeave')!.grantIds ?? []).not.toContain(INES_PERMIT);

      const inbox = (await call<Inbox>('GET', '/api/desk/inbox', DESK)).body;
      const item = inbox.items.find((i) => i.requestId === asked.body.id)!;
      expect(item.whyText?.key).toBe('inbox.why.suspension');
      // No terms on a long leave; nothing but grant, refuse or ask a document.
      expect((await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [asked.body.id], decision: 'grant', preview: true })).body.rejected).toHaveLength(1);
      expect((await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [asked.body.id], decision: 'waitlist' })).body.rejected).toHaveLength(1);

      const res = await call<DecideResult>('POST', '/api/desk/decide', DESK, { requestIds: [asked.body.id], decision: 'grant' });
      expect(res.body.rejected).toEqual([]);
      expect(res.body.updated[0]).toMatchObject({ status: 'granted', inbox: [] });
      expect(res.body.updated[0]!.decision!.sentence.en).toContain('suspended from 14.12.2026 to 23.12.2026');
      const g = (await call<{ grant: Grant }>('GET', `/api/grants/${INES_PERMIT}`, DESK)).body.grant;
      expect(g.suspensions).toEqual([expect.objectContaining({ from: '2026-12-14', to: '2026-12-23', reason: 'Parental leave', requestId: asked.body.id })]);
      // Off the gate list while away, back after.
      const gate = async (d: string) => (await call<GateList>('GET', `/api/occupancy/gate?carParkId=lhq-garage&date=${d}`, DESK)).body.rows.map((r) => r.employeeId);
      expect(await gate('2026-12-15')).not.toContain(INES);
      expect(await gate('2026-12-28')).toContain(INES);
      // The person heard of the decision once.
      const news = (await call<{ items: Notification[] }>('GET', '/api/me/notifications', INES)).body.items.filter((n) => n.requestId === asked.body.id);
      expect(news).toHaveLength(1);
    });

    it('a suspension request never joins a round', async () => {
      const call = await open();
      const asked = await call<ParkingRequest>('POST', '/api/me/suspensions', INES, { grantId: INES_PERMIT, from: '2026-12-14', to: '2026-12-23', reason: 'Leave' });
      expect(asked.body.roundId).toBeUndefined();
      const rounds = (await call<{ id: string; requests: number }[]>('GET', '/api/rounds', DESK)).body;
      for (const r of rounds) {
        const d = await call<{ requests?: { id: string }[] }>('GET', `/api/rounds/${r.id}`, DESK);
        expect(JSON.stringify(d.body)).not.toContain(asked.body.id);
      }
    });

    it('the desk thread: the employee writes, the desk reads and answers, the employee reads "desk"', async () => {
      const call = await open();
      expect((await call('POST', '/api/me/desk-thread', INES, { body: '  ' })).status).toBe(400);
      const m = await call<DeskThreadMessage>('POST', '/api/me/desk-thread', INES, { body: 'Can I pay my permit in two parts?', topic: 'payment' });
      expect(m.status).toBe(200);
      let mine = (await call<DeskThread>('GET', '/api/me/desk-thread', INES)).body;
      expect(mine).toMatchObject({ waitingOn: 'desk', unread: 0, answerWithinDays: expect.any(Number) });

      const inbox = (await call<Inbox>('GET', '/api/desk/inbox', DESK)).body;
      expect(inbox.threads?.map((t) => t.employee.id)).toContain(INES);
      let desk = (await call<DeskThread>('GET', `/api/desk/people/${INES}/thread`, DESK)).body;
      expect(desk).toMatchObject({ waitingOn: 'desk', unread: 1 });
      // HR reads without clearing what the mobility desk has to read; HR cannot write.
      const hr = await call<DeskThread>('POST', `/api/desk/people/${INES}/thread/read`, HR);
      if (hr.status === 200) expect(hr.body.unread).toBe(1);
      expect((await call<DeskThread>('GET', `/api/desk/people/${INES}/thread`, DESK)).body.unread).toBe(1);
      expect((await call('POST', `/api/desk/people/${INES}/thread`, HR, { body: 'x' })).status).toBe(403);
      desk = (await call<DeskThread>('POST', `/api/desk/people/${INES}/thread/read`, DESK)).body;
      expect(desk.unread).toBe(0);

      const a = await call<DeskThreadMessage>('POST', `/api/desk/people/${INES}/thread`, DESK, { body: 'Yes, from January.' });
      expect(a.body.by).toBe(DESK);
      mine = (await call<DeskThread>('GET', '/api/me/desk-thread', INES)).body;
      expect(mine.waitingOn).toBeNull();
      expect(mine.unread).toBe(1);
      expect(mine.messages.map((x) => x.by)).toEqual([INES, 'desk']);
      expect(JSON.stringify(mine)).not.toContain(DESK);
      expect((await call<DeskThread>('POST', '/api/me/desk-thread/read', INES)).body.unread).toBe(0);
      // News for the desk's answer, without the desk user's name.
      const news = (await call<{ items: Notification[] }>('GET', '/api/me/notifications', INES)).body.items.filter((n) => n.kind === 'deskMessage');
      expect(news[0]!.body.en).toBe('Yes, from January.');
      // The person page history shows both.
      const hist = (await call<PersonHistory>('GET', `/api/desk/people/${INES}/history?kind=thread`, DESK)).body;
      expect(hist.items.filter((i) => i.kind === 'thread')).toHaveLength(2);
      expect((await call<Inbox>('GET', '/api/desk/inbox', DESK)).body.threads?.map((t) => t.employee.id) ?? []).not.toContain(INES);
    });

    it('a new vehicle moves the permit plate from tomorrow (gate list)', async () => {
      const call = await open();
      const res = await call('PUT', '/api/me/vehicles', INES, { vehicles: [{ plate: 'VD 999 001', kind: 'ev' }] });
      expect(res.status).toBe(200);
      const plate = async (d: string) => (await call<GateList>('GET', `/api/occupancy/gate?carParkId=lhq-garage&date=${d}`, DESK)).body.rows.find((r) => r.employeeId === INES)?.plate;
      expect(await plate('2026-12-10')).toBe('VD 999 001');
      const g = (await call<{ grant: Grant }>('GET', `/api/grants/${INES_PERMIT}`, DESK)).body.grant;
      expect(g.changes?.at(-1)).toMatchObject({ action: 'changeVehicle', from: '2026-12-10', by: INES });
      // Saving the same vehicles again changes nothing.
      await call('PUT', '/api/me/vehicles', INES, { vehicles: [{ plate: 'VD 999 001', kind: 'ev' }] });
      expect((await call<{ grant: Grant }>('GET', `/api/grants/${INES_PERMIT}`, DESK)).body.grant.changes).toHaveLength(g.changes!.length);
    });

    it('the desk changes an address for someone, approved at once (applied now when the move date has come)', async () => {
      const call = await open();
      const noPoint = await call('POST', `/api/desk/people/${ANNE}/address`, DESK, { address: 'Rue du Lac 3', postcode: '1110', town: 'Morges', effectiveOn: '2027-01-01', location: { lat: 1, lon: 1 } });
      expect(noPoint.status).toBe(400);
      const a = await call<AddressChangeRequest>('POST', `/api/desk/people/${ANNE}/address`, DESK, { address: 'Rue du Lac 3', postcode: '1110', town: 'Morges', effectiveOn: '2026-12-09', location: { lat: 46.51, lon: 6.5 } });
      expect(a.status).toBe(200);
      expect(a.body).toMatchObject({ status: 'approved', decidedBy: DESK, requested: { town: 'Morges' }, appliedOn: '2026-12-09' });
      const p = (await call<{ employee: { home: { town: string } } }>('GET', `/api/desk/people/${ANNE}`, DESK)).body;
      expect(p.employee.home.town).toBe('Morges');
      expect((await call('POST', `/api/desk/people/${ANNE}/address`, HR, { address: 'x', postcode: '1', town: 'y', effectiveOn: '2027-01-01' })).status).toBe(403);
    });
  });
}
