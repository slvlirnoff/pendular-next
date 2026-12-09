import { describe, expect, it } from 'vitest';
import { COMMON, translator } from '../src/i18n.js';
import { dataAgeText, formatFetchedAt, refreshProblem } from '../src/components/DataAge.js';

const t = translator('en', { fr: {}, en: {}, de: {}, it: {} });

describe('DataAge (T9)', () => {
  it('says how old the data is, in Zurich time', () => {
    expect(formatFetchedAt('2026-12-09T12:25:26Z', 'en')).toContain('13:25');
    expect(dataAgeText({ fetchedAt: '2026-12-09T12:25:26Z', source: 'saved' }, 'en', t)).toMatch(/^Saved 9 Dec 2026/);
    expect(dataAgeText({ fetchedAt: '2026-12-09T12:25:26Z', source: 'live' }, 'en', t)).toMatch(/^Fetched live/);
    expect(dataAgeText({}, 'en', t)).toBe('Saved data');
    expect(dataAgeText(null, 'en', t)).toBe('No saved data yet.');
  });

  it('never shows a fetch time later than the demo clock (R4)', () => {
    const demoNow = '2026-12-09T10:00:00+01:00';
    expect(dataAgeText({ fetchedAt: '2026-12-09T16:50:00Z', source: 'live' }, 'en', t, demoNow)).toBe('Fetched live');
    expect(dataAgeText({ fetchedAt: '2026-12-09T08:25:00Z', source: 'saved' }, 'en', t, demoNow)).toBe('Saved 9 Dec 2026, 09:25');
  });

  it('says why a refresh fetched nothing', () => {
    expect(refreshProblem([{ employeeId: 'E-1', refreshed: [], unavailable: [{ what: 'trips', why: 'offline' }] }], t)).toMatch(/^Not available offline/);
    expect(refreshProblem([{ employeeId: 'E-1', refreshed: [], unavailable: [{ what: 'trips', why: 'noAddress' }] }], t)).toBe('No home location on file yet.');
    expect(refreshProblem([{ employeeId: 'E-1', refreshed: [], unavailable: [{ what: 'pareto', why: 'error', message: 'down' }] }], t)).toBe('Could not fetch: down');
    expect(refreshProblem([{ employeeId: 'E-1', refreshed: [{ what: 'pareto', fetchedAt: 'x', source: 'live' }], unavailable: [{ what: 'trips', why: 'error' }] }], t)).toBeNull();
  });

  it('has the shared words in every language', () => {
    const keys = (l: 'fr' | 'en' | 'de' | 'it') => Object.keys(COMMON[l]).sort();
    for (const l of ['fr', 'de', 'it'] as const) expect(keys(l)).toEqual(keys('en'));
  });
});
