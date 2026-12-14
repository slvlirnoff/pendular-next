/** R1: quota policy per offer, and a cancelled day after the daily round goes to the next person waiting (A4-08). */
import { describe, expect, it } from 'vitest';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import type { Booking, Offer, ParkingRequest, Round } from '@pareto/parking/types';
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

describe('R1: quota policy on the offer', () => {
  it('strict: days over the quota are refused before anything is made', async () => {
    const { svc, call } = await api();
    const occ = svc.db.all('offers').find((o) => o.type === 'occasional')!;
    svc.db.put('offers', { ...occ, quota: { ...occ.quota, overQuota: 'strict' } as Offer['quota'] });
    const before = svc.db.all('requests').length;
    const res = await call<{ code: string }>('POST', '/api/me/bookings', 'E-0019', { carParkId: 'lhq-garage', dates: ['2026-12-21'], part: 'full' });
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toContain('overQuota');
    expect(svc.db.all('requests').length).toBe(before);
  });

  it('strict in mock mode too', async () => {
    const offers = fx.company.offers.map((o) => (o.type === 'occasional' ? { ...o, quota: { ...o.quota, overQuota: 'strict' } } : o)) as Offer[];
    const m = createFixtureApi({ ...fx, company: { ...fx.company, offers } });
    const res = await m.handle({ method: 'POST', url: '/api/me/bookings', headers: { 'X-Demo-User': 'E-0019' }, body: { carParkId: 'lhq-garage', dates: ['2026-12-21'], part: 'full' } });
    expect(res.status).toBe(409);
  });
});

describe('R1 / A4-08: a day cancelled after the daily round', () => {
  it('goes to the first person waiting whose part fits, and the round shows it', async () => {
    const { svc, call } = await api();
    const date = '2026-12-10';
    const roundId = `round-daily-${date}`;
    // Visitor and reserve spaces lend to the daily round by default (I10); closed here so the day has a waitlist.
    for (const p of svc.db.all('pools')) if (p.category === 'visitor' || p.category === 'reserve') svc.db.put('pools', { ...p, openToDaily: false });
    const booked = await call<Booking[]>('POST', '/api/me/bookings', 'E-0005', { carParkId: 'lhq-garage', dates: [date], part: 'am' });
    expect(booked.status).toBe(200);
    await call('POST', '/api/demo/clock', DESK, { now: '2026-12-09T15:05:00+01:00' });
    const mine = svc.bookingsOf('E-0005').find((b) => b.date === date && b.status === 'granted')!;
    expect(mine.part).toBe('am');
    const waitingAm = svc.db.all('requests').filter((r) => r.roundId === roundId && r.status === 'waitlisted' && r.part === 'am');
    const waitingFull = svc.db.all('requests').filter((r) => r.roundId === roundId && r.status === 'waitlisted' && (r.part ?? 'full') === 'full').length;
    expect(waitingAm.length).toBeGreaterThan(0);
    const del = await call('DELETE', `/api/me/bookings/${mine.id}`, 'E-0005');
    expect(del.status).toBe(200);
    // A morning freed: a full-day request does not fit it.
    expect(svc.db.all('requests').filter((r) => r.roundId === roundId && r.status === 'waitlisted' && (r.part ?? 'full') === 'full').length).toBe(waitingFull);
    const promoted = svc.db.all('requests').find((r) => waitingAm.some((w) => w.id === r.id) && r.status === 'granted') as ParkingRequest;
    expect(promoted).toBeTruthy();
    const round = (await call<Round>('GET', `/api/rounds/${roundId}`, DESK)).body;
    expect(round.result!.waitlist.find((p) => p.requestId === promoted.id)).toMatchObject({ granted: true });
  });
});

describe('R1 with X0: a configured quota group wins over the offer', () => {
  it('a strict group with a higher limit lets a day through that the offer alone would send to the desk', async () => {
    const { svc, call } = await api();
    const occ = svc.db.all('offers').find((o) => o.type === 'occasional')!;
    svc.db.put('offers', { ...occ, quota: { ...occ.quota, groupId: 'days', overQuota: 'deskApproval' } });
    const company = svc.db.meta.company;
    const { companyConfigOf } = await import('@pareto/parking');
    svc.db.meta.company = { ...company, config: { ...companyConfigOf(company), quotaGroups: [{ id: 'days', name: { en: 'Days', fr: 'Jours' }, perMonth: 9, overQuota: 'strict' }] } };
    svc.db.commit(); // a refused write rolls back to the last commit
    const cal = await call<{ quota: { perMonth: number; used: number }; quotaStatus: { overQuota: string; groupId?: string } }>('GET', '/api/me/calendar?month=2026-12&carParkId=lhq-garage', 'E-0019');
    expect(cal.body.quota.perMonth).toBe(9);
    expect(cal.body.quotaStatus).toMatchObject({ overQuota: 'strict', groupId: 'days' });
    // 8 used of 9: one more goes to the round, two would be over a strict group.
    expect((await call('POST', '/api/me/bookings', 'E-0019', { carParkId: 'lhq-garage', dates: ['2026-12-21', '2026-12-22'], part: 'full' })).status).toBe(409);
    const one = await call<Booking[]>('POST', '/api/me/bookings', 'E-0019', { carParkId: 'lhq-garage', dates: ['2026-12-21'], part: 'full' });
    expect(one.status).toBe(200);
    expect(one.body[0]!.roundId).toBeTruthy();
  });
});
