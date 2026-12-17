import { decodePolyline, localToUtc, mapMode, stationId } from '@pareto/engine';
import type { LatLon, LegMode } from '@pareto/engine/types';
import type {
  Departure,
  FlexZone,
  FlexZoneSummary,
  Endpoint,
  Journey,
  LineRef,
  MapStop,
  Notice,
  PathsPlace,
  PathsProvider,
  Run,
  StopBoard,
  StopLine,
  TransitGroup,
  Trip,
  TripLeg,
  TripOptions,
  TripStop,
  TripsAnswer,
  TripsQuery,
} from './types.js';
import type { PathsExtras } from './extras.js';
import { withSeats, type FlexSeats } from './seats.js';
import { checkTrip, mergeHops, operatorName, padConnection, paceShuttles, pickupsInside, retimeDirect, type FlexCatalogue, type RoadClosure } from './flex.js';
import { BadRequest } from './http.js';
import { parkRailTrips, type ParkRailDeps } from './parkRail.js';
import { tripId } from './tripId.js';
import { TRANSIT_GROUPS } from './types.js';

export { tripId };

/** The shapes of the MOTIS answers that Paths reads. */
interface MPeriod {
  start?: string;
  end?: string;
}
interface MAlert {
  headerText: string;
  descriptionText: string;
  url?: string;
  severityLevel?: string;
  /** When the situation applies (GTFS-RT: active_period, as the Swiss service alerts fill it). */
  impactPeriod?: MPeriod[];
  communicationPeriod?: MPeriod[];
}
interface MPlace {
  name: string;
  stopId?: string;
  parentId?: string;
  lat: number;
  lon: number;
  importance?: number;
  arrival?: string;
  departure?: string;
  scheduledArrival?: string;
  scheduledDeparture?: string;
  track?: string;
  scheduledTrack?: string;
  cancelled?: boolean;
  modes?: string[];
  alerts?: MAlert[];
  /** On a FLEX leg: the zone (GTFS-Flex location or location group) and the hours of its service day. */
  flex?: string;
  flexId?: string;
  flexStartPickupDropOffWindow?: string;
  flexEndPickupDropOffWindow?: string;
}
interface MMatch {
  type: 'STOP' | 'ADDRESS' | 'PLACE';
  name: string;
  id: string;
  lat: number;
  lon: number;
  street?: string;
  houseNumber?: string;
  zip?: string;
  areas?: { name: string; adminLevel: number; default?: boolean }[];
  modes?: string[];
}
interface MStopTime {
  place: MPlace;
  mode: string;
  realTime: boolean;
  headsign: string;
  tripTo?: MPlace;
  agencyName?: string;
  agencyId?: string;
  routeType?: number;
  tripId: string;
  routeShortName?: string;
  tripShortName?: string;
  displayName?: string;
  cancelled?: boolean;
  tripCancelled?: boolean;
}
interface MLeg {
  mode: string;
  from: MPlace;
  to: MPlace;
  duration: number;
  startTime: string;
  endTime: string;
  scheduledStartTime: string;
  scheduledEndTime: string;
  realTime: boolean;
  distance?: number;
  headsign?: string;
  category?: { id: string; name: string; shortName: string };
  agencyName?: string;
  agencyId?: string;
  routeType?: number;
  tripId?: string;
  routeShortName?: string;
  tripShortName?: string;
  displayName?: string;
  cancelled?: boolean;
  intermediateStops?: MPlace[];
  legGeometry?: { points: string; precision: number };
  alerts?: MAlert[];
  bikesAllowed?: boolean;
  wheelchairAccessible?: 'ACCESSIBLE' | 'NOT_ACCESSIBLE';
}
interface MItinerary {
  duration: number;
  startTime: string;
  endTime: string;
  transfers: number;
  legs: MLeg[];
}
interface MPlan {
  direct?: MItinerary[];
  itineraries?: MItinerary[];
  nextPageCursor?: string;
  previousPageCursor?: string;
}

export interface MotisPathsOptions {
  baseUrl: string;
  timezone: string;
  fetch?: typeof fetch;
  /** The clock of the service; the real one when absent. */
  now?: () => Date;
  /** The timetable says which vehicles carry bikes (GTFS bikes_allowed). Without it, none is left out. */
  bikeCarriage?: boolean;
  /**
   * Park and rail as Pareto plans it: with it, "by car to the first stop" drives to a P+Rail car
   * park (see parkRail.ts). Without it, MOTIS lets the car be left at any stop.
   */
  parkRail?: ParkRailDeps;
  /** Occupancy forecast (and, for the API, formation and fares): apps/otd-gateway. */
  extras?: PathsExtras;
  /**
   * The on-demand zones (GTFS-Flex, data/build/flex.json). With it, MOTIS is asked for shuttles
   * (FLEX mode, the same feed loaded as a dataset of its own) to and from the stops and for the
   * whole way, and what MOTIS does not check of them is checked here (flex.ts).
   */
  flex?: FlexCatalogue;
  /** Roads closed for a season, that no shuttle takes (default: the winter passes, flex.ts). */
  closures?: RoadClosure[];
  /** Seats in the vans, from the operators that say (seats.ts): each shuttle of an answer is asked. */
  seats?: FlexSeats;
}

const at = (iso: string) => new Date(iso).getTime();

/** "pr.l.<minute>": leaving at that minute or later; "pr.e.<minute>": arriving by it. Minutes since 1970. */
function carCursor(cursor: string): { time: Date; arriveBy: boolean } {
  const m = /^pr\.(e|l)\.(\d{7,9})$/.exec(cursor);
  if (!m) throw new BadRequest('cursor is invalid');
  return { time: new Date(Number(m[2]) * 60000), arriveBy: m[1] === 'e' };
}

const STREET = new Set<LegMode>(['walk', 'bike', 'ebike', 'sharedBike', 'car']);
const latlon = (p: LatLon) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
const minute = (iso: string) => iso.slice(0, 16);

/** Walking speeds, metres per second: an unhurried walker, and one who knows the way. */
const WALK_SPEED = { slow: 0.9, fast: 1.6 } as const;
/** A slow walker gets half as much time again to change. */
const SLOW_TRANSFER_FACTOR = 1.5;
/** How far the first stop may be, in seconds, by the way of getting there. */
const ACCESS_MAX_S = { walk: 15 * 60, bike: 20 * 60, car: 30 * 60 } as const;
/**
 * On foot, the same distance takes a slow walker or a wheelchair longer: without more time,
 * a stop 12 minutes away at a normal pace is out of reach and nothing is found.
 */
