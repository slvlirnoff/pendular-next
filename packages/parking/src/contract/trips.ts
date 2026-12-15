/**
 * F6 trips for work (E8) and my vehicle booking (E9), shared by the API (routes/trips.ts) and the
 * fixture API (mock mode): one set of rules over a small store, so both answer the same.
 *
 * A search makes a `draft` trip: the Paths answer (live, else the recording under
 * data/demo/business-trips/, else an estimate from distances) gives the PT connections out and
 * back, priced at the policy's class and basis after the person's pass; the facts it knew are kept
 * on the trip (`BusinessTrip.facts`, F9 previews them) and `policyOptions` gives each option its
 * verdict. Choosing an option plans the trip and, for a pool vehicle, books one (any free vehicle
 * of the category at the person's site, same car park first).
 */
import { fromMin, toMin } from '../engine/dates.js';
import type { TripsAnswer, Trip } from '@pareto/paths/types';
import type {
  BusinessTrip,
  CarReason,
  CompanyConfig,
  DamageReport,
  Employee,
  FareLegInput,
  FleetBooking,
  FleetCategory,
  FleetFact,
  FleetVehicle,
  FleetVehicleKind,
  IsoDate,
  IsoDateTime,
  LatLon,
  Place,
  PtPass,
  Site,
  TextRef,
  TravelPolicy,
  TripEnd,
  TripFacts,
  TripOption,
  VehicleBlock,
  WayInput,
} from '../types.js';
import type { BusinessTripFile } from '../fixtures.js';
import { modulesOf, travelPolicyOf } from '../config.js';
import { tzOffset } from '../calendar.js';
import { licenceCheckDue, licenceCheckPolicyOf, licenceCheckProblem, licenceDeadline } from '../fleet/licence.js';
import { aroundTrip, freeVehicles, isFree, MIN, ms, windowProblem, type FleetState, type Window } from '../fleet/availability.js';
import { co2PerKm, policyOptions } from '../fleet/policy.js';
import { refundReference } from '../fleet/refund.js';
import { internalCharge } from '../fleet/usage.js';
import type { CheckOutBody, ChooseTripBody, ChooseTripResult, DamageBody, FleetBookingChangeBody, FleetBookingView, FleetChoice, MyFleetBookings, MyTrips, PlaceBody, PlaceEditBody, DeskPlaceRow, PlaceHit, PlaceSuggestion, ReturnBody, TripConnection, TripRowMe, TripSearchBody, TripView } from './fleet.js';
import { fleetBookingView, whereTextOf } from './fleetView.js';
import { distanceFacts, estimateBusinessTrip, type EstimateInput } from './tripEstimate.js';

/** B8 (Y12): the purpose the tool writes when the person leaves it empty, in their language. */
const VISIT_WORD: Record<'customer' | 'visit', Record<string, string>> = {
  customer: { fr: 'Visite client', en: 'Customer visit', de: 'Kundenbesuch', it: 'Visita cliente' },
  visit: { fr: 'Visite', en: 'Visit', de: 'Besuch', it: 'Visita' },
};

export interface TripStore {
  now(): IsoDateTime;
  today(): IsoDate;
  config(): CompanyConfig;
  employee(id: string): Employee | undefined;
  site(id: string): Site | undefined;
  carParkName(id: string): string;
  places(): Place[];
  putPlace(p: Place): void;
  vehicles(): FleetVehicle[];
  putVehicle(v: FleetVehicle): void;
  bookings(): FleetBooking[];
  putBooking(b: FleetBooking): void;
  blocks(): VehicleBlock[];
  trips(): BusinessTrip[];
  putTrip(t: BusinessTrip): void;
  putDamage(d: DamageReport): void;
  /** Q9: damage reports, so a car with blocking damage takes no new booking. Absent: not checked. */
  damage?(): DamageReport[];
  /** F10: a claim of the trip (its kind and status), so a parking claim does not hide the ticket or km to claim. */
  claim?(id: string): { kind: string; status: string } | undefined;
  /** `BT-`, `FB-`, `DR-`, `PL-`: the store adds a unique suffix. */
  newId(prefix: 'BT-' | 'FB-' | 'DR-' | 'PL-'): string;
  /** F3's recording `business-trips/<fromId>--<placeId>.json`, when there is one. */
  recorded?(fromId: string, placeId: string): Promise<BusinessTripFile | null>;
  /** The live PathWorks API (Paths trips and fares), when configured; null when it gave nothing. */
  live?(q: EstimateInput): Promise<BusinessTripFile | null>;
  /** Addresses for the place search (the geocoder). */
  geocode?(q: string): Promise<{ label: string; town: string; location: LatLon }[]>;
  /** Stops, addresses and places as you type, from Paths (MOTIS): asked before the geocoder. */
  suggest?(q: string, near: LatLon | null, lang?: string): Promise<PlaceSuggestion[]>;
}

