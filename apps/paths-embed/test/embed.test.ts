import { describe, expect, it } from 'vitest';
import { changedAttributes, DEFAULTS, FIELDS, inkOn, kebab, parseSetting, themeVars } from '../src/config.js';
import { demoProvider } from '../src/demo.js';
import { bookingUrl, decodePlace, encodePlace, hm, resolveAt } from '../src/places.js';
import { encodeTravellers, groupPrice, needs, parseTravellers } from '../src/travellers.js';

describe('settings', () => {
  it('reads attributes, and falls back on the default for what it does not know', () => {
    expect(parseSetting('layout', 'split')).toBe('split');
    expect(parseSetting('layout', 'sideways')).toBe(DEFAULTS.layout);
    expect(parseSetting('zoom', '40')).toBe(17);
    expect(parseSetting('zoom', 'far')).toBe(DEFAULTS.zoom);
    expect(parseSetting('accent', '#C8102E')).toBe('#C8102E');
    expect(parseSetting('accent', 'red; background:url(x)')).toBe('');
    expect(parseSetting('toLocked', '')).toBe(true);
    expect(parseSetting('branding', 'false')).toBe(false);
    expect(parseSetting('branding', null)).toBe(true);
  });

  it('writes only what differs from the defaults, a default-on boolean as "false"', () => {
    expect(changedAttributes(DEFAULTS)).toEqual([]);
    expect(changedAttributes({ ...DEFAULTS, layout: 'bar', branding: false, toLocked: true })).toEqual([
      ['layout', 'bar'],
      ['branding', 'false'],
      ['to-locked', ''],
    ]);
  });

  it('has one attribute per setting, in kebab-case', () => {
    expect(new Set(FIELDS.map((f) => f.key))).toEqual(new Set(Object.keys(DEFAULTS)));
    expect(kebab('maxResults')).toBe('max-results');
  });

  it('puts readable ink on the brand colour, and lightens a dark one on a dark ground', () => {
    expect(inkOn('#1d4ed8')).toBe('#ffffff');
    expect(inkOn('#ffd400')).toBe('#14171a');
    const light = themeVars({ ...DEFAULTS, accent: '#111827' }, false);
    const dark = themeVars({ ...DEFAULTS, accent: '#111827' }, true);
    expect(light['--p-accent']).toBe('#111827');
    expect(dark['--p-accent']).not.toBe('#111827');
  });
});

describe('places and times', () => {
  it('reads and writes places as the planner does', () => {
    const p = decodePlace('46.63463,8.59448~Andermatt~s8505169')!;
    expect(p).toMatchObject({ name: 'Andermatt', kind: 'stop', stopId: '8505169' });
    expect(encodePlace(p)).toBe('46.63463,8.59448~Andermatt~s8505169');
    expect(decodePlace('46.63570,8.59210~Hotel Gletschblick, Andermatt~a')).toMatchObject({ name: 'Hotel Gletschblick', detail: 'Andermatt', kind: 'address' });
    expect(decodePlace('nowhere')).toBeNull();
  });

  it('takes "15:00" as the next 15:00', () => {
    const morning = new Date('2026-12-16T08:00:00Z'); // 09:00 in Zürich
    const evening = new Date('2026-12-16T17:00:00Z'); // 18:00 in Zürich
    expect(resolveAt('15:00', morning)).toBe('2026-12-16T15:00');
    expect(resolveAt('15:00', evening)).toBe('2026-12-17T15:00');
    expect(resolveAt('2026-12-24T18:00')).toBe('2026-12-24T18:00');
    expect(resolveAt('soon')).toBeNull();
  });

  it('shows times on the Swiss clock', () => {
    expect(hm('2026-12-17T14:58:00Z')).toBe('15:58');
    expect(hm('2026-07-01T14:58:00Z')).toBe('16:58');
    expect(hm('2026-12-17T15:58:00+01:00')).toBe('15:58');
  });
});

