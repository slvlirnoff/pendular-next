/**
 * P1 (D0): desk search (M1) and the person page (M2, screen A13), built from plain data so the
 * API (apps/parking-api/src/routes/people.ts) and the fixture API answer the same. Words go out as
 * keys (`person.*`, `search.*`); the desk translates them (apps/parking-desk/src/i18n/p1.ts).
 */
import type { CommuteMode, CommuteRecord } from '../fixtures.js';
import { zonesOfRecord, type ZoneLookup } from '../paretoOptions.js';
import { grantActionsOf, grantDateRanges } from '../engine/grantActions.js';
import { isPeriodGrant } from '../engine/grantModel.js';
import { priceOn } from '../offerVersions.js';
import { ptCarRatioOf } from '../engine/rules.js';
import type {
  AddressChangeRequest,
  Booking,
  Contact,
  DeskThreadMessage,
  Employee,
  EmployeeId,
  Grant,
  Incident,
  IsoDate,
  IsoDateTime,
  LedgerLine,
  Notification,
  Offer,
  ParkingRequest,
  Release,
  RequestMessage,
  Round,
  TextRef,
} from '../types.js';
import type { GateRow, QuotaStatus } from './dto.js';
import type { FleetVehicle } from '../fleet/types.js';
import type { LastContact, PersonAction, PersonCommute, PersonHistory, PersonHistoryItem, PersonHistoryKind, PersonHit, PersonHolding, PersonView, PersonWaiting, RequestHit, SearchResult, SpaceHit, VehicleHit } from './daily.js';

/** Everything the builders read. Collections a later task fills (contacts, thread…) may be empty. */
export interface PersonSource {
  today: IsoDate;
  employees: Employee[];
  sites: { id: string; name: string }[];
  carParks: { id: string; name: string }[];
  /** The offer as of a request's or grant's version; undefined when it is gone. */
  offerOf: (x: { offerId: string; offerVersion?: number }) => Offer | undefined;
  requests: ParkingRequest[];
  grants: Grant[];
  bookings: Booking[];
  releases: Release[];
  rounds: Round[];
  messages: RequestMessage[];
  contacts?: Contact[];
  deskThread?: DeskThreadMessage[];
  incidents?: Incident[];
  notifications?: Notification[];
  /** Run 4: address changes (moves, corrections), for the history: who asked, from what to what, who decided. */
  addressChanges?: AddressChangeRequest[];
  commuteOf: (e: Employee) => CommuteRecord | undefined;
  /** Zone count and pass price by home hectare, for records recorded without Pareto's zones (paretoOptions.ts). */
  hectareZones?: (siteId: string) => ZoneLookup | undefined;
  /** Ledger lines of one month (all people; the builders pick the person's). */
  ledger: (month: string) => LedgerLine[];
  /** Today's gate rows of a car park (permits, bookings, visitors). */
  gate: (carParkId: string, date: IsoDate) => GateRow[];
  /** The occasional-days quota of the month, when the person has one. */
  quota: (e: Employee, month: string) => QuotaStatus | undefined;
  /** Modules (14 Dec): false when the company runs no parking (no request, booking, release, visitor or grant to start). Absent = on. */
  parking?: boolean;
}

const nameOf = (e: Employee) => `${e.firstName} ${e.lastName}`;
const named = (o: Offer | undefined, id: string) => ({ id, name: o?.name ?? { fr: id, en: id } });
const runsOn = (g: Grant, on: IsoDate) => g.from <= on && on <= (g.endedOn ?? g.to);
const LIVE = new Set(['submitted', 'needsCheck', 'waitlisted', 'draft']);
const PERMIT_KINDS = new Set(['permit', 'carpoolPermit']);

