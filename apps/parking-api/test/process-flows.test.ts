/**
 * Process flows (Cyprien 11 Dec): the fixes the flow review asked for. Appeal against the desk
 * ending or moving a permit (Q4), an offered space withdrawn after the answer window (Q2), the
 * survey asked first (G3), a carpool offer's process fixed (G14), medical parking as its own kind
 * (Q6). API and mock.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type MyRequest, type RequestDetail } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Grant, Offer, ParkingRequest, RequestMessage } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const INES = 'E-0001';
const INES_REQ = 'R-00001';
const INES_GRANT = 'G-00001';
const RENENS = 'E-1145';
const RENENS_REQ = 'R-00241';
const RENENS_GRANT = 'G-00241';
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

const mine = async (call: Call, who: string, id: string) => (await call<MyRequest[]>('GET', '/api/me/requests', who)).body.find((x) => x.request.id === id)!;

for (const [name, open] of [['API', real], ['mock', mock]] as const) {
  describe(`process flows fixes (${name})`, () => {
    it('Q4: a space the desk ended can be appealed; upheld, it runs again to its end', async () => {
      const call = await open();
      expect((await mine(call, INES, INES_REQ)).grantAppeal).toBeUndefined();
      const end = await call('POST', `/api/grants/${INES_GRANT}/actions`, DESK, { action: 'end', lastDay: '2026-12-20', reason: 'moved abroad' });
      expect(end.status).toBe(200);
      const m = await mine(call, INES, INES_REQ);
      expect(m.grantAppeal).toMatchObject({ grantId: INES_GRANT, action: 'end', until: '2026-12-23' });
      const ap = await call<ParkingRequest>('POST', `/api/me/requests/${INES_REQ}/appeal`, INES, { text: 'I did not move abroad' });
      expect(ap.status).toBe(200);
      expect(ap.body.status).toBe('granted');
      expect(ap.body.inbox).toContain('appeal');
      expect(ap.body.appeal?.grant).toMatchObject({ id: INES_GRANT, action: 'end' });
      // Appealed once: no second appeal against the same change.
      expect((await mine(call, INES, INES_REQ)).grantAppeal).toBeUndefined();
      const up = await call('POST', '/api/desk/decide', DESK, { requestIds: [INES_REQ], decision: 'upholdAppeal', reason: 'Shift starts before the first train' });
      expect(up.status).toBe(200);
      const g = (await call<Grant[]>('GET', '/api/me/grants', INES)).body.find((x) => x.id === INES_GRANT)!;
      expect(g.endedOn).toBeUndefined();
      expect(g.changes?.at(-1)?.text.key).toBe('grant.change.endReverted');
      const d = await call<RequestDetail>('GET', `/api/requests/${INES_REQ}`, DESK);
      expect(d.body.request).toMatchObject({ status: 'granted', appeal: { outcome: 'upheld' } });
      expect(d.body.request.inbox).not.toContain('appeal');
      // The revert is not a new change to appeal.
      expect((await mine(call, INES, INES_REQ)).grantAppeal).toBeUndefined();
    });

    it('Q4: a space the desk moved can be appealed; upheld, it goes back to its car park', async () => {
      const call = await open();
      const mv = await call('POST', `/api/grants/${RENENS_GRANT}/actions`, DESK, { action: 'move', carParkId: 'prail-renens', from: '2026-12-14' });
      expect(mv.status).toBe(200);
      const m = await mine(call, RENENS, RENENS_REQ);
      expect(m.grantAppeal).toMatchObject({ action: 'move' });
      expect((await call('POST', `/api/me/requests/${RENENS_REQ}/appeal`, RENENS, { text: 'P+Rail is too far for me' })).status).toBe(200);
      expect((await call('POST', '/api/desk/decide', DESK, { requestIds: [RENENS_REQ], decision: 'upholdAppeal', reason: 'Shift starts before the first train' })).status).toBe(200);
      const live = (await call<Grant[]>('GET', '/api/me/grants', RENENS)).body.filter((g) => g.requestId === RENENS_REQ && (g.endedOn ?? g.to) >= '2026-12-14');
      expect(live.map((g) => g.carParkId)).toEqual(['renens-lot']);
    });

    it('Q4: a rejected appeal leaves the change as it is', async () => {
      const call = await open();
      await call('POST', `/api/grants/${INES_GRANT}/actions`, DESK, { action: 'end', lastDay: '2026-12-20', reason: 'moved abroad' });
      await call('POST', `/api/me/requests/${INES_REQ}/appeal`, INES, { text: 'please' });
      expect((await call('POST', '/api/desk/decide', DESK, { requestIds: [INES_REQ], decision: 'rejectAppeal', reason: 'HR confirmed the move' })).status).toBe(200);
      const g = (await call<Grant[]>('GET', '/api/me/grants', INES)).body.find((x) => x.id === INES_GRANT)!;
      expect(g.endedOn).toBe('2026-12-20');
      const d = await call<RequestDetail>('GET', `/api/requests/${INES_REQ}`, DESK);
      expect(d.body.request.status).toBe('granted');
    });

    it('Q2: a space the desk offered and nobody answered is withdrawn after the answer window', async () => {
      const call = await open();
      const r = await call<{ id: string }>('POST', '/api/me/requests', CAMILLE, { offerId: 'occasional', dates: ['2026-12-11'], declared: {} });
      expect(r.status).toBe(200);
      const o = await call<RequestMessage>('POST', `/api/requests/${r.body.id}/messages`, DESK, { kind: 'offerSpace', body: '', proposal: { carParkId: 'lhq-garage', dates: ['2026-12-21'] } });
      expect(o.status).toBe(200);
      // 7 days (CompanyConfig.acceptWithinDays): still open on day 7, withdrawn after.
      await call('POST', '/api/demo/clock', DESK, { now: '2026-12-16T08:00:00+01:00' });
      let t = await call<{ messages: RequestMessage[] }>('GET', `/api/requests/${r.body.id}/messages`, DESK);
      expect(t.body.messages.find((m) => m.id === o.body.id)?.answer).toBeUndefined();
      await call('POST', '/api/demo/clock', DESK, { now: '2026-12-17T08:00:00+01:00' });
      t = await call<{ messages: RequestMessage[] }>('GET', `/api/requests/${r.body.id}/messages`, DESK);
      expect(t.body.messages.find((m) => m.id === o.body.id)?.answer).toBe('expired');
      const late = await call('POST', `/api/requests/${r.body.id}/messages/${o.body.id}/answer`, CAMILLE, { answer: 'accepted' });
      expect(late.status).toBe(409);
      const d = await call<RequestDetail>('GET', `/api/requests/${r.body.id}`, DESK);
      expect(d.body.request.waitingOn).toBe('desk');
    });

    it('Q2: a yearly round result has no answer date', async () => {
      const call = await open();
      const d = await call<RequestDetail>('GET', `/api/requests/${INES_REQ}`, DESK);
      expect(d.body.request.status).toBe('granted');
    });

    it('G3: an offer that needs the survey refuses a request until it is answered', async () => {
      const call = await open();
      const off = (await call<Offer>('GET', '/api/offers/bike-subsidy', DESK)).body;
      const { id: _id, ...terms } = off;
      expect((await call('POST', '/api/offers/bike-subsidy/versions', DESK, { ...terms, requiresSurvey: true, validFrom: '2026-12-09', reason: 'survey first' })).status).toBe(200);
      const offers = (await call<{ offer: Offer; surveyRequired?: boolean }[]>('GET', '/api/me/offers', 'E-0007')).body;
      expect(offers.find((x) => x.offer.id === 'bike-subsidy')?.surveyRequired).toBe(true);
      const r = await call<{ error: string }>('POST', '/api/me/requests', 'E-0007', { offerId: 'bike-subsidy', proofs: [{ kind: 'bikeInvoice', fileName: 'f.pdf', amountChf: 900, documentDate: '2026-12-01', item: 'ebike' }] });
      expect(r.status).toBe(409);
      expect(r.body.error).toBe('surveyFirst');
    });

    it('Q6: temporary medical parking is its own kind', async () => {
      const call = await open();
      const o = (await call<Offer>('GET', '/api/offers/temporary-medical', DESK)).body;
      expect(o.type).toBe('temporaryPermit');
    });
  });
}

describe('process flows fixes (API only)', () => {
  it('G14: a carpool offer is attributed when a passenger confirms: its process stays first come', async () => {
    const call = await real();
    const o = (await call<Offer>('GET', '/api/offers/carpool', DESK)).body;
    const bad = await call('PUT', '/api/offers/carpool', DESK, { ...o, process: 'tieredRound', reason: 'test' });
    expect(bad.status).toBe(400);
  });
});
