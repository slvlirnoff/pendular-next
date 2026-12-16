/**
 * A0: the audit log (review page "Audit log proposal", every recommendation approved by Cyprien
 * on 10 Dec 2026). Pure: the API and the fixture API build the same events from the same input.
 *
 * One event per action. A write route makes one parent event (`auditFromWrite`) from the documents
 * it changed, before and after (the API reads them from `Db.changesOf`, the meta from the copy
 * `Db.begin` keeps); what the write caused afterwards (news, e-mails, grants settled) are system
 * events pointing back to it (`auditSystem`, `cause`). Reads of other people's data and every
 * export are events on the access stream (`auditRead`), refusals and sign-ins on the security
 * stream (`auditRefusal`, `auditSignIn`).
 *
 * Events are built as drafts; the store (A2) numbers them per company and stream and chains them:
 * `hash = SHA-256(prev hash + "\n" + canonical JSON of the line without its hash)` (`lineHash`,
 * `verifyChain`). Nothing here sends or stores anything.
 *
 * Action names and read classes are fixed lists, never derived from paths: a name written in the
 * log must mean the same thing in ten years. A test checks every route has its entry.
 */
import type { CompanyConfig, DeskRole, DeskUser, EmployeeId, IsoDateTime, SettingsLock } from '../types.js';
import type { RouteKey } from './routes.js';

// ---------------------------------------------------------------------------------------------
// The event
// ---------------------------------------------------------------------------------------------

/** Three chains per company: changes (writes), access (reads, exports), security (sign-ins, refusals, alerts). */
export type AuditStream = 'changes' | 'access' | 'security';

/** What kind of action; it also sets how long the line is kept (`AUDIT_RETENTION`). */
export type AuditCategory = 'decision' | 'money' | 'change' | 'config' | 'access' | 'export' | 'auth' | 'security' | 'system';

export type AuditOutcome = 'ok' | 'refused' | 'failed';

/** What a system actor is: the code that acted, never a person. */
export type AuditJob = 'afterWrite' | 'settleGrants' | 'dataJobs' | 'clock' | 'campaign' | 'digest' | 'purge' | 'seal' | 'seed' | 'alerts';

export interface AuditActor {
  kind: 'desk' | 'employee' | 'system' | 'anonymous';
  /** Desk user id, employee id, or the job name for the system. */
  id: string;
  /** A desk user's role at that moment (roles change; the line keeps the one it had). */
  role?: DeskRole;
  job?: AuditJob;
}

/** Data that makes a line sensitive: logged synchronously when read, flagged in the screens, drives alerts. */
export type AuditSensitive = 'health' | 'payroll' | 'address' | 'plate';

export type AuditSubjectKind =
  | 'person'
  | 'request'
  | 'grant'
  | 'round'
  | 'offer'
  | 'booking'
  | 'release'
  | 'claim'
  | 'trip'
  | 'fleetBooking'
  | 'vehicle'
  | 'carPark'
  | 'site'
  | 'company'
  | 'config'
  | 'deskUser'
  | 'closure'
  | 'payrollMonth'
  | 'contact'
  | 'message'
  | 'note'
  | 'file'
  | 'crew'
  | 'addressChange'
  | 'notification'
  | 'email'
  | 'incident'
  | 'thread'
  | 'place'
  | 'policy'
  | 'survey'
  | 'alert'
  | 'other';

/** Something an event touched, with the person it belongs to (the index for "everything about Anne"). */
export interface AuditSubject {
  kind: AuditSubjectKind;
  id: string;
  employeeId?: EmployeeId;
}

/** One field that changed. `added` when items were appended to a list (a history line), else `from` / `to`. */
export interface AuditDiff {
  path: string;
  from?: unknown;
  to?: unknown;
  added?: unknown[];
}

export interface AuditChange {
  /** The store collection, or `meta.<key>` for company settings kept in the meta. */
  coll: string;
  id: string;
  op: 'create' | 'update' | 'delete';
  /** Field-level for updates; absent for create and delete (the document is in the store, or was). */
  diff?: AuditDiff[];
}

/** Why: the user's own words and the rules the decision ran under, so a result can be replayed. */
export interface AuditWhy {
  reason?: string;
  /** "<offerId>@<version>" */
  offerVersion?: string;
  /** Company configuration version (A1 numbers each save). */
  config?: number;
  tierPolicy?: string;
  roundSeed?: number | string;
  engine?: string;
}

/** Where the call came from. Kept 13 months like the access stream (A5 drops it from older lines). */
export interface AuditCtx {
  /** Also sent back as the X-Request-Id header. */
  requestId?: string;
  session?: string;
  ip?: string;
  ua?: string;
}

/** An export or a file served: never the bytes, only what lets one recognise them. */
export interface AuditFile {
  name: string;
  sha256?: string;
  rows?: number;
  /** How many different people are in it. */
  people?: number;
  filters?: Record<string, string>;
}

/** An event before the store numbers and chains it. */
export interface AuditDraft {
  /** Server time, UTC, from a synced clock (A.8.17). */
  at: IsoDateTime;
  /** The tool's own clock when it differs from the server's (the demo clock): screens show this one. */
  appAt?: IsoDateTime;
  company: string;
  stream: AuditStream;
  actor: AuditActor;
  /** The person the desk acted for (P2 "do for"). */
  onBehalfOf?: EmployeeId;
  /** The person whose app a desk user is looking at ("Open their app"): reads only. */
  viewAs?: EmployeeId;
  /** The logged call or e-mail the action came from. */
  via?: { contactId: string };
  action: string;
  category: AuditCategory;
  outcome: AuditOutcome;
  source: { app: 'desk' | 'me' | 'api' | 'job' | 'clock' | 'import'; route?: RouteKey; status?: number };
  subjects: AuditSubject[];
  changes?: AuditChange[];
  why?: AuditWhy;
  sensitive?: AuditSensitive[];
  /** A list read: how many people it showed (one event, not one per person). */
  count?: number;
  file?: AuditFile;
  ctx?: AuditCtx;
  /** The parent line (its `seq` on the changes stream) of a system follow-up. */
  cause?: number;
  /** A5: an alert line (`alert.raised`): the rule and the lines that raised it ("<stream>:<seq>"). */
  alert?: { rule: AuditAlertRule; lines: string[]; actorId?: string; params?: Record<string, string | number> };
}

/** A line of the log: numbered per company and stream, chained to the line before. */
export interface AuditEvent extends AuditDraft {
  seq: number;
  /** "AUD-<stream letter>-<seq>" */
  id: string;
  prev: string;
  hash: string;
  /**
   * A5: fields taken out after the line was written (retention, erasure). The line keeps its
   * stored hash and its place in the chain; a check trusts the hash of a redacted line and still
   * checks the links around it (the next line's `prev`, the seals).
   */
  redacted?: AuditRedaction;
}

/** A5: what was taken out of a line, when and why. */
export interface AuditRedaction {
  at: IsoDateTime;
  why: 'retention' | 'erasure';
  /** `body` (everything but the line's place, time and kind), `ctx`, or for an erasure the personal values. */
  fields: ('body' | 'ctx' | 'values' | 'reason' | 'file')[];
  /** Erasure: the person whose values were taken out. */
  employeeId?: EmployeeId;
}

/** The nightly seal of one chain: its last line of the day, signed with a key outside the database. */
export interface AuditSeal {
  company: string;
  stream: AuditStream;
  day: string;
  lastSeq: number;
  hash: string;
  signedAt: IsoDateTime;
  signature?: string;
}

/** The hash a chain starts from (and each new epoch after a demo reset). */
export const AUDIT_GENESIS = '0'.repeat(64);

export const auditId = (stream: AuditStream, seq: number): string => `AUD-${stream[0]!.toUpperCase()}-${String(seq).padStart(7, '0')}`;

// ---------------------------------------------------------------------------------------------
// Catalogue: every write route's action and category
// ---------------------------------------------------------------------------------------------

/**
 * Every route that may save something, with the action name the log keeps and its category.
 * Names are stable: rename a route, keep its action. A route not here is a read (`AUDIT_READS`).
 */
