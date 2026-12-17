import { localToUtc } from '@pareto/engine';
import type { LatLon } from '@pareto/engine/types';
import type { FlexBooking, FlexFare, FlexHours, FlexStop, FlexZone, FlexZoneSummary, OnDemandRide, Trip, TripLeg } from './types.js';

/**
 * On-demand shuttles from the national GTFS-Flex feed (opentransportdata.swiss, "gtfsflex").
 * MOTIS plans the shuttle legs from the same feed (FLEX mode) but passes on only the zone's id
 * and name: this catalogue knows the rest (operator, booking rules, hours, outline), built by
 * data/scripts/build-flex.py into data/build/flex.json.
 *
 * MOTIS 2.11.4 also leaves some checks to us (tested 16.12.2026 on the j27 feed):
 *  - a shuttle for the whole way ignores the zone's days and hours (offered at 03:30, or on a
 *    weekday in a weekend-only zone);
 *  - the minimum notice is not kept (a ride that starts at the time of the search);
 *  - some chains make no sense (shuttle, one stop by bus, shuttle again).
 * `checkTrip` leaves those out; a shuttle for the whole way is moved to the first time it can run.
 */

/** data/build/flex.json, as build-flex.py writes it. */
export interface FlexFeed {
  source: string;
  publisher: string;
  version: string;
  validFrom: string;
  validTo: string;
  zones: FeedZone[];
  /** GTFS service_id → its days. `days`: Monday to Sunday, "1" when it runs. Dates YYYYMMDD. */
  services: Record<string, { days: string; from: string; to: string; added: string[]; removed: string[] }>;
}
interface FeedZone {
  id: string;
  name: string;
  service: string;
  routeId: string;
  operator: string;
  operatorUrl?: string;
  booking: FlexBooking;
  /** Minutes after midnight of the service day; past 1440 is the next morning. */
  hours: { service: string; start: number; end: number }[];
  area?: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] };
  stops?: FlexStop[];
  bbox?: [number, number, number, number];
  /**
   * The operator's fare zones (mybuxi Gotthard, data/mybuxi/gotthard.json): a ride costs the first
   * zone and each further zone the road goes through. The zone's stops name their fare zone.
   */
  fareZones?: FareZone[];
  /** Summer zones run from..to ("MM-DD", local time); their stops are not served outside it. */
  summerSeason?: { from: string; to: string };
  /** Other ids MOTIS gives the same zone (a stop group for the summer stops). */
  aliases?: string[];
}
interface FareZone {
  id: string;
  name: string;
  summer: boolean;
  next: string[];
  polygon: number[][];
}

/**
 * Prices of a ride, by service (GTFS route_short_name), for one adult. The feed has no fares;
 * these are the operators' published tariffs. A service not listed is priced when booked.
 */
export const FLEX_FARES: Record<string, FlexFare> = {
  // "1 Zone CHF 8.00, jede weitere Zone CHF 5.00", valid from 16.12.2023 (read 16.12.2026).
  // "Kinder bis 12 Jahre in Begleitung Erwachsener fahren gratis, Jugendliche bis 16 Jahre zahlen die Hälfte."
  // The price of one zone; a ride across zones is priced by FlexCatalogue.ride (its fare zones).
  'myBuxi-Gotthard': { chf: 8, furtherZone: 5, source: 'https://mybuxi.ch/gotthardregion/', freeUnder: 12, halfUnder: 16 },
};

/**
 * The seats of one vehicle, by service (GTFS route_short_name): the feed does not say. A group
 * larger than that gets no shuttle (one ride per van would be two bookings, and the vans may
 * not both be free). A service not listed: Paths warns from {@link LARGE_GROUP_WARN} people on.
 */
/**
 * A name from the feed as Paths shows it: the operator writes itself "mybuxi" (the national feed
 * still says "myBuxi Gotthardregion", "myBuxi-Gotthard"). Only for display: services stay keys as in the feed.
 */
export const operatorName = (s: string): string => s.replace(/\bmyBuxi/g, 'mybuxi');

export const FLEX_VAN_SEATS: Record<string, number> = {
  // The demo's mybuxi vans (apps/partners, the mybuxi mock): 7 seats each, small children included.
  'myBuxi-Gotthard': 7,
};
/** Without a known van size: "check with the operator" from this many people on. */
export const LARGE_GROUP_WARN = 7;

/**
 * The time the vehicle may come, as Paths says it: from the planned time on, and up to the train
 * before a train (the operator gives the exact time when the ride is booked). Minutes.
 */