const SLOW_WALK_MAX_S = 25 * 60;
const STEP_FREE_WALK_MAX_S = 30 * 60;
/** The whole way without public transport is offered up to this long, in seconds. */
const DIRECT_MAX_S = { walk: 45 * 60, bike: 60 * 60, car: 90 * 60 } as const;
/**
 * With shuttles, the way to the first stop (and from the last) is a walk to where the shuttle
 * picks up, the ride, and a walk to the stop: MOTIS counts all of it against the time of the way
 * to the stop. A point on a slope above Nätschen is a 17-minute walk from the road, then 11
 * minutes to Göschenen: over the 15 minutes of a walk alone, and no trip was found.
 */
const SHUTTLE_REACH_S = 45 * 60;
/** How long, and how many, trip answers are kept for the same search again (MotisPaths.trips). */
const TRIPS_KEPT_MS = 60_000;
const TRIPS_KEPT_MAX = 300;
/**
 * The shuttle for the whole way (Realp to Göschenen, the walks to and from the road): a walk to
 * the shuttle ({@link SHUTTLE_WALK_MAX_S}) and the longest ride of a zone. MOTIS searches the
 * streets of the whole country for it: 60 minutes took twice as long as 45 and found no more.
 */
const SHUTTLE_DIRECT_S = 45 * 60;
/** The walk to or from a shuttle, in seconds: further than to a stop, the shuttle saves the rest. */
const SHUTTLE_WALK_MAX_S = 30 * 60;
const MODES_OF: Record<TransitGroup, string[]> = {
  rail: ['RAIL'],
  tram: ['TRAM', 'SUBWAY'],
  bus: ['BUS', 'COACH'],
  boat: ['FERRY'],
  cable: ['FUNICULAR', 'AERIAL_LIFT'],
};
const STREET_MODE = { walk: 'WALK', bike: 'BIKE', car: 'CAR' } as const;

/** How long the walk to the first stop (and from the last) may be, in seconds. */
const walkMaxS = (o: TripOptions) => (o.stepFree ? STEP_FREE_WALK_MAX_S : o.walk === 'slow' ? SLOW_WALK_MAX_S : ACCESS_MAX_S.walk);

/**
 * Whether the walks of a trip with a shuttle stay within reach. The search with shuttles has the
 * time of the shuttle's way to the stop ({@link SHUTTLE_REACH_S}) for walks too: a walk to the
 * shuttle may take up to {@link SHUTTLE_WALK_MAX_S}, a walk to or from a stop of the timetable
 * no longer than without shuttles. Walks between two rides are changes: not limited here.
 */
export function shuttleWalksFit(it: { legs: { mode: string; duration: number }[] }, o: TripOptions): boolean {
  const legs = it.legs;
  const walkMax = walkMaxS(o);
  return legs.every((l, i) => {
    if (l.mode !== 'WALK') return true;
    if (legs[i - 1]?.mode === 'FLEX' || legs[i + 1]?.mode === 'FLEX') return l.duration <= Math.max(walkMax, SHUTTLE_WALK_MAX_S);
    return (i !== 0 && i !== legs.length - 1) || l.duration <= walkMax;
  });
}

/** At which ends of a trip a shuttle is searched for (the ends in or near a zone). */
export interface ShuttleEnds {
  from: boolean;
  to: boolean;
  /** The shuttle for the whole way: both ends in one zone (a shuttle does not leave its zone). */
  whole: boolean;
}

/**
 * The MOTIS parameters of a trip search, from the traveller's options. `bikeCarriage`: the
 * timetable says which vehicles carry bikes, so that the others can be left out.
 */
export function planParams(o: TripOptions, bikeCarriage = false, flex: boolean | ShuttleEnds = false): Record<string, string | number | boolean> {
  const access = o.bikeAlong ? 'bike' : o.access;
  const egress = o.bikeAlong ? 'bike' : o.egress;
  // Shuttles where the traveller would otherwise walk: a bike or a car does not board one.
  const shuttle = !!flex && o.onDemand && !o.bikeAlong;
  // Only at an end in or near a zone: a shuttle search at the other end costs as much and finds
  // nothing (from Andermatt to Zürich, about half the time of the search).
  const ends: ShuttleEnds = typeof flex === 'object' ? flex : { from: true, to: true, whole: true };
  const at = { from: shuttle && ends.from, to: shuttle && ends.to, whole: shuttle && ends.whole };
  const street = (by: 'walk' | 'bike' | 'car', on: boolean) => (on && by === 'walk' ? 'WALK,FLEX' : STREET_MODE[by]);
  // The whole way by the means of getting to the stop, except by car: Paths plans public transport.
  const direct = access === 'bike' ? 'bike' : 'walk';
  const all = TRANSIT_GROUPS.every((g) => o.modes.includes(g));
  const walkMax = walkMaxS(o);
  const reach = (by: 'walk' | 'bike' | 'car', on: boolean) => (by !== 'walk' ? ACCESS_MAX_S[by] : on ? Math.max(walkMax, SHUTTLE_REACH_S) : walkMax);
  return {
    ...(o.maxChanges !== null ? { maxTransfers: o.maxChanges } : {}),
    ...(o.walk !== 'normal' ? { pedestrianSpeed: WALK_SPEED[o.walk] } : {}),
    ...(o.walk === 'slow' ? { transferTimeFactor: SLOW_TRANSFER_FACTOR } : {}),
    ...(o.stepFree ? { pedestrianProfile: 'WHEELCHAIR' } : {}),
    ...(o.bikeAlong && bikeCarriage ? { requireBikeTransport: true } : {}),
    ...(access !== 'walk' || at.from ? { preTransitModes: street(access, at.from) } : {}),
    ...(egress !== 'walk' || at.to ? { postTransitModes: street(egress, at.to) } : {}),
    ...(reach(access, at.from) !== ACCESS_MAX_S.walk ? { maxPreTransitTime: reach(access, at.from) } : {}),
    ...(reach(egress, at.to) !== ACCESS_MAX_S.walk ? { maxPostTransitTime: reach(egress, at.to) } : {}),
    directModes: street(direct, at.whole),
    maxDirectTime: at.whole && direct === 'walk' ? SHUTTLE_DIRECT_S : DIRECT_MAX_S[direct],
    ...(all ? {} : { transitModes: o.modes.flatMap((g) => MODES_OF[g]).join(',') }),
  };
}

