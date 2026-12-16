/**
 * The parking API (Hono): every route of packages/parking/src/contract on a store, memory by
 * default. `createApp` is synchronous and in memory (tests, and the browser for mock mode);
 * `openApp` takes any store and loads what it saved (server.ts uses it for Postgres).
 *
 * No Node API in this file or what it imports, except store/postgres.ts which only server.ts loads.
 */
import { Hono, type Context } from 'hono';
import { binaryType, DEMO_USER_HEADER, forEmployee, forRole, forViewer, moduleRefusal, ROUTES, type Health, type RouteKey } from '@pareto/parking/contract';
import { modulesOf } from '@pareto/parking';
import type { Fixtures } from '@pareto/parking/fixtures';
import { COLLECTIONS, Db, Miss, passMiss, type CollectionName } from './state.js';
import { HttpError, Service, staleKey, type ServiceOptions, type Who } from './service.js';
import { memoryStore, type Store } from './store/store.js';
import { backedStore } from './store/backing.js';
import { recordedCommutes, recordedGeocoder } from './sources.js';
import type { Call, Handlers, Saver } from './routes/router.js';
import { advanceClock, setupRoutes } from './routes/setup.js';
import { productionGate } from './production.js';
import type { AuthKit } from './auth.js';
import { deskRoutes } from './routes/desk.js';
import { roundRoutes } from './routes/rounds.js';
import { employeeRoutes } from './routes/employees.js';
import { reportRoutes } from './routes/reports.js';
import { meRoutes } from './routes/me.js';
import { stubRoutes } from './routes/stubs.js';
import { payrollRoutes } from './routes/payroll.js';
import { closureRoutes } from './routes/closures.js';
import { travelRoutes } from './routes/travel.js';
import { tripRoutes } from './routes/trips.js';
import { claimRoutes } from './routes/claims.js';
import { fleetReportRoutes, fleetRoutes } from './routes/fleet.js';
import { climateRoutes } from './routes/climate.js';
import { messageRoutes } from './routes/messages.js';
import { contactRoutes } from './routes/contacts.js';
import { peopleRoutes } from './routes/people.js';
import { notificationRoutes } from './routes/notifications.js';
import { afterWrite } from './notify.js';
import { DataJobs } from './dataJobs.js';
import { blankSnapshot, onboardingRoutes } from './routes/onboarding.js';
import { applyScenario, listSnapshots, restoreSnapshot, saveSnapshot } from './sim.js';
import { grantRoutes } from './routes/grants.js';
import { threadRoutes } from './routes/thread.js';
import { noteRoutes } from './routes/notes.js';
import { correctionRoutes } from './routes/correction.js';
import { listExportRoutes } from './routes/listExport.js';
import { auditSignIn, idProblem, signInLookup, slugOf } from '@pareto/parking/contract';
import { fileRoutes, serveFile } from './routes/files.js';
import { receptionRoutes } from './routes/reception.js';
import { memoryBlobs } from './files/blobs.js';
import { AUDIT_STREAMS, AuditLog } from './audit.js';
import type { AuditEvent } from '@pareto/parking/contract';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileReasonRequired, hasOpenRequest, roundRunningAt, AUDIT_READS, AUDIT_REASON_HEADER, AUDIT_WRITES, DESK_VIEW_HEADER, reasonIn, reasonRequired, exportNeedsReason, settingsLockOf, SETUP_ROUTES, DESK_VIEW_TRY, FILE_READ, auditRead, auditRefusal, demoAuditHistory, actorOf, ownFileAllowed, readIsSync, routeAccess, type AuditActor, type AuditDraft, type AuditReadClass, type AuditExport, type AuditFile, type AuditSensitive } from '@pareto/parking/contract';
import type { DeskUser, Lang } from '@pareto/parking/types';
import { bytesHash, readFacts } from './auditReads.js';
import { auditRoutes } from './routes/audit.js';
import { surveyRoutes } from './routes/survey.js';

export const VERSION = '0.2.0';

/**
 * Perf A + C (10 Dec): reports, insights and exports, kept per query and viewer until something
 * they read changes (any collection but the desk's own notes, messages and outbox). A second view
 * or download of an unchanged state is instant; a crew confirmed or a booking made computes it again.
 */
const KEPT_ROUTES = new Set<RouteKey>([
  'GET /api/exports/report.pdf',
  'GET /api/exports/parking-costs.pdf',
  'GET /api/exports/climate.xlsx',
  'GET /api/exports/scope3.xlsx',
  'GET /api/exports/scope3-cat6.xlsx',
  'GET /api/exports/scope3.csv',
  'GET /api/exports/scope3',
  'GET /api/reports/climate',
  'GET /api/reports/fleet',
  'GET /api/modal-split',
  'GET /api/insights/:siteId',
  'GET /api/finance',
]);
/** Kept routes whose handler reads no viewer: one answer for every desk user (role filters still apply after), warmed at start (warm.ts). */
export const SHARED_ROUTES = new Set<RouteKey>(['GET /api/finance']);
/**
 * Cyprien 15 Dec: figures that one more answer or attribution barely moves. The last answer is shown at
 * once with its time (`computedAt`); after a change it is computed again in the background for the next
 * call; `?refresh=1` waits for a new one (the screens' Refresh link).
 */
export const STALE_ROUTES = new Set<RouteKey>(['GET /api/modal-split', 'GET /api/reports/climate', 'GET /api/insights/:siteId']);
const CHATTER: CollectionName[] = ['contacts', 'notifications', 'outbox', 'deskThread', 'deskNotes', 'addressAsks', 'messages', 'files', 'savedTrips', 'savedPareto', 'campaigns', 'roundHistory'];
/** The memo argument of a kept route (warm.ts fills the shared ones). */
export const routeMemoArg = (viewer: string, path: string, query: URLSearchParams): string => `${viewer}${path}?${query.toString()}`;
export const REPORT_DEPS = COLLECTIONS.filter((c) => !CHATTER.includes(c));

