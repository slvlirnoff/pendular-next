import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FlexCatalogue, checkTrip, retimeDirect, type FlexFeed } from '../src/flex.js';
import { groupFare } from '../src/fares.js';
import { MotisPaths, shuttleWalksFit } from '../src/motis.js';
import { decodeOptions, encodeOptions, trainPayers, travellersOf } from '../src/options.js';
import { hasOnDemand, rideUrl, ticketPayload, ticketUrl } from '../src/ticket.js';
import { DEFAULT_OPTIONS, type TripOptions } from '../src/types.js';

// The national GTFS-Flex feed (j27, 14.12.2026) cut to three zones by data/scripts/build-flex.py,
// and MOTIS 2.11.4 answers for Zürich HB → Realp on Sat 19.12.2026 (plain and with FLEX).
const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const feed = fixture('flex') as FlexFeed;
const cat = new FlexCatalogue(feed);
const GOTTHARD = 'odv_31';
const VAUD = 'odv_28';
const ANDERMATT = { lat: 46.634, lon: 8.595 };
const REALP = { lat: 46.5986, lon: 8.5029 };
const options = (o: Partial<TripOptions>): TripOptions => ({ ...DEFAULT_OPTIONS, modes: [...DEFAULT_OPTIONS.modes], ...o });

describe('the on-demand zones of the feed', () => {
  it('knows when a zone runs, past midnight included', () => {
    // Saturday 19.12.2026: myBuxi Gotthard from 06:00 to 02:00 the next night.
    expect(cat.openAt(GOTTHARD, new Date('2026-12-19T04:30:00Z'))).toBe(false); // 05:30
    expect(cat.openAt(GOTTHARD, new Date('2026-12-19T05:30:00Z'))).toBe(true); // 06:30
    expect(cat.openAt(GOTTHARD, new Date('2026-12-20T00:30:00Z'))).toBe(true); // 01:30 Sunday
    expect(cat.nextOpen(GOTTHARD, new Date('2026-12-19T03:00:00Z'))?.toISOString()).toBe('2026-12-19T05:00:00.000Z');
  });

  it('runs a weekend-only zone on weekends only', () => {
    // Publicar Vaud: Saturday 07:00-11:00, not on a Wednesday.
    expect(cat.openAt(VAUD, new Date('2026-12-19T08:00:00Z'))).toBe(true);
    expect(cat.openAt(VAUD, new Date('2026-12-16T08:00:00Z'))).toBe(false);
  });

  it('tells whether a place is in a zone, and lists the zones of a section of the map', () => {
    expect(cat.contains(GOTTHARD, ANDERMATT)).toBe(true);
    expect(cat.contains(GOTTHARD, { lat: 47.3779, lon: 8.5403 })).toBe(false);
    const ids = cat.zonesIn({ lat: 46.5, lon: 8.4 }, { lat: 46.8, lon: 8.8 }).map((z) => z.id);
    expect(ids).toContain(GOTTHARD);
    expect(ids).not.toContain(VAUD);
  });

  it('describes a zone: hours by days, booking, fare', () => {
    const z = cat.zone(GOTTHARD, new Date('2026-12-19T07:00:00Z'), [])!;
    expect(z.service).toBe('myBuxi-Gotthard');
    expect(z.booking.notes).toContain('Buchung nur via App');
    expect(z.open).toBe(true);
    expect(z.fare?.chf).toBe(8);
    expect(z.booking.minNoticeMin).toBeGreaterThan(0);
    expect(z.hours.length).toBeGreaterThan(0);
  });

  it('picks the traveller up before the train leaves, and books by the minimum notice', () => {
    const r = cat.ride(GOTTHARD, '2026-12-19T08:00:00Z', '2026-12-19T08:10:00Z', true)!;
    expect(r.pickup).toEqual({ start: '2026-12-19T07:50:00.000Z', end: '2026-12-19T08:00:00Z' });
    expect(new Date(r.bookBy).getTime()).toBe(new Date(r.pickup.start).getTime() - r.booking.minNoticeMin * 60_000);
    // A 06:05 ride to a train: the window starts when the zone opens, not at 05:55.
    const early = cat.ride(GOTTHARD, '2026-12-19T05:05:00Z', '2026-12-19T05:12:00Z', true)!;
    expect(early.pickup.start).toBe('2026-12-19T05:00:00.000Z');
    const after = cat.ride(GOTTHARD, '2026-12-19T09:07:00Z', '2026-12-19T09:16:00Z', false)!;
    expect(after.pickup).toEqual({ start: '2026-12-19T09:07:00Z', end: '2026-12-19T09:17:00.000Z' });
  });
});

