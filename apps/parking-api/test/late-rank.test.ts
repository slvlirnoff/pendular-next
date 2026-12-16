/**
 * World run (13 Dec): requests made after a yearly round was published each read "number 1 on the
 * waitlist". Each late request now goes behind the waitlist and the late requests before it.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();

describe('late requests after publish', () => {
  it('get the next places on the waitlist, one after the other', async () => {
    const app = createApp(fx);
    const call = async (method: string, path: string, who: string, body?: unknown) => {
      const res = await app.request(path, { method, headers: { 'content-type': 'application/json', 'X-Demo-User': who, 'X-Audit-Reason': 'test' }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const sim = await call('POST', '/api/rounds/round-yearly-2027-lhq/run', 'desk-mobility');
    expect(sim.status).toBe(200);
    const pub = await call('POST', '/api/rounds/round-yearly-2027-lhq/publish', 'desk-mobility', { simulationId: sim.body.result.simulationId, confirmOpenItems: true });
    expect(pub.status, JSON.stringify(pub.body).slice(0, 300)).toBe(200);
    const waitlist = pub.body.result.waitlist.length as number;
    // HQ people with no request in the round: they ask now.
    const asked = new Set((await call('GET', '/api/rounds/round-yearly-2027-lhq', 'desk-mobility')).body.result.tiers.flatMap((t: any) => t.placements.map((p: any) => p.employeeId)));
    const people = fx.employees.employees.filter((e) => e.siteId === 'lausanne-hq' && !asked.has(e.id) && e.id > 'E-0300' && (e.contractPct ?? 100) >= 60).slice(0, 6);
    const ranks: number[] = [];
    for (const e of people) {
      const r = await call('POST', '/api/me/requests', e.id, { offerId: 'yearly-permit-lhq' });
      if (r.status === 200 && r.body.status === 'waitlisted') ranks.push(r.body.placement.rank);
      if (ranks.length === 2) break;
    }
    expect(ranks).toEqual([waitlist + 1, waitlist + 2]);
  });
});
