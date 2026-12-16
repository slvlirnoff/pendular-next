/**
 * F7 travel claims (E10 employee, A17 desk), shared by the API (routes/claims.ts) and the fixture
 * API (mock mode): one set of rules over a small store, so both answer the same.
 *
 * Rules (review page, Cyprien 10 Dec):
 * - trip mobility costs only: PT tickets priced against the route planner price kept on the trip, the km
 *   allowance for an own car, parking; no meals, hotels or per diems;
 * - the reference leaves out what the person's pass covers; a pass covering it all is recorded at
 *   CHF 0, no receipt;
 * - within `claims.autoApproveWithinPct` of the reference and nothing else stopping it, approved on
 *   sending (a saver ticket below the reference is refunded as paid); otherwise it waits for the desk
 *   with its reasons (`ClaimStop`);
 * - approved claims are paid with the salary of the first payroll month still open before its
 *   cut-off (`travelRefund` ledger lines); shown as paid once that month is closed;
 * - trips outside the policy (approval pending, or a reason given) are approved or refused by the desk.
 */
import { addDays, monthOf } from '../engine/dates.js';
import { checkClaim, kmAllowance } from '../fleet/refund.js';
import { nextMonth, payrollMonthOf } from '../engine/payroll.js';
import { modulesOf, travelPolicyOf } from '../config.js';
import { fmtChf, fmtDate, fmtMonth } from '../format.js';
import { textPdf, type PdfLine } from '../proofs.js';
import type {
  BusinessTrip,
  CarReason,
  Chf,
  ClaimKind,
  ClaimStatus,
  ClaimTitle,
  ClaimStop,
  CompanyConfig,
  DamageReport,
  DeskUserId,
  Employee,
  EmployeeId,
  ExpenseClaim,
  FleetBooking,
  FleetVehicle,
  IsoDate,
  Site,
  IsoDateTime,
  IsoMonth,
  Lang,
  Localized,
  PayrollMonth,
  PtPass,
  RefundReference,
  TextRef,
  TravelPolicy,
} from '../types.js';
import type { News } from './notify.js';
import type {
  ClaimAnswerBody,
  ClaimBody,
  ClaimDecideBody,
  ClaimList,
  ClaimPrompt,
  ClaimResult,
  ClaimRowDesk,
  ClaimRowMe,
  DamageRowDesk,
  FleetWho,
  MyClaims,
  PtPassBody,
  TravelInbox,
  TripCheck,
  TripDecideBody,
  TripDeskView,
  TripEvent,
  TripList,
  TripListRow,
  TripListView,
  TripPhase,
  TripRowDesk,
} from './fleet.js';
import { internalCharge, kmDriven } from '../fleet/usage.js';

export interface ClaimStore {
  config(): CompanyConfig;
  today(): IsoDate;
  now(): IsoDateTime;
  claims(): ExpenseClaim[];
  putClaim(c: ExpenseClaim): void;
  trips(): BusinessTrip[];
  putTrip(t: BusinessTrip): void;
  /** The person, with the pass on file (`ptPass`). */
  employee(id: EmployeeId): Employee | undefined;
  putPass(id: EmployeeId, pass: PtPass): void;
  who(id: EmployeeId): FleetWho;
  vehicles(): FleetVehicle[];
  damage(): DamageReport[];
  /** A refused trip frees its pool vehicle booking (absent store = nothing to free). */
  fleetBooking?(id: string): FleetBooking | undefined;
  putFleetBooking?(b: FleetBooking): void;
  payrollMonths(): PayrollMonth[];
  /** Where the desk opens a receipt (an upload, or the demo's sample receipt). */
  receiptUrl(c: ExpenseClaim): string | undefined;
  notify(n: News): void;
  newId(prefix: 'EC-' | 'BT-'): string;
  /** A desk user's name (trip history: who approved, who refunded). Absent = the id. */
  deskName?(id: string): string | undefined;
  /** The person's site: where a trip recorded after the fact starts. */
  site?(id: string): Site | undefined;
}

/** An answer the route turns into an HTTP error. */
export class ClaimError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const ref = (key: string, fallback: string, params?: Record<string, string | number>): TextRef => ({ key, fallback, ...(params ? { params } : {}) });
const KINDS: ClaimKind[] = ['ptTicket', 'kmAllowance', 'parking', 'other'];
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const chfText = (x: Chf) => fmtChf(x, { decimals: 2 });

/** Modes whose trip leaves something to claim (a pool vehicle or video has nothing). */
const CLAIM_KIND: Partial<Record<string, ClaimKind>> = { pt: 'ptTicket', ownCar: 'kmAllowance' };

const STOP_TEXT: Record<ClaimStop, string> = {
  overReference: 'Over the route planner price by more than the tolerance.',
  fullFareNoHalfFare: 'Full fare paid: no half-fare travelcard on file.',
  firstClass: '1st class ticket; the reference is 2nd class.',
  late: 'Sent after the claim deadline.',
  noReceipt: 'No receipt attached.',
  poolCarFree: 'A fleet car was free for this trip.',
  noReference: 'No route planner price kept for this trip.',
  other: 'Not a ticket, km or parking: check it.',
};

/** Why a claim stopped, in words (keys `travel.stop.*`). */
export function stopText(s: ClaimStop, policy: TravelPolicy): TextRef {
  if (s === 'overReference') return ref('travel.stop.overReference', `Over the route planner price by more than ${policy.claims.autoApproveWithinPct} %.`, { pct: policy.claims.autoApproveWithinPct });
  if (s === 'firstClass' && policy.ptRefund.firstClassAboveMin !== null) {
    const h = policy.ptRefund.firstClassAboveMin / 60;
    return ref('travel.stop.firstClassAbove', `1st class allowed only above ${h} h each way.`, { h });
  }
  if (s === 'late') return ref('travel.stop.late', `Sent more than ${policy.claims.withinDays} days after the trip.`, { days: policy.claims.withinDays });
  return ref(`travel.stop.${s}`, STOP_TEXT[s]);
}

/** The payroll month an approval made today is paid with: this month until its cut-off, else the next open one. */
export function payMonthFor(today: IsoDate, s: Pick<ClaimStore, 'payrollMonths' | 'config'>): IsoMonth {
  const inp = { months: s.payrollMonths(), config: s.config() };
  let m = monthOf(today);
  const first = payrollMonthOf(m, inp);
  if (first.status === 'closed' || today > first.cutOffOn) m = nextMonth(m);
  for (let i = 0; i < 24 && payrollMonthOf(m, inp).status === 'closed'; i++) m = nextMonth(m);
  return m;
}

/** The status the person and the desk see: approved and its payroll month closed = paid. */
export function shownStatus(c: ExpenseClaim, months: PayrollMonth[]): ClaimStatus {
  if (c.status === 'approved' && c.payrollMonth && months.some((m) => m.month === c.payrollMonth && m.status === 'closed')) return 'paid';
  return c.status;
}

const MONTH_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (m: IsoMonth) => MONTH_EN[Number(m.slice(5, 7)) - 1] ?? m;

/** The trip's reference price: the PT option it was planned with (or its facts), as shown at the time. */
export function referenceOfTrip(t: BusinessTrip): RefundReference | null {
  const chosen = t.chosen ? t.options.find((o) => o.id === t.chosen!.optionId) : undefined;
  return chosen?.reference ?? t.options.find((o) => o.mode === 'pt')?.reference ?? t.facts?.pt?.reference ?? null;
}