export const AUDIT_WRITES: Partial<Record<RouteKey, readonly [action: string, category: AuditCategory]>> = {
  // The audit routes' own writes. An export or a check saves nothing: they are reads (AUDIT_READS).
  'POST /api/audit/alerts/:id/close': ['audit.alert.close', 'security'],
  'POST /api/audit/people/:id/erase': ['audit.person.erase', 'decision'],
  'POST /api/demo/clock': ['demo.clock', 'system'],
  'POST /api/demo/reset': ['demo.reset', 'system'],
  'POST /api/demo/sign-in': ['auth.signIn', 'auth'],
  'POST /api/demo/sign-out': ['auth.signOut', 'auth'],
  'POST /api/auth/login': ['auth.login', 'auth'],
  'POST /api/auth/logout': ['auth.logout', 'auth'],
  'POST /api/auth/set-password': ['auth.setPassword', 'auth'],
  'POST /api/carparks': ['carPark.create', 'config'],
  'PUT /api/carparks/:id': ['carPark.change', 'config'],
  'POST /api/desk/decide': ['request.decide', 'decision'],
  'PUT /api/requests/:id/proofs/:proofId': ['request.proof.read', 'money'],
  'PUT /api/requests/:id/decision/reason': ['request.reason.correct', 'decision'],
  'POST /api/desk/address-changes/:id/decide': ['addressChange.decide', 'decision'],
  'PUT /api/rounds/:id/policy': ['round.policy.change', 'config'],
  'PUT /api/rounds/:id/dates': ['round.dates.change', 'config'],
  'POST /api/rounds/:id/simulate': ['round.simulate', 'change'],
  'POST /api/rounds/:id/overrides': ['round.override.add', 'decision'],
  'DELETE /api/rounds/:id/overrides/:employeeId': ['round.override.remove', 'decision'],
  'POST /api/rounds/:id/run': ['round.run', 'decision'],
  'POST /api/rounds/:id/publish': ['round.publish', 'decision'],
  'POST /api/offers': ['offer.create', 'config'],
  'PUT /api/offers/:id': ['offer.change', 'config'],
  'POST /api/offers/:id/versions': ['offer.version.create', 'config'],
  'POST /api/employees/upload': ['employee.upload', 'change'],
  'PUT /api/employees/:id/location': ['employee.location.change', 'change'],
  'POST /api/employees/:id/leave': ['employee.leave', 'decision'],
  'POST /api/employees/:id/refresh': ['employee.refresh', 'system'],
  'POST /api/employees/refresh': ['employee.refreshMany', 'system'],
  'POST /api/insights/finders/:id/save': ['insights.finder.save', 'config'],
  'POST /api/me/requests': ['request.create', 'change'],
  'POST /api/me/requests/:id/confirm-carpool': ['request.carpool.confirm', 'change'],
  'POST /api/me/requests/:id/decline-carpool': ['request.carpool.decline', 'change'],
  'POST /api/me/requests/:id/remind-carpool': ['request.carpool.remind', 'change'],
  'POST /api/files': ['file.upload', 'change'],
  'POST /api/me/bookings': ['booking.create', 'change'],
  'DELETE /api/me/bookings/:id': ['booking.cancel', 'change'],
  'PUT /api/me/bookings/:id/visitor': ['booking.visitor', 'change'],
  'POST /api/me/releases': ['release.create', 'change'],
  'DELETE /api/me/releases/:id': ['release.undo', 'change'],
  'POST /api/me/requests/:id/appeal': ['request.appeal', 'change'],
  'POST /api/me/requests/:id/cancel': ['request.cancel', 'change'],
  'POST /api/me/address': ['addressChange.create', 'change'],
  'POST /api/me/address/correct': ['address.correct.self', 'change'],
  'POST /api/me/address/confirm': ['address.confirm', 'change'],
  'PUT /api/me/survey': ['survey.answer', 'change'],
  'PUT /api/me/week-check': ['survey.weekCheck', 'change'],
  'PUT /api/surveys/required': ['survey.required', 'config'],
  'PUT /api/surveys/:year': ['survey.campaign.change', 'config'],
  'POST /api/surveys/:year/launch': ['survey.campaign.launch', 'config'],
  'POST /api/surveys/:year/close': ['survey.campaign.close', 'config'],
  'POST /api/surveys/:year/draw': ['survey.campaign.draw', 'change'],
  'PUT /api/company/config': ['company.config.change', 'config'],
  'POST /api/settings/open': ['settings.open', 'config'],
  'POST /api/settings/freeze': ['settings.freeze', 'config'],
  'PUT /api/me/vehicles': ['vehicle.declare', 'change'],
  'POST /api/demo/blank': ['demo.blank', 'system'],
  'PUT /api/company': ['company.change', 'config'],
  'POST /api/sites': ['site.create', 'config'],
  'PUT /api/sites/:id': ['site.change', 'config'],
  'DELETE /api/sites/:id': ['site.remove', 'config'],
  'DELETE /api/carparks/:id': ['carPark.remove', 'config'],
  'PUT /api/round-policies/:id': ['roundPolicy.change', 'config'],
  'PUT /api/exclusivity-groups': ['exclusivityGroups.change', 'config'],
  'POST /api/rounds': ['round.create', 'config'],
  'PUT /api/me/carpool/profile': ['carpool.profile.change', 'change'],
  'POST /api/me/carpool/crew/invite': ['carpool.crew.invite', 'change'],
  'POST /api/me/carpool/crew/leave': ['carpool.crew.leave', 'change'],
  'POST /api/me/carpool/ask': ['carpool.ask', 'change'],
  'POST /api/me/carpool/ask/withdraw': ['carpool.ask.withdraw', 'change'],
  'POST /api/me/carpool/crew/answer': ['carpool.crew.answer', 'change'],
  'POST /api/desk/carpool/nudge': ['carpool.nudge', 'change'],
  'POST /api/requests/:id/messages': ['message.create', 'change'],
  'POST /api/requests/:id/messages/:mid/answer': ['message.answer', 'change'],
  'POST /api/requests/:id/messages/read': ['message.read', 'change'],
  'POST /api/me/quota-increase': ['quotaIncrease.create', 'change'],
  'POST /api/desk/contacts': ['contact.log', 'change'],
  'PUT /api/desk/contacts/:id': ['contact.change', 'change'],
  'POST /api/desk/people/:id/requests': ['request.createFor', 'change'],
  'POST /api/desk/people/:id/bookings': ['booking.createFor', 'change'],
  'POST /api/desk/people/:id/releases': ['release.createFor', 'change'],
  'POST /api/grants/:id/actions': ['grant.action', 'decision'],
  'POST /api/desk/remind': ['request.remind', 'change'],
  'POST /api/me/notifications/read': ['notification.read', 'change'],
  'PUT /api/me/settings': ['settings.change', 'change'],
  'PUT /api/rounds/:id/campaign': ['round.campaign.change', 'config'],
  'POST /api/rounds/:id/campaign/remind': ['round.campaign.remind', 'change'],
  'POST /api/closures': ['closure.create', 'decision'],
  'PUT /api/closures/:id': ['closure.change', 'decision'],
  'DELETE /api/closures/:id': ['closure.cancel', 'decision'],
  'POST /api/payroll/:month/close': ['payroll.close', 'money'],
  'PUT /api/desk-users': ['deskUsers.change', 'config'],
  'POST /api/reception/incidents': ['incident.log', 'change'],
  'POST /api/reception/access': ['dayAccess.add', 'change'],
  'POST /api/reception/visitors/:id/arrived': ['visitor.arrived', 'change'],
  'DELETE /api/reception/access/:id': ['dayAccess.remove', 'change'],
  'POST /api/reception/let-in': ['release.letIn', 'money'],
  'POST /api/reception/taxis/:id': ['taxi.step', 'money'],
  'POST /api/me/incidents': ['incident.report', 'change'],
  'POST /api/me/incidents/:id/take': ['incident.takeSpace', 'change'],
  'POST /api/desk/incidents/:id/close': ['incident.close', 'change'],
  'PUT /api/employees/:id/record': ['employee.record', 'change'],
  'POST /api/me/suspensions': ['suspension.ask', 'change'],
  'POST /api/me/desk-thread': ['thread.write', 'change'],
  'POST /api/me/desk-thread/read': ['thread.read', 'change'],
  'POST /api/desk/people/:id/thread': ['thread.answer', 'change'],
  'POST /api/desk/people/:id/thread/read': ['thread.readByDesk', 'change'],
  'POST /api/desk/people/:id/address': ['address.changeFor', 'decision'],
  'POST /api/desk/people/:id/address/correct': ['address.correct', 'decision'],
  'POST /api/desk/address-asks': ['address.ask', 'change'],
  'POST /api/desk/address-asks/:id/cancel': ['address.ask.cancel', 'change'],
  'POST /api/desk/people/:id/address/ask-hr': ['address.askHr', 'change'],
  'POST /api/desk/address-asks/:id/answer': ['address.askHr.answer', 'change'],
  'PUT /api/desk/notes/:kind/:id': ['note.save', 'change'],
  'POST /api/places': ['place.create', 'config'],
  'PUT /api/places/:id': ['place.change', 'config'],
  'POST /api/me/places': ['place.createOwn', 'change'],
  'POST /api/me/trips/search': ['trip.search', 'change'],
  'POST /api/me/trips/:id/choose': ['trip.choose', 'change'],
  'DELETE /api/me/trips/:id': ['trip.cancel', 'change'],
  'POST /api/me/fleet-bookings/:id/checkout': ['fleetBooking.checkout', 'change'],
  'POST /api/me/fleet-bookings/:id/return': ['fleetBooking.return', 'change'],
  'POST /api/me/fleet-bookings/:id/damage': ['damage.report', 'change'],
  'PUT /api/me/fleet-bookings/:id': ['fleetBooking.change', 'change'],
  'DELETE /api/me/fleet-bookings/:id': ['fleetBooking.cancel', 'change'],
  'POST /api/me/claims': ['claim.create', 'money'],
  'POST /api/me/claims/:id/answer': ['claim.answer', 'money'],
  'PUT /api/me/pt-pass': ['ptPass.declare', 'money'],
  'POST /api/travel/claims/:id/decide': ['claim.decide', 'money'],
  'POST /api/travel/trips/:id/decide': ['trip.decide', 'decision'],
  'POST /api/fleet/vehicles': ['vehicle.create', 'config'],
  'PUT /api/fleet/vehicles/:id': ['vehicle.change', 'config'],
  'DELETE /api/fleet/vehicles/:id': ['vehicle.delete', 'config'],
  'POST /api/fleet/vehicles/:id/damage': ['damage.record', 'change'],
  'POST /api/fleet/blocks': ['vehicleBlock.create', 'decision'],
  'PUT /api/fleet/blocks/:id': ['vehicleBlock.change', 'decision'],
  'DELETE /api/fleet/blocks/:id': ['vehicleBlock.end', 'decision'],
  'POST /api/fleet/bookings': ['fleetBooking.createFor', 'change'],
  'PUT /api/fleet/bookings/:id': ['fleetBooking.move', 'change'],
  'POST /api/fleet/bookings/:id/check': ['fleetBooking.check', 'change'],
  'DELETE /api/fleet/bookings/:id': ['fleetBooking.cancelByDesk', 'change'],
  'POST /api/fleet/damage/:id/decide': ['damage.decide', 'decision'],
  'PUT /api/fleet/damage/:id': ['damage.correct', 'change'],
  'PUT /api/fleet/licences/:employeeId': ['licence.record', 'change'],
  'DELETE /api/fleet/licences/:employeeId': ['licence.remove', 'change'],};

