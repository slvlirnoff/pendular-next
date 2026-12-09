import { Budget } from './budget.js';
import { Calls } from './calls.js';

/**
 * Train formation (opentransportdata.swiss "Train Formation Service", formations_stop_based): at
 * each stop of a train today, its vehicles in order along the platform, their class, number,
 * sector and what they offer. Asked train by train (no bulk download), today only (the source is
 * the operators' live system), 50 requests a minute and 20 000 a day per key: so each train is
 * asked once and kept for the day, asked again only when its copy is older than `freshS` (late
 * changes: a coach missing, a train shortened), and served stale when the budget is spent.
 */

/** What a vehicle offers, from the codes after "#". */
const OFFERS: Record<string, Feature> = { BHP: 'wheelchair', BZ: 'business', FZ: 'family', KW: 'pram', NF: 'lowFloor', VH: 'bike', VR: 'bikeReservation' };
export type Feature = 'wheelchair' | 'business' | 'family' | 'pram' | 'lowFloor' | 'bike' | 'bikeReservation';

/**
 * Vehicle kinds, from the type code: 1, 2, 12 coaches by class; W1, W2 restaurant with seats of
 * that class; WR restaurant; FA family coach; CC couchette; WL sleeper; D luggage; LK engine;
 * K classless; X parked (not of the train); F a gap on the platform (no vehicle).
 */
export type Kind = 'coach' | 'restaurant' | 'family' | 'couchette' | 'sleeper' | 'luggage' | 'engine' | 'other';
const KIND: Record<string, { kind: Kind; class?: '1' | '2' | '12' }> = {
  '1': { kind: 'coach', class: '1' },
  '2': { kind: 'coach', class: '2' },
  '12': { kind: 'coach', class: '12' },
  W1: { kind: 'restaurant', class: '1' },
  W2: { kind: 'restaurant', class: '2' },
  WR: { kind: 'restaurant' },
  FA: { kind: 'family', class: '2' },
  CC: { kind: 'couchette' },
  WL: { kind: 'sleeper' },
  D: { kind: 'luggage' },
  LK: { kind: 'engine' },
  K: { kind: 'other' },
};

export type Vehicle = {
  /** Position in the train, from 1, counting the engine: what `vehicleGoals` count. */
  position: number;
  kind: Kind;
  class?: '1' | '2' | '12';
  /** The number shown on the coach, for seat reservations. */
  number?: string;
  /** The sector of the platform it stands in (the last "@X" before it). */
  sectors: string[];
  features: Feature[];
  /** "-": closed to travellers. */
  closed?: true;
  /** "%": a restaurant that is open but not served. */
  notServed?: true;
  /** ">": a group boards here; "=": partly reserved for a group. */
  groups?: true;
  /** No passage to the next vehicle of the train ("(" or ")" between them). */
  gapAfter?: true;
};

export type FormationStop = {
  uic: string;
  name: string;
  track?: string;
  arrival?: string;
  departure?: string;
  vehicles: Vehicle[];
  /** Which vehicles go where, when the train splits: positions from–to, and their last stop. */
  goals: { from: number; to: number; uic: string; name: string }[];
};

export type TrainFormation = { evu: string; train: string; date: string; updated?: string; stops: FormationStop[] };

/**
 * The vehicles of one stop, from its formationShortString. Grammar (cookbook "Formationsdaten",
 * diagram "Aufbau Formationskurzstring"): "@" sector, then vehicles separated by ","; each one
 * [ status… ( type ) :number #offer;offer ]; "[" and "]" enclose the train. A sector letter
 * applies to the vehicles after it ("1:2#NF@B,1:3": coach 3 starts sector B). "(" before the
 * type: no passage on that side; ")" after it: none on the other.
 */
