/**
 * Outside review fixes (12 Dec): payroll rows by cost centre reconcile with the finance sheets, a
 * month's file shows no later month, the climate workbook adds up and says what the PDF says.
 */
import { describe, expect, it } from 'vitest';
import { loadFixtures } from '@pareto/parking/node';
import { createApp } from '../src/app.js';
import { readXlsx, values } from '../../../packages/parking/test/report/readXlsx.js';

const fx = loadFixtures();
const app = createApp(fx);
const DESK = { 'X-Audit-Reason': 'test', 'X-Demo-User': 'desk-mobility' };
const json = async <T = any>(path: string): Promise<T> => (await (await app.request(path, { headers: DESK })).json()) as T;
const book = async (path: string) => readXlsx(new Uint8Array(await (await app.request(path, { headers: DESK })).arrayBuffer())).sheets;
const r2 = (x: number) => Math.round(x * 100) / 100;

describe('outside review: payroll', () => {
  for (const month of ['2026-11', '2026-12']) {
    it(`F1 ${month}: payroll rows + visitors by cost centre = By cost centre, row by row`, async () => {
      const sheets = await book(`/api/exports/payroll.xlsx?month=${month}`);
      const pay = values(sheets.find((s) => s.name === `Payroll ${month}`)!);
      const head = pay[0]!;
      const cc = head.indexOf('Cost centre');
      const net = head.length - 1;
      const sums = new Map<string, number>();
      for (const r of pay.slice(1, -1)) sums.set(String(r[cc]), (sums.get(String(r[cc])) ?? 0) + Number(r[net]));
      const vis = values(sheets.find((s) => s.name === 'Visitors')!);
      for (const r of vis.slice(1, -1)) sums.set(String(r[5]), (sums.get(String(r[5])) ?? 0) + Number(r[7]));
      const byCc = values(sheets.find((s) => s.name === 'By cost centre')!);
      const month_ = byCc[0]!.indexOf('Month');
      for (const r of byCc.slice(1, -1)) expect(r2(sums.get(String(r[0])) ?? 0), String(r[0])).toBeCloseTo(Number(r[month_]), 2);
      // The Reconciliation sheet says the same: no difference anywhere.
      const rec = values(sheets.find((s) => s.name === 'Reconciliation')!);
      expect(rec.slice(1).every((r) => Math.abs(Number(r[5])) < 0.005)).toBe(true);
    });
  }

  it("F1: every row that is not only travel refunds carries the person's own cost centre", async () => {
    const ccOf = new Map(fx.employees.employees.map((p) => [p.id, p.costCentre]));
    const pay = values((await book('/api/exports/payroll.xlsx?month=2026-12'))[0]!);
    const head = pay[0]!;
    const [id, cc, permit, occ, rel] = ['Employee ID', 'Cost centre', 'Space fee', 'Occasional days', 'Release credit'].map((h) => head.indexOf(h)) as [number, number, number, number, number];
    const parking = pay.slice(1, -1).filter((r) => Number(r[permit]) || Number(r[occ]) || Number(r[rel]));
    expect(parking.length).toBeGreaterThan(100);
    for (const r of parking) expect(r[cc], String(r[id])).toBe(ccOf.get(String(r[id])));
  });

  it('F5: the November file stops at November; its year-to-date row is the finance year to date', async () => {
    const sheets = await book('/api/exports/payroll.xlsx?month=2026-11');
    const byMonth = values(sheets.find((s) => s.name === 'By month')!);
    const months = byMonth.slice(1, -1).map((r) => String(r[0]));
    expect(months.at(-1)).toBe('2026-11');
    expect(byMonth.at(-1)![0]).toBe('Year to date');
    const fin = values(sheets.find((s) => s.name === 'Finance summary')!);
    expect(Number(byMonth.at(-1)![3])).toBeCloseTo(Number(fin.at(-1)![3]), 2);
    const notes = values(sheets.at(-1)!).map((r) => String(r[0]));
    expect(notes).toEqual(expect.arrayContaining(['Cut-off', 'Cost centres']));
  });
});

describe('outside review: climate', () => {
  it('C4: the summary rows add up to the total, and the headline says the same', async () => {
    const sheets = await book('/api/exports/climate.xlsx?year=2026');
    const sum = values(sheets.find((s) => s.name === 'Summary')!);
    const rows = sum.slice(1, -1);
    for (const col of [2, 3]) {
      for (const r of rows) expect(Number(r[col])).toBe(r2(Number(r[col])));
      expect(Number(sum.at(-1)![col])).toBeCloseTo(r2(rows.reduce((a, r) => a + Number(r[col]), 0)), 2);
    }
    const notes = values(sheets.find((s) => s.name === 'Notes')!);
    const headline = String(notes.find((r) => r[0] === 'Headline')![1]);
    expect(headline.startsWith(`${Number(sum.at(-1)![2]).toFixed(1)} t CO2e`)).toBe(true);
    // Pool vehicles: one figure at 2 decimals in the Summary and in the Notes (no 4.96 beside 4.97).
    const pool = Number(rows.find((r) => String(r[0]).toLowerCase().includes('fleet'))![2]);
    const poolNote = String(notes.find((r) => r[0] === 'Fleet vehicles')![1]);
    expect(poolNote).toContain(`(${pool.toFixed(2)} t over the life cycle)`);
    // Trip counts are named: trips and meetings held by video apart.
    expect(String(notes.find((r) => r[0] === 'Category 6')![1])).toMatch(/over \d+ trips and \d+ meetings? held by video/);
  });
});
