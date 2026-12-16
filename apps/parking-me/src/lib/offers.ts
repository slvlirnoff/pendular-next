/**
 * E3 offers and the request form, without React: what the form asks for an offer, the period it
 * asks for, the price line, and what is still missing before sending.
 */
import { offerWindow, type CreateRequestBody, type MyOffer, type ProofInput } from '@pareto/parking/contract';
import { gapBefore, isTemporaryOffer, itemCapOf, latestUntil, oneOffPeriod, stayDays, yearlyAmountFor, type SubsidyPay } from '@pareto/parking';
import { addDays, isWeekend } from '@pareto/parking/dates';
import type { DocumentKind, Grant, Localized, Offer, ProofItem, Vehicle } from '@pareto/parking';

/** Where asking for an offer happens: the request form, or the book screen for days. */
export type AskWhere = 'form' | 'book' | 'release' | 'none';

export function askWhere(o: Offer): AskWhere {
  if (o.type === 'occasional') return 'book';
  if (o.type === 'release') return 'release';
  return 'form';
}

const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/**
 * The period asked for. Yearly round: the next calendar year. Other calendar-year offers: from the
 * first of next month to the end of that year. Monthly permit: next month. One-off: today.
 */
export function defaultPeriod(o: Offer, today: string): { from: string; to: string } | undefined {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  switch (o.calendar.period) {
    case 'calendarYear':
      return o.process === 'tieredRound' ? { from: iso(y + 1, 1, 1), to: iso(y + 1, 12, 31) } : { from: iso(ny, nm, 1), to: iso(ny, 12, 31) };
    case 'month':
      return { from: iso(ny, nm, 1), to: iso(ny, nm, lastDay(ny, nm)) };
    case 'oneOff':
      return { from: today, to: today };
    default:
      return undefined;
  }
}

export interface RequestForm {
  carParkId: string;
  plate: string;
  dependants: number;
  reducedMobility: boolean;
  /** Proofs uploaded (POST /api/files): kind, name and the stored file id. */
  proofs: ProofInput[];
  /** Read the exclusivity note ("you give up your permit"). */
  understood: boolean;
  /** Visitor offer: the guest and the day. */
  visitor: string;
  /** B4: the visitor's car plate, for the gate and reception lists (optional). */
  visitorPlate: string;
  /** B8 (Y12): the visitor's arrival, HH:MM or empty. */
  visitorArrival: string;
  /** sim-world-1: the visitor's last day (empty = one day): every working day from `date` to it is booked. */
  visitorUntil: string;
  date: string;
  /** A switch (PT subsidy instead of a permit): the start date picked, any date from tomorrow. */
  start: string;
  /** Bike subsidy (R2): what was bought (its cap) and the invoice date (the 3 years run from it). */
  item: '' | 'bike' | 'ebike';
  invoiceDate: string;
  /** K3: EV charging wish (asked only with an EV or plug-in hybrid declared). */
  ev: boolean;
  /** K3: the offer's car parks in order of preference (a permit with several car parks). */
  carParkPrefs: string[];
  /** B6 (Y3): a temporary offer's last day (From is `start`). */
  until: string;
}

/** B6 (Y3): a temporary offer (medical parking): the form asks From and Until, up to the longest stay. */
export const asksStay = (o: Offer): boolean => isTemporaryOffer(o);

/** B6 (Y3): the last Until allowed for a From. */
export const stayMax = (o: Offer, from: string): string => latestUntil(o, from);

/** K3: permits steer which space with wishes; a round or first come assigns from them. */
export const asksWishes = (o: Offer): boolean => o.type === 'yearlyPermit' || o.type === 'monthlyPermit' || o.type === 'carpool';

/** Whether the form ranks car parks instead of picking one. */
export const ranksCarParks = (o: Offer): boolean => asksWishes(o) && o.carParkIds.length > 1;

/** Moves a car park one place up (-1) or down (+1) in the preference list. */
export function moveCarPark(prefs: string[], id: string, by: -1 | 1): string[] {
  const i = prefs.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= prefs.length) return prefs;
  const out = [...prefs];
  [out[i], out[j]] = [out[j]!, out[i]!];
  return out;
}

/** The EV wish shows only with an EV or plug-in hybrid declared. */
export const showsEvWish = (o: Offer, vehicles: Pick<Vehicle, 'kind'>[]): boolean => asksWishes(o) && vehicles.some((v) => v.kind === 'ev' || v.kind === 'phev');

