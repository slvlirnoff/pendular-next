/**
 * Every HTTP route of the parking API, in one place: `Api` gives the types, `ROUTES` the same
 * list at run time (for the README, the client and the tests that check every route answers).
 *
 * A key is "METHOD /path"; `:name` in a path is a parameter. All routes take the X-Demo-User
 * header. Routes under /api/me answer for the employee in that header; /api/desk and the
 * others for a desk user. Changes go in a "contract:" pull request.
 */
import type { CompareResult } from '@pareto/engine/types';
import type { TripsAnswer } from '@pareto/paths/types';
import type { HectaresFile } from '../fixtures.js';
import type { RoundDates } from './nextRound.js';
import type { DemoCompanies, LoginBody, LoginResult, SessionInfo, SetPasswordBody, SignInBody, SignInResult } from './demoCompanies.js';
import type {
  BlockBody,
  BlockImpact,
  CheckOutBody,
  ChooseTripBody,
  ChooseTripResult,
  ClaimAnswerBody,
  ClaimBody,
  ClaimRowMe,
  ClaimDecideBody,
  ClaimList,
  TripDeskView,
  TripList,
  ClaimResult,
  DamageBody,
  DamageCorrectBody,
  DamageDecideBody,
  DeskFleetBookingBody,
  DeskFleetBookingChange,
  FleetBookingChangeBody,
  FleetBookingView,
  FleetCalendar,
  FleetChoice,
  FleetReport,
  FleetVehicleBody,
  FleetVehicleRow,
  FleetOverview,
  MyClaims,
  MyFleetBookings,
  MyTrips,
  PlaceBody,
  PlaceEditBody,
  DeskPlaceRow,
  PlaceHit,
  PolicyPreview,
  PolicyPreviewBody,
  PtPassBody,
  ReturnBody,
  ReturnCheckBody,
  TravelInbox,
  TripDecideBody,
  TripSearchBody,
  TripView,
  VehicleDetail,
} from './fleet.js';
import type { LicenceBody, LicenceList, LicenceRow } from './licences.js';
import type { BusinessTrip, DamageReport, ExpenseClaim, FleetBooking, FleetVehicle, Place, PtPass, VehicleBlock } from '../types.js';
import type { ClimateView } from './climateTypes.js';
import type {
  AddressAsk,
  AddressChangeRequest,
  HomeAddress,
  Booking,
  CarPark,
  Condition,
  Grant,
  IsoDate,
  Offer,
  ParkingRequest,
  Release,
  Round,
  RoundDiff,
  RoundPolicy,
  SiteId,
  SurveyAnswer,
  CarpoolProfile,
  CompanyConfig,
  Vehicle,
  RequestMessage,
  ExclusivityGroup,
  Site,
} from '../types.js';
import type {
  ProofFactsBody,
  AddressChangeBody,
  AddressAskBody,
  AddressCorrectionBody,
  CorrectionPreview,
  DeskCorrectionBody,
  AddressChangeDecideBody,
  AppealBody,
  BookBody,
  VisitorDayBody,
  CarpoolInvitation,
  CalendarView,
  CarParkInput,
  CommuteView,
  CompanySetup,
  CreateRequestBody,
  DecideBody,
  DecideResult,
  DemoClock,
  DemoUsers,
  EligibilityCount,
  EmployeeDetail,
  EmployeeList,
  FileUploadBody,
  FinanceView,
  FixQueueItem,
  Fresh,
  GateList,
  Health,
  HomeView,
  Inbox,
  InsightsView,
  LocationBody,
  LeaveBody,
  LeaveResult,
  Me,
  ModalSplitView,
  MyOffer,
  MyGrant,
  MyRequest,
  OccupancyView,
  OffersView,
  OverrideBody,
  PrepublishCheck,
  PublishBody,
  RefreshBody,
  RefreshManyBody,
  RefreshResult,
  ReleaseBody,
  RequestDetail,
  RoundSummary,
  SaveFinderBody,
  SaveFinderResult,
  Scope3Row,
  SimulateBody,
  Simulation,
  StoredFile,
  SurveyBody,
  SurveyView,
  SurveysView,
  SurveyCampaignView,
  SurveyCampaignBody,
  SurveyResults,
  WeekCheckView,
  WeekCheckBody,
  UploadBody,
  UploadResult,
  EmployeeDataStatus,
  WhatIfBody,
  WhatIfResult,
  CarpoolMatch,
  CarpoolNudgeBody,
  CarpoolNudgeResult,
  CarpoolProfileBody,
  CompanyConfigView,
  CrewAnswerBody,
  CrewInviteBody,
  CarpoolConfirmBody,
  CrewAskWithdrawBody,
  VehiclesBody,
  CrewLeaveBody,
  DeskCrewRow,
  MessageAnswerBody,
  MessageBody,
  MessageThread,
  MyCrew,
  QuotaIncreaseBody,
  BlankCompanyBody,
  CompanyProfileBody,
  CreateRoundBody,
  NextRoundView,
  OnboardingView,
  SiteInput,
} from './dto.js';
import type { Closure, Contact, SettingsLock, DayAccess, DeskUser, Incident, OutboxEmail, RoundCampaign } from '../types.js';
import type {
  CampaignRemindBody,
  CampaignRemindResult,
  CampaignView,
  ClosureBody,
  ClosureImpact,
  ContactBody,
  ContactUpdateBody,
  DeskThread,
  DeskThreadBody,
  EmployeeAppView,
  GrantActionBody,
  GrantActionResult,
  GrantDetail,
  IncidentBody,
  CloseIncidentBody,
  DayAccessBody,
  VisitorArrivalBody,
  VisitorArrival,
  LetInBody,
  LetInResult,
  MeIncidentBody,
  MeIncidentResult,
  StaffRecord,
  StaffRecordBody,
  TakeSpaceResult,
  LifeEventOption,
  MySettings,
  NotificationList,
  NotificationReadBody,
  OnBehalfBookBody,
  OnBehalfCheck,
  OnBehalfReleaseBody,
  OnBehalfRequestBody,
  PayrollMonthView,
  PayrollYearRow,
  PersonHistory,
  PersonView,
  PlateLookup,
  ReceptionList,
  RemindBody,
  RemindResult,
  SearchResult,
  Statement,
  SuspensionBody,
  DeskAddressBody,
} from './daily.js';
import type { DeskNote, DeskThreadMessage, OfferCategory, PayrollMonth } from '../types.js';
import type { DeskNoteBody, DeskNoteView } from './deskNotes.js';
import type { AddressCheckItem } from './addressCheck.js';
import type { HrAnswerBody, HrAskBody } from './dto.js';
import type { TaxiRow, TaxiStepBody } from './requestTypes.js';
import type { GrantList, GrantListKind, GrantListState, GrantPage } from './grants.js';
import type { PersonDays, RequestList, RequestListState } from './requestList.js';
import type { AuditAlert, AuditAlertCloseBody, AuditChainStatus, AuditExport, AuditExportBody, AuditEraseBody, AuditErasure, AuditHistory, AuditPage, AuditPersonView, AuditVerifyBody } from './audit.js';
import type { ParkingUseView } from './parkingUse.js';
import type { RoundYearsView } from './roundYears.js';

type P<K extends string> = Record<K, string>;
type Q = Record<string, string | number | boolean | undefined>;

/** One route: path parameters, query, body, response. `never` = none; a body that may be `undefined` is optional. */
interface R<Params, Query, Body, Res> {
  params: Params;
  query: Query;
  body: Body;
  res: Res;
}

export interface Api {
  // Demo and health
  'GET /api/health': R<never, never, never, Health>;
  'GET /api/demo/users': R<never, never, never, DemoUsers>;
  'GET /api/demo/clock': R<never, never, never, DemoClock>;
  'POST /api/demo/clock': R<never, never, { now: string }, DemoClock>;
  'POST /api/demo/reset': R<never, never, never, { ok: true }>;
  'GET /api/demo/companies': R<never, never, never, DemoCompanies>;
  'POST /api/demo/sign-in': R<never, never, SignInBody, SignInResult>;
  'POST /api/demo/sign-out': R<never, never, never, { ok: true }>;
  'POST /api/auth/login': R<never, never, LoginBody, LoginResult>;
  'POST /api/auth/logout': R<never, never, never, { ok: true }>;
  'POST /api/auth/set-password': R<never, never, SetPasswordBody, LoginResult>;
  'GET /api/auth/session': R<never, never, never, SessionInfo>;
  'GET /api/me': R<never, never, never, Me>;

  // A4 parking setup
  'GET /api/company': R<never, never, never, CompanySetup>;
  'POST /api/carparks': R<never, never, CarParkInput, CarPark>;
  'PUT /api/carparks/:id': R<P<'id'>, never, CarParkInput, CarPark>;

  // A1 inbox, A2 request detail
  'GET /api/desk/inbox': R<never, { siteId?: SiteId } & Q, never, Inbox>;
  'POST /api/desk/decide': R<never, never, DecideBody, DecideResult>;
  'GET /api/requests/:id': R<P<'id'>, never, never, RequestDetail>;
  'PUT /api/requests/:id/proofs/:proofId': R<P<'id' | 'proofId'>, never, ProofFactsBody, ParkingRequest>;
  'PUT /api/requests/:id/decision/reason': R<P<'id'>, never, { reason: string }, ParkingRequest>;
  'GET /api/employees/:id/trips': R<P<'id'>, { date: IsoDate; mode?: 'pt' | 'car' }, never, Fresh<TripsAnswer> | null>;
  'GET /api/employees/:id/pareto': R<P<'id'>, never, never, Fresh<CompareResult> | null>;
  'GET /api/desk/address-changes': R<never, { status?: AddressChangeRequest['status'] } & Q, never, AddressChangeRequest[]>;
  'POST /api/desk/address-changes/:id/decide': R<P<'id'>, never, AddressChangeDecideBody, AddressChangeRequest>;