/** POST routes that only fetch and save (T9): not run in the write queue. */
const FETCH_ROUTES = new Set<RouteKey>(['POST /api/employees/:id/refresh', 'POST /api/employees/refresh']);

export interface ParkingApi {
  app: Hono;
  service: Service;
  store: Store;
}

export interface AppOptions extends Partial<ServiceOptions> {
  /** A2: HMAC key of the nightly audit seals (PARKING_AUDIT_KEY); absent = a demo key, marked as such. */
  auditKey?: string;
  /** Tests: the server clock of audit lines. */
  auditClock?: () => Date;
  /** A6: an empty audit log gets the demo's few weeks of history (server.ts; tests leave it off). */
  auditHistory?: boolean;
  /** W4: an empty audit log gets the lines a world run saved (audit.json or .json.gz, chained and hashed as written). */
  startAudit?: string;
  /** false: no background data jobs (the export worker's copy must not write on its own). */
  background?: boolean;
  /** Perf E: these routes are answered elsewhere (server.ts: a worker thread). */
  offload?: { routes: ReadonlySet<RouteKey>; run(req: Request): Promise<Response> };
  /**
   * Production mode (split of 14 Dec 2026): password sign-in and session cookie in front of the routes,
   * no demo route (production.ts). Absent = the demo API (X-Demo-User, clock, reset, demo companies).
   */
  auth?: AuthKit;
  /** Production: the clock follows real time (a tick a minute runs what is due); POST /api/demo/clock is gone. */
  realClock?: boolean;
  /** Production: an empty store starts as this blank company with no desk user (bootstrap adds one), not the demo seed. */
  blank?: { name: string; id: string };
  /** Usage statistics (STATS.md): the Umami site the apps count for, told them in GET /api/health. */
  stats?: { website: string; send: string };
  /**
   * GET /api/health/services (STATS.md, status page): more things to ask besides the store, e.g. `live`
   * (the PathWorks API). Each throws when down, or answers 'off' / 'starting'; absent = `off`.
   */
  healthChecks?: Record<string, (() => Promise<unknown>) | null>;
  /**
   * Lines shown on the same page that do not make Pendular "down" (no 503, `ok` unchanged): services
   * outside this server that only a part of the screens needs, e.g. swisstopo's address search.
   */
  infoChecks?: Record<string, (() => Promise<unknown>) | null>;
}

/** One line of GET /api/health/services. */
export interface ServiceHealth {
  /** starting: being prepared after a start (e.g. a file still being read); not a failure. */
  status: 'up' | 'down' | 'off' | 'starting';
  ms?: number;
  error?: string;
}

/** Asks each check at most every 15 s (the status page reads the address for several lines). */
function servicesHealth(checks: Record<string, (() => Promise<unknown>) | null>, info: Record<string, (() => Promise<unknown>) | null> = {}, timeoutMs = 5000): () => Promise<{ ok: boolean; at: string; services: Record<string, ServiceHealth> }> {
  let last: { at: number; answer: Promise<{ ok: boolean; at: string; services: Record<string, ServiceHealth> }> } | null = null;
  const one = async (f: (() => Promise<unknown>) | null): Promise<ServiceHealth> => {
    if (!f) return { status: 'off' };
    const t0 = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const said = await Promise.race([f(), new Promise((_, no) => (timer = setTimeout(() => no(new Error('timeout')), timeoutMs)))]);
      if (said === 'off' || said === 'starting') return { status: said };
      return { status: 'up', ms: Date.now() - t0 };
    } catch (err) {
      // Only a short word: the page is public.
      const msg = err instanceof Error ? err.message : String(err);
      return { status: 'down', ms: Date.now() - t0, error: msg === 'timeout' ? 'timeout' : 'failed' };
    } finally {
      clearTimeout(timer);
    }
  };
  return () => {
    if (last && Date.now() - last.at < 15_000) return last.answer;
    const answer = (async () => {
      const all = { ...checks, ...info };
      const names = Object.keys(all);
      const results = await Promise.all(names.map((n) => one(all[n]!)));
      const services = Object.fromEntries(names.map((n, i) => [n, results[i]!]));
      // Only this server's own parts decide ok (and 503): an outage elsewhere is a line, not Pendular down.
      const ok = names.every((n, i) => n in info || results[i]!.status !== 'down');
      return { ok, at: new Date().toISOString().slice(0, 19) + 'Z', services };
    })();
    last = { at: Date.now(), answer };
    return answer;
  };
}

/** Real time as the clock takes it (seconds, UTC). */
export const realNow = (ms = Date.now()) => `${new Date(ms).toISOString().slice(0, 19)}Z`;

function dataSource(fx: Fixtures): Health['dataSource'] {
  const s = [fx.company.source, fx.employees.source, fx.commutes.source];
  return s.every((x) => x === 'synthetic') ? 'synthetic' : s.every((x) => x === 'recorded') ? 'recorded' : 'mixed';
}

/** The memory API, seeded and ready. */
export function createApp(fixtures: Fixtures, opts: AppOptions = {}): Hono {
  return build(fixtures, opts, null).app;
}

/** ST10b: PARKING_TEST_EXTERNAL=1 runs the API the way a SQL store does (nothing preloaded), on a memory copy. */
const testExternal = () => globalThis.process?.env?.PARKING_TEST_EXTERNAL === '1';
const defaultStore = (): Store => (testExternal() ? backedStore() : memoryStore());