/**
 * How a read is logged (Q1). `own`: the employee's own data, never logged. `names`: shows named
 * people, logged when a desk user or the system reads it. `sensitive`: also logged before the
 * answer leaves the API (no line, no data). `export`: a file; always logged, with its hash.
 * `{}`: totals, settings, reference lists: not logged.
 */
export interface AuditReadClass {
  own?: true;
  names?: true;
  sensitive?: AuditSensitive[];
  export?: true;
}

const N: AuditReadClass = {};
const OWN: AuditReadClass = { own: true };
const NAMES: AuditReadClass = { names: true };
const S = (...s: AuditSensitive[]): AuditReadClass => ({ names: true, sensitive: s });
const EXPORT = (...s: AuditSensitive[]): AuditReadClass => (s.length ? { names: true, sensitive: s, export: true } : { export: true });

/** Every read route (GETs and the POSTs that save nothing). The proof file route `/api/files/:id` sits outside the contract: `FILE_READ`. */
export const AUDIT_READS: Partial<Record<RouteKey, AuditReadClass>> = {
  'GET /api/health': N,
  'GET /api/demo/users': N,
  'GET /api/demo/clock': N,
  'GET /api/demo/companies': N,
  'GET /api/auth/session': N,
  'GET /api/me': OWN,
  'GET /api/company': N,
  'GET /api/desk/inbox': NAMES,
  'GET /api/requests/:id': S('address'),
  'GET /api/employees/:id/trips': S('address'),
  'GET /api/employees/:id/pareto': S('address'),
  'GET /api/desk/address-changes': S('address'),
  'GET /api/rounds': N,
  'GET /api/rounds/:id': NAMES,
  'GET /api/rounds/:id/compare': NAMES,
  'GET /api/rounds/:id/prepublish': NAMES,
  'GET /api/offers': N,
  'GET /api/offers/:id': N,
  'GET /api/employees': NAMES,
  'GET /api/employees/:id': S('address'),
  'GET /api/data-jobs': N,
  'GET /api/geocode/queue': S('address'),
  'GET /api/desk/address-asks': NAMES,
  'GET /api/desk/address-checks': NAMES,
  'POST /api/desk/people/:id/address/preview': S('address'),
  'GET /api/occupancy': N,
  'GET /api/occupancy/gate': S('plate'),
  'GET /api/finance': NAMES,
  'POST /api/finance/whatif': N,
  'GET /api/exports/payroll.csv': EXPORT('payroll'),
  'GET /api/exports/access.csv': EXPORT('plate'),
  'GET /api/exports/access.xlsx': EXPORT('plate'),
  'GET /api/exports/address-corrections.xlsx': EXPORT('address'),
  // Tables review (15 Dec): a list with names leaves the tool: logged with its filters, a reason asked.
  'GET /api/exports/list.xlsx': { names: true, export: true },
  'GET /api/exports/list.csv': { names: true, export: true },
  'GET /api/exports/payroll.xlsx': EXPORT('payroll'),
  'GET /api/insights/:siteId': NAMES,
  'GET /api/insights/:siteId/hectares': N,
  'GET /api/modal-split': N,
  'GET /api/exports/scope3': N,
  'GET /api/exports/scope3.csv': EXPORT(),
  'GET /api/exports/scope3.xlsx': EXPORT(),
  'GET /api/exports/report.pdf': EXPORT(),
  'GET /api/reports/climate': N,
  'GET /api/exports/climate.xlsx': EXPORT(),
  'GET /api/exports/parking-costs.pdf': EXPORT(),
  'GET /api/reports/parking-use': N,
  'GET /api/exports/parking-use.xlsx': EXPORT(),
  'GET /api/rounds/years': N,
  'GET /api/exports/scope3-cat6.xlsx': EXPORT(),
  'POST /api/eligibility/count': N,
  'GET /api/me/home': OWN,
  'GET /api/me/commute': OWN,
  'GET /api/me/offers': OWN,
  'GET /api/me/carpool-invitations': OWN,
  'GET /api/me/calendar': OWN,
  'GET /api/me/grants': OWN,
  'GET /api/me/requests': OWN,
  'GET /api/me/address': OWN,
  'GET /api/me/address/ask': OWN,
  'GET /api/me/survey': OWN,
  'GET /api/me/week-check': OWN,
  'GET /api/surveys': N,
  'GET /api/surveys/:year/results': NAMES,
  'GET /api/company/config': N,
  'GET /api/settings/lock': N,
  'GET /api/me/vehicles': OWN,
  'GET /api/onboarding': NAMES,
  'GET /api/round-policies': N,
  'GET /api/sites/:id/next-round': N,
  'GET /api/me/carpool/profile': OWN,
  'GET /api/me/carpool/matches': OWN,
  'GET /api/me/carpool/crew': OWN,
  'GET /api/desk/carpool/crews': NAMES,
  'GET /api/requests/:id/messages': NAMES,
  'GET /api/desk/search': NAMES,
  'GET /api/desk/people/:id': S('address', 'plate'),
  'GET /api/desk/people/:id/days': NAMES,
  'GET /api/desk/requests': NAMES,
  'GET /api/desk/people/:id/history': NAMES,
  'GET /api/desk/people/:id/app': S('address'),
  'GET /api/desk/contacts': NAMES,
  'GET /api/desk/people/:id/check': NAMES,
  'GET /api/grants': NAMES,
  'GET /api/grants/:id': S('plate'),
  'GET /api/me/notifications': OWN,
  'GET /api/me/settings': OWN,
  'GET /api/desk/outbox': NAMES,
  'GET /api/rounds/:id/campaign': NAMES,
  'GET /api/closures': N,
  'POST /api/closures/impact': NAMES,
  'GET /api/payroll/:month': S('payroll'),
  'GET /api/payroll/year/:year': S('payroll'),
  'GET /api/me/statement': OWN,
  'GET /api/desk/people/:id/statement': S('payroll'),
  'GET /api/desk-users': NAMES,
  'GET /api/reception/plate': S('plate'),
  'GET /api/reception/today': S('plate'),
  'GET /api/reception/taxis': NAMES,
  'GET /api/reception/incidents': NAMES,
  'GET /api/me/life-events': OWN,
  'GET /api/me/desk-thread': OWN,
  'GET /api/desk/people/:id/thread': NAMES,
  'GET /api/desk/notes/:kind/:id': NAMES,
  'GET /api/desk/people/:id/notes': NAMES,
  'GET /api/places': N,
  'GET /api/desk/places': N,
  'GET /api/me/trips': OWN,
  'GET /api/me/trips/:id': OWN,
  'GET /api/me/trips/:id/fleet': OWN,
  'GET /api/me/fleet-bookings': OWN,
  'GET /api/me/fleet-bookings/:id': OWN,
  'GET /api/me/claims': OWN,
  'GET /api/travel/inbox': NAMES,
  'GET /api/travel/claims': S('payroll'),
  'GET /api/travel/trips': NAMES,
  'GET /api/travel/trips/:id': NAMES,
  'GET /api/fleet/calendar': NAMES,
  'GET /api/fleet/vehicles': NAMES,
  'GET /api/fleet/overview': NAMES,
  'GET /api/fleet/vehicles/:id': NAMES,
  'GET /api/fleet/blocks': N,
  'POST /api/fleet/blocks/impact': NAMES,
  'GET /api/fleet/bookings/:id': NAMES,
  'GET /api/fleet/licences': NAMES,
  'GET /api/reports/fleet': N,
  'POST /api/travel/policy/preview': N,
  // A0: the audit routes themselves. Reading the log is logged like any read of people.
  'GET /api/audit': NAMES,
  'GET /api/audit/people/:id': NAMES,
  'GET /api/audit/history/:kind/:id': NAMES,
  'GET /api/audit/status': N,
  'POST /api/audit/verify': N,
  'POST /api/audit/export': EXPORT('address', 'plate', 'payroll', 'health'),
  'GET /api/audit/alerts': NAMES,
};

