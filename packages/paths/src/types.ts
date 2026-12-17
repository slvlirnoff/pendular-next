/**
 * The Paths contract: what the trip planner's pages ask and what they are told. The pages know
 * only these types; a timetable source (MOTIS today, OJP tomorrow) is a `PathsProvider`.
 * Times are ISO 8601 instants; a time the traveller chose is local wall-clock time.
 */
import type { LatLon, Leg, LegMode, StopPoint } from '@pareto/engine/types';

/** A stop of the timetable, an address, a named place, or a bare point of the map. */
export type PlaceKind = 'stop' | 'address' | 'place' | 'point';

export interface PathsPlace extends LatLon {
  name: string;
  /** What tells two places of the same name apart: "1003 Lausanne". */
  detail?: string;
  kind: PlaceKind;
  /** The source's id of a stop (station level): departures and trips are asked with it. */
  stopId?: string;
  /** What calls at a stop. */
  modes?: LegMode[];
}

/** A stop as the map draws it. */
export interface MapStop extends LatLon {
  name: string;
  stopId: string;
  modes: LegMode[];
  /** 0–1: how much the stop counts (a main station is 1). Decides from which zoom it shows. */
  importance: number;
}

/** A message about a disruption or a change (SIRI-SX, GTFS service alerts). */
export interface Notice {
  title: string;
  text?: string;
  url?: string;
  severity: 'info' | 'warning' | 'severe';
}

export interface LineRef {
  /** "IR 15", "S3", "m2", "17". */
  name: string;
  /** "IR", "S", "B". */
  category?: string;
  operator?: string;
  mode: LegMode;
}

/** How full a vehicle is expected to be, where the source says. */
export type Occupancy = 'low' | 'medium' | 'high';

/**
 * A vehicle's run as operators and their services name it: what the occupancy forecast, the
 * train formation and the fares are asked with.
 */
export interface Journey {
  /** The operator's number (GTFS agency_id: "11" SBB, "33" BLS, "151" tl). */
  operator: string;
  /** Train or run number (GTFS trip_short_name); absent when the timetable has none. */
  number?: string;
  /** Operating day, YYYY-MM-DD: the day the run starts, also after midnight. */
  day: string;
  /** Category of the fare system (NOVA): "IC", "IR", "RE", "R", "S", "B", "T", "M", "BAT". */
  category: string;
}

export interface Departure {
  /** The run of the vehicle: `run()` gives its stops. */
  tripId: string;
  line: LineRef;
  headsign: string;
  /** When it leaves: the expected time when real time is known, the timetable's otherwise. */
  time: string;
  scheduled: string;
  realTime: boolean;
  cancelled: boolean;
  /** Platform, track or bay ("3", "A"). */
  platform?: string;
  /** True when the platform is not the one of the timetable. */
  platformChanged?: boolean;
  /** The stop of the station it leaves from, when the station has several ("Lausanne, Flon"). */
  stopName: string;
  notices?: Notice[];
  /** Second class, and first where the vehicle has one (occupancy forecast, trains only). */
  occupancy?: Occupancy;
  occupancyFirst?: Occupancy;
  journey?: Journey;
}

/** A line calling at a stop and where it goes. */
export interface StopLine extends LineRef {
  towards: string[];
}

export interface StopBoard {
  stop: PathsPlace;
  /** The source's clock: "in 4 min" is counted from it, not from the traveller's device. */
  now: string;
  departures: Departure[];
  lines: StopLine[];
  /** Asks for the departures after these. */
  later?: string;
  notices?: Notice[];
}

/** A stop of a trip, with what the traveller needs on the platform. */
export interface TripStop extends StopPoint {
  /** The source's id of the stop, to open it. `stopId` is the national stop number. */
  ref?: string;
  platform?: string;
  platformChanged?: boolean;
  scheduledArrival?: string;
  scheduledDeparture?: string;
  cancelled?: boolean;
}

