/**
 * P9 (M10, screen E7): "Something changed?" and "Ask the desk", the rules both the parking API
 * (apps/parking-api/src/routes/thread.ts) and the fixture API follow, so they answer the same.
 * Plain data in, plain data out; the callers store what comes back.
 *
 * - The general thread with the desk follows T18's message rules (messages.ts) without a request:
 *   an employee message the desk has not answered waits on the desk; a desk message answers the
 *   employee's messages before it. The employee reads "Mobility desk", never the desk user (T14).
 * - Life events say where each change leads: moving (T8 address change), a new vehicle (K3
 *   vehicles; a permit's plate follows from tomorrow through P3's changeVehicle), a temporary need
 *   (the company's desk-reviewed one-off offers, e.g. temporary medical parking), a long leave
 *   (a suspension request the desk decides; granting runs P3's suspend), carpool (K2).
 * - A suspension request is a `ParkingRequest` of kind 'suspension': it never joins a round and
 *   never counts as asking for the offer again (`asksForOffer`).
 */
import type { DeskThreadMessage, Employee, EmployeeId, Grant, IsoDate, IsoDateTime, Localized, Offer, ParkingRequest, Proof, Vehicle } from '../types.js';
import { grantLastDay, plateOn } from '../engine/grantActions.js';
import { addDays } from '../engine/dates.js';
import { isPeriodGrant } from '../engine/grantModel.js';
import type { DeskThread, DeskThreadBody, LifeEventOption, SuspensionBody } from './daily.js';
import { DESK_AUTHOR, MAX_MESSAGE, type MessageSide } from './messages.js';
import type { News } from './notify.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TOPICS: NonNullable<DeskThreadMessage['topic']>[] = ['moving', 'newVehicle', 'temporaryNeed', 'longLeave', 'carpool', 'payment', 'other'];
const LIVE = new Set(['submitted', 'needsCheck', 'waitlisted', 'draft']);

/** A request asking for its offer (not a quota increase or a suspension of something held). */
export const asksForOffer = (r: Pick<ParkingRequest, 'kind'>): boolean => !r.kind || r.kind === 'offer';

// --- the thread ---------------------------------------------------------------------------------

/** Why a thread message cannot be written, or null. */
export function threadProblem(body: unknown, from: MessageSide): string | null {
  const b = body as Partial<DeskThreadBody> | undefined;
  if (!b || typeof b !== 'object') return 'A message needs a body';
  const text = typeof b.body === 'string' ? b.body.trim() : '';
  if (text.length > MAX_MESSAGE) return `At most ${MAX_MESSAGE} characters`;
  if (!text && !b.attachments?.length) return 'Write something';
  if (b.topic !== undefined && !TOPICS.includes(b.topic)) return `topic is one of ${TOPICS.join(', ')}`;
  if (from === 'desk' && b.attachments?.length) return 'The desk sends no documents here';
  return null;
}

const byTime = (ms: DeskThreadMessage[]) => [...ms].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));

/** One person's messages, oldest first. */
export function threadMessagesOf(all: DeskThreadMessage[], employeeId: EmployeeId): DeskThreadMessage[] {
  return byTime(all.filter((m) => m.employeeId === employeeId));
}

/** An employee message the desk has not answered waits on the desk; nothing else waits. */
export function threadWaitingOn(messages: DeskThreadMessage[]): 'desk' | null {
  return messages.some((m) => m.from === 'employee' && !m.answeredAt) ? 'desk' : null;
}

/** The person's thread as the viewer sees it (the employee reads "desk" as the author). */
export function deskThreadFor(employeeId: EmployeeId, all: DeskThreadMessage[], viewer: MessageSide, answerWithinDays?: number): DeskThread {
  const own = threadMessagesOf(all, employeeId);
  return {
    employeeId,
    messages: own.map((m) => (viewer === 'employee' && m.from === 'desk' ? { ...m, by: DESK_AUTHOR } : m)),
    waitingOn: threadWaitingOn(own),
    unread: own.filter((m) => m.from !== viewer && !m.readAt).length,
    ...(answerWithinDays ? { answerWithinDays } : {}),
  };
}

