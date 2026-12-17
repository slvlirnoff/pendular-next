import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FlexCatalogue, checkTrip, closedRoad, paceShuttles, padConnection, retimeDirect, shuttleRideMs, type FlexFeed } from '../src/flex.js';
import { groupFare } from '../src/fares.js';
import { MotisPaths, onceByShuttle, shuttleWalksFit } from '../src/motis.js';
import type { FlexSeats, SeatAsk } from '../src/seats.js';
import { decodeOptions, encodeOptions, trainPayers, travellersOf } from '../src/options.js';
import { doorNames, hasOnDemand, rideUrl, ticketPayload, ticketUrl } from '../src/ticket.js';
import { DEFAULT_OPTIONS, type Trip, type TripLeg, type TripOptions } from '../src/types.js';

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
    // Saturday 19.12.2026: mybuxi Gotthard from 06:00 to 02:00 the next night.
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
    // The notice counts from the planned pick-up, the time the shop asks the operator for.
    expect(new Date(r.bookBy).getTime()).toBe(new Date('2026-12-19T08:00:00Z').getTime() - r.booking.minNoticeMin * 60_000);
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

  it('answers quickly with the trains alone, and says that shuttles may follow', async () => {
    const { paths, asked } = provider('2026-12-19T06:30:00Z');
    const quick = await paths.trips({ ...toRealp, options: DEFAULT_OPTIONS, quick: true });
    const plans = asked.filter((u) => u.pathname === '/api/v6/plan');
    expect(plans).toHaveLength(1);
    expect(plans[0]!.searchParams.get('postTransitModes')).toBeNull();
    expect(quick.shuttlesLater).toBe(true);
    expect(quick.trips.filter(hasOnDemand)).toHaveLength(0);
    // The full answer keeps every train of the quick one: the list only grows.
    const full = await paths.trips({ ...toRealp, options: DEFAULT_OPTIONS });
    expect(full.shuttlesLater).toBeUndefined();
    for (const t of quick.trips) expect(full.trips.some((x) => x.id === t.id)).toBe(true);
    expect(full.trips.filter(hasOnDemand).length).toBeGreaterThan(0);
  });

  it('asks for the shuttle only at the end in a zone', async () => {
    const { paths, asked } = provider('2026-12-19T06:30:00Z');
    await paths.trips({ ...toRealp, options: DEFAULT_OPTIONS });
    const sh = asked.find((u) => u.searchParams.get('postTransitModes')?.includes('FLEX'))!.searchParams;
    // Zürich HB to Realp: a shuttle after the train, none to reach it, none for the whole way.
    expect(sh.get('preTransitModes')).toBeNull();
    expect(sh.get('directModes')).toBe('WALK');
  });

  it('says from when the shuttles of a day too far ahead can be booked', async () => {
    // 19.12 asked on 1.12: past the 14 days the zone takes bookings.
    const { paths } = provider('2026-12-01T06:30:00Z');
    const a = await paths.trips({ ...toRealp, options: DEFAULT_OPTIONS });
    expect(a.trips.filter(hasOnDemand)).toHaveLength(0);
    expect(a.notes).toContain('shuttleTooEarly');
    const from = new Date(a.shuttlesBookableFrom!).getTime();
    expect(from).toBeGreaterThan(new Date('2026-12-04T00:00:00Z').getTime());
    expect(from).toBeLessThan(new Date('2026-12-06T00:00:00Z').getTime());
  });

  it('keeps an answer a minute for the same search', async () => {
    const { paths, asked } = provider('2026-12-19T06:30:00Z');
    const a = await paths.trips({ ...toRealp, options: DEFAULT_OPTIONS });
    const n = asked.length;
    const b = await paths.trips({ ...toRealp, options: DEFAULT_OPTIONS });
    expect(asked.length).toBe(n);
    expect(b).toBe(a);
    await paths.trips({ ...toRealp, options: DEFAULT_OPTIONS, lang: 'de' });
    expect(asked.length).toBeGreaterThan(n);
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

  it('offers no shuttle to a group larger than a van, and says why', async () => {
    const { paths } = provider('2026-12-19T06:30:00Z');
    const seven = await paths.trips({ ...toRealp, options: options({ adults: 2, children: [3, 6, 9, 11, 14] }) });
    expect(seven.trips.some(hasOnDemand)).toBe(true);
    expect(seven.trips.find(hasOnDemand)!.legs.find((l) => l.mode === 'onDemand')!.onDemand!.vanSeats).toBe(7);
    expect(seven.notes ?? []).not.toContain('shuttleGroupTooLarge');
    const eight = await paths.trips({ ...toRealp, options: options({ adults: 2, children: [1, 3, 6, 9, 11, 14] }) });
    expect(eight.trips.some(hasOnDemand)).toBe(false);
    expect(eight.trips.length).toBeGreaterThan(0);
    expect(eight.notes).toContain('shuttleGroupTooLarge');
    expect(eight.vanSeats).toBe(7);
    // A service whose van size is not known: planned as before (the site asks to check with the operator).
    const unknown = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch: (async (input: RequestInfo | URL) => {
      const u = new URL(String(input));
      const flex = [u.searchParams.get('preTransitModes'), u.searchParams.get('postTransitModes'), u.searchParams.get('directModes')].some((m) => m?.includes('FLEX'));
      return new Response(JSON.stringify(fixture(flex ? 'plan-realp-flex' : 'plan-realp')), { status: 200 });
    }) as typeof globalThis.fetch, now: () => new Date('2026-12-19T06:30:00Z'), flex: new FlexCatalogue(feed, 'Europe/Zurich', undefined, {}) });
    expect((await unknown.trips({ ...toRealp, options: options({ adults: 9 }) })).trips.some(hasOnDemand)).toBe(true);
  });

  it('asks the operator for seats at each planned pick-up, and marks a full van', async () => {
    const asked: SeatAsk[] = [];
    const seats: FlexSeats = {
      serves: (z) => z === GOTTHARD,
      seats: async (q) => {
        asked.push(q);
        return asked.length === 1 ? { status: 'full', next: new Date(Date.parse(q.departure) + 12 * 60_000).toISOString() } : { status: 'free', left: 2 };
      },
    };
    const { paths: plain } = provider('2026-12-19T06:30:00Z');
    const fetch = (async (input: RequestInfo | URL) => {
      const u = new URL(String(input));
      const flex = [u.searchParams.get('preTransitModes'), u.searchParams.get('postTransitModes'), u.searchParams.get('directModes')].some((m) => m?.includes('FLEX'));
      return new Response(JSON.stringify(fixture(flex ? 'plan-realp-flex' : 'plan-realp')), { status: 200 });
    }) as typeof globalThis.fetch;
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date('2026-12-19T06:30:00Z'), flex: cat, seats });
    const a = await paths.trips({ ...toRealp, options: options({ adults: 2, children: [9] }) });
    const shuttles = a.trips.filter(hasOnDemand).map((t) => t.legs.find((l) => l.mode === 'onDemand')!);
    expect(asked.length).toBe(shuttles.length);
    expect(asked[0]!.people).toBe(3);
    expect(asked[0]!.departure).toBe(shuttles[0]!.departure);
    expect(shuttles[0]!.onDemand!.seats).toEqual({ status: 'full', next: new Date(Date.parse(shuttles[0]!.departure) + 12 * 60_000).toISOString() });
    if (shuttles[1]) expect(shuttles[1].onDemand!.seats).toEqual({ status: 'free', left: 2 });
    // The same trips as without the operator: a full van is shown, not hidden.
    expect(a.trips.map((t) => t.id)).toEqual((await plain.trips({ ...toRealp, options: options({ adults: 2, children: [9] }) })).trips.map((t) => t.id));
    // An operator that does not answer leaves the trips as they were.
    const silent = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date('2026-12-19T06:30:00Z'), flex: cat, seats: { serves: () => true, seats: async () => { throw new Error('down'); } } });
    expect((await silent.trips({ ...toRealp, options: DEFAULT_OPTIONS })).trips.filter(hasOnDemand).every((t) => t.legs.every((l) => !l.onDemand?.seats))).toBe(true);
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
    // The fixture is of 19.12, when the Oberalp road to Nätschen is closed: the way is checked as in summer.
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date('2026-12-19T06:30:00Z'), flex: cat, closures: [] });
    // A slope above Nätschen: 17 minutes on foot to the road, 11 by shuttle to Göschenen. Within a
    // quarter of an hour of the way to the stop, MOTIS found nothing at all.
    const a = await paths.trips({ from: { lat: 46.646, lon: 8.608 }, to: toRealp.from, arriveBy: false, time: '2026-12-19T08:00', lang: 'en', options: DEFAULT_OPTIONS });
    const sh = asked.find((u) => u.searchParams.get('preTransitModes')?.includes('FLEX'))!.searchParams;
    expect(sh.get('maxPreTransitTime')).toBe('2700');
    // Zürich, the other end, is far from any zone: no shuttle searched there (it halves the search).
    expect(sh.get('postTransitModes')).toBeNull();
    expect(sh.get('maxPostTransitTime')).toBeNull();
    expect(sh.get('maxDirectTime')).toBe('2700');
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
      const q = new URL(String(input)).searchParams;
      asked.push(q);
      const flex = q.get('directModes')?.includes('FLEX');
      return new Response(JSON.stringify(flex ? fixture('plan-andermatt-realp-flex') : fixture('plan-natschen')), { status: 200 });
    }) as typeof globalThis.fetch;
    const asked: URLSearchParams[] = [];
    const paths = new MotisPaths({ baseUrl: 'http://motis.test', timezone: 'Europe/Zurich', fetch, now: () => new Date('2026-12-19T06:30:00Z'), flex: cat });
    const a = await paths.trips({ from: ANDERMATT, to: REALP, arriveBy: false, time: '2026-12-19T08:00', lang: 'en', options: DEFAULT_OPTIONS });
    // Both ends in the zone: only the shuttle for the whole way is searched (a shuttle and a
    // train inside one zone is a detour), not a shuttle at each end.
    const sh = asked.find((x) => x.get('directModes')?.includes('FLEX'))!;
    expect(sh.get('preTransitModes')).toBeNull();
    expect(sh.get('postTransitModes')).toBeNull();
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
    expect(od).toMatchObject({ zone: GOTTHARD, service: 'myBuxi-Gotthard', line: 'mybuxi-Gotthard on demand' });
    expect(od.window?.start).toBeDefined();
    expect(od.fromCoord).toHaveLength(2);
    expect(p.legs.filter((l) => l.mode !== 'ondemand').length).toBeGreaterThan(0);
    expect(p.travellers).toHaveLength(3);
    expect(ticketPayload(t, travellersOf({ adults: 1, children: [] }))!.travellers).toBeUndefined();
    expect(ticketUrl('https://plaza.test/?a={adults}&k={children}', t, 'en', 'Europe/Zurich', travellersOf({ adults: 2, children: [4, 9] }))).toBe('https://plaza.test/?a=2&k=4%2C9');
  });

  it('names a shuttle from a door after the place picked on the map', () => {
    const at = (lat: number, lon: number, name = '', stopId?: string) => ({ name, lat, lon, ...(stopId ? { stopId } : {}) });
    const door = at(46.6203, 8.5712);
    const base = { scheduledDeparture: '', scheduledArrival: '', realTime: false, durationMin: 5 };
    const walk = (from: ReturnType<typeof at>, to: ReturnType<typeof at>, distanceM: number): TripLeg => ({ ...base, mode: 'walk', from, to, departure: '2026-12-18T09:00:00Z', arrival: '2026-12-18T09:00:00Z', distanceM });
    const od: TripLeg = { ...base, mode: 'onDemand', line: { name: 'myBuxi-Gotthard' }, from: door, to: at(46.6366, 8.5947, 'Andermatt', '8505165'), departure: '2026-12-18T09:00:00Z', arrival: '2026-12-18T09:08:00Z', distanceM: 4000 };
    const t: Trip = { id: 'x', departure: od.departure, arrival: od.arrival, durationMin: 8, changes: 0, legs: [walk(at(46.6203, 8.5712, 'START'), door, 0), od] };
    const p = ticketPayload(t, undefined, { from: 'Walchwilerhus, Hospental', to: 'Andermatt' })!;
    expect(p.from.name).toBe('Walchwilerhus, Hospental');
    expect(p.legs[0]!.from).toBe('Walchwilerhus, Hospental');
    // A stop keeps its own name; a long walk to the shuttle does not start at the door.
    expect(p.legs[0]!.to).toBe('Andermatt');
    const far = { ...t, legs: [walk(at(46.6203, 8.5712, 'START'), door, 800), od] };
    expect(ticketPayload(far, undefined, { from: 'Walchwilerhus, Hospental' })!.from.name).toBe('');
    // Past a longer walk: "near …", the same in the trip view (doorNames) and in the payload.
    const near = { from: 'Andermatt, Hospental', near: (p: string) => `${p} (nearby)` };
    expect(ticketPayload(far, undefined, near)!.legs[0]!.from).toBe('Andermatt, Hospental (nearby)');
    expect(doorNames(far, near)[1]).toEqual({ from: 'Andermatt, Hospental (nearby)', to: '' });
    expect(doorNames(far, near)[0]).toEqual({ from: '', to: '' });
    expect(ticketPayload(t)!.from.name).toBe('');
  });

  it('links a ride in a zone, from a pick-up point', () => {
    expect(rideUrl('https://plaza.test/ride?zone={zone}&from={from}&fromName={fromName}&adults={adults}&children={children}&lang={lang}', GOTTHARD, 'de', { lat: 46.634, lon: 8.595, name: 'Andermatt, Bahnhof' }, travellersOf({ adults: 2, children: [9] }))).toBe(
      'https://plaza.test/ride?zone=odv_31&from=46.634000%2C8.595000&fromName=Andermatt%2C%20Bahnhof&adults=2&children=9&lang=de',
    );
  });
});