export const PICKUP_WINDOW_MIN = 10;
/**
 * A shuttle to a train or a bus is planned to leave the traveller this long at the platform before
 * it leaves, after the walk to it. The operator proposes the pick-up time only when the ride is
 * booked, a shared ride makes detours for the others on board, and the train does not wait: MOTIS
 * would plan the shuttle to arrive 2 minutes before the train (routing test of 16.12.2026). Ten
 * minutes with the walk included (17.12) cost the next train in most searches: 5 plus the walk.
 * Minutes.
 */
export const SHUTTLE_MARGIN_MIN = 5;
/**
 * A shuttle to a train or a bus is not offered when the traveller would then wait longer than this
 * at the stop (a last shuttle at 00:52 for a bus at 04:43). Minutes.
 */
export const SHUTTLE_WAIT_MAX_MIN = 45;
/**
 * A ride is offered only while there is still this long to book it before the operator's deadline:
 * the time to open the app or the shop and book. Minutes.
 */
export const BOOKING_SLACK_MIN = 5;

/**
 * MOTIS times a shuttle as a car at the speed limits of OpenStreetMap: Andermatt–Göschenen up the
 * Schöllenen hairpins in 6 minutes, where a road map says 9 and a van stops to let people on and
 * off (Cyprien, 17.12.2026). A shuttle is planned this many times slower than MOTIS says...
 */
export const SHUTTLE_PACE = 1.4;
/**
 * ...plus this long to pick up and drop off (a minute each). MOTIS gives a shuttle beside a train in
 * whole minutes (Andermatt–Göschenen 300 s, 336 s alone): 5 × 1.4 + 2 = 9, as a road map says. Minutes.
 */
export const SHUTTLE_STOP_MIN = 2;

/** How long a shuttle takes, from what MOTIS says: {@link SHUTTLE_PACE} and {@link SHUTTLE_STOP_MIN}, to the next whole minute. */
export function shuttleRideMs(motisMs: number): number {
  return Math.ceil((motisMs * SHUTTLE_PACE + SHUTTLE_STOP_MIN * 60_000) / 60_000) * 60_000;
}

/**
 * The shuttles of a trip timed as a van drives ({@link shuttleRideMs}). A shuttle to a train or a
 * bus leaves earlier (the legs before it with it); one at the end arrives later (the legs after it
 * with it). Only walks move with it, never a train or a bus. `motisMs`: MOTIS's own time of each
 * leg (its leg times are whole minutes: 336 s shows as 5 minutes). The legs are changed in place.
 */
export function paceShuttles(legs: TripLeg[], motisMs: (number | undefined)[] = []): void {
  const shift = (l: TripLeg, by: number) => {
    const iso = (t: string) => new Date(ms(t) + by).toISOString();
    l.departure = iso(l.departure);
    l.arrival = iso(l.arrival);
    l.scheduledDeparture = iso(l.scheduledDeparture);
    l.scheduledArrival = iso(l.scheduledArrival);
    for (const end of [l.from, l.to]) for (const key of ['arrival', 'departure', 'scheduledArrival', 'scheduledDeparture'] as const) if (end[key]) end[key] = iso(end[key]!);
  };
  legs.forEach((l, k) => {
    if (l.mode !== 'onDemand') return;
    const took = ms(l.arrival) - ms(l.departure);
    const extra = shuttleRideMs(motisMs[k] ?? took) - took;
    if (extra <= 0) return;
    const toTransit = legs.slice(k + 1).some((x) => !isStreet(x));
    const fromTransit = legs.slice(0, k).some((x) => !isStreet(x));
    const iso = (t: number) => new Date(t).toISOString();
    // The walks next to it, up to the train or bus before it (or after it).
    const walksBefore = () => { const out: TripLeg[] = []; for (let j = k - 1; j >= 0 && isStreet(legs[j]!); j--) out.push(legs[j]!); return out; };
    const walksAfter = () => { const out: TripLeg[] = []; for (let j = k + 1; j < legs.length && isStreet(legs[j]!); j++) out.push(legs[j]!); return out; };
    if (toTransit && !fromTransit) {
      for (const x of walksBefore()) shift(x, -extra);
      l.departure = l.scheduledDeparture = iso(ms(l.departure) - extra);
      l.from = { ...l.from, departure: l.departure, scheduledDeparture: l.departure, ...(l.from.arrival ? { arrival: l.departure, scheduledArrival: l.departure } : {}) };
    } else {
      for (const x of walksAfter()) shift(x, extra);
      l.arrival = l.scheduledArrival = iso(ms(l.arrival) + extra);
      l.to = { ...l.to, arrival: l.arrival, scheduledArrival: l.arrival, ...(l.to.departure ? { departure: l.arrival, scheduledDeparture: l.arrival } : {}) };
    }
    l.durationMin = Math.round((ms(l.arrival) - ms(l.departure)) / 60_000);
  });
}

