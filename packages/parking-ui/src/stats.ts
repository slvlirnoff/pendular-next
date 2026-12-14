/**
 * Usage statistics (14 Dec 2026): what is done in the desk and the employee app, counted by the
 * Umami of the server (stats.pathworkstech.ch), like Pareto, Paths and Prism (apps/web/src/lib/track.ts).
 *
 * On only when the API names a Umami site in `GET /api/health` (`stats`, from PARKING_STATS_WEBSITE):
 * a development server, a test and `?mock=1` send nothing. Nor do the organic simulation (`?sim=1`),
 * the desk's read-only view of someone's app, or a browser that asks not to be tracked (Do Not Track,
 * Global Privacy Control). No cookie, nothing kept in the browser; the page posts to `/_s/api/send` on
 * its own host and the server's Caddy hands it to Umami.
 *
 * Two families of events, apart by name (docs: apps/parking-api/STATS.md):
 * - `demo_*`: how the demo is used (which demo company, which role or persona was picked, switching
 *   people, the demo clock, reset, blank company). Demo server only.
 * - everything else: the tool itself, both servers: screens opened (page views), actions done
 *   (a write that worked, `ACTION_EVENTS`), actions refused (`refused`, with the API's error code),
 *   files exported (`export`).
 *
 * What is never sent (nFADP): names, e-mails, employee or desk user ids, addresses, dates, places,
 * free text, request or grant ids. A screen's address keeps its words and turns ids into `:id`
 * (`screenOf`). Each event carries the mode, the company id (a company, not a person), the app and the
 * role (a desk role, `employee`, or in the demo the persona's story, e.g. `badPt`: invented people).
 */
import type { Health, RouteKey } from '@pareto/parking/contract';

export type StatsApp = 'desk' | 'me' | 'login';

export interface StatsWho {
  mode: 'demo' | 'production';
  app: StatsApp;
  /** The company id (demo-sa, atelier-nord, the real company's id). */
  company?: string;
  /** A desk role, `employee`, a demo persona (`badPt`, …), `deskView`, or `anonymous` before sign-in. */
  role?: string;
}

/** The words a screen's address may keep after its first part; anything else is an id. */
const WORDS = new Set(
  'add address addresses all appeal ask audit benefits bike book booking calendar campaign car carpool changed checklist claims climate commute conversation crews damage day days edit employees finance fleet general groups history home inbox list me messages mine motorbike new next off overview payments payroll people places policies processes profile requests rounds settings setup simulate sites survey thread today train travel trips upload users values vehicles week'.split(' '),
);

/**
 * The screen of a hash address, without ids, dates or query: `#/people/E-0001/audit?x=1` → `people/:id/audit`.
 * The first part is the screen's own name (kept when it is a plain word); later parts are kept only
 * when they are a known word of the apps' addresses.
 */
