/**
 * E1 home, without React: which way to go is shown first, the trip for each way, the lines of a
 * trip, and the links to Paths and Pareto. The trip comes from Paths (the recorded answer for the
 * day); ways Paths does not answer for here (Park and Ride, bikes) come from Pareto's typical trip
 * for the person, moved to the day.
 */
import type { CommuteView, DayHolding, HomeDay, ModeChip } from '@pareto/parking/contract';
import type { TripsAnswer } from '@pareto/paths/types';
import { workCalendar } from '@pareto/parking';
import type { CompanyConfig } from '@pareto/parking/types';

export type HomeMode = ModeChip['mode'];
/** Pareto's yearly comparison, as the contract carries it. */
export type CompareResult = NonNullable<CommuteView['pareto']>;
type OptionKind = CompareResult['options'][number]['kind'];

/** What a leg needs to be drawn: a Paths leg or a Pareto leg both fit. */
export interface ShownLeg {
  mode: string;
  from: { name: string; platform?: string };
  to: { name: string };
  departure: string;
  arrival: string;
  scheduledDeparture?: string;
  durationMin: number;
  distanceM?: number;
  line?: { name: string };
  occupancy?: 'low' | 'medium' | 'high';
  cancelled?: boolean;
}

export interface ShownTrip {
  departure: string;
  arrival: string;
  durationMin: number;
  changes: number;
  legs: ShownLeg[];
  /** Paths: that day's trip (real time where recorded). Pareto: the person's typical trip. */
  source: 'paths' | 'pareto';
}

/** The way that matches what the person holds that day: a space means the car, anything else PT. */
export function heldMode(h: DayHolding): HomeMode {
  return h.kind === 'space' || h.kind === 'booking' ? 'car' : 'pt';
}

const nextDay = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 86400000).toISOString().slice(0, 10);

/** How a day is named against the demo's today: today, tomorrow, or its date (after a weekend). */
export function dayName(date: string, today: string): 'today' | 'tomorrow' | 'date' {
  return date === today ? 'today' : date === nextDay(today) ? 'tomorrow' : 'date';
}

/** Paths plans public transport (and the car to a P+R), not a drive door to door: no link for the car. */
export const pathsLinks = (mode: HomeMode): boolean => mode !== 'car';

/** Chips in a fixed order, the held way first, only the ones that apply. */
export function orderChips(chips: ModeChip[], held: HomeMode): ModeChip[] {
  const order: HomeMode[] = ['car', 'pt', 'parkRide', 'ebike', 'bike'];
  return chips
    .filter((c) => c.available || c.mode === held)
    .sort((a, b) => (a.mode === held ? -1 : b.mode === held ? 1 : order.indexOf(a.mode) - order.indexOf(b.mode)));
}

const PARETO_KIND: Record<HomeMode, OptionKind[]> = {
  car: ['car'],
  pt: ['transit'],
  parkRide: ['parkRail', 'cityParkRide'],
  ebike: ['ebike'],
  bike: ['bike'],
};

const ZONE = 'Europe/Zurich';
const PARTS = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' });

/**
 * A time as the site's clock shows it: "2026-12-10T07:35:00+01:00". Paths and Pareto answer in
 * UTC ("…Z"); recorded or synthetic files may carry an offset already. Both give the same instant.
 */