/**
 * Whether an alert applies at some moment between `from` and `to`. MOTIS gives a stop's alerts
 * with every departure from it, whenever they apply: the works of next week at Lausanne would
 * come with today's trains. An alert without periods always applies.
 */
function appliesBetween(a: MAlert, from: string | undefined, to: string | undefined): boolean {
  const periods = a.impactPeriod?.length ? a.impactPeriod : a.communicationPeriod;
  if (!periods?.length || !from) return true;
  const t0 = Date.parse(from);
  const t1 = Date.parse(to ?? from);
  return periods.some((p) => (!p.start || Date.parse(p.start) <= t1) && (!p.end || Date.parse(p.end) >= t0));
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/**
 * An alert's text as plain text: some sources write HTML in it (PostAuto: "Informations de
 * <a href="https://www.CarPostal.ch">CarPostal.ch</a>."). A link keeps its words; other tags go;
 * entities are read. The first web link found is returned too, for an alert without its own.
 */
export function plainText(s: string): { text: string; link?: string } {
  let link: string | undefined;
  const text = s
    .replace(/<a\b[^>]*?\bhref\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a\s*>/gi, (_, href: string, words: string) => {
      if (!link && /^https?:\/\//i.test(href)) link = href;
      return words;
    })
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) =>
      e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : (ENTITIES[e.toLowerCase()] ?? m),
    )
    .replace(/\s+/g, ' ')
    .trim();
  return { text, ...(link ? { link } : {}) };
}

/** The notices of alerts that apply between `from` and `to` (ISO times; none: all of them). */
function notices(alerts: MAlert[] | undefined, from?: string, to?: string): Notice[] | undefined {
  if (!alerts?.length) return undefined;
  const seen = new Set<string>();
  const out: Notice[] = [];
  for (const a of alerts) {
    if (!appliesBetween(a, from, to)) continue;
    const head = plainText(a.headerText || '');
    const body = plainText(a.descriptionText || '');
    const title = head.text || body.text;
    if (!title || seen.has(title)) continue;
    seen.add(title);
    const text = body.text;
    const url = a.url || head.link || body.link;
    out.push({
      title,
      ...(text && text !== title ? { text } : {}),
      ...(url ? { url } : {}),
      severity: a.severityLevel === 'SEVERE' ? 'severe' : a.severityLevel === 'WARNING' ? 'warning' : 'info',
    });
  }
  return out.length ? out : undefined;
}

const modesOf = (modes: string[] | undefined): LegMode[] => [...new Set((modes ?? []).map(mapMode))];
/** The station of a platform: departures and trips are asked for the whole station. */
const stationRef = (p: { stopId?: string; parentId?: string }) => p.parentId ?? p.stopId;

function lineOf(l: { mode: string; displayName?: string; routeShortName?: string; tripShortName?: string; category?: { shortName: string }; agencyName?: string }): LineRef {
  return {
    name: l.displayName ?? l.routeShortName ?? l.tripShortName ?? l.category?.shortName ?? '',
    ...(l.category?.shortName ? { category: l.category.shortName } : {}),
    ...(l.agencyName ? { operator: l.agencyName } : {}),
    mode: mapMode(l.mode),
  };
}

/** NOVA's category by GTFS route_type, where the line's name does not start with it. */
const CATEGORY_BY_TYPE: Record<number, string> = {
  100: 'ZUG', 101: 'TGV', 102: 'IC', 103: 'IR', 105: 'NJ', 106: 'R', 107: 'PE', 109: 'S', 116: 'CC', 117: 'EXT',
  401: 'M', 700: 'B', 702: 'EXB', 705: 'BN', 710: 'BP', 715: 'RUB', 900: 'T', 1000: 'BAT', 1300: 'PB', 1400: 'FUN',
};
const CATEGORY_BY_MODE: Partial<Record<LegMode, string>> = { rail: 'R', bus: 'B', tram: 'T', metro: 'M', boat: 'BAT', funicular: 'FUN', cableway: 'PB' };

/**
 * The run as operators name it. The operating day is the one MOTIS puts at the head of its trip
 * ids ("20261208_05:07_ch26_…"). The category is that of the fare system: the Swiss timetable
 * has it as route_desc, which MOTIS does not pass on; the line's name starts with it ("IC1",
 * "RE33", "S2"), else its route type says it.
 */
function journeyOf(l: { tripId?: string; agencyId?: string; tripShortName?: string; displayName?: string; routeShortName?: string; routeType?: number; mode: string }): Journey | undefined {
  const d = /^(\d{4})(\d{2})(\d{2})_/.exec(l.tripId ?? '');
  if (!d || !l.agencyId) return undefined;
  const mode = mapMode(l.mode);
  const prefix = /^([A-Z]{1,4})(?=\d|$)/.exec(l.displayName ?? l.routeShortName ?? '')?.[1];
  const category = (mode === 'rail' && prefix) || (l.routeType !== undefined && CATEGORY_BY_TYPE[l.routeType]) || CATEGORY_BY_MODE[mode] || 'B';
  return {
    operator: l.agencyId,
    ...(l.tripShortName && /^\d{1,6}$/.test(l.tripShortName) ? { number: l.tripShortName } : {}),
    day: `${d[1]}-${d[2]}-${d[3]}`,
    category,
  };
}

function tripStop(p: MPlace): TripStop {
  const ref = stationRef(p);
  const platform = p.track ?? p.scheduledTrack;
  return {
    name: p.name,
    lat: p.lat,
    lon: p.lon,
    ...(stationId(p) ? { stopId: stationId(p) } : {}),
    ...(ref ? { ref } : {}),
    ...(platform ? { platform } : {}),
    ...(p.track && p.scheduledTrack && p.track !== p.scheduledTrack ? { platformChanged: true } : {}),
    ...(p.arrival ? { arrival: p.arrival } : {}),
    ...(p.departure ? { departure: p.departure } : {}),
    ...(p.scheduledArrival ? { scheduledArrival: p.scheduledArrival } : {}),
    ...(p.scheduledDeparture ? { scheduledDeparture: p.scheduledDeparture } : {}),
    ...(p.cancelled ? { cancelled: true } : {}),
  };
}

function pathLengthM(g: [number, number][]): number {
  let m = 0;
  for (let i = 1; i < g.length; i++) {
    const [lon1, lat1] = g[i - 1]!;
    const [lon2, lat2] = g[i]!;
    const x = (lon2 - lon1) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
    m += Math.hypot(x, lat2 - lat1) * 111_320;
  }
  return m;
}

