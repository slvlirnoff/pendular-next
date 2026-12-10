/**
 * Prism's reach engine: for a site, a day, a time window and a direction, the door-to-door
 * minutes from every inhabited hectare of Switzerland (or to it), by public transport, by car at
 * rush hour with parking, by bike, by P+Rail and by city park and ride. No Node imports here: the
 * site reads these types.
 */
export type Direction = 'to' | 'from';
export type DayKind = 'weekday' | 'saturday' | 'sunday';

export interface FieldRequest {
  lat: number;
  lon: number;
  /** Towards the site (arrivals in the window) or home from it (departures in the window). */
  dir: Direction;
  day: DayKind;
  /** The window, "HH:MM" local time, within one day. */
  from: string;
  to: string;
  /**
   * Minutes from the car to the door at the site, instead of Prism's own estimate from the
   * parking around the site (a company with its own car park: a few minutes). Absent: Prism's.
   */
  parkMin?: number;
}

/** A value no trip reaches: every time column uses it. */
export const UNREACHED = 255;
/** `commune` of a hectare in no municipality known. */
export const NO_COMMUNE = 65535;
/** `freq` of a hectare one walks from: no timetable applies. */
export const FREQ_WALK = 250;

export interface CarPark {
  name: string;
  lat: number;
  lon: number;
  capacity: number | null;
  /** Minutes by public transport between the car park and the site, walk included. */
  onward: number;
}

export interface FieldMeta {
  site: { lat: number; lon: number; e: number; n: number };
  dir: Direction;
  day: DayKind;
  /** The date computed: the reference weekday, Saturday or Sunday of the timetable year. */
  date: string;
  from: string;
  to: string;
  /** Minutes between two arrival (or departure) times tried. */
  stepMin: number;
  /** Minutes to park at the site, part of every car time. */
  parkMin: number;
  /** The hectare grid: LV95 corner of cell (0, 0) and the side of a cell in metres. */
  e0: number;
  n0: number;
  cellM: number;
  /**
   * The fare network of the site, with the adult yearly pass (second class, CHF) by number of
   * zones; null when the site is in no network with zones.
   */
  zones: { network: string; label: string; yearly: (number | null)[]; names?: string[] } | null;
  /**
   * A second network, where the site is on the edge of two (Lucens: Mobilis and Frimobil): a pass
   * from one side is one of the first, from the other side one of the second. `zones` is the one
   * that holds more of the people within reach. null for a site in one network or none.
   */
  zones2?: { network: string; label: string; yearly: (number | null)[]; names?: string[] } | null;
  /**
   * The municipality of the site and the people who work in it (packages/reach/src/commuters.ts):
   * all of them, and those put on a hectare of Switzerland, of which the field holds a part.
   * null where the site is in no municipality with workers counted.
   */
  commuters: { commune: number; name: string; year: number; total: number; placed: number } | null;
  /** Station car parks left out because their drives were not prepared (data/build/prisme-drives.json). */
  missingDrives: number;
  computedMs: number;
  timingsMs: Record<string, number>;
}

/**
 * The result: one entry per hectare kept (within FIELD_MAX_MIN by car or by public transport).
 * Times are whole minutes door to door, UNREACHED where there is none.
 */
export interface Field {
  meta: FieldMeta;
  n: number;
  /** Column and row of the hectare in the grid. */
  x: Uint16Array;
  y: Uint16Array;
  /** Residents, residents aged 20 to 64, aged 15 to 24, aged 65 or more, jobs. */
  res: Uint16Array;
  wa: Uint16Array;
  young: Uint16Array;
  senior: Uint16Array;
  jobs: Uint16Array;
  /** People who work in the municipality of the site (meta.commuters); zeros without it. */
  commuters: Uint16Array;
  /** The municipality of the hectare, as its place in `communes`; NO_COMMUNE where none is known. */
  commune: Uint16Array;
  /** The municipalities of the hectares kept: official number and name. */
  communes: { id: number; name: string }[];
  /** Public transport with no change, at most one, at most two, any number. */
  pt0: Uint8Array;
  pt1: Uint8Array;
  pt2: Uint8Array;
  pt: Uint8Array;
  /** Connections per hour in the window, times two; FREQ_WALK where walking all the way is best. */
  freq: Uint8Array;
  /** Car at rush hour, with the minutes to park at the site. */
  car: Uint8Array;
  /** On foot all the way, by bike and by e-bike, along the streets and paths with their slopes: up to 60 minutes each. */
  walk: Uint8Array;
  bike: Uint8Array;
  ebike: Uint8Array;
  /**
   * Fare zones of the smallest pass between the stop the hectare uses and the site; 0 when that
   * stop is outside the site's fare network, UNREACHED without public transport.
   */
  zones: Uint8Array;
  /** The same in the second network of the site (meta.zones2); all UNREACHED without one. */
  zones2: Uint8Array;
  /**
   * The fare zone the hectare boards in (the zone of its stop, or of the site when it walks), as an
   * index into meta.zones.names; 0 outside the network or not reached. zoneId2: in meta.zones2.
   */
  zoneId: Uint16Array;
  zoneId2: Uint16Array;
  /**
   * By the station car parks the hectare would use, fastest first, and which ones (index in
   * railParks, 255: none). One further from home than another is among them only if it is faster
   * by PARK_MIN_GAIN_MIN, so `rail` can be a few minutes slower than the fastest of all. Three
   * are kept, to count a car park for everyone it serves and not only where it wins.
   */
  rail: Uint8Array;
  railAt: Uint8Array;
  rail2: Uint8Array;
  railAt2: Uint8Array;
  rail3: Uint8Array;
  railAt3: Uint8Array;
  /** By the fastest city car park, which one, and by each city car park on its own. */
  ride: Uint8Array;
  rideAt: Uint8Array;
  rideEach: Uint8Array[];
  railParks: CarPark[];
  rideParks: CarPark[];
}

export type Stage = 'transit' | 'car' | 'bike' | 'hectares' | 'parks';

/** What a computation reports while it runs. */
export type FieldEvent =
  | { t: 'start'; meta: Pick<FieldMeta, 'site' | 'dir' | 'day' | 'date' | 'from' | 'to' | 'e0' | 'n0' | 'cellM'> }
  | { t: 'progress'; stage: Stage; done: number; total: number }
  /** Hectares whose public transport time is known, nearest first: a preview while the rest runs. */
  | { t: 'cells'; x: Uint16Array; y: Uint16Array; pt: Uint8Array }
  | { t: 'field'; field: Field };

export class BadField extends Error {}

/**
 * A car park counts for a hectare when the trip through it is at least this many minutes faster
 * than public transport from the door (Pareto's sameVehicleMinSaving).
 */
export const PARK_MIN_GAIN_MIN = 5;

/** How far the field goes by car and by public transport, door to door: the most minutes the page can allow. */
export const FIELD_MAX_MIN = 120;
/** How far the field knows a way on foot, by bike and by e-bike, in minutes: beyond, UNREACHED. */
export const WALK_MAX_MIN = 60;
export const BIKE_MAX_MIN = 60;
