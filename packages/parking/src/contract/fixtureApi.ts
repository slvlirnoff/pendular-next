/**
 * The contract answered from the demo fixtures, with no server: mock mode (?mock=1) in the
 * browser, and the parking API's fallback until the real store and engine land (W3, W2).
 *
 * State lives in memory, starts from data/demo/seed.json, and is lost on reload. Figures that
 * need the allocation engine or the insights compute are rough stand-ins, flagged
 * `provisional` where the contract has the flag. W3 replaces this with the real Hono app
 * running in the browser on the memory store.
 */
import type { CommuteRecord, Fixtures, SeedFile } from '../fixtures.js';
import { MAX_PROOF_BYTES, applyProofFacts, base64Size, fromBase64, proofFactsProblem, samplePdf, sniffMime, toBase64, withSampleFile } from '../proofs.js';
import type {
  AddressChangeRequest,
  Booking,
  Condition,
  DayPart,
  DeskAction,
  Employee,
  Grant,
  GeocodeQuality,
  InboxReason,
  IsoDate,
  LedgerKind,
  Localized,
  OccupancyCell,
  Offer,
  ParkingRequest,
  PersonaId,
  Placement,
  Proof,
  Release,
  RequestMessage,
  Round,
  RuleField,
  Segment,
  TextRef,
} from '../types.js';
import type {
  CalendarDay,
  CarpoolInvitation,
  DayHolding,
  DecideBody,
  DeskTask,
  EmployeeRow,
  FinanceLine,
  FinderResult,
  GateRow,
  InsightsView,
  HomeDay,
  InboxItem,
  ModeChip,
  MyOffer,
  ProofInput,
  RefreshResult,
  SplitPart,
  StoredFile,
} from './dto.js';
import { offerWindow } from './offerWindow.js';
import { quotaDayStates, roundWithPromoted, splitOverQuota, stillWaiting, waitingQuotaDays } from './quota.js';
import { DECIDED, actionRefusal, isAppealable, askedOf, countGroups, doneText, expectedActions, groupsOf, isPermitOffer, grantRunsOn, placeOf, refusedSentence, reserveFree, roundWaitlistWithTop, standingText, statusAfterRejectedAppeal, topOfWaitlist, whatToCheck, whyText, addressOfLabel, type PinWithLabel } from './deskTask.js';
import { DEMO_USER_HEADER } from './dto.js';
import { prepublishCheck, roundEntrants } from './prepublish.js';
import { crewShares } from '../engine/common.js';
import type { ProcessContext } from '../engine/context.js';
import { freeSpaces, occupancy as engineOccupancy } from '../engine/occupancy.js';
import { backToRound, invoiceOf, lastDayHeld, oneOffPeriod, routeOf } from '../engine/routing.js';
import { FINDER_IDS, FINDER_NAMES, finderCondition, insightsView, modalSplit, runFinder, scope3, scope3Csv, DEFAULT_INSIGHTS_OPTIONS, parkRailUsefulOf, shiftGapOf, startOf, type InsightsInput } from '../insights/index.js';
import { binaryType, matchRoute, PENDING_ROUTES, type RouteKey } from './routes.js';
import { companyConfigOf, quotaRuleOf } from '../config.js';
import { homeLabel, nameTripEnds, withTripSpans } from '../trips.js';
import { buildReportData } from '../report/data.js';
import { accessWorkbook, payrollWorkbook, scope3Workbook, type AccessRow, type PayrollRow } from '../report/workbooks.js';
import { fmtChf } from '../format.js';
import { acceptedSentence, answerEvent, answeredByDesk, answerProblem, lastEmployeeText, markRead, messageEvent, messageProblem, messageSummary, requestOfProposal, threadFor, waitingOnOfRequest, writeMessage, type MessageSide } from './messages.js';