  // A3 rounds
  'GET /api/rounds': R<never, { kind?: Round['kind'] } & Q, never, RoundSummary[]>;
  /** U3 (reports review, 14 Dec): yearly rounds over the years, demand against capacity, the waitlist afterwards. */
  'GET /api/rounds/years': R<never, { siteId?: SiteId } & Q, never, RoundYearsView>;
  'GET /api/rounds/:id': R<P<'id'>, never, never, Round>;
  'PUT /api/rounds/:id/policy': R<P<'id'>, never, RoundPolicy, Round>;
  /** B1 (Y13): the desk moves a yearly round's dates before it runs. */
  'PUT /api/rounds/:id/dates': R<P<'id'>, never, RoundDates, Round>;
  'POST /api/rounds/:id/simulate': R<P<'id'>, never, SimulateBody, Simulation>;
  'POST /api/rounds/:id/overrides': R<P<'id'>, never, OverrideBody, Round>;
  'DELETE /api/rounds/:id/overrides/:employeeId': R<P<'id' | 'employeeId'>, never, never, Round>;
  'GET /api/rounds/:id/compare': R<P<'id'>, { with: 'previous' | 'published' } & Q, never, RoundDiff>;
  'POST /api/rounds/:id/run': R<P<'id'>, never, never, Round>;
  'GET /api/rounds/:id/prepublish': R<P<'id'>, never, never, PrepublishCheck>;
  'POST /api/rounds/:id/publish': R<P<'id'>, never, PublishBody | undefined, Round>;

  // A5 offers
  'GET /api/offers': R<never, never, never, OffersView>;
  'GET /api/offers/:id': R<P<'id'>, never, never, Offer>;
  'POST /api/offers': R<never, never, Omit<Offer, 'id'> & { id?: string }, Offer>; // T16: optional id (a slug, unused);
  'PUT /api/offers/:id': R<P<'id'>, never, Offer, Offer>;
  'POST /api/offers/:id/versions': R<P<'id'>, never, Omit<Offer, 'id'> & { validFrom: IsoDate; holders?: { from: IsoDate } }, Offer>;
  'POST /api/eligibility/count': R<never, never, { condition: Condition | null; siteIds?: SiteId[] }, EligibilityCount>;

  // A6 employees
  'GET /api/employees': R<never, Q, never, EmployeeList>;
  'GET /api/employees/:id': R<P<'id'>, never, never, EmployeeDetail>;
  'POST /api/employees/upload': R<never, never, UploadBody, UploadResult>;
  'GET /api/data-jobs': R<never, never, never, EmployeeDataStatus>;
  'GET /api/geocode/queue': R<never, never, never, FixQueueItem[]>;
  // AG3: ask people to confirm their home on the map.
  'GET /api/desk/address-asks': R<never, { status?: AddressAsk['status'] } & Q, never, AddressAsk[]>;
  'POST /api/desk/address-asks': R<never, never, AddressAskBody, AddressAsk[]>;
  'POST /api/desk/address-asks/:id/cancel': R<P<'id'>, never, never, AddressAsk>;
  'GET /api/desk/address-checks': R<never, Q, never, AddressCheckItem[]>;
  'POST /api/desk/people/:id/address/ask-hr': R<P<'id'>, never, HrAskBody, AddressAsk>;
  'POST /api/desk/address-asks/:id/answer': R<P<'id'>, never, HrAnswerBody, AddressAsk>;
  'GET /api/exports/address-corrections.xlsx': R<never, { since?: IsoDate }, never, Uint8Array>;
  /** Tables review (15 Dec): a whole desk list (employees, grants, requests) with its filters and sort, in the columns asked. */
  'GET /api/exports/list.xlsx': R<never, { list: string; cols: string; values?: string; lang?: string } & Q, never, Uint8Array>;
  'GET /api/exports/list.csv': R<never, { list: string; cols: string; values?: string; lang?: string } & Q, never, string>;
  'PUT /api/employees/:id/location': R<P<'id'>, never, LocationBody, EmployeeDetail>;
  'POST /api/employees/:id/leave': R<P<'id'>, never, LeaveBody, LeaveResult>;
  'POST /api/employees/:id/refresh': R<P<'id'>, never, RefreshBody | undefined, RefreshResult>;
  'POST /api/employees/refresh': R<never, never, RefreshManyBody, RefreshResult[]>;

  // A7 occupancy
  'GET /api/occupancy': R<never, { carParkId: string; from: IsoDate; to: IsoDate }, never, OccupancyView>;
  'GET /api/occupancy/gate': R<never, { carParkId: string; date: IsoDate }, never, GateList>;

  // A8 finance and exports
  'GET /api/finance': R<never, { year?: number; month?: string } & Q, never, FinanceView>;
  'POST /api/finance/whatif': R<never, never, WhatIfBody, WhatIfResult>;
  'GET /api/exports/payroll.csv': R<never, { month: string }, never, string>;
  'GET /api/exports/access.csv': R<never, { carParkId: string; date: IsoDate }, never, string>;
  /** XLSX bytes (T10). Read with `client.download`. `carParkId=all` (default): one sheet per car park. */
  'GET /api/exports/access.xlsx': R<never, { carParkId?: string; date?: IsoDate }, never, Uint8Array>;
  /** XLSX bytes (T10): payroll, finance summary, by cost centre, by month, notes. */
  'GET /api/exports/payroll.xlsx': R<never, { month: string; layout?: 'generic' | 'abacus' | 'sap' | 'swissSalary'; changesOnly?: boolean }, never, Uint8Array>;

  // A9 insights
  'GET /api/insights/:siteId': R<P<'siteId'>, { refresh?: number } & Q, never, InsightsView>;
  'GET /api/insights/:siteId/hectares': R<P<'siteId'>, never, never, HectaresFile | null>;
  'POST /api/insights/finders/:id/save': R<P<'id'>, { siteId: SiteId }, SaveFinderBody, SaveFinderResult>;

  // A10 modal split and CO2
  'GET /api/modal-split': R<never, { siteId?: SiteId; department?: string; year?: number } & Q, never, ModalSplitView>;
  'GET /api/exports/scope3': R<never, { year?: number } & Q, never, Scope3Row[]>;
  'GET /api/exports/scope3.csv': R<never, { year?: number } & Q, never, string>;
  /** XLSX bytes (T10): life cycle and direct-only rows, by mode, by site, factors, notes. */
  'GET /api/exports/scope3.xlsx': R<never, { year?: number; siteId?: SiteId } & Q, never, Uint8Array>;
  /** PDF bytes (T10): the commuting and parking report, 12 sections. API only (not in mock mode). */
  'GET /api/exports/report.pdf': R<never, { year?: number; siteId?: SiteId } & Q, never, Uint8Array>;
  /** G0: the climate report (cat. 6 + 7, pool vehicles as Scope 1/2, travel splits and policy). */
  'GET /api/reports/climate': R<never, { year?: number; siteId?: SiteId; department?: string } & Q, never, ClimateView>;
  /** G0: one workbook for both categories (summary, cat. 7, cat. 6, Scope 1-2 pool vehicles, factors, notes). */
  'GET /api/exports/climate.xlsx': R<never, { year?: number; siteId?: SiteId } & Q, never, Uint8Array>;
  /** G0: parking supply, use and costs (PDF), from Finance. API only (not in mock mode). */
  'GET /api/exports/parking-costs.pdf': R<never, { year?: number; siteId?: SiteId } & Q, never, Uint8Array>;
  /** U0/U2 (reports review, 14 Dec): parking use of a period per car park; from/to default to this year up to yesterday. */
  'GET /api/reports/parking-use': R<never, { from?: IsoDate; to?: IsoDate; siteId?: SiteId } & Q, never, ParkingUseView>;
  /** U2: the same as a workbook (summary, days, months, weekdays, releases, permit share). */
  'GET /api/exports/parking-use.xlsx': R<never, { from?: IsoDate; to?: IsoDate; siteId?: SiteId } & Q, never, Uint8Array>;