/** An answer the route turns into an HTTP error. */
export class TripError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const bad = (m: string): never => {
  throw new TripError(400, 'badRequest', m);
};
const conflict = (code: string, m: string): never => {
  throw new TripError(409, code, m);
};
const r1 = (x: number) => Math.round(x * 10) / 10;
const r2 = (x: number) => Math.round(x * 100) / 100;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const hm = fromMin;
/** Date and clock time of an instant in the company's time zone (a client may send UTC). */
const localParts = (iso: string, timeZone: string) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const f = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${f.year}-${f.month}-${f.day}`, clock: `${f.hour}:${f.minute}` };
};
const isLatLon = (p: unknown): p is LatLon => !!p && typeof (p as LatLon).lat === 'number' && typeof (p as LatLon).lon === 'number' && Number.isFinite((p as LatLon).lat) && Number.isFinite((p as LatLon).lon);
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const CAR_KINDS: FleetVehicleKind[] = ['ev', 'car', 'van'];
const BIKE_KINDS: FleetVehicleKind[] = ['ebike', 'cargoBike'];
export const CAR_REASONS: CarReason[] = ['equipment', 'severalStops', 'noPtBack', 'other'];

/** The Paths answer of a search, wherever it came from. */
interface Answer {
  file: BusinessTripFile;
  source: TripView['source'];
}

/** A Paths trip as the fare rules read it: its rides with the prices the fare service gave. */
function wayOf(trip: Trip, label: 'out' | 'back', fares: BusinessTripFile['fares']): WayInput | null {
  const f = fares[trip.id];
  let legs: FareLegInput[] | null = null;
  if (f?.legs?.length) legs = f.legs.map((l) => ({ from: l.from, to: l.to, ...(l.line ? { line: l.line } : {}), ...(l.zones ? { zones: l.zones } : {}), second: l.second, ...(l.first !== undefined ? { first: l.first } : {}), halfFare: l.halfFare }));
  else if (f?.halfFare?.second || f?.full?.second) {
    // Only a whole-trip price (live fares): one ride, no zones, so no pass coverage.
    const rides = trip.legs.filter((l) => l.line);
    const half = !!f.halfFare?.second;
    const second = (half ? f.halfFare?.second?.chf : f.full?.second?.chf) ?? NaN;
    const first = half ? f.halfFare?.first?.chf : f.full?.first?.chf;
    legs = [{ from: rides[0]?.from.name ?? trip.legs[0]!.from.name, to: rides[rides.length - 1]?.to.name ?? trip.legs[trip.legs.length - 1]!.to.name, ...(rides[0]?.line ? { line: rides.map((r) => r.line!.name).join(' + ') } : {}), second, ...(first !== undefined ? { first } : {}), halfFare: half }];
  }
  if (!legs) return null;
  return { label, tripId: trip.id, durationMin: trip.durationMin, legs };
}

/**
 * The fare of a picked connection. Paths does not price every connection: then the priced connection
 * of the same way that leaves closest to it stands in, so the reference stays a whole trip.
 */
function pricedWay(pick: Trip, all: Trip[], label: 'out' | 'back', fares: BusinessTripFile['fares']): WayInput | null {
  const own = wayOf(pick, label, fares);
  if (own) return own;
  const at = ms(pick.departure);
  for (const t of [...all].sort((a, b) => Math.abs(ms(a.departure) - at) - Math.abs(ms(b.departure) - at))) {
    const w = t.id === pick.id ? null : wayOf(t, label, fares);
    if (w) return { ...w, tripId: pick.id, durationMin: pick.durationMin };
  }
  return null;
}

/**
 * Both ways of the policy pick, priced. A return asked but no priced connection back (or none found):
 * the way there, reversed (same fare), so the reference is always for the whole trip asked.
 */
function pricedWays(outPick: Trip, backPick: Trip | null, f: BusinessTripFile, returns: boolean): WayInput[] {
  const out = pricedWay(outPick, f.out.trips, 'out', f.fares);
  let back = backPick ? pricedWay(backPick, f.back?.trips ?? [], 'back', f.fares) : null;
  if (returns && !back && out) back = { ...out, label: 'back', ...(backPick ? { tripId: backPick.id, durationMin: backPick.durationMin } : { tripId: undefined }), legs: [...out.legs].reverse().map((l) => ({ ...l, from: l.to, to: l.from })) };
  return [out, back].filter((w): w is WayInput => !!w);
}

const rideCount = (t: Trip) => t.legs.filter((l) => l.line).length;

/** The connection the policy would take: arrive by the time (or leave after it), short, few changes, late. */
function pickOut(trips: Trip[], date: IsoDate, time: { arriveBy?: string; departAt?: string }, tz: string): Trip | null {
  const at = (t: string) => ms(`${date}T${t}:00${tzOffset(date, t, tz)}`);
  const ok = trips.filter((t) => (time.departAt ? ms(t.departure) >= at(time.departAt) : ms(t.arrival) <= at(time.arriveBy ?? '09:00')));
  if (!ok.length) return null;
  const best = Math.min(...ok.map((t) => t.durationMin + 5 * t.changes));
  const fine = ok.filter((t) => t.durationMin + 5 * t.changes <= best + 10);
  return time.departAt ? fine.sort((a, b) => ms(a.departure) - ms(b.departure))[0]! : fine.sort((a, b) => ms(b.departure) - ms(a.departure))[0]!;
}

function pickBack(trips: Trip[], date: IsoDate, returnAt: string, tz: string): Trip | null {
  const leave = ms(`${date}T${returnAt}:00${tzOffset(date, returnAt, tz)}`);
  const ok = trips.filter((t) => ms(t.departure) >= leave);
  if (!ok.length) return null;
  const best = Math.min(...ok.map((t) => t.durationMin + 5 * t.changes));
  return ok.filter((t) => t.durationMin + 5 * t.changes <= best + 10).sort((a, b) => ms(a.departure) - ms(b.departure))[0]!;
}

/** Departures an hour around the asked time (the bad-PT frequency rule). */
function perHour(trips: Trip[], date: IsoDate, time: { arriveBy?: string; departAt?: string }, tz: string): number {
  const t = time.departAt ?? time.arriveBy ?? '09:00';
  const at = ms(`${date}T${t}:00${tzOffset(date, t, tz)}`);
  return trips.filter((x) => (time.departAt ? ms(x.departure) >= at && ms(x.departure) < at + 60 * MIN : ms(x.arrival) <= at && ms(x.arrival) > at - 60 * MIN)).length;
}

const directOf = (a: TripsAnswer | undefined, modes: string[]) => a?.direct.find((t) => t.legs.some((l) => modes.includes(l.mode)));

/** Ride names a pass covers: "bus 2". */
function coveredText(legs: { line?: string; covered: boolean; coveredBy?: string }[]): TextRef | undefined {
  const c = legs.filter((l) => l.covered);
  if (!c.length) return undefined;
  const rides = c.map((l) => l.line ?? '').filter(Boolean).join(', ');
  const by = c[0]!.coveredBy ?? '';
  return { key: 'travel.covered', fallback: `${rides} covered by your pass (${by})`, params: { rides, by } };
}

export function tripOps(s: TripStore) {
  const policy = () => travelPolicyOf(s.config());
  const tz = () => s.config().timezone;
  const state = (): FleetState => ({ vehicles: s.vehicles(), bookings: s.bookings(), blocks: s.blocks(), policy: policy(), ...(s.damage ? { damage: s.damage() } : {}) });
  const local = (date: IsoDate, t: string): IsoDateTime => `${date}T${t}:00${tzOffset(date, t, tz())}`;
  const employee = (id: string) => s.employee(id) ?? (() => { throw new TripError(404, 'notFound', `employee ${id}`); })();
  const tripOf = (id: string, employeeId?: string): BusinessTrip => {
    const t = s.trips().find((x) => x.id === id);
    if (!t || (employeeId && t.employeeId !== employeeId)) throw new TripError(404, 'notFound', `trip ${id}`);
    return t;
  };
  const bookingOf = (id: string, employeeId?: string): FleetBooking => {
    const b = s.bookings().find((x) => x.id === id);
    if (!b || (employeeId && b.employeeId !== employeeId)) throw new TripError(404, 'notFound', `booking ${id}`);
    return b;
  };
  const siteOfTrip = (t: Pick<BusinessTrip, 'from' | 'employeeId'>) => t.from.siteId ?? s.employee(t.employeeId)?.siteId ?? '';
  const lang = (e: Employee) => e.language ?? 'fr';
  const catLabel = (c: FleetCategory, e: Employee) => c.label[lang(e)] ?? c.label.fr;

  // -------------------------------------------------------------------------------------------
  // Places
  // -------------------------------------------------------------------------------------------

  const listPlaces = async (q: string | null | undefined, near: string | null | undefined, who: { employeeId: string } | { desk: true }, lang?: string | null): Promise<PlaceHit[]> => {
    // An employee sees the company's places and their own; only the desk sees everyone's.
    const mine = (p: Place) => !p.archivedOn && (p.owner === 'company' || ('desk' in who ? true : p.owner === who.employeeId));
    const words = fold(q ?? '').split(/\s+/).filter(Boolean);
    const match = (p: Place) => words.every((w) => fold(`${p.name} ${p.town} ${p.address}`).includes(w));
    let list = s.places().filter((p) => mine(p) && match(p));
    const [lat, lon] = (near ?? '').split(',').map(Number);
    if (near && Number.isFinite(lat) && Number.isFinite(lon)) {
      const d = (p: Place) => (p.location.lat - lat!) ** 2 + (p.location.lon - lon!) ** 2;
      list = list.sort((a, b) => d(a) - d(b));
    } else list = list.sort((a, b) => (a.owner === 'company' ? 1 : 0) - (b.owner === 'company' ? 1 : 0) || a.name.localeCompare(b.name));
    const hits: PlaceHit[] = list.slice(0, 20).map((place) => ({ place }));
    const text = (q ?? '').trim();
    if (!words.length || text.length < 2) return hits;
    // Paths (MOTIS) first, as in the Paths planner: stops, addresses and places as you type.
    if (s.suggest) {
      try {
        // Near the point asked, else the person's site: Paths ranks what is close first.
        const own = 'employeeId' in who ? s.employee(who.employeeId) : undefined;
        const at = near && Number.isFinite(lat) && Number.isFinite(lon) ? { lat: lat!, lon: lon! } : own ? (s.site(own.siteId)?.location ?? null) : null;
        const got = (await s.suggest(text, at, lang ?? undefined)).slice(0, 8);
        if (got.length) return [...hits, ...got.map((address) => ({ address }))];
      } catch {
        // Paths not reachable now: the geocoder below.
      }
    }
    if (s.geocode && text.length >= 3) {
      try {
        for (const a of (await s.geocode(text)).slice(0, 5)) hits.push({ address: { ...a, kind: 'address' } });
      } catch {
        // No geocoder now: the saved places are enough.
      }
    }
    return hits;
  };

  const createPlace = async (b: PlaceBody | undefined, owner: Place['owner']): Promise<Place> => {
    if (!b || typeof b !== 'object') bad('A place is required');
    const kinds: Place['kind'][] = ['customer', 'supplier', 'site', 'event', 'other'];
    if (!b!.name?.trim() || !b!.address?.trim() || !b!.town?.trim()) bad('A place needs a name, an address and a town');
    if (!kinds.includes(b!.kind)) bad(`kind is one of ${kinds.join(', ')}`);
    let location = b!.location;
    if (location !== undefined && !isLatLon(location)) bad('location is { lat, lon }');
    if (!location && s.geocode) location = (await s.geocode(`${b!.address}, ${b!.town}`).catch(() => []))[0]?.location;
    if (!location) bad('Give the place a location (no geocoder answered)');
    const p: Place = { id: s.newId('PL-'), name: b!.name.trim(), kind: b!.kind, address: b!.address.trim(), town: b!.town.trim(), location: location!, owner, ...(b!.costCentre?.trim() ? { costCentre: b!.costCentre.trim() } : {}), ...contactOf(b!.contact) };
    s.putPlace(p);
    return p;
  };

  /** A contact with at least one field, trimmed; nothing when empty. */
  const contactOf = (c: PlaceBody['contact'] | undefined): Pick<Place, 'contact'> => {
    if (c === undefined || c === null) return {};
    if (typeof c !== 'object') bad('contact is { name, phone, email }');
    const out = Object.fromEntries((['name', 'phone', 'email'] as const).map((k) => [k, typeof c[k] === 'string' ? c[k]!.trim() : '']).filter(([, v]) => v)) as NonNullable<Place['contact']>;
    return Object.keys(out).length ? { contact: out } : {};
  };

  /** The desk changes a company place, or archives it (off the search for new trips; past trips keep it). */
  const updatePlace = async (id: string, b: PlaceEditBody | undefined): Promise<Place> => {
    const p = s.places().find((x) => x.id === id && x.owner === 'company');
    if (!p) throw new TripError(404, 'notFound', `place ${id}`);
    if (!b || typeof b !== 'object') bad('A change is required');
    const kinds: Place['kind'][] = ['customer', 'supplier', 'site', 'event', 'other'];
    if (b!.kind !== undefined && !kinds.includes(b!.kind)) bad(`kind is one of ${kinds.join(', ')}`);
    for (const k of ['name', 'address', 'town'] as const) if (b![k] !== undefined && !String(b![k]).trim()) bad(`A place needs a ${k}`);
    if (b!.location !== undefined && !isLatLon(b!.location)) bad('location is { lat, lon }');
    const address = b!.address?.trim() ?? p.address;
    const town = b!.town?.trim() ?? p.town;
    let location = b!.location ?? p.location;
    // A new address without a point: find it again, else keep the old point only if the address did not move.
    if (!b!.location && (address !== p.address || town !== p.town)) {
      const found = s.geocode ? (await s.geocode(`${address}, ${town}`).catch(() => []))[0]?.location : undefined;
      if (!found) bad('Give the place a location (no geocoder answered)');
      location = found!;
    }
    const { contact: _c, costCentre: _cc, archivedOn: _a, ...rest } = p;
    const costCentre = b!.costCentre !== undefined ? b!.costCentre.trim() : (p.costCentre ?? '');
    const contact = b!.contact !== undefined ? contactOf(b!.contact) : p.contact ? { contact: p.contact } : {};
    const archivedOn = b!.archived === undefined ? p.archivedOn : b!.archived ? (p.archivedOn ?? s.today()) : undefined;
    const next: Place = { ...rest, name: b!.name?.trim() ?? p.name, kind: b!.kind ?? p.kind, address, town, location, ...(costCentre ? { costCentre } : {}), ...contact, ...(archivedOn ? { archivedOn } : {}) };
    s.putPlace(next);
    return next;
  };

  /** Business trips › Places: the company's places with their trips, archived ones apart. */
  const deskPlaces = (q: string | null | undefined, kind: string | null | undefined, archived: boolean): DeskPlaceRow[] => {
    const words = fold(q ?? '').split(/\s+/).filter(Boolean);
    const today = s.today();
    const byPlace = new Map<string, BusinessTrip[]>();
    for (const t of s.trips()) if (t.to.placeId && t.status !== 'cancelled' && t.status !== 'draft') byPlace.set(t.to.placeId, [...(byPlace.get(t.to.placeId) ?? []), t]);
    return s
      .places()
      .filter((p) => p.owner === 'company' && !!p.archivedOn === archived && (!kind || p.kind === kind) && words.every((w) => fold(`${p.name} ${p.town} ${p.address} ${p.costCentre ?? ''}`).includes(w)))
      .map((place) => {
        const ts = byPlace.get(place.id) ?? [];
        const past = ts.filter((t) => t.date <= today).map((t) => t.date).sort();
        return { place, trips: ts.length, upcoming: ts.filter((t) => t.date > today).length, ...(past.length ? { lastTripOn: past.at(-1)! } : {}) };
      })
      .sort((a, b) => a.place.name.localeCompare(b.place.name));
  };

  // -------------------------------------------------------------------------------------------
  // Search
  // -------------------------------------------------------------------------------------------

  /** Where the trip goes and starts, from the body. */
  const endsOf = (e: Employee, b: TripSearchBody): { from: TripEnd; to: TripEnd; place: Place | null } => {
    let place: Place | null = null;
    let to: TripEnd;
    if (b.to && 'placeId' in b.to) {
      const pid = (b.to as { placeId: string }).placeId;
      place = s.places().find((p) => p.id === pid) ?? null;
      if (!place || place.archivedOn || (place.owner !== 'company' && place.owner !== e.id)) throw new TripError(404, 'notFound', `place ${(b.to as { placeId: string }).placeId}`);
      to = { kind: 'place', placeId: place.id, label: `${place.name}, ${place.town}`, location: place.location };
    } else if (b.to && 'label' in b.to && isLatLon(b.to.location) && b.to.label?.trim()) {
      to = { kind: 'address', label: b.to.label.trim(), location: b.to.location };
    } else return bad('to is { placeId } or { label, location }');
    const site = s.site(e.siteId);
    if (!site) throw new TripError(404, 'notFound', `site ${e.siteId}`);
    const f = b.from ?? { kind: 'site' as const };
    let from: TripEnd;
    if (f.kind === 'site') from = { kind: 'site', siteId: site.id, label: site.name, location: site.location };
    else if (f.kind === 'home') {
      if (!e.home.location) bad('Your home has no location yet: start from the site');
      from = { kind: 'home', siteId: site.id, label: [e.home.address, e.home.town].filter(Boolean).join(', '), location: e.home.location! };
    } else if (f.kind === 'address' && isLatLon(f.location) && f.label?.trim()) from = { kind: 'address', siteId: site.id, label: f.label.trim(), location: f.location };
    else return bad('from is { kind: site | home } or { kind: address, label, location }');
    return { from, to, place };
  };

  const townOf = (to: TripEnd, place: Place | null) => place?.town ?? to.label.split(',').pop()?.trim();
  const placeKey = (to: TripEnd) => to.placeId ?? `addr-${Math.round(to.location.lat * 1e4)}-${Math.round(to.location.lon * 1e4)}`;

  /** The Paths answer: live, else F3's recording for the date, else the estimate. */
  const answerFor = async (e: Employee, from: TripEnd, to: TripEnd, place: Place | null, date: IsoDate, time: { arriveBy?: string; departAt?: string }, returnAt: string | null): Promise<Answer> => {
    const fromId = from.kind === 'home' ? `home-${e.id}` : from.kind === 'site' ? from.siteId! : `addr-${Math.round(from.location.lat * 1e4)}-${Math.round(from.location.lon * 1e4)}`;
    const q: EstimateInput = { fromId, siteId: from.siteId ?? e.siteId, from: { label: from.label, location: from.location }, to: { id: placeKey(to), label: to.label, ...(townOf(to, place) ? { town: townOf(to, place)! } : {}), location: to.location }, date, time: time.departAt ?? time.arriveBy ?? '09:00', arriveBy: !time.departAt, returnAt, timezone: tz() };
    if (s.live) {
      const got = await s.live(q).catch(() => null);
      if (got?.out.trips.length) return { file: got, source: 'live' };
    }
    if (s.recorded && to.placeId && from.kind !== 'address') {
      const rec = await s.recorded(fromId, to.placeId).catch(() => null);
      if (rec && rec.date === date && rec.out.trips.length) return { file: rec, source: 'saved' };
    }
    return { file: estimateBusinessTrip(q), source: 'estimate' };
  };

  /** One way's connection rows, priced at the policy's class and basis after the pass. */
  const rows = (answer: TripsAnswer | undefined, label: 'out' | 'back', file: BusinessTripFile, pass: PtPass | null, pick: string | undefined, arriveBy: string | undefined, date: IsoDate): TripConnection[] =>
    (answer?.trips ?? []).map((trip) => {
      const way = wayOf(trip, label, file.fares);
      const ref = way ? refundReference({ ways: [way], at: s.now(), pass, policy: policy() }) : null;
      const cov = ref ? coveredText(ref.ways[0]!.legs) : undefined;
      const early = label === 'out' && arriveBy ? Math.round((ms(local(date, arriveBy)) - ms(trip.arrival)) / MIN) : undefined;
      return { trip, priceChf: ref && !Number.isNaN(ref.refundableChf) ? ref.refundableChf : null, ...(cov ? { coveredText: cov } : {}), ...(trip.id === pick ? { policyPick: true } : {}), ...(early !== undefined && early >= 0 ? { earlyMin: early } : {}) };
    });

  /** Pool vehicle window of a trip: leave so as to arrive by the time, back after `returnAt`, plus the handover. */
  const windowOf = (t: Pick<BusinessTrip, 'date' | 'time' | 'returnAt'>, travelMin: number): Window => {
    const round5 = (m: number, up: boolean) => (up ? Math.ceil(m / 5) * 5 : Math.floor(m / 5) * 5);
    const leave = t.time.departAt ? toMin(t.time.departAt) : round5(toMin(t.time.arriveBy ?? '09:00') - travelMin - 5, false);
    const back = t.returnAt ? round5(toMin(t.returnAt) + travelMin, true) : round5(leave + 2 * travelMin + 60, true);
    const end = Math.min(back, 23 * 60 + 55);
    return aroundTrip({ from: local(t.date, hm(Math.max(0, leave))), to: local(t.date, hm(end)) }, policy());
  };

  const fleetFacts = (e: Employee, siteId: string, w: Window, kinds: FleetVehicleKind[]): FleetFact[] => {
    const p = policy();
    const st = state();
    const vs = st.vehicles.filter((v) => v.siteId === siteId && v.status === 'active' && kinds.includes(v.kind));
    const cats = p.categories.filter((c) => kinds.includes(c.kind) && vs.some((v) => v.categoryId === c.id));
    // Vans last: a car is offered first when one is free.
    cats.sort((a, b) => (a.kind === 'van' ? 1 : 0) - (b.kind === 'van' ? 1 : 0));
    return cats.map((c) => {
      const of = vs.filter((v) => v.categoryId === c.id);
      const free = freeVehicles(c.id, w, st, { siteId }).filter((v) => v.siteId === siteId).length;
      const perHour = Math.min(...of.map((v) => v.internalPrice.perHourChf ?? 0));
      return { categoryId: c.id, kind: c.kind, label: catLabel(c, e), free, perKmChf: Math.min(...of.map((v) => v.internalPrice.perKmChf)), ...(perHour > 0 ? { perHourChf: perHour } : {}) };
    });
  };

  /** Everything the search knew, for the verdicts (and kept for F9's preview). */
  const factsOf = async (e: Employee, t: Pick<BusinessTrip, 'date' | 'time' | 'returnAt' | 'from' | 'to'>, place: Place | null, a: Answer): Promise<{ facts: TripFacts; outPick: Trip | null; backPick: Trip | null }> => {
    const p = policy();
    const f = a.file;
    const returns = t.returnAt !== null;
    const outPick = pickOut(f.out.trips, t.date, t.time, tz());
    const backPick = returns && f.back ? pickBack(f.back.trips, t.date, t.returnAt!, tz()) : null;
    const est = distanceFacts(t.from.location, t.to.location, townOf(t.to, place));
    const carT = directOf(f.out, ['car']);
    const bikeT = directOf(f.out, ['ebike', 'bike']);
    const car = { durationMin: carT?.durationMin ?? est.carMin, km: Math.round((carT ? carT.legs.reduce((x, l) => x + l.distanceM, 0) / 1000 : est.road) * 10) / 10 };
    const bike = { durationMin: bikeT?.durationMin ?? est.bikeMin, km: Math.round((bikeT ? bikeT.legs.reduce((x, l) => x + l.distanceM, 0) / 1000 : est.road) * 10) / 10 };
    const pass = e.ptPass ?? null;
    let pt: TripFacts['pt'] = null;
    if (outPick) {
      const ways = pricedWays(outPick, backPick, f, returns);
      // Trips from home: the same place priced from the site, for the from-home rule.
      let siteWays: WayInput[] | undefined;
      if (t.from.kind === 'home') {
        const site = s.site(t.from.siteId ?? e.siteId);
        if (site) {
          const sa = await answerFor(e, { kind: 'site', siteId: site.id, label: site.name, location: site.location }, t.to, place, t.date, t.time, t.returnAt);
          const so = pickOut(sa.file.out.trips, t.date, t.time, tz());
          const sb = returns && sa.file.back ? pickBack(sa.file.back.trips, t.date, t.returnAt!, tz()) : null;
          siteWays = so ? pricedWays(so, sb, sa.file, returns) : [];
        }
      }
      const reference = ways.length ? refundReference({ ways, at: s.now(), pass, policy: p, from: t.from.kind === 'home' ? 'home' : t.from.kind === 'address' ? 'address' : 'site', ...(siteWays?.length ? { siteWays } : {}) }) : undefined;
      pt = {
        durationMin: outPick.durationMin,
        ...(backPick ? { backDurationMin: backPick.durationMin } : {}),
        departuresPerHour: perHour(f.out.trips, t.date, t.time, tz()),
        km: car.km,
        refundChf: reference?.refundableChf ?? 0,
        ...(reference ? { reference } : {}),
        tripIds: { out: outPick.id, ...(backPick ? { back: backPick.id } : {}) },
        ...(ways.length ? { ways } : {}),
      };
    }
    const fleetOn = modulesOf(s.config()).fleet;
    const siteId = t.from.siteId ?? e.siteId;
    const cw = windowOf(t, car.durationMin);
    const bw = windowOf(t, bike.durationMin);
    const facts: TripFacts = {
      returns,
      pt,
      car,
      bike,
      // No fleet module: no pool vehicle to offer. The licence no longer decides (Cyprien 14 Dec): the desk checks it before pick-up.
      fleetCars: fleetOn ? fleetFacts(e, siteId, cw, CAR_KINDS) : [],
      ...(!fleetOn ? { noFleetCar: 'module' as const } : {}),
      fleetBikes: fleetOn ? fleetFacts(e, siteId, bw, BIKE_KINDS) : [],
      bookedHours: r1((ms(cw.to) - ms(cw.from)) / (60 * MIN)),
      partners: p.partners.filter((x) => !x.siteIds || x.siteIds.includes(siteId)),
    };
    return { facts, outPick, backPick };
  };

  const policyText = (p: TravelPolicy): TextRef => ({
    key: 'travel.policy.summary',
    fallback: `Policy: ${p.modeOrder[0] === 'pt' ? 'PT first' : 'in the company order'}; fleet car allowed when it saves ${p.fleetCar.minSavedMin} min or more each way, or PT has under ${p.fleetCar.minPtDeparturesPerHour} departures an hour.`,
    params: { min: p.fleetCar.minSavedMin, n: p.fleetCar.minPtDeparturesPerHour },
  });
  // Connection prices are always 2nd class; when the refund counts 1st class for this trip
  // (policy's firstClassAboveMin), the line says so, so the list and the train summary agree (B8 Y9).
  const basisText = (p: TravelPolicy, firstPaid = false): TextRef => {
    const k = `${p.ptRefund.basis === 'halfFare' ? 'halfFare' : 'fullFare'}2`;
    const base = `${p.ptRefund.basis === 'halfFare' ? 'Half-fare' : 'Full fare'} prices, 2nd class, from the route planner.`;
    return firstPaid
      ? { key: `travel.prices.${k}.first`, fallback: `${base} The refund counts 1st class on this trip.` }
      : { key: `travel.prices.${k}`, fallback: base };
  };

  /**
   * Licence check at pick-up (Cyprien 14 Dec): when the desk has not seen the person's licence, or
   * saw it too long ago, the trip says where and by when to show it. The key code waits for it.
   */
  const licenceHint = (e: Employee, t: BusinessTrip): TextRef[] => {
    const cfg = s.config();
    if (!modulesOf(cfg).fleet || !licenceCheckProblem(e, 'B', t.date, licenceCheckPolicyOf(cfg).recheckMonths)) return [];
    const from = windowOf(t, travelMinOf(t, 'car')).from;
    const by = licenceDeadline(from, cfg, siteOfTrip(t));
    return ms(s.now()) > ms(by)
      ? [{ key: 'travel.hint.licencePickUp', fallback: 'Fleet car: show your driving licence to the mobility desk before pick-up. You get the key once the desk has seen it.' }]
      : [{ key: 'travel.hint.licenceBy', fallback: `Fleet car: show your driving licence to the mobility desk by ${by.slice(0, 16).replace('T', ' ')}. You get the key once the desk has seen it.`, params: { when: by } }];
  };
  const hintsOf = (e: Employee, t: BusinessTrip, source: TripView['source']): TextRef[] => [
    ...(source === 'estimate' ? [{ key: 'travel.hint.estimate', fallback: 'Times and prices estimated from distances: the route planner has no timetable for this trip in the demo.' }] : []),
    ...licenceHint(e, t),
  ];

  /** The trip's view: its options as shown, and the PT rows out and back. */
  const viewOf = async (t: BusinessTrip, a?: Answer): Promise<TripView> => {
    const e = employee(t.employeeId);
    const p = policy();
    const place = t.to.placeId ? (s.places().find((x) => x.id === t.to.placeId) ?? null) : null;
    const ans = a ?? (await answerFor(e, t.from, t.to, place, t.date, t.time, t.returnAt));
    const ptOpt = t.options.find((o) => o.mode === 'pt');
    const pick = t.chosen?.ptTripIds ?? ptOpt?.ptTripIds;
    const pass = e.ptPass ?? null;
    const out = rows(ans.file.out, 'out', ans.file, pass, pick?.out, t.time.arriveBy, t.date);
    const back = rows(ans.file.back, 'back', ans.file, pass, pick?.back, undefined, t.date);
    const hints = hintsOf(e, t, ans.source);
    return {
      trip: t,
      options: t.options,
      pt: out.length ? { out, back, ...(ans.file.out.earlier ? { earlier: ans.file.out.earlier } : {}), ...(ans.file.out.later ? { later: ans.file.out.later } : {}) } : null,
      policyText: policyText(p),
      basisText: basisText(p, ptOpt?.reference?.fareClass === '1'),
      source: ans.source,
      ...(hints.length ? { hints } : {}),
    };
  };

  // Travel expense switched off: the tool refunds nothing, so PT, own car and partners are the
  // person's choice (no reason, no approval, nothing "not refunded"). Pool vehicles keep their rules.
  const withoutPolicy = (opts: TripOption[]): TripOption[] =>
    modulesOf(s.config()).travelExpense
      ? opts
      : opts.map((o) => (o.mode === 'fleetCar' || o.mode === 'fleetBike' || o.verdict.level === 'pick' || o.verdict.level === 'notOffered' ? o : { ...o, verdict: { ...o.verdict, level: 'allowed', text: { key: 'travel.verdict.free', fallback: 'Your choice' } } }));

  const search = async (employeeId: string, b: TripSearchBody | undefined): Promise<TripView> => {
    if (!b || typeof b !== 'object') bad('A search is required');
    const e = employee(employeeId);
    if (!DATE.test(b!.date ?? '')) bad('date is YYYY-MM-DD');
    if (b!.date < s.today()) bad('The date has passed');
    for (const [k, v] of [['arriveBy', b!.arriveBy], ['departAt', b!.departAt], ['returnAt', b!.returnAt]] as const) if (v !== undefined && v !== null && !CLOCK.test(v)) bad(`${k} is HH:MM`);
    if (b!.arriveBy && b!.departAt) bad('Give arriveBy or departAt, not both');
    const time = b!.departAt ? { departAt: b!.departAt } : { arriveBy: b!.arriveBy ?? '09:00' };
    const returnAt = b!.returnAt ?? null;
    if (returnAt && toMin(returnAt) <= toMin(time.departAt ?? time.arriveBy!)) bad('Leave the place after you arrive');
    const { from, to, place } = endsOf(e, b!);
    const a = await answerFor(e, from, to, place, b!.date, time, returnAt);
    const base = { date: b!.date, time, returnAt, from, to };
    const { facts } = await factsOf(e, base, place, a);
    const t: BusinessTrip = {
      id: s.newId('BT-'),
      employeeId: e.id,
      createdAt: s.now(),
      ...(b!.purpose?.trim() ? { purpose: b!.purpose.trim() } : place ? { purpose: `${VISIT_WORD[place.kind === 'customer' ? 'customer' : 'visit'][e.language] ?? VISIT_WORD.visit.fr} ${place.name}` } : {}),
      from,
      to,
      date: b!.date,
      time,
      returnAt,
      costCentre: b!.costCentre?.trim() || place?.costCentre || e.costCentre,
      options: withoutPolicy(policyOptions(facts, policy())),
      status: 'draft',
      approval: 'none',
      facts,
    };
    s.putTrip(t);
    return viewOf(t, a);
  };

  // -------------------------------------------------------------------------------------------
  // Pool vehicle for a trip, choosing
  // -------------------------------------------------------------------------------------------

  const travelMinOf = (t: BusinessTrip, kind: 'car' | 'bike') => {
    const f = t.facts?.[kind];
    if (f) return f.durationMin;
    const d = distanceFacts(t.from.location, t.to.location, t.to.label.split(',').pop()?.trim());
    return kind === 'car' ? d.carMin : d.bikeMin;
  };
  const kmOf = (t: BusinessTrip) => t.facts?.car?.km ?? distanceFacts(t.from.location, t.to.location).road;

  const fleetChoice = (employeeId: string, tripId: string, categoryId?: string | null): FleetChoice => {
    const t = tripOf(tripId, employeeId);
    const e = employee(employeeId);
    const p = policy();
    const asked = categoryId ? p.categories.find((c) => c.id === categoryId) : undefined;
    if (categoryId && !asked) throw new TripError(404, 'notFound', `category ${categoryId}`);
    const opt = (asked ? t.options.find((o) => o.categoryId === asked.id) : undefined) ?? t.options.find((o) => o.mode === (asked && BIKE_KINDS.includes(asked.kind) ? 'fleetBike' : 'fleetCar')) ?? (asked ? undefined : t.options.find((o) => o.mode === 'fleetCar' || o.mode === 'fleetBike'));
    const bike = asked ? BIKE_KINDS.includes(asked.kind) : opt?.mode === 'fleetBike';
    const category = asked ?? p.categories.find((c) => c.id === opt?.categoryId) ?? p.categories.find((c) => (bike ? BIKE_KINDS : CAR_KINDS).includes(c.kind));
    if (!category) throw new TripError(404, 'notFound', 'No fleet vehicle category for this trip');
    const siteId = siteOfTrip(t);
    const w = windowOf(t, travelMinOf(t, bike ? 'bike' : 'car'));
    const st = state();
    const kinds = bike ? BIKE_KINDS : CAR_KINDS;
    const siteCats = p.categories.filter((c) => kinds.includes(c.kind) && st.vehicles.some((v) => v.categoryId === c.id && v.siteId === siteId && v.status === 'active'));
    const freeAt = (cid: string) => freeVehicles(cid, w, st, { siteId }).filter((v) => v.siteId === siteId && v.status === 'active');
    const vehicles = freeAt(category.id).map((vehicle) => ({ vehicle, carParkName: s.carParkName(vehicle.carParkId), whereText: whereTextOf(vehicle, s.carParkName(vehicle.carParkId)) }));
    const ways = t.returnAt !== null ? 2 : 1;
    const km = bike ? (t.facts?.bike?.km ?? kmOf(t)) : kmOf(t);
    const v0 = vehicles[0]?.vehicle ?? st.vehicles.find((v) => v.categoryId === category.id);
    const hours = (ms(w.to) - ms(w.from)) / (60 * MIN);
    const estimate = v0 ? r2(km * ways * v0.internalPrice.perKmChf + hours * (v0.internalPrice.perHourChf ?? 0)) : (opt?.costChf ?? 0);
    const factor = category.kind === 'cargoBike' ? 'ebike' : category.kind;
    const verdict = !vehicles.length
        ? { level: 'notOffered' as const, text: { key: 'travel.verdict.noneFree', fallback: 'None free then' } }
        : opt && opt.mode === (bike ? 'fleetBike' : 'fleetCar')
          ? opt.verdict // The policy's verdict is per mode, not per category.
          : { level: 'notOffered' as const, text: { key: 'travel.verdict.notThisTrip', fallback: 'Not offered for this trip' } };
    const buf = p.fleet.bufferMin[category.kind] ?? 0;
    const pt = t.options.find((o) => o.mode === 'pt' && o.verdict.level !== 'notOffered');
    return {
      tripId: t.id,
      category,
      categories: siteCats.map((c) => ({ category: c, free: freeAt(c.id).length })),
      vehicles,
      from: w.from,
      to: w.to,
      ...(buf ? { bufferText: { key: category.kind === 'ev' || BIKE_KINDS.includes(category.kind) ? 'travel.buffer.charging' : 'travel.buffer.cleaning', fallback: `${buf} min buffer after you.`, params: { min: buf, handover: p.fleet.handoverMin } } } : {}),
      verdict,
      reasonNeeded: verdict.level === 'reason',
      reasons: CAR_REASONS,
      approvalNeeded: verdict.level === 'approval',
      estimateChf: estimate,
      co2Kg: r1(km * ways * co2PerKm(factor, p)),
      costCentre: t.costCentre,
      ...(pt ? { alternative: pt } : {}),
    };
  };

  /** Cancels a confirmed booking (the person or a new choice); a vehicle out cannot be cancelled. */
  const cancelBooking = (b: FleetBooking, by: string): FleetBooking => {
    if (b.status === 'cancelled') return b;
    if (b.status !== 'confirmed') conflict('notCancellable', b.status === 'out' ? 'The vehicle is out: return it instead' : 'This booking is over');
    const c: FleetBooking = { ...b, status: 'cancelled', cancelledAt: s.now(), cancelledBy: by };
    s.putBooking(c);
    return c;
  };

  const choose = (employeeId: string, tripId: string, body: ChooseTripBody | undefined): ChooseTripResult => {
    if (!body || typeof body !== 'object' || !body.optionId) bad('optionId is required');
    const e = employee(employeeId);
    const t = tripOf(tripId, employeeId);
    if (t.status === 'cancelled' || t.status === 'done') conflict('closed', `This trip is ${t.status}`);
    if (t.date < s.today()) conflict('past', 'The trip date has passed');
    const o = t.options.find((x) => x.id === body!.optionId) ?? (() => { throw new TripError(404, 'notFound', `option ${body!.optionId}`); })();
    if (o.verdict.level === 'notOffered') conflict('notOffered', o.verdict.text.fallback ?? 'This option is not offered for this trip');
    if (body!.reason && !CAR_REASONS.includes(body!.reason.kind)) bad(`reason.kind is one of ${CAR_REASONS.join(', ')}`);
    const fleetMode = o.mode === 'fleetCar' || o.mode === 'fleetBike';
    if (fleetMode && !modulesOf(s.config()).fleet) conflict('moduleOff', 'The company does not run fleet vehicles in this tool');
    if (o.verdict.level === 'reason' && !body!.reason) bad('The policy asks for a reason to take the car');
    if (body!.reason?.kind === 'other' && !body!.reason.note?.trim()) bad('Say why in a few words');
    // The booking this trip held, unless it stays.
    const old = t.fleetBookingId ? s.bookings().find((b) => b.id === t.fleetBookingId) : undefined;
    if (old?.status === 'out') conflict('vehicleOut', 'The vehicle is out: return it before changing the trip');
    let booking: FleetBooking | undefined;
    const p = policy();
    if (fleetMode) {
      const st = state();
      const cid = body!.categoryId ?? o.categoryId;
      const cat = p.categories.find((c) => c.id === cid) ?? (() => { throw new TripError(404, 'notFound', `category ${cid}`); })();
      const isBike = BIKE_KINDS.includes(cat.kind);
      // The verdict checked above is the option's mode: the category must be of that mode.
      if (isBike !== (o.mode === 'fleetBike')) bad(`${cat.label.en} is not a ${o.mode === 'fleetBike' ? 'bike' : 'car'} category`);
      const siteId = siteOfTrip(t);
      const dflt = windowOf(t, travelMinOf(t, isBike ? 'bike' : 'car'));
      const w: Window = { from: body!.from ?? dflt.from, to: body!.to ?? dflt.to };
      // The booking is for this trip: it starts on the trip's day (the desk books other periods).
      const start = localParts(w.from, s.config().timezone);
      if (!start || !localParts(w.to, s.config().timezone)) bad('from and to are date-times');
      if (start!.date !== t.date) bad(`The booking starts on the trip's day, ${t.date}`);
      try {
        const prob = windowProblem(w, cat.kind, p);
        if (prob) bad(prob);
      } catch (err) {
        if (err instanceof TripError) throw err;
        bad('from and to are date-times');
      }
      const skip = old && old.status === 'confirmed' ? { bookingId: old.id } : {};
      const site = s.site(siteId);
      const carParkId = st.vehicles.find((v) => v.siteId === siteId && v.categoryId === cat.id)?.carParkId;
      let v: FleetVehicle | null;
      if (body!.vehicleId) {
        v = st.vehicles.find((x) => x.id === body!.vehicleId) ?? null;
        if (!v || v.categoryId !== cat.id) bad(`Vehicle ${body!.vehicleId} is not a ${cat.label.en}`);
        if (v!.siteId !== siteId) bad(`Vehicle ${body!.vehicleId} is at another site`);
        if (!isFree(v!, w, st, skip)) conflict('taken', `${v!.name} was just booked: pick another one`);
      } else {
        v = freeVehicles(cat.id, w, st, { siteId, ...(carParkId ? { carParkId } : {}) }, skip).find((x) => x.siteId === siteId) ?? null;
        if (!v) conflict('noneFree', `No ${cat.label.en} free at ${site?.name ?? siteId} then`);
      }
      const seats = (v!.seats ?? cat.seats ?? 1) - 1;
      const passengers = [...new Set(body!.passengers ?? [])].filter((id) => id !== e.id);
      if (passengers.length > Math.max(0, seats)) bad(`${v!.name} takes ${Math.max(0, seats)} passengers`);
      for (const id of passengers) if (!s.employee(id)) throw new TripError(404, 'notFound', `employee ${id}`);
      if (old && old.status === 'confirmed') cancelBooking(old, e.id);
      booking = {
        id: s.newId('FB-'),
        categoryId: cat.id,
        vehicleId: v!.id,
        employeeId: e.id,
        tripId: t.id,
        from: w.from,
        to: w.to,
        carParkId: v!.carParkId,
        costCentre: t.costCentre,
        ...(passengers.length ? { passengers } : {}),
        purpose: t.purpose ?? t.to.label,
        ...(body!.reason ? { reason: { kind: body!.reason.kind, ...(body!.reason.note?.trim() ? { note: body!.reason.note.trim() } : {}) } } : {}),
        status: 'confirmed',
        createdAt: s.now(),
      };
      s.putBooking(booking);
    } else if (old && old.status === 'confirmed') cancelBooking(old, e.id);
    const approval: BusinessTrip['approval'] = o.verdict.level === 'approval' ? 'pending' : 'none';
    const ptTripIds = o.mode === 'pt' ? (body!.ptTripIds ?? o.ptTripIds) : undefined;
    const { fleetBookingId: _old, approvalDecision: _d, ...rest } = t;
    const trip: BusinessTrip = {
      ...rest,
      status: 'planned',
      chosen: { mode: o.mode, optionId: o.id, ...(ptTripIds ? { ptTripIds } : {}), ...(body!.reason ? { reason: { kind: body!.reason.kind, ...(body!.reason.note?.trim() ? { note: body!.reason.note.trim() } : {}) } } : {}), at: s.now() },
      approval,
      ...(booking ? { fleetBookingId: booking.id } : {}),
    };
    s.putTrip(trip);
    const v = booking ? s.vehicles().find((x) => x.id === booking!.vehicleId) : undefined;
    const clock = (x: string) => localParts(x, s.config().timezone)?.clock ?? x.slice(11, 16);
    // Licence check at pick-up (Cyprien 14 Dec): the booking stands; the desk sees the licence before the key.
    const licenceDue = booking && v ? licenceCheckDue(e, v, booking, s.config(), s.now()) : null;
    const done: TextRef =
      approval === 'pending'
        ? { key: 'travel.done.approval', fallback: v ? `Asked: ${v.name}, held for you until the desk answers.` : 'Sent to the mobility desk: you hear back before the trip.', params: { vehicle: v?.name ?? '' } }
        : booking && v && licenceDue
          ? licenceDue.late
            ? { key: 'travel.done.fleetLicencePickUp', fallback: `Booked: ${v.name} from ${clock(booking.from)}. Show your driving licence to the mobility desk before pick-up: you get the key once the desk has seen it.`, params: { vehicle: v.name, from: clock(booking.from), to: clock(booking.to) } }
            : { key: 'travel.done.fleetLicence', fallback: `Booked: ${v.name} from ${clock(booking.from)}. Show your driving licence to the mobility desk by ${licenceDue.dueBy.slice(0, 16).replace('T', ' ')}: you get the key once the desk has seen it.`, params: { vehicle: v.name, from: clock(booking.from), to: clock(booking.to), when: licenceDue.dueBy } }
        : booking && v
          ? { key: 'travel.done.fleet', fallback: `Booked: ${v.name} from ${clock(booking.from)}, key box code the day before.`, params: { vehicle: v.name, from: clock(booking.from), to: clock(booking.to) } }
          : o.mode === 'pt'
            ? t.returnAt != null
              ? { key: 'travel.done.ptReturn', fallback: `Planned by train. Buy the ticket in your usual app and send the receipt: refund up to CHF ${o.costChf.toFixed(2)} there and back, with your next salary.`, params: { chf: o.costChf.toFixed(2) } }
              : { key: 'travel.done.ptOne', fallback: `Planned by train. Buy the ticket in your usual app and send the receipt: refund up to CHF ${o.costChf.toFixed(2)} one way, with your next salary.`, params: { chf: o.costChf.toFixed(2) } }
            : o.mode === 'video'
              ? { key: 'travel.done.video', fallback: `Held by video: ${o.saves?.minutes ?? 0} min and ${o.saves?.co2Kg ?? 0} kg CO2e saved.`, params: { min: o.saves?.minutes ?? 0, kg: o.saves?.co2Kg ?? 0, chf: (o.saves?.chf ?? 0).toFixed(2) } }
              : o.mode === 'partner'
                ? { key: 'travel.done.partner', fallback: 'Book the car in the partner app.', params: { link: o.link ?? '' } }
                : { key: 'travel.done.ownCar', fallback: `Planned with your own car: km allowance CHF ${o.costChf.toFixed(2)}, claimed after the trip.`, params: { chf: o.costChf.toFixed(2) } };
    return { trip, ...(booking ? { booking } : {}), approval, done };
  };

  const cancelTrip = (employeeId: string, tripId: string): BusinessTrip => {
    const t = tripOf(tripId, employeeId);
    if (t.status === 'cancelled') return t;
    if (t.status === 'done') conflict('done', 'This trip is done');
    const b = t.fleetBookingId ? s.bookings().find((x) => x.id === t.fleetBookingId) : undefined;
    if (b && b.status === 'out') conflict('vehicleOut', 'The vehicle is out: return it first');
    if (b && b.status === 'confirmed') cancelBooking(b, employeeId);
    const c: BusinessTrip = { ...t, status: 'cancelled' };
    s.putTrip(c);
    return c;
  };

  /** A planned trip whose day has passed reads as done (nobody closes trips by hand). */
  const doneNow = (t: BusinessTrip) => t.status === 'done' || (t.status === 'planned' && t.date < s.today());

  const myTrips = (employeeId: string): MyTrips => {
    const vehicles = new Map(s.vehicles().map((v) => [v.id, v]));
    const bookings = new Map(s.bookings().map((b) => [b.id, b]));
    // A draft is a search, not a trip; one whose vehicle booking was cancelled stays listed, to choose again.
    const claimsOn = modulesOf(s.config()).travelExpense;
    const reopened = new Set(s.bookings().filter((b) => b.status === 'cancelled' && b.employeeId === employeeId && b.tripId).map((b) => b.tripId!));
    const mine = s.trips().filter((t) => t.employeeId === employeeId && (t.status !== 'draft' || (reopened.has(t.id) && t.date >= s.today())));
    const row = (t: BusinessTrip): TripRowMe => {
      const mode = t.chosen?.mode;
      const b = t.fleetBookingId ? bookings.get(t.fleetBookingId) : undefined;
      const v = b ? vehicles.get(b.vehicleId) : undefined;
      const done = doneNow(t);
      // The ticket (PT) or km (own car) is still to claim: another cost of the trip (parking) does not count.
      const mainKind = mode === 'pt' ? 'ptTicket' : 'kmAllowance';
      const claimed = (t.claimIds ?? []).some((id) => {
        const c = s.claim?.(id);
        return c ? c.kind === mainKind && c.status !== 'refused' : !s.claim;
      });
      // Travel expense switched off: a done trip is just done, nothing to claim in the tool.
      const claimable = claimsOn && done && t.status !== 'cancelled' && (mode === 'pt' || mode === 'ownCar') && !claimed;
      const line: TextRef =
        t.status === 'cancelled'
          ? { key: 'travel.line.cancelled', fallback: 'Cancelled' }
          : t.status === 'draft'
            ? { key: 'travel.line.chooseAgain', fallback: 'Choose how to go' }
          : t.recordedAfter
            ? { key: 'travel.line.recorded', fallback: 'Recorded with a claim' }
          : t.approval === 'pending'
            ? { key: 'travel.line.waiting', fallback: 'Waiting for the desk' }
            : t.approval === 'refused'
              ? { key: 'travel.line.refused', fallback: 'Refused by the desk' }
              : claimable
                ? { key: mode === 'ownCar' ? 'travel.line.claimKm' : 'travel.line.claimTicket', fallback: mode === 'ownCar' ? 'Claim the km' : 'Claim the ticket' }
                : b && v
                  ? { key: b.status === 'cancelled' ? 'travel.line.bookingCancelled' : done ? 'travel.line.drove' : 'travel.line.booked', fallback: `${done ? 'Pool vehicle' : 'Booked'}: ${v.name}`, params: { vehicle: v.name } }
                  : { key: `travel.line.${mode ?? 'planned'}`, fallback: mode ?? 'Planned' };
      return { trip: t, toLabel: t.to.label, ...(mode ? { mode } : {}), line, ...(claimable ? { claimable: true } : {}) };
    };
    const upcoming = mine.filter((t) => (t.status === 'planned' || t.status === 'draft') && t.date >= s.today()).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    const past = mine.filter((t) => !upcoming.includes(t)).sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)).slice(0, 30);
    return { upcoming: upcoming.map(row), past: past.map(row) };
  };

  // -------------------------------------------------------------------------------------------
  // My vehicle booking (E9)
  // -------------------------------------------------------------------------------------------

  const viewCtx = (forDesk = false) => {
    const trips = new Map(s.trips().map((t) => [t.id, t]));
    return {
      state: state(),
      config: s.config(),
      employee: (id: string) => s.employee(id),
      now: s.now(),
      carParkName: s.carParkName,
      tripLabel: (id: string) => trips.get(id)?.to.label,
      approvalPending: (id: string) => trips.get(id)?.approval === 'pending',
      forDesk,
    };
  };
  const view = (b: FleetBooking, forDesk = false): FleetBookingView => fleetBookingView(b, viewCtx(forDesk)) ?? (() => { throw new TripError(404, 'notFound', `vehicle ${b.vehicleId}`); })();

  const myBookings = (employeeId: string): MyFleetBookings => {
    const now = ms(s.now());
    const ctx = viewCtx();
    const mine = s.bookings().filter((b) => b.employeeId === employeeId);
    const live = mine.filter((b) => (b.status === 'confirmed' || b.status === 'out') && (b.status === 'out' || ms(b.to) >= now)).sort((a, b) => ms(a.from) - ms(b.from));
    const recent = mine.filter((b) => !live.includes(b) && ms(b.to) >= now - 30 * 24 * 60 * MIN && ms(b.from) <= now + 60 * 24 * 60 * MIN).sort((a, b) => ms(b.from) - ms(a.from));
    return { bookings: [...live, ...recent].map((b) => fleetBookingView(b, ctx)).filter((x): x is FleetBookingView => !!x) };
  };

  /** Today's and the next day's bookings, for Home (`HomeView.fleetToday`). */
  const fleetToday = (employeeId: string, days: IsoDate[]): FleetBookingView[] => {
    const ctx = viewCtx();
    const set = new Set(days);
    return s
      .bookings()
      .filter((b) => b.employeeId === employeeId && (b.status === 'out' || (b.status === 'confirmed' && set.has(b.from.slice(0, 10)))))
      .sort((a, b) => ms(a.from) - ms(b.from))
      .map((b) => fleetBookingView(b, ctx))
      .filter((x): x is FleetBookingView => !!x);
  };

  const num = (x: unknown, lo: number, hi: number) => typeof x === 'number' && Number.isFinite(x) && x >= lo && x <= hi;

  const checkOut = (employeeId: string, id: string, body: CheckOutBody | undefined): FleetBookingView => {
    const b = bookingOf(id, employeeId);
    const v0 = view(b);
    if (!v0.can.checkOut) conflict('notNow', b.status !== 'confirmed' ? `This booking is ${b.status}` : v0.booking.tripId && s.trips().find((t) => t.id === b.tripId)?.approval === 'pending' ? 'The desk has not approved this trip yet' : 'Check out from an hour before pick-up');
    if (!body || !num(body.odometerKm, 0, 2_000_000)) bad('odometerKm is a number');
    if (body!.energyPct !== undefined && !num(body!.energyPct, 0, 100)) bad('energyPct is 0 to 100');
    const v = v0.vehicle;
    if (body!.odometerKm < v.odometerKm - 1) bad(`The odometer read ${v.odometerKm} km at the last return: check the number`);
    const out: FleetBooking = { ...b, status: 'out', checkOut: { at: s.now(), odometerKm: Math.round(body!.odometerKm), ...(body!.energyPct !== undefined ? { energyPct: Math.round(body!.energyPct) } : {}) } };
    s.putBooking(out);
    return view(out);
  };

  const giveBack = (employeeId: string, id: string, body: ReturnBody | undefined): FleetBookingView => {
    const b = bookingOf(id, employeeId);
    if (b.status !== 'out') conflict('notOut', b.status === 'confirmed' ? 'Check out first' : `This booking is ${b.status}`);
    if (!body || !num(body.odometerKm, 0, 2_000_000)) bad('odometerKm is a number');
    if (body!.energyPct !== undefined && !num(body!.energyPct, 0, 100)) bad('energyPct is 0 to 100');
    if (typeof body!.keyReturned !== 'boolean') bad('keyReturned is true or false');
    const start = b.checkOut?.odometerKm ?? 0;
    if (body!.odometerKm < start) bad(`The odometer read ${start} km at check-out`);
    if (body!.odometerKm - start > 3000) bad('More than 3,000 km: check the number');
    const v = s.vehicles().find((x) => x.id === b.vehicleId)!;
    const returned: FleetBooking = {
      ...b,
      status: 'returned',
      returned: { at: s.now(), odometerKm: Math.round(body!.odometerKm), ...(body!.energyPct !== undefined ? { energyPct: Math.round(body!.energyPct) } : {}), keyReturned: body!.keyReturned, ...(body!.note?.trim() ? { note: body!.note.trim() } : {}) },
    };
    returned.chargeChf = internalCharge(returned, v);
    s.putBooking(returned);
    s.putVehicle({ ...v, odometerKm: returned.returned!.odometerKm, ...(returned.returned!.energyPct !== undefined ? { energyPct: returned.returned!.energyPct } : {}) });
    const t = b.tripId ? s.trips().find((x) => x.id === b.tripId) : undefined;
    if (t && t.status === 'planned') s.putTrip({ ...t, status: 'done' });
    return view(returned);
  };

  const reportDamage = (employeeId: string, id: string, body: DamageBody | undefined): DamageReport => {
    const b = bookingOf(id, employeeId);
    if (!view(b).can.reportDamage) conflict('notNow', 'Report damage during the booking or within a day of the return');
    if (!body || !body.description?.trim()) bad('Say what is damaged');
    if (body!.severity !== 'minor' && body!.severity !== 'blocks') bad('severity is minor or blocks');
    if (body!.photos !== undefined && (!Array.isArray(body!.photos) || body!.photos.some((p) => typeof p !== 'string'))) bad('photos are file ids from POST /api/files');
    const d: DamageReport = { id: s.newId('DR-'), vehicleId: b.vehicleId, bookingId: b.id, employeeId, at: s.now(), description: body!.description.trim(), photos: body!.photos ?? [], severity: body!.severity, status: 'open' };
    s.putDamage(d);
    s.putBooking({ ...b, damageIds: [...(b.damageIds ?? []), d.id] });
    return d;
  };

  const change = (employeeId: string, id: string, body: FleetBookingChangeBody | undefined): FleetBookingView => {
    const b = bookingOf(id, employeeId);
    if (b.status !== 'confirmed' && b.status !== 'out') conflict('closed', `This booking is ${b.status}`);
    if (!body || (!body.from && !body.to)) bad('Give from or to');
    if (b.status === 'out' && body!.from && body!.from !== b.from) conflict('out', 'The vehicle is out: only the return time can change');
    const w = { from: body!.from ?? b.from, to: body!.to ?? b.to };
    const st = state();
    const v = st.vehicles.find((x) => x.id === b.vehicleId)!;
    try {
      const prob = windowProblem(w, v.kind, st.policy);
      if (prob) bad(prob);
    } catch (err) {
      if (err instanceof TripError) throw err;
      bad('from and to are date-times');
    }
    if (!isFree(v, w, st, { bookingId: b.id })) {
      const until = view(b).extendUntil;
      conflict('taken', until ? `${v.name} is booked after you: return by ${until.slice(11, 16)} at the latest` : `${v.name} is booked right after you`);
    }
    const nb: FleetBooking = { ...b, from: w.from, to: w.to };
    s.putBooking(nb);
    return view(nb);
  };

  const cancelMine = (employeeId: string, id: string): FleetBookingView => {
    const b = bookingOf(id, employeeId);
    const c = cancelBooking(b, employeeId);
    // The trip goes back to choosing: the person can take the train or another vehicle.
    const t = b.tripId ? s.trips().find((x) => x.id === b.tripId) : undefined;
    if (t && t.fleetBookingId === b.id && t.status === 'planned') {
      const { fleetBookingId: _f, chosen: _c, ...rest } = t;
      s.putTrip({ ...rest, status: 'draft', approval: 'none' });
    }
    return view(c);
  };

  return {
    listPlaces,
    createPlace,
    updatePlace,
    deskPlaces,
    search,
    trip: async (employeeId: string, id: string) => viewOf(tripOf(id, employeeId)),
    myTrips,
    fleetChoice,
    choose,
    cancelTrip,
    myBookings,
    booking: (employeeId: string, id: string) => view(bookingOf(id, employeeId)),
    deskBooking: (id: string) => view(bookingOf(id), true),
    fleetToday,
    checkOut,
    giveBack,
    reportDamage,
    change,
    cancelMine,
  };
}