describe('the sample timetable', () => {
  const andermatt = decodePlace('46.63463,8.59448~Andermatt~p')!;
  const zurich = decodePlace('47.37819,8.54019~Zürich HB~p')!;
  const alp = decodePlace('46.65030,8.49700~Göscheneralp~p')!;
  const base = { options: '', lang: 'en', n: 3 };

  it('goes by train from Zürich, changing at Göschenen', async () => {
    const { trips } = await demoProvider.trips({ ...base, from: zurich, to: andermatt, at: '2026-12-17T08:00' });
    const t = trips[0]!;
    expect(t.legs.filter((l) => l.line).map((l) => l.line!.name)).toEqual(['IR 46', 'R']);
    expect(Date.parse(t.departure)).toBeGreaterThanOrEqual(Date.parse('2026-12-17T08:00:00+01:00'));
  });

  it('takes the post bus up the side valley, and leaves it out when buses are left out', async () => {
    const { trips } = await demoProvider.trips({ ...base, from: andermatt, to: alp, at: '2026-12-17T08:00' });
    expect(trips[0]!.legs.some((l) => l.mode === 'bus')).toBe(true);
    const none = await demoProvider.trips({ ...base, options: 'no-bus', from: andermatt, to: alp, at: '2026-12-17T08:00' });
    expect(none.trips.flatMap((t) => t.legs).some((l) => l.mode === 'bus')).toBe(false);
  });

  it('arrives by the time asked', async () => {
    const { trips } = await demoProvider.trips({ ...base, from: zurich, to: andermatt, at: '2026-12-17T15:00', arrive: true });
    expect(trips.length).toBe(3);
    for (const t of trips) expect(Date.parse(t.arrival)).toBeLessThanOrEqual(Date.parse('2026-12-17T15:00:00+01:00'));
  });

  it('prices each trip, rounded to 20 centimes', async () => {
    const { trips } = await demoProvider.trips({ ...base, from: zurich, to: andermatt, at: '2026-12-17T08:00' });
    const p = await demoProvider.prices(trips, true);
    const chf = p[trips[0]!.id]!.chf;
    expect(chf).toBeGreaterThan(10);
    expect(Math.round(chf * 5)).toBeCloseTo(chf * 5, 6);
  });

  it('sends the whole trip to the shop', async () => {
    const { trips } = await demoProvider.trips({ ...base, from: zurich, to: andermatt, at: '2026-12-17T08:00' });
    const url = bookingUrl('https://plaza.example.ch/basket/new?payload={payload}&from={from}&d={date}', trips[0]!, 'de')!;
    const u = new URL(url);
    expect(u.searchParams.get('from')).toBe('8503000');
    expect(u.searchParams.get('d')).toBe('2026-12-17');
    const payload = JSON.parse(Buffer.from(u.searchParams.get('payload')!, 'base64url').toString('utf8'));
    expect(payload.legs.map((l: { line: string }) => l.line)).toEqual(['IR 46', 'R']);
  });
});

describe('the map at night', () => {
  it('turns light colours dark and dark ones light', async () => {
    const { nightColor } = await import('../src/map.js');
    const lum = (c: string) => {
      const [r, g, b] = c.match(/\d+/g)!.map(Number);
      return (0.2126 * r! + 0.7152 * g! + 0.0722 * b!) / 255;
    };
    expect(lum(nightColor('#f7f7f5'))).toBeLessThan(0.2);
    expect(lum(nightColor('#38434d'))).toBeGreaterThan(0.5);
    expect(nightColor('hsla(0, 0%, 100%, 0.5)')).toMatch(/0\.5\)$/);
    expect(nightColor('not a colour')).toBe('not a colour');
  });
});

describe('travellers', () => {
  it('reads one entry per person, with a card each', () => {
    expect(parseTravellers('adult:half, adult:ga,child:junior,child,infant:half,dog')).toEqual([
      { kind: 'adult', card: 'half' },
      { kind: 'adult', card: 'ga' },
      { kind: 'child', card: 'junior' },
      { kind: 'child', card: 'none' },
      { kind: 'infant', card: 'none' },
    ]);
    expect(parseTravellers('')).toEqual([{ kind: 'adult', card: 'none' }]);
    expect(parseTravellers(Array(12).fill('adult').join(','))).toHaveLength(9);
    expect(encodeTravellers(parseTravellers('adult:half,child,infant'))).toBe('adult:half,child,infant');
  });

  it('prices a family from the full and half fares', () => {
    const family = parseTravellers('adult:half,adult,child,child:junior,infant');
    expect(needs(family)).toEqual({ full: true, half: true });
    // 20 (half) + 40 (full) + 20 (child pays half) + 0 (Junior card) + 0 (under 6)
    expect(groupPrice(family, { chf: 40 }, { chf: 20 })).toEqual({ chf: 80 });
    expect(groupPrice(family, undefined, { chf: 20 })).toBeNull();
    expect(groupPrice(parseTravellers('adult:ga,infant'), undefined, undefined)).toEqual({ chf: 0 });
    expect(needs(parseTravellers('adult:ga,child:junior'))).toEqual({ full: false, half: false });
  });

  it('hands the travellers to the shop, without names', async () => {
    const zurich = decodePlace('47.37819,8.54019~Zürich HB~p')!;
    const andermatt = decodePlace('46.63463,8.59448~Andermatt~p')!;
    const { trips } = await demoProvider.trips({ from: zurich, to: andermatt, at: '2026-12-17T08:00', arrive: false, options: '', lang: 'en', n: 1 });
    const url = bookingUrl('https://shop.example/b?who={travellers}&t={payload}', trips[0]!, 'en', parseTravellers('adult:half,child'))!;
    const u = new URL(url);
    expect(u.searchParams.get('who')).toBe('adult:half,child');
    const payload = JSON.parse(atob(u.searchParams.get('t')!.replace(/-/g, '+').replace(/_/g, '/')));
    expect(payload.travellers).toEqual([{ kind: 'adult', card: 'half' }, { kind: 'child', card: 'none' }]);
  });
});