describe('what a shuttle can promise (routing test of 16.12.2026)', () => {
  const NOW = new Date('2026-12-18T06:00:00Z');
  const GOESCHENEN = { lat: 46.6663, lon: 8.5887 };
  const stop = (p: { lat: number; lon: number }, name = '') => ({ name, lat: p.lat, lon: p.lon });
  const leg = (mode: TripLeg['mode'], dep: string, arr: string, from = ANDERMATT, to = GOESCHENEN, extra: Partial<TripLeg> = {}): TripLeg => ({
    mode,
    from: stop(from),
    to: stop(to),
    departure: dep,
    arrival: arr,
    scheduledDeparture: dep,
    scheduledArrival: arr,
    realTime: false,
    durationMin: Math.round((Date.parse(arr) - Date.parse(dep)) / 60000),
    distanceM: 1000,
    ...extra,
  });
  const shuttle = (dep: string, arr: string, before: boolean, from = ANDERMATT, to = GOESCHENEN, zone = GOTTHARD) => ({ ...leg('onDemand', dep, arr, from, to), onDemand: cat.ride(zone, dep, arr, before)! });
  const trip = (legs: TripLeg[]): Trip => ({ id: 'x', departure: legs[0]!.departure, arrival: legs[legs.length - 1]!.arrival, durationMin: 0, changes: 0, legs });
  const ZURICH = { lat: 47.3779, lon: 8.5403 };

  it('plans a shuttle to a train to leave 5 minutes at the platform, after the walk', () => {
    // MOTIS: shuttle 09:01-09:07, walk 2 min, IR 09:09. Two minutes for a ride whose time is only proposed.
    const t = trip([shuttle('2026-12-18T08:01:00Z', '2026-12-18T08:07:00Z', true), leg('walk', '2026-12-18T08:07:00Z', '2026-12-18T08:09:00Z', GOESCHENEN, GOESCHENEN), leg('rail', '2026-12-18T08:09:00Z', '2026-12-18T09:55:00Z', GOESCHENEN, ZURICH)]);
    const p = padConnection(t, cat);
    const s = p.legs[0]!;
    // 5 minutes plus the 2-minute walk: the shuttle arrives at 09:02.
    expect(s.arrival).toBe('2026-12-18T08:02:00.000Z');
    expect(s.departure).toBe('2026-12-18T07:56:00.000Z');
    expect(p.departure).toBe(s.departure);
    expect(p.legs[1]!.departure).toBe('2026-12-18T08:02:00.000Z');
    expect(p.legs[2]).toBe(t.legs[2]);
    expect(s.onDemand!.pickup.end).toBe(s.departure);
    expect(Date.parse(s.onDemand!.bookBy)).toBe(Date.parse(s.departure) - s.onDemand!.booking.minNoticeMin * 60_000);
    // Enough margin already, or a shuttle after the train: unchanged.
    expect(padConnection(p, cat)).toBe(p);
    const after = trip([leg('rail', '2026-12-18T08:09:00Z', '2026-12-18T09:50:00Z', ZURICH, GOESCHENEN), shuttle('2026-12-18T09:52:00Z', '2026-12-18T10:04:00Z', false, GOESCHENEN, REALP)]);
    expect(padConnection(after, cat)).toBe(after);
    expect(checkTrip(p, cat, NOW)).toBeNull();
  });

  it('times a shuttle as a van drives, not a car at the speed limit (Andermatt–Göschenen 9 min, 17.12.2026)', () => {
    // Andermatt–Göschenen beside a train, 300 s in MOTIS: 5 × 1.4 + 2 to pick up and drop off, 9 minutes (a road map: 9).
    expect(shuttleRideMs(300_000)).toBe(9 * 60_000);
    expect(shuttleRideMs(336_000)).toBe(10 * 60_000);
    expect(shuttleRideMs(6 * 60_000)).toBe(11 * 60_000);
    // To a train: picks up earlier, the walk before it with it; the train stays.
    const to = [leg('walk', '2026-12-18T07:54:00Z', '2026-12-18T07:56:00Z', ANDERMATT, ANDERMATT), leg('onDemand', '2026-12-18T07:56:00Z', '2026-12-18T08:02:00Z'), leg('walk', '2026-12-18T08:02:00Z', '2026-12-18T08:04:00Z', GOESCHENEN, GOESCHENEN), leg('rail', '2026-12-18T08:09:00Z', '2026-12-18T09:55:00Z', GOESCHENEN, ZURICH)];
    paceShuttles(to);
    expect([to[0]!.departure, to[1]!.departure, to[1]!.arrival, to[1]!.durationMin]).toEqual(['2026-12-18T07:49:00.000Z', '2026-12-18T07:51:00.000Z', '2026-12-18T08:02:00Z', 11]);
    expect(to[3]!.departure).toBe('2026-12-18T08:09:00Z');
    // From a train: arrives later, the walk after it with it.
    const from = [leg('rail', '2026-12-18T08:09:00Z', '2026-12-18T09:50:00Z', ZURICH, GOESCHENEN), leg('onDemand', '2026-12-18T09:52:00Z', '2026-12-18T09:58:00Z', GOESCHENEN, ANDERMATT), leg('walk', '2026-12-18T09:58:00Z', '2026-12-18T10:00:00Z', ANDERMATT, ANDERMATT)];
    paceShuttles(from);
    expect([from[1]!.departure, from[1]!.arrival, from[2]!.arrival]).toEqual(['2026-12-18T09:52:00Z', '2026-12-18T10:03:00.000Z', '2026-12-18T10:05:00.000Z']);
    // MOTIS's own seconds, not its minute-rounded times: 300 s beside a train, 08:56-09:01 shown; the van takes 9.
    const raw = [leg('onDemand', '2026-12-18T07:56:00Z', '2026-12-18T08:01:00Z'), leg('walk', '2026-12-18T08:01:00Z', '2026-12-18T08:04:00Z', GOESCHENEN, GOESCHENEN), leg('rail', '2026-12-18T08:09:00Z', '2026-12-18T09:55:00Z', GOESCHENEN, ZURICH)];
    paceShuttles(raw, [300_000, undefined, undefined]);
    expect([raw[0]!.departure, raw[0]!.durationMin]).toEqual(['2026-12-18T07:52:00.000Z', 9]);
    // Between two rides: only the walks move, never the train or the bus.
    const mid = [leg('rail', '2026-12-18T07:00:00Z', '2026-12-18T07:50:00Z', ZURICH, GOESCHENEN), leg('onDemand', '2026-12-18T07:52:00Z', '2026-12-18T07:58:00Z', GOESCHENEN, ANDERMATT), leg('walk', '2026-12-18T07:58:00Z', '2026-12-18T08:00:00Z', ANDERMATT, ANDERMATT), leg('bus', '2026-12-18T08:10:00Z', '2026-12-18T08:40:00Z', ANDERMATT, REALP)];
    paceShuttles(mid);
    expect([mid[2]!.departure, mid[3]!.departure]).toEqual(['2026-12-18T08:03:00.000Z', '2026-12-18T08:10:00Z']);
  });

  it('does not send a shuttle over a pass closed for the winter', () => {
    const OBERALP = { lat: 46.6585, lon: 8.671 };
    const over = shuttle('2026-12-18T08:55:00Z', '2026-12-18T09:12:00Z', false, OBERALP, REALP);
    expect(closedRoad(over)?.name).toMatch(/Oberalp/);
    expect(checkTrip(trip([leg('rail', '2026-12-18T08:33:00Z', '2026-12-18T08:54:00Z', { lat: 46.68, lon: 8.775 }, OBERALP), over]), cat, NOW)).toBe('roadClosed');
    // Its way through the box, not only its ends.
    const furka = { ...shuttle('2026-12-18T08:00:00Z', '2026-12-18T08:20:00Z', false, REALP, ANDERMATT), geometry: [[8.503, 46.598], [8.45, 46.58], [8.595, 46.634]] as [number, number][] };
    expect(closedRoad(furka)?.name).toMatch(/Furka/);
    // In summer it runs; Andermatt to Göschenen and Realp never cross a pass.
    expect(closedRoad({ ...over, departure: '2027-07-10T08:55:00Z' })).toBeUndefined();
    expect(closedRoad(shuttle('2026-12-18T08:00:00Z', '2026-12-18T08:10:00Z', false, ANDERMATT, REALP))).toBeUndefined();
    expect(closedRoad(shuttle('2026-12-18T08:00:00Z', '2026-12-18T08:06:00Z', true))).toBeUndefined();
    // Andermatt up to Nätschen is the Oberalp road: closed in December.
    expect(closedRoad(shuttle('2026-12-18T08:00:00Z', '2026-12-18T08:06:00Z', false, ANDERMATT, { lat: 46.637, lon: 8.611 }))?.name).toMatch(/Oberalp/);
  });

  it('offers no shuttle to a bus hours later, nor two rides of one service', () => {
    const late = trip([shuttle('2026-12-17T23:42:00Z', '2026-12-17T23:48:00Z', true), leg('bus', '2026-12-18T03:43:00Z', '2026-12-18T04:21:00Z', GOESCHENEN, ZURICH)]);
    expect(checkTrip(late, cat, new Date('2026-12-17T20:00:00Z'))).toBe('wait');
    // Two location groups of one route (MobiCité): one service, so one ride.
    const g = feed.zones.find((z) => z.id === GOTTHARD)!;
    const two = new FlexCatalogue({ ...feed, zones: [...feed.zones, { ...g, id: 'odv_31b', service: 'other name' }] });
    const a = shuttle('2026-12-18T08:00:00Z', '2026-12-18T08:06:00Z', true);
    const b = { ...a, departure: '2026-12-18T08:07:00Z', arrival: '2026-12-18T08:12:00Z', onDemand: { ...a.onDemand!, zone: 'odv_31b', service: 'other name' } };
    expect(checkTrip(trip([a, b]), two, NOW)).toBe('twice');
  });

  it('leaves time to book: not a ride whose deadline is in less than 5 minutes', () => {
    const s = shuttle('2026-12-18T08:00:00Z', '2026-12-18T08:08:00Z', false, ANDERMATT, REALP);
    const deadline = Date.parse(s.onDemand!.bookBy);
    expect(checkTrip(trip([s]), cat, new Date(deadline - 6 * 60_000))).toBeNull();
    expect(checkTrip(trip([s]), cat, new Date(deadline - 4 * 60_000))).toBe('tooSoon');
  });

  it('offers a shuttle for the whole way once', () => {
    const only = (dep: string) => ({ ...trip([shuttle(dep, new Date(Date.parse(dep) + 8 * 60_000).toISOString(), false, REALP, ANDERMATT)]), id: dep });
    const train = trip([leg('rail', '2026-12-18T08:05:00Z', '2026-12-18T08:20:00Z', REALP, ANDERMATT)]);
    const all = [only('2026-12-18T08:00:00Z'), only('2026-12-18T08:01:00Z'), train, only('2026-12-18T08:07:00Z')];
    expect(onceByShuttle(all, undefined, false).map((t) => t.id)).toEqual(['2026-12-18T08:00:00Z', 'x']);
    expect(onceByShuttle(all, all[1], false).map((t) => t.id)).toEqual(['2026-12-18T08:01:00Z', 'x']);
    expect(onceByShuttle(all, undefined, true).map((t) => t.id)).toEqual(['x', '2026-12-18T08:07:00Z']);
  });
});

