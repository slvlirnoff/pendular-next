import { describe, expect, it } from 'vitest';
import { BadRequest, box, departuresQuery, lang, localTime, point, token, tripsQuery } from '../src/http.js';
import { DEFAULT_OPTIONS } from '../src/types.js';

const q = (s: string) => new URLSearchParams(s);

describe('reading a request', () => {
  it('reads a point of the area served', () => {
    expect(point('46.8031,7.1513', 'll')).toEqual({ lat: 46.8031, lon: 7.1513 });
    for (const bad of [null, '', '46.8', '46.8;7.1', 'a,b', '46.8,7.1,3', '48.86,2.35', '-46.8,7.1']) expect(() => point(bad, 'll')).toThrow(BadRequest);
  });

  it('takes ids and cursors as given, when printable', () => {
    expect(token('ch_Parentch:1:sloid:4100', 'stop')).toBe('ch_Parentch:1:sloid:4100');
    for (const bad of [null, '', 'a b', 'a\nb', 'x'.repeat(401)]) expect(() => token(bad, 'stop')).toThrow(BadRequest);
  });

  it('reads a local time to the minute', () => {
    expect(localTime('2026-12-15T08:05')).toBe('2026-12-15T08:05');
    expect(localTime(null)).toBeUndefined();
    for (const bad of ['2026-12-15', '2026-12-15T24:00', '2026-12-15T08:05:00', '2026-13-40T08:05', 'now']) expect(() => localTime(bad)).toThrow(BadRequest);
  });

  it('falls back to French for an unknown language', () => {
    expect(lang(q('lang=de'))).toBe('de');
    expect(lang(q('lang=xx'))).toBe('fr');
    expect(lang(q(''))).toBe('fr');
  });

  it('orders the corners of a section of the map and refuses a large one', () => {
    expect(box(q('min=46.81,7.16&max=46.80,7.14'))).toEqual({ min: { lat: 46.8, lon: 7.14 }, max: { lat: 46.81, lon: 7.16 } });
    expect(() => box(q('min=46.0,6.0&max=47.0,7.0'))).toThrow(BadRequest);
    expect(() => box(q('min=46.0,6.0'))).toThrow(BadRequest);
  });

  it('reads a trip search', () => {
    expect(tripsQuery(q('from=46.8031,7.1513&fromStop=ch_Parentch:1:sloid:4100&to=46.5208,6.6303&time=2026-12-15T08:00&arr=1&o=c1.slow&lang=en'))).toEqual({
      from: { lat: 46.8031, lon: 7.1513, stopId: 'ch_Parentch:1:sloid:4100' },
      to: { lat: 46.5208, lon: 6.6303 },
      time: '2026-12-15T08:00',
      arriveBy: true,
      options: { ...DEFAULT_OPTIONS, maxChanges: 1, walk: 'slow' },
      lang: 'en',
    });
    const plain = tripsQuery(q('from=46.8031,7.1513&to=46.5208,6.6303'));
    expect(plain).toEqual({ from: { lat: 46.8031, lon: 7.1513 }, to: { lat: 46.5208, lon: 6.6303 }, arriveBy: false, options: DEFAULT_OPTIONS, lang: 'fr' });
    expect(() => tripsQuery(q('from=46.8031,7.1513'))).toThrow(BadRequest);
  });

  it('reads a departures request and bounds how many it asks for', () => {
    expect(departuresQuery(q('stop=s1'))).toEqual({ stopId: 's1', n: 30, lang: 'fr' });
    expect(departuresQuery(q('stop=s1&n=12&time=2026-12-15T08:00&cursor=abc')).n).toBe(12);
    for (const n of ['0', '61', '2.5', 'many']) expect(departuresQuery(q(`stop=s1&n=${n}`)).n).toBe(30);
    expect(() => departuresQuery(q('n=5'))).toThrow(BadRequest);
  });
});
