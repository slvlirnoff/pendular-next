/**
 * P2 (M3): contacts the desk logs (a call, an e-mail, a visit) and the checks before acting for a
 * person. The parking API (`apps/parking-api/src/routes/contacts.ts`) and the fixture API (mock
 * mode) both build their answers here, so the two answer the same.
 */
import type { Contact, ContactChannel, DeskUserId, Employee, Grant, IsoDate, IsoDateTime, Localized, MadeByDesk, Offer, Proof, SpaceFeature, TextRef } from '../types.js';
import type { ProcessContext } from '../engine/context.js';
import { featuredFree, featuresOf, spareFree } from '../engine/spaces.js';
import type { ContactBody, ContactUpdateBody, OnBehalfCheck } from './daily.js';
import type { QuotaStatus } from './dto.js';
import { addDays } from '../engine/dates.js';
import { poolPurposeOf } from '../config.js';

export const CONTACT_CHANNELS: ContactChannel[] = ['phone', 'email', 'desk', 'teams', 'letter'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SUMMARY_MAX = 2000;

/** What is wrong with a POST /api/desk/contacts body, in words; null when it is fine. */
export function contactProblem(b: Partial<ContactBody> | undefined): string | null {
  if (!b || typeof b !== 'object') return 'A contact needs employeeId, channel and summary';
  if (typeof b.employeeId !== 'string' || !b.employeeId) return 'employeeId is required';
  if (!CONTACT_CHANNELS.includes(b.channel as ContactChannel)) return `channel is one of ${CONTACT_CHANNELS.join(', ')}`;
  if (b.direction !== undefined && b.direction !== 'in' && b.direction !== 'out') return 'direction is in or out';
  if (typeof b.summary !== 'string' || !b.summary.trim()) return 'Write what they said (summary)';
  if (b.summary.length > SUMMARY_MAX) return `The summary is at most ${SUMMARY_MAX} characters`;
  if (b.at !== undefined && (typeof b.at !== 'string' || Number.isNaN(Date.parse(b.at)))) return 'at is a date and time';
  if (b.followUpOn !== undefined && (typeof b.followUpOn !== 'string' || !DATE.test(b.followUpOn))) return 'followUpOn is YYYY-MM-DD';
  if (b.files !== undefined && !Array.isArray(b.files)) return 'files is a list';
  return null;
}

/** The contact a valid body makes; `files` are already the stored proofs. */
export function newContact(id: string, b: ContactBody, by: DeskUserId, now: IsoDateTime, files: Proof[]): Contact {
  return {
    id,
    employeeId: b.employeeId,
    channel: b.channel,
    direction: b.direction ?? 'in',
    at: b.at ?? now,
    by,
    loggedAt: now,
    summary: b.summary.trim(),
    ...(files.length ? { files } : {}),
    ...(b.followUpOn ? { followUp: { on: b.followUpOn } } : {}),
  };
}

/** What is wrong with a PUT /api/desk/contacts/:id body; null when it is fine. */
export function contactUpdateProblem(b: ContactUpdateBody | undefined): string | null {
  if (!b || typeof b !== 'object') return 'Nothing to change';
  if (b.summary !== undefined && (typeof b.summary !== 'string' || !b.summary.trim())) return 'The summary cannot be empty';
  if (b.summary !== undefined && b.summary.length > SUMMARY_MAX) return `The summary is at most ${SUMMARY_MAX} characters`;
  if (b.followUpOn !== undefined && b.followUpOn !== null && (typeof b.followUpOn !== 'string' || !DATE.test(b.followUpOn))) return 'followUpOn is YYYY-MM-DD or null';
  if (b.done !== undefined && typeof b.done !== 'boolean') return 'done is true or false';
  return null;
}

/** The contact after an edit: summary, follow-up moved, cleared or closed (with a note). */
export function updatedContact(c: Contact, b: ContactUpdateBody, by: DeskUserId, now: IsoDateTime): Contact {
  const out: Contact = { ...c, ...(b.summary !== undefined ? { summary: b.summary.trim() } : {}) };
  if (b.followUpOn === null) delete out.followUp;
  else if (b.followUpOn !== undefined) out.followUp = { on: b.followUpOn };
  if (b.done) out.followUp = { ...(out.followUp ?? {}), doneAt: now, doneBy: by, ...(b.note ? { note: b.note } : {}) };
  else if (b.done === false && out.followUp) {
    const { doneAt: _a, doneBy: _b, ...rest } = out.followUp;
    out.followUp = { ...rest, ...(b.note ? { note: b.note } : {}) };
  } else if (b.note && out.followUp) out.followUp = { ...out.followUp, note: b.note };
  return out;
}

/** GET /api/desk/contacts: newest first, for one person, or only the open follow-ups. */
export function listContacts(all: Contact[], q: { employeeId?: string | null; open?: string | boolean | null }): Contact[] {
  const open = q.open === true || q.open === 'true' || q.open === '1';
  return all
    .filter((c) => (!q.employeeId || c.employeeId === q.employeeId) && (!open || (!!c.followUp && !c.followUp.doneAt)))
    .sort((a, b) => (open ? (a.followUp?.on ?? '9999').localeCompare(b.followUp?.on ?? '9999') : 0) || b.at.localeCompare(a.at));
}

/** Links what the desk made from a contact back to it (requests, bookings, releases). */
export function linkToContact(c: Contact, made: { requestIds?: string[]; bookingIds?: string[]; releaseIds?: string[] }): Contact {
  const add = (xs: string[] | undefined, ys: string[] | undefined) => (ys?.length ? [...new Set([...(xs ?? []), ...ys])] : xs);
  const requestIds = add(c.requestIds, made.requestIds);
  const bookingIds = add(c.bookingIds, made.bookingIds);
  const releaseIds = add(c.releaseIds, made.releaseIds);
  return { ...c, ...(requestIds ? { requestIds } : {}), ...(bookingIds ? { bookingIds } : {}), ...(releaseIds ? { releaseIds } : {}) };
}

/** A contact's files as a request's proofs (new ids, after the proofs it already has). */
export function contactFilesAsProofs(c: Contact | undefined, requestId: string, already: Proof[]): Proof[] {
  const have = new Set(already.map((p) => p.fileId ?? p.fileName));
  return (c?.files ?? []).filter((f) => !have.has(f.fileId ?? f.fileName)).map((f, i) => ({ ...f, id: `${requestId}-P${already.length + i + 1}` }));
}

/** "Made by the desk from a call": the history line on a request made for the person. */
export function madeByText(channel: ContactChannel | undefined): Localized {
  const by: Record<ContactChannel, Localized> = {
    phone: { en: 'from a phone call', fr: 'suite à un appel', de: 'nach einem Anruf', it: 'dopo una telefonata' },
    email: { en: 'from an e-mail', fr: 'suite à un e-mail', de: 'nach einer E-Mail', it: 'dopo un’e-mail' },
    desk: { en: 'at the desk', fr: 'au guichet', de: 'am Schalter', it: 'allo sportello' },
    teams: { en: 'from a Teams message', fr: 'suite à un message Teams', de: 'nach einer Teams-Nachricht', it: 'dopo un messaggio Teams' },
    letter: { en: 'from a letter', fr: 'suite à un courrier', de: 'nach einem Brief', it: 'dopo una lettera' },
  };
  const how = channel ? by[channel] : null;
  return {
    en: `Made by the mobility desk for the employee${how ? ` ${how.en}` : ''}.`,
    fr: `Faite par le bureau de la mobilité pour la personne${how ? ` ${how.fr}` : ''}.`,
    de: `Vom Mobilitätsbüro für die Person erfasst${how ? ` ${how.de}` : ''}.`,
    it: `Fatta dall’ufficio mobilità per la persona${how ? ` ${how.it}` : ''}.`,
  };
}

export const madeBy = (deskUserId: DeskUserId, at: IsoDateTime, contactId?: string): MadeByDesk => ({ deskUserId, at, ...(contactId ? { contactId } : {}) });

/** The longest span the free-space check walks, in days (a temporary permit is weeks, not a year). */
const CHECK_MAX_DAYS = 92;

/** The fewest spaces free on a working day between from and to (with a feature, only spaces that have it). */
export function freeOver(ctx: ProcessContext, carParkId: string, from: IsoDate, to: IsoDate, isWorkingDay: (d: IsoDate) => boolean, feature?: SpaceFeature): NonNullable<OnBehalfCheck['free']> {
  // Visitor, reserve and fleet spaces are not lent (unless their pool is open to the daily round, which `featuredFree` follows).
  const pools = ctx.pools.filter((p) => p.carParkId === carParkId);
  const capacity = feature
    ? pools.filter((p) => !['visitor', 'reserve', 'fleet'].includes(poolPurposeOf(p))).reduce((a, p) => a + featuresOf(p).filter((f) => f.feature === feature).reduce((x, f) => x + f.spaces, 0), 0)
    : pools.filter((p) => poolPurposeOf(p) !== 'visitor' && poolPurposeOf(p) !== 'reserve').reduce((a, p) => a + p.spaces, 0);
  let minFree = Number.POSITIVE_INFINITY;
  const least = (c: Record<string, number>) => Math.min(...Object.values(c), Number.POSITIVE_INFINITY);
  const fin = (n: number) => (Number.isFinite(n) ? n : 0);
  let d = from;
  for (let i = 0; d <= to && i < CHECK_MAX_DAYS; i++, d = addDays(d, 1)) {
    if (!isWorkingDay(d)) continue;
    const featured = featuredFree(ctx, [carParkId], d, feature ? [feature] : ['accessible', 'ev']);
    const n = feature
      ? featured.reduce((a, x) => a + fin(least(x.free)), 0)
      : spareFree(ctx, [carParkId], d).reduce((a, x) => a + fin(least(x.free)), 0) + featured.filter((x) => x.openToAll).reduce((a, x) => a + fin(least(x.free)), 0);
    minFree = Math.min(minFree, n);
  }
  return { carParkId, ...(feature ? { feature } : {}), from, to, minFree: Number.isFinite(minFree) ? minFree : 0, capacity };
}

export interface CheckInput {
  employee: Employee;
  offer: Offer;
  /** The offer's rules for the person: pass, or the reasons it fails (words of the rules). */
  rules: { pass: boolean; failing: Localized[] };
  /** What the person holds over the dates, with the offers. */
  holds: { grant: Grant; offer: Offer }[];
  /** Offer ids of the "one of" groups the offer is in (exclusivity). */
  oneOfWith: string[];
  /** A live request of the same offer already asked. */
  alreadyAsked: boolean;
  free: OnBehalfCheck['free'];
  quota?: QuotaStatus;
  from: IsoDate;
}

/**
 * GET /api/desk/people/:id/check (M3 "Checks first"): eligibility, what it runs alongside or ends,
 * free spaces over the dates, and that the desk skips the person's quota. Line keys `check.*`;
 * offer names travel as `offerId` (the desk names them), rule words as `fr`/`en`/`de`/`it`.
 */
export function onBehalfCheck(x: CheckInput): OnBehalfCheck {
  const lines: TextRef[] = [];
  if (x.rules.pass) lines.push({ key: 'check.eligible', params: { offerId: x.offer.id } });
  else for (const f of x.rules.failing) lines.push({ key: 'check.rule', params: { fr: f.fr, en: f.en ?? f.fr, de: f.de ?? f.fr, it: f.it ?? f.fr } });
  if (x.alreadyAsked) lines.push({ key: 'check.alreadyAsked', params: { offerId: x.offer.id } });
  const seen = new Set<string>();
  for (const h of x.holds) {
    // One line per offer held (this year's and next year's PT subsidy read as one).
    if (seen.has(h.offer.id)) continue;
    seen.add(h.offer.id);
    if (h.offer.id === x.offer.id) lines.push({ key: 'check.alreadyHeld', params: { offerId: h.offer.id, to: h.grant.endedOn ?? h.grant.to } });
    else if (x.oneOfWith.includes(h.offer.id)) lines.push({ key: 'check.givesUp', params: { offerId: h.offer.id, endsOn: addDays(x.from, -1) } });
    else lines.push({ key: 'check.alongside', params: { offerId: h.offer.id, ...(h.grant.subsidyChf ? { chf: h.grant.subsidyChf } : {}), ...(h.grant.priceChf ? { price: h.grant.priceChf } : {}) } });
  }
  if (x.free) lines.push({ key: x.free.feature ? 'check.freeFeature' : 'check.free', params: { n: x.free.minFree, capacity: x.free.capacity, from: x.free.from, to: x.free.to, carParkId: x.free.carParkId, ...(x.free.feature ? { feature: x.free.feature } : {}) } });
  if (x.quota && x.quota.perMonth !== null) lines.push({ key: 'check.quota', params: { used: x.quota.used, perMonth: x.quota.perMonth } });
  lines.push({ key: 'check.skipsQuota' });
  return {
    employeeId: x.employee.id,
    offerId: x.offer.id,
    eligible: x.rules.pass && !x.alreadyAsked && !x.holds.some((h) => h.offer.id === x.offer.id),
    lines,
    free: x.free,
    ...(x.quota ? { quota: x.quota } : {}),
  };
}
