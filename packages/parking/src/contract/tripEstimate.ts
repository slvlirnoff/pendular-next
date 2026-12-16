/**
 * F6: a Paths-shaped answer for a trip for work when Paths was not asked (no recording under
 * data/demo/business-trips/ and no live API): connections built from distances, with the same
 * synthetic model as the demo history (data/demo/fleet.ts: road km, car and PT minutes, departures
 * an hour, a city bus in Mobilis zones 11-12 then a train, half-fare NOVA-like prices). The screen
 * says it is an estimate (`TripView.source: 'estimate'`); F3's recordings or the live API replace it.
 * Pure: the API and the fixture API build the same answer.
 */
import { fromMin, toMin } from '../engine/dates.js';
import type { LatLon } from '../types.js';
import type { Trip, TripLeg, TripsAnswer } from '@pareto/paths/types';
import type { BusinessTripFile } from '../fixtures.js';
import { tzOffset } from '../calendar.js';

const r2 = (x: number) => Math.round(x * 100) / 100;

export function crowKm(a: LatLon, b: LatLon): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Stations the estimate rides to, with the train line from the Lausanne area (a label, not a timetable). */
const STATIONS: { name: string; town: string[]; at: LatLon; line: { name: string; category: string } }[] = [
  { name: 'Lausanne', town: ['Lausanne'], at: { lat: 46.5167, lon: 6.6291 }, line: { name: 'S 1', category: 'S' } },
  { name: 'Renens VD', town: ['Renens'], at: { lat: 46.5372, lon: 6.5784 }, line: { name: 'S 1', category: 'S' } },
  { name: 'Yverdon-les-Bains', town: ['Yverdon-les-Bains'], at: { lat: 46.7815, lon: 6.6409 }, line: { name: 'IC 5', category: 'IC' } },
  { name: 'Fribourg/Freiburg', town: ['Fribourg'], at: { lat: 46.8033, lon: 7.151 }, line: { name: 'IR 15', category: 'IR' } },
  { name: 'Genève-Aéroport', town: ['Geneva', 'Genève', 'Le Grand-Saconnex'], at: { lat: 46.2322, lon: 6.1095 }, line: { name: 'IR 90', category: 'IR' } },
  { name: 'Morges', town: ['Morges'], at: { lat: 46.5106, lon: 6.4985 }, line: { name: 'RE 33', category: 'RE' } },
  { name: 'Nyon', town: ['Nyon'], at: { lat: 46.3833, lon: 6.2397 }, line: { name: 'IR 90', category: 'IR' } },
  { name: 'Sion', town: ['Sion'], at: { lat: 46.2274, lon: 7.3593 }, line: { name: 'IR 90', category: 'IR' } },
  { name: 'Payerne', town: ['Payerne'], at: { lat: 46.8189, lon: 6.9375 }, line: { name: 'RE', category: 'RE' } },
  { name: 'Vevey', town: ['Vevey'], at: { lat: 46.4628, lon: 6.8432 }, line: { name: 'RE 33', category: 'RE' } },
  { name: 'Bern', town: ['Bern'], at: { lat: 46.949, lon: 7.4391 }, line: { name: 'IC 1', category: 'IC' } },
  { name: 'Bulle', town: ['Bulle'], at: { lat: 46.6179, lon: 7.0566 }, line: { name: 'RE', category: 'RE' } },
  { name: 'Echallens', town: ['Echallens'], at: { lat: 46.6413, lon: 6.6336 }, line: { name: 'R', category: 'R' } },
  // Demo companies (14 Dec): their sites and customers.
  { name: 'Zürich HB', town: ['Zürich'], at: { lat: 47.3779, lon: 8.5403 }, line: { name: 'IC 1', category: 'IC' } },
  { name: 'Basel SBB', town: ['Basel'], at: { lat: 47.5476, lon: 7.5897 }, line: { name: 'IC 6', category: 'IC' } },
  { name: 'Neuchâtel', town: ['Neuchâtel'], at: { lat: 46.9967, lon: 6.9356 }, line: { name: 'IC 5', category: 'IC' } },
  { name: 'Lugano', town: ['Lugano'], at: { lat: 46.0054, lon: 8.9469 }, line: { name: 'IC 2', category: 'IC' } },
  { name: 'Delémont', town: ['Delémont'], at: { lat: 47.3622, lon: 7.3505 }, line: { name: 'IC 51', category: 'IC' } },
  { name: 'Saint-Imier', town: ['Saint-Imier'], at: { lat: 47.1525, lon: 6.9958 }, line: { name: 'R', category: 'R' } },
  { name: 'Estavayer-le-Lac', town: ['Estavayer'], at: { lat: 46.8496, lon: 6.8434 }, line: { name: 'RE', category: 'RE' } },
  { name: 'Moudon', town: ['Moudon'], at: { lat: 46.6696, lon: 6.7969 }, line: { name: 'S 9', category: 'S' } },
  { name: 'Lucens', town: ['Lucens'], at: { lat: 46.7094, lon: 6.8378 }, line: { name: 'S 9', category: 'S' } },
  { name: 'Avenches', town: ['Avenches'], at: { lat: 46.8832, lon: 7.0435 }, line: { name: 'S 30', category: 'S' } },
  { name: 'Cully', town: ['Cully', 'Bourg-en-Lavaux'], at: { lat: 46.4884, lon: 6.7298 }, line: { name: 'S 3', category: 'S' } },
  { name: 'Montreux', town: ['Montreux'], at: { lat: 46.4352, lon: 6.9101 }, line: { name: 'RE 33', category: 'RE' } },
  { name: 'Villeneuve', town: ['Villeneuve'], at: { lat: 46.3974, lon: 6.9275 }, line: { name: 'S 3', category: 'S' } },
  { name: 'Aigle', town: ['Aigle'], at: { lat: 46.3168, lon: 6.9642 }, line: { name: 'RE 33', category: 'RE' } },
  { name: 'Monthey', town: ['Monthey'], at: { lat: 46.2546, lon: 6.9481 }, line: { name: 'R 91', category: 'R' } },
];

