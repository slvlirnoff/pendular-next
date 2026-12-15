/**
 * B2 (Y15, setup test 1 S5a/S9): what an offer kind means for its other fields. Picking a kind in
 * the desk's offer form fills the allocation, the period, the price unit, the car parks (those of
 * the offer's sites with a pool for that use), the documents and the declared fields; subsidies drop
 * the day fields (price, quota). Also the language checks of an offer's texts. Pure: no I/O.
 */
import { poolPurposeOf } from '../config.js';
import { oneSiteOffer } from '../sites.js';
import type { CarPark, DocumentKind, Lang, Localized, Offer, OfferCalendar, OfferType, PersonalField, PriceUnit, ProcessKind, SpacePool } from '../types.js';

export const SUBSIDY_TYPES: OfferType[] = ['ptSubsidy', 'bikeSubsidy', 'mobilityBudget'];
export const isSubsidyType = (t: OfferType): boolean => SUBSIDY_TYPES.includes(t);

interface KindDefaults {
  process: ProcessKind;
  period: OfferCalendar['period'];
  /** Price unit; absent for subsidies (they pay, they are not priced). */
  unit?: PriceUnit;
  /** Subsidy basis: per year, month or purchase; "once in N years" for a purchase. */
  subsidy?: { per: 'year' | 'month' | 'purchase'; everyYears?: number };
  /** Which pools a car park needs to be ticked by default; [] = no car park (subsidies). */
  pools: (SpacePool['category'] | ReturnType<typeof poolPurposeOf>)[];
  documents: DocumentKind[];
  declared: PersonalField[];
}

/** The demo's own offers are the model: Demo SA (data/demo/company.json) has one of each kind. */
export const KIND_DEFAULTS: Record<OfferType, KindDefaults> = {
  yearlyPermit: { process: 'tieredRound', period: 'calendarYear', unit: 'month', pools: ['yearly'], documents: [], declared: ['hasPlate'] },
  monthlyPermit: { process: 'deskReview', period: 'month', unit: 'month', pools: ['yearly'], documents: [], declared: ['hasPlate'] },
  // Q6 (process flows): a set stay with a document, decided by the desk (medical).
  temporaryPermit: { process: 'deskReview', period: 'oneOff', unit: 'free', pools: ['yearly'], documents: ['medicalCertificate'], declared: ['hasPlate'] },
  // Q8 (10 Dec): first come occasional parking is granted at once when a space is free.
  occasional: { process: 'firstCome', period: 'day', unit: 'day', pools: ['occasional'], documents: [], declared: ['hasPlate'] },
  carpool: { process: 'firstCome', period: 'calendarYear', unit: 'month', pools: ['carpool', 'yearly'], documents: [], declared: ['carpoolConfirmed', 'hasPlate'] },
  visitor: { process: 'firstCome', period: 'day', unit: 'day', pools: ['visitor'], documents: [], declared: [] },
  motorbike: { process: 'firstCome', period: 'day', unit: 'day', pools: ['motorbike', 'yearly'], documents: [], declared: [] },
  release: { process: 'instant', period: 'day', unit: 'free', pools: ['yearly'], documents: [], declared: [] },
  ptSubsidy: { process: 'instant', period: 'calendarYear', subsidy: { per: 'year' }, pools: [], documents: ['ptReceipt'], declared: [] },
  bikeSubsidy: { process: 'instant', period: 'oneOff', subsidy: { per: 'purchase', everyYears: 3 }, pools: [], documents: ['bikeInvoice'], declared: [] },
  mobilityBudget: { process: 'instant', period: 'calendarYear', subsidy: { per: 'month' }, pools: [], documents: [], declared: [] },
  // JM task 2: a work day takes an occasional space, first come, priced per day to the cost centre (O4).
  workDay: { process: 'firstCome', period: 'day', unit: 'day', pools: ['occasional'], documents: [], declared: ['hasPlate'] },
  // A new company place and a generic request: the desk decides. A taxi: reception or the desk books it, cost after the ride.
  placeRequest: { process: 'deskReview', period: 'oneOff', unit: 'free', pools: [], documents: [], declared: [] },
  taxi: { process: 'deskReview', period: 'oneOff', unit: 'free', pools: [], documents: [], declared: [] },
  genericRequest: { process: 'deskReview', period: 'oneOff', unit: 'free', pools: [], documents: [], declared: [] },
};

/**
 * Car parks of the offer's sites that have a pool for the kind's use: the first pool kind of the
 * list that any of those car parks has wins (a carpool offer takes the carpool pools, else the
 * yearly ones).
 */
export function carParksForKind(type: OfferType, siteIds: string[], carParks: Pick<CarPark, 'id' | 'siteId'>[], pools: SpacePool[]): string[] {
  const at = carParks.filter((c) => siteIds.includes(c.siteId));
  for (const want of KIND_DEFAULTS[type].pools) {
    const hit = at.filter((c) => pools.some((p) => p.carParkId === c.id && p.spaces > 0 && (p.category === want || poolPurposeOf(p) === want)));
    if (hit.length) return hit.map((c) => c.id);
  }
  return [];
}