/**
 * Pass roads that close in winter. OpenStreetMap does not say, so MOTIS sends the shuttle over the
 * Oberalp or the Furka in December. A shuttle whose way crosses one of these boxes in its closed
 * season is not offered. The dates are those of a usual year (the roads close with the first heavy
 * snow and open when cleared): 2026 closures were Furka 28.10, Gotthard 5.11, Oberalp 17.11
 * (alpen-paesse.ch, astra.admin.ch). The Oberalp is closed from the Andermatt end of its road
 * (Andermatt–Tschamut): Nätschen is reached by train in winter. Andermatt itself, the Schöllenen
 * and the Unteralp road stay outside the box.
 */
export interface RoadClosure {
  name: string;
  /** west, south, east, north */
  box: [number, number, number, number];
  /** Closed from this day to that one, "MM-DD", across the new year. */
  from: string;
  to: string;
}
export const WINTER_CLOSURES: RoadClosure[] = [
  { name: 'Gotthardpass (Hospental–Airolo)', box: [8.545, 46.54, 8.6, 46.605], from: '10-15', to: '06-15' },
  { name: 'Furkapass (Realp–Oberwald)', box: [8.38, 46.55, 8.492, 46.61], from: '10-15', to: '06-15' },
  { name: 'Oberalppass (Andermatt–Tschamut)', box: [8.603, 46.627, 8.72, 46.68], from: '11-01', to: '05-31' },
];

/** A stop zone picks up this close to one of its stops. Metres. */
const STOP_ZONE_M = 150;
/** The end of a shuttle is at a stop of its zone this close to it (MOTIS's ends, a station's own position). Metres. */
const AT_STOP_M = 300;

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const hm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

function addDays(ymd: string, n: number): string {
  const d = new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))) + n * DAY_MS);
  return d.toISOString().slice(0, 10);
}
/** Monday 0 … Sunday 6. */
const weekday = (ymd: string) => (new Date(`${ymd}T12:00:00Z`).getUTCDay() + 6) % 7;

function localDate(t: Date, timezone: string): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
  return p.slice(0, 10);
}

