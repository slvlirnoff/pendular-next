/**
 * The contract answered from the demo fixtures, with no server: mock mode (?mock=1) in the
 * browser, and the parking API's fallback until the real store and engine land (W3, W2).
 *
 * State lives in memory, starts from data/demo/seed.json, and is lost on reload. Figures that
 * need the allocation engine or the insights compute are rough stand-ins, flagged
 * `provisional` where the contract has the flag. W3 replaces this with the real Hono app
 * running in the browser on the memory store.
 */
import { licenceValid } from '../fleet/licence.js';
import { noShowsDue } from '../fleet/availability.js';
import { licenceCheckPolicyOf, licenceNoShowNews, licenceNoShowsDue } from '../fleet/licence.js';
import type { BusinessTrip, DamageReport, FleetBooking, FleetVehicle, Place, VehicleBlock, WorkDayDetails } from '../types.js';
import type { CommuteRecord, Fixtures, SeedFile } from '../fixtures.js';
import { hectareZones, type ZoneLookup } from '../paretoOptions.js';
import { MAX_PROOF_BYTES, applyProofFacts, base64Size, fromBase64, proofFactsProblem, samplePdf, sniffMime, toBase64, withSampleFile } from '../proofs.js';
import type {
  AddressChangeRequest,
  AddressAsk,
  HomeAddress,
  Booking,
  ExpenseClaim,
  PtPass,
  Condition,
  DeskNote,
  DeskNoteKind,
  DeskThreadMessage,
  DayPart,
  DeskAction,
  Employee,
  Grant,
  GeocodeQuality,
  InboxReason,
  IsoDate,
  DayAccess,
  Incident,
  DeskUser,
  LedgerKind,
  LedgerLine,
  PayrollMonth,
  Localized,
  OccupancyCell,
  Offer,
  OfferVersion,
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
  AwayDay,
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
  QuotaIncreaseBody,
  ModeChip,
  MyOffer,
  OfferVersionInfo,
  ProofInput,
  RefreshResult,
  SplitPart,
  StoredFile,
} from './dto.js';
import { offerWindow } from './offerWindow.js';
import { payrollAfterRename, renamedOfferId } from './offerDefaults.js';
import { mappingProblems, uploadWarnings } from './uploadChecks.js';
import { financeBasisText } from './financeBasis.js';
import { followingCampaign, nextYearlyPeriod, offerRoundDates, roundDatesProblem, roundWindow, sameRoundDates, withRoundDates, yearlyRoundName, yearlyRoundNow } from './nextRound.js';
import type { CreateRoundBody, NextRoundView } from './dto.js';
import type { SettingsLock, Site } from '../types.js';
import { anySiteOffer, isDayOffer, offerAtSite, offerCarParksAt, offerForSite, roundSite, siteOfCarPark, yearlyRoundAt } from '../sites.js';
import { inboxExtras, reminderOf, remindPlan } from './inboxExtras.js';
import { poolFeatureProblem } from './carParkChecks.js';
import { QUOTA_SENTENCES, grantedIncrease, increaseFor, isQuotaIncrease, quotaIncreaseProblem, quotaIncreaseRequest, quotaIncreaseTarget, withIncrease } from './quotaIncrease.js';
import { quotaDayStates, roundWithPromoted, splitOverQuota, stillWaiting, waitingQuotaDays } from './quota.js';
import { DECIDED, correctedReason, requestRound, actionRefusal, appealStillOpen, grantChangeToAppeal, upholdOutcomeOf, upholdSentence, askedOf, countGroups, doneText, expectedActions, groupsOf, isPermitOffer, grantRunsOn, placeOf, refusedSentence, reserveFree, freePermitPool, roundWaitlistWithTop, standingText, statusAfterRejectedAppeal, topOfWaitlist, whatToCheck, whyText } from './deskTask.js';
import { REQUEST_TYPES } from './categories.js';
import { asDeskTask, checkRequestType, checkWorkDay, deskTypeStep, receptionTaxiStep, taxiRows, type TaxiStepBody } from './requestTypes.js';
import { affectedOf, holdsCount, awaitingMove, checkAddressBody, dueMoves, recheckAfterMove } from './addressChange.js';
import { ADDRESS_ASK_WORKING_DAYS, addressSetSentence, askDueOn, askNews, correctionNews, correctionRows, homeLine, homeDoubtOf, homeToCheck, openAsk, openHrAsk } from './addressCorrection.js';
import { addressChecks } from './addressCheck.js';
import { haversineKm } from '../insights/geo.js';
import { AUDIT_REASON_HEADER, DEMO_USER_HEADER, type HomeView } from './dto.js';
import { afterPublishOf, prepublishCheck, roundEntrants } from './prepublish.js';
import { applyConfig, blankCompany, configProblemsFor, groupProblems, idProblem, mergeConfig, newId, onboardingReview, policyProblems, roundsAfterPolicySave, profileProblems, siteOf, siteProblems, slugOf, withProfile } from './onboarding.js';
import { carpoolOps } from './carpool.js';
import { hasEv, motorbikePlate, temporaryCarOn, needsAndWishesOf, pendingCarRequest, vehiclesAfter, vehiclesProblems } from './vehicles.js';
import { contextFromFixtures } from '../engine/fixtureContext.js';
import { aboard, ptCarRatioOf, deskDaySpace, freeDaySpace, grantCrew, permitStartIn, holdsCars, pullIntoRound, runCarpool, runFirstCome, isPeriodGrant, checkSentence, ruleChecksFor, scoreWords, settleAll, subjectFor, yearlyRoundSpaces } from '../process.js';
import { applyGrantAction, revertEnd, carrySuspensions, conditionMessage, grantNews, conditionsDue, extensionTerms, grantActionProblem, grantActionsOf, grantedChange, grantPreviewOf, plateOn, requestWithTerms, suspendedOn, termsProblem, termsSentence, withTerms, type TermsEnv } from '../engine/grantActions.js';
import { promoteWaitlist } from '../engine/processes.js';
import type { GrantActionBody, GrantActionResult, GrantPreview, GrantTerms } from './daily.js';
import type { ProcessContext, ProcessResult } from '../engine/context.js';
import type { CarpoolCrew, Contact, SpaceFeature } from '../types.js';
import { freeSpaces, occupancy as engineOccupancy } from '../engine/occupancy.js';
import { backToRound, lastDayHeld, oneOffPeriod, routeOf } from '../engine/routing.js';
import { bookableSlots, slotListProblems, fullSlot, releaseRulesOf, slotFields, slotFor, slotIdOf, slotWithin, weightOf, type SlotRef } from '../engine/slots.js';
import { featuredBookingMark } from '../engine/spaces.js';
import { endReminderNews, endRemindersDue, extendedGrant, extensionClash, extensionProblem, extensionStart, isTemporaryOffer, stayProblem, stayProblemText } from '../engine/temporary.js';
import { coversCommute, gapBefore, ptSubsidyAmount, subsidyPayOf } from '../engine/subsidyPay.js';
import { calendarSlots, featuredLeftOnDay, heldDaysOf, leftOnDay, motorbikeLeftOnDay } from './slotsView.js';
import { FINDER_IDS, FINDER_NAMES, finderCondition, insightsView, modalSplit, runFinder, scope3, scope3Csv, DEFAULT_INSIGHTS_OPTIONS, optionsForConfig, endOf, parkRailUsefulOf, shiftGapOf, startOf, type InsightsInput } from '../insights/index.js';
import { nudgeCorridor } from './carpoolNudge.js';
import { binaryType, matchRoute, PENDING_ROUTES, type RouteKey } from './routes.js';
import { chainLine, redactForErasure, settingsLockOf, reasonIn, reasonRequired, retentionMonths, verifyChain, type AuditAlert, type AuditChainStatus, type AuditEvent, type AuditExportBody, type AuditSubjectKind } from './audit.js';
import { demoAuditHistory } from './auditHistory.js';
import { alertsFor, alertsOf, newAlertWatch, roundRunningAt } from './auditAlerts.js';
import { AUDIT_STREAM_LIST, auditExportOf, auditExportProblem, auditFind, auditHistoryOf, auditPageOf, auditPersonOf, auditQueryOf, canSeeHistory, historySubjects, mergeLines, type AuditNames } from './auditQuery.js';
import { arrivalProblem, withArrival, visitorArrivedNews, visitorsLateDue, visitorLateNews } from './visitorArrival.js';
import { accessOf, canWrite, carParksOf, cleanDeskUsers, dayAccessOf, dayAccessProblems, dayAccessRows, deskUsersProblems, forReception, grantActionAllowed, incidentOfReport, incidentProblems, bookingPlateOn, laterPlatesOf, replacedPlatesOf, letInNews, meIncidentProblems, nearestSpace, openIncidents, plateKey, plateLookup, receptionList, releasesForLookup, routeAccess, forRole, forViewer, staffRecordProblems, withStaffRecord, type LookupExtras, type ReceptionGateRow } from './reception.js';
import type { DayAccessBody, IncidentBody, LetInBody, LetInResult, MeIncidentBody, MeIncidentResult, StaffRecordBody, TakeSpaceResult } from './daily.js';
import { contactFilesAsProofs, contactProblem, contactUpdateProblem, freeOver, linkToContact, listContacts, madeBy, madeByText, newContact, onBehalfCheck, updatedContact } from './contacts.js';
import { PENDING_GET_NEEDS, PENDING_GETS, type EmployeeAppView, type MySettings, type PendingCtx, type PendingGetKey } from './daily.js';
import { contactOf, inboxSites } from './dashboard.js';
import { personHistory, personView, search, type PersonSource } from './person.js';
import { digestEmail, emailPreferenceOf, homeNews, markNewsRead, newsFromChanges, notificationList, notify, outboxList, scheduledDigests, type News } from './notify.js';
import { asEmployeeSeesIt } from './roundPrivacy.js';
import { firstDaysOf, roundDatesOf, yearlyAskOf, audienceOf, campaignNews, campaignOf, campaignProblem, campaignView, cleanCampaign, dueSteps, firstStored, markSent, movedClose, notAskedOf, remindProblem, resultsSent, roundForNews } from './campaign.js';
import type { Notification, OutboxEmail, RoundCampaign } from '../types.js';
import { dailyPolicyOf, dailyTimesOf, policyIdOf, quotaExemptOf } from '../policies.js';
import { withDailyPolicy } from '../policies.js';
import { appealOf, surveyFirst, companyConfigOf, hiddenRuleFields, modulesOf, offerOfType, offersWithConfig, personQuotaOf, withPlaceSlots, poolPurposeOf, quotaRuleOf } from '../config.js';
import { tzOffset, weekdayOf, workCalendar } from '../calendar.js';
import { addDays, lastOfMonth, toMin } from '../engine/dates.js';
import { ledgerForMonth, payrollRows as enginePayrollRows } from '../engine/ledger.js';
import { employedOn, leaverEffects } from '../engine/employment.js';
import { closeMonth, closeProblem, freezeSeededMonths, grantsAsOf, payrollMonthOf, payrollMonthView, payrollYear, statementOf, wageLinesOf, withoutLines, type PayrollInputs } from '../engine/payroll.js';
import { ROLE_ACCESS, type DeskArea } from './daily.js';
import { moduleRefusal } from './modules.js';
import { demoCompanies, openDemoCompany, signInLookup } from './demoCompanies.js';
import { sessionInfo } from './demoCompanies.js';
import { dueVersion, editInPlace, holderPriceChanges, withHolderPrice, holdersFromProblem, offerAt, makeVersion, validFromProblem, versionId, versionStatus, versionsOf } from '../offerVersions.js';
import { crewNews, priceChangeNews, welcomesDue } from './deskNews.js';
import { startsOnLeave, withDayOff } from '../engine/carpool.js';
import { isPermit, priceAtCarPark } from '../engine/common.js';
import { ptConnectionsOf } from '../ptFrequency.js';
import { homeLabel, nameTripEnds, withTripSpans } from '../trips.js';
import { buildReportData } from '../report/data.js';
import { scope3Cat6Workbook } from '../report/fleetWorkbook.js';
import { climateWorkbook } from '../report/climateWorkbook.js';
import { fleetReportOf, scope3Cat6Of, withoutPeople, type FleetReportStore } from './fleetReport.js';
import { financeByCostCentre } from './financeCostCentres.js';
import { climateOf, climateYear, travelFootprints } from './climate.js';
import { accessWorkbook, addressCorrectionsWorkbook, payrollWorkbook, scope3Workbook, type AccessRow, type PayrollLayout, type PayrollRow } from '../report/workbooks.js';
import { parkingUseWorkbook } from '../report/parkingUseWorkbook.js';
import { parkingUse } from './parkingUse.js';
import { revenueByCarPark } from './carParkRevenue.js';
import { roundYears } from './roundYears.js';
import { fmtChf, setNoUsablePtRatio } from '../format.js';
import { acceptedSentence, answeredByAddress, declinedWhy, offerExpired, offersToExpire, expiredEvent, isDeclinedOffer, moveOfProposal, answerEvent, answeredByDesk, answerProblem, lastEmployeeText, markRead, messageEvent, messageProblem, messageSummary, requestOfProposal, withOtherSite, withOfferPrice, otherSiteOfferable, threadFor, waitingOnOfRequest, writeMessage, type MessageSide } from './messages.js';
import { forEmployee } from './privacy.js';
import { ClosureError, closureOps } from './closures.js';
import { policyPreview, TravelPolicyError } from './travelPolicy.js';
import { TripError, tripOps } from './trips.js';
import { ClaimError, claimOps, sampleReceiptPdf } from './claims.js';
import { fleetDeskOps, FleetDeskError } from './fleetDesk.js';
import { licenceBodyProblem, licenceFrom, licenceList, licenceRowOf, type LicenceBody } from './licences.js';
import type { BlockBody, ClaimAnswerBody, ClaimBody, ClaimDecideBody, DamageBody, DamageCorrectBody, DamageDecideBody, DeskFleetBookingBody, DeskFleetBookingChange, FleetVehicleBody, PolicyPreviewBody, ReturnCheckBody, PtPassBody, TripDecideBody } from './fleet.js';
import { isNoteKind, noteId, noteProblem, notesOf, writeNote } from './deskNotes.js';
import { personDays, requestList, requestListQuery } from './requestList.js';
import { dayAsksOf } from './occupancyAsks.js';
import { grantList, grantListQuery, grantPage, type GrantSource } from './grants.js';
import { deskThreadFor, lifeEventOptions, linkSuspension, markThreadRead, plateChangesAfter, suspendActionOf, suspensionProblem, suspensionRequest, suspensionSentence, threadNews, threadProblem, writeThreadMessage } from './deskThread.js';
import type { ClosureBody } from './daily.js';
import type { DeskThreadBody } from './daily.js';
import { permitFixesOn } from '../engine/closures.js';
import type { Closure } from '../types.js';
import type { SurveyAnswer, SurveyCampaign } from '../types.js';
import { campaignProblems, defaultCampaign, drawWinners, inAudience, nextReminder, questionsFor, surveyAnswerOf, surveyAnswers, surveyAudienceOf, surveyCampaignOf, surveyDue, SurveyInputError, surveyOpenNews, surveyProgress, surveyReminderNews, surveyResults, surveyStateOf, surveyViewOf, surveyWinnerNews, weekCheckAnswer, weekCheckNews, weekCheckViewOf, weekCurrent, windowFor, SURVEY_BANK, SURVEY_MEASURES, type SurveyInput } from '../survey/index.js';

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

