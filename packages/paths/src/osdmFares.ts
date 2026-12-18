import type { FareTrip } from './fares.js';
import type { ClassOccupancy, OccupancyAsk, PathsExtras } from './extras.js';
import type { Formation, Journey, TripFare } from './types.js';

interface OsdmOffer {
  products?: { travelClass?: string; isTrainBound?: boolean }[];
  offerSummary?: { minimalPrice?: { amount?: number; scale?: number } };
}

/**
 * Prices of trips from the shop's seller, by OSDM (`POST /offers` with tripSpecifications): the
 * price the shop will charge, not an estimate from another source. In the Plaza demo that is the
 * SBB SMAPI mock (FARES_OSDM), which sells the trains of a Paths connection at its own prices: the
 * national fares (NOVA) would show a saver ticket the shop does not sell.
 *
 * One adult, with the Half Fare travelcard when `halfFare` (Paths shows that price). One request per
 * trip, at once, with a short timeout; prices are kept ten minutes, no answer 15 s.
 */
export class OsdmFares {
  private token: { value: string; until: number } | null = null;
  /** A token being asked: the trips of one answer, priced at once, share it. */
  private pending: Promise<string | null> | null = null;
  private readonly cache = new Map<string, { at: number; ttl: number; value: Promise<TripFare | null> }>();

  constructor(
    private readonly o: {
      /** The seller's OSDM API ("http://plaza-partners:8803"). */
      base: string;
      clientId?: string;
      clientSecret?: string;
      /** Default `<base>/oauth2/v2.0/token` (SMAPI's Azure AD style token service). */
      tokenUrl?: string;
      scope?: string;
      timeoutMs?: number;
      fetch?: typeof fetch;
      now?: () => number;
    },
  ) {}

  private bearer(): Promise<string | null> {
    if (!this.o.clientId) return Promise.resolve(null);
    if (this.token && this.token.until > Date.now() + 30_000) return Promise.resolve(this.token.value);
    this.pending ??= this.newToken().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async newToken(): Promise<string> {
    const now = Date.now();
    const res = await (this.o.fetch ?? fetch)(this.o.tokenUrl ?? `${this.o.base}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: this.o.clientId ?? '', client_secret: this.o.clientSecret ?? '', ...(this.o.scope ? { scope: this.o.scope } : {}) }),
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 3000),
    });
    if (!res.ok) throw new Error(`token ${res.status}`);
    const j = (await res.json()) as { access_token: string; expires_in?: number };
    this.token = { value: j.access_token, until: now + (j.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }

  async fares(trips: readonly FareTrip[], halfFare: boolean): Promise<Record<string, TripFare | null>> {
    const out = await Promise.all(trips.map(async (t) => [t.id, await this.fare(t, halfFare)] as const));
    return Object.fromEntries(out);
  }

  fare(t: FareTrip, halfFare: boolean): Promise<TripFare | null> {
    const now = (this.o.now ?? Date.now)();
    const key = (halfFare ? 'H|' : 'F|') + t.legs.map((l) => [l.from, l.to, l.departure, l.arrival].join(',')).join(';');
    const hit = this.cache.get(key);
    if (hit && now - hit.at < hit.ttl) return hit.value;
    if (this.cache.size > 2000) for (const [k, v] of this.cache) if (now - v.at >= v.ttl) this.cache.delete(k);
    const value = this.ask(t, halfFare).catch(() => null);
    const entry = { at: now, ttl: 10 * 60_000, value };
    this.cache.set(key, entry);
    void value.then((v) => {
      if (v === null) entry.ttl = 15_000;
    });
    return value;
  }

  private async ask(t: FareTrip, halfFare: boolean): Promise<TripFare | null> {
    if (!t.legs.length) return null;
    const token = await this.bearer();
    const born = `${new Date((this.o.now ?? Date.now)()).getUTCFullYear() - 35}-01-01`;
    const body = {
      tripSpecifications: [
        {
          externalRef: t.id,
          isPartOfInternationalTrip: false,
          legs: t.legs.map((l, i) => ({ externalRef: `${t.id}-${i}`, timedLeg: legSpec(l) })),
        },
      ],
      anonymousPassengerSpecifications: [{ externalRef: 'P1', type: 'PERSON', dateOfBirth: born, cards: halfFare ? [{ type: 'REDUCTION_CARD', code: 'HALBTAX', issuer: '1185' }] : [] }],
    };
    const res = await (this.o.fetch ?? fetch)(`${this.o.base}/offers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', Requestor: 'paths', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.o.timeoutMs ?? 4000),
    });
    if (res.status === 401) this.token = null;
    if (!res.ok) return null;
    const offers = ((await res.json()) as { offers?: OsdmOffer[] }).offers ?? [];
    const fare: TripFare = { shop: true };
    for (const o of offers) {
      const cls = o.products?.[0]?.travelClass === 'FIRST' ? 'first' : o.products?.[0]?.travelClass === 'SECOND' ? 'second' : null;
      const p = o.offerSummary?.minimalPrice;
      if (!cls || typeof p?.amount !== 'number') continue;
      const chf = Math.round(p.amount / 10 ** ((p.scale ?? 2) - 2)) / 100;
      // A train-bound ticket is a saver (the seller prices from NOVA, which gives one when there is one).
      if (!fare[cls] || chf < fare[cls].chf) fare[cls] = { chf, ...(o.products?.[0]?.isTrainBound ? { saver: true as const } : {}) };
    }
    return fare.first || fare.second ? fare : null;
  }
}