/** GET /api/files/:id (proofs: certificates, receipts) is outside the contract routes: always a sensitive read. */
export const FILE_READ: AuditReadClass = { names: true, sensitive: ['health'], export: true };

/** The read class of a route, or null when the route saves (it is in `AUDIT_WRITES`). */
export function readClassOf(key: RouteKey): AuditReadClass | null {
  return AUDIT_READS[key] ?? null;
}

/** Must this read be logged before the answer leaves the API? */
export function readIsSync(c: AuditReadClass | null): boolean {
  return !!c && !c.own && !!(c.sensitive?.length || c.export);
}

// ---------------------------------------------------------------------------------------------
// Subjects and sensitivity of stored documents
// ---------------------------------------------------------------------------------------------

/** Which subject a document of each store collection is. */
export const COLLECTION_SUBJECT: Record<string, AuditSubjectKind> = {
  employees: 'person',
  commutes: 'person',
  carParks: 'carPark',
  pools: 'carPark',
  offers: 'offer',
  offerVersions: 'offer',
  exclusivityGroups: 'policy',
  roundPolicies: 'policy',
  savedRules: 'policy',
  requests: 'request',
  grants: 'grant',
  rounds: 'round',
  roundHistory: 'round',
  bookings: 'booking',
  releases: 'release',
  survey: 'survey',
  campaigns: 'other',
  savedTrips: 'person',
  savedPareto: 'person',
  files: 'file',
  crews: 'crew',
  addressChanges: 'addressChange',
  messages: 'message',
  contacts: 'contact',
  notifications: 'notification',
  outbox: 'email',
  closures: 'closure',
  payrollMonths: 'payrollMonth',
  incidents: 'incident',
  deskThread: 'thread',
  deskNotes: 'note',
  fleetVehicles: 'vehicle',
  places: 'place',
  vehicleBlocks: 'vehicle',
  fleetBookings: 'fleetBooking',
  damageReports: 'vehicle',
  businessTrips: 'trip',
  expenseClaims: 'claim',
  'meta.company': 'company',
  'meta.sites': 'site',
  'meta.deskUsers': 'deskUser',
  'meta.holidays': 'config',
  'meta.dayAccess': 'other',
  'meta.uploadMapping': 'config',
  'meta.surveys': 'config',
};

/** Meta keys that are settings and get a diff; the rest (clock, counters, queues, seed) are bookkeeping. */
export const AUDIT_META_KEYS = ['company', 'sites', 'deskUsers', 'holidays', 'dayAccess', 'uploadMapping', 'surveys'] as const;

/** The person a document belongs to, when it belongs to one. */
export function ownerOf(coll: string, doc: unknown): EmployeeId | undefined {
  if (!doc || typeof doc !== 'object') return undefined;
  const d = doc as Record<string, unknown>;
  if (coll === 'employees' && typeof d.id === 'string') return d.id;
  for (const k of ['employeeId', 'driverId', 'ownerId'] as const) if (typeof d[k] === 'string') return d[k] as string;
  return undefined;
}

/** Offers about health: their requests and grants are health data (reduced mobility, temporary medical). */
export const isHealthOffer = (offerId: unknown): boolean => typeof offerId === 'string' && /medical|reduced|mobilit[yé]/i.test(offerId);

/** What makes a changed document sensitive. The API can pass its own (e.g. with the offers' own flags). */
export function sensitiveOf(coll: string, doc: unknown, diff?: AuditDiff[]): AuditSensitive[] {
  const out = new Set<AuditSensitive>();
  const d = (doc && typeof doc === 'object' ? doc : {}) as Record<string, unknown>;
  const paths = diff?.map((x) => x.path).join(' ') ?? '';
  if (coll === 'payrollMonths' || coll === 'expenseClaims') out.add('payroll');
  if (coll === 'addressChanges' || coll === 'commutes' || (coll === 'employees' && (!diff || /home|address|location|lat|lon/i.test(paths)))) out.add('address');
  if (/plate/i.test(paths) || (coll === 'meta.dayAccess')) out.add('plate');
  if ((coll === 'requests' || coll === 'grants') && (isHealthOffer(d.offerId) || d.reducedMobility === true)) out.add('health');
  if (coll === 'files' && /medical|health|certificate|reduced/i.test(`${d.kind ?? ''} ${d.purpose ?? ''} ${d.documentKind ?? ''}`)) out.add('health');
  return [...out];
}

// ---------------------------------------------------------------------------------------------
// Diffs
// ---------------------------------------------------------------------------------------------

const isPlain = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/**
 * Field-level differences between two versions of a document, as JSON Pointer paths. Lists that
 * only grew at the end (a history line, a change) give `added`; other list changes give the whole
 * list before and after. Equal values give nothing.
 */
export function diffDocs(before: unknown, after: unknown, path = ''): AuditDiff[] {
  if (canonicalJson(before) === canonicalJson(after)) return [];
  if (isPlain(before) && isPlain(after)) {
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
    return keys.flatMap((k) => diffDocs(before[k], after[k], `${path}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`));
  }
  if (Array.isArray(before) && Array.isArray(after) && after.length > before.length && canonicalJson(after.slice(0, before.length)) === canonicalJson(before)) {
    return [{ path: path || '/', added: after.slice(before.length) }];
  }
  const d: AuditDiff = { path: path || '/' };
  if (before !== undefined) d.from = before;
  if (after !== undefined) d.to = after;
  return [d];
}

