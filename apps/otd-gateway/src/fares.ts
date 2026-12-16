import { Budget } from './budget.js';
import { Calls } from './calls.js';
import type { FareLog } from './fareLog.js';

/**
 * Prices of trips: opentransportdata.swiss "OJP Fare" (the NOVA prices of Alliance SwissPass).
 * It prices an OJP trip; the trip need not come from an OJP search: what NOVA is given is read
 * from each ride (openTdataCH/ojp-nova, map_ojp_to_nova.py): the stops by national number, the
 * stops in between (the route decides the price), the timetable times, the operator's number,
 * the category ("IC", "R", "B") and the train number. So the planner's own trips are sent.
 *
 * 50 requests a minute and 20 000 a day per key: prices are kept
 * (a trip's price does not change within hours) and a busy moment answers "not now".
 */

export type FareLeg = {
  /** National stop numbers (UIC). */
  from: string;
  to: string;
  /** The stops in between where the vehicle stops. */
  via?: string[];
  /** Timetable times, ISO 8601 instants. */
  departure: string;
  arrival: string;
  /** Operating day YYYY-MM-DD. */
  date: string;
  /** Operator number (GTFS agency_id: 11 SBB, 33 BLS, 151 tl). */
  operator: string;
  /** NOVA's category: "IC", "IR", "RE", "R", "S", "B", "T", "M". */
  category: string;
  /** Train or run number (GTFS trip_short_name); "0" when the timetable has none. */
  number: string;
  /** OJP mode: rail, bus, tram, metro, water, telecabin, funicular. */
  mode: string;
  line?: string;
};
export type FareTrip = { id: string; legs: FareLeg[] };

/**
 * A class's price for the whole trip. NOVA answers with the best ticket of each class: a saver
 * ticket ("Sparbillett", bound to its trains, as long as some are left) when there is one, the
 * ordinary ticket otherwise. `saver`: the price holds only for these trains and while it lasts.
 */
export type ClassFare = { chf: number; saver?: true };
export type TripFare = {
  first?: ClassFare;
  second?: ClassFare;
  /** Some rides are not priced (abroad, on demand): the price is that of the others. */
  partial?: true;
};

const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const z = (iso: string) => new Date(iso).toISOString().replace(/\.\d{3}Z$/, 'Z');
const minutes = (t: FareTrip) => Math.max(1, Math.round((Date.parse(t.legs.at(-1)!.arrival) - Date.parse(t.legs[0]!.departure)) / 60000));

/**
 * The request for one trip. Only the first trip of a request is priced (also when several
 * OJPFareRequest are sent): one trip, one request.
 *
 * Full fare is asked in OJP 1.0, half fare in OJP 2.0: the service reads the half-fare card
 * (EntitlementProduct HTA) only in 2.0 (in 1.0 the element is a string, which its mapper fails
 * on: HTTP 500), and fails in 2.0 when the traveller has none (HTTP 500).
 */
export function fareRequest(t: FareTrip, halfFare: boolean, now: Date): string {
  return halfFare ? ojp2(t, now) : ojp1(t, now);
}

