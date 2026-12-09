import { describe, expect, it } from 'vitest';
import type { OccupancyCell } from '@pareto/parking';
import { createFixtureApi, fixtureFetch, createClient } from '@pareto/parking/contract';
import { loadFixtures } from '@pareto/parking/node';
import { addDays, addMonths, foldSplit, hectareClasses, measure, modeOf, mondayOf, shadeStep, short, summarize } from '../src/reports/model.js';
import { REPORT_DICTS } from '../src/reports/i18n.js';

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

  it('has every French and English key in both languages', () => {
    const fr = Object.keys(REPORT_DICTS.fr).sort();
    const en = Object.keys(REPORT_DICTS.en).sort();
    expect(en).toEqual(fr);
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
      expect(c.people).toBeGreaterThanOrEqual(fx.company.company.settings.privacyThreshold);
      for (const n of Object.values(c.byFinder ?? {})) expect(n).toBeLessThanOrEqual(c.people);
    }
    const bad = v.finders.find((f) => f.id === 'badPt')!;
    const onMap = v.cells.reduce((a, c) => a + (c.byFinder?.badPt ?? 0), 0);
    expect(onMap).toBeLessThanOrEqual(bad.count);
    expect(onMap).toBeGreaterThan(0);
  });
});
