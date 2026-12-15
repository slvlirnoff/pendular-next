import { describe, expect, it } from 'vitest';
import { sayParams } from '../src/lib/person.js';

describe('B8 review: attribution periods on the person page say their year', () => {
  it('writes the year once at the end when both days share it', () => {
    const p = sayParams({ from: '2026-01-01', to: '2026-12-31' }, 'en');
    expect(`${p.from} – ${p.to}`).toMatch(/^1 Jan – 31 Dec 2026$/);
  });
  it('writes both years when the period crosses a year', () => {
    const p = sayParams({ from: '2026-12-15', to: '2027-01-14' }, 'fr');
    expect(String(p.from)).toContain('2026');
    expect(String(p.to)).toContain('2027');
  });
  it('leaves a lone date as before', () => {
    expect(sayParams({ from: '2026-12-15' }, 'en').from).not.toContain('2026');
  });
});