  // E1 home
  'GET /api/me/home': R<never, { from?: IsoDate; days?: number } & Q, never, HomeView>;
  // E2 my commute
  'GET /api/me/commute': R<never, never, never, CommuteView>;
  // E3 offers and request form
  'GET /api/me/offers': R<never, never, never, MyOffer[]>;
  'POST /api/me/requests': R<never, never, CreateRequestBody, ParkingRequest>;
  'POST /api/me/requests/:id/confirm-carpool': R<P<'id'>, never, CarpoolConfirmBody, ParkingRequest>;
  'POST /api/me/requests/:id/decline-carpool': R<P<'id'>, never, never, ParkingRequest>;
  'POST /api/me/requests/:id/remind-carpool': R<P<'id'>, never, { partnerId?: string } | undefined, ParkingRequest>;
  'GET /api/me/carpool-invitations': R<never, never, never, CarpoolInvitation[]>;
  'POST /api/files': R<never, never, FileUploadBody, StoredFile>;
  // E4 book and release
  'GET /api/me/calendar': R<never, { month: string; carParkId?: string; vehicle?: 'car' | 'motorbike' } & Q, never, CalendarView>;
  'POST /api/me/bookings': R<never, never, BookBody, Booking[]>;
  'DELETE /api/me/bookings/:id': R<P<'id'>, never, never, Booking>;
  'PUT /api/me/bookings/:id/visitor': R<P<'id'>, never, VisitorDayBody, Booking>;
  'POST /api/me/releases': R<never, never, ReleaseBody, Release[]>;
  'DELETE /api/me/releases/:id': R<P<'id'>, never, never, Release>;
  'GET /api/me/grants': R<never, never, never, MyGrant[]>;
  // E5 my requests
  'GET /api/me/requests': R<never, never, never, MyRequest[]>;
  'POST /api/me/requests/:id/appeal': R<P<'id'>, never, AppealBody, ParkingRequest>;
  'POST /api/me/requests/:id/cancel': R<P<'id'>, never, never, ParkingRequest>;
  // E2 address change
  'GET /api/me/address': R<never, never, never, AddressChangeRequest[]>;
  'POST /api/me/address': R<never, never, AddressChangeBody, AddressChangeRequest>;
  // AG0/AG2/AG3: correct the address on record (not a move), confirm it, the open ask.
  'POST /api/me/address/correct': R<never, never, AddressCorrectionBody, AddressChangeRequest>;
  'POST /api/me/address/confirm': R<never, never, never, HomeAddress>;
  'GET /api/me/address/ask': R<never, never, never, AddressAsk | null>;
  // E6 survey
  'GET /api/me/survey': R<never, never, never, SurveyView>;
  'PUT /api/me/survey': R<never, never, SurveyBody, SurveyAnswer>;
  'GET /api/me/week-check': R<never, never, never, WeekCheckView>;
  'PUT /api/me/week-check': R<never, never, WeekCheckBody, SurveyAnswer>;
  // Survey work package (14 Dec 2026): A21 the desk's Survey screen
  'GET /api/surveys': R<never, never, never, SurveysView>;
  'PUT /api/surveys/required': R<never, never, { offerIds: string[] }, { offerIds: string[] }>;
  'PUT /api/surveys/:year': R<P<'year'>, never, SurveyCampaignBody, SurveyCampaignView>;
  'POST /api/surveys/:year/launch': R<P<'year'>, never, never, SurveyCampaignView>;
  'POST /api/surveys/:year/close': R<P<'year'>, never, never, SurveyCampaignView>;
  'POST /api/surveys/:year/draw': R<P<'year'>, never, never, SurveyCampaignView>;
  'GET /api/surveys/:year/results': R<P<'year'>, never, never, SurveyResults>;

  // X0: company configuration (C1 fills, T16 edits)
  'GET /api/company/config': R<never, never, never, CompanyConfigView>;
  'PUT /api/company/config': R<never, never, CompanyConfig, CompanyConfigView>;
  // Q11 settings lock: open (reason required), freeze, read.
  'GET /api/settings/lock': R<never, never, never, SettingsLock>;
  'POST /api/settings/open': R<never, never, { reason: string }, SettingsLock>;
  'POST /api/settings/freeze': R<never, never, { reason?: string } | undefined, SettingsLock>;

  // T16: company onboarding
  'GET /api/onboarding': R<never, never, never, OnboardingView>;
  'POST /api/demo/blank': R<never, never, BlankCompanyBody, { ok: true }>;
  'PUT /api/company': R<never, never, CompanyProfileBody, CompanySetup>;
  'POST /api/sites': R<never, never, SiteInput, Site>;
  'PUT /api/sites/:id': R<P<'id'>, never, SiteInput, Site>;
  'DELETE /api/sites/:id': R<P<'id'>, never, never, { ok: true }>;
  'DELETE /api/carparks/:id': R<P<'id'>, never, never, { ok: true }>;
  'GET /api/round-policies': R<never, never, never, RoundPolicy[]>;
  'PUT /api/round-policies/:id': R<P<'id'>, never, RoundPolicy, RoundPolicy>;
  'PUT /api/exclusivity-groups': R<never, never, ExclusivityGroup[], ExclusivityGroup[]>;
  'POST /api/rounds': R<never, never, CreateRoundBody, Round>;
  'GET /api/sites/:id/next-round': R<P<'id'>, { offerId?: string } & Q, never, NextRoundView>;

  // X0 / K0: carpool, driver-led crews (K2 fills)
  // K3: declared vehicles (plate + kind), edited on My commute
  'GET /api/me/vehicles': R<never, never, never, Vehicle[]>;
  'PUT /api/me/vehicles': R<never, never, VehiclesBody, Vehicle[]>;
  'GET /api/me/carpool/profile': R<never, never, never, CarpoolProfile | null>;
  'PUT /api/me/carpool/profile': R<never, never, CarpoolProfileBody, CarpoolProfile>;
  'GET /api/me/carpool/matches': R<never, never, never, CarpoolMatch[]>;
  'GET /api/me/carpool/crew': R<never, never, never, MyCrew | null>;
  'POST /api/me/carpool/crew/invite': R<never, never, CrewInviteBody, MyCrew>;
  'POST /api/me/carpool/crew/leave': R<never, never, CrewLeaveBody | undefined, MyCrew | null>;
  'POST /api/me/carpool/ask': R<never, never, CrewInviteBody, MyCrew | null>;
  'POST /api/me/carpool/ask/withdraw': R<never, never, CrewAskWithdrawBody, null>;
  'POST /api/me/carpool/crew/answer': R<never, never, CrewAnswerBody, MyCrew>;
  'GET /api/desk/carpool/crews': R<never, { siteId?: SiteId } & Q, never, DeskCrewRow[]>;
  'POST /api/desk/carpool/nudge': R<never, never, CarpoolNudgeBody, CarpoolNudgeResult>;

  // X0: messages on a request, desk and owner (T18 fills)
  'GET /api/requests/:id/messages': R<P<'id'>, never, never, MessageThread>;
  'POST /api/requests/:id/messages': R<P<'id'>, never, MessageBody, RequestMessage>;
  'POST /api/requests/:id/messages/:mid/answer': R<P<'id' | 'mid'>, never, MessageAnswerBody, RequestMessage>;
  'POST /api/requests/:id/messages/read': R<P<'id'>, never, never, MessageThread>;

  // X0: quota increase (P4)
  'POST /api/me/quota-increase': R<never, never, QuotaIncreaseBody, ParkingRequest>;

  // D0 / P1: desk search (M1) and person page (M2, screen A13)
  'GET /api/desk/search': R<never, { q: string; limit?: number }, never, SearchResult>;
  'GET /api/desk/people/:id': R<P<'id'>, never, never, PersonView>;
  'GET /api/desk/people/:id/days': R<P<'id'>, { month?: string }, never, PersonDays>;
  'GET /api/desk/requests': R<never, { state?: RequestListState; category?: OfferCategory; offerId?: string; siteId?: string; roundId?: string; employeeId?: string; byDesk?: boolean; days?: boolean; q?: string; year?: number; limit?: number; offset?: number; sort?: string; page?: number; pageSize?: number }, never, RequestList>;
  'GET /api/desk/people/:id/history': R<P<'id'>, { kind?: string; before?: string; limit?: number } & Q, never, PersonHistory>;
  'GET /api/desk/people/:id/app': R<P<'id'>, never, never, EmployeeAppView>;

  // D0 / P2: contacts (M3) and acting on behalf
  'GET /api/desk/contacts': R<never, { employeeId?: string; open?: boolean } & Q, never, Contact[]>;
  'POST /api/desk/contacts': R<never, never, ContactBody, Contact>;
  'PUT /api/desk/contacts/:id': R<P<'id'>, never, ContactUpdateBody, Contact>;
  'GET /api/desk/people/:id/check': R<P<'id'>, { offerId: string; from?: IsoDate; to?: IsoDate; carParkId?: string; feature?: string }, never, OnBehalfCheck>;
  'POST /api/desk/people/:id/requests': R<P<'id'>, never, OnBehalfRequestBody, ParkingRequest>;
  'POST /api/desk/people/:id/bookings': R<P<'id'>, never, OnBehalfBookBody, Booking[]>;
  'POST /api/desk/people/:id/releases': R<P<'id'>, never, OnBehalfReleaseBody, Release[]>;

  // D0 / P3: grant terms (DecideBody.terms) and grant actions (M4)
  'GET /api/grants': R<never, { state?: GrantListState; kind?: GrantListKind; offerId?: string; siteId?: string; carParkId?: string; q?: string; year?: number; limit?: number; offset?: number; sort?: string; page?: number; pageSize?: number }, never, GrantList>;
  'GET /api/grants/:id': R<P<'id'>, never, never, GrantPage>;
  'POST /api/grants/:id/actions': R<P<'id'>, never, GrantActionBody, GrantActionResult>;

  // D0 / P4: inbox additions (M5)
  'POST /api/desk/remind': R<never, never, RemindBody, RemindResult>;

  // D0 / P5: notifications (M10) and round campaigns (M6)
  'GET /api/me/notifications': R<never, never, never, NotificationList>;
  'POST /api/me/notifications/read': R<never, never, NotificationReadBody | undefined, NotificationList>;
  'GET /api/me/settings': R<never, never, never, MySettings>;
  'PUT /api/me/settings': R<never, never, Partial<MySettings>, MySettings>;
  'GET /api/desk/outbox': R<never, { employeeId?: string; roundId?: string } & Q, never, OutboxEmail[]>;
  'GET /api/rounds/:id/campaign': R<P<'id'>, never, never, CampaignView>;
  'PUT /api/rounds/:id/campaign': R<P<'id'>, never, RoundCampaign, CampaignView>;
  'POST /api/rounds/:id/campaign/remind': R<P<'id'>, never, CampaignRemindBody | undefined, CampaignRemindResult>;

