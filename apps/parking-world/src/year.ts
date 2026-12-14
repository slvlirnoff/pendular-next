/**
 * W4: Demo SA from its first day. An empty company is set up through the onboarding wizard's own
 * calls (`demoOnboardingCalls`, as `pnpm demo:onboard`), then lives the year:
 *
 * - From day one: day requests (no monthly limit while nobody holds a permit, daily round at 15:00),
 *   PT and bike subsidies.
 * - The first yearly round (per site) opens a week after setup, closes at the end of January, runs
 *   on 9 February; permits start on 1 March. The occasional quota comes in with them.
 * - The next round (2027) is drafted when the first is published; the world keeps it open until
 *   Mon 14 Dec 23:59 (runs Tue 15 Dec 06:00), so the demo's today (9 Dec) is inside it.
 *
 * Pool cars, their places (customers, suppliers) and driving licences are entered by the fleet
 * manager and the desk through their screens' routes.
 */
import { campaignOf, demoOnboardingCalls, fillPath } from '@pareto/parking/contract';
import type { Fixtures } from '@pareto/parking/fixtures';
import type { IsoDate, Offer, Round } from '@pareto/parking';
import type { Tool } from './api.js';
import { at } from './run.js';
import { setPool } from './start.js';
import { addDays } from '@pareto/parking/dates';
import type { Place } from '@pareto/parking/types';
import { LOCAL_PLACES, type World } from './model.js';
import { stream } from './rng.js';

export interface YearPlan {
  setupOn: IsoDate;
  firstRound: { opensOn: IsoDate; closesOn: IsoDate; runsOn: IsoDate; permitsFrom: IsoDate };
  nextRound: { closesAt: string; runsAt: string };
}

export const YEAR_2026: YearPlan = {
  setupOn: '2026-01-05',
  firstRound: { opensOn: '2026-01-12', closesOn: '2026-01-31', runsOn: '2026-02-09', permitsFrom: '2026-03-01' },
  nextRound: { closesAt: '2026-12-14T23:59:00+01:00', runsAt: '2026-12-15T06:00:00+01:00' },
};

const must = async (tool: Tool, method: string, path: string, who: string, body?: unknown) => {
  const r = await tool.call(method, path, who, body);
  if (r.status !== 200) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
};

export async function setUp(tool: Tool, fx: Fixtures, plan: YearPlan = YEAR_2026, pools: Record<string, number> = {}): Promise<Record<string, number>> {
  await tool.clock(at(plan.setupOn, '07:00'));
  let occasional: Offer | undefined;
  for (const c of demoOnboardingCalls(fx)) {
    const [method, path] = c.key.split(' ') as [string, string];
    // The seed's 2027 rounds: the world makes its own first round below.
    if (c.key === 'POST /api/rounds') continue;
    let body = c.body;
    // No monthly limit on day requests while nobody holds a permit.
    if (c.key === 'POST /api/offers' && (body as Offer).type === 'occasional') {
      occasional = body as Offer;
      const { quota: _q, ...rest } = body as Offer;
      body = rest as never;
    }
    await must(tool, method, fillPath(path, c.params), 'desk-mobility', body);
  }
  // The desk team of the demo company (blank keeps only the caller).
  await must(tool, 'PUT', '/api/desk-users', 'desk-mobility', (fx.company as { deskUsers?: unknown[] }).deskUsers ?? []);
  await tool.service.dataJobs?.idle();
  // The monthly quota of day requests starts with the permits: a new version of the offer from that day.
  if (occasional?.quota) {
    const cur = tool.db.get('offers', occasional.id) as Offer;
    await must(tool, 'POST', `/api/offers/${cur.id}/versions`, 'desk-mobility', { ...cur, quota: occasional.quota, validFrom: plan.firstRound.permitsFrom });
  }
  // Renens: joiners and people who moved ask the desk after the round (Cyprien 13 Dec, lateRequests 'desk').
  const renens = tool.db.get('roundPolicies', 'policy-yearly-renens') as Record<string, unknown> | undefined;
  if (renens) await must(tool, 'PUT', '/api/round-policies/policy-yearly-renens', 'desk-mobility', { ...renens, lateRequests: 'desk' });
  // Pool sizes the desk sets before the first round (the round's capacity follows them).
  for (const [id, n] of Object.entries(pools)) await setPool(tool, id, n);
  // The first yearly round of each site, from the yearly offers.
  const f = plan.firstRound;
  for (const o of fx.company.offers.filter((x) => x.type === 'yearlyPermit' && x.active)) {
    for (const siteId of o.siteIds) {
      const seedRound = (fx.seed.rounds as Round[]).find((r) => r.kind === 'yearly' && r.offerId === o.id);
      const existing = (tool.db.all('rounds') as Round[]).find((r) => r.kind === 'yearly' && r.siteId === siteId);
      const dates = { opensAt: at(f.opensOn, '00:00'), closesAt: at(f.closesOn, '23:59'), runsAt: at(f.runsOn, '06:00'), covers: { from: f.permitsFrom, to: `${f.permitsFrom.slice(0, 4)}-12-31` } };
      // sim-world-1 T-006: the offer already drafted its next round (2027); the 2026 round is a round of its
      // own (2026 id, so its draw seed), not that draft re-dated. The draft stays for 2027.
      if (existing && existing.covers.from === dates.covers.from) await must(tool, 'PUT', `/api/rounds/${existing.id}/dates`, 'desk-mobility', dates);
      else await must(tool, 'POST', '/api/rounds', 'desk-mobility', { kind: 'yearly', id: `round-yearly-${f.permitsFrom.slice(0, 4)}-${siteId}`, siteId, offerId: o.id, policyId: seedRound?.policy.id ?? o.roundPolicyId, ...dates, ...(seedRound ? { carParkIds: seedRound.carParkIds } : {}) });
    }
  }
  await saveCampaigns(tool);
  // Pool cars and their bays, company places, driving licences seen by the fleet manager.
  const fleet = fx.fleet;
  let vehicles = 0;
  let places = 0;
  let licences = 0;
  for (const v of fleet?.vehicles ?? []) {
    const r = await tool.call('POST', '/api/fleet/vehicles', 'desk-mobility', v);
    if (r.status === 200) vehicles++;
  }
  for (const p of (fleet?.places ?? []).filter((x) => x.owner === 'company')) {
    const r = await tool.call('POST', '/api/places', 'desk-mobility', { name: p.name, kind: p.kind, address: p.address, town: p.town, location: p.location, ...(p.costCentre ? { costCentre: p.costCentre } : {}), ...(p.contact ? { contact: p.contact } : {}) });
    if (r.status === 200) places++;
  }
  for (const [id, l] of Object.entries(fleet?.licences ?? {})) {
    const r = await tool.call('PUT', `/api/fleet/licences/${id}`, 'desk-mobility', { categories: (l as { categories: string[] }).categories, ...((l as { expiresOn?: string }).expiresOn ? { expiresOn: (l as { expiresOn?: string }).expiresOn } : {}) });
    if (r.status === 200) licences++;
  }
  return { employees: tool.db.all('employees').length, rounds: tool.db.all('rounds').length, vehicles, places, licences };
}

