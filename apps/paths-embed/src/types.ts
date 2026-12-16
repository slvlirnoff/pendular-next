/**
 * What the widget shows of a trip. It is the shape of a Paths trip (`Trip` of
 * @pareto/paths/types) cut to what the widget reads, with one addition the planner does not have
 * yet: a ride on an on-demand shuttle (a GTFS-Flex zone), which is booked ahead.
 */
export interface Place {
  name: string;
  detail?: string;
  lat: number;
  lon: number;
  kind: 'stop' | 'address' | 'place' | 'point';
  stopId?: string;
}

export interface Stop {
  name: string;
  lat: number;
  lon: number;
  stopId?: string;
  platform?: string;
}

export type Mode = 'walk' | 'bike' | 'car' | 'rail' | 'bus' | 'tram' | 'metro' | 'boat' | 'funicular' | 'cableway' | 'ondemand';

/** A ride booked ahead in a zone: who runs it, how long ahead, the window the shuttle comes in. */
export interface Demand {
  operator: string;
  zone: string;
  /** Minutes ahead the ride must be booked. */
  notice: number;
  /** The pick-up window, ISO instants. */
  window: [string, string];
  /** The operator's own booking page, when there is no shop to send the trip to. */
  bookUrl?: string;
}

export interface Leg {
  mode: Mode;
  from: Stop;
  to: Stop;
  departure: string;
  arrival: string;
  durationMin: number;
  line?: { name: string; category?: string; operator?: string };
  headsign?: string;
  geometry?: [number, number][];
  intermediateStops?: Stop[];
  demand?: Demand;
}

export interface Trip {
  id: string;
  departure: string;
  arrival: string;
  durationMin: number;
  changes: number;
  legs: Leg[];
}

export interface TripQuery {
  from: Place;
  to: Place;
  /** Local time "YYYY-MM-DDTHH:MM", absent for now. */
  at?: string;
  arrive?: boolean;
  /** The planner's option word (see @pareto/paths/options), as is. */
  options: string;
  onDemand: boolean;
  lang: string;
  n: number;
}

/** An on-demand zone, for the map: a GeoJSON polygon with its name and operator. */
export interface Zone {
  id: string;
  name: string;
  operator: string;
  hours: string;
  polygon: [number, number][];
}

export interface Provider {
  places(text: string, lang: string): Promise<Place[]>;
  trips(q: TripQuery): Promise<{ now: string; trips: Trip[] }>;
  zones(): Promise<Zone[]>;
}