  // D0 / P6: closures with dates (M7)
  'GET /api/closures': R<never, { carParkId?: string } & Q, never, Closure[]>;
  /** `id`: the closure being changed, left out of the ones already applied. */
  'POST /api/closures/impact': R<never, { id?: string } & Q, ClosureBody, ClosureImpact>;
  'POST /api/closures': R<never, never, ClosureBody, Closure>;
  'PUT /api/closures/:id': R<P<'id'>, never, ClosureBody, Closure>;
  'DELETE /api/closures/:id': R<P<'id'>, never, never, Closure>;

  // D0 / P7: payroll month close (M8) and statements (M10)
  'GET /api/payroll/:month': R<P<'month'>, never, never, PayrollMonthView>;
  'POST /api/payroll/:month/close': R<P<'month'>, never, never, PayrollMonth>;
  'GET /api/payroll/year/:year': R<P<'year'>, never, never, PayrollYearRow[]>;
  'GET /api/me/statement': R<never, { year?: number } & Q, never, Statement>;
  'GET /api/desk/people/:id/statement': R<P<'id'>, { year?: number } & Q, never, Statement>;

  // D0 / P8: desk users and roles, reception (M9, screen A14)
  'GET /api/desk-users': R<never, never, never, DeskUser[]>;
  'PUT /api/desk-users': R<never, never, DeskUser[], DeskUser[]>;
  'GET /api/reception/plate': R<never, { plate: string; carParkId?: string; date?: IsoDate }, never, PlateLookup>;
  'GET /api/reception/today': R<never, { carParkId: string; date?: IsoDate }, never, ReceptionList>;
  'GET /api/reception/incidents': R<never, { carParkId?: string; date?: IsoDate } & Q, never, Incident[]>;
  'POST /api/reception/incidents': R<never, never, IncidentBody, Incident>;
  'POST /api/reception/access': R<never, never, DayAccessBody, DayAccess>;
  'DELETE /api/reception/access/:id': R<P<'id'>, never, never, DayAccess>;
  // Cyprien 14 Dec: reception ticks a visitor in on today's list (the host sees it).
  'POST /api/reception/visitors/:id/arrived': R<P<'id'>, never, VisitorArrivalBody, VisitorArrival>;
  // B5 (Q3, QW1, Q2): let in a holder who released today; employee reports; the desk closes one; HR's staff record.
  'POST /api/reception/let-in': R<never, never, LetInBody, LetInResult>;
  // JM task 2 (O6, O8): taxis for visitors; reception books them and enters the fare.
  'GET /api/reception/taxis': R<never, { state?: 'open' | 'all' }, never, TaxiRow[]>;
  'POST /api/reception/taxis/:id': R<P<'id'>, never, TaxiStepBody, ParkingRequest>;
  'POST /api/me/incidents': R<never, never, MeIncidentBody, MeIncidentResult>;
  'POST /api/me/incidents/:id/take': R<P<'id'>, never, never, TakeSpaceResult>;
  'POST /api/desk/incidents/:id/close': R<P<'id'>, never, CloseIncidentBody, Incident>;
  'PUT /api/employees/:id/record': R<P<'id'>, never, StaffRecordBody, StaffRecord>;

  // D0 / P9: life events and the desk thread (M10, screen E7)
  'GET /api/me/life-events': R<never, never, never, LifeEventOption[]>;
  'POST /api/me/suspensions': R<never, never, SuspensionBody, ParkingRequest>;
  'GET /api/me/desk-thread': R<never, never, never, DeskThread>;
  'POST /api/me/desk-thread': R<never, never, DeskThreadBody, DeskThreadMessage>;
  'POST /api/me/desk-thread/read': R<never, never, never, DeskThread>;
  'GET /api/desk/people/:id/thread': R<P<'id'>, never, never, DeskThread>;
  'POST /api/desk/people/:id/thread': R<P<'id'>, never, DeskThreadBody, DeskThreadMessage>;
  'POST /api/desk/people/:id/thread/read': R<P<'id'>, never, never, DeskThread>;
  /** P9: the desk changes the person's address for them (a call, a letter): made and approved at once, T8's effects. */
  'POST /api/desk/people/:id/address': R<P<'id'>, never, DeskAddressBody, AddressChangeRequest>;
  /** AG4/AG5: what a correction would change (nothing saved), then the correction itself (desk or HR). */
  'POST /api/desk/people/:id/address/preview': R<P<'id'>, never, AddressCorrectionBody, CorrectionPreview>;
  'POST /api/desk/people/:id/address/correct': R<P<'id'>, never, DeskCorrectionBody, AddressChangeRequest>;
  // Desk note (Cyprien 10 Dec): the desk's internal note on a person, a request or a grant; never sent to the employee.
  'GET /api/desk/notes/:kind/:id': R<P<'kind' | 'id'>, never, never, DeskNoteView>;
  'PUT /api/desk/notes/:kind/:id': R<P<'kind' | 'id'>, never, DeskNoteBody, DeskNote>;
  'GET /api/desk/people/:id/notes': R<P<'id'>, never, never, DeskNote[]>;

  // F0: fleet and business trips (contract/fleet.ts). Places: company places, mine, addresses.
  'GET /api/places': R<never, { q?: string; near?: string; lang?: string } & Q, never, PlaceHit[]>;
  'POST /api/places': R<never, never, PlaceBody, Place>;
  'PUT /api/places/:id': R<P<'id'>, never, PlaceEditBody, Place>;
  'GET /api/desk/places': R<never, { q?: string; kind?: string; archived?: '1' } & Q, never, DeskPlaceRow[]>;
  'POST /api/me/places': R<never, never, PlaceBody, Place>;

  // F0 / F6: trip for work (E8) and my vehicle booking (E9)
  'POST /api/me/trips/search': R<never, never, TripSearchBody, TripView>;
  'GET /api/me/trips': R<never, never, never, MyTrips>;
  'GET /api/me/trips/:id': R<P<'id'>, never, never, TripView>;
  'GET /api/me/trips/:id/fleet': R<P<'id'>, { categoryId?: string } & Q, never, FleetChoice>;
  'POST /api/me/trips/:id/choose': R<P<'id'>, never, ChooseTripBody, ChooseTripResult>;
  /** Cancels the trip and its pool vehicle booking. */
  'DELETE /api/me/trips/:id': R<P<'id'>, never, never, BusinessTrip>;
  'GET /api/me/fleet-bookings': R<never, never, never, MyFleetBookings>;
  'GET /api/me/fleet-bookings/:id': R<P<'id'>, never, never, FleetBookingView>;
  'POST /api/me/fleet-bookings/:id/checkout': R<P<'id'>, never, CheckOutBody, FleetBookingView>;
  'POST /api/me/fleet-bookings/:id/return': R<P<'id'>, never, ReturnBody, FleetBookingView>;
  'POST /api/me/fleet-bookings/:id/damage': R<P<'id'>, never, DamageBody, DamageReport>;
  'PUT /api/me/fleet-bookings/:id': R<P<'id'>, never, FleetBookingChangeBody, FleetBookingView>;
  'DELETE /api/me/fleet-bookings/:id': R<P<'id'>, never, never, FleetBookingView>;

  // F0 / F7: claims (E10) and the desk's trips and claims (A17)
  'GET /api/me/claims': R<never, never, never, MyClaims>;
  'POST /api/me/claims': R<never, never, ClaimBody, ClaimResult>;
  'POST /api/me/claims/:id/answer': R<P<'id'>, never, ClaimAnswerBody, ClaimRowMe>;
  'PUT /api/me/pt-pass': R<never, never, PtPassBody, PtPass>;
  'GET /api/travel/inbox': R<never, { month?: string } & Q, never, TravelInbox>;
  'GET /api/travel/claims': R<never, { month?: string; status?: string; employeeId?: string } & Q, never, ClaimList>;
  'POST /api/travel/claims/:id/decide': R<P<'id'>, never, ClaimDecideBody, ExpenseClaim>;
  'GET /api/travel/trips': R<never, { view?: string; month?: string; employeeId?: string } & Q, never, TripList>;
  'GET /api/travel/trips/:id': R<P<'id'>, never, never, TripDeskView>;
  'POST /api/travel/trips/:id/decide': R<P<'id'>, never, TripDecideBody, BusinessTrip>;

  // F0 / F5: fleet calendar (A15) and vehicle detail (A16)
  'GET /api/fleet/calendar': R<never, { siteId?: string; kind?: string; from?: IsoDate; to?: IsoDate } & Q, never, FleetCalendar>;
  'GET /api/fleet/vehicles': R<never, { siteId?: string } & Q, never, FleetVehicleRow[]>;
  'GET /api/fleet/overview': R<never, { siteId?: string } & Q, never, FleetOverview>;
  'POST /api/fleet/vehicles': R<never, never, FleetVehicleBody, FleetVehicle>;
  'GET /api/fleet/vehicles/:id': R<P<'id'>, never, never, VehicleDetail>;
  'PUT /api/fleet/vehicles/:id': R<P<'id'>, never, FleetVehicleBody, FleetVehicle>;
  'DELETE /api/fleet/vehicles/:id': R<P<'id'>, never, never, { ok: true }>;
  'POST /api/fleet/vehicles/:id/damage': R<P<'id'>, never, DamageBody, DamageReport>;
  'GET /api/fleet/blocks': R<never, { vehicleId?: string } & Q, never, VehicleBlock[]>;
  /** `id`: the block being changed, left out of the ones already applied. */
  'POST /api/fleet/blocks/impact': R<never, { id?: string } & Q, BlockBody, BlockImpact>;
  'POST /api/fleet/blocks': R<never, never, BlockBody, VehicleBlock>;
  'PUT /api/fleet/blocks/:id': R<P<'id'>, never, BlockBody, VehicleBlock>;
  /** Back in service now (an applied block ends), or a draft cancelled. */
  'DELETE /api/fleet/blocks/:id': R<P<'id'>, never, never, VehicleBlock>;
  'POST /api/fleet/bookings': R<never, never, DeskFleetBookingBody, FleetBooking>;
  'GET /api/fleet/bookings/:id': R<P<'id'>, never, never, FleetBookingView>;
  'PUT /api/fleet/bookings/:id': R<P<'id'>, never, DeskFleetBookingChange, FleetBooking>;
  'DELETE /api/fleet/bookings/:id': R<P<'id'>, never, never, FleetBooking>;
  'POST /api/fleet/bookings/:id/check': R<P<'id'>, never, ReturnCheckBody, FleetBooking>;
  'POST /api/fleet/damage/:id/decide': R<P<'id'>, never, DamageDecideBody, DamageReport>;
  'PUT /api/fleet/damage/:id': R<P<'id'>, never, DamageCorrectBody, DamageReport>;
  // Y10: driving licences the desk has seen, with their end date (A16 Driving licences tab)
  'GET /api/fleet/licences': R<never, { q?: string; state?: string; siteId?: string; cat?: string; sort?: string; page?: number; pageSize?: number } & Q, never, LicenceList>;
  'PUT /api/fleet/licences/:employeeId': R<P<'employeeId'>, never, LicenceBody, LicenceRow>;
  'DELETE /api/fleet/licences/:employeeId': R<P<'employeeId'>, never, never, { employeeId: string; removed: boolean }>;