function tripLeg(l: MLeg, streetAs?: LegMode): TripLeg {
  const mapped = mapMode(l.mode);
  const mode = streetAs && STREET.has(mapped) ? streetAs : mapped;
  if (mode === 'onDemand') return flexLeg(l);
  const transit = !STREET.has(mode);
  const geometry = l.legGeometry ? decodePolyline(l.legGeometry.points, l.legGeometry.precision) : undefined;
  const n = notices([...(l.alerts ?? []), ...(l.from.alerts ?? []), ...(l.to.alerts ?? [])], l.startTime, l.endTime);
  return {
    mode,
    from: tripStop(l.from),
    to: tripStop(l.to),
    departure: l.startTime,
    arrival: l.endTime,
    scheduledDeparture: l.scheduledStartTime ?? l.startTime,
    scheduledArrival: l.scheduledEndTime ?? l.endTime,
    realTime: l.realTime === true,
    durationMin: Math.round(l.duration / 60),
    distanceM: Math.round(l.distance ?? (geometry ? pathLengthM(geometry) : 0)),
    ...(transit ? { line: { ...lineOf(l), ...(l.headsign ? { headsign: l.headsign } : {}) } } : {}),
    ...(transit && l.tripId ? { tripId: l.tripId } : {}),
    ...(transit && journeyOf(l) ? { journey: journeyOf(l)! } : {}),
    ...(transit && l.intermediateStops?.length ? { intermediateStops: l.intermediateStops.map(tripStop) } : {}),
    ...(geometry ? { geometry } : {}),
    ...(l.cancelled ? { cancelled: true } : {}),
    ...(n ? { notices: n } : {}),
    // Said only when the timetable says so: without the information, MOTIS answers "no".
    ...(transit && l.wheelchairAccessible === 'ACCESSIBLE' ? { wheelchair: true } : {}),
    ...(transit && l.bikesAllowed === true ? { bikes: true } : {}),
  };
}

/**
 * A shuttle of a GTFS-Flex zone. MOTIS names neither end (the shuttle comes to a point of the
 * street): the ends are named after the legs around it in `toTrip`. Its line is the service.
 */
function flexLeg(l: MLeg): TripLeg {
  const zone = l.from.flex ?? l.to.flex ?? '';
  const geometry = l.legGeometry ? decodePolyline(l.legGeometry.points, l.legGeometry.precision) : undefined;
  return {
    mode: 'onDemand',
    from: tripStop(l.from),
    to: tripStop(l.to),
    departure: l.startTime,
    arrival: l.endTime,
    scheduledDeparture: l.scheduledStartTime ?? l.startTime,
    scheduledArrival: l.scheduledEndTime ?? l.endTime,
    realTime: false,
    durationMin: Math.round(l.duration / 60),
    distanceM: Math.round(l.distance ?? (geometry ? pathLengthM(geometry) : 0)),
    line: { name: operatorName(zone), ...(l.agencyName ? { operator: l.agencyName } : {}) },
    ...(geometry ? { geometry } : {}),
  };
}

/** How far from a zone's outline (its box) an end can be and still reach it on foot: some 3 km. */
const ZONE_REACH_DEG = 0.03;

function toTrip(it: MItinerary, streetAs?: LegMode, flex?: FlexCatalogue): Trip {
  const legs = it.legs.map((l) => tripLeg(l, streetAs));
  // A van, not a car at the speed limit: the shuttle takes longer than MOTIS says.
  const paced = !!flex && legs.some((l) => l.mode === 'onDemand');
  if (paced) paceShuttles(legs, it.legs.map((l) => (l.mode === 'FLEX' && Number.isFinite(l.duration) ? l.duration * 1000 : undefined)));
  legs.forEach((leg, i) => {
    if (leg.mode !== 'onDemand') return;
    const m = it.legs[i]!;
    const id = m.from.flexId ?? m.to.flexId;
    // The ends of the shuttle: the stop it takes the traveller to or from, else the next point named.
    // MOTIS calls the ends of the search START and END: the page names those itself.
    const named = (n: string | undefined) => (n && n !== 'START' && n !== 'END' ? n : '');
    // The leg before ends where the shuttle starts; a walk to it starts at the stop it is named after.
    const prev = legs[i - 1];
    const next = legs[i + 1];
    const zero = (l: TripLeg | undefined) => !!l && STREET.has(l.mode) && l.distanceM < 300;
    if (!leg.from.name) leg.from = { ...leg.from, name: named(prev?.to.name) || (zero(prev) ? named(prev!.from.name) : '') };
    if (!leg.to.name) leg.to = { ...leg.to, name: named(next?.from.name) || (zero(next) ? named(next!.to.name) : '') };
    const later = legs.slice(i + 1).some((x) => !STREET.has(x.mode));
    const ride = id && flex ? flex.ride(id, leg.departure, leg.arrival, later, leg) : null;
    if (ride) {
      leg.onDemand = ride;
      leg.line = { name: operatorName(ride.service), operator: ride.operator };
    }
  });
  // MOTIS puts a walk of no length on each side of a shuttle (to and from the street): left out.
  const near = (i: number) => legs[i - 1]?.mode === 'onDemand' || legs[i + 1]?.mode === 'onDemand';
  const kept = legs.filter((l, i) => !(STREET.has(l.mode) && l.durationMin === 0 && l.distanceM < 50 && near(i) && legs.length > 1));
  legs.splice(0, legs.length, ...kept);
  const rides = legs.filter((l) => !STREET.has(l.mode)).length;
  const departure = paced ? legs[0]!.departure : it.startTime;
  const arrival = paced ? legs[legs.length - 1]!.arrival : it.endTime;
  return {
    id: tripId(legs, departure, arrival),
    departure,
    arrival,
    durationMin: paced ? Math.round((new Date(arrival).getTime() - new Date(departure).getTime()) / 60_000) : Math.round(it.duration / 60),
    // MOTIS does not count boarding the shuttle as a change.
    changes: legs.some((l) => l.mode === 'onDemand') ? Math.max(0, rides - 1) : it.transfers,
    legs,
  };
}