export function parseFormation(s: string): Vehicle[] {
  const out: Vehicle[] = [];
  let sector: string | undefined;
  let inTrain = false;
  let position = 0;
  let gapNext = false;
  const vehicle = (text: string) => {
    if (text.includes('[')) inTrain = true;
    const closes = text.includes(']');
    const status = /^[[\-=>%]*/.exec(text)![0];
    const clean = text.replace(/[[\]()\-=>%]/g, '');
    if (clean && inTrain) {
      const [head = '', offers = ''] = clean.split('#');
      const [type = '', number = ''] = head.split(':');
      // F: a stretch of platform without a vehicle; X: parked, not of the train.
      if (type !== 'F' && type !== 'X') {
        position++;
        const prev = out[out.length - 1];
        if (prev && (gapNext || text.includes('('))) prev.gapAfter = true;
        const k = KIND[type] ?? { kind: 'other' as const };
        out.push({
          position,
          kind: k.kind,
          ...(k.class ? { class: k.class } : {}),
          ...(number && number !== '0' ? { number } : {}),
          sectors: sector ? [sector] : [],
          features: offers
            .split(';')
            .map((o) => OFFERS[o])
            .filter((f): f is Feature => !!f),
          ...(status.includes('-') ? { closed: true } : {}),
          ...(status.includes('%') ? { notServed: true } : {}),
          ...(status.includes('>') || status.includes('=') ? { groups: true } : {}),
        });
        gapNext = text.includes(')');
      }
    }
    if (closes) inTrain = false;
  };
  for (const token of s.split(',')) {
    const [body = '', ...marks] = token.split('@');
    vehicle(body);
    for (const m of marks) sector = m.slice(0, 1) || sector;
  }
  return out;
}

type Raw = {
  formationsAtScheduledStops?: {
    formationShort?: { formationShortString?: string; vehicleGoals?: { destinationStopPoint?: { name?: string; uic?: number }; fromVehicleAtPosition?: number; toVehicleAtPosition?: number }[] };
    scheduledStop?: { stopPoint?: { name?: string; uic?: number }; stopTime?: { arrivalTime?: string | null; departureTime?: string | null }; track?: string; stopType?: string };
  }[];
  lastUpdate?: string;
};

export function trainFormation(raw: Raw, evu: string, train: string, date: string): TrainFormation {
  const stops: FormationStop[] = (raw.formationsAtScheduledStops ?? []).flatMap((f) => {
    const st = f.scheduledStop;
    // Stops the train passes without stopping ("D") have no platform for the traveller.
    if (!st?.stopPoint?.uic || st.stopType === 'D') return [];
    return [
      {
        uic: String(st.stopPoint.uic),
        name: st.stopPoint.name ?? '',
        ...(st.track ? { track: st.track } : {}),
        ...(st.stopTime?.arrivalTime ? { arrival: st.stopTime.arrivalTime } : {}),
        ...(st.stopTime?.departureTime ? { departure: st.stopTime.departureTime } : {}),
        vehicles: parseFormation(f.formationShort?.formationShortString ?? ''),
        goals: (f.formationShort?.vehicleGoals ?? []).flatMap((g) =>
          g.destinationStopPoint?.uic && g.fromVehicleAtPosition && g.toVehicleAtPosition
            ? [{ from: g.fromVehicleAtPosition, to: g.toVehicleAtPosition, uic: String(g.destinationStopPoint.uic), name: g.destinationStopPoint.name ?? '' }]
            : [],
        ),
      },
    ];
  });
  return { evu, train, date, ...(raw.lastUpdate ? { updated: raw.lastUpdate } : {}), stops };
}

/** A ride's view of the formation: the train where the traveller boards it, and where they get off. */
export type LegVehicle = Omit<Vehicle, 'position'> & {
  /** The vehicle leaves the train before the traveller's stop: its last stop. */
  endsAt?: string;
};
export type StopView = { name: string; track?: string; vehicles: LegVehicle[] };
export type LegFormation = { stops: StopView[]; updated?: string };

export function legFormation(f: TrainFormation, from: string, to?: string): LegFormation | null {
  const i = f.stops.findIndex((s) => s.uic === from);
  if (i < 0) return null;
  const order = new Map(f.stops.map((s, k) => [s.uic, k]));
  const end = to ? order.get(to) : undefined;
  const view = (at: FormationStop, boarding: boolean): StopView => ({
    name: at.name,
    ...(at.track ? { track: at.track } : {}),
    vehicles: at.vehicles.map(({ position, ...v }): LegVehicle => {
      if (!boarding) return v;
      const goal = at.goals.find((g) => position >= g.from && position <= g.to);
      const last = goal ? order.get(goal.uic) : undefined;
      return end !== undefined && last !== undefined && last < end ? { ...v, endsAt: goal!.name } : v;
    }),
  });
  const alight = end !== undefined && end > i ? f.stops[end] : undefined;
  return { stops: [view(f.stops[i]!, true), ...(alight && alight.vehicles.length ? [view(alight, false)] : [])], ...(f.updated ? { updated: f.updated } : {}) };
}

/** Operators the service knows (its `evu`), by their number (GTFS agency_id). */
export const EVU: Record<string, string> = {
  '11': 'SBBP',
  '33': 'BLSP',
  '82': 'SOB',
  '65': 'THURBO',
  '72': 'RhB',
  '86': 'ZB',
  '78': 'SZU',
  '29': 'MBC',
  '53': 'TPF',
  '44': 'TRN',
  '73': 'TRN',
  '81____': 'OeBB',
};

type Entry = { at: number; value: TrainFormation | null; pending?: Promise<void> };

export class Formations {
  private cache = new Map<string, Entry>();
  private readonly budget: Budget;
  /** How the calls to the service went (calls.ts): what /status says of it. */
  private readonly calls: Calls;
  readonly state: { hasToken: boolean; fetches: number; errors: number; overBudget: number; lastError?: string };

  constructor(
    private readonly opts: {
      token?: string;
      url: string;
      /** A copy younger than this is served without asking again. */
      freshS: number;
      /** "Not known" is believed for this long. */
      missingS: number;
      perMinute: number;
      perDay: number;
      timezone: string;
      fetch?: typeof fetch;
      now?: () => number;
      log?: (line: string) => void;
    },
  ) {
    this.budget = new Budget(opts.perMinute, opts.perDay, opts.now);
    this.state = { hasToken: !!opts.token, fetches: 0, errors: 0, overBudget: 0 };
    this.calls = new Calls(opts.now);
  }

  status() {
    return { ...this.state, cached: this.cache.size, budget: this.budget.state, calls: this.calls.state };
  }

  private today(): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: this.opts.timezone }).format(new Date(this.now()));
  }

  private now() {
    return (this.opts.now ?? Date.now)();
  }

  /** The formation of a train on a day; null when unknown (not today, not covered, not published). */
  async get(operator: string, train: string, date: string): Promise<TrainFormation | null> {
    const evu = EVU[operator];
    if (!this.opts.token || !evu || !/^\d{1,6}$/.test(train) || date !== this.today()) return null;
    // One day's trains at a time: yesterday's copies go when today's first is asked.
    for (const [k] of this.cache) if (!k.endsWith(date)) this.cache.delete(k);
    const key = `${evu}:${train}:${date}`;
    let e = this.cache.get(key);
    const age = e ? (this.now() - e.at) / 1000 : Infinity;
    const stale = e ? age > (e.value ? this.opts.freshS : this.opts.missingS) : true;
    if (stale && !e?.pending) {
      if (this.budget.take()) {
        const entry: Entry = e ?? { at: 0, value: null };
        entry.pending = this.fetch(evu, train, date)
          .then((v) => {
            if (v !== undefined) {
              entry.value = v;
              entry.at = this.now();
            }
          })
          .finally(() => delete entry.pending);
        this.cache.set(key, (e = entry));
      } else {
        this.state.overBudget++;
      }
    }
    if (e?.pending) await e.pending;
    return e?.value ?? null;
  }

  /** undefined: failed (the copy in hand stays); null: the service has none for this train. */
  private async fetch(evu: string, train: string, date: string): Promise<TrainFormation | null | undefined> {
    this.state.fetches++;
    const url = `${this.opts.url}?evu=${evu}&operationDate=${date}&trainNumber=${train}`;
    const t0 = Date.now();
    try {
      const res = await (this.opts.fetch ?? fetch)(url, { headers: { Authorization: `Bearer ${this.opts.token}`, accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
      // 400/404 "No realtime formation data found": not an error, nothing published for it.
      if (res.status === 400 || res.status === 404) {
        this.calls.answered(Date.now() - t0, true);
        return null;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 120)}`);
      const formation = trainFormation((await res.json()) as Raw, evu, train, date);
      this.calls.answered(Date.now() - t0, !formation);
      return formation;
    } catch (e) {
      this.state.errors++;
      this.state.lastError = (e as Error).message;
      this.calls.failed(this.state.lastError, Date.now() - t0);
      (this.opts.log ?? console.log)(`formation ${evu} ${train} ${date}: ${this.state.lastError}`);
      return undefined;
    }
  }
}