/**
 * A new message and what it answers: a desk message answers the employee's messages before it.
 * Returns the new message and the messages it changed.
 */
export function writeThreadMessage(
  employeeId: EmployeeId,
  all: DeskThreadMessage[],
  body: DeskThreadBody,
  from: MessageSide,
  by: string,
  at: IsoDateTime,
  id: string,
  attachments?: Proof[],
): { message: DeskThreadMessage; answered: DeskThreadMessage[] } {
  const message: DeskThreadMessage = {
    id,
    employeeId,
    from,
    by,
    at,
    body: (body.body ?? '').trim(),
    ...(body.topic ? { topic: body.topic } : {}),
    ...(attachments?.length ? { attachments } : {}),
  };
  const answered = from === 'desk' ? threadMessagesOf(all, employeeId).filter((m) => m.from === 'employee' && !m.answeredAt).map((m) => ({ ...m, answeredAt: at })) : [];
  return { message, answered };
}

/** Marks the other side's messages read; returns only those that changed. */
export function markThreadRead(all: DeskThreadMessage[], employeeId: EmployeeId, viewer: MessageSide, at: IsoDateTime): DeskThreadMessage[] {
  return threadMessagesOf(all, employeeId).filter((m) => m.from !== viewer && !m.readAt).map((m) => ({ ...m, readAt: at }));
}

const each = (f: (lang: 'fr' | 'en' | 'de' | 'it') => string): Localized => ({ fr: f('fr'), en: f('en'), de: f('de'), it: f('it') });
const WROTE: Localized = { fr: 'Le bureau de la mobilité vous a écrit', en: 'The mobility desk wrote to you', de: 'Das Mobilitätsbüro hat Ihnen geschrieben', it: 'L’ufficio mobilità le ha scritto' };
const READ: Localized = { fr: 'Lire et répondre', en: 'Read and answer', de: 'Lesen und antworten', it: 'Leggere e rispondere' };

/** The news of a desk message in the general thread: its text as written. Never names the desk user. */
export function threadNews(m: DeskThreadMessage): News | null {
  if (m.from !== 'desk') return null;
  const text = m.body.trim();
  return { employeeId: m.employeeId, kind: 'deskMessage', title: WROTE, body: each(() => text), action: { kind: 'open', label: READ } };
}

// --- life events --------------------------------------------------------------------------------

/** Offers that answer a temporary need: desk-reviewed one-off spaces at the person's site (temporary medical parking). */
export function temporaryNeedOffers(offers: Offer[], e: Pick<Employee, 'siteId'>): Offer[] {
  return offers.filter((o) => o.active && o.siteIds.includes(e.siteId) && o.process === 'deskReview' && o.calendar.period === 'oneOff' && (o.type === 'temporaryPermit' || o.type === 'monthlyPermit' || o.type === 'yearlyPermit'));
}

/** Grants a long leave can suspend: running or to come, not a carpool passenger's, without a suspension already asked. */
export function suspendableGrants(grants: Grant[], requests: ParkingRequest[], employeeId: EmployeeId, today: IsoDate): Grant[] {
  const asked = new Set(requests.filter((r) => r.employeeId === employeeId && r.kind === 'suspension' && LIVE.has(r.status)).map((r) => r.suspension?.grantId));
  return grants.filter((g) => g.employeeId === employeeId && g.crewRole !== 'passenger' && grantLastDay(g) >= today && grantLastDay(g) >= g.from && isPeriodGrant(g) && !asked.has(g.id));
}

