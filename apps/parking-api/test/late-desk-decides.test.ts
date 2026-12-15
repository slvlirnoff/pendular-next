/**
 * Cyprien 13 Dec: a round policy can let the desk decide requests made after the round (joiners,
 * people who moved); the desk puts them on the waitlist at the top, ranked, or at the end.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const fx = loadFixtures();
const ROUND = 'round-yearly-2027-lhq';

async function published() {
  const { app, service } = await openApp(fx);
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': who, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: (await res.json()) as any };
  };
  const round = service.db.get('rounds', ROUND)!;
  service.db.put('rounds', { ...round, policy: { ...round.policy, lateRequests: 'desk' } });
  const sim = await call('POST', `/api/rounds/${ROUND}/run`, 'desk-mobility');
  const pub = await call('POST', `/api/rounds/${ROUND}/publish`, 'desk-mobility', { simulationId: sim.body.result.simulationId, confirmOpenItems: true });
  expect(pub.status).toBe(200);
  const asked = new Set(service.db.all('requests').filter((r) => r.offerId === 'yearly-permit-lhq').map((r) => r.employeeId));
  const people = fx.employees.employees.filter((e) => e.siteId === 'lausanne-hq' && !asked.has(e.id) && e.id > 'E-0300' && (e.contractPct ?? 100) >= 60);
  const lateOnes: any[] = [];
  for (const e of people) {
    const r = await call('POST', '/api/me/requests', e.id, { offerId: 'yearly-permit-lhq' });
    if (r.status === 200 && r.body.late) lateOnes.push(r.body);
    if (lateOnes.length === 3) break;
  }
  const queue = () => service.db.all('requests').filter((r) => r.roundId === ROUND && r.status === 'waitlisted').sort((a, b) => a.placement!.rank - b.placement!.rank);
  return { call, service, lateOnes, queue };
}

describe('late requests the desk decides', () => {
  it('wait for the desk, which places them at the top, ranked or at the end', async () => {
    const { call, lateOnes, queue } = await published();
    expect(lateOnes.map((r) => r.status)).toEqual(['needsCheck', 'needsCheck', 'needsCheck']);
    expect(lateOnes[0].inbox).toContain('lateRequest');
    const before = queue().length;
    expect(before).toBeGreaterThan(1);
    const end = await call('POST', '/api/desk/decide', 'desk-mobility', { requestIds: [lateOnes[0].id], decision: 'waitlist', waitlistAt: 'end' });
    expect(end.status, JSON.stringify(end.body).slice(0, 300)).toBe(200);
    expect(queue().at(-1)!.id).toBe(lateOnes[0].id);
    const top = await call('POST', '/api/desk/decide', 'desk-mobility', { requestIds: [lateOnes[1].id], decision: 'waitlist', waitlistAt: 'top' });
    expect(top.status).toBe(200);
    expect(queue()[0]!.id).toBe(lateOnes[1].id);
    expect(queue()[0]!.placement!.rank).toBe(1);
    const ranked = await call('POST', '/api/desk/decide', 'desk-mobility', { requestIds: [lateOnes[2].id], decision: 'waitlist', waitlistAt: 'ranked' });
    expect(ranked.status).toBe(200);
    const q = queue();
    expect(q.length).toBe(before + 3);
    expect(q.map((x) => x.id)).toContain(lateOnes[2].id);
    // Ranks stay distinct, so "number n" never repeats.
    expect(new Set(q.map((x) => x.placement!.rank)).size).toBe(q.length);
    const me = await call('GET', `/api/me/requests`, lateOnes[1].employeeId);
    expect(JSON.stringify(me.body)).toContain('number 1');
  });

  it('the desk can attribute one when a space is free', async () => {
    const { call, lateOnes } = await published();
    const g = await call('POST', '/api/desk/decide', 'desk-mobility', { requestIds: [lateOnes[0].id], decision: 'grant', terms: {} });
    expect(g.status, JSON.stringify(g.body).slice(0, 300)).toBe(200);
  });
});
