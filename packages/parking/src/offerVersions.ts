/**
 * Offer versions (T7): which fields changed, which edits may stay in place, which version a request,
 * grant or booking was made under, and which scheduled version takes over on a date.
 *
 * The offer keeps its id across versions. The `offers` row is the version in force today; every
 * version (once there are two) is an `OfferVersion` record with the whole offer in it.
 */
import type { Grant, IsoDate, Offer, OfferChange, OfferId, OfferVersion } from './types.js';

/** Texts: a typo fix stays in place on the version in force (flagged as a text fix). */
export const TEXT_FIELDS: readonly OfferChange[] = ['name', 'description'];
/**
 * Edits that never need a new version: texts, opening or closing the offer, and the tier policy
 * that decides its future rounds (company configuration review, 10 Dec: not a term of the offer).
 */
export const IN_PLACE_FIELDS: readonly OfferChange[] = [...TEXT_FIELDS, 'active', 'roundPolicyId', 'roundPolicyBySite', 'releaseRules'];
/** Not compared: they say which version it is, not what it offers. */
const NOT_COMPARED = new Set<string>(['id', 'version', 'validFrom']);

/** Same JSON whatever the key order; undefined fields count as absent. */
function canon(x: unknown): string {
  return JSON.stringify(x, (_k, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>)
            .filter(([, y]) => y !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : v,
  );
}

/** Offer fields that differ between two versions, in a stable order. Empty texts and lists equal absent ones. */
export function offerChanges(before: Partial<Offer>, after: Partial<Offer>): OfferChange[] {
  const empty = (v: unknown) => v === undefined || v === null || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && v !== null && Object.values(v).every((y) => y === undefined || y === ''));
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !NOT_COMPARED.has(k)).sort();
  return keys.filter((k) => {
    const a = (before as Record<string, unknown>)[k];
    const b = (after as Record<string, unknown>)[k];
    if (k !== 'eligibility' && empty(a) && empty(b)) return false;
    return canon(a ?? null) !== canon(b ?? null);
  }) as OfferChange[];
}

/** True when every change may stay in place (texts, open or closed). */
export const inPlaceOnly = (changes: readonly OfferChange[]): boolean => changes.every((c) => IN_PLACE_FIELDS.includes(c));

export const versionId = (offerId: OfferId, version: number) => `${offerId}@${version}`;
export const versionOf = (o: { version?: number } | undefined): number => o?.version ?? 1;

/** Every version of an offer, oldest first; version 1 from the offer itself when it has no record yet. */
export function versionsOf(current: Offer, records: readonly OfferVersion[]): OfferVersion[] {
  const mine = records.filter((r) => r.offerId === current.id).sort((a, b) => a.version - b.version);
  if (mine.some((r) => r.version === versionOf(current))) return mine;
  return [...mine, { id: versionId(current.id, versionOf(current)), offerId: current.id, version: versionOf(current), ...(current.validFrom ? { validFrom: current.validFrom } : {}), changes: [], offer: current }].sort((a, b) => a.version - b.version);
}

/** The offer as it was in a version (a request's, grant's or booking's); the offer in force when unknown. */
export function offerAt(current: Offer, records: readonly OfferVersion[], version: number | undefined): Offer {
  const v = version ?? 1;
  if (v === versionOf(current)) return current;
  return records.find((r) => r.offerId === current.id && r.version === v)?.offer ?? current;
}

export type VersionStatus = 'past' | 'current' | 'scheduled';

export function versionStatus(rec: Pick<OfferVersion, 'version'>, current: Offer): VersionStatus {
  const v = versionOf(current);
  return rec.version === v ? 'current' : rec.version < v ? 'past' : 'scheduled';
}

/** The scheduled version that is due on `today` for an offer (the newest one), if any. */
export function dueVersion(current: Offer, records: readonly OfferVersion[], today: IsoDate): OfferVersion | undefined {
  return records
    .filter((r) => r.offerId === current.id && r.version > versionOf(current) && (r.validFrom ?? '') <= today)
    .sort((a, b) => b.version - a.version)[0];
}

/** The version still waiting for its day, if any (at most one: a new one replaces it). */
export function scheduledVersion(current: Offer, records: readonly OfferVersion[]): OfferVersion | undefined {
  return records.filter((r) => r.offerId === current.id && r.version > versionOf(current)).sort((a, b) => b.version - a.version)[0];
}

/**
 * A new version of `current` from `validFrom` (T7), shared by the API and mock mode. A version
 * still waiting for its day has no requests yet: the new one takes its number and place.
 * Returns the records to store (version 1's first, when it had none) and whether it is in force now.
 */
export function makeVersion(
  current: Offer,
  records: readonly OfferVersion[],
  next: Offer,
  at: { validFrom: IsoDate; today: IsoDate; now: string; by: string },
): { offer: Offer; put: OfferVersion[]; inForce: boolean; changes: OfferChange[] } {
  const waiting = scheduledVersion(current, records);
  const version = waiting ? waiting.version : versionOf(current) + 1;
  const offer: Offer = { ...next, id: current.id, version, validFrom: at.validFrom };
  const changes = offerChanges(current, offer);
  const put: OfferVersion[] = [];
  if (!records.some((r) => r.offerId === current.id && r.version === versionOf(current))) put.push(versionsOf(current, [])[0]!);
  put.push({ id: versionId(current.id, version), offerId: current.id, version, validFrom: at.validFrom, createdAt: at.now, createdBy: at.by, changes, offer });
  return { offer, put, inForce: at.validFrom <= at.today, changes };
}