export function screenOf(hash: string): string {
  const parts = hash.replace(/^#\/?/, '').split('?')[0]!.split('/').filter(Boolean);
  return parts
    .map((p, i) => {
      let w: string;
      try {
        w = decodeURIComponent(p);
      } catch {
        return ':id';
      }
      if (i === 0) return /^[a-z][a-z-]{0,30}$/.test(w) ? w : ':id';
      return WORDS.has(w) ? w : ':id';
    })
    .join('/');
}

/** The address Umami is told: the app, then the screen (`/desk/rounds/:id`, `/me/today`, `/login`). */
export function statsUrl(app: StatsApp, hash: string): string {
  if (app === 'login') return '/login';
  const s = screenOf(hash);
  return `/${app}${s ? `/${s}` : ''}`;
}

/**
 * Named actions: a write that worked is counted under this name. Writes not listed here are
 * counted too, under `other` with the route's pattern (`PUT /api/places/:id`), never its ids.
 */
export const ACTION_EVENTS: Partial<Record<RouteKey, string>> = {
  // Employee app
  'POST /api/me/requests': 'request_create',
  'POST /api/me/requests/:id/cancel': 'request_cancel',
  'POST /api/me/requests/:id/appeal': 'request_appeal',
  'POST /api/me/requests/:id/confirm-carpool': 'carpool_confirm',
  'POST /api/me/requests/:id/decline-carpool': 'carpool_decline',
  'POST /api/me/bookings': 'booking_create',
  'DELETE /api/me/bookings/:id': 'booking_cancel',
  'PUT /api/me/bookings/:id/visitor': 'booking_visitor',
  'POST /api/me/releases': 'release_create',
  'DELETE /api/me/releases/:id': 'release_cancel',
  'POST /api/me/suspensions': 'permit_suspend',
  'POST /api/me/quota-increase': 'quota_increase_ask',
  'POST /api/me/carpool/ask': 'carpool_ask',
  'POST /api/me/carpool/crew/invite': 'carpool_invite',
  'POST /api/me/carpool/crew/answer': 'carpool_answer',
  'POST /api/me/carpool/crew/leave': 'carpool_leave',
  'POST /api/me/trips/search': 'trip_search',
  'POST /api/me/trips/:id/choose': 'trip_choose',
  'POST /api/me/claims': 'claim_create',
  'POST /api/me/fleet-bookings/:id/checkout': 'pool_car_checkout',
  'POST /api/me/fleet-bookings/:id/return': 'pool_car_return',
  'POST /api/me/address': 'address_move',
  'POST /api/me/address/correct': 'address_correct',
  'PUT /api/me/survey': 'survey_save',
  'PUT /api/me/week-check': 'week_check_confirm',
  'PUT /api/surveys/:year': 'survey_campaign_save',
  'PUT /api/surveys/required': 'survey_required_save',
  'POST /api/surveys/:year/launch': 'survey_launch',
  'POST /api/surveys/:year/close': 'survey_close',
  'POST /api/surveys/:year/draw': 'survey_draw',
  'POST /api/me/desk-thread': 'message_to_desk',
  'POST /api/me/incidents': 'incident_report',
  // Desk
  'POST /api/desk/decide': 'desk_decide',
  'POST /api/grants/:id/actions': 'grant_action',
  'POST /api/rounds': 'round_create',
  'POST /api/rounds/:id/simulate': 'round_simulate',
  'POST /api/rounds/:id/run': 'round_run',
  'POST /api/rounds/:id/publish': 'round_publish',
  'POST /api/rounds/:id/campaign/remind': 'round_remind',
  'POST /api/offers': 'offer_create',
  'POST /api/offers/:id/versions': 'offer_version',
  'POST /api/closures': 'closure_create',
  'POST /api/desk/people/:id/bookings': 'desk_booking',
  'POST /api/desk/people/:id/releases': 'desk_release',
  'POST /api/desk/people/:id/requests': 'desk_request',
  'POST /api/desk/address-changes/:id/decide': 'address_decide',
  'POST /api/employees/upload': 'employees_upload',
  'POST /api/fleet/bookings': 'fleet_booking',
  'POST /api/fleet/vehicles': 'vehicle_create',
  'POST /api/travel/trips/:id/decide': 'trip_decide',
  'POST /api/travel/claims/:id/decide': 'claim_decide',
  'POST /api/payroll/:month/close': 'payroll_close',
  'POST /api/reception/let-in': 'reception_let_in',
  'POST /api/reception/visitors/:id/arrived': 'visitor_arrived',
  'POST /api/audit/export': 'audit_export',
  'PUT /api/company/config': 'config_save',
  'PUT /api/desk-users': 'desk_users_save',
  'POST /api/finance/whatif': 'finance_whatif',
};

/** Not counted as actions: they only read, or they are counted as demo events, or they are noise. */
const NOT_ACTIONS = new Set<string>([
  'POST /api/demo/sign-in',
  'POST /api/demo/sign-out',
  'POST /api/demo/reset',
  'POST /api/demo/clock',
  'POST /api/demo/blank',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  'POST /api/auth/set-password',
  'POST /api/me/notifications/read',
  'POST /api/me/desk-thread/read',
  'POST /api/desk/people/:id/thread/read',
  'POST /api/requests/:id/messages/read',
  'POST /api/closures/impact',
  'POST /api/fleet/blocks/impact',
  'POST /api/eligibility/count',
  'POST /api/travel/policy/preview',
  'POST /api/desk/people/:id/address/preview',
]);

export type EventData = Record<string, string | number | boolean>;

/** A count as a range: how many, not exactly how many. */
export function countRange(n: number): string {
  for (const [limit, label] of [[2, '1'], [6, '2-5'], [21, '6-20'], [101, '21-100']] as const) if (n < limit) return label;
  return '>100';
}

/** A few plain values about an action (never an id, a date, a name or text). */
function detailOf(key: string, args: unknown): EventData {
  const body = ((args ?? {}) as { body?: Record<string, unknown> }).body ?? {};
  const out: EventData = {};
  const word = (v: unknown) => typeof v === 'string' && /^[a-zA-Z][a-zA-Z-]{0,30}$/.test(v);
  if (key === 'POST /api/desk/decide') {
    if (word(body.decision)) out.decision = body.decision as string;
    if (Array.isArray(body.requestIds)) out.count = countRange(body.requestIds.length);
  }
  if (key === 'POST /api/grants/:id/actions') {
    if (word(body.action)) out.action = body.action as string;
    if (body.dryRun) out.dryRun = true;
  }
  if ((key === 'POST /api/me/bookings' || key === 'POST /api/me/releases' || key.startsWith('POST /api/desk/people/:id/')) && Array.isArray(body.dates)) out.days = countRange(body.dates.length);
  if ((key === 'POST /api/travel/trips/:id/decide' || key === 'POST /api/travel/claims/:id/decide') && word(body.decision)) out.decision = body.decision as string;
  return out;
}

/** The event of a write: its name and data, or null for what is not counted (reads, demo, noise). */
export function actionEvent(key: string, args: unknown): { name: string; data: EventData } | null {
  if (key.startsWith('GET ') || NOT_ACTIONS.has(key) || key.startsWith('POST /api/demo/')) return null;
  const named = ACTION_EVENTS[key as RouteKey];
  return named ? { name: named, data: detailOf(key, args) } : { name: 'other', data: { route: key.slice(0, 80) } };
}

/** The export a download is: `GET /api/exports/payroll.xlsx` → `payroll.xlsx`. */
export function exportName(key: string): string {
  return key.replace(/^GET \/api\/exports\//, '').replace(/^GET \/api\//, '').slice(0, 60);
}

/** The tag Umami files every event and page under: `company/app/role`, filterable in the dashboard. */
export function tagOf(who: StatsWho): string {
  return [who.company ?? '-', who.app, who.role ?? '-'].join('/');
}

/** The data every event carries. */
export function baseData(who: StatsWho): EventData {
  return { mode: who.mode, app: who.app, ...(who.company ? { company: who.company } : {}), ...(who.role ? { role: who.role } : {}) };
}

/** Browser asks not to be tracked. */
export function doNotTrack(nav: { doNotTrack?: string | null; globalPrivacyControl?: boolean } | undefined, win?: { doNotTrack?: string | null }): boolean {
  if (!nav) return false;
  return nav.doNotTrack === '1' || nav.doNotTrack === 'yes' || win?.doNotTrack === '1' || nav.globalPrivacyControl === true;
}

// ---------------------------------------------------------------------------------------------
// The sender (browser only)
// ---------------------------------------------------------------------------------------------

let config: Health['stats'] | null = null;
let off = true;
let who: StatsWho = { mode: 'demo', app: 'desk' };
/** Umami's answer to the last event: sent back, it keeps the visit together without a cookie. */
let cache: string | undefined;
let queue: Promise<void> = Promise.resolve();
let lastUrl: string | null = null;
/** Page views wait until the role is known (or a moment has passed), so the first one is tagged. */
let ready = false;
let waiting: (() => void)[] = [];

/**
 * Called once per page, with the API's health answer: on only when it names a Umami site and the
 * page is not a test, a mock, a simulation, the desk's view of someone's app or a Do Not Track browser.
 */
export function startStats(health: Pick<Health, 'stats' | 'mode'> | null, app: StatsApp, opts: { mock?: boolean; sim?: boolean; deskView?: boolean } = {}): void {
  config = health?.stats ?? null;
  who = { mode: health?.mode === 'production' ? 'production' : 'demo', app, ...(opts.deskView ? { role: 'deskView' } : app === 'login' ? { role: 'anonymous' } : {}) };
  off = !config || !!opts.mock || !!opts.sim || !!opts.deskView || typeof window === 'undefined' || doNotTrack(navigator as Navigator & { globalPrivacyControl?: boolean }, window as unknown as { doNotTrack?: string });
  if (off) return;
  // The sign-in page has nobody to wait for; the apps wait a moment for GET /api/me and GET /api/company.
  if (app === 'login') markReady();
  else setTimeout(markReady, 3000);
  trackScreen();
  addEventListener('hashchange', trackScreen);
}

function markReady(): void {
  if (ready) return;
  ready = true;
  const w = waiting;
  waiting = [];
  w.forEach((f) => f());
}

/** The demo's role switcher was used: counted once the new person's role is known. */
let switchingFrom: string | null = null;

export function noteUserSwitch(): void {
  if (who.mode !== 'demo' || who.role === 'deskView') return;
  switchingFrom = who.role ?? '-';
}

/** Who is using the app (learnt from GET /api/me and GET /api/company); the first page view waits for the role. */
export function setStatsWho(next: Partial<Omit<StatsWho, 'mode' | 'app'>>): void {
  if (who.role === 'deskView') return;
  who = { ...who, ...next };
  if (who.role && who.company) markReady();
  if (switchingFrom !== null && next.role) {
    const from = switchingFrom;
    switchingFrom = null;
    trackDemo('switch_user', { from, to: next.role });
  }
}

/**
 * Learns the role and company from the answers the apps ask for anyway (GET /api/me, GET /api/company).
 * Production employees are `employee`; demo employees are their persona's story when they have one.
 */
export function learnFrom(key: string, res: unknown): void {
  if (key === 'GET /api/me' && res && typeof res === 'object') {
    const me = res as { kind?: string; user?: { role?: string }; employee?: { persona?: string } };
    if (me.kind === 'desk' && me.user?.role) setStatsWho({ role: me.user.role });
    else if (me.kind === 'employee') setStatsWho({ role: who.mode === 'demo' && me.employee?.persona ? me.employee.persona : 'employee' });
  }
  if (key === 'GET /api/company' && res && typeof res === 'object') {
    const id = (res as { company?: { id?: string } }).company?.id;
    if (id && /^[a-zA-Z0-9_-]{1,60}$/.test(id)) setStatsWho({ company: id });
  }
}

/** For tests and the sign-in page: the current tag data. */
export function statsWho(): StatsWho {
  return who;
}

export function statsOn(): boolean {
  return !off;
}

async function post(payload: Record<string, unknown>): Promise<void> {
  if (off || !config) return;
  try {
    const res = await fetch(config.send, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cache ? { 'x-umami-cache': cache } : {}) },
      body: JSON.stringify({ type: 'event', payload }),
      keepalive: true,
      credentials: 'omit',
      // The page's address can carry ?as=, ?company= or a link's token: never in the Referer header.
      referrerPolicy: 'no-referrer',
    });
    if (!res.ok) {
      off = true;
      return;
    }
    const answer = (await res.json().catch(() => null)) as { cache?: string } | null;
    if (answer?.cache) cache = answer.cache;
  } catch {
    off = true;
  }
}

