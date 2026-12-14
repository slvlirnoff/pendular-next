/**
 * Visitor arrival (Cyprien 14 Dec): reception ticks a visitor in on today's list; the host sees the time
 * and gets a note; nobody there 30 minutes after the expected time: one reminder to the host.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();

describe('visitor arrival', () => {
  it('ticks in, refuses twice, takes back; a late visitor reminds the host once', async () => {
    const app = createApp(fx);
    const call = async (user: string, method: string, path: string, body?: unknown) => {
      const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': user }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const clock = (await call('desk-mobility', 'GET', '/api/demo/clock')).body.now as string;
    const today = clock.slice(0, 10);
    await call('desk-mobility', 'POST', '/api/demo/clock', { now: `${today}T08:00:00+01:00` });
    const a = await call('E-0001', 'POST', '/api/me/bookings', { carParkId: 'lhq-garage', dates: [today], part: 'full', visitor: 'Net Plus Nettoyage', arrival: '09:00' });
    const b = await call('E-0001', 'POST', '/api/me/bookings', { carParkId: 'lhq-garage', dates: [today], part: 'full', visitor: 'Garage Rapid', arrival: '09:15' });
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(b.status, JSON.stringify(b.body)).toBe(200);

    const list = await call('desk-reception', 'GET', '/api/reception/today?carParkId=lhq-garage');
    const row = (list.body.rows as any[]).find((r) => r.name === 'Net Plus Nettoyage');
    expect(row.bookingId).toBe(a.body[0].id);
    expect(row.employeeId).toBeUndefined();

    await call('desk-mobility', 'POST', '/api/demo/clock', { now: `${today}T09:05:00+01:00` });
    const tick = await call('desk-reception', 'POST', `/api/reception/visitors/${row.bookingId}/arrived`, {});
    expect(tick.status, JSON.stringify(tick.body)).toBe(200);
    expect(tick.body.arrivedAt).toBeTruthy();
    expect((await call('desk-reception', 'POST', `/api/reception/visitors/${row.bookingId}/arrived`, {})).status).toBe(409);
    expect((await call('desk-hr', 'POST', `/api/reception/visitors/${row.bookingId}/arrived`, { undo: true })).status).toBe(403);

    const after = await call('desk-reception', 'GET', '/api/reception/today?carParkId=lhq-garage');
    expect((after.body.rows as any[]).find((r) => r.bookingId === row.bookingId).arrivedAt).toBe(tick.body.arrivedAt);
    const news = await call('E-0001', 'GET', '/api/me/notifications');
    expect((news.body.items as any[]).some((n) => n.title.en === 'Net Plus Nettoyage has arrived')).toBe(true);

    // Garage Rapid was expected at 09:15: at 09:50 the host hears once.
    await call('desk-mobility', 'POST', '/api/demo/clock', { now: `${today}T09:50:00+01:00` });
    await call('desk-mobility', 'POST', '/api/demo/clock', { now: `${today}T10:10:00+01:00` });
    const late = ((await call('E-0001', 'GET', '/api/me/notifications')).body.items as any[]).filter((n) => n.title.en === 'Garage Rapid has not arrived yet');
    expect(late).toHaveLength(1);
    expect(((await call('E-0001', 'GET', '/api/me/notifications')).body.items as any[]).some((n) => n.title.en === 'Net Plus Nettoyage has not arrived yet')).toBe(false);

    const undo = await call('desk-reception', 'POST', `/api/reception/visitors/${row.bookingId}/arrived`, { undo: true });
    expect(undo.status).toBe(200);
    expect(undo.body.arrivedAt).toBeUndefined();
  });
});