/** Why a date cannot start a version, or null. */
export function validFromProblem(validFrom: unknown, today: IsoDate): string | null {
  if (typeof validFrom !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(validFrom)) return 'validFrom is a date, e.g. 2027-01-01';
  if (validFrom < today) return `validFrom cannot be before today (${today}): a version only changes new requests`;
  return null;
}

/**
 * An edit in place (T7): allowed when nobody asked for the offer yet, or when only texts and
 * open/closed change. Returns the terms that need a new version (empty = allowed), and the
 * version record to store (with the text fix noted) when there is one to keep in step.
 */
export function editInPlace(
  current: Offer,
  records: readonly OfferVersion[],
  next: Offer,
  used: boolean,
  at: { now: string; by: string },
): { blocked: OfferChange[]; record: OfferVersion | null } {
  const changes = offerChanges(current, next);
  if (used && !inPlaceOnly(changes)) return { blocked: changes.filter((c) => !IN_PLACE_FIELDS.includes(c)), record: null };
  const texts = changes.filter((c) => TEXT_FIELDS.includes(c));
  const rec = records.find((r) => r.offerId === current.id && r.version === versionOf(current));
  const fix = used && texts.length ? { at: at.now, by: at.by, fields: texts } : null;
  if (rec) return { blocked: [], record: { ...rec, offer: next, ...(fix ? { textFixes: [...(rec.textFixes ?? []), fix] } : {}) } };
  if (fix) return { blocked: [], record: { ...versionsOf(current, [])[0]!, offer: next, textFixes: [fix] } };
  return { blocked: [], record: null };
}

// ---------------------------------------------------------------------------------------------
// U8 (Q1, Cyprien 10 Dec): a price change for current holders, as an option of a new version
// ---------------------------------------------------------------------------------------------

/** A grant's price on a day: `priceChf`, or the latest `priceChanges` entry started by then. */
export function priceOn(g: Pick<Grant, 'priceChf' | 'priceChanges'>, date: IsoDate): number | undefined {
  let p = g.priceChf;
  for (const c of [...(g.priceChanges ?? [])].sort((a, b) => a.from.localeCompare(b.from))) if (c.from <= date) p = c.priceChf;
  return p;
}

/** A grant's prices over time, oldest first: [{ from, to, priceChf }] over its own dates. */
export function priceSpans(g: Pick<Grant, 'from' | 'to' | 'endedOn' | 'priceChf' | 'priceChanges'>): { from: IsoDate; to: IsoDate; priceChf: number | undefined }[] {
  const end = g.endedOn ?? g.to;
  const cuts = [...(g.priceChanges ?? [])].filter((c) => c.from > g.from && c.from <= end).sort((a, b) => a.from.localeCompare(b.from));
  const out: { from: IsoDate; to: IsoDate; priceChf: number | undefined }[] = [];
  let from = g.from;
  let price = priceOn(g, g.from);
  for (const c of cuts) {
    out.push({ from, to: dayBefore(c.from), priceChf: price });
    from = c.from;
    price = c.priceChf;
  }
  out.push({ from, to: end, priceChf: price });
  return out;
}

const dayBefore = (d: IsoDate): IsoDate => new Date(Date.parse(`${d}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** Why "applies to current holders from" cannot be used, or null. */
export function holdersFromProblem(from: unknown, validFrom: IsoDate, today: IsoDate, offer: Offer): string | null {
  if (typeof from !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(from)) return 'holders.from is a date, e.g. 2027-01-01';
  if (offer.type !== 'yearlyPermit' && offer.type !== 'monthlyPermit' && offer.type !== 'temporaryPermit') return 'Only a permit offer changes the price of current holders';
  if (from < today) return `holders.from cannot be before today (${today}): holders are told before their price changes`;
  if (from < validFrom) return `holders.from cannot be before the version's first day (${validFrom})`;
  return null;
}

/**
 * The permits whose price changes from `from` to the new version's price for their car park, with
 * the price before and after. Carpool permits keep their own rate; ended permits are left alone.
 */
export function holderPriceChanges(offer: Offer, grants: readonly Grant[], from: IsoDate): { grant: Grant; before: number; after: number }[] {
  const out: { grant: Grant; before: number; after: number }[] = [];
  for (const g of grants) {
    if (g.offerId !== offer.id || g.kind !== 'permit' || (g.endedOn ?? g.to) < from || g.priceChf === undefined) continue;
    const after = offer.price ? (g.carParkId ? offer.price.byCarPark?.[g.carParkId] : undefined) ?? offer.price.chf : undefined;
    const before = priceOn(g, from);
    if (after === undefined || before === undefined || after === before) continue;
    const changes = (g.priceChanges ?? []).filter((c) => c.from < from);
    out.push({ grant: { ...g, priceChanges: [...changes, { from, priceChf: after, offerVersion: offer.version ?? 1 }] }, before, after });
  }
  return out;
}

/**
 * U8 (Q1): a permit granted after a version applied its price to holders, from a request made
 * under an earlier version (the 2027 round published after a rise from 1 Jan), changes price on
 * the same day as the holders did. Grants made under that version or later are left alone.
 */
export function withHolderPrice(g: Grant, records: readonly OfferVersion[]): Grant {
  if (g.kind !== 'permit' || g.priceChf === undefined) return g;
  let out = g;
  const mine = (g.offerVersion ?? 1);
  for (const rec of records.filter((r) => r.offerId === g.offerId && r.holdersFrom && r.version > mine).sort((a, b) => a.version - b.version)) {
    if (out.priceChanges?.some((c) => c.offerVersion === rec.version)) continue;
    const ch = holderPriceChanges(rec.offer, [out], rec.holdersFrom!);
    if (ch[0]) out = ch[0].grant;
  }
  return out;
}