/** "Rue de Bourg 12" and "1003 Lausanne" of a geocoder match. */
function placeOf(m: MMatch): PathsPlace {
  const town = m.areas?.find((a) => a.default)?.name ?? m.areas?.[0]?.name;
  if (m.type === 'STOP') return { name: m.name, kind: 'stop', lat: m.lat, lon: m.lon, stopId: m.id, ...(m.modes?.length ? { modes: modesOf(m.modes) } : {}) };
  const name = m.type === 'ADDRESS' ? [m.street ?? m.name, m.houseNumber].filter(Boolean).join(' ') : m.name;
  const detail = town && town !== name ? [m.zip, town].filter(Boolean).join(' ') : undefined;
  return { name, kind: m.type === 'ADDRESS' ? 'address' : 'place', lat: m.lat, lon: m.lon, ...(detail ? { detail } : {}) };
}

const flatM = (a: LatLon, b: LatLon) => Math.hypot((a.lat - b.lat) * 111_320, (a.lon - b.lon) * 111_320 * Math.cos((a.lat * Math.PI) / 180));
/** A click this close to a stop means the stop. Metres. */
const STOP_CLICK_M = 35;
/** A click further than this from any address is a bare point of the map. Metres. */
const ADDRESS_CLICK_M = 120;
/** Streets of a search (no house number) placed at their houses: one more question each. */
const STREETS_PLACED = 3;
/** Houses of a street this far from the point MOTIS gives for it still count. Metres. */
const STREET_SPAN_M = 8000;

/** Paths on MOTIS: the routing engine Pareto runs on, asked for the day's timetable. */
export class MotisPaths implements PathsProvider {
  private readonly f: typeof fetch;
  private readonly now: () => Date;
  constructor(private readonly o: MotisPathsOptions) {
    this.f = o.fetch ?? fetch;
    this.now = o.now ?? (() => new Date());
  }