const stop = (n: string) => ({ objectType: 'StopPlaceRef', stopPlaceRef: `urn:uic:stn:${n}` });

/**
 * A ride as an OSDM timed leg specification, with all the seller needs to price it from the national fares
 * (NOVA): the stops in between, the operator (`carriers`, SBB's `urn:x_swiss:carrier:<number>`), the category,
 * the train number and the mode. The same encoding as `rideSpec` in packages/osdm (SMAPI mock reads it back).
 */
export function legSpec(l: FareTrip['legs'][number]) {
  const dep = Date.parse(l.departure);
  const arr = Date.parse(l.arrival);
  const via = l.via ?? [];
  const at = (k: number) => new Date(dep + ((arr - dep) * (k + 1)) / (via.length + 1)).toISOString();
  return {
    start: { stopPlaceRef: stop(l.from), serviceDeparture: { timetabledTime: l.departure } },
    ...(via.length ? { intermediates: via.map((n, k) => ({ stopPlaceRef: stop(n), serviceArrival: { timetabledTime: at(k) }, serviceDeparture: { timetabledTime: at(k) } })) } : {}),
    end: { stopPlaceRef: stop(l.to), serviceArrival: { timetabledTime: l.arrival } },
    service: {
      operatingDayRef: l.date,
      publishedServiceName: l.line ?? l.category,
      productCategory: { name: l.category, shortName: l.category, productCategoryRef: null },
      mode: { ptMode: l.mode.toUpperCase() },
      vehicleNumbers: l.number && l.number !== '0' ? [l.number] : [],
      carriers: [{ ref: `urn:x_swiss:carrier:${l.operator}` }],
    },
  };
}

/** Occupancy and formation from one source (the otd gateway, or none), prices from the shop's seller. */
export class ShopFareExtras implements PathsExtras {
  constructor(
    private readonly base: PathsExtras | undefined,
    private readonly seller: Pick<OsdmFares, 'fares'>,
  ) {}
  occupancy(asks: readonly OccupancyAsk[]): Promise<(ClassOccupancy | null)[]> {
    return this.base ? this.base.occupancy(asks) : Promise.resolve(asks.map(() => null));
  }
  formation(q: { journey: Journey; from: string; to?: string }): Promise<Formation | null> {
    return this.base ? this.base.formation(q) : Promise.resolve(null);
  }
  fares(trips: readonly FareTrip[], halfFare: boolean): Promise<Record<string, TripFare | null>> {
    return this.seller.fares(trips, halfFare);
  }
}
