/**
 * Insights review (Cyprien 14 Dec): findings of the year on the world start state (a year of use
 * through the API) and the classic seed, in the API and in mock mode alike.
 */
import { describe, expect, it } from 'vitest';
import type { Finding, InsightsView } from '@pareto/parking/contract';
import { createFixtureApi } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const START = new URL('../../../data/demo/world/state.json.gz', import.meta.url).pathname;
const DESK = { 'X-Demo-User': 'desk-mobility' };
const by = (v: InsightsView, id: Finding['id']) => v.findings!.find((f) => f.id === id);

describe('insights findings', () => {
  it('Renens, year 2026: shift workers turned away, short walks parked, P+Rail releases rebooked', async () => {
    const app = createApp(fx, { startState: START });
    const v = (await (await app.request('/api/insights/renens', { headers: DESK })).json()) as InsightsView;
    // Ranked: turned away first, then spaces, CO2, care.
    const kinds = v.findings!.map((f) => f.kind);
    expect(kinds).toEqual([...kinds].sort((a, b) => ['hurt', 'space', 'co2', 'care'].indexOf(a) - ['hurt', 'space', 'co2', 'care'].indexOf(b)));
    const away = by(v, 'turnedAway')!;
    expect(away.people).toBeGreaterThanOrEqual(5);
    expect(away.figure).toBeGreaterThan(200);
    expect(away.rows.every((r) => (r.cells.refused as number) + (r.cells.waitlisted as number) >= 5)).toBe(true);
    expect(away.action?.route).toBe('rounds/policies');
    const walk = by(v, 'shortWalk')!;
    expect(walk.rows.every((r) => (r.cells.walk as number) <= 20)).toBe(true);
    expect(walk.figure).toBe(walk.rows.reduce((a, r) => a + (r.cells.parked as number), 0));
    const idle = by(v, 'idleSpaces')!;
    // I10 (PR 202): P+Rail releases now reach the daily round; the year re-run with it (PR 206) rebooks most of them.
    const prail = idle.idle!.find((x) => x.kind === 'releases' && x.carParkId === 'prail-renens');
    expect(prail?.rebooked ?? 0).toBeGreaterThan(0);
    // Releases nobody was offered (about 160 after the re-run, 593 at P+Rail before I10 reached them).
    expect(idle.facts.releases).toBeGreaterThan(0);
    // The map can show where a finding's people live.
    expect(v.cells.some((c) => (c.byFinding?.turnedAway ?? 0) > 0)).toBe(true);
    // Nobody is counted as a PT, Park and Rail or e-bike candidate twice.
    const co2 = ['ptInReach', 'parkRail', 'bike'].flatMap((id) => by(v, id as Finding['id'])?.rows.map((r) => r.employeeId) ?? []);
    expect(new Set(co2).size).toBe(co2.length);
  }, 60_000);

  it("Lausanne HQ: limits learned from the site's PT and bike users (I11), opted-in people with no crew (R8)", async () => {
    const app = createApp(fx, { startState: START });
    const v = (await (await app.request('/api/insights/lausanne-hq', { headers: DESK })).json()) as InsightsView;
    const pt = by(v, 'ptInReach')!;
    expect(pt.basis).toMatchObject({ from: 'learned', mode: 'pt' });
    expect(pt.basis!.users).toBeGreaterThanOrEqual(30);
    // Learned: what three in four PT users live with, kept within 20-90 min (it can land on the default 45).
    expect(pt.facts.max as number).toBeGreaterThanOrEqual(20);
    expect(pt.facts.max as number).toBeLessThanOrEqual(90);
    expect(pt.rows.every((r) => (r.cells.pt as number) <= (pt.facts.max as number))).toBe(true);
    const bike = by(v, 'bike');
    if (bike) expect(bike.basis?.mode).toBe('bike');
    // The demo year: 25 opted in at HQ, 22 ride in crews, 3 drivers are alone.
    const alone = by(v, 'optedAlone')!;
    expect(alone.people).toBe(3);
    expect(alone.rows.every((r) => ['match', 'colleague', 'times', 'none'].includes(r.cells.reason as string))).toBe(true);
    expect(alone.rows.filter((r) => r.cells.reason !== 'none').every((r) => typeof r.cells.nearest === 'string')).toBe(true);
    expect(alone.action?.route).toBe('crews');
  }, 60_000);

  it('the classic seed has findings in the API and in mock mode (the mock keeps a shorter booking history)', async () => {
    const app = createApp(fx);
    const a = (await (await app.request('/api/insights/lausanne-hq', { headers: DESK })).json()) as InsightsView;
    const m = (await createFixtureApi(fx).handle({ method: 'GET', url: '/api/insights/lausanne-hq', headers: DESK })).body as InsightsView;
    expect(a.findings!.length).toBeGreaterThan(0);
    expect(m.findings!.length).toBeGreaterThan(0);
    for (const v of [a, m]) for (const f of v.findings!) expect(f.rows.length === f.people || f.id === 'idleSpaces').toBe(true);
  }, 60_000);
});
