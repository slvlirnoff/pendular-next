import { describe, expect, it } from 'vitest';
import type { OccupancyCell } from '@pareto/parking';
import { createFixtureApi, fixtureFetch, createClient } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { addDays, addMonths, byRight, foldSplit, hectareClasses, inUse, measure, modeOf, mondayOf, shadeStep, short, summarize, useOf } from '../src/reports/model.js';

const cell = (date: string, granted: number, booked: number, capacity = 10, released = 0): OccupancyCell => ({
  carParkId: 'cp',
  poolId: 'p',
  date,
  part: 'full',
  capacity,
  granted,
  booked,
  released,
  free: capacity - granted - booked,
});

describe('A10 split folding', () => {
  it('reads the three label sets of the contract as one mode list', () => {
    expect(['Parking permit', 'Car', 'carAlone'].map(modeOf)).toEqual(['car', 'car', 'car']);
    expect(['PT subsidy', 'PT', 'pt'].map(modeOf)).toEqual(['pt', 'pt', 'pt']);
    expect(['Bike subsidy', 'Bike or e-bike', 'ebike', 'bike'].map(modeOf)).toEqual(['bike', 'bike', 'bike', 'bike']);
    expect(['None', 'telework'].map(modeOf)).toEqual(['none', 'none']);
    expect(modeOf('Mobility budget')).toBe('other');
  });

  it('folds parts in the fixed mode order, whatever order they come in, and re-sums shares', () => {
    const f = foldSplit([
      { label: 'telework', count: 10, pct: 10 },
      { label: 'bike', count: 15, pct: 15 },
      { label: 'pt', count: 40, pct: 40 },
      { label: 'ebike', count: 5, pct: 5 },
      { label: 'carAlone', count: 30, pct: 30 },
    ]);
    expect(f.map((p) => p.mode)).toEqual(['car', 'pt', 'bike', 'none']);
    expect(f.find((p) => p.mode === 'bike')).toMatchObject({ count: 20, pct: 20, labels: ['bike', 'ebike'] });
    expect(f.reduce((a, p) => a + p.pct, 0)).toBe(100);
  });
});

describe('A7 occupancy', () => {
  it('measures used, released and free', () => {
    const c = cell('2026-12-09', 6, 2, 10, 3);
    expect([measure(c, 'used'), measure(c, 'released'), measure(c, 'free')]).toEqual([8, 3, 2]);
  });

  it('shades from 60% and darkest from 97%', () => {
    expect([0.5, 0.6, 0.7, 0.85, 0.97, 1].map(shadeStep)).toEqual([-1, 1, 2, 4, 5, 5]);
  });

  it('summarizes days over all pools', () => {
    const s = summarize([cell('2026-12-07', 5, 0), cell('2026-12-07', 5, 5), cell('2026-12-08', 10, 0, 10, 2), cell('2026-12-08', 10, 0)]);
    expect(s.avgPct).toBe(88);
    expect(s.peak).toEqual({ date: '2026-12-08', pct: 100 });
    expect(s.released).toBe(2);
    expect(s.fullDays).toBe(1);
    expect(summarize([]).peak).toBeNull();
  });

  it('counts weeks from Monday', () => {
    expect(mondayOf('2026-12-09')).toBe('2026-12-07');
    expect(mondayOf('2026-12-13')).toBe('2026-12-07');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
  });
});

describe('formatting and words', () => {
  it('shortens big numbers', () => {
    expect(short(7_912_400, 'en-US')).toBe('7.9 M');
    expect(short(12_400, 'en-US')).toBe('12.4 k');
    expect(short(840, 'en-US')).toBe('840');
  });

});