/** Own car: km both ways (the option's km one way, doubled for a return trip). */
export function kmOfTrip(t: BusinessTrip): number | null {
  const own = t.options.find((o) => o.mode === 'ownCar') ?? t.options.find((o) => o.km !== undefined);
  const km = own?.km ?? t.facts?.car?.km;
  if (km === undefined) return null;
  return Math.round(km * (t.returnAt !== null ? 2 : 1));
}

/** A pool car of the trip's site was free when it was searched (own car then needs the desk's yes). */
const poolCarWasFree = (t: BusinessTrip) => t.approval !== 'approved' && t.options.some((o) => o.mode === 'fleetCar' && (o.free ?? 0) > 0);

/** The title parts of a claim the person gave no words for (B8: each screen says them in its language). */
function titleOf(t: BusinessTrip, kind: ClaimKind, km?: number | null): ClaimTitle {
  const to = t.to.label.split(',').slice(-1)[0]!.trim() || t.to.label;
  if (kind === 'kmAllowance') return { kind: 'car', from: t.from.label, to, ...(km ? { km } : {}) };
  if (kind === 'parking') return { kind: 'parking', to };
  return { kind: 'train', from: t.from.label.replace(' HQ', ''), to, ...(t.returnAt !== null ? { back: true } : {}) };
}

const TITLE_WORDS: Record<Lang, { train: string; car: string; parking: string; back: string }> = {
  fr: { train: 'Train', car: 'Voiture privée', parking: 'Parking', back: ' et retour' },
  en: { train: 'Train', car: 'Own car', parking: 'Parking', back: ' and back' },
  de: { train: 'Zug', car: 'Privatauto', parking: 'Parkieren', back: ' und zurück' },
  it: { train: 'Treno', car: 'Auto privata', parking: 'Parcheggio', back: ' e ritorno' },
};

/**
 * B8 (Y12): a claim's title in a language: the tool's own title in words of that language, else
 * what the person wrote ("Train Lausanne → Fribourg and back", "Zug Lausanne → Fribourg und zurück").
 */
export function claimTitle(c: Pick<ExpenseClaim, 'description' | 'title'>, lang: Lang): string {
  const x = c.title;
  if (!x) return c.description;
  const w = TITLE_WORDS[lang] ?? TITLE_WORDS.fr;
  if (x.kind === 'parking') return `${w.parking}, ${x.to}`;
  if (x.kind === 'car') return `${w.car} ${x.from ?? ''} → ${x.to}${x.km ? `, ${x.km} km` : ''}`;
  return `${w.train} ${x.from ?? ''} → ${x.to}${x.back ? w.back : ''}`;
}

function describe(t: BusinessTrip, kind: ClaimKind, km?: number | null): string {
  return claimTitle({ description: '', title: titleOf(t, kind, km) }, 'en');
}

/** The status line of one of my claims ("Paid, Dec salary", "Waiting for the desk", "Covered by pass"). */
function lineOf(c: ExpenseClaim, months: PayrollMonth[]): TextRef {
  const st = shownStatus(c, months);
  if (c.coveredByPass) return ref('travel.claims.line.covered', 'Covered by pass');
  if (st === 'paid') return ref('travel.claims.line.paid', `Paid, ${monthName(c.payrollMonth!)} salary`, { month: c.payrollMonth! });
  if (st === 'approved') return ref('travel.claims.line.approved', `Approved, paid with the ${monthName(c.payrollMonth!)} salary`, { month: c.payrollMonth!, chf: chfText(c.approvedChf ?? 0) });
  if (st === 'refused') return ref('travel.claims.line.refused', `Refused: ${c.decision?.note ?? ''}`, { note: c.decision?.note ?? '' });
  if (st === 'sent' && c.questions?.length) {
    const q = c.questions.at(-1)!;
    if (q.answer) return ref('travel.claims.line.answered', 'Answered, waiting for the desk');
    return ref('travel.claims.line.asked', `The desk asks: ${q.note}`, { note: q.note });
  }
  return ref('travel.claims.line.waiting', 'Waiting for the desk');
}

/** A sample receipt for a seeded claim (demo only), so the desk opens something beside the reference. */
export function sampleReceiptPdf(c: ExpenseClaim, e: Pick<Employee, 'firstName' | 'lastName'> | undefined): Uint8Array {
  const dmy = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
  const legs = c.reference?.ways.flatMap((w) => w.legs.filter((l) => !l.covered).map((l) => `${l.from} - ${l.to}${l.line ? ` (${l.line})` : ''}`)) ?? [];
  const cls = c.receiptClass ?? c.reference?.fareClass ?? '2';
  const lines: PdfLine[] = [
    { text: c.kind === 'parking' ? 'Demo Parking SA' : 'Demo Transports publics', size: 16, bold: true },
    { text: 'Quittance / Receipt', size: 14, bold: true, gap: 30 },
    { text: `Date: ${dmy(c.date)}`, size: 11 },
    ...(e ? [{ text: `Voyageur / Traveller: ${e.firstName} ${e.lastName}`, size: 11, gap: 18 }] : []),
    { text: c.description, size: 11, gap: 24 },
    ...legs.slice(0, 6).map((l) => ({ text: l, size: 10 })),
    ...(c.kind === 'ptTicket' ? [{ text: `Classe / Class: ${cls}`, size: 11, gap: 18 }] : []),
    { text: `Montant paye / Amount paid: ${chfText(c.claimedChf)}`, size: 13, bold: true, gap: 22 },
    { text: 'DEMO SAMPLE - generated for the Pendular demo, not a real document', size: 8, gap: 26 },
  ];
  return textPdf(lines);
}

const REASON_TEXT: Record<CarReason, string> = { equipment: 'Equipment to carry', severalStops: 'Several stops', noPtBack: 'No PT back', other: 'Other reason' };

const L = (fr: string, en: string, de: string, it: string): Localized => ({ fr, en, de, it });

/**
 * The approved-claim news: amount, the salary month in words, and why less than claimed was
 * refunded (the route planner price, or the desk's amount and note).
 */
function approvedBody(c: ExpenseClaim, chf: number, month: IsoMonth, note: string, action: string): Localized {
  const amount = chfText(chf);
  const claimed = chfText(c.claimedChf);
  const m = (lang: Lang) => fmtMonth(month, lang);
  const head: Record<Lang, string> = {
    fr: `${claimTitle(c, 'fr')} : ${amount}, versé avec le salaire de ${m('fr')}.`,
    en: `${claimTitle(c, 'en')}: ${amount}, paid with the ${m('en')} salary.`,
    de: `${claimTitle(c, 'de')}: ${amount}, ausbezahlt mit dem Lohn ${m('de')}.`,
    it: `${claimTitle(c, 'it')}: ${amount}, pagato con lo stipendio di ${m('it')}.`,
  };
  if (chf >= c.claimedChf) return head;
  const paths = action === 'refundReference' || (c.referenceChf !== undefined && Math.abs(c.referenceChf - chf) < 0.005);
  const why: Record<Lang, string> = paths
    ? {
        fr: ` Le remboursement suit le prix de ce trajet selon le planificateur d’itinéraires, au lieu des ${claimed} demandés.`,
        en: ` The refund follows the route planner price for this trip, instead of the ${claimed} claimed.`,
        de: ` Erstattet wird der Preis dieser Reise laut Routenplaner statt der beantragten ${claimed}.`,
        it: ` Il rimborso segue il prezzo di questo viaggio secondo il pianificatore, invece dei ${claimed} richiesti.`,
      }
    : {
        fr: ` Le bureau de la mobilité a remboursé une partie des ${claimed} demandés.`,
        en: ` The mobility desk refunded part of the ${claimed} claimed.`,
        de: ` Das Mobilitätsbüro hat einen Teil der beantragten ${claimed} erstattet.`,
        it: ` L’ufficio mobilità ha rimborsato una parte dei ${claimed} richiesti.`,
      };
  const quoted: Record<Lang, string> = note ? { fr: ` « ${note} »`, en: ` “${note}”`, de: ` „${note}“`, it: ` «${note}»` } : { fr: '', en: '', de: '', it: '' };
  return { fr: head.fr + why.fr + quoted.fr, en: head.en + why.en + quoted.en, de: head.de + why.de + quoted.de, it: head.it + why.it + quoted.it };
}

