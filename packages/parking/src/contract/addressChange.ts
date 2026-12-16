/**
 * Address changes asked by an employee and approved by the desk (T8). Pure helpers shared by the
 * parking API and the fixture API so both answer the same:
 *
 * - `checkAddressBody`: what the employee must give (street, postcode, town, move date).
 * - `awaitingMove` / `dueMoves`: an approved change takes effect on its move date (Cyprien, 10 Dec):
 *   at once when the date has come, else when the demo clock reaches it.
 * - `affectedOf`: what may change with a new home (every open request and held grant), shown to
 *   the desk before it decides.
 * - `recheckAfterMove`: once the new home is saved, each open or granted request whose offer's
 *   rules no longer pass from it goes to the desk (inbox reason `addressChange`) with a note the
 *   employee reads. Nothing is refused or withdrawn on its own: a permit inside the exclusion
 *   zone gets a notice, not an instant withdrawal. Requests waiting on `addressFailed` are left to
 *   R2's routing (the caller runs it).
 */
import type { CommuteRecord } from '../fixtures.js';
import type { AddressChangeRequest, CompanyConfig, Employee, Grant, IsoDate, Localized, Offer, ParkingRequest, RequestEvent } from '../types.js';
import { evaluate, subjectFor } from '../engine/rules.js';
import type { AddressChangeBody } from './dto.js';

const OPEN = new Set<ParkingRequest['status']>(['submitted', 'needsCheck', 'waitlisted']);
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Why the body cannot be taken, or null. A move date may be up to a year back or ahead. */
export function checkAddressBody(b: Partial<AddressChangeBody> | undefined, today: IsoDate): string | null {
  if (!b?.address?.trim() || !b.town?.trim()) return 'address and town are required';
  if (b.postcode !== undefined && b.postcode.trim() && !/^\d{4}$/.test(b.postcode.trim())) return 'postcode must be 4 digits';
  if (!b.effectiveOn || !ISO.test(b.effectiveOn)) return 'effectiveOn must be a date, YYYY-MM-DD';
  const y = Number(today.slice(0, 4));
  const lo = `${y - 1}${today.slice(4)}`;
  const hi = `${y + 1}${today.slice(4)}`;
  if (b.effectiveOn < lo || b.effectiveOn > hi) return 'effectiveOn must be within a year of today';
  return null;
}

/**
 * Approved, not applied yet: it waits for its move date (Cyprien, 10 Dec). Only a change that keeps
 * its `approvedHome` waits: changes approved before 10 Dec (no `appliedOn`, home already moved)
 * must not be moved again by the clock.
 */
export const awaitingMove = (a: Pick<AddressChangeRequest, 'status' | 'appliedOn' | 'approvedHome'>): boolean => a.status === 'approved' && !a.appliedOn && !!a.approvedHome;

/** Approved changes whose move date has come (on or before `today`) and not applied yet, earliest first. */
export function dueMoves(list: AddressChangeRequest[], today: IsoDate): AddressChangeRequest[] {
  return list.filter((a) => awaitingMove(a) && a.effectiveOn <= today).sort((a, b) => a.effectiveOn.localeCompare(b.effectiveOn) || a.createdAt.localeCompare(b.createdAt));
}

/**
 * The approved move a person will have made by `date` and not made yet (the latest one), or
 * undefined. Rounds read people at this home on their first target day (Cyprien, 10 Dec).
 */
export function moveBy(list: AddressChangeRequest[], employeeId: string, date: IsoDate): AddressChangeRequest | undefined {
  return dueMoves(list.filter((a) => a.employeeId === employeeId), date).at(-1);
}

/**
 * What a new address may change: requests still open, and those whose grant is held on or after
 * `today` (`requestIds`, one per request, what the desk counts), plus those grants (`grantIds`).
 */
export function affectedOf(requests: ParkingRequest[], grants: Grant[], today: IsoDate): { requestIds: string[]; grantIds: string[] } {
  const held = grants.filter((g) => (g.endedOn ?? g.to) >= today);
  const heldBy = new Set(held.map((g) => g.requestId));
  return {
    requestIds: requests.filter((r) => OPEN.has(r.status) || (r.status === 'granted' && heldBy.has(r.id))).map((r) => r.id),
    grantIds: held.map((g) => g.id),
  };
}