/** A document a write touched: its value before the write (absent = new) and after (absent = removed). */
export interface DocChange {
  coll: string;
  id: string;
  before?: unknown;
  after?: unknown;
}

/** The meta settings that changed, as document changes `meta.<key>` (sites and desk users per item). */
export function metaChanges(before: Record<string, unknown> | undefined, after: Record<string, unknown> | undefined): DocChange[] {
  if (!before || !after) return [];
  const out: DocChange[] = [];
  for (const key of AUDIT_META_KEYS) {
    const b = before[key];
    const a = after[key];
    if (canonicalJson(b) === canonicalJson(a)) continue;
    const byId = (xs: unknown) => (Array.isArray(xs) && xs.every((x) => isPlain(x) && typeof x.id === 'string') ? new Map(xs.map((x) => [(x as { id: string }).id, x])) : null);
    const bm = byId(b ?? []);
    const am = byId(a ?? []);
    if (bm && am && (key === 'sites' || key === 'deskUsers' || key === 'dayAccess')) {
      for (const id of [...new Set([...bm.keys(), ...am.keys()])].sort()) {
        if (canonicalJson(bm.get(id)) !== canonicalJson(am.get(id))) out.push({ coll: `meta.${key}`, id, before: bm.get(id), after: am.get(id) });
      }
    } else out.push({ coll: `meta.${key}`, id: key, before: b, after: a });
  }
  return out;
}

/** Store changes as audit changes, with the subjects and sensitivity they carry. */
export function auditChanges(changes: DocChange[], sensitive: typeof sensitiveOf = sensitiveOf): { changes: AuditChange[]; subjects: AuditSubject[]; sensitive: AuditSensitive[] } {
  const out: AuditChange[] = [];
  const subjects: AuditSubject[] = [];
  const sens = new Set<AuditSensitive>();
  for (const c of [...changes].sort((x, y) => (x.coll === y.coll ? (x.id < y.id ? -1 : x.id > y.id ? 1 : 0) : x.coll < y.coll ? -1 : 1))) {
    const op: AuditChange['op'] = c.before === undefined ? 'create' : c.after === undefined ? 'delete' : 'update';
    // Survey privacy rule (14 Dec 2026): the log keeps which fields of an answer changed, never their values.
    const diff = op === 'update' ? (c.coll === 'survey' ? diffDocs(c.before, c.after).map((d) => ({ path: d.path })) : diffDocs(c.before, c.after)) : undefined;
    if (op === 'update' && !diff?.length) continue;
    out.push(diff ? { coll: c.coll, id: c.id, op, diff } : { coll: c.coll, id: c.id, op });
    const doc = c.after ?? c.before;
    addSubject(subjects, { kind: COLLECTION_SUBJECT[c.coll] ?? 'other', id: c.id, employeeId: ownerOf(c.coll, doc) });
    for (const s of sensitive(c.coll, doc, diff)) sens.add(s);
  }
  return { changes: out, subjects, sensitive: [...sens].sort() };
}

function addSubject(list: AuditSubject[], s: AuditSubject): void {
  if (list.some((x) => x.kind === s.kind && x.id === s.id)) return;
  list.push(s.employeeId ? s : { kind: s.kind, id: s.id });
}

// ---------------------------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------------------------

export interface AuditCallCtx {
  at: IsoDateTime;
  company: string;
  actor: AuditActor;
  ctx?: AuditCtx;
}

/** The actor of a call, from the API's `Who`. */
export function actorOf(who: { kind: 'desk'; user: Pick<DeskUser, 'id' | 'role'> } | { kind: 'employee'; employee: { id: string } } | { kind: 'anonymous' }): AuditActor {
  if (who.kind === 'desk') return { kind: 'desk', id: who.user.id, role: who.user.role };
  if (who.kind === 'employee') return { kind: 'employee', id: who.employee.id };
  return { kind: 'anonymous', id: 'anonymous' };
}

export const systemActor = (job: AuditJob): AuditActor => ({ kind: 'system', id: `system:${job}`, job });

const appOf = (actor: AuditActor, route?: RouteKey): AuditDraft['source']['app'] =>
  actor.kind === 'system' ? (actor.job === 'clock' ? 'clock' : 'job') : route?.includes(' /api/me') || actor.kind === 'employee' ? 'me' : actor.kind === 'desk' ? 'desk' : 'api';

/** The user's own words in a body: `reason`, then `note`, then `why`. */
export function reasonIn(body: unknown): string | undefined {
  if (!isPlain(body)) return undefined;
  for (const k of ['reason', 'note', 'why'] as const) {
    const v = body[k];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 2000);
  }
  return undefined;
}

/** Route parameters that name a subject, by parameter name and path. */
function paramSubjects(route: RouteKey, params: Record<string, string>): AuditSubject[] {
  const path = route.split(' ')[1]!;
  const out: AuditSubject[] = [];
  const id = params.id;
  if (id) {
    const kind: AuditSubjectKind | null = path.startsWith('/api/desk/people/') || path.startsWith('/api/employees/:id') || path.startsWith('/api/audit/people/')
      ? 'person'
      : path.startsWith('/api/requests/') || path.startsWith('/api/me/requests/') ? 'request'
      : path.startsWith('/api/grants/') ? 'grant'
      : path.startsWith('/api/rounds/') ? 'round'
      : path.startsWith('/api/offers/') ? 'offer'
      : path.startsWith('/api/travel/claims/') || path.startsWith('/api/me/claims/') ? 'claim'
      : path.startsWith('/api/travel/trips/') || path.startsWith('/api/me/trips/') ? 'trip'
      : path.includes('fleet-bookings') || path.startsWith('/api/fleet/bookings/') ? 'fleetBooking'
      : path.startsWith('/api/fleet/vehicles/') || path.startsWith('/api/fleet/blocks/') ? 'vehicle'
      : path.startsWith('/api/carparks/') ? 'carPark'
      : path.startsWith('/api/sites/') ? 'site'
      : path.startsWith('/api/closures/') ? 'closure'
      : path.startsWith('/api/desk/contacts/') ? 'contact'
      : path.startsWith('/api/desk/address-changes/') ? 'addressChange'
      : path.startsWith('/api/round-policies/') ? 'policy'
      : path.startsWith('/api/audit/alerts/') ? 'alert'
      : null;
    if (kind) out.push(kind === 'person' ? { kind, id, employeeId: id } : { kind, id });
  }
  if (params.employeeId) out.push({ kind: 'person', id: params.employeeId, employeeId: params.employeeId });
  if (params.month) out.push({ kind: 'payrollMonth', id: params.month });
  return out;
}

export interface WriteInput extends AuditCallCtx {
  route: RouteKey;
  params?: Record<string, string>;
  body?: unknown;
  /** The documents the route itself changed (before system follow-ups ran). */
  changes: DocChange[];
  /** The meta before and after the write (company settings, sites, desk users). */
  metaBefore?: Record<string, unknown>;
  metaAfter?: Record<string, unknown>;
  outcome?: AuditOutcome;
  status?: number;
  /** Versions the write ran under (round seed, config, offer version), filled by the handler or A1. */
  why?: Omit<AuditWhy, 'reason'>;
  sensitive?: typeof sensitiveOf;
  /** Q11: the reason sent beside the body (X-Audit-Reason), when the body has none. */
  reason?: string;
}

/** The parent event of a write route. */
export function auditFromWrite(i: WriteInput): AuditDraft {
  const [action, category] = AUDIT_WRITES[i.route] ?? [`route.${i.route.toLowerCase().replace(/[^a-z]+/g, '.')}`, 'change'];
  const params = i.params ?? {};
  const all = [...i.changes, ...metaChanges(i.metaBefore, i.metaAfter)];
  const { changes, subjects, sensitive } = auditChanges(all, i.sensitive);
  const fromParams = paramSubjects(i.route, params);
  for (const s of fromParams) addSubject(subjects, s);
  const path = i.route.split(' ')[1]!;
  const onBehalfOf = i.actor.kind === 'desk' && path.startsWith('/api/desk/people/:id') && params.id ? params.id : undefined;
  const contactId = isPlain(i.body) && typeof i.body.contactId === 'string' ? i.body.contactId : undefined;
  const reason = reasonIn(i.body) ?? i.reason;
  const why: AuditWhy = { ...(reason ? { reason } : {}), ...(i.why ?? {}) };
  const d: AuditDraft = {
    at: i.at,
    company: i.company,
    stream: 'changes',
    actor: i.actor,
    action,
    category,
    outcome: i.outcome ?? 'ok',
    source: { app: appOf(i.actor, i.route), route: i.route, ...(i.status ? { status: i.status } : {}) },
    subjects,
  };
  if (onBehalfOf) d.onBehalfOf = onBehalfOf;
  if (contactId) d.via = { contactId };
  if (changes.length) d.changes = changes;
  if (Object.keys(why).length) d.why = why;
  if (sensitive.length) d.sensitive = sensitive;
  if (i.ctx) d.ctx = i.ctx;
  return d;
}

