/**
 * The Paths deep link: {plaza}/basket/new?payload=<base64url JSON TicketPayload>. Public transport
 * rides in a row become one train segment (one SMAPI offer for the whole trip); each on-demand leg
 * becomes a ride segment. On-demand legs carry mode 'ondemand', zone, coordinates and the pick-up window
 * (additive fields agreed with the Paths on-demand work, 16.12.2026).
 */

import type { FareRide } from '@pareto/osdm/smapi';
import type { Ride, Segment } from './domain/types.js';

/**
 * Paths plans a ride to a train to leave the traveller 5 minutes at the platform after the walk (packages/paths
 * `SHUTTLE_MARGIN_MIN`): the operator's drop-off may be this much later and still leave 3 (shop `CHANGE_MIN`).
 */
export const DROPOFF_SLACK_MIN = 2;

export interface PayloadLeg {
  line: string;
  operator?: string;
  from: string;
  to: string;
  fromStop?: string;
  toStop?: string;
  departure: string;
  arrival: string;
  tripId?: string;
  mode?: 'pt' | 'ondemand';
  zone?: string;
  service?: string;
  fromCoord?: [number, number];
  toCoord?: [number, number];
  window?: { start: string; end: string };
  /** A train ride as the national fares need it (every stop in between, operator, category, number): SBB prices from it. */
  fare?: FareRide;
}

export interface PathsPayload {
  from: { name: string; stop?: string };
  to: { name: string; stop?: string };
  departure: string;
  arrival: string;
  via: string[];
  legs: PayloadLeg[];
  /** Who travels, from the Paths widget (no names or birth dates: Plaza asks for those). */
  travellers?: { kind: 'adult' | 'child' | 'infant'; age?: number; card?: 'none' | 'half' | 'ga' | 'junior' }[];
}

export class BadPayload extends Error {}

const STOP = /^\d{7}$/;
const text = (v: unknown, max = 40) => typeof v === 'string' && v.length > 0 && v.length <= max;
function fareRideOk(f: unknown): f is FareRide {
  const x = f as FareRide;
  return (
    !!x && typeof x === 'object' && STOP.test(String(x.from)) && STOP.test(String(x.to)) &&
    (x.via === undefined || (Array.isArray(x.via) && x.via.length <= 200 && x.via.every((v) => STOP.test(String(v))))) &&
    !Number.isNaN(Date.parse(x.departure)) && !Number.isNaN(Date.parse(x.arrival)) && /^\d{4}-\d{2}-\d{2}$/.test(String(x.date)) &&
    text(x.operator, 12) && text(x.category, 12) && text(x.number, 12) && text(x.mode, 12) && (x.line === undefined || text(x.line))
  );
}

export function decodePayload(b64: string): PathsPayload {
  let p: unknown;
  try {
    p = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
  } catch {
    throw new BadPayload('payload is not base64url JSON');
  }
  const x = p as PathsPayload;
  if (!x || !Array.isArray(x.legs) || x.legs.length === 0) throw new BadPayload('payload has no legs');
  for (const l of x.legs) {
    if (typeof l.departure !== 'string' || typeof l.arrival !== 'string' || Number.isNaN(Date.parse(l.departure)) || Number.isNaN(Date.parse(l.arrival))) throw new BadPayload('leg without times');
    if (l.mode === 'ondemand' && !(l.fromCoord || l.fromStop)) throw new BadPayload('on-demand leg without a place');
    // The fare details are optional: a ride without good ones is priced by its two stops.
    if (l.fare !== undefined && !fareRideOk(l.fare)) delete l.fare;
  }
  return x;
}

export function segmentsOf(p: PathsPayload): Segment[] {
  const out: Segment[] = [];
  let train: PayloadLeg[] = [];
  const flush = () => {
    if (!train.length) return;
    const first = train[0]!;
    const last = train[train.length - 1]!;
    const rides: Ride[] = train.map((l) => ({
      line: l.line,
      ...(l.operator ? { operator: l.operator } : {}),
      from: l.from,
      to: l.to,
      departure: l.departure,
      arrival: l.arrival,
      ...(l.fromStop ? { fromStop: l.fromStop } : {}),
      ...(l.toStop ? { toStop: l.toStop } : {}),
      ...(l.tripId ? { tripId: l.tripId } : {}),
      ...(l.fare ? { fare: l.fare } : {}),
    }));
    out.push({
      id: `S${out.length + 1}`,
      kind: 'train',
      gateway: 'smapi',
      from: { name: first.from, ...(first.fromStop ? { stop: first.fromStop } : {}) },
      to: { name: last.to, ...(last.toStop ? { stop: last.toStop } : {}) },
      departure: first.departure,
      arrival: last.arrival,
      rides,
    });
    train = [];
  };
  for (const [i, l] of p.legs.entries()) {
    if (l.mode !== 'ondemand') {
      train.push(l);
      continue;
    }
    flush();
    out.push({
      id: `S${out.length + 1}`,
      kind: 'ondemand',
      gateway: 'ondemand',
      from: { name: l.from, ...(l.fromStop ? { stop: l.fromStop } : {}), ...(l.fromCoord ? { coord: l.fromCoord } : {}) },
      to: { name: l.to, ...(l.toStop ? { stop: l.toStop } : {}), ...(l.toCoord ? { coord: l.toCoord } : {}) },
      departure: l.departure,
      arrival: l.arrival,
      // The planned pick-up: Paths' window is around it (before a train: up to it; after one: from it).
      requested: l.departure,
      rides: [{ line: l.line, ...(l.operator ? { operator: l.operator } : {}), from: l.from, to: l.to, departure: l.departure, arrival: l.arrival }],
      ...(l.window ? { window: l.window } : {}),
      ...(l.zone ? { zone: l.zone } : {}),
      ...(l.service ? { service: l.service } : {}),
      ...(p.legs.slice(i + 1).some((x) => x.mode !== 'ondemand')
        ? { toTransit: true, catchBy: p.legs.slice(i + 1).find((x) => x.mode !== 'ondemand')!.departure, latestDropoff: new Date(Date.parse(l.arrival) + DROPOFF_SLACK_MIN * 60_000).toISOString() }
        : {}),
      ...(l.window ? { plannedWindowMin: Math.max(1, Math.round((Date.parse(l.window.end) - Date.parse(l.window.start)) / 60_000)) } : {}),
      seats: 1,
    });
  }
  flush();
  return out;
}
