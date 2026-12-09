/**
 * Carpool end to end (T3, usability run 1 A7-01..05 and B2-04): the partner sees an invitation
 * and answers it, the requester reminds, the desk cannot confirm for a partner, and a confirmed
 * crew shares one space at a split price while each member's own permit ends.
 */
import { describe, expect, it } from 'vitest';
import type { CarpoolInvitation, MyOffer } from '@pareto/parking/contract';
import type { Grant, ParkingRequest } from '@pareto/parking/types';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';
const SOFIA = 'E-0005';
const LEO = 'E-0006';

function client() {
  const app = createApp(fx);
  return async <T = any>(method: string, path: string, user: string = DESK, body?: unknown): Promise<{ status: number; body: T }> => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    return { status: res.status, body: ((res.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text) as T };
  };
}

const sofiaRequest = async (call: ReturnType<typeof client>) => (await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', SOFIA)).body.map((x) => x.request).find((r) => r.offerId === 'carpool' && r.status === 'needsCheck')!;

describe('A7-04: anyone can ask for a carpool space', () => {
  it('shows the carpool offer as eligible to colleagues without a crew yet', async () => {
    const call = client();
    for (const emp of ['E-0007', 'E-0012', 'E-0025']) {
      const offers = (await call<MyOffer[]>('GET', '/api/me/offers', emp)).body;
      const carpool = offers.find((o) => o.offer.id === 'carpool');
      if (!carpool) continue;
      expect(carpool.status, emp).not.toBe('notEligible');
      expect(carpool.reasons).toEqual([]);
    }
  });

  it('needs at least one partner, each listed once, within the crew size', async () => {
    const call = client();
    expect((await call('POST', '/api/me/requests', 'E-0100', { offerId: 'carpool' })).status).toBe(400);
    expect((await call('POST', '/api/me/requests', 'E-0100', { offerId: 'carpool', carpoolPartnerIds: ['E-0101', 'E-0101'] })).status).toBe(400);
    expect((await call('POST', '/api/me/requests', 'E-0100', { offerId: 'carpool', carpoolPartnerIds: ['E-0100'] })).status).toBe(400);
    expect((await call('POST', '/api/me/requests', 'E-0100', { offerId: 'carpool', carpoolPartnerIds: ['E-0101', 'E-0102', 'E-0103', 'E-0104'] })).status).toBe(400);
    const ok = await call<ParkingRequest>('POST', '/api/me/requests', 'E-0100', { offerId: 'carpool', carpoolPartnerIds: ['E-0101', 'E-0102'] });
    expect(ok.body).toMatchObject({ status: 'needsCheck', inbox: ['carpoolPartner'] });
  });
});

describe('A7-02: the partner sees the invitation', () => {
  it('lists Sofia’s request for Léo with her name, the car park, the period, his share and what he gives up', async () => {
    const call = client();
    const inv = (await call<CarpoolInvitation[]>('GET', '/api/me/carpool-invitations', LEO)).body;
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ from: { employeeId: SOFIA, name: 'Sofia Martins' }, carParkId: 'lhq-garage', period: { from: '2027-01-01', to: '2027-12-31' }, status: 'pending', requestStatus: 'needsCheck', priceShareChf: 27.5 });
    // Privacy: nothing else of Sofia's request (plate, declared fields, history).
    expect(Object.keys(inv[0]!).sort()).toEqual(['carParkId', 'from', 'givesUp', 'invitedAt', 'offer', 'period', 'priceShareChf', 'requestId', 'requestStatus', 'status']);
    expect((await call<CarpoolInvitation[]>('GET', '/api/me/carpool-invitations', SOFIA)).body).toEqual([]);
  });

  it('tells a partner who holds a permit that it ends the day before the carpool starts', async () => {
    const call = client();
    const r = await call<ParkingRequest>('POST', '/api/me/requests', 'E-0007', { offerId: 'carpool', carpoolPartnerIds: ['E-0001'], period: { from: '2026-12-14', to: '2026-12-31' } });
    expect(r.status).toBe(200);
    const holds = (await call<Grant[]>('GET', '/api/me/grants', 'E-0001')).body.find((g) => g.kind === 'permit' && !g.endedOn && g.from <= '2026-12-14' && g.to >= '2026-12-14');
    expect(holds).toBeDefined();
    const inv = (await call<CarpoolInvitation[]>('GET', '/api/me/carpool-invitations', 'E-0001')).body.find((i) => i.requestId === r.body.id)!;
    expect(inv.givesUp).toEqual([expect.objectContaining({ grantId: holds!.id, endsOn: '2026-12-13' })]);
  });
});