export interface TripLeg extends Omit<Leg, 'from' | 'to' | 'intermediateStops'> {
  from: TripStop;
  to: TripStop;
  intermediateStops?: TripStop[];
  scheduledDeparture: string;
  scheduledArrival: string;
  realTime: boolean;
  cancelled?: boolean;
  notices?: Notice[];
  /** Second class, and first where the vehicle has one (occupancy forecast, trains only). */
  occupancy?: Occupancy;
  occupancyFirst?: Occupancy;
  journey?: Journey;
  /** True when the timetable says a wheelchair, or a bike, can board; absent when it does not say. */
  wheelchair?: true;
  bikes?: true;
  /** On a drive: the car park it ends at. */
  parking?: Parking;
  /** On an on-demand shuttle (mode `onDemand`): its zone, how to book it, its price. */
  onDemand?: OnDemandRide;
}

/** How a demand-responsive service is booked (GTFS-Flex booking_rules). */
export interface FlexBooking {
  /** Booked at least this long before the pick-up, in minutes (0: up to the last moment). */
  minNoticeMin: number;
  /** And at most this long before; absent when the feed sets no limit. */
  maxNoticeMin?: number;
  url?: string;
  phone?: string;
  /** What the operator says about booking ("Buchungen nur via App möglich"), in its language. */
  message?: string;
  notes?: string[];
}

/** The hours of a zone: these days of the week ("1111100" = Monday to Friday), local times. */
export interface FlexHours {
  days: string;
  /** "06:00"; `end` may be past midnight ("25:00" = 01:00 the next morning). */
  start: string;
  end: string;
}

/** A price of a ride with an on-demand service, CHF for one adult. */
export interface FlexFare {
  /** One adult: for a ride, its price over the fare zones it crosses; for a zone, its first zone. */
  chf: number;
  /** Each further fare zone (mybuxi Gotthard: CHF 5). */
  furtherZone?: number;
  /** The fare zones the ride goes through, when the operator has fare zones. */
  zones?: string[];
  /** Where the price comes from: the operator's published tariff. */
  source: string;
  /** Children under this age ride free with an adult. */
  freeUnder?: number;
  /** Young people under this age pay half. */
  halfUnder?: number;
}

/** The on-demand part of a trip: a shuttle booked ahead that picks up inside its zone. */
export interface OnDemandRide {
  /** The zone (GTFS-Flex location or location group id): "odv_31". */
  zone: string;
  /** The zone's name: "mybuxi Gotthardregion". */
  name: string;
  /** The service (GTFS route_short_name): "myBuxi-Gotthard". */
  service: string;
  /** The operator (GTFS agency_name): "mybuxi AG". */
  operator: string;
  /**
   * When the vehicle comes for the traveller: from the planned time on, or, before a train, up to
   * it. The operator confirms the time when the ride is booked.
   */
  pickup: { start: string; end: string };
  booking: FlexBooking;
  /** The latest instant the ride can still be booked (pick-up minus the minimum notice). */
  bookBy: string;
  /** The earliest, where the feed sets a limit. */
  bookFrom?: string;
  fare?: FlexFare;
  /** The seats of one vehicle, when known: a group up to this size rides together. */
  vanSeats?: number;
  /**
   * What the operator said about seats for the group at the planned pick-up, when Paths could ask
   * it (absent: not asked, or no answer). `full`: no van has room then; `next` is the operator's
   * next free pick-up, when it proposed one.
   */
  seats?: { status: 'free'; left: number } | { status: 'full'; next?: string };
}

/** A demand-responsive zone as the map draws it. */
export interface FlexZoneSummary {
  id: string;
  name: string;
  service: string;
  operator: string;
  /** Picks up anywhere inside an outline (`area`), or only at given stops (`stops`). */
  kind: 'area' | 'stops';
  /** [west, south, east, north]. */
  bbox: [number, number, number, number];
  /** GeoJSON Polygon or MultiPolygon coordinates of an area. */
  area?: { type: 'Polygon' | 'MultiPolygon'; coordinates: unknown };
  /** The stops of a zone of stops. */
  stops?: FlexStop[];
}

