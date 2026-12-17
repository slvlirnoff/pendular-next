import type { OnDemandRide, Trip, TripLeg } from './types.js';

/** One shuttle of a trip, as the operator is asked about it. */
export interface SeatAsk {
  zone: string;
  from: { lat: number; lon: number; name?: string };
  to: { lat: number; lon: number; name?: string };
  /** The planned pick-up (ISO). */
  departure: string;
  /** The group: one seat each, small children included. */
  people: number;
}

/**
 * Seats in the vans of an on-demand operator. GTFS-Flex says where and when a shuttle runs, not
 * whether it has room: only the operator knows, at the time it is asked. Null: no answer (zone
 * not served by this source, operator unreachable, or no pick-up to compare with).
 */
export interface FlexSeats {
  serves(zone: string): boolean;
  seats(q: SeatAsk): Promise<NonNullable<OnDemandRide['seats']> | null>;
}

interface OsdmTrip {
  startTime: string;
  'x-seatsAvailable'?: number;
}

/**
 * Seats from an operator's OSDM on-demand API (3.12, `POST /trips-collection`): its trips for the
 * group at the planned pick-up. A trip at that time means a van has room (`x-seatsAvailable`, the
 * extension of the demo's mybuxi mock, says how much is left); the first trip later than that means
 * the van is full then, and that is its next free pick-up. OSDM has no rider count in the trip
 * search: the group goes as `parameters.numberOfPassengers`, as Plaza sends it.
 *
 * Asked for each shuttle of an answer, at once, with a short timeout: a slow operator leaves the
 * answer as it was. Answers are kept a minute, no answer 15 s. One client (id, secret) for all the
 * operators listed; a token per operator.
 */
export class OsdmSeats implements FlexSeats {
  /** One token per operator (base): each has its own token service. */
  private readonly tokens = new Map<string, { value: string; until: number }>();
  private readonly cache = new Map<string, { at: number; ttl: number; value: Promise<NonNullable<OnDemandRide['seats']> | null> }>();

  constructor(
    private readonly o: {
      /** Zone id (GTFS-Flex) → the operator's API base ("http://plaza-partners:8804"). */
      zones: Record<string, string>;
      clientId?: string;
      clientSecret?: string;
      /** The token address, by base; default `<base>/oauth/token`. */
      tokenUrl?: (base: string) => string;
      timeoutMs?: number;
      fetch?: typeof fetch;
      now?: () => number;
    },
  ) {}

  serves(zone: string): boolean {
    return zone in this.o.zones;
  }

  private async bearer(base: string): Promise<string | null> {
    if (!this.o.clientId) return null;
    const now = Date.now();
    const kept = this.tokens.get(base);
    if (kept && kept.until > now + 30_000) return kept.value;
    const f = this.o.fetch ?? fetch;
    const res = await f(this.o.tokenUrl?.(base) ?? `${base}/oauth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: this.o.clientId, client_secret: this.o.clientSecret ?? '' }),
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 2500),
    });
    if (!res.ok) throw new Error(`token ${res.status}`);
    const j = (await res.json()) as { access_token: string; expires_in?: number };
    const token = { value: j.access_token, until: now + (j.expires_in ?? 3600) * 1000 };
    this.tokens.set(base, token);
    return token.value;
  }

  seats(q: SeatAsk): Promise<NonNullable<OnDemandRide['seats']> | null> {
    const base = this.o.zones[q.zone];
    if (!base) return Promise.resolve(null);
    const now = (this.o.now ?? Date.now)();
    const key = [q.zone, q.from.lat.toFixed(4), q.from.lon.toFixed(4), q.to.lat.toFixed(4), q.to.lon.toFixed(4), q.departure.slice(0, 16), q.people].join('|');
    const hit = this.cache.get(key);
    if (hit && now - hit.at < hit.ttl) return hit.value;
    if (this.cache.size > 500) for (const [k, v] of this.cache) if (now - v.at >= v.ttl) this.cache.delete(k);
    const value = this.ask(base, q).catch(() => null);
    const entry = { at: now, ttl: 60_000, value };
    this.cache.set(key, entry);
    // No answer is kept 15 s only: an operator that comes back is asked again soon.
    void value.then((v) => { if (v === null) entry.ttl = 15_000; });
    return value;
  }

  private async ask(base: string, q: SeatAsk): Promise<NonNullable<OnDemandRide['seats']> | null> {
    const f = this.o.fetch ?? fetch;
    const token = await this.bearer(base);
    const place = (p: SeatAsk['from']) => ({ objectType: 'GeoPositionRef', latitude: p.lat, longitude: p.lon });
    const res = await f(`${base}/trips-collection`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', Requestor: 'paths', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ origin: place(q.from), destination: place(q.to), departureTime: q.departure, parameters: { numberOfPassengers: q.people } }),
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 2500),
    });
    if (res.status === 401) this.tokens.delete(base);
    if (!res.ok) return null;
    const trips = ((await res.json()) as { trips?: OsdmTrip[] }).trips ?? [];
    const asked = Date.parse(q.departure);
    // The operator proposes runs at or after the time asked; one within a minute of it is that run.
    const at = trips.find((t) => Math.abs(Date.parse(t.startTime) - asked) < 60_000);
    if (at) return { status: 'free', left: typeof at['x-seatsAvailable'] === 'number' ? at['x-seatsAvailable'] : -1 };
    const later = trips.map((t) => t.startTime).filter((t) => Date.parse(t) > asked).sort()[0];
    // No run at all (outside hours, too late to book): not a question of seats.
    if (!later) return null;
    return { status: 'full', next: later };
  }
}

/** The shuttles of a trip, with what to ask about them. */
function asks(trip: Trip, people: number, seats: FlexSeats): { leg: TripLeg; ask: SeatAsk }[] {
  return trip.legs.flatMap((leg) => {
    const z = leg.onDemand;
    if (leg.mode !== 'onDemand' || !z || !seats.serves(z.zone)) return [];
    return [{ leg, ask: { zone: z.zone, from: leg.from, to: leg.to, departure: leg.departure, people } }];
  });
}

/**
 * The trips with what the operator says of the seats on each shuttle (`onDemand.seats`). At most
 * `max` shuttles are asked (the first trips of the answer); the others stay as they were.
 */
export async function withSeats(trips: Trip[], people: number, seats: FlexSeats, max = 10): Promise<Trip[]> {
  const todo = trips.flatMap((t) => asks(t, people, seats)).slice(0, max);
  if (!todo.length) return trips;
  const answers = new Map<TripLeg, NonNullable<OnDemandRide['seats']>>();
  await Promise.all(
    todo.map(async ({ leg, ask }) => {
      const a = await seats.seats(ask).catch(() => null);
      if (a) answers.set(leg, a);
    }),
  );
  if (!answers.size) return trips;
  return trips.map((t) => (t.legs.some((l) => answers.has(l)) ? { ...t, legs: t.legs.map((l) => (answers.has(l) ? { ...l, onDemand: { ...l.onDemand!, seats: answers.get(l)! } } : l)) } : t));
}