export function local(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const p = Object.fromEntries(PARTS.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  const off = (p.timeZoneName ?? 'GMT').replace('GMT', '') || '+00:00';
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${off}`;
}

/** "07:35", the site's clock. */
export const clock = (iso: string): string => local(iso).slice(11, 16);

/** A trip time on another day: same clock time at the site, the day's date (and that day's offset). */
export function onDate(iso: string, date: string): string {
  const hms = local(iso).slice(11, 19);
  // The offset of that day at that time (summer or winter time).
  const guess = Date.parse(`${date}T${hms}Z`);
  const off = local(new Date(guess).toISOString()).slice(19);
  const sign = off.startsWith('-') ? -1 : 1;
  const [h, m] = off.slice(1).split(':').map(Number);
  return local(new Date(guess - sign * ((h ?? 0) * 60 + (m ?? 0)) * 60000).toISOString());
}

/** Date and time on the site's clock ("2026-12-10T07:35"), comparable as text. */
const stamp = (iso: string) => local(iso).slice(0, 16);

/** Minutes late at departure; 0 when on time or not known. */
export function delayMin(l: Pick<ShownLeg, 'departure' | 'scheduledDeparture'>): number {
  if (!l.scheduledDeparture) return 0;
  return Math.max(0, Math.round((Date.parse(l.departure) - Date.parse(l.scheduledDeparture)) / 60000));
}

/**
 * The trip shown for a way on a day. PT: the last Paths trip arriving by the time asked (the
 * answer is an arrive-by search, so the latest one that still makes it). Car: Paths' direct car
 * trip. Others, or when Paths has nothing: Pareto's typical trip, moved to the day.
 */
export function tripFor(mode: HomeMode, date: string, arriveBy: string, answer: TripsAnswer | null, pareto: CompareResult | null): ShownTrip | null {
  if (answer && mode === 'pt' && answer.trips.length) {
    const limit = `${date}T${arriveBy}`;
    const ok = answer.trips.filter((t) => !t.legs.some((l) => l.cancelled) && stamp(t.arrival) <= limit);
    const t = ok[ok.length - 1] ?? answer.trips[answer.trips.length - 1]!;
    return { ...t, source: 'paths' };
  }
  if (answer && mode === 'car') {
    const t = answer.direct.find((d) => d.legs.length > 0 && d.legs.every((l) => l.mode === 'car'));
    if (t) return { ...t, source: 'paths' };
  }
  const opt = pareto?.options.find((o) => PARETO_KIND[mode].includes(o.kind));
  if (!opt) return null;
  const it = opt.itinerary;
  return {
    departure: onDate(it.departure, date),
    arrival: onDate(it.arrival, date),
    durationMin: it.durationMin,
    changes: it.changes,
    legs: it.legs.map((l) => ({ ...l, departure: onDate(l.departure, date), arrival: onDate(l.arrival, date) })),
    source: 'pareto',
  };
}

/** One line of the trip as the screen writes it: words are keys for the translator. */
export interface LegRow {
  time: string;
  /** Translator key and its values: "Bus 404 to Echallens, gare", "Walk to Lausanne HQ". */
  title: { key: string; params: Record<string, string | number> };
  /** "13 min · platform A · low occupancy" as parts. */
  details: { key: string; params?: Record<string, string | number> }[];
  delay: number;
  cancelled: boolean;
  /** Colour group of the dot: transit, street, or arrival. */
  tone: 'transit' | 'street' | 'end';
}

const TRANSIT = new Set(['rail', 'bus', 'tram', 'metro', 'boat', 'funicular', 'cableway']);

/** Paths names a coordinate end "START" or "END": the screen says home and the site instead. */
const RAW_END = /^(start|end|)$/i;
export function placeName(name: string | undefined, fallback: string | undefined): string {
  return name && !RAW_END.test(name.trim()) ? name : (fallback ?? name ?? '');
}

export function legRows(trip: ShownTrip, arriveBy?: string, names: { home?: string; site?: string } = {}): LegRow[] {
  const n = trip.legs.length;
  const rows: LegRow[] = trip.legs.map((l0, i) => {
    // Only the ends of the trip can be raw coordinates: the last stop is the site, the first start is home.
    const l = { ...l0, to: { ...l0.to, name: placeName(l0.to.name, i === n - 1 ? names.site : names.home) } };
    const transit = TRANSIT.has(l.mode);
    const details: LegRow['details'] = [{ key: 'm.leg.min', params: { n: l.durationMin } }];
    if (!transit && l.distanceM && l.mode !== 'walk') details.push({ key: 'm.leg.km', params: { n: Math.round(l.distanceM / 100) / 10 } });
    if (l.from.platform) details.push({ key: 'm.leg.platform', params: { p: l.from.platform } });
    if (l.occupancy) details.push({ key: `m.leg.occ.${l.occupancy}` });
    const title: LegRow['title'] = transit ? { key: 'm.leg.ride', params: { line: l.line?.name ?? '', mode: l.mode, to: l.to.name } } : { key: `m.leg.${l.mode === 'car' ? 'drive' : l.mode === 'walk' ? 'walk' : 'cycle'}`, params: { to: l.to.name } };
    return {
      time: clock(l.departure),
      title,
      details,
      // A late vehicle; the walk after it simply starts later.
      delay: transit ? delayMin(l) : 0,
      cancelled: !!l.cancelled,
      tone: transit ? 'transit' : 'street',
    };
  });
  const last = trip.legs[trip.legs.length - 1];
  rows.push({
    time: clock(trip.arrival),
    title: { key: 'm.leg.arrive', params: { to: placeName(last?.to.name, names.site) } },
    details: arriveBy ? [{ key: 'm.leg.neededBy', params: { time: arriveBy } }] : [],
    delay: 0,
    cancelled: false,
    tone: 'end',
  });
  return rows;
}

/**
 * The sentence under the trip: whether this way matches what the person holds that day, and what
 * it costs then. Keys for the translator.
 */
export function matchNote(mode: HomeMode, day: Pick<HomeDay, 'holding' | 'chips'>): { key: string; params: Record<string, string | number> } {
  const held = heldMode(day.holding);
  const chip = day.chips.find((c) => c.mode === mode);
  const price = chip?.priceChf;
  const h = day.holding;
  if (mode === held) {
    if (h.kind === 'space') return h.space ? { key: 'm.note.space', params: { space: h.space } } : { key: 'm.note.spaceNoNumber', params: {} };
    if (h.kind === 'booking') return h.space ? { key: 'm.note.booking', params: { space: h.space } } : { key: 'm.note.bookingNoNumber', params: {} };
    if (h.kind === 'requested') return { key: 'm.note.requested', params: {} };
    if (h.kind === 'waitlisted') return { key: 'm.note.waitlisted', params: {} };
    if (h.kind === 'released') return { key: 'm.note.released', params: {} };
    if (h.kind === 'ptSubsidy') return { key: 'm.note.ptSubsidy', params: {} };
    return { key: 'm.note.none', params: {} };
  }
  if (mode === 'car') {
    if (h.kind === 'released') return { key: 'm.note.carReleased', params: { chf: price ?? 8 } };
    return { key: 'm.note.carNone', params: { chf: price ?? 8 } };
  }
  if (mode === 'pt') return { key: h.kind === 'space' ? 'm.note.ptWithSpace' : 'm.note.pt', params: {} };
  if (mode === 'parkRide') return price != null ? { key: 'm.note.parkRide', params: { chf: price } } : { key: 'm.note.parkRideNoPrice', params: {} };
  return { key: 'm.note.bike', params: {} };
}

// ---------------------------------------------------------------------------------------------
// Links to the full planner and the yearly comparison
// ---------------------------------------------------------------------------------------------

export interface End {
  lat: number;
  lon: number;
  name: string;
}

const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
export const PATHS_URL = env.VITE_PATHS_URL ?? 'https://paths.pathworkstech.ch';
export const PARETO_URL = env.VITE_PARETO_URL ?? 'https://pareto.pathworkstech.ch';

/** A place as Paths writes it in its address: "46.64870,6.64070~Home~a" (apps/paths/src/lib/url.ts). */
const pathsPlace = (p: End) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}~${p.name.replace(/~/g, '-')}~a`;

/** Paths with the same trip asked: from home to the site, arriving by the time, by car to a P+R when asked. */
export function pathsHref(lang: string, from: End, to: End, date: string, arriveBy: string, mode: HomeMode, base = PATHS_URL): string {
  const q = new URLSearchParams({ from: pathsPlace(from), to: pathsPlace(to), t: `${date}T${arriveBy}`, arr: '1' });
  if (mode === 'parkRide') q.set('o', 'by-car');
  if (mode === 'ebike' || mode === 'bike') q.set('o', 'by-bike');
  const s = q.toString().replace(/%2C/g, ',').replace(/%7E/g, '~').replace(/%3A/g, ':');
  return `${base}/${lang}/#${s}`;
}

/** Pareto's yearly comparison for the same commute (apps/paths/src/lib/route.ts paretoTripHref). */
export function paretoHref(lang: string, from: End, to: End, window: { from: string; to: string }, base = PARETO_URL, weekdays: string[] = []): string {
  const place = (p: End) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)},${p.name}`;
  const q = new URLSearchParams({ h: place(from), w: place(to), a: `${window.from.replace(':', '')}-${window.to.replace(':', '')}` });
  // Working days as Pareto reads them (d=1-7, Monday first, apps/web/src/lib/state.ts).
  const days = weekdays.map((d) => ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(d) + 1).filter((n) => n > 0).sort().join('');
  if (days) q.set('d', days);
  return `${base}/${lang}/?${q}`;
}

// ---------------------------------------------------------------------------------------------
// What the person holds that day, in words (T4)
// ---------------------------------------------------------------------------------------------

export interface HoldLine {
  key: string;
  params: Record<string, string | number>;
  /** Values that are days (YYYY-MM-DD), written by the screen as {d0}, {d1}. */
  dates?: string[];
}

export interface HoldingText {
  main: HoldLine;
  /** Smaller lines under it: until when, what it brings, what happens next. */
  sub: HoldLine[];
  /** Pill: the holding's kind. */
  pill: DayHolding['kind'];
  strong: boolean;
}

/** What the home sentences read from the company configuration (C1). */
export type HoldSettings = Pick<CompanyConfig, 'dailyRoundAt' | 'leftoversUntil' | 'releaseCredit'> & Partial<Pick<CompanyConfig, 'workdays' | 'holidayCalendar'>>;

/** The working day before a date: the company calendar (holidays too) when known, else weekends skipped. */
const dayBefore = (date: string, s?: HoldSettings): string => {
  if (s?.workdays && s.holidayCalendar) return workCalendar({ workdays: s.workdays, holidayCalendar: s.holidayCalendar }).previous(date);
  let ms = Date.parse(`${date}T12:00:00Z`) - 86400000;
  while ([0, 6].includes(new Date(ms).getUTCDay())) ms -= 86400000;
  return new Date(ms).toISOString().slice(0, 10);
};

/**
 * One current sentence for the day: the space, the booking (and its number), a release (until when
 * it can be taken back, the credit), a day asked and when it is decided, a place on the waitlist.
 */
export function holdingText(day: Pick<HomeDay, 'date' | 'holding' | 'actions'>, today: string, s: HoldSettings, carPark: string, cpName: (id: string) => string = (id) => id): HoldingText {
  const h = day.holding;
  const strong = h.kind === 'space' || h.kind === 'booking';
  const base = { pill: h.kind, strong };
  switch (h.kind) {
    case 'space':
      return { ...base, main: h.space ? { key: 'm.hold.space', params: { space: h.space, carPark } } : { key: 'm.hold.spaceNoNumber', params: { carPark } }, sub: [] };
    case 'booking':
      return { ...base, main: h.space ? { key: 'm.hold.booking', params: { space: h.space, carPark } } : { key: 'm.hold.bookingNoNumber', params: { carPark } }, sub: [...(h.byDesk ? [{ key: 'm.hold.byDeskBooking', params: {} }] : []), { key: 'm.hold.bookingSub', params: {} }] };
    case 'released': {
      // R4 (T-05): released for a day at another site: that day is what the card is about.
      const aw = h.away;
      if (aw) {
        const names = { away: cpName(aw.carParkId), home: cpName(aw.homeCarParkId) };
        if (aw.state === 'granted')
          return { pill: 'booking', strong: true, main: aw.space ? { key: 'm.r4.away.grantedSpace', params: { ...names, space: aw.space } } : { key: 'm.r4.away.granted', params: names }, sub: [{ key: s.releaseCredit.onlyWhenRebooked ? 'm.r4.away.creditIfRebooked' : 'm.r4.away.credit', params: { ...names, chf: s.releaseCredit.chf } }] };
        const at = aw.decidedAt ? local(aw.decidedAt) : '';
        const main: HoldLine = aw.state === 'waitlisted' || !at ? { key: 'm.r4.away.waitlisted', params: names } : { key: 'm.r4.away.requested', params: { ...names, time: at.slice(11, 16) }, dates: [at.slice(0, 10)] };
        return { pill: aw.state === 'waitlisted' ? 'waitlisted' : 'requested', strong: false, main, sub: [{ key: 'm.r4.away.held', params: names }] };
      }
      const credit: HoldLine = { key: s.releaseCredit.onlyWhenRebooked ? 'm.hold.creditIfRebooked' : 'm.hold.credit', params: { chf: s.releaseCredit.chf } };
      const canTakeBack = day.actions.includes('undoRelease');
      const until: HoldLine = day.date <= today ? { key: 'm.hold.takeBackToday', params: { time: s.leftoversUntil } } : { key: 'm.hold.takeBackUntil', params: { time: s.dailyRoundAt }, dates: [dayBefore(day.date, s)] };
      const desk: HoldLine[] = h.byDesk ? [{ key: 'm.hold.byDeskReleased', params: {} }] : [];
      return { ...base, main: { key: canTakeBack ? 'm.hold.releasedBefore' : 'm.hold.releasedAfter', params: {} }, sub: [...desk, ...(canTakeBack ? [until, credit] : [credit])] };
    }
    case 'suspended': {
      // U2/U5 (B2): a leave suspends the permit: no space, no fee, back the day after `until`.
      return { ...base, main: { key: 'm.hold.suspended', params: {}, dates: [h.until] }, sub: h.reason ? [{ key: 'm.hold.suspendedWhy', params: { reason: h.reason } }] : [] };
    }
    case 'requested': {
      const at = local(h.decidedAt);
      return { ...base, main: { key: 'm.hold.requested', params: { carPark, time: at.slice(11, 16) }, dates: [at.slice(0, 10)] }, sub: [{ key: 'm.hold.requestedSub', params: {} }] };
    }
    case 'waitlisted':
      return { ...base, main: h.position ? { key: 'm.hold.waitlisted', params: { n: h.position, carPark } } : { key: 'm.hold.waitlistedNoPos', params: { carPark } }, sub: [{ key: 'm.hold.waitlistedSub', params: {} }] };
    case 'ptSubsidy':
      return { ...base, main: { key: 'm.hold.ptSubsidy', params: {} }, sub: [] };
    default:
      return { ...base, main: { key: 'm.hold.none', params: {} }, sub: [] };
  }
}