function inRing(p: LatLon, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > p.lat !== yj > p.lat && p.lon < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inPolygon(p: LatLon, rings: number[][][]): boolean {
  const [outer, ...holes] = rings;
  return !!outer && inRing(p, outer) && !holes.some((h) => inRing(p, h));
}
const flatM = (a: LatLon, b: LatLon) => Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

export interface Window {
  start: Date;
  end: Date;
}

export class FlexCatalogue {
  private readonly byId = new Map<string, FeedZone>();
  constructor(
    readonly feed: FlexFeed,
    private readonly timezone = 'Europe/Zurich',
    private readonly fares: Record<string, FlexFare> = FLEX_FARES,
    private readonly vans: Record<string, number> = FLEX_VAN_SEATS,
  ) {
    for (const z of feed.zones) {
      this.byId.set(z.id, z);
      for (const a of z.aliases ?? []) this.byId.set(a, z);
    }
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  /** The zone's own id (an alias, such as a summer stop group, gives the zone it belongs to). */
  idOf(id: string): string {
    return this.byId.get(id)?.id ?? id;
  }

  /** The zone's stop nearest a point, within {@link AT_STOP_M}. */
  stopAt(id: string, p: LatLon): FlexStop | undefined {
    let best: FlexStop | undefined;
    for (const s of this.byId.get(id)?.stops ?? []) if (flatM(s, p) <= AT_STOP_M && (!best || flatM(s, p) < flatM(best, p))) best = s;
    return best;
  }

  /** The stop is served on the local day of `t` (a stop of a summer zone only in the summer season). */
  served(id: string, s: FlexStop, t: Date): boolean {
    const season = this.byId.get(id)?.summerSeason;
    if (!s.summer || !season) return true;
    const md = localDate(t, this.timezone).slice(5);
    return season.from <= season.to ? md >= season.from && md <= season.to : md >= season.from || md <= season.to;
  }

  /** The fare zone of a point: its stop's, else the zone it is in, else the nearest. */
  private fareZoneAt(z: FeedZone, p: LatLon): FareZone | undefined {
    const zones = z.fareZones ?? [];
    if (!zones.length) return undefined;
    const s = this.stopAt(z.id, p);
    const byStop = s?.fareZone ? zones.find((f) => f.id === s.fareZone) : undefined;
    if (byStop) return byStop;
    const inside = zones.find((f) => inRing(p, f.polygon));
    if (inside) return inside;
    const near = (f: FareZone) => Math.min(...f.polygon.map(([lon, lat]) => flatM({ lat: lat!, lon: lon! }, p)));
    return [...zones].sort((a, b) => near(a) - near(b))[0];
  }

  /** The fare zones a ride from one point to another goes through by road, both ends included. */
  fareZonesOf(id: string, from: LatLon, to: LatLon): { id: string; name: string }[] {
    const z = this.byId.get(id);
    if (!z?.fareZones?.length) return [];
    const a = this.fareZoneAt(z, from);
    const b = this.fareZoneAt(z, to);
    if (!a || !b) return [];
    const by = new Map(z.fareZones.map((f) => [f.id, f]));
    const prev = new Map<string, string>([[a.id, '']]);
    const queue = [a.id];
    while (queue.length) {
      const c = queue.shift()!;
      if (c === b.id) break;
      for (const n of by.get(c)?.next ?? []) if (!prev.has(n)) (prev.set(n, c), queue.push(n));
    }
    if (!prev.has(b.id)) return [{ id: a.id, name: a.name }, { id: b.id, name: b.name }];
    const path: { id: string; name: string }[] = [];
    for (let c = b.id; c; c = prev.get(c)!) path.unshift({ id: c, name: by.get(c)!.name });
    return path;
  }

  private runs(serviceId: string, ymd: string): boolean {
    const s = this.feed.services[serviceId];
    if (!s) return false;
    const d = ymd.replace(/-/g, '');
    if (s.removed.includes(d)) return false;
    if (s.added.includes(d)) return true;
    return d >= s.from && d <= s.to && s.days[weekday(ymd)] === '1';
  }

  private at(ymd: string, min: number): Date {
    const day = addDays(ymd, Math.floor(min / 1440));
    return localToUtc(day, hm(min % 1440), this.timezone);
  }

  /** The times the zone picks up whose service day is between these local dates. */
  windows(id: string, fromDay: string, toDay: string): Window[] {
    const z = this.byId.get(id);
    if (!z) return [];
    const out: Window[] = [];
    for (let d = fromDay; d <= toDay; d = addDays(d, 1))
      for (const h of z.hours) if (this.runs(h.service, d)) out.push({ start: this.at(d, h.start), end: this.at(d, h.end) });
    return out.sort((a, b) => a.start.getTime() - b.start.getTime());
  }

  /** The windows around an instant: from the day before (a night past midnight) to `days` after. */
  private around(id: string, t: Date, days = 1): Window[] {
    const d = localDate(t, this.timezone);
    return this.windows(id, addDays(d, -1), addDays(d, days));
  }

  /** The window the whole ride from `start` to `end` fits in, if one does. */
  windowOf(id: string, start: Date, end: Date): Window | undefined {
    return this.around(id, start).find((w) => w.start <= start && end <= w.end);
  }

  openAt(id: string, t: Date): boolean {
    return !!this.windowOf(id, t, t);
  }

  /** The first instant from `t` on when the zone picks up, within a week. */
  nextOpen(id: string, t: Date): Date | undefined {
    for (const w of this.around(id, t, 7)) {
      if (w.end <= t) continue;
      return w.start > t ? w.start : t;
    }
    return undefined;
  }

  /** The last instant up to `t` when a ride of `durMs` can end. */
  lastOpen(id: string, t: Date, durMs: number): Date | undefined {
    const d = localDate(t, this.timezone);
    const ws = this.windows(id, addDays(d, -7), addDays(d, 1)).reverse();
    for (const w of ws) {
      if (w.start.getTime() + durMs > t.getTime()) continue;
      return w.end < t ? w.end : t;
    }
    return undefined;
  }

  /** The point is where the zone picks up. */
  contains(id: string, p: LatLon): boolean {
    const z = this.byId.get(id);
    if (!z) return false;
    if (z.area) {
      const polys = z.area.type === 'Polygon' ? [z.area.coordinates as number[][][]] : (z.area.coordinates as number[][][][]);
      return polys.some((rings) => inPolygon(p, rings));
    }
    return (z.stops ?? []).some((s) => flatM(s, p) <= STOP_ZONE_M);
  }

  summary(id: string): FlexZoneSummary | null {
    const z = this.byId.get(id);
    if (!z) return null;
    return {
      id: z.id,
      name: operatorName(z.name),
      service: z.service,
      operator: z.operator,
      // Fare zones as the outline, and the stops where it picks up (mybuxi Gotthard): a zone of stops.
      kind: z.stops?.length ? 'stops' : 'area',
      bbox: z.bbox ?? [0, 0, 0, 0],
      ...(z.area ? { area: z.area } : {}),
      ...(z.stops ? { stops: z.stops } : {}),
    };
  }

  /** The zones that overlap a section of the map. */
  zonesIn(min: LatLon, max: LatLon): FlexZoneSummary[] {
    return this.feed.zones
      .filter((z) => z.bbox && z.bbox[0] <= max.lon && z.bbox[2] >= min.lon && z.bbox[1] <= max.lat && z.bbox[3] >= min.lat)
      .map((z) => this.summary(z.id)!);
  }

  /**
   * The zone's hours as a week: the days with the same times put together. Services of
   * holidays only (no weekday of their own) are left out.
   */
  hours(id: string): FlexHours[] {
    const z = this.byId.get(id);
    if (!z) return [];
    const by = new Map<string, number[]>();
    for (const h of z.hours) {
      const s = this.feed.services[h.service];
      if (!s) continue;
      const key = `${h.start}-${h.end}`;
      const days = by.get(key) ?? [0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < 7; i++) if (s.days[i] === '1') days[i] = 1;
      by.set(key, days);
    }
    // A day that has two sets of times keeps both (Publicar Vaud: morning and afternoon).
    return [...by.entries()]
      .filter(([, d]) => d.some(Boolean))
      .map(([k, d]) => {
        const [s, e] = k.split('-').map(Number) as [number, number];
        return { days: d.join(''), start: hm(s), end: hm(e) };
      })
      .sort((a, b) => a.days.indexOf('1') - b.days.indexOf('1') || a.start.localeCompare(b.start));
  }

  fare(id: string): FlexFare | undefined {
    const z = this.byId.get(id);
    return z ? this.fares[z.service] : undefined;
  }

  /** The seats of one vehicle of a zone, when known. */
  vanSeats(id: string): number | undefined {
    const z = this.byId.get(id);
    return z ? this.vans[z.service] : undefined;
  }

  /** The GTFS route of a zone: zones of one route are one service. */
  routeOf(id: string): string | undefined {
    return this.byId.get(id)?.routeId;
  }

  booking(id: string): FlexBooking | undefined {
    return this.byId.get(id)?.booking;
  }

  /** A zone in full, at the instant `now`; `pickups` are given by the caller for an area. */
  zone(id: string, now: Date, pickups: FlexStop[]): FlexZone | null {
    const z = this.byId.get(id);
    const s = this.summary(id);
    if (!z || !s) return null;
    const open = this.openAt(id, now);
    const next = open ? undefined : this.nextOpen(id, now);
    const fare = this.fare(id);
    return {
      ...s,
      ...(z.operatorUrl ? { operatorUrl: z.operatorUrl } : {}),
      booking: z.booking,
      hours: this.hours(id),
      ...(fare ? { fare } : {}),
      now: now.toISOString(),
      open,
      ...(next ? { opensAt: next.toISOString() } : {}),
      pickups: z.stops ? z.stops.filter((p) => this.served(id, p, now)) : pickups,
    };
  }

  /**
   * The on-demand part of a leg. `beforeTransit`: the shuttle takes the traveller to a train or
   * a bus, and must be there in time.
   */
  ride(id: string, departure: string, arrival: string, beforeTransit: boolean, ends?: { from: LatLon; to: LatLon }): OnDemandRide | null {
    const z = this.byId.get(id);
    if (!z) return null;
    const dep = new Date(departure).getTime();
    const w = PICKUP_WINDOW_MIN * 60_000;
    const pickup = beforeTransit ? { start: new Date(dep - w).toISOString(), end: departure } : { start: departure, end: new Date(dep + w).toISOString() };
    // Not before the zone opens (a 06:05 ride to a train in a zone that opens at 06:00), nor after it closes.
    const open = this.windowOf(id, new Date(departure), new Date(arrival));
    if (open) {
      if (new Date(pickup.start) < open.start) pickup.start = open.start.toISOString();
      if (new Date(pickup.end) > open.end) pickup.end = open.end.toISOString();
    }
    // The notice counts from the time asked of the operator (the planned pick-up, as the shop
    // asks it), not from the start of the window: that would take 10 more minutes before a train.
    const pickAt = dep;
    const base = this.fare(id);
    // By fare zone: the first zone, then each further one the road goes through.
    const zones = ends ? this.fareZonesOf(id, ends.from, ends.to) : [];
    const fare = base && zones.length ? { ...base, chf: base.chf + (base.furtherZone ?? 0) * (zones.length - 1), zones: zones.map((x) => x.name) } : base;
    const vanSeats = this.vanSeats(id);
    return {
      zone: z.id,
      name: operatorName(z.name),
      service: z.service,
      operator: z.operator,
      pickup,
      booking: z.booking,
      bookBy: new Date(pickAt - z.booking.minNoticeMin * 60_000).toISOString(),
      ...(z.booking.maxNoticeMin ? { bookFrom: new Date(pickAt - z.booking.maxNoticeMin * 60_000).toISOString() } : {}),
      ...(fare ? { fare } : {}),
      ...(vanSeats ? { vanSeats } : {}),
    };
  }
}

const ROAD = new Set(['bus', 'tram']);
const ms = (iso: string) => new Date(iso).getTime();
const isStreet = (l: TripLeg) => l.mode === 'walk' || l.mode === 'bike' || l.mode === 'ebike' || l.mode === 'sharedBike' || l.mode === 'car';

/** Why a trip with a shuttle cannot be offered, or null when it can. */
export type FlexRefusal = 'unknownZone' | 'closed' | 'tooSoon' | 'tooEarly' | 'twice' | 'detour' | 'roadClosed' | 'summerOnly' | 'wait' | 'groupTooLarge';

/**
 * Whether the shuttles of a trip can be booked as planned, at the instant `now`:
 *  - each shuttle runs in its zone's hours, the whole ride (MOTIS does not check a shuttle for
 *    the whole way);
 *  - it can still be booked (minimum notice) and already be (maximum notice);
 *  - it can still be booked, with {@link BOOKING_SLACK_MIN} to spare;
 *  - one shuttle per zone and per service, at the start or the end of the trip;
 *  - its way crosses no pass road closed for the winter, nor starts or ends at a stop of a
 *    summer zone out of its season (MOTIS does not keep the days of a shuttle for the whole way);
 *  - the traveller does not wait for hours at the stop it takes them to;
 *  - the group (`people`) fits in one van, where the van's size is known;
 *  - no public transport inside the zone the shuttle already serves, when the trip starts and
 *    ends in it (shuttle, bus, shuttle), nor back into it after the shuttle left it.
 */
export function checkTrip(trip: Trip, cat: FlexCatalogue, now: Date, closures: RoadClosure[] = WINTER_CLOSURES, people = 1): FlexRefusal | null {
  const rides = trip.legs.filter((l) => !isStreet(l));
  const flex = rides.filter((l) => l.mode === 'onDemand');
  if (!flex.length) return null;
  const zones = flex.map((l) => l.onDemand?.zone ?? '');
  if (zones.some((z) => !cat.has(z))) return 'unknownZone';
  if (new Set(zones).size < zones.length) return 'twice';
  if (zones.some((z) => people > (cat.vanSeats(z) ?? Infinity))) return 'groupTooLarge';
  // Two zones of one service (MobiCité: a ride to a stop of one group, another ride from it).
  const services = flex.map((l) => cat.routeOf(l.onDemand!.zone) ?? l.onDemand!.service);
  if (new Set(services).size < services.length) return 'twice';
  for (const l of flex) {
    const i = rides.indexOf(l);
    if (i !== 0 && i !== rides.length - 1) return 'twice';
  }
  for (const l of flex) {
    const z = l.onDemand!;
    // The whole ride and its pick-up window, in the zone's hours.
    const start = Math.min(ms(z.pickup.start), ms(l.departure));
    const end = Math.max(ms(z.pickup.end), ms(l.arrival));
    if (!cat.windowOf(z.zone, new Date(start), new Date(end))) return 'closed';
    if (ms(z.bookBy) < now.getTime() + BOOKING_SLACK_MIN * 60_000) return 'tooSoon';
    if (z.bookFrom && new Date(z.bookFrom) > now) return 'tooEarly';
  }
  if (flex.some((l) => closedRoad(l, closures))) return 'roadClosed';
  for (const l of flex) {
    const z = l.onDemand!.zone;
    for (const p of [l.from, l.to]) {
      const s = cat.stopAt(z, p);
      if (s && !cat.served(z, s, new Date(l.departure))) return 'summerOnly';
    }
  }
  const lead = rides[0]?.mode === 'onDemand' ? rides[0] : undefined;
  if (lead && rides[1] && ms(rides[1].departure) - ms(lead.arrival) > SHUTTLE_WAIT_MAX_MIN * 60_000) return 'wait';
  const first = trip.legs[0];
  const last = trip.legs[trip.legs.length - 1];
  for (const l of flex) {
    const zone = l.onDemand!.zone;
    const others = rides.filter((r) => r !== l);
    if (!others.length) continue;
    // Starts and ends in the zone: the shuttle could go the whole way.
    if (first && last && cat.contains(zone, first.from) && cat.contains(zone, last.to)) return 'detour';
    // Out of the zone by shuttle, then back into it.
    const i = rides.indexOf(l);
    if (i === 0 && others.some((r) => cat.contains(zone, r.to) && !cat.contains(zone, r.from))) return 'detour';
    if (i === rides.length - 1 && others.some((r) => cat.contains(zone, r.from) && !cat.contains(zone, r.to)) && cat.contains(zone, first!.from)) return 'detour';
  }
  return null;
}

/** "MM-DD" of an instant, local time. */
function monthDay(t: Date, timezone = 'Europe/Zurich'): string {
  return localDate(t, timezone).slice(5);
}

/** The pass road closed for the winter that a shuttle's way crosses on its day, if any. */
export function closedRoad(l: TripLeg, closures: RoadClosure[] = WINTER_CLOSURES): RoadClosure | undefined {
  const day = monthDay(new Date(l.departure));
  const points: [number, number][] = [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat], ...((l.geometry ?? []) as [number, number][])];
  return closures.find((c) => {
    const closed = c.from <= c.to ? day >= c.from && day <= c.to : day >= c.from || day <= c.to;
    if (!closed) return false;
    const [w, s, e, n] = c.box;
    return points.some(([lon, lat]) => lon >= w && lon <= e && lat >= s && lat <= n);
  });
}

/**
 * A shuttle to a train or a bus, moved earlier so that the traveller is at the platform
 * {@link SHUTTLE_MARGIN_MIN} before the train leaves (MOTIS plans it to the minute). The walks
 * before it move with it; the pick-up window and the booking deadline follow.
 */
export function padConnection(trip: Trip, cat: FlexCatalogue, marginMin = SHUTTLE_MARGIN_MIN): Trip {
  const legs = trip.legs;
  const k = legs.findIndex((l) => l.mode === 'onDemand' && !!l.onDemand);
  if (k < 0 || legs.slice(0, k).some((l) => !isStreet(l))) return trip;
  const n = legs.findIndex((l, i) => i > k && !isStreet(l));
  if (n < 0) return trip;
  const walk = legs.slice(k + 1, n).reduce((sum, l) => sum + (ms(l.arrival) - ms(l.departure)), 0);
  const short = marginMin * 60_000 + walk - (ms(legs[n]!.departure) - ms(legs[k]!.arrival));
  if (short <= 0) return trip;
  const iso = (t: string) => new Date(ms(t) - short).toISOString();
  const moved = legs.map((l, i) => {
    if (i >= n) return l;
    const m: TripLeg = { ...l, from: { ...l.from }, to: { ...l.to }, departure: iso(l.departure), arrival: iso(l.arrival), scheduledDeparture: iso(l.scheduledDeparture), scheduledArrival: iso(l.scheduledArrival) };
    for (const end of [m.from, m.to]) for (const key of ['arrival', 'departure', 'scheduledArrival', 'scheduledDeparture'] as const) if (end[key]) end[key] = iso(end[key]!);
    if (i === k) m.onDemand = cat.ride(l.onDemand!.zone, m.departure, m.arrival, true, m) ?? l.onDemand!;
    return m;
  });
  const departure = moved[0]!.departure;
  return { ...trip, legs: moved, departure, durationMin: Math.round((ms(trip.arrival) - ms(departure)) / 60000) };
}

/**
 * MOTIS puts a hop by bus inside the zone next to a shuttle (train to Andermatt, bus 422 one stop
 * to "Reuss Parking", shuttle from there): the shuttle comes to the stop of the bus instead, at
 * the time the bus would leave (or takes the traveller on to where the bus would go).
 */
export function mergeHops(trip: Trip, cat: FlexCatalogue): Trip {
  let legs = trip.legs;
  // From the last shuttle to the first: a merge changes the places of the legs after it.
  for (const k of legs.flatMap((l, i) => (l.mode === 'onDemand' && l.onDemand ? [i] : [])).reverse()) {
    const zone = legs[k]!.onDemand!.zone;
    const hop = (j: number) => {
      const r = legs[j];
      return !!r && !isStreet(r) && r.mode !== 'onDemand' && (ROAD.has(r.mode) || r.durationMin <= 3) && cat.contains(zone, r.from) && cat.contains(zone, r.to);
    };
    let before = k - 1;
    while (before >= 0 && isStreet(legs[before]!)) before--;
    let after = k + 1;
    while (after < legs.length && isStreet(legs[after]!)) after++;
    const s = legs[k]!;
    const last = !legs.slice(k + 1).some((l) => !isStreet(l));
    const first = !legs.slice(0, k).some((l) => !isStreet(l));
    if (last && before >= 0 && hop(before)) {
      const r = legs[before]!;
      // The shuttle has no timetable: it leaves once the traveller is at the stop, not when the bus would.
      const walkIn = legs[before - 1];
      const dep = walkIn && isStreet(walkIn) ? ms(walkIn.arrival) : ms(r.departure);
      const arr = dep + (ms(s.arrival) - ms(s.departure)) + (ms(r.arrival) - ms(r.departure));
      const shift = arr - ms(s.arrival);
      const iso = (t: number) => new Date(t).toISOString();
      const merged: TripLeg = { ...s, from: r.from, departure: iso(dep), scheduledDeparture: iso(dep), arrival: iso(arr), scheduledArrival: iso(arr), durationMin: Math.round((arr - dep) / 60000), distanceM: r.distanceM + s.distanceM, ...(r.geometry && s.geometry ? { geometry: [...r.geometry, ...s.geometry] } : {}) };
      merged.onDemand = cat.ride(zone, merged.departure, merged.arrival, false, merged) ?? s.onDemand!;
      const moved = legs.slice(k + 1).map((l) => ({ ...l, departure: iso(ms(l.departure) + shift), arrival: iso(ms(l.arrival) + shift), scheduledDeparture: iso(ms(l.scheduledDeparture) + shift), scheduledArrival: iso(ms(l.scheduledArrival) + shift) }));
      legs = [...legs.slice(0, before), merged, ...moved];
      const end = legs[legs.length - 1]!.arrival;
      trip = { ...trip, arrival: end, durationMin: Math.round((ms(end) - ms(trip.departure)) / 60000) };
    } else if (first && after < legs.length && hop(after)) {
      const r = legs[after]!;
      const later = legs.slice(after + 1).some((l) => !isStreet(l));
      const merged: TripLeg = { ...s, to: r.to, arrival: r.arrival, scheduledArrival: r.scheduledArrival, durationMin: Math.round((new Date(r.arrival).getTime() - new Date(s.departure).getTime()) / 60000), distanceM: r.distanceM + s.distanceM, ...(r.geometry && s.geometry ? { geometry: [...s.geometry, ...r.geometry] } : {}) };
      merged.onDemand = cat.ride(zone, merged.departure, merged.arrival, later, merged) ?? s.onDemand!;
      legs = [...legs.slice(0, k), merged, ...legs.slice(after + 1)];
    }
  }
  if (legs === trip.legs) return trip;
  const rides = legs.filter((l) => !isStreet(l)).length;
  return { ...trip, legs, changes: Math.max(0, rides - 1) };
}

/**
 * A shuttle for the whole way, moved to the first time it can be booked and run: from the time
 * asked (or the minimum notice, if later), into the zone's hours. `arriveBy`: the last time it
 * arrives by the time asked. Null when it cannot run within a week.
 */
export function retimeDirect(trip: Trip, cat: FlexCatalogue, asked: Date, now: Date, arriveBy: boolean): Trip | null {
  const l = trip.legs.find((x) => x.mode === 'onDemand');
  const z = l?.onDemand;
  if (!l || !z || !cat.has(z.zone)) return null;
  const start = new Date(trip.departure).getTime();
  const durMs = new Date(trip.arrival).getTime() - start;
  const legOffset = new Date(l.departure).getTime() - start;
  const legDur = new Date(l.arrival).getTime() - new Date(l.departure).getTime();
  const notice = ((cat.booking(z.zone)?.minNoticeMin ?? 0) + BOOKING_SLACK_MIN) * 60_000;
  const earliest = Math.max(now.getTime() + notice, arriveBy ? 0 : asked.getTime());
  let dep: number;
  if (arriveBy) {
    const end = cat.lastOpen(z.zone, new Date(asked.getTime() - (durMs - legOffset - legDur)), legDur);
    if (!end) return null;
    dep = end.getTime() - legDur - legOffset;
    if (dep < earliest) return null;
  } else {
    const open = cat.nextOpen(z.zone, new Date(earliest + legOffset));
    if (!open) return null;
    dep = open.getTime() - legOffset;
    if (!cat.windowOf(z.zone, new Date(dep + legOffset), new Date(dep + legOffset + legDur))) {
      // Opens too close to its end: the next window.
      const later = cat.nextOpen(z.zone, new Date(cat.windowOf(z.zone, new Date(dep + legOffset), new Date(dep + legOffset))?.end.getTime() ?? dep + legOffset + 1));
      if (!later) return null;
      dep = later.getTime() - legOffset;
    }
  }
  const shift = dep - start;
  if (shift === 0) return trip;
  const move = (iso: string | undefined) => (iso ? new Date(new Date(iso).getTime() + shift).toISOString() : iso);
  const legs = trip.legs.map((x) => {
    const moved: TripLeg = {
      ...x,
      departure: move(x.departure)!,
      arrival: move(x.arrival)!,
      scheduledDeparture: move(x.scheduledDeparture)!,
      scheduledArrival: move(x.scheduledArrival)!,
    };
    if (x.onDemand) moved.onDemand = cat.ride(x.onDemand.zone, moved.departure, moved.arrival, false, moved)!;
    return moved;
  });
  return { ...trip, departure: move(trip.departure)!, arrival: move(trip.arrival)!, legs };
}

/** Pick-up points of an area: the stops of the timetable inside its outline. */
export function pickupsInside(cat: FlexCatalogue, id: string, stops: (LatLon & { stopId: string; name: string; importance: number })[], max = 40): FlexStop[] {
  return stops
    .filter((s) => cat.contains(id, s))
    .sort((a, b) => b.importance - a.importance)
    .slice(0, max)
    .map((s) => ({ id: s.stopId, name: s.name, lat: s.lat, lon: s.lon }));
}