describe('A9 with the demo data', () => {
  const fx = loadFixtures();
  const api = createClient({ user: 'desk-mobility', fetch: fixtureFetch(createFixtureApi(fx)) });

  it('classes Prism hectares by PT time; no value stays 0', async () => {
    const h = (await fx.hectares('lausanne-hq'))!;
    const cls = hectareClasses(h, 'pt');
    expect(cls.length).toBe(h.e.length);
    for (let i = 0; i < 200; i++) {
      const v = h.pt[i]!;
      expect(cls[i]).toBe(v < 0 ? 0 : v <= 20 ? 1 : v <= 30 ? 2 : v <= 45 ? 3 : v <= 60 ? 4 : 5);
    }
  });

  it('tells per map cell how many people each finder picks, without going over the cell', async () => {
    const v = await api.call('GET /api/insights/:siteId', { params: { siteId: 'lausanne-hq' } });
    expect(v.cells.length).toBeGreaterThan(0);
    for (const c of v.cells) {
      for (const n of Object.values(c.byFinder ?? {})) expect(n).toBeLessThanOrEqual(c.people);
    }
    const bad = v.finders.find((f) => f.id === 'badPt')!;
    const onMap = v.cells.reduce((a, c) => a + (c.byFinder?.badPt ?? 0), 0);
    expect(onMap).toBeLessThanOrEqual(bad.count);
    expect(onMap).toBeGreaterThan(0);
  });

  it('counts people in the declared modal split, adding up to the staff (not person-days)', async () => {
    const v = (await api.call('GET /api/modal-split', { query: {} })) as unknown as { survey: { staff: number }; declared: { count: number }[]; declaredExtrapolated?: { count: number }[] };
    const sum = (xs: { count: number }[]) => xs.reduce((a, x) => a + x.count, 0);
    expect(sum(v.declaredExtrapolated!)).toBeGreaterThan(v.survey.staff - 1);
    expect(sum(v.declaredExtrapolated!)).toBeLessThan(v.survey.staff + 1);
    expect(sum(v.declared)).toBeLessThanOrEqual(v.survey.staff + 1);
  });

  it('gives the viewer role the modal split with its departments, without the staff list', async () => {
    const viewer = createClient({ user: 'desk-viewer', fetch: fixtureFetch(createFixtureApi(fx)) });
    const v = await viewer.call('GET /api/modal-split', { query: { department: 'Operations' } });
    expect(v.departments!.length).toBeGreaterThan(1);
    expect(v.departments).toContain('Operations');
    expect(v.gap.employeeIds).toEqual([]);
    await expect(viewer.call('GET /api/employees', { query: {} as never })).rejects.toThrow(/viewer/);
    for (const siteId of ['lausanne-hq', 'renens']) {
      const ins = await viewer.call('GET /api/insights/:siteId', { params: { siteId } });
      // Crews keep their count for the card's "97 crews", with nobody in them.
      expect(ins.carpool.flatMap((c) => c.crews).every((crew) => crew.length === 0)).toBe(true);
      if (siteId === 'lausanne-hq') expect(ins.carpool.reduce((a, c) => a + c.crews.length, 0)).toBeGreaterThan(0);
      expect(ins.finders.every((f) => f.employeeIds.length === 0)).toBe(true);
    }
    await viewer.call('GET /api/finance', { query: {} as never });
    await viewer.call('GET /api/reports/fleet', { query: {} as never });
  });

  it('leaves people who walk to the site out of bad PT and shift gap', async () => {
    const fxc = loadFixtures();
    const walkers = new Set(fxc.commutes.records.filter((r) => r.siteId === 'lausanne-hq' && r.modes.walk && r.modes.walk.minutes <= 20).map((r) => r.employeeId));
    expect(walkers.size).toBeGreaterThan(0);
    const v = await api.call('GET /api/insights/:siteId', { params: { siteId: 'lausanne-hq' } });
    for (const id of ['badPt', 'shiftGap'] as const) {
      const f = v.finders.find((x) => x.id === id)!;
      expect(f.employeeIds.filter((e) => walkers.has(e))).toEqual([]);
    }
    // Shuttles start at a named stop or station, never at the site's own town area.
    for (const s of v.shuttles) expect(s.from).toBeTruthy();
  });
});

describe('occupancy by use (option A, 10 Dec)', () => {
  const use = { size: 20, held: 10, releasedRebooked: 2, releasedEmpty: 1, booked: 3, lent: 3, vehicles: 0, free: 4 };
  const c = (poolId: string, u = use): OccupancyCell => ({ carParkId: 'cp', poolId, date: '2026-12-10', part: 'full', capacity: 20, granted: 10, booked: 5, released: 3, free: 4, use: u });

  it('counts spaces in use without released spaces left empty', () => {
    expect(inUse(useOf(c('y')))).toBe(15);
  });

  it('splits the day’s cars by right to park', () => {
    const v = { ...use, held: 0, releasedRebooked: 0, releasedEmpty: 0, lent: 0, booked: 6, free: 14 };
    expect(byRight([c('y'), c('v', v)], new Set(['v']))).toEqual({ permits: 10, daily: 5, visitors: 6, vehicles: 0 });
  });

  it('falls back to the older fields when the API sends no use', () => {
    const { use: _u, ...old } = c('y');
    expect(useOf(old)).toMatchObject({ size: 20, held: 10, booked: 5, free: 5 });
  });
});