/**
 * The offer with a new kind and the fields that go with it. Names, texts, eligibility, the amount
 * already typed and the open/closed switch stay. A kind decided by a yearly round keeps one site.
 */
export function withKindDefaults<O extends Omit<Offer, 'id'>>(o: O, type: OfferType, ctx: { carParks: Pick<CarPark, 'id' | 'siteId'>[]; pools: SpacePool[] }): O {
  const d = KIND_DEFAULTS[type];
  const calendar: OfferCalendar = { period: d.period };
  // The round dates stay when the new kind is decided by a yearly round too.
  if (d.process === 'tieredRound') for (const k of ['opensOn', 'closesOn', 'runsOn'] as const) if (o.calendar[k]) calendar[k] = o.calendar[k];
  let siteIds = o.siteIds;
  if (oneSiteOffer({ process: d.process, calendar, type }) && siteIds.length > 1) siteIds = siteIds.slice(0, 1);
  const next: O = { ...o, type, process: d.process, calendar, siteIds, carParkIds: carParksForKind(type, siteIds, ctx.carParks, ctx.pools), documents: [...d.documents], declaredFields: [...d.declared] };
  if (d.subsidy) {
    delete next.price;
    delete next.quota;
    next.subsidy = { ...(o.subsidy ?? {}), per: d.subsidy.per };
    if (d.subsidy.everyYears) next.subsidy.everyYears = o.subsidy?.everyYears ?? d.subsidy.everyYears;
    else delete next.subsidy.everyYears;
    if (type !== 'bikeSubsidy') delete next.subsidy.itemCaps;
  } else {
    delete next.subsidy;
    next.price = { ...(o.price ?? { chf: 0 }), unit: d.unit ?? 'day' };
    if (next.price.unit === 'free') next.price.chf = 0;
    // A monthly quota of days only means something for day offers.
    if (d.period !== 'day') delete next.quota;
  }
  return next;
}

/** A problem with the texts of an offer (or any named thing) in the company's languages. */
export interface TextProblem {
  /** "copied": the same words as another language (EN pasted into FR); "missing": no text in that language. */
  kind: 'copied' | 'missing';
  lang: Lang;
  /** The language it was copied from ("copied" only). */
  from?: Lang;
  field: 'name' | 'description';
}

/**
 * Texts the company's employees would read in the wrong language: the same words in two
 * languages (the form copies the first text typed into French, so a missing French text looks
 * done), or none at all. Texts of three letters or fewer ("PT", "EV") are left alone.
 */
export function textProblems(texts: { name: Localized; description?: Localized }, langs: Lang[]): TextProblem[] {
  const out: TextProblem[] = [];
  if (langs.length < 2) return out;
  for (const field of ['name', 'description'] as const) {
    const t = texts[field];
    if (!t) continue;
    const any = langs.some((l) => (t[l] ?? '').trim());
    if (!any) continue;
    for (const l of langs) {
      const v = (t[l] ?? '').trim();
      if (!v) {
        out.push({ kind: 'missing', lang: l, field });
        continue;
      }
      if (v.length <= 3) continue;
      const from = langs.find((x) => x !== l && (t[x] ?? '').trim() === v);
      // Report the copy once, on the later language ("FR is the EN text"), French last.
      if (from && (l === 'fr' || (from !== 'fr' && langs.indexOf(from) < langs.indexOf(l)))) out.push({ kind: 'copied', lang: l, from, field });
    }
  }
  return out;
}

/**
 * B2 (Y15, R5): the offer's id follows its name until the offer is first used (a request, a
 * grant or a second version): a draft named "x" and renamed "Yearly permit Yverdon" moves to
 * "yearly-permit-yverdon". Null = keep the id (used, same name, or the new id is taken).
 */
export function renamedOfferId(cur: Pick<Offer, 'id' | 'name'>, next: Pick<Offer, 'name'>, ctx: { used: boolean; taken(id: string): boolean; slug(s: string): string }): string | null {
  if (ctx.used) return null;
  const was = ctx.slug(cur.name.en ?? cur.name.fr);
  const now = ctx.slug(next.name.en ?? next.name.fr);
  if (!now || now === was || now === cur.id) return null;
  // Only an id the tool made from the name moves (a desk-chosen id stays).
  if (cur.id !== was && !new RegExp(`^${was.replace(/[-]/g, '\\-')}-\\d+$`).test(cur.id)) return null;
  let id = now;
  for (let i = 2; ctx.taken(id); i++) id = `${now}-${i}`;
  return id;
}

/**
 * Review B2: an offer renamed by `renamedOfferId` keeps its own payroll wage type
 * (`CompanyConfig.payroll.byOffer`). Null = nothing to move.
 */
export function payrollAfterRename<P extends { byOffer?: Record<string, unknown> }>(payroll: P | undefined, from: string, to: string): P | null {
  if (!payroll?.byOffer || !(from in payroll.byOffer)) return null;
  const { [from]: wage, ...rest } = payroll.byOffer;
  return { ...payroll, byOffer: { ...rest, [to]: wage } };
}
