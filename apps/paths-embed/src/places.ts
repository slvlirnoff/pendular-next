/** Places, times and the booking address: what the element computes, without the DOM. */
import { encodeTravellers, type Traveller } from './travellers.js';
import type { Place, Trip } from './types.js';

// --- Places as the planner writes them: "46.52080,6.63030~Lausanne, Flon~s8501181" ---------------
const TAG: Record<string, Place['kind']> = { a: 'address', p: 'place', x: 'point' };
export function decodePlace(v: string): Place | null {
  if (!v) return null;
  const [pos, name = '', tag = 'x'] = v.split('~');
  const [lat, lon] = (pos ?? '').split(',').map(Number);
  if (lat === undefined || lon === undefined || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const [n, ...rest] = name.split(', ');
  const detail = rest.join(', ') || undefined;
  if (tag.startsWith('s') && tag.length > 1) return { name: name, kind: 'stop', lat, lon, stopId: tag.slice(1) };
  return { name: n ?? name, ...(detail ? { detail } : {}), kind: TAG[tag] ?? 'point', lat, lon };
}
export function encodePlace(p: Place): string {
  const name = [p.name, p.detail].filter(Boolean).join(', ').replace(/~/g, '-');
  const tag = p.kind === 'stop' && p.stopId ? `s${p.stopId}` : ({ address: 'a', place: 'p', point: 'x', stop: 'p' } as const)[p.kind];
  return `${p.lat.toFixed(5)},${p.lon.toFixed(5)}~${name}~${tag}`;
}

/** "15:00" is the next 15:00 (today, or tomorrow once past); a full local time is kept. */
const WALL = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** "YYYY-MM-DDTHH:MM" on the Swiss clock, whatever the visitor's own time zone. */
export function zurich(when: string | Date): string {
  const parts = Object.fromEntries(WALL.formatToParts(typeof when === 'string' ? new Date(when) : when).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** "15:00" → the next 15:00 on the Swiss clock; a full "YYYY-MM-DDTHH:MM" is kept. */
export function resolveAt(at: string, now = new Date()): string | null {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at)) return at;
  const m = /^(\d{1,2}):(\d{2})$/.exec(at);
  if (!m) return null;
  const hhmm = `${m[1]!.padStart(2, '0')}:${m[2]}`;
  const today = zurich(now);
  if (hhmm > today.slice(11)) return `${today.slice(0, 10)}T${hhmm}`;
  const tomorrow = zurich(new Date(now.getTime() + 86_400_000));
  return `${tomorrow.slice(0, 10)}T${hhmm}`;
}

/** Hours and minutes of a time, on the Swiss clock. */
export const hm = (iso: string) => zurich(iso).slice(11, 16);

function base64Url(text: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(text)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The booking address of a trip, from the pattern's marks. Null when the trip has nothing to sell. */
/** The shop gets who travels (kind and card per person, no names): it asks for names itself. */
export function bookingUrl(pattern: string, trip: Trip, lang: string, travellers: Traveller[] = [{ kind: 'adult', card: 'none' }]): string | null {
  const rides = trip.legs.filter((l) => !!l.line);
  const first = rides[0];
  const last = rides[rides.length - 1];
  if (!pattern || !first || !last) return null;
  const payload = {
    from: { name: first.from.name, stop: first.from.stopId },
    to: { name: last.to.name, stop: last.to.stopId },
    departure: first.departure,
    arrival: last.arrival,
    legs: rides.map((l) => ({
      mode: l.mode,
      line: l.line?.name,
      operator: l.line?.operator,
      from: l.from.name,
      to: l.to.name,
      fromStop: l.from.stopId,
      toStop: l.to.stopId,
      departure: l.departure,
      arrival: l.arrival,
      tripId: l.tripId,
    })),
    travellers: travellers.map((t) => ({ kind: t.kind, card: t.card })),
  };
  const marks: Record<string, string> = {
    from: first.from.stopId ?? '',
    to: last.to.stopId ?? '',
    fromName: first.from.name,
    toName: last.to.name,
    date: zurich(first.departure).slice(0, 10),
    time: hm(first.departure),
    lang,
    travellers: encodeTravellers(travellers),
    payload: base64Url(JSON.stringify(payload)),
  };
  return pattern.replace(/\{(\w+)\}/g, (w, k: string) => (k in marks ? encodeURIComponent(marks[k]!) : w));
}