describe('the price of a shuttle for a group', () => {
  const fare = cat.fare(GOTTHARD)!;
  it('charges each adult, children under 12 free with an adult, youths half price', () => {
    expect(groupFare(fare, 1, [])).toBe(8);
    expect(groupFare(fare, 2, [4, 9])).toBe(16);
    expect(groupFare(fare, 2, [14])).toBe(20);
    expect(groupFare(fare, 2, [15])).toBe(20); // "bis 16": under 16
    expect(groupFare(fare, 0, [14])).toBe(4);
    expect(groupFare(fare, 0, [8])).toBe(4); // alone: half price, not free
  });
});

describe('the travellers of a search', () => {
  it('reads and writes adults and the ages of the children', () => {
    const o = options({ adults: 2, children: [4, 9], onDemand: false });
    expect(encodeOptions(o)).toBe('no-ondemand.p2.k4-9');
    expect(decodeOptions('no-ondemand.p2.k4-9')).toEqual(o);
    expect(decodeOptions('p9.k4-40')).toMatchObject({ adults: 9, children: [4] });
    expect(decodeOptions('p0')).toMatchObject({ adults: 1 });
  });

  it('lists them for the shop, and counts who pays the train', () => {
    const o = { adults: 2, children: [4, 9] };
    expect(travellersOf(o)).toEqual([{ kind: 'adult' }, { kind: 'adult' }, { kind: 'child', age: 4 }, { kind: 'child', age: 9 }]);
    expect(trainPayers(o)).toBe(3);
  });
});

function provider(now: string) {
  const asked: URL[] = [];
  const fetch = (async (input: URL | RequestInfo) => {
    const url = new URL(String(input));
    asked.push(url);
    const flex = [url.searchParams.get('preTransitModes'), url.searchParams.get('postTransitModes'), url.searchParams.get('directModes')].some((m) => m?.includes('FLEX'));
    return new Response(JSON.stringify(fixture(flex ? 'plan-realp-flex' : 'plan-realp')), { status: 200 });
  }) as typeof globalThis.fetch;
  const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date(now), flex: cat });
  return { paths, asked };
}
const toRealp = { from: { lat: 47.3779, lon: 8.5403, stopId: 'ch_Parentch:1:sloid:3000' }, to: REALP, arriveBy: false, time: '2026-12-19T08:00', lang: 'en' };