// mybuxi's own stops and fare zones (data/mybuxi/gotthard.json, from mybuxi.ch/gotthardregion),
// put on the zone as data/scripts/build-flex.py does.
describe('mybuxi Gotthard by fare zone and virtual stop', () => {
  type Mybuxi = { zones: { id: string; name: string; summer: boolean; next: string[]; polygon: { coordinates: number[][][] } }[]; stops: { id: string; name: string; lat: number; lon: number; zone: string; uic?: string }[]; summerSeason: { from: string; to: string } };
  const mb = JSON.parse(readFileSync(new URL('../../../data/mybuxi/gotthard.json', import.meta.url), 'utf8')) as Mybuxi;
  const summer = new Set(mb.zones.filter((z) => z.summer).map((z) => z.id));
  const g = feed.zones.find((z) => z.id === GOTTHARD)!;
  const zone = {
    ...g,
    stops: mb.stops.map((s) => ({ id: `mybuxi:${s.id}`, name: s.name, lat: s.lat, lon: s.lon, fareZone: s.zone, ...(summer.has(s.zone) ? { summer: true } : {}), ...(s.uic ? { uic: s.uic } : {}) })),
    fareZones: mb.zones.map((z) => ({ id: z.id, name: z.name, summer: z.summer, next: z.next, polygon: z.polygon.coordinates[0]! })),
    summerSeason: mb.summerSeason,
    aliases: ['odv_31_summer'],
  } as FlexFeed['zones'][number];
  const mbx = new FlexCatalogue({ ...feed, zones: feed.zones.map((z) => (z.id === GOTTHARD ? zone : z)) });
  const stop = (id: string) => { const s = mb.stops.find((x) => x.id === id)!; return { lat: s.lat, lon: s.lon }; };
  const GOESCHENEN = stop('goeschenen-bahnhof');
  const REALP_STOP = stop('realp-bahnhof-mgb-autoverlad');
  const OBERALP = mb.stops.find((s) => s.zone === 'oberalppass')!;

  it('knows the summer stop group as the zone', () => {
    expect(mbx.has('odv_31_summer')).toBe(true);
    expect(mbx.idOf('odv_31_summer')).toBe(GOTTHARD);
  });

  it('counts every fare zone the road goes through', () => {
    expect(mbx.fareZonesOf(GOTTHARD, ANDERMATT, stop('hospental-bahnhof')).map((z) => z.id)).toEqual(['andermatt-hospental']);
    expect(mbx.fareZonesOf(GOTTHARD, ANDERMATT, GOESCHENEN).map((z) => z.id)).toEqual(['andermatt-hospental', 'goeschenen']);
    expect(mbx.fareZonesOf(GOTTHARD, GOESCHENEN, REALP_STOP).map((z) => z.id)).toEqual(['goeschenen', 'andermatt-hospental', 'realp-zumdorf']);
  });

  it('prices CHF 8 for the first zone and CHF 5 for each further one', () => {
    const at = '2026-12-19T08:00:00Z';
    const ride = (to: { lat: number; lon: number }) => mbx.ride(GOTTHARD, at, '2026-12-19T08:15:00Z', false, { from: ANDERMATT, to })!.fare!;
    expect(ride(stop('hospental-bahnhof')).chf).toBe(8);
    expect(ride(GOESCHENEN)).toMatchObject({ chf: 13, zones: ['Andermatt / Hospental', 'Göschenen'] });
    expect(mbx.ride(GOTTHARD, at, '2026-12-19T08:25:00Z', false, { from: GOESCHENEN, to: REALP_STOP })!.fare!.chf).toBe(18);
    // Without the ends (an old answer), the flat first-zone price.
    expect(mbx.ride(GOTTHARD, at, '2026-12-19T08:15:00Z', false)!.fare!.chf).toBe(8);
  });

  it('offers the summer stops only in their season', () => {
    const s = mbx.stopAt(GOTTHARD, OBERALP)!;
    expect(s.summer).toBe(true);
    expect(mbx.served(GOTTHARD, s, new Date('2026-12-19T08:00:00Z'))).toBe(false);
    expect(mbx.served(GOTTHARD, s, new Date('2027-07-10T08:00:00Z'))).toBe(true);
    expect(mbx.served(GOTTHARD, mbx.stopAt(GOTTHARD, GOESCHENEN)!, new Date('2026-12-19T08:00:00Z'))).toBe(true);
  });
});