/** 400 with the problems joined, when there are any (T16). */
const bad = (problems: (string | null | undefined)[]): void => {
  const p = problems.filter((x): x is string => !!x);
  if (p.length) throw new HttpError(400, 'badRequest', p.join('; '));
};
const notFound = (what: string): never => {
  throw new HttpError(404, 'notFound', `${what} not found`);
};

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const L = (en: string, fr?: string, de?: string, it?: string): Localized => ({ fr: fr ?? en, en, ...(de !== undefined ? { de } : {}), ...(it !== undefined ? { it } : {}) });
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);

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
  // B8 (AG7): homes the address stories need, over the recorded employees.json (as the API).
  const employees = clone(fx.employees.employees).map((e) => { const h = (opts.seed ?? fx.seed).homes?.[e.id]; return h ? { ...e, home: clone(h) } : e; });
  // Y10: the fleet file's driving licences live on the employees, as the API seeds them, so the desk can change or remove one.
  for (const e of employees) if (!e.licence && fx.fleet?.licences?.[e.id]) e.licence = clone(fx.fleet.licences[e.id]!);
  const empById = new Map(employees.map((e) => [e.id, e]));
  const commuteOf = new Map<string, CommuteRecord>(fx.commutes.records.map((r) => [r.employeeId, r]));
  const personaOf = (id: string): PersonaId | undefined => empById.get(id)?.persona;
  const nameOf = (e: Employee) => `${e.firstName} ${e.lastName}`;
  const offerById = new Map<string, Offer>();
  // C1: the company configuration is the one source; working days follow its calendar and time zone.
  // As the API: each car park's slots and the release offer's rules merged in (Cyprien 10 Dec).
  const config = () => withPlaceSlots(companyConfigOf(company.company), company);
  const cal = () => workCalendar(config());
  const isWeekend = (date: IsoDate) => !cal().isWorkingDay(date);
  const nextWorkingDay = (date: IsoDate) => cal().next(date);
  const atLocal = (date: IsoDate, time: string) => `${date}T${time}:00${tzOffset(date, time, config().timezone)}`;
  // 10 Dec: yearly rounds without a fixed year (contract/nextRound.ts), as the API's domain/yearlyRounds.ts.
  const siteRound = (o: Offer, siteId: string): Round | undefined =>
    o.process === 'tieredRound' && o.calendar.period !== 'day' && o.calendar.period !== 'month' ? yearlyRoundNow(state.rounds, o.id, siteId, company.carParks, now) : undefined;
  const yearlyParks = (siteId: string, offer: Offer) => {
    const yearly = company.pools.filter((p) => poolPurposeOf(p) === 'yearly' && holdsCars(p));
    return company.carParks.filter((x) => x.siteId === siteId && (!offer.carParkIds.length || offer.carParkIds.includes(x.id)) && yearly.some((p) => p.carParkId === x.id)).map((x) => x.id);
  };
  const yearlySpaces = (parks: string[]) => yearlyRoundSpaces(company.pools, parks);
  const yearlyOfferOf = (siteId: string, offerId?: string): { site: Site; offer: Offer } => {
    const site = company.sites.find((x) => x.id === siteId) ?? notFound(`site ${siteId}`);
    const offer = offerId ? (offerById.get(offerId) ?? notFound(`offer ${offerId}`)) : company.offers.find((o) => o.type === 'yearlyPermit' && o.active && o.siteIds.includes(site.id));
    if (!offer) bad([`No active yearly space offer at ${site.name}: add one first`]);
    if (!offer!.siteIds.includes(site.id)) bad([`${offer!.name.en ?? offer!.name.fr} is not an offer of ${site.name}`]);
    return { site, offer: offer! };
  };
  const nextRoundOf = (siteId: string, offerId?: string): NextRoundView => {
    const { site, offer } = yearlyOfferOf(siteId, offerId);
    const n = nextYearlyPeriod({ offer, siteId: site.id, rounds: state.rounds, carParks: company.carParks, today: today(), fiscalYearStartMonth: company.company.fiscalYearStartMonth });
    const own = policyIdOf(offer, site.id);
    const policyId = own && company.roundPolicies.some((p) => p.id === own) ? own : undefined;
    return { siteId: site.id, offerId: offer.id, ...(policyId ? { policyId } : {}), name: yearlyRoundName(n.covers, site.name), label: n.label, covers: n.covers, opensAt: atLocal(n.opensOn, '00:00'), closesAt: atLocal(n.closesOn, '23:59'), runsAt: atLocal(n.runsOn, '06:00'), late: n.late, ...(n.after ? { after: n.after } : {}), capacity: yearlySpaces(yearlyParks(site.id, offer)) };
  };
  const createYearly = (b: CreateRoundBody, extra: Partial<Pick<Round, 'campaign' | 'offerDates'>> = {}): Round => {
    if (b?.kind !== 'yearly') bad(['Only the yearly round of a site is created here (daily rounds are made by the clock)']);
    const { site, offer } = yearlyOfferOf(b.siteId, b.offerId);
    const policyId = b.policyId ?? policyIdOf(offer, site.id);
    const policy = company.roundPolicies.find((p) => p.id === policyId) ?? bad([`policy ${policyId} does not exist`]);
    const given = [b.covers, b.opensAt, b.closesAt, b.runsAt].filter((x) => x !== undefined).length;
    if (given && given < 4) bad(['Give covers, opensAt, closesAt and runsAt together, or none for the next period']);
    const next = given ? undefined : nextRoundOf(site.id, offer.id);
    const covers = b.covers ?? next!.covers;
    const parks = b.carParkIds ?? yearlyParks(site.id, offer);
    for (const cp of parks) if (siteOfCarPark(cp, company.carParks) !== site.id) bad([`${cp} is not a car park of ${site.name}`]);
    if (!parks.length) bad([`${site.name} has no car park with a yearly pool`]);
    const twin = state.rounds.find((r) => r.kind === 'yearly' && roundSite(r, company.carParks) === site.id && r.covers.from <= covers.to && r.covers.to >= covers.from);
    // As the API (10 Dec): an untouched round made on its own gives way.
    if (twin && twin.status === 'open' && !twin.result && !twin.overrides.length && !state.requests.some((q) => q.roundId === twin.id)) state.rounds = state.rounds.filter((r) => r.id !== twin.id);
    else if (twin) throw new HttpError(409, 'roundExists', `${site.name} already has a yearly round for this period (${twin.id})`);
    const taken = (x: string) => state.rounds.some((r) => r.id === x);
    if (b.id) bad([idProblem(b.id, taken)]);
    const round: Round = {
      id: b.id ?? newId(`round-yearly-${covers.from.slice(0, 4)}-${site.id}`, taken, 'round'),
      kind: 'yearly',
      offerId: offer.id,
      name: b.name ?? yearlyRoundName(covers, site.name),
      carParkIds: parks,
      siteId: site.id,
      opensAt: b.opensAt ?? next!.opensAt,
      closesAt: b.closesAt ?? next!.closesAt,
      runsAt: b.runsAt ?? next!.runsAt,
      covers: { ...covers },
      status: 'open',
      policy: clone(policy!),
      capacity: b.capacity ?? yearlySpaces(parks),
      overrides: [],
      ...(next ? { offerDates: offerRoundDates(offer) } : {}),
      ...extra,
    };
    state.rounds.push(round);
    pullWaiting(round);
    return round;
  };
  /** B1 (Y13): requests that waited for a round of their site and period join this one (as the API). */
  const pullWaiting = (round: Round): void => {
    for (const r of pullIntoRound(round, state.requests, company.carParks)) {
      const i = state.requests.findIndex((x) => x.id === r.id);
      if (i >= 0) state.requests[i] = r;
    }
  };
  /** B1 (Y13): an open round made from its offer's dates follows an edit of them (as the API). */
  const followOfferDates = (round: Round, offer: Offer): void => {
    if (round.status !== 'open' || !round.offerDates) return;
    const cur = offerRoundDates(offer);
    if (sameRoundDates(round.offerDates, cur)) return;
    const w = roundWindow(offer, round.covers.from, today());
    const moved = withRoundDates(round, { opensAt: atLocal(w.opensOn, '00:00'), closesAt: atLocal(w.closesOn, '23:59'), runsAt: atLocal(w.runsOn, '06:00'), covers: round.covers });
    Object.assign(round, moved, { offerDates: cur });
  };
  const draftFollowing = (published: Round): Round | undefined => {
    if (published.kind !== 'yearly') return undefined;
    const siteId = roundSite(published, company.carParks);
    const offer = offerById.get(published.offerId);
    if (!siteId || !offer?.active) return undefined;
    if (state.rounds.some((r) => r.kind === 'yearly' && r.id !== published.id && roundSite(r, company.carParks) === siteId && r.covers.to > published.covers.to)) return undefined;
    const policyId = [policyIdOf(offer, siteId), published.policy.id].find((x) => x && company.roundPolicies.some((p) => p.id === x));
    if (!policyId) return undefined;
    const next = nextRoundOf(siteId, offer.id);
    const id = newId(`round-yearly-${next.covers.from.slice(0, 4)}-${siteId}`, (x) => state.rounds.some((r) => r.id === x), 'round');
    const campaign = followingCampaign(published, { id, opensAt: next.opensAt, closesAt: next.closesAt });
    return createYearly({ kind: 'yearly', id, siteId, offerId: offer.id, policyId, covers: next.covers, opensAt: next.opensAt, closesAt: next.closesAt, runsAt: next.runsAt }, { ...(campaign ? { campaign } : {}), offerDates: offerRoundDates(offer) });
  };
  /** Cyprien 10 Dec: every active yearly offer with its policy keeps one coming round per site (the API's ensureYearlyRounds). */
  const ensureYearly = (): void => {
    for (const offer of company.offers) {
      if (!offer.active || offer.type !== 'yearlyPermit' || offer.process !== 'tieredRound') continue;
      for (const siteId of offer.siteIds) {
        const pid = policyIdOf(offer, siteId);
        if (!pid || !company.roundPolicies.some((p) => p.id === pid) || !yearlyParks(siteId, offer).length) continue;
        const mine = state.rounds.filter((r) => r.kind === 'yearly' && roundSite(r, company.carParks) === siteId).sort((a, b) => a.covers.to.localeCompare(b.covers.to));
        const latest = mine[mine.length - 1];
        if (latest && latest.status !== 'published') {
          if (latest.offerId === offer.id) followOfferDates(latest, offer);
          continue;
        }
        try {
          if (latest) draftFollowing(latest);
          else createYearly({ kind: 'yearly', siteId, offerId: offer.id, policyId: pid });
        } catch {
          // Not possible yet: the setup checklist says what is missing.
        }
      }
    }
    if (state.requests.some((q) => q.awaitsRound)) for (const r of state.rounds) if (r.kind === 'yearly' && r.status !== 'published') pullWaiting(r);
  };
  /** Offer ids by type (no demo ids in code). */
  const idOf = (t: Offer['type']) => offerOfType(company.offers, t)?.id ?? '';
  /** The car park a person's day defaults to: the main one at their site, else their site's first with an occasional pool. */
  const carParkFor = (siteId?: string) => {
    const main = config().mainCarParkId ?? company.carParks[0]?.id ?? '';
    if (!siteId || company.carParks.find((x) => x.id === main)?.siteId === siteId) return main;
    const occ = new Set(company.pools.filter((p) => p.category === 'occasional').map((p) => p.carParkId));
    return company.carParks.find((x) => x.siteId === siteId && occ.has(x.id))?.id ?? main;
  };

  let state: SeedFile;
  let now: string;
  let counter = 0;
  let addressChanges: AddressChangeRequest[] = [];
  let addressAsks: AddressAsk[] = [];
  let files: StoredFile[] = [];
  // P2: calls and e-mails the desk logged; while the desk acts for a person, their days skip the quota.
  let contacts: Contact[] = [];
  let deskActing = false;
  let crews: CarpoolCrew[] = [];
  let incidents: Incident[] = [];
  // Cyprien 10 Dec: plates reception added to a day's access.
  let dayAccess: DayAccess[] = [];
  let offerVersions: OfferVersion[] = [];
  let messages: RequestMessage[] = [];
  // D0: filled by P9 (desk threads); P4 reads it for the inbox.
  let deskThread: DeskThreadMessage[] = [];
  // Desk note (Cyprien 10 Dec): internal notes on a person, request or grant.
  let deskNotes: DeskNote[] = [];
  // P7: payroll months; seeded closed months get their frozen lines on first use (the ledger needs occCtx).
  let payrollMonths: PayrollMonth[] = [];
  let payrollFrozen = false;
  /** F7: travel claims, business trips (approvals, claim ids) and declared PT passes, over the demo fleet file. */
  // P5: news per employee and the e-mails the tool would send.
  let notifications: Notification[] = [];
  let outbox: OutboxEmail[] = [];
  /** P6: closures with dates. */
  let closures: Closure[] = [];
  /** Survey work package: the yearly survey campaigns (the API keeps them in its meta). */
  let surveys: SurveyCampaign[] = [];
  let surveyTickOn = '';
  /** F5/F6/F7: the fleet state (vehicles, bookings, blocks, trips, damage, places), from the fleet file. */
  type FleetMock = { vehicles: FleetVehicle[]; bookings: FleetBooking[]; blocks: VehicleBlock[]; trips: BusinessTrip[]; damage: DamageReport[]; places: Place[]; claims: ExpenseClaim[]; passes: Record<string, PtPass> };
  let fleet: FleetMock = { vehicles: [], bookings: [], blocks: [], trips: [], damage: [], places: [], claims: [], passes: {} };
  const reset = () => {
    company = clone(fx.company);
    // Offers as the screens read them: the round time and release credit come from the configuration (C1).
    company.offers = offersWithConfig(company.offers, companyConfigOf(company.company), company.roundPolicies);
    setNoUsablePtRatio(companyConfigOf(company.company).badPt.noUsablePtRatio);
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
    addressChanges = clone(state.addressChanges ?? []);
    addressAsks = clone(state.addressAsks ?? []);
    crews = clone(state.crews ?? []);
    incidents = [];
    dayAccess = [];
    contacts = clone(state.contacts ?? []).map((x) => {
      const e = empById.get(x.employeeId);
      return x.files && e ? { ...x, files: x.files.map((p) => withSampleFile(p, () => `data:application/pdf;base64,${toBase64(samplePdf({ proof: p, employee: e }))}`)) } : x;
    });
    closures = clone(state.closures ?? []);
    surveys = clone(state.surveys ?? []);
    surveyTickOn = '';
    fleet = clone({ vehicles: fx.fleet?.vehicles ?? [], bookings: fx.fleet?.bookings ?? [], blocks: fx.fleet?.blocks ?? [], trips: fx.fleet?.trips ?? [], damage: fx.fleet?.damage ?? [], places: fx.fleet?.places ?? [], claims: fx.fleet?.claims ?? [], passes: fx.fleet?.passes ?? {} });
    files = [];
    messages = [];
    deskThread = [];
    deskNotes = [];
    notifications = clone(state.notifications ?? []);
    outbox = clone(state.outbox ?? []);
    offerVersions = [];
    payrollMonths = clone(state.payrollMonths ?? []);
    payrollFrozen = false;
    now = atLocal(company.demoToday, '10:00');
    counter = 0;
    // Grant model: a seed without day grants (an older file) gets them, as the API's seed does.
    settleState();
  };
  reset();
  const today = () => now.slice(0, 10);
  const nid = (p: string) => `${p}-M${String(++counter).padStart(4, '0')}`;
  /**
   * 11 Dec: an address the employee states (Fix my address, an appeal's address) waits for the
   * desk, as in the API. The mock has no geocoder: the stated text has no point until the desk sets it.
   */
  const statedCorrection = (e: Employee, body: { address?: unknown; postcode?: unknown; town?: unknown; note?: unknown } | undefined, origin: AddressChangeRequest['origin'], extra: Partial<AddressChangeRequest> = {}): AddressChangeRequest => {
    const address = typeof body?.address === 'string' ? body.address.trim() : '';
    const town = typeof body?.town === 'string' ? body.town.trim() : '';
    const postcode = typeof body?.postcode === 'string' ? body.postcode.trim() : '';
    if (!address || !town) throw new HttpError(400, 'badRequest', 'address and town are required');
    if (postcode && !/^\d{4}$/.test(postcode)) throw new HttpError(400, 'badRequest', 'postcode must be 4 digits');
    const note = typeof body?.note === 'string' && body.note.trim() ? body.note.trim().slice(0, 500) : undefined;
    for (const x of addressChanges.filter((y) => y.employeeId === e.id && y.status === 'pending' && y.kind === 'correction')) x.status = 'cancelled';
    const a: AddressChangeRequest = { id: nid('AC'), employeeId: e.id, createdAt: now, current: clone(e.home), requested: { address, postcode, town, quality: 'failed' }, effectiveOn: today(), status: 'pending', kind: 'correction', origin, needsDesk: ['employeeStated'], ...(note ? { note } : {}), ...extra };
    addressChanges.push(a);
    return a;
  };
  // T7: offer versions (records), the offer row being the version in force.
  /** The offer as it was in the version a request or grant was made under (T7), like the API's `svc.offerOf`. */
  const offerOf = (x: { offerId: string; offerVersion?: number }): Offer => offerAt(offerById.get(x.offerId) ?? notFound(`offer ${x.offerId}`), offerVersions, x.offerVersion);
  const putVersion = (r: OfferVersion) => {
    offerVersions = [...offerVersions.filter((x) => x.id !== r.id), r];
  };
  const putOffer = (o: Offer) => {
    company.offers = company.offers.map((x) => (x.id === o.id ? o : x));
    offerById.set(o.id, o);
  };
  const promoteVersions = () => {
    for (const o of company.offers) {
      const due = dueVersion(o, offerVersions, today());
      if (due) putOffer(due.offer);
    }
  };
  const versionInfos = (): OfferVersionInfo[] => {
    const reqVersion = new Map(state.requests.map((r) => [r.id, versionId(r.offerId, r.offerVersion ?? 1)]));
    const count = (keys: string[]) => keys.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<string, number>());
    const reqs = count([...reqVersion.values()]);
    const running = state.grants.filter((g) => isPeriodGrant(g) && (g.endedOn ?? g.to) >= today() && !(g.endedOn !== undefined && g.endedOn < g.from));
    const vOf = (g: Grant) => (g.offerVersion ? versionId(g.offerId, g.offerVersion) : (reqVersion.get(g.requestId) ?? versionId(g.offerId, 1)));
    const grants = count(running.map(vOf));
    // Run 5 D-10: as the API, the holders today.
    const holdersNow = count(running.filter((g) => g.from <= today()).map(vOf));
    const days = count(state.bookings.filter((b) => b.status === 'granted' && b.date >= today() && b.requestId && reqVersion.has(b.requestId)).map((b) => reqVersion.get(b.requestId!)!));
    return company.offers.flatMap((o) => versionsOf(o, offerVersions).map(({ offer, ...rec }) => ({ ...rec, status: versionStatus(rec, o), requests: reqs.get(rec.id) ?? 0, grants: grants.get(rec.id) ?? 0, holdersNow: holdersNow.get(rec.id) ?? 0, days: days.get(rec.id) ?? 0, offer })));
  };
  const insightsInput = (): InsightsInput => ({
    config: config(),
    employees,
    commutes: fx.commutes.records,
    grants: state.grants,
    survey: state.survey,
    sites: company.sites,
    offers: company.offers,
    bookings: state.bookings,
    releases: state.releases,
    requests: state.requests,
    carParks: company.carParks,
    pools: company.pools,
    crews,
    routing: fx.routing ?? null,
    today: today(),
  });

  /** Payroll lines of a month: the engine's ledger on the mock's state, as the API computes them (C1, no prices in code). */
  const payrollRows = (month: string): PayrollRow[] => enginePayrollRows(ledgerForMonth(month, occCtx(), employees));

  const activeGrants = (empId: string, on: IsoDate = today()) => state.grants.filter((g) => g.employeeId === empId && g.from <= on && on <= (g.endedOn ?? g.to));
  /**
   * After a new home is saved (approved address change, or a pin moved): requests waiting on the
   * address go where their offer says (R2), the others are checked again from the new home (T8,
   * `recheckAfterMove`). Returns what went to the desk, as the API does.
   */
  /** On the move date (Cyprien, 10 Dec), as the API's approveMove / applyDueMoves. */
  const applyMove = (a: AddressChangeRequest, home: HomeAddress) => {
    const e = empById.get(a.employeeId)!;
    // Mock mode keeps the recorded commute figures (no network); the rules see the new point.
    e.home = clone(home);
    a.affects = moved(e, a.decidedBy ?? 'system');
    a.appliedOn = today();
    delete a.approvedHome;
  };
  const approveMove = (a: AddressChangeRequest, home: HomeAddress) => {
    for (const x of addressChanges.filter((y) => y.employeeId === a.employeeId && y.id !== a.id && awaitingMove(y))) x.status = 'cancelled';
    a.status = 'approved';
    if (a.effectiveOn > today()) a.approvedHome = clone(home);
    else applyMove(a, home);
  };
  const applyDueMoves = () => {
    for (const a of dueMoves(addressChanges, today())) applyMove(a, a.approvedHome!);
  };
  /** AG0: a pin fix is kept as a correction record, and answers an open ask (as the API's recordPinFix). */
  const pinFixRecord = (e: Employee, before: HomeAddress, affects: AddressChangeRequest['affects'] | undefined, by: string) => {
    const a: AddressChangeRequest = { id: nid('AC'), employeeId: e.id, createdAt: now, current: before, requested: clone(e.home), effectiveOn: today(), status: 'approved', kind: 'correction', origin: 'desk', decidedAt: now, decidedBy: by, appliedOn: today(), ...(affects ? { affects } : {}) };
    addressChanges.push(a);
    const ask = openAsk(addressAsks, e.id);
    if (ask) Object.assign(ask, { status: 'answered', answer: 'corrected', answeredAt: now, changeId: a.id });
    return a;
  };
  const moved = (e: Employee, by: string): { requestIds: string[]; grantIds: string[] } => {
    // The commute from the new home, as the API's recorded source: the nearest colleague's to the same site.
    const loc = e.home.location;
    const site = company.sites.find((x) => x.id === e.siteId);
    if (loc && site) {
      let best: { id: string; d: number } | null = null;
      for (const h of fx.employees.employees) {
        if (h.siteId !== e.siteId || h.id === e.id || !h.home.location || !fx.commutes.records.some((r) => r.employeeId === h.id)) continue;
        const d = haversineKm(h.home.location, loc);
        if (!best || d < best.d) best = { id: h.id, d };
      }
      const near = best && fx.commutes.records.find((r) => r.employeeId === best!.id && r.siteId === e.siteId);
      if (near) commuteOf.set(e.id, { ...clone(near), employeeId: e.id, homeKm: Math.round(haversineKm(loc, site.location) * 10) / 10 });
    }
    const mine = state.requests.filter((r) => r.employeeId === e.id);
    const waiting = mine.filter((r) => r.inbox.includes('addressFailed'));
    for (const x of waiting) {
      x.inbox = x.inbox.filter((y) => y !== 'addressFailed' && y !== 'manualProcess');
      // Sim run 5 (T-007): as the API, the history says the address was saved and the desk's open question on it is answered.
      const sentence = addressSetSentence(e.home);
      x.history.push({ at: now, by, kind: 'note', status: x.status, text: sentence.en, sentence });
      answeredByAddress(threadOf(x.id), now).forEach(putMessage);
      const back = offerById.get(x.offerId)?.process === 'tieredRound' && !['granted', 'refused', 'waitlisted'].includes(x.status) ? backToRound(x, state.rounds) : null;
      if (back) Object.assign(x, back);
      else if (!x.inbox.length && !['granted', 'refused', 'waitlisted'].includes(x.status)) {
        const round = x.roundId ? state.rounds.find((y) => y.id === x.roundId) : undefined;
        if (round && round.status !== 'published') x.status = 'submitted';
        else Object.assign(x, { status: 'needsCheck', inbox: ['manualProcess'] });
      }
      syncWaiting(x);
    }
    const flagged = recheckAfterMove({ employee: e, commute: commuteOf.get(e.id) ?? null, requests: mine, grants: activeGrants(e.id), offers: [...offerById.values()], now, by, config: config(), offerOf: (r) => (offerById.has(r.offerId) ? offerOf(r) : undefined) });
    for (const f of flagged) Object.assign(mine.find((r) => r.id === f.id)!, f);
    const ids = new Set([...waiting, ...flagged].map((r) => r.id));
    return { requestIds: [...ids], grantIds: state.grants.filter((g) => ids.has(g.requestId) && grantRunsOn(g, today())).map((g) => g.id) };
  };
  const holdsPermit = (empId: string) => activeGrants(empId).some((g) => g.kind === 'permit' || g.kind === 'carpoolPermit');

  const fieldValue = (e: Employee) => (f: RuleField): unknown => {
    const r = commuteOf.get(e.id);
    switch (f) {
      case 'carMin': return r?.modes.car?.minutes ?? null;
      case 'ptMin': return r?.modes.pt?.minutes ?? null;
      case 'ptCarRatio': return ptCarRatioOf(r ?? null);
      case 'ptChanges': return r?.modes.pt?.changes ?? null;
      // Same meaning as the insights finders, so a saved finder picks the people its preview showed.
      case 'parkRailExists': return parkRailUsefulOf(r ?? null);
      case 'bikeKm': return r?.modes.bike?.km ?? null;
      case 'ebikeMin': return r?.modes.ebike?.minutes ?? null;
      case 'bikeClimbM': return r?.bikeClimbM ?? null;
      case 'homeKm': return r?.homeKm ?? null;
      case 'walkMin': return r?.modes.walk?.minutes ?? null;
      case 'shiftGapMin': return shiftGapOf(r ?? null, startOf(e, company.sites), endOf(e, company.sites), config().shiftArrivalBufferMin);
      case 'ptConnections': return ptConnectionsOf(r ?? null)?.count ?? null;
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
      case 'drivingLicence': return licenceValid(e);
      case 'holdsPermit': return holdsPermit(e.id);
      case 'holdsPtSubsidy': return activeGrants(e.id).some((g) => g.offerId === idOf('ptSubsidy'));
      case 'holdsBudget': return activeGrants(e.id).some((g) => g.kind === 'budget');
      case 'isCarpoolPassenger': return activeGrants(e.id).some((g) => g.crewRole === 'passenger');
    }
  };
  const eligible = (o: Offer, e: Employee) => offerAtSite(o, e.siteId, company.carParks) && roughEval(o.eligibility, fieldValue(e));

  const me = (c: Ctx): Employee => {
    const e = c.user ? empById.get(c.user) : undefined;
    if (!e) throw new HttpError(401, 'notAnEmployee', `${DEMO_USER_HEADER} must name an employee for /api/me routes`);
    return e;
  };
  const reqById = (id: string) => state.requests.find((r) => r.id === id) ?? notFound(`request ${id}`);
  const roundById = (id: string) => state.rounds.find((r) => r.id === id) ?? notFound(`round ${id}`);
  /** An employee's requests as they see them: no round result before the round is published (as the API). */
  const seenBy = (employeeId: string): ParkingRequest[] =>
    state.requests.filter((r) => r.employeeId === employeeId).map((r) => asEmployeeSeesIt(r, r.roundId ? state.rounds.find((x) => x.id === r.roundId) : undefined));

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
    const { away, movedTo } = permitFixesOn(closures, date);
    const replaced = replacedPlatesOf(state.grants, date);
    for (const g of state.grants) {
      if (g.carParkId !== cp || (g.kind !== 'permit' && g.kind !== 'carpoolPermit') || g.from > date || date > (g.endedOn ?? g.to) || away.has(g.id)) continue;
      if (state.releases.some((r) => r.grantId === g.id && r.date === date && !r.undoneAt)) continue;
      // P3: a suspended permit is off the list; a vehicle change shows from its date.
      if (suspendedOn(g, date)) continue;
      const e = empById.get(g.employeeId)!;
      const why: GateRow['why'] = g.kind === 'carpoolPermit' ? 'carpool' : g.poolId?.endsWith('reducedMobility') || (g.features ?? []).includes('accessible') ? 'reducedMobility' : 'permit';
      push({ plate: temporaryCarOn(e.vehicles, date)?.plate ?? plateOn(g, date) ?? e.declared.plates?.[0] ?? null, employeeId: e.id, name: nameOf(e), why, ...(g.space ? { space: g.space } : {}), part: 'full', arrival: startOf(e, company.sites), leaves: e.workPattern.end });
    }
    // P6: permit holders moved here by a closure.
    for (const f of movedTo(cp)) {
      const e = empById.get(f.employeeId);
      if (e) push({ plate: temporaryCarOn(e.vehicles, date)?.plate ?? e.declared.plates?.[0] ?? null, employeeId: e.id, name: nameOf(e), why: 'permit', ...(f.to?.space ? { space: f.to.space } : {}), part: 'full', arrival: startOf(e, company.sites), leaves: e.workPattern.end });
    }
    for (const b of state.bookings.filter((b) => b.carParkId === cp && b.date === date && b.status === 'granted').sort((a, b) => (a.part === 'full' ? 0 : 1) - (b.part === 'full' ? 0 : 1))) {
      const e = empById.get(b.employeeId)!;
      push({ plate: b.visitor ? (b.plate ?? null) : bookingPlateOn(e, date, b.plate, replaced, e.declared.plates?.[0] ?? null), employeeId: e.id, name: nameOf(e), ...(b.visitor ? { visitor: b.visitor, bookingId: b.id, ...(b.arrivedAt ? { arrivedAt: b.arrivedAt } : {}) } : {}), why: b.visitor ? 'visitor' : 'booking', ...(b.space ? { space: b.space } : {}), part: b.part, arrival: b.visitor ? (b.arrival ?? null) : startOf(e, company.sites), leaves: b.visitor ? null : e.workPattern.end });
    }
    for (const r of dayAccessRows(dayAccess, cp, date, (id) => { const x = empById.get(id); return x ? nameOf(x) : undefined; })) rows.push(r);
    return rows;
  };

  // --- occupancy: the engine's own count (R4), so mock mode shows the API's figures ----------
  /** Enough of a ProcessContext for occupancy and freeSpaces (no rule subjects). */
  const occCtx = (): ProcessContext => {
    let versionOfRequest: Map<string, number | undefined> | null = null;
    return {
    now,
    config: config(),
    offers: company.offers,
    offerVersions,
    requestVersion: (id) => (versionOfRequest ??= new Map(state.requests.map((r) => [r.id, r.offerVersion]))).get(id),
    carParks: company.carParks,
    pools: company.pools,
    groups: company.exclusivityGroups,
    grants: state.grants,
    bookings: state.bookings,
    releases: state.releases,
    closures,
    claims: fleet.claims,
    get requestCosts() { return state.requests.filter((r) => r.taxi || r.generic); },
    subject: () => {
      throw new Error('mock occupancy has no rule subjects');
    },
    };
  };
  const occupancyCells = (carParkId: string, from: IsoDate, to: IsoDate): OccupancyCell[] => engineOccupancy(carParkId, from, to, occCtx());
  /** Cyprien 14 Dec, as the API: today's free day space in a car park (a release is taken), or null. */
  const takeDaySpace = (cp: string, bookingId: string): { carParkId: string; poolId?: string; releaseId?: string } | null => {
    const got = freeDaySpace(occCtx(), [cp], today(), slotFields(config(), fullSlot(config()).id), 'occasional', bookingId);
    if (!got) return null;
    for (const x of got.releases) {
      const i = state.releases.findIndex((y) => y.id === x.id);
      if (i >= 0) state.releases[i] = x;
      else state.releases.push(x);
    }
    const { releases: _r, ...where } = got;
    return where;
  };
  /** Spaces left to book: the same count on the desk's quota card and the employee's Book screen. */
  const spacesLeft = (carParkIds: string[], date: IsoDate, slot: SlotRef = {}) => freeSpaces(carParkIds, date, slot, occCtx());

  // --- inbox ----------------------------------------------------------------------------------
  const why = (r: ParkingRequest): string => {
    const e = empById.get(r.employeeId)!;
    const reason = r.inbox[0];
    switch (reason) {
      case 'appeal': return `Appeal: ${r.appeal?.text.slice(0, 90) ?? ''}`;
      case 'proofToCheck': return `${r.proofs.map((p) => p.fileName).join(', ')} uploaded`;
      case 'addressFailed': return `Address matched only to the ${e.home.quality === 'failed' ? 'nothing' : 'locality'} (${e.home.town || e.home.address})`;
      case 'carpoolPartner': {
        const crew = r.crewId ? crews.find((c) => c.id === r.crewId) : undefined;
        if (!crew) return 'No passenger invited yet';
        const ps = crew.passengers.filter((p) => p.state === 'confirmed' || p.state === 'invited');
        return ps.length ? `${ps.filter((p) => p.state === 'confirmed').length} of ${ps.length} invited passengers confirmed` : 'No passenger invited yet';
      }
      case 'quota': return isQuotaIncrease(r) ? `Asks for ${r.quotaIncrease?.askedPerMonth} days a month instead of ${r.quotaIncrease?.currentPerMonth}` : `Would go over the monthly quota of occasional days`;
      case 'spotCheck': return 'Attributed instantly, random check of the receipt';
      case 'tieAtCutOff': return 'Tie at the cut-off of its tier';
      default: return 'Needs a decision';
    }
  };
  const inboxItem = (r: ParkingRequest): InboxItem => {
    const e = empById.get(r.employeeId)!;
    const o = offerOf(r);
    const place = placeOf(r, r.roundId ? state.rounds.find((x) => x.id === r.roundId) : undefined);
    return {
      requestId: r.id,
      employee: { id: e.id, name: nameOf(e), department: e.department, siteId: e.siteId },
      offer: { id: r.offerId, name: o.name },
      reasons: r.inbox,
      whyText: r.inbox.length ? whyText(r, why(r), r.crewId ? crews.find((c) => c.id === r.crewId) : undefined) : messageWhy(r),
      standingText: standingText(r, o, '', place),
      ...(msgCounts('desk').get(r.id) ? { unread: msgCounts('desk').get(r.id)!.unread, waitingOn: msgCounts('desk').get(r.id)!.waitingOn } : {}),
      ...(r.dueOn ? { dueOn: r.dueOn } : {}),
      expectedActions: expectedActions(r.inbox, r.kind),
      whatToCheck: whatToCheck(r.inbox, r.kind),
      asked: askedOf(r, o, (id) => (empById.get(id) ? nameOf(empById.get(id)!) : id), amountOf(r, o), r.crewId ? crews.find((c) => c.id === r.crewId) : undefined),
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
    if (threadOf(r.id).some(isDeclinedOffer)) return declinedWhy(empById.get(r.employeeId)?.firstName ?? r.employeeId, offerExpired(threadOf(r.id)));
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
  // --- P3: grant terms and grant actions, as the API (routes/grants.ts) -------------------------
  const termsEnvOf = (x: { offerId: string; offerVersion?: number; employeeId?: string }): TermsEnv => ({
    today: today(),
    now,
    // As the API: only the car parks of the person's own site.
    carParks: company.carParks.filter((c) => !x.employeeId || c.siteId === empById.get(x.employeeId)?.siteId).map((c) => ({ id: c.id, name: c.name })),
    pools: company.pools,
    grants: state.grants,
    priceFor: (cp) => {
      const o = offerOf(x);
      return o.price ? (cp ? o.price.byCarPark?.[cp] : undefined) ?? o.price.chf : undefined;
    },
  });
  const cpNameOf = (id: string | undefined) => (id ? (company.carParks.find((c) => c.id === id)?.name ?? id) : undefined);
  const needsAcc = (r: ParkingRequest) => !!(r.declared.reducedMobility || empById.get(r.employeeId)?.declared.reducedMobility);
  const termed = (r: ParkingRequest, grants: Grant[], t: GrantTerms | undefined, by: string): Grant[] =>
    !t
      ? grants
      : grants.map((g) => {
          // R1 (D-16), as the API: an extension keeps the grant's first day and space.
          const x = withTerms(g, extensionTerms(r, t), termsEnvOf(r), { needsAccessible: needsAcc(r) });
          return g.id === r.extendsGrantId ? x : { ...x, changes: [...(x.changes ?? []), grantedChange(x, by, now, cpNameOf(x.carParkId))] };
        });
  const putGrant = (g: Grant) => {
    const j = state.grants.findIndex((x) => x.id === g.id);
    if (j >= 0) state.grants[j] = g;
    else state.grants.push(g);
  };
  /** After a grant with terms: its grants carry them, the sentence says them, a condition goes as a message (T18 askDocument). */
  const putTerms = (r: ParkingRequest, t: GrantTerms | undefined, by: string, fresh: Grant[]) => {
    if (!t || !fresh.length) return;
    const out = termed(r, fresh, t, by);
    out.forEach(putGrant);
    const held = out.find((g) => g.employeeId === r.employeeId);
    if (!held) return;
    r.decision = { ...r.decision!, sentence: termsSentence(held, cpNameOf(held.carParkId), offerOf(r).name, today()) };
    if (held.condition) {
      const m = deskMessage(r, by, { kind: 'askDocument', document: held.condition.document, body: conditionMessage(held, empById.get(r.employeeId)?.language ?? 'fr', today()) });
      held.condition.messageId = m.id;
    }
  };
  const grantPreview = (r: ParkingRequest, t: GrantTerms | undefined, made: Grant[]): GrantPreview => {
    const g = termed(r, made, t, 'preview').find((x) => x.employeeId === r.employeeId) ?? made[0];
    return grantPreviewOf(r.id, g, t, cpNameOf(g?.carParkId), offerOf(r).name, today());
  };
  const promoteFreed = (freed: { carParkId: string; poolId?: string; from: string }) => {
    const res = promoteWaitlist(freed, state.requests.filter((x) => x.status === 'waitlisted'), procCtx());
    if (res) applyResult(res);
  };
  const runGrantAction = (g: Grant, body: GrantActionBody, by: string, quiet = false): GrantActionResult => {
    const r = state.requests.find((x) => x.id === g.requestId);
    const env = termsEnvOf(r ?? g);
    const problem = grantActionProblem(g, body, env);
    if (problem) throw new HttpError(400, 'badRequest', problem);
    const out = applyGrantAction(g, body, { ...env, by, offerName: offerOf(r ?? g).name });
    if (!body.dryRun) {
      out.save.forEach(putGrant);
      if (r) r.history.push({ at: now, by, kind: 'note', text: out.sentence.en });
      if (out.freed) promoteFreed(out.freed);
      // P5: the holder hears of it (the desk's own review dates excepted).
      const news = grantNews(out.grant, body.action, out.sentence, { byDesk: by !== 'system' && !by.startsWith('E-'), effects: out.effects, today: today() });
      if (news && !quiet) notifyOne(news);
    }
    return { grant: out.grant, dryRun: !!body.dryRun, change: out.change, effects: out.effects, sentence: out.sentence };
  };
  /** Conditions whose end date came without the document end their grant (as the API's settleConditions). */
  const settleConditions = () => {
    for (const g of conditionsDue(state.grants, today())) {
      const lastDay = g.condition!.endOn!;
      if (lastDay >= addDays(today(), -1)) runGrantAction(g, { action: 'end', lastDay, reason: 'no document' }, 'system');
      else {
        putGrant({ ...g, endedOn: lastDay < g.from ? addDays(g.from, -1) : lastDay, endReason: 'conditionUnmet', endedAt: now, changes: [...(g.changes ?? []), { at: now, by: 'system', action: 'end', from: addDays(lastDay, 1), text: { key: 'grant.change.end', params: { lastDay, reason: 'no document' }, fallback: `Ends on ${lastDay} (no document).` } }] });
        if (g.carParkId) promoteFreed({ carParkId: g.carParkId, ...(g.poolId ? { poolId: g.poolId } : {}), from: today() });
      }
    }
  };

  const amountOf = (r: ParkingRequest, o: Offer): number | undefined => {
    const cp = r.carParkId ?? o.carParkIds[0];
    const price = o.price ? (cp ? o.price.byCarPark?.[cp] : undefined) ?? o.price.chf : undefined;
    const proof = r.proofs.find((p) => p.amountChf !== undefined)?.amountChf;
    const subsidy = o.subsidy ? (o.subsidy.fixedChf ?? (proof !== undefined && o.subsidy.capChf !== undefined ? Math.min(proof, o.subsidy.capChf) : o.subsidy.capChf)) : undefined;
    return proof ?? subsidy ?? price;
  };
  const appealCapacity = (r: ParkingRequest) => {
    const o = offerOf(r);
    const carParkId = r.carParkId ?? r.placement?.carParkId ?? o.carParkIds[0];
    const on = r.period?.from && r.period.from > today() ? r.period.from : today();
    const waitlistLength = state.requests.filter((x) => x.status === 'waitlisted' && x.id !== r.id && (r.roundId ? x.roundId === r.roundId : x.offerId === r.offerId)).length;
    return { reserveFree: reserveFree(company.pools, state.grants, on, carParkId).free, ...(carParkId ? { carParkId } : {}), waitlistLength };
  };
  // As the API: granted days and days waiting for a round (or not yet decided); days waiting for the desk over the quota do not count twice.
  // B3 (Y6), as the API: each day counts its slot's weight (a half day 0.5).
  // M1: a permit holder's day at another site counts like any day (its request carries the pair, waiting for the round).
  const quotaUsed = (empId: string, month: string) => state.bookings.filter((b) => b.employeeId === empId && !b.visitor && !b.work && b.date.slice(0, 7) === month && (b.status === 'granted' || (b.status === 'requested' && (!!b.roundId || !b.requestId || !!state.requests.find((r) => r.id === b.requestId)?.pairRelease)))).reduce((a, b) => a + weightOf(config(), b), 0);
  /** As the API's `Service.quotaExempt`: the person passes the daily policy's quota-exempt tier or one above it (default car park: the first daily one of their site). */
  const quotaExemptMock = (empId: string, carParkId?: string): boolean => {
    const emp = empById.get(empId);
    if (!emp) return false;
    const cp = carParkId ?? company.carParks.find((c) => c.siteId === emp.siteId && company.pools.some((p) => p.carParkId === c.id && p.category === 'occasional'))?.id;
    return quotaExemptOf(dailyPolicyOf({ offers: company.offers, policies: company.roundPolicies, carParks: company.carParks }, cp), (c) => roughEval(c, fieldValue(emp)));
  };
  /** The quota of an offer for a person and month, with a granted increase (P4), as the API's `svc.quota`. */
  const quotaLimit = (empId: string, o: Offer, month: string) => {
    const rule = quotaRuleOf(o, companyConfigOf(company.company));
    const increase = increaseFor(state.requests, empId, rule.countKey, month);
    // As the API: the offer's quota rules by condition (PT subsidy holders, carpool passengers) first.
    const emp = empById.get(empId);
    const base = emp ? personQuotaOf(o, companyConfigOf(company.company), (c) => roughEval(c, fieldValue(emp))) : rule.perMonth;
    // Cyprien 14 Dec: as the API, no quota for the daily policy's exempt tiers.
    const exempt = quotaExemptMock(empId);
    const perMonth = exempt ? null : withIncrease(base, increase);
    return { rule, perMonth, ...(increase && perMonth !== base ? { increase } : {}) };
  };
  /** M5 (P4): tiles, waiting on employees, due this week, follow-ups, threads; last contact on each row. */
  const inboxAdditions = (items: InboxItem[]) => {
    const who = (id: string) => {
      const e = empById.get(id);
      return e ? { id: e.id, name: nameOf(e), department: e.department, siteId: e.siteId } : undefined;
    };
    const x = inboxExtras({ today: today(), now, requests: state.requests, messages, contacts, grants: state.grants, deskThread, items, who, offerName: (r) => offerOf(r).name, acceptWithinDays: config().acceptWithinDays });
    for (const i of items) {
      const lc = x.lastContact.get(i.employee.id);
      if (lc) i.lastContact = lc;
    }
    return { tiles: x.tiles, waiting: x.waiting, due: x.due, followUps: x.followUps, threads: x.threads };
  };
  const deskTask = (r: ParkingRequest): DeskTask | undefined => {
    if (!r.inbox.length) return undefined;
    const i = inboxItem(r);
    const o = offerOf(r);
    return {
      reasons: i.reasons,
      whyText: i.whyText,
      expectedActions: i.expectedActions,
      whatToCheck: i.whatToCheck,
      asked: i.asked,
      ...(r.inbox.includes('quota') && r.dates ? { quotaDays: quotaDayStates(r, state.bookings).map(({ date: d, ...st }) => ({ ...st, date: d, used: quotaUsed(r.employeeId, d.slice(0, 7)), limit: quotaLimit(r.employeeId, o, d.slice(0, 7)).perMonth ?? 0, free: spacesLeft(r.carParkId ? [r.carParkId] : o.carParkIds, d, r), waiting: state.bookings.filter((b) => b.status === 'waitlisted' && b.date === d && b.employeeId !== r.employeeId && (r.carParkId ? [r.carParkId] : o.carParkIds).includes(b.carParkId)).length })) } : {}),
      ...(r.inbox.includes('appeal') ? { appealCapacity: appealCapacity(r) } : {}),
    };
  };
  const proofOf = (ownerId: string) => (p: ProofInput, i: number): Proof => {
    // As the API: a request may only use the caller's own uploads (ids are F-<employee>-…).
    const f = p.fileId?.startsWith(`F-${ownerId}-`) ? files.find((x) => x.fileId === p.fileId) : undefined;
    if (p.fileId && !f) throw new HttpError(400, 'badRequest', `File ${p.fileId} is not one of your uploads`);
    return { id: `${nid('P')}-${i}`, kind: p.kind, fileName: p.fileName, uploadedAt: now, ...(f ? { fileId: f.fileId, fileUrl: f.fileUrl, mimeType: f.mimeType } : {}), ...(p.amountChf !== undefined ? { amountChf: p.amountChf } : {}), ...(p.documentDate ? { documentDate: p.documentDate } : {}), ...(p.item ? { item: p.item } : {}), ...(p.coversPeriod ? { coversPeriod: p.coversPeriod } : {}) };
  };
  // --- carpool (K2): the same code as the API (contract/carpool.ts, engine runCarpool) ----------
  /** What a passenger sees of the driver's request: no declared fields, proofs, plate or history. */
  const partnerViewOf = (r: ParkingRequest, me: string): ParkingRequest => ({
    id: r.id,
    employeeId: r.employeeId,
    offerId: r.offerId,
    status: r.status,
    createdAt: r.createdAt,
    ...(r.period ? { period: r.period } : {}),
    ...(r.carParkId ? { carParkId: r.carParkId } : {}),
    declared: {},
    proofs: [],
    inbox: [],
    history: r.history.filter((h) => (h.kind === 'partnerConfirmed' || h.kind === 'partnerDeclined') && h.by === me),
  });
  const procCtx = (): ProcessContext => ({
    ...contextFromFixtures({ company, employees: { ...fx.employees, employees }, commutes: fx.commutes, seed: state }, now),
    crews,
    closures,
    config: config(),
    // As the API's context: no quota for the daily policy's exempt tiers (I9).
    quotaExempt: (emp, cp) => quotaExemptMock(emp, cp),
  });
  // P6: closures over the mock state, with the API's rules.
  const closureApi = closureOps({
    ctx: procCtx,
    all: () => closures,
    get: (id) => closures.find((x) => x.id === id),
    put: (c) => {
      const i = closures.findIndex((x) => x.id === c.id);
      if (i >= 0) closures[i] = c;
      else closures.push(c);
    },
    putBooking: (b) => {
      const i = state.bookings.findIndex((x) => x.id === b.id);
      if (i >= 0) state.bookings[i] = b;
      else state.bookings.push(b);
    },
    notify: (n) => void notifyOne(n),
    newId: (p) => `${p}M${String(++counter).padStart(4, '0')}`,
    now: () => now,
    today,
    nameOf: (id) => {
      const e = empById.get(id);
      return e ? nameOf(e) : id;
    },
    carParkName: (id) => company.carParks.find((x) => x.id === id)?.name ?? id,
    isWorkingDay: (d) => cal().isWorkingDay(d),
    rounds: () => state.rounds,
  });
  const closureRun = <T,>(f: () => T): T => {
    try {
      return f();
    } catch (e) {
      if (e instanceof ClosureError) throw new HttpError(e.status, e.code, e.message);
      throw e;
    }
  };
  // F5: the fleet desk over the mock fleet state, with the API's rules.
  const upsert = <T extends { id: string }>(xs: T[], x: T) => {
    const i = xs.findIndex((y) => y.id === x.id);
    if (i >= 0) xs[i] = x;
    else xs.push(x);
  };
  const fleetDesk = fleetDeskOps({
    vehicles: () => fleet.vehicles,
    putVehicle: (v) => upsert(fleet.vehicles, v),
    removeVehicle: (id) => {
      const i = fleet.vehicles.findIndex((x) => x.id === id);
      if (i >= 0) fleet.vehicles.splice(i, 1);
    },
    bookings: () => fleet.bookings,
    putBooking: (b) => upsert(fleet.bookings, b),
    blocks: () => fleet.blocks,
    putBlock: (b) => upsert(fleet.blocks, b),
    damage: () => fleet.damage,
    putDamage: (d) => upsert(fleet.damage, d),
    fileUrl: (id) => files.find((f) => f.fileId === id)?.fileUrl,
    trips: () => fleet.trips,
    employee: (id) => {
      const e = empById.get(id);
      return e ? { ...e } : undefined;
    },
    sites: () => company.sites,
    carParks: () => company.carParks,
    config,
    notify: (n) => void notifyOne(n),
    newId: (p) => `${p}M${String(++counter).padStart(4, '0')}`,
    now: () => now,
    today,
    isWorkingDay: (d) => cal().isWorkingDay(d),
    deskUserName: (id) => company.deskUsers.find((u) => u.id === id)?.name,
  });
  const fleetReportStore: FleetReportStore = {
    trips: () => fleet.trips,
    bookings: () => fleet.bookings,
    vehicles: () => fleet.vehicles,
    claims: () => fleet.claims,
    places: () => fleet.places,
    grants: () => state.grants,
    employeeSite: (id) => empById.get(id)?.siteId,
    sites: () => company.sites,
    config,
    companyName: () => company.company.name,
    today,
    now: () => now,
    isWorkingDay: (d) => cal().isWorkingDay(d),
    blocks: () => fleet.blocks,
    damage: () => fleet.damage,
  };
  const fleetRun = <T,>(f: () => T): T => {
    try {
      return f();
    } catch (e) {
      if (e instanceof FleetDeskError) throw new HttpError(e.status, e.code, e.message);
      throw e;
    }
  };
  /** B3 (QW2), as the API's `saveBooking`: a granted day at another site releases the holder's own space that day. */
  const pairRelease = (b: Booking) => {
    const r = b.requestId ? state.requests.find((x) => x.id === b.requestId) : undefined;
    const g = r?.pairRelease ? state.grants.find((x) => x.id === r.pairRelease!.grantId) : undefined;
    if (b.status !== 'granted' || !r || !g?.carParkId || g.from > b.date || b.date > (g.endedOn ?? g.to)) return;
    if (state.releases.some((x) => x.grantId === g.id && x.date === b.date && !x.undoneAt)) return;
    state.releases.push({ id: nid('L'), grantId: g.id, employeeId: b.employeeId, carParkId: g.carParkId, date: b.date, part: b.part, ...(b.slotId ? { slotId: b.slotId } : {}), createdAt: now, pairedWith: r.id });
  };
  /** Stores a process result in the mock state, as the API's `apply` (passenger grants end only what the engine says). */
  const applyResult = (res: ProcessResult): ParkingRequest => {
    const i = state.requests.findIndex((x) => x.id === res.request.id);
    if (i >= 0) state.requests[i] = res.request;
    else state.requests.push(res.request);
    for (const g0 of [...res.grants, ...(res.ended ?? [])]) {
      // U8 (Q1), as the API: a price rise already applied to holders reaches a permit granted later.
      // M2, as the API: a permit granted to someone riding in a crew starts on leave.
      const g = res.grants.includes(g0) ? startsOnLeave(carrySuspensions(withHolderPrice(g0, offerVersions), state.grants), crews, now) : g0;
      const j = state.grants.findIndex((x) => x.id === g.id);
      if (j >= 0) state.grants[j] = g;
      else state.grants.push(g);
    }
    for (const c of res.crews ?? []) putCrew(c);
    return res.request;
  };
  const putCrew = (c: CarpoolCrew) => {
    const i = crews.findIndex((x) => x.id === c.id);
    if (i >= 0) crews[i] = c;
    else crews.push(c);
  };
  const carpoolPutEmployee = (e: Employee) => {
    const i = employees.findIndex((x) => x.id === e.id);
    if (i >= 0) employees[i] = e;
    empById.set(e.id, e);
  };
  const carpool = carpoolOps({
    get now() {
      return now;
    },
    get today() {
      return today();
    },
    get config() {
      return config();
    },
    employees: () => employees,
    employee: (id) => empById.get(id),
    putEmployee: (e) => {
      const i = employees.findIndex((x) => x.id === e.id);
      if (i >= 0) employees[i] = e;
      empById.set(e.id, e);
    },
    commuteOf: (id) => commuteOf.get(id) ?? null,
    crews: () => crews,
    putCrew,
    newCrewId: () => nid('CREW'),
    request: (id) => state.requests.find((r) => r.id === id),
    putRequest: (r) => {
      const i = state.requests.findIndex((x) => x.id === r.id);
      if (i >= 0) state.requests[i] = r;
      else state.requests.push(r);
    },
    grants: () => state.grants,
    putGrant: (g) => {
      const j = state.grants.findIndex((x) => x.id === g.id);
      if (j >= 0) state.grants[j] = g;
      else state.grants.push(g);
    },
    offers: () => company.offers,
    inOpenRound: (r) => {
      const round = r.roundId ? state.rounds.find((x) => x.id === r.roundId) : undefined;
      return !!round && round.status !== 'published';
    },
    ctx: () => procCtx(),
    apply: (res) => applyResult(res),
    fail: (status, code, message) => {
      throw new HttpError(status, code, message);
    },
  });

  // --- finance (rough monthly figures from grants and bookings) --------------------------------
  /**
   * Finance lines of a month: the engine's ledger on the mock's state, month and year to date,
   * as the API sums them (C1: prices, subsidies and the release credit come from the offers and the
   * configuration, none in code).
   */
  const financeLines = (month: string): FinanceLine[] => {
    const year = month.slice(0, 4);
    const months = Array.from({ length: Number(month.slice(5, 7)) }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);
    const ctx = occCtx();
    const ledger = new Map(months.map((m) => [m, ledgerForMonth(m, ctx, employees)]));
    const kinds: LedgerKind[] = ['permitFee', 'occasionalFee', 'visitorCharge', 'releaseCredit', 'closureCredit', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget', 'travelRefund'];
    const cfg = config();
    const sum = (ms: string[], k: LedgerKind) => Math.round(ms.flatMap((m) => ledger.get(m)!).filter((l) => l.kind === k).reduce((a, l) => a + l.chf, 0) * 100) / 100;
    const basis = (k: LedgerKind) => {
      const ls = ledger.get(month)!.filter((l) => l.kind === k);
      const people = new Set(ls.map((l) => l.employeeId)).size;
      switch (k) {
        case 'permitFee': return `${people} spaces`;
        case 'occasionalFee': return `${ls.length} days and half days`;
        case 'visitorCharge': return `${ls.length} visits`;
        case 'releaseCredit': return `${ls.length} released days${cfg.releaseCredit.onlyWhenRebooked ? ', rebooked' : ''}, ${fmtChf(cfg.releaseCredit.chf)}`;
        case 'ptSubsidy': return `${people} people`;
        case 'bikeSubsidy': return `${ls.length} purchases`;
        case 'mobilityBudget': return `${people} people`;
        case 'closureCredit': return `${people} people, ${ls.length} closures`;
        case 'travelRefund': return `${ls.length} claims, ${people} people`;
        default: return ls.map((l) => l.basis).join(', ');
      }
    };
    const basisText = (k: LedgerKind) => {
      const ls = ledger.get(month)!.filter((l) => l.kind === k);
      const sub = company.offers.find((o) => o.type === 'ptSubsidy')?.subsidy;
      return financeBasisText(k, {
        people: new Set(ls.map((l) => l.employeeId)).size,
        lines: ls.length,
        releaseCreditChf: cfg.releaseCredit.chf,
        rebooked: cfg.releaseCredit.onlyWhenRebooked,
        ...(sub?.pct !== undefined ? { ptPct: sub.pct } : {}),
        ...(sub?.capChf !== undefined ? { ptCapChf: sub.capChf } : {}),
      });
    };
    return kinds.map((kind) => { const bt = basisText(kind); return { kind, basis: basis(kind), ...(bt ? { basisText: bt } : {}), month: sum([month], kind), yearToDate: sum(months, kind) }; }).filter((l) => (l.kind !== 'closureCredit' && l.kind !== 'travelRefund') || l.yearToDate !== 0);
  };

  // --- E1 home --------------------------------------------------------------------------------
  /** The daily round deciding a day: the working day before, at the company's round time. */
  const dailyRunAt = (date: IsoDate): string => {
    let d = addDays(date, -1);
    while (isWeekend(d)) d = addDays(d, -1);
    return atLocal(d, dailyTimesOf(dailyPolicyOf({ offers: company.offers, policies: company.roundPolicies, carParks: company.carParks }), config()).runsAt);
  };
  const holdingOn = (e: Employee, date: IsoDate): DayHolding => {
    const g = activeGrants(e.id, date);
    const permit = g.find((x) => x.kind === 'permit' || x.kind === 'carpoolPermit');
    if (permit) {
      const rel = state.releases.find((r) => r.grantId === permit.id && r.date === date && !r.undoneAt);
      if (rel) {
        // R4 (T-05): the other-site day this release is paired with.
        const r = rel.pairedWith ? state.requests.find((x) => x.id === rel.pairedWith) : undefined;
        const b = r ? state.bookings.find((x) => x.requestId === r.id && x.date === date && x.status !== 'cancelled') : undefined;
        const cp = b?.carParkId ?? r?.carParkId;
        const hc = rel.carParkId;
        const away: AwayDay | undefined = r && cp ? (b?.status === 'granted' ? { carParkId: cp, homeCarParkId: hc, state: 'granted', bookingId: b.id, requestId: r.id, ...(b.space ? { space: b.space } : {}) } : b?.status === 'waitlisted' || r.status === 'waitlisted' ? { carParkId: cp, homeCarParkId: hc, state: 'waitlisted', ...(b ? { bookingId: b.id } : {}), requestId: r.id } : { carParkId: cp, homeCarParkId: hc, state: 'requested', ...(b ? { bookingId: b.id } : {}), requestId: r.id, decidedAt: b?.decidedAt ?? dailyRunAt(date) }) : undefined;
        return { kind: 'released', grantId: permit.id, releaseId: rel.id, ...(away ? { away } : {}) };
      }
      return { kind: 'space', carParkId: permit.carParkId!, ...(permit.space ? { space: permit.space } : {}), grantId: permit.id };
    }
    const b = state.bookings.find((x) => x.employeeId === e.id && x.date === date && x.status === 'granted' && !x.visitor);
    if (b) return { kind: 'booking', carParkId: b.carParkId, ...(b.space ? { space: b.space } : {}), bookingId: b.id };
    const asked = state.bookings.find((x) => x.employeeId === e.id && x.date === date && (x.status === 'requested' || x.status === 'waitlisted') && !x.visitor);
    if (asked?.status === 'requested') return { kind: 'requested', carParkId: asked.carParkId, bookingId: asked.id, ...(asked.requestId ? { requestId: asked.requestId } : {}), decidedAt: asked.decidedAt ?? dailyRunAt(date) };
    if (asked) return { kind: 'waitlisted', carParkId: asked.carParkId, bookingId: asked.id, ...(asked.requestId ? { requestId: asked.requestId } : {}), position: asked.waitlistPosition ?? null };
    const pt = g.find((x) => x.offerId === idOf('ptSubsidy'));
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
      carpool.settle();
      promoteVersions();
      settleConditions();
      applyDueMoves();
      surveyTick();
      // Process flows Q2: as the API, a space the desk offered and nobody answered in time is withdrawn.
      for (const m of offersToExpire(messages, config().acceptWithinDays, today())) {
        messages = messages.map((x) => (x.id === m.id ? { ...x, answer: 'expired' as const, answeredAt: now } : x));
        const r = state.requests.find((x) => x.id === m.requestId);
        if (r) {
          r.history.push(expiredEvent(m, now, config().acceptWithinDays));
          syncWaiting(r);
        }
      }
      // B6 (Y3): as the API, temporary grants ending within five days remind their holder once.
      for (const g of endRemindersDue(state.grants, company.offers, today())) {
        putGrant({ ...g, endReminderAt: now });
        notifyOne(endReminderNews(g));
      }
      // T-012: as the API, a pool-car booking nobody took out by its end closes as a no-show.
      // Licence check at pick-up (Cyprien 14 Dec): as the API, the key window ended without the licence seen.
      for (const b of licenceNoShowsDue(fleet.bookings, { vehicle: (id) => fleet.vehicles.find((v) => v.id === id), employee: (id) => empById.get(id) }, config(), now)) {
        upsert(fleet.bookings, { ...b, status: 'noShow' as const, noShowReason: 'licenceNotChecked' as const });
        const v = fleet.vehicles.find((x) => x.id === b.vehicleId);
        if (v && empById.has(b.employeeId)) notifyOne(licenceNoShowNews(b, v));
      }
      for (const b of noShowsDue(fleet.bookings, now)) upsert(fleet.bookings, { ...b, status: 'noShow' as const });
      // Cyprien 14 Dec: as the API, a visitor 30 minutes late: one note to the host.
      for (const b of visitorsLateDue(state.bookings, today(), now, config().timezone)) {
        const i = state.bookings.findIndex((x) => x.id === b.id);
        state.bookings[i] = { ...b, lateNoticeAt: now };
        if (empById.has(b.employeeId)) notifyOne(visitorLateNews(b));
      }
      return { now, ran: [] };
    },
    // S1: the sign-in page in mock mode, as the API (no audit log in the browser).
    'GET /api/demo/companies': () => demoCompanies(openDemoCompany({ company: company.company, sites: company.sites.length, deskUsers: company.deskUsers, employees, personas: fx.employees.personas, nameOf })),
    'POST /api/demo/sign-in': (c) => {
      const email = (c.body as { email?: unknown } | undefined)?.email;
      if (typeof email !== 'string' || !email.trim()) throw new HttpError(400, 'badRequest', 'email is required');
      return signInLookup(email, { company: company.company, deskUsers: company.deskUsers, employees, today: today(), nameOf }) ?? (() => { throw new HttpError(404, 'unknownEmail', 'No account with this address'); })();
    },
    'POST /api/demo/sign-out': () => ({ ok: true }),
    // Production sign-in in the mock (a demo, no secret): any password for a known e-mail; any link signs in the first desk user.
    'POST /api/auth/login': (c) => {
      const email = (c.body as { email?: unknown } | undefined)?.email;
      const found = typeof email === 'string' ? signInLookup(email, { company: company.company, deskUsers: company.deskUsers, employees, today: today(), nameOf }) : null;
      if (!found) throw new HttpError(401, 'wrongPassword', 'E-mail or password is wrong');
      return { user: found.user, kind: found.kind, name: found.name };
    },
    'POST /api/auth/logout': () => ({ ok: true }),
    'POST /api/auth/set-password': () => {
      const d = company.deskUsers[0]!;
      return { user: d.id, kind: 'desk' as const, name: d.name };
    },
    'POST /api/demo/reset': () => {
      reset();
      return { ok: true };
    },
    'GET /api/auth/session': (c) => {
      const d = company.deskUsers.find((u) => u.id === c.user);
      const e = d ? undefined : employees.find((x) => x.id === c.user);
      const info = sessionInfo(d ? { kind: 'desk', user: d } : e ? { kind: 'employee', employee: e } : { kind: 'anonymous' }, company.deskUsers, nameOf);
      if (!info) throw new HttpError(401, 'noUser', 'Nobody is signed in');
      return info;
    },
    'GET /api/me': (c) => {
      const d = company.deskUsers.find((u) => u.id === c.user);
      if (d) return { kind: 'desk', user: d, access: accessOf(d) };
      return { kind: 'employee', employee: me(c) };
    },

    'GET /api/company': () => ({ company: company.company, sites: company.sites, carParks: company.carParks, pools: company.pools }),
    'POST /api/carparks': (c) => {
      bad((c.body?.pools ?? []).map(poolFeatureProblem));
      // T16: the desk may name the id, as on the API.
      if (c.body?.id) bad([idProblem(c.body.id, (x) => company.carParks.some((y) => y.id === x))]);
      const id = c.body?.id ?? nid('cp');
      const { pools, id: _asked, ...cp } = c.body;
      company.carParks.push({ ...cp, id });
      for (const p of pools ?? []) company.pools.push({ ...p, id: `${id}-${p.category}`, carParkId: id });
      return company.carParks.at(-1);
    },
    'PUT /api/carparks/:id': (c) => {
      const i = company.carParks.findIndex((x) => x.id === c.params.id);
      if (i < 0) notFound(`car park ${c.params.id}`);
      const { pools, ...cp } = c.body;
      bad((pools ?? []).map(poolFeatureProblem));
      // As the API: the car park's own slots are checked.
      if (cp.slots?.length) bad(slotListProblems(cp.slots.map(({ carParkIds: _c, ...x }: import('../types.js').SlotType) => x), [{ id: 'this', accessHours: cp.accessHours ?? '24h' }]));
      company.carParks[i] = { ...cp, id: c.params.id! };
      if (pools) {
        // As the API: a yearly round not yet run follows the new yearly spaces, unless the desk typed its own figure.
        const notRun = state.rounds.filter((r) => r.kind === 'yearly' && r.status === 'open' && r.carParkIds.includes(c.params.id!));
        const before = new Map(notRun.map((r) => [r.id, yearlyRoundSpaces(company.pools, r.carParkIds)]));
        for (let k = company.pools.length - 1; k >= 0; k--) if (company.pools[k]!.carParkId === c.params.id) company.pools.splice(k, 1);
        for (const p of pools) company.pools.push({ ...p, id: `${c.params.id}-${p.category}`, carParkId: c.params.id! });
        for (const r of notRun) if (r.capacity === before.get(r.id)) r.capacity = yearlyRoundSpaces(company.pools, r.carParkIds);
      }
      return company.carParks[i];
    },

    'GET /api/desk/inbox': (c) => {
      const open = state.requests.filter((r) => r.status === 'needsCheck' || r.status === 'submitted' || (r.inbox.length > 0 && r.status !== 'refused'));
      const msgs = msgCounts('desk');
      const items: InboxItem[] = state.requests
        .filter((r) => (r.inbox.length > 0 && r.status !== 'refused' && r.status !== 'cancelled') || (msgs.get(r.id)?.waitingOn === 'desk' && r.status !== 'cancelled'))
        .sort((a, b) => (a.waitingOn === 'employee' ? 1 : 0) - (b.waitingOn === 'employee' ? 1 : 0) || (a.dueOn ?? '9').localeCompare(b.dueOn ?? '9'))
        .map(inboxItem);
      // As the API: full-day cells of the main site's own car parks (half days repeat the spaces).
      const mainParks = company.carParks.filter((x) => x.siteId === company.sites[0]!.id && x.kind === 'owned').map((x) => x.id);
      // B1 (Y14), as the API: pool-vehicle spaces are out of the dashboard's occupancy.
      const fleetPools = new Set(company.pools.filter((p) => poolPurposeOf(p) === 'fleet').map((p) => p.id));
      const cellsToday = (cp: string) => occupancyCells(cp, today(), today()).filter((x) => !fleetPools.has(x.poolId));
      const occ = mainParks.flatMap(cellsToday).filter((x) => x.part === 'full');
      const cap = occ.reduce((a, x) => a + x.capacity, 0);
      const used = occ.reduce((a, x) => a + x.granted + x.booked, 0);
      const daily = state.rounds.find((r) => r.kind === 'daily' && r.status === 'open');
      // One yearly round per site: the latest of the main site.
      const yearly = state.rounds.filter((r) => r.kind === 'yearly' && roundSite(r, company.carParks) === company.sites[0]!.id).sort((a, b) => b.covers.from.localeCompare(a.covers.from))[0];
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
        ...inboxAdditions(items),
        // B5 (QW1): open incidents, as the API.
        incidents: openIncidents(incidents, today()).map((i) => {
          const pid = i.reportedBy === 'employee' ? i.by : i.employeeId;
          const e = pid ? empById.get(pid) : undefined;
          return { incident: i, ...(e ? { employee: { id: e.id, name: nameOf(e), department: e.department, siteId: e.siteId } } : {}), carParkName: company.carParks.find((x) => x.id === i.carParkId)?.name ?? i.carParkId };
        }),
        // As the API: one line per site of the desk user.
        sites: inboxSites({
          sites: company.sites,
          carParks: company.carParks,
          rounds: state.rounds,
          cellsToday,
          requestsOf: (r) => state.requests.filter((q) => q.roundId === r.id && q.status !== 'cancelled' && q.status !== 'expired').length,
          appealsOf: (r) => state.requests.filter((q) => q.roundId === r.id && q.appeal && q.status === 'needsCheck').length,
          siteIds: c.query.get('siteId') ? [c.query.get('siteId')!] : company.deskUsers.find((u) => u.id === c.user)?.siteIds,
          today: now.slice(0, 10),
        }),
      };
    },
    // P4, as the API: "remind all" on requests waiting on their employee, one a request per 24 h.
    'POST /api/desk/remind': (c) => {
      const d = company.deskUsers.find((u) => u.id === c.user);
      if (!d) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
      if (d.readOnly) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      const by = d.id;
      const ids = (c.body as { requestIds?: string[] })?.requestIds;
      if (!Array.isArray(ids) || !ids.length) throw new HttpError(400, 'badRequest', 'requestIds is required');
      const out = remindPlan(ids, new Map(state.requests.map((r) => [r.id, r])), now);
      for (const id of out.reminded) {
        const r = reqById(id);
        const rem = reminderOf(r, by, now, offerOf(r).name);
        r.history.push(rem.event);
        notifyOne(rem.news);
      }
      return out;
    },
    // P4, as the API: ask for a higher monthly quota for a period; the desk decides.
    'POST /api/me/quota-increase': (c) => {
      const e = me(c);
      const body = c.body as QuotaIncreaseBody;
      if (!body || typeof body !== 'object') throw new HttpError(400, 'badRequest', 'A body { offerId or groupId, askedPerMonth, period, reason } is required');
      const target = quotaIncreaseTarget(body, company.offers, config());
      if ('problem' in target) throw new HttpError(400, 'badRequest', target.problem);
      const month = (body.period?.from && body.period.from > today() ? body.period.from : today()).slice(0, 7);
      const current = quotaLimit(e.id, target.offer, month).perMonth ?? 0;
      const problem = quotaIncreaseProblem(body, current, today(), state.requests.filter((r) => r.employeeId === e.id), target.countKey);
      if (problem) throw new HttpError(problem.startsWith('You already asked') ? 409 : 400, problem.startsWith('You already asked') ? 'alreadyAsked' : 'badRequest', problem);
      const r = quotaIncreaseRequest(nid('R'), e.id, body, target, current, now, today());
      state.requests.push(r);
      return r;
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
      const preview: GrantPreview[] = [];
      const holds = (r: ParkingRequest) => state.grants.some((g) => g.requestId === r.id && grantRunsOn(g, today())) || state.bookings.some((x) => x.requestId === r.id && x.status === 'granted');
      const check = (r: ParkingRequest, ok: boolean) => (r.proofs = r.proofs.map((p) => (p.checkedAt && p.ok !== undefined ? p : { ...p, checkedAt: now, checkedBy: by, ok, ...(!ok && reason ? { checkNote: reason } : {}) })));
      const period = (r: ParkingRequest) => r.period ?? { from: today(), to: `${today().slice(0, 4)}-12-31` };
      const give = (r: ParkingRequest, days?: string[]) => {
        if (holds(r) && !days) return;
        const o = offerOf(r);
        if (o.type === 'carpool') {
          // K2: as the API, a crew with a confirmed passenger.
          const crew = crews.find((x) => x.id === r.crewId);
          if (!crew || !aboard(crew).length) throw new HttpError(409, 'noPassenger', 'No passenger has confirmed yet: only a passenger can confirm');
          const res = runCarpool(r, procCtx());
          // Cyprien 14 Dec, as the API: never over capacity; no carpool space free, the crew waits.
          if (!res.grants.length) throw new HttpError(409, 'full', 'No free carpool space: put the request on the waitlist');
          applyResult({ ...res, request: r });
          return;
        }
        const cp = r.carParkId ?? o.carParkIds[0];
        if (days ?? r.dates?.length) {
          // As the API (Cyprien 13 Dec): a day the desk grants takes a free space, else waits on that day's waitlist.
          const fields = slotFields(config(), slotIdOf(r));
          for (const d of days ?? r.dates!) {
            const pending = state.bookings.find((x) => x.requestId === r.id && x.date === d && x.status !== 'cancelled');
            if (pending?.status === 'granted') continue;
            const where = pending?.carParkId ?? cp ?? carParkFor(empById.get(r.employeeId)?.siteId);
            // Cyprien 14 Dec, as the API: a free pool space, else a holder's release (taken), else the waitlist.
            const id = pending?.id ?? `B-${r.id}-${d}`;
            const got = deskDaySpace({ ...r, carParkId: where }, o, d, occCtx(), id);
            for (const x of got?.releases ?? []) {
              const i = state.releases.findIndex((y) => y.id === x.id);
              if (i >= 0) state.releases[i] = x;
              else state.releases.push(x);
            }
            const placed = got ? { status: 'granted' as const, carParkId: got.booking.carParkId, ...(got.booking.poolId ? { poolId: got.booking.poolId } : {}), ...(got.booking.releaseId ? { releaseId: got.booking.releaseId } : {}) } : { status: 'waitlisted' as const };
            if (pending) Object.assign(pending, placed);
            else state.bookings.push({ id, employeeId: r.employeeId, carParkId: where, date: d, ...fields, requestId: r.id, createdAt: now, ...placed });
          }
          return;
        }
        // B6 (Y3): an extension keeps the same grant (and space), running to the new Until.
        const extended = r.extendsGrantId && r.period ? state.grants.find((g) => g.id === r.extendsGrantId) : undefined;
        if (extended) {
          // B8 (B6 review), as the API: the same space must still be free after the old Until.
          const clash = extensionClash(extended, r.period!.to, state.grants, company.pools);
          if (clash) throw new HttpError(409, 'full', `The space is taken from ${clash}: no space left in its pool to extend to ${r.period!.to}`);
          putGrant(extendedGrant(extended, r, now, by));
          return;
        }
        const p = period(r);
        const from = p.from > today() ? p.from : today();
        const kind: Grant['kind'] = isPermitOffer(o) ? 'permit' : o.type === 'mobilityBudget' ? 'budget' : 'subsidy';
        // Cyprien 13 Dec, as the API: a free space of the pool, else of the reserve, never over capacity (reduced mobility too, Cyprien 14 Dec).
        const rm = r.declared.reducedMobility || empById.get(r.employeeId)?.declared.reducedMobility;
        const poolId = kind === 'permit' ? freePermitPool(company.pools, state.grants, `${cp}-yearly`, cp ?? '', from, p.to) : undefined;
        if (poolId === null) throw new HttpError(409, 'full', `No free space at ${cp} from ${from}, the reserve included: put the request on the waitlist`);
        // Cyprien 14 Dec, as the API: days already booked on the pool's spare spaces keep them; the permit starts after.
        const chosen = poolId ? company.pools.find((x) => x.id === poolId) : undefined;
        const start = chosen ? permitStartIn(chosen, from, p.to, occCtx()) : from;
        if (start === null) throw new HttpError(409, 'full', `No free space at ${cp} from ${from}: put the request on the waitlist`);
        // M2, as the API: the price at the car park (another site's when the desk offered one); a permit granted while riding starts on leave.
        const price = kind === 'permit' ? priceAtCarPark(o, company.offers, cp) : undefined;
        state.grants.push(startsOnLeave({ id: `G-${r.id}`, requestId: r.id, employeeId: r.employeeId, offerId: o.id, kind, ...(kind === 'permit' ? { carParkId: cp, poolId: poolId!, ...(price !== undefined ? { priceChf: price } : {}) } : {}), from: start, to: p.to }, crews, now));
      };
      const takeBack = (r: ParkingRequest) => {
        // Taken back from today: the last day held is yesterday (endedOn is inclusive).
        // A subsidy or a budget ends today, never before it started (R2, A9-04); a space still ends yesterday.
        state.grants.filter((g) => g.requestId === r.id && (grantRunsOn(g, today()) || g.from > today())).forEach((g) => {
          g.endedOn = g.kind === 'permit' || g.kind === 'carpoolPermit' ? addDays(g.from > today() ? g.from : today(), -1) : lastDayHeld(g, today());
          g.endReason = 'withdrawn';
          g.endedAt = now;
        });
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
        const o = offerOf(r);
        // P3: terms go with a grant (and an upheld appeal that grants); a preview saves nothing.
        const terms = a === 'grant' || a === 'upholdAppeal' ? b.terms : undefined;
        if ((b.terms || b.preview) && !terms && !(b.preview && (a === 'grant' || a === 'upholdAppeal'))) {
          rejected.push({ requestId: id, why: 'terms and preview go with grant or upholdAppeal' });
          continue;
        }
        if (r.kind === 'suspension' && (b.terms || b.preview)) {
          rejected.push({ requestId: id, why: 'A long leave takes no terms: attribute it to suspend the space' });
          continue;
        }
        const pd = r.period ?? { from: today(), to: `${today().slice(0, 4)}-12-31` };
        const termsWhy = terms ? termsProblem(terms, { from: pd.from > today() ? pd.from : today(), to: pd.to, ...(r.carParkId ? { carParkId: r.carParkId } : {}), employeeId: r.employeeId }, termsEnvOf(r)) : null;
        if (termsWhy) {
          rejected.push({ requestId: id, why: termsWhy });
          continue;
        }
        if (b.preview) {
          const req = requestWithTerms(r, terms, today());
          let made: Grant[] = [];
          if (!holds(r) && !req.dates?.length && o.type !== 'carpool') {
            const n = state.grants.length;
            give(req);
            made = state.grants.splice(n);
          }
          preview.push(grantPreview(r, terms, made));
          continue;
        }
        const drop = (x: InboxReason) => (r.inbox = r.inbox.filter((y) => y !== x));
        let text: TextRef = doneText(a);
        let logged = false;
        // P4, as the API: a quota increase gives no grant or booking, only the new quota.
        if (isQuotaIncrease(r)) {
          if (a === 'grant') {
            const p = r.quotaIncrease!.period;
            const month = (today() >= p.from ? today() : p.from).slice(0, 7);
            Object.assign(r, grantedIncrease(r, by, now, b.grantedPerMonth, reason, { month, used: quotaUsed(r.employeeId, month) }));
            const n = r.quotaIncrease!.grantedPerMonth ?? r.quotaIncrease!.askedPerMonth;
            text = doneText(a, 'quotaIncrease', { n });
          } else {
            r.inbox = [];
            decide(r, 'refused', QUOTA_SENTENCES.refused(r.quotaIncrease!.currentPerMonth));
            r.history.push({ at: now, by, kind: 'decided', action: a, status: r.status, ...(reason ? { text: reason } : {}) });
          }
          answeredByDesk(threadOf(r.id), now).forEach(putMessage);
          syncWaiting(r);
          updated.push(r);
          done.push({ requestId: id, action: a, text });
          continue;
        }
        // JM task 2, as the API: a new place, a taxi or another request takes its own step.
        const step = deskTypeStep(r, o, a, b, { now, by, newPlaceId: () => nid('PL-W') });
        if (step) {
          if ('bad' in step) {
            rejected.push({ requestId: id, why: step.bad });
            continue;
          }
          if (step.place) putIn(fleet.places, step.place);
          Object.assign(r, step.request);
          answeredByDesk(threadOf(r.id), now).forEach(putMessage);
          syncWaiting(r);
          updated.push(r);
          done.push({ requestId: id, action: a, text: doneText(a, undefined, undefined, step.done) });
          continue;
        }
        switch (a) {
          case 'grant': {
            // P9: a long-leave request suspends the grant it names (P3), as the API.
            if (r.kind === 'suspension') {
              const g = state.grants.find((x) => x.id === r.suspension?.grantId);
              if (!g) {
                rejected.push({ requestId: id, why: 'The attribution to suspend is gone' });
                continue;
              }
              try {
                // The person hears of it once, through the decision.
                runGrantAction(g, suspendActionOf(r)!, by, true);
              } catch (err) {
                if (!(err instanceof HttpError)) throw err;
                rejected.push({ requestId: id, why: err.message });
                continue;
              }
              putGrant(linkSuspension(state.grants.find((x) => x.id === g.id)!, r));
              r.inbox = [];
              decide(r, 'granted', suspensionSentence(r, o.name));
              text = doneText(a, 'suspended');
              break;
            }
            const before = { proofs: r.proofs, inbox: r.inbox };
            check(r, true);
            r.inbox = [];
            // P3: the desk's terms (car park, period) as the API; then space, review, condition, sentence.
            const n = state.grants.length;
            try {
              give(b.terms && o.type !== 'carpool' ? requestWithTerms(r, b.terms, today()) : r);
            } catch (err) {
              // As the API: no free space (or another refusal) leaves the request as it was.
              if (!(err instanceof HttpError)) throw err;
              Object.assign(r, before);
              rejected.push({ requestId: id, why: err.message });
              continue;
            }
            // As the API: days without a free space wait on their day's waitlist, and the decision says so.
            const dayWait = r.dates?.length ? state.bookings.filter((x) => x.requestId === r.id && x.status === 'waitlisted').map((x) => x.date) : [];
            const dayGot = dayWait.length ? state.bookings.filter((x) => x.requestId === r.id && x.status === 'granted').map((x) => x.date) : [];
            if (dayWait.length) decide(r, dayGot.length ? 'granted' : 'waitlisted', DECIDED.daysWaiting(dayGot, dayWait, []));
            else decide(r, 'granted', DECIDED.granted);
            putTerms(r, b.terms, by, state.grants.slice(n));
            break;
          }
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
            // P3: a valid document meets the condition of the grant it was asked for.
            for (const g of state.grants.filter((x) => x.requestId === r.id && x.condition && !x.condition.metAt && !x.endedOn)) runGrantAction(g, { action: 'conditionMet' }, by);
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
          case 'receiptOk': {
            check(r, true);
            drop('spotCheck');
            // The amount stays (a share of the route planner fare); the person reads the desk's reason.
            if (r.decision && reason) r.decision = { ...r.decision, at: now, by, reason };
            break;
          }
          case 'keepResult': drop('addressCorrected'); break;
          case 'keepAfterMove': drop('addressChange'); if (!r.inbox.length && r.status === 'needsCheck') r.status = 'submitted'; break;
          case 'withdraw': check(r, false); r.inbox = []; decide(r, 'refused', refusedSentence(r, a, today())); takeBack(r); break;
          case 'upholdAppeal': {
            const against = r.appeal?.grant && !r.appeal.outcome ? r.appeal.grant : undefined;
            if (r.appeal) Object.assign(r.appeal, { outcome: 'upheld', decidedAt: now });
            check(r, true);
            drop('appeal');
            drop('addressCorrected');
            if (against) {
              // Q4 (process flows), as the API: the desk's end or move of the permit is reverted.
              const g = state.grants.find((x) => x.id === against.id) ?? notFound(`attribution ${against.id}`);
              let sentence: Localized;
              if (against.action === 'end') {
                const out = revertEnd(g, state.grants, { today: today(), now, by: c.user! });
                if (!out.save.length) throw new HttpError(409, 'cannotRevert', 'The space’s period is over: there is nothing to run again');
                out.save.forEach(putGrant);
                sentence = out.sentence;
              } else {
                const ch = [...(g.changes ?? [])].reverse().find((x) => x.action === 'move' && x.at === against.changeAt);
                const back = ch?.before?.carParkId;
                if (typeof back !== 'string') throw new HttpError(409, 'cannotRevert', 'The car park before the move is not known: move the space by hand');
                const poolId = typeof ch!.before!.poolId === 'string' ? ch!.before!.poolId : undefined;
                sentence = runGrantAction(g, { action: 'move', carParkId: back, ...(poolId ? { poolId } : {}), from: g.from > today() ? g.from : today() }, c.user!, true).sentence;
              }
              r.status = 'granted';
              r.decision = { at: now, by: c.user!, outcome: 'granted', sentence };
              text = doneText(a, against.action === 'end' ? 'revertedEnd' : 'revertedMove');
              break;
            }
            if (holds(r)) {
              r.status = 'granted';
              text = doneText(a, 'held');
              break;
            }
            // As the API: before the round runs, an upheld appeal puts the request back in it.
            const openRound = r.roundId ? state.rounds.find((x) => x.id === r.roundId) : undefined;
            if (openRound && openRound.status !== 'published') {
              delete r.decision;
              r.status = r.inbox.length ? 'needsCheck' : 'submitted';
              text = doneText(a, 'round');
              break;
            }
            // What upholding gives follows the offer (C2), as the API.
            const cap = appealCapacity(r);
            const p = period(r);
            const from = p.from > today() ? p.from : today();
            const res = reserveFree(company.pools, state.grants, from, cap.carParkId);
            const outcome = upholdOutcomeOf(o, { reserveFree: res.poolId ? res.free : 0, ...(cap.carParkId ? { carParkId: cap.carParkId } : {}) });
            if (outcome === 'grant' || outcome === 'subsidy') {
              const n = state.grants.length;
              give(b.terms && o.type !== 'carpool' ? requestWithTerms(r, b.terms, today()) : r);
              decide(r, 'granted', upholdSentence(outcome, o));
              putTerms(r, b.terms, by, state.grants.slice(n));
              text = doneText(a, outcome === 'subsidy' ? 'subsidy' : 'granted');
            } else if (outcome === 'reserve' && res.poolId && cap.carParkId) {
              const cpName = company.carParks.find((x) => x.id === cap.carParkId)?.name ?? cap.carParkId;
              const n = state.grants.length;
              state.grants.push({ id: `G-${r.id}-appeal`, requestId: r.id, employeeId: r.employeeId, offerId: o.id, kind: 'permit', carParkId: cap.carParkId, poolId: res.poolId, from, to: p.to });
              decide(r, 'granted', upholdSentence(outcome, o, cpName));
              putTerms(r, b.terms, by, state.grants.slice(n));
              text = doneText(a, 'reserve', { carPark: cpName });
            } else {
              const sentence = upholdSentence('waitlistTop', o);
              const top = topOfWaitlist(r, state.requests, sentence);
              for (const x of top.shifted) Object.assign(state.requests.find((y) => y.id === x.id)!, x);
              const ri = state.rounds.findIndex((x) => x.id === r.roundId);
              if (ri >= 0) state.rounds[ri] = roundWaitlistWithTop(state.rounds[ri]!, top.request.placement!);
              Object.assign(r, top.request);
              decide(r, 'waitlisted', sentence);
              text = doneText(a, appealOf(o).onUphold === 'reserveSpace' ? 'waitlist' : 'waitlistTop');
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
              // As the API: allowed days without a free space wait on that day's waitlist.
              const waiting = allowed.filter((d) => state.bookings.some((x) => x.requestId === r.id && x.date === d && x.status === 'waitlisted'));
              const got = allowed.filter((d) => !waiting.includes(d));
              decide(r, got.length ? 'granted' : 'waitlisted', waiting.length ? DECIDED.daysWaiting(got, waiting, refusedDays) : refusedDays.length ? DECIDED.daysSome(allowed, refusedDays) : DECIDED.days(allowed));
              text = doneText(a, undefined, { n: days.length });
            }
            r.history[r.history.length - 1]!.status = r.status;
            break;
          }
          case 'remindPartner': {
            // One reminder per invited passenger every 24 h, whoever sends it (K2).
            const crew: CarpoolCrew | undefined = crews.find((x) => x.id === r.crewId);
            const pending = crew?.passengers.filter((p) => p.state === 'invited') ?? [];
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
            const before = clone(e.home);
            const { doubts: _d, farFromTownKm: _far, ...was } = e.home;
            e.home = { ...was, ...(b.address ?? {}), location: { lat: b.location!.lat, lon: b.location!.lon }, quality: 'exact', geocoder: 'desk', confirmed: { by: 'desk', at: now, userId: c.user ?? 'desk' } };
            pinFixRecord(e, before, undefined, c.user ?? 'desk');
            let v: string = 'stays';
            // Every request waiting on the address goes where its offer says (R2): a yearly permit back to its round, original date kept.
            for (const x of state.requests.filter((y) => y.employeeId === e.id && y.inbox.includes('addressFailed'))) {
              x.inbox = x.inbox.filter((y) => y !== 'addressFailed' && y !== 'manualProcess');
              answeredByAddress(threadOf(x.id), now).forEach(putMessage);
              const back = offerById.get(x.offerId)?.process === 'tieredRound' && !['granted', 'refused', 'waitlisted'].includes(x.status) ? backToRound(x, state.rounds) : null;
              const s = back ? (Object.assign(x, back), back.inbox.length ? 'stays' : 'round') : settle(x);
              syncWaiting(x);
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
      return { updated, rejected, done, ...(b.preview ? { preview } : {}) };
    },
    'GET /api/requests/:id': (c) => {
      const r = reqById(c.params.id!);
      const e = empById.get(r.employeeId)!;
      const task = deskTask(r);
      return { request: r, employee: e, offer: offerOf(r), commute: commuteOf.get(e.id) ?? null, holdings: activeGrants(e.id).filter(isPeriodGrant), placement: r.placement ?? null, ...(r.roundId && state.rounds.some((x) => x.id === r.roundId) ? { round: requestRound(roundById(r.roundId), e.id) } : {}), related: state.requests.filter((x) => x.employeeId === e.id && x.id !== r.id), ...(task ? { task } : {}) };
    },
    'PUT /api/requests/:id/decision/reason': (c) => {
      // As the API (deskWrite): the mobility desk only.
      const d = company.deskUsers.find((u) => u.id === c.user);
      if (!d) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
      if (d.readOnly) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      const r = reqById(c.params.id!);
      const res = correctedReason(r, c.body, d.id, now);
      if ('problem' in res) throw new HttpError(res.status, res.status === 400 ? 'badRequest' : 'conflict', res.problem);
      Object.assign(r, res.request);
      return r;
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
    'GET /api/desk/address-changes': (c) =>
      addressChanges
        .filter((a) => !c.query.get('status') || a.status === c.query.get('status'))
        // Run 5 C-01: as the API, a pending row says what the person holds now.
        .map((a) => (a.status === 'pending' ? { ...a, holds: holdsCount(state.requests.filter((r) => r.employeeId === a.employeeId), state.grants.filter((g) => g.employeeId === a.employeeId), today()) } : a)),
    'POST /api/desk/address-changes/:id/decide': (c) => {
      const d = company.deskUsers.find((u) => u.id === c.user);
      if (!d) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
      if (d.readOnly) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      const a = addressChanges.find((x) => x.id === c.params.id) ?? notFound(`address change ${c.params.id}`);
      if (a.status !== 'pending') throw new HttpError(409, 'decided', `The address change is ${a.status}`);
      const approve = c.body?.approve === true;
      const why = c.body?.reason?.trim();
      if (!approve && !why) throw new HttpError(400, 'badRequest', 'Refusing needs a reason the employee reads');
      const loc = c.body?.location;
      if (approve && !loc && !a.requested.location) throw new HttpError(400, 'badRequest', 'The new address has no point on the map: place the pin (location) to approve');
      a.status = approve ? 'approved' : 'refused';
      a.decidedAt = now;
      a.decidedBy = c.user ?? 'desk';
      if (why) a.reason = why;
      if (loc) a.fixedLocation = loc;
      if (approve) approveMove(a, { ...a.requested, ...(c.body?.address ?? {}), ...(loc ? { location: loc, quality: 'exact' as const, geocoder: 'desk' as const } : {}) });
      return a;
    },

    'GET /api/rounds': (c) =>
      state.rounds
        .filter((r) => !c.query.get('kind') || r.kind === c.query.get('kind'))
        .map((r) => ({ id: r.id, kind: r.kind, name: r.name, ...(roundSite(r, company.carParks) ? { siteId: roundSite(r, company.carParks)! } : {}), status: r.status, runsAt: r.runsAt, covers: r.covers, capacity: r.capacity, requests: state.requests.filter((q) => q.roundId === r.id).length, ...(afterPublishOf(r, state.requests.filter((q) => q.roundId === r.id)).length ? { afterPublish: afterPublishOf(r, state.requests.filter((q) => q.roundId === r.id)).length } : {}), granted: r.result ? r.result.tiers.reduce((a, t) => a + t.granted, 0) : null, waitlisted: r.result ? stillWaiting(r.result.waitlist) : null, policyId: r.policy.id })),
    'GET /api/rounds/:id': (c) => roundById(c.params.id!),
    'PUT /api/rounds/:id/policy': (c) => {
      const r = roundById(c.params.id!);
      r.policy = c.body;
      return r;
    },
    // B1 (Y13), as the API: the desk moves a yearly round's dates before it runs; waiting requests join it.
    'PUT /api/rounds/:id/dates': (c) => {
      const r = roundById(c.params.id!);
      if (r.kind !== 'yearly') bad(['Only a yearly round has dates to set; daily rounds follow their policy']);
      if (r.status === 'published') throw new HttpError(409, 'published', 'A published round cannot change');
      if (r.status !== 'open') throw new HttpError(409, 'ran', 'This round has run: publish it or run it again; its dates stay');
      const b = c.body ?? {};
      const d = { opensAt: b.opensAt ?? r.opensAt, closesAt: b.closesAt ?? r.closesAt, runsAt: b.runsAt ?? r.runsAt, covers: b.covers ?? r.covers };
      bad([roundDatesProblem(d)]);
      const site = roundSite(r, company.carParks);
      const twin = state.rounds.find((x) => x.kind === 'yearly' && x.id !== r.id && roundSite(x, company.carParks) === site && x.covers.from <= d.covers.to && x.covers.to >= d.covers.from);
      if (twin) throw new HttpError(409, 'roundExists', `${twin.id} already covers part of this period`);
      const moved = withRoundDates(r, d);
      const sameYear = moved.covers.from.slice(0, 4) === r.covers.from.slice(0, 4) && moved.covers.to.slice(0, 4) === r.covers.to.slice(0, 4);
      const siteName = company.sites.find((x) => x.id === site)?.name;
      Object.assign(r, moved, sameYear || !siteName ? {} : { name: yearlyRoundName(moved.covers, siteName) });
      pullWaiting(r);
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
      // As the API: a round moves people only between car parks of its own site.
      if (c.body?.action === 'moveCarPark' && siteOfCarPark(c.body.carParkId, company.carParks) !== roundSite(r, company.carParks)) throw new HttpError(409, 'otherSite', `${c.body.carParkId} is not at the site of this round`);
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
      return prepublishCheck(r, state.requests, (id) => (empById.get(id) ? nameOf(empById.get(id)!) : id), r.result, crews, (id) => homeDoubtOf(empById.get(id)?.home, addressChanges.filter((c) => c.employeeId === id)), now.slice(0, 10));
    },
    'POST /api/rounds/:id/publish': (c) => {
      const r = roundById(c.params.id!);
      if (r.status === 'published') throw new HttpError(409, 'published', 'The round is already published');
      if (r.kind === 'daily') throw new HttpError(409, 'dailyByClock', 'A daily round is published by the clock at its run time');
      const check = prepublishCheck(r, state.requests, (id) => id, r.result, crews);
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
      if (c.user) r.publishedBy = c.user;
      // As the API (10 Dec): the site's next yearly round is drafted as this one is published.
      draftFollowing(r);
      return r;
    },

    'GET /api/offers': () => ({ offers: company.offers, exclusivityGroups: company.exclusivityGroups, savedRules: company.savedRules, versions: versionInfos() }),
    'GET /api/offers/:id': (c) => offerById.get(c.params.id!) ?? notFound(`offer ${c.params.id}`),
    'POST /api/offers': (c) => {
      if (c.body?.id) bad([idProblem(c.body.id, (x) => offerById.has(x))]);
      // T16: the configuration's values (daily round time, release credit) as on every served offer.
      // B1 (Y14), as the API: a tier-based occasional offer comes with a daily policy.
      const d = withDailyPolicy({ ...c.body, id: c.body?.id ?? nid('offer') } as Offer, company.roundPolicies);
      if (d.add) company.roundPolicies = [...company.roundPolicies, d.add];
      const o: Offer = offersWithConfig([d.offer], config(), company.roundPolicies)[0]!;
      company.offers.push(o);
      offerById.set(o.id, o);
      ensureYearly();
      return o;
    },
    'PUT /api/offers/:id': (c) => {
      const i = company.offers.findIndex((o) => o.id === c.params.id);
      if (i < 0) notFound(`offer ${c.params.id}`);
      const cur = company.offers[i]!;
      const daily = withDailyPolicy({ ...c.body, id: cur.id, ...(cur.version ? { version: cur.version } : {}), ...(cur.validFrom ? { validFrom: cur.validFrom } : {}) } as Offer, company.roundPolicies);
      const o: Offer = daily.offer;
      // T7: same rule as the API: terms of an offer with requests change only in a new version.
      const res = editInPlace(cur, offerVersions, o, state.requests.some((r) => r.offerId === cur.id), { now, by: c.user ?? 'desk' });
      if (res.blocked.length) throw new HttpError(409, 'versionNeeded', `This offer has requests: ${res.blocked.join(', ')} can only change in a new version (POST /api/offers/${cur.id}/versions)`);
      if (res.record) putVersion(res.record);
      // B2 (Y15): as the API, the id follows the name until the offer is used.
      const used = state.requests.some((r) => r.offerId === cur.id) || state.grants.some((g) => g.offerId === cur.id) || offerVersions.some((v) => v.offerId === cur.id);
      const newId = renamedOfferId(cur, o, { used, taken: (x) => offerById.has(x), slug: (x) => slugOf(x, 'offer') });
      if (newId) {
        offerById.delete(cur.id);
        o.id = newId;
        company.exclusivityGroups = company.exclusivityGroups.map((g) => (g.offerIds.includes(cur.id) ? { ...g, offerIds: g.offerIds.map((x) => (x === cur.id ? newId : x)) } : g));
        state.rounds = state.rounds.map((r) => (r.offerId === cur.id ? { ...r, offerId: newId } : r));
        const payroll = payrollAfterRename(company.company.config?.payroll, cur.id, newId);
        if (payroll) company.company = { ...company.company, config: { ...company.company.config!, payroll } };
      }
      if (daily.add) company.roundPolicies = [...company.roundPolicies, daily.add];
      company.offers[i] = o;
      offerById.set(o.id, o);
      ensureYearly();
      return o;
    },
    'POST /api/offers/:id/versions': (c) => {
      const cur = offerById.get(c.params.id!) ?? notFound(`offer ${c.params.id}`);
      // U8, as the API: no default first day; optionally current holders pay the new price from a date.
      if (c.body?.validFrom === undefined) throw new HttpError(400, 'badRequest', 'validFrom is required: the first day the version takes new requests');
      const validFrom = c.body.validFrom as string;
      const problem = validFromProblem(validFrom, today());
      if (problem) throw new HttpError(400, 'badRequest', problem);
      const { holders, ...offerBody } = c.body as { holders?: { from?: unknown } };
      const made = makeVersion(cur, offerVersions, { ...offerBody, id: cur.id } as Offer, { validFrom, today: today(), now, by: c.user ?? 'desk' });
      if (!made.changes.length) throw new HttpError(400, 'badRequest', 'Nothing changed from the version in force');
      let changed: ReturnType<typeof holderPriceChanges> = [];
      if (holders !== undefined) {
        const bad = holdersFromProblem(holders?.from, validFrom, today(), made.offer);
        if (bad) throw new HttpError(400, 'badRequest', bad);
        changed = holderPriceChanges(made.offer, state.grants, holders.from as string);
      }
      for (const r of made.put) putVersion(holders !== undefined && r.version === made.offer.version ? { ...r, holdersFrom: holders.from as string, holdersChanged: changed.length } : r);
      if (made.inForce) putOffer(made.offer);
      for (const ch of changed) {
        const i = state.grants.findIndex((g) => g.id === ch.grant.id);
        if (i >= 0) state.grants[i] = ch.grant;
        notifyOne(priceChangeNews(ch.grant.employeeId, made.offer.name, ch.before, ch.after, holders!.from as string, ch.grant.requestId, today()));
      }
      return made.offer;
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
        .filter((e) => !q.get('ids') || q.get('ids')!.split(',').includes(e.id))
        .filter((e) => !q.get('employment') || (q.get('employment') === 'joining' ? !!e.employment?.from && e.employment.from > today() : !!e.employment?.to))
        .map((e) => {
          const r = commuteOf.get(e.id);
          return { id: e.id, name: nameOf(e), siteId: e.siteId, department: e.department, town: e.home.town, quality: e.home.quality, segment: r?.segment ?? null, ptMin: r?.modes.pt?.minutes ?? null, carMin: r?.modes.car?.minutes ?? null, ptCarRatio: ptCarRatioOf(r ?? null), holds: activeGrants(e.id).map((g) => g.kind), ...(e.employment ? { employment: e.employment } : {}), contact: contactOf(e) };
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
      return { employee: e, commutes: r ? [r] : [], grants: state.grants.filter((g) => g.employeeId === e.id), requests: state.requests.filter((q) => q.employeeId === e.id), addressChanges: addressChanges.filter((a) => a.employeeId === e.id) };
    },
    'POST /api/employees/upload': (c) => {
      const lines = String(c.body?.csv ?? '').trim().split(/\r?\n/);
      const head = (lines[0] ?? '').split(/[;,]/);
      const mapping = c.body?.mapping ?? Object.fromEntries(head.map((h) => [h, 'ignore']));
      // B2 (Y16): the same mapping and duplicate checks as the API.
      const errors = [{ line: 0, message: 'Mock mode: upload is checked, not stored. The parking API (W3) stores it.' }, ...mappingProblems(mapping).map((d) => ({ line: 1, message: `${d.headers.join(' and ')} are both mapped to ${d.column}: map one of them to another field or Ignore` }))];
      const at = (row: string[], col: string) => {
        const i = head.findIndex((h) => mapping[h] === col);
        return i < 0 ? '' : (row[i] ?? '').trim();
      };
      const warnings = uploadWarnings(
        lines.slice(1).map((l, i) => {
          const row = l.split(/[;,]/);
          return { line: i + 2, id: at(row, 'id'), email: at(row, 'email'), plate: at(row, 'plate') };
        }),
        employees.map((e) => ({ id: e.id, email: e.email, plates: (e.vehicles ?? []).map((v) => v.plate) })),
      );
      return { rows: Math.max(0, lines.length - 1), added: 0, updated: 0, geocoded: { exact: 0, street: 0, locality: 0, failed: 0 }, errors, mapping, ...(warnings.length ? { warnings } : {}) };
    },
    // Mock mode stores no upload: nothing is ever left to compute.
    'GET /api/data-jobs': () => ({ addresses: { left: 0, done: 0, failed: 0 }, commutes: { left: 0, done: 0, failed: 0 }, trips: { left: 0, done: 0, failed: 0, offline: true }, busy: false }),
    // T13: the same leaver effects as the API (engine/employment.ts). Mock mode hands freed spaces on
    // only through the daily rounds' free count: the waitlist promotion runs in the parking API.
    // B5 (Q2): HR's staff record, as the API.
    'PUT /api/employees/:id/record': (c) => {
      const e = empById.get(c.params.id!) ?? notFound(`employee ${c.params.id}`);
      const b = c.body as StaffRecordBody;
      const problems = staffRecordProblems(b);
      if (problems.length) throw new HttpError(400, 'badRequest', problems.join('; '));
      const next = withStaffRecord(e, b);
      e.contractPct = next.contractPct;
      if (next.employment) e.employment = next.employment;
      else delete e.employment;
      return { employeeId: e.id, contractPct: e.contractPct, ...(e.employment ? { employment: e.employment } : {}) };
    },
    'POST /api/employees/:id/leave': (c) => {
      const e = empById.get(c.params.id!) ?? notFound(`employee ${c.params.id}`);
      const lastDay = String(c.body?.lastDay ?? '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(lastDay)) throw new HttpError(400, 'badRequest', 'lastDay is a date, YYYY-MM-DD');
      const dryRun = !!c.body?.dryRun;
      const next = { ...e, employment: { ...e.employment, to: lastDay } };
      const fx = leaverEffects(next, { grants: state.grants, requests: state.requests, bookings: state.bookings, crews }, now, today(), 'system', config().carpool);
      if (!dryRun) {
        e.employment = next.employment;
        const put = <T extends { id: string }>(list: T[], items: T[]) => items.forEach((x) => list.splice(list.findIndex((y) => y.id === x.id), 1, x));
        put(state.grants, fx.grants);
        put(state.requests, fx.requests);
        put(state.bookings, fx.bookings);
        put(crews, fx.crews);
      }
      return {
        employeeId: e.id,
        lastDay,
        dryRun,
        grantsEnded: fx.grants.map((g) => ({ grantId: g.id, offerId: g.offerId, kind: g.kind, endedOn: g.endedOn! })),
        requestsClosed: fx.closed,
        requestsShortened: fx.shortened,
        bookingsCancelled: fx.bookings.length,
        freed: fx.freed.map((f) => ({ carParkId: f.carParkId, ...(f.from ? { from: f.from } : {}), ...(f.date ? { date: f.date } : {}) })),
        promoted: [],
        // U2 + B6 (Y8): as the API, each grant and request named, with what a subsidy still pays.
        named: [
          ...fx.grants
            .filter((g) => g.employeeId === e.id)
            .map((g) => {
              const neverRuns = g.endedOn! < g.from;
              const pay = neverRuns ? undefined : subsidyPayOf(g, offerOf(g), today());
              return { kind: 'grant' as const, id: g.id, offerName: offerOf(g).name, from: g.from, to: g.to, change: neverRuns ? ('neverRuns' as const) : ('ends' as const), ...(neverRuns ? {} : { on: g.endedOn! }), ...(pay ? { pay: { rateChf: pay.rateChf, per: pay.per, heldChf: pay.heldChf } } : {}) };
            }),
          ...[...fx.closed.map((id) => [id, 'closed'] as const), ...fx.shortened.map((id) => [id, 'shortened'] as const)].flatMap(([id, change]) => {
            const r = state.requests.find((x) => x.id === id);
            if (!r) return [];
            return [{ kind: 'request' as const, id, offerName: offerOf(r).name, ...(r.period ? { from: r.period.from, to: r.period.to } : r.dates?.length ? { from: r.dates[0]!, to: r.dates.at(-1)! } : {}), change, ...(change === 'shortened' ? { on: lastDay } : {}) }];
          }),
        ],
        ...(() => {
          const wc = workCalendar(config(), e.siteId);
          return wc.isWorkingDay(lastDay) ? {} : { notWorkingDay: { why: wc.isHoliday(lastDay) ? ('holiday' as const) : ('weekend' as const), workingDayBefore: wc.previous(lastDay) } };
        })(),
      };
    },
    'GET /api/geocode/queue': () => {
      // AG4: every home not confirmed and not a clean house match, as the API.
      const order = { failed: 0, locality: 1, street: 2, exact: 3 } as const;
      return employees
        .filter((e) => homeToCheck(e.home))
        .map((e) => {
          const ask = openAsk(addressAsks, e.id);
          // Run 5 C-02: as the API, the last answered ask when none is open.
          const ans = ask ? undefined : addressAsks.filter((a) => a.employeeId === e.id && a.status === 'answered').sort((a, b) => (a.answeredAt ?? '').localeCompare(b.answeredAt ?? '')).at(-1);
          return {
            ...(ans ? { answered: { id: ans.id, createdAt: ans.createdAt, ...(ans.answeredAt ? { answeredAt: ans.answeredAt } : {}), ...(ans.answer ? { answer: ans.answer } : {}) } } : {}), employeeId: e.id, name: nameOf(e), siteId: e.siteId, address: [e.home.address, `${e.home.postcode} ${e.home.town}`.trim()].filter(Boolean).join(', '), matched: e.home.quality === 'failed' ? null : e.home.quality === 'locality' ? `${e.home.postcode} ${e.home.town}`.trim() : homeLine(e.home), quality: e.home.quality, ...(e.home.location ? { location: e.home.location } : {}), ...(e.home.doubts?.length ? { doubts: e.home.doubts } : {}), ...(e.home.farFromTownKm ? { farFromTownKm: e.home.farFromTownKm } : {}), ...(ask ? { ask: { id: ask.id, createdAt: ask.createdAt, dueOn: ask.dueOn } } : {}) };
        })
        .sort((a, b) => order[a.quality] - order[b.quality] || a.employeeId.localeCompare(b.employeeId));
    },
    'PUT /api/employees/:id/location': (c) => {
      const e = empById.get(c.params.id!) ?? notFound(`employee ${c.params.id}`);
      const before = clone(e.home);
      const { doubts: _d, farFromTownKm: _far, ...was } = e.home;
      e.home = { ...was, ...(c.body.address ?? {}), location: c.body.location, quality: 'exact', geocoder: 'desk', confirmed: { by: 'desk', at: now, userId: c.user ?? 'desk' } };
      const affects = moved(e, c.user ?? 'desk');
      pinFixRecord(e, before, affects, c.user ?? 'desk');
      const r = commuteOf.get(e.id);
      return { employee: e, commutes: r ? [r] : [], grants: state.grants.filter((g) => g.employeeId === e.id), requests: state.requests.filter((q) => q.employeeId === e.id), addressChanges: addressChanges.filter((a) => a.employeeId === e.id) };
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

    // P6: closures with dates (rules in contract/closures.ts, shared with the API).
    'GET /api/closures': (c) => {
      deskOrThrow(c, false);
      return closureRun(() => closureApi.list(c.query.get('carParkId')));
    },
    // F5: fleet desk (A15, A16).
    // A4: the mock's audit log is the demo history (A6), chained once in the browser; the mock
    // logs nothing live (the API does). Same queries and views as the API (contract/auditQuery.ts).
    'GET /api/audit/status': async (c) => {
      deskOrThrow(c, false);
      return mockAuditStatus();
    },
    'POST /api/audit/verify': async (c) => {
      deskOrThrow(c, false);
      return mockAuditStatus();
    },
    'GET /api/audit': async (c) => {
      deskOrThrow(c, false);
      const q = auditQueryOf(Object.fromEntries(Object.entries(c.query).map(([k, v]) => [k, v == null ? undefined : String(v)])));
      const lines = await mockAuditLines();
      return auditPageOf(auditFind(lines, q), q, mockAuditNames, await mockAuditStatus());
    },
    'GET /api/audit/people/:id': async (c) => {
      deskOrThrow(c, false);
      const e = empById.get(c.params.id!);
      if (!e) throw new HttpError(404, 'notFound', `employee ${c.params.id}`);
      const lines = await mockAuditLines();
      return auditPersonOf(e.id, nameOf(e), auditFind(lines, { person: e.id, limit: Number.MAX_SAFE_INTEGER }), mockAuditNames, retentionMonths('access', config()));
    },
    'GET /api/audit/history/:kind/:id': async (c) => {
      deskOrThrow(c, false);
      const d = company.deskUsers.find((u) => u.id === c.user)!;
      const kind = c.params.kind as AuditSubjectKind;
      if (!canSeeHistory(d.role, kind)) throw new HttpError(403, 'notForRole', `Not for the ${d.role} role: history of ${kind}`);
      const lines = await mockAuditLines();
      const items = historySubjects(kind, c.params.id!, {
        requestOfGrant: (id) => state.grants.find((g) => g.id === id)?.requestId,
        grantsOfRequest: (id) => state.grants.filter((g) => g.requestId === id).map((g) => g.id),
      });
      return auditHistoryOf(kind, c.params.id!, mergeLines(items.map((subject) => auditFind(lines, { streams: ['changes'], subject, limit: Number.MAX_SAFE_INTEGER }))), mockAuditNames);
    },
    'GET /api/audit/alerts': async (c) => {
      deskOrThrow(c, false);
      const st = c.query.get('state');
      const all = await mockAlerts();
      return st === 'open' || st === 'closed' ? all.filter((a) => a.state === st) : all;
    },
    'POST /api/audit/alerts/:id/close': async (c) => {
      deskOrThrow(c, 'audit');
      const by = c.user!;
      const alert = (await mockAlerts()).find((a) => a.id === c.params.id);
      if (!alert) throw new HttpError(404, 'notFound', `alert ${c.params.id}`);
      if (alert.state === 'closed') throw new HttpError(409, 'alreadyClosed', 'This alert is already closed');
      const n = (c.body as { note?: unknown } | undefined)?.note;
      const note = typeof n === 'string' && n.trim() ? n.trim().slice(0, 2000) : undefined;
      const closed = { closedBy: by, closedAt: now, ...(note ? { note } : {}) };
      mockAlertCloses.set(alert.id, closed);
      return { ...alert, state: 'closed' as const, ...closed };
    },
    'POST /api/audit/people/:id/erase': async (c) => {
      deskOrThrow(c, 'audit');
      // Q11: the reason is checked in handle() (reasonRequired).
      // As the API: the person's values taken out of their lines, in place (same place and hash).
      const lines = await mockAuditLines();
      const id = c.params.id!;
      const at = new Date(now).toISOString();
      const mine = new Set(auditFind(lines, { person: id, limit: Number.MAX_SAFE_INTEGER }).filter((l) => !l.redacted?.fields.includes('body')).map((l) => l.id));
      for (let i = 0; i < lines.length; i++) if (mine.has(lines[i]!.id)) lines[i] = redactForErasure(lines[i]!, id, at);
      return { employeeId: id, lines: mine.size, at: now };
    },
    'POST /api/audit/export': async (c) => {
      deskOrThrow(c, false);
      const b = c.body as AuditExportBody;
      const problem = auditExportProblem(b);
      if (problem === 'reason') throw new HttpError(400, 'reasonRequired', 'A reason is required to export the audit log');
      if (problem) throw new HttpError(400, 'badRequest', problem);
      const lines = auditFind(await mockAuditLines(), { ...(b.streams?.length ? { streams: b.streams } : {}), from: b.from, to: b.to, ...(b.actorId ? { actor: b.actorId } : {}), ...(b.employeeId ? { person: b.employeeId } : {}), ...(b.subject ? { subject: b.subject } : {}), limit: Number.MAX_SAFE_INTEGER });
      const before = AUDIT_STREAM_LIST.flatMap((stream) => {
        const first = lines.filter((l) => l.stream === stream).reduce<AuditEvent | null>((m, l) => (!m || l.seq < m.seq ? l : m), null);
        return first ? [{ stream, seq: first.seq - 1, hash: first.prev }] : [];
      });
      // As the API: a start point only for a whole slice (filtered by who or whom, lines are not consecutive).
      const whole = !b.actorId && !b.employeeId && !b.subject;
      const named: Record<string, string> = {};
      for (const l of lines) for (const id of [l.actor.id, ...l.subjects.map((x) => (x.kind === 'deskUser' ? x.id : x.employeeId)), l.onBehalfOf, l.viewAs]) {
        const n = id && (mockAuditNames.desk(id) ?? mockAuditNames.person(id));
        if (id && n) named[id] = n;
      }
      return { ...auditExportOf(company.company.id, b, lines, whole ? before : [], []), names: named };
    },
    // F8: fleet and travel report (A18), Scope 3 category 6.
    'GET /api/reports/fleet': (c) => {
      deskOrThrow(c, false);
      return fleetRun(() => fleetReportOf(fleetReportStore, { from: c.query.get('from'), to: c.query.get('to'), siteId: c.query.get('siteId') }));
    },
    'GET /api/exports/scope3-cat6.xlsx': (c) => {
      deskOrThrow(c, false);
      const x = fleetRun(() => scope3Cat6Of(fleetReportStore, { year: c.query.get('year') }));
      return scope3Cat6Workbook(viewerOf(c) ? withoutPeople(x.foot) : x.foot, x.lines, { year: x.year, generatedAt: now, company: company.company.name, policy: x.policy, siteName: x.siteName });
    },
    'GET /api/fleet/calendar': (c) => {
      deskOrThrow(c, false);
      const q = c.query;
      return fleetRun(() => fleetDesk.calendar({ ...(q.get('siteId') ? { siteId: q.get('siteId')! } : {}), ...(q.get('kind') ? { kind: q.get('kind')! } : {}), ...(q.get('from') ? { from: q.get('from')! } : {}), ...(q.get('to') ? { to: q.get('to')! } : {}) }));
    },
    'GET /api/fleet/vehicles': (c) => {
      deskOrThrow(c, false);
      return fleetDesk.vehicleRows(c.query.get('siteId') ? { siteId: c.query.get('siteId')! } : {});
    },
    'GET /api/fleet/overview': (c) => {
      deskOrThrow(c, false);
      return fleetDesk.overview(c.query.get('siteId') ? { siteId: c.query.get('siteId')! } : {});
    },
    'POST /api/fleet/vehicles': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.createVehicle(c.body as FleetVehicleBody));
    },
    'GET /api/fleet/vehicles/:id': (c) => {
      deskOrThrow(c, false);
      return fleetRun(() => fleetDesk.vehicleDetail(c.params.id!));
    },
    'PUT /api/fleet/vehicles/:id': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.updateVehicle(c.params.id!, c.body as FleetVehicleBody));
    },
    'DELETE /api/fleet/vehicles/:id': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.deleteVehicle(c.params.id!));
    },
    'POST /api/fleet/vehicles/:id/damage': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.deskDamage(c.params.id!, c.body as DamageBody, c.user ?? undefined));
    },
    'PUT /api/fleet/damage/:id': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.correctDamage(c.params.id!, c.body as DamageCorrectBody, c.user!));
    },
    'GET /api/fleet/blocks': (c) => {
      deskOrThrow(c, false);
      return fleetDesk.listBlocks(c.query.get('vehicleId') ? { vehicleId: c.query.get('vehicleId')! } : {});
    },
    'POST /api/fleet/blocks/impact': (c) => {
      deskOrThrow(c, false);
      return fleetRun(() => fleetDesk.impact(c.body as BlockBody, c.query.get('id') ?? undefined));
    },
    'POST /api/fleet/blocks': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.createBlock(c.body as BlockBody, c.user!));
    },
    'PUT /api/fleet/blocks/:id': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.updateBlock(c.params.id!, c.body as BlockBody, c.user!));
    },
    'DELETE /api/fleet/blocks/:id': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.cancelBlock(c.params.id!));
    },
    'POST /api/fleet/bookings': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.book(c.body as DeskFleetBookingBody, c.user!));
    },
    'PUT /api/fleet/bookings/:id': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.change(c.params.id!, c.body as DeskFleetBookingChange, c.user!));
    },
    'POST /api/fleet/bookings/:id/check': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.checkReturn(c.params.id!, c.body as ReturnCheckBody, c.user!));
    },
    'DELETE /api/fleet/bookings/:id': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.cancel(c.params.id!, c.user!));
    },
    // Y10: driving licences, with the API's rules (contract/licences.ts).
    'GET /api/fleet/licences': (c) => {
      deskOrThrow(c, false);
      return licenceList(employees, today(), { config: config(), now, bookings: fleet.bookings, vehicles: fleet.vehicles });
    },
    'PUT /api/fleet/licences/:employeeId': (c) => {
      deskOrThrow(c, 'fleet');
      const e = empById.get(c.params.employeeId!) ?? notFound(`employee ${c.params.employeeId}`);
      const p = licenceBodyProblem(c.body);
      if (p) throw new HttpError(400, 'badRequest', p);
      e.licence = licenceFrom(c.body as LicenceBody, c.user!, now);
      return licenceRowOf(e, today(), licenceCheckPolicyOf(config()).recheckMonths)!;
    },
    'DELETE /api/fleet/licences/:employeeId': (c) => {
      deskOrThrow(c, 'fleet');
      const e = empById.get(c.params.employeeId!) ?? notFound(`employee ${c.params.employeeId}`);
      const removed = !!e.licence;
      delete e.licence;
      return { employeeId: e.id, removed };
    },
    'POST /api/fleet/damage/:id/decide': (c) => {
      deskOrThrow(c, true);
      return fleetRun(() => fleetDesk.decideDamage(c.params.id!, c.body as DamageDecideBody, c.user!));
    },
    // F9: the travel policy preview over the demo trips, with the API's rules.
    'POST /api/travel/policy/preview': (c) => {
      deskOrThrow(c, false);
      try {
        return policyPreview(c.body as PolicyPreviewBody, {
          trips: () => fleet.trips,
          employee: (id) => {
            const e = empById.get(id);
            const pass = fx.fleet?.passes?.[id];
            return e ? { ...e, ...(pass ? { ptPass: pass } : {}) } : undefined;
          },
          config,
        });
      } catch (e) {
        if (e instanceof TravelPolicyError) throw new HttpError(e.status, e.status === 404 ? 'notFound' : 'badRequest', e.message);
        throw e;
      }
    },
    'POST /api/closures/impact': (c) => {
      deskOrThrow(c, false);
      return closureRun(() => closureApi.impact(c.body as ClosureBody, c.query.get('id') ?? undefined));
    },
    'POST /api/closures': (c) => {
      deskOrThrow(c, true);
      return closureRun(() => closureApi.create(c.body as ClosureBody, c.user!));
    },
    'PUT /api/closures/:id': (c) => {
      deskOrThrow(c, true);
      return closureRun(() => closureApi.update(c.params.id!, c.body as ClosureBody, c.user!));
    },
    'DELETE /api/closures/:id': (c) => {
      deskOrThrow(c, true);
      return closureRun(() => closureApi.cancel(c.params.id!));
    },

    'GET /api/occupancy': (c) => {
      const cp = c.query.get('carParkId') ?? carParkFor();
      const from = c.query.get('from') ?? today();
      const to = c.query.get('to') ?? addDays(from, 4);
      return { carParkId: cp, from, to, cells: occupancyCells(cp, from, to), asks: dayAsksOf(state.requests, cp, from, to) };
    },
    'GET /api/occupancy/gate': (c) => {
      const cp = c.query.get('carParkId') ?? carParkFor();
      const date = c.query.get('date') ?? today();
      return { carParkId: cp, date, rows: gateRows(cp, date).map(({ arrival: _a, leaves: _l, ...r }) => r) };
    },

    'GET /api/finance': (c) => {
      const month = c.query.get('month') ?? today().slice(0, 7);
      const lines = financeLines(month);
      const net = lines.reduce((a, l) => a + l.month, 0);
      // G7: parking net, pool vehicles and travel claims per cost centre, from the same ledger as the API.
      const ctx = occCtx();
      const ledgerMonths = Array.from({ length: Number(month.slice(5, 7)) }, (_, i) => `${month.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`);
      const ledgerMap = new Map(ledgerMonths.map((m) => [m, ledgerForMonth(m, ctx, employees)]));
      const cc = financeByCostCentre(ledgerMap, month, modulesOf(config()).fleet ? fleetReportStore : null);
      const kinds: [string, (g: Grant) => boolean][] = [
        ['Yearly space (car)', (g) => g.kind === 'permit'],
        ['PT subsidy', (g) => g.offerId === idOf('ptSubsidy')],
        ['Carpool space', (g) => g.kind === 'carpoolPermit'],
        ['Bike subsidy (3 years)', (g) => g.offerId === 'bike-subsidy'],
        ['Mobility budget', (g) => g.kind === 'budget'],
      ];
      return {
        year: Number(month.slice(0, 4)),
        month,
        lines,
        net: { month: net, yearToDate: Math.round(net * 11.2) },
        ...cc,
        byMonth: Array.from({ length: 12 }, (_, i) => {
          const m = `${month.slice(0, 4)}-${String(i + 1).padStart(2, '0')}`;
          const ls = financeLines(m);
          return { month: m, revenue: ls.filter((l) => l.month > 0).reduce((a, l) => a + l.month, 0), cost: ls.filter((l) => l.month < 0).reduce((a, l) => a + l.month, 0) };
        }),
        holders: kinds.map(([kind, f]) => ({ kind, count: state.grants.filter((g) => f(g) && (g.endedOn ?? g.to) >= today()).length, changeYear: 0 })),
        // As the API: fees, charges and credits per car park, year to date.
        ...(modulesOf(config()).parking ? { byCarPark: revenueByCarPark({ lines: ledgerMonths.flatMap((m) => ledgerMap.get(m)!), carParks: company.carParks, pools: company.pools, grants: state.grants, bookings: state.bookings, releases: state.releases, closures: ctx.closures, on: lastOfMonth(month) < today() ? lastOfMonth(month) : today() }) } : {}),
      };
    },
    'POST /api/finance/whatif': (c) => {
      const lost = c.body?.spacesPct ? Math.round((240 * -c.body.spacesPct) / 100) : 0;
      // B8 (Y9), as the API: the permit holders a new price hits, per car park.
      const price = c.body?.permitPriceChf;
      // Run 5 F-02, as the API: a change in CHF added to each holder's own price.
      const step = price === undefined ? c.body?.permitPriceChangeChf : undefined;
      const permits = state.grants.filter((g) => g.kind === 'permit' && grantRunsOn(g, today()));
      const by = new Map<string, { holders: number; change: number }>();
      if (price !== undefined || step !== undefined) for (const g of permits) {
        const d = step !== undefined ? Math.max(0, (g.priceChf ?? 0) + step) - (g.priceChf ?? 0) : price! - (g.priceChf ?? 0);
        if (!g.carParkId || Math.abs(d) < 0.005) continue;
        const x = by.get(g.carParkId) ?? { holders: 0, change: 0 };
        x.holders += 1;
        x.change += d;
        by.set(g.carParkId, x);
      }
      const revenue = -lost * 1320 + [...by.values()].reduce((a, x) => a + x.change * 12, 0);
      return { permitsLost: Math.max(0, lost), permitsGained: Math.max(0, -lost), revenueChangeChf: Math.round(revenue * 100) / 100, costChangeChf: 0, co2ChangeT: -Math.round(lost * 1.1 * 10) / 10, people: [], ...(price !== undefined || step !== undefined ? { priceHolders: [...by].map(([carParkId, x]) => ({ carParkId, holders: x.holders, monthlyChangeChf: Math.round((x.change / x.holders) * 100) / 100 })) } : {}) };
    },
    'GET /api/exports/payroll.csv': (c) => {
      const month = c.query.get('month') ?? today().slice(0, 7);
      const rows = ['month;employeeId;costCentre;permitFee;occasionalFee;releaseCredit;subsidies;net'];
      for (const r of payrollRows(month)) rows.push([r.month, r.employeeId, r.costCentre, r.permitFee, r.occasionalFee, r.releaseCredit, r.subsidies, r.net].join(';'));
      return rows.join('\n') + '\n';
    },
    'GET /api/exports/payroll.xlsx': (c) => {
      const month = c.query.get('month') ?? today().slice(0, 7);
      // P7, as the API: ?layout= adds the wage lines in the payroll system's layout; ?changesOnly=true keeps people with a change.
      const layoutQ = c.query.get('layout') as PayrollLayout | null;
      const changesOnly = c.query.get('changesOnly') === 'true';
      if (layoutQ && !['generic', 'abacus', 'sap', 'swissSalary'].includes(layoutQ)) bad(['layout is one of generic, abacus, sap, swissSalary']);
      const inp = layoutQ || changesOnly ? payrollInputs() : null;
      const wage = inp ? wageLinesOf(month, inp, changesOnly) : null;
      const rows = payrollRows(month).filter((r) => !wage || !changesOnly || wage.changed.has(r.employeeId));
      return payrollWorkbook(rows, {
        month,
        generatedAt: now,
        company: company.company.name,
        mock: true,
        ...(wage && inp ? { wage: { lines: wage.lines, layout: layoutQ ?? config().payroll?.layout ?? 'generic', changesOnly, status: payrollMonthOf(month, inp).status } } : {}),
      });
    },
    'GET /api/exports/access.csv': (c) => {
      const cp = c.query.get('carParkId') ?? carParkFor();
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
    'POST /api/desk/carpool/nudge': (c) => {
      // As the API (deskWrite): the mobility desk only; HR and finance read.
      const d = company.deskUsers.find((u) => u.id === c.user);
      if (!d) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
      if (d.readOnly) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      return nudgeCorridor(
        {
          now,
          corridors: (siteId) => {
            if (!company.sites.some((s) => s.id === siteId)) throw new HttpError(404, 'notFound', `site ${siteId} not found`);
            return insightsView(siteId, insightsInput()).carpool;
          },
          employee: (id) => empById.get(id),
          putEmployee: (e) => carpoolPutEmployee(e),
          fail: (status, code, message) => {
            throw new HttpError(status, code, message);
          },
        },
        c.body,
        d.id,
      );
    },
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
      const rule = { id, name, condition: finderCondition(fid, optionsForConfig(config())), finderId: fid };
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
    // G1-G3: the climate report (cat. 6 + 7, pool vehicles as Scope 1/2).
    'GET /api/reports/climate': (c) => {
      deskOrThrow(c, false);
      return fleetRun(() => climateOf(insightsInput(), fleetReportStore, { year: c.query.get('year'), siteId: c.query.get('siteId'), department: c.query.get('department') }));
    },
    'GET /api/exports/climate.xlsx': (c) => {
      deskOrThrow(c, false);
      const siteId = c.query.get('siteId') || undefined;
      const year = fleetRun(() => climateYear({ year: c.query.get('year') }, today()));
      const v = fleetRun(() => climateOf(insightsInput(), fleetReportStore, { year, siteId: siteId ?? null }));
      const data = buildReportData({ insights: insightsInput(), company: company.company, sites: company.sites, carParks: company.carParks, pools: company.pools, year, today: today(), parking: null, ...(siteId ? { siteId } : {}) });
      const foot = travelFootprints(fleetReportStore, year, siteId ? { siteId } : {});
      // Q4: the viewer role reads the report without people: no employee id on the trip lines.
      return climateWorkbook(data, v, viewerOf(c) ? withoutPeople(foot) : foot, { generatedAt: now });
    },
    'GET /api/exports/parking-costs.pdf': () => {
      throw new HttpError(501, 'notInMock', 'The PDF report is made by the parking API: turn mock mode off (?mock=0).');
    },
    // U0/U2/U3 (reports review): the same builders as the API, over the mock state.
    'GET /api/reports/parking-use': (c) => {
      deskOrThrow(c, false);
      return parkingUseOf(c);
    },
    'GET /api/exports/parking-use.xlsx': (c) => {
      deskOrThrow(c, false);
      const v = parkingUseOf(c);
      return parkingUseWorkbook(v, { company: company.company.name, generatedAt: now, ...(v.siteId ? { siteName: company.sites.find((x) => x.id === v.siteId)?.name ?? v.siteId } : {}) });
    },
    'GET /api/rounds/years': (c) => {
      deskOrThrow(c, false);
      return roundYears({ rounds: state.rounds, requests: state.requests, today: today(), siteId: c.query.get('siteId') || undefined, siteOf: new Map(employees.map((e) => [e.id, e.siteId])) });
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
        const visitors = state.bookings.filter((b) => b.employeeId === e.id && b.date === d && b.status === 'granted' && b.visitor && b.visitor !== 'visitor').map((b) => ({ name: b.visitor!, carParkId: b.carParkId, ...(b.arrival ? { arrival: b.arrival } : {}), ...(b.arrivedAt ? { arrivedAt: b.arrivedAt } : {}) }));
        days.push({ date: d, holding, trip: shown, chips, ...(visitors.length ? { visitors } : {}), actions: holding.kind === 'released' && holding.away ? ['cancelBooking'] : holding.kind === 'space' ? ['release'] : holding.kind === 'released' ? (state.releases.find((x) => x.id === holding.releaseId)?.rebookedBy ? ['book'] : ['undoRelease', 'book']) : holding.kind === 'booking' || holding.kind === 'requested' || holding.kind === 'waitlisted' ? ['cancelBooking'] : ['book'] });
        d = nextWorkingDay(d);
      }
      const site = company.sites.find((s) => s.id === e.siteId)!;
      const msgs = [...msgCounts('employee', state.requests.filter((x) => x.employeeId === e.id)).entries()];
      // B1 (QW4), as the API: the open yearly request and a joiner's first days.
      const yearlyAsk = yearlyAskOf(seenBy(e.id), company.offers, state.rounds, now.slice(0, 10));
      const start = e.employment?.from && e.employment.from > today() ? e.employment.from : today();
      const dayOffer = company.offers.find((o) => o.type === 'occasional' && o.active && offerAtSite(o, e.siteId, company.carParks));
      const firstDays = firstDaysOf({ employment: e.employment, today: today(), hasSpace: activeGrants(e.id, start).some((g) => (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.crewRole !== 'passenger'), ...(dayOffer ? { dayOffer } : {}), ...(yearlyAsk ? { yearlyRequestId: yearlyAsk.requestId } : {}) });
      return { ...(yearlyAsk ? { yearlyAsk } : {}), ...(firstDays ? { firstDays } : {}), news: homeNews(notifications, e.id), unreadMessages: msgs.reduce((n, [, m]) => n + m.unread, 0), waitingOnMe: msgs.filter(([, m]) => m.waitingOn === 'employee').map(([id]) => id), employee: { id: e.id, firstName: e.firstName, siteId: e.siteId, ...(e.employment ? { employment: e.employment } : {}) }, arriveBy: r?.arrivalWindow.to ?? site.arrivalWindow.to, days, tripsToClaim: claimApi.toClaimCount(e.id) };
    },
    'GET /api/me/commute': async (c) => {
      const e = me(c);
      const r = commuteOf.get(e.id) ?? null;
      const pf = e.persona ? await fx.pareto(e.persona) : null;
      const pareto = pf ? { ...withTripSpans(pf.result), fetchedAt: pf.generatedAt, source: 'saved' as const } : null;
      const ptSub = offerOfType(company.offers, 'ptSubsidy')?.subsidy;
      const pass = r?.modes.pt?.yearlyChf ?? 0;
      const sub = Math.min(ptSub?.capChf ?? Number.POSITIVE_INFINITY, Math.round((pass * (ptSub?.pct ?? 0)) / 100));
      return {
        employee: { id: e.id, home: e.home, siteId: e.siteId, firstName: e.firstName, lastName: e.lastName },
        record: r,
        pareto,
        current: holdsPermit(e.id) ? 'car' : activeGrants(e.id).some((g) => g.offerId === idOf('ptSubsidy')) ? 'pt' : null,
        effects: r ? [{ offerId: idOf('ptSubsidy'), sentence: L(`With the PT subsidy your pass costs ${fmtChf(pass - sub)} a year instead of ${fmtChf(pass)}.`, `Avec la subvention TP, votre abonnement coûte ${fmtChf(pass - sub)} par an au lieu de ${fmtChf(pass)}.`, `Mit dem ÖV-Beitrag kostet Ihr Abo ${fmtChf(pass - sub)} pro Jahr statt ${fmtChf(pass)}.`, `Con il contributo TP il suo abbonamento costa ${fmtChf(pass - sub)} all’anno invece di ${fmtChf(pass)}.`), yearlyChfBefore: pass, yearlyChfAfter: pass - sub }] : [],
      };
    },
    'GET /api/me/offers': (c) => {
      const e = me(c);
      // As the API (B4): a passenger's grant is not the carpool permit.
      // B3 (Y1), as the API: only a benefit for a period is "held"; day offers can be asked again.
      const held = new Set(activeGrants(e.id).filter((g) => g.crewRole !== 'passenger' && isPeriodGrant(g)).map((g) => g.offerId));
      const heldDays = heldDaysOf(state.bookings.filter((b) => b.employeeId === e.id), state.requests.filter((r) => r.employeeId === e.id), today());
      const asked = new Set(state.requests.filter((r) => r.employeeId === e.id && ['submitted', 'needsCheck', 'waitlisted'].includes(r.status)).map((r) => r.offerId));
      const group = company.exclusivityGroups[0]!;
      // As the API: offers of the person's site, with that site's car parks only.
      return company.offers.filter((o) => o.active && offerAtSite(o, e.siteId, company.carParks)).map((o) => offerForSite(o, e.siteId, company.carParks)).map((o): MyOffer => {
        // As the API: the motorbike day ticket is open to all, the form asks for the plate.
        const ok = eligible(o, e);
        // JM task 2, as the API: a request type (taxi, new place…) can be asked again while one is open.
        const status = held.has(o.id) ? 'held' : asked.has(o.id) && !REQUEST_TYPES.includes(o.type) ? 'requested' : ok ? 'eligible' : 'notEligible';
        const earliest = nextWorkingDay(today());
        const givesUp = group.offerIds.includes(o.id)
          ? group.offerIds
              .filter((x) => x !== o.id && held.has(x))
              .map((x) => {
                const g = activeGrants(e.id).find((y) => y.offerId === x);
                return { offerId: x, sentence: L(`You give up: ${offerById.get(x)!.name.en}`, `Vous renoncez à : ${offerById.get(x)!.name.fr}`, `Sie verzichten auf: ${offerById.get(x)!.name.de ?? offerById.get(x)!.name.fr}`, `Rinuncia a: ${offerById.get(x)!.name.it ?? offerById.get(x)!.name.fr}`), offerName: offerById.get(x)!.name, ...(g ? { grantId: g.id, endsOn: addDays(earliest, -1) } : {}) };
              })
          : [];
        const surveyRequired = surveyFirst(o, config(), weekCurrent(state.survey, e.id, today()));
        const window = offerWindow(o, today(), siteRound(o, e.siteId));
        // Y7: the same condition lines as the API (the engine's words and rule subject).
        const checks = ruleChecksFor(o.eligibility, subjectFor({ employee: e, commute: commuteOf.get(e.id) ?? null, grants: activeGrants(e.id), offers: company.offers, config: config(), requests: state.requests.filter((r) => r.employeeId === e.id) }));
        return { offer: o, status, checks, reasons: ok ? [] : checks.some((k) => !k.met) ? checks.filter((k) => !k.met).map(checkSentence) : [L('You do not meet the rules of this offer.', 'Vous ne remplissez pas les règles de cette offre.', 'Sie erfüllen die Regeln dieses Angebots nicht.', 'Non soddisfa le regole di questa offerta.')], givesUp, ...(window ? { window } : {}), ...(surveyRequired ? { surveyRequired } : {}), ...(givesUp.length ? { earliestStart: earliest } : {}), ...(heldDays.get(o.id)?.length ? { heldDays: heldDays.get(o.id) } : {}), ...(status === 'held' && o.subsidy?.everyYears ? (() => { const last = activeGrants(e.id).filter((g) => g.offerId === o.id).map((g) => g.endedOn ?? g.to).sort().pop(); return last ? { nextFrom: addDays(last, 1) } : {}; })() : {}), ...(o.type === 'ptSubsidy' && ptSubsidyAmount(o, commuteOf.get(e.id)?.modes.pt?.yearlyChf) ? { yearlyChf: ptSubsidyAmount(o, commuteOf.get(e.id)?.modes.pt?.yearlyChf)! } : {}) };
      });
    },
    'POST /api/me/requests': (c) => {
      const e = me(c);
      const o = offerById.get(c.body.offerId) ?? notFound(`offer ${c.body.offerId}`);
      // JM task 2, as the API: a work day books a day of the car park's day offer; a new place, a taxi or another request goes to the desk.
      if (REQUEST_TYPES.includes(o.type)) {
        if (o.siteIds.length && !o.siteIds.includes(e.siteId)) throw new HttpError(409, 'otherSite', 'This offer is not for your site');
        if (o.type === 'workDay') {
          const w = checkWorkDay(c.body.work, (id) => fleet.trips.some((t) => t.id === id && t.employeeId === e.id));
          if ('bad' in w) throw new HttpError(400, 'badRequest', w.bad);
          const cp = c.body.carParkId as string | undefined;
          if (!cp || !company.carParks.some((x) => x.id === cp)) throw new HttpError(400, 'badRequest', 'carParkId must be a known car park');
          if (o.carParkIds.length && !o.carParkIds.includes(cp)) throw new HttpError(400, 'badRequest', `${cp} is not a car park of this offer`);
          if (!company.offers.some((x) => x.type === 'occasional' && x.active && x.carParkIds.includes(cp))) throw new HttpError(409, 'noDayParking', `No day parking at ${cp}`);
          const out = h['POST /api/me/bookings']!({ ...c, body: { carParkId: cp, dates: c.body.dates, ...(c.body.slotId ? { slotId: c.body.slotId } : {}), ...(c.body.part ? { part: c.body.part } : {}), ...(c.body.wishes ? { wishes: c.body.wishes } : {}), work: w.ok } }) as Booking[];
          const first = out.find((b) => b.requestId);
          return (first && state.requests.find((r) => r.id === first.requestId)) ?? notFound('work day');
        }
        const d = checkRequestType(o, c.body, { now, fileOk: (id) => id.startsWith(`F-${e.id}-`) && files.some((f) => f.fileId === id) });
        if ('bad' in d) throw new HttpError(400, 'badRequest', d.bad);
        const base: ParkingRequest = { id: nid('R'), employeeId: e.id, offerId: o.id, status: 'submitted', createdAt: now, offerVersion: o.version ?? 1, declared: {}, proofs: [], inbox: [], history: [{ at: now, by: e.id, kind: 'submitted', status: 'submitted' }] };
        const r = asDeskTask(base, o, d.ok);
        state.requests.push(r);
        return r;
      }
      // The API's guards (T4), so ?mock=1 refuses what the API refuses.
      if (!deskActing && surveyFirst(o, config(), weekCurrent(state.survey, e.id, today()))) throw new HttpError(409, 'surveyFirst', 'Confirm your usual week first');
      if (!offerAtSite(o, e.siteId, company.carParks)) throw new HttpError(409, 'otherSite', 'This offer is not for your site');
      if (c.body.carParkId && !anySiteOffer(o) && siteOfCarPark(c.body.carParkId, company.carParks) !== e.siteId) throw new HttpError(409, 'otherSite', `${c.body.carParkId} is not a car park of your site`);
      const dayOffer = isDayOffer(o);
      // B6 (Y3): as the API: a temporary offer runs From to Until (longest stay); an extension starts after its grant.
      if (isTemporaryOffer(o)) {
        if (c.body.extendsGrantId) {
          const g = state.grants.find((x) => x.id === c.body.extendsGrantId);
          const why = extensionProblem(g, e.id, o.id, today());
          if (why) throw new HttpError(409, 'notExtendable', why);
          if (state.requests.some((r) => r.extendsGrantId === g!.id && ['submitted', 'needsCheck'].includes(r.status))) throw new HttpError(409, 'alreadyAsked', 'You already asked to extend this space');
          c.body = { ...c.body, period: { from: extensionStart(g!), to: c.body.period?.to ?? '' }, ...(g!.carParkId ? { carParkId: g!.carParkId } : {}) };
        }
        const stay = stayProblem(o, c.body.period, today());
        if (stay) throw new HttpError(400, 'badRequest', stayProblemText(stay, o));
      } else if (c.body.extendsGrantId) throw new HttpError(400, 'badRequest', 'Only a temporary offer can be extended');
      const yearRound = siteRound(o, e.siteId);
      const win = offerWindow(o, today(), yearRound);
      const late = win?.whenClosed === 'waitlistEnd';
      let switchFrom: ParkingRequest['switchFrom'];
      if (!dayOffer) {
        const y = Number(today().slice(0, 4));
        const asked: { from: string; to: string } = c.body.period ?? (yearRound ? { ...yearRound.covers } : o.calendar.period === 'calendarYear' ? { from: `${y + 1}-01-01`, to: `${y + 1}-12-31` } : { from: today(), to: today() });
        const overlaps = (x: { from: string; to: string }) => x.from <= asked.to && x.to >= asked.from;
        if (state.grants.some((g) => g.employeeId === e.id && g.offerId === o.id && overlaps({ from: g.from, to: g.endedOn ?? g.to })) || state.requests.some((r) => r.employeeId === e.id && r.offerId === o.id && (r.kind ?? 'offer') === 'offer' && r.status === 'granted' && r.period && overlaps(r.period)))
          throw new HttpError(409, 'alreadyHeld', (() => {
            // R5 (N-05): as the API, the refusal names the rule.
            const last = state.grants.filter((g) => g.employeeId === e.id && g.offerId === o.id && !(g.endedOn && g.endedOn < g.from)).map((g) => g.endedOn ?? g.to).sort().pop();
            return o.subsidy?.everyYears && last ? `One every ${o.subsidy.everyYears} years: you can ask again from ${addDays(last, 1)}` : 'You already hold this offer for that period';
          })());
        if ((o.process === 'instant' || o.type === 'carpool') && o.calendar.period === 'calendarYear' && c.body.period && c.body.period.from <= today()) throw new HttpError(400, 'badRequest', 'The start date is tomorrow at the earliest');
        const group = company.exclusivityGroups.find((g) => g.rule === 'oneOf' && g.offerIds.includes(o.id));
        // M2, as the API: a carpool passenger's ride is not given up.
        const held = group ? state.grants.find((g) => g.employeeId === e.id && g.crewRole !== 'passenger' && g.offerId !== o.id && group.offerIds.includes(g.offerId) && g.from < asked.from && (g.endedOn ?? g.to) >= asked.from) : undefined;
        if (held) {
          if (!c.body.acknowledgedGivesUp) throw new HttpError(409, 'acknowledge', `Tick that you understand: your ${offerOf(held).name.en ?? held.offerId} ends on ${addDays(asked.from, -1)}`);
          switchFrom = { grantId: held.id, offerId: held.offerId, endsOn: addDays(asked.from, -1) };
          if (o.process === 'instant') Object.assign(held, { endedOn: switchFrom.endsOn, endReason: 'switched', endedAt: now });
        }
      }
      // The same routing as the API (R2): where the request goes decides its status and inbox.
      const route = routeOf(o);
      const proofsIn = ((c.body.proofs ?? []) as ProofInput[]).map(proofOf(e.id));
      const routed: Pick<ParkingRequest, 'status' | 'inbox'> & { dueOn?: IsoDate } =
        route === 'partners' ? { status: 'needsCheck', inbox: ['carpoolPartner'] }
        : route === 'instant' || route === 'instantSpotCheck' ? { status: 'granted', inbox: [] }
        : route === 'deskChecksFirst' ? { status: 'needsCheck', inbox: ['proofToCheck'], dueOn: cal().add(today(), config().deskReviewWorkingDays) }
        : route === 'deskReview' ? { status: 'needsCheck', inbox: proofsIn.length ? ['manualProcess', 'proofToCheck'] : ['manualProcess'], dueOn: cal().add(today(), config().deskReviewWorkingDays) }
        : { status: 'submitted', inbox: proofsIn.length ? ['proofToCheck'] : [] };
      // A bike subsidy covers `everyYears` years from the day it is decided; until then, from today (Cyprien 13 Dec).
      const period = o.type === 'bikeSubsidy' ? oneOffPeriod(o, today()) : c.body.period;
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
        ...(c.body.carParkId ? { carParkId: c.body.carParkId } : o.process === 'tieredRound' && !dayOffer && offerCarParksAt(o, e.siteId, company.carParks)[0] ? { carParkId: offerCarParksAt(o, e.siteId, company.carParks)[0]! } : {}),
        offerVersion: o.version ?? 1,
        declared: c.body.declared ?? {},
        proofs: proofsIn,
        ...(c.body.plate ? { plate: c.body.plate } : {}),
        ...(c.body.acknowledgedGivesUp ? { acknowledgedGivesUp: true } : {}),
        ...(c.body.extendsGrantId ? { extendsGrantId: c.body.extendsGrantId } : {}),
        ...needsAndWishesOf(e, o, c.body),
        ...(switchFrom ? { switchFrom } : {}),
        ...(late && o.process === 'tieredRound' ? { late: true, status: 'waitlisted' as const } : {}),
        inbox: routed.inbox,
        history: [{ at: now, by: e.id, kind: 'submitted' }],
      };
      // As the API: the yearly round of the person's site.
      if (o.process === 'tieredRound' && !dayOffer) {
        const y = Number(today().slice(0, 4)) + 1;
        const asked = r.period ?? (yearRound ? { ...yearRound.covers } : { from: `${y}-01-01`, to: `${y}-12-31` });
        const round = yearlyRoundAt(state.rounds, o.id, e.siteId, asked.from, company.carParks, asked.to);
        if (round) r.roundId = round.id;
        // B1 (Y13): no round takes the period yet: it waits and joins the round once there is one.
        else Object.assign(r, { period: asked, awaitsRound: true });
        // As the API: a late request waits unranked until the round is published (no waitlist place before).
        if (r.late && r.status === 'waitlisted' && round?.status !== 'published') Object.assign(r, { status: routed.status });
      }
      // K2: the driver's carpool permit starts a crew, granted once one passenger confirms.
      if (o.type === 'carpool') return carpool.askPermit(e, r);
      // As the API: the motorbike day ticket is first come in the motorbike pool.
      if (o.type === 'motorbike') {
        const bike = motorbikePlate(e, typeof c.body?.plate === 'string' ? c.body.plate : undefined);
        if (bike === 'noMotorbike') throw new HttpError(409, 'noMotorbike', 'Enter your motorbike plate');
        if (bike === 'notAPlate') throw new HttpError(400, 'badRequest', `${c.body?.plate} is not a plate (canton and digits, e.g. VD 123456)`);
        if (bike === 'isCar') throw new HttpError(400, 'badRequest', `${c.body?.plate} is your car: enter your motorbike plate`);
        if (!r.dates?.length) throw new HttpError(400, 'badRequest', 'dates are required');
        if (bike.vehicles) {
          const next = { ...e, vehicles: bike.vehicles };
          const i = employees.findIndex((x) => x.id === e.id);
          if (i >= 0) employees[i] = next;
          empById.set(e.id, next);
        }
        const asked = { ...r, carParkId: r.carParkId ?? offerCarParksAt(o, e.siteId, company.carParks)[0]!, plate: bike.plate, status: 'submitted' as const, inbox: [] };
        state.requests.push(asked);
        const res = runFirstCome(asked, procCtx());
        state.bookings.push(...res.bookings);
        return applyResult(res);
      }
      state.requests.push(r);
      return r;
    },
    'POST /api/me/requests/:id/confirm-carpool': (c) => {
      const e = me(c);
      return partnerViewOf(carpool.answer(e, c.params.id!, true, (c.body as { from?: string } | undefined)?.from), e.id);
    },
    'POST /api/me/requests/:id/decline-carpool': (c) => {
      const e = me(c);
      return partnerViewOf(carpool.answer(e, c.params.id!, false), e.id);
    },
    'POST /api/me/requests/:id/remind-carpool': (c) => {
      const e = me(c);
      const r = reqById(c.params.id!);
      if (r.employeeId !== e.id) notFound(`request ${r.id}`);
      return carpool.remind(r, e.id, typeof c.body?.partnerId === 'string' ? c.body.partnerId : undefined);
    },
    'GET /api/me/carpool-invitations': (c) => carpool.invitations(me(c)),
    'GET /api/me/vehicles': (c) => me(c).vehicles ?? [],
    'PUT /api/me/vehicles': (c) => {
      const e = me(c);
      const problems = vehiclesProblems(e, c.body, pendingCarRequest(state.requests, company.offers, e.id), today());
      if (problems.length) throw new HttpError(400, 'badRequest', problems.join('; '));
      const vehicles = vehiclesAfter(e, c.body);
      const next = { ...e, vehicles };
      const i = employees.findIndex((x) => x.id === e.id);
      if (i >= 0) employees[i] = next;
      empById.set(e.id, next);
      // P9: a new vehicle reaches the gate list from tomorrow on a permit (P3 changeVehicle), as the API.
      for (const x of plateChangesAfter(state.grants, e.id, vehicles, today(), () => e.declared.plates?.[0])) runGrantAction(x.grant, { action: 'changeVehicle', plate: x.plate, from: x.from }, e.id, true);
      return vehicles;
    },
    'GET /api/me/carpool/profile': (c) => carpool.profile(me(c)),
    'PUT /api/me/carpool/profile': (c) => carpool.saveProfile(me(c), c.body),
    'GET /api/me/carpool/matches': (c) => carpool.matches(me(c)),
    'GET /api/me/carpool/crew': (c) => carpool.myCrew(me(c)),
    'POST /api/me/carpool/crew/invite': (c) => carpool.invite(me(c), c.body),
    'POST /api/me/carpool/ask': (c) => carpool.askRide(me(c), c.body),
    'POST /api/me/carpool/ask/withdraw': (c) => carpool.withdrawAsk(me(c), c.body),
    'POST /api/me/carpool/crew/answer': (c) => carpool.answerAsk(me(c), c.body),
    'POST /api/me/carpool/crew/leave': (c) => carpool.leave(me(c), c.body),
    'GET /api/desk/carpool/crews': (c) => {
      // As the API (deskRead): every desk user; employees never see the crew list with names.
      if (!company.deskUsers.some((u) => u.id === c.user)) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
      return carpool.deskCrews(c.query.get('siteId') ?? undefined);
    },
    'POST /api/files': (c) => {
      // P2, as the API: the desk uploads a file for a person.
      const desk = company.deskUsers.find((u) => u.id === c.user);
      if (desk && c.body?.employeeId && desk.readOnly) throw new HttpError(403, 'readOnly', `${desk.name} has read-only access`);
      const e = desk && c.body?.employeeId ? (empById.get(c.body.employeeId) ?? notFound(`employee ${c.body.employeeId}`)) : me(c);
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
      // R4 (K-03), as the API: the driver's days off when the person rides as a confirmed passenger.
      const driverOff = new Set(crews.filter((x) => x.status !== 'ended' && x.passengers.some((p) => p.employeeId === e.id && p.state === 'confirmed')).flatMap((x) => x.daysOff ?? []));
      const month = c.query.get('month') ?? today().slice(0, 7);
      // B3 (Y1), as the API: the motorbike day ticket's calendar with `vehicle=motorbike`.
      const vehicle = c.query.get('vehicle') === 'motorbike' ? 'motorbike' : 'car';
      const moto = vehicle === 'motorbike' ? (offerOfType(company.offers, 'motorbike') ?? notFound('motorbike offer')) : undefined;
      const permit = moto ? undefined : activeGrants(e.id).find((g) => isPermit(g) && g.crewRole !== 'passenger');
      const cp = c.query.get('carParkId') ?? (moto ? moto.carParkIds[0]! : (permit?.carParkId ?? carParkFor(e.siteId)));
      // T6, as the API: the slots this person can book here and the spaces left per slot.
      const cpRow = company.carParks.find((x) => x.id === cp);
      const { slots, view } = calendarSlots(config(), moto ?? offerOfType(company.offers, 'occasional'), cpRow, company.sites.find((x) => x.id === cpRow?.siteId), e);
      const times = dailyTimesOf(dailyPolicyOf({ offers: company.offers, policies: company.roundPolicies, carParks: company.carParks }, cp), config());
      const dayStart = fullSlot(config()).from;
      // B8 (B1 review), as the API: a first-come offer stays open today until the day's end.
      const occ0 = offerOfType(company.offers, 'occasional');
      const todayOpen = !!moto || (!!occ0 && Date.parse(now) <= Date.parse(atLocal(today(), occ0.process !== 'tieredRound' ? fullSlot(config()).to : times.leftoversUntil > dayStart ? times.leftoversUntil : dayStart)));
      const todayRan = !moto && state.rounds.some((r) => r.kind === 'daily' && r.status === 'published' && r.covers.from === today() && r.carParkIds.includes(cp));
      // B3 (QW2), as the API: a car park of another site than the permit's.
      const siteOfCp = (id?: string) => company.carParks.find((x) => x.id === id)?.siteId;
      const away = !!permit?.carParkId && siteOfCp(permit.carParkId) !== cpRow?.siteId;
      const motoIds = new Set(company.offers.filter((o) => o.type === 'motorbike').map((o) => o.id));
      const isMoto = (b: Booking) => !!b.requestId && motoIds.has(state.requests.find((r) => r.id === b.requestId)?.offerId ?? '');
      const ofVehicle = (b: Booking) => isMoto(b) === !!moto;
      const half = (x: { slotId?: string; part?: Booking['part'] }) => {
        const sl = slotFor(config(), { slotId: x.slotId ?? slotIdOf(x) });
        return sl.id === fullSlot(config()).id ? {} : { slotId: sl.id, weight: sl.weight };
      };
      const days: CalendarDay[] = [];
      for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) {
        const closed = isWeekend(d);
        const open = !(closed || d < today());
        const perSlot = open && !moto ? leftOnDay(cp, d, slots, occCtx()) : undefined;
        const left = moto ? (open ? motorbikeLeftOnDay(cp, d, occCtx()) : 0) : (perSlot?.left ?? 0);
        const featured = open && !moto ? featuredLeftOnDay(cp, d, occCtx()) : {};
        // B3 (QW2), as the API: at another site, a release of one's own space is not a day here.
        const relAny = permit && state.releases.find((r) => r.grantId === permit.id && r.date === d && !r.undoneAt);
        const rel = away ? undefined : relAny;
        const bk = state.bookings.find((b) => b.employeeId === e.id && b.date === d && b.status === 'granted' && !b.visitor && ofVehicle(b));
        const asked = state.bookings.find((b) => b.employeeId === e.id && b.date === d && (b.status === 'requested' || b.status === 'waitlisted') && !b.visitor && ofVehicle(b));
        const relAway = rel?.pairedWith ? state.requests.find((r) => r.id === rel.pairedWith)?.carParkId : undefined;
        const awayAt = (id: string) => (siteOfCp(id) !== cpRow?.siteId ? { awayAt: id } : {});
        const mine: CalendarDay['mine'] =
          bk && !rel
            ? { state: 'booked', bookingId: bk.id, ...half(bk), ...(bk.id.endsWith(featuredBookingMark('ev')) ? { charger: true } : {}), ...awayAt(bk.carParkId) }
            : rel
              ? { state: 'released', releaseId: rel.id, ...half(rel), ...(relAway ? { awayAt: relAway } : {}) }
              : asked?.status === 'requested'
                ? { state: 'requested', bookingId: asked.id, decidedAt: asked.decidedAt ?? dailyRunAt(d), ...half(asked), ...awayAt(asked.carParkId) }
                : asked
                  ? { state: 'waitlisted', bookingId: asked.id, ...(asked.waitlistPosition ? { position: asked.waitlistPosition } : {}), ...half(asked), ...awayAt(asked.carParkId) }
                  : permit && !closed && suspendedOn(permit, d)
                    ? { state: 'suspended' }
                    : permit && !closed && !relAny
                      ? { state: 'mySpace' }
                      : { state: 'none' };
        days.push({
          date: d,
          // B1 (Y14), as the API: today stays bookable first come until the leftovers time; "round ran" only when one did.
          book: { state: closed ? 'closed' : d < today() || (d === today() && !todayOpen) ? 'past' : !employedOn(e, d) ? 'outside' : left > 0 ? 'free' : 'waitlist', left: employedOn(e, d) ? left : 0, ...(perSlot ? { leftBySlot: perSlot.leftBySlot } : {}), ...(d === today() && todayRan ? { roundRan: true } : {}), ...featured, ...(!moto && driverOff.has(d) ? { carpoolFirst: true } : {}) },
          mine,
        });
      }
      const occOffer = offerOfType(company.offers, 'occasional');
      const q = occOffer ? quotaLimit(e.id, occOffer, month) : undefined;
      const occRule = q?.rule;
      const qUsed = quotaUsed(e.id, month);
      const qPer = q?.perMonth ?? null;
      const needs = { ev: hasEv(e), accessible: !!fieldValue(e)('reducedMobility') };
      const quota = moto ? { quota: { perMonth: null, used: 0 } } : { quota: { perMonth: qPer, used: qUsed }, quotaStatus: { month, perMonth: qPer, used: qUsed, overQuota: occRule?.overQuota ?? 'deskApproval', ...(occRule?.source === 'group' ? { groupId: occRule.countKey } : {}), ...(q?.increase ? { increase: q.increase } : {}) } };
      return { month, carParkId: cp, days, ...quota, releaseCredit: { ...config().releaseCredit }, ...view, vehicle, ...(away ? { otherSite: { permitCarParkId: permit!.carParkId! } } : {}), needs };
    },
    'POST /api/me/bookings': (c) => {
      const e = me(c);
      // T6, as the API: the slot asked for (or the older part), only one the person can book there.
      const cpRow = company.carParks.find((x) => x.id === c.body.carParkId);
      // As the API: days at any site of the company (Cyprien, 11 Dec); B3 (QW2): for a permit holder
      // each day granted at another site releases their own space that day.
      const holder = activeGrants(e.id).find((g) => isPermit(g) && g.crewRole !== 'passenger');
      const holderSite = holder?.carParkId ? company.carParks.find((x) => x.id === holder.carParkId)?.siteId : undefined;
      const pair = holder && !c.body.visitor && cpRow && cpRow.siteId !== (holderSite ?? e.siteId) ? { grantId: holder.id } : undefined;
      // R1 (T-21), as the API: no day outside the contract (a visitor day is the host's, it counts too).
      const outside = ((c.body.dates ?? []) as string[]).filter((d) => !employedOn(e, d));
      if (!c.body.visitor && outside.length) throw new HttpError(409, 'notEmployed', `Outside your contract dates (${e.employment?.from ?? '…'} to ${e.employment?.to ?? '…'}): ${outside.join(', ')}`);
      // As the API (`checkDaysFree`): one day asked or held at a time, whatever the site.
      if (!c.body.visitor) {
        for (const d of (c.body.dates ?? []) as string[]) {
          const own = state.bookings.filter((b) => b.employeeId === e.id && !b.visitor && b.date === d);
          if (own.some((b) => b.status === 'granted')) throw new HttpError(409, 'alreadyBooked', `You already have a space on ${d}`);
          if (own.some((b) => b.status === 'requested' || b.status === 'waitlisted')) throw new HttpError(409, 'alreadyAsked', `You already asked for ${d}`);
        }
      }
      // B3 (QW11): the charger wish counts with an EV or PHEV declared (K3).
      // JM task 2 (O4), as the API: a work day (set by POST /api/me/requests) is outside the monthly days and says so.
      const work = c.body.visitor ? undefined : (c.body.work as WorkDayDetails | undefined);
      const more = { ...(pair ? { pairRelease: pair } : {}), ...(c.body.wishes?.ev === true && hasEv(e) ? { wishes: { ev: true } } : {}), ...(work ? { work } : {}) };
      const slotOffer = offerOfType(company.offers, c.body.visitor ? 'visitor' : 'occasional');
      const slotId = c.body.slotId ?? slotIdOf(c.body);
      if (!bookableSlots(config(), slotOffer, cpRow, company.sites.find((x) => x.id === cpRow?.siteId), e).some((x) => x.id === slotId)) throw new HttpError(400, 'badRequest', `The slot ${slotId} is not sold at ${c.body.carParkId}`);
      const fields = slotFields(config(), slotId);
      // R1, as the API: days over the monthly quota follow the offer's policy (strict: refused; desk approval: one Quota request).
      let asked = c.body.dates as string[];
      const over: string[] = [];
      const occ = offerOfType(company.offers, 'occasional');
      // X0: a configured quota group wins over the offer's own quota.
      const rule = occ ? quotaRuleOf(occ, companyConfigOf(company.company)) : undefined;
      let perMonth = rule?.perMonth ?? null;
      if (!c.body.visitor && !work && perMonth !== null && occ && !deskActing) {
        const within: string[] = [];
        for (const month of [...new Set(asked.map((d) => d.slice(0, 7)))].sort()) {
          const lim = quotaLimit(e.id, occ, month).perMonth;
          // Cyprien 14 Dec: a quota-exempt tier (null) has no limit: every day goes to the round.
          if (lim === null) {
            within.push(...asked.filter((d) => d.slice(0, 7) === month));
            continue;
          }
          perMonth = lim;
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
        const r: ParkingRequest = { id, employeeId: e.id, offerId: occ.id, status: 'needsCheck', createdAt: now, dates: over, ...fields, carParkId: c.body.carParkId, declared: {}, proofs: [], inbox: ['quota'], dueOn: over[0]!, history: [{ at: now, by: e.id, kind: 'submitted', status: 'submitted' }], decision: { at: now, by: 'system', outcome: 'needsCheck', sentence: L(`Over your ${perMonth} days this month: the mobility desk decides.`, `Au-delà de vos ${perMonth} jours ce mois : le bureau de la mobilité décide.`) } };
        state.requests.push(r);
        for (const date of over) deskOut.push({ id: nid('B'), employeeId: e.id, carParkId: c.body.carParkId, poolId: `${c.body.carParkId}-occasional`, date, ...fields, status: 'requested', requestId: id, createdAt: now });
        state.bookings.push(...deskOut);
      }
      // B1 (Y14, Q8), as the API: first come occasional days are granted at once when a space is free.
      if (!c.body.visitor && occ && occ.process !== 'tieredRound') {
        const got: Booking[] = [];
        for (const date of asked) {
          const r: ParkingRequest = { id: nid('R'), employeeId: e.id, offerId: occ.id, status: 'submitted', createdAt: now, dates: [date], ...fields, carParkId: c.body.carParkId, declared: {}, proofs: [], inbox: [], history: [{ at: now, by: e.id, kind: 'submitted', status: 'submitted' }], ...more };
          state.requests.push(r);
          const res = runFirstCome(r, procCtx());
          if (work) for (const b of res.bookings) b.work = work;
          state.bookings.push(...res.bookings);
          applyResult(res);
          for (const b of res.bookings) pairRelease(b);
          got.push(...res.bookings);
        }
        return [...got, ...deskOut];
      }
      const vPlate = c.body.visitor && typeof c.body.plate === 'string' && plateKey(c.body.plate) ? c.body.plate.trim().toUpperCase() : undefined;
      // B8 (Y12): as the API, a visitor's arrival is "HH:MM" or left out.
      if (c.body.visitor && c.body.arrival !== undefined && c.body.arrival !== '' && !(typeof c.body.arrival === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(c.body.arrival.trim()))) throw new HttpError(400, 'badRequest', 'The arrival time is HH:MM, e.g. 09:30');
      const vArrival = c.body.visitor && typeof c.body.arrival === 'string' && c.body.arrival.trim() ? c.body.arrival.trim() : undefined;
      const out: Booking[] = asked.map((date) => ({ id: nid('B'), employeeId: e.id, ...(c.body.visitor ? { visitor: c.body.visitor } : {}), ...(vPlate ? { plate: vPlate } : {}), ...(vArrival ? { arrival: vArrival } : {}), carParkId: c.body.carParkId, poolId: `${c.body.carParkId}-${c.body.visitor ? 'visitor' : 'occasional'}`, date, ...fields, ...(c.body.visitor ? { status: 'granted' as const } : { status: 'requested' as const, decidedAt: dailyRunAt(date) }), createdAt: now }));
      // B8: a visitor space is first come, granted at once (as the API's runFirstCome), not left for the round.
      // B3 (QW2, Cyprien), as the API: a day at another site waiting for its round releases the
      // holder's own space in the same step (a request per day carries the pair).
      if (work) for (const b of out) b.work = work;
      if ((pair || work) && occ) {
        for (const b of out) {
          const r: ParkingRequest = { id: nid('R'), employeeId: e.id, offerId: occ.id, status: 'submitted', createdAt: now, dates: [b.date], ...fields, carParkId: c.body.carParkId, declared: {}, proofs: [], inbox: [], history: [{ at: now, by: e.id, kind: 'submitted', status: 'submitted' }], ...more };
          state.requests.push(r);
          b.requestId = r.id;
          if (pair) pairRelease({ ...b, status: 'granted' });
        }
      }
      state.bookings.push(...out);
      return [...out, ...deskOut];
    },
    'PUT /api/me/bookings/:id/visitor': (c) => {
      const e = me(c);
      const b = state.bookings.find((x) => x.id === c.params.id && x.employeeId === e.id && x.visitor) ?? notFound(`visitor booking ${c.params.id}`);
      if (b.status === 'cancelled') throw new HttpError(409, 'cancelled', 'This visitor day was cancelled');
      if (b.date < today()) throw new HttpError(409, 'past', 'A past day cannot be changed');
      const plate = typeof c.body?.plate === 'string' ? c.body.plate.trim().toUpperCase() : b.plate;
      const arrival = typeof c.body?.arrival === 'string' ? c.body.arrival.trim() : b.arrival;
      if (arrival && !/^([01]\d|2[0-3]):[0-5]\d$/.test(arrival)) throw new HttpError(400, 'badRequest', 'The arrival time is HH:MM, e.g. 09:30');
      delete b.plate;
      delete b.arrival;
      if (plate) b.plate = plate;
      if (arrival) b.arrival = arrival;
      return b;
    },
    'DELETE /api/me/bookings/:id': (c) => {
      const e = me(c);
      const b = state.bookings.find((x) => x.id === c.params.id && x.employeeId === e.id) ?? notFound(`booking ${c.params.id}`);
      const was = b.status;
      b.status = 'cancelled';
      // B3 (QW2), as the API: the other-site day cancelled gives one's own space back (unless rebooked).
      for (const r of state.releases.filter((x) => x.pairedWith && x.pairedWith === b.requestId && x.date === b.date && !x.undoneAt && !x.rebookedBy)) r.undoneAt = now;
      // A4-08, as the API: a granted day goes to the first person waiting for it (the part fits), shown on the round.
      if (was === 'granted' && b.date >= today()) {
        // T6: the waiting request's slot lies inside the freed one.
        const next = state.requests
          .filter((r) => r.status === 'waitlisted' && r.dates?.includes(b.date) && (!r.carParkId || r.carParkId === b.carParkId) && slotWithin(config(), r, b))
          .sort((x, y) => (x.placement?.rank ?? 1e9) - (y.placement?.rank ?? 1e9) || x.createdAt.localeCompare(y.createdAt))[0];
        if (next) {
          const pending = state.bookings.find((x) => x.requestId === next.id && x.date === b.date && x.status !== 'cancelled');
          if (pending) pending.status = 'granted';
          else state.bookings.push({ id: `B-${next.id}-${b.date}`, employeeId: next.employeeId, carParkId: b.carParkId, date: b.date, ...slotFields(config(), slotIdOf(next)), status: 'granted', requestId: next.id, createdAt: now, ...(b.poolId ? { poolId: b.poolId } : {}) });
          next.status = 'granted';
          next.decision = { at: now, by: 'system', outcome: 'granted', sentence: L('A space came free: attributed from the waitlist.', 'Une place s’est libérée : accordée depuis la liste d’attente.') };
          const ri = state.rounds.findIndex((x) => x.id === next.roundId);
          if (ri >= 0) state.rounds[ri] = roundWithPromoted(state.rounds[ri]!, next.id, b.date);
        }
      }
      return b;
    },
    'POST /api/me/releases': (c) => {
      const e = me(c);
      // As the API: a permit or a crew driver's carpool permit (B4: the mock refused carpool drivers).
      // As the API: a permit running today, or on the first day released (one that starts later).
      const first = (c.body.dates as string[] | undefined)?.[0];
      const permit = activeGrants(e.id).find(isPermit) ?? state.grants.find((g) => g.employeeId === e.id && isPermit(g) && !!first && grantRunsOn(g, first)) ?? notFound('permit');
      // T6, as the API: one slot only when the company allows partial releases.
      const slotId = c.body.slotId ?? slotIdOf(c.body);
      if (slotId !== fullSlot(config()).id && !releaseRulesOf(config()).partial) throw new HttpError(409, 'partialRelease', 'Your company releases whole days only');
      const fields = slotFields(config(), slotId);
      const out: Release[] = (c.body.dates as string[]).map((date) => ({ id: nid('L'), grantId: permit.id, employeeId: e.id, carParkId: permit.carParkId!, date, ...fields, createdAt: now }));
      state.releases.push(...out);
      // B4 (QW7), as the API: a crew driver's released day is a day they do not drive.
      for (const r of out) {
        const off = withDayOff(crews, permit, r.date, true);
        if (off) putCrew(off);
      }
      return out;
    },
    'DELETE /api/me/releases/:id': (c) => {
      const e = me(c);
      const r = state.releases.find((x) => x.id === c.params.id && x.employeeId === e.id) ?? notFound(`release ${c.params.id}`);
      if (r.rebookedBy) throw new HttpError(409, 'rebooked', 'The day was already given to someone else');
      r.undoneAt = now;
      const g = state.grants.find((x) => x.id === r.grantId);
      const back = g ? withDayOff(crews, g, r.date, false) : null;
      if (back) putCrew(back);
      return r;
    },
    'GET /api/me/grants': (c) => {
      // B6 (Y8, QW5): as the API, what a subsidy pays for its days, its first payslip, days with nothing before.
      const mine = state.grants.filter((g) => g.employeeId === me(c).id);
      const type = (id: string) => offerById.get(id)?.type;
      const p = config().payroll;
      const days = { ...(p ? { cutOffDay: p.cutOffDay, payDay: p.payDay } : {}), months: payrollMonths };
      return mine.map((g) => {
        const pay = subsidyPayOf(g, offerOf(g), today(), days);
        const gap = coversCommute(g, type) && g.from > today() ? gapBefore(g.from, mine, type, today(), g.id) : null;
        return { ...g, ...(pay ? { pay } : {}), ...(gap ? { gapBefore: gap } : {}) };
      });
    },
    'GET /api/me/requests': (c) => {
      const e = me(c);
      const msgs = msgCounts('employee', state.requests.filter((r) => r.employeeId === e.id));
      return seenBy(e.id)
        .filter((r) => r.createdAt >= `${Number(today().slice(0, 4)) - 1}-01-01`) // as the API: this year and last
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((r) => ({
          request: r,
          ...(msgs.get(r.id) ? { unread: msgs.get(r.id)!.unread, waitingOn: msgs.get(r.id)!.waitingOn } : {}),
          offer: { id: r.offerId, name: offerOf(r).name },
          ...(r.placement ? { rank: r.placement.sentence } : {}),
          ...(r.placement?.score ? { scoreWords: scoreWords(r.placement.score.parts, subjectFor({ employee: e, commute: commuteOf.get(e.id) ?? null, grants: activeGrants(e.id), offers: company.offers, config: config() })) } : {}),
          ...(() => {
            const round = !r.dates?.length && r.roundId ? state.rounds.find((x) => x.id === r.roundId && x.kind === 'yearly') : undefined;
            return round ? { roundDates: roundDatesOf(round) } : {};
          })(),
          ...(() => {
            const ga = grantChangeToAppeal(r, state.grants.filter((g) => g.employeeId === e.id), offerOf(r), today());
            return ga ? { grantAppeal: ga } : {};
          })(),
          nextBest: r.status === 'refused' || r.status === 'waitlisted' ? [{ offerId: idOf('occasional'), sentence: L('Book occasional days', 'Réservez des jours occasionnels', 'Buchen Sie gelegentliche Tage', 'Prenoti giorni occasionali') }, { offerId: idOf('ptSubsidy'), sentence: L('Ask for the PT subsidy', 'Demandez la subvention TP', 'Beantragen Sie den ÖV-Beitrag', 'Chieda il contributo TP') }, { offerId: idOf('carpool'), sentence: L('Find carpool partners', 'Trouvez des partenaires de covoiturage', 'Finden Sie Fahrgemeinschafts-Partner', 'Trovi partner di car pooling') }] : [],
        }));
    },
    'POST /api/me/requests/:id/appeal': (c) => {
      const e = me(c);
      const r = reqById(c.params.id!);
      if (r.employeeId !== e.id) notFound(`request ${r.id}`);
      // Q4 (process flows), as the API: the desk ended or moved the permit; the person may appeal that change.
      const ga = grantChangeToAppeal(r, state.grants.filter((g) => g.employeeId === e.id), offerOf(r), today());
      if (ga) {
        r.appeal = { at: now, text: c.body.text, proofs: ((c.body.proofs ?? []) as ProofInput[]).map(proofOf(e.id)), grant: { id: ga.grantId, action: ga.action, changeAt: ga.at } };
        r.inbox = [...new Set([...r.inbox, 'appeal' as const])];
        r.history.push({ at: now, by: e.id, kind: 'appealed', status: r.status });
        return r;
      }
      if (r.dates?.length) throw new HttpError(409, 'notAppealable', 'A day request cannot be appealed: book another day');
      if (!appealOf(offerOf(r)).allowed) throw new HttpError(409, 'notAppealable', 'This offer has no appeal: ask again instead');
      if (r.late || (r.placement?.tierId === null && r.placement.key === '–')) throw new HttpError(409, 'notAppealable', 'A request made after the round goes to the end of the waitlist by rule');
      if (!appealStillOpen(offerOf(r), r, today())) throw new HttpError(409, 'appealClosed', 'The time to appeal this decision is over');
      if (c.body?.address) statedCorrection(e, c.body.address, 'appeal', { appealOf: r.id });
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
      const bad = checkAddressBody(c.body, today());
      if (bad) throw new HttpError(400, 'badRequest', bad);
      // A new ask replaces one still waiting.
      for (const x of addressChanges.filter((y) => y.employeeId === e.id && y.status === 'pending')) x.status = 'cancelled';
      const a: AddressChangeRequest = {
        id: nid('AC'),
        employeeId: e.id,
        createdAt: now,
        current: clone(e.home),
        // Mock mode does not geocode: the desk places the pin when approving.
        requested: { address: c.body.address.trim(), postcode: (c.body.postcode ?? '').trim(), town: c.body.town.trim(), quality: 'failed' },
        effectiveOn: c.body.effectiveOn,
        status: 'pending',
        kind: 'move',
        origin: 'employee',
        affects: affectedOf(state.requests.filter((r) => r.employeeId === e.id), state.grants.filter((g) => g.employeeId === e.id), today()),
      };
      addressChanges.push(a);
      // AG3: a move answers an open ask to check the address.
      const ask = openAsk(addressAsks, e.id);
      if (ask) Object.assign(ask, { status: 'answered', answer: 'moving', answeredAt: now, changeId: a.id });
      return a;
    },
    // Survey work package (14 Dec 2026): the same rules as the API (src/survey).
    'GET /api/me/survey': (c) => surveyViewOf(surveyIn(me(c))),
    'PUT /api/me/survey': (c) => {
      const e = me(c);
      const year = Number(today().slice(0, 4));
      const sc = surveyCampaignOf(surveys, year);
      const w = sc ? windowFor(sc, e) : null;
      if (!sc || !sc.launchedAt || !inAudience(sc, e) || !w || today() < w.from || today() > w.to) throw new HttpError(409, 'surveyClosed', w ? `The survey is open from ${w.from} to ${w.to}` : `No survey is open in ${year}`);
      const input = surveyIn(e);
      const view = surveyViewOf(input);
      const prev = state.survey.find((x) => x.employeeId === e.id && x.year === year) ?? null;
      const a = surveyGuard(() => surveyAnswerOf(c.body, { employeeId: e.id, year, now, prev, questions: questionsFor(sc, e.siteId, (c.body as { week?: SurveyAnswer['week'] } | undefined)?.week ?? {}), levers: view.levers.map((l) => l.id), contacts: view.contacts, known: view.measures.map((m) => m.id) }));
      putSurvey(a);
      return a;
    },
    'GET /api/me/week-check': (c) => weekCheckViewOf(surveyIn(me(c))),
    'PUT /api/me/week-check': (c) => {
      const e = me(c);
      const year = Number(today().slice(0, 4));
      const prev = state.survey.find((x) => x.employeeId === e.id && x.year === year) ?? null;
      const a = surveyGuard(() => weekCheckAnswer(c.body, prev, e.id, year, now));
      putSurvey(a);
      return a;
    },
    'GET /api/surveys': (c) => {
      deskOrThrow(c, false);
      const year = Number(today().slice(0, 4));
      const draftYear = surveys.some((x) => x.year === year) ? year + 1 : year;
      const offers = company.offers.filter((o) => o.active && ['yearlyPermit', 'monthlyPermit', 'occasional', 'carpool', 'ptSubsidy', 'bikeSubsidy', 'mobilityBudget', 'motorbike'].includes(o.type));
      return {
        campaigns: surveys.map(surveyCampaignView).reverse(),
        draft: defaultCampaign(draftYear, now),
        bank: SURVEY_BANK,
        measures: SURVEY_MEASURES,
        offers: offers.map((o) => ({ offerId: o.id, name: o.name, type: o.type, requiresSurvey: !!o.requiresSurvey })),
        allOffers: !!config().surveyRequired,
      };
    },
    'PUT /api/surveys/required': (c) => {
      deskOrThrow(c, 'survey');
      const ids: unknown = c.body?.offerIds;
      if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string')) throw new HttpError(400, 'badRequest', 'offerIds is a list of offer ids');
      const want = new Set(ids as string[]);
      for (const id of want) if (!offerById.has(id)) notFound(`offer ${id}`);
      for (const o of company.offers) {
        if (!!o.requiresSurvey === want.has(o.id)) continue;
        const { requiresSurvey: _r, ...rest } = o;
        putOffer(want.has(o.id) ? { ...rest, requiresSurvey: true } : rest);
      }
      return { offerIds: [...want].sort() };
    },
    'PUT /api/surveys/:year': (c) => {
      deskOrThrow(c, 'survey');
      const year = surveyYearOf(c.params.year);
      const old = surveyCampaignOf(surveys, year);
      if (old && surveyStateOf(old, today()) === 'closed') throw new HttpError(409, 'surveyClosed', 'This survey is closed');
      const next: SurveyCampaign = { ...(old ?? defaultCampaign(year, now)) };
      const b = (c.body ?? {}) as Record<string, unknown>;
      for (const k of ['siteIds', 'opensOn', 'closesOn', 'reminders', 'reward', 'questions', 'measures', 'targetPct'] as const) if (b[k] !== undefined) (next as unknown as Record<string, unknown>)[k] = b[k];
      if (Array.isArray(next.siteIds) && !next.siteIds.length) delete next.siteIds;
      if (old?.launchedAt && surveyStateOf(old, today()) === 'open' && JSON.stringify(old.questions) !== JSON.stringify(next.questions)) throw new HttpError(409, 'surveyOpen', 'Questions cannot change while the survey is open');
      const problems = campaignProblems(next, company.sites.map((x) => x.id));
      if (problems.length) throw new HttpError(400, 'badRequest', problems.join('; '));
      saveSurvey(next);
      return surveyCampaignView(next);
    },
    'POST /api/surveys/:year/launch': (c) => {
      deskOrThrow(c, 'survey');
      const year = surveyYearOf(c.params.year);
      const sc = surveyCampaignOf(surveys, year) ?? notFound(`survey ${year}`);
      if (sc.launchedAt) throw new HttpError(409, 'surveyLaunched', 'This survey is already open');
      if (sc.closesOn < today()) throw new HttpError(409, 'surveyClosed', 'This survey closes before today');
      saveSurvey({ ...sc, launchedAt: now });
      surveyTick(true);
      return surveyCampaignView(surveyCampaignOf(surveys, year)!);
    },
    'POST /api/surveys/:year/close': (c) => {
      deskOrThrow(c, 'survey');
      const year = surveyYearOf(c.params.year);
      const sc = surveyCampaignOf(surveys, year) ?? notFound(`survey ${year}`);
      if (surveyStateOf(sc, today()) === 'closed') throw new HttpError(409, 'surveyClosed', 'This survey is closed');
      saveSurvey({ ...sc, ...(sc.launchedAt ? {} : { launchedAt: now }), closedAt: now });
      surveyTick(true);
      return surveyCampaignView(surveyCampaignOf(surveys, year)!);
    },
    'POST /api/surveys/:year/draw': (c) => {
      deskOrThrow(c, 'survey');
      const year = surveyYearOf(c.params.year);
      const sc = surveyCampaignOf(surveys, year) ?? notFound(`survey ${year}`);
      if (sc.reward.kind !== 'draw') throw new HttpError(409, 'noDraw', 'This survey has no prize draw');
      if (surveyStateOf(sc, today()) !== 'closed') throw new HttpError(409, 'surveyOpen', 'Draw once the survey is closed');
      if (sc.draw) throw new HttpError(409, 'drawn', 'The winners are already drawn');
      const seed = `${company.company.id ?? 'company'}-${year}-${now}`;
      const winners = drawWinners(sc, state.survey, seed);
      saveSurvey({ ...sc, draw: { at: now, seed, winners } });
      for (const id of winners) notifyOne(surveyWinnerNews(id, sc));
      return surveyCampaignView(surveyCampaignOf(surveys, year)!);
    },
    'GET /api/surveys/:year/results': (c) => {
      deskOrThrow(c, false);
      const year = surveyYearOf(c.params.year);
      const sc = surveyCampaignOf(surveys, year) ?? notFound(`survey ${year}`);
      return surveyResults(sc, state.survey, employees, surveyStateOf(sc, today()) === 'open');
    },

    // X0: company configuration and messages on a request.
    'GET /api/company/config': () => ({ config: companyConfigOf(company.company), source: company.company.config ? 'company' : 'derived' }),
    'GET /api/requests/:id/messages': (c) => {
      const { r, side } = threadRequest(c);
      return threadFor(r, threadOf(r.id), side);
    },
    'POST /api/requests/:id/messages': (c) => {
      const { r, side, by, readOnly } = threadRequest(c);
      if (readOnly) throw new HttpError(403, 'readOnly', 'Read only: HR and finance see, the mobility desk decides');
      // R5 review: on a days request any company car park may be offered (it then says "other site");
      // a permit stays at the person's site.
      const site = empById.get(r.employeeId)?.siteId;
      // M2, as the API: medical and yearly requests not granted yet too.
      const ok = (x: { siteId: string }) => !site || x.siteId === site || otherSiteOfferable(offerOf(r), r);
      const problem = messageProblem(c.body, side, company.carParks.filter(ok).map((x) => x.id), company.carParks.filter((x) => !ok(x)));
      if (problem) throw new HttpError(400, 'badRequest', problem);
      const body = withOfferPrice(withOtherSite(c.body as Parameters<typeof writeMessage>[2], site, company.carParks, (id) => company.sites.find((x) => x.id === id)?.name), offerOf(r), company.offers);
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
      // P3: a granted request holding a space takes an offered car park as a move.
      const held = r.status === 'granted' ? state.grants.find((g) => g.requestId === r.id && (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.crewRole !== 'passenger' && (g.endedOn ?? g.to) >= today()) : undefined;
      const problem = answerProblem(r, m, c.body?.answer, !!held);
      if (problem === 'noMessage') notFound(`message ${c.params.mid}`);
      if (problem === 'badAnswer' || problem === 'notAnOffer') throw new HttpError(400, 'badRequest', problem === 'badAnswer' ? 'answer is accepted or declined' : 'Only an offered space is answered');
      if (problem) throw new HttpError(409, problem, ({ alreadyAnswered: 'This offer is already answered', alreadyGranted: 'The request is already attributed', requestClosed: 'The request is closed' } as Record<string, string>)[problem] ?? problem);
      const answered: RequestMessage = { ...m!, answer: c.body.answer, answeredAt: now, readAt: m!.readAt ?? now };
      if (answered.answer === 'accepted' && held) {
        r.history.push(answerEvent(answered, by, now));
        try {
          runGrantAction(held, moveOfProposal(answered.proposal!, today()), m!.by, true); // the person accepted it: no news to them
        } catch (e) {
          r.history.pop();
          if (e instanceof HttpError) throw new HttpError(409, 'cannotMove', e.message);
          throw e;
        }
        answeredByDesk(threadOf(r.id), now).forEach(putMessage);
      } else if (answered.answer === 'accepted') {
        // As the API: the desk user who offered it grants it, on the proposed car park, days or period.
        const before = { carParkId: r.carParkId, dates: r.dates, period: r.period };
        // R5 (N-04): a days request takes an offered period as the person's working days.
        const e = empById.get(r.employeeId)!;
        const wc = workCalendar(config(), e.siteId);
        const own = new Set(e.workPattern?.weekdays ?? []);
        const next = requestOfProposal(r, answered.proposal!, { dayOffer: isDayOffer(offerOf(r)), today: today(), isWorkingDay: (d) => wc.isWorkingDay(d) && (!own.size || own.has(weekdayOf(d))) });
        if (next.dates && !next.period && !next.dates.some((d) => d >= today())) throw new HttpError(409, 'noDays', 'The days offered are past: ask the desk for new ones');
        if (!next.period) delete r.period;
        Object.assign(r, next);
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

    // P3: grant detail and grant actions (M4), the API's rules (engine/grantActions.ts).
    'GET /api/grants': (c) => {
      if (!company.deskUsers.some((u) => u.id === c.user)) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
      return grantList(grantSource(), grantListQuery(c.query));
    },
    'GET /api/grants/:id': (c) => {
      if (!company.deskUsers.some((u) => u.id === c.user)) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
      const g = state.grants.find((x) => x.id === c.params.id) ?? notFound(`attribution ${c.params.id}`);
      return grantPage(grantSource(), g);
    },
    'POST /api/grants/:id/actions': (c) => {
      const d = company.deskUsers.find((u) => u.id === c.user);
      if (!d) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
      if (d.readOnly) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      // B5 (Q2), as the API: HR sets long leaves (suspend, resume) only.
      if (!grantActionAllowed(d.role, (c.body as GrantActionBody | undefined)?.action ?? '')) throw new HttpError(403, 'readOnly', `Only the mobility manager can ${String((c.body as GrantActionBody | undefined)?.action)} an attribution; HR sets long leaves (suspend, resume)`);
      const g = state.grants.find((x) => x.id === c.params.id) ?? notFound(`attribution ${c.params.id}`);
      return runGrantAction(g, c.body as GrantActionBody, d.id);
    },

    // T16: company onboarding, with the API's checks (onboarding.ts).
    'GET /api/onboarding': () =>
      onboardingReview({ company: company.company, sites: company.sites, carParks: company.carParks, pools: company.pools, offers: company.offers, exclusivityGroups: company.exclusivityGroups, roundPolicies: company.roundPolicies, rounds: state.rounds, deskUsers: company.deskUsers, today: today(), employees: employees.map((e) => ({ siteId: e.siteId, geocoded: e.home.quality === 'exact' || e.home.quality === 'street' })) }),
    'POST /api/demo/blank': (c) => {
      const name = typeof c.body?.name === 'string' ? c.body.name.trim() : '';
      if (!name) bad(['name is required']);
      const id = c.body?.id || slugOf(name, 'company');
      bad([idProblem(id, () => false)]);
      company = { ...company, company: blankCompany(name, id, c.body?.lang), sites: [], carParks: [], pools: [], offers: [], exclusivityGroups: [], roundPolicies: [], savedRules: [], deskUsers: company.deskUsers.filter((u) => u.id === c.user) };
      offerById.clear();
      employees.length = 0;
      empById.clear();
      state = { ...state, requests: [], grants: [], rounds: [], bookings: [], releases: [], survey: [], addressChanges: [], crews: [] };
      surveys = [];
      addressChanges = [];
      crews = [];
      contacts = [];
      files = [];
      messages = [];
      offerVersions = [];
      return { ok: true };
    },
    'PUT /api/company': (c) => {
      bad(profileProblems(c.body));
      company.company = withProfile(company.company, c.body);
      return { company: company.company, sites: company.sites, carParks: company.carParks, pools: company.pools };
    },
    // Q11 settings lock, as the API.
    'GET /api/settings/lock': () => settingsLockOf(company.company, state.rounds),
    'POST /api/settings/open': (c) => {
      deskOrThrow(c, 'config');
      const reason = reasonIn(c.body);
      if (!reason) throw new HttpError(400, 'reasonRequired', 'Say why the settings are opened');
      const lock: SettingsLock = { state: 'open', at: now, by: c.user!, reason };
      company.company = { ...company.company, settingsLock: lock };
      return lock;
    },
    'POST /api/settings/freeze': (c) => {
      deskOrThrow(c, 'config');
      const reason = reasonIn(c.body);
      const lock: SettingsLock = { state: 'frozen', at: now, by: c.user!, ...(reason ? { reason } : {}) };
      company.company = { ...company.company, settingsLock: lock };
      return lock;
    },
    'PUT /api/company/config': (c) => {
      if (!c.body || typeof c.body !== 'object' || Array.isArray(c.body)) bad(['A configuration object is required']);
      const next = mergeConfig(company.company, c.body);
      bad(configProblemsFor(next, { sites: company.sites, carParks: company.carParks }));
      const res = applyConfig(company.company, next, company.offers, company.roundPolicies);
      company.company = res.company;
      for (const o of res.changedOffers) putOffer(o);
      setNoUsablePtRatio(config().badPt.noUsablePtRatio);
      return { config: config(), source: 'company' };
    },
    'POST /api/sites': (c) => {
      bad(siteProblems(c.body));
      const taken = (x: string) => company.sites.some((s) => s.id === x);
      if (c.body.id) bad([idProblem(c.body.id, taken)]);
      const site = siteOf(c.body, c.body.id ?? newId(c.body.name, taken, 'site'));
      company.sites = [...company.sites, site];
      const cc = company.company;
      if (!config().defaultSiteId && cc.config) company.company = { ...cc, config: { ...cc.config, defaultSiteId: site.id } };
      return site;
    },
    'PUT /api/sites/:id': (c) => {
      if (!company.sites.some((s) => s.id === c.params.id)) notFound(`site ${c.params.id}`);
      bad(siteProblems(c.body));
      const site = siteOf(c.body, c.params.id!);
      company.sites = company.sites.map((s) => (s.id === site.id ? site : s));
      return site;
    },
    'DELETE /api/sites/:id': (c) => {
      const site = company.sites.find((s) => s.id === c.params.id) ?? notFound(`site ${c.params.id}`);
      const parks = company.carParks.filter((x) => x.siteId === site.id).length;
      const staff = employees.filter((e) => e.siteId === site.id).length;
      if (parks || staff) throw new HttpError(409, 'siteInUse', `${site.name} still has ${parks} car parks and ${staff} employees: move or remove them first`);
      company.sites = company.sites.filter((s) => s.id !== site.id);
      return { ok: true };
    },
    'DELETE /api/carparks/:id': (c) => {
      const cp = company.carParks.find((x) => x.id === c.params.id) ?? notFound(`car park ${c.params.id}`);
      const ids = new Set(company.pools.filter((p) => p.carParkId === cp.id).map((p) => p.id));
      const grants = state.grants.filter((g) => g.poolId && ids.has(g.poolId) && (g.endedOn ?? g.to) >= today()).length;
      const bookings = state.bookings.filter((b) => b.carParkId === cp.id && b.date >= today() && b.status === 'granted').length;
      const rounds = state.rounds.filter((r) => r.kind !== 'daily' && r.carParkIds.includes(cp.id)).length;
      if (grants || bookings || rounds) throw new HttpError(409, 'carParkInUse', `${cp.name} has ${grants} running spaces, ${bookings} booked days and ${rounds} rounds: it cannot be removed`);
      company.pools = company.pools.filter((p) => p.carParkId !== cp.id);
      company.carParks = company.carParks.filter((x) => x.id !== cp.id);
      for (const o of company.offers) if (o.carParkIds.includes(cp.id)) putOffer({ ...o, carParkIds: o.carParkIds.filter((x) => x !== cp.id) });
      return { ok: true };
    },
    'GET /api/round-policies': () => company.roundPolicies,
    'PUT /api/round-policies/:id': (c) => {
      const id = c.params.id!;
      if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(id)) bad(['A policy id is lower case letters, digits and dashes']);
      const before = company.roundPolicies.find((x) => x.id === id);
      const p = { ...c.body, id, lotterySeed: c.body?.lotterySeed ?? before?.lotterySeed ?? 1 };
      bad(policyProblems(p, company.pools, hiddenRuleFields(config())));
      company.roundPolicies = [...company.roundPolicies.filter((x) => x.id !== id), p];
      // 10 Dec: rounds the desk changed by hand keep their tiers.
      const follow = new Map(roundsAfterPolicySave(state.rounds, before, p).map((r) => [r.id, r]));
      state.rounds = state.rounds.map((r) => follow.get(r.id) ?? r);
      company.offers = offersWithConfig(company.offers, config(), company.roundPolicies);
      offerById.clear();
      for (const o of company.offers) offerById.set(o.id, o);
      ensureYearly();
      return p;
    },
    'PUT /api/exclusivity-groups': (c) => {
      bad(groupProblems(c.body, company.offers));
      company.exclusivityGroups = c.body;
      for (const o of company.offers) {
        const g = c.body.find((x: { offerIds: string[] }) => x.offerIds.includes(o.id))?.id;
        if (g !== o.exclusivityGroupId) {
          const { exclusivityGroupId: _old, ...rest } = o;
          putOffer(g ? { ...rest, exclusivityGroupId: g } : rest);
        }
      }
      return company.exclusivityGroups;
    },
    'POST /api/rounds': (c) => createYearly(c.body),
    'GET /api/sites/:id/next-round': (c) => nextRoundOf(c.params.id!, c.query?.get?.('offerId') ?? undefined),
  };
  // P8: desk users and reception (M9, A14), the API's rules (contract/reception.ts).
  {
    const deskOf = (c: Ctx) => company.deskUsers.find((u) => u.id === c.user);
    const scope = (c: Ctx) => {
      const mine = carParksOf(deskOf(c));
      return company.carParks.map((x) => x.id).filter((id) => !mine || mine.includes(id));
    };
    const parkIn = (c: Ctx, id: string | null) => {
      const cp = id ?? scope(c)[0] ?? notFound('car park');
      if (!company.carParks.some((x) => x.id === cp)) notFound(`car park ${cp}`);
      if (!scope(c).includes(cp)) throw new HttpError(403, 'notYourCarPark', `You do not work for car park ${cp}`);
      return cp;
    };
    const rowsOf = (cps: string[], date: IsoDate): ReceptionGateRow[] => cps.flatMap((cp) => gateRows(cp, date).map((r) => ({ ...r, carParkId: cp })));
    // B5 (Y4): as the API's extrasFor.
    const extrasOf = (cps: string[], date: IsoDate): LookupExtras => {
      const full = fullSlot(config());
      return {
        releases: releasesForLookup(state.releases, new Map(state.grants.map((g) => [g.id, g])), empById, date, cps, (r) => slotWithin(config(), { slotId: full.id }, r)),
        laterPlates: laterPlatesOf(state.grants, date),
        replacedPlates: replacedPlatesOf(state.grants, date),
        freeDaySpaces: (cp) => spacesLeft([cp], date),
        siteIds: [...new Set(cps.map((cp) => company.carParks.find((x) => x.id === cp)?.siteId).filter((x): x is string => !!x))],
      };
    };
    const deskOnly = (c: Ctx) => {
      if (!deskOf(c)) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
    };
    h['GET /api/desk-users'] = (c) => (deskOnly(c), company.deskUsers);
    h['PUT /api/desk-users'] = (c) => {
      deskOnly(c);
      const problems = deskUsersProblems(c.body, new Set(company.carParks.map((x) => x.id)), new Set(company.sites.map((x) => x.id)));
      if (problems.length) throw new HttpError(400, 'badRequest', problems.join('; '));
      const list = cleanDeskUsers(c.body as DeskUser[]);
      if (!list.some((u) => u.id === c.user && u.role === 'mobilityManager')) throw new HttpError(400, 'badRequest', 'You cannot remove your own mobility manager role');
      company.deskUsers = list;
      return list;
    };
    h['GET /api/reception/today'] = (c) => {
      deskOnly(c);
      const cp = parkIn(c, c.query.get('carParkId'));
      const date = c.query.get('date') ?? today();
      return receptionList(cp, date, gateRows(cp, date));
    };
    h['GET /api/reception/plate'] = (c) => {
      deskOnly(c);
      const plate = (c.query.get('plate') ?? '').trim();
      const date = c.query.get('date') ?? today();
      if (!plateKey(plate)) return { plate, date, found: null };
      const cps = c.query.get('carParkId') ? [parkIn(c, c.query.get('carParkId'))] : scope(c);
      return forReception(plateLookup(plate, date, rowsOf(cps, date), employees, extrasOf(cps, date)));
    };
    // JM task 2 (O6, O8), as the API: taxis for visitors, booked by reception, the fare entered after the ride.
    h['GET /api/reception/taxis'] = (c) => {
      deskOnly(c);
      return taxiRows(state.requests, employees, { state: c.query.get('state') === 'all' ? 'all' : 'open', now });
    };
    h['POST /api/reception/taxis/:id'] = (c) => {
      deskOnly(c);
      const d = deskOf(c)!;
      if (!canWrite(d, 'reception')) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      const r = state.requests.find((x) => x.id === c.params.id);
      const res = receptionTaxiStep(r, c.body as TaxiStepBody, { now, by: d.id });
      if ('bad' in res) throw new HttpError(res.status, res.status === 404 ? 'notFound' : res.status === 400 ? 'badRequest' : 'conflict', res.bad);
      Object.assign(r!, res.request);
      return r;
    };
    // B5 (Q3): "Let in" a permit holder who released today, as the API (routes/reception.ts letIn).
    h['POST /api/reception/let-in'] = (c) => {
      deskOnly(c);
      const d = deskOf(c)!;
      if (!canWrite(d, 'reception')) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      const b = c.body as Partial<LetInBody> | undefined;
      if (!b || typeof b.releaseId !== 'string' || typeof b.carParkId !== 'string') throw new HttpError(400, 'badRequest', 'carParkId and releaseId are required');
      const cp = parkIn(c, b.carParkId);
      const rel = state.releases.find((r) => r.id === b.releaseId) ?? notFound(`release ${b.releaseId}`);
      if (rel.carParkId !== cp || rel.date !== today() || rel.undoneAt) throw new HttpError(409, 'notReleasedToday', 'This person has not released a space here today');
      const e = empById.get(rel.employeeId) ?? notFound(`employee ${rel.employeeId}`);
      const g = state.grants.find((x) => x.id === rel.grantId);
      const x = releasesForLookup([rel], new Map(g ? [[g.id, g]] : []), new Map([[e.id, e]]), today(), [cp], () => true)[0];
      const plate = x?.plate ?? null;
      if (!rel.rebookedBy) {
        rel.undoneAt = now;
        notifyOne(letInNews('tookBack', e.id));
        return { outcome: 'tookBack', name: nameOf(e), plate, carParkId: cp, ...(x?.space ? { space: x.space } : {}) } satisfies LetInResult;
      }
      const bid = nid('B-R');
      const spot = takeDaySpace(cp, bid) ?? (() => { throw new HttpError(409, 'noFreeSpace', 'Your space was given to someone else today and no day space is free: the person parks elsewhere today'); })();
      state.bookings.push({ id: bid, employeeId: e.id, ...spot, date: today(), part: 'full', slotId: fullSlot(config()).id, status: 'granted', createdAt: now, madeBy: { deskUserId: d.id, at: now }, ...(plate ? { plate } : {}) });
      notifyOne(letInNews('daySpace', e.id));
      return { outcome: 'daySpace', name: nameOf(e), plate, carParkId: cp } satisfies LetInResult;
    };
    // B5 (QW1): the desk closes an incident on its to-do list.
    h['POST /api/desk/incidents/:id/close'] = (c) => {
      deskOnly(c);
      const d = deskOf(c)!;
      if (d.readOnly && !(d.role === 'reception' && canWrite(d, 'reception'))) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      const inc = incidents.find((i) => i.id === c.params.id) ?? notFound(`incident ${c.params.id}`);
      if (d.role === 'reception' && !scope(c).includes(inc.carParkId)) throw new HttpError(403, 'notYourCarPark', `You do not work for car park ${inc.carParkId}`);
      const reason = typeof c.body?.reason === 'string' ? c.body.reason.trim() : '';
      if (!inc.closedAt && !reason) throw new HttpError(400, 'badRequest', 'Closing an incident needs a reason: say what was done about it');
      if (!inc.closedAt) Object.assign(inc, { closedAt: now, closedBy: d.id, closeReason: reason });
      return inc;
    };
    // B5 (QW1): an employee's report, and the space offered after it, as the API.
    const nearestOf = (cp: string) => {
      const site = company.carParks.find((x) => x.id === cp)?.siteId;
      return nearestSpace(cp, company.carParks.filter((x) => x.siteId === site && x.kind !== 'rented').map((x) => ({ carParkId: x.id, free: spacesLeft([x.id], today()) })));
    };
    // As the API's parkingRightToday: a granted day at the site, or a permit there not released all day.
    const rightToday = (employeeId: string, siteId: string | undefined): { booking?: (typeof state.bookings)[number] } | null => {
      if (!siteId) return null;
      const siteOf = (cp?: string) => company.carParks.find((x) => x.id === cp)?.siteId;
      const d = today();
      const booking = state.bookings.find((x) => x.employeeId === employeeId && x.date === d && x.status === 'granted' && !x.incidentId && siteOf(x.carParkId) === siteId);
      if (booking) return { booking };
      const full = fullSlot(config());
      const released = new Set(state.releases.filter((r) => r.employeeId === employeeId && r.date === d && !r.undoneAt && slotWithin(config(), { slotId: full.id }, r)).map((r) => r.grantId));
      return state.grants.some((g) => g.employeeId === employeeId && (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.crewRole !== 'passenger' && g.from <= d && d <= (g.endedOn ?? g.to) && siteOf(g.carParkId) === siteId && !released.has(g.id)) ? {} : null;
    };
    h['POST /api/me/incidents'] = (c) => {
      const e = me(c);
      const b = c.body as MeIncidentBody;
      const problems = meIncidentProblems(b, (id) => company.carParks.some((x) => x.id === id));
      if (problems.length) throw new HttpError(400, 'badRequest', problems.join('; '));
      const own = state.grants.find((g) => g.employeeId === e.id && (g.kind === 'permit' || g.kind === 'carpoolPermit') && g.carParkId === b.carParkId && g.from <= today() && today() <= (g.endedOn ?? g.to))?.space;
      const inc = incidentOfReport(b, nid('INC'), e.id, now, own);
      const key = plateKey(inc.plate);
      const owner = key ? employees.find((x) => x.id !== e.id && (x.declared.plates ?? []).concat((x.vehicles ?? []).map((v) => v.plate)).some((p) => plateKey(p) === key)) : undefined;
      incidents.push({ ...inc, ...(owner ? { employeeId: owner.id } : {}) });
      const right = rightToday(e.id, company.carParks.find((x) => x.id === b.carParkId)?.siteId);
      return { incident: inc, nearest: right ? nearestOf(b.carParkId) : null, ...(right ? {} : { noRightToday: true as const }) } satisfies MeIncidentResult;
    };
    h['POST /api/me/incidents/:id/take'] = (c) => {
      const e = me(c);
      const inc = incidents.find((i) => i.id === c.params.id) ?? notFound(`incident ${c.params.id}`);
      if (inc.by !== e.id || inc.reportedBy !== 'employee') throw new HttpError(403, 'notYours', 'Only your own report');
      if (inc.at.slice(0, 10) !== today()) throw new HttpError(409, 'notToday', 'The space is offered on the day of the report only');
      if (inc.bookingId) throw new HttpError(409, 'alreadyTaken', 'You already have a space for this report');
      // Review fix, as the API: only someone who could park at this site today, one free space a day.
      const right = rightToday(e.id, company.carParks.find((x) => x.id === inc.carParkId)?.siteId);
      if (!right) throw new HttpError(409, 'noRightToday', 'You have no space at this site today: book a day instead');
      if (state.bookings.some((x) => x.employeeId === e.id && x.date === today() && x.status === 'granted' && x.incidentId)) throw new HttpError(409, 'alreadyTaken', 'You already have a space for today after a report');
      const near = nearestOf(inc.carParkId) ?? (() => { throw new HttpError(409, 'noFreeSpace', 'No day space is free at your site now'); })();
      const plate = e.vehicles?.find((v) => v.kind === 'car')?.plate ?? e.declared.plates?.[0];
      const id = nid('B-I');
      const spot = takeDaySpace(near.carParkId, id) ?? (() => { throw new HttpError(409, 'noFreeSpace', 'No day space is free at your site now'); })();
      if (right.booking) right.booking.status = 'cancelled';
      state.bookings.push({ id, employeeId: e.id, ...spot, date: today(), part: 'full', slotId: fullSlot(config()).id, status: 'granted', createdAt: now, incidentId: inc.id, ...(plate ? { plate } : {}) });
      inc.bookingId = id;
      const { employeeId: _owner, ...mine } = inc;
      return { incident: mine, carParkId: near.carParkId, bookingId: id } satisfies TakeSpaceResult;
    };
    h['GET /api/reception/incidents'] = (c) => {
      deskOnly(c);
      const allowed = new Set(scope(c));
      const cp = c.query.get('carParkId');
      if (cp && !allowed.has(cp)) throw new HttpError(403, 'notYourCarPark', `You do not work for car park ${cp}`);
      const date = c.query.get('date');
      return incidents.filter((i) => allowed.has(i.carParkId) && (!cp || i.carParkId === cp) && (!date || i.at.slice(0, 10) === date)).sort((a, b) => b.at.localeCompare(a.at));
    };
    h['POST /api/reception/access'] = (c) => {
      deskOnly(c);
      const d = deskOf(c)!;
      if (!canWrite(d, 'reception')) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      const allowed = new Set(scope(c));
      const b = c.body as DayAccessBody;
      const problems = dayAccessProblems(b, (id) => allowed.has(id), (id) => empById.has(id));
      if (problems.length) throw new HttpError(400, 'badRequest', problems.join('; '));
      const a = dayAccessOf(b, nid('DA'), today(), d.id, now);
      dayAccess.push(a);
      return a;
    };
    // Cyprien 14 Dec: as the API, reception ticks a visitor in; the host gets a note.
    h['POST /api/reception/visitors/:id/arrived'] = (c) => {
      deskOnly(c);
      const d = deskOf(c)!;
      if (!canWrite(d, 'reception')) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      const undo = (c.body as { undo?: boolean } | undefined)?.undo === true;
      const i = state.bookings.findIndex((x) => x.id === c.params.id);
      const b = i >= 0 ? state.bookings[i] : undefined;
      const p = arrivalProblem(b, today(), undo);
      if (p) throw new HttpError(p.status, p.code, p.message);
      if (!scope(c).includes(b!.carParkId)) throw new HttpError(403, 'notYourCarPark', `You do not work for car park ${b!.carParkId}`);
      const next = withArrival(b!, d.id, now, undo);
      state.bookings[i] = next;
      if (!undo && empById.has(next.employeeId)) notifyOne(visitorArrivedNews(next, now));
      return { bookingId: next.id, visitor: next.visitor!, ...(next.arrivedAt ? { arrivedAt: next.arrivedAt } : {}) };
    };
    h['DELETE /api/reception/access/:id'] = (c) => {
      deskOnly(c);
      const d = deskOf(c)!;
      if (!canWrite(d, 'reception')) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      const a = dayAccess.find((x) => x.id === c.params.id) ?? notFound(`day access ${c.params.id}`);
      if (!scope(c).includes(a.carParkId)) throw new HttpError(403, 'notYourCarPark', `You do not work for car park ${a.carParkId}`);
      dayAccess = dayAccess.filter((x) => x.id !== a.id);
      return a;
    };
    h['POST /api/reception/incidents'] = (c) => {
      deskOnly(c);
      const d = deskOf(c)!;
      if (!canWrite(d, 'reception')) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
      const allowed = new Set(scope(c));
      const b = c.body as IncidentBody;
      const problems = incidentProblems(b, (id) => allowed.has(id));
      if (problems.length) throw new HttpError(400, 'badRequest', problems.join('; '));
      const owner = plateLookup(b.plate, today(), rowsOf([b.carParkId], today()), employees).employeeId;
      const inc: Incident = { id: nid('INC'), at: now, by: d.id, carParkId: b.carParkId, plate: b.plate.trim().toUpperCase(), ...(owner ? { employeeId: owner } : {}), kind: b.kind, text: b.text.trim() };
      incidents.push(inc);
      return inc;
    };
  }
  // P7: payroll month close (M8) and statements (M10), as the API (routes/payroll.ts) on engine/payroll.ts.
  const payrollInputs = (): PayrollInputs => {
    const cache = new Map<string, LedgerLine[]>();
    const ctx = occCtx();
    const inp: PayrollInputs = {
      today: today(),
      config: config(),
      employees,
      ledger: (m) => cache.get(m) ?? (cache.set(m, ledgerForMonth(m, ctx, employees)), cache.get(m)!),
      months: payrollMonths,
      grants: state.grants,
      bookings: state.bookings,
      releases: state.releases,
      offers: company.offers,
    };
    if (!payrollFrozen) {
      payrollFrozen = true;
      payrollMonths = freezeSeededMonths(inp, (m, at) => ledgerForMonth(m, { ...ctx, grants: grantsAsOf(state.grants, at) }, employees));
      inp.months = payrollMonths;
    }
    return inp;
  };
  const payrollMonthParam = (m: string | undefined) => (m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : bad([`month is YYYY-MM`]) as never);
  const yearParamOf = (v: string | null | undefined) => {
    const y = v ?? today().slice(0, 4);
    if (!/^\d{4}$/.test(y)) bad(['year is YYYY']);
    return Number(y);
  };
  const deskOnly = (c: Ctx) => {
    const d = company.deskUsers.find((u) => u.id === c.user);
    if (c.user && !d) throw new HttpError(403, 'deskOnly', 'This is for the mobility desk');
  };
  Object.assign(h, {
    'GET /api/payroll/:month': (c: Ctx) => {
      deskOnly(c);
      return payrollMonthView(payrollMonthParam(c.params.month), payrollInputs());
    },
    'POST /api/payroll/:month/close': (c: Ctx) => {
      const d = company.deskUsers.find((u) => u.id === c.user);
      if (!d) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
      if (!ROLE_ACCESS[d.role]?.write.includes('payroll')) throw new HttpError(403, 'readOnly', `${d.name} cannot close payroll months`);
      const month = payrollMonthParam(c.params.month);
      const inp = payrollInputs();
      const problem = closeProblem(month, inp);
      if (problem) throw new HttpError(409, problem, problem === 'alreadyClosed' ? 'This month is already closed; later decisions go into the next open month as corrections.' : problem === 'future' ? 'This month has not started yet.' : 'Close the month before first: months close in order.');
      const closed = closeMonth(month, inp, d.id, now);
      payrollMonths = [...payrollMonths.filter((m) => m.month !== month), closed];
      return withoutLines(closed);
    },
    'GET /api/payroll/year/:year': (c: Ctx) => {
      deskOnly(c);
      return payrollYear(yearParamOf(c.params.year), payrollInputs());
    },
    'GET /api/me/statement': (c: Ctx) => statementOf(me(c).id, yearParamOf(c.query.get('year')), payrollInputs()),
    'GET /api/desk/people/:id/statement': (c: Ctx) => {
      deskOnly(c);
      const e = empById.get(c.params.id!) ?? notFound(`employee ${c.params.id}`);
      return statementOf(e.id, yearParamOf(c.query.get('year')), payrollInputs());
    },
  } satisfies Record<string, Handler>);

  // P5: news (M10), settings, the outbox and round campaigns (M6): the same rules as the API
  // (contract/notify.ts, contract/campaign.ts); afterWrite below runs after every write route.
  const notifyOne = (news: News): Notification => {
    const employee = empById.get(news.employeeId) ?? notFound(`employee ${news.employeeId}`);
    const { notification, email } = notify(news, { employee, config: config(), now, id: nid('N'), emailId: '' });
    notifications.push(notification);
    if (email) outbox.push({ ...email, id: nid('MAIL') });
    return notification;
  };

  // Survey work package (14 Dec 2026): helpers of the survey routes, the same rules as the API.
  const surveyIn = (e: Employee): SurveyInput => {
    const asked = notifications.filter((n) => n.employeeId === e.id && n.kind === 'survey' && n.action?.kind === 'weekCheck').map((n) => n.at.slice(0, 10)).sort().pop();
    return {
      employee: e,
      config: config(),
      campaigns: surveys,
      answers: state.survey.filter((a) => a.employeeId === e.id),
      grants: state.grants.filter((g) => g.employeeId === e.id),
      offers: company.offers,
      crews,
      releases: state.releases.filter((r) => r.employeeId === e.id),
      commute: commuteOf.get(e.id),
      moves: addressChanges.filter((m) => m.employeeId === e.id && m.kind !== 'correction'),
      ...(asked ? { askedOn: asked } : {}),
      today: today(),
    };
  };
  const surveyGuard = <T,>(f: () => T): T => {
    try {
      return f();
    } catch (err) {
      if (err instanceof SurveyInputError) throw new HttpError(400, 'badRequest', err.message);
      throw err;
    }
  };
  const putSurvey = (a: SurveyAnswer) => {
    state.survey = [...state.survey.filter((x) => !(x.employeeId === a.employeeId && x.year === a.year)), a];
  };
  const saveSurvey = (sc: SurveyCampaign) => {
    surveys = [...surveys.filter((x) => x.year !== sc.year), sc].sort((a, b) => a.year - b.year);
  };
  const surveyYearOf = (v: string | undefined): number => {
    const y = Number(v);
    if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new HttpError(400, 'badRequest', 'year is a year (2026)');
    return y;
  };
  const surveyCampaignView = (sc: SurveyCampaign) => {
    const st = surveyStateOf(sc, today());
    const state2 = st === 'none' ? 'draft' : st;
    const next = nextReminder(sc, today());
    const answered = new Set(surveyAnswers(state.survey, sc.year).map((a) => a.employeeId));
    return { campaign: sc, state: state2, progress: surveyProgress(sc, state.survey, employees, state2 === 'open'), nextReminder: next ? { on: next, people: surveyAudienceOf(sc, employees).filter((e) => !answered.has(e.id)).length } : null };
  };
  /** As the API's daily survey job: opening news, the due reminder, closing; week checks after a change. */
  const surveyTick = (force = false) => {
    if (!modulesOf(config()).survey) return;
    if (!force && surveyTickOn === today()) return;
    surveyTickOn = today();
    for (const sc of surveys) {
      if (!sc.launchedAt) continue;
      const due = surveyDue(sc, today(), now);
      if (due.next === sc) continue;
      saveSurvey(due.next);
      if (!due.open && !due.reminder) continue;
      const answered = new Set(surveyAnswers(state.survey, sc.year).map((a) => a.employeeId));
      for (const e of surveyAudienceOf(sc, employees)) {
        if (answered.has(e.id) || (e.employment?.from && e.employment.from > today())) continue;
        const w = windowFor(sc, e);
        if (w.to < today()) continue;
        notifyOne(due.open ? surveyOpenNews(e.id, sc, w.to) : surveyReminderNews(e.id, sc, w.to));
      }
    }
    for (const e of employees) {
      if (e.employment?.to && e.employment.to < today()) continue;
      const v = weekCheckViewOf(surveyIn(e));
      if (v.due && !v.surveyOpen) notifyOne(weekCheckNews(e.id, v.due.reason));
    }
  };
  const campaignInput = () => ({ employees, requests: state.requests, grants: state.grants, carParks: company.carParks });
  const sendStep = (round: Round, step: 'announce' | 'reminder', people: string[]) => people.flatMap((id) => (empById.get(id) ? [notifyOne(campaignNews(round, step, empById.get(id)!, offerById.get(round.offerId))).id] : []));
  type Before = { decisions: Map<string, ParkingRequest['decision']>; messageIds: Set<string>; published: Set<string>; crews: Map<string, string> };
  const beforeWrite = (): Before => ({
    crews: new Map(crews.map((c) => [c.id, JSON.stringify(c)])),
    decisions: new Map(state.requests.map((r) => [r.id, r.decision ? { ...r.decision } : undefined])),
    messageIds: new Set(messages.map((m) => m.id)),
    published: new Set(state.rounds.filter((r) => r.status === 'published').map((r) => r.id)),
  });
  const afterWrite = (b: Before, user: string | null) => {
    const newMessages = messages.filter((m) => !b.messageIds.has(m.id));
    const touched = new Set(newMessages.map((m) => m.requestId));
    const changed = state.requests.filter((r) => touched.has(r.id) || !b.decisions.has(r.id) || (r.decision?.at ?? '') !== (b.decisions.get(r.id)?.at ?? '') || r.decision?.outcome !== b.decisions.get(r.id)?.outcome);
    const self = user && empById.has(user) ? user : undefined;
    const news = newsFromChanges(changed.map((after) => ({ before: { decision: b.decisions.get(after.id) }, after })), newMessages, { offerOf: (r) => offerById.get(r.offerId), employee: (id) => empById.get(id), round: (id) => roundForNews(state.rounds.find((x) => x.id === id)), carParkName: (id) => company.carParks.find((x) => x.id === id)?.name }, self);
    for (const n of news) notifyOne(n);
    // U5 / B4, as the API: crew changes made by this write (confirmed, left, asked, driver away).
    const crewChanges = crews.filter((c) => b.crews.get(c.id) !== JSON.stringify(c)).map((after) => ({ before: b.crews.has(after.id) ? (JSON.parse(b.crews.get(after.id)!) as CarpoolCrew) : undefined, after }));
    if (crewChanges.length) {
      const standardChf = (crew: CarpoolCrew) => {
        const g = crew.grantId ? state.grants.find((x) => x.id === crew.grantId) : undefined;
        const permits = company.offers.filter((o) => o.type === 'yearlyPermit' && o.active);
        const permit = permits.find((o) => !!g?.carParkId && o.carParkIds.includes(g.carParkId)) ?? permits[0];
        return permit?.price ? ((g?.carParkId ? permit.price.byCarPark?.[g.carParkId] : undefined) ?? permit.price.chf) : undefined;
      };
      for (const n of crewNews(crewChanges, { employee: (id) => empById.get(id), standardChf }, today())) notifyOne(n);
    }
    for (const r of state.rounds) if (r.kind === 'yearly' && r.status === 'published' && !b.published.has(r.id)) r.campaign = resultsSent(campaignOf(r, offerById.get(r.offerId)), now, news.filter((n) => n.roundId === r.id && n.kind === 'decision').length);
    for (const r of state.rounds) {
      for (const d of dueSteps(r, today())) {
        const people = audienceOf(r, d, campaignInput());
        sendStep(r, d.step as 'announce' | 'reminder', people);
        r.campaign = markSent(r.campaign!, d.id, now, people.length);
      }
    }
    // Q3, as the API: the "first day is coming" welcome, 5 working days before.
    for (const n of welcomesDue(employees, notifications, today(), (d) => cal().isWorkingDay(d), modulesOf(config()).parking)) notifyOne(n);
    const dueAt = atLocal(today(), config().notifications?.digestAt ?? '17:00');
    if (Date.parse(now) >= Date.parse(dueAt)) {
      const byPerson = new Map<string, Notification[]>();
      for (const n of notifications) if (!n.emailedAt && Date.parse(n.at) <= Date.parse(dueAt)) byPerson.set(n.employeeId, [...(byPerson.get(n.employeeId) ?? []), n]);
      for (const [id, list] of byPerson) {
        const e = empById.get(id);
        if (!e || emailPreferenceOf(e, config()) !== 'digest') continue;
        const mail = digestEmail(e, list, nid('MAIL'), now);
        if (!mail) continue;
        outbox.push(mail);
        for (const n of list) n.emailedAt = now;
      }
    }
  };
  const deskOrThrowP5 = (c: Ctx, write: boolean) => deskOrThrow(c, write);
  const settingsOf = (e: Employee): MySettings => ({ email: emailPreferenceOf(e, config()), language: e.language });
  Object.assign(h, {
    'GET /api/me/notifications': (c: Ctx) => notificationList(notifications, me(c).id),
    'POST /api/me/notifications/read': (c: Ctx) => {
      const e = me(c);
      const ids: unknown = c.body?.ids;
      if (ids !== undefined && (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string'))) throw new HttpError(400, 'badRequest', 'ids is a list of notification ids');
      const read = new Map(markNewsRead(notifications, e.id, now, ids as string[] | undefined).map((n) => [n.id, n]));
      notifications = notifications.map((n) => read.get(n.id) ?? n);
      return notificationList(notifications, e.id);
    },
    'GET /api/me/settings': (c: Ctx) => settingsOf(me(c)),
    'PUT /api/me/settings': (c: Ctx) => {
      const e = me(c);
      const b = c.body as Partial<MySettings> | undefined;
      if (!b || typeof b !== 'object') throw new HttpError(400, 'badRequest', 'Send email and/or language');
      if (b.email !== undefined && !['each', 'digest', 'off'].includes(b.email)) throw new HttpError(400, 'badRequest', 'email is one of each, digest, off');
      const langs = company.company.languages?.length ? company.company.languages : (['fr', 'en', 'de', 'it'] as const);
      if (b.language !== undefined && !(langs as readonly string[]).includes(b.language)) throw new HttpError(400, 'badRequest', `language is one of ${langs.join(', ')}`);
      if (b.email) e.notify = { email: b.email };
      if (b.language) e.language = b.language;
      return settingsOf(e);
    },
    'GET /api/desk/outbox': (c: Ctx) => {
      deskOrThrowP5(c, false);
      // U5: today's digests not sent yet, listed with their send time.
      const dueAt = atLocal(today(), config().notifications?.digestAt ?? '17:00');
      const scheduled = Date.parse(now) < Date.parse(dueAt) && !c.query.get('roundId') ? scheduledDigests(employees, notifications, config(), now).map((m) => ({ ...m, at: dueAt })) : [];
      return outboxList([...outbox, ...scheduled], { employeeId: c.query.get('employeeId'), roundId: c.query.get('roundId') });
    },
    'GET /api/rounds/:id/campaign': (c: Ctx) => {
      deskOrThrowP5(c, false);
      const r = roundById(c.params.id!);
      return campaignView(r, campaignInput(), offerById.get(r.offerId), nameOf);
    },
    'PUT /api/rounds/:id/campaign': (c: Ctx) => {
      deskOrThrowP5(c, true);
      const r = roundById(c.params.id!);
      if (r.kind !== 'yearly') throw new HttpError(409, 'notYearly', 'Campaigns are for yearly rounds');
      const current = campaignOf(r, offerById.get(r.offerId));
      const problem = campaignProblem(c.body, current, today());
      if (problem) throw new HttpError(400, 'badRequest', problem);
      const campaign = firstStored(r, cleanCampaign(c.body as RoundCampaign, current, r.id), today());
      const moved = movedClose(r, campaign);
      if (moved && 'problem' in moved) throw new HttpError(400, 'badRequest', moved.problem);
      if (moved && 'closesAt' in moved) r.closesAt = moved.closesAt;
      r.campaign = campaign;
      return campaignView(r, campaignInput(), offerById.get(r.offerId), nameOf);
    },
    'POST /api/rounds/:id/campaign/remind': (c: Ctx) => {
      deskOrThrowP5(c, true);
      const r = roundById(c.params.id!);
      if (r.kind !== 'yearly') throw new HttpError(409, 'notYearly', 'Campaigns are for yearly rounds');
      if (r.status === 'published') throw new HttpError(409, 'published', 'The round is published: its results went out');
      const ids: unknown = c.body?.employeeIds;
      if (ids !== undefined && (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string'))) throw new HttpError(400, 'badRequest', 'employeeIds is a list of employee ids');
      const people = (ids as string[] | undefined) ?? notAskedOf(r, campaignInput()).people.map((p) => p.employeeId);
      for (const id of people) if (!empById.has(id)) notFound(`employee ${id}`);
      const blocked = remindProblem(r, ids ? 'all' : 'notAsked', today());
      if (blocked) throw new HttpError(409, blocked.code, blocked.message);
      const sent = sendStep(r, 'reminder', people);
      const cur = firstStored(r, campaignOf(r), today());
      r.campaign = { ...cur, dates: [...cur.dates, { id: `${r.id}-reminder-now-${nid('CR')}`, step: 'reminder' as const, on: today(), audience: ids ? ('all' as const) : ('notAsked' as const), sentAt: now, reached: sent.length }].sort((a, b) => a.on.localeCompare(b.on)) };
      return { reminded: sent.length, notificationIds: sent };
    },
  } satisfies Partial<Record<RouteKey, Handler>>);

  // Pending routes: GETs answer the empty view of PENDING_GETS (D0), writes 501 naming the task.
  /** `write`: true = any write (read-only users refused); an area = the role must write that area (as the API's deskWrite). */
  const viewerOf = (c: Ctx) => company.deskUsers.find((u) => u.id === c.user)?.role === 'viewer';
  // A4: the mock's audit log (see the audit handlers).
  let auditLinesP: Promise<AuditEvent[]> | null = null;
  const mockAuditLines = (): Promise<AuditEvent[]> =>
    (auditLinesP ??= (async () => {
      const drafts = demoAuditHistory({ company: fx.company, seed: opts.seed ?? fx.seed, until: new Date(now).toISOString() });
      const tails: Record<string, { seq: number; hash: string } | null> = { changes: null, access: null, security: null };
      const out: AuditEvent[] = [];
      let parent: number | undefined;
      for (const d of drafts) {
        const draft = d.cause === -1 ? (parent !== undefined ? { ...d, cause: parent } : (({ cause: _c, ...rest }) => rest)(d)) : d;
        const line = await chainLine(draft, tails[d.stream] ?? null);
        tails[d.stream] = { seq: line.seq, hash: line.hash };
        if (d.stream === 'changes' && d.cause === undefined) parent = line.seq;
        out.push(line);
      }
      // A5: the same alert rules as the API, run once over the history.
      const alerts = alertsFor(out, newAlertWatch(), { config: config(), deskUsers: company.deskUsers, roundRunning: (at) => roundRunningAt(state.rounds, at) });
      for (const d of alerts) {
        const line = await chainLine(d, tails[d.stream] ?? null);
        tails[d.stream] = { seq: line.seq, hash: line.hash };
        out.push(line);
      }
      return out;
    })());
  /** A5: alerts closed in the mock (it logs nothing live, so the close is kept here). */
  const mockAlertCloses = new Map<string, { closedBy: string; closedAt: string; note?: string }>();
  const mockAlerts = async (): Promise<AuditAlert[]> =>
    alertsOf(await mockAuditLines(), (id) => mockAuditNames.desk(id) ?? mockAuditNames.person(id)).map((a) => {
      const c = mockAlertCloses.get(a.id);
      return c ? { ...a, state: 'closed' as const, ...c } : a;
    });
  const mockAuditStatus = async (): Promise<AuditChainStatus> => {
    const lines = await mockAuditLines();
    const at = new Date(now).toISOString();
    const streams: AuditChainStatus['streams'] = [];
    for (const stream of AUDIT_STREAM_LIST) {
      const mine = lines.filter((l) => l.stream === stream);
      const check = await verifyChain(mine);
      streams.push({ stream, verifiedSeq: check.ok ? (mine.at(-1)?.seq ?? 0) : check.seq - 1, verifiedAt: at, ...(check.ok ? {} : { problem: { seq: check.seq, why: check.why } }) });
    }
    return { ok: streams.every((s) => !s.problem), streams };
  };
  const mockAuditNames: AuditNames = {
    desk: (id) => company.deskUsers.find((u) => u.id === id)?.name,
    person: (id) => {
      const e = empById.get(id);
      return e ? nameOf(e) : undefined;
    },
  };

  const parkingUseOf = (c: Ctx) => {
    const year = today().slice(0, 4);
    const role = company.deskUsers.find((u) => u.id === c.user)?.role;
    // As the API: a period is two dates in order, a site must exist.
    const from = c.query.get('from') || `${year}-01-01`;
    const to = c.query.get('to') || `${year}-12-31`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new HttpError(400, 'badRequest', 'from and to are dates (YYYY-MM-DD)');
    if (to < from) throw new HttpError(400, 'badRequest', 'to is on or after from');
    const siteId = c.query.get('siteId') || undefined;
    if (siteId && !company.sites.some((s) => s.id === siteId)) throw new HttpError(404, 'notFound', `No site ${siteId}`);
    return parkingUse({
      ctx: occCtx(),
      requests: state.requests,
      employees,
      homeKm: new Map([...commuteOf].map(([id, r]) => [id, r.homeKm])),
      from,
      to,
      today: today(),
      siteId,
      withGrade: role === 'hr',
    });
  };
  const deskOrThrow = (c: Ctx, write: boolean | DeskArea) => {
    const d = company.deskUsers.find((u) => u.id === c.user);
    if (!d) throw new HttpError(c.user ? 403 : 401, c.user ? 'deskOnly' : 'noUser', 'This is for the mobility desk');
    if (write && (typeof write === 'string' ? !ROLE_ACCESS[d.role].write.includes(write) : d.readOnly)) throw new HttpError(403, 'readOnly', `${d.name} has read-only access`);
  };

  // F7: travel claims (E10, A17) over the mock state, with the API's rules (contract/claims.ts).
  const claimApi = claimOps({
    config,
    today,
    now: () => now,
    claims: () => fleet.claims,
    putClaim: (x) => upsert(fleet.claims, x),
    trips: () => fleet.trips,
    putTrip: (t) => upsert(fleet.trips, t),
    employee: (id) => {
      const e = empById.get(id);
      const pass = fleet.passes[id];
      return e ? { ...e, ...(pass ? { ptPass: pass } : {}) } : undefined;
    },
    putPass: (id, pass) => {
      fleet.passes[id] = pass;
    },
    who: (id) => {
      const e = empById.get(id);
      return { id, name: e ? `${e.firstName} ${e.lastName}` : id, department: e?.department ?? '' };
    },
    vehicles: () => fleet.vehicles,
    damage: () => fleet.damage,
    fleetBooking: (id) => fleet.bookings.find((b) => b.id === id),
    putFleetBooking: (b) => upsert(fleet.bookings, b),
    payrollMonths: () => payrollInputs().months,
    receiptUrl: (x) => {
      if (!x.receipt) return undefined;
      if (x.receipt.startsWith('sample-receipt-')) return `data:application/pdf;base64,${toBase64(sampleReceiptPdf(x, empById.get(x.employeeId)))}`;
      return files.find((f) => f.fileId === x.receipt)?.fileUrl;
    },
    notify: (n) => void notifyOne(n),
    newId: (p) => nid(p.replace(/-$/, '')),
    deskName: (id) => company.deskUsers.find((u) => u.id === id)?.name,
    site: (id) => company.sites.find((x) => x.id === id),
  });
  const claimRun = <T,>(f: () => T): T => {
    try {
      return f();
    } catch (e) {
      if (e instanceof ClaimError) throw new HttpError(e.status, e.code, e.message);
      throw e;
    }
  };
  Object.assign(h, {
    'GET /api/me/claims': (c: Ctx) => claimApi.mine(me(c).id),
    'POST /api/me/claims': (c: Ctx) => claimRun(() => claimApi.send(me(c).id, c.body as ClaimBody)),
    'POST /api/me/claims/:id/answer': (c: Ctx) => claimRun(() => claimApi.answer(me(c).id, c.params.id!, c.body as ClaimAnswerBody)),
    'PUT /api/me/pt-pass': (c: Ctx) => claimRun(() => claimApi.setPass(me(c).id, c.body as PtPassBody)),
    'GET /api/travel/inbox': (c: Ctx) => {
      deskOrThrow(c, false);
      return claimApi.inbox(c.query.get('month'));
    },
    'GET /api/travel/claims': (c: Ctx) => {
      deskOrThrow(c, false);
      return claimApi.list({ month: c.query.get('month'), status: c.query.get('status'), employeeId: c.query.get('employeeId') });
    },
    'POST /api/travel/claims/:id/decide': (c: Ctx) => {
      deskOrThrow(c, 'travel');
      return claimRun(() => claimApi.decide(c.params.id!, c.body as ClaimDecideBody, c.user!));
    },
    'GET /api/travel/trips': (c: Ctx) => {
      deskOrThrow(c, false);
      return claimApi.tripList({ view: c.query.get('view'), month: c.query.get('month'), employeeId: c.query.get('employeeId') });
    },
    'GET /api/travel/trips/:id': (c: Ctx) => {
      deskOrThrow(c, false);
      return claimRun(() => claimApi.tripView(c.params.id!));
    },
    'POST /api/travel/trips/:id/decide': (c: Ctx) => {
      deskOrThrow(c, 'travel');
      return claimRun(() => claimApi.decideTrip(c.params.id!, c.body as TripDecideBody, c.user!));
    },
  });

  // P2: contacts (M3) and the desk acting for a person, with the API's checks (contract/contacts.ts).
  {
    const deskId = (c: Ctx, write: boolean): string => {
      deskOrThrow(c, write);
      return c.user!;
    };
    const person = (id: string) => empById.get(id) ?? notFound(`employee ${id}`);
    const contactOf = (e: Employee, id: string | undefined): Contact | undefined => {
      if (id === undefined) return undefined;
      const x = contacts.find((y) => y.id === id);
      if (!x || x.employeeId !== e.id) throw new HttpError(400, 'badRequest', `Contact ${id} is not one of ${e.id}'s`);
      return x;
    };
    const putContact = (x: Contact) => {
      const i = contacts.findIndex((y) => y.id === x.id);
      if (i >= 0) contacts[i] = x;
      else contacts.push(x);
      return x;
    };
    /** Runs an employee route as the person, with the desk's madeBy stamped on what it made. */
    const asPerson = async <T,>(key: RouteKey, c: Ctx, e: Employee, body: unknown): Promise<T> => {
      deskActing = true;
      try {
        return (await h[key]!({ ...c, user: e.id, body })) as T;
      } finally {
        deskActing = false;
      }
    };
    h['GET /api/desk/contacts'] = (c) => {
      deskId(c, false);
      return listContacts(contacts, { employeeId: c.query.get('employeeId'), open: c.query.get('open') });
    };
    h['POST /api/desk/contacts'] = (c) => {
      const by = deskId(c, true);
      const problem = contactProblem(c.body);
      if (problem) throw new HttpError(400, 'badRequest', problem);
      const e = person(c.body.employeeId);
      const id = nid('C');
      const filesIn = ((c.body.files ?? []) as ProofInput[]).map(proofOf(e.id)).map((p, i) => ({ ...p, id: `${id}-F${i + 1}` }));
      return putContact(newContact(id, c.body, by, now, filesIn));
    };
    h['PUT /api/desk/contacts/:id'] = (c) => {
      const by = deskId(c, true);
      const x = contacts.find((y) => y.id === c.params.id) ?? notFound(`contact ${c.params.id}`);
      const problem = contactUpdateProblem(c.body);
      if (problem) throw new HttpError(400, 'badRequest', problem);
      return putContact(updatedContact(x, c.body, by, now));
    };
    h['GET /api/desk/people/:id/check'] = (c) => {
      deskId(c, false);
      const e = person(c.params.id!);
      const o = offerById.get(c.query.get('offerId') ?? '') ?? notFound(`offer ${c.query.get('offerId')}`);
      const from = c.query.get('from') ?? today();
      const to = c.query.get('to') ?? from;
      const feature = (c.query.get('feature') || undefined) as SpaceFeature | undefined;
      const overlaps = (g: Grant) => g.from <= to && (g.endedOn ?? g.to) >= from && !(g.endedOn && g.endedOn < g.from);
      const holds = state.grants.filter((g) => g.employeeId === e.id && overlaps(g)).map((grant) => ({ grant, offer: offerOf(grant) }));
      const oneOfWith = company.exclusivityGroups.filter((g) => g.rule === 'oneOf' && g.offerIds.includes(o.id)).flatMap((g) => g.offerIds.filter((x) => x !== o.id));
      const alreadyAsked = state.requests.some((r) => r.employeeId === e.id && r.offerId === o.id && ['submitted', 'needsCheck', 'waitlisted'].includes(r.status) && !r.dates?.length && (!r.period || (r.period.from <= to && r.period.to >= from)));
      const cp = c.query.get('carParkId') ?? offerCarParksAt(o, e.siteId, company.carParks)[0];
      const free = cp ? freeOver(occCtx(), cp, from, to, (d) => !isWeekend(d), feature) : null;
      const pass = eligible(o, e);
      const rule = o.type === 'occasional' ? quotaRuleOf(o, config()) : undefined;
      const month = from.slice(0, 7);
      return onBehalfCheck({
        employee: e,
        offer: o,
        rules: { pass, failing: pass ? [] : [offerAtSite(o, e.siteId, company.carParks) ? L('Does not meet the rules of this offer.', 'Ne remplit pas les règles de cette offre.', 'Erfüllt die Regeln dieses Angebots nicht.', 'Non soddisfa le regole di questa offerta.') : L('This offer is not for their site.', "Cette offre n'est pas pour son site.", 'Dieses Angebot gilt nicht für ihren Standort.', 'Questa offerta non è per la sua sede.')] },
        holds,
        oneOfWith,
        alreadyAsked,
        free,
        ...(rule ? { quota: { month, perMonth: quotaLimit(e.id, o, month).perMonth ?? null, used: quotaUsed(e.id, month), overQuota: rule.overQuota } } : {}),
        from,
      });
    };
    h['POST /api/desk/people/:id/requests'] = async (c) => {
      const by = deskId(c, true);
      const e = person(c.params.id!);
      const x = contactOf(e, c.body?.contactId);
      const { contactId: _c, ...body } = c.body ?? {};
      const r = await asPerson<ParkingRequest>('POST /api/me/requests', c, e, body);
      const mb = madeBy(by, now, x?.id);
      r.madeBy = mb;
      const sentence = madeByText(x?.channel);
      r.history = [{ at: now, by, kind: 'submitted', status: 'submitted', sentence, text: sentence.en }, ...r.history.slice(1)];
      const extra = contactFilesAsProofs(x, r.id, r.proofs);
      if (extra.length) {
        r.proofs = [...r.proofs, ...extra];
        r.history.push({ at: now, by, kind: 'proofAdded', status: r.status, text: extra.map((p) => p.fileName).join(', ') });
      }
      const bookingIds = state.bookings.filter((b) => b.requestId === r.id).map((b) => ((b.madeBy = mb), b.id));
      if (x) putContact(linkToContact(x, { requestIds: [r.id], bookingIds }));
      return r;
    };
    h['POST /api/desk/people/:id/bookings'] = async (c) => {
      const by = deskId(c, true);
      const e = person(c.params.id!);
      const x = contactOf(e, c.body?.contactId);
      const { contactId: _c, ...body } = c.body ?? {};
      const out = await asPerson<Booking[]>('POST /api/me/bookings', c, e, body);
      const mb = madeBy(by, now, x?.id);
      for (const b of out) b.madeBy = mb;
      if (x) putContact(linkToContact(x, { bookingIds: out.map((b) => b.id) }));
      return out;
    };
    h['POST /api/desk/people/:id/releases'] = async (c) => {
      const by = deskId(c, true);
      const e = person(c.params.id!);
      const x = contactOf(e, c.body?.contactId);
      const { contactId: _c, ...body } = c.body ?? {};
      const out = await asPerson<Release[]>('POST /api/me/releases', c, e, body);
      const mb = madeBy(by, now, x?.id);
      for (const r of out) r.madeBy = mb;
      if (x) putContact(linkToContact(x, { releaseIds: out.map((r) => r.id) }));
      return out;
    };
  }
  // Desk note (Cyprien 10 Dec), with the API's rules (contract/deskNotes.ts).
  {
    const ownerOf = (kind: string, id: string): string => {
      if (!isNoteKind(kind)) throw new HttpError(400, 'badRequest', 'kind is person, request or grant');
      if (kind === 'person') return (empById.get(id) ?? notFound(`employee ${id}`)).id;
      if (kind === 'request') return (state.requests.find((r) => r.id === id) ?? notFound(`request ${id}`)).employeeId;
      return (state.grants.find((g) => g.id === id) ?? notFound(`attribution ${id}`)).employeeId;
    };
    h['GET /api/desk/notes/:kind/:id'] = (c) => {
      deskOrThrow(c, false);
      ownerOf(c.params.kind!, c.params.id!);
      return { note: deskNotes.find((n) => n.id === noteId(c.params.kind as DeskNoteKind, c.params.id!)) ?? null };
    };
    h['PUT /api/desk/notes/:kind/:id'] = (c) => {
      deskOrThrow(c, true);
      const employeeId = ownerOf(c.params.kind!, c.params.id!);
      const problem = noteProblem(c.body);
      if (problem) throw new HttpError(400, 'badRequest', problem);
      const kind = c.params.kind as DeskNoteKind;
      const i = deskNotes.findIndex((n) => n.id === noteId(kind, c.params.id!));
      const note = writeNote(i >= 0 ? deskNotes[i] : undefined, kind, c.params.id!, employeeId, c.body.text, c.user!, now);
      if (i >= 0) deskNotes[i] = note;
      else deskNotes.push(note);
      return note;
    };
    h['GET /api/desk/people/:id/notes'] = (c) => {
      deskOrThrow(c, false);
      return notesOf(deskNotes, ownerOf('person', c.params.id!));
    };
  }
  // P9: life events, long-leave suspension, the general thread with the desk (M10, E7) and the desk
  // changing an address for someone, with the API's rules (contract/deskThread.ts).
  {
    const person = (id: string) => empById.get(id) ?? notFound(`employee ${id}`);
    const answerDays = () => config().notifications?.deskAnswerWorkingDays;
    const view = (e: Employee, side: MessageSide) => deskThreadFor(e.id, deskThread, side, answerDays());
    const putThread = (m: DeskThreadMessage) => {
      const i = deskThread.findIndex((x) => x.id === m.id);
      if (i >= 0) deskThread[i] = m;
      else deskThread.push(m);
    };
    const write = (e: Employee, side: MessageSide, by: string, body: DeskThreadBody) => {
      const problem = threadProblem(body, side);
      if (problem) throw new HttpError(400, 'badRequest', problem);
      const id = nid('T');
      const attachments = side === 'employee' ? (body.attachments ?? []).map(proofOf(id)) : undefined;
      const { message, answered } = writeThreadMessage(e.id, deskThread, body, side, by, now, id, attachments);
      putThread(message);
      answered.forEach(putThread);
      const news = threadNews(message);
      if (news) notifyOne(news);
      return message;
    };
    h['GET /api/me/life-events'] = (c) => {
      const e = me(c);
      return lifeEventOptions({ employee: e, offers: company.offers, grants: state.grants.filter((g) => g.employeeId === e.id), requests: state.requests.filter((r) => r.employeeId === e.id), today: today() });
    };
    h['POST /api/me/suspensions'] = (c) => {
      const e = me(c);
      const g = c.body?.grantId ? state.grants.find((x) => x.id === c.body.grantId) : undefined;
      const problem = suspensionProblem(c.body, g, e.id, state.requests, today());
      if (problem) throw new HttpError(400, 'badRequest', problem);
      const r = suspensionRequest(nid('R'), g!, c.body, e.id, now);
      state.requests.push(r);
      return r;
    };
    h['GET /api/me/desk-thread'] = (c) => view(me(c), 'employee');
    h['POST /api/me/desk-thread'] = (c) => {
      const e = me(c);
      return write(e, 'employee', e.id, c.body);
    };
    h['POST /api/me/desk-thread/read'] = (c) => {
      const e = me(c);
      markThreadRead(deskThread, e.id, 'employee', now).forEach(putThread);
      return view(e, 'employee');
    };
    h['GET /api/desk/people/:id/thread'] = (c) => {
      deskOrThrow(c, false);
      return view(person(c.params.id!), 'desk');
    };
    h['POST /api/desk/people/:id/thread'] = (c) => {
      deskOrThrow(c, true);
      return write(person(c.params.id!), 'desk', c.user!, c.body);
    };
    h['POST /api/desk/people/:id/thread/read'] = (c) => {
      deskOrThrow(c, false);
      const e = person(c.params.id!);
      // HR and finance read without clearing what the mobility desk has to read.
      if (!company.deskUsers.find((u) => u.id === c.user)?.readOnly) markThreadRead(deskThread, e.id, 'desk', now).forEach(putThread);
      return view(e, 'desk');
    };
    h['POST /api/desk/people/:id/address'] = (c) => {
      deskOrThrow(c, true);
      const e = person(c.params.id!);
      const bad = checkAddressBody(c.body, today());
      if (bad) throw new HttpError(400, 'badRequest', bad);
      const loc = c.body.location;
      // Mock mode does not geocode: the desk picks the address in the search, which gives the point.
      if (!loc) throw new HttpError(400, 'badRequest', 'The address has no point on the map: pick it in the search (location)');
      if (!(loc.lat >= 45.7 && loc.lat <= 47.9 && loc.lon >= 5.9 && loc.lon <= 10.6)) throw new HttpError(400, 'badRequest', 'location must be a point in Switzerland, { lat, lon }');
      for (const x of addressChanges.filter((y) => y.employeeId === e.id && y.status === 'pending')) x.status = 'cancelled';
      const home: HomeAddress = { address: c.body.address.trim(), postcode: (c.body.postcode ?? '').trim(), town: c.body.town.trim(), location: { lat: loc.lat, lon: loc.lon }, quality: 'exact', geocoder: 'desk' };
      const a: AddressChangeRequest = { id: nid('AC'), employeeId: e.id, createdAt: now, current: clone(e.home), requested: clone(home), effectiveOn: c.body.effectiveOn, status: 'approved', decidedAt: now, decidedBy: c.user! };
      addressChanges.push(a);
      approveMove(a, home);
      return a;
    };
    // AG0-AG5 in mock mode: no geocoder and no round engine, so a correction needs the point picked
    // in the search, is taken at once, and the preview shows no rule or round change.
    const correctionHome = (body: { address?: string; postcode?: string; town?: string; location?: { lat: number; lon: number } } | undefined, by: 'employee' | 'desk' | 'hr', user: string): HomeAddress => {
      if (!body?.address?.trim() || !body.town?.trim()) throw new HttpError(400, 'badRequest', 'address and town are required');
      const loc = body.location;
      if (!loc) throw new HttpError(422, 'noPoint', 'The address was not found on the map: pick it in the search or place the pin');
      if (!(loc.lat >= 45.7 && loc.lat <= 47.9 && loc.lon >= 5.9 && loc.lon <= 10.6)) throw new HttpError(400, 'badRequest', 'location must be a point in Switzerland, { lat, lon }');
      return { address: body.address.trim(), postcode: (body.postcode ?? '').trim(), town: body.town.trim(), location: { lat: loc.lat, lon: loc.lon }, quality: 'exact', geocoder: by === 'employee' ? 'employee' : 'desk', confirmed: { by, at: now, userId: user } };
    };
    const correct = (e: Employee, home: HomeAddress, by: string, origin: AddressChangeRequest['origin'], extra: Partial<AddressChangeRequest> = {}): AddressChangeRequest => {
      for (const x of addressChanges.filter((y) => y.employeeId === e.id && y.status === 'pending' && y.kind === 'correction')) x.status = 'cancelled';
      const a: AddressChangeRequest = { id: nid('AC'), employeeId: e.id, createdAt: now, current: clone(e.home), requested: clone(home), effectiveOn: today(), status: 'approved', kind: 'correction', origin, decidedAt: now, decidedBy: by, appliedOn: today(), ...extra };
      addressChanges.push(a);
      e.home = clone(home);
      a.affects = moved(e, by);
      const ask = openAsk(addressAsks, e.id);
      if (ask) Object.assign(ask, { status: 'answered', answer: 'corrected', answeredAt: now, changeId: a.id });
      notifyOne(correctionNews(e.id, by === e.id || by === `employee:${e.id}` ? 'self' : origin === 'hr' ? 'hr' : 'desk', homeLine(home)));
      return a;
    };
    const roleOfUser = (user: string | null | undefined): 'hr' | 'desk' => (company.deskUsers.find((u) => u.id === user)?.role === 'hr' ? 'hr' : 'desk');
    h['POST /api/me/address/correct'] = (c) => {
      // 11 Dec (Cyprien): never taken at once; the desk checks and sets it.
      const e = me(c);
      const ask = openAsk(addressAsks, e.id);
      const a = statedCorrection(e, c.body, ask ? 'ask' : 'employee', ask ? { askId: ask.id } : {});
      if (ask) Object.assign(ask, { status: 'answered', answer: 'corrected', answeredAt: now, changeId: a.id });
      return a;
    };
    h['POST /api/me/address/confirm'] = (c) => {
      // An answer to the desk, not a check: the home is not marked confirmed.
      const e = me(c);
      const ask = openAsk(addressAsks, e.id);
      if (ask) Object.assign(ask, { status: 'answered', answer: 'confirmed', answeredAt: now });
      return e.home;
    };
    h['GET /api/me/address/ask'] = (c) => openAsk(addressAsks, me(c).id) ?? null;
    h['POST /api/desk/people/:id/address/preview'] = (c) => {
      deskOrThrow(c, false);
      const e = person(c.params.id!);
      const home = correctionHome(c.body, roleOfUser(c.user), c.user ?? 'desk');
      const r = commuteOf.get(e.id);
      const f = r ? { ptMin: r.modes.pt?.minutes ?? null, carMin: r.modes.car?.minutes ?? null, ptCarRatio: r.ptCarRatio } : null;
      return { home, before: f, after: f, movedM: e.home.location ? Math.round(haversineKm(e.home.location, home.location!) * 1000) : null, fromRegisterM: null, rules: [], rounds: [], resultsChange: false };
    };
    h['POST /api/desk/people/:id/address/correct'] = (c) => {
      deskOrThrow(c, 'employees');
      const e = person(c.params.id!);
      const role = roleOfUser(c.user);
      const appealOf = typeof c.body?.appealOf === 'string' ? c.body.appealOf : undefined;
      if (appealOf && state.requests.find((r) => r.id === appealOf)?.employeeId !== e.id) throw new HttpError(400, 'badRequest', 'appealOf must be a request of this person');
      return correct(e, correctionHome(c.body, role, c.user!), c.user!, appealOf ? 'appeal' : role, appealOf ? { appealOf } : {});
    };
    h['GET /api/desk/address-asks'] = (c) => {
      deskOrThrow(c, false);
      // As the API: newest first.
      return addressAsks.filter((a) => !c.query.get('status') || a.status === c.query.get('status')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    };
    h['POST /api/desk/address-asks'] = (c) => {
      deskOrThrow(c, 'employees');
      const ids: unknown = c.body?.employeeIds;
      if (!Array.isArray(ids) || !ids.length || ids.some((x) => typeof x !== 'string')) throw new HttpError(400, 'badRequest', 'employeeIds: one or more employee ids');
      const text = typeof c.body?.text === 'string' && c.body.text.trim() ? c.body.text.trim() : undefined;
      return (ids as string[]).map((id) => {
        const e = person(id);
        const open = openAsk(addressAsks, e.id);
        if (open) return open;
        const ask: AddressAsk = { id: nid('AA'), employeeId: e.id, createdAt: now, by: c.user!, dueOn: askDueOn(workCalendar(config(), e.siteId).add(today(), ADDRESS_ASK_WORKING_DAYS), today(), state.requests, state.rounds, e), status: 'open', ...(text ? { text } : {}) };
        addressAsks.push(ask);
        notifyOne(askNews(ask));
        return ask;
      });
    };
    h['GET /api/exports/address-corrections.xlsx'] = (c) => {
      const since = c.query.get('since') ?? `${today().slice(0, 4)}-01-01`;
      return addressCorrectionsWorkbook(correctionRows(addressChanges, (id) => { const e = empById.get(id); return e ? nameOf(e) : id; }, since, (id) => company.deskUsers.find((u) => u.id === id)?.name), { since, generatedAt: now, company: company.company.name });
    };
    h['POST /api/desk/address-asks/:id/cancel'] = (c) => {
      deskOrThrow(c, 'employees');
      const a = addressAsks.find((x) => x.id === c.params.id) ?? notFound(`ask ${c.params.id}`);
      if (a.status !== 'open') throw new HttpError(409, 'decided', `The ask is ${a.status}`);
      a.status = 'cancelled';
      return a;
    };
    h['GET /api/desk/address-checks'] = (c) => {
      deskOrThrow(c, false);
      return addressChecks({
        employees: employees.filter((e) => !e.employment?.to || e.employment.to >= today()),
        requests: state.requests,
        offerOf: (r) => offerById.get(r.offerId) ? offerOf(r) : undefined,
        rounds: state.rounds,
        policyOf: (o, siteId) => { const id = o.roundPolicyBySite?.[siteId] ?? o.roundPolicyId; return id ? company.roundPolicies.find((p) => p.id === id) : undefined; },
        changes: addressChanges,
        asks: addressAsks,
        nameOf,
        deskDue: (at, e) => workCalendar(config(), e.siteId).add(at.slice(0, 10), config().deskReviewWorkingDays),
      });
    };
    h['POST /api/desk/people/:id/address/ask-hr'] = (c) => {
      deskOrThrow(c, 'employees');
      const e = person(c.params.id!);
      const open = openHrAsk(addressAsks, e.id);
      if (open) return open;
      const text = typeof c.body?.text === 'string' && c.body.text.trim() ? c.body.text.trim().slice(0, 500) : undefined;
      const ask: AddressAsk = { id: nid('AA'), employeeId: e.id, createdAt: now, by: c.user!, to: 'hr', dueOn: askDueOn(workCalendar(config(), e.siteId).add(today(), config().deskReviewWorkingDays), today(), state.requests, state.rounds, e), status: 'open', ...(text ? { text } : {}) };
      addressAsks.push(ask);
      return ask;
    };
    h['POST /api/desk/address-asks/:id/answer'] = (c) => {
      deskOrThrow(c, 'employees');
      const a = addressAsks.find((x) => x.id === c.params.id) ?? notFound(`ask ${c.params.id}`);
      if (a.to !== 'hr') throw new HttpError(409, 'notForHr', 'Only a question to HR is answered here');
      if (a.status !== 'open') throw new HttpError(409, 'decided', `The ask is ${a.status}`);
      const text = typeof c.body?.text === 'string' ? c.body.text.trim() : '';
      if (!text) throw new HttpError(400, 'badRequest', 'text: what HR holds');
      Object.assign(a, { status: 'answered', answerText: text.slice(0, 1000), answeredAt: now, answeredBy: c.user! });
      return a;
    };
  }
  // P1: desk search (M1) and the person page (M2), from the same builders as the API (person.ts).
  /** Zone lookups per site (Prism's layer), the Commute card's fallback for older recordings. */
  const zonesBySite = new Map<string, ZoneLookup | null>();
  const personSource = (): PersonSource => ({
    parking: modulesOf(config()).parking,
    today: today(),
    employees,
    sites: company.sites,
    carParks: company.carParks,
    offerOf: (x) => (offerById.has(x.offerId) ? offerOf(x) : undefined),
    requests: state.requests,
    grants: state.grants,
    bookings: state.bookings,
    releases: state.releases,
    rounds: state.rounds,
    messages,
    notifications,
    addressChanges,
    incidents,
    contacts,
    deskThread,
    commuteOf: (e) => commuteOf.get(e.id),
    hectareZones: (siteId) => zonesBySite.get(siteId) ?? undefined,
    ledger: (m) => ledgerForMonth(m, occCtx(), employees),
    gate: (cp, date) => gateRows(cp, date),
    quota: (e, month) => {
      const occ = offerOfType(company.offers, 'occasional');
      const rule = occ ? quotaRuleOf(occ, config()) : undefined;
      if (rule?.perMonth === undefined || rule.perMonth === null) return undefined;
      const used = quotaUsed(e.id, month);
      const charged = Math.min(used, state.bookings.filter((b) => b.employeeId === e.id && !b.visitor && b.date.slice(0, 7) === month && (b.status === 'granted' || b.status === 'noShow')).length);
      const lim = quotaLimit(e.id, occ!, month);
      return { month, perMonth: lim.perMonth ?? rule.perMonth, used, charged, waiting: used - charged, ...(lim.increase ? { increase: lim.increase } : {}), overQuota: rule.overQuota ?? 'deskApproval', ...(rule.source === 'group' ? { groupId: rule.countKey } : {}) };
    },
  });
  /** Grants list and page (G1-G4), as the API: the person source with crews and noted grants. */
  const grantSource = (): GrantSource => ({ ...personSource(), crews, notedGrants: new Set(deskNotes.filter((n) => n.kind === 'grant' && n.text).map((n) => n.subjectId)) });
  const personOf = (c: Ctx) => {
    deskOrThrow(c, false);
    return empById.get(c.params.id!) ?? notFound(`employee ${c.params.id}`);
  };
  h['GET /api/desk/search'] = (c) => {
    deskOrThrow(c, false);
    return search(personSource(), c.query.get('q') ?? '', Number(c.query.get('limit')) || undefined, modulesOf(config()).fleet ? fleet.vehicles : undefined);
  };
  h['GET /api/desk/people/:id'] = async (c) => {
    const e = personOf(c);
    const siteId = commuteOf.get(e.id)?.siteId ?? e.siteId;
    if (!zonesBySite.has(siteId)) {
      const file = await fx.hectares(siteId).catch(() => null);
      zonesBySite.set(siteId, file ? hectareZones(file) : null);
    }
    return personView(personSource(), e);
  };
  h['GET /api/desk/people/:id/days'] = (c) => personDays(personSource(), personOf(c).id, c.query.get('month') ?? undefined);
  h['GET /api/desk/requests'] = (c) => {
    deskOrThrow(c, false);
    return requestList({ ...personSource(), notedRequests: new Set(deskNotes.filter((n) => n.kind === 'request' && n.text).map((n) => n.subjectId)) }, requestListQuery(c.query));
  };
  h['GET /api/desk/people/:id/history'] = (c) => personHistory(personSource(), personOf(c), { kind: c.query.get('kind'), before: c.query.get('before'), limit: Number(c.query.get('limit')) || undefined });
  h['GET /api/desk/people/:id/app'] = async (c) => {
    const e = personOf(c);
    const as: Ctx = { params: {}, query: new URLSearchParams(), body: undefined, user: e.id };
    const [home, offers, requests, grants] = await Promise.all([Promise.resolve(h['GET /api/me/home']!(as)).catch(() => null), h['GET /api/me/offers']!(as), h['GET /api/me/requests']!(as), h['GET /api/me/grants']!(as)]);
    // Exactly what the person sees: the same filter as every /api/me answer (T14).
    return forEmployee(clone({ employeeId: e.id, home, offers, requests, grants }) as EmployeeAppView, new Set(company.deskUsers.map((d) => d.id)));
  };

  // F6: trips for work and my vehicle booking, with the API's rules (contract/trips.ts).
  const putIn = <T extends { id: string }>(list: T[], x: T) => {
    const i = list.findIndex((y) => y.id === x.id);
    if (i >= 0) list[i] = x;
    else list.push(x);
  };
  /** The employee with the pass and licence of the fleet file (the API puts them on the employee when seeding). */
  const withFleetExtras = (e: Employee | undefined): Employee | undefined => {
    if (!e) return e;
    const pass = fx.fleet?.passes?.[e.id];
    return { ...e, ...(pass && !e.ptPass ? { ptPass: pass } : {}) };
  };
  const trips = () =>
    tripOps({
      now: () => now,
      today,
      config,
      employee: (id) => withFleetExtras(empById.get(id)),
      site: (id) => company.sites.find((x) => x.id === id),
      carParkName: (id) => company.carParks.find((x) => x.id === id)?.name ?? id,
      places: () => fleet.places,
      putPlace: (p) => putIn(fleet.places, p),
      vehicles: () => fleet.vehicles,
      putVehicle: (v) => putIn(fleet.vehicles, v),
      bookings: () => fleet.bookings,
      putBooking: (b) => putIn(fleet.bookings, b),
      blocks: () => fleet.blocks,
      trips: () => fleet.trips,
      putTrip: (t) => putIn(fleet.trips, t),
      putDamage: (d) => putIn(fleet.damage, d),
      damage: () => fleet.damage,
      claim: (id) => fleet.claims.find((c) => c.id === id),
      newId: (p) => `${p}M${String(++counter).padStart(4, '0')}`,
      ...(fx.businessTrip ? { recorded: (a: string, b: string) => fx.businessTrip!(a, b) } : {}),
    });
  const tripRun = async <T,>(f: () => T | Promise<T>): Promise<T> => {
    try {
      return await f();
    } catch (e) {
      if (e instanceof TripError) throw new HttpError(e.status, e.code, e.message);
      throw e;
    }
  };
  /** Company places: a desk role that writes config, fleet or travel (as the API). */
  const placeWriter = (c: Ctx) => {
    const d = deskOrThrow(c, false);
    const u = company.deskUsers.find((x) => x.id === c.user);
    if (u && !(['config', 'fleet'] as const).some((a) => ROLE_ACCESS[u.role].write.includes(a))) throw new HttpError(403, 'readOnly', `${u.name} has read-only access`);
    return d;
  };
  Object.assign(h, {
    'GET /api/places': (c: Ctx) => tripRun(() => trips().listPlaces(c.query.get('q'), c.query.get('near'), c.user && empById.has(c.user) ? { employeeId: c.user } : (deskOrThrow(c, false), { desk: true as const }))),
    'POST /api/places': (c: Ctx) => {
      placeWriter(c);
      return tripRun(() => trips().createPlace(c.body, 'company'));
    },
    'PUT /api/places/:id': (c: Ctx) => {
      placeWriter(c);
      return tripRun(() => trips().updatePlace(c.params.id!, c.body));
    },
    'GET /api/desk/places': (c: Ctx) => {
      deskOrThrow(c, false);
      return tripRun(() => trips().deskPlaces(c.query.get('q'), c.query.get('kind'), c.query.get('archived') === '1'));
    },
    'POST /api/me/places': (c: Ctx) => tripRun(() => trips().createPlace(c.body, me(c).id)),
    'POST /api/me/trips/search': (c: Ctx) => tripRun(() => trips().search(me(c).id, c.body)),
    'GET /api/me/trips': (c: Ctx) => tripRun(() => trips().myTrips(me(c).id)),
    'GET /api/me/trips/:id': (c: Ctx) => tripRun(() => trips().trip(me(c).id, c.params.id!)),
    'GET /api/me/trips/:id/fleet': (c: Ctx) => tripRun(() => trips().fleetChoice(me(c).id, c.params.id!, c.query.get('categoryId'))),
    'POST /api/me/trips/:id/choose': (c: Ctx) => tripRun(() => trips().choose(me(c).id, c.params.id!, c.body)),
    'DELETE /api/me/trips/:id': (c: Ctx) => tripRun(() => trips().cancelTrip(me(c).id, c.params.id!)),
    'GET /api/me/fleet-bookings': (c: Ctx) => tripRun(() => trips().myBookings(me(c).id)),
    'GET /api/me/fleet-bookings/:id': (c: Ctx) => tripRun(() => trips().booking(me(c).id, c.params.id!)),
    'POST /api/me/fleet-bookings/:id/checkout': (c: Ctx) => tripRun(() => trips().checkOut(me(c).id, c.params.id!, c.body)),
    'POST /api/me/fleet-bookings/:id/return': (c: Ctx) => tripRun(() => trips().giveBack(me(c).id, c.params.id!, c.body)),
    'POST /api/me/fleet-bookings/:id/damage': (c: Ctx) => tripRun(() => trips().reportDamage(me(c).id, c.params.id!, c.body)),
    'PUT /api/me/fleet-bookings/:id': (c: Ctx) => tripRun(() => trips().change(me(c).id, c.params.id!, c.body)),
    'DELETE /api/me/fleet-bookings/:id': (c: Ctx) => tripRun(() => trips().cancelMine(me(c).id, c.params.id!)),
    'GET /api/fleet/bookings/:id': (c: Ctx) => {
      deskOrThrow(c, false);
      return tripRun(() => trips().deskBooking(c.params.id!));
    },
  });
  {
    // HomeView.fleetToday (F6) on top of the home answer above.
    const home = h['GET /api/me/home']!;
    h['GET /api/me/home'] = async (c) => {
      const v = (await home(c)) as HomeView;
      const fleetToday = trips().fleetToday(me(c).id, [today(), addDays(today(), 1)]); // calendar days: a pool car on a Saturday too
      return fleetToday.length ? { ...v, fleetToday } : v;
    };
  }

  for (const [key, task] of Object.entries(PENDING_ROUTES) as [RouteKey, string][]) {
    if (key in PENDING_GETS) {
      const k = key as PendingGetKey;
      h[key] ??= (c) => {
        const need = PENDING_GET_NEEDS[k]!;
        const ctx: PendingCtx = { params: c.params, query: c.query, today: today(), deskUsers: company.deskUsers };
        if (need.who === 'desk') deskOrThrow(c, false);
        if (need.employee === 'caller') ctx.employee = me(c);
        if (need.employee === 'param') ctx.employee = empById.get(c.params.id!) ?? notFound(`employee ${c.params.id}`);
        if (need.grant) {
          ctx.grant = state.grants.find((g) => g.id === c.params.id) ?? notFound(`attribution ${c.params.id}`);
          ctx.employee = empById.get(ctx.grant.employeeId);
        }
        if (ctx.employee) ctx.siteName = company.sites.find((x) => x.id === ctx.employee!.siteId)?.name;
        const out = PENDING_GETS[k]!(ctx);
        // F0: a pending GET of one thing by id has nothing to show yet.
        if (out === null) throw new HttpError(404, 'notFound', `${key} comes with ${task}`);
        return out;
      };
      continue;
    }
    h[key] ??= (c) => {
      if (key.split(' ')[1]!.startsWith('/api/me/')) me(c);
      else deskOrThrow(c, true);
      throw new HttpError(501, 'notImplemented', `${key} comes with ${task}`);
    };
  }

  /** Grant model: day / visitor / quota grants and `grantIds`, as the API's `settleGrants`. */
  function settleState() {
    const out = settleAll({ requests: state.requests, offers: company.offers, grants: state.grants, bookings: state.bookings, now });
    putAll(state.requests, out.requests);
    putAll(state.grants, out.grants);
    putAll(state.bookings, out.bookings);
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
        const user = headers[DEMO_USER_HEADER.toLowerCase()] ?? null;
        // P8, as the API: a desk role only reaches its areas.
        const desk = company.deskUsers.find((d) => d.id === user);
        const access = desk ? routeAccess(desk.role, m.route.key) : null;
        if (access && !access.ok) return json(403, { error: access.code, message: access.message });
        // Company modules, as the API: a switched-off module refuses its writes.
        const off = moduleRefusal(m.route.key, req.body, modulesOf(companyConfigOf(company.company)), (id) => company.offers.find((o) => o.id === id));
        if (off) return json(off.status, { error: off.code, message: off.message });
        // Q11, as the API: refusals, overrides, ending a grant, settings and roles say why.
        if (desk && reasonRequired(m.route.key, req.body, { settingsOpen: settingsLockOf(company.company, state.rounds).state === 'open' }) && !reasonIn(req.body) && !headers[AUDIT_REASON_HEADER.toLowerCase()]?.trim()) return json(400, { error: 'reasonRequired', message: 'Say why: this change needs a reason' });
        const write = m.route.method !== 'GET';
        const before = write ? beforeWrite() : null;
        const out = await fn({ params: m.params, query: u.searchParams, body: req.body, user });
        if (before) afterWrite(before, user);
        // Grant model, as the API: every granted request has its grant and lists it.
        if (write) settleState();
        // T14, as the API: an employee never sees which desk user did something, nor the desk's task card.
        const deskIds = new Set(company.deskUsers.map((d) => d.id));
        const body = user && !deskIds.has(user) && !m.route.path.startsWith('/api/demo/') && !binaryType(m.route.path) ? forEmployee(out, deskIds) : desk?.role === 'viewer' && !binaryType(m.route.path) && !m.route.path.endsWith('.csv') ? forViewer(out) : desk ? forRole(desk.role, m.route.key, out) : out;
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

/** Puts each changed document in place of the one with its id (or at the end). */
function putAll<T extends { id: string }>(xs: T[], changed: T[]): void {
  if (!changed.length) return;
  const at = new Map(xs.map((x, i) => [x.id, i]));
  for (const c of changed) {
    const i = at.get(c.id);
    if (i === undefined) {
      at.set(c.id, xs.length);
      xs.push(c);
    } else xs[i] = c;
  }
}