/** A place where the shuttle picks up: a stop of the zone, or a stop of the timetable inside its outline. */
export interface FlexStop extends LatLon {
  id: string;
  name: string;
  /** The operator's fare zone of the stop (mybuxi Gotthard). */
  fareZone?: string;
  /** In a summer zone: served only in the summer season. */
  summer?: boolean;
  /** The station's number, for a stop at a station. */
  uic?: string;
}

/** A zone in full: when it runs, how it is booked, what it costs, whether it runs now. */
export interface FlexZone extends FlexZoneSummary {
  operatorUrl?: string;
  booking: FlexBooking;
  hours: FlexHours[];
  fare?: FlexFare;
  /** The source's clock. */
  now: string;
  /** It picks up now. */
  open: boolean;
  /** The next time it opens, when it is closed now (within a week). */
  opensAt?: string;
  /** Where it picks up: the zone's stops, or the timetable's stops inside an area. */
  pickups: FlexStop[];
}

/** Where the car is left before boarding: a P+Rail car park. */
export interface Parking {
  /** The station it belongs to: "Romont". */
  name: string;
  /** CHF for a day, when known. */
  pricePerDay?: number;
}

export interface Trip {
  /** Stable for one connection of the timetable: a shared link finds it again. */
  id: string;
  departure: string;
  arrival: string;
  durationMin: number;
  changes: number;
  legs: TripLeg[];
}

export type WalkSpeed = 'slow' | 'normal' | 'fast';
export type AccessMode = 'walk' | 'bike' | 'car';
/** Groups of public transport the traveller can leave out. */
export type TransitGroup = 'rail' | 'tram' | 'bus' | 'boat' | 'cable';
export const TRANSIT_GROUPS: readonly TransitGroup[] = ['rail', 'tram', 'bus', 'boat', 'cable'];

export interface TripOptions {
  /** Most changes accepted; null = any. */
  maxChanges: 0 | 1 | 2 | null;
  walk: WalkSpeed;
  /** No steps: routes a wheelchair can take. */
  stepFree: boolean;
  /** The bike comes along: only vehicles that carry bikes, and the bike to and from the stops. */
  bikeAlong: boolean;
  /** How the first stop is reached, and the door from the last one. */
  access: AccessMode;
  egress: Exclude<AccessMode, 'car'>;
  /** Public transport used; all when every group is there. */
  modes: TransitGroup[];
  /** On-demand shuttles (GTFS-Flex zones) may take the traveller to or from the stop, or the whole way. */
  onDemand: boolean;
  /**
   * Who travels: the prices are those of the whole group, and the shop is told (a family booked
   * by one of them). Adults, 1 to 9; the age of each child under 16, at most 8 children.
   */
  adults: number;
  children: number[];
}

/** One of the people who travel, as the shop is told: an adult, or a child of that age. */
export interface Traveller {
  kind: 'adult' | 'child';
  age?: number;
}

export const MAX_ADULTS = 9;
export const MAX_CHILDREN = 8;
/** A child is under this age (Swiss public transport: the child fare to 16, free under 6). */
export const CHILD_UNDER = 16;

export const DEFAULT_OPTIONS: TripOptions = {
  maxChanges: null,
  walk: 'normal',
  stepFree: false,
  bikeAlong: false,
  access: 'walk',
  egress: 'walk',
  modes: [...TRANSIT_GROUPS],
  onDemand: true,
  adults: 1,
  children: [],
};

/** One end of a trip: a stop by its id, anything else by its position. */
export interface Endpoint extends LatLon {
  stopId?: string;
}

export interface TripsQuery {
  from: Endpoint;
  to: Endpoint;
  /** Local wall-clock time "YYYY-MM-DDTHH:MM"; now when absent. */
  time?: string;
  arriveBy: boolean;
  options: TripOptions;
  /** Earlier or later connections of the same search. */
  cursor?: string;
  lang: string;
  /** Public transport alone, at once: the answer says whether shuttles are still to come (`shuttlesLater`). */
  quick?: boolean;
}

