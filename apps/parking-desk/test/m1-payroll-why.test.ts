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

  it('Martin (run 3): the days line counts last month in days, not CHF', () => {
    const fr = ((k: string, p: Record<string, string | number> = {}) => (DICTS.fr[k] ?? k).replace(/\{(\w+)\}/g, (_, x: string) => String(p[x] ?? ''))) as never;
    const why = { key: 'payroll.why.occasionalDays', fallback: '', params: { n: 3, prevDays: 1 } };
    expect(whyText(why, t, 'en')).toBe('Days this month: 3 · last month: 1');
    const s = whyText(why, fr, 'fr');
    expect(s).toBe('Jours ce mois : 3 · mois passé : 1');
    expect(s).not.toMatch(/CHF/);
    expect(whyText({ key: 'payroll.why.releasedDays', fallback: '', params: { n: 0, prevDays: 4 } }, fr, 'fr')).not.toMatch(/CHF/);
  });
});