/** Lower case, no accents, no spaces, dots or dashes: "VD 123-456" and "vd123456" are the same. */
export function searchKey(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[\s.\-/_()]+/g, '');
}
/** Words, lower case, no accents: for names ("roch" finds Rochat, "camille r" finds Camille Rochat). */
const words = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[\s\-']+/)
    .filter(Boolean);

/** The plates a person declared: K0 vehicles first, then the older `declared.plates`. */
export function platesOf(e: Employee): string[] {
  return [...new Set([...(e.vehicles ?? []).map((v) => v.plate), ...(e.declared.plates ?? [])].filter(Boolean))];
}

/** Grants the person holds today, permits first. */
export function holdsOn(src: PersonSource, id: EmployeeId, on: IsoDate): Grant[] {
  const order = (g: Grant) => (PERMIT_KINDS.has(g.kind) ? 0 : 1);
  // Days, visitor days and extra quota show as the month's days, not as a held benefit (grant model).
  return src.grants.filter((g) => g.employeeId === id && isPeriodGrant(g) && runsOn(g, on)).sort((a, b) => order(a) - order(b));
}

/** Is the request still waiting for something: live status, or an appeal not answered yet. */
export function isWaiting(r: ParkingRequest, today: IsoDate): boolean {
  if (r.appeal && !r.appeal.outcome) return true;
  if (!LIVE.has(r.status) || r.status === 'draft') return false;
  // A day already gone is not waited for any more.
  if (r.dates?.length && r.dates.every((d) => d < today)) return false;
  return true;
}

/** Waitlist place (1 first): the request's own waitlist placement, else its rank among those its round still keeps waiting. */
export function waitlistPlace(r: ParkingRequest, src: Pick<PersonSource, 'rounds' | 'requests' | 'bookings'>): number | undefined {
  if (r.placement && r.placement.tierId === null && !r.placement.granted) return r.placement.rank;
  const own = src.bookings.find((b) => b.requestId === r.id && b.status === 'waitlisted')?.waitlistPosition;
  if (own) return own;
  if (r.status !== 'waitlisted' || !r.roundId) return undefined;
  const round = src.rounds.find((x) => x.id === r.roundId);
  const status = new Map(src.requests.map((x) => [x.id, x.status]));
  const order = [...(round?.result?.waitlist ?? []), ...(round?.result?.late ?? [])].map((p) => p.requestId).filter((id) => status.get(id) === 'waitlisted');
  const ix = order.indexOf(r.id);
  return ix >= 0 ? ix + 1 : undefined;
}

/** One line per thing waited for (keys `person.wait.*`), with place, due date and next date. */
export function waitingOf(src: PersonSource, r: ParkingRequest): PersonWaiting {
  const offer = src.offerOf(r);
  const round = r.roundId ? src.rounds.find((x) => x.id === r.roundId) : undefined;
  const place = waitlistPlace(r, src);
  const appeal = !!r.appeal && !r.appeal.outcome;
  const waitingOn: PersonWaiting['waitingOn'] = r.waitingOn ?? (appeal || r.inbox.length ? 'desk' : null);
  const roundWaits = !!round && round.status !== 'published' && !appeal && r.status === 'submitted';
  const nextAt = roundWaits ? (round!.status === 'open' ? round!.runsAt : undefined) : undefined;
  const params: Record<string, string | number> = { id: r.id };
  if (place) params.place = place;
  if (r.dueOn) params.dueOn = r.dueOn;
  if (r.dates?.length) params.days = r.dates.length === 1 ? r.dates[0]! : `${r.dates[0]} – ${r.dates[r.dates.length - 1]}`;
  if (nextAt) params.at = nextAt;
  let kind: string;
  if (appeal) kind = r.dueOn ? 'appealDue' : 'appeal';
  else if (r.waitingOn === 'employee') kind = 'onEmployee';
  else if (r.status === 'waitlisted') kind = place ? 'waitlist' : 'waitlistNoPlace';
  else if (roundWaits && round!.kind === 'daily') kind = nextAt ? 'dailyRound' : 'dailyRan';
  // Run 4 (Daniel): a request made after the round closed is not ranked; it goes to the end of the waitlist.
  else if (roundWaits && round!.status !== 'open' && round!.kind !== 'daily' && !r.countsOnTime && (!!r.late || Date.parse(r.createdAt) > Date.parse(round!.closesAt))) kind = 'roundLate';
  else if (roundWaits) kind = round!.status === 'open' ? 'round' : 'roundResults';
  else if (r.inbox.length || r.status === 'needsCheck') kind = r.dueOn ? 'deskDue' : 'desk';
  else kind = 'pending';
  return {
    request: r,
    offer: named(offer, r.offerId),
    line: { key: `person.wait.${kind}`, params, fallback: `${r.id} ${kind}` },
    ...(place ? { place } : {}),
    ...(r.dueOn ? { dueOn: r.dueOn } : {}),
    ...(nextAt ? { nextAt } : {}),
    waitingOn,
  };
}

/** What a grant gives, in one line (keys `person.hold.*`). */
export function holdingLine(src: PersonSource, g: Grant): TextRef {
  const offer = src.offerOf(g);
  const cp = g.carParkId ? (src.carParks.find((c) => c.id === g.carParkId)?.name ?? g.carParkId) : '';
  const params: Record<string, string | number> = { from: g.from, to: g.endedOn ?? g.to };
  if (cp) params.carPark = cp;
  if (g.space) params.space = g.space;
  if (g.plate) params.plate = g.plate;
  // U8 (Q1): the price on the day (a rise for holders may have started).
  const price = priceOn(g, src.today > g.from ? src.today : g.from);
  if (price !== undefined) params.chf = price;
  if (g.subsidyChf !== undefined) params.chf = g.subsidyChf;
  let kind: string;
  if (g.kind === 'carpoolPermit') kind = g.crewRole === 'passenger' ? 'passenger' : 'carpool';
  else if (g.kind === 'permit') kind = g.space ? 'permitSpace' : 'permit';
  else if (g.kind === 'subsidy') kind = offer?.type === 'bikeSubsidy' ? 'bikeSubsidy' : 'ptSubsidy';
  else if (g.kind === 'budget') kind = 'budget';
  else kind = 'other';
  return { key: `person.hold.${kind}`, params, fallback: `${offer?.name.en ?? g.offerId} ${g.from} – ${params.to}` };
}

/** The one-line answer to "where do I stand?" (keys `person.answer.*`): what is held today, how many things wait, the best waitlist place. */
export function answerOf(src: PersonSource, e: Employee, holds: Grant[], waits: PersonWaiting[]): TextRef {
  const g = holds[0];
  const offer = g ? src.offerOf(g) : undefined;
  const kind = !g
    ? 'none'
    : g.kind === 'carpoolPermit'
      ? g.crewRole === 'passenger'
        ? 'passenger'
        : 'carpool'
      : g.kind === 'permit'
        ? 'permit'
        : g.kind === 'budget'
          ? 'budget'
          : offer?.type === 'bikeSubsidy'
            ? 'bikeSubsidy'
            : 'ptSubsidy';
  const places = waits.map((w) => w.place).filter((p): p is number => !!p);
  const params: Record<string, string | number> = {
    name: e.firstName,
    waits: waits.length,
    place: places.length ? Math.min(...places) : 0,
  };
  if (g?.carParkId) params.carPark = src.carParks.find((c) => c.id === g.carParkId)?.name ?? g.carParkId;
  if (g?.space) params.space = g.space;
  return { key: `person.answer.${kind}`, params, fallback: `${nameOf(e)}: ${kind}, ${waits.length} waiting` };
}

/** What the desk can do for the person now (M2 "Do for …"); P2 and P3 make them work. */
export function personActions(e: Employee, holds: Grant[], today: IsoDate, coming: Grant[] = [], parking = true): PersonAction[] {
  if (e.employment?.to && e.employment.to < today) return ['logContact', 'message'];
  // Parking off: what is held can still be suspended or ended; nothing new starts.
  if (!parking) return ['logContact', 'message', 'changeAddress', ...(holds.length || coming.length ? (['suspend', 'end'] as const) : [])];
  const permit = holds.some((g) => PERMIT_KINDS.has(g.kind) && g.crewRole !== 'passenger');
  const out: PersonAction[] = ['logContact', 'message', 'newRequest', 'book'];
  if (permit) out.push('release');
  out.push('visitor', 'grant', 'changeVehicle', 'changeAddress');
  if (holds.length || coming.length) out.push('suspend', 'end');
  return out;
}

/** The last call, e-mail or message, either way. */
export function lastContactOf(src: PersonSource, id: EmployeeId): LastContact | undefined {
  const reqIds = new Set(src.requests.filter((r) => r.employeeId === id).map((r) => r.id));
  const all: LastContact[] = [
    ...(src.contacts ?? []).filter((c) => c.employeeId === id).map((c): LastContact => ({ at: c.at, channel: c.channel, direction: c.direction, by: c.by, excerpt: c.summary.slice(0, 140) })),
    ...src.messages.filter((m) => reqIds.has(m.requestId)).map((m): LastContact => ({ at: m.at, channel: 'message', direction: m.from === 'desk' ? 'out' : 'in', by: m.by, excerpt: m.body.slice(0, 140) })),
    ...(src.deskThread ?? []).filter((m) => m.employeeId === id).map((m): LastContact => ({ at: m.at, channel: 'thread', direction: m.from === 'desk' ? 'out' : 'in', by: m.by, excerpt: m.body.slice(0, 140) })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return all[0];
}

/** Messages from the person the desk has not read: request messages and the desk thread. */
export function unreadOf(src: PersonSource, id: EmployeeId): number {
  const reqIds = new Set(src.requests.filter((r) => r.employeeId === id).map((r) => r.id));
  return src.messages.filter((m) => reqIds.has(m.requestId) && m.from === 'employee' && !m.readAt).length + (src.deskThread ?? []).filter((m) => m.employeeId === id && m.from === 'employee' && !m.readAt).length;
}

const monthsOf = (year: number, upTo: string) => Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter((m) => m <= upTo);

/** GET /api/desk/people/:id. */
export function personView(src: PersonSource, e: Employee): PersonView {
  const today = src.today;
  const holds = holdsOn(src, e.id, today);
  const mine = src.requests.filter((r) => r.employeeId === e.id);
  const waits = mine
    .filter((r) => isWaiting(r, today))
    .map((r) => waitingOf(src, r))
    .sort((a, b) => (a.dueOn ?? a.nextAt ?? '9').localeCompare(b.dueOn ?? b.nextAt ?? '9') || a.request.id.localeCompare(b.request.id));
  const month = today.slice(0, 7);
  const quota = src.quota(e, month);
  const holding = (g: Grant): PersonHolding => ({ grant: g, offer: named(src.offerOf(g), g.offerId), line: holdingLine(src, g), actions: grantActionsOf(g, today), dates: grantDateRanges(g, today, src.grants) });
  const holdings: PersonHolding[] = holds.map(holding);
  // U2: grants that start later, with the same actions (mark a condition met, change terms before the start).
  const coming: PersonHolding[] = comingOf(src, e.id, today).map(holding);
  const r = src.commuteOf(e);
  const year = Number(today.slice(0, 4));
  // The payroll's own lines (R4: one set of numbers): what was paid and received, and the occasional days charged.
  let paid = 0;
  let received = 0;
  let occasionalDays = 0;
  for (const m of monthsOf(year, month)) {
    for (const l of src.ledger(m)) {
      if (l.employeeId !== e.id) continue;
      if (l.chf > 0) paid += l.chf;
      else received -= l.chf;
      if (l.kind === 'occasionalFee') occasionalDays++;
    }
  }
  const last = lastContactOf(src, e.id);
  const unread = unreadOf(src, e.id);
  return {
    employee: e,
    site: { id: e.siteId, name: src.sites.find((s) => s.id === e.siteId)?.name ?? e.siteId },
    answer: answerOf(src, e, holds, waits),
    holds: holdings,
    coming,
    waits,
    commute: r
      ? personCommute(e, r, src.hectareZones?.(r.siteId))
      : e.home.quality === 'failed'
        ? { quality: 'failed', segment: null, ptMin: null, carMin: null, ptCarRatio: null }
        : null,
    vehicles: e.vehicles?.length ? e.vehicles : (e.declared.plates ?? []).map((plate) => ({ plate, kind: 'car' as const })),
    year: { year, paidChf: Math.round(paid * 100) / 100, receivedChf: Math.round(received * 100) / 100, occasionalDays },
    ...(quota ? { quota } : {}),
    ...(last ? { lastContact: last } : {}),
    unread,
    actions: personActions(e, holds, today, coming.map((c) => c.grant), src.parking !== false),
  };
}

/** Order of the yearly comparison lines on the person page: what they do now first, then the alternatives. */
const YEARLY_ORDER: CommuteMode[] = ['car', 'pt', 'parkRail', 'ebike', 'bike', 'walk'];

/** The Commute card: times, Pareto's yearly comparison, the PT zones and the P+Rail options. */
export function personCommute(e: Pick<Employee, 'home'>, r: CommuteRecord, zoneLookup?: ZoneLookup): PersonCommute {
  const yearly = YEARLY_ORDER.flatMap((mode) => {
    const m = r.modes[mode];
    return m && m.yearlyChf > 0 ? [{ mode, minutes: m.minutes, yearlyChf: m.yearlyChf, co2KgPerYear: m.co2KgPerYear }] : [];
  });
  const zones = r.modes.pt ? zonesOfRecord(r, zoneLookup) : null;
  const parkRails = r.parkRails?.length
    ? r.parkRails.map((p) => ({ station: p.station, driveMin: p.driveMin, minutes: p.minutes, yearlyChf: p.yearlyChf, ...(p.zones ? { zones: p.zones } : {}) }))
    : r.parkRail && r.modes.parkRail
      ? [{ station: r.parkRail.station, driveMin: r.parkRail.driveMin, minutes: r.modes.parkRail.minutes, yearlyChf: r.modes.parkRail.yearlyChf }]
      : [];
  return {
    quality: e.home.quality,
    segment: r.segment ?? null,
    ptMin: r.modes.pt?.minutes ?? null,
    carMin: r.modes.car?.minutes ?? null,
    ptCarRatio: ptCarRatioOf(r),
    ...(r.firstPtArrival ? { firstPtArrival: r.firstPtArrival } : {}),
    ...(r.ptHome !== undefined && !(r.ptHome === null && r.modes.walk) ? { ptHome: r.ptHome } : {}),
    ...(yearly.length ? { yearly } : {}),
    ...(zones ? { zones } : {}),
    ...(parkRails.length ? { parkRails } : {}),
  };
}

/** U2: grants of the person that start after a date (and do run), first to start first. */
export function comingOf(src: Pick<PersonSource, 'grants'>, id: EmployeeId, on: IsoDate): Grant[] {
  return src.grants.filter((g) => g.employeeId === id && g.from > on && (g.endedOn ?? g.to) >= g.from).sort((a, b) => a.from.localeCompare(b.from) || a.id.localeCompare(b.id));
}

// --- history ----------------------------------------------------------------------------------

/** Month end at noon, local: when a payroll line shows on the timeline. */
const monthEnd = (m: string) => {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return `${m}-${String(last).padStart(2, '0')}T12:00:00`;
};

const EVENT_KIND: Partial<Record<string, PersonHistoryKind>> = { decided: 'decision', placed: 'decision', statusChanged: 'decision' };

/** Every line of the person's history, newest first (no paging). */
export function historyItems(src: PersonSource, e: Employee): PersonHistoryItem[] {
  const out: PersonHistoryItem[] = [];
  const mine = src.requests.filter((r) => r.employeeId === e.id);
  for (const r of mine) {
    const offer = named(src.offerOf(r), r.offerId);
    for (const h of r.history) {
      const kind = EVENT_KIND[h.kind] ?? 'request';
      out.push({ at: h.at, kind, text: { key: `person.hist.${h.action ? `act.${h.action}` : h.kind}`, params: { id: r.id }, fallback: h.text ?? h.kind }, by: h.by, requestId: r.id, offer, event: h });
    }
    if (!r.history.length) out.push({ at: r.createdAt, kind: 'request', text: { key: 'person.hist.created', params: { id: r.id }, fallback: `Request ${r.id}` }, by: e.id, requestId: r.id, offer });
  }
  // Run 4 (Claire): an address change shows who asked it, the old and new address, and who decided.
  const line = (h: { address: string; postcode: string; town: string }) => [h.address, `${h.postcode} ${h.town}`.trim()].filter(Boolean).join(', ');
  for (const a of src.addressChanges ?? []) {
    if (a.employeeId !== e.id) continue;
    const kind = a.kind ?? 'move';
    const params = { from: line(a.current), to: line(a.requested), date: a.effectiveOn };
    const asker = !a.origin || a.origin === 'employee' || a.origin === 'ask' || a.origin === 'appeal' ? e.id : a.origin === 'upload' ? 'system' : (a.decidedBy ?? 'system');
    out.push({ at: a.createdAt, kind: 'address', text: { key: `person.hist.address.${kind}.${a.origin ?? 'employee'}`, params, fallback: `Address ${kind} asked: ${params.from} → ${params.to}` }, by: asker });
    if (a.decidedAt && (a.status === 'approved' || a.status === 'refused'))
      out.push({ at: a.decidedAt, kind: 'address', text: { key: `person.hist.address.${a.status}`, params, fallback: `Address change ${a.status}: ${params.from} → ${params.to}` }, by: a.decidedBy ?? 'system' });
  }
  const reqIds = new Map(mine.map((r) => [r.id, r]));
  for (const m of src.messages) {
    const r = reqIds.get(m.requestId);
    if (!r) continue;
    out.push({ at: m.at, kind: 'message', text: { key: `person.hist.message.${m.from}`, params: { id: r.id, excerpt: m.body.slice(0, 200) }, fallback: m.body }, by: m.by, requestId: r.id, offer: named(src.offerOf(r), r.offerId) });
  }
  for (const c of src.contacts ?? []) {
    if (c.employeeId !== e.id) continue;
    out.push({ at: c.at, kind: 'contact', text: { key: `person.hist.contact.${c.channel}`, params: { direction: c.direction, excerpt: c.summary.slice(0, 300) }, fallback: c.summary }, by: c.by, contactId: c.id });
  }
  for (const m of src.deskThread ?? []) {
    if (m.employeeId !== e.id) continue;
    out.push({ at: m.at, kind: 'thread', text: { key: `person.hist.thread.${m.from}`, params: { excerpt: m.body.slice(0, 200) }, fallback: m.body }, by: m.by });
  }
  for (const i of src.incidents ?? []) {
    if (i.employeeId !== e.id) continue;
    out.push({ at: i.at, kind: 'incident', text: { key: `person.hist.incident.${i.kind}`, params: { plate: i.plate, excerpt: i.text.slice(0, 200) }, fallback: i.text }, by: i.by });
  }
  for (const n of src.notifications ?? []) {
    if (n.employeeId !== e.id) continue;
    out.push({ at: n.at, kind: 'notification', text: { key: 'person.hist.notification', fallback: n.title.en ?? n.title.fr }, sentence: n.title, by: 'system', ...(n.requestId ? { requestId: n.requestId } : {}), ...(n.grantId ? { grantId: n.grantId } : {}) });
  }
  for (const g of src.grants) {
    if (g.employeeId !== e.id) continue;
    for (const c of g.changes ?? []) out.push({ at: c.at, kind: 'grant', text: c.text, by: c.by, grantId: g.id, offer: named(src.offerOf(g), g.offerId) });
  }
  // Payroll: one line per month and kind, this year and last, up to this month.
  const year = Number(src.today.slice(0, 4));
  const month = src.today.slice(0, 7);
  for (const m of [...monthsOf(year - 1, month), ...monthsOf(year, month)]) {
    const byKind = new Map<string, { chf: number; n: number }>();
    for (const l of src.ledger(m)) {
      if (l.employeeId !== e.id || l.correctionOf) continue;
      const x = byKind.get(l.kind) ?? { chf: 0, n: 0 };
      x.chf += l.chf;
      x.n += 1;
      byKind.set(l.kind, x);
    }
    for (const [kind, x] of byKind) {
      if (!x.chf) continue;
      // The month still running shows at today, not at its end in the future.
      const at = monthEnd(m).slice(0, 10) > src.today ? `${src.today}T00:00:00` : monthEnd(m);
      out.push({ at, kind: 'payment', text: { key: `person.hist.payment.${kind}`, params: { chf: Math.round(Math.abs(x.chf) * 100) / 100, n: x.n, month: m }, fallback: `${m} ${kind} CHF ${x.chf}` }, by: 'system', month: m });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

/** GET /api/desk/people/:id/history: `kind` is one kind or several, comma-separated; `before` pages back. */
export function personHistory(src: PersonSource, e: Employee, q: { kind?: string | null; before?: string | null; limit?: number | null }): PersonHistory {
  const kinds = q.kind ? new Set(q.kind.split(',').map((k) => k.trim()).filter(Boolean)) : null;
  const limit = Math.min(200, Math.max(1, Number(q.limit) || 50));
  const all = historyItems(src, e).filter((i) => (!kinds || kinds.has(i.kind)) && (!q.before || i.at < q.before));
  const items = all.slice(0, limit);
  return { employeeId: e.id, items, ...(all.length > limit ? { next: items[items.length - 1]!.at } : {}) };
}

// --- search -----------------------------------------------------------------------------------

/** GET /api/desk/search: people by name, e-mail, id or plate; requests by id (and the top people's open ones); spaces on today's gate list. */
export function search(src: PersonSource, rawQ: string, limitIn?: number | null, fleetVehicles?: readonly FleetVehicle[]): SearchResult {
  const q = rawQ.trim();
  const limit = Math.min(50, Math.max(1, Number(limitIn) || 8));
  const empty: SearchResult = { q, people: [], requests: [], spaces: [] };
  const key = searchKey(q);
  if (key.length < 2) return empty;
  const qWords = words(q);

  // People, best first: exact id or plate, then e-mail, then names starting with the words, then names containing them.
  const scored: { e: Employee; matched: PersonHit['matched']; score: number }[] = [];
  for (const e of src.employees) {
    const plates = platesOf(e);
    const id = searchKey(e.id);
    const plateKeys = plates.map(searchKey);
    const nameWords = words(nameOf(e));
    const email = e.email.toLowerCase();
    let hit: { matched: PersonHit['matched']; score: number } | null = null;
    if (id === key || id.replace(/^e0*/, '') === key.replace(/^e0*/, '')) hit = { matched: 'id', score: 0 };
    else if (plateKeys.includes(key)) hit = { matched: 'plate', score: 0 };
    else if (key.length >= 3 && plateKeys.some((p) => p.includes(key)) && /\d/.test(key)) hit = { matched: 'plate', score: 2 };
    else if (q.includes('@') ? email.startsWith(q.toLowerCase()) : false) hit = { matched: 'email', score: 1 };
    // U11: whole words typed ("Ines", "Ines Bovet") rank before names that only start with them ("Inesa").
    else if (qWords.every((w) => nameWords.includes(w))) hit = { matched: 'name', score: qWords.length > 1 ? 1 : 2 };
    else if (qWords.every((w) => nameWords.some((n) => n.startsWith(w)))) hit = { matched: 'name', score: qWords.length > 1 ? 1.5 : 3 };
    else if (key.length >= 3 && searchKey(nameOf(e)).includes(key)) hit = { matched: 'name', score: 4 };
    else if (key.length >= 3 && email.split('@')[0]!.replace(/[.\-_]/g, '').includes(key)) hit = { matched: 'email', score: 5 };
    else if (key.length >= 4 && /\d/.test(key) && id.includes(key)) hit = { matched: 'id', score: 5 };
    if (hit) scored.push({ e, ...hit });
  }
  scored.sort((a, b) => a.score - b.score || a.e.lastName.localeCompare(b.e.lastName) || a.e.firstName.localeCompare(b.e.firstName));
  const people: PersonHit[] = scored.slice(0, limit).map(({ e, matched }) => {
    const holds = holdsOn(src, e.id, src.today);
    const waits = src.requests.filter((r) => r.employeeId === e.id && isWaiting(r, src.today)).map((r) => waitingOf(src, r));
    return { employeeId: e.id, name: nameOf(e), department: e.department, siteId: e.siteId, email: e.email, plates: platesOf(e), matched, line: answerOf(src, e, holds, waits) };
  });

  // Requests: an id typed ("R-00609", "609"), and what the first people found still wait for.
  const empById = new Map(src.employees.map((e) => [e.id, e]));
  const reqHits = new Map<string, RequestHit>();
  const reqHit = (r: ParkingRequest): RequestHit => {
    const e = empById.get(r.employeeId);
    const w = isWaiting(r, src.today) ? waitingOf(src, r) : null;
    return {
      requestId: r.id,
      employeeId: r.employeeId,
      name: e ? nameOf(e) : r.employeeId,
      offer: named(src.offerOf(r), r.offerId),
      status: r.status,
      ...(r.dueOn ? { dueOn: r.dueOn } : {}),
      line: w ? w.line : { key: `person.req.${r.status}`, params: { id: r.id }, fallback: r.status },
    };
  };
  if (/\d/.test(key) && key.length >= 3) {
    const digits = key.replace(/^r0*/, '');
    for (const r of src.requests) {
      const id = searchKey(r.id);
      if (id === key || (digits.length >= 3 && id.replace(/^r0*/, '') === digits)) reqHits.set(r.id, reqHit(r));
    }
  }
  for (const p of people.slice(0, 3)) {
    for (const r of src.requests.filter((x) => x.employeeId === p.employeeId && isWaiting(x, src.today))) {
      if (reqHits.size >= limit) break;
      reqHits.set(r.id, reqHit(r));
    }
  }
  // U3: the first person's decided requests too, newest first (a call about "my refusal" finds it by e-mail or name).
  if (people[0]) {
    const decided = src.requests
      .filter((x) => x.employeeId === people[0]!.employeeId && !isWaiting(x, src.today) && x.status !== 'draft')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 3);
    for (const r of decided) if (reqHits.size < limit) reqHits.set(r.id, reqHit(r));
  }

  // Spaces: "105", "-2/105", "105 (level -2)" → who parks there today.
  const spaces: SpaceHit[] = [];
  const spaceKeys = new Set([key, searchKey(q.split(/[\s(]/)[0] ?? '')]);
  if (/\d/.test(key)) {
    const known = new Map<string, { carParkId: string; space: string }>();
    for (const g of src.grants) if (g.space && g.carParkId && runsOn(g, src.today)) known.set(`${g.carParkId}|${g.space}`, { carParkId: g.carParkId, space: g.space });
    for (const b of src.bookings) if (b.space && b.date === src.today) known.set(`${b.carParkId}|${b.space}`, { carParkId: b.carParkId, space: b.space });
    const matches = [...known.values()].filter((s) => {
      const k = searchKey(s.space);
      const tail = searchKey(s.space.split('/').pop() ?? '');
      return spaceKeys.has(k) || spaceKeys.has(tail);
    });
    const gates = new Map<string, GateRow[]>();
    for (const s of matches.slice(0, limit)) {
      if (!gates.has(s.carParkId)) gates.set(s.carParkId, src.gate(s.carParkId, src.today));
      const row = gates.get(s.carParkId)!.find((r) => r.space === s.space);
      spaces.push({ carParkId: s.carParkId, space: s.space, date: src.today, holder: row ? { employeeId: row.employeeId, name: row.visitor ? `${row.visitor} (${row.name})` : row.name, why: row.why } : null });
    }
  }
  // R5 N-12: pool vehicles by plate ("VD 512 300", "512300") or name ("ID.3").
  const vehicles: VehicleHit[] = [];
  if (fleetVehicles) {
    const found: { v: FleetVehicle; score: number }[] = [];
    for (const v of fleetVehicles) {
      const plate = v.plate ? searchKey(v.plate) : '';
      const name = searchKey(v.name);
      let score = -1;
      if (plate && plate === key) score = 0;
      else if (plate && key.length >= 3 && /\d/.test(key) && plate.includes(key)) score = 1;
      else if (searchKey(v.id) === key) score = 0;
      else if (key.length >= 2 && name.includes(key)) score = 2;
      if (score >= 0) found.push({ v, score });
    }
    found.sort((a, b) => a.score - b.score || Number(a.v.status === 'retired') - Number(b.v.status === 'retired') || a.v.name.localeCompare(b.v.name));
    for (const { v } of found.slice(0, limit)) vehicles.push({ vehicleId: v.id, name: v.name, ...(v.plate ? { plate: v.plate } : {}), siteId: v.siteId, status: v.status });
  }
  return { q, people, requests: [...reqHits.values()].slice(0, limit), spaces, ...(fleetVehicles ? { vehicles } : {}) };
}

