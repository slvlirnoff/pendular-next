/** Perf G/H (10 Dec): smaller default lists and fewer calls per screen, API and mock alike. */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { openApp } from '../src/app.js';

const desk = { 'X-Demo-User': 'desk-mobility' };

describe('perf G/H (api)', async () => {
  const { app } = await openApp(loadFixtures(), { background: false });
  const get = async <T,>(url: string) => {
    const r = await app.request(url, { headers: desk });
    expect(r.status).toBe(200);
    return (await r.json()) as T;
  };

  it('lists the claims of the current month by default, every claim with month=all', async () => {
    type L = { claims: { date: string; payrollMonth?: string }[] };
    const today = (await get<{ now: string }>('/api/demo/clock')).now;
    const month = today.slice(0, 7);
    const def = await get<L>('/api/travel/claims');
    const all = await get<L>('/api/travel/claims?month=all');
    expect(def.claims.every((c) => c.date.startsWith(month) || c.payrollMonth === month)).toBe(true);
    expect(all.claims.length).toBeGreaterThanOrEqual(def.claims.length);
    expect(all.claims.length).toBeGreaterThan(0);
  });

  it('serves the staff list in pages of up to 2000, the same rows as pages of 500', async () => {
    type L = { total: number; rows: { id: string; holds: string[] }[] };
    const big = await get<L>('/api/employees?pageSize=2000&page=1');
    const small: L['rows'] = [];
    for (let p = 1; small.length < big.total; p++) small.push(...(await get<L>(`/api/employees?pageSize=500&page=${p}`)).rows);
    expect(big.rows.length).toBe(Math.min(2000, big.total));
    expect(small.slice(0, big.rows.length)).toEqual(big.rows);
  });

  it('names each round policy in the round list', async () => {
    const list = await get<{ id: string; policyId?: string }[]>('/api/rounds');
    for (const r of list.slice(0, 3)) expect(r.policyId).toBe((await get<{ policy: { id: string } }>(`/api/rounds/${r.id}`)).policy.id);
  });

  it('gives a request its round with tier names and cut-offs', async () => {
    const reqs = await get<{ rows: { id: string }[] }>('/api/desk/requests?state=all&limit=200');
    for (const row of reqs.rows) {
      const d = await get<{ request: { roundId?: string }; round?: { id: string; tiers: { id: string; cutOffRank: number | null }[] } }>(`/api/requests/${row.id}`);
      if (!d.request.roundId) continue;
      const round = await get<{ policy: { tiers: { id: string }[] }; result?: { tiers: { tierId: string; cutOffRank: number | null }[] } }>(`/api/rounds/${d.request.roundId}`);
      expect(d.round?.id).toBe(d.request.roundId);
      expect(d.round?.tiers.map((t) => t.id)).toEqual(round.policy.tiers.map((t) => t.id));
      for (const t of d.round!.tiers) expect(t.cutOffRank).toBe(round.result?.tiers.find((x) => x.tierId === t.id)?.cutOffRank ?? null);
      return;
    }
    throw new Error('no request in a round');
  });
});
