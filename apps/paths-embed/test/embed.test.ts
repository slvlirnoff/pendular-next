import { describe, expect, it } from 'vitest';
import { changedAttributes, DEFAULTS, FIELDS, inkOn, kebab, parseSetting, themeVars } from '../src/config.js';
import { DEMO_ZONES, demoProvider, inZone } from '../src/demo.js';
import { bookingUrl, decodePlace, encodePlace, resolveAt } from '../src/places.js';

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
    const morning = new Date(2026, 11, 16, 9, 0);
    const evening = new Date(2026, 11, 16, 18, 0);
    expect(resolveAt('15:00', morning)).toBe('2026-12-16T15:00');
    expect(resolveAt('15:00', evening)).toBe('2026-12-17T15:00');
    expect(resolveAt('2026-12-24T18:00')).toBe('2026-12-24T18:00');
    expect(resolveAt('soon')).toBeNull();
  });
});

describe('the sample timetable', () => {
  const andermatt = decodePlace('46.63463,8.59448~Andermatt~s8505169')!;
  const zurich = decodePlace('47.37819,8.54019~Zürich HB~s8503000')!;
  const alp = decodePlace('46.65030,8.49700~Göscheneralp~p')!;
  const base = { options: '', onDemand: true, lang: 'en', n: 3 };

  it('knows the zone', () => {
    expect(inZone(andermatt, DEMO_ZONES[0]!)).toBe(true);
    expect(inZone(zurich, DEMO_ZONES[0]!)).toBe(false);
  });

  it('takes the shuttle from the door inside the zone, booked ahead', async () => {
    const { trips } = await demoProvider.trips({ ...base, from: andermatt, to: alp, at: '2026-12-17T10:00' });
    expect(trips.length).toBeGreaterThan(0);
    const legs = trips[0]!.legs.filter((l) => l.mode !== 'walk');
    expect(legs.map((l) => l.mode)).toEqual(['ondemand']);
    expect(legs[0]!.demand?.notice).toBe(30);
  });

  it('goes by train from Zürich, and by shuttle for the last mile when it is far from the station', async () => {
    const { trips } = await demoProvider.trips({ ...base, from: zurich, to: alp, at: '2026-12-17T08:00' });
    const t = trips[0]!;
    expect(t.legs[0]!.line?.name).toBe('IR 46');
    expect(t.legs[t.legs.length - 1]!.mode).toBe('ondemand');
    expect(Date.parse(t.departure)).toBeGreaterThanOrEqual(Date.parse('2026-12-17T08:00:00+01:00'));
  });

  it('arrives by the time asked', async () => {
    const { trips } = await demoProvider.trips({ ...base, from: zurich, to: andermatt, at: '2026-12-17T15:00', arrive: true });
    expect(trips.length).toBe(3);
    for (const t of trips) expect(Date.parse(t.arrival)).toBeLessThanOrEqual(Date.parse('2026-12-17T15:00:00+01:00'));
  });

  it('leaves the shuttle out when asked', async () => {
    const { trips } = await demoProvider.trips({ ...base, onDemand: false, from: zurich, to: alp, at: '2026-12-17T08:00' });
    expect(trips.flatMap((t) => t.legs).some((l) => l.mode === 'ondemand')).toBe(false);
  });

  it('sends the whole trip to the shop, shuttle ride included', async () => {
    const { trips } = await demoProvider.trips({ ...base, from: zurich, to: alp, at: '2026-12-17T08:00' });
    const url = bookingUrl('https://plaza.example.ch/basket?trip={payload}&from={from}&d={date}', trips[0]!, 'de')!;
    const u = new URL(url);
    expect(u.searchParams.get('from')).toBe('8503000');
    expect(u.searchParams.get('d')).toBe('2026-12-17');
    const payload = JSON.parse(Buffer.from(u.searchParams.get('trip')!, 'base64url').toString('utf8'));
    expect(payload.legs.map((l: { mode: string }) => l.mode)).toContain('ondemand');
    expect(payload.legs.find((l: { mode: string }) => l.mode === 'ondemand').toPos).toEqual([46.6503, 8.497]);
  });
});