/** The API on a store: loads what the store saved, or seeds it. */
export async function openApp(fixtures: Fixtures, opts: AppOptions = {}): Promise<ParkingApi> {
  const store = opts.store ?? defaultStore();
  const saved = await store.load();
  const api = build(fixtures, { ...opts, store }, saved ? new Db(saved) : null);
  // ST10b: a saved state leaves the external collections in the store, read when a request needs them.
  if (saved && store.source && store.externals) api.service.db.attach(store.source, store.externals, false);
  // ST10c: the values kept per month in the store (a saved state only: a new one starts without).
  if (saved) await api.service.loadKept();
  if (!saved && opts.blank) {
    const blank = blankSnapshot(api.service, opts.blank.name, opts.blank.id, '\u0000none');
    if (opts.realClock) blank.meta.now = realNow();
    api.service.db = new Db(blank);
    api.service.db.commit();
  }
  if (!saved) await store.replace(api.service.db.snapshot());
  if (opts.startAudit) {
    const company = api.service.db.meta.company.id;
    const empty = (await Promise.all(AUDIT_STREAMS.map((st) => store.audit.lines(company, st, 1, 1)))).every((l) => !l.length);
    if (empty) {
      const raw = readFileSync(opts.startAudit);
      const lines = (JSON.parse((opts.startAudit.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8')) as AuditEvent[]).filter((l) => l.company === company);
      for (let i = 0; i < lines.length; i += 5000) await store.audit.append(lines.slice(i, i + 5000));
      // Lines written beside the log: a tail it may have read already no longer holds.
      api.service.auditLog?.forget();
    }
  } else if (opts.auditHistory) {
    const meta = api.service.db.meta;
    if (fixtures.company.company.id === meta.company.id) {
      await api.service.auditLog!.importHistory(meta.company.id, demoAuditHistory({ company: fixtures.company, seed: fixtures.seed, until: new Date(api.service.now).toISOString() }));
    }
  }
  api.service.db.commit();
  return api;
}

function build(fixtures: Fixtures, opts: AppOptions, db: Db | null): ParkingApi {
  const store = opts.store ?? defaultStore();
  const svc = new Service(fixtures, { store, geocoder: opts.geocoder ?? recordedGeocoder(fixtures), commutes: opts.commutes ?? recordedCommutes(fixtures), files: opts.files ?? memoryBlobs(), ...(opts.businessTrips ? { businessTrips: opts.businessTrips } : {}), ...(opts.placeSuggest ? { placeSuggest: opts.placeSuggest } : {}), ...(opts.startState ? { startState: opts.startState } : {}) }, db ?? undefined);
  svc.db.commit();
  // ST10b test mode: the store gets the seed now (createApp does not wait for replace), and each request drops what it loaded.
  if (store.replaceNow && !db) store.replaceNow(svc.db.snapshot());
  if (testExternal()) svc.cacheBytes = 0;
  const auditLog = new AuditLog(store.audit, {
    ...(opts.auditKey ? { sealKey: opts.auditKey } : {}),
    ...(opts.auditClock ? { clock: opts.auditClock } : {}),
    // A5: the alert rules read the settings, the desk users and the rounds as they are now.
    alertCtx: () =>
      // Yearly and monthly rounds only (daily rounds never count), read once (ST10b: before the write is kept;
      // withData loads them, also for a batch of reads kept in the background).
      svc.withData(() => {
        const rounds = svc.roundsNotDaily();
        return { config: svc.config, deskUsers: svc.db.meta.deskUsers, roundRunning: (at) => roundRunningAt(rounds, at) };
      }),
  });
  svc.auditLog = auditLog;
  const company = () => svc.db.meta.company.id;
  /** Lines that go with no write (a refusal, a reset): a failure to keep them is reported, never hides the answer. */
  const logAlone = async (drafts: AuditDraft[]) => {
    try {
      await auditLog.appendAlone(company(), drafts);
    } catch (err) {
      passMiss(err);
      console.error('audit: could not keep', drafts.map((d) => d.action).join(', '), err);
    }
  };
  const whoOrAnon = (header: string | undefined): Who => {
    try {
      return svc.who(header);
    } catch (err) {
      passMiss(err);
      return { kind: 'anonymous' };
    }
  };
  const handlers: Handlers = { ...stubRoutes, ...setupRoutes, ...deskRoutes, ...roundRoutes, ...employeeRoutes, ...reportRoutes, ...meRoutes, ...fileRoutes, ...messageRoutes, ...onboardingRoutes, ...notificationRoutes, ...closureRoutes, ...peopleRoutes, ...contactRoutes, ...payrollRoutes, ...grantRoutes, ...receptionRoutes, ...threadRoutes, ...noteRoutes, ...travelRoutes, ...fleetRoutes, ...fleetReportRoutes, ...climateRoutes, ...claimRoutes, ...tripRoutes, ...auditRoutes, ...correctionRoutes, ...surveyRoutes, ...listExportRoutes };
  /**
   * A3: "Open their app" sends the desk user looking (X-Demo-View-By). They must exist and see
   * people; the app is read only (any write is refused); their reads are logged as theirs.
   */
  const viewerOf = (c: Context, who: Who): DeskUser | undefined => {
    const by = c.req.header(DESK_VIEW_HEADER);
    if (!by) return undefined;
    const user = svc.db.meta.deskUsers.find((u) => u.id === by);
    if (!user) throw new HttpError(401, 'unknownUser', `${DESK_VIEW_HEADER} names no desk user: ${by}`);
    if (who.kind !== 'employee') throw new HttpError(400, 'badRequest', `${DESK_VIEW_HEADER} goes with an employee in ${DEMO_USER_HEADER}`);
    if (!routeAccess(user.role, 'GET /api/desk/people/:id/app').ok) throw new HttpError(403, 'notForRole', `Not for the ${user.role} role: people`);
    return user;
  };
  /** A3: in the desk view a write is refused, except a search that is tried and not kept (DESK_VIEW_TRY). */
  const refuseDeskWrite = (route: { key: RouteKey; method: string }) => {
    if (route.method !== 'GET' && !AUDIT_READS[route.key] && !DESK_VIEW_TRY.has(route.key)) throw new HttpError(403, 'deskView', "Read-only desk view: the desk changes nothing in a person's app");
  };
  /** Q11: the reason header, decoded and trimmed (a bad encoding reads as none). */
  const auditReasonOf = (h: string | undefined): string | undefined => {
    if (!h) return undefined;
    try {
      const s = decodeURIComponent(h).trim();
      return s ? s.slice(0, 2000) : undefined;
    } catch {
      return undefined;
    }
  };
  const deskActor = (u: DeskUser): AuditActor => ({ kind: 'desk', id: u.id, role: u.role });
  /**
   * A3: the access line of a read: sensitive data and files are kept before the answer leaves
   * (no line, no data: 503); the rest in batches.
   */
  const logRead = async (i: { route: RouteKey; who: Who; viewer?: DeskUser; params: Record<string, string>; query: URLSearchParams; out: unknown; file?: AuditFile; cls?: AuditReadClass; reason?: string }) => {
    const cls = i.cls ?? AUDIT_READS[i.route] ?? null;
    if (!cls) return;
    const facts = readFacts(i.out);
    const actor = i.viewer ? deskActor(i.viewer) : actorOf(i.who);
    const query = Object.fromEntries([...i.query.entries()].filter(([k]) => k !== 'as'));
    const draft = auditRead(
      {
        at: auditLog.now(),
        company: company(),
        actor,
        route: i.route,
        params: i.params,
        ...(Object.keys(query).length ? { query } : {}),
        ...(facts.count !== undefined ? { count: facts.count } : {}),
        people: facts.people,
        sensitive: facts.sensitive,
        ...(i.file ? { file: i.file } : {}),
        ...(i.viewer && i.who.kind === 'employee' ? { viewAs: i.who.employee.id } : {}),
        ...(i.reason ? { reason: i.reason } : {}),
      },
      cls,
    );
    if (!draft) return;
    const line = { ...draft, appAt: svc.now };
    if (readIsSync(cls) || facts.sensitive.length) {
      try {
        await auditLog.appendAlone(company(), [line]);
      } catch (err) {
        passMiss(err);
        console.error('audit: sensitive read not kept, answer withheld', err);
        throw new HttpError(503, 'auditUnavailable', 'The audit log cannot keep this read now; try again');
      }
    } else auditLog.queue(company(), line);
  };
  const app = new Hono();

  // One write at a time, so each request's changes reach the store whole and in order.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };

  const fail = (c: Context, err: unknown) => {
    if (err instanceof HttpError) return c.json({ error: err.code, message: err.message }, err.status as 400);
    console.error(err);
    return c.json({ error: 'internal', message: err instanceof Error ? err.message : String(err) }, 500);
  };

  app.get('/api/health', (c) => c.json({ ok: true, service: 'parking-api', version: VERSION, store: store.kind, dataSource: dataSource(fixtures), mode: opts.auth ? 'production' : 'demo', ...(opts.auth ? { signIn: { password: opts.auth.passwordLogin, ...(opts.auth.sso ? { sso: opts.auth.sso.label, ...(opts.auth.sso.domains.length ? { ssoDomains: opts.auth.sso.domains } : {}) } : {}) } } : {}), ...(opts.stats ? { stats: opts.stats } : {}) } satisfies Health));
  // Status page (STATS.md; outside the contract, the screens never call it): the database and the live
  // sources, up or down and how fast. 503 when one is down. Public, like /api/health: no detail beyond a word.
  const services = servicesHealth({ store: store.ping ? () => store.ping!() : async () => undefined, ...(opts.healthChecks ?? {}) }, opts.infoChecks ?? {});
  app.get('/api/health/services', async (c) => {
    const h = await services();
    return c.json({ ...h, mode: opts.auth ? 'production' : 'demo', store: store.kind }, h.ok ? 200 : 503);
  });
  app.post('/api/demo/reset', (c) =>
    serial(async () => {
      const who = whoOrAnon(c.req.header(DEMO_USER_HEADER));
      svc.reset();
      await store.replace(svc.db.snapshot());
      // A1: the log outlives the reset; the reset is a line of it.
      await logAlone([auditLog.demoEvent({ company: company(), appAt: svc.now, who, action: 'demo.reset', route: 'POST /api/demo/reset' })]);
      return c.json({ ok: true as const });
    }),
  );

  // S1/S1b (organic usage simulation, demo only, outside the contract: the screens never call them).
  // Save the state under a name, list, restore one, or load a start state from the seed.
  const simBody = async (c: Context): Promise<Record<string, unknown>> => {
    try {
      return JSON.parse((await c.req.text()) || '{}') as Record<string, unknown>;
    } catch {
      throw new HttpError(400, 'badRequest', 'The body is not valid JSON');
    }
  };
  app.get('/api/demo/snapshots', (c) => c.json(listSnapshots()));
  app.post('/api/demo/snapshot', (c) =>
    serial(async () => {
      try {
        const name = (await simBody(c)).name;
        return c.json(await svc.withData(() => saveSnapshot(svc, name)));
      } catch (err) {
        return fail(c, err);
      }
    }),
  );
  app.post('/api/demo/restore', (c) =>
    serial(async () => {
      try {
        const who = whoOrAnon(c.req.header(DEMO_USER_HEADER));
        const name = (await simBody(c)).name;
        // (One withData: the new state goes to the store before anything is dropped from memory.)
        const out = await svc.withData(async () => {
          const o = restoreSnapshot(svc, name);
          await store.replace(svc.db.snapshot());
          return o;
        });
        await logAlone([auditLog.demoEvent({ company: company(), appAt: svc.now, who, action: 'demo.restore', reason: out.name })]);
        return c.json(out);
      } catch (err) {
        return fail(c, err);
      }
    }),
  );
  app.post('/api/demo/scenario', (c) =>
    serial(async () => {
      try {
        const who = whoOrAnon(c.req.header(DEMO_USER_HEADER));
        const name = (await simBody(c)).name;
        const out = await svc.withData(async () => {
          const o = applyScenario(svc, name);
          await store.replace(svc.db.snapshot());
          return o;
        }, () => svc.db.rollback());
        await logAlone([auditLog.demoEvent({ company: company(), appAt: svc.now, who, action: 'demo.scenario', reason: out.name })]);
        return c.json(out);
      } catch (err) {
        return fail(c, err);
      }
    }),
  );

  // T16: start onboarding from an empty company (demo only; POST /api/demo/reset goes back to the seed).
  // S1: e-mail sign-in (demo: no password); the page's simulated company sign-in ends here too.
  // Kept in the security stream of the audit log: auth.signIn, or auth.signInFailed for an unknown address.
  app.post('/api/demo/sign-in', async (c) => {
    try {
      let body: { email?: unknown; method?: unknown } = {};
      try {
        body = JSON.parse((await c.req.text()) || '{}');
      } catch {
        throw new HttpError(400, 'badRequest', 'The body is not valid JSON');
      }
      if (typeof body.email !== 'string' || !body.email.trim()) throw new HttpError(400, 'badRequest', 'email is required');
      const method = body.method === 'sso' ? 'sso' : 'demo';
      const email = body.email;
      const found = await svc.withData(() => signInLookup(email, { company: svc.db.meta.company, deskUsers: svc.db.meta.deskUsers, employees: svc.db.all('employees'), today: svc.today(), nameOf: (e) => svc.nameOf(e) }));
      const actor: AuditActor = !found ? { kind: 'anonymous', id: 'anonymous' } : found.kind === 'desk' ? { kind: 'desk', id: found.user, role: svc.db.meta.deskUsers.find((u) => u.id === found.user)!.role } : { kind: 'employee', id: found.user };
      await logAlone([{ ...auditSignIn({ at: auditLog.now(), company: company(), actor, what: found ? 'signIn' : 'signInFailed', method }), appAt: svc.now }]);
      if (!found) throw new HttpError(404, 'unknownEmail', 'No account with this address');
      return c.json(found);
    } catch (err) {
      return fail(c, err);
    }
  });
  // Production sign-in lives in production.ts; the demo API answers these as not here.
  app.post('/api/auth/login', (c) => c.json({ error: 'noRoute', message: 'Demo: no password sign-in' }, 404));
  app.post('/api/auth/set-password', (c) => c.json({ error: 'noRoute', message: 'Demo: no password sign-in' }, 404));
  app.post('/api/auth/logout', (c) => c.json({ ok: true as const }));
  app.post('/api/demo/sign-out', async (c) => {
    const who = whoOrAnon(c.req.header(DEMO_USER_HEADER));
    if (who.kind !== 'anonymous') await logAlone([{ ...auditSignIn({ at: auditLog.now(), company: company(), actor: actorOf(who), what: 'signOut', method: 'demo' }), appAt: svc.now }]);
    return c.json({ ok: true as const });
  });
  app.post('/api/demo/blank', (c) =>
    serial(async () => {
      try {
        const by = svc.deskWrite(svc.who(c.req.header(DEMO_USER_HEADER)), 'onboarding');
        let body: { name?: unknown; id?: unknown; lang?: unknown } = {};
        try {
          body = JSON.parse((await c.req.text()) || '{}');
        } catch {
          throw new HttpError(400, 'badRequest', 'The body is not valid JSON');
        }
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name) throw new HttpError(400, 'badRequest', 'name is required');
        const id = typeof body.id === 'string' && body.id ? body.id : slugOf(name, 'company');
        const bad = idProblem(id, () => false);
        if (bad) throw new HttpError(400, 'badRequest', bad);
        const was = whoOrAnon(c.req.header(DEMO_USER_HEADER));
        await logAlone([auditLog.demoEvent({ company: company(), appAt: svc.now, who: was, action: 'demo.blank', route: 'POST /api/demo/blank' })]);
        svc.db = new Db(blankSnapshot(svc, name, id, by, typeof body.lang === 'string' ? (body.lang as Lang) : undefined));
        svc.db.commit();
        await store.replace(svc.db.snapshot());
        return c.json({ ok: true as const });
      } catch (err) {
        return fail(c, err);
      }
    }),
  );

  // Saves from routes that do not hold the write queue (GETs, refresh): one short transaction each.
  // A1: a save made for a user's call (a refresh, a GET keeping a live answer) is theirs; else the data jobs'.
  const saveAs = (src?: { who: Who; route: RouteKey }): Saver => (writes) =>
    serial(() => svc.withData(async () => {
      svc.db.begin();
      try {
        writes();
        svc.settleGrants();
        if (svc.db.hasChanges()) {
          const draft = auditLog.forSave({ company: company(), appAt: svc.now, changes: svc.db.auditChanges(), metaBefore: svc.db.metaAtBegin(), metaAfter: JSON.parse(JSON.stringify(svc.db.meta)) as Record<string, unknown>, ...(src ?? { job: 'dataJobs' as const }) });
          const lines = draft ? await auditLog.chain(company(), [draft]) : [];
          await store.apply({ ...svc.db.pendingChanges(), audit: lines });
          auditLog.committed(lines);
        }
        svc.db.commit();
      } catch (err) {
        svc.db.rollback();
        throw err;
      }
    }));
  const serialSave: Saver = saveAs();
  const directSave: Saver = async (writes) => writes();
  // Cyprien 10 Dec: addresses, commutes and trips after an upload, in background jobs.
  svc.dataJobs = new DataJobs(svc, serialSave);
  if (opts.background !== false) svc.dataJobs.kick();
  else svc.dataJobs.kick = () => {};
  // T11: a proof file's bytes, outside the JSON contract. Desk or owner only; the demo identity
  // comes from X-Demo-User, or ?as= so a plain link (new tab) works too.
  app.get('/api/files/:id', async (c) => {
    try {
      const userId = c.req.header(DEMO_USER_HEADER) ?? c.req.query('as');
      // ST10b (review of PR 231): outside the route runner, so withData loads the people and requests read here.
      const f = await svc.withData(() => serveFile(svc, userId, c.req.param('id')));
      // A3: a proof opened by the desk (certificates are health data): kept before the bytes go out.
      const opener = await svc.withData(() => whoOrAnon(userId));
      // A5 (Q11): a proof of a person the desk is not working on (no open request) needs a reason.
      const fileReason = auditReasonOf(c.req.header(AUDIT_REASON_HEADER)) ?? (c.req.query('reason')?.trim().slice(0, 2000) || undefined);
      if (opener.kind === 'desk' && f.employeeId && !fileReason && fileReasonRequired(FILE_READ.sensitive ?? [], await svc.withData(() => hasOpenRequest(svc.requestsOf(f.employeeId!), f.employeeId!)))) {
        throw new HttpError(400, 'reasonRequired', 'Say why: this person has no open request');
      }
      if (opener.kind === 'desk') {
        const line: AuditDraft = {
          at: auditLog.now(),
          appAt: svc.now,
          company: company(),
          stream: 'access',
          actor: actorOf(opener),
          action: 'file.open',
          category: 'access',
          outcome: 'ok',
          source: { app: 'desk' },
          subjects: [{ kind: 'file', id: c.req.param('id'), ...(f.employeeId ? { employeeId: f.employeeId } : {}) }, ...(f.employeeId ? [{ kind: 'person' as const, id: f.employeeId, employeeId: f.employeeId }] : [])],
          sensitive: (FILE_READ.sensitive ?? []) as AuditSensitive[],
          file: { name: f.fileName, sha256: await bytesHash(f.bytes) },
          ...(fileReason ? { why: { reason: fileReason } } : {}),
        };
        try {
          await auditLog.appendAlone(company(), [line]);
        } catch (err) {
          passMiss(err);
          throw new HttpError(503, 'auditUnavailable', 'The audit log cannot keep this read now; try again');
        }
      }
      const name = f.fileName.replace(/["\\\r\n]/g, '_');
      return c.body(f.bytes as Uint8Array<ArrayBuffer>, 200, {
        'content-type': f.mimeType,
        'content-length': String(f.bytes.length),
        'content-disposition': `${c.req.query('download') ? 'attachment' : 'inline'}; filename="${name.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
      });
    } catch (err) {
      return fail(c, err);
    }
  });

  for (const route of ROUTES) {
    const fn = handlers[route.key] as ((c: Call<RouteKey>) => unknown) | undefined;
    if (!fn) continue;
    // Refresh routes wait on live services for seconds: they run like GETs and save through serialSave.
    const write = route.method !== 'GET' && !FETCH_ROUTES.has(route.key);
    const offload = opts.offload?.routes.has(route.key) ? opts.offload : undefined;
    app.on(route.method, route.path, async (c) => {
      if (offload) {
        // Roles are checked again in the worker, on the same state. A3: the audit line is kept
        // here, in the main thread's log (the worker's copy keeps none): refusal or export.
        let caller: Who = { kind: 'anonymous' };
        try {
          const who = svc.who(c.req.header(DEMO_USER_HEADER));
          caller = who;
          svc.roleAllows(who, route.key);
          const viewer = viewerOf(c, who);
          if (viewer) {
            caller = { kind: 'desk', user: viewer };
            refuseDeskWrite(route);
          }
          // R2 (C-04): a file that leaves the tool says why, as on the main thread.
          const offReason = auditReasonOf(c.req.header(AUDIT_REASON_HEADER));
          if (who.kind === 'desk' && !viewer && reasonRequired(route.key, undefined) && !offReason) throw new HttpError(400, 'reasonRequired', 'Say why: this export needs a reason');
          const res = await offload.run(c.req.raw);
          if (res.ok && AUDIT_READS[route.key]) {
            const bytes = new Uint8Array(await res.clone().arrayBuffer());
            const json = (res.headers.get('content-type') ?? '').includes('json');
            const out = json ? (JSON.parse(new TextDecoder().decode(bytes)) as unknown) : null;
            const file = json ? undefined : { name: /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? route.path.split('/').pop()!, sha256: await bytesHash(bytes) };
            await logRead({ route: route.key, who, ...(viewer ? { viewer } : {}), params: c.req.param() as Record<string, string>, query: new URL(c.req.url).searchParams, out, ...(file ? { file } : {}), ...(offReason ? { reason: offReason } : {}) });
          }
          return res;
        } catch (err) {
          if (err instanceof HttpError && (err.status === 401 || err.status === 403)) {
            await logAlone([{ ...auditRefusal({ at: auditLog.now(), company: company(), actor: actorOf(caller), route: route.key, params: c.req.param() as Record<string, string>, status: err.status, code: err.code }), appAt: svc.now }]);
          }
          return fail(c, err);
        }
      }
      let body: unknown;
      if (route.method !== 'GET') {
        const text = await c.req.text();
        try {
          body = text ? JSON.parse(text) : undefined;
        } catch {
          return c.json({ error: 'badRequest', message: 'The body is not valid JSON' }, 400);
        }
      }
      const exec = async () => {
        if (write) svc.db.begin();
        let caller: Who = { kind: 'anonymous' };
        try {
          const who = svc.who(c.req.header(DEMO_USER_HEADER));
          caller = who;
          svc.roleAllows(who, route.key);
          // A3: the desk looking at a person's app reads only, and the reads are the desk user's.
          const viewer = viewerOf(c, who);
          if (viewer) {
            // The refusal of a write goes on the log as the desk user's, not the employee's.
            caller = { kind: 'desk', user: viewer };
            refuseDeskWrite(route);
          }
          // A trip search in the desk view runs but keeps nothing: the desk sees the options, the person's data stays as it was.
          const tryOnly = !!viewer && write && DESK_VIEW_TRY.has(route.key);
          // Company modules: a switched-off module refuses its writes (fleet, travel expenses, carpool).
          const off = moduleRefusal(route.key, body, modulesOf(svc.config), (id) => svc.db.get('offers', id));
          if (off) throw new HttpError(off.status, off.code, off.message);
          // Q11: refusals, overrides, ending a grant, settings and roles say why (body or X-Audit-Reason).
          const lock = settingsLockOf(svc.db.meta.company, svc.roundsForLock());
          const settingsOpen = lock.state === 'open';
          // Open settings: each change carries the reason they were opened with.
          const headerReason = auditReasonOf(c.req.header(AUDIT_REASON_HEADER)) ?? (settingsOpen && SETUP_ROUTES.has(route.key) ? lock.reason : undefined);
          if (who.kind === 'desk' && reasonRequired(route.key, body, { settingsOpen }) && !reasonIn(body) && !headerReason) throw new HttpError(400, 'reasonRequired', 'Say why: this change needs a reason');
          const params = c.req.param() as Record<string, string>;
          const call = () => fn({ svc, who, params: params as never, query: new URL(c.req.url).searchParams, body: body as never, save: write ? directSave : saveAs({ who, route: route.key }) });
          const kept = !write && KEPT_ROUTES.has(route.key);
          let out: unknown;
          if (kept) {
            // Per viewer: roles see different things (the viewer reads no people), sites too.
            const viewer = who.kind === 'desk' ? who.user.id : who.kind === 'employee' ? who.employee.id : 'anonymous';
            const u = new URL(c.req.url);
            const refresh = u.searchParams.has('refresh');
            u.searchParams.delete('refresh');
            // The same figures for every desk user who may read them (the handlers read no viewer): one answer, warmed at start (warm.ts).
            if (STALE_ROUTES.has(route.key)) {
              svc.deskRead(who);
              out = await svc.stale(staleKey(route.key, u.pathname, u.searchParams), REPORT_DEPS, refresh, call, () => svc.withData(call));
            }
            else {
              const shared = SHARED_ROUTES.has(route.key);
              if (shared) svc.deskRead(who);
              // Finance without a month is this month (the handler's default): the same answer as ?month=.
              if (route.key === 'GET /api/finance' && !u.searchParams.has('month') && !u.searchParams.has('year')) u.searchParams.set('month', svc.today().slice(0, 7));
              const p = svc.memo(`route:${route.key}`, REPORT_DEPS, routeMemoArg(shared ? 'desk' : viewer, u.pathname, u.searchParams), () => Promise.resolve(call()));
              try {
                out = await p;
              } catch (err) {
                svc.forget(`route:${route.key}`);
                throw err;
              }
            }
          } else out = await call();
          // If the store refuses, the catch below puts memory back to what the store holds.
          // Only a write route owns the pending changes: a GET must not flush or undo a write in progress.
          if (tryOnly) svc.db.rollback();
          else if (write) {
            // A1: what the route itself changed, then each follow-up step on top of it.
            const routeChanges = svc.db.auditChanges();
            const metaAfter = JSON.parse(JSON.stringify(svc.db.meta)) as Record<string, unknown>;
            // P5: news and e-mails for what this write decided, campaign steps due, digests.
            afterWrite(svc, who);
            const afterNotify = svc.db.auditChanges();
            // Grant model: the requests and bookings this write changed get their grants.
            svc.settleGrants();
            const afterSettle = svc.db.auditChanges();
            let toLog: AuditDraft[] = [];
            if (AUDIT_WRITES[route.key]) {
              const drafts = auditLog.forWrite({ company: company(), appAt: svc.now, route: route.key, params, body, who, steps: { route: routeChanges, afterWrite: afterNotify, settle: afterSettle }, metaBefore: svc.db.metaAtBegin(), metaAfter, ...(headerReason ? { reason: headerReason } : {}) });
              // Q10 (four eyes): a desk user does not decide on their own file.
              if (who.kind === 'desk' && !ownFileAllowed(route.key, who.user, drafts.parent.subjects)) throw new HttpError(403, 'ownFile', 'This is your own file: another desk user decides it');
              toLog = [drafts.parent, ...drafts.followUps];
            } else if (afterSettle.length) {
              // A POST that only reads (a what-if, a preview, a check) changed something after all: still kept.
              const d = auditLog.forSave({ company: company(), appAt: svc.now, changes: afterSettle, who, route: route.key, metaBefore: svc.db.metaAtBegin(), metaAfter });
              if (d) toLog = [d];
            }
            const lines = await auditLog.chain(company(), toLog);
            await store.apply({ ...svc.db.pendingChanges(), audit: lines });
            auditLog.committed(lines);
            svc.db.commit();
            // An upload queued addresses: the background jobs start once it is saved.
            svc.dataJobs?.kick();
          }
          // ST10b: from here the write is kept: what is left (audit read, answer) loads and runs again on its own.
          const finish = async () => {
          // A3: reads of people, sensitive data and exports (POSTs that only read included).
          if (AUDIT_READS[route.key] || tryOnly) {
            const isFile = route.path.endsWith('.csv') || !!binaryType(route.path);
            let file: AuditFile | undefined = isFile ? { name: route.path.split('/').pop()!, sha256: await bytesHash(route.path.endsWith('.csv') ? String(out) : (out as Uint8Array)) } : undefined;
            // A4: an export of the log names the file, its size and the people in it, not each person.
            const auditExport = route.key === 'POST /api/audit/export' ? (out as AuditExport) : null;
            if (auditExport) {
              const people = new Set(auditExport.lines.flatMap((l) => l.subjects.map((x) => x.employeeId).filter(Boolean)));
              file = { name: auditExport.fileName, sha256: await bytesHash(auditExport.lines.map((l) => JSON.stringify(l)).join('\n')), rows: auditExport.lines.length, people: people.size };
            }
            const reason = auditExport ? (body as { reason?: string } | undefined)?.reason : AUDIT_READS[route.key]?.export ? headerReason : undefined;
            await logRead({ route: route.key, who, ...(viewer ? { viewer } : {}), params, query: new URL(c.req.url).searchParams, out: isFile || auditExport ? null : out, ...(file ? { file } : {}), ...(tryOnly ? { cls: {} } : {}), ...(reason ? { reason } : {}) });
          }
          if (route.path.endsWith('.csv')) return c.body(String(out), 200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${route.path.split('/').pop()}"` });
          const bin = binaryType(route.path);
          if (bin) {
            // File name: the route's, with the query values ("scope3-2026.xlsx").
            const [base, ext] = route.path.split('/').pop()!.split('.') as [string, string];
            const tag = [...new URL(c.req.url).searchParams.values()].filter((v) => /^[\w-]{1,40}$/.test(v)).join('-');
            return c.body(out as Uint8Array<ArrayBuffer>, 200, { 'content-type': bin, 'content-disposition': `attachment; filename="${tag ? `${base}-${tag}` : base}.${ext}"` });
          }
          // T14: an employee never sees which desk user did something, nor the desk's task card.
          // (Their own desk account, on the session route, is theirs to see.)
          if (who.kind === 'employee' && !route.path.startsWith('/api/demo/') && route.key !== 'GET /api/auth/session') return c.json(forEmployee(out ?? null, new Set(svc.db.meta.deskUsers.map((u) => u.id))));
          // Q4: the viewer role reads report totals, never a list of employees.
          if (who.kind === 'desk' && who.user.role === 'viewer') return c.json(forViewer(out ?? null));
          // Fleet manager and other roles: only what the role may see of people (search, person card, staff list).
          if (who.kind === 'desk') return c.json(forRole(who.user.role, route.key, out ?? null));
          return c.json(out ?? null);
          };
          return await svc.withData(finish);
        } catch (err) {
          // A failed request leaves no half change behind, in memory or in the store.
          if (write) svc.db.rollback();
          // ST10b: something it read was not loaded: withData loads it and runs the request again.
          if (err instanceof Miss) throw err;
          // A1: a refusal (who may not, or their own file) goes on the security chain.
          if (err instanceof HttpError && (err.status === 401 || err.status === 403)) {
            await logAlone([{ ...auditRefusal({ at: auditLog.now(), company: company(), actor: actorOf(caller), route: route.key, params: c.req.param() as Record<string, string>, status: err.status, code: err.code }), appAt: svc.now }]);
          }
          return fail(c, err);
        }
      };
      const run = () => ((svc.route = route.key), svc.withData(exec));
      return write ? serial(run) : run();
    });
  }

  app.all('/api/*', (c) => c.json({ error: 'noRoute', message: `${c.req.method} ${new URL(c.req.url).pathname} is not in the contract` }, 404));

  if (opts.realClock) {
    // Production: the clock is real time. A tick a minute runs what came due (rounds, moves, reminders),
    // saved as the clock job (the time itself is not a change the audit log keeps).
    const tick = () =>
      serial(() => svc.withData(async () => {
        svc.db.begin();
        try {
          await advanceClock(svc, realNow());
          afterWrite(svc, { kind: 'anonymous' });
          svc.settleGrants();
          const draft = auditLog.forSave({ company: company(), appAt: svc.now, changes: svc.db.auditChanges(), metaBefore: svc.db.metaAtBegin(), metaAfter: JSON.parse(JSON.stringify(svc.db.meta)) as Record<string, unknown>, job: 'clock' });
          const lines = draft ? await auditLog.chain(company(), [draft]) : [];
          await store.apply({ ...svc.db.pendingChanges(), audit: lines });
          auditLog.committed(lines);
          svc.db.commit();
        } catch (err) {
          svc.db.rollback();
          if (err instanceof Miss) throw err;
          console.error('clock tick', err);
        }
      }));
    if (opts.background !== false) {
      void tick();
      setInterval(() => void tick(), 60_000).unref();
    }
  }
  if (!opts.auth) return { app, service: svc, store };
  const gate = productionGate({
    inner: app,
    kit: opts.auth,
    svc,
    credentials: store.credentials,
    company,
    auditNow: () => auditLog.now(),
    log: logAlone,
    firstSetup: (i) =>
      serial(async () => {
        const snap = blankSnapshot(svc, i.companyName, i.companyId, '\u0000none', (['fr', 'en', 'de', 'it'] as Lang[]).includes(i.lang as Lang) ? (i.lang as Lang) : undefined);
        snap.meta.deskUsers = [i.deskUser];
        if (opts.realClock) snap.meta.now = realNow();
        svc.db = new Db(snap);
        svc.db.commit();
        await store.replace(svc.db.snapshot());
        await logAlone([{ at: auditLog.now(), appAt: svc.now, company: company(), stream: 'changes', actor: { kind: 'system', id: 'system:seed', job: 'seed' }, action: 'setup.bootstrap', category: 'system', outcome: 'ok', source: { app: 'api' }, subjects: [{ kind: 'deskUser', id: i.deskUser.id }] }]);
      }),
  });
  return { app: gate, service: svc, store };
}

/** Routes of the contract the API has no handler for (none, a test checks it). */
export function missingRoutes(): RouteKey[] {
  const handlers: Handlers = { ...stubRoutes, ...setupRoutes, ...deskRoutes, ...roundRoutes, ...employeeRoutes, ...reportRoutes, ...meRoutes, ...fileRoutes, ...messageRoutes, ...onboardingRoutes, ...notificationRoutes, ...closureRoutes, ...peopleRoutes, ...contactRoutes, ...payrollRoutes, ...grantRoutes, ...receptionRoutes, ...threadRoutes, ...noteRoutes, ...travelRoutes, ...fleetRoutes, ...fleetReportRoutes, ...climateRoutes, ...claimRoutes, ...tripRoutes, ...auditRoutes, ...correctionRoutes, ...surveyRoutes, ...listExportRoutes };
  return ROUTES.map((r) => r.key).filter((k) => !handlers[k] && k !== 'GET /api/health' && k !== 'POST /api/demo/reset' && k !== 'POST /api/demo/blank' && k !== 'POST /api/demo/sign-in' && k !== 'POST /api/demo/sign-out' && !k.startsWith('POST /api/auth/'));
}
