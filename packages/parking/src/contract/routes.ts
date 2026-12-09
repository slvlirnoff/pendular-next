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
import type {
  AddressChangeRequest,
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
  AddressChangeDecideBody,
  AppealBody,
  BookBody,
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
  UploadBody,
  UploadResult,
  WhatIfBody,
  WhatIfResult,
  CarpoolMatch,
  CarpoolNudgeBody,
  CarpoolNudgeResult,
  CarpoolProfileBody,
  CompanyConfigView,
  CrewInviteBody,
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
  OnboardingView,
  SiteInput,
} from './dto.js';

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
  'GET /api/employees/:id/trips': R<P<'id'>, { date: IsoDate; mode?: 'pt' | 'car' }, never, Fresh<TripsAnswer> | null>;
  'GET /api/employees/:id/pareto': R<P<'id'>, never, never, Fresh<CompareResult> | null>;
  'GET /api/desk/address-changes': R<never, { status?: AddressChangeRequest['status'] } & Q, never, AddressChangeRequest[]>;
  'POST /api/desk/address-changes/:id/decide': R<P<'id'>, never, AddressChangeDecideBody, AddressChangeRequest>;

  // A3 rounds
  'GET /api/rounds': R<never, { kind?: Round['kind'] } & Q, never, RoundSummary[]>;
  'GET /api/rounds/:id': R<P<'id'>, never, never, Round>;
  'PUT /api/rounds/:id/policy': R<P<'id'>, never, RoundPolicy, Round>;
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
  'POST /api/offers/:id/versions': R<P<'id'>, never, Omit<Offer, 'id'>, Offer>;
  'POST /api/eligibility/count': R<never, never, { condition: Condition | null; siteIds?: SiteId[] }, EligibilityCount>;

  // A6 employees
  'GET /api/employees': R<never, Q, never, EmployeeList>;
  'GET /api/employees/:id': R<P<'id'>, never, never, EmployeeDetail>;
  'POST /api/employees/upload': R<never, never, UploadBody, UploadResult>;
  'GET /api/geocode/queue': R<never, never, never, FixQueueItem[]>;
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
  'GET /api/exports/payroll.xlsx': R<never, { month: string }, never, Uint8Array>;

  // A9 insights
  'GET /api/insights/:siteId': R<P<'siteId'>, never, never, InsightsView>;
  'GET /api/insights/:siteId/hectares': R<P<'siteId'>, never, never, HectaresFile | null>;
  'POST /api/insights/finders/:id/save': R<P<'id'>, { siteId: SiteId }, SaveFinderBody, SaveFinderResult>;

  // A10 modal split and CO2
  'GET /api/modal-split': R<never, { siteId?: SiteId; department?: string } & Q, never, ModalSplitView>;
  'GET /api/exports/scope3': R<never, { year?: number } & Q, never, Scope3Row[]>;
  'GET /api/exports/scope3.csv': R<never, { year?: number } & Q, never, string>;
  /** XLSX bytes (T10): life cycle and direct-only rows, by mode, by site, factors, notes. */
  'GET /api/exports/scope3.xlsx': R<never, { year?: number; siteId?: SiteId } & Q, never, Uint8Array>;
  /** PDF bytes (T10): the commuting and parking report, 12 sections. API only (not in mock mode). */
  'GET /api/exports/report.pdf': R<never, { year?: number; siteId?: SiteId } & Q, never, Uint8Array>;

  // E1 home
  'GET /api/me/home': R<never, { from?: IsoDate; days?: number } & Q, never, HomeView>;
  // E2 my commute
  'GET /api/me/commute': R<never, never, never, CommuteView>;
  // E3 offers and request form
  'GET /api/me/offers': R<never, never, never, MyOffer[]>;
  'POST /api/me/requests': R<never, never, CreateRequestBody, ParkingRequest>;
  'POST /api/me/requests/:id/confirm-carpool': R<P<'id'>, never, never, ParkingRequest>;
  'POST /api/me/requests/:id/decline-carpool': R<P<'id'>, never, never, ParkingRequest>;
  'POST /api/me/requests/:id/remind-carpool': R<P<'id'>, never, { partnerId?: string } | undefined, ParkingRequest>;
  'GET /api/me/carpool-invitations': R<never, never, never, CarpoolInvitation[]>;
  'POST /api/files': R<never, never, FileUploadBody, StoredFile>;
  // E4 book and release
  'GET /api/me/calendar': R<never, { month: string; carParkId?: string } & Q, never, CalendarView>;
  'POST /api/me/bookings': R<never, never, BookBody, Booking[]>;
  'DELETE /api/me/bookings/:id': R<P<'id'>, never, never, Booking>;
  'POST /api/me/releases': R<never, never, ReleaseBody, Release[]>;
  'DELETE /api/me/releases/:id': R<P<'id'>, never, never, Release>;
  'GET /api/me/grants': R<never, never, never, Grant[]>;
  // E5 my requests
  'GET /api/me/requests': R<never, never, never, MyRequest[]>;
  'POST /api/me/requests/:id/appeal': R<P<'id'>, never, AppealBody, ParkingRequest>;
  'POST /api/me/requests/:id/cancel': R<P<'id'>, never, never, ParkingRequest>;
  // E2 address change
  'GET /api/me/address': R<never, never, never, AddressChangeRequest[]>;
  'POST /api/me/address': R<never, never, AddressChangeBody, AddressChangeRequest>;
  // E6 survey
  'GET /api/me/survey': R<never, never, never, SurveyView>;
  'PUT /api/me/survey': R<never, never, SurveyBody, SurveyAnswer>;

  // X0: company configuration (C1 fills, T16 edits)
  'GET /api/company/config': R<never, never, never, CompanyConfigView>;
  'PUT /api/company/config': R<never, never, CompanyConfig, CompanyConfigView>;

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
  'GET /api/desk/carpool/crews': R<never, { siteId?: SiteId } & Q, never, DeskCrewRow[]>;
  'POST /api/desk/carpool/nudge': R<never, never, CarpoolNudgeBody, CarpoolNudgeResult>;

  // X0: messages on a request, desk and owner (T18 fills)
  'GET /api/requests/:id/messages': R<P<'id'>, never, never, MessageThread>;
  'POST /api/requests/:id/messages': R<P<'id'>, never, MessageBody, RequestMessage>;
  'POST /api/requests/:id/messages/:mid/answer': R<P<'id' | 'mid'>, never, MessageAnswerBody, RequestMessage>;
  'POST /api/requests/:id/messages/read': R<P<'id'>, never, never, MessageThread>;

  // X0: quota increase (C1 fills)
  'POST /api/me/quota-increase': R<never, never, QuotaIncreaseBody, ParkingRequest>;
}

