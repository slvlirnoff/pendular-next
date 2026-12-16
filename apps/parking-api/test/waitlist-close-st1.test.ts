/**
 * ST1 (storage review, Cyprien 15 Dec 2026): a waitlisted day closes before the day starts. A space freed
 * after the slot's start (or after the company's time the day before) goes to nobody on the waiting list;
 * the next clock move expires the day requests, cancels their waiting bookings and tells the person.
 */
import { describe, expect, it } from 'vitest';
import { companyConfigOf, waitlistClosesAt } from '@pareto/parking';
import { loadFixtures } from '@pareto/parking/node';
import type { Fixtures } from '@pareto/parking/fixtures';
import type { ParkingRequest } from '@pareto/parking/types';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const DAY = '2026-12-10';
const ROUND = `round-daily-${DAY}`;

async function open(f: Fixtures = fx) {
  const p = await openApp(f);
  const call = async <T = any>(method: string, path: string, user = 'desk-mobility', body?: unknown) => {
    const res = await p.app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as T };
  };
  return { svc: p.service, call };
}

const waiting = (svc: Awaited<ReturnType<typeof open>>['svc']) => svc.db.all('requests').filter((r) => r.roundId === ROUND && r.status === 'waitlisted' && (r.part ?? 'full') === 'full');
/** A permit holder at the HQ garage with nothing released that day. */
const holderOn = (svc: Awaited<ReturnType<typeof open>>['svc']) => {
  const g = svc.db.all('grants').find((x) => x.kind === 'permit' && x.carParkId === 'lhq-garage' && x.from <= DAY && x.to >= DAY && !x.endedOn && !svc.db.all('releases').some((r) => r.grantId === x.id && r.date === DAY));
  return g!.employeeId;
};

describe('the time a waiting list closes', () => {
  it('is the slot start, or the company time the day before when that is earlier', () => {
    const cfg = companyConfigOf(fx.company.company);
    expect(waitlistClosesAt(DAY, { slotId: 'full' }, cfg)).toBe(`${DAY}T07:00:00+01:00`);
    expect(waitlistClosesAt(DAY, { slotId: 'pm' }, cfg)).toBe(`${DAY}T${cfg.slotTypes.find((s) => s.id === 'pm')!.from}:00+01:00`);
    expect(waitlistClosesAt(DAY, { slotId: 'full' }, { ...cfg, waitlistClosesAt: '18:00' })).toBe('2026-12-09T18:00:00+01:00');
  });
});

describe('ST1: a day waiting list closes when the slot starts', () => {
  it('a space released before 07:00 goes down the waiting list; one released after does not', async () => {
    const { svc, call } = await open();
    await call('POST', '/api/demo/clock', 'desk-mobility', { now: '2026-12-09T15:05:00+01:00' });
    const before = waiting(svc);
    expect(before.length).toBeGreaterThan(1);
    // 06:30: still open, the first person waiting gets the freed space.
    await call('POST', '/api/demo/clock', 'desk-mobility', { now: `${DAY}T06:30:00+01:00` });
    const a = holderOn(svc);
    expect((await call('POST', '/api/me/releases', a, { dates: [DAY], part: 'full' })).status).toBe(200);
    const promoted = before.filter((r) => svc.db.get('requests', r.id)!.status === 'granted');
    expect(promoted).toHaveLength(1);
    // 07:10: closed. A space freed now goes to nobody on the list.
    await call('POST', '/api/demo/clock', 'desk-mobility', { now: `${DAY}T07:10:00+01:00` });
    const still = before.filter((r) => svc.db.get('requests', r.id)!.status === 'waitlisted');
    expect(still).toHaveLength(0);
    const b = holderOn(svc);
    expect((await call('POST', '/api/me/releases', b, { dates: [DAY], part: 'full' })).status).toBe(200);
    expect(before.filter((r) => svc.db.get('requests', r.id)!.status === 'granted')).toHaveLength(1);
  });

  it('the clock move expires the day requests, cancels their waiting bookings and tells the person once', async () => {
    const { svc, call } = await open();
    await call('POST', '/api/demo/clock', 'desk-mobility', { now: '2026-12-09T15:05:00+01:00' });
    const before = waiting(svc);
    await call('POST', '/api/demo/clock', 'desk-mobility', { now: `${DAY}T07:10:00+01:00` });
    for (const r of before) {
      const now = svc.db.get('requests', r.id) as ParkingRequest;
      expect(now.status).toBe('expired');
      expect(now.history.at(-1)).toMatchObject({ by: 'system', status: 'expired', days: [DAY] });
      for (const bk of svc.bookingsOf(r.employeeId).filter((x) => x.requestId === r.id)) expect(['waitlisted', 'requested']).not.toContain(bk.status);
    }
    const one = before[0]!;
    const news = (await call<{ items: { title: { en: string }; requestId?: string }[] }>('GET', '/api/me/notifications', one.employeeId)).body.items.filter((n) => n.requestId === one.id && n.title.en === 'No space came free');
    expect(news).toHaveLength(1);
    // Nothing for the desk: the expired requests are not in the inbox.
    const inbox = (await call<{ items: { requestId: string }[] }>('GET', '/api/desk/inbox')).body.items;
    expect(inbox.some((i) => before.some((r) => r.id === i.requestId))).toBe(false);
    // Another clock move writes no second notice.
    await call('POST', '/api/demo/clock', 'desk-mobility', { now: `${DAY}T09:00:00+01:00` });
    expect((await call<{ items: { title: { en: string }; requestId?: string }[] }>('GET', '/api/me/notifications', one.employeeId)).body.items.filter((n) => n.requestId === one.id && n.title.en === 'No space came free')).toHaveLength(1);
  });

  it('a company time closes the list the evening before', async () => {
    const cfg = { ...companyConfigOf(fx.company.company), waitlistClosesAt: '18:00' };
    const f: Fixtures = { ...fx, company: { ...fx.company, company: { ...fx.company.company, config: cfg } } };
    const { svc, call } = await open(f);
    await call('POST', '/api/demo/clock', 'desk-mobility', { now: '2026-12-09T15:05:00+01:00' });
    const before = waiting(svc);
    expect(before.length).toBeGreaterThan(0);
    await call('POST', '/api/demo/clock', 'desk-mobility', { now: '2026-12-09T17:59:00+01:00' });
    expect(before.every((r) => svc.db.get('requests', r.id)!.status === 'waitlisted')).toBe(true);
    await call('POST', '/api/demo/clock', 'desk-mobility', { now: '2026-12-09T18:01:00+01:00' });
    expect(before.every((r) => svc.db.get('requests', r.id)!.status === 'expired')).toBe(true);
  });

  it('the configuration takes HH:MM or nothing', async () => {
    const { call } = await open();
    const cur = (await call<{ config: Record<string, unknown> }>('GET', '/api/company/config')).body.config;
    expect((await call('PUT', '/api/company/config', 'desk-mobility', { ...cur, waitlistClosesAt: '25:00' })).status).toBe(400);
    expect((await call('PUT', '/api/company/config', 'desk-mobility', { ...cur, waitlistClosesAt: '18:00' })).status).toBe(200);
    expect((await call('PUT', '/api/company/config', 'desk-mobility', { ...cur, waitlistClosesAt: null })).status).toBe(200);
  });
});