/** The items a bike subsidy asks about, with the cap of each. */
export const bikeItems = (o: Offer): { item: 'bike' | 'ebike'; cap: number | undefined }[] =>
  o.type === 'bikeSubsidy' ? (['bike', 'ebike'] as const).map((item) => ({ item, cap: itemCapOf(o, item) })) : [];

export const emptyForm = (o: Offer, today: string): RequestForm => ({
  carParkId: o.carParkIds[0] ?? '',
  plate: '',
  dependants: 0,
  reducedMobility: false,
  proofs: [],
  understood: false,
  visitor: '',
  visitorPlate: '',
  visitorArrival: '',
  visitorUntil: '',
  date: today,
  start: defaultPeriod(o, today)?.from ?? today,
  item: '',
  invoiceDate: today,
  ev: false,
  carParkPrefs: [...o.carParkIds],
  until: '',
});

/** The plate a form starts with: the declared car (K3), or the motorbike for the motorbike ticket, so nobody types it twice. */
export const firstPlate = (vehicles: Pick<Vehicle, 'plate' | 'kind'>[], motorbike = false): string =>
  motorbike ? (vehicles.find((v) => v.kind === 'motorbike')?.plate ?? '') : (vehicles.find((v) => v.kind !== 'motorbike')?.plate ?? '');

/** Whether the form asks for a plate: offers that declare one, and the motorbike day ticket (Cyprien, 10 Dec). */
export const asksPlate = (o: Pick<Offer, 'type' | 'declaredFields'>): boolean => o.type === 'motorbike' || o.declaredFields.includes('hasPlate');

/** Offers granted at once for a period, and the carpool permit: the employee picks the start (T4, R1). Same rule as the API. */
export const canPickStart = (o: Pick<Offer, 'process' | 'type' | 'calendar'>): boolean => (o.process === 'instant' || o.type === 'carpool') && o.calendar.period === 'calendarYear';

/**
 * The period from a start picked: to the end of that year (from December, to the end of the next).
 * M2: a carpool permit is not a calendar-year permit: it runs to the end of the start's year and is
 * renewed each year while the crew rides, so no December rule (`carpool`).
 */
export function periodFrom(start: string, carpool = false): { from: string; to: string } {
  const y = Number(start.slice(0, 4)) + (start.slice(5, 7) === '12' && !carpool ? 1 : 0);
  return { from: start, to: `${y}-12-31` };
}

/** One thing a request gives up, for the start picked: a grant ending the day before, or a request withdrawn. */
export interface GiveUp {
  offerId: string;
  offerName?: Localized;
  sentence: Localized;
  /** A grant ends on this day; absent for a request that is withdrawn. */
  endsOn?: string;
}

/**
 * What asking gives up for the start picked: a grant still running then ends the day before the
 * start; a grant over by then is kept; a live request of the group is withdrawn.
 */
export function givesUpFrom(m: MyOffer, grants: Pick<Grant, 'id' | 'to' | 'endedOn'>[], start: string | undefined): GiveUp[] {
  return m.givesUp.flatMap((g): GiveUp[] => {
    const base = { offerId: g.offerId, sentence: g.sentence, ...(g.offerName ? { offerName: g.offerName } : {}) };
    if (!g.grantId) return [base];
    const grant = grants.find((x) => x.id === g.grantId);
    if (start && grant && (grant.endedOn ?? grant.to) < start) return [];
    const endsOn = start && canPickStart(m.offer) ? addDays(start, -1) : g.endsOn;
    return [{ ...base, ...(endsOn ? { endsOn } : {}) }];
  });
}

/** The "I understand" tick (A1-02, A8-02): when something is given up, and for a round (decided later, maybe the waitlist). */
export const needsTick = (m: MyOffer, giving: GiveUp[]): boolean => giving.length > 0 || m.offer.process === 'tieredRound';

/** The request window, from the API or worked out from the offer's calendar (same rule as the API). */
export function windowOf(m: MyOffer, today: string): NonNullable<MyOffer['window']> | null {
  return m.window ?? offerWindow(m.offer, today) ?? null;
}

/** Documents the form asks for: the offer's own, plus the disability card when reduced mobility is declared. */
export function documentsAsked(o: Offer, f: Pick<RequestForm, 'reducedMobility'>): DocumentKind[] {
  const docs = [...o.documents];
  if (f.reducedMobility && o.declaredFields.includes('reducedMobility') && !docs.includes('disabilityCard')) docs.push('disabilityCard');
  return docs;
}

