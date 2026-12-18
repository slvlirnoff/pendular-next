import { describe, expect, it } from 'vitest';
import { DEFAULT_OPTIONS, type PathsPlace } from '@pareto/paths/types';
import { chooseLang, langInPath, pageHref, pageQuery, pathWithLang } from '../src/lib/route.js';
import { EMPTY_VIEW, decodePlace, encodePlace, fromQuery, samePlace, searchKey, toQuery, type View } from '../src/lib/url.js';

const station: PathsPlace = { name: 'Fribourg/Freiburg', kind: 'stop', lat: 46.80315, lon: 7.15105, stopId: 'ch_Parentch:1:sloid:4100' };
const address: PathsPlace = { name: 'Rue de Bourg 12', detail: '1003 Lausanne', kind: 'address', lat: 46.5201, lon: 6.6342 };
const point: PathsPlace = { name: '', kind: 'point', lat: 46.5, lon: 6.6 };
const view = (v: Partial<View>): View => ({ ...EMPTY_VIEW, ...v });

describe('a place in an address', () => {
  it('keeps a stop its id, and reads back the same stop', () => {
    expect(encodePlace(station)).toBe('46.80315,7.15105~Fribourg/Freiburg~sch_Parentch:1:sloid:4100');
    expect(decodePlace(encodePlace(station))).toEqual(station);
  });

  it('folds the town of an address into its name', () => {
    expect(decodePlace(encodePlace(address))).toEqual({ name: 'Rue de Bourg 12, 1003 Lausanne', kind: 'address', lat: 46.5201, lon: 6.6342 });
  });

  it('keeps a bare point a point, and a name with a tilde readable', () => {
    expect(decodePlace(encodePlace(point))).toEqual(point);
    expect(decodePlace(encodePlace({ ...address, name: 'A~B', detail: undefined }))!.name).toBe('A-B');
  });

  it('reads nothing from what is not a position', () => {
    for (const bad of [null, '', 'here', '46.8', '146.8,7.1~x~a', '46.8,x~y~a']) expect(decodePlace(bad)).toBeNull();
  });
});

describe('the page in its address', () => {
  it('is empty for the map alone', () => {
    expect(toQuery(EMPTY_VIEW)).toBe('');
    expect(fromQuery('')).toEqual(EMPTY_VIEW);
  });

  it('holds the place looked at, and the vehicle followed from it', () => {
    const v = view({ place: station, run: '20261215_08:12_ch_123' });
    expect(toQuery(v)).toBe('p=46.80315,7.15105~Fribourg%2FFreiburg~sch_Parentch:1:sloid:4100&r=20261215_08:12_ch_123');
    expect(fromQuery(toQuery(v))).toEqual(v);
  });

  it('holds a trip search whole: both ends, the time, the options, the connection open', () => {
    const v = view({ plan: true, from: station, to: point, time: { mode: 'arrive', at: '2026-12-15T08:30' }, options: { ...DEFAULT_OPTIONS, maxChanges: 1, walk: 'slow' }, trip: '202612150707-0825-S31.M2' });
    const q = toQuery(v);
    expect(q).toContain('t=2026-12-15T08:30&arr=1&o=c1.slow&c=202612150707-0825-S31.M2');
    expect(fromQuery(q)).toEqual(v);
  });

  it('opens the two fields of a trip with one end, or none yet', () => {
    expect(toQuery(view({ plan: true }))).toBe('plan=1');
    expect(fromQuery('plan=1')).toMatchObject({ plan: true, from: null, to: null });
    const toOnly = view({ plan: true, to: station });
    expect(fromQuery(toQuery(toOnly))).toEqual(toOnly);
  });

  it('forgets the connection when an end is missing, and the place once a trip is planned', () => {
    expect(toQuery(view({ plan: true, from: station, trip: 'x' }))).not.toContain('c=');
    expect(fromQuery(`from=${encodePlace(station)}&c=x`).trip).toBeNull();
    expect(toQuery(view({ plan: true, from: station, place: address }))).not.toContain('p=');
  });

  it('takes a time it cannot read for "now"', () => {
    expect(fromQuery('plan=1&t=tomorrow&arr=1').time).toEqual({ mode: 'now' });
    expect(fromQuery('plan=1&t=2026-12-15T08:30').time).toEqual({ mode: 'depart', at: '2026-12-15T08:30' });
  });

  it('prefills a widget link: a destination and a time', () => {
    const v = fromQuery('to=46.80315,7.15105~Fribourg/Freiburg~sch_Parentch:1:sloid:4100&t=2026-12-24T18:00');
    expect(v).toMatchObject({ plan: true, from: null, to: station, time: { mode: 'depart', at: '2026-12-24T18:00' } });
  });
});

describe('telling places and searches apart', () => {
  it('knows a stop by its id, another place by its name and position', () => {
    expect(samePlace(station, { ...station, name: 'Freiburg', lat: 46.9 })).toBe(true);
    expect(samePlace(station, address)).toBe(false);
    expect(samePlace(address, { ...address })).toBe(true);
    expect(samePlace(address, { ...address, lat: address.lat + 0.001 })).toBe(false);
    expect(samePlace(null, null)).toBe(true);
    expect(samePlace(station, null)).toBe(false);
  });

  it('has a search only with both ends, and a new one when anything asked changes', () => {
    expect(searchKey(view({ plan: true, from: station }))).toBeNull();
    const base = view({ plan: true, from: station, to: address });
    const key = searchKey(base)!;
    expect(searchKey({ ...base, trip: 'x' })).toBe(key);
    expect(searchKey({ ...base, time: { mode: 'depart', at: '2026-12-15T09:00' } })).not.toBe(key);
    expect(searchKey({ ...base, options: { ...DEFAULT_OPTIONS, stepFree: true } })).not.toBe(key);
    expect(searchKey({ ...base, from: address, to: station })).not.toBe(key);
  });
});

describe('where the view is written', () => {
  it('is after the "#" of the address, which no server sees', () => {
    expect(pageHref('fr')).toBe('/fr/');
    expect(pageHref('de', 'plan=1')).toBe('/de/#plan=1');
    expect(pageHref('en', 'to=x', 'widget')).toBe('/en/widget#to=x');
  });

  it('is read after the "#", or after a "?" in a link made by hand', () => {
    expect(pageQuery({ hash: '#plan=1', search: '' })).toBe('plan=1');
    expect(pageQuery({ hash: '', search: '?to=x' })).toBe('to=x');
    expect(pageQuery({ hash: '#plan=1', search: '?to=x' })).toBe('plan=1');
    expect(pageQuery({ hash: '#', search: '' })).toBe('');
  });
});

describe('the language of the address', () => {
  it('follows a shared link that says one', () => {
    expect(chooseLang('fr', 'de', false)).toBe('fr');
    expect(chooseLang('it', null, false)).toBe('it');
  });

  it('takes the one chosen last when the address says none, else French', () => {
    expect(chooseLang(null, 'de', false)).toBe('de');
    expect(chooseLang(null, null, false)).toBe('fr');
  });

  it('coming back with Back, takes the one chosen since', () => {
    expect(chooseLang('fr', 'de', true)).toBe('de');
  });

  it('writes it as the first segment, keeping the rest of the path', () => {
    expect(langInPath('/')).toBeNull();
    expect(langInPath('/de/')).toBe('de');
    expect(pathWithLang('/', 'de')).toBe('/de/');
    expect(pathWithLang('/fr/', 'it')).toBe('/it/');
    expect(pathWithLang('/fr/widget', 'en')).toBe('/en/widget');
  });
});
