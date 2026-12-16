/**
 * What the widget shows of a trip: the shape of a Paths trip (`Trip` of @pareto/paths/types),
 * cut to what the widget reads. A Paths server's answer fits it as it is.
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
  platformChanged?: boolean;
  cancelled?: boolean;
}

export type Mode = 'walk' | 'bike' | 'ebike' | 'sharedBike' | 'car' | 'rail' | 'bus' | 'tram' | 'metro' | 'boat' | 'funicular' | 'cableway';

export interface Notice {
  title: string;
  text?: string;
  url?: string;
  severity: 'info' | 'warning' | 'severe';
}

export interface Leg {
  mode: Mode;
  from: Stop;
  to: Stop;
  /** Expected times when real time is known, the timetable's otherwise. */
  departure: string;
  arrival: string;
  scheduledDeparture?: string;
  scheduledArrival?: string;
  realTime?: boolean;
  cancelled?: boolean;
  durationMin: number;
  line?: { name: string; category?: string; operator?: string; headsign?: string };
  headsign?: string;
  geometry?: [number, number][];
  intermediateStops?: Stop[];
  /** The vehicle's run in the timetable. */
  tripId?: string;
  notices?: Notice[];
  /** On a drive (park and rail): the car park it ends at. */
  parking?: { name: string; pricePerDay?: number };
}

export interface Trip {
  id: string;
  departure: string;
  arrival: string;
  durationMin: number;
  changes: number;
  legs: Leg[];
}

/** A trip's price, second class, as the Paths server gives it (NOVA through opentransportdata.swiss). */
export interface Price {
  chf: number;
  saver?: boolean;
  /** Some rides could not be priced. */
  partial?: boolean;
}

export interface TripQuery {
  from: Place;
  to: Place;
  /** Local time "YYYY-MM-DDTHH:MM", absent for now. */
  at?: string;
  arrive?: boolean;
  /** The planner's option word (see @pareto/paths/options), as is. */
  options: string;
  lang: string;
  n: number;
}

export interface Provider {
  places(text: string, lang: string): Promise<Place[]>;
  trips(q: TripQuery): Promise<{ now: string; trips: Trip[] }>;
  /** Second-class prices by trip id; a trip without a price is left out. */
  prices(trips: Trip[], halfFare: boolean): Promise<Record<string, Price>>;
}