/** Translator keys of what is still missing, empty when the form can be sent. */
export function missing(m: MyOffer, f: RequestForm, giving: GiveUp[] = givesUpFrom(m, [], f.start)): string[] {
  const o = m.offer;
  const out: string[] = [];
  if (o.carParkIds.length > 1 && !f.carParkId && !ranksCarParks(o)) out.push('m.form.miss.carPark');
  if (asksPlate(o) && !/^[A-Z]{2}\d{1,6}$/i.test(f.plate.replace(/\s+/g, ''))) out.push('m.form.miss.plate');
  for (const d of documentsAsked(o, f)) if (!f.proofs.some((p) => p.kind === d)) out.push(`m.form.miss.doc.${d}`);
  if (canPickStart(o) && m.earliestStart && !(f.start >= m.earliestStart)) out.push('m.form.miss.start');
  if (needsTick(m, giving) && !f.understood) out.push('m.form.miss.understood');
  if (o.type === 'bikeSubsidy' && !f.item) out.push('m.form.miss.item');
  if (asksStay(o)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.start) || !/^\d{4}-\d{2}-\d{2}$/.test(f.until) || f.until < f.start) out.push('m.b6.miss.until');
    else if (stayDays({ from: f.start, to: f.until }) > (o.maxStayDays ?? 0)) out.push('m.b6.miss.tooLong');
  }
  if (o.type === 'bikeSubsidy' && !/^\d{4}-\d{2}-\d{2}$/.test(f.invoiceDate)) out.push('m.form.miss.invoiceDate');
  if (o.type === 'visitor' && !f.visitor.trim()) out.push('m.form.miss.visitor');
  if ((o.type === 'visitor' || o.type === 'motorbike') && !/^\d{4}-\d{2}-\d{2}$/.test(f.date)) out.push('m.form.miss.date');
  else if (o.type === 'visitor' && f.visitorUntil && f.visitorUntil < f.date) out.push('m.w1.miss.until');
  return out;
}

/** The body sent for a request (visitor days go to bookings instead, see the screen). */
/** "vd  482117" → "VD 482117": the canton, a space, the digits as typed. */
export const normalPlate = (p: string): string => p.trim().toUpperCase().replace(/^([A-Z]{2})\s*/, '$1 ').replace(/\s+/g, ' ');

export function requestBody(m: MyOffer, f: RequestForm, today: string): CreateRequestBody {
  const o = m.offer;
  // A bike subsidy runs from the day it is decided; the request asks from today (Cyprien 13 Dec).
  const bike = o.type === 'bikeSubsidy';
  // B1 (Y13): a round offer asks for the period of its site's round (the window says it), else the usual one.
  const period = bike ? oneOffPeriod(o, today) : asksStay(o) ? { from: f.start, to: f.until } : canPickStart(o) && f.start ? periodFrom(f.start, o.type === 'carpool') : (o.process === 'tieredRound' ? m.window?.period : undefined) ?? defaultPeriod(o, today);
  const proofs = bike ? f.proofs.map((p) => (p.kind === 'bikeInvoice' ? { ...p, ...(f.item ? { item: f.item as ProofItem } : {}), ...(f.invoiceDate ? { documentDate: f.invoiceDate } : {}) } : p)) : f.proofs;
  const declared: CreateRequestBody['declared'] = {};
  if (o.declaredFields.includes('dependants')) declared.dependants = f.dependants;
  if (o.declaredFields.includes('reducedMobility')) declared.reducedMobility = f.reducedMobility;
  if (o.declaredFields.includes('hasPlate') && f.plate.trim()) declared.plates = [normalPlate(f.plate)];
  // K3: a ranked list asks for its first car park; the round assigns down the list (K1).
  const ranked = ranksCarParks(o) && f.carParkPrefs.length ? f.carParkPrefs : null;
  const wishes: NonNullable<CreateRequestBody['wishes']> = {
    ...(asksWishes(o) && f.ev ? { ev: true } : {}),
    ...(ranked ? { carParkPrefs: ranked } : {}),
  };
  const needs = o.declaredFields.includes('reducedMobility') && f.reducedMobility ? { reducedMobility: true } : null;
  // The motorbike day ticket: one day and the plate (a new one becomes the person's motorbike, API).
  if (o.type === 'motorbike') return { offerId: o.id, dates: [f.date], ...(o.carParkIds.length ? { carParkId: f.carParkId || o.carParkIds[0]! } : {}), declared: {}, ...(f.plate.trim() ? { plate: normalPlate(f.plate) } : {}) };
  return {
    offerId: o.id,
    ...(period ? { period } : {}),
    ...(o.carParkIds.length ? { carParkId: ranked ? ranked[0]! : f.carParkId || o.carParkIds[0]! } : {}),
    ...(Object.keys(wishes).length ? { wishes } : {}),
    ...(needs ? { needs } : {}),
    declared,
    ...(proofs.length ? { proofs } : {}),
    ...(f.plate.trim() ? { plate: normalPlate(f.plate) } : {}),
    ...(f.understood ? { acknowledgedGivesUp: true } : {}),
  };
}

