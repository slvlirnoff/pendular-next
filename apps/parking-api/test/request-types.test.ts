/**
 * JM task 2 (Cyprien 15 Dec 2026): the business and operations request types, the same in the API and mock mode.
 * A work day is a day of the car park's day offer, outside the monthly days and charged to a cost centre; a new place,
 * a taxi and another request go to the desk; a taxi is booked by reception, then its fare is entered.
 */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { seedFileOf } from '../src/seed.js';

const fx = loadFixtures();
type Res = { status: number; body: any };
type Call = (path: string, user?: string, method?: string, body?: unknown) => Promise<Res>;

const real = (): Call => {
  const app = createApp(fx);
  return async (path, user = 'E-0030', method = 'GET', body) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : text };
  };
};
const mock = (): Call => {
  const api = createFixtureApi(fx, { seed: seedFileOf(fx) });
  return async (url, user = 'E-0030', method = 'GET', body) => {
    const r = await api.handle({ method, url, headers: { 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, body });
    return { status: r.status, body: r.body };
  };
};

const DESK = 'desk-mobility';
const days = ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23'];

describe.each([
  ['API', real],
  ['mock', mock],
])('request types (%s)', (_name, make) => {
  it('a work day is outside the monthly days and says so on its bookings', async () => {
    const call = make();
    expect((await call('/api/me/requests', 'E-0030', 'POST', { offerId: 'work-day', carParkId: 'renens-lot', dates: ['2026-12-14'], part: 'full', work: { costCentre: '' } })).status).toBe(400);
    // Ten days, more than the 8 a month of the day offer: none goes to the desk as over quota.
    const res = await call('/api/me/requests', 'E-0030', 'POST', { offerId: 'work-day', carParkId: 'renens-lot', dates: days, part: 'full', work: { reason: 'Customer workshop', costCentre: 'CC-510' } });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body.work).toMatchObject({ costCentre: 'CC-510', reason: 'Customer workshop' });
    const reqs = (await call('/api/desk/requests?employeeId=E-0030&state=all&days=1', DESK)).body.rows as { id: string; reasons: string[]; category?: string }[];
    expect(reqs.some((r) => r.reasons.includes('quota'))).toBe(false);
    const work = (await call('/api/desk/requests?category=business&state=all', DESK)).body.rows as { id: string; category?: string }[];
    expect(work.map((r) => r.id)).toContain(res.body.id);
    expect(work.every((r) => r.category === 'business')).toBe(true);
    const commute = (await call('/api/desk/requests?category=commute&state=all&days=1', DESK)).body.rows as { id: string }[];
    expect(commute.map((r) => r.id)).not.toContain(res.body.id);
  });

  it('a new place: the desk adds it to the company places', async () => {
    const call = make();
    expect((await call('/api/me/requests', 'E-0030', 'POST', { offerId: 'new-place', placeAsk: { name: 'Client Nyon', kind: 'customer', address: 'Rue de la Gare 1', town: 'Nyon' } })).status).toBe(400);
    const r = await call('/api/me/requests', 'E-0030', 'POST', { offerId: 'new-place', placeAsk: { name: 'Client Nyon', kind: 'customer', address: 'Rue de la Gare 1', town: 'Nyon', costCentre: 'CC-510', location: { lat: 46.383, lon: 6.239 } } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'needsCheck', inbox: ['manualProcess'] });
    const d = await call('/api/desk/decide', DESK, 'POST', { requestIds: [r.body.id], decision: 'grant' });
    expect(d.body.rejected).toEqual([]);
    const placeId = d.body.updated[0].placeAsk.placeId as string;
    expect(placeId).toBeTruthy();
    expect(d.body.updated[0].status).toBe('granted');
    const list = ((await call('/api/desk/places', DESK)).body as { place: { id: string } }[]).map((x) => x.place);
    expect(list.find((p) => p.id === placeId)).toMatchObject({ costCentre: 'CC-510', requestId: r.body.id });
    // No point from the ask: the desk gives one (the API also tries its geocoder); never a place at 0, 0.
    const r2 = await call('/api/me/requests', 'E-0030', 'POST', { offerId: 'new-place', placeAsk: { name: 'Fournisseur X', kind: 'supplier', address: 'Nowhere 999', town: 'Zzz', costCentre: 'CC-510' } });
    const d2 = await call('/api/desk/decide', DESK, 'POST', { requestIds: [r2.body.id], decision: 'grant', location: { lat: 46.38, lon: 6.24 } });
    expect(d2.body.rejected).toEqual([]);
    const p2 = ((await call('/api/desk/places', DESK)).body as { place: { id: string; location: { lat: number } } }[]).map((x) => x.place).find((p) => p.id === d2.body.updated[0].placeAsk.placeId);
    expect(p2?.location.lat).toBe(46.38);
  });

  it('a taxi: reception books it, then enters the fare, which goes to the cost centre', async () => {
    const call = make();
    const ask = { offerId: 'taxi', taxi: { guest: 'Mr Guest', pickUp: { label: 'Lausanne station' }, at: '2026-12-10T09:00:00+01:00', dropOff: { label: 'Lausanne HQ' }, costCentre: 'CC-510' } };
    expect((await call('/api/me/requests', 'E-0030', 'POST', { ...ask, taxi: { ...ask.taxi, at: '2026-12-01T09:00:00+01:00' } })).status).toBe(400);
    const r = await call('/api/me/requests', 'E-0030', 'POST', ask);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: 'needsCheck', inbox: ['taxiToBook'] });
    expect((await call('/api/desk/decide', DESK, 'POST', { requestIds: [r.body.id], decision: 'grant' })).body.rejected).toHaveLength(1);
    // Reception does not decide requests; it has its own taxi list.
    expect((await call('/api/desk/decide', 'desk-reception', 'POST', { requestIds: [r.body.id], decision: 'taxiBooked', taxi: { company: 'X' } })).status).toBe(403);
    const list = (await call('/api/reception/taxis', 'desk-reception')).body as { requestId: string; state: string; host: { name: string } }[];
    expect(list.find((x) => x.requestId === r.body.id)).toMatchObject({ state: 'asked' });
    expect((await call(`/api/reception/taxis/${r.body.id}`, 'desk-reception', 'POST', { action: 'taxiDone', costChf: 40 })).status).toBe(409);
    expect((await call('/api/desk/decide', DESK, 'POST', { requestIds: [r.body.id], decision: 'taxiDone', costChf: 40 })).body.rejected).toHaveLength(1);
    expect((await call(`/api/reception/taxis/${r.body.id}`, 'desk-reception', 'POST', { action: 'taxiBooked' })).status).toBe(400);
    const booked = await call(`/api/reception/taxis/${r.body.id}`, 'desk-reception', 'POST', { action: 'taxiBooked', taxi: { company: 'Taxi Lausanne', reference: 'T-77' } });
    expect(booked.status, JSON.stringify(booked.body)).toBe(200);
    expect(booked.body).toMatchObject({ status: 'granted', inbox: ['taxiCost'], taxi: { booking: { company: 'Taxi Lausanne', reference: 'T-77' } } });
    // The mobility desk can enter the fare from its to-do list too.
    expect((await call('/api/desk/decide', DESK, 'POST', { requestIds: [r.body.id], decision: 'taxiDone' })).body.rejected).toHaveLength(1);
    const done = await call('/api/desk/decide', DESK, 'POST', { requestIds: [r.body.id], decision: 'taxiDone', costChf: 42.5 });
    expect(done.body.rejected, JSON.stringify(done.body)).toEqual([]);
    expect(done.body.updated[0]).toMatchObject({ inbox: [], taxi: { costChf: 42.5 } });
    expect((await call('/api/reception/taxis', 'desk-reception')).body.map((x: { requestId: string }) => x.requestId)).not.toContain(r.body.id);
    const fin = (await call('/api/finance?month=2026-12', 'desk-finance')).body;
    const row = (fin.byCostCentre as { costCentre: string; requests?: { month: number } }[]).find((x) => x.costCentre === 'CC-510');
    // Paid out by the company: negative, like the other costs on the finance page.
    expect(row?.requests?.month).toBeCloseTo(-42.5);
  });

  it('another request: the desk approves it with its cost', async () => {
    const call = make();
    expect((await call('/api/me/requests', 'E-0030', 'POST', { offerId: 'other-business', generic: { note: 'Hotel' } })).status).toBe(400);
    const r = await call('/api/me/requests', 'E-0030', 'POST', { offerId: 'other-business', generic: { dates: ['2026-12-16'], place: 'Bern', estimatedChf: 180, costCentre: 'CC-510', note: 'Hotel for the fair' } });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = await call('/api/desk/decide', DESK, 'POST', { requestIds: [r.body.id], decision: 'grant', costChf: 165 });
    expect(d.body.updated[0]).toMatchObject({ status: 'granted', generic: { costChf: 165, costCentre: 'CC-510' } });
  });
});