export type RouteKey = keyof Api;
export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

export type Screen = 'A1' | 'A2' | 'A3' | 'A4' | 'A5' | 'A6' | 'A7' | 'A8' | 'A9' | 'A10' | 'A11' | 'A12' | 'E1' | 'E2' | 'E3' | 'E4' | 'E5' | 'E6' | 'shell';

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
  route('GET /api/me', ['shell'], 'Who the X-Demo-User header is'),
  route('GET /api/company', ['A4', 'shell'], 'Company, sites, car parks, pools'),
  route('POST /api/carparks', ['A4'], 'Add a car park with its pools'),
  route('PUT /api/carparks/:id', ['A4'], 'Change a car park and its pools'),
  route('GET /api/desk/inbox', ['A1'], "Today's numbers and the requests that need a person"),
  route('POST /api/desk/decide', ['A1', 'A2'], 'Grant, refuse, ask for a document, waitlist; one or many'),
  route('GET /api/requests/:id', ['A2'], 'A request with employee, commute evidence, placement, history'),
  route('PUT /api/requests/:id/proofs/:proofId', ['A2', 'A8'], 'The desk types what a proof says: amount, date, item, period'),
  route('GET /api/employees/:id/trips', ['A2', 'E1'], 'Paths trips home to site on a date'),
  route('GET /api/employees/:id/pareto', ['A2', 'E2'], "Pareto's yearly comparison for the person"),
  route('GET /api/desk/address-changes', ['A1', 'A6'], 'Address changes asked by employees'),
  route('POST /api/desk/address-changes/:id/decide', ['A1', 'A6'], 'Approve or refuse an address change; approving refreshes the commute'),
  route('GET /api/rounds', ['A1', 'A3'], 'Scheduled and past rounds'),
  route('GET /api/rounds/:id', ['A3'], 'A round: policy, capacity, overrides, latest result'),
  route('PUT /api/rounds/:id/policy', ['A3'], 'Save the tier policy (tier editor)'),
  route('POST /api/rounds/:id/simulate', ['A3'], 'Run without saving, with another capacity or tier order; diff'),
  route('POST /api/rounds/:id/overrides', ['A3'], 'Pin in, pin out, move car park'),
  route('DELETE /api/rounds/:id/overrides/:employeeId', ['A3'], 'Remove an override'),
  route('GET /api/rounds/:id/compare', ['A3'], 'Diff with the previous simulation or the published result'),
  route('POST /api/rounds/:id/run', ['A3'], 'Run or re-run the round (before publishing)'),
  route('GET /api/rounds/:id/prepublish', ['A3'], 'Pre-publish check: open appeals, pending carpools, proofs, late requests'),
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
  route('GET /api/geocode/queue', ['A6'], 'Addresses below street level, to fix'),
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
  route('GET /api/modal-split', ['A10'], 'Allocated, modelled, declared split; gap; survey status'),
  route('GET /api/exports/scope3', ['A10'], 'Scope 3 category 7 rows'),
  route('GET /api/exports/scope3.csv', ['A10'], 'Scope 3 category 7 as CSV'),
  route('GET /api/exports/scope3.xlsx', ['A10'], 'Scope 3 category 7 as XLSX, life cycle and direct only'),
  route('GET /api/exports/report.pdf', ['A10'], 'Commuting and parking report (PDF): mobility-plan diagnostic and Scope 3 cat. 7'),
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
  route('POST /api/me/releases', ['E4'], 'Release my space on days'),
  route('DELETE /api/me/releases/:id', ['E4'], 'Undo a release before the round runs'),
  route('GET /api/me/grants', ['E1', 'E3', 'E4'], 'What I hold'),
  route('GET /api/me/requests', ['E5'], 'My requests with rank, sentence, next best options'),
  route('POST /api/me/requests/:id/appeal', ['E5'], 'Appeal a decision'),
  route('POST /api/me/requests/:id/cancel', ['E5'], 'Cancel a request'),
  route('GET /api/me/address', ['E2'], 'My address changes'),
  route('POST /api/me/address', ['E2'], 'Ask to change my home address (the desk approves)'),
  route('GET /api/me/survey', ['E6'], 'The survey with my realistic alternatives'),
  route('PUT /api/me/survey', ['E6'], 'Save my answers'),
  route('GET /api/company/config', ['A4', 'shell'], 'The company configuration: every company rule in one object'),
  route('PUT /api/company/config', ['A4'], 'Save the company configuration (onboarding, T16)'),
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
  route('PUT /api/round-policies/:id', ['A3', 'A12'], 'Save a tier policy; rounds not yet published that use it follow (T16)'),
  route('PUT /api/exclusivity-groups', ['A5', 'A12'], 'Replace the exclusivity groups ("one of" offers) (T16)'),
  route('POST /api/rounds', ['A3', 'A12'], 'Create the yearly round of a site from a tier policy (T16)'),
  route('GET /api/me/carpool/profile', ['E2'], 'My carpool opt-in profile, or null'),
  route('PUT /api/me/carpool/profile', ['E2'], 'Opt in or out of carpooling, role, days, windows, pick-up'),
  route('GET /api/me/carpool/matches', ['E2', 'E3'], 'Opted-in colleagues who fit my route and times (first name + initial, area)'),
  route('GET /api/me/carpool/crew', ['E1', 'E3', 'E5'], 'The crew I drive or ride in'),
  route('POST /api/me/carpool/crew/invite', ['E3', 'E5'], 'Driver invites a match or an opted-in colleague by email'),
  route('POST /api/me/carpool/crew/leave', ['E5'], 'Passenger leaves, or the driver removes a passenger'),
  route('GET /api/desk/carpool/crews', ['A6', 'A9'], 'Every crew with driver, passengers and spaces freed'),
  route('POST /api/desk/carpool/nudge', ['A9'], 'Ask the people of a corridor to opt in to carpooling'),
  route('GET /api/requests/:id/messages', ['A2', 'E5'], 'Messages on a request, desk and owner only'),
  route('POST /api/requests/:id/messages', ['A2', 'E5'], 'Write on a request: text, ask a document, offer a space, clarify'),
  route('POST /api/requests/:id/messages/:mid/answer', ['E5'], 'Accept or decline a space the desk offered'),
  route('POST /api/requests/:id/messages/read', ['A2', 'E5'], 'Mark the thread read for the caller'),
  route('POST /api/me/quota-increase', ['E4', 'E5'], 'Ask for a higher monthly quota for a period; the desk decides'),
];

/**
 * Routes whose real handler comes with a later task (X0). Until then the API (stubs.ts) and the
 * fixture API answer GETs with an empty answer and writes with 501 `notImplemented`, naming the
 * task. Delete an entry when its task lands.
 */
export const PENDING_ROUTES: Partial<Record<RouteKey, string>> = {
  'POST /api/me/quota-increase': 'C1',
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