  private async get<T>(path: string, params: Record<string, string | number | boolean | undefined>): Promise<T> {
    const url = new URL(path, this.o.baseUrl);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));
    const res = await this.f(url);
    if (!res.ok) throw new Error(`MOTIS ${path} ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return (await res.json()) as T;
  }

  /** The instant of a local "YYYY-MM-DDTHH:MM"; the service's clock without one. */
  private instant(local: string | undefined): Date {
    if (!local) return this.now();
    const [date, time] = local.split('T') as [string, string];
    return localToUtc(date, time, this.o.timezone);
  }

  async places(q: { text: string; lang: string; near?: LatLon }): Promise<PathsPlace[]> {
    const matches = await this.get<MMatch[]>('/api/v1/geocode', {
      text: q.text,
      language: q.lang,
      ...(q.near ? { place: latlon(q.near), placeBias: 1 } : {}),
    });
    const seen = new Set<string>();
    const out: PathsPlace[] = [];
    const streets: { i: number; m: MMatch }[] = [];
    for (const m of matches) {
      const p = placeOf(m);
      const key = `${p.kind}|${p.name}|${p.detail ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (m.type === 'ADDRESS' && !m.houseNumber && streets.length < STREETS_PLACED) streets.push({ i: out.length, m });
      out.push(p);
      if (out.length === 8) break;
    }
    await Promise.all(
      streets.map(async ({ i, m }) => {
        const at = await this.housesOf(m, q.lang);
        if (at) out[i] = { ...out[i]!, ...at };
      }),
    );
    return out;
  }

  /**
   * Where a street is lived on: its numbered house nearest the town it belongs to. MOTIS gives a
   * whole street as one point anywhere along it: "Gotthardstrasse, Hospental" landed 2.7 km up the
   * pass road, closed and far from any stop in winter, so no trip at all (17.12.2026). The town, not
   * the middle of the houses: "Furkastrasse, Realp" has houses up to the pass hotels. Null when no
   * house is known.
   */
  private async housesOf(m: MMatch, lang: string): Promise<LatLon | null> {
    const street = m.street ?? m.name;
    const town = m.areas?.find((a) => a.default)?.name ?? m.areas?.[0]?.name;
    const ask = (text: string) => this.get<MMatch[]>('/api/v1/geocode', { text, language: lang, place: latlon(m), placeBias: 1 }).catch(() => [] as MMatch[]);
    const [hits, places] = await Promise.all([ask([street, '1', town].filter(Boolean).join(' ')), town ? ask(town) : Promise.resolve([] as MMatch[])]);
    const houses = hits.filter((h) => h.type === 'ADDRESS' && h.houseNumber && (h.street ?? h.name) === street && (h.zip ?? '') === (m.zip ?? '') && flatM(m, h) <= STREET_SPAN_M);
    if (!houses.length) return null;
    const centre = places.find((p) => p.type === 'PLACE' && p.name === town && flatM(m, p) <= STREET_SPAN_M) ?? {
      lat: houses.reduce((s, h) => s + h.lat, 0) / houses.length,
      lon: houses.reduce((s, h) => s + h.lon, 0) / houses.length,
    };
    const near = houses.reduce((a, b) => (flatM(centre, b) < flatM(centre, a) ? b : a));
    return { lat: near.lat, lon: near.lon };
  }

  async placeAt(q: { at: LatLon; lang: string }): Promise<PathsPlace> {
    const matches = await this.get<MMatch[]>('/api/v1/reverse-geocode', { place: latlon(q.at), numResults: 6 }).catch(() => [] as MMatch[]);
    const near = matches.map((m) => ({ m, d: flatM(q.at, m) })).sort((a, b) => a.d - b.d);
    const stop = near.find((x) => x.m.type === 'STOP' && x.d <= STOP_CLICK_M);
    if (stop) return placeOf(stop.m);
    const other = near.find((x) => x.m.type !== 'STOP' && x.d <= ADDRESS_CLICK_M);
    // The point keeps its own position: the trip starts where the map was touched.
    if (other) return { ...placeOf(other.m), lat: q.at.lat, lon: q.at.lon };
    return { name: '', kind: 'point', lat: q.at.lat, lon: q.at.lon };
  }

  async stopsIn(q: { min: LatLon; max: LatLon; lang: string }): Promise<MapStop[]> {
    // Grouped: one point per station, where the timetable puts it, with all that calls there.
    const res = await this.get<MPlace[]>('/api/v6/map/stops', { min: latlon(q.min), max: latlon(q.max), grouped: true, language: q.lang });
    return res.flatMap((p) => (p.stopId ? [{ name: p.name, lat: p.lat, lon: p.lon, stopId: p.stopId, modes: modesOf(p.modes), importance: p.importance ?? 0 }] : []));
  }

  async departures(q: { stopId: string; time?: string; n: number; cursor?: string; lang: string }): Promise<StopBoard> {
    const board = await this.board(q);
    const from = stationId({ stopId: board.stop.stopId });
    if (from) await this.withOccupancy(board.departures.map((d) => ({ item: d, from })));
    return board;
  }

  /**
   * Answers of the last minute, by search: the same search comes again when the traveller goes
   * back from the shop to Paths, reloads, or opens a shared link (a search with shuttles takes
   * seconds). The answer of a minute ago is still the answer: seats are kept as long (OsdmSeats).
   */
  private readonly answers = new Map<string, { at: number; value: Promise<TripsAnswer> }>();

  trips(q: TripsQuery): Promise<TripsAnswer> {
    const now = Date.now();
    const key = JSON.stringify(q);
    const hit = this.answers.get(key);
    if (hit && now - hit.at < TRIPS_KEPT_MS) return hit.value;
    if (this.answers.size >= TRIPS_KEPT_MAX) for (const [k, v] of this.answers) if (now - v.at >= TRIPS_KEPT_MS || this.answers.size >= TRIPS_KEPT_MAX) this.answers.delete(k);
    const value = this.search(q);
    this.answers.set(key, { at: now, value });
    // A failed search is not kept: the next one asks again.
    value.catch(() => this.answers.get(key)?.value === value && this.answers.delete(key));
    return value;
  }

  private async search(q: TripsQuery): Promise<TripsAnswer> {
    const a = await this.plan(q);
    await this.withOccupancy(a.trips.flatMap((t) => t.legs.flatMap((l) => (l.from.stopId ? [{ item: l, from: l.from.stopId, ...(l.to.stopId ? { to: l.to.stopId } : {}) }] : []))));
    return a;
  }

  /** How full the trains are expected to be (occupancy forecast): first and second class. */
  private async withOccupancy(rides: { item: Departure | TripLeg; from: string; to?: string }[]): Promise<void> {
    const ex = this.o.extras;
    // The forecast covers trains (SBB, BLS, SOB, THURBO, zb).
    const list = rides.filter((r) => r.item.journey?.number && ('mode' in r.item ? r.item.mode : r.item.line.mode) === 'rail');
    if (!ex || !list.length) return;
    const levels = await ex.occupancy(list.map((r) => ({ date: r.item.journey!.day, operator: r.item.journey!.operator, train: r.item.journey!.number!, from: r.from, ...(r.to ? { to: r.to } : {}) })));
    list.forEach((r, i) => {
      const l = levels[i];
      if (l?.second) r.item.occupancy = l.second;
      if (l?.first) r.item.occupancyFirst = l.first;
    });
  }

  private async board(q: { stopId: string; time?: string; n: number; cursor?: string; lang: string }): Promise<StopBoard> {
    const now = this.now();
    const res = await this.get<{ stopTimes: MStopTime[]; place: MPlace; nextPageCursor?: string }>('/api/v6/stoptimes', {
      stopId: q.stopId,
      time: this.instant(q.time).toISOString(),
      n: q.n,
      language: q.lang,
      ...(q.cursor ? { pageCursor: q.cursor } : {}),
    });
    const departures: Departure[] = res.stopTimes.map((s) => {
      const platform = s.place.track ?? s.place.scheduledTrack;
      const at = s.place.departure ?? s.place.scheduledDeparture;
      const n = notices(s.place.alerts, at, at);
      return {
        tripId: s.tripId,
        line: lineOf(s),
        headsign: s.headsign || s.tripTo?.name || '',
        time: s.place.departure ?? s.place.scheduledDeparture ?? '',
        scheduled: s.place.scheduledDeparture ?? s.place.departure ?? '',
        realTime: s.realTime === true,
        cancelled: s.cancelled === true || s.tripCancelled === true,
        ...(platform ? { platform } : {}),
        ...(s.place.track && s.place.scheduledTrack && s.place.track !== s.place.scheduledTrack ? { platformChanged: true } : {}),
        stopName: s.place.name,
        ...(n ? { notices: n } : {}),
        ...(journeyOf(s) ? { journey: journeyOf(s)! } : {}),
      };
    });
    const shown = departures.filter((d) => d.time);
    // The stop's own notices: those that apply while the board's departures leave.
    const boardNotices = notices(res.place.alerts, this.instant(q.time).toISOString(), shown[shown.length - 1]?.time);
    return {
      stop: { name: res.place.name, kind: 'stop', lat: res.place.lat, lon: res.place.lon, stopId: stationRef(res.place) ?? q.stopId, ...(res.place.modes?.length ? { modes: modesOf(res.place.modes) } : {}) },
      now: now.toISOString(),
      departures: shown,
      lines: stopLines(departures),
      ...(res.nextPageCursor ? { later: res.nextPageCursor } : {}),
      ...(boardNotices ? { notices: boardNotices } : {}),
    };
  }

  private async plan(q: TripsQuery): Promise<TripsAnswer> {
    const now = this.now();
    const end = (e: Endpoint) => e.stopId ?? latlon(e);
    const pr = this.o.parkRail;
    // By car means park and rail: the timetable is then searched on foot, from the door and
    // from each car park, and the drive is put in front.
    const byCar = !!pr && q.options.access === 'car' && !q.options.bikeAlong;
    // Shuttles only where one of the ends is in or near a zone: otherwise one search is enough.
    const zonesNear = (e: Endpoint) => this.o.flex?.zonesIn({ lat: e.lat - ZONE_REACH_DEG, lon: e.lon - ZONE_REACH_DEG }, { lat: e.lat + ZONE_REACH_DEG, lon: e.lon + ZONE_REACH_DEG }).map((z) => z.id) ?? [];
    const near = (e: Endpoint) => zonesNear(e).length > 0;
    // Both ends in one zone: a shuttle there and a train or bus is refused (a detour: the
    // shuttle goes the whole way, checkTrip), so only the shuttle for the whole way is searched.
    // Each end searched by shuttle costs seconds: MOTIS drives the streets of the whole country.
    const cat = this.o.flex;
    const sameZone = !!cat && cat.zonesIn(q.from, q.from).some((z) => cat.contains(z.id, q.from) && cat.contains(z.id, q.to));
    // The shuttle for the whole way where one zone is near both ends (a walk into it may come first).
    const toZones = new Set(zonesNear(q.to));
    const whole = zonesNear(q.from).some((z) => toZones.has(z));
    const ends: ShuttleEnds = sameZone ? { from: false, to: false, whole: true } : { from: near(q.from), to: near(q.to), whole };
    const withFlex = this.o.flex && (sameZone || ends.from || ends.to) ? this.o.flex : undefined;
    // "quick": public transport alone, at once; the shuttles come with the full answer (Paths
    // shows the trains while the search with shuttles, several times slower, runs).
    const later = !!q.quick && !!withFlex && q.options.onDemand && !q.options.bikeAlong;
    const flex = q.quick ? undefined : withFlex;
    const params = planParams(byCar ? { ...q.options, access: 'walk' } : q.options, this.o.bikeCarriage === true, flex ? ends : false);
    // Driven to a car park: no shuttle from there.
    if (byCar && typeof params.preTransitModes === 'string') params.preTransitModes = 'WALK';
    // With car parks, "earlier" and "later" are times of our own: one MOTIS cursor per search would not do.
    const page = byCar && q.cursor ? carCursor(q.cursor) : null;
    const time = page?.time ?? this.instant(q.time);
    const arriveBy = page?.arriveBy ?? q.arriveBy;
    const one = (fromPlace: string, toPlace: string, at: Date, arr: boolean, more: { pageCursor?: string; searchWindow?: number }, with_: Record<string, string | number | boolean>) =>
      this.get<MPlan>('/api/v6/plan', {
        fromPlace,
        toPlace,
        time: at.toISOString(),
        arriveBy: arr,
        detailedTransfers: false,
        language: q.lang,
        ...with_,
        ...more,
      });
    // With shuttles, MOTIS keeps the best of each search only: a shuttle to the door of the
    // hotel puts the train that stops beside it out of the answer. Public transport alone is
    // asked too, and the shuttles are added to it (its pages, "earlier" and "later", lead).
    const plain = planParams(byCar ? { ...q.options, access: 'walk' } : q.options, this.o.bikeCarriage === true, false);
    const shuttles = params.directModes !== plain.directModes || params.postTransitModes !== plain.postTransitModes || (!byCar && params.preTransitModes !== plain.preTransitModes);
    const ask = async (fromPlace: string, toPlace: string, at: Date, arr: boolean, more: { pageCursor?: string; searchWindow?: number } = {}): Promise<MPlan> => {
      if (!shuttles) return one(fromPlace, toPlace, at, arr, more, plain);
      const [pt, sh] = await Promise.all([one(fromPlace, toPlace, at, arr, more, plain), one(fromPlace, toPlace, at, arr, more, params).catch(() => ({}) as MPlan)]);
      const withShuttle = (list: MItinerary[] | undefined) => (list ?? []).filter((it) => it.legs.some((l) => l.mode === 'FLEX') && shuttleWalksFit(it, q.options));
      return { ...pt, itineraries: [...(pt.itineraries ?? []), ...withShuttle(sh.itineraries)], direct: [...(pt.direct ?? []), ...withShuttle(sh.direct)] };
    };
    const cursor = byCar || !q.cursor ? {} : { pageCursor: q.cursor };
    // A link kept for months may hold the id of a stop the new timetable names otherwise:
    // its position still stands.
    const res = await ask(end(q.from), end(q.to), time, arriveBy, cursor).catch((e: unknown) => {
      if (!q.from.stopId && !q.to.stopId) throw e;
      return ask(latlon(q.from), latlon(q.to), time, arriveBy, cursor);
    });
    const street = params.directModes === 'BIKE' ? 'bike' : 'walk';
    const ordered = (list: Trip[]) => {
      const seen = new Set<string>();
      return list.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true))).sort((a, b) => at(a.departure) - at(b.departure) || at(a.arrival) - at(b.arrival));
    };
    const withShuttle = (t: Trip) => {
      if (!flex) return t;
      // A shuttle to a train is planned with a margin: its time is only proposed when it is booked.
      const m = padConnection(mergeHops(t, flex), flex);
      return m === t ? t : { ...m, id: tripId(m.legs, m.departure, m.arrival) };
    };
    // One seat each, small children included: a group larger than a van gets no shuttle (and is told).
    const people = q.options.adults + q.options.children.length;
    let tooLarge: number | undefined;
    let bookableFrom: string | undefined;
    const usable = (t: Trip) => {
      if (!flex) return true;
      const why = checkTrip(t, flex, now, this.o.closures, people);
      if (why === 'groupTooLarge') {
        const seats = Math.min(...t.legs.flatMap((l) => (l.onDemand?.vanSeats ? [l.onDemand.vanSeats] : [])));
        tooLarge = Math.min(tooLarge ?? Infinity, seats);
      }
      // Too far ahead to book (a zone books up to 14 days ahead): the traveller is told from when.
      if (why === 'tooEarly') {
        const from = t.legs.flatMap((l) => (l.onDemand?.bookFrom ? [l.onDemand.bookFrom] : [])).sort()[0];
        if (from && (!bookableFrom || from < bookableFrom)) bookableFrom = from;
      }
      return why === null;
    };
    const hasShuttle = (it: MItinerary) => it.legs.some((l) => l.mode === 'FLEX');
    // Arrive by: a shuttle at the end, timed as a van drives, may now arrive after the time asked.
    const inTimeBy = (t: Trip) => !arriveBy || !t.legs.some((l) => l.mode === 'onDemand') || at(t.arrival) <= time.getTime();
    // A shuttle for the whole way is a connection like the others, at the first time it can run.
    const shuttleOnly = flex
      ? (res.direct ?? [])
          .filter(hasShuttle)
          .slice(0, 1)
          .flatMap((it) => {
            const moved = retimeDirect(toTrip(it, undefined, flex), flex, time, now, arriveBy);
            return moved && usable(moved) ? [{ ...moved, id: tripId(moved.legs, moved.departure, moved.arrival) }] : [];
          })
      : [];
    const home = ordered(onceByShuttle(undominated([...(res.itineraries ?? []).map((it) => withShuttle(toTrip(it, undefined, flex))).filter((t) => usable(t) && inTimeBy(t)), ...shuttleOnly]), shuttleOnly[0], arriveBy));
    const answer = async (list: Trip[], more: { earlier?: string; later?: string; notes: TripsAnswer['notes'] }): Promise<TripsAnswer> => ({
      now: now.toISOString(),
      // What the operators say of the seats at each planned pick-up (a full van, its next free one).
      trips: flex && this.o.seats ? await withSeats(list, people, this.o.seats) : list,
      direct: (res.direct ?? []).filter((it) => !hasShuttle(it)).slice(0, 1).map((it) => toTrip(it, street)),
      ...(more.notes?.length || tooLarge || bookableFrom ? { notes: [...(more.notes ?? []), ...(tooLarge ? (['shuttleGroupTooLarge'] as const) : []), ...(bookableFrom ? (['shuttleTooEarly'] as const) : [])] } : {}),
      ...(tooLarge && Number.isFinite(tooLarge) ? { vanSeats: tooLarge } : {}),
      ...(bookableFrom ? { shuttlesBookableFrom: bookableFrom } : {}),
      ...(more.earlier ? { earlier: more.earlier } : {}),
      ...(more.later ? { later: more.later } : {}),
      ...(later ? { shuttlesLater: true } : {}),
    });
    if (!byCar) {
      return answer(home, {
        notes: q.options.bikeAlong && !this.o.bikeCarriage ? ['bikeCarriageUnknown'] : [],
        earlier: res.previousPageCursor,
        later: res.nextPageCursor,
      });
    }

    const driven = await parkRailTrips(pr, {
      from: q.from,
      to: q.to,
      time,
      arriveBy,
      timezone: this.o.timezone,
      home,
      search: async (from, when, arr, searchWindow) => ((await ask(latlon(from), end(q.to), when, arr, searchWindow ? { searchWindow } : {})).itineraries ?? []).map((it) => withShuttle(toTrip(it, undefined, flex))).filter(usable),
    });
    const trips = ordered([...home, ...driven.trips]);
    const minute = (ms: number) => Math.floor(ms / 60000);
    // "Later" goes on where this answer is complete up to; "earlier" before its first arrival.
    const first = driven.covered !== null && arriveBy ? driven.covered : Math.min(...trips.map((t) => at(t.arrival)));
    const last = driven.covered !== null && !arriveBy ? driven.covered : Math.max(...trips.map((t) => at(t.departure)));
    return answer(trips, {
      notes: driven.trips.length === 0 ? ['parkRailNone'] : [],
      ...(Number.isFinite(first) ? { earlier: `pr.e.${minute(first) - 1}` } : {}),
      ...(Number.isFinite(last) ? { later: `pr.l.${minute(last) + 1}` } : {}),
    });
  }

  async zonesIn(q: { min: LatLon; max: LatLon }): Promise<FlexZoneSummary[]> {
    return this.o.flex?.zonesIn(q.min, q.max) ?? [];
  }

  async zone(q: { id: string; lang: string }): Promise<FlexZone | null> {
    const cat = this.o.flex;
    const s = cat?.summary(q.id);
    if (!cat || !s) return null;
    // An area picks up anywhere: its stations and stops are the places to name for it.
    const pickups =
      s.kind === 'area'
        ? pickupsInside(cat, q.id, await this.stopsIn({ min: { lat: s.bbox[1], lon: s.bbox[0] }, max: { lat: s.bbox[3], lon: s.bbox[2] }, lang: q.lang }).catch(() => []))
        : [];
    return cat.zone(q.id, this.now(), pickups);
  }

  async run(q: { tripId: string; lang: string }): Promise<Run | null> {
    const it = await this.get<MItinerary>('/api/v6/trip', { tripId: q.tripId, language: q.lang }).catch(() => null);
    const legs = it?.legs.filter((l) => !STREET.has(mapMode(l.mode))) ?? [];
    const first = legs[0];
    if (!first) return null;
    const stops = legs.flatMap((l, i) => [...(i === 0 ? [l.from] : []), ...(l.intermediateStops ?? []), l.to]).map(tripStop);
    const n = notices(legs.flatMap((l) => l.alerts ?? []), first.startTime, legs[legs.length - 1]?.endTime);
    return {
      tripId: q.tripId,
      line: lineOf(first),
      headsign: first.headsign ?? stops[stops.length - 1]?.name ?? '',
      stops,
      geometry: legs.flatMap((l) => (l.legGeometry ? decodePolyline(l.legGeometry.points, l.legGeometry.precision) : [])),
      ...(n ? { notices: n } : {}),
    };
  }
}