/**
 * Staff turnover in 2026 (world run gaps, 13 Dec): 115 people join during the year already (HR's hire
 * dates); some leave (HR records it a few weeks before). The demo's stories keep theirs.
 */
export function turnover(fx: Fixtures, seed: number, keep: Set<string>): { joiners: string[]; leavers: Map<string, IsoDate> } {
  const r = stream(seed, 'turnover');
  const pool = fx.employees.employees.filter((e) => !keep.has(e.id) && Number(e.id.slice(2)) > 20 && !e.persona && !e.employment?.from && !e.employment?.to && !(e.hr?.hiredOn && e.hr.hiredOn > '2026-01-05') && !e.declared?.reducedMobility && !e.carpool?.optedIn);
  const joiners: string[] = [];
  const leavers = new Map<string, IsoDate>();
  // Demo SA: 18 of 1,200; other companies about the same share (at least one).
  const want = Math.max(1, Math.min(18, Math.round(fx.employees.employees.length * 0.015)));
  while (leavers.size < Math.min(want, pool.length)) {
    const e = r.pick(pool);
    if (joiners.includes(e.id) || leavers.has(e.id)) continue;
    const m = r.int(3, 11);
    const end = new Date(Date.UTC(2026, m, 0)).toISOString().slice(0, 10);
    leavers.set(e.id, end);
  }
  return { joiners, leavers };
}

/** Places near the sites the desk adds on setup (short trips, the pool e-bikes). */
export function addLocalPlaces(fx: Fixtures): void {
  const places = (fx.fleet?.places ?? []) as Place[];
  LOCAL_PLACES.forEach((p, i) => {
    if (!places.some((x) => x.name === p.name)) places.push({ ...p, id: `PL-local-${i + 1}`, owner: 'company' });
  });
}

/** After the first round is published: the drafted next round stays open until the plan's date. */
export async function holdNextRoundOpen(tool: Tool, plan: YearPlan = YEAR_2026): Promise<string[]> {
  const moved: string[] = [];
  for (const r of tool.db.all('rounds') as Round[]) {
    if (r.kind !== 'yearly' || r.status !== 'open' || r.closesAt === plan.nextRound.closesAt || r.covers.from <= plan.firstRound.permitsFrom) continue;
    const res = await tool.call('PUT', `/api/rounds/${r.id}/dates`, 'desk-mobility', { closesAt: plan.nextRound.closesAt, runsAt: plan.nextRound.runsAt });
    if (res.status === 200) moved.push(r.id);
  }
  if (moved.length) await saveCampaigns(tool);
  return moved;
}

/** Places made through the tool get the tool's ids: the world's customers follow them by name. */
export function followPlaces(tool: Tool, world: World): void {
  for (const c of [...world.customers.values()]) {
    const p = (tool.db.all('places') as { id: string; name: string }[]).find((x) => x.name === c.name);
    if (p && p.id !== c.placeId) (world.customers.delete(c.placeId), world.customers.set(p.id, { ...c, placeId: p.id }));
  }
}

/**
 * sim-world-1 T-005: the desk saves each coming round's campaign (the default dates and texts) before it
 * opens, so the tool sends the announce on the opening day and the reminders after it. A round never saved
 * sends nothing: the 2027 announce of 1 Oct never went out.
 */
export async function saveCampaigns(tool: Tool): Promise<string[]> {
  const saved: string[] = [];
  for (const r of tool.db.all('rounds') as Round[]) {
    if (r.kind !== 'yearly' || r.status === 'published' || r.campaign || Date.parse(r.opensAt) <= Date.parse(tool.now)) continue;
    const res = await tool.call('PUT', `/api/rounds/${r.id}/campaign`, 'desk-mobility', campaignOf(r, tool.db.get('offers', r.offerId) as Offer | undefined));
    if (res.status === 200) saved.push(r.id);
    else console.warn(`campaign ${r.id}: ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  }
  return saved;
}
