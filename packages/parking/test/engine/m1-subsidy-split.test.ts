/**
 * M1 (Cyprien, 11 Dec): a yearly subsidy pays the same amount every whole month, a twelfth
 * rounded UP to 5 rappen, the last month too (the employee gets at most CHF 0.60 a year more);
 * part months by the days held, rounded up to 5 rappen; suspended days left out.
 */
import { describe, expect, it } from 'vitest';
import { stableMonthlyChf, subsidyMonthChf, subsidyPayOf } from '../../src/engine/subsidyPay.js';
import type { Grant } from '../../src/types.js';

const months = (y: number) => ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map((m) => `${y}-${m}`);
const grant = (subsidyChf: number, from = '2027-01-01', to = '2027-12-31', more: Partial<Grant> = {}): Grant => ({ id: 'G-1', requestId: 'R-1', employeeId: 'E-1', offerId: 'pt', kind: 'subsidy', from, to, subsidyChf, ...more });
const paid = (g: Grant, ms = months(2027)) => ms.map((m) => subsidyMonthChf(g, 'year', m));
const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;
const fiveRappen = (xs: number[]) => xs.every((x) => Math.abs(Math.round(x * 20) - x * 20) < 1e-6);
const PT = { subsidy: { per: 'year' as const } };

describe('M1 subsidy split: the same amount every month', () => {
  it('CHF 365: 30.45 every month, CHF 365.40 over the year', () => {
    expect(stableMonthlyChf(365)).toBe(30.45);
    const p = paid(grant(365));
    expect(p).toEqual(Array(12).fill(30.45));
    expect(sum(p)).toBe(365.4);
    expect(subsidyPayOf(grant(365), PT, '2026-12-10')).toMatchObject({ monthlyChf: 30.45, heldChf: 365.4, prorated: false });
  });

  it('CHF 600 and 1200 split exactly', () => {
    expect(paid(grant(600))).toEqual(Array(12).fill(50));
    expect(paid(grant(1200))).toEqual(Array(12).fill(100));
  });

  it('a small amount (CHF 7): 0.60 a month', () => {
    expect(paid(grant(7))).toEqual(Array(12).fill(0.6));
  });

  it('a joiner on 15 March: March by days held (rounded up), then 30.45', () => {
    const p = paid(grant(365, '2027-03-15', '2027-12-31'));
    expect(p.slice(0, 2)).toEqual([0, 0]);
    expect(p[2]).toBe(16.7); // 30.45 x 17/31 = 16.698
    expect(p.slice(3)).toEqual(Array(9).fill(30.45));
  });

  it('a leaver on 10 June: June by days held, nothing after, nothing taken back', () => {
    const p = paid(grant(365, '2027-01-01', '2027-12-31', { endedOn: '2027-06-10' }));
    expect(p.slice(0, 5)).toEqual(Array(5).fill(30.45));
    expect(p[5]).toBe(10.15); // 30.45 x 10/30
    expect(p.slice(6)).toEqual(Array(6).fill(0));
  });

  it('a leave of 20 days in April: April by the days held, December as any month', () => {
    const g = grant(365, '2027-01-01', '2027-12-31', { suspensions: [{ from: '2027-04-06', to: '2027-04-25', reason: 'leave', at: '2027-03-01T08:00:00Z', by: 'desk-hr' }] });
    const p = paid(g);
    expect(p[3]).toBe(10.15);
    expect(p[11]).toBe(30.45);
  });

  it('a whole year pays at most CHF 0.60 more than the yearly amount, never less', () => {
    for (const y of [1, 7, 11.95, 99, 365, 499.9, 600, 1000, 1234.55]) {
      const p = paid(grant(y));
      expect(new Set(p).size).toBe(1);
      expect(sum(p)).toBeGreaterThanOrEqual(y);
      expect(sum(p) - y).toBeLessThan(0.6);
      expect(fiveRappen(p)).toBe(true);
    }
  });
});