describe('trips with a shuttle', () => {
  it('asks MOTIS twice, and offers the shuttle beside the trains', async () => {
    const { paths, asked } = provider('2026-12-19T06:30:00Z');
    const a = await paths.trips({ ...toRealp, options: DEFAULT_OPTIONS });
    expect(asked.filter((u) => u.pathname === '/api/v6/plan')).toHaveLength(2);
    const withShuttle = a.trips.filter(hasOnDemand);
    expect(withShuttle.length).toBeGreaterThan(0);
    expect(a.trips.length).toBeGreaterThan(withShuttle.length);
    const t = withShuttle[0]!;
    const l = t.legs.find((x) => x.mode === 'onDemand')!;
    expect(l.onDemand?.zone).toBe(GOTTHARD);
    expect(l.from.name).not.toBe('');
    expect(t.changes).toBe(t.legs.filter((x) => x.mode !== 'walk').length - 1);
    expect(checkTrip(t, cat, new Date('2026-12-19T06:30:00Z'))).toBeNull();
  });

  it('names the ends of the shuttle when MOTIS puts no walk beside it', async () => {
    const plan = fixture('plan-realp-flex') as { itineraries: { legs: { mode: string; distance?: number; duration: number }[] }[] };
    const bare = { ...plan, itineraries: plan.itineraries.map((it) => ({ ...it, legs: it.legs.filter((l, i, all) => !(l.mode === 'WALK' && (all[i + 1]?.mode === 'FLEX' || all[i - 1]?.mode === 'FLEX') && l.duration <= 60)) })) };
    const fetch = (async (input: URL | RequestInfo) => {
      const flex = new URL(String(input)).searchParams.get('postTransitModes')?.includes('FLEX');
      return new Response(JSON.stringify(flex ? bare : fixture('plan-realp')), { status: 200 });
    }) as typeof globalThis.fetch;
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date('2026-12-19T06:30:00Z'), flex: cat });
    const t = (await paths.trips({ ...toRealp, options: DEFAULT_OPTIONS })).trips.find(hasOnDemand)!;
    const l = t.legs.find((x) => x.mode === 'onDemand')!;
    expect(t.legs[t.legs.indexOf(l) - 1]!.mode).toBe('rail');
    expect(l.from.name).toBe('Andermatt');
  });

  it('asks once, far from any zone', async () => {
    const { paths, asked } = provider('2026-12-19T06:30:00Z');
    await paths.trips({ from: { lat: 46.2102, lon: 6.1424 }, to: { lat: 47.4233, lon: 9.3696 }, arriveBy: false, time: '2026-12-19T08:00', lang: 'en', options: DEFAULT_OPTIONS });
    expect(asked.filter((u) => u.pathname === '/api/v6/plan')).toHaveLength(1);
  });

  it('asks once, without shuttles, when they are turned off', async () => {
    const { paths, asked } = provider('2026-12-19T06:30:00Z');
    const a = await paths.trips({ ...toRealp, options: options({ onDemand: false }) });
    expect(asked.filter((u) => u.pathname === '/api/v6/plan')).toHaveLength(1);
    expect(a.trips.some(hasOnDemand)).toBe(false);
  });

  it('leaves out a shuttle that can no longer be booked', async () => {
    const { paths } = provider('2026-12-19T09:00:00Z');
    const a = await paths.trips({ ...toRealp, options: DEFAULT_OPTIONS });
    for (const t of a.trips.filter(hasOnDemand)) expect(new Date(t.legs.find((x) => x.mode === 'onDemand')!.onDemand!.bookBy).getTime()).toBeGreaterThanOrEqual(new Date('2026-12-19T09:00:00Z').getTime());
  });

  it('gives the way to the stop the time of a walk to the shuttle and its ride', async () => {
    const asked: URL[] = [];
    const fetch = (async (input: URL | RequestInfo) => {
      const url = new URL(String(input));
      asked.push(url);
      const flex = url.searchParams.get('preTransitModes')?.includes('FLEX');
      return new Response(JSON.stringify(fixture(flex ? 'plan-natschen-flex' : 'plan-natschen')), { status: 200 });
    }) as typeof globalThis.fetch;
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date('2026-12-19T06:30:00Z'), flex: cat });
    // A slope above Nätschen: 17 minutes on foot to the road, 11 by shuttle to Göschenen. Within a
    // quarter of an hour of the way to the stop, MOTIS found nothing at all.
    const a = await paths.trips({ from: { lat: 46.646, lon: 8.608 }, to: toRealp.from, arriveBy: false, time: '2026-12-19T08:00', lang: 'en', options: DEFAULT_OPTIONS });
    const sh = asked.find((u) => u.searchParams.get('preTransitModes')?.includes('FLEX'))!.searchParams;
    expect(sh.get('maxPreTransitTime')).toBe('2700');
    expect(sh.get('maxPostTransitTime')).toBe('2700');
    expect(sh.get('maxDirectTime')).toBe('3600');
    const plain = asked.find((u) => !u.searchParams.get('preTransitModes'))!.searchParams;
    expect(plain.get('maxPreTransitTime')).toBeNull();
    expect(a.trips.length).toBeGreaterThan(0);
    const t = a.trips[0]!;
    expect(t.legs[0]!.mode).toBe('walk');
    expect(t.legs[0]!.durationMin).toBe(17);
    expect(t.legs[1]!.mode).toBe('onDemand');
  });

  it('keeps the walks to a stop of the timetable as short as without shuttles', () => {
    const leg = (mode: string, min: number) => ({ mode, duration: min * 60 });
    // 17 minutes on foot to the shuttle: kept; to a train, as without shuttles: no more than 15.
    expect(shuttleWalksFit({ legs: [leg('WALK', 17), leg('FLEX', 11), leg('WALK', 3), leg('REGIONAL_RAIL', 30)] }, DEFAULT_OPTIONS)).toBe(true);
    expect(shuttleWalksFit({ legs: [leg('WALK', 31), leg('FLEX', 11), leg('WALK', 3), leg('REGIONAL_RAIL', 30)] }, DEFAULT_OPTIONS)).toBe(false);
    expect(shuttleWalksFit({ legs: [leg('WALK', 17), leg('REGIONAL_RAIL', 30), leg('WALK', 2), leg('FLEX', 10)] }, DEFAULT_OPTIONS)).toBe(false);
    expect(shuttleWalksFit({ legs: [leg('WALK', 12), leg('REGIONAL_RAIL', 30), leg('WALK', 2), leg('FLEX', 10)] }, DEFAULT_OPTIONS)).toBe(true);
    // A slow walker has more time for the walk to the stop, as without shuttles.
    expect(shuttleWalksFit({ legs: [leg('WALK', 20), leg('REGIONAL_RAIL', 30), leg('FLEX', 10)] }, options({ walk: 'slow' }))).toBe(true);
    // A change between two trains is not limited.
    expect(shuttleWalksFit({ legs: [leg('FLEX', 10), leg('REGIONAL_RAIL', 30), leg('WALK', 20), leg('REGIONAL_RAIL', 30)] }, DEFAULT_OPTIONS)).toBe(true);
  });

  it('plans a trip inside the zone where MOTIS puts two shuttles around a hop by train or bus', async () => {
    // Andermatt to Realp: shuttle, bus (or train) one stop, shuttle. Merging the hop into the
    // first shuttle moved the second out of its place, and the whole search failed.
    const fetch = (async (input: URL | RequestInfo) => {
      const flex = new URL(String(input)).searchParams.get('preTransitModes')?.includes('FLEX');
      return new Response(JSON.stringify(flex ? fixture('plan-andermatt-realp-flex') : fixture('plan-natschen')), { status: 200 });
    }) as typeof globalThis.fetch;
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date('2026-12-19T06:30:00Z'), flex: cat });
    const a = await paths.trips({ from: ANDERMATT, to: REALP, arriveBy: false, time: '2026-12-19T08:00', lang: 'en', options: DEFAULT_OPTIONS });
    // Two shuttles of one zone are refused; the shuttle for the whole way stays.
    expect(a.trips).toHaveLength(1);
    expect(a.trips[0]!.legs.filter((l) => l.mode === 'onDemand')).toHaveLength(1);
  });

  it('moves a shuttle for the whole way into the hours of its zone', async () => {
    const direct = fixture('plan-andermatt-direct') as { direct: unknown[] };
    const fetch = (async () => new Response(JSON.stringify(direct), { status: 200 })) as unknown as typeof globalThis.fetch;
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date('2026-12-19T01:00:00Z'), flex: cat });
    const a = await paths.trips({ from: ANDERMATT, to: REALP, arriveBy: false, time: '2026-12-19T03:30', options: DEFAULT_OPTIONS, lang: 'en' });
    const t = a.trips.find(hasOnDemand)!;
    expect(t).toBeDefined();
    const l = t.legs.find((x) => x.mode === 'onDemand')!;
    expect(cat.openAt(GOTTHARD, new Date(l.departure))).toBe(true);
    expect(new Date(l.departure).getTime()).toBeGreaterThanOrEqual(new Date('2026-12-19T05:00:00Z').getTime());
    const t2 = retimeDirect(t, cat, new Date('2026-12-19T02:30:00Z'), new Date('2026-12-19T01:00:00Z'), false);
    expect(t2?.departure).toBe(t.departure);
  });
});