/** What the system did because of a write (or on its own, `cause` absent): news, e-mails, grants settled, data jobs, clock rounds. */
export function auditSystem(i: { at: IsoDateTime; company: string; job: AuditJob; action: string; changes: DocChange[]; cause?: number; why?: AuditWhy; sensitive?: typeof sensitiveOf }): AuditDraft | null {
  const { changes, subjects, sensitive } = auditChanges(i.changes, i.sensitive);
  if (!changes.length) return null;
  const d: AuditDraft = {
    at: i.at,
    company: i.company,
    stream: 'changes',
    actor: systemActor(i.job),
    action: i.action,
    category: 'system',
    outcome: 'ok',
    source: { app: i.job === 'clock' ? 'clock' : 'job' },
    subjects,
    changes,
  };
  if (i.cause !== undefined) d.cause = i.cause;
  if (i.why && Object.keys(i.why).length) d.why = i.why;
  if (sensitive.length) d.sensitive = sensitive;
  return d;
}

export interface ReadInput extends AuditCallCtx {
  route: RouteKey;
  params?: Record<string, string>;
  /** Query values that say what was read (month, day, site, filters). */
  query?: Record<string, string>;
  /** People shown, for a list. */
  count?: number;
  /** People the answer is about, when the handler knows them. */
  people?: EmployeeId[];
  file?: AuditFile;
  /** "Open their app": the person whose app the desk user is looking at. */
  viewAs?: EmployeeId;
  /** Extra sensitivity the handler found (a request on a medical offer). */
  sensitive?: AuditSensitive[];
  reason?: string;
}

/**
 * The access event of a read, or null when it is not logged (Q1): reference data, an employee
 * reading their own data. A desk user looking at someone's app is logged even on /api/me routes.
 */
export function auditRead(i: ReadInput, cls: AuditReadClass | null = readClassOf(i.route)): AuditDraft | null {
  if (!cls) return null;
  const viewing = i.viewAs && i.actor.kind === 'desk';
  if (!viewing) {
    if (cls.own || i.actor.kind === 'employee') return null;
    if (!cls.names && !cls.export && !cls.sensitive?.length) return null;
  }
  const subjects = paramSubjects(i.route, i.params ?? {});
  for (const p of i.people ?? []) addSubject(subjects, { kind: 'person', id: p, employeeId: p });
  if (i.viewAs) addSubject(subjects, { kind: 'person', id: i.viewAs, employeeId: i.viewAs });
  const sensitive = [...new Set([...(cls.sensitive ?? []), ...(i.sensitive ?? [])])].sort();
  const exp = !!cls.export || !!i.file;
  const [, path] = i.route.split(' ') as [string, string];
  const d: AuditDraft = {
    at: i.at,
    company: i.company,
    stream: 'access',
    actor: i.actor,
    action: exp ? `export${path.replace(/^\/api/, '').replace(/\/:?[a-zA-Z]+/g, (m) => (m.startsWith('/:') ? '' : `.${m.slice(1)}`))}` : `read${path.replace(/^\/api/, '').replace(/\/:[a-zA-Z]+/g, '').replace(/\//g, '.')}`,
    category: exp ? 'export' : 'access',
    outcome: 'ok',
    source: { app: viewing ? 'desk' : appOf(i.actor, i.route), route: i.route },
    subjects,
  };
  if (viewing) d.viewAs = i.viewAs;
  if (sensitive.length) d.sensitive = sensitive;
  if (i.count !== undefined) d.count = i.count;
  const filters = i.query && Object.keys(i.query).length ? { filters: i.query } : {};
  const file = i.file ? { ...filters, ...i.file } : exp ? { name: path.split('/').pop()!, ...filters } : undefined;
  if (file) d.file = file;
  if (i.reason) d.why = { reason: i.reason };
  if (i.ctx) d.ctx = i.ctx;
  return d;
}

/** A call the role rules refused (401/403): someone trying what they may not. */
export function auditRefusal(i: AuditCallCtx & { route: RouteKey; params?: Record<string, string>; status: number; code: string }): AuditDraft {
  const d: AuditDraft = {
    at: i.at,
    company: i.company,
    stream: 'security',
    actor: i.actor,
    action: 'security.refused',
    category: 'security',
    outcome: 'refused',
    source: { app: appOf(i.actor, i.route), route: i.route, status: i.status },
    subjects: paramSubjects(i.route, i.params ?? {}),
    why: { reason: i.code },
  };
  if (i.ctx) d.ctx = i.ctx;
  return d;
}

/** Sign-in, sign-out, failure. `demo` = the demo's user switcher (Q9: SSO is a later package). */
export function auditSignIn(i: AuditCallCtx & { what: 'signIn' | 'signOut' | 'signInFailed' | 'sessionExpired'; method: 'demo' | 'sso' | 'password'; mfa?: boolean }): AuditDraft {
  const d: AuditDraft = {
    at: i.at,
    company: i.company,
    stream: 'security',
    actor: i.actor,
    action: `auth.${i.what}`,
    category: 'auth',
    outcome: i.what === 'signInFailed' ? 'failed' : 'ok',
    source: { app: i.actor.kind === 'employee' ? 'me' : i.actor.kind === 'desk' ? 'desk' : 'api' },
    subjects: i.actor.kind === 'employee' ? [{ kind: 'person', id: i.actor.id, employeeId: i.actor.id }] : i.actor.kind === 'desk' ? [{ kind: 'deskUser', id: i.actor.id }] : [],
    why: { engine: i.method + (i.mfa ? '+mfa' : '') },
  };
  if (i.ctx) d.ctx = i.ctx;
  return d;
}

// ---------------------------------------------------------------------------------------------
// The chain
// ---------------------------------------------------------------------------------------------