export interface FixtureRequest {
  method: string;
  /** Path with query string, e.g. "/api/occupancy?carParkId=lhq-garage&from=…". */
  url: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface FixtureResponse {
  status: number;
  /** JSON, CSV, or file bytes (XLSX, PDF: `body` is a Uint8Array). */
  contentType: string;
  body: unknown;
}

type Ctx = { params: Record<string, string>; query: URLSearchParams; body: any; user: string | null };
type Handler = (c: Ctx) => unknown | Promise<unknown>;

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const notFound = (what: string): never => {
  throw new HttpError(404, 'notFound', `${what} not found`);
};

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const L = (en: string, fr?: string, de?: string, it?: string): Localized => ({ fr: fr ?? en, en, ...(de !== undefined ? { de } : {}), ...(it !== undefined ? { it } : {}) });
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

function addDays(date: IsoDate, n: number): IsoDate {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const isWeekend = (date: IsoDate) => {
  const wd = new Date(`${date}T12:00:00Z`).getUTCDay();
  return wd === 0 || wd === 6;
};
function nextWorkingDay(date: IsoDate): IsoDate {
  let d = addDays(date, 1);
  while (isWeekend(d)) d = addDays(d, 1);
  return d;
}

/** Rough rule check for mock mode only; W2's `evaluate` replaces it. */
function roughEval(c: Condition | null, v: (f: RuleField) => unknown): boolean {
  if (!c) return true;
  if ('all' in c) return c.all.every((x) => roughEval(x, v));
  if ('any' in c) return c.any.some((x) => roughEval(x, v));
  if ('not' in c) return !roughEval(c.not, v);
  const x = v(c.field);
  if (x === null || x === undefined) return false;
  const val = c.value;
  switch (c.op) {
    case 'lt': return (x as number) < (val as number);
    case 'lte': return (x as number) <= (val as number);
    case 'gt': return (x as number) > (val as number);
    case 'gte': return (x as number) >= (val as number);
    case 'eq': return x === val;
    case 'neq': return x !== val;
    case 'in': return (val as unknown[]).includes(x);
    case 'notIn': return !(val as unknown[]).includes(x);
    case 'between': return (x as number) >= (val as number[])[0]! && (x as number) <= (val as number[])[1]!;
    case 'isTrue': return x === true;
    case 'isFalse': return x === false;
  }
}

export interface FixtureApi {
  handle(req: FixtureRequest): Promise<FixtureResponse>;
  /** Routes this answers (all of them). */
  routes: RouteKey[];
}

/**
 * `opts.seed`: the starting state instead of data/demo/seed.json; mock mode passes the API's own
 * seed (seed.json plus the API's year of history) so both show the same numbers (R4).
 */
export function createFixtureApi(fx: Fixtures, opts: { store?: 'fixtures'; seed?: SeedFile } = {}): FixtureApi {
  let company = clone(fx.company);
  const employees = clone(fx.employees.employees);
  const empById = new Map(employees.map((e) => [e.id, e]));
  const commuteOf = new Map<string, CommuteRecord>(fx.commutes.records.map((r) => [r.employeeId, r]));
  const personaOf = (id: string): PersonaId | undefined => empById.get(id)?.persona;
  const nameOf = (e: Employee) => `${e.firstName} ${e.lastName}`;
  const offerById = new Map<string, Offer>();

  let state: SeedFile;
  let now: string;
  let counter = 0;
  let addressChanges: AddressChangeRequest[] = [];
  let files: StoredFile[] = [];
  let messages: RequestMessage[] = [];
  const reset = () => {
    company = clone(fx.company);
    offerById.clear();
    for (const o of company.offers) offerById.set(o.id, o);
    state = clone(opts.seed ?? fx.seed);
    // T11: seeded proofs open a sample PDF; in mock mode the file is a data: URL, there is no server.
    const sampleUrl = (r: ParkingRequest) => (p: Proof) => {
      const e = empById.get(r.employeeId);
      return e ? withSampleFile(p, () => `data:application/pdf;base64,${toBase64(samplePdf({ proof: p, employee: e, ...(r.period ? { period: r.period } : {}) }))}`) : p;
    };
    for (const r of state.requests) {
      r.proofs = r.proofs.map(sampleUrl(r));
      if (r.appeal) r.appeal.proofs = r.appeal.proofs.map(sampleUrl(r));
    }
    addressChanges = clone(fx.seed.addressChanges ?? []);
    files = [];
    messages = [];
    now = `${company.demoToday}T10:00:00+01:00`;
    counter = 0;
  };
  reset();
  const today = () => now.slice(0, 10);
  const nid = (p: string) => `${p}-M${String(++counter).padStart(4, '0')}`;
  const insightsInput = (): InsightsInput => ({
    settings: company.company.settings,
    employees,
    commutes: fx.commutes.records,
    grants: state.grants,
    survey: state.survey,
    sites: company.sites,
    offers: company.offers,
    bookings: state.bookings,
    releases: state.releases,
    today: today(),
  });

  /** Payroll lines of a month from the mock's state (simplified: CHF 8 a day, 4 a half day). */
  const payrollRows = (month: string): PayrollRow[] => {
    const out: PayrollRow[] = [];
    for (const e of employees) {
      const permit = state.grants.filter((g) => g.employeeId === e.id && g.kind === 'permit' && g.from.slice(0, 7) <= month && g.to.slice(0, 7) >= month).reduce((a, g) => a + (g.priceChf ?? 0), 0);
      const occ = state.bookings.filter((b) => b.employeeId === e.id && b.date.startsWith(month) && !b.visitor && b.status === 'granted').reduce((a, b) => a + (b.part === 'full' ? 8 : 4), 0);
      const credit = state.releases.filter((r) => r.employeeId === e.id && r.date.startsWith(month) && (!company.company.settings.releaseCreditOnlyWhenRebooked || r.rebookedBy) && !r.undoneAt).length * company.company.settings.releaseCreditChf;
      const sub = Math.round(state.grants.filter((g) => g.employeeId === e.id && g.kind === 'subsidy' && g.offerId === 'pt-subsidy').reduce((a, g) => a + (g.subsidyChf ?? 0) / 12, 0));
      if (permit || occ || credit || sub) out.push({ month, employeeId: e.id, costCentre: e.costCentre, permitFee: permit, occasionalFee: occ, releaseCredit: -credit, subsidies: -sub, net: permit + occ - credit - sub });
    }
    return out;
  };

  const activeGrants = (empId: string, on: IsoDate = today()) => state.grants.filter((g) => g.employeeId === empId && g.from <= on && on <= (g.endedOn ?? g.to));
  const holdsPermit = (empId: string) => activeGrants(empId).some((g) => g.kind === 'permit' || g.kind === 'carpoolPermit');

  const fieldValue = (e: Employee) => (f: RuleField): unknown => {
    const r = commuteOf.get(e.id);
    switch (f) {
      case 'carMin': return r?.modes.car?.minutes ?? null;
      case 'ptMin': return r?.modes.pt?.minutes ?? null;
      case 'ptCarRatio': return r?.ptCarRatio ?? null;
      case 'ptChanges': return r?.modes.pt?.changes ?? null;
      // Same meaning as the insights finders, so a saved finder picks the people its preview showed.
      case 'parkRailExists': return parkRailUsefulOf(r ?? null);
      case 'bikeKm': return r?.modes.bike?.km ?? null;
      case 'ebikeMin': return r?.modes.ebike?.minutes ?? null;
      case 'bikeClimbM': return r?.bikeClimbM ?? null;
      case 'homeKm': return r?.homeKm ?? null;
      case 'shiftGapMin': return shiftGapOf(r ?? null, startOf(e, company.sites));
      case 'segment': return r?.segment ?? null;
      case 'siteId': return e.siteId;
      case 'department': return e.department;
      case 'grade': return e.hr.grade;
      case 'seniorityYears': return e.hr.seniorityYears;
      case 'contractPct': return e.contractPct;
      case 'onCall': return e.hr.onCall;
      case 'shiftWork': return e.hr.shiftWork;
      case 'companyCar': return e.hr.companyCar;
      case 'reducedMobility': return !!e.declared.reducedMobility;
      case 'dependants': return e.declared.dependants ?? 0;
      case 'carpoolConfirmed': return !!e.declared.carpoolPartnerIds?.length;
      case 'businessCarUse': return !!e.declared.businessCarUse;
      case 'hasPlate': return !!e.declared.plates?.length;
      case 'holdsPermit': return holdsPermit(e.id);
      case 'holdsPtSubsidy': return activeGrants(e.id).some((g) => g.offerId === 'pt-subsidy');
      case 'holdsBudget': return activeGrants(e.id).some((g) => g.kind === 'budget');
    }
  };
  const eligible = (o: Offer, e: Employee) => o.siteIds.includes(e.siteId) && roughEval(o.eligibility, fieldValue(e));

  const me = (c: Ctx): Employee => {
    const e = c.user ? empById.get(c.user) : undefined;
    if (!e) throw new HttpError(401, 'notAnEmployee', `${DEMO_USER_HEADER} must name an employee for /api/me routes`);
    return e;
  };
  const reqById = (id: string) => state.requests.find((r) => r.id === id) ?? notFound(`request ${id}`);
  const roundById = (id: string) => state.rounds.find((r) => r.id === id) ?? notFound(`round ${id}`);

  // --- gate list (R5): one row a person and slot, like the API's; arrival/leaves for the XLSX ---
  type GateRowTimed = GateRow & { arrival: string | null; leaves: string | null };
  const gateRows = (cp: string, date: IsoDate): GateRowTimed[] => {
    const rows: GateRowTimed[] = [];
    const seen = new Set<string>();
    const push = (r: GateRowTimed) => {
      const key = `${r.employeeId}|${r.visitor ?? ''}|${r.part}`;
      if (seen.has(key) || (!r.visitor && seen.has(`${r.employeeId}||full`))) return;
      seen.add(key);
      rows.push(r);
    };
    for (const g of state.grants) {
      if (g.carParkId !== cp || (g.kind !== 'permit' && g.kind !== 'carpoolPermit') || g.from > date || date > (g.endedOn ?? g.to)) continue;
      if (state.releases.some((r) => r.grantId === g.id && r.date === date && !r.undoneAt)) continue;
      const e = empById.get(g.employeeId)!;
      const why: GateRow['why'] = g.kind === 'carpoolPermit' ? 'carpool' : g.poolId?.endsWith('reducedMobility') ? 'reducedMobility' : 'permit';
      push({ plate: e.declared.plates?.[0] ?? null, employeeId: e.id, name: nameOf(e), why, ...(g.space ? { space: g.space } : {}), part: 'full', arrival: startOf(e, company.sites), leaves: e.workPattern.end });
    }
    for (const b of state.bookings.filter((b) => b.carParkId === cp && b.date === date && b.status === 'granted').sort((a, b) => (a.part === 'full' ? 0 : 1) - (b.part === 'full' ? 0 : 1))) {
      const e = empById.get(b.employeeId)!;
      push({ plate: b.visitor ? null : (e.declared.plates?.[0] ?? null), employeeId: e.id, name: nameOf(e), ...(b.visitor ? { visitor: b.visitor } : {}), why: b.visitor ? 'visitor' : 'booking', ...(b.space ? { space: b.space } : {}), part: b.part, arrival: b.visitor ? null : startOf(e, company.sites), leaves: b.visitor ? null : e.workPattern.end });
    }
    return rows;
  };

  // --- occupancy: the engine's own count (R4), so mock mode shows the API's figures ----------
  /** Enough of a ProcessContext for occupancy and freeSpaces (no rule subjects). */
  const occCtx = (): ProcessContext => ({
    now,
    settings: company.company.settings,
    offers: company.offers,
    carParks: company.carParks,
    pools: company.pools,
    groups: company.exclusivityGroups,
    grants: state.grants,
    bookings: state.bookings,
    releases: state.releases,
    subject: () => {
      throw new Error('mock occupancy has no rule subjects');
    },
  });
  const occupancyCells = (carParkId: string, from: IsoDate, to: IsoDate): OccupancyCell[] => engineOccupancy(carParkId, from, to, occCtx());
  /** Spaces left to book: the same count on the desk's quota card and the employee's Book screen. */
  const spacesLeft = (carParkIds: string[], date: IsoDate, part: DayPart = 'full') => freeSpaces(carParkIds, date, part, occCtx());

  // --- inbox ----------------------------------------------------------------------------------
  const why = (r: ParkingRequest): string => {
    const e = empById.get(r.employeeId)!;
    const reason = r.inbox[0];
    switch (reason) {
      case 'appeal': return `Appeal: ${r.appeal?.text.slice(0, 90) ?? ''}`;
      case 'proofToCheck': return `${r.proofs.map((p) => p.fileName).join(', ')} uploaded`;
      case 'addressFailed': return `Address matched only to the ${e.home.quality === 'failed' ? 'nothing' : 'locality'} (${e.home.town || e.home.address})`;
      case 'carpoolPartner': return `${r.carpool?.partners.filter((p) => p.confirmed).length ?? 0} of ${r.carpool?.partners.length ?? 0} partners confirmed`;
      case 'quota': return `Would go over the monthly quota of occasional days`;
      case 'spotCheck': return 'Granted instantly, random check of the receipt';
      case 'tieAtCutOff': return 'Tie at the cut-off of its tier';
      default: return 'Needs a decision';
    }
  };
  const inboxItem = (r: ParkingRequest): InboxItem => {
    const e = empById.get(r.employeeId)!;
    const o = offerById.get(r.offerId)!;
    const place = placeOf(r, r.roundId ? state.rounds.find((x) => x.id === r.roundId) : undefined);
    return {
      requestId: r.id,
      employee: { id: e.id, name: nameOf(e), department: e.department, siteId: e.siteId },
      offer: { id: r.offerId, name: o.name },
      reasons: r.inbox,
      whyText: r.inbox.length ? whyText(r, why(r)) : messageWhy(r),
      standingText: standingText(r, o, '', place),
      ...(msgCounts('desk').get(r.id) ? { unread: msgCounts('desk').get(r.id)!.unread, waitingOn: msgCounts('desk').get(r.id)!.waitingOn } : {}),
      ...(r.dueOn ? { dueOn: r.dueOn } : {}),
      expectedActions: expectedActions(r.inbox),
      whatToCheck: whatToCheck(r.inbox),
      asked: askedOf(r, o, (id) => (empById.get(id) ? nameOf(empById.get(id)!) : id), amountOf(r, o)),
      groups: groupsOf(r.inbox),
    };
  };
  // --- messages on a request (T18), the rules of ./messages.ts as the API's routes/messages.ts ---
  const threadOf = (id: string) => messages.filter((m) => m.requestId === id);
  const msgCounts = (side: MessageSide, requests: ParkingRequest[] = state.requests) => messageSummary(messages, requests, side);
  const syncWaiting = (r: ParkingRequest) => {
    r.waitingOn = waitingOnOfRequest(r, threadOf(r.id));
  };
  const messageWhy = (r: ParkingRequest): TextRef => {
    const excerpt = lastEmployeeText(threadOf(r.id));
    return { key: 'inbox.why.message', params: { excerpt }, fallback: `Message: ${excerpt}` };
  };
  const putMessage = (m: RequestMessage) => {
    const i = messages.findIndex((x) => x.id === m.id);
    if (i >= 0) messages[i] = m;
    else messages.push(m);
  };
  const sideOf = (c: Ctx): { side: MessageSide; by: string; readOnly: boolean } => {
    const d = company.deskUsers.find((u) => u.id === c.user);
    if (d) return { side: 'desk', by: d.id, readOnly: d.readOnly };
    return { side: 'employee', by: me(c).id, readOnly: false };
  };
  /** The request, if the caller is the desk or its owner (as the API's selfOrDesk). */
  const threadRequest = (c: Ctx) => {
    const r = reqById(c.params.id!);
    const who = sideOf(c);
    if (who.side === 'employee' && who.by !== r.employeeId) throw new HttpError(403, 'notYours', 'Only your own data');
    return { r, ...who };
  };
  const deskMessage = (r: ParkingRequest, by: string, body: Parameters<typeof writeMessage>[2], logHistory = true) => {
    const { message, answered } = writeMessage(r, threadOf(r.id), body, 'desk', by, now, nid('M'), undefined);
    messages.push(message);
    answered.forEach(putMessage);
    if (logHistory) r.history.push(messageEvent(message));
    syncWaiting(r);
    return message;
  };
  const amountOf = (r: ParkingRequest, o: Offer): number | undefined => {
    const cp = r.carParkId ?? o.carParkIds[0];
    const price = o.price ? (cp ? o.price.byCarPark?.[cp] : undefined) ?? o.price.chf : undefined;
    const proof = r.proofs.find((p) => p.amountChf !== undefined)?.amountChf;
    const subsidy = o.subsidy ? (o.subsidy.fixedChf ?? (proof !== undefined && o.subsidy.capChf !== undefined ? Math.min(proof, o.subsidy.capChf) : o.subsidy.capChf)) : undefined;
    return proof ?? subsidy ?? price;
  };
  const appealCapacity = (r: ParkingRequest) => {
    const o = offerById.get(r.offerId)!;
    const carParkId = r.carParkId ?? r.placement?.carParkId ?? o.carParkIds[0];
    const on = r.period?.from && r.period.from > today() ? r.period.from : today();
    const waitlistLength = state.requests.filter((x) => x.status === 'waitlisted' && x.id !== r.id && (r.roundId ? x.roundId === r.roundId : x.offerId === r.offerId)).length;
    return { reserveFree: reserveFree(company.pools, state.grants, on, carParkId).free, ...(carParkId ? { carParkId } : {}), waitlistLength };
  };
  // As the API: granted days and days waiting for a round (or not yet decided); days waiting for the desk over the quota do not count twice.
  const quotaUsed = (empId: string, month: string) => state.bookings.filter((b) => b.employeeId === empId && !b.visitor && b.date.slice(0, 7) === month && (b.status === 'granted' || (b.status === 'requested' && (!!b.roundId || !b.requestId)))).length;
  const deskTask = (r: ParkingRequest): DeskTask | undefined => {
    if (!r.inbox.length) return undefined;
    const i = inboxItem(r);
    const o = offerById.get(r.offerId)!;
    return {
      reasons: i.reasons,
      whyText: i.whyText,
      expectedActions: i.expectedActions,
      whatToCheck: i.whatToCheck,
      asked: i.asked,
      ...(r.inbox.includes('quota') && r.dates ? { quotaDays: quotaDayStates(r, state.bookings).map(({ date: d, ...st }) => ({ ...st, date: d, used: quotaUsed(r.employeeId, d.slice(0, 7)), limit: quotaRuleOf(o, companyConfigOf(company.company)).perMonth ?? 0, free: spacesLeft(r.carParkId ? [r.carParkId] : o.carParkIds, d, r.part ?? 'full') })) } : {}),
      ...(r.inbox.includes('appeal') ? { appealCapacity: appealCapacity(r) } : {}),
    };
  };
  const proofOf = (ownerId: string) => (p: ProofInput, i: number): Proof => {
    // As the API: a request may only use the caller's own uploads (ids are F-<employee>-…).
    const f = p.fileId?.startsWith(`F-${ownerId}-`) ? files.find((x) => x.fileId === p.fileId) : undefined;
    if (p.fileId && !f) throw new HttpError(400, 'badRequest', `File ${p.fileId} is not one of your uploads`);
    return { id: `${nid('P')}-${i}`, kind: p.kind, fileName: p.fileName, uploadedAt: now, ...(f ? { fileId: f.fileId, fileUrl: f.fileUrl, mimeType: f.mimeType } : {}), ...(p.amountChf !== undefined ? { amountChf: p.amountChf } : {}), ...(p.documentDate ? { documentDate: p.documentDate } : {}), ...(p.item ? { item: p.item } : {}), ...(p.coversPeriod ? { coversPeriod: p.coversPeriod } : {}) };
  };
  // --- carpool (T3), the same rules as apps/parking-api/src/domain/carpool.ts ----------------------
  const carpoolPrice = (r: ParkingRequest) => {
    const o = offerById.get(r.offerId);
    return o?.price?.byCarPark?.[r.carParkId ?? ''] ?? o?.price?.chf;
  };
  /** What one crew member holds over the carpool's period in its "one of" group: it ends the day before. */
  const carpoolGivesUp = (r: ParkingRequest, empId: string) => {
    const start = r.period?.from ?? today();
    const to = r.period?.to ?? start;
    const group = company.exclusivityGroups.find((g) => g.rule === 'oneOf' && g.offerIds.includes(r.offerId));
    if (!group) return [];
    return state.grants.filter((g) => g.employeeId === empId && g.requestId !== r.id && g.offerId !== r.offerId && group.offerIds.includes(g.offerId) && (g.endedOn ?? g.to) >= start && g.from <= to);
  };
  /** What a partner sees of the request they answered: no declared fields, proofs, plate or history of the requester. */
  const partnerViewOf = (r: ParkingRequest, me: string): ParkingRequest => ({
    id: r.id,
    employeeId: r.employeeId,
    offerId: r.offerId,
    status: r.status,
    createdAt: r.createdAt,
    ...(r.period ? { period: r.period } : {}),
    ...(r.carParkId ? { carParkId: r.carParkId } : {}),
    ...(r.carpool ? { carpool: r.carpool } : {}),
    declared: {},
    proofs: [],
    inbox: [],
    history: r.history.filter((h) => (h.kind === 'partnerConfirmed' || h.kind === 'partnerDeclined') && h.by === me),
  });
  /** T3 in mock mode: once every partner who has not declined confirmed, one shared space at a split price; a crew of one is refused. */
  const settleCarpool = (r: ParkingRequest) => {
    if (!r.carpool || !['submitted', 'needsCheck'].includes(r.status)) return;
    const partners = r.carpool.partners.filter((p) => !p.declinedAt);
    if (!partners.length) {
      r.status = 'refused';
      r.inbox = [];
      r.decision = { at: now, by: 'system', outcome: 'refused', sentence: L('No carpool space: a partner declined and the crew is too small. You can ask again with someone else.', 'Pas de place de covoiturage : un partenaire a refusé et l’équipage est trop petit. Vous pouvez redemander avec quelqu’un d’autre.', 'Kein Fahrgemeinschaftsplatz: Ein Partner hat abgelehnt und die Gruppe ist zu klein. Sie können es mit jemand anderem erneut beantragen.', 'Nessun posto car pooling: un partner ha rifiutato e l’equipaggio è troppo piccolo. Può chiedere di nuovo con qualcun altro.') };
      return;
    }
    if (partners.some((p) => !p.confirmed)) return;
    const o = offerById.get(r.offerId)!;
    const crew = [r.employeeId, ...partners.map((p) => p.employeeId)].sort();
    const price = carpoolPrice(r) ?? 0;
    const shares = crewShares(crew, price);
    const from = r.period?.from ?? today();
    for (const id of crew) for (const g of carpoolGivesUp(r, id)) g.endedOn = addDays(from, -1);
    state.grants.push({ id: `G-${r.id}`, requestId: r.id, employeeId: r.employeeId, offerId: o.id, kind: 'carpoolPermit', carParkId: r.carParkId ?? o.carParkIds[0]!, from, to: r.period?.to ?? `${from.slice(0, 4)}-12-31`, priceChf: price, crew, crewShares: shares });
    r.status = 'granted';
    r.inbox = [];
    r.decision = { at: now, by: 'system', outcome: 'granted', sentence: L(`Granted: one space shared by ${crew.length}, ${fmtChf(shares[0]!.priceShareChf, { decimals: 2 })} a month each.`, `Accordé : une place partagée par ${crew.length}, ${fmtChf(shares[0]!.priceShareChf, { decimals: 2 })} par mois chacun.`, `Bewilligt: ein Platz für ${crew.length}, je ${fmtChf(shares[0]!.priceShareChf, { decimals: 2 })} pro Monat.`, `Concesso: un posto condiviso da ${crew.length}, ${fmtChf(shares[0]!.priceShareChf, { decimals: 2 })} al mese ciascuno.`) };
  };
  const invitationOf = (r: ParkingRequest, partnerId: string): CarpoolInvitation => {
    const from = empById.get(r.employeeId)!;
    const p = r.carpool!.partners.find((x) => x.employeeId === partnerId)!;
    const crew = [r.employeeId, ...r.carpool!.partners.filter((x) => !x.declinedAt || x.employeeId === partnerId).map((x) => x.employeeId)];
    const o = offerById.get(r.offerId)!;
    const price = carpoolPrice(r);
    const start = r.period?.from ?? today();
    const status: CarpoolInvitation['status'] = r.status === 'cancelled' ? 'withdrawn' : p.declinedAt ? 'declined' : p.confirmed ? 'confirmed' : 'pending';
    return {
      requestId: r.id,
      from: { employeeId: from.id, name: nameOf(from) },
      offer: { id: o.id, name: o.name },
      ...(r.carParkId ? { carParkId: r.carParkId } : {}),
      ...(r.period ? { period: r.period } : {}),
      status,
      requestStatus: r.status,
      ...(price !== undefined ? { priceShareChf: crewShares(crew, price).find((x) => x.employeeId === partnerId)!.priceShareChf } : {}),
      givesUp: status === 'pending' || status === 'confirmed' ? carpoolGivesUp(r, partnerId).map((g) => ({ grantId: g.id, offerId: g.offerId, offerName: offerById.get(g.offerId)?.name ?? L(g.offerId), endsOn: addDays(start, -1) })) : [],
      invitedAt: r.createdAt,
    };
  };

  // --- finance (rough monthly figures from grants and bookings) --------------------------------
  const financeLines = (month: string): FinanceLine[] => {
    const s = company.company.settings;
    const permits = state.grants.filter((g) => g.kind === 'permit' && g.from.slice(0, 7) <= month && g.to.slice(0, 7) >= month);
    const permitM = permits.reduce((a, g) => a + (g.priceChf ?? 0), 0);
    const occ = state.bookings.filter((b) => b.date.startsWith(month) && b.status === 'granted' && !b.visitor);
    const occM = occ.reduce((a, b) => a + (b.part === 'full' ? 8 : 4), 0);
    const vis = state.bookings.filter((b) => b.date.startsWith(month) && b.visitor).length * 8;
    const pt = state.grants.filter((g) => g.offerId === 'pt-subsidy' && g.from.slice(0, 7) <= month && g.to.slice(0, 7) >= month);
    const ptM = Math.round(pt.reduce((a, g) => a + (g.subsidyChf ?? 0), 0) / 12);
    const budget = state.grants.filter((g) => g.kind === 'budget').length;
    const rel = state.releases.filter((r) => r.date.startsWith(month) && !r.undoneAt && (!s.releaseCreditOnlyWhenRebooked || r.rebookedBy));
    const line = (kind: LedgerKind, basis: string, m: number): FinanceLine => ({ kind, basis, month: Math.round(m), yearToDate: Math.round(m * 11.2) });
    return [
      line('permitFee', `${permits.length} permits`, permitM),
      line('occasionalFee', `${occ.length} days at CHF 8, half days at 4`, occM),
      line('visitorCharge', `${vis / 8} visits`, vis),
      line('ptSubsidy', `${pt.length} people, ${s.ptSubsidyPct}% of pass`, -ptM),
      line('bikeSubsidy', 'purchases this month', -600 * 3),
      line('mobilityBudget', `${budget} people, CHF 1,000 a year`, -Math.round((budget * 1000) / 12)),
      line('releaseCredit', `${rel.length} ${s.releaseCreditOnlyWhenRebooked ? 'rebooked' : 'released'} days at ${fmtChf(s.releaseCreditChf)}`, -rel.length * s.releaseCreditChf),
      line('rentedSpaces', '20 SBB permits', -1800),
    ];
  };

  // --- E1 home --------------------------------------------------------------------------------
  /** The daily round deciding a day: the working day before, at the company's round time. */
  const dailyRunAt = (date: IsoDate): string => {
    let d = addDays(date, -1);
    while (isWeekend(d)) d = addDays(d, -1);
    return `${d}T${company.company.settings.dailyRoundAt}:00+01:00`;
  };
  const holdingOn = (e: Employee, date: IsoDate): DayHolding => {
    const g = activeGrants(e.id, date);
    const permit = g.find((x) => x.kind === 'permit' || x.kind === 'carpoolPermit');
    if (permit) {
      const rel = state.releases.find((r) => r.grantId === permit.id && r.date === date && !r.undoneAt);
      if (rel) return { kind: 'released', grantId: permit.id, releaseId: rel.id };
      return { kind: 'space', carParkId: permit.carParkId!, ...(permit.space ? { space: permit.space } : {}), grantId: permit.id };
    }
    const b = state.bookings.find((x) => x.employeeId === e.id && x.date === date && x.status === 'granted' && !x.visitor);
    if (b) return { kind: 'booking', carParkId: b.carParkId, ...(b.space ? { space: b.space } : {}), bookingId: b.id };
    const asked = state.bookings.find((x) => x.employeeId === e.id && x.date === date && (x.status === 'requested' || x.status === 'waitlisted') && !x.visitor);
    if (asked?.status === 'requested') return { kind: 'requested', carParkId: asked.carParkId, bookingId: asked.id, ...(asked.requestId ? { requestId: asked.requestId } : {}), decidedAt: asked.decidedAt ?? dailyRunAt(date) };
    if (asked) return { kind: 'waitlisted', carParkId: asked.carParkId, bookingId: asked.id, ...(asked.requestId ? { requestId: asked.requestId } : {}), position: asked.waitlistPosition ?? null };
    const pt = g.find((x) => x.offerId === 'pt-subsidy');
    if (pt) return { kind: 'ptSubsidy', grantId: pt.id };
    return { kind: 'none' };
  };

  const h: Partial<Record<RouteKey, Handler>> = {
    'GET /api/health': () => ({ ok: true, service: 'parking-api', version: '0.1.0', store: opts.store ?? 'fixtures', dataSource: [fx.company.source, fx.employees.source, fx.commutes.source].every((s) => s === 'synthetic') ? 'synthetic' : [fx.company.source, fx.employees.source, fx.commutes.source].every((s) => s === 'recorded') ? 'recorded' : 'mixed' }),
    'GET /api/demo/users': () => {
      const personas = Object.entries(fx.employees.personas).map(([p, id]) => ({ p, e: empById.get(id)! }));
      const others = employees.filter((e) => !e.persona).slice(0, 12);
      return {
        desk: company.deskUsers,
        employees: [...personas.map(({ p, e }) => ({ id: e.id, name: nameOf(e), persona: p as PersonaId, siteId: e.siteId, department: e.department })), ...others.map((e) => ({ id: e.id, name: nameOf(e), siteId: e.siteId, department: e.department }))],
      };
    },
    'GET /api/demo/clock': () => ({ now }),
    'POST /api/demo/clock': (c) => {
      if (typeof c.body?.now !== 'string') throw new HttpError(400, 'badRequest', 'now is required');
      now = c.body.now;
      return { now, ran: [] };
    },
    'POST /api/demo/reset': () => {
      reset();
      return { ok: true };
    },
    'GET /api/me': (c) => {
      const d = company.deskUsers.find((u) => u.id === c.user);
      if (d) return { kind: 'desk', user: d };
      return { kind: 'employee', employee: me(c) };
    },

    'GET /api/company': () => ({ company: company.company, sites: company.sites, carParks: company.carParks, pools: company.pools }),
    'POST /api/carparks': (c) => {
      const id = nid('cp');
      const { pools, ...cp } = c.body;
      company.carParks.push({ ...cp, id });
      for (const p of pools ?? []) company.pools.push({ ...p, id: `${id}-${p.category}`, carParkId: id });
      return company.carParks.at(-1);
    },
    'PUT /api/carparks/:id': (c) => {
      const i = company.carParks.findIndex((x) => x.id === c.params.id);
      if (i < 0) notFound(`car park ${c.params.id}`);
      const { pools, ...cp } = c.body;
      company.carParks[i] = { ...cp, id: c.params.id! };
      if (pools) {
        for (let k = company.pools.length - 1; k >= 0; k--) if (company.pools[k]!.carParkId === c.params.id) company.pools.splice(k, 1);
        for (const p of pools) company.pools.push({ ...p, id: `${c.params.id}-${p.category}`, carParkId: c.params.id! });
      }
      return company.carParks[i];
    },

    'GET /api/desk/inbox': () => {
      const open = state.requests.filter((r) => r.status === 'needsCheck' || r.status === 'submitted' || (r.inbox.length > 0 && r.status !== 'refused'));
      const msgs = msgCounts('desk');
      const items: InboxItem[] = state.requests
        .filter((r) => (r.inbox.length > 0 && r.status !== 'refused' && r.status !== 'cancelled') || (msgs.get(r.id)?.waitingOn === 'desk' && r.status !== 'cancelled'))
        .sort((a, b) => (a.waitingOn === 'employee' ? 1 : 0) - (b.waitingOn === 'employee' ? 1 : 0) || (a.dueOn ?? '9').localeCompare(b.dueOn ?? '9'))
        .map(inboxItem);
      // As the API: full-day cells of the main site's own car parks (half days repeat the spaces).
      const mainParks = company.carParks.filter((x) => x.siteId === company.sites[0]!.id && x.kind === 'owned').map((x) => x.id);
      const occ = mainParks.flatMap((cp) => occupancyCells(cp, today(), today())).filter((x) => x.part === 'full');
      const cap = occ.reduce((a, x) => a + x.capacity, 0);
      const used = occ.reduce((a, x) => a + x.granted + x.booked, 0);
      const daily = state.rounds.find((r) => r.kind === 'daily' && r.status === 'open');
      const yearly = state.rounds.find((r) => r.kind === 'yearly');
      return {
        today: today(),
        stats: {
          occupancyToday: { siteId: company.sites[0]!.id, used, capacity: cap, releasedRebooked: state.releases.filter((r) => r.date === today() && r.rebookedBy && !r.undoneAt && mainParks.includes(r.carParkId)).length },
          openRequests: { total: open.length, needCheck: items.filter((i) => i.waitingOn !== 'employee').length, waitingForRound: state.requests.filter((r) => r.status === 'submitted' && r.roundId).length },
          nextRound: daily ? { roundId: daily.id, name: daily.name, runsAt: daily.runsAt, requests: state.requests.filter((r) => r.roundId === daily.id).length, spaces: daily.capacity } : null,
          yearly: yearly ? { roundId: yearly.id, name: yearly.name, granted: yearly.result?.tiers.reduce((a, t) => a + t.granted, 0) ?? 0, waitlisted: yearly.result?.waitlist.length ?? 0, appealsOpen: state.requests.filter((r) => r.appeal && r.status === 'needsCheck').length } : null,
        },
        items,
        groups: countGroups(items),
        unreadMessages: [...msgs.values()].reduce((n, x) => n + x.unread, 0),
      };
    },
    'POST /api/desk/decide': (c) => {
      // Same semantics as the parking API (apps/parking-api/src/routes/desk.ts), on the fixture state.
      const b = c.body as DecideBody;
      const by = c.user ?? 'desk';
      const a = b.decision;
      const reason = b.reason?.trim();
      const updated: ParkingRequest[] = [];
      const rejected: { requestId: string; why: string }[] = [];
      const done: { requestId: string; action: DeskAction; text: TextRef }[] = [];
      const holds = (r: ParkingRequest) => state.grants.some((g) => g.requestId === r.id && grantRunsOn(g, today())) || state.bookings.some((x) => x.requestId === r.id && x.status === 'granted');
      const check = (r: ParkingRequest, ok: boolean) => (r.proofs = r.proofs.map((p) => (p.checkedAt && p.ok !== undefined ? p : { ...p, checkedAt: now, checkedBy: by, ok, ...(!ok && reason ? { checkNote: reason } : {}) })));
      const period = (r: ParkingRequest) => r.period ?? { from: today(), to: `${today().slice(0, 4)}-12-31` };
      const give = (r: ParkingRequest, days?: string[]) => {
        if (holds(r) && !days) return;
        const o = offerById.get(r.offerId)!;
        const cp = r.carParkId ?? o.carParkIds[0];
        if (days ?? r.dates?.length) {
          for (const d of days ?? r.dates!) {
            const pending = state.bookings.find((x) => x.requestId === r.id && x.date === d);
            if (pending) pending.status = 'granted';
            else state.bookings.push({ id: `B-${r.id}-${d}`, employeeId: r.employeeId, carParkId: cp ?? 'lhq-garage', date: d, part: r.part ?? 'full', status: 'granted', requestId: r.id, createdAt: now, poolId: `${cp}-occasional` });
          }
          return;
        }
        const p = period(r);
        const from = p.from > today() ? p.from : today();
        const kind: Grant['kind'] = isPermitOffer(o) ? 'permit' : o.type === 'mobilityBudget' ? 'budget' : o.type === 'carpool' ? 'carpoolPermit' : 'subsidy';
        state.grants.push({ id: `G-${r.id}`, requestId: r.id, employeeId: r.employeeId, offerId: o.id, kind, ...(kind === 'permit' || kind === 'carpoolPermit' ? { carParkId: cp, poolId: `${cp}-yearly` } : {}), from, to: p.to });
      };
      const takeBack = (r: ParkingRequest) => {
        // Taken back from today: the last day held is yesterday (endedOn is inclusive).
        // A subsidy or a budget ends today, never before it started (R2, A9-04); a space still ends yesterday.
        state.grants.filter((g) => g.requestId === r.id && (grantRunsOn(g, today()) || g.from > today())).forEach((g) => (g.endedOn = g.kind === 'permit' || g.kind === 'carpoolPermit' ? addDays(g.from > today() ? g.from : today(), -1) : lastDayHeld(g, today())));
        state.bookings.filter((x) => x.requestId === r.id && x.date >= today()).forEach((x) => (x.status = 'cancelled'));
      };
      const decide = (r: ParkingRequest, outcome: 'granted' | 'refused' | 'waitlisted', sentence: Localized) => {
        r.status = outcome;
        r.decision = { at: now, by, outcome, ...(reason ? { reason } : {}), sentence };
      };
      const settle = (r: ParkingRequest): 'round' | 'decide' | 'stays' => {
        if (r.inbox.length || ['granted', 'refused', 'waitlisted'].includes(r.status)) return 'stays';
        const round = r.roundId ? state.rounds.find((x) => x.id === r.roundId) : undefined;
        if (round && round.status !== 'published') return ((r.status = 'submitted'), 'round');
        r.status = 'needsCheck';
        r.inbox = ['manualProcess'];
        return 'decide';
      };
      for (const id of b.requestIds) {
        const r = state.requests.find((x) => x.id === id);
        if (!r) {
          rejected.push({ requestId: id, why: 'No such request' });
          continue;
        }
        const refusal = actionRefusal(r, a, b, state.bookings);
        if (refusal) {
          rejected.push({ requestId: id, why: refusal });
          continue;
        }
        const o = offerById.get(r.offerId)!;
        const drop = (x: InboxReason) => (r.inbox = r.inbox.filter((y) => y !== x));
        let text: TextRef = doneText(a);
        let logged = false;
        switch (a) {
          case 'grant': check(r, true); r.inbox = []; give(r); decide(r, 'granted', DECIDED.granted); break;
          case 'refuse': check(r, false); r.inbox = []; decide(r, 'refused', refusedSentence(r, a, today())); takeBack(r); break;
          case 'waitlist': r.inbox = []; decide(r, 'waitlisted', DECIDED.waitlisted); break;
          case 'askDocument':
            if (r.status !== 'granted') r.status = 'needsCheck';
            if (!r.inbox.includes('proofToCheck') && !r.inbox.includes('spotCheck')) r.inbox = [...r.inbox.filter((x) => x !== 'manualProcess'), 'proofToCheck'];
            // T18: the ask goes in the request's messages too (its history line is the decision's).
            deskMessage(r, by, { kind: 'askDocument', document: b.document ?? 'other', body: reason ?? '' }, false);
            text = doneText(a, undefined, { document: b.document ?? 'other' });
            break;
          case 'proofValid': {
            check(r, true);
            drop('proofToCheck');
            const v = settle(r);
            if (v === 'decide' && !isPermitOffer(o)) {
              r.inbox = [];
              give(r);
              decide(r, 'granted', DECIDED.grantedProofOk);
              text = doneText(a, 'granted');
            } else text = doneText(a, v);
            break;
          }
          case 'proofInvalid': {
            check(r, false);
            const round = r.roundId ? state.rounds.find((x) => x.id === r.roundId) : undefined;
            if (round && round.status !== 'published') {
              drop('proofToCheck');
              if (!r.inbox.length) r.status = 'submitted';
              text = doneText(a, 'round');
            } else {
              r.inbox = [];
              decide(r, 'refused', refusedSentence(r, a));
              takeBack(r);
              text = doneText(a, 'refused');
            }
            break;
          }
          case 'receiptOk': check(r, true); drop('spotCheck'); break;
          case 'withdraw': check(r, false); r.inbox = []; decide(r, 'refused', refusedSentence(r, a, today())); takeBack(r); break;
          case 'upholdAppeal': {
            if (r.appeal) Object.assign(r.appeal, { outcome: 'upheld', decidedAt: now });
            check(r, true);
            drop('appeal');
            if (holds(r)) {
              r.status = 'granted';
              text = doneText(a, 'held');
              break;
            }
            if (!isPermitOffer(o)) {
              give(r);
              decide(r, 'granted', DECIDED.grantedOnAppeal);
              text = doneText(a, 'granted');
              break;
            }
            // A reserve space if one is free, else the top of the waitlist (Cyprien, 9 Dec).
            const cap = appealCapacity(r);
            const p = period(r);
            const from = p.from > today() ? p.from : today();
            const res = reserveFree(company.pools, state.grants, from, cap.carParkId);
            if (res.poolId && cap.carParkId) {
              const cpName = company.carParks.find((x) => x.id === cap.carParkId)?.name ?? cap.carParkId;
              state.grants.push({ id: `G-${r.id}-appeal`, requestId: r.id, employeeId: r.employeeId, offerId: o.id, kind: 'permit', carParkId: cap.carParkId, poolId: res.poolId, from, to: p.to });
              decide(r, 'granted', DECIDED.reserve(cpName));
              text = doneText(a, 'reserve', { carPark: cpName });
            } else {
              const sentence = DECIDED.appealTop;
              const top = topOfWaitlist(r, state.requests, sentence);
              for (const x of top.shifted) Object.assign(state.requests.find((y) => y.id === x.id)!, x);
              const ri = state.rounds.findIndex((x) => x.id === r.roundId);
              if (ri >= 0) state.rounds[ri] = roundWaitlistWithTop(state.rounds[ri]!, top.request.placement!);
              Object.assign(r, top.request);
              decide(r, 'waitlisted', sentence);
              text = doneText(a, 'waitlist');
            }
            break;
          }
          case 'rejectAppeal': {
            if (r.appeal) Object.assign(r.appeal, { outcome: 'rejected', decidedAt: now });
            // Read, not judged valid (as the API).
            r.proofs = r.proofs.map((p) => (p.checkedAt ? p : { ...p, checkedAt: now, checkedBy: by }));
            drop('appeal');
            const round = r.roundId ? state.rounds.find((x) => x.id === r.roundId) : undefined;
            const st = statusAfterRejectedAppeal(r, holds(r), !!round && round.status !== 'published');
            if (st === 'submitted') r.status = st;
            else decide(r, st, DECIDED.stands(r));
            break;
          }
          case 'allowOverQuota':
          case 'refuseDays': {
            // R1: only waiting days are decided; a decided day keeps its decision (A5-02).
            const days = b.days?.length ? b.days : waitingQuotaDays(r, state.bookings);
            r.history.push({ at: now, by, kind: 'decided', action: a, status: r.status, text: `${days.join(', ')}${reason ? `: ${reason}` : ''}`, days });
            logged = true;
            if (a === 'refuseDays') state.bookings.filter((x) => x.requestId === r.id && days.includes(x.date)).forEach((x) => (x.status = 'cancelled'));
            else give(r, days);
            const states = quotaDayStates(r, state.bookings);
            const open = states.filter((s) => s.state === 'waiting');
            const allowed = states.filter((s) => s.state === 'allowed').map((s) => s.date);
            const refusedDays = states.filter((s) => s.state === 'refused').map((s) => s.date);
            if (open.length) text = doneText(a, 'partly', { n: days.length, left: open.length });
            else if (!allowed.length) {
              r.inbox = [];
              decide(r, 'refused', DECIDED.overQuota);
              text = doneText(a, 'refused', { n: days.length });
            } else {
              drop('quota');
              decide(r, 'granted', refusedDays.length ? DECIDED.daysSome(allowed, refusedDays) : DECIDED.days(allowed));
              text = doneText(a, undefined, { n: days.length });
            }
            r.history[r.history.length - 1]!.status = r.status;
            break;
          }
          case 'remindPartner': {
            // T3's rule: one reminder per partner every 24 h, whoever sends it.
            const pending = r.carpool?.partners.filter((p) => !p.confirmed && !p.declinedAt) ?? [];
            const waiting = pending.filter((p) => !p.remindedAt || Date.parse(now) - Date.parse(p.remindedAt) >= 24 * 3600_000);
            if (!waiting.length) {
              rejected.push({ requestId: id, why: pending.length ? 'Already reminded in the last 24 hours' : 'Every partner has already answered' });
              continue;
            }
            waiting.forEach((p) => (p.remindedAt = now));
            text = doneText(a, undefined, { names: waiting.map((p) => (empById.get(p.employeeId) ? nameOf(empById.get(p.employeeId)!) : p.employeeId)).join(', ') });
            break;
          }
          case 'fixAddress': {
            const e = empById.get(r.employeeId)!;
            const pin = b.location as PinWithLabel;
            e.home = { ...e.home, ...(addressOfLabel(pin.label) ?? {}), location: { lat: pin.lat, lon: pin.lon }, quality: 'exact', geocoder: 'desk' };
            let v: string = 'stays';
            // Every request waiting on the address goes where its offer says (R2): a yearly permit back to its round, original date kept.
            for (const x of state.requests.filter((y) => y.employeeId === e.id && y.inbox.includes('addressFailed'))) {
              x.inbox = x.inbox.filter((y) => y !== 'addressFailed' && y !== 'manualProcess');
              const back = offerById.get(x.offerId)?.process === 'tieredRound' && !['granted', 'refused', 'waitlisted'].includes(x.status) ? backToRound(x, state.rounds) : null;
              const s = back ? (Object.assign(x, back), back.inbox.length ? 'stays' : 'round') : settle(x);
              if (x.id === r.id) v = s;
            }
            text = doneText(a, v);
            break;
          }
        }
        if (!logged) r.history.push({ at: now, by, kind: a === 'remindPartner' ? 'reminded' : 'decided', action: a, status: r.status, ...(reason ? { text: reason } : {}) });
        // A decision answers the employee's messages too (T18); reminding partners does not.
        if (a !== 'remindPartner') answeredByDesk(threadOf(r.id), now).forEach(putMessage);
        syncWaiting(r);
        updated.push(r);
        done.push({ requestId: id, action: a, text });
      }
      return { updated, rejected, done };
    },
    'GET /api/requests/:id': (c) => {
      const r = reqById(c.params.id!);
      const e = empById.get(r.employeeId)!;
      const task = deskTask(r);
      return { request: r, employee: e, offer: offerById.get(r.offerId)!, commute: commuteOf.get(e.id) ?? null, holdings: activeGrants(e.id), placement: r.placement ?? null, related: state.requests.filter((x) => x.employeeId === e.id && x.id !== r.id), ...(task ? { task } : {}) };
    },
    'PUT /api/requests/:id/proofs/:proofId': (c) => {
      // As the API (deskWrite): the mobility desk only; HR and finance read.
      const d = company.deskUsers.find((u) => u.id === c.user);
      if (!d) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
      if (d.readOnly) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      const r = reqById(c.params.id!);
      const problem = proofFactsProblem(c.body);
      if (problem) throw new HttpError(400, 'badRequest', problem);
      const pid = c.params.proofId;
      if (![...r.proofs, ...(r.appeal?.proofs ?? [])].some((p) => p.id === pid)) throw new HttpError(404, 'notFound', `Proof ${pid} not found`);
      const fix = (p: Proof) => (p.id === pid ? applyProofFacts(p, c.body) : p);
      r.proofs = r.proofs.map(fix);
      if (r.appeal) r.appeal.proofs = r.appeal.proofs.map(fix);
      return r;
    },
    'GET /api/employees/:id/trips': async (c) => {
      const p = personaOf(c.params.id!);
      if (!p) return null;
      const f = await fx.trip(p, c.query.get('date') ?? today());
      if (!f) return null;
      const e = empById.get(c.params.id!)!;
      const site = company.sites.find((s) => s.id === e.siteId);
      return { ...nameTripEnds(f.answer, { from: homeLabel(e.home), to: site?.name ?? '' }), fetchedAt: f.generatedAt, source: 'saved' };
    },
    'GET /api/employees/:id/pareto': async (c) => {
      const p = personaOf(c.params.id!);
      if (!p) return null;
      const f = await fx.pareto(p);
      return f ? { ...withTripSpans(f.result), fetchedAt: f.generatedAt, source: 'saved' } : null;
    },
    'GET /api/desk/address-changes': (c) => addressChanges.filter((a) => !c.query.get('status') || a.status === c.query.get('status')),
    'POST /api/desk/address-changes/:id/decide': (c) => {
      const a = addressChanges.find((x) => x.id === c.params.id) ?? notFound(`address change ${c.params.id}`);
      if (a.status !== 'pending') throw new HttpError(409, 'decided', `The address change is ${a.status}`);
      a.status = c.body?.approve ? 'approved' : 'refused';
      a.decidedAt = now;
      a.decidedBy = c.user ?? 'desk';
      if (c.body?.reason) a.reason = c.body.reason;
      if (c.body?.location) a.fixedLocation = c.body.location;
      if (a.status === 'approved') {
        const e = empById.get(a.employeeId)!;
        e.home = { ...a.requested, ...(c.body?.location ? { location: c.body.location, quality: 'exact' as const, geocoder: 'desk' as const } : {}) };
      }
      return a;
    },

    'GET /api/rounds': (c) =>
      state.rounds
        .filter((r) => !c.query.get('kind') || r.kind === c.query.get('kind'))
        .map((r) => ({ id: r.id, kind: r.kind, name: r.name, status: r.status, runsAt: r.runsAt, covers: r.covers, capacity: r.capacity, requests: state.requests.filter((q) => q.roundId === r.id).length, granted: r.result ? r.result.tiers.reduce((a, t) => a + t.granted, 0) : null, waitlisted: r.result ? stillWaiting(r.result.waitlist) : null })),
    'GET /api/rounds/:id': (c) => roundById(c.params.id!),
    'PUT /api/rounds/:id/policy': (c) => {
      const r = roundById(c.params.id!);
      r.policy = c.body;
      return r;
    },
    'POST /api/rounds/:id/simulate': (c) => {
      // Without the engine (W2) a simulation only re-cuts the stored result at the new capacity.
      const r = clone(roundById(c.params.id!));
      if (c.body?.capacity && r.result) {
        let left = c.body.capacity as number;
        let changed = 0;
        for (const t of r.result.tiers) {
          let g = 0;
          for (const p of t.placements) {
            const own = t.tierId === r.policy.tiers[0]?.id;
            const ok = own || left > 0;
            if (ok !== p.granted) changed++;
            p.granted = ok;
            if (ok) {
              g++;
              if (!own) left--;
            }
          }
          t.granted = g;
          t.cutOffRank = g > 0 && g < t.placements.length ? g : null;
        }
        r.capacity = c.body.capacity;
        r.result.capacity = c.body.capacity;
        return { round: r, diff: { changed: [], summary: L(`${changed} people change`, `${changed} personnes changent`, `${changed} Personen ändern sich`, `${changed} persone cambiano`) } };
      }
      return { round: r, diff: null };
    },
    'POST /api/rounds/:id/overrides': (c) => {
      const r = roundById(c.params.id!);
      r.overrides = r.overrides.filter((o) => o.employeeId !== c.body.employeeId);
      r.overrides.push({ ...c.body, by: c.user ?? 'desk', at: now });
      return r;
    },
    'DELETE /api/rounds/:id/overrides/:employeeId': (c) => {
      const r = roundById(c.params.id!);
      r.overrides = r.overrides.filter((o) => o.employeeId !== c.params.employeeId);
      return r;
    },
    'GET /api/rounds/:id/compare': () => ({ changed: [], summary: L('No other result to compare with yet', 'Rien d’autre à comparer pour l’instant', 'Noch kein anderes Ergebnis zum Vergleichen', 'Ancora nessun altro risultato da confrontare') }),
    'POST /api/rounds/:id/run': (c) => {
      const r = roundById(c.params.id!);
      if (r.status === 'published') throw new HttpError(409, 'published', 'A published round cannot run again');
      r.status = 'simulated';
      return r;
    },
    'GET /api/rounds/:id/prepublish': (c) => {
      // Same rules as the API (prepublish.ts); the mock has no engine, so it reads the stored result.
      const r = roundById(c.params.id!);
      return prepublishCheck(r, state.requests, (id) => (empById.get(id) ? nameOf(empById.get(id)!) : id));
    },
    'POST /api/rounds/:id/publish': (c) => {
      const r = roundById(c.params.id!);
      if (r.status === 'published') throw new HttpError(409, 'published', 'The round is already published');
      if (r.kind === 'daily') throw new HttpError(409, 'dailyByClock', 'A daily round is published by the clock at its run time');
      const check = prepublishCheck(r, state.requests, (id) => id);
      if (!check.clear && !c.body?.confirmOpenItems) throw new HttpError(409, 'openItems', `${check.items.length} open item(s): confirm to publish anyway`);
      // The mock has no engine, so it publishes the stored result (it cannot re-run a simulation):
      // an id that names another result is refused like the API would.
      if (c.body?.simulationId && r.result?.simulationId && c.body.simulationId !== r.result.simulationId) throw new HttpError(409, 'simulationChanged', 'Simulate again before publishing');
      // Requests take the stored result's outcome, so the employee app reflects the publish
      // (no grants are written: the mock's permits come from the fixtures).
      if (r.result) {
        const { onTime, late } = roundEntrants(r, state.requests);
        const ids = new Set([...onTime, ...late].map((q) => q.id));
        const finals = new Map<string, Placement>();
        for (const t of r.result.tiers) for (const p of t.placements) if (p.granted) finals.set(p.requestId, p);
        for (const p of [...r.result.waitlist, ...(r.result.late ?? [])]) if (!finals.has(p.requestId)) finals.set(p.requestId, p);
        state.requests = state.requests.map((q) => {
          const p = ids.has(q.id) ? finals.get(q.id) : undefined;
          if (!p) return q;
          const status = p.granted ? 'granted' : 'waitlisted';
          return { ...q, status, placement: p, decision: { at: now, by: 'system', outcome: status, sentence: p.sentence }, history: [...q.history, { at: now, by: 'system', kind: 'decided', status, text: p.sentence.en ?? p.sentence.fr, sentence: p.sentence }] };
        });
      }
      r.status = 'published';
      r.publishedAt = now;
      return r;
    },

    'GET /api/offers': () => ({ offers: company.offers, exclusivityGroups: company.exclusivityGroups, savedRules: company.savedRules }),
    'GET /api/offers/:id': (c) => offerById.get(c.params.id!) ?? notFound(`offer ${c.params.id}`),
    'POST /api/offers': (c) => {
      const o: Offer = { ...c.body, id: nid('offer') };
      company.offers.push(o);
      offerById.set(o.id, o);
      return o;
    },
    'PUT /api/offers/:id': (c) => {
      const i = company.offers.findIndex((o) => o.id === c.params.id);
      if (i < 0) notFound(`offer ${c.params.id}`);
      const o: Offer = { ...c.body, id: c.params.id! };
      company.offers[i] = o;
      offerById.set(o.id, o);
      return o;
    },
    'POST /api/offers/:id/versions': (c) => {
      const old = offerById.get(c.params.id!) ?? notFound(`offer ${c.params.id}`);
      const o: Offer = { ...c.body, id: nid(old.id.replace(/-v\d+$/, '') + '-v'), version: (old.version ?? 1) + 1, replaces: old.id, active: true };
      old.replacedBy = o.id;
      old.active = false;
      company.offers.push(o);
      offerById.set(o.id, o);
      return o;
    },
    'POST /api/eligibility/count': (c) => {
      const cond = c.body?.condition as Condition | null;
      const sites = c.body?.siteIds as string[] | undefined;
      const pool = employees.filter((e) => !sites || sites.includes(e.siteId));
      const top: Condition[] = !cond ? [] : 'all' in cond ? cond.all : [cond];
      const personal = (x: Condition) => 'field' in x && ['reducedMobility', 'dependants', 'carpoolConfirmed', 'businessCarUse', 'hasPlate'].includes(x.field);
      return {
        employees: pool.length,
        eligible: pool.filter((e) => roughEval(cond, fieldValue(e))).length,
        perRule: top.map((x) => (personal(x) ? null : pool.filter((e) => roughEval(x, fieldValue(e))).length)),
      };
    },

    'GET /api/employees': (c) => {
      const q = c.query;
      const page = Number(q.get('page') ?? 1);
      const size = Number(q.get('pageSize') ?? 50);
      const text = (q.get('q') ?? '').toLowerCase();
      const rows: EmployeeRow[] = employees
        .filter((e) => (!q.get('siteId') || e.siteId === q.get('siteId')) && (!q.get('department') || e.department === q.get('department')) && (!q.get('quality') || e.home.quality === q.get('quality')))
        .filter((e) => !q.get('segment') || commuteOf.get(e.id)?.segment === q.get('segment'))
        .filter((e) => !text || `${nameOf(e)} ${e.id} ${e.home.town}`.toLowerCase().includes(text))
        .map((e) => {
          const r = commuteOf.get(e.id);
          return { id: e.id, name: nameOf(e), siteId: e.siteId, department: e.department, town: e.home.town, quality: e.home.quality, segment: r?.segment ?? null, ptMin: r?.modes.pt?.minutes ?? null, carMin: r?.modes.car?.minutes ?? null, ptCarRatio: r?.ptCarRatio ?? null, holds: activeGrants(e.id).map((g) => g.kind) };
        });
      const bySegment = { goodPt: 0, cycling: 0, noAlternative: 0 } as Record<Segment, number>;
      const byQuality = { exact: 0, street: 0, locality: 0, failed: 0 } as Record<GeocodeQuality, number>;
      for (const r of rows) {
        if (r.segment) bySegment[r.segment]++;
        byQuality[r.quality]++;
      }
      return { total: rows.length, page, pageSize: size, rows: rows.slice((page - 1) * size, page * size), bySegment, byQuality };
    },
    'GET /api/employees/:id': (c) => {
      const e = empById.get(c.params.id!) ?? notFound(`employee ${c.params.id}`);
      const r = commuteOf.get(e.id);
      return { employee: e, commutes: r ? [r] : [], grants: state.grants.filter((g) => g.employeeId === e.id), requests: state.requests.filter((q) => q.employeeId === e.id) };
    },
    'POST /api/employees/upload': (c) => {
      const lines = String(c.body?.csv ?? '').trim().split(/\r?\n/);
      const head = (lines[0] ?? '').split(/[;,]/);
      const mapping = c.body?.mapping ?? Object.fromEntries(head.map((h) => [h, 'ignore']));
      return { rows: Math.max(0, lines.length - 1), added: 0, updated: 0, geocoded: { exact: 0, street: 0, locality: 0, failed: 0 }, errors: [{ line: 0, message: 'Mock mode: upload is checked, not stored. The parking API (W3) stores it.' }], mapping };
    },
    'GET /api/geocode/queue': () =>
      employees
        .filter((e) => e.home.quality === 'locality' || e.home.quality === 'failed')
        .map((e) => ({ employeeId: e.id, address: [e.home.address, e.home.postcode, e.home.town].filter(Boolean).join(', '), matched: e.home.quality === 'failed' ? null : e.home.town, quality: e.home.quality, ...(e.home.location ? { location: e.home.location } : {}) })),
    'PUT /api/employees/:id/location': (c) => {
      const e = empById.get(c.params.id!) ?? notFound(`employee ${c.params.id}`);
      e.home = { ...e.home, location: c.body.location, quality: 'exact', geocoder: 'desk' };
      const r = commuteOf.get(e.id);
      return { employee: e, commutes: r ? [r] : [], grants: state.grants.filter((g) => g.employeeId === e.id), requests: state.requests.filter((q) => q.employeeId === e.id) };
    },

    'POST /api/employees/:id/refresh': (c) => {
      // Mock mode has no network: saved data stays, the rest is "not available offline".
      const e = empById.get(c.params.id!) ?? notFound(`employee ${c.params.id}`);
      const what = (c.body?.what ?? ['commute', 'pareto', 'trips']) as RefreshResult['refreshed'][number]['what'][];
      return { employeeId: e.id, refreshed: [], unavailable: what.map((w) => ({ what: w, why: 'offline' as const })) };
    },
    'POST /api/employees/refresh': (c) =>
      ((c.body?.employeeIds ?? []) as string[]).map((id) => {
        const what = (c.body?.what ?? ['commute', 'pareto', 'trips']) as RefreshResult['refreshed'][number]['what'][];
        return { employeeId: id, refreshed: [], unavailable: what.map((w) => ({ what: w, why: 'offline' as const })) };
      }),

    'GET /api/occupancy': (c) => {
      const cp = c.query.get('carParkId') ?? 'lhq-garage';
      const from = c.query.get('from') ?? today();
      const to = c.query.get('to') ?? addDays(from, 4);
      return { carParkId: cp, from, to, cells: occupancyCells(cp, from, to) };
    },
    'GET /api/occupancy/gate': (c) => {
      const cp = c.query.get('carParkId') ?? 'lhq-garage';
      const date = c.query.get('date') ?? today();
      return { carParkId: cp, date, rows: gateRows(cp, date).map(({ arrival: _a, leaves: _l, ...r }) => r) };
    },

    'GET /api/finance': (c) => {
      const month = c.query.get('month') ?? today().slice(0, 7);
      const lines = financeLines(month);
      const net = lines.reduce((a, l) => a + l.month, 0);
      const ccs = [...new Set(employees.map((e) => e.costCentre))].sort();
      const byCc = ccs.map((cc) => {
        const ids = new Set(employees.filter((e) => e.costCentre === cc).map((e) => e.id));
        const m = state.grants.filter((g) => ids.has(g.employeeId) && g.kind === 'permit').reduce((a, g) => a + (g.priceChf ?? 0), 0) - state.grants.filter((g) => ids.has(g.employeeId) && g.offerId === 'pt-subsidy').reduce((a, g) => a + (g.subsidyChf ?? 0) / 12, 0);
        return { costCentre: cc, month: Math.round(m), yearToDate: Math.round(m * 11.2) };
      });
      const kinds: [string, (g: Grant) => boolean][] = [
        ['Yearly permit (car)', (g) => g.kind === 'permit'],
        ['PT subsidy', (g) => g.offerId === 'pt-subsidy'],
        ['Carpool permit', (g) => g.kind === 'carpoolPermit'],
        ['Bike subsidy (3 years)', (g) => g.offerId === 'bike-subsidy'],
        ['Mobility budget', (g) => g.kind === 'budget'],
      ];
      return {
        year: Number(month.slice(0, 4)),
        month,
        lines,
        net: { month: net, yearToDate: Math.round(net * 11.2) },
        byCostCentre: byCc,
        byMonth: Array.from({ length: 12 }, (_, i) => {
          const m = `${month.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`;
          const ls = financeLines(m);
          return { month: m, revenue: ls.filter((l) => l.month > 0).reduce((a, l) => a + l.month, 0), cost: ls.filter((l) => l.month < 0).reduce((a, l) => a + l.month, 0) };
        }),
        holders: kinds.map(([kind, f]) => ({ kind, count: state.grants.filter((g) => f(g) && (g.endedOn ?? g.to) >= today()).length, changeYear: 0 })),
      };
    },
    'POST /api/finance/whatif': (c) => {
      const lost = c.body?.spacesPct ? Math.round((240 * -c.body.spacesPct) / 100) : 0;
      return { permitsLost: Math.max(0, lost), permitsGained: Math.max(0, -lost), revenueChangeChf: -lost * 1320, costChangeChf: 0, co2ChangeT: -Math.round(lost * 1.1 * 10) / 10, people: [] };
    },
    'GET /api/exports/payroll.csv': (c) => {
      const month = c.query.get('month') ?? today().slice(0, 7);
      const rows = ['month;employeeId;costCentre;permitFee;occasionalFee;releaseCredit;subsidies;net'];
      for (const r of payrollRows(month)) rows.push([r.month, r.employeeId, r.costCentre, r.permitFee, r.occasionalFee, r.releaseCredit, r.subsidies, r.net].join(';'));
      return rows.join('\n') + '\n';
    },
    'GET /api/exports/payroll.xlsx': (c) => {
      const month = c.query.get('month') ?? today().slice(0, 7);
      return payrollWorkbook(payrollRows(month), { month, generatedAt: now, company: company.company.name, mock: true });
    },
    'GET /api/exports/access.csv': (c) => {
      const cp = c.query.get('carParkId') ?? 'lhq-garage';
      const date = c.query.get('date') ?? today();
      const plates = state.grants.filter((g) => g.carParkId === cp && g.kind === 'permit' && g.from <= date && g.to >= date).map((g) => empById.get(g.employeeId)!.declared.plates?.[0]).filter(Boolean);
      return ['plate;date;carParkId', ...plates.map((p) => `${p};${date};${cp}`)].join('\n') + '\n';
    },

    'GET /api/exports/access.xlsx': (c) => {
      const cpq = c.query.get('carParkId') ?? 'all';
      const date = c.query.get('date') ?? today();
      const parks = company.carParks.filter((x) => cpq === 'all' || x.id === cpq);
      // The same rows as the gate list (R5): permits, carpool crews, bookings and visitors.
      const rows: AccessRow[] = parks.flatMap((cp) => gateRows(cp.id, date).map((r) => ({ date, carParkId: cp.id, carParkName: cp.name, plate: r.plate, arrival: r.arrival, leaves: r.leaves, part: r.part, space: r.space ?? null, why: r.why, employeeId: r.employeeId, name: r.name, visitor: r.visitor ?? null })));
      return accessWorkbook(rows, { date, generatedAt: now, company: company.company.name, carParks: parks.map((x) => ({ id: x.id, name: x.name })) });
    },

    // A9 and A10 answer from the insights compute (W7) over the mock's current state.
    'GET /api/insights/:siteId': (c) => insightsView(c.params.siteId!, insightsInput()),
    'GET /api/insights/:siteId/hectares': async (c) => fx.hectares(c.params.siteId!),
    'POST /api/insights/finders/:id/save': (c) => {
      const fid = c.params.id as FinderResult['id'];
      if (!FINDER_IDS.includes(fid)) notFound('finder');
      const id = nid('rule');
      const name = c.body?.name ?? FINDER_NAMES[fid];
      if (c.body?.as === 'campaignList') {
        const siteId = c.query.get('siteId') ?? undefined;
        const r = runFinder(fid, insightsInput(), siteId ? { siteId } : {});
        return { campaign: { id, name, employeeIds: r.employeeIds } };
      }
      const rule = { id, name, condition: finderCondition(fid, DEFAULT_INSIGHTS_OPTIONS), finderId: fid };
      company.savedRules.push(rule);
      return { rule };
    },

    'GET /api/modal-split': (c) => modalSplit(insightsInput(), { siteId: c.query.get('siteId') ?? undefined, department: c.query.get('department') ?? undefined }),
    'GET /api/exports/scope3': (c) => scope3(insightsInput(), Number(c.query.get('year') ?? Number(today().slice(0, 4)))),
    'GET /api/exports/scope3.csv': (c) => scope3Csv(insightsInput(), Number(c.query.get('year') ?? Number(today().slice(0, 4)))),
    'GET /api/exports/scope3.xlsx': (c) => {
      const data = buildReportData({ insights: insightsInput(), company: company.company, sites: company.sites, carParks: company.carParks, pools: company.pools, year: Number(c.query.get('year') ?? Number(today().slice(0, 4))), today: today(), parking: null, ...(c.query.get('siteId') ? { siteId: c.query.get('siteId')! } : {}) });
      return scope3Workbook(data, { generatedAt: now });
    },
    'GET /api/exports/report.pdf': () => {
      throw new HttpError(501, 'notInMock', 'The PDF report is made by the parking API: turn mock mode off (?mock=0).');
    },

    'GET /api/me/home': async (c) => {
      const e = me(c);
      const from = c.query.get('from') ?? today();
      const n = Number(c.query.get('days') ?? 2);
      const r = commuteOf.get(e.id);
      const days: HomeDay[] = [];
      let d = isWeekend(from) ? nextWorkingDay(from) : from;
      for (let i = 0; i < n; i++) {
        const holding = holdingOn(e, d);
        const p = e.persona;
        const tf = p ? await fx.trip(p, d) : null;
        const trip = tf ? { ...nameTripEnds(tf.answer, { from: homeLabel(e.home), to: company.sites.find((s) => s.id === e.siteId)?.name ?? '' }), fetchedAt: tf.generatedAt, source: 'saved' as const } : null;
        const shown = trip && (holding.kind === 'space' || holding.kind === 'booking') ? { ...trip, trips: [] } : trip && { ...trip, direct: [] };
        const chips: ModeChip[] = [
          { mode: 'car', priceChf: holding.kind === 'space' ? 0 : 8, minutes: r?.modes.car?.minutes ?? null, available: holding.kind !== 'released' },
          { mode: 'pt', priceChf: holding.kind === 'ptSubsidy' ? 0 : null, minutes: r?.modes.pt?.minutes ?? null, available: true },
          { mode: 'parkRide', priceChf: r?.parkRail ? 5 : null, minutes: r?.modes.parkRail?.minutes ?? null, available: !!r?.parkRail },
          { mode: 'ebike', priceChf: 0, minutes: r?.modes.ebike?.minutes ?? null, available: !!r?.modes.ebike },
        ];
        days.push({ date: d, holding, trip: shown, chips, actions: holding.kind === 'space' ? ['release'] : holding.kind === 'released' ? (state.releases.find((x) => x.id === holding.releaseId)?.rebookedBy ? ['book'] : ['undoRelease', 'book']) : holding.kind === 'booking' || holding.kind === 'requested' || holding.kind === 'waitlisted' ? ['cancelBooking'] : ['book'] });
        d = nextWorkingDay(d);
      }
      const site = company.sites.find((s) => s.id === e.siteId)!;
      const msgs = [...msgCounts('employee', state.requests.filter((x) => x.employeeId === e.id)).entries()];
      return { unreadMessages: msgs.reduce((n, [, m]) => n + m.unread, 0), waitingOnMe: msgs.filter(([, m]) => m.waitingOn === 'employee').map(([id]) => id), employee: { id: e.id, firstName: e.firstName, siteId: e.siteId }, arriveBy: r?.arrivalWindow.to ?? site.arrivalWindow.to, days };
    },
    'GET /api/me/commute': async (c) => {
      const e = me(c);
      const r = commuteOf.get(e.id) ?? null;
      const pf = e.persona ? await fx.pareto(e.persona) : null;
      const pareto = pf ? { ...withTripSpans(pf.result), fetchedAt: pf.generatedAt, source: 'saved' as const } : null;
      const s = company.company.settings;
      const pass = r?.modes.pt?.yearlyChf ?? 0;
      const sub = Math.min(s.ptSubsidyCapChf, Math.round((pass * s.ptSubsidyPct) / 100));
      return {
        employee: { id: e.id, home: e.home, siteId: e.siteId },
        record: r,
        pareto,
        current: holdsPermit(e.id) ? 'car' : activeGrants(e.id).some((g) => g.offerId === 'pt-subsidy') ? 'pt' : null,
        effects: r ? [{ offerId: 'pt-subsidy', sentence: L(`With the PT subsidy your pass costs ${fmtChf(pass - sub)} instead of ${fmtChf(pass)}.`, `Avec la subvention TP, votre abonnement coûte ${fmtChf(pass - sub)} au lieu de ${fmtChf(pass)}.`, `Mit dem ÖV-Beitrag kostet Ihr Abo ${fmtChf(pass - sub)} statt ${fmtChf(pass)}.`, `Con il contributo TP il suo abbonamento costa ${fmtChf(pass - sub)} invece di ${fmtChf(pass)}.`), yearlyChfBefore: pass, yearlyChfAfter: pass - sub }] : [],
      };
    },
    'GET /api/me/offers': (c) => {
      const e = me(c);
      const held = new Set(activeGrants(e.id).map((g) => g.offerId));
      const asked = new Set(state.requests.filter((r) => r.employeeId === e.id && ['submitted', 'needsCheck', 'waitlisted'].includes(r.status)).map((r) => r.offerId));
      const group = company.exclusivityGroups[0]!;
      return company.offers.filter((o) => o.active).map((o): MyOffer => {
        const ok = eligible(o, e);
        const status = held.has(o.id) ? 'held' : asked.has(o.id) ? 'requested' : ok ? 'eligible' : 'notEligible';
        const earliest = nextWorkingDay(today());
        const givesUp = group.offerIds.includes(o.id)
          ? group.offerIds
              .filter((x) => x !== o.id && held.has(x))
              .map((x) => {
                const g = activeGrants(e.id).find((y) => y.offerId === x);
                return { offerId: x, sentence: L(`You give up: ${offerById.get(x)!.name.en}`, `Vous renoncez à : ${offerById.get(x)!.name.fr}`, `Sie verzichten auf: ${offerById.get(x)!.name.de ?? offerById.get(x)!.name.fr}`, `Rinuncia a: ${offerById.get(x)!.name.it ?? offerById.get(x)!.name.fr}`), offerName: offerById.get(x)!.name, ...(g ? { grantId: g.id, endsOn: addDays(earliest, -1) } : {}) };
              })
          : [];
        const surveyRequired = !!(o.requiresSurvey || company.company.settings.surveyRequiredForRequests) && !state.survey.some((a) => a.employeeId === e.id);
        const window = offerWindow(o, today());
        return { offer: o, status, reasons: ok ? [] : [L('You do not meet the rules of this offer.', 'Vous ne remplissez pas les règles de cette offre.', 'Sie erfüllen die Regeln dieses Angebots nicht.', 'Non soddisfa le regole di questa offerta.')], givesUp, ...(window ? { window } : {}), ...(surveyRequired ? { surveyRequired } : {}), ...(givesUp.length ? { earliestStart: earliest } : {}) };
      });
    },
    'POST /api/me/requests': (c) => {
      const e = me(c);
      const o = offerById.get(c.body.offerId) ?? notFound(`offer ${c.body.offerId}`);
      // The API's guards (T4), so ?mock=1 refuses what the API refuses.
      const dayOffer = o.type === 'occasional' || o.type === 'visitor';
      const win = offerWindow(o, today());
      const late = win?.whenClosed === 'waitlistEnd';
      let switchFrom: ParkingRequest['switchFrom'];
      if (!dayOffer) {
        const y = Number(today().slice(0, 4));
        const asked: { from: string; to: string } = c.body.period ?? (o.calendar.period === 'calendarYear' ? { from: `${y + 1}-01-01`, to: `${y + 1}-12-31` } : { from: today(), to: today() });
        const overlaps = (x: { from: string; to: string }) => x.from <= asked.to && x.to >= asked.from;
        if (state.grants.some((g) => g.employeeId === e.id && g.offerId === o.id && overlaps({ from: g.from, to: g.endedOn ?? g.to })) || state.requests.some((r) => r.employeeId === e.id && r.offerId === o.id && r.status === 'granted' && r.period && overlaps(r.period)))
          throw new HttpError(409, 'alreadyHeld', 'You already hold this offer for that period');
        if (o.process === 'instant' && o.calendar.period === 'calendarYear' && c.body.period && c.body.period.from <= today()) throw new HttpError(400, 'badRequest', 'The start date is tomorrow at the earliest');
        const group = company.exclusivityGroups.find((g) => g.rule === 'oneOf' && g.offerIds.includes(o.id));
        const held = group ? state.grants.find((g) => g.employeeId === e.id && g.offerId !== o.id && group.offerIds.includes(g.offerId) && g.from < asked.from && (g.endedOn ?? g.to) >= asked.from) : undefined;
        if (held) {
          if (!c.body.acknowledgedGivesUp) throw new HttpError(409, 'acknowledge', `Tick that you understand: your ${offerById.get(held.offerId)?.name.en ?? held.offerId} ends on ${addDays(asked.from, -1)}`);
          switchFrom = { grantId: held.id, offerId: held.offerId, endsOn: addDays(asked.from, -1) };
          if (o.process === 'instant') held.endedOn = switchFrom.endsOn;
        }
      }
      // The same routing as the API (R2): where the request goes decides its status and inbox.
      const route = routeOf(o);
      const proofsIn = ((c.body.proofs ?? []) as ProofInput[]).map(proofOf(e.id));
      const routed: Pick<ParkingRequest, 'status' | 'inbox'> & { dueOn?: IsoDate } =
        route === 'partners' ? { status: 'needsCheck', inbox: ['carpoolPartner'] }
        : route === 'instant' || route === 'instantSpotCheck' ? { status: 'granted', inbox: [] }
        : route === 'deskChecksFirst' ? { status: 'needsCheck', inbox: ['proofToCheck'], dueOn: [1, 2, 3, 4, 5].reduce((d) => nextWorkingDay(d), today()) }
        : route === 'deskReview' ? { status: 'needsCheck', inbox: proofsIn.length ? ['manualProcess', 'proofToCheck'] : ['manualProcess'], dueOn: [1, 2, 3, 4, 5].reduce((d) => nextWorkingDay(d), today()) }
        : { status: 'submitted', inbox: proofsIn.length ? ['proofToCheck'] : [] };
      // A bike subsidy covers three years from the invoice date (A9-02).
      const inv = o.type === 'bikeSubsidy' ? invoiceOf(proofsIn) : undefined;
      const period = o.type === 'bikeSubsidy' ? oneOffPeriod(o, inv?.documentDate, today()) : c.body.period;
      const r: ParkingRequest = {
        id: nid('R'),
        employeeId: e.id,
        offerId: o.id,
        status: routed.status,
        ...(routed.dueOn ? { dueOn: routed.dueOn } : {}),
        createdAt: now,
        ...(period ? { period } : {}),
        ...(c.body.dates ? { dates: c.body.dates } : {}),
        ...(c.body.part ? { part: c.body.part } : {}),
        ...(c.body.slotId ? { slotId: c.body.slotId } : {}),
        ...(c.body.carParkId ? { carParkId: c.body.carParkId } : {}),
        offerVersion: o.version ?? 1,
        declared: c.body.declared ?? {},
        proofs: proofsIn,
        ...(c.body.carpoolPartnerIds ? { carpool: { partners: c.body.carpoolPartnerIds.map((id: string) => ({ employeeId: id, confirmed: false })) } } : {}),
        ...(c.body.plate ? { plate: c.body.plate } : {}),
        ...(c.body.acknowledgedGivesUp ? { acknowledgedGivesUp: true } : {}),
        ...(switchFrom ? { switchFrom } : {}),
        ...(late && o.process === 'tieredRound' ? { late: true, status: 'waitlisted' as const } : {}),
        inbox: routed.inbox,
        history: [{ at: now, by: e.id, kind: 'submitted' }],
      };
      state.requests.push(r);
      return r;
    },
    'POST /api/me/requests/:id/confirm-carpool': (c) => {
      const e = me(c);
      const r = reqById(c.params.id!);
      const p = r.carpool?.partners.find((x) => x.employeeId === e.id) ?? notFound('partner');
      p.confirmed = true;
      p.confirmedAt = now;
      delete p.declinedAt;
      r.history.push({ at: now, by: e.id, kind: 'partnerConfirmed' });
      settleCarpool(r);
      return partnerViewOf(r, e.id);
    },
    'POST /api/me/requests/:id/decline-carpool': (c) => {
      const e = me(c);
      const r = reqById(c.params.id!);
      const p = r.carpool?.partners.find((x) => x.employeeId === e.id) ?? notFound('partner');
      p.confirmed = false;
      p.declinedAt = now;
      r.history.push({ at: now, by: e.id, kind: 'partnerDeclined' });
      settleCarpool(r);
      return partnerViewOf(r, e.id);
    },
    'POST /api/me/requests/:id/remind-carpool': (c) => {
      const e = me(c);
      const r = reqById(c.params.id!);
      if (r.employeeId !== e.id) notFound(`request ${r.id}`);
      for (const p of r.carpool?.partners ?? []) if (!p.confirmed && !p.declinedAt && (!c.body?.partnerId || p.employeeId === c.body.partnerId)) p.remindedAt = now;
      r.history.push({ at: now, by: e.id, kind: 'reminded' });
      return r;
    },
    'GET /api/me/carpool-invitations': (c) => {
      const e = me(c);
      return state.requests.filter((r) => r.carpool?.partners.some((p) => p.employeeId === e.id)).map((r) => invitationOf(r, e.id));
    },
    'POST /api/files': (c) => {
      const e = me(c);
      const b = c.body ?? {};
      if (!b.fileName || !b.dataBase64) throw new HttpError(400, 'badRequest', 'fileName and dataBase64 are required');
      if (!['application/pdf', 'image/jpeg', 'image/png'].includes(b.mimeType)) throw new HttpError(415, 'badType', 'PDF, JPG or PNG only');
      const sizeBytes = base64Size(String(b.dataBase64));
      if (sizeBytes > MAX_PROOF_BYTES) throw new HttpError(413, 'tooLarge', 'Files are limited to 5 MB');
      const bytes = fromBase64(String(b.dataBase64));
      if (!bytes || sniffMime(bytes) !== b.mimeType) throw new HttpError(415, 'badType', 'The file is not the PDF, JPG or PNG it says it is');
      const fileId = nid(`F-${e.id}`);
      // No server in mock mode: the file travels as a data: URL.
      const f: StoredFile = { fileId, fileName: b.fileName, mimeType: b.mimeType, sizeBytes, fileUrl: `data:${b.mimeType};base64,${toBase64(bytes)}`, uploadedAt: now };
      files.push(f);
      return f;
    },
    'GET /api/me/calendar': (c) => {
      const e = me(c);
      const month = c.query.get('month') ?? today().slice(0, 7);
      const permit = activeGrants(e.id).find((g) => g.kind === 'permit');
      const cp = c.query.get('carParkId') ?? permit?.carParkId ?? (e.siteId === 'renens' ? 'renens-lot' : 'lhq-garage');
      const days: CalendarDay[] = [];
      for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) {
        const closed = isWeekend(d);
        const left = closed || d < today() ? 0 : spacesLeft([cp], d);
        const rel = permit && state.releases.find((r) => r.grantId === permit.id && r.date === d && !r.undoneAt);
        const bk = state.bookings.find((b) => b.employeeId === e.id && b.date === d && b.status === 'granted' && !b.visitor);
        const asked = state.bookings.find((b) => b.employeeId === e.id && b.date === d && (b.status === 'requested' || b.status === 'waitlisted') && !b.visitor);
        days.push({
          date: d,
          book: { state: closed ? 'closed' : d < today() ? 'past' : left > 0 ? 'free' : 'waitlist', left },
          mine: rel
            ? { state: 'released', releaseId: rel.id }
            : bk
              ? { state: 'booked', bookingId: bk.id }
              : asked?.status === 'requested'
                ? { state: 'requested', bookingId: asked.id, decidedAt: asked.decidedAt ?? dailyRunAt(d) }
                : asked
                  ? { state: 'waitlisted', bookingId: asked.id, ...(asked.waitlistPosition ? { position: asked.waitlistPosition } : {}) }
                  : permit && !closed
                    ? { state: 'mySpace' }
                    : { state: 'none' },
        });
      }
      const occRule = offerById.get('occasional') ? quotaRuleOf(offerById.get('occasional')!, companyConfigOf(company.company)) : undefined;
      const qUsed = quotaUsed(e.id, month);
      const qPer = occRule?.perMonth ?? null;
      return { month, carParkId: cp, days, quota: { perMonth: qPer, used: qUsed }, quotaStatus: { month, perMonth: qPer, used: qUsed, overQuota: occRule?.overQuota ?? 'deskApproval', ...(occRule?.source === 'group' ? { groupId: occRule.countKey } : {}) }, releaseCredit: { chf: company.company.settings.releaseCreditChf, onlyWhenRebooked: company.company.settings.releaseCreditOnlyWhenRebooked } };
    },
    'POST /api/me/bookings': (c) => {
      const e = me(c);
      // R1, as the API: days over the monthly quota follow the offer's policy (strict: refused; desk approval: one Quota request).
      let asked = c.body.dates as string[];
      const over: string[] = [];
      const occ = offerById.get('occasional');
      // X0: a configured quota group wins over the offer's own quota.
      const rule = occ ? quotaRuleOf(occ, companyConfigOf(company.company)) : undefined;
      const perMonth = rule?.perMonth ?? null;
      if (!c.body.visitor && perMonth !== null && occ) {
        const within: string[] = [];
        for (const month of [...new Set(asked.map((d) => d.slice(0, 7)))].sort()) {
          const s = splitOverQuota(asked.filter((d) => d.slice(0, 7) === month), perMonth - quotaUsed(e.id, month));
          within.push(...s.within);
          over.push(...s.over);
        }
        if (over.length && rule?.overQuota === 'strict') throw new HttpError(409, 'overQuota', `Over your ${perMonth} days this month: ${over.join(', ')} cannot be asked for this offer`);
        asked = within;
      }
      const deskOut: Booking[] = [];
      if (over.length && occ) {
        const id = nid('R');
        const r: ParkingRequest = { id, employeeId: e.id, offerId: occ.id, status: 'needsCheck', createdAt: now, dates: over, part: c.body.part, carParkId: c.body.carParkId, declared: {}, proofs: [], inbox: ['quota'], dueOn: over[0]!, history: [{ at: now, by: e.id, kind: 'submitted', status: 'submitted' }], decision: { at: now, by: 'system', outcome: 'needsCheck', sentence: L(`Over your ${perMonth} days this month: the mobility desk decides.`, `Au-delà de vos ${perMonth} jours ce mois : le bureau de la mobilité décide.`) } };
        state.requests.push(r);
        for (const date of over) deskOut.push({ id: nid('B'), employeeId: e.id, carParkId: c.body.carParkId, poolId: `${c.body.carParkId}-occasional`, date, part: c.body.part, status: 'requested', requestId: id, createdAt: now });
        state.bookings.push(...deskOut);
      }
      const out: Booking[] = asked.map((date) => ({ id: nid('B'), employeeId: e.id, ...(c.body.visitor ? { visitor: c.body.visitor } : {}), carParkId: c.body.carParkId, poolId: `${c.body.carParkId}-${c.body.visitor ? 'visitor' : 'occasional'}`, date, part: c.body.part, ...(c.body.slotId ? { slotId: c.body.slotId } : {}), status: 'requested', createdAt: now, decidedAt: dailyRunAt(date) }));
      state.bookings.push(...out);
      return [...out, ...deskOut];
    },
    'DELETE /api/me/bookings/:id': (c) => {
      const e = me(c);
      const b = state.bookings.find((x) => x.id === c.params.id && x.employeeId === e.id) ?? notFound(`booking ${c.params.id}`);
      const was = b.status;
      b.status = 'cancelled';
      // A4-08, as the API: a granted day goes to the first person waiting for it (the part fits), shown on the round.
      if (was === 'granted' && b.date >= today()) {
        const fits = (p: Booking['part'] | undefined) => (b.part === 'full' || (p ?? 'full') === b.part);
        const next = state.requests
          .filter((r) => r.status === 'waitlisted' && r.dates?.includes(b.date) && (!r.carParkId || r.carParkId === b.carParkId) && fits(r.part))
          .sort((x, y) => (x.placement?.rank ?? 1e9) - (y.placement?.rank ?? 1e9) || x.createdAt.localeCompare(y.createdAt))[0];
        if (next) {
          const pending = state.bookings.find((x) => x.requestId === next.id && x.date === b.date && x.status !== 'cancelled');
          if (pending) pending.status = 'granted';
          else state.bookings.push({ id: `B-${next.id}-${b.date}`, employeeId: next.employeeId, carParkId: b.carParkId, date: b.date, part: next.part ?? 'full', status: 'granted', requestId: next.id, createdAt: now, ...(b.poolId ? { poolId: b.poolId } : {}) });
          next.status = 'granted';
          next.decision = { at: now, by: 'system', outcome: 'granted', sentence: L('A space came free: granted from the waitlist.', 'Une place s’est libérée : accordée depuis la liste d’attente.') };
          const ri = state.rounds.findIndex((x) => x.id === next.roundId);
          if (ri >= 0) state.rounds[ri] = roundWithPromoted(state.rounds[ri]!, next.id, b.date);
        }
      }
      return b;
    },
    'POST /api/me/releases': (c) => {
      const e = me(c);
      const permit = activeGrants(e.id).find((g) => g.kind === 'permit') ?? notFound('permit');
      const out: Release[] = (c.body.dates as string[]).map((date) => ({ id: nid('L'), grantId: permit.id, employeeId: e.id, carParkId: permit.carParkId!, date, part: c.body.part, createdAt: now }));
      state.releases.push(...out);
      return out;
    },
    'DELETE /api/me/releases/:id': (c) => {
      const e = me(c);
      const r = state.releases.find((x) => x.id === c.params.id && x.employeeId === e.id) ?? notFound(`release ${c.params.id}`);
      if (r.rebookedBy) throw new HttpError(409, 'rebooked', 'The day was already given to someone else');
      r.undoneAt = now;
      return r;
    },
    'GET /api/me/grants': (c) => state.grants.filter((g) => g.employeeId === me(c).id),
    'GET /api/me/requests': (c) => {
      const e = me(c);
      const msgs = msgCounts('employee', state.requests.filter((r) => r.employeeId === e.id));
      return state.requests
        .filter((r) => r.employeeId === e.id && r.createdAt >= '2026-01-01')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((r) => ({
          request: r,
          ...(msgs.get(r.id) ? { unread: msgs.get(r.id)!.unread, waitingOn: msgs.get(r.id)!.waitingOn } : {}),
          offer: { id: r.offerId, name: offerById.get(r.offerId)!.name },
          ...(r.placement ? { rank: r.placement.sentence } : {}),
          nextBest: r.status === 'refused' || r.status === 'waitlisted' ? [{ offerId: 'occasional', sentence: L('Book occasional days', 'Réservez des jours occasionnels', 'Buchen Sie gelegentliche Tage', 'Prenoti giorni occasionali') }, { offerId: 'pt-subsidy', sentence: L('Ask for the PT subsidy', 'Demandez la subvention TP', 'Beantragen Sie den ÖV-Beitrag', 'Chieda il contributo TP') }, { offerId: 'carpool', sentence: L('Find carpool partners', 'Trouvez des partenaires de covoiturage', 'Finden Sie Fahrgemeinschafts-Partner', 'Trovi partner di car pooling') }] : [],
        }));
    },
    'POST /api/me/requests/:id/appeal': (c) => {
      const e = me(c);
      const r = reqById(c.params.id!);
      if (r.employeeId !== e.id) notFound(`request ${r.id}`);
      if (r.dates?.length) throw new HttpError(409, 'notAppealable', 'A day request cannot be appealed: book another day');
      if (!isAppealable(offerById.get(r.offerId)!)) throw new HttpError(409, 'notAppealable', 'This offer has no appeal: ask again instead');
      if (r.late || (r.placement?.tierId === null && r.placement.key === '–')) throw new HttpError(409, 'notAppealable', 'A request made after the round goes to the end of the waitlist by rule');
      r.appeal = { at: now, text: c.body.text, proofs: ((c.body.proofs ?? []) as ProofInput[]).map(proofOf(e.id)) };
      r.status = 'needsCheck';
      r.inbox = ['appeal'];
      r.history.push({ at: now, by: e.id, kind: 'appealed', status: 'needsCheck' });
      return r;
    },
    'POST /api/me/requests/:id/cancel': (c) => {
      const e = me(c);
      const r = reqById(c.params.id!);
      if (r.employeeId !== e.id) notFound(`request ${r.id}`);
      r.status = 'cancelled';
      r.inbox = [];
      r.history.push({ at: now, by: e.id, kind: 'cancelled', status: 'cancelled' });
      syncWaiting(r);
      return r;
    },
    'GET /api/me/address': (c) => addressChanges.filter((a) => a.employeeId === me(c).id),
    'POST /api/me/address': (c) => {
      const e = me(c);
      if (!c.body?.address || !c.body?.town || !c.body?.effectiveOn) throw new HttpError(400, 'badRequest', 'address, town and effectiveOn are required');
      const a: AddressChangeRequest = {
        id: nid('AC'),
        employeeId: e.id,
        createdAt: now,
        current: clone(e.home),
        // Mock mode does not geocode: the desk places the pin when approving.
        requested: { address: c.body.address, postcode: c.body.postcode ?? '', town: c.body.town, quality: 'failed' },
        effectiveOn: c.body.effectiveOn,
        status: 'pending',
        affects: { requestIds: state.requests.filter((r) => r.employeeId === e.id && ['submitted', 'needsCheck', 'waitlisted'].includes(r.status)).map((r) => r.id), grantIds: activeGrants(e.id).map((g) => g.id) },
      };
      addressChanges.push(a);
      return a;
    },
    'GET /api/me/survey': (c) => {
      const e = me(c);
      const r = commuteOf.get(e.id);
      const alt: { mode: 'pt' | 'ebike' | 'carpool'; why: Localized }[] = [];
      if (r?.modes.pt) alt.push({ mode: 'pt', why: L(`It takes ${r.modes.pt.minutes} min for you, vs ${r.modes.car?.minutes} by car`, `Il vous faut ${r.modes.pt.minutes} min, contre ${r.modes.car?.minutes} en voiture`, `Sie brauchen ${r.modes.pt.minutes} Min., gegenüber ${r.modes.car?.minutes} mit dem Auto`, `Le servono ${r.modes.pt.minutes} min, contro ${r.modes.car?.minutes} in auto`) });
      if (r?.modes.ebike && r.modes.ebike.minutes <= 45) alt.push({ mode: 'ebike', why: L(`${r.modes.ebike.minutes} min by e-bike`, `${r.modes.ebike.minutes} min en vélo électrique`, `${r.modes.ebike.minutes} Min. mit dem E-Bike`, `${r.modes.ebike.minutes} min in e-bike`) });
      return {
        year: 2026,
        open: { from: '2026-11-03', to: '2026-12-19' },
        answer: state.survey.find((a) => a.employeeId === e.id) ?? null,
        alternatives: alt,
        levers: [
          { id: 'ptSubsidy75', text: L('the PT subsidy covered 75% of the pass', 'la subvention TP couvrait 75 % de l’abonnement', 'der ÖV-Beitrag 75 % des Abos decken würde', 'il contributo TP coprisse il 75% dell’abbonamento') },
          { id: 'carpoolPartner', text: L('a carpool partner were found for me', 'on me trouvait un partenaire de covoiturage', 'sich ein Fahrgemeinschafts-Partner für mich fände', 'mi si trovasse un partner di car pooling') },
          { id: 'guaranteedRideHome', text: L('a guaranteed ride home existed for late shifts', 'un retour garanti existait pour les horaires tardifs', 'es eine garantierte Heimfahrt bei späten Schichten gäbe', 'esistesse un rientro garantito per i turni serali') },
          { id: 'bikeParking', text: L('there were secure bike parking and showers', 'il y avait un parking vélo sûr et des douches', 'es sichere Veloabstellplätze und Duschen gäbe', 'ci fossero parcheggi bici sicuri e docce') },
          { id: 'shuttle', text: L('a shuttle ran from my station at shift times', 'une navette partait de ma gare aux heures de service', 'ein Shuttle zu Schichtzeiten ab meinem Bahnhof führe', 'una navetta partisse dalla mia stazione agli orari dei turni') },
          { id: 'flexibleStart', text: L('I could start 30 min later', 'je pouvais commencer 30 min plus tard', 'ich 30 Min. später anfangen könnte', 'potessi iniziare 30 min più tardi') },
        ],
      };
    },
    'PUT /api/me/survey': (c) => {
      const e = me(c);
      const a = { ...c.body, employeeId: e.id, year: 2026, submittedAt: now };
      state.survey = state.survey.filter((x) => x.employeeId !== e.id);
      state.survey.push(a);
      return a;
    },

    // X0: company configuration, carpool and messages. Reads answer from the data; writes wait
    // for the task in PENDING_ROUTES (501 below), like the API's stubs.
    'GET /api/company/config': () => ({ config: companyConfigOf(company.company), source: company.company.config ? 'company' : 'derived' }),
    'GET /api/me/carpool/profile': (c) => me(c).carpool ?? null,
    'GET /api/me/carpool/matches': (c) => (me(c), []),
    'GET /api/me/carpool/crew': (c) => (me(c), null),
    'GET /api/desk/carpool/crews': () => [],
    'GET /api/requests/:id/messages': (c) => {
      const { r, side } = threadRequest(c);
      return threadFor(r, threadOf(r.id), side);
    },
    'POST /api/requests/:id/messages': (c) => {
      const { r, side, by, readOnly } = threadRequest(c);
      if (readOnly) throw new HttpError(403, 'readOnly', 'Read only: HR and finance see, the mobility desk decides');
      const problem = messageProblem(c.body, side, company.carParks.map((x) => x.id));
      if (problem) throw new HttpError(400, 'badRequest', problem);
      const body = c.body as Parameters<typeof writeMessage>[2];
      if (side === 'desk' && body.attachments?.length) throw new HttpError(400, 'badRequest', 'The desk sends no documents here');
      if (side === 'desk') return deskMessage(r, by, body);
      const attachments = (body.attachments ?? []).map(proofOf(by));
      const { message, answered } = writeMessage(r, threadOf(r.id), body, side, by, now, nid('M'), attachments);
      messages.push(message);
      answered.forEach(putMessage);
      // Documents sent in a reply join the request's proofs and wait for the desk's check.
      if (attachments.length) {
        r.proofs = [...r.proofs, ...attachments];
        if (!r.inbox.includes('proofToCheck') && !r.inbox.includes('spotCheck')) r.inbox = [...r.inbox.filter((x) => x !== 'manualProcess'), 'proofToCheck'];
      }
      r.history.push(messageEvent(message));
      syncWaiting(r);
      return message;
    },
    'POST /api/requests/:id/messages/:mid/answer': async (c) => {
      const { r, side, by } = threadRequest(c);
      if (side !== 'employee') throw new HttpError(401, 'notAnEmployee', `${DEMO_USER_HEADER} must name an employee for /api/me routes`);
      const m = messages.find((x) => x.id === c.params.mid);
      const problem = answerProblem(r, m, c.body?.answer);
      if (problem === 'noMessage') notFound(`message ${c.params.mid}`);
      if (problem === 'badAnswer' || problem === 'notAnOffer') throw new HttpError(400, 'badRequest', problem === 'badAnswer' ? 'answer is accepted or declined' : 'Only an offered space is answered');
      if (problem) throw new HttpError(409, problem, ({ alreadyAnswered: 'This offer is already answered', alreadyGranted: 'The request is already granted', requestClosed: 'The request is closed' } as Record<string, string>)[problem] ?? problem);
      const answered: RequestMessage = { ...m!, answer: c.body.answer, answeredAt: now, readAt: m!.readAt ?? now };
      if (answered.answer === 'accepted') {
        // As the API: the desk user who offered it grants it, on the proposed car park, days or period.
        const before = { carParkId: r.carParkId, dates: r.dates, period: r.period };
        Object.assign(r, requestOfProposal(r, answered.proposal!));
        r.inbox = [];
        const res = (await h['POST /api/desk/decide']!({ params: {}, query: new URLSearchParams(), body: { requestIds: [r.id], decision: 'grant' }, user: m!.by })) as { rejected: { why: string }[] };
        if (res.rejected.length) {
          Object.assign(r, before);
          throw new HttpError(409, 'cannotGrant', res.rejected[0]!.why);
        }
        // The decide line is the desk's grant; the sentence says the employee accepted it.
        const cp = company.carParks.find((x) => x.id === answered.proposal!.carParkId)?.name ?? answered.proposal!.carParkId;
        r.decision = { ...r.decision!, sentence: acceptedSentence(cp) };
        const sp = answered.proposal!.spaceId;
        if (sp) {
          state.grants.filter((g) => g.requestId === r.id && !g.endedOn).forEach((g) => (g.space = sp));
          state.bookings.filter((x) => x.requestId === r.id && x.status === 'granted').forEach((x) => (x.space = sp));
        }
        r.history.splice(r.history.length - 1, 0, answerEvent(answered, by, now));
      } else r.history.push(answerEvent(answered, by, now));
      putMessage(answered);
      syncWaiting(r);
      return answered;
    },
    'POST /api/requests/:id/messages/read': (c) => {
      const { r, side, readOnly } = threadRequest(c);
      // HR and finance read without clearing what the mobility desk has to read.
      if (!readOnly) markRead(threadOf(r.id), side, now).forEach(putMessage);
      return threadFor(r, threadOf(r.id), side);
    },
  };
  for (const [key, task] of Object.entries(PENDING_ROUTES) as [RouteKey, string][]) {
    h[key] ??= () => {
      throw new HttpError(501, 'notImplemented', `${key} comes with ${task}`);
    };
  }

  return {
    routes: Object.keys(h) as RouteKey[],
    async handle(req) {
      const u = new URL(req.url, 'http://mock');
      const m = matchRoute(req.method.toUpperCase(), u.pathname);
      const json = (status: number, body: unknown): FixtureResponse => ({ status, contentType: 'application/json', body });
      if (!m) return json(404, { error: 'noRoute', message: `${req.method} ${u.pathname} is not in the contract` });
      const fn = h[m.route.key];
      if (!fn) return json(501, { error: 'notImplemented', message: `${m.route.key} has no fixture answer` });
      const headers = Object.fromEntries(Object.entries(req.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
      try {
        const body = await fn({ params: m.params, query: u.searchParams, body: req.body, user: headers[DEMO_USER_HEADER.toLowerCase()] ?? null });
        if (m.route.path.endsWith('.csv')) return { status: 200, contentType: 'text/csv', body };
        const bin = binaryType(m.route.path);
        if (bin) return { status: 200, contentType: bin, body };
        return json(200, body);
      } catch (err) {
        if (err instanceof HttpError) return json(err.status, { error: err.code, message: err.message });
        return json(500, { error: 'internal', message: err instanceof Error ? err.message : String(err) });
      }
    },
  };
}

/** A fetch for the typed client that answers from a fixture API (mock mode). */
export function fixtureFetch(api: FixtureApi) {
  return async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const res = await api.handle({ method: init.method, url, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const bytes = res.body instanceof Uint8Array ? res.body : null;
    const text = bytes ? '' : res.contentType === 'text/csv' ? String(res.body) : JSON.stringify(res.body);
    return {
      ok: res.status < 400,
      status: res.status,
      headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? res.contentType : null) },
      text: async () => (bytes ? new TextDecoder().decode(bytes) : text),
      arrayBuffer: async () => (bytes ? (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer) : new TextEncoder().encode(text).buffer as ArrayBuffer),
    };
  };
}

export type { Placement, Round };
