import type { Trip } from '@pareto/paths/types';
import { isRide } from './mapdata.js';

const ZONE = 'Europe/Zurich';
const LOCALE: Record<string, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-GB' };

function parts(d: Date): Record<string, string> {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d);
  return Object.fromEntries(p.map((x) => [x.type, x.value]));
}

/** The local wall-clock time of an instant in Switzerland, "YYYY-MM-DDTHH:MM". */
export function toLocal(d: Date | string): string {
  const p = parts(typeof d === 'string' ? new Date(d) : d);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Whole minutes from `now` to `iso`; negative when it has passed. */
export const minutesUntil = (iso: string, now: number) => Math.round((new Date(iso).getTime() - now) / 60000);

/** Minutes a vehicle is late against its timetable; 0 when on time or early by less than a minute. */
export const delayMin = (time: string, scheduled: string) => Math.max(0, Math.round((new Date(time).getTime() - new Date(scheduled).getTime()) / 60000));

/**
 * The timetable's times of the two ends of a trip. MOTIS moves the walks with the vehicles they
 * lead to or from, and gives them no timetable of their own: the ends of a trip are as late as
 * its first and last ride.
 */
export function scheduledEnds(trip: Pick<Trip, 'departure' | 'arrival' | 'legs'>): { departure: string; arrival: string } {
  const rides = trip.legs.filter(isRide);
  const first = rides[0];
  const last = rides[rides.length - 1];
  const shift = (at: string, real: string, scheduled: string) => new Date(Date.parse(at) - (Date.parse(real) - Date.parse(scheduled))).toISOString();
  return {
    departure: first ? shift(trip.departure, first.departure, first.scheduledDeparture) : trip.departure,
    arrival: last ? shift(trip.arrival, last.arrival, last.scheduledArrival) : trip.arrival,
  };
}

/** Whether real-time data stands behind each end of a trip: that of its first and last ride. */
export function liveEnds(trip: Pick<Trip, 'legs'>): { departure: boolean; arrival: boolean } {
  const rides = trip.legs.filter(isRide);
  return { departure: rides[0]?.realTime === true, arrival: rides[rides.length - 1]?.realTime === true };
}

/** "Tue 15 Dec" of a local time or an instant, in the language of the page. */
export function dayLabel(v: string, lang: string): string {
  // A local "YYYY-MM-DDTHH:MM" names its day by itself: read at noon UTC, it is that day anywhere.
  const d = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) ? new Date(`${v.slice(0, 10)}T12:00:00Z`) : new Date(v);
  const zone = v.length === 16 ? 'UTC' : ZONE;
  return new Intl.DateTimeFormat(LOCALE[lang] ?? 'fr-CH', { timeZone: zone, weekday: 'short', day: 'numeric', month: 'short' }).format(d);
}

/** True when two instants fall on the same local day. */
export const sameDay = (a: string | Date, b: string | Date) => toLocal(a).slice(0, 10) === toLocal(b).slice(0, 10);

/** 450 → "450 m", 1830 → "1.8 km". */
export const distance = (m: number) => (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