/** JSON with keys sorted and undefined left out: the same line always gives the same text. */
export function canonicalJson(x: unknown): string {
  if (x === undefined) return 'null';
  if (x === null || typeof x !== 'object') return JSON.stringify(x) ?? 'null';
  if (Array.isArray(x)) return `[${x.map((v) => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  const o = x as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const buf = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The hash of a line: SHA-256 of the previous hash, a new line, and the line without its hash. */
export function lineHash(line: Omit<AuditEvent, 'hash'> | AuditEvent): Promise<string> {
  const { hash: _drop, ...rest } = line as AuditEvent;
  return sha256Hex(`${rest.prev}\n${canonicalJson(rest)}`);
}

/** Numbers and chains a draft after the last line of its chain (null = first line of an epoch). */
export async function chainLine(draft: AuditDraft, last: Pick<AuditEvent, 'seq' | 'hash'> | null): Promise<AuditEvent> {
  const seq = (last?.seq ?? 0) + 1;
  const line: Omit<AuditEvent, 'hash'> = { ...draft, seq, id: auditId(draft.stream, seq), prev: last?.hash ?? AUDIT_GENESIS };
  return { ...line, hash: await lineHash(line) };
}

export type ChainCheck = { ok: true; lines: number; last?: { seq: number; hash: string } } | { ok: false; seq: number; why: 'gap' | 'prev' | 'hash' | 'seal' | 'redacted' };

/**
 * Walks lines of one chain in order: numbers follow, each `prev` is the hash before, each hash
 * matches its line, and the seals given match the lines they name. `from` = the line before the
 * first (its seq and hash), absent when the lines start the chain.
 */
export async function verifyChain(lines: AuditEvent[], from?: { seq: number; hash: string }, seals: Pick<AuditSeal, 'lastSeq' | 'hash'>[] = []): Promise<ChainCheck> {
  let prev = from ?? { seq: 0, hash: AUDIT_GENESIS };
  const bySeq = new Map<number, string>();
  for (const l of lines) {
    if (l.seq !== prev.seq + 1) return { ok: false, seq: l.seq, why: 'gap' };
    if (l.prev !== prev.hash) return { ok: false, seq: l.seq, why: 'prev' };
    if (l.redacted) {
      // A redacted line: its hash is kept, not recomputed. Retention may only take out what is past its least time.
      if (!redactionAllowed(l)) return { ok: false, seq: l.seq, why: 'redacted' };
    } else if ((await lineHash(l)) !== l.hash) return { ok: false, seq: l.seq, why: 'hash' };
    bySeq.set(l.seq, l.hash);
    prev = { seq: l.seq, hash: l.hash };
  }
  for (const s of seals) {
    const h = bySeq.get(s.lastSeq);
    if (h !== undefined && h !== s.hash) return { ok: false, seq: s.lastSeq, why: 'seal' };
  }
  return lines.length ? { ok: true, lines: lines.length, last: prev } : { ok: true, lines: 0 };
}

// ---------------------------------------------------------------------------------------------
// Rules decided with the proposal (Q5, Q10, Q11, Q12)
// ---------------------------------------------------------------------------------------------

/** Q5: months a line is kept, by category (decisions: after the item closes, A5). Company settings may change them within `AUDIT_RETENTION_LIMITS`. */
export const AUDIT_RETENTION: Record<AuditCategory, number> = {
  security: 13,
  auth: 13,
  access: 13,
  export: 13,
  system: 13,
  decision: 60,
  change: 60,
  money: 120,
  config: 120,
};

/** Q5: the least a company may keep (Swiss DPO Art. 4: one year; CO Art. 958f: ten years for money) and the most. */
export const AUDIT_RETENTION_LIMITS: Record<AuditCategory, { min: number; max: number }> = {
  security: { min: 12, max: 60 },
  auth: { min: 12, max: 60 },
  access: { min: 12, max: 60 },
  export: { min: 12, max: 60 },
  system: { min: 12, max: 120 },
  decision: { min: 24, max: 120 },
  change: { min: 24, max: 120 },
  money: { min: 120, max: 180 },
  config: { min: 60, max: 180 },
};

/** Months a line of this category is kept for this company. A system line kept with its parent is A5's business. */
export function retentionMonths(category: AuditCategory, config?: Pick<CompanyConfig, 'audit'> | null): number {
  const want = config?.audit?.retentionMonths?.[category];
  const { min, max } = AUDIT_RETENTION_LIMITS[category];
  return typeof want === 'number' && Number.isFinite(want) ? Math.min(max, Math.max(min, Math.round(want))) : AUDIT_RETENTION[category];
}

/** Months after `at`, as a time. */
const plusMonths = (at: string, months: number): number => {
  const d = new Date(at);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
};

/** Q5: where a line stands on retention `now`: kept, its session/IP dropped (`ctx`), or past its time (`body`). */
export function retentionDue(l: Pick<AuditEvent, 'at' | 'category' | 'ctx' | 'redacted'>, now: IsoDateTime, config?: Pick<CompanyConfig, 'audit'> | null): 'body' | 'ctx' | null {
  const t = Date.parse(now);
  if (l.redacted?.fields.includes('body')) return null;
  if (plusMonths(l.at, retentionMonths(l.category, config)) <= t) return 'body';
  if (l.ctx && !l.redacted?.fields.includes('ctx') && plusMonths(l.at, retentionMonths('access', config)) <= t) return 'ctx';
  return null;
}

/** A redaction a check accepts: an erasure, or a retention past the least time of its category (`AUDIT_RETENTION_LIMITS`). */
export function redactionAllowed(l: Pick<AuditEvent, 'at' | 'category' | 'redacted'>): boolean {
  const r = l.redacted;
  if (!r) return true;
  if (r.why === 'erasure') return !!r.employeeId && !r.fields.includes('body');
  const least = r.fields.includes('body') ? AUDIT_RETENTION_LIMITS[l.category].min : AUDIT_RETENTION_LIMITS.access.min;
  return plusMonths(l.at, least) <= Date.parse(r.at);
}

/** A5: a line with its body (or session/IP) taken out at retention; place, time, kind and hash stay. */
export function redactForRetention(l: AuditEvent, what: 'body' | 'ctx', at: IsoDateTime): AuditEvent {
  if (what === 'ctx') {
    const { ctx: _c, ...rest } = l;
    return { ...rest, redacted: { at, why: 'retention', fields: [...new Set([...(l.redacted?.fields ?? []), 'ctx' as const])] } };
  }
  const out: AuditEvent = {
    at: l.at,
    company: l.company,
    stream: l.stream,
    actor: { kind: l.actor.kind, id: '-' },
    action: l.action,
    category: l.category,
    outcome: l.outcome,
    source: { app: l.source.app },
    subjects: [],
    seq: l.seq,
    id: l.id,
    prev: l.prev,
    hash: l.hash,
    redacted: { at, why: 'retention', fields: ['body'] },
  };
  if (l.appAt) out.appAt = l.appAt;
  return out;
}

/**
 * A5: a person's values taken out of a line (erasure): the values of changed fields, the reason
 * text, the file, the session/IP. Who acted, what was done to which ids, and the outcome stay
 * (ids are pseudonyms once the person's record is gone).
 */
export function redactForErasure(l: AuditEvent, employeeId: EmployeeId, at: IsoDateTime): AuditEvent {
  const fields: AuditRedaction['fields'] = [];
  const { ctx, file, ...rest } = l;
  const out: AuditEvent = { ...rest };
  if (l.changes?.some((c) => c.diff?.length)) {
    out.changes = l.changes.map((c) => (c.diff ? { ...c, diff: c.diff.map((d) => ({ path: d.path })) } : c));
    fields.push('values');
  }
  if (l.why?.reason) {
    const { reason: _r, ...why } = l.why;
    if (Object.keys(why).length) out.why = why;
    else delete out.why;
    fields.push('reason');
  }
  if (file) fields.push('file');
  if (ctx) fields.push('ctx');
  out.redacted = { at, why: 'erasure', fields: [...new Set([...(l.redacted?.fields ?? []).filter((f) => f !== 'body'), ...fields])], employeeId };
  return out;
}

/** Q10: categories a desk user may not act in on their own file (four eyes). */
export const OWN_FILE_BLOCKED: readonly AuditCategory[] = ['decision', 'money'];

/** Q10: is this desk user acting on their own file (their `employeeId` among the subjects)? */
export function actsOnOwnFile(user: Pick<DeskUser, 'employeeId'> | undefined, subjects: AuditSubject[]): boolean {
  return !!user?.employeeId && subjects.some((s) => s.employeeId === user.employeeId);
}

/** Q10: may this write go ahead? False when a desk user decides on their own file. */
export function ownFileAllowed(route: RouteKey, user: Pick<DeskUser, 'employeeId'> | undefined, subjects: AuditSubject[]): boolean {
  const cat = AUDIT_WRITES[route]?.[1];
  return !cat || !OWN_FILE_BLOCKED.includes(cat) || !actsOnOwnFile(user, subjects);
}

const REASON_DECISIONS: readonly string[] = ['refuse', 'proofInvalid', 'withdraw', 'rejectAppeal', 'refuseDays'];

/**
 * Q11: writes that need a reason: refusing, overriding the engine, ending or suspending a grant
 * early, settings and roles, exporting the log. (A health proof opened with no open request asks
 * for one too: `fileReasonRequired`.)
 */
/** Settings routes that open settings save without a reason (Q11, settings lock). */
export const SETUP_ROUTES: ReadonlySet<RouteKey> = new Set<RouteKey>([
  'PUT /api/company/config',
  'PUT /api/company',
  'PUT /api/desk-users',
  'PUT /api/round-policies/:id',
  // R2 (run 5 A-09): offers, car parks and sites are settings too.
  'POST /api/offers',
  'PUT /api/offers/:id',
  'POST /api/offers/:id/versions',
  'POST /api/carparks',
  'PUT /api/carparks/:id',
  'DELETE /api/carparks/:id',
  'POST /api/sites',
  'PUT /api/sites/:id',
  'DELETE /api/sites/:id',
]);

/**
 * R2 (run 5 C-04): a file with personal data that leaves the tool (payroll, gate list, address corrections,
 * the audit log) is downloaded with a reason, like the audit export. Anonymous reports (climate, Scope 3,
 * report and parking-cost PDFs) are still logged as exports but ask nothing.
 */
export const exportNeedsReason = (route: RouteKey): boolean => {
  const c = AUDIT_READS[route];
  return !!c?.export && !!c.names;
};

/** A company is in its first setup until one of its rounds is published. */
export const inFirstSetup = (rounds: readonly { status: string }[]): boolean => !rounds.some((r) => r.status === 'published');

/**
 * Settings lock (Cyprien 10 Dec): settings are open during the first setup, then frozen. Frozen, each
 * settings change needs its own reason; opening them needs a reason, and while open several changes
 * go without asking (each carries the opening reason in the log); freezing closes them again.
 * Absent on the company = open while no round is published, else frozen.
 */
export function settingsLockOf(company: { settingsLock?: SettingsLock }, rounds: readonly { status: string }[]): SettingsLock {
  return company.settingsLock ?? { state: inFirstSetup(rounds) ? 'open' : 'frozen' };
}

export function reasonRequired(route: RouteKey, body: unknown, ctx: { settingsOpen?: boolean } = {}): boolean {
  const b = isPlain(body) ? body : {};
  // Open settings change without a reason; decisions, overrides and the audit export always need one.
  // Settings: frozen, each change says why; open, they carry the opening reason.
  if (SETUP_ROUTES.has(route)) return !ctx.settingsOpen;
  if (exportNeedsReason(route)) return true;
  switch (route) {
    case 'POST /api/desk/decide':
      return typeof b.decision === 'string' && REASON_DECISIONS.includes(b.decision);
    case 'POST /api/grants/:id/actions':
      return !b.dryRun && (b.action === 'end' || b.action === 'suspend');
    case 'POST /api/rounds/:id/overrides':
    case 'DELETE /api/rounds/:id/overrides/:employeeId':
    case 'POST /api/audit/export':
    case 'POST /api/audit/people/:id/erase':
    case 'POST /api/settings/open':
      return true;
    default:
      return false;
  }
}

/** Q11: opening a health proof with no open request on the person needs a reason. */
export const fileReasonRequired = (sensitive: AuditSensitive[], openRequest: boolean): boolean => sensitive.includes('health') && !openRequest;

/** A5 (Q11): does the desk still work on something of this person (a request to decide, a waitlist place, an appeal)? */
export function hasOpenRequest(requests: readonly { employeeId: string; status: string; appeal?: { outcome?: string } }[], employeeId: string): boolean {
  return requests.some((r) => r.employeeId === employeeId && (['submitted', 'needsCheck', 'waitlisted'].includes(r.status) || (!!r.appeal && !r.appeal.outcome)));
}

/** Q12: alert rules, all on by default, sent to the auditors (dashboard and e-mail). */
export type AuditAlertRule = 'bulkViewing' | 'offHoursExport' | 'ownFile' | 'roleChange' | 'configDuringRound' | 'failedSignIns' | 'chainCheck';

export interface AuditAlertSettings {
  on: boolean;
  /** bulkViewing: people; failedSignIns: attempts. */
  count?: number;
  minutes?: number;
  /** offHoursExport: office hours, local time "HH:MM". */
  from?: string;
  to?: string;
}

export const AUDIT_ALERTS: Record<AuditAlertRule, AuditAlertSettings> = {
  bulkViewing: { on: true, count: 50, minutes: 60 },
  offHoursExport: { on: true, from: '07:00', to: '19:00' },
  ownFile: { on: true },
  roleChange: { on: true },
  configDuringRound: { on: true },
  failedSignIns: { on: true, count: 5, minutes: 15 },
  chainCheck: { on: true },
};

export interface AuditAlert {
  id: string;
  rule: AuditAlertRule;
  at: IsoDateTime;
  /** Who it is about (a desk user, or a person for failed sign-ins). */
  actorId?: string;
  /** Lines that raised it: "<stream>:<seq>". */
  lines: string[];
  text: { key: string; params?: Record<string, string | number>; fallback?: string };
  state: 'open' | 'closed';
  closedBy?: string;
  closedAt?: IsoDateTime;
  note?: string;
}

/** Settings of a company's audit log (`CompanyConfig.audit`): retention within the limits, alerts. */
export interface AuditConfig {
  retentionMonths?: Partial<Record<AuditCategory, number>>;
  alerts?: Partial<Record<AuditAlertRule, Partial<AuditAlertSettings>>>;
  /** Where alerts are e-mailed besides the auditors' dashboard. */
  alertEmails?: string[];
}

// ---------------------------------------------------------------------------------------------
// The desk's audit screens (A20, built in A4)
// ---------------------------------------------------------------------------------------------

/** A line as the desk shows it: names looked up now (an erased person reads as such). */
export interface AuditEventView extends AuditEvent {
  actorName?: string;
  /** Names of the people in `subjects`, `onBehalfOf` and `viewAs`, by employee id. */
  names?: Record<string, string>;
}

export interface AuditChainStatus {
  ok: boolean;
  /** Per stream: the last line checked and the last seal. */
  streams: { stream: AuditStream; verifiedSeq: number; verifiedAt?: IsoDateTime; lastSeal?: Pick<AuditSeal, 'day' | 'lastSeq' | 'hash' | 'signedAt'> & { /** R2 (A-06): the tool's day of the sealed line (the demo clock), for the screens. */ toolDay?: string }; problem?: { seq: number; why: string } }[];
}

/** GET /api/audit: newest first, paged by line number (`before`), never by offset. */
export interface AuditPage {
  events: AuditEventView[];
  /** Pass as `before` for the next page; absent at the end. */
  next?: string;
  chain: AuditChainStatus;
}

/** GET /api/audit/people/:id (M2): what happened to the person's data, and who opened it. */
export interface AuditPersonView {
  employeeId: EmployeeId;
  name: string;
  changes: AuditEventView[];
  reads: AuditEventView[];
  /** How long reads are kept, for the note under the list. */
  readsKeptMonths: number;
}

/** GET /api/audit/history/:kind/:id (M3): an item's history for anyone who can open it; no session or IP. */
export interface AuditHistory {
  kind: AuditSubjectKind;
  id: string;
  events: Omit<AuditEventView, 'ctx'>[];
}

/** POST /api/audit/export (M4): lines with the seals to check them outside Pendular. A reason is required. */
export interface AuditExportBody {
  from: string;
  to: string;
  streams?: AuditStream[];
  employeeId?: EmployeeId;
  actorId?: string;
  subject?: { kind?: AuditSubjectKind; id: string };
  reason: string;
  /** R2 (A-05): the file the desk builds from the lines (CSV and XLSX in words, JSONL for tools). Names the file; default jsonl. */
  format?: AuditExportFormat;
}

export type AuditExportFormat = 'jsonl' | 'csv' | 'xlsx';
export const AUDIT_EXPORT_FORMATS: AuditExportFormat[] = ['xlsx', 'csv', 'jsonl'];

export interface AuditExport {
  fileName: string;
  /** One JSON line per event, in chain order per stream. */
  lines: AuditEvent[];
  seals: AuditSeal[];
  /** The line before the first of each stream, to check the chain from there (none when filtered by who or whom: not consecutive). */
  from: { stream: AuditStream; seq: number; hash: string }[];
  /** R2 (A-05): names now of the desk users and people in the lines, for a file in words. */
  names?: Record<string, string>;
}

export interface AuditVerifyBody {
  from?: string;
  to?: string;
}

/** A5: erase a person in the log (their record is erased elsewhere). */
export interface AuditEraseBody {
  reason: string;
}

export interface AuditErasure {
  employeeId: EmployeeId;
  /** Lines whose values were taken out. */
  lines: number;
  at: IsoDateTime;
}

export interface AuditAlertCloseBody {
  note?: string;
}

/** Empty answers of audit GETs not built yet: none since A5 (kept for the next one). */
export const AUDIT_PENDING_GETS: Partial<Record<RouteKey, (c: { params: Record<string, string> }) => unknown>> = {};