function ojp1(t: FareTrip, now: Date): string {
  const ts = z(now.toISOString());
  const stop = (ref: string, order: number, tag: string, inner: string) =>
    `<ojp:${tag}><StopPointRef>${esc(ref)}</StopPointRef><ojp:StopPointName><ojp:Text>${esc(ref)}</ojp:Text></ojp:StopPointName>${inner}<ojp:Order>${order}</ojp:Order></ojp:${tag}>`;
  const leg = (l: FareLeg, i: number) => {
    const via = l.via ?? [];
    return (
      `<ojp:TripLeg><ojp:LegId>${i + 1}</ojp:LegId><ojp:TimedLeg>` +
      stop(l.from, 1, 'LegBoard', `<ojp:ServiceDeparture><ojp:TimetabledTime>${z(l.departure)}</ojp:TimetabledTime></ojp:ServiceDeparture>`) +
      via.map((v, k) => stop(v, k + 2, 'LegIntermediates', '')).join('') +
      stop(l.to, via.length + 2, 'LegAlight', `<ojp:ServiceArrival><ojp:TimetabledTime>${z(l.arrival)}</ojp:TimetabledTime></ojp:ServiceArrival>`) +
      `<ojp:Service><ojp:OperatingDayRef>${esc(l.date)}</ojp:OperatingDayRef><ojp:JourneyRef>pareto:${esc(l.operator)}:${esc(l.number)}</ojp:JourneyRef>` +
      `<LineRef>ojp:${esc(l.number)}:</LineRef><DirectionRef>H</DirectionRef>` +
      `<ojp:Mode><ojp:PtMode>${esc(l.mode)}</ojp:PtMode><ojp:ShortName><ojp:Text>${esc(l.category)}</ojp:Text></ojp:ShortName></ojp:Mode>` +
      `<ojp:PublishedLineName><ojp:Text>${esc(l.line ?? l.category)}</ojp:Text></ojp:PublishedLineName><ojp:OperatorRef>ojp:${esc(l.operator)}</ojp:OperatorRef></ojp:Service>` +
      `<ojp:Extension><ojp:PublishedJourneyNumber><ojp:Text>${esc(l.number)}</ojp:Text></ojp:PublishedJourneyNumber></ojp:Extension>` +
      `</ojp:TimedLeg></ojp:TripLeg>`
    );
  };
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<OJP xmlns="http://www.siri.org.uk/siri" xmlns:ojp="http://www.vdv.de/ojp" version="1.0"><OJPRequest><ServiceRequest>` +
    `<RequestTimestamp>${ts}</RequestTimestamp><RequestorRef>pareto_prod</RequestorRef><ojp:OJPFareRequest><RequestTimestamp>${ts}</RequestTimestamp>` +
    `<ojp:TripFareRequest><ojp:Trip><ojp:TripId>${esc(t.id)}</ojp:TripId><ojp:Duration>PT${minutes(t)}M</ojp:Duration>` +
    `<ojp:StartTime>${z(t.legs[0]!.departure)}</ojp:StartTime><ojp:EndTime>${z(t.legs.at(-1)!.arrival)}</ojp:EndTime><ojp:Transfers>${t.legs.length - 1}</ojp:Transfers>` +
    t.legs.map(leg).join('') +
    `</ojp:Trip></ojp:TripFareRequest>` +
    `<ojp:Params><ojp:FareAuthorityFilter>ch:1:NOVA</ojp:FareAuthorityFilter><ojp:PassengerCategory>Adult</ojp:PassengerCategory><ojp:TravelClass>second</ojp:TravelClass>` +
    `<ojp:Traveller><ojp:Age>30</ojp:Age><ojp:PassengerCategory>Adult</ojp:PassengerCategory></ojp:Traveller></ojp:Params>` +
    `</ojp:OJPFareRequest></ServiceRequest></OJPRequest></OJP>`
  );
}

function ojp2(t: FareTrip, now: Date): string {
  const ts = z(now.toISOString());
  const stop = (ref: string, order: number, tag: string, inner: string) =>
    `<${tag}><siri:StopPointRef>${esc(ref)}</siri:StopPointRef><StopPointName><Text>${esc(ref)}</Text></StopPointName>${inner}<Order>${order}</Order></${tag}>`;
  const leg = (l: FareLeg, i: number) => {
    const via = l.via ?? [];
    return (
      `<Leg><Id>${i + 1}</Id><TimedLeg>` +
      stop(l.from, 1, 'LegBoard', `<ServiceDeparture><TimetabledTime>${z(l.departure)}</TimetabledTime></ServiceDeparture>`) +
      via.map((v, k) => stop(v, k + 2, 'LegIntermediate', '')).join('') +
      stop(l.to, via.length + 2, 'LegAlight', `<ServiceArrival><TimetabledTime>${z(l.arrival)}</TimetabledTime></ServiceArrival>`) +
      `<Service><OperatingDayRef>${esc(l.date)}</OperatingDayRef><JourneyRef>pareto:${esc(l.operator)}:${esc(l.number)}</JourneyRef>` +
      `<siri:LineRef>ojp:${esc(l.number)}:</siri:LineRef><siri:DirectionRef>H</siri:DirectionRef>` +
      `<Mode><PtMode>${esc(l.mode)}</PtMode><ShortName><Text>${esc(l.category)}</Text></ShortName></Mode>` +
      `<PublishedServiceName><Text>${esc(l.line ?? l.category)}</Text></PublishedServiceName><TrainNumber>${esc(l.number)}</TrainNumber>` +
      `<siri:OperatorRef>ojp:${esc(l.operator)}</siri:OperatorRef></Service>` +
      `</TimedLeg></Leg>`
    );
  };
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n<OJP xmlns="http://www.vdv.de/ojp" xmlns:siri="http://www.siri.org.uk/siri" version="2.0"><OJPRequest><siri:ServiceRequest>` +
    `<siri:RequestTimestamp>${ts}</siri:RequestTimestamp><siri:RequestorRef>pareto_prod</siri:RequestorRef><OJPFareRequest><siri:RequestTimestamp>${ts}</siri:RequestTimestamp>` +
    `<TripFareRequest><Trip><Id>${esc(t.id)}</Id><Duration>PT${minutes(t)}M</Duration>` +
    `<StartTime>${z(t.legs[0]!.departure)}</StartTime><EndTime>${z(t.legs.at(-1)!.arrival)}</EndTime><Transfers>${t.legs.length - 1}</Transfers>` +
    t.legs.map(leg).join('') +
    `</Trip></TripFareRequest>` +
    `<Params><FareAuthorityFilter>ch:1:NOVA</FareAuthorityFilter><PassengerCategory>Adult</PassengerCategory><TravelClass>second</TravelClass>` +
    `<Traveller><Age>30</Age><PassengerCategory>Adult</PassengerCategory><EntitlementProducts><EntitlementProduct><FareAuthorityRef>ch:1:NOVA</FareAuthorityRef>` +
    `<EntitlementProductRef>HTA</EntitlementProductRef><EntitlementProductName>Halbtax</EntitlementProductName></EntitlementProduct></EntitlementProducts></Traveller></Params>` +
    `</OJPFareRequest></siri:ServiceRequest></OJPRequest></OJP>`
  );
}