  // F0 / F8: fleet and travel report (A18); F9: travel policy (A19, edits through PUT /api/company/config)
  'GET /api/reports/fleet': R<never, { from?: IsoDate; to?: IsoDate; siteId?: string } & Q, never, FleetReport>;
  'GET /api/exports/scope3-cat6.xlsx': R<never, { year?: string } & Q, never, Uint8Array>;
  'POST /api/travel/policy/preview': R<never, never, PolicyPreviewBody, PolicyPreview>;

  // A0: the audit log (A20 Audit screen, person Audit tab, History tabs; handlers in A4)
  'GET /api/audit': R<never, { from?: string; to?: string; actor?: string; person?: string; kind?: string; id?: string; category?: string; stream?: string; sensitive?: '1'; before?: string; limit?: string } & Q, never, AuditPage>;
  'GET /api/audit/people/:id': R<P<'id'>, never, never, AuditPersonView>;
  'GET /api/audit/history/:kind/:id': R<P<'kind' | 'id'>, never, never, AuditHistory>;
  'GET /api/audit/status': R<never, never, never, AuditChainStatus>;
  'POST /api/audit/verify': R<never, never, AuditVerifyBody, AuditChainStatus>;
  'POST /api/audit/export': R<never, never, AuditExportBody, AuditExport>;
  'POST /api/audit/people/:id/erase': R<P<'id'>, never, AuditEraseBody, AuditErasure>;
  'GET /api/audit/alerts': R<never, { state?: 'open' | 'closed' } & Q, never, AuditAlert[]>;
  'POST /api/audit/alerts/:id/close': R<P<'id'>, never, AuditAlertCloseBody, AuditAlert>;
}

export type RouteKey = keyof Api;
export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** D0: A13 person page (M2), A14 reception (M9), E7 "Ask the desk" and life events (M10). */
/** A0: A20 audit (the auditor role's screen). */
/** F0: A15 fleet calendar, A16 vehicle detail, A17 trips and claims, A18 fleet and travel report, A19 travel policy; E8 trip for work, E9 my vehicle booking, E10 claims. */
export type Screen = 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6' | 'A7' | 'A8' | 'A9' | 'A10' | 'A11' | 'A12' | 'A13' | 'A14' | 'A15' | 'A16' | 'A17' | 'A18' | 'A19' | 'A20' | 'A21' | 'E1' | 'E2' | 'E3' | 'E4' | 'E5' | 'E6' | 'E7' | 'E8' | 'E9' | 'E10' | 'shell' | 'login';

export interface RouteInfo {
  key: RouteKey;
  method: Method;
  path: string;
  screens: Screen[];
  summary: string;
}

const route = (key: RouteKey, screens: Screen[], summary: string): RouteInfo => {
  const [method, path] = key.split(' ') as [Method, string];
  return { key, method, path, screens, summary };
};