/** "Something changed?": each life event and where it leads. */
export function lifeEventOptions(x: { employee: Employee; offers: Offer[]; grants: Grant[]; requests: ParkingRequest[]; today: IsoDate }): LifeEventOption[] {
  const temp = temporaryNeedOffers(x.offers, x.employee);
  const susp = suspendableGrants(x.grants, x.requests, x.employee.id, x.today);
  return [
    { kind: 'moving', available: true, goesTo: 'address' },
    { kind: 'newVehicle', available: true, goesTo: 'vehicles' },
    temp.length
      ? { kind: 'temporaryNeed', available: true, goesTo: 'offer', offerIds: temp.map((o) => o.id) }
      : { kind: 'temporaryNeed', available: false, goesTo: 'offer', offerIds: [], why: { key: 'life.why.noTemporaryOffer', fallback: 'Your company has no offer for this: ask the desk' } },
    susp.length
      ? { kind: 'longLeave', available: true, goesTo: 'suspension', grantIds: susp.map((g) => g.id) }
      : { kind: 'longLeave', available: false, goesTo: 'suspension', grantIds: [], why: { key: 'life.why.nothingToSuspend', fallback: 'No attribution to suspend, or you already asked.' } },
    { kind: 'carpool', available: true, goesTo: 'carpool' },
  ];
}

/** Why a suspension cannot be asked, or null. `grant` = the grant named by the body, if any. */
export function suspensionProblem(body: unknown, grant: Grant | undefined, employeeId: EmployeeId, requests: ParkingRequest[], today: IsoDate): string | null {
  const b = body as Partial<SuspensionBody> | undefined;
  if (!b || typeof b !== 'object') return 'A suspension needs a body';
  if (!b.grantId || !grant || grant.employeeId !== employeeId) return 'grantId must be one of your attributions';
  if (!b.from || !b.to || !DATE.test(b.from) || !DATE.test(b.to)) return 'from and to are YYYY-MM-DD';
  if (b.to < b.from) return 'The leave ends before it starts';
  if (b.from < today) return 'The leave starts today or later';
  if (b.from > grantLastDay(grant)) return 'The leave starts after the attribution ends';
  if (grant.crewRole === 'passenger') return 'A carpool passenger has no space to suspend';
  const reason = typeof b.reason === 'string' ? b.reason.trim() : '';
  if (!reason) return 'Say why (the desk reads it)';
  if (reason.length > 500) return 'At most 500 characters';
  if ((grant.suspensions ?? []).some((s) => s.from <= b.to! && b.from! <= s.to)) return 'It is already suspended over some of those days';
  if (requests.some((r) => r.employeeId === employeeId && r.kind === 'suspension' && LIVE.has(r.status) && r.suspension?.grantId === grant.id)) return 'You already asked to suspend it: the desk is looking at it';
  return null;
}

/** The suspension request: the desk decides it in the inbox (manualProcess); granting suspends the grant. */
export function suspensionRequest(id: string, grant: Grant, body: SuspensionBody, by: string, at: IsoDateTime): ParkingRequest {
  const to = body.to > grantLastDay(grant) ? grantLastDay(grant) : body.to;
  const suspension = { grantId: grant.id, from: body.from, to, reason: body.reason.trim() };
  return {
    id,
    employeeId: grant.employeeId,
    offerId: grant.offerId,
    ...(grant.offerVersion ? { offerVersion: grant.offerVersion } : {}),
    status: 'submitted',
    createdAt: at,
    kind: 'suspension',
    suspension,
    period: { from: suspension.from, to: suspension.to },
    ...(grant.carParkId ? { carParkId: grant.carParkId } : {}),
    declared: {},
    proofs: [],
    inbox: ['manualProcess'],
    history: [{ at, by, kind: 'submitted', status: 'submitted', text: `Long leave ${suspension.from} to ${suspension.to}: ${suspension.reason}`, sentence: askedSentence(suspension) }],
  };
}

const dmy = (x: IsoDate) => `${x.slice(8, 10)}.${x.slice(5, 7)}.${x.slice(0, 4)}`;

/** The history line of the ask, in every language. */
function askedSentence(s: { from: IsoDate; to: IsoDate; reason: string }): Localized {
  return {
    fr: `Absence longue du ${dmy(s.from)} au ${dmy(s.to)} : demande de suspension. ${s.reason}`,
    en: `Long leave from ${dmy(s.from)} to ${dmy(s.to)}: asks to suspend. ${s.reason}`,
    de: `Lange Abwesenheit vom ${dmy(s.from)} bis ${dmy(s.to)}: bittet um Sistierung. ${s.reason}`,
    it: `Assenza lunga dal ${dmy(s.from)} al ${dmy(s.to)}: chiede la sospensione. ${s.reason}`,
  };
}