export interface TripsAnswer {
  now: string;
  trips: Trip[];
  /** Without public transport: on foot, or by bike or car when asked for. */
  direct: Trip[];
  earlier?: string;
  later?: string;
  /**
   * What the traveller should know about the answer. `bikeCarriageUnknown`: the bike was to
   * come along, but the timetable does not say which vehicles carry bikes: none was left out.
   * `parkRailNone`: a car was to be driven to the first stop, but no P+Rail car park does
   * better than public transport from the door.
   */
  notes?: ('bikeCarriageUnknown' | 'parkRailNone' | 'shuttleGroupTooLarge' | 'shuttleTooEarly' | 'shuttlesFailed')[];
  /**
   * With the note `shuttleGroupTooLarge` (shuttles were left out: the group does not fit in one
   * van): the seats of the smallest van among them.
   */
  vanSeats?: number;
  /**
   * With the note `shuttleTooEarly` (shuttles were left out: the day is further ahead than a zone
   * takes bookings): when the first of them can be booked (ISO). `shuttlesFailed` is the
   * planner's own: the search with shuttles failed after the trains were shown.
   */
  shuttlesBookableFrom?: string;
  /** A quick answer (`quick`) without the shuttles that the full search may add. */
  shuttlesLater?: true;
}

/** The run of one vehicle, from its first stop to its last. */
export interface Run {
  tripId: string;
  line: LineRef;
  headsign: string;
  stops: TripStop[];
  /** [lon, lat] pairs. */
  geometry: [number, number][];
  notices?: Notice[];
}

/** What a vehicle of a train offers (train formation). */
export type CoachFeature = 'wheelchair' | 'business' | 'family' | 'pram' | 'lowFloor' | 'bike' | 'bikeReservation';

/** One vehicle of a train as it stands at the platform, in order. */
export interface Coach {
  kind: 'coach' | 'restaurant' | 'family' | 'couchette' | 'sleeper' | 'luggage' | 'engine' | 'other';
  class?: '1' | '2' | '12';
  /** The number on the coach (seat reservations). */
  number?: string;
  /** The platform sectors it stands in. */
  sectors: string[];
  features: CoachFeature[];
  closed?: true;
  /** A restaurant open but not served. */
  notServed?: true;
  groups?: true;
  /** It leaves the train before the traveller's stop: its last stop. */
  endsAt?: string;
  /** No passage to the next coach of the train (two units coupled). */
  gapAfter?: true;
}

/** The train at one platform: its coaches in the order of the train. */
export interface FormationAt {
  /** The stop. */
  name: string;
  track?: string;
  coaches: Coach[];
}

/** A train where the traveller boards it and where they get off, as the operator plans it today. */
export interface Formation {
  stops: FormationAt[];
  updated?: string;
}

/** A price in CHF; `saver`: a saver ticket, for these trains only and while some are left. */
export interface ClassFare {
  chf: number;
  saver?: true;
}

/** The price of a trip (NOVA, Alliance SwissPass), by class. */
export interface TripFare {
  first?: ClassFare;
  second?: ClassFare;
  /** Some rides could not be priced (abroad, on demand): the price is that of the others. */
  partial?: true;
  /** The price the shop that sells the trains charges (asked from it, FARES_OSDM), not an indicative one. */
  shop?: true;
}

export interface PathsProvider {
  /** Stops, addresses and places matching what was typed, nearest to `near` first on a tie. */
  places(q: { text: string; lang: string; near?: LatLon }): Promise<PathsPlace[]>;
  /** What is at a point of the map: the stop there, else the nearest address or place. */
  placeAt(q: { at: LatLon; lang: string }): Promise<PathsPlace>;
  stopsIn(q: { min: LatLon; max: LatLon; lang: string }): Promise<MapStop[]>;
  departures(q: { stopId: string; time?: string; n: number; cursor?: string; lang: string }): Promise<StopBoard>;
  trips(q: TripsQuery): Promise<TripsAnswer>;
  run(q: { tripId: string; lang: string }): Promise<Run | null>;
  /** The on-demand zones that overlap a section of the map; none without a GTFS-Flex feed. */
  zonesIn?(q: { min: LatLon; max: LatLon }): Promise<FlexZoneSummary[]>;
  zone?(q: { id: string; lang: string }): Promise<FlexZone | null>;
}
