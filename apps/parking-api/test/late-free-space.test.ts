/**
 * Cyprien 13 Dec: a late request gets a space the published round left free, after everyone who
 * asked on time (the on-time waitlist goes first).
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();

describe('late request and free spaces', () => {
  it('the on-time waitlist takes the free spaces first, then the late request is attributed', async () => {
    const { app, service } = await openApp(fx);
    const call = async (method: string, path: string, who: string, body?: unknown) => {
      const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': who, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const sim = await call('POST', '/api/rounds/round-yearly-2027-lhq/run', 'desk-mobility');
    const pub = await call('POST', '/api/rounds/round-yearly-2027-lhq/publish', 'desk-mobility', { simulationId: sim.body.result.simulationId, confirmOpenItems: true });
    expect(pub.status).toBe(200);
    const waiting = () => service.db.all('requests').filter((r) => r.roundId === 'round-yearly-2027-lhq' && r.status === 'waitlisted');
    const onTime = waiting().filter((r) => !r.late);
    expect(onTime.length).toBeGreaterThan(0);
    // The desk adds spaces to the yearly pool: as many as the waitlist, and one more.
    const pool = service.db.all('pools').find((p) => p.id === 'lhq-garage-yearly')!;
    service.db.put('pools', { ...pool, spaces: pool.spaces + waiting().length + 1 });
    const asked = new Set(service.db.all('requests').filter((r) => r.offerId === 'yearly-permit-lhq').map((r) => r.employeeId));
    const people = fx.employees.employees.filter((e) => e.siteId === 'lausanne-hq' && !asked.has(e.id) && e.id > 'E-0300' && (e.contractPct ?? 100) >= 60);
    let late: any;
    for (const e of people) {
      const r = await call('POST', '/api/me/requests', e.id, { offerId: 'yearly-permit-lhq' });
      if (r.status === 200 && r.body.late) { late = r.body; break; }
    }
    expect(late?.status).toBe('granted');
    for (const r of onTime) expect(service.db.get('requests', r.id)?.status).toBe('granted');
    // No space left: the next late request waits.
    const next = people.filter((e) => e.id !== late.employeeId);
    let second: any;
    for (const e of next) {
      const r = await call('POST', '/api/me/requests', e.id, { offerId: 'yearly-permit-lhq' });
      if (r.status === 200 && r.body.late) { second = r.body; break; }
    }
    expect(second?.status).toBe('waitlisted');
  });
});