export function claimOps(s: ClaimStore) {
  const policy = () => travelPolicyOf(s.config());
  const months = () => s.payrollMonths();
  const tripById = (id: string) => s.trips().find((t) => t.id === id);
  const claimById = (id: string) => s.claims().find((c) => c.id === id);
  const passOf = (id: EmployeeId) => s.employee(id)?.ptPass ?? null;
  /** A new claim id no claim uses yet (the store's counter may start below the demo file's EC-* ids). */
  const freshId = (prefix: 'EC-' | 'BT-' = 'EC-'): string => {
    const taken = new Set(prefix === 'EC-' ? s.claims().map((c) => c.id) : s.trips().map((t) => t.id));
    for (let i = 0; i < 100_000; i++) {
      const id = s.newId(prefix);
      if (!taken.has(id)) return id;
    }
    throw new Error(`No free ${prefix} id`);
  };
  const openClaimsOf = (t: BusinessTrip) => (t.claimIds ?? []).map(claimById).filter((c): c is ExpenseClaim => !!c && c.status !== 'refused');
  /**
   * What other tickets of the trip already take from its Paths price: approved or paid ones at what
   * was paid out, waiting ones at what they claim (never above the price).
   */
  const ticketsUsed = (t: BusinessTrip, refundable: Chf, exceptId?: string, approvedOnly = false): Chf =>
    r2(
      openClaimsOf(t)
        .filter((c) => c.kind === 'ptTicket' && c.id !== exceptId && c.status !== 'draft' && (!approvedOnly || c.status === 'approved' || c.status === 'paid'))
        .reduce((a, c) => a + (c.status === 'approved' || c.status === 'paid' ? (c.approvedChf ?? 0) : Math.min(c.claimedChf, refundable)), 0),
    );
  /** The Paths reference a ticket claim has left now: its price less what other approved tickets of the trip took. */
  const referenceLeft = (c: ExpenseClaim): Chf | undefined => {
    if (c.referenceChf === undefined || c.kind !== 'ptTicket' || !c.tripId || !c.reference) return c.referenceChf;
    const t = tripById(c.tripId);
    if (!t) return c.referenceChf;
    return r2(Math.max(0, Math.min(c.referenceChf, c.reference.refundableChf - ticketsUsed(t, c.reference.refundableChf, c.id, true))));
  };

  /** The prompt for a trip with something left to claim, or null. */
  const promptOf = (t: BusinessTrip): ClaimPrompt | null => {
    const kind = t.chosen ? CLAIM_KIND[t.chosen.mode] : undefined;
    // Cyprien 10 Dec: a train ticket can be claimed once bought, before the trip; km only after it.
    const ahead = t.date > s.today();
    if (!kind || t.status === 'cancelled' || t.status === 'draft' || (ahead && kind !== 'ptTicket') || t.approval === 'refused' || t.approval === 'pending') return null;
    // Km once per trip; tickets until they take the whole Paths price (a return ticket bought later).
    if (kind === 'kmAllowance' && openClaimsOf(t).some((c) => c.kind === kind)) return null;
    if (kind === 'ptTicket' && openClaimsOf(t).some((c) => c.kind === kind && (c.coveredByPass || !c.reference))) return null;
    const p = policy();
    const dueOn = addDays(t.date, p.claims.withinDays);
    if (dueOn < s.today()) return null;
    const toLabel = t.to.label;
    if (kind === 'kmAllowance') {
      const km = kmOfTrip(t);
      const chf = km === null ? 0 : kmAllowance(km, p);
      return { trip: t, kind, toLabel, reference: null, ...(km !== null ? { km } : {}), referenceChf: chf, line: ref('travel.claims.prompt.km', `${km ?? '?'} km × CHF ${p.ownCar.kmAllowanceChf.toFixed(2)} = ${chfText(chf)}`, { km: km ?? '?', rate: p.ownCar.kmAllowanceChf.toFixed(2), chf: chfText(chf) }), coveredByPass: false, dueOn };
    }
    const reference = referenceOfTrip(t);
    const covered = !!reference && reference.fullChf > 0 && reference.refundableChf === 0;
    const used = reference && openClaimsOf(t).length ? ticketsUsed(t, reference.refundableChf) : 0;
    if (reference && !covered && used >= reference.refundableChf - 0.005) return null;
    if (covered && openClaimsOf(t).some((c) => c.kind === kind)) return null;
    const chf = r2(Math.max(0, (reference?.refundableChf ?? 0) - used));
    return {
      trip: t,
      kind,
      toLabel,
      reference,
      referenceChf: chf,
      line: covered ? ref('travel.claims.prompt.covered', 'Your pass covers the whole trip: nothing to refund.') : reference ? ref('travel.claims.prompt.upTo', `Refund up to ${chfText(chf)}`, { chf: chfText(chf) }) : ref('travel.claims.prompt.noReference', 'No route planner price kept for this trip: the desk checks your receipt.'),
      coveredByPass: covered,
      dueOn,
      ...(ahead ? { beforeTrip: true } : {}),
    };
  };

  const rowMe = (c: ExpenseClaim): ClaimRowMe => ({ claim: { ...c, status: shownStatus(c, months()) }, line: lineOf(c, months()) });

  /** What sending did, in words. */
  const doneText = (c: ExpenseClaim): TextRef => {
    if (c.coveredByPass) return ref('travel.claims.done.covered', 'Recorded: covered by your pass, nothing to refund.');
    // R6 (N-14): a km claim has no Paths price to match: it is the km allowance.
    if (c.status === 'approved' && c.kind === 'kmAllowance') return ref('travel.claims.done.approvedKm', `Km allowance approved, ${chfText(c.approvedChf ?? 0)} paid with the ${monthName(c.payrollMonth!)} salary.`, { month: c.payrollMonth!, chf: chfText(c.approvedChf ?? 0) });
    if (c.status === 'approved') return ref('travel.claims.done.approved', `Matches the route planner price: approved, paid with the ${monthName(c.payrollMonth!)} salary.`, { month: c.payrollMonth!, chf: chfText(c.approvedChf ?? 0) });
    return ref('travel.claims.done.waiting', 'Sent. It differs from the route planner price, so the desk checks it.');
  };

  const deskRow = (c: ExpenseClaim): ClaimRowDesk => {
    const url = s.receiptUrl(c);
    const answered = c.questions?.at(-1)?.answer?.receipt;
    const answerUrl = answered ? s.receiptUrl({ ...c, receipt: answered }) : undefined;
    const p = policy();
    return {
      claim: { ...c, status: shownStatus(c, months()) },
      who: s.who(c.employeeId),
      title: c.description,
      ...(url ? { receiptUrl: url } : {}),
      ...(answerUrl ? { answerReceiptUrl: answerUrl } : {}),
      why: (c.stops?.length ? c.stops : ['other' as ClaimStop]).map((x) => stopText(x, p)),
      ...(referenceLeft(c) !== undefined ? { refundReferenceChf: referenceLeft(c) } : {}),
    };
  };

  const tripRow = (t: BusinessTrip): TripRowDesk => {
    const opt = t.chosen ? (t.options.find((o) => o.id === t.chosen!.optionId) ?? t.options.find((o) => o.mode === t.chosen!.mode)) : undefined;
    const mode = t.chosen?.mode ?? 'pt';
    const what = mode === 'fleetCar' ? (opt?.categoryId === 'van' ? 'Van' : 'Fleet car') : mode === 'ownCar' ? 'Own car' : mode === 'fleetBike' ? 'Fleet e-bike' : 'Trip';
    const to = t.to.label.split(',').slice(-1)[0]!.trim();
    const state: TripRowDesk['state'] = t.approval === 'approved' ? 'approved' : t.approval === 'refused' ? 'refused' : t.approval === 'pending' ? 'asksDesk' : 'reasonGiven';
    const note = t.chosen?.reason?.note;
    // The reason's note is shown beside it (TripRowDesk.reason); a reason without a note says its kind.
    const why: TextRef = opt?.verdict.text
      ? opt.verdict.text
      : !note && t.chosen?.reason
          ? ref(`travel.reason.${t.chosen.reason.kind}`, REASON_TEXT[t.chosen.reason.kind])
          : ref('travel.trips.outside', 'Outside the policy');
    return { trip: t, who: s.who(t.employeeId), title: `${what} to ${to}, ${t.date}`, why, ...(t.chosen?.reason ? { reason: t.chosen.reason } : {}), state };
  };

  const decideOne = (c: ExpenseClaim, b: ClaimDecideBody, by: DeskUserId): ExpenseClaim => {
    if (c.status !== 'sent') throw new ClaimError(409, 'notWaiting', `Claim ${c.id} is ${c.status}, not waiting for the desk`);
    const at = s.now();
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 500) : '';
    if (b.action === 'ask') {
      if (!note) throw new ClaimError(400, 'badRequest', 'Write the question');
      const out: ExpenseClaim = { ...c, questions: [...(c.questions ?? []), { by, at, note }] };
      s.putClaim(out);
      s.notify({ employeeId: c.employeeId, claimId: c.id, kind: 'travel', title: L('Question sur votre demande de remboursement', 'A question about your travel claim', 'Eine Frage zu Ihrem Spesenantrag', 'Una domanda sulla sua richiesta di rimborso'), body: L(`${claimTitle(c, 'fr')} : ${note}`, `${claimTitle(c, 'en')}: ${note}`, `${claimTitle(c, 'de')}: ${note}`, `${claimTitle(c, 'it')}: ${note}`), action: { kind: 'claim', label: L('Voir mes remboursements', 'See my claims', 'Meine Spesen ansehen', 'Vedi i miei rimborsi') } });
      return out;
    }
    if (b.action === 'refuse') {
      if (!note) throw new ClaimError(400, 'badRequest', 'Say why it is refused');
      const out: ExpenseClaim = { ...c, status: 'refused', decision: { by, at, action: 'refuse', note } };
      s.putClaim(out);
      s.notify({ employeeId: c.employeeId, claimId: c.id, kind: 'travel', title: L('Remboursement refusé', 'Travel claim refused', 'Spesenantrag abgelehnt', 'Rimborso rifiutato'), body: L(`${claimTitle(c, 'fr')} : ${note}`, `${claimTitle(c, 'en')}: ${note}`, `${claimTitle(c, 'de')}: ${note}`, `${claimTitle(c, 'it')}: ${note}`), action: { kind: 'claim', label: L('Voir mes remboursements', 'See my claims', 'Meine Spesen ansehen', 'Vedi i miei rimborsi') } });
      return out;
    }
    let chf: Chf;
    if (b.action === 'refundReference') {
      const left = referenceLeft(c);
      if (left === undefined) throw new ClaimError(409, 'noReference', `Claim ${c.id} has no Paths reference: refund as claimed or an amount`);
      chf = Math.min(left, c.claimedChf);
    } else if (b.action === 'refundClaimed') chf = c.claimedChf;
    else if (b.action === 'refundAmount') {
      if (typeof b.chf !== 'number' || !Number.isFinite(b.chf) || b.chf < 0 || b.chf > c.claimedChf) throw new ClaimError(400, 'badRequest', `chf is an amount between 0 and the CHF ${c.claimedChf.toFixed(2)} claimed`);
      chf = b.chf;
    } else throw new ClaimError(400, 'badRequest', 'action is refundReference, refundClaimed, refundAmount, refuse or ask');
    const payrollMonth = payMonthFor(s.today(), s);
    const out: ExpenseClaim = { ...c, status: 'approved', approvedChf: r2(chf), payrollMonth, decision: { by, at, action: b.action, ...(note ? { note } : {}) } };
    s.putClaim(out);
    const amount = chfText(out.approvedChf!);
    s.notify({
      employeeId: c.employeeId,
      claimId: c.id,
      kind: 'travel',
      title: L('Remboursement accepté', 'Travel claim approved', 'Spesenantrag genehmigt', 'Rimborso approvato'),
      body: approvedBody(c, out.approvedChf!, payrollMonth, note, b.action),
      action: { kind: 'claim', label: L('Voir mes remboursements', 'See my claims', 'Meine Spesen ansehen', 'Vedi i miei rimborsi') },
    });
    return out;
  };

  /**
   * J0-J2: the desk's view of trips, built once per call (claims by trip, vehicles). A trip is the
   * parent of its claims; the pool vehicle is what the company paid.
   */
  const desk = () => {
    const today = s.today();
    const ms = months();
    const claimsBy = new Map<string, ExpenseClaim[]>();
    for (const c of s.claims()) if (c.tripId && c.status !== 'draft') claimsBy.set(c.tripId, [...(claimsBy.get(c.tripId) ?? []), c]);
    const vehicles = new Map(s.vehicles().map((v) => [v.id, v]));
    const chosenOf = (t: BusinessTrip) => (t.chosen ? (t.options.find((o) => o.id === t.chosen!.optionId) ?? t.options.find((o) => o.mode === t.chosen!.mode)) : undefined);
    const checkOf = (t: BusinessTrip): TripCheck => (t.approval === 'approved' ? 'approved' : t.approval === 'refused' ? 'refused' : t.approval === 'pending' ? 'approval' : t.chosen?.reason ? 'reason' : 'inside');
    const bookingOf = (t: BusinessTrip) => {
      const b = t.fleetBookingId && s.fleetBooking ? s.fleetBooking(t.fleetBookingId) : undefined;
      if (!b || b.status === 'cancelled') return undefined;
      const v = vehicles.get(b.vehicleId);
      const opt = chosenOf(t);
      const driven = kmDriven(b);
      const km = driven ?? (opt?.km !== undefined ? Math.round(opt.km * (t.returnAt !== null ? 2 : 1)) : undefined);
      const chf = b.chargeChf ?? (v ? internalCharge(b, v, km) : 0);
      return { b, v, km, chf, estimate: b.chargeChf === undefined && driven === null };
    };
    const row = (t: BusinessTrip): TripListRow => {
      const cs = claimsBy.get(t.id) ?? [];
      const check = checkOf(t);
      const waiting = cs.filter((c) => c.status === 'sent').length;
      const refundChf = r2(cs.filter((c) => c.status === 'approved' || c.status === 'paid').reduce((a, c) => a + (c.approvedChf ?? 0), 0));
      const bk = bookingOf(t);
      const prompt = t.recordedAfter ? null : promptOf(t);
      const cancelled = t.status === 'cancelled' || t.approval === 'refused';
      const phase: TripPhase = cancelled ? 'cancelled' : t.date >= today ? 'planned' : waiting || prompt ? 'travelled' : 'settled';
      const opt = chosenOf(t);
      return {
        id: t.id,
        date: t.date,
        who: s.who(t.employeeId),
        ...(t.chosen ? { mode: t.chosen.mode } : {}),
        ...(opt?.categoryId ? { categoryId: opt.categoryId } : {}),
        fromLabel: t.from.label,
        toLabel: t.to.label,
        ...(t.purpose ? { purpose: t.purpose } : {}),
        costCentre: t.costCentre,
        check,
        ...(opt?.verdict.text && check !== 'inside' ? { rule: opt.verdict.text } : {}),
        ...(t.chosen?.reason ? { reason: t.chosen.reason } : {}),
        phase,
        companyChf: bk ? bk.chf : 0,
        refundChf,
        waiting,
        claims: cs.length,
        ...(prompt && !prompt.coveredByPass && prompt.referenceChf > 0 && !cs.some((c) => c.kind === prompt.kind) ? { expectedChf: prompt.referenceChf } : {}),
        needsYou: (check === 'approval' && !cancelled) || waiting > 0,
        ...(t.recordedAfter ? { recordedAfter: true } : {}),
      };
    };
    const nameOf = (id: string) => s.deskName?.(id) ?? id;
    const view = (t: BusinessTrip): TripDeskView => {
      const r = row(t);
      const cs = (claimsBy.get(t.id) ?? []).sort((a, b) => (a.sentAt ?? a.date).localeCompare(b.sentAt ?? b.date) || a.id.localeCompare(b.id));
      const opt = chosenOf(t);
      // The Paths price is the trip's refund budget only when it went by public transport.
      const reference = t.recordedAfter || t.chosen?.mode !== 'pt' ? null : referenceOfTrip(t);
      // Used = refunded tickets only; tickets still waiting are decided against what is left.
      const used = reference ? r2(cs.filter((c) => c.kind === 'ptTicket' && (c.status === 'approved' || c.status === 'paid')).reduce((a, c) => a + (c.approvedChf ?? 0), 0)) : 0;
      const bk = bookingOf(t);
      const prompt = t.recordedAfter ? null : promptOf(t);
      const ev: TripEvent[] = [];
      const kindWord: Record<ClaimKind, string> = { ptTicket: 'Ticket', kmAllowance: 'Km', parking: 'Parking', other: 'Other cost' };
      if (t.recordedAfter) ev.push({ at: t.createdAt, text: ref('travel.ev.recorded', 'Recorded with a claim') });
      else ev.push({ at: t.createdAt, text: ref('travel.ev.searched', 'Searched') });
      if (t.chosen) ev.push({ at: t.chosen.at, text: ref(`travel.ev.chose.${t.chosen.mode}`, `Chose: ${t.chosen.mode}`) });
      if (t.approvalDecision) ev.push({ at: t.approvalDecision.at, text: ref(t.approval === 'refused' ? 'travel.ev.refused' : 'travel.ev.approved', t.approval === 'refused' ? 'Refused' : 'Approved'), by: nameOf(t.approvalDecision.by) });
      if (bk?.b.checkOut) ev.push({ at: bk.b.checkOut.at, text: ref('travel.ev.out', 'Vehicle taken') });
      if (bk?.b.returned) ev.push({ at: bk.b.returned.at, text: ref('travel.ev.returned', `Vehicle returned, ${bk.km ?? 0} km`, { km: bk.km ?? 0 }) });
      if (t.status === 'cancelled') ev.push({ at: t.createdAt, text: ref('travel.ev.cancelled', 'Cancelled') });
      for (const c of cs) {
        const kind = ref(`travel.ev.kind.${c.kind}`, kindWord[c.kind]);
        ev.push({ at: c.sentAt ?? `${c.date}T18:00:00`, text: ref('travel.ev.sent', `${kindWord[c.kind]} sent: ${chfText(c.claimedChf)}`, { kind: kind.key, chf: chfText(c.claimedChf) }) });
        for (const q of c.questions ?? []) {
          ev.push({ at: q.at, text: ref('travel.ev.asked', `Question: ${q.note}`, { note: q.note }), by: nameOf(q.by) });
          if (q.answer) ev.push({ at: q.answer.at, text: ref('travel.ev.answered', `Answer: ${q.answer.text}`, { note: q.answer.text }) });
        }
        if (c.autoApproved && (c.status === 'approved' || c.status === 'paid')) ev.push({ at: c.sentAt ?? `${c.date}T18:00:00`, text: ref('travel.ev.auto', `${kindWord[c.kind]} approved on sending: ${chfText(c.approvedChf ?? 0)}`, { kind: kind.key, chf: chfText(c.approvedChf ?? 0) }) });
        if (c.decision) ev.push({ at: c.decision.at, text: c.decision.action === 'refuse' ? ref('travel.ev.claimRefused', `${kindWord[c.kind]} refused`, { kind: kind.key }) : ref('travel.ev.refunded', `${kindWord[c.kind]} refunded: ${chfText(c.approvedChf ?? 0)}`, { kind: kind.key, chf: chfText(c.approvedChf ?? 0) }), by: nameOf(c.decision.by) });
        const st = shownStatus(c, ms);
        if (st === 'paid' && c.payrollMonth) {
          const pm = payrollMonthOf(c.payrollMonth, { months: ms, config: s.config() });
          ev.push({ at: `${pm.payOn ?? `${c.payrollMonth}-25`}T12:00:00`, text: ref('travel.ev.paid', `Paid with the ${monthName(c.payrollMonth)} salary`, { month: c.payrollMonth }) });
        }
      }
      ev.sort((a, b) => a.at.localeCompare(b.at));
      const pending = t.approval === 'pending' && t.status !== 'cancelled';
      return {
        trip: t,
        row: r,
        ...(opt ? { chosen: opt } : {}),
        ...(reference ? { budget: { reference, usedChf: used, leftChf: r2(Math.max(0, reference.refundableChf - used)) } } : {}),
        claims: cs.map(deskRow),
        ...(bk
          ? {
              booking: {
                id: bk.b.id,
                vehicleName: bk.v?.name ?? bk.b.vehicleId,
                ...(bk.v?.plate ? { plate: bk.v.plate } : {}),
                from: bk.b.from,
                to: bk.b.to,
                status: bk.b.status,
                ...(bk.km !== undefined ? { km: bk.km } : {}),
                chf: bk.chf,
                estimate: bk.estimate,
                perKmChf: bk.v?.internalPrice.perKmChf ?? 0,
              },
            }
          : {}),
        ...(prompt && !prompt.coveredByPass && r.expectedChf !== undefined ? { expected: { kind: prompt.kind, chf: prompt.referenceChf, line: prompt.line } } : {}),
        ...(t.approvalDecision ? { approvalBy: nameOf(t.approvalDecision.by) } : {}),
        history: ev,
        can: { approve: pending, refuse: pending || (t.approval === 'none' && !!t.chosen?.reason && t.status === 'planned' && t.date >= today) },
      };
    };
    return { row, view };
  };

  return {
    /** GET /api/me/claims. */
    mine(employeeId: EmployeeId): MyClaims {
      const p = policy();
      const toClaim = s
        .trips()
        .filter((t) => t.employeeId === employeeId)
        .map(promptOf)
        .filter((x): x is ClaimPrompt => !!x)
        .sort((a, b) => b.trip.date.localeCompare(a.trip.date) || a.trip.id.localeCompare(b.trip.id));
      const claims = s
        .claims()
        .filter((c) => c.employeeId === employeeId && c.status !== 'draft')
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
        .map(rowMe);
      return {
        toClaim,
        claims,
        pass: passOf(employeeId),
        policyText: ref('travel.claims.rule', `Claims within ${p.claims.autoApproveWithinPct} % of the route planner price are approved on sending. Send them within ${p.claims.withinDays} days.`, { pct: p.claims.autoApproveWithinPct, days: p.claims.withinDays }),
      };
    },

    /**
     * POST /api/me/claims/:id/answer: the person answers the desk's last question (text, and maybe
     * a new receipt). The claim waits for the desk again, which sees the answer under the question.
     */
    answer(employeeId: EmployeeId, id: string, b: ClaimAnswerBody): ClaimRowMe {
      const c = claimById(id);
      if (!c || c.employeeId !== employeeId) throw new ClaimError(404, 'notFound', `No claim ${id} of yours`);
      const q = c.questions?.at(-1);
      if (c.status !== 'sent' || !q) throw new ClaimError(409, 'noQuestion', 'The desk has no open question on this claim');
      if (q.answer) throw new ClaimError(409, 'answered', 'You already answered; the desk will come back to you');
      const text = typeof b?.text === 'string' ? b.text.trim().slice(0, 1000) : '';
      if (!text) throw new ClaimError(400, 'badRequest', 'Write your answer');
      if (b.receipt !== undefined && (typeof b.receipt !== 'string' || !b.receipt)) throw new ClaimError(400, 'badRequest', 'receipt is a file id from POST /api/files');
      // A new receipt stays with the answer: the claim keeps the one it was sent with.
      const out: ExpenseClaim = {
        ...c,
        questions: [...c.questions!.slice(0, -1), { ...q, answer: { at: s.now(), text, ...(b.receipt ? { receipt: b.receipt } : {}) } }],
      };
      s.putClaim(out);
      return rowMe(out);
    },

    /** HomeView.tripsToClaim. */
    toClaimCount(employeeId: EmployeeId): number {
      // Travel expense switched off: nothing is claimed in the tool.
      if (!modulesOf(s.config()).travelExpense) return 0;
      return s.trips().filter((t) => {
        if (t.employeeId !== employeeId) return false;
        const pr = promptOf(t);
        return !!pr && !pr.beforeTrip;
      }).length;
    },

    /** POST /api/me/claims. */
    send(employeeId: EmployeeId, b: ClaimBody): ClaimResult {
      if (!b || typeof b !== 'object') throw new ClaimError(400, 'badRequest', 'A claim is required');
      if (!KINDS.includes(b.kind)) throw new ClaimError(400, 'badRequest', `kind is one of ${KINDS.join(', ')}`);
      const covered = b.coveredByPass === true;
      if (!covered && (typeof b.claimedChf !== 'number' || !Number.isFinite(b.claimedChf) || b.claimedChf <= 0 || b.claimedChf > 5000)) throw new ClaimError(400, 'badRequest', 'claimedChf is the amount paid, in francs (above 0)');
      if (b.receiptClass !== undefined && b.receiptClass !== '1' && b.receiptClass !== '2') throw new ClaimError(400, 'badRequest', "receiptClass is '1' or '2'");
      if (b.receipt !== undefined && (typeof b.receipt !== 'string' || !b.receipt)) throw new ClaimError(400, 'badRequest', 'receipt is a file id from POST /api/files');
      const p = policy();
      const e = s.employee(employeeId);
      if (!e) throw new ClaimError(404, 'notFound', `No employee ${employeeId}`);
      let trip: BusinessTrip | undefined;
      let reference: RefundReference | null = null;
      let referenceChf: Chf | undefined;
      let km: number | undefined;
      let laterTicket = false;
      let date: IsoDate;
      let description: string;
      let title: ClaimTitle | undefined;
      if (b.tripId) {
        trip = tripById(b.tripId);
        if (!trip || trip.employeeId !== employeeId) throw new ClaimError(404, 'notFound', `No trip ${b.tripId} of yours`);
        // A ticket is claimed once bought, even before the trip; other costs once it is done.
        if (trip.status === 'cancelled' || trip.approval === 'refused') throw new ClaimError(409, 'notClaimable', 'This trip was cancelled or refused');
        if (trip.date > s.today()) {
          // Before the trip: only the train ticket of a trip that is planned by train and not waiting for the desk.
          if (b.kind !== 'ptTicket') throw new ClaimError(409, 'notYet', 'Claim this cost once the trip is done');
          if (trip.status !== 'planned' || trip.approval === 'pending' || !trip.chosen || CLAIM_KIND[trip.chosen.mode] !== 'ptTicket') throw new ClaimError(409, 'notYet', 'Claim a ticket ahead once the trip is planned by public transport');
        }
        // Several claims per trip (two tickets, parking, ...); only the km allowance is once per trip.
        const earlier = openClaimsOf(trip).filter((c) => c.kind === b.kind);
        if (b.kind === 'kmAllowance' && earlier.length) throw new ClaimError(409, 'alreadyClaimed', 'The km of this trip are already claimed');
        date = trip.date;
        if (b.kind === 'ptTicket') {
          reference = referenceOfTrip(trip);
          // A second ticket is checked against what the route planner price leaves after the earlier ones.
          const used = reference ? ticketsUsed(trip, reference.refundableChf) : 0;
          referenceChf = reference ? r2(Math.max(0, reference.refundableChf - used)) : undefined;
          if (reference && earlier.length) laterTicket = true;
        } else if (b.kind === 'kmAllowance') {
          // Km from Paths kept with the trip make the reference; km the person types go to the desk (no reference).
          const k = kmOfTrip(trip);
          if (k !== null) {
            km = k;
            referenceChf = kmAllowance(k, p);
          } else if (typeof b.km === 'number' && b.km > 0) km = Math.round(b.km);
        }
        if (typeof b.description === 'string' && b.description.trim()) description = b.description.trim().slice(0, 200);
        else {
          title = titleOf(trip, b.kind, km);
          description = describe(trip, b.kind, km);
        }
      } else {
        if (typeof b.date !== 'string' || !ISO_DAY.test(b.date)) throw new ClaimError(400, 'badRequest', 'date is YYYY-MM-DD (or give the tripId)');
        if (b.date > s.today()) throw new ClaimError(409, 'notYet', 'Claim a trip once it is done');
        if (typeof b.description !== 'string' || !b.description.trim()) throw new ClaimError(400, 'badRequest', 'Say what it was for (description)');
        date = b.date;
        description = b.description.trim().slice(0, 200);
        if (b.kind === 'kmAllowance' && typeof b.km === 'number' && b.km > 0) km = Math.round(b.km);
        // J0 (Cyprien 10 Dec): every claim belongs to a trip. A trip not planned in the tool is recorded first.
        const toText = typeof b.to === 'string' && b.to.trim() ? b.to.trim().slice(0, 120) : description;
        const site = s.site?.(e.siteId);
        const at = site?.location ?? { lat: 0, lon: 0 };
        trip = {
          id: freshId('BT-'),
          employeeId,
          createdAt: s.now(),
          purpose: description,
          from: { kind: 'site', siteId: e.siteId, label: site?.name ?? e.siteId, location: at },
          to: { kind: 'address', label: toText, location: at },
          date,
          time: {},
          returnAt: null,
          costCentre: e.costCentre,
          options: [],
          status: 'done',
          approval: 'none',
          recordedAfter: true,
        };
        // Saved with the claim below (nothing is written when a later check refuses the claim).
      }
      if (covered && b.kind !== 'ptTicket') throw new ClaimError(400, 'badRequest', 'Only a PT ticket can be covered by a pass');
      const claimedChf = covered ? 0 : r2(b.claimedChf);
      const pass = passOf(employeeId);
      const check = checkClaim({ kind: b.kind, claimedChf, date, ...(b.receipt ? { receipt: b.receipt } : {}), ...(covered ? { coveredByPass: true } : {}), ...(b.receiptClass ? { receiptClass: b.receiptClass } : {}) }, referenceChf, p, {
        today: s.today(),
        pass,
        // A later ticket (the return, a missing leg) is a part of the price: no half-fare comparison.
        ...(reference ? { reference: laterTicket ? { fareClass: reference.fareClass, halfFare: false } : reference } : {}),
        ...(trip && b.kind === 'kmAllowance' ? { poolCarWasFree: poolCarWasFree(trip) } : {}),
      });
      const note = typeof b.note === 'string' && b.note.trim() ? b.note.trim().slice(0, 500) : undefined;
      const id = freshId();
      let claim: ExpenseClaim = {
        id,
        employeeId,
        ...(trip ? { tripId: trip.id } : {}),
        kind: b.kind,
        date,
        description,
        ...(title ? { title } : {}),
        claimedChf,
        ...(b.receipt ? { receipt: b.receipt } : {}),
        ...(km !== undefined ? { km } : {}),
        ...(reference ? { reference } : {}),
        ...(referenceChf !== undefined ? { referenceChf } : {}),
        ...(covered ? { coveredByPass: true } : {}),
        ...(b.receiptClass ? { receiptClass: b.receiptClass } : {}),
        costCentre: trip?.costCentre ?? e.costCentre,
        status: 'sent',
        sentAt: s.now(),
        autoApproved: check.autoApproved,
        ...(check.stops.length ? { stops: check.stops } : {}),
        ...(note ? { note } : {}),
      };
      if (check.autoApproved) claim = { ...claim, status: 'approved', approvedChf: check.approvedChf ?? 0, payrollMonth: payMonthFor(s.today(), s) };
      s.putClaim(claim);
      s.putTrip({ ...trip, status: trip.status === 'planned' && trip.date <= s.today() ? 'done' : trip.status, claimIds: [...(trip.claimIds ?? []), id] });
      return { claim: rowMe(claim).claim, done: doneText(claim) };
    },

    /** PUT /api/me/pt-pass: the person declares their pass; the desk checks it against the subsidy proof. */
    setPass(employeeId: EmployeeId, b: PtPassBody): PtPass {
      if (!b || typeof b !== 'object') throw new ClaimError(400, 'badRequest', 'A pass is required');
      if (!['none', 'GA', 'zones', 'route'].includes(b.kind)) throw new ClaimError(400, 'badRequest', 'kind is none, GA, zones or route');
      if (typeof b.halfFare !== 'boolean') throw new ClaimError(400, 'badRequest', 'halfFare is true or false');
      const pass: PtPass = { kind: b.kind, halfFare: b.halfFare, source: 'declared' };
      if (b.kind === 'GA') pass.gaClass = b.gaClass === '1' ? '1' : '2';
      if (b.kind === 'zones') {
        const z = b.zones;
        const zones = Array.isArray(z?.zones) ? z!.zones.map((x) => String(x).trim()).filter(Boolean).slice(0, 30) : [];
        if (!z || typeof z.network !== 'string' || !z.network.trim() || !zones.length) throw new ClaimError(400, 'badRequest', 'A zone pass needs its network and zones');
        pass.zones = { network: z.network.trim().slice(0, 60), zones };
      }
      if (b.kind === 'route') {
        const r = b.route;
        if (!r || typeof r.from !== 'string' || typeof r.to !== 'string' || !r.from.trim() || !r.to.trim()) throw new ClaimError(400, 'badRequest', 'A route pass needs its two stops');
        pass.route = { from: r.from.trim().slice(0, 80), to: r.to.trim().slice(0, 80) };
      }
      if (b.validUntil !== undefined) {
        if (typeof b.validUntil !== 'string' || !ISO_DAY.test(b.validUntil)) throw new ClaimError(400, 'badRequest', 'validUntil is YYYY-MM-DD');
        pass.validUntil = b.validUntil;
      }
      s.putPass(employeeId, pass);
      return pass;
    },

    /** GET /api/travel/inbox?month= (A17). */
    inbox(month: IsoMonth | null): TravelInbox {
      const p = policy();
      const m = month && /^\d{4}-\d{2}$/.test(month) ? month : monthOf(s.today());
      const all = s.claims();
      const inMonth = all.filter((c) => c.status !== 'draft' && (c.sentAt ?? c.date).slice(0, 7) === m);
      const counted = inMonth.filter((c) => c.status !== 'refused' && !c.coveredByPass);
      const waiting = all.filter((c) => c.status === 'sent').sort((a, b) => (a.sentAt ?? a.date).localeCompare(b.sentAt ?? b.date) || a.id.localeCompare(b.id));
      const today = s.today();
      const trips = s
        .trips()
        .filter((t) => {
          if (t.status === 'cancelled' || t.status === 'draft' || !t.chosen) return false;
          if (t.approval === 'pending') return true;
          // J1 (Cyprien 10 Dec): a reason given is inside the policy, nothing to decide (Business trips > Upcoming shows it).
          if (t.approval === 'none') return false;
          // Decided this month: kept with their state.
          return !!t.approvalDecision && t.approvalDecision.at.slice(0, 7) === m;
        })
        .map(tripRow)
        .sort((a, b) => (a.state === 'asksDesk' ? 0 : a.state === 'reasonGiven' ? 1 : 2) - (b.state === 'asksDesk' ? 0 : b.state === 'reasonGiven' ? 1 : 2) || a.trip.date.localeCompare(b.trip.date));
      const vehicles = new Map(s.vehicles().map((v) => [v.id, v]));
      const damage: DamageRowDesk[] = s
        .damage()
        .filter((d) => d.status === 'open' && vehicles.has(d.vehicleId))
        .sort((a, b) => b.at.localeCompare(a.at))
        .map((d) => ({ damage: d, vehicle: vehicles.get(d.vehicleId)!, ...(d.employeeId ? { who: s.who(d.employeeId) } : {}) }));
      const pm = payrollMonthOf(m, { months: months(), config: s.config() });
      return {
        month: m,
        totals: { claims: counted.length, chf: r2(counted.reduce((a, c) => a + (c.approvedChf ?? c.claimedChf), 0)), autoApproved: counted.filter((c) => c.autoApproved).length },
        ...(pm.status === 'open' ? { payrollClosesOn: pm.cutOffOn } : {}),
        claimsOff: waiting.map(deskRow),
        tripsOutside: trips,
        damage,
        ruleText: ref('travel.inbox.rule', `Claims within ${p.claims.autoApproveWithinPct} % of the route planner price are approved automatically.`, { pct: p.claims.autoApproveWithinPct }),
      };
    },

    /** GET /api/travel/claims?month=&status=&employeeId=. `month` filters on the trip's month.
     *  Without a month or an employee it lists the current month (the full history grows every
     *  year); `month=all` lists every claim. */
    list(q: { month?: string | null; status?: string | null; employeeId?: string | null }): ClaimList {
      const ms = months();
      if (q.month === 'all') q = { ...q, month: null };
      else if (!q.month && !q.employeeId) q = { ...q, month: monthOf(s.today()) };
      const rows = s
        .claims()
        .filter((c) => c.status !== 'draft')
        .map((c) => ({ ...c, status: shownStatus(c, ms) }))
        .filter((c) => (!q.month || c.date.slice(0, 7) === q.month || c.payrollMonth === q.month) && (!q.status || c.status === q.status) && (!q.employeeId || c.employeeId === q.employeeId))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
      const byStatus: Partial<Record<ClaimStatus, number>> = {};
      for (const c of rows) byStatus[c.status] = (byStatus[c.status] ?? 0) + 1;
      return {
        claims: rows.map((c) => ({ ...c, who: s.who(c.employeeId) })),
        totals: { chf: r2(rows.filter((c) => c.status === 'approved' || c.status === 'paid').reduce((a, c) => a + (c.approvedChf ?? 0), 0)), byStatus },
      };
    },

    /** POST /api/travel/claims/:id/decide. */
    decide(id: string, b: ClaimDecideBody, by: DeskUserId): ExpenseClaim {
      if (!b || typeof b !== 'object') throw new ClaimError(400, 'badRequest', 'A decision is required');
      const c = claimById(id);
      if (!c) throw new ClaimError(404, 'notFound', `No claim ${id}`);
      return rowMe(decideOne(c, b, by)).claim;
    },

    /** GET /api/travel/trips?view=&month=&employeeId= (J1): the desk's Business trips list. */
    tripList(q: { view?: string | null; month?: string | null; employeeId?: string | null }): TripList {
      const view: TripListView = q.view === 'upcoming' || q.view === 'travelled' || q.view === 'all' ? q.view : 'todo';
      const m = q.month && /^\d{4}-\d{2}$/.test(q.month) ? q.month : monthOf(s.today());
      const today = s.today();
      const ctx = desk();
      const all = s.trips().filter((t) => t.status !== 'draft' && (!q.employeeId || t.employeeId === q.employeeId));
      // Perf G: the views and counts read only the trip and its sent claims (row().needsYou, without
      // building a row), so only the rows shown are built, not one per trip of every year.
      const sent = new Set<string>();
      for (const c of s.claims()) if (c.tripId && c.status === 'sent') sent.add(c.tripId);
      const needsYou = (t: BusinessTrip) => (t.approval === 'pending' && t.status !== 'cancelled') || sent.has(t.id);
      const inView = (t: BusinessTrip, v: TripListView): boolean =>
        v === 'todo' ? needsYou(t) : v === 'upcoming' ? t.date >= today && t.status === 'planned' && t.approval !== 'refused' : t.date.slice(0, 7) === m && (v === 'all' || t.date < today);
      const counts = { todo: 0, upcoming: 0, travelled: 0, all: 0 } as Record<TripListView, number>;
      for (const t of all) for (const v of ['todo', 'upcoming', 'travelled', 'all'] as const) if (inView(t, v)) counts[v]++;
      const shown = all.filter((t) => inView(t, view)).map((t) => ctx.row(t));
      shown.sort((a, b) => (view === 'todo' || view === 'upcoming' ? a.date.localeCompare(b.date) : b.date.localeCompare(a.date)) || a.id.localeCompare(b.id));
      const pay = payMonthFor(today, s);
      const pm = payrollMonthOf(pay, { months: months(), config: s.config() });
      return { view, month: m, rows: shown, counts, payMonth: pay, ...(pm.status === 'open' ? { payrollClosesOn: pm.cutOffOn } : {}), ...(pm.payOn ? { payOn: pm.payOn } : {}) };
    },

    /** GET /api/travel/trips/:id (J2): one trip with its route, policy check, claims, pool vehicle and history. */
    tripView(id: string): TripDeskView {
      const t = tripById(id);
      if (!t || t.status === 'draft') throw new ClaimError(404, 'notFound', `No trip ${id}`);
      return desk().view(t);
    },

    /** POST /api/travel/trips/:id/decide: a trip outside the policy (asking, or with a reason). */
    decideTrip(id: string, b: TripDecideBody, by: DeskUserId): BusinessTrip {
      if (!b || (b.action !== 'approve' && b.action !== 'refuse')) throw new ClaimError(400, 'badRequest', 'action is approve or refuse');
      const t = tripById(id);
      if (!t) throw new ClaimError(404, 'notFound', `No trip ${id}`);
      if (t.status === 'cancelled' || !t.chosen) throw new ClaimError(409, 'notOpen', `Trip ${id} has nothing chosen to decide`);
      if (t.approval !== 'pending' && !(t.approval === 'none' && t.chosen.reason)) throw new ClaimError(409, 'decided', `Trip ${id} is not waiting for the desk (${t.approval})`);
      // J1 (Cyprien 10 Dec): a reason given is inside the policy: nothing to approve; the desk may still refuse it before the trip.
      if (t.approval === 'none' && b.action === 'approve') throw new ClaimError(409, 'insidePolicy', `Trip ${id} is inside the policy (a reason was given): nothing to approve`);
      if (t.approval === 'none' && t.date < s.today()) throw new ClaimError(409, 'decided', `Trip ${id} has taken place`);
      const note = typeof b.note === 'string' ? b.note.trim().slice(0, 500) : '';
      if (b.action === 'refuse' && !note) throw new ClaimError(400, 'badRequest', 'Say why it is refused');
      const at = s.now();
      let out: BusinessTrip = { ...t, approval: b.action === 'approve' ? 'approved' : 'refused', approvalDecision: { by, at, ...(note ? { note } : {}) } };
      // Refused: the pool vehicle it holds is freed; the person searches again (the trip itself stays, refused).
      if (b.action === 'refuse' && t.fleetBookingId && s.fleetBooking && s.putFleetBooking) {
        const bk = s.fleetBooking(t.fleetBookingId);
        if (bk && (bk.status === 'confirmed')) s.putFleetBooking({ ...bk, status: 'cancelled', cancelledAt: at, cancelledBy: by });
      }
      s.putTrip(out);
      const to = t.to.label;
      const day = (lang: Lang) => fmtDate(t.date, lang, { weekday: 'short', today: s.today() });
      s.notify({
        employeeId: t.employeeId,
        tripId: t.id,
        kind: 'travel',
        title: b.action === 'approve' ? L('Déplacement accepté', 'Trip approved', 'Reise genehmigt', 'Trasferta approvata') : L('Déplacement refusé', 'Trip refused', 'Reise abgelehnt', 'Trasferta rifiutata'),
        body:
          b.action === 'approve'
            ? L(`${to}, ${day('fr')} : le bureau mobilité a accepté votre choix.`, `${to}, ${day('en')}: the mobility desk approved your choice.`, `${to}, ${day('de')}: das Mobilitätsbüro hat Ihre Wahl genehmigt.`, `${to}, ${day('it')}: l'ufficio mobilità ha approvato la sua scelta.`)
            : L(`${to}, ${day('fr')} : ${note}`, `${to}, ${day('en')}: ${note}`, `${to}, ${day('de')}: ${note}`, `${to}, ${day('it')}: ${note}`),
        urgent: true,
        action: { kind: 'trip', label: L('Voir le déplacement', 'See the trip', 'Reise ansehen', 'Vedi la trasferta') },
      });
      out = tripById(id) ?? out;
      return out;
    },
  };
}
