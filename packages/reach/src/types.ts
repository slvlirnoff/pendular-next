/**
 * Prisme's reach engine: for a site, a day, a time window and a direction, the door-to-door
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
}

/** A value no trip reaches: every time column uses it. */
export const UNREACHED = 255;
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
  /** Station car parks left out because their drives were not prepared (data/build/prisme-drives.json). */
  missingDrives: number;
  computedMs: number;
  timingsMs: Record<string, number>;
}

/**
 * The result: one entry per hectare kept (within 90 minutes by car or by public transport).
 * Times are whole minutes door to door, UNREACHED where there is none.
 */
export interface Field {
  meta: FieldMeta;
  n: number;
  /** Column and row of the hectare in the grid. */
  x: Uint16Array;
  y: Uint16Array;
  /** Residents, residents aged 20 to 64, jobs. */
  res: Uint16Array;
  wa: Uint16Array;
  jobs: Uint16Array;
  /** Public transport with no change, at most one, at most two, any number. */
  pt0: Uint8Array;
  pt1: Uint8Array;
  pt2: Uint8Array;
  pt: Uint8Array;
  /** Connections per hour in the window, times two; FREQ_WALK where walking all the way is best. */
  freq: Uint8Array;
  /** Car at rush hour, with the minutes to park at the site. */
  car: Uint8Array;
  bike: Uint8Array;
  /** By the fastest station car park, and which one (index in railParks, 255: none). */
  rail: Uint8Array;
  railAt: Uint8Array;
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
