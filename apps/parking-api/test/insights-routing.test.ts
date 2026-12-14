/**
 * R1-R5 (engines doc, 14 Dec): the insights read data/demo/routing.json when it is there (carpool
 * detours by road, PT at other starts, trains at the stations) and keep their geometry when not.
 * A small routing file made here stands in for the WSL recording.
 */
import { describe, expect, it } from 'vitest';
import type { Finding, InsightsView } from '@pareto/parking/contract';
import type { RoutingFile } from '@pareto/parking/fixtures';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';

const fx = loadFixtures();
const START = new URL('../../../data/demo/world/state.json.gz', import.meta.url).pathname;
const DESK = { 'X-Demo-User': 'desk-mobility' };
const by = (v: InsightsView, id: Finding['id']) => v.findings!.find((f) => f.id === id);
const view = async (routing: RoutingFile | null, site = 'renens') => {
  const app = createApp({ ...fx, routing }, { startState: START });
  return (await (await app.request(`/api/insights/${site}`, { headers: DESK })).json()) as InsightsView;
};
const header = { source: 'recorded' as const, generatedAt: '2026-12-14T15:00:00Z', generator: 'test', referenceDate: '2027-01-19' };

describe('insights on routing.json', () => {
  it('without it: estimated crews, no flexible start, shuttles on arrival windows', async () => {
    const v = await view(null);
    expect(by(v, 'carpoolPairs')?.source).toBe('estimated');
    expect(by(v, 'flexStart')).toBeUndefined();
    expect(v.shuttles.every((s) => !s.timetable)).toBe(true);
  }, 60_000);

  it('with it: crews only where the road says so, flexible start, shuttle runs on the trains', async () => {
    const before = await view(null);
    const pairs = by(before, 'carpoolPairs')!;
    const crew = pairs.rows.filter((r) => r.cells.crew === 1).map((r) => r.employeeId);
    const [d, r] = crew as [string, string];
    const stop = before.shuttles[0]?.from;
    const routing: RoutingFile = {
      ...header,
      // One pair measured: 5 min to the rider, 20 on to the site, 24 alone: 1 min plus the 3 min stop.
      car: [
        { from: d, to: r, min: 5, km: 4 },
        { from: r, to: 'site:renens', min: 20, km: 15 },
        { from: d, to: 'site:renens', min: 24, km: 18 },
      ],
      // Everyone has a 20 min PT trip arriving 30 min earlier.
      ptAt: Object.fromEntries(fx.employees.employees.filter((e) => e.siteId === 'renens').map((e) => [e.id, { early: { minutes: 20, changes: 0, arrival: '07:00' }, late: null }])),
      stations: stop ? [{ siteId: 'renens', name: stop, location: { lat: 46.54, lon: 6.58 }, driveMin: 6, driveKm: 3, arrivals: ['05:40', '06:10', '06:40', '07:10', '07:40', '08:10'], departures: ['16:20', '16:50', '17:20', '17:50', '18:20'] }] : [],
    };
    const v = await view(routing);
    const measured = by(v, 'carpoolPairs')!;
    expect(measured.source).toBe('measured');
    // Pairs the file does not have are not on the way: only the measured crew is left.
    expect(measured.rows.map((x) => x.employeeId).sort()).toEqual([d, r].sort());
    expect(measured.rows.find((x) => x.employeeId === d)!.cells.detour).toBe(4);
    const flex = by(v, 'flexStart')!;
    expect(flex.people).toBeGreaterThan(0);
    expect(flex.rows.every((x) => x.cells.shift === -30 && x.cells.ptShifted === 20)).toBe(true);
    // Nobody is a PT, Park and Rail, e-bike and flexible-start candidate twice.
    const co2 = ['ptInReach', 'parkRail', 'bike', 'flexStart'].flatMap((id) => by(v, id as Finding['id'])?.rows.map((x) => x.employeeId) ?? []);
    expect(new Set(co2).size).toBe(co2.length);
    if (stop) {
      const s = v.shuttles.find((x) => x.from === stop)!;
      expect(s.timetable).toBeDefined();
      expect(s.timetable!.rideMin).toBe(6);
      expect(s.timetable!.in.every((t) => ['05:40', '06:10', '06:40', '07:10', '07:40', '08:10'].includes(t))).toBe(true);
      expect(s.timetable!.vehicles).toBeGreaterThanOrEqual(1);
    }
    // R4: turned-away rows say which way PT misses.
    const away = by(v, 'turnedAway');
    if (away) expect(away.rows.every((x) => ['reducedMobility', 'wayIn', 'wayHome', 'both'].includes(x.cells.need as string))).toBe(true);
  }, 90_000);
});
