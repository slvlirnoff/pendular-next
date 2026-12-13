/** M1 (Cyprien, 11 Dec): the payroll reasons give amounts in rappen ("from CHF 30.45 to CHF 30.05"), never whole francs. */
import { describe, expect, it } from 'vitest';
import { DICTS } from '../src/i18n.js';
import { whyText } from '../src/reports/Payroll.js';

const t = ((k: string, p: Record<string, string | number> = {}) => (DICTS.en[k] ?? k).replace(/\{(\w+)\}/g, (_, x: string) => String(p[x] ?? ''))) as never;

describe('M1 payroll reasons', () => {
  it('an amount change names both amounts in rappen', () => {
    const s = whyText({ key: 'payroll.why.amount', fallback: 'Amount changed', params: { prev: 30.45, now: 30.05 } }, t, 'en');
    expect(s).toMatch(/30\.45/);
    expect(s).toMatch(/30\.05/);
    expect(whyText({ key: 'payroll.why.amount', fallback: '', params: { prev: 50, now: 25 } }, t, 'en')).toMatch(/50\.00.*25\.00/);
  });

  it('a day count stays a number of days, not an amount (sim run 3)', () => {
    const s = whyText({ key: 'payroll.why.occasionalDays', fallback: '', params: { n: 3, was: 1 } }, t, 'en');
    expect(s).toBe('3 days this month (1 last month)');
    expect(s).not.toMatch(/CHF/);
  });
});
