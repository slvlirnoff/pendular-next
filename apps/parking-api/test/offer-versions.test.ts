/** T7: saving an offer that has requests makes a new version; requests, grants and bookings keep theirs. */
import { describe, expect, it } from 'vitest';
import { createFixtureApi, type OfferVersionInfo, type OffersView } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Booking, Offer } from '@pareto/parking/types';
import { offerChanges } from '@pareto/parking';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DESK = 'desk-mobility';

async function api() {
  const p = await openApp(fx);
  const call = async <T = any>(method: string, path: string, user: string, body?: unknown) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
  return { svc: p.service, call };
}

const versionsOf = (v: OffersView, id: string): OfferVersionInfo[] => (v.versions ?? []).filter((x) => x.offerId === id);

describe('T7: offer versions', () => {
  it('offerChanges names the fields that differ, ignoring key order and empty lists', () => {
    const o = fx.company.offers.find((x) => x.id === 'occasional') as Offer;
    expect(offerChanges(o, { ...o })).toEqual([]);
    expect(offerChanges(o, { ...o, price: { ...o.price!, chf: 10 } })).toEqual(['price']);
    expect(offerChanges(o, { ...o, name: { ...o.name, en: 'Day parking' }, active: false })).toEqual(['active', 'name']);
  });

  it('a price change on an offer with requests is refused in place; a text fix is kept in place and noted', async () => {
    const { svc, call } = await api();
    const occ = svc.offer('occasional');
    const put = await call<{ error: string; message: string }>('PUT', '/api/offers/occasional', DESK, { ...occ, price: { ...occ.price!, chf: 10 } });
    expect(put.status).toBe(409);
    expect(put.body.error).toBe('versionNeeded');
    expect(put.body.message).toContain('price');
    expect(svc.offer('occasional').price!.chf).toBe(8);

    const fix = await call<Offer>('PUT', '/api/offers/occasional', DESK, { ...occ, description: { ...occ.description, en: 'A day when you need the car.' } });
    expect(fix.status).toBe(200);
    expect(svc.offer('occasional').version ?? 1).toBe(1);
    const v = versionsOf((await call<OffersView>('GET', '/api/offers', DESK)).body, 'occasional');
    expect(v).toHaveLength(1);
    expect(v[0]!.textFixes?.[0]).toMatchObject({ by: DESK, fields: ['description'] });
  });

  it('an offer nobody asked for yet is still edited in place', async () => {
    const { call } = await api();
    const made = await call<Offer>('POST', '/api/offers', DESK, { type: 'occasional', process: 'firstCome', name: { fr: 'Essai' }, siteIds: ['lausanne-hq'], active: true, price: { unit: 'day', chf: 5 } });
    const put = await call<Offer>('PUT', `/api/offers/${made.body.id}`, DESK, { ...made.body, price: { unit: 'day', chf: 6 } });
    expect(put.status).toBe(200);
    expect(put.body.price!.chf).toBe(6);
  });

  it('a version from today: old days keep their price, new requests take the new one', async () => {
    const { svc, call } = await api();
    const month = '2026-12';
    const before = svc.ledger(month).filter((l) => l.kind === 'occasionalFee');
    const total = (ls: typeof before) => Math.round(ls.reduce((a, l) => a + l.chf, 0) * 100) / 100;
    expect(before.length).toBeGreaterThan(0);

    const occ = svc.offer('occasional');
    const res = await call<Offer>('POST', '/api/offers/occasional/versions', DESK, { ...occ, price: { ...occ.price!, chf: 10 }, validFrom: '2026-12-09' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: 'occasional', version: 2, validFrom: '2026-12-09' });
    expect(svc.offer('occasional').price!.chf).toBe(10);
    // Every day already asked for is still charged at CHF 8.
    expect(total(svc.ledger(month).filter((l) => l.kind === 'occasionalFee'))).toBe(total(before));

    // A day asked for now (after the 10 Dec round ran: first come) is under version 2, at CHF 10.
    await call('POST', '/api/demo/clock', DESK, { now: '2026-12-09T15:05:00+01:00' });
    const booked = await call<Booking[]>('POST', '/api/me/bookings', 'E-0030', { carParkId: 'lhq-garage', dates: ['2026-12-10'], part: 'full' });
    expect(booked.status).toBe(200);
    const b = booked.body[0]!;
    expect(svc.request(b.requestId!).offerVersion).toBe(2);
    // The day is full: the desk grants it over capacity.
    if (b.status !== 'granted') expect((await call('POST', '/api/desk/decide', DESK, { requestIds: [b.requestId], decision: 'grant' })).status).toBe(200);
    const day = svc.bookingsOf('E-0030').find((x) => x.requestId === b.requestId && x.status === 'granted')!;
    expect(day).toBeTruthy();
    // Stamped at creation, so the ledger never needs the request to price it.
    expect(day.offerVersion).toBe(2);
    expect(svc.ledger(month).find((l) => l.kind === 'occasionalFee' && l.ref === day.id)?.chf).toBe(10);

    const v = versionsOf((await call<OffersView>('GET', '/api/offers', DESK)).body, 'occasional');
    expect(v.map((x) => [x.version, x.status])).toEqual([
      [1, 'past'],
      [2, 'current'],
    ]);
    expect(v[1]!.changes).toEqual(['price']);
    expect(v[1]!.requests).toBe(1);
    expect(v[0]!.requests).toBeGreaterThan(10);
  });

  it('a permit granted under version 1 keeps its price; one asked for under version 2 gets the new one', async () => {
    const { svc, call } = await api();
    const old = svc.db.all('grants').find((g) => g.offerId === 'yearly-permit' && g.priceChf !== undefined && g.to >= '2026-12-31')!;
    const yearly = svc.offer('yearly-permit');
    await call('POST', '/api/offers/yearly-permit/versions', DESK, { ...yearly, price: { ...yearly.price!, chf: 130, byCarPark: { ...yearly.price!.byCarPark, 'lhq-garage': 130 } }, validFrom: '2027-01-01' });
    expect(svc.db.get('grants', old.id)!.priceChf).toBe(old.priceChf);
    const dec = svc.ledger('2026-12').find((l) => l.ref === old.id);
    if (dec) expect(dec.chf).toBeLessThanOrEqual(old.priceChf!);
    // The engine decides a version 1 request with version 1's price.
    const v1 = svc.offerOf({ offerId: 'yearly-permit', offerVersion: 1 });
    const v2 = svc.offerOf({ offerId: 'yearly-permit', offerVersion: 2 });
    expect(v1.price!.byCarPark!['lhq-garage']).toBe(110);
    expect(v2.price!.byCarPark!['lhq-garage']).toBe(130);
  });

  it('a version from a later date waits for it, then takes over when the clock gets there', async () => {
    const { svc, call } = await api();
    const occ = svc.offer('occasional');
    const res = await call<Offer>('POST', '/api/offers/occasional/versions', DESK, { ...occ, price: { ...occ.price!, chf: 9 }, validFrom: '2027-01-04' });
    expect(res.status).toBe(200);
    expect(svc.offer('occasional').price!.chf).toBe(8);
    let v = versionsOf((await call<OffersView>('GET', '/api/offers', DESK)).body, 'occasional');
    expect(v.map((x) => x.status)).toEqual(['current', 'scheduled']);
    // A second version before the day replaces the waiting one.
    await call('POST', '/api/offers/occasional/versions', DESK, { ...occ, price: { ...occ.price!, chf: 12 }, validFrom: '2027-01-04' });
    v = versionsOf((await call<OffersView>('GET', '/api/offers', DESK)).body, 'occasional');
    expect(v).toHaveLength(2);
    expect(v[1]!.offer.price!.chf).toBe(12);
    await call('POST', '/api/demo/clock', DESK, { now: '2027-01-04T08:00:00+01:00' });
    expect(svc.offer('occasional')).toMatchObject({ version: 2, validFrom: '2027-01-04' });
    expect(svc.offer('occasional').price!.chf).toBe(12);
  });

  it('refuses a version dated in the past, or one that changes nothing', async () => {
    const { svc, call } = await api();
    const occ = svc.offer('occasional');
    expect((await call('POST', '/api/offers/occasional/versions', DESK, { ...occ, price: { ...occ.price!, chf: 9 }, validFrom: '2026-12-01' })).status).toBe(400);
    expect((await call('POST', '/api/offers/occasional/versions', DESK, { ...occ, validFrom: '2027-01-04' })).status).toBe(400);
    // U8: no default first day.
    expect((await call('POST', '/api/offers/occasional/versions', DESK, { ...occ, price: { ...occ.price!, chf: 9 } })).status).toBe(400);
    expect((await call('POST', '/api/offers/occasional/versions', 'desk-finance', { ...occ, price: { ...occ.price!, chf: 9 } })).status).toBe(403);
  });

  it('mock mode follows the same rules', async () => {
    const m = createFixtureApi(fx);
    const h = (method: string, url: string, body?: unknown) => m.handle({ method, url, headers: { 'X-Demo-User': DESK }, body });
    const occ = fx.company.offers.find((o) => o.id === 'occasional')!;
    expect((await h('PUT', '/api/offers/occasional', { ...occ, price: { ...occ.price!, chf: 10 } })).status).toBe(409);
    const made = await h('POST', '/api/offers/occasional/versions', { ...occ, price: { ...occ.price!, chf: 10 }, validFrom: '2026-12-09' });
    expect(made.status).toBe(200);
    expect(made.body).toMatchObject({ id: 'occasional', version: 2 });
    const view = (await h('GET', '/api/offers')).body as OffersView;
    expect(versionsOf(view, 'occasional').map((x) => x.status)).toEqual(['past', 'current']);
    expect(view.offers.filter((o) => o.id === 'occasional')).toHaveLength(1);
  });
});