/** The suspend action a granted suspension request runs on its grant (P3). */
export function suspendActionOf(r: ParkingRequest): { action: 'suspend'; from: IsoDate; to: IsoDate; reason: string } | null {
  return r.kind === 'suspension' && r.suspension ? { action: 'suspend', from: r.suspension.from, to: r.suspension.to, reason: r.suspension.reason } : null;
}

/** The suspension on the grant names the request it came from. */
export function linkSuspension(g: Grant, r: ParkingRequest): Grant {
  if (!r.suspension) return g;
  return { ...g, suspensions: (g.suspensions ?? []).map((s) => (s.from === r.suspension!.from && s.to === r.suspension!.to && !s.requestId ? { ...s, requestId: r.id } : s)) };
}

/** The sentence the person reads when the desk grants a long leave. */
export function suspensionSentence(r: ParkingRequest, offerName: Localized): Localized {
  const s = r.suspension!;
  const d = dmy;
  const o = (l: 'fr' | 'en' | 'de' | 'it') => offerName[l] ?? offerName.fr ?? '';
  return {
    fr: `${o('fr')} suspendu du ${d(s.from)} au ${d(s.to)} : rien à payer pendant ces jours, votre place vous attend au retour.`,
    en: `${o('en')} suspended from ${d(s.from)} to ${d(s.to)}: nothing to pay for those days, your space is kept for your return.`,
    de: `${o('de')} sistiert vom ${d(s.from)} bis ${d(s.to)}: für diese Tage nichts zu bezahlen, Ihr Platz bleibt reserviert.`,
    it: `${o('it')} sospeso dal ${d(s.from)} al ${d(s.to)}: nulla da pagare per quei giorni, il posto la aspetta al rientro.`,
  };
}

// --- vehicles -----------------------------------------------------------------------------------

/**
 * A new vehicle on "My commute": each permit whose plate is no longer one of the person's
 * vehicles gets the first one from tomorrow (P3 changeVehicle, the gate list reads it).
 */
export function plateChangesAfter(
  grants: Grant[],
  employeeId: EmployeeId,
  vehicles: (Pick<Vehicle, 'plate'> & Partial<Pick<Vehicle, 'kind' | 'from' | 'until'>>)[],
  today: IsoDate,
  /** The plate the gate list shows when the grant has none (the request's, else the declared one). */
  fallback: (g: Grant) => string | null | undefined = () => undefined,
): { grant: Grant; plate: string; from: IsoDate }[] {
  // The gate follows the car, never the motorbike (one car per person).
  // B3 (QW3): a temporary car runs on its own days at the gate; it never becomes the permit's car.
  const plates = vehicles.filter((v) => v.kind !== 'motorbike' && !v.from && !v.until).map((v) => v.plate.trim()).filter(Boolean);
  const first = plates[0];
  if (!first) return [];
  const from = addDays(today, 1);
  const norm = (p: string) => p.replace(/\s+/g, '').toUpperCase();
  return grants
    .filter((g) => g.employeeId === employeeId && (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.crewRole !== 'passenger' && grantLastDay(g) >= from)
    .filter((g) => {
      const now = plateOn(g, from) ?? fallback(g);
      return !!now && !plates.some((p) => norm(p) === norm(now));
    })
    // R1 (T-03): a grant with no plate of its own keeps the one the gate showed until then, so the
    // old plate counts up to the change and no longer after it.
    .map((g) => {
      const before = g.plate ?? fallback(g);
      const grant = before && !g.plate && !(g.changes ?? []).some((c) => c.action === 'changeVehicle') ? { ...g, plate: before } : g;
      return { grant, plate: first, from: from < g.from ? g.from : from };
    });
}