/** 2361 is a day pass, which the service may add: not the price of a trip. */
const LEFT_OUT = new Set(['2361']);

type Product = { from: number; to: number; name: string; chf: number; cls: 'first' | 'second' };

const tag = (xml: string, ...names: string[]) => {
  for (const name of names) {
    const v = new RegExp(`<(?:\\w+:)?${name}>([^<]*)</(?:\\w+:)?${name}>`).exec(xml)?.[1];
    if (v !== undefined) return v.trim();
  }
  return undefined;
};
const all = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${name}>([\\s\\S]*?)</(?:\\w+:)?${name}>`, 'g'))].map((m) => m[1]!);
const CLASS: Record<string, 'first' | 'second'> = { first: 'first', second: 'second', firstClass: 'first', secondClass: 'second' };

/** The prices of an answer (OJP 1.0 or 2.0), by trip id. */
export function parseFares(xml: string, legsOf: (id: string) => number): Map<string, TripFare> {
  const out = new Map<string, TripFare>();
  for (const r of all(xml, 'FareResult')) {
    const id = tag(r, 'ResultId', 'Id');
    if (!id) continue;
    const products: Product[] = all(r, 'TripFareResult').flatMap((t) => {
      const p = all(t, 'FareProduct')[0];
      const chf = Number(p && tag(p, 'Price'));
      const cls = CLASS[(p && tag(p, 'TravelClass', 'FareClass')) ?? ''];
      if (!p || !Number.isFinite(chf) || !cls || LEFT_OUT.has(tag(p, 'FareProductId') ?? '')) return [];
      return [{ from: Number(tag(t, 'FromTripLegIdRef', 'FromLegIdRef')), to: Number(tag(t, 'ToTripLegIdRef', 'ToLegIdRef')), name: tag(p, 'FareProductName') ?? '', chf, cls }];
    });
    const fare: TripFare = {};
    const n = legsOf(id);
    for (const cls of ['first', 'second'] as const) {
      // The cheapest ticket of each stretch of rides priced, the stretches added up.
      const best = new Map<string, Product>();
      for (const p of products.filter((x) => x.cls === cls)) {
        const k = `${p.from}-${p.to}`;
        const had = best.get(k);
        if (!had || p.chf < had.chf) best.set(k, p);
      }
      if (!best.size) continue;
      const covered = new Set<number>();
      for (const p of best.values()) for (let k = p.from; k <= p.to; k++) covered.add(k);
      if (covered.size < n) fare.partial = true;
      const chf = Math.round([...best.values()].reduce((a, p) => a + p.chf, 0) * 100) / 100;
      fare[cls] = { chf, ...([...best.values()].some((p) => /spar|saver|dégriff|risparmio/i.test(p.name)) ? { saver: true as const } : {}) };
    }
    if (fare.first || fare.second) out.set(id, fare);
  }
  return out;
}

/** What the service says went wrong (OJP ErrorCondition), if it says. */
export function ojpError(xml: string): string | undefined {
  const cond = all(xml, 'ErrorCondition')[0];
  if (cond === undefined) return undefined;
  const text = tag(cond, 'ErrorText', 'Description') ?? cond.replace(/<[^>]*>/g, ' ');
  return text.replace(/\s+/g, ' ').trim() || 'ErrorCondition';
}

/** The trips of one request, so that a price is asked once and kept. */
const keyOf = (t: FareTrip, half: boolean) =>
  (half ? 'H|' : 'F|') + t.legs.map((l) => [l.from, l.to, l.departure, l.operator, l.number, l.category, (l.via ?? []).length].join(',')).join(';');

type Entry = { at: number; fare: TripFare | null };

export class Fares {
  private cache = new Map<string, Entry>();
  private readonly budget: Budget;
  /** How the calls to the service went (calls.ts): what /status says of it. */
  private readonly calls: Calls;
  readonly state: { hasToken: boolean; requests: number; errors: number; overBudget: number; lastError?: string };

  constructor(
    private readonly opts: {
      token?: string;
      url: string;
      /** How long a price is kept. */
      keepS: number;
      /** Requests at the same time. */
      parallel: number;
      perMinute: number;
      perDay: number;
      fetch?: typeof fetch;
      now?: () => number;
      log?: (line: string) => void;
      /** Where the requests that gave no price (or only part of one) are kept (fareLog.ts). */
      failures?: FareLog;
    },
  ) {
    this.budget = new Budget(opts.perMinute, opts.perDay, opts.now);
    this.state = { hasToken: !!opts.token, requests: 0, errors: 0, overBudget: 0 };
    this.calls = new Calls(opts.now);
  }

  status() {
    return { ...this.state, cached: this.cache.size, budget: this.budget.state, calls: this.calls.state, ...(this.opts.failures ? { failures: this.opts.failures.status() } : {}) };
  }

  private now() {
    return (this.opts.now ?? Date.now)();
  }

  /** The price of each trip; undefined where it could not be asked now (no key, over budget, failure). */
  async price(trips: readonly FareTrip[], halfFare: boolean): Promise<Map<string, TripFare | null>> {
    const out = new Map<string, TripFare | null>();
    if (!this.opts.token) return out;
    const t = this.now();
    for (const [k, e] of this.cache) if (t - e.at > this.opts.keepS * 1000) this.cache.delete(k);
    const ask: FareTrip[] = [];
    for (const trip of trips) {
      if (!trip.legs.length) continue;
      const e = this.cache.get(keyOf(trip, halfFare));
      if (e) out.set(trip.id, e.fare);
      else ask.push(trip);
    }
    // One trip per request (the service prices only the first), a few at a time.
    let next = 0;
    const worker = async () => {
      while (next < ask.length) {
        const trip = ask[next++]!;
        if (!this.budget.take()) {
          this.state.overBudget++;
          return;
        }
        const got = await this.request(trip, halfFare);
        if (got === undefined) continue;
        this.cache.set(keyOf(trip, halfFare), { at: this.now(), fare: got });
        out.set(trip.id, got);
      }
    };
    await Promise.all(Array.from({ length: Math.min(this.opts.parallel, ask.length) }, worker));
    return out;
  }

  /** undefined: failed; null: not priced (abroad, nothing NOVA knows). */
  private async request(trip: FareTrip, halfFare: boolean): Promise<TripFare | null | undefined> {
    this.state.requests++;
    const t0 = Date.now();
    const body = fareRequest(trip, halfFare, new Date(this.now()));
    let status: number | undefined;
    let xml: string | undefined;
    const failed = (kind: 'error' | 'unpriced' | 'partial', reason: string) =>
      this.opts.failures?.note({ kind, tripId: trip.id, halfFare, ms: Date.now() - t0, ...(status !== undefined ? { status } : {}), reason, trip, request: body, ...(xml !== undefined ? { response: xml } : {}) });
    try {
      const res = await (this.opts.fetch ?? fetch)(this.opts.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.opts.token}`, 'content-type': 'application/xml' },
        body,
        signal: AbortSignal.timeout(20_000),
      });
      status = res.status;
      xml = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status} ${xml.slice(0, 160)}`);
      const fare = parseFares(xml, () => trip.legs.length).get(trip.id) ?? null;
      this.calls.answered(Date.now() - t0, !fare);
      if (!fare) failed('unpriced', ojpError(xml) ?? 'no price in the answer');
      else if (fare.partial) failed('partial', ojpError(xml) ?? 'some rides not priced');
      if (process.env.FARES_LOG === '1') (this.opts.log ?? console.log)(`fares: ${trip.id} ${fare ? JSON.stringify(fare) : 'not priced'}, ${Date.now() - t0} ms`);
      return fare;
    } catch (e) {
      this.state.errors++;
      this.state.lastError = (e as Error).message;
      this.calls.failed(this.state.lastError, Date.now() - t0);
      (this.opts.log ?? console.log)(`fares: ${this.state.lastError}`);
      const said = xml !== undefined ? ojpError(xml) : undefined;
      failed('error', said ? `HTTP ${status}: ${said}` : this.state.lastError);
      return undefined;
    }
  }
}
