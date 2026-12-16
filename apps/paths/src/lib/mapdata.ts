import type { LatLon } from '@pareto/engine/types';
import type { MapStop, Run, Trip, TripLeg, TripStop } from '@pareto/paths/types';

const STREET = new Set(['walk', 'bike', 'ebike', 'sharedBike', 'car']);
export const isRide = (l: Pick<TripLeg, 'mode'>) => !STREET.has(l.mode);

export type Coord = [number, number];
/** What the map draws of a trip or of the run of a vehicle. */
export interface MapRoute {
  id: string;
  legs: Pick<TripLeg, 'mode' | 'from' | 'to' | 'intermediateStops' | 'geometry'>[];
}

export const routeOfTrip = (t: Trip): MapRoute => ({ id: t.id, legs: t.legs });

export function routeOfRun(r: Run): MapRoute | null {
  const from = r.stops[0];
  const to = r.stops[r.stops.length - 1];
  if (!from || !to) return null;
  return { id: `run:${r.tripId}`, legs: [{ mode: r.line.mode, from, to, intermediateStops: r.stops.slice(1, -1), geometry: r.geometry }] };
}

/** The path of a leg: its own when the timetable has one, else straight through its stops. */
export function legCoords(l: MapRoute['legs'][number]): Coord[] {
  const viaStops = (l.intermediateStops?.length ?? 0) + 2;
  if (l.geometry && l.geometry.length > 1 && l.geometry.length >= viaStops) return l.geometry;
  return [l.from, ...(l.intermediateStops ?? []), l.to].map((s) => [s.lon, s.lat] as Coord);
}

export const routeCoords = (r: MapRoute): Coord[] => r.legs.flatMap(legCoords);

/** The lines of every route; the active one last, so that it is drawn on top. */
export function routeFeatures(routes: MapRoute[], active: string | null) {
  const features = routes.flatMap((r) =>
    r.legs.map((l) => ({
      type: 'Feature' as const,
      properties: { route: r.id, active: r.id === active, walk: l.mode === 'walk', street: STREET.has(l.mode), shuttle: l.mode === 'onDemand' },
      geometry: { type: 'LineString' as const, coordinates: legCoords(l) },
    })),
  );
  return { type: 'FeatureCollection' as const, features: features.sort((a, b) => Number(a.properties.active) - Number(b.properties.active)) };
}

/** The stops of the active route: where one boards and alights (`end`), and those passed. */
export function routeStopFeatures(route: MapRoute | undefined) {
  const out: { type: 'Feature'; properties: { name: string; end: boolean }; geometry: { type: 'Point'; coordinates: Coord } }[] = [];
  const add = (s: TripStop, end: boolean) => out.push({ type: 'Feature', properties: { name: s.name, end }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } });
  for (const l of route?.legs ?? []) {
    if (!isRide(l)) continue;
    for (const s of l.intermediateStops ?? []) add(s, false);
    add(l.from, true);
    add(l.to, true);
  }
  // Ends last: drawn over the stops passed.
  return { type: 'FeatureCollection' as const, features: out.sort((a, b) => Number(a.properties.end) - Number(b.properties.end)) };
}

export function stopFeatures(stops: MapStop[]) {
  return {
    type: 'FeatureCollection' as const,
    features: stops.map((s) => ({
      type: 'Feature' as const,
      properties: { id: s.stopId, name: s.name, rail: s.modes.includes('rail'), importance: s.importance, modes: s.modes.join(',') },
      geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] as Coord },
    })),
  };
}

export function boundsOf(coords: Coord[]): [Coord, Coord] | null {
  if (coords.length === 0) return null;
  let [w, s] = coords[0]!;
  let [e, n] = coords[0]!;
  for (const [x, y] of coords) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [[w, s], [e, n]];
}

export const coordOf = (p: LatLon): Coord => [p.lon, p.lat];

/** Metres between two points, as the crow flies. */
export function crowM(a: LatLon, b: LatLon): number {
  const x = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(x, b.lat - a.lat) * 111_320;
}