/** The same routes at run time, in the order of `Api`. */
export const ROUTES: RouteInfo[] = [
  route('GET /api/health', ['shell'], 'Service, store and data source'),
  route('GET /api/demo/users', ['shell'], 'Desk users and employees for the role switcher (demo only: lists names, T14)'),
  route('GET /api/demo/clock', ['shell'], "The demo's now"),
  route('POST /api/demo/clock', ['shell'], 'Move the demo clock; runs rounds whose time passed'),
  route('POST /api/demo/reset', ['shell'], 'Back to the seeded state'),
  route('GET /api/demo/companies', ['login'], 'Sign-in page: the demo companies and their accounts (demo only: lists names, S1)'),
  route('POST /api/demo/sign-in', ['login'], 'Sign in with a work e-mail (demo: no password); the simulated SSO ends here too'),
  route('POST /api/demo/sign-out', ['shell'], 'Sign out (kept in the audit log)'),
  route('POST /api/auth/login', ['login'], 'Production: e-mail and password; sets the session cookie (demo: 404)'),
  route('POST /api/auth/logout', ['shell'], 'Production: ends the session (clears the cookie)'),
  route('POST /api/auth/set-password', ['login'], 'Production: a one-time link sets a password and signs in'),
  route('GET /api/auth/session', ['shell'], 'Who is signed in; a desk user\'s own employee record, an employee\'s desk account'),
  route('GET /api/me', ['shell'], 'Who the X-Demo-User header is'),
  route('GET /api/company', ['A4', 'shell'], 'Company, sites, car parks, pools'),
  route('POST /api/carparks', ['A4'], 'Add a car park with its pools'),
  route('PUT /api/carparks/:id', ['A4'], 'Change a car park and its pools'),
  route('GET /api/desk/inbox', ['A1'], "Today's numbers and the requests that need a person"),
  route('POST /api/desk/decide', ['A1', 'A2'], 'Grant, refuse, ask for a document, waitlist; one or many'),
  route('GET /api/requests/:id', ['A2'], 'A request with employee, commute evidence, placement, history'),
  route('PUT /api/requests/:id/proofs/:proofId', ['A2', 'A8'], 'The desk types what a proof says: amount, date, item, period'),
  route('PUT /api/requests/:id/decision/reason', ['A2'], "Correct the wording of a decided request's reason; the decision stays"),
  route('GET /api/employees/:id/trips', ['A2', 'E1'], 'Paths trips home to site on a date'),
  route('GET /api/employees/:id/pareto', ['A2', 'E2'], "Pareto's yearly comparison for the person"),
  route('GET /api/desk/address-changes', ['A1', 'A6'], 'Address changes asked by employees'),
  route('POST /api/desk/address-changes/:id/decide', ['A1', 'A6'], 'Approve or refuse an address change; approving refreshes the commute'),
  route('GET /api/rounds', ['A1', 'A3'], 'Scheduled and past rounds'),
  route('GET /api/rounds/years', ['A3'], 'Yearly rounds over the years: demand, capacity, tiers, waitlist afterwards'),
  route('GET /api/rounds/:id', ['A3'], 'A round: policy, capacity, overrides, latest result'),
  route('PUT /api/rounds/:id/policy', ['A3'], 'Save the tier policy (tier editor)'),
  route('PUT /api/rounds/:id/dates', ['A3'], 'Move a yearly round\'s dates (opens, closes, runs, period) before it runs; waiting requests join it'),
  route('POST /api/rounds/:id/simulate', ['A3'], 'Run without saving, with another capacity or tier order; diff'),
  route('POST /api/rounds/:id/overrides', ['A3'], 'Pin in, pin out, move car park'),
  route('DELETE /api/rounds/:id/overrides/:employeeId', ['A3'], 'Remove an override'),
  route('GET /api/rounds/:id/compare', ['A3'], 'Diff with the previous simulation or the published result'),
  route('POST /api/rounds/:id/run', ['A3'], 'Run or re-run the round (before publishing)'),
  route('GET /api/rounds/:id/prepublish', ['A3'], 'Pre-publish check: open appeals, pending carpools, proofs, requests left out of the round, late requests'),
  route('POST /api/rounds/:id/publish', ['A3'], 'Publish the simulation on screen: grants, waitlist, decision sentences'),
  route('GET /api/offers', ['A5', 'E3'], 'Offers, exclusivity groups, saved rules'),
  route('GET /api/offers/:id', ['A5'], 'One offer'),
  route('POST /api/offers', ['A5'], 'New offer'),
  route('PUT /api/offers/:id', ['A5'], 'Save an offer'),
  route('POST /api/offers/:id/versions', ['A5'], 'New version of an offer; replaces it for new requests'),
  route('POST /api/eligibility/count', ['A5', 'A3'], 'How many employees pass a condition, per rule'),
  route('GET /api/employees', ['A6'], 'Employees with commute figures, filters, counts'),
  route('GET /api/employees/:id', ['A6', 'A2'], 'One employee with commutes, grants, requests'),
  route('POST /api/employees/upload', ['A6'], 'CSV upload with column mapping; geocodes'),
  route('GET /api/data-jobs', ['shell'], 'Background jobs on employee data (addresses, commutes, trips): left and done; busy holds rounds'),
  route('GET /api/geocode/queue', ['A6'], 'Addresses to check: not confirmed and not a house match, with doubts and open asks'),
  route('GET /api/desk/address-asks', ['A6', 'A13'], 'Asks to confirm an address'),
  route('POST /api/desk/address-asks', ['A6', 'A13'], 'Ask people to confirm their home on the map (desk or HR)'),
  route('POST /api/desk/address-asks/:id/cancel', ['A6', 'A13'], 'Withdraw an ask to confirm an address'),
  route('GET /api/desk/address-checks', ['A1', 'A6'], 'Addresses to check: statements waiting for the desk, doubtful homes a request depends on'),
  route('POST /api/desk/people/:id/address/ask-hr', ['A6', 'A13'], 'Ask HR which address they hold for a person'),
  route('POST /api/desk/address-asks/:id/answer', ['A6', 'A13'], 'HR answers a question about an address'),
  route('GET /api/exports/address-corrections.xlsx', ['A6'], 'Addresses corrected in the tool since a date (default 1 Jan), XLSX for HR'),
  route('GET /api/exports/list.xlsx', ['A6', 'A13', 'A2', 'A16', 'A14', 'A17', 'A12', 'A15'], 'A whole list as on screen (staff, attributions, requests, licences, gate list, trips, places, crews, desk users, fleet vehicles): filters, search, sort, the columns asked; XLSX'),
  route('GET /api/exports/list.csv', ['A6', 'A13', 'A2', 'A16', 'A14', 'A17', 'A12', 'A15'], 'The same list as CSV (semicolons)'),
  route('PUT /api/employees/:id/location', ['A6'], 'Move the pin; recomputes the commute'),
  route('POST /api/employees/:id/leave', ['A6'], 'Set a last working day (T13): grants end, requests close, freed spaces go down the waitlist'),
  route('POST /api/employees/:id/refresh', ['A2', 'A6', 'E1', 'E2'], 'Fetch commute, Pareto and Paths data again (or when missing)'),
  route('POST /api/employees/refresh', ['A6'], 'Refresh several employees'),
  route('GET /api/occupancy', ['A7', 'A1'], 'Per pool and day or half day: granted, booked, released, free'),
  route('GET /api/occupancy/gate', ['A7'], "Today's list for the gate or reception"),
  route('GET /api/finance', ['A8'], 'Revenue and cost by month and cost centre, holders'),
  route('POST /api/finance/whatif', ['A8'], 'Fewer spaces, new price, new subsidy'),
  route('GET /api/exports/payroll.csv', ['A8'], 'Payroll CSV for a month'),
  route('GET /api/exports/access.csv', ['A7'], 'Access-control list CSV for a day'),
  route('GET /api/exports/access.xlsx', ['A7'], 'Access-control list XLSX for a day, with expected arrival times'),
  route('GET /api/exports/payroll.xlsx', ['A8'], 'Payroll XLSX for a month, with the finance summary'),
  route('GET /api/insights/:siteId', ['A9'], 'Map cells, reach shares, finders, carpool, shuttles'),
  route('GET /api/insights/:siteId/hectares', ['A9'], "Prism's layers for the site"),
  route('POST /api/insights/finders/:id/save', ['A9'], 'Save a finder as a tier rule, eligibility rule or campaign list'),
  route('GET /api/modal-split', ['A10'], 'Declared, modelled, observed (grants), reported split; gap; survey status'),
  route('GET /api/exports/scope3', ['A10'], 'Scope 3 category 7 rows'),
  route('GET /api/exports/scope3.csv', ['A10'], 'Scope 3 category 7 as CSV'),
  route('GET /api/exports/scope3.xlsx', ['A10'], 'Scope 3 category 7 as XLSX, life cycle and direct only'),
  route('GET /api/exports/report.pdf', ['A10'], 'Climate report (PDF): commuting and business travel, Scope 3 cat. 6 and 7'),
  route('GET /api/reports/climate', ['A10'], 'Climate report: cat. 6 + 7 totals, pool vehicles (Scope 1/2), travel splits, policy'),
  route('GET /api/exports/climate.xlsx', ['A10'], 'Climate workbook: cat. 7, cat. 6, Scope 1-2 pool vehicles, factors'),
  route('GET /api/exports/parking-costs.pdf', ['A8'], 'Parking and costs report (PDF): supply, use, money by cost centre'),
  route('GET /api/reports/parking-use', ['A7'], 'Parking use of a period: booked spaces per day, percentiles, unmet and refused day requests, releases, permit share'),
  route('GET /api/exports/parking-use.xlsx', ['A7'], 'Parking use workbook: summary, days, months, weekdays, releases, permit share'),
  route('GET /api/me/home', ['E1'], "Today's and tomorrow's trip matching what the person holds"),
  route('GET /api/me/commute', ['E2'], 'Options side by side and what each offer changes'),
  route('GET /api/me/offers', ['E3'], 'Offers for me: held, eligible, not eligible with reasons'),
  route('POST /api/me/requests', ['E3', 'E4'], 'Ask for an offer'),
  route('POST /api/me/requests/:id/confirm-carpool', ['E3', 'E1', 'E5'], 'Confirm as a carpool partner'),
  route('POST /api/me/requests/:id/decline-carpool', ['E1', 'E5'], 'Decline as a carpool partner'),
  route('POST /api/me/requests/:id/remind-carpool', ['E5'], 'Remind partners who have not answered (rate-limited)'),
  route('GET /api/me/carpool-invitations', ['E1', 'E5'], 'Carpool requests where I am a partner'),
  route('POST /api/files', ['E3', 'E5'], 'Upload a proof file (base64 JSON)'),
  route('GET /api/me/calendar', ['E4'], 'Book and release calendar for a month'),
  route('POST /api/me/bookings', ['E4'], 'Book days'),
  route('DELETE /api/me/bookings/:id', ['E4'], 'Cancel a booking'),
  route('PUT /api/me/bookings/:id/visitor', ['E4'], "Give a visitor day's plate or arrival time"),
  route('POST /api/me/releases', ['E4'], 'Release my space on days'),
  route('DELETE /api/me/releases/:id', ['E4'], 'Undo a release before the round runs'),
  route('GET /api/me/grants', ['E1', 'E3', 'E4'], 'What I hold'),
  route('GET /api/me/requests', ['E5'], 'My requests with rank, sentence, next best options'),
  route('POST /api/me/requests/:id/appeal', ['E5'], 'Appeal a decision'),
  route('POST /api/me/requests/:id/cancel', ['E5'], 'Cancel a request'),
  route('GET /api/me/address', ['E2'], 'My address changes'),
  route('POST /api/me/address/correct', ['E2'], 'Report a wrong address on record (not a move): the desk checks and sets it'),
  route('POST /api/me/address/confirm', ['E2'], 'Answer the desk: my home on the map is right (a statement; the desk checks)'),
  route('GET /api/me/address/ask', ['E2', 'E3'], 'The open ask to check my address, or null'),
  route('POST /api/me/address', ['E2'], 'Ask to change my home address (the desk approves)'),
  route('GET /api/me/survey', ['E6'], 'The survey with my realistic alternatives'),
  route('PUT /api/me/survey', ['E6'], 'Save my answers'),
  route('GET /api/me/week-check', ['E6'], 'My usual week as the tool knows it, and whether a check is due'),
  route('PUT /api/me/week-check', ['E6'], 'Confirm or change my usual week'),
  route('GET /api/surveys', ['A21'], 'Every survey campaign with progress, a draft, the question bank, offers needing the week check'),
  route('PUT /api/surveys/required', ['A21'], 'The offers that need the week check first'),
  route('PUT /api/surveys/:year', ['A21'], 'Create or change the campaign of a year'),
  route('POST /api/surveys/:year/launch', ['A21'], 'Open the campaign (people see it from its opening day)'),
  route('POST /api/surveys/:year/close', ['A21'], 'Close the campaign now'),
  route('POST /api/surveys/:year/draw', ['A21'], 'Draw the prize winners (seeded, in the audit log)'),
  route('GET /api/surveys/:year/results', ['A21'], 'Totals, views without names, the people who asked to be contacted'),
  route('GET /api/company/config', ['A4', 'shell'], 'The company configuration: every company rule in one object'),
  route('PUT /api/company/config', ['A4'], 'Save the company configuration (onboarding, T16)'),
  route('GET /api/settings/lock', ['A11', 'A12', 'A19'], 'Settings lock: open or frozen, since when, by whom, why'),
  route('POST /api/settings/open', ['A11', 'A12'], 'Open the settings for changes (reason required; changes then carry it)'),
  route('POST /api/settings/freeze', ['A11', 'A12'], 'Freeze the settings: each later change needs its own reason'),
  route('GET /api/me/vehicles', ['E2', 'E3'], 'My declared vehicles: plate, kind (car, EV, plug-in hybrid, motorbike), seats'),
  route('PUT /api/me/vehicles', ['E2'], 'Save my vehicles; a changed one is unchecked again'),
  route('GET /api/onboarding', ['A12'], 'Onboarding: each step with what it holds and what to fix (T16)'),
  route('POST /api/demo/blank', ['A12', 'shell'], 'Start from an empty company to run the onboarding (demo only)'),
  route('PUT /api/company', ['A12'], 'Company name, legal entities, fiscal year, languages (T16)'),
  route('POST /api/sites', ['A12'], 'Add a site (T16)'),
  route('PUT /api/sites/:id', ['A12'], 'Change a site: address, hours, arrival window, shifts (T16)'),
  route('DELETE /api/sites/:id', ['A12'], 'Remove a site with no car park and no employee (T16)'),
  route('DELETE /api/carparks/:id', ['A4', 'A12'], 'Remove a car park with no permit, booking or round (T16)'),
  route('GET /api/round-policies', ['A3', 'A12'], 'Saved tier policies rounds start from (T16)'),
  route('PUT /api/round-policies/:id', ['A3', 'A12'], 'Save a tier policy; rounds not yet published that use it follow unless their tiers were changed by hand (10 Dec); offers and open daily rounds take its time; yearly rounds made when possible'),
  route('PUT /api/exclusivity-groups', ['A5', 'A12'], 'Replace the exclusivity groups ("one of" offers) (T16)'),
  route('POST /api/rounds', ['A3', 'A12'], 'Create the yearly round of a site from a tier policy (T16); without dates, its next period'),
  route('GET /api/sites/:id/next-round', ['A3', 'A12'], 'The yearly round a site would get next: period and dates from its last round and the offer calendar'),
  route('GET /api/me/carpool/profile', ['E2'], 'My carpool opt-in profile, or null'),
  route('PUT /api/me/carpool/profile', ['E2'], 'Opt in or out of carpooling, role, days, windows, pick-up'),
  route('GET /api/me/carpool/matches', ['E2', 'E3'], 'Opted-in colleagues who fit my route and times (first name + initial, area)'),
  route('GET /api/me/carpool/crew', ['E1', 'E3', 'E5'], 'The crew I drive or ride in'),
  route('POST /api/me/carpool/crew/invite', ['E3', 'E5'], 'Driver invites a match or an opted-in colleague by email'),
  route('POST /api/me/carpool/crew/leave', ['E5'], 'Passenger leaves, or the driver removes a passenger'),
  route('POST /api/me/carpool/ask', ['E3', 'E5'], 'Passenger asks a driver on their way for a ride (a driver without a crew yet answers with one tap that asks for the carpool permit)'),
  route('POST /api/me/carpool/ask/withdraw', ['E3', 'E5'], 'Passenger takes back an ask to ride that the driver has not answered'),
  route('POST /api/me/carpool/crew/answer', ['E3', 'E5'], 'Driver takes along, or declines, a colleague who asked to ride'),
  route('GET /api/desk/carpool/crews', ['A6', 'A9'], 'Every crew with driver, passengers and spaces freed'),
  route('POST /api/desk/carpool/nudge', ['A9'], 'Ask the people of a corridor to opt in to carpooling'),
  route('GET /api/requests/:id/messages', ['A2', 'E5'], 'Messages on a request, desk and owner only'),
  route('POST /api/requests/:id/messages', ['A2', 'E5'], 'Write on a request: text, ask a document, offer a space, clarify'),
  route('POST /api/requests/:id/messages/:mid/answer', ['E5'], 'Accept or decline a space the desk offered'),
  route('POST /api/requests/:id/messages/read', ['A2', 'E5'], 'Mark the thread read for the caller'),
  route('POST /api/me/quota-increase', ['E4', 'E5'], 'Ask for a higher monthly quota for a period; the desk decides'),
  route('GET /api/desk/search', ['shell', 'A13'], 'One search: name, e-mail, employee id, plate, request id, space; a result line each'),
  route('GET /api/desk/people/:id', ['A13'], 'Person page: holds, waits, one-line answer, commute, vehicles, year, actions'),
  route('GET /api/desk/people/:id/days', ['A13'], "Person page Days tab: the month's booked, released and visitor days, and permits running"),
  route('GET /api/desk/requests', ['A2', 'A13'], 'Requests list: by state (open, waiting on desk or employee, granted, refused, closed), offer, site, round, made by the desk; day bookings only when asked'),
  route('GET /api/desk/people/:id/history', ['A13'], 'One history: calls, e-mails, messages, decisions, payments, newest first'),
  route('GET /api/desk/people/:id/app', ['A13'], "See their app: E1 to E5 as the person sees them, read only"),
  route('GET /api/desk/contacts', ['A1', 'A13'], 'Logged calls and e-mails; open follow-ups'),
  route('POST /api/desk/contacts', ['shell', 'A13'], 'Log a call, e-mail or visit, with files and a call-back date'),
  route('PUT /api/desk/contacts/:id', ['A1', 'A13'], 'Edit a contact; close its follow-up'),
  route('GET /api/desk/people/:id/check', ['A13'], 'Checks before acting for the person: eligibility, exclusivity, free spaces, quota'),
  route('POST /api/desk/people/:id/requests', ['A13'], 'Make a request for the person (skips their quota), from a contact'),
  route('POST /api/desk/people/:id/bookings', ['A13'], 'Book days or a visitor for the person'),
  route('POST /api/desk/people/:id/releases', ['A13'], 'Release days for the person'),
  route('GET /api/grants', ['A13'], 'Grants list: who has what, by state (active, due, starting, ended), kind, site, car park; day grants only when asked'),
  route('GET /api/grants/:id', ['A13', 'A2'], 'A grant with its terms, changes and the actions open on it'),
  route('POST /api/grants/:id/actions', ['A13', 'A2'], 'Change vehicle, move, suspend, resume, end early, review, condition met; dryRun says what changes'),
  route('POST /api/desk/remind', ['A1'], 'Remind employees on requests waiting on them'),
  route('GET /api/me/notifications', ['E1'], 'Desk news: decisions, offers, questions, conditions, campaign messages'),
  route('POST /api/me/notifications/read', ['E1'], 'Mark news read (all, or the ids)'),
  route('GET /api/me/settings', ['E1', 'E7'], 'My e-mail preference and language'),
  route('PUT /api/me/settings', ['E1', 'E7'], 'Save my e-mail preference and language'),
  route('GET /api/desk/outbox', ['A13', 'A3'], 'E-mails the tool would have sent (the demo sends none)'),
  route('GET /api/rounds/:id/campaign', ['A3'], 'Campaign: dates, who has not asked, result messages per outcome'),
  route('PUT /api/rounds/:id/campaign', ['A3'], 'Save the campaign dates and messages'),
  route('POST /api/rounds/:id/campaign/remind', ['A3'], 'Remind people who have not asked (or the ids)'),
  route('GET /api/closures', ['A4', 'A7'], 'Closures with dates, per car park'),
  route('POST /api/closures/impact', ['A4'], 'What a closure does: capacity per day, who is hit, proposed fixes'),
  route('POST /api/closures', ['A4'], 'Save a closure as a draft, or apply it and tell the people hit'),
  route('PUT /api/closures/:id', ['A4'], 'Change a closure; apply it'),
  route('DELETE /api/closures/:id', ['A4'], 'Cancel a closure'),
  route('GET /api/payroll/:month', ['A8'], 'Payroll month: changes since last month with wage codes and why, corrections, totals'),
  route('POST /api/payroll/:month/close', ['A8'], 'Close the month: lines freeze; later decisions become corrections'),
  route('GET /api/payroll/year/:year', ['A8'], 'Yearly totals per person for the salary certificate'),
  route('GET /api/me/statement', ['E5'], 'What I pay and receive, month by month'),
  route('GET /api/desk/people/:id/statement', ['A13'], "The person's statement, as they see it"),
  route('GET /api/desk-users', ['A12', 'shell'], 'Desk users and their roles'),
  route('PUT /api/desk-users', ['A12'], 'Save desk users and roles (mobility manager only)'),
  route('GET /api/reception/plate', ['A14'], "Plate lookup: name, department, internal phone, why allowed today, space; nothing else"),
  route('GET /api/reception/today', ['A14'], "Today's gate list for one car park, visitors included"),
  route('GET /api/reception/incidents', ['A14', 'A13'], 'Incidents logged at a car park'),
  route('POST /api/reception/incidents', ['A14'], 'Log an incident (a car blocking the exit…); joins the person history'),
  route('POST /api/reception/access', ['A14'], "Add a plate to today's access (a visitor, another car); on the gate list today"),
  route('DELETE /api/reception/access/:id', ['A14'], 'Remove a plate reception added today'),
  route('POST /api/reception/visitors/:id/arrived', ['A14'], 'Tick a visitor in (undo takes it back); the host gets a note'),
  route('GET /api/reception/taxis', ['A14', 'A1'], 'Taxis for visitors: open ones (asked, booked) or all, soonest first; the host with name, department and phone'),
  route('POST /api/reception/taxis/:id', ['A14', 'A1'], 'Mark a taxi booked (company, reference) or done with its fare (to the cost centre)'),
  route('POST /api/reception/let-in', ['A14'], 'Let in a permit holder who released today: takes the day back (no credit), or a free day space if it was rebooked'),
  route('POST /api/me/incidents', ['E1'], '"Someone is in my space" or "Area full": logs an incident for the desk and offers the nearest free day space'),
  route('POST /api/me/incidents/:id/take', ['E1'], 'Park on the day space offered after a report, at no charge'),
  route('POST /api/desk/incidents/:id/close', ['A1', 'A14'], 'Close an incident on the to-do list'),
  route('PUT /api/employees/:id/record', ['A6'], 'HR staff record: contract % and a joiner first day'),
  route('GET /api/me/life-events', ['E1', 'E7'], '"Something changed?": moving, new car, temporary need, long leave, carpool'),
  route('POST /api/me/suspensions', ['E7', 'E5'], 'Ask to suspend a grant for a long leave; the desk decides'),
  route('GET /api/me/desk-thread', ['E7'], 'My general thread with the desk'),
  route('POST /api/me/desk-thread', ['E7'], 'Write to the desk, not about a request'),
  route('POST /api/me/desk-thread/read', ['E7'], 'Mark the desk thread read'),
  route('GET /api/desk/people/:id/thread', ['A13', 'A1'], "The person's general thread with the desk"),
  route('POST /api/desk/people/:id/thread', ['A13'], 'Answer in the person thread'),
  route('POST /api/desk/people/:id/thread/read', ['A13'], 'Mark the person thread read'),
  route('POST /api/desk/people/:id/address', ['A13'], 'Change the person address for them (approved at once; the commute is computed again)'),
  route('POST /api/desk/people/:id/address/preview', ['A6', 'A13', 'A2'], 'What a correction of the address on record would change; nothing saved'),
  route('POST /api/desk/people/:id/address/correct', ['A6', 'A13', 'A2'], 'Correct the address on record (desk or HR): at once, published results to review'),
  route('GET /api/desk/notes/:kind/:id', ['A13', 'A2'], 'The desk note on a person, request or grant (kind person, request, grant); null when none'),
  route('PUT /api/desk/notes/:kind/:id', ['A13', 'A2'], 'Save the desk note (internal, never shown to the employee); the previous text is kept as a version'),
  route('GET /api/desk/people/:id/notes', ['A13'], "The person's notes: their own, their requests' and their grants'"),
  // F0: fleet and business trips
  route('GET /api/places', ['E8', 'A15', 'A19'], 'Company places, my own places, then addresses'),
  route('POST /api/places', ['A19', 'A17'], 'Add a company place (customer, supplier, site)'),
  route('PUT /api/places/:id', ['A17'], 'Change a company place, or archive it (off the search for new trips)'),
  route('GET /api/desk/places', ['A17'], 'Company places with their trips (Business trips › Places); archived ones with archived=1'),
  route('POST /api/me/places', ['E8'], 'Save a place of my own'),
  route('POST /api/me/trips/search', ['E8'], 'Search a trip for work: options under the travel policy, PT connections'),
  route('GET /api/me/trips', ['E8'], 'My trips, upcoming and past'),
  route('GET /api/me/trips/:id', ['E8'], 'One trip with its options'),
  route('GET /api/me/trips/:id/fleet', ['E8'], 'Pool vehicles free for the trip, reason and approval needed'),
  route('POST /api/me/trips/:id/choose', ['E8'], 'Take an option: PT, a pool vehicle (booked), own car, video'),
  route('DELETE /api/me/trips/:id', ['E8'], 'Cancel a trip and its pool vehicle booking'),
  route('GET /api/me/fleet-bookings', ['E9', 'E1'], 'My pool vehicle bookings'),
  route('GET /api/me/fleet-bookings/:id', ['E9'], 'One booking: pick-up, key code, last return'),
  route('POST /api/me/fleet-bookings/:id/checkout', ['E9'], 'Check out: odometer and battery'),
  route('POST /api/me/fleet-bookings/:id/return', ['E9'], 'Return: odometer, battery, key back'),
  route('POST /api/me/fleet-bookings/:id/damage', ['E9'], 'Report damage with photos'),
  route('PUT /api/me/fleet-bookings/:id', ['E9'], 'Extend or shorten a booking'),
  route('DELETE /api/me/fleet-bookings/:id', ['E9'], 'Cancel a booking'),
  route('GET /api/me/claims', ['E10'], 'Trips to claim, my claims, my pass'),
  route('POST /api/me/claims', ['E10'], 'Send a claim: approved at once within the tolerance'),
  route('POST /api/me/claims/:id/answer', ['E10'], "Answer the desk's question about a claim"),
  route('PUT /api/me/pt-pass', ['E10'], 'Declare my PT pass'),
  route('GET /api/travel/inbox', ['A17'], 'Claims off the reference, trips outside policy, damage reports'),
  route('GET /api/travel/claims', ['A17'], 'Every claim of a month (current month by default, month=all for every claim)'),
  route('POST /api/travel/claims/:id/decide', ['A17'], 'Refund the reference, as claimed, an amount, or refuse'),
  route('GET /api/travel/trips', ['A17'], 'Business trips: to decide, upcoming, travelled, all'),
  route('GET /api/travel/trips/:id', ['A17'], 'One trip: route, policy check, claims, pool vehicle, history'),
  route('POST /api/travel/trips/:id/decide', ['A17'], 'Approve or refuse a trip outside policy'),
  route('GET /api/fleet/calendar', ['A15'], 'Vehicles by day: bookings and blocks as bars, tiles'),
  route('GET /api/fleet/vehicles', ['A15', 'A16'], 'Pool vehicles with their state now'),
  route('GET /api/fleet/overview', ['A15'], 'Fleet header: out, free, off service, and what needs the desk'),
  route('POST /api/fleet/vehicles', ['A16'], 'Add a pool vehicle'),
  route('GET /api/fleet/vehicles/:id', ['A16'], 'One vehicle: bookings, blocks, trips, damage, due dates'),
  route('PUT /api/fleet/vehicles/:id', ['A16'], 'Change a pool vehicle'),
  route('DELETE /api/fleet/vehicles/:id', ['A16'], 'Delete a pool vehicle added by mistake (only while it has no booking, block or damage report)'),
  route('POST /api/fleet/vehicles/:id/damage', ['A16'], 'The desk records damage'),
  route('GET /api/fleet/blocks', ['A15', 'A16'], 'Off-service blocks'),
  route('GET /api/fleet/licences', ['A16'], 'Driving licences on file, expired and expiring first'),
  route('PUT /api/fleet/licences/:employeeId', ['A16'], 'Record or change a driving licence the desk has seen'),
  route('DELETE /api/fleet/licences/:employeeId', ['A16'], 'Remove a driving licence from file'),
  route('POST /api/fleet/blocks/impact', ['A16'], 'What taking a vehicle off does: clashing bookings, proposed moves'),
  route('POST /api/fleet/blocks', ['A16'], 'Take a vehicle off service; apply moves and tell the people'),
  route('PUT /api/fleet/blocks/:id', ['A16'], 'Change a block'),
  route('DELETE /api/fleet/blocks/:id', ['A16'], 'Back in service, or cancel a draft block'),
  route('POST /api/fleet/bookings', ['A15'], 'Book a pool vehicle for someone'),
  route('GET /api/fleet/bookings/:id', ['A15'], 'One booking as the desk sees it'),
  route('PUT /api/fleet/bookings/:id', ['A15'], 'Move a booking to another vehicle or time'),
  route('DELETE /api/fleet/bookings/:id', ['A15'], 'Cancel a booking and tell the person'),
  route('POST /api/fleet/bookings/:id/check', ['A15', 'A16'], 'Return check after the return time: car there, key in the box, odometer, state'),
  route('PUT /api/fleet/damage/:id', ['A16'], 'The desk corrects an open damage report (text, severity)'),
  route('POST /api/fleet/damage/:id/decide', ['A16', 'A17'], 'Damage noted, repaired, or block the vehicle'),
  route('GET /api/reports/fleet', ['A18'], 'Fleet use, idle vehicles, approvals, claims, destinations'),
  route('GET /api/exports/scope3-cat6.xlsx', ['A18'], 'Scope 3 category 6 (business travel) workbook'),
  route('POST /api/travel/policy/preview', ['A19'], 'A trip under a policy being edited'),
  route('GET /api/audit', ['A20'], 'Audit lines, newest first: filter by who, person, item, kind, stream, period, sensitive'),
  route('GET /api/audit/people/:id', ['A20', 'A13'], "Person Audit tab: what happened to the person's data and who opened it"),
  route('GET /api/audit/history/:kind/:id', ['A2', 'A3', 'A5', 'A11', 'A12', 'A13', 'A17', 'A16', 'A20'], 'History of one item (request, grant, round, offer, config…) for anyone who can open it; no session or IP'),
  route('GET /api/audit/status', ['A20'], 'Chain check: last line verified and last seal, per stream'),
  route('POST /api/audit/verify', ['A20'], 'Check the chains for a period now'),
  route('POST /api/audit/people/:id/erase', ['A20', 'A13'], 'Erase a person in the audit log: values, reasons, files, sessions taken out of their lines; ids, actions and the chain stay (reason required)'),
  route('POST /api/audit/export', ['A20'], 'Export audit lines with seals to check them outside Pendular (reason required; itself logged)'),
  route('GET /api/audit/alerts', ['A20'], 'Alerts: bulk viewing, off-hours exports, own file, roles, config during a round, failed sign-ins, chain'),
  route('POST /api/audit/alerts/:id/close', ['A20'], 'Close an alert with a note'),
];

