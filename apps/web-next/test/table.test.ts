import { describe, expect, it } from 'vitest';
import { translator } from '../src/i18n/index.js';
import { bestOf, families, groupOf, visibleRows } from '../src/lib/families.js';
import { wayName } from '../src/lib/names.js';
import { roundGap, rowText } from '../src/lib/rows.js';
import { daysLabel } from '../src/lib/situation.js';
import { leg, option } from './fixtures.js';

const options = [
  option({ id: 't1', cost: 2052, minutes: 101, co2: 2258 }),
  option({ id: 't2', cost: 2376, minutes: 102, co2: 718 }),
  option({ id: 't3', cost: 2628, minutes: 98, co2: 874 }),
  option({ id: 'b1', kind: 'bikeRide', access: 'Lucens', cost: 2365, minutes: 85, co2: 1780 }),
  option({ id: 'p1', kind: 'parkRail', access: 'Lucens', cost: 4392, minutes: 84, co2: 2547 }),
  option({ id: 'p2', kind: 'cityParkRide', access: 'P+R Vennes', cost: 12057, minutes: 67, co2: 4338 }),
  option({ id: 'car', kind: 'car', cost: 16930, minutes: 60, co2: 5567 }),
];

describe('the table of ways', () => {
  it('has one block per way of travelling, the cheapest first', () => {
    const fams = families(options, 'cost');
    expect(fams.map((f) => f.id)).toEqual(['transit', 'bikeRide', 'parkRide', 'car']);
    expect(fams[0]!.rows.map((r) => r.group.routes[0]!.id)).toEqual(['t1', 't2', 't3']);
    // Station car parks and the city's park and ride are one block.
    expect(fams[2]!.rows.map((r) => r.group.routes[0]!.id)).toEqual(['p1', 'p2']);
  });

  it('orders blocks and lines by the chosen figure', () => {
    const fams = families(options, 'time');
    expect(fams.map((f) => f.id)).toEqual(['car', 'parkRide', 'bikeRide', 'transit']);
    expect(fams[1]!.rows.map((r) => r.group.routes[0]!.id)).toEqual(['p2', 'p1']);
    expect(families(options, 'co2')[0]!.rows[0]!.group.routes[0]!.id).toBe('t2');
  });

  it('shows two lines of a block, the others on request, and always the selected one', () => {
    const transit = families(options, 'cost')[0]!;
    expect(visibleRows(transit, false, null).map((r) => r.group.routes[0]!.id)).toEqual(['t1', 't2']);
    expect(visibleRows(transit, false, 't3').map((r) => r.group.routes[0]!.id)).toEqual(['t1', 't2', 't3']);
    expect(visibleRows(transit, true, null)).toHaveLength(3);
  });

  it('finds the best line of each figure and the group of an option', () => {
    const fams = families(options, 'cost');
    const best = bestOf(fams);
    expect(groupOf(fams, 't1')!.key).toBe(best.cost);
    expect(groupOf(fams, 'car')!.key).toBe(best.time);
    expect(groupOf(fams, 't2')!.key).toBe(best.co2);
    expect(groupOf(fams, 'nothing')).toBeUndefined();
  });

  it('puts routes of one ticket on one line', () => {
    const same = [option({ id: 'a', cost: 2052, minutes: 85, fare: 'z7' }), option({ id: 'b', cost: 2052, minutes: 92, fare: 'z7' })];
    const fams = families(same, 'cost');
    expect(fams[0]!.rows).toHaveLength(1);
    expect(fams[0]!.rows[0]!.time).toBe(85);
  });
});

describe('the words of a line', () => {
  const t = translator('en');
  const groupFor = (o: ReturnType<typeof option>) => families([o], 'cost')[0]!.rows[0]!.group;

  it('says how the trip goes, not which ticket it needs', () => {
    const o = option({ id: 'x', cost: 2052, minutes: 59, changes: 1, legs: [leg('bus', 37, 'Lucens, gare', 'Epalinges, Croisettes', '361'), leg('metro', 15, 'Epalinges, Croisettes', 'Lausanne, gare', 'm2')], departures: ['06:17', '06:47', '07:17', '07:47'] });
    expect(rowText(groupFor(o), o, t, 'en')).toMatchObject({ tail: 'via Epalinges', sub: '1 change, every 30 min', warn: undefined });
    expect(wayName(o, t, 'en')).toBe('Bus and metro via Epalinges');
    expect(wayName(o, translator('fr'), 'fr')).toBe('Bus et métro via Epalinges');
    expect(wayName(o, translator('de'), 'de')).toBe('Bus und Metro via Epalinges');
  });

  it('counts a few departures and gives the rhythm of many', () => {
    const o = option({ id: 'x', cost: 1, minutes: 30, departures: ['05:50', '06:22', '06:50'] });
    expect(rowText(groupFor(o), o, t, 'en').sub).toBe('direct, 3 departures');
    expect(roundGap(14)).toBe(15);
    expect(roundGap(29)).toBe(30);
    expect(roundGap(8)).toBe(8);
  });

  it('warns about the last trip home', () => {
    const early = option({ id: 'x', cost: 1, minutes: 30, lastHome: '17:55' });
    expect(rowText(groupFor(early), early, t, 'en').warn).toBe('Last trip home 17:55');
    const none = option({ id: 'y', cost: 1, minutes: 30, lastHome: null });
    expect(rowText(groupFor(none), none, t, 'en').warn).toBe('No return trip found in the evening');
  });

  it('names a way with a car or a bike before its lines', () => {
    const bike = option({ id: 'b', kind: 'bikeRide', access: 'Lucens', cost: 1, minutes: 85 });
    expect(rowText(groupFor(bike), bike, t, 'en').lead).toBe('E-bike to Lucens');
    const car = option({ id: 'c', kind: 'car', cost: 1, minutes: 57 });
    expect(rowText(groupFor(car), car, t, 'en', { peakFactor: 1.6, parkingMin: 15, parkingAuto: true })).toMatchObject({ lead: 'All the way by car', legs: [], sub: '30 km, with rush-hour traffic and parking' });
    expect(wayName(car, t, 'en')).toBe('By car');
  });
});

describe('the days of the schedule', () => {
  it('reads days in a row as a range, the others one by one', () => {
    const t = translator('en');
    expect(daysLabel(['mon', 'tue', 'wed', 'thu', 'fri'], t, 'en')).toBe('Mon to Fri');
    expect(daysLabel(['fri', 'mon', 'wed'], t, 'en')).toBe('Mon, Wed, Fri');
    expect(daysLabel([], t, 'en')).toBe('no working day');
    expect(daysLabel(['mon', 'tue', 'wed', 'thu', 'fri'], translator('fr'), 'fr')).toBe('lun. à ven.');
  });
});

describe('the translations', () => {
  it('fall back on the current site for its own words, and replace those the redesign rewrites', () => {
    expect(translator('de')('form.home')).toBe('Wohnort');
    expect(translator('en')('m.how.list')).toMatch(/^The table/);
    expect(translator('it')('tbl.title', { n: 3 })).toBe('I suoi 3 tragitti possibili');
    expect(translator('it')('tbl.title', { n: 1 })).toBe('Il suo tragitto');
  });
});