describe('A7-03: confirming grants one shared space at a split price', () => {
  it('grants the crew one space, each pays half, and both see it', async () => {
    const call = client();
    const sofia = await sofiaRequest(call);
    const seen = await call<ParkingRequest>('POST', `/api/me/requests/${sofia.id}/confirm-carpool`, LEO);
    expect(seen.status).toBe(200);
    expect(seen.body.status).toBe('granted');
    expect(seen.body.plate).toBeUndefined();
    const all = (await call<Grant[]>('GET', '/api/me/grants', SOFIA)).body;
    const shared = all.filter((g) => g.kind === 'carpoolPermit' && g.requestId === sofia.id);
    expect(shared).toHaveLength(1);
    expect(shared[0]!.crew).toEqual([SOFIA, LEO]);
    expect(shared[0]!.crewShares).toEqual([{ employeeId: SOFIA, priceShareChf: 27.5 }, { employeeId: LEO, priceShareChf: 27.5 }]);
    // Léo holds the same grant; his invitation now says granted.
    expect((await call<Grant[]>('GET', '/api/me/grants', LEO)).body.some((g) => g.id === shared[0]!.id)).toBe(true);
    const inv = (await call<CarpoolInvitation[]>('GET', '/api/me/carpool-invitations', LEO)).body[0]!;
    expect(inv).toMatchObject({ status: 'confirmed', requestStatus: 'granted', givesUp: [] });
    const mine = (await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', SOFIA)).body.find((x) => x.request.id === sofia.id)!.request;
    expect(mine.decision!.sentence.en).toBe('Granted: one space shared by 2, CHF 27.50 a month each.');
  });

  it('ends a partner’s permit the day before a mid-year carpool starts', async () => {
    const call = client();
    const before = (await call<Grant[]>('GET', '/api/me/grants', 'E-0001')).body.find((g) => g.kind === 'permit' && !g.endedOn && g.from <= '2026-12-14' && g.to >= '2026-12-14');
    expect(before).toBeDefined();
    const r = await call<ParkingRequest>('POST', '/api/me/requests', 'E-0007', { offerId: 'carpool', carpoolPartnerIds: ['E-0001'], period: { from: '2026-12-14', to: '2026-12-31' } });
    const ok = await call<ParkingRequest>('POST', `/api/me/requests/${r.body.id}/confirm-carpool`, 'E-0001');
    expect(ok.body.status).toBe('granted');
    const after = (await call<Grant[]>('GET', '/api/me/grants', 'E-0001')).body.find((g) => g.id === before!.id)!;
    expect(after.endedOn).toBe('2026-12-13');
  });
});

describe('declining', () => {
  it('refuses a crew of two when the partner declines, and says so to both', async () => {
    const call = client();
    const sofia = await sofiaRequest(call);
    const no = await call<ParkingRequest>('POST', `/api/me/requests/${sofia.id}/decline-carpool`, LEO);
    expect(no.status).toBe(200);
    expect(no.body.status).toBe('refused');
    const inv = (await call<CarpoolInvitation[]>('GET', '/api/me/carpool-invitations', LEO)).body[0]!;
    expect(inv).toMatchObject({ status: 'declined', requestStatus: 'refused' });
    const mine = (await call<{ request: ParkingRequest }[]>('GET', '/api/me/requests', SOFIA)).body.find((x) => x.request.id === sofia.id)!.request;
    expect(mine.decision!.sentence.en).toMatch(/^No carpool space: a partner declined/);
    expect(mine.inbox).toEqual([]);
    // Too late to confirm now; Sofia can ask again with someone else.
    expect((await call('POST', `/api/me/requests/${sofia.id}/confirm-carpool`, LEO)).status).toBe(409);
    expect((await call('POST', '/api/me/requests', SOFIA, { offerId: 'carpool', carpoolPartnerIds: ['E-0012'] })).status).toBe(200);
  });

  it('lets a crew of three go on without the one who declined', async () => {
    const call = client();
    const r = await call<ParkingRequest>('POST', '/api/me/requests', 'E-0100', { offerId: 'carpool', carpoolPartnerIds: ['E-0101', 'E-0102'] });
    await call('POST', `/api/me/requests/${r.body.id}/decline-carpool`, 'E-0102');
    const ok = await call<ParkingRequest>('POST', `/api/me/requests/${r.body.id}/confirm-carpool`, 'E-0101');
    expect(ok.body.status).toBe('granted');
    const g = (await call<Grant[]>('GET', '/api/me/grants', 'E-0100')).body.find((x) => x.requestId === r.body.id)!;
    expect(g.crew).toEqual(['E-0100', 'E-0101']);
  });

  it('shows a withdrawn request as withdrawn and refuses answers to it', async () => {
    const call = client();
    const sofia = await sofiaRequest(call);
    expect((await call('POST', `/api/me/requests/${sofia.id}/cancel`, SOFIA)).status).toBe(200);
    expect((await call<CarpoolInvitation[]>('GET', '/api/me/carpool-invitations', LEO)).body[0]!.status).toBe('withdrawn');
    expect((await call('POST', `/api/me/requests/${sofia.id}/confirm-carpool`, LEO)).status).toBe(409);
  });
});

describe('A7-01: reminders', () => {
  it('lets the requester remind once a day, and nobody else', async () => {
    const call = client();
    const sofia = await sofiaRequest(call);
    expect((await call('POST', `/api/me/requests/${sofia.id}/remind-carpool`, LEO)).status).toBe(404);
    const first = await call<ParkingRequest>('POST', `/api/me/requests/${sofia.id}/remind-carpool`, SOFIA);
    expect(first.status).toBe(200);
    expect(first.body.carpool!.partners[0]!.remindedAt).toBeDefined();
    expect(first.body.history.at(-1)).toMatchObject({ kind: 'reminded', by: SOFIA });
    expect((await call('POST', `/api/me/requests/${sofia.id}/remind-carpool`, SOFIA)).status).toBe(429);
    await call('POST', '/api/demo/clock', DESK, { now: '2026-12-10T16:00:00+01:00' });
    expect((await call('POST', `/api/me/requests/${sofia.id}/remind-carpool`, SOFIA)).status).toBe(200);
  });
});

describe('B2-04: the desk cannot confirm for a partner', () => {
  it('rejects a grant while a partner has not answered', async () => {
    const call = client();
    const sofia = await sofiaRequest(call);
    const out = await call<{ updated: ParkingRequest[]; rejected: { requestId: string; why: string }[] }>('POST', '/api/desk/decide', DESK, { requestIds: [sofia.id], decision: 'grant' });
    expect(out.body.updated).toEqual([]);
    expect(out.body.rejected[0]!.why).toMatch(/only they can confirm/);
    const still = (await call<{ request: ParkingRequest }>('GET', `/api/requests/${sofia.id}`)).body.request;
    expect(still.carpool!.partners[0]!.confirmed).toBe(false);
  });
});
