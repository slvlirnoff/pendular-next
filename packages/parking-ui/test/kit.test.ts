/** N0 and U4: Swiss dates and times, and error sentences (markup tests: apps/parking-desk/test/kit.test.ts). */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiCallError } from '@pareto/parking/contract';
import { chToIso, isoToCh, toTime } from '../src/dates.js';
import { errorSentence, isPlainSentence, plainIsoDates, toPlainError, PlainApiError } from '../src/errors.js';
import { ERROR_WORDS } from '../src/i18n-errors.js';
import { placeholders } from '../src/i18n.js';

beforeAll(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('location', { search: '?lang=en', hash: '' });
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  vi.stubGlobal('document', { documentElement: {} });
});

describe('dates typed the Swiss way', () => {
  it('reads dd.mm.yyyy and its short forms', () => {
    expect(chToIso('11.12.2026')).toBe('2026-12-11');
    expect(chToIso('1.2.27')).toBe('2027-02-01');
    expect(chToIso('11/12/2026')).toBe('2026-12-11');
    expect(chToIso('11.12.', '2026-12-09')).toBe('2026-12-11');
    expect(chToIso('2026-12-11')).toBe('2026-12-11');
    expect(chToIso('')).toBe('');
    expect(chToIso('31.02.2026')).toBeNull();
    expect(chToIso('12/31/2026')).toBeNull();
    expect(isoToCh('2026-12-11')).toBe('11.12.2026');
  });
  it('reads 24 h times', () => {
    expect(toTime('9')).toBe('09:00');
    expect(toTime('930')).toBe('09:30');
    expect(toTime('9h30')).toBe('09:30');
    expect(toTime('17:05')).toBe('17:05');
    expect(toTime('25:00')).toBeNull();
    expect(toTime('10:00 AM')).toBeNull();
  });
});

describe('error sentences (U4a)', () => {
  const err = (status: number, error: string, message: string) => new ApiCallError(status, { error, message }, 'POST /api/x');
  it('never shows the route, status or code', () => {
    for (const lang of ['fr', 'en', 'de', 'it'] as const) {
      const s = errorSentence(err(403, 'readOnly', 'desk-hr has read-only access'), lang);
      expect(s).not.toMatch(/api|403|readOnly/);
      expect(s).toBe(ERROR_WORDS[lang]['c.err.readOnly']);
    }
  });
  it('writes the reminder time in Swiss local time', () => {
    const e = err(429, 'tooSoon', 'Already reminded in the last 24 hours; you can remind again from 2026-12-10T14:05:00.000Z');
    expect(errorSentence(e, 'en', '2026-12-09T10:00:00+01:00')).toBe('Already reminded in the last 24 hours. You can remind again from 10.12.2026 15:05.');
    expect(errorSentence(e, 'en', '2026-12-10T08:00:00+01:00')).toMatch(/from 15:05\.$/);
  });
  it('keeps a plain server sentence, drops a technical one', () => {
    const plain = err(400, 'badRequest', 'The pools hold 361 spaces, more than the car park’s 340');
    expect(errorSentence(plain, 'en')).toBe('The pools hold 361 spaces, more than the car park’s 340.');
    expect(errorSentence(plain, 'fr')).toBe(`${ERROR_WORDS.fr['c.err.s400']} The pools hold 361 spaces, more than the car park’s 340.`);
    expect(errorSentence(err(400, 'badRequest', 'body.lastDay.value is null'), 'en')).toBe(ERROR_WORDS.en['c.err.s400']);
    expect(errorSentence(err(400, 'badRequest', 'Group group-1: name.fr is required'), 'de')).toBe(ERROR_WORDS.de['c.err.s400']);
    expect(isPlainSentence('Claim EC-0003 is sent, not waiting for the desk')).toBe(true);
  });
  it('falls back on the status for unknown codes and reads rebuilt messages', () => {
    expect(errorSentence(err(409, 'somethingNew', 'PUT /api/blocks/b-1 refused'), 'it')).toBe(ERROR_WORDS.it['c.err.s409']);
    expect(errorSentence(new Error('PUT /api/x: 404 notFound: Request R-1 not found'), 'en')).toBe('Request R-1 not found.');
    expect(errorSentence(new Error('PUT /api/x: 404 notFound: Request R-1 not found'), 'fr')).toBe(`${ERROR_WORDS.fr['c.err.s404']} Request R-1 not found.`);
    expect(errorSentence(new TypeError('Failed to fetch'), 'fr')).toBe(ERROR_WORDS.fr['c.err.network']);
    expect(plainIsoDates('from 2026-12-11 to 2026-12-31', 'en')).toBe('from 11.12.2026 to 31.12.2026');
  });
  it('keeps status and body on the error screens throw', () => {
    const p = toPlainError(err(409, 'decided', 'R-1 is decided'), 'en');
    expect(p).toBeInstanceOf(PlainApiError);
    expect(p).toBeInstanceOf(ApiCallError);
    expect((p as PlainApiError).status).toBe(409);
    expect((p as PlainApiError).message).toBe(ERROR_WORDS.en['c.err.decided']);
  });
  it('has every sentence in the four languages with the same params', () => {
    const keys = Object.keys(ERROR_WORDS.en).sort();
    for (const lang of ['fr', 'de', 'it'] as const) {
      expect(Object.keys(ERROR_WORDS[lang]).sort()).toEqual(keys);
      for (const k of keys) expect(placeholders(ERROR_WORDS[lang][k]!)).toEqual(placeholders(ERROR_WORDS.en[k]!));
    }
  });
});


describe('review fixes', () => {
  it('writes field names as words and keeps the server detail', async () => {
    const { humanizeNames } = await import('../src/errors.js');
    expect(humanizeNames('lastDay must be after today')).toBe('Last day must be after today');
    expect(humanizeNames('The SwissPass number is missing')).toBe('The SwissPass number is missing');
    const e = new ApiCallError(400, { error: 'badRequest', message: 'lastDay must be after today' }, 'PUT /api/x');
    expect(errorSentence(e, 'en')).toBe('Last day must be after today.');
  });
});