/** Run 5 C-01: what a person holds today, for the desk's row of a pending change: grants not ended, open requests. */
export function holdsCount(requests: ParkingRequest[], grants: Grant[], today: IsoDate): { grants: number; requests: number } {
  return { grants: grants.filter((g) => (g.endedOn ?? g.to) >= today).length, requests: requests.filter((r) => OPEN.has(r.status)).length };
}

/** The note on a request sent to the desk after a move (the employee reads it on the request). */
export function movedSentence(failing: Localized[]): Localized {
  const pick = (k: keyof Localized) => failing.map((f) => f[k] ?? f.fr).join('; ');
  return {
    en: `Your new address was approved. From it, this offer's rules no longer pass (${pick('en')}): the mobility desk checks it; nothing changes until it decides.`,
    fr: `Votre nouvelle adresse a été acceptée. Depuis celle-ci, les règles de cette offre ne sont plus remplies (${pick('fr')}) : le bureau de la mobilité vérifie ; rien ne change avant sa décision.`,
    de: `Ihre neue Adresse wurde angenommen. Von dort sind die Regeln dieses Angebots nicht mehr erfüllt (${pick('de')}): die Mobilitätsstelle prüft; bis zu ihrem Entscheid ändert sich nichts.`,
    it: `Il suo nuovo indirizzo è stato accettato. Da lì, le regole di questa offerta non sono più rispettate (${pick('it')}): l’ufficio mobilità verifica; nulla cambia prima della sua decisione.`,
  };
}

export interface RecheckInput {
  employee: Employee;
  commute: CommuteRecord | null;
  requests: ParkingRequest[];
  grants: Grant[];
  offers: Offer[];
  now: string;
  by: string;
  /** The company configuration (C1): exclusion zone, trusted declarations, shift buffer. */
  config: Pick<CompanyConfig, 'exclusionZone' | 'shiftArrivalBufferMin' | 'trustedDeclarations'>;
  /** The offer a request was made under (T7: its version); default the offer in force by id. */
  offerOf?: (r: ParkingRequest) => Offer | undefined;
  /** AG0: the note's words (a correction says "corrected", not "your new address was approved"). */
  sentence?: (failing: Localized[]) => Localized;
}

/**
 * The person's open and granted requests whose offer's rules fail from the new home, each with
 * `addressChange` in its inbox and a history note; unchanged ones are not returned. A rule that
 * only needs a check (a declared field) does not count: it was already the case before the move.
 * Without a commute, nothing is returned (a failed lookup must not send every permit to the desk).
 */
export function recheckAfterMove(x: RecheckInput): ParkingRequest[] {
  // No commute from the new home (the source failed): the rules cannot be read, so nothing is
  // flagged; Refresh or a later view computes it, and the desk sees the change in the person's data.
  if (!x.commute) return [];
  const offerById = new Map(x.offers.map((o) => [o.id, o]));
  const out: ParkingRequest[] = [];
  for (const r of x.requests) {
    if (!(OPEN.has(r.status) || r.status === 'granted')) continue;
    if (r.inbox.includes('addressFailed') || r.inbox.includes('addressChange')) continue;
    const offer = x.offerOf ? x.offerOf(r) : offerById.get(r.offerId);
    if (!offer) continue;
    // Its own grant does not count against it (exclusivity with itself).
    const grants = x.grants.filter((g) => g.requestId !== r.id);
    const out1 = evaluate(offer.eligibility, subjectFor({ employee: x.employee, commute: x.commute, grants, request: r, offers: x.offers, requests: x.requests, config: x.config }));
    if (out1.pass || out1.needsCheck.length) continue;
    const sentence = (x.sentence ?? movedSentence)(out1.failing);
    const note: RequestEvent = { at: x.now, by: x.by, kind: 'note', status: r.status, text: sentence.en, sentence };
    out.push({ ...r, inbox: [...r.inbox, 'addressChange'], history: [...r.history, note] });
  }
  return out;
}