/** The first stop near each site (the city bus to the station), as the demo history prices it. */
const SITE_STOPS: Record<string, { stop: string; at: LatLon; bus: string; busMin: number; station: string }> = {
  'lausanne-hq': { stop: 'Lausanne, Riponne-M. Béjart', at: { lat: 46.5236, lon: 6.6327 }, bus: '2', busMin: 8, station: 'Lausanne' },
  renens: { stop: 'Renens VD, Simplon', at: { lat: 46.5381, lon: 6.5835 }, bus: '17', busMin: 5, station: 'Renens VD' },
};

function siteStopNear(p: LatLon): { stop: string; at: LatLon; bus: string; busMin: number; station: string } {
  const st = [...STATIONS].sort((a, b) => crowKm(a.at, p) - crowKm(b.at, p))[0]!;
  return { stop: `${st.name}, gare`, at: st.at, bus: '1', busMin: Math.max(3, Math.round(crowKm(st.at, p) * 3)), station: st.name };
}

/** Synthetic road km and minutes between two points (the demo history's model). */
export function distanceFacts(from: LatLon, to: LatLon, town?: string) {
  const crow = crowKm(from, to);
  const road = Math.max(1, Math.round(crow * 1.3));
  const carMin = Math.round(road * 0.85 + 8);
  const rail = !!town && ['Yverdon-les-Bains', 'Fribourg', 'Geneva', 'Sion', 'Morges', 'Nyon', 'Vevey', 'Bern', 'Renens', 'Lausanne', 'Payerne'].includes(town);
  const ptMin = Math.round(carMin * (rail ? 1.15 : 1.6) + (rail ? 12 : 20));
  const perHour = rail ? 4 : town === 'Bulle' ? 2 : 1;
  return { road, carMin, ptMin, perHour, bikeMin: Math.round((road / 20) * 60) };
}

/** Half-fare 2nd class price of the train part (the demo history's formula, rounded to 0.10). */
const trainPrice = (road: number) => Math.max(2.2, Math.round((3 + road * 0.3) * 5) / 10);

/** F8: one way by PT as the estimate prices it (city bus CHF 1.90 then the train), half-fare 2nd class. */
export const ptPriceEstimate = (road: number) => r2(1.9 + trainPrice(road));

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

const hm = fromMin;

export interface EstimateInput {
  /** `<siteId>` or `home-<employeeId>`. */
  fromId: string;
  /** The site the trip leaves from (its first stop), or the home's site for trips from home. */
  siteId: string;
  from: { label: string; location: LatLon };
  to: { id: string; label: string; town?: string; location: LatLon };
  date: string;
  /** Arrive by (default) or leave at, local "HH:MM". */
  time: string;
  arriveBy: boolean;
  /** Leave the place at, local; null = one way. */
  returnAt: string | null;
  timezone: string;
}