/**
 * A shuttle for the whole way, once. A shuttle has no timetable: the traveller books it for the
 * time they want. MOTIS also finds it as a shuttle to a bus stop with the hop by bus merged into
 * it (Realp to Andermatt at 09:00, 09:01, 09:07 and 09:12): the one moved to the time asked
 * (`direct`) is kept, else the first (the last when arriving by a time).
 */
export function onceByShuttle(trips: Trip[], direct: Trip | undefined, arriveBy: boolean): Trip[] {
  const only = (t: Trip) => t.legs.some((l) => l.mode === 'onDemand') && t.legs.every((l) => l.mode === 'onDemand' || l.mode === 'walk');
  const all = trips.filter(only).sort((a, b) => at(a.departure) - at(b.departure));
  const keep = direct && all.includes(direct) ? direct : arriveBy ? all[all.length - 1] : all[0];
  return trips.filter((t) => !only(t) || t === keep);
}

/**
 * Trips with a shuttle that another trip beats: leaving no earlier and arriving no later, with
 * no more shuttles. A shuttle costs extra and must be booked; it is offered where it gains time.
 */
export function undominated(trips: Trip[]): Trip[] {
  const shuttles = (t: Trip) => t.legs.filter((l) => l.mode === 'onDemand').length;
  // Beaten: another trip leaves no earlier, arrives no later, with no more shuttles, and is not the same.
  const beats = (p: Trip, t: Trip) => p !== t && at(p.departure) >= at(t.departure) && at(p.arrival) <= at(t.arrival) && shuttles(p) <= shuttles(t) && (at(p.departure) > at(t.departure) || at(p.arrival) < at(t.arrival) || shuttles(p) < shuttles(t));
  return trips.filter((t) => !shuttles(t) || !trips.some((p) => beats(p, t)));
}

const MODE_ORDER: LegMode[] = ['rail', 'metro', 'tram', 'bus', 'boat', 'funicular', 'cableway'];

/** The lines among some departures, each with where it goes: trains first, then by number. */
export function stopLines(departures: Pick<Departure, 'line' | 'headsign'>[]): StopLine[] {
  const lines = new Map<string, StopLine>();
  for (const d of departures) {
    if (!d.line.name) continue;
    const key = `${d.line.mode}|${d.line.name}`;
    const line = lines.get(key) ?? { ...d.line, towards: [] };
    if (d.headsign && !line.towards.includes(d.headsign)) line.towards.push(d.headsign);
    lines.set(key, line);
  }
  const rank = (m: LegMode) => (MODE_ORDER.indexOf(m) + 1 || MODE_ORDER.length + 1);
  return [...lines.values()].sort((a, b) => rank(a.mode) - rank(b.mode) || a.name.localeCompare(b.name, 'en', { numeric: true }));
}