describe('the basket sent to Plaza', () => {
  it('carries the shuttle with its zone, window and booking, and the travellers', async () => {
    const { paths } = provider('2026-12-19T06:30:00Z');
    const t = (await paths.trips({ ...toRealp, options: DEFAULT_OPTIONS })).trips.find(hasOnDemand)!;
    const p = ticketPayload(t, travellersOf({ adults: 2, children: [9] }))!;
    const od = p.legs.find((l) => l.mode === 'ondemand')!;
    expect(od).toMatchObject({ zone: GOTTHARD, service: 'myBuxi-Gotthard', line: 'myBuxi-Gotthard on demand' });
    expect(od.window?.start).toBeDefined();
    expect(od.fromCoord).toHaveLength(2);
    expect(p.legs.filter((l) => l.mode !== 'ondemand').length).toBeGreaterThan(0);
    expect(p.travellers).toHaveLength(3);
    expect(ticketPayload(t, travellersOf({ adults: 1, children: [] }))!.travellers).toBeUndefined();
    expect(ticketUrl('https://plaza.test/?a={adults}&k={children}', t, 'en', 'Europe/Zurich', travellersOf({ adults: 2, children: [4, 9] }))).toBe('https://plaza.test/?a=2&k=4%2C9');
  });

  it('links a ride in a zone, from a pick-up point', () => {
    expect(rideUrl('https://plaza.test/ride?zone={zone}&from={from}&fromName={fromName}&adults={adults}&children={children}&lang={lang}', GOTTHARD, 'de', { lat: 46.634, lon: 8.595, name: 'Andermatt, Bahnhof' }, travellersOf({ adults: 2, children: [9] }))).toBe(
      'https://plaza.test/ride?zone=odv_31&from=46.634000%2C8.595000&fromName=Andermatt%2C%20Bahnhof&adults=2&children=9&lang=de',
    );
  });
});
