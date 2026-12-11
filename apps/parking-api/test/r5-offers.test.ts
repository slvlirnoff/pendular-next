/** R5 (run 5 N-04): a space the desk offers grants it when accepted, a declined one goes back to the desk. API and mock. */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type Inbox, type RequestDetail } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Grant, Notification, RequestMessage } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const CAMILLE = 'E-0004';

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
  return async (method, url, user, body) => {
    const res = await m.handle({ method, url, headers: { 'X-Demo-User': user }, body });
    return { status: res.status, body: res.body as any };
  };
}

async function dayAsk(call: Call): Promise<string> {
  const r = await call<{ id: string }>('POST', '/api/me/requests', CAMILLE, { offerId: 'occasional', dates: ['2026-12-11'], declared: {} });
  expect(r.status).toBe(200);
  return r.body.id;
}

for (const [name, open] of [['API', real], ['mock', mock]] as const) {
  describe(`R5 offered space (${name})`, () => {
    it('an offered period on a day request is granted as its working days, on the offered car park, with a payroll line', async () => {
      const call = await open();
      const id = await dayAsk(call);
      const o = await call<RequestMessage>('POST', `/api/requests/${id}/messages`, DESK, { kind: 'offerSpace', body: '', proposal: { carParkId: 'centre-public', period: { from: '2026-12-14', to: '2026-12-18' } } });
      expect(o.status).toBe(200);
      // The news names the place and the days, and comes from the desk.
      const news = await call<{ items: Notification[] }>('GET', '/api/me/notifications', CAMILLE);
      const n = news.body.items.find((x) => x.requestId === id)!;
      expect(n.from ?? 'desk').toBe('desk');
      expect(n.body.en).toContain('Parking du Centre (public)');
      expect(n.body.en).toMatch(/14 Dec.*18 Dec/);

      const fees = async () => Number(JSON.stringify((await call<any>('GET', '/api/payroll/2026-12', 'desk-hr')).body).match(new RegExp(`"employeeId":"${CAMILLE}"[^}]*"kind":"occasionalFee"[^}]*"chf":(-?[\\d.]+)`))?.[1] ?? 0);
      const before = name === 'API' ? await fees() : 0;
      const a = await call<RequestMessage>('POST', `/api/requests/${id}/messages/${o.body.id}/answer`, CAMILLE, { answer: 'accepted' });
      expect(a.status).toBe(200);
      const grants = await call<Grant[]>('GET', '/api/me/grants', CAMILLE);
      const g = grants.body.find((x) => x.requestId === id)!;
      expect(g).toMatchObject({ kind: 'days', carParkId: 'centre-public', dates: ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'] });
      const d = await call<RequestDetail>('GET', `/api/requests/${id}`, DESK);
      expect(d.body.request.status).toBe('granted');
      expect(d.body.request.dates).toEqual(g.dates);
      expect(d.body.request.period).toBeUndefined();
      if (name === 'API') {
        // Five more days at CHF 8 on her December line.
        expect(await fees()).toBe(before - 40);
      }
    });

    it('a car park at the other site can be offered: the offer says other site, and accepting grants it there', async () => {
      const call = await open();
      const id = await dayAsk(call);
      const o = await call<RequestMessage>('POST', `/api/requests/${id}/messages`, DESK, { kind: 'offerSpace', body: '', proposal: { carParkId: 'renens-lot', dates: ['2026-12-14'], otherSite: 'forged' } });
      expect(o.status).toBe(200);
      expect(o.body.proposal).toMatchObject({ carParkId: 'renens-lot', otherSite: 'Renens' });
      const news = await call<{ items: Notification[] }>('GET', '/api/me/notifications', CAMILLE);
      expect(news.body.items.find((x) => x.requestId === id)!.body.en).toContain('Renens surface lot (other site: Renens)');
      expect((await call('POST', `/api/requests/${id}/messages/${o.body.id}/answer`, CAMILLE, { answer: 'accepted' })).status).toBe(200);
      const g = (await call<Grant[]>('GET', '/api/me/grants', CAMILLE)).body.find((x) => x.requestId === id)!;
      expect(g).toMatchObject({ kind: 'days', carParkId: 'renens-lot', dates: ['2026-12-14'] });
    });

    it('a space at her own site carries no other-site mark', async () => {
      const call = await open();
      const id = await dayAsk(call);
      const o = await call<RequestMessage>('POST', `/api/requests/${id}/messages`, DESK, { kind: 'offerSpace', body: '', proposal: { carParkId: 'centre-public', dates: ['2026-12-14'], otherSite: 'forged' } });
      expect(o.status).toBe(200);
      expect(o.body.proposal?.otherSite).toBeUndefined();
    });

    it('a declined offer puts the request back on the desk list until the desk writes again', async () => {
      const call = await open();
      const id = await dayAsk(call);
      const o = await call<RequestMessage>('POST', `/api/requests/${id}/messages`, DESK, { kind: 'offerSpace', body: '', proposal: { carParkId: 'centre-public', dates: ['2026-12-14'] } });
      expect((await call('POST', `/api/requests/${id}/messages/${o.body.id}/answer`, CAMILLE, { answer: 'declined' })).status).toBe(200);
      const inbox = await call<Inbox>('GET', '/api/desk/inbox', DESK);
      const row = inbox.body.items.find((i) => i.requestId === id)!;
      expect(row).toBeDefined();
      expect(row.whyText).toMatchObject({ key: 'inbox.why.declinedOffer', params: { name: 'Camille' } });
      expect((await call('GET', `/api/requests/${id}/messages`, DESK)).body.waitingOn).toBe('desk');
      await call('POST', `/api/requests/${id}/messages`, DESK, { kind: 'text', body: 'I will look for another day.' });
      expect((await call('GET', `/api/requests/${id}/messages`, DESK)).body.waitingOn).toBe(null);
    });
  });
}

for (const [name, open] of [['API', real], ['mock', mock]] as const) {
  describe(`R5 N-12 search finds pool vehicles (${name})`, () => {
    it('by plate, with or without spaces, and by name', async () => {
      const call = await open();
      const byPlate = (await call('GET', `/api/desk/search?q=${encodeURIComponent('VD 512 344')}`, DESK)).body;
      expect(byPlate.vehicles[0]).toMatchObject({ vehicleId: 'FV-01', plate: 'VD 512 344' });
      const digits = (await call('GET', '/api/desk/search?q=512344', DESK)).body;
      expect(digits.vehicles.map((v: any) => v.vehicleId)).toContain('FV-01');
      const byName = (await call('GET', '/api/desk/search?q=zoe', 'desk-fleet')).body;
      expect(byName.vehicles.map((v: any) => v.vehicleId)).toContain('FV-02');
    });
  });
}
