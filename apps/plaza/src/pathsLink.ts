/**
 * The trip of an order in Paths: the planner at {paths}{lang}/#from=…&to=…&t=…, as Paths writes its own
 * addresses (apps/paths/src/lib/url.ts). The ends come from the Paths payload the basket was made from: a
 * shuttle's end by its position, a train's by its stop number and name ("~Luzern~s8505000"), which Paths looks
 * up. The time is the trip's departure, local to Switzerland, so Paths lists the same connection first.
 */

interface Leg {
  mode?: 'pt' | 'ondemand';
  from: string;
  to: string;
  fromStop?: string;
  toStop?: string;
  fromCoord?: [number, number];
  toCoord?: [number, number];
  departure: string;
}

interface Payload {
  departure: string;
  legs: Leg[];
}

export function decodePathsPayload(b64: string): Payload | null {
  try {
    const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
    const p = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))) as Payload;
    return Array.isArray(p?.legs) && p.legs.length > 0 && typeof p.departure === 'string' ? p : null;
  } catch {
    return null;
  }
}

/** One end as Paths encodes a place: "lat,lon~name~s<stop>" (or "~p" for a point without a stop), else stop alone. */
function place(name: string, stop: string | undefined, coord: [number, number] | undefined): string | null {
  const n = name.replace(/~/g, '-');
  if (coord) return `${coord[1].toFixed(5)},${coord[0].toFixed(5)}~${n}~${stop ? `s${stop}` : 'p'}`;
  return stop ? `~${n}~s${stop}` : null;
}

/** "2026-12-18T15:18", local to Switzerland, as Paths' "t". */
function localTime(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(d);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;
}

/** The address of the order's trip in Paths; the planner's home when the payload says too little. */
export function pathsTripHref(pathsUrl: string, lang: string, payload: string | undefined): string {
  const base = `${pathsUrl.replace(/\/?$/, '/')}${lang}/`;
  const p = payload ? decodePathsPayload(payload) : null;
  if (!p) return base;
  const first = p.legs[0]!;
  const last = p.legs[p.legs.length - 1]!;
  const from = place(first.from, first.fromStop, first.mode === 'ondemand' ? first.fromCoord : undefined);
  const to = place(last.to, last.toStop, last.mode === 'ondemand' ? last.toCoord : undefined);
  if (!from && !to) return base;
  const q = new URLSearchParams();
  if (from) q.set('from', from);
  if (to) q.set('to', to);
  const t = localTime(p.departure);
  if (t) q.set('t', t);
  // Commas, tildes and colons stay readable, as in Paths' own addresses.
  return `${base}#${q.toString().replace(/%2C/g, ',').replace(/%7E/g, '~').replace(/%3A/g, ':')}`;
}