/**
 * Routes whose real handler comes with a later task (X0). Until then the API (stubs.ts) and the
 * fixture API answer GETs with an empty answer and writes with 501 `notImplemented`, naming the
 * task. Delete an entry when its task lands.
 */
export const PENDING_ROUTES: Partial<Record<RouteKey, string>> = {
  // D0: daily-task screens. GETs answer PENDING_GETS (contract/daily.ts), writes 501.
  // F0: fleet and business trips. GETs answer FLEET_PENDING_GETS (contract/fleet.ts), writes 501.
};

/** Fills `:name` parts of a path. */
export function fillPath(path: string, params: Record<string, string> | undefined): string {
  return path.replace(/:([A-Za-z]+)/g, (_, k: string) => {
    const v = params?.[k];
    if (v === undefined) throw new Error(`missing path parameter ${k} for ${path}`);
    return encodeURIComponent(v);
  });
}

/** Finds the route of a method and a concrete path, with its parameters. */
export function matchRoute(method: string, path: string): { route: RouteInfo; params: Record<string, string> } | null {
  for (const r of ROUTES) {
    if (r.method !== method) continue;
    const names: string[] = [];
    const re = new RegExp('^' + r.path.replace(/\./g, '\\.').replace(/:([A-Za-z]+)/g, (_, k: string) => (names.push(k), '([^/]+)')) + '$');
    const m = re.exec(path);
    if (!m) continue;
    const params: Record<string, string> = {};
    names.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1]!)));
    return { route: r, params };
  }
  return null;
}

/** Content type of a route that answers with file bytes (T10), or null for JSON and CSV routes. */
export function binaryType(path: string): string | null {
  if (path.endsWith('.xlsx')) return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (path.endsWith('.pdf')) return 'application/pdf';
  return null;
}