/** The estimated answer, in the recorded file's shape (`BusinessTripFile`), `source: 'synthetic'`. */
export function estimateBusinessTrip(q: EstimateInput): BusinessTripFile {
  const f = distanceFacts(q.from.location, q.to.location, q.to.town);
  const at = (min: number) => {
    const d = Math.floor(min / 1440);
    const day = d ? new Date(Date.parse(`${q.date}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10) : q.date;
    const t = hm(((min % 1440) + 1440) % 1440);
    return `${day}T${t}:00${tzOffset(day, t, q.timezone)}`;
  };
  // Other companies' sites: the nearest station, a short bus ride from the door.
  const site = SITE_STOPS[q.siteId] ?? (q.siteId === 'lausanne-hq' || !q.from.location ? SITE_STOPS['lausanne-hq']! : siteStopNear(q.from.location));
  const fromStation = STATIONS.find((s) => s.name === site.station)!;
  // The station nearest the place (by town first), and whether a local bus ends the trip.
  const station = STATIONS.find((s) => q.to.town && s.town.includes(q.to.town)) ?? [...STATIONS].sort((a, b) => crowKm(a.at, q.to.location) - crowKm(b.at, q.to.location))[0]!;
  const lastKm = crowKm(station.at, q.to.location);
  const lastBus = lastKm > 1.5;
  const sameStation = station.name === fromStation.name;
  const interval = Math.round(60 / f.perHour);
  const walk1 = q.fromId.startsWith('home-') ? 7 : 5;
  const change = 4;
  const lastMin = lastBus ? Math.max(6, Math.round(lastKm * 2.5)) : Math.max(3, Math.round((lastKm * 1000) / 80));
  const trainMin = Math.max(6, f.ptMin - walk1 - site.busMin - change - lastMin - (lastBus ? 3 : 0));
  const busZones = ['11', '12'];
  const farZone = `${30 + Math.round(f.road / 15)}`;
  const train = trainPrice(f.road);
  const fares: BusinessTripFile['fares'] = {};

  const stop = (name: string, p: LatLon, extra: Partial<TripLeg['from']> = {}) => ({ name, lat: p.lat, lon: p.lon, ...extra });
  const leg = (mode: TripLeg['mode'], a: ReturnType<typeof stop>, b: ReturnType<typeof stop>, dep: number, min: number, line?: { name: string; category: string }, km?: number): TripLeg => ({
    mode,
    from: { ...a, ...(line ? { scheduledDeparture: at(dep) } : {}) },
    to: { ...b, ...(line ? { scheduledArrival: at(dep + min) } : {}) },
    departure: at(dep),
    arrival: at(dep + min),
    scheduledDeparture: at(dep),
    scheduledArrival: at(dep + min),
    durationMin: min,
    distanceM: Math.round((km ?? crowKm(a, b)) * 1000),
    realTime: false,
    ...(line ? { line: { name: line.name, category: line.category, operator: line.category === 'B' ? 'tl' : 'SBB' } } : {}),
    geometry: [
      [a.lon, a.lat],
      [b.lon, b.lat],
    ],
  });

  /** One way, out (start = minute it leaves the door) or back. */
  const way = (dir: 'out' | 'back', start: number, k: number): Trip => {
    const door = stop(q.from.label, q.from.location);
    const place = stop(q.to.label, q.to.location);
    const siteStop = stop(site.stop, site.at);
    const st1 = stop(fromStation.name, fromStation.at, { platform: String(1 + (hash(`${q.to.id}${k}`) % 8)) });
    const st2 = stop(station.name, station.at, { platform: String(1 + (hash(`${q.to.id}${k}b`) % 5)) });
    const lastStop = stop(`${station.name.split('/')[0]}, ${q.to.town ?? q.to.label}`, { lat: (station.at.lat + q.to.location.lat) / 2, lon: (station.at.lon + q.to.location.lon) / 2 });
    const busLine = { name: site.bus, category: 'B' };
    const localLine = { name: String(1 + (hash(station.name) % 9)), category: 'B' };
    const legs: TripLeg[] = [];
    let t = start;
    const push = (l: TripLeg) => {
      legs.push(l);
      t += l.durationMin;
    };
    const occ = (['low', 'medium', 'low', 'high'] as const)[(k + (dir === 'back' ? 1 : 0)) % 4];
    if (dir === 'out') {
      push(leg('walk', door, siteStop, t, walk1));
      push(leg('bus', siteStop, st1, t, site.busMin, busLine));
      t += change;
      if (!sameStation) push({ ...leg('rail', st1, st2, t, trainMin, station.line, f.road * 0.9), occupancy: occ, journey: { operator: '11', day: q.date, category: station.line.category } });
      if (lastBus) {
        t += 3;
        push(leg('bus', st2, lastStop, t, lastMin, localLine));
        push(leg('walk', lastStop, place, t, 3));
      } else push(leg('walk', st2, place, t, lastMin));
    } else {
      if (lastBus) {
        push(leg('walk', place, lastStop, t, 3));
        push(leg('bus', lastStop, st2, t, lastMin, localLine));
        t += 3;
      } else push(leg('walk', place, st2, t, lastMin));
      if (!sameStation) push({ ...leg('rail', st2, st1, t, trainMin, station.line, f.road * 0.9), occupancy: occ, journey: { operator: '11', day: q.date, category: station.line.category } });
      t += change;
      push(leg('bus', st1, siteStop, t, site.busMin, busLine));
      push(leg('walk', siteStop, door, t, walk1));
    }
    const id = `est-${q.fromId}-${q.to.id}-${q.date}-${hm(((start % 1440) + 1440) % 1440).replace(':', '')}-${dir}`;
    const rides = legs.filter((l) => l.line);
    fares[id] = {
      legs: rides.map((l) => {
        const isTrain = l.mode === 'rail';
        const second = isTrain ? train : 1.9;
        const zones = isTrain ? [...busZones, farZone] : l.line!.name === site.bus ? busZones : [farZone];
        return { from: l.from.name, to: l.to.name, line: l.line!.name, zones, second, first: r2(second * 1.7), halfFare: true };
      }),
    };
    return { id, departure: legs[0]!.departure, arrival: legs[legs.length - 1]!.arrival, durationMin: t - start, changes: Math.max(0, rides.length - 1), legs };
  };

  const total = (dir: 'out' | 'back') => {
    const probe = way(dir, 0, 0);
    delete fares[probe.id];
    return probe.durationMin;
  };
  const outMin = total('out');
  const shift = (hash(q.to.id) % Math.max(1, interval - 4)) + 3;
  const outTrips: Trip[] = [];
  if (q.arriveBy) {
    const by = toMin(q.time);
    for (let k = 3; k >= 0; k--) outTrips.push(way('out', by - shift - k * interval - outMin, 3 - k));
  } else {
    const from = toMin(q.time);
    for (let k = 0; k < 4; k++) outTrips.push(way('out', from + ((shift + k * interval) % (interval * 4)), k));
    outTrips.sort((a, b) => a.departure.localeCompare(b.departure));
  }
  const direct = (fromP: { label: string; location: LatLon }, toP: { label: string; location: LatLon }, start: number, mode: 'car' | 'ebike', min: number, dir: string): Trip => {
    const l = leg(mode, stop(fromP.label, fromP.location), stop(toP.label, toP.location), start, min, undefined, f.road);
    return { id: `est-${mode}-${q.fromId}-${q.to.id}-${dir}`, departure: l.departure, arrival: l.arrival, durationMin: min, changes: 0, legs: [l] };
  };
  const outStart = q.arriveBy ? toMin(q.time) - f.carMin - 5 : toMin(q.time);
  const outAnswer: TripsAnswer = {
    now: at(toMin('07:00')),
    trips: outTrips,
    direct: [direct(q.from, q.to, outStart, 'car', f.carMin, 'out'), direct(q.from, q.to, q.arriveBy ? toMin(q.time) - f.bikeMin - 5 : toMin(q.time), 'ebike', f.bikeMin, 'out')],
  };
  let back: TripsAnswer | undefined;
  if (q.returnAt) {
    const leave = toMin(q.returnAt);
    const trips = [0, 1, 2].map((k) => way('back', leave + ((shift + 2) % interval) + k * interval, k));
    back = { now: at(toMin('07:00')), trips, direct: [direct(q.to, q.from, leave, 'car', f.carMin, 'back'), direct(q.to, q.from, leave, 'ebike', f.bikeMin, 'back')] };
  }
  return {
    source: 'synthetic',
    generatedAt: `${q.date}T07:00:00Z`,
    generator: 'packages/parking/src/contract/tripEstimate.ts',
    notes: 'Estimated from distances: the route planner was not asked for this trip.',
    fromId: q.fromId,
    placeId: q.to.id,
    date: q.date,
    query: { from: q.from.location, to: q.to.location, time: q.time, arriveBy: q.arriveBy, ...(q.returnAt ? { returnAt: q.returnAt } : {}) },
    out: outAnswer,
    ...(back ? { back } : {}),
    fares,
  };
}