/** The price or subsidy line as a translator key with values. */
export function priceLine(o: Offer, carParkId?: string): { key: string; params: Record<string, string | number> } | null {
  // W2 (run 5 O-03): an offer with a subsidy shows its rate, not a price of CHF 0 left on it by the form.
  const zeroPrice = !!o.price && o.price.unit !== 'free' && !o.price.chf && !Object.values(o.price.byCarPark ?? {}).some((x) => x > 0);
  if (o.price && o.price.unit !== 'free' && !(zeroPrice && o.subsidy)) {
    const chf = (carParkId && o.price.byCarPark?.[carParkId]) ?? o.price.chf;
    const range = o.price.byCarPark && !carParkId ? Object.values(o.price.byCarPark) : null;
    if (range && Math.min(...range) !== Math.max(...range)) return { key: `m.price.range.${o.price.unit}`, params: { lo: Math.min(...range), hi: Math.max(...range) } };
    return { key: `m.price.${o.price.unit}`, params: { chf } };
  }
  const s = o.subsidy;
  if (s?.pct && s.capChf) return { key: 'm.subsidy.pct', params: { pct: s.pct, cap: s.capChf } };
  if (s?.capChf && s.everyYears) return { key: 'm.subsidy.capEvery', params: { cap: s.capChf, years: s.everyYears } };
  if (s?.fixedChf && o.type === 'release') return { key: 'm.subsidy.release', params: { chf: s.fixedChf } };
  if (s?.fixedChf) return { key: `m.subsidy.fixed.${s.per}`, params: { chf: s.fixedChf } };
  if (o.price?.unit === 'free') return { key: 'm.price.free', params: {} };
  return null;
}

/** Offers in the order the screen lists them: held, requested, eligible, then not eligible. */
export function sortOffers(xs: MyOffer[]): MyOffer[] {
  const rank = { held: 0, requested: 1, eligible: 2, notEligible: 3 } as const;
  return [...xs].filter((x) => x.offer.type !== 'visitor' || x.status !== 'notEligible').sort((a, b) => rank[a.status] - rank[b.status]);
}

/**
 * B6 (Y8): what a PT subsidy pays from the start picked to its end, prorated by day (the same
 * months and rounding as payroll), when the person's yearly amount is known.
 */
export function switchAmount(m: MyOffer, start: string, today: string): SubsidyPay | undefined {
  if (!m.yearlyChf || !/^\d{4}-\d{2}-\d{2}$/.test(start)) return undefined;
  const p = periodFrom(start);
  return yearlyAmountFor(m.yearlyChf, p.from, p.to, today);
}

/** B6 (Y8): days with no permit and no subsidy before a start picked (a permit ending before it). */
export function switchGap(start: string, grants: Pick<Grant, 'id' | 'kind' | 'offerId' | 'from' | 'to' | 'endedOn'>[], offers: Pick<Offer, 'id' | 'type'>[], today: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return null;
  return gapBefore(start, grants, (id) => offers.find((o) => o.id === id)?.type, today);
}

/** sim-world-1: the days a visitor booking covers: `date`, or every working day (Mon-Fri) from `date` to `visitorUntil`. */
export function visitorDays(f: Pick<RequestForm, 'date' | 'visitorUntil'>): string[] {
  if (!f.visitorUntil || f.visitorUntil <= f.date) return [f.date];
  const out: string[] = [];
  for (let d = f.date; d <= f.visitorUntil; d = addDays(d, 1)) if (!isWeekend(d)) out.push(d);
  return out.length ? out : [f.date];
}