function send(extra: Record<string, unknown>, url?: string): void {
  if (off || !config) return;
  const go = () => {
    if (off || !config) return;
    const payload = {
      website: config.website,
      hostname: location.hostname,
      language: navigator.language,
      screen: `${screen.width}x${screen.height}`,
      url: url ?? lastUrl ?? statsUrl(who.app, location.hash),
      tag: tagOf(who),
      ...extra,
    };
    queue = queue.then(() => post(payload));
  };
  if (ready) go();
  else waiting.push(go);
}

/** A screen is shown: called at start and on every change of the hash. Same screen twice = once. */
export function trackScreen(): void {
  if (off) return;
  const url = statsUrl(who.app, location.hash);
  if (url === lastUrl) return;
  lastUrl = url;
  send({}, url);
}

/** An event with its data (the mode, company, app and role added). */
export function trackEvent(name: string, data: EventData = {}): void {
  if (off) return;
  const d = { ...baseData(who), ...data };
  send({ name: name.slice(0, 50), data: d });
}

/** A write that worked (`ok`) or was refused by the API (its error code, never its message). */
export function trackCall(key: string, args: unknown, outcome: { ok: true } | { ok: false; status: number; code?: string }): void {
  if (off) return;
  const ev = actionEvent(key, args);
  if (!ev) return;
  if (outcome.ok) trackEvent(ev.name, ev.data);
  // Only refusals the person sees (4xx): what the tool said no to and why, by code.
  // reasonRequired: the desk is asked for a reason and the call goes again; not a refusal.
  else if (outcome.status >= 400 && outcome.status < 500 && outcome.status !== 401 && outcome.code !== 'reasonRequired') trackEvent('refused', { action: ev.name === 'other' ? String(ev.data.route) : ev.name, status: outcome.status, ...(outcome.code && /^[a-zA-Z]{1,40}$/.test(outcome.code) ? { code: outcome.code } : {}) });
}

/** A file exported (`GET /api/exports/…` and other downloads). */
export function trackDownload(key: string): void {
  trackEvent('export', { file: exportName(key) });
}

/** Demo usage (`demo_*`): never sent by a production server. */
export function trackDemo(name: 'sign_in' | 'sign_out' | 'switch_user' | 'reset' | 'clock' | 'blank_company', data: EventData = {}): void {
  if (who.mode !== 'demo') return;
  trackEvent(`demo_${name}`, data);
}
