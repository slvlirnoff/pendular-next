/**
 * P1: desk search (M1) and the person page (M2, screen A13). The builders are shared with the
 * fixture API (`@pareto/parking/contract`, person.ts); this file only hands them the store.
 * "See their app" runs the employee's own /api/me routes as them, then the T14 privacy filter.
 */
import { DAY_OFFER_TYPES, searchKey, forEmployee, personDays, personHistory, personView, requestList, requestListQuery, search, type EmployeeAppView, type PersonSource } from '@pareto/parking/contract';
import type { Employee } from '@pareto/parking/types';
import { hectareZones, modulesOf, type ZoneLookup } from '@pareto/parking';
import type { Service, Who } from '../service.js';
import { gate } from './reports.js';
import { meRoutes } from './me.js';
import type { Call, Handlers } from './router.js';
import { passMiss, workKey } from '../state.js';

/** Zones by hectare per site, read once per demo data set (Prism's layer; the Commute card's fallback). */
const zoneCache = new WeakMap<object, Map<string, ZoneLookup | null>>();
async function loadZones(svc: Service, siteId: string): Promise<void> {
  let bySite = zoneCache.get(svc.fx);
  if (!bySite) zoneCache.set(svc.fx, (bySite = new Map()));
  if (bySite.has(siteId)) return;
  const file = await svc.fx.hectares(siteId).catch(() => null);
  bySite.set(siteId, file ? hectareZones(file) : null);
}

/**
 * ST10b: the source for one person's pages: their requests, grants, bookings and news only, the
 * rounds those requests name, and the requests of a round they wait in (for their place). Read from
 * the store per person instead of whole collections.
 */
export function personSourceFor(svc: Service, emp: string): PersonSource {
  const base = personSource(svc, true);
  const mine = svc.requestsOf(emp);
  const roundIds = [...new Set(mine.map((r) => r.roundId).filter((x): x is string => !!x))];
  const waitIn = [...new Set(mine.filter((r) => r.status === 'waitlisted' && r.roundId).map((r) => r.roundId!))];
  const others = waitIn.flatMap((id) => svc.db.by('requests', 'round', (r) => r.roundId).get(id) ?? []);
  const requests = [...new Map([...mine, ...others].map((r) => [r.id, r])).values()];
  return {
    ...base,
    requests,
    grants: svc.grantsOf(emp),
    bookings: svc.bookingsOf(emp),
    rounds: svc.db.getMany('rounds', roundIds),
    notifications: svc.db.by('notifications', 'employeeId', (n) => n.employeeId).get(emp) ?? [],
  };
}

export function personSource(svc: Service, lazy = false): PersonSource {
  const all = <K extends 'requests' | 'grants' | 'bookings' | 'rounds' | 'notifications'>(c: K) => (lazy ? ([] as never[]) : svc.db.all(c));
  return {
    parking: modulesOf(svc.config).parking,
    today: svc.today(),
    employees: svc.db.all('employees'),
    sites: svc.db.meta.sites,
    carParks: svc.db.all('carParks'),
    offerOf: (x) => (svc.db.get('offers', x.offerId) ? svc.offerOf(x) : undefined),
    requests: all('requests'),
    grants: all('grants'),
    bookings: all('bookings'),
    releases: svc.db.all('releases'),
    rounds: all('rounds'),
    messages: svc.db.all('messages'),
    contacts: svc.db.all('contacts'),
    deskThread: svc.db.all('deskThread'),
    incidents: svc.db.all('incidents'),
    notifications: all('notifications'),
    addressChanges: svc.db.all('addressChanges'),
    commuteOf: (e) => svc.commuteOf(e) ?? undefined,
    hectareZones: (siteId) => zoneCache.get(svc.fx)?.get(siteId) ?? undefined,
    ledger: (m) => svc.ledger(m),
    gate: (cp, date) => gate(svc, cp, date),
    quota: (e, month) => {
      const q = svc.quota(e.id, month);
      if (q.perMonth === null) return undefined;
      // U10: the granted days, as the payroll counts them (granted or no-show, not visitor days).
      const charged = Math.min(q.used, svc.bookingsOf(e.id).filter((b) => !b.visitor && b.date.slice(0, 7) === month && (b.status === 'granted' || b.status === 'noShow')).length);
      return { month, ...q, charged, waiting: q.used - charged };
    },
  };
}

/** One of the employee's own GET routes, called as them. */
async function asEmployee<K extends 'GET /api/me/home' | 'GET /api/me/offers' | 'GET /api/me/requests' | 'GET /api/me/grants'>(key: K, c: Call<'GET /api/desk/people/:id/app'>, e: Employee) {
  const who: Who = { kind: 'employee', employee: e };
  const fn = meRoutes[key] as (x: Call<K>) => unknown;
  return fn({ svc: c.svc, who, params: {} as never, query: new URLSearchParams(), body: undefined as never, ...(c.save ? { save: c.save } : {}) });
}

export const peopleRoutes: Handlers = {
  'GET /api/desk/search': ({ svc, who, query }) => {
    svc.deskRead(who);
    const fleetOn = modulesOf(svc.config).fleet;
    const text = query.get('q') ?? '';
    const limit = Number(query.get('limit')) || undefined;
    const vehicles = fleetOn ? svc.db.all('fleetVehicles') : undefined;
    if (!svc.db.isExternal('requests')) return search(personSource(svc), text, limit, vehicles);
    // ST10b: people are found on the staff alone; then only what the answer reads is loaded: the
    // requests and grants of the people found, the requests whose id matches, today's grants and bookings.
    const first = search({ ...personSource(svc, true) }, text, limit, undefined);
    const ids = first.people.map((p) => p.employeeId);
    const key = searchKey(text);
    const tail = /\d/.test(key) && key.length >= 3 ? [key.replace(/^r0*/, '')] : [];
    const today = svc.today();
    const requests = [...new Map([...svc.db.sliceMany('requests', 'employee', (r) => r.employeeId, ids), ...svc.db.sliceMany('requests', 'idTail', (r) => searchKey(r.id).replace(/^r0*/, ''), tail)].map((r) => [r.id, r])).values()];
    const grants = [...new Map([...svc.db.sliceMany('grants', 'employee', (g) => g.employeeId, ids), ...svc.db.range('grants', today, today)].map((g) => [g.id, g])).values()];
    const rounds = svc.db.getMany('rounds', [...new Set(requests.map((r) => r.roundId).filter((x): x is string => !!x))]);
    return search({ ...personSource(svc, true), requests, grants, rounds, bookings: svc.db.range('bookings', today, today) }, text, limit, vehicles);
  },

  'GET /api/desk/people/:id': async ({ svc, who, params }) => {
    svc.deskRead(who);
    const e = svc.employee(params.id);
    await loadZones(svc, svc.commuteOf(e)?.siteId ?? e.siteId);
    return personView(personSourceFor(svc, e.id), e);
  },

  'GET /api/desk/people/:id/days': ({ svc, who, params, query }) => {
    svc.deskRead(who);
    return personDays(personSourceFor(svc, svc.employee(params.id).id), svc.employee(params.id).id, query.get('month') ?? undefined);
  },

  'GET /api/desk/requests': ({ svc, who, query }) => {
    svc.deskRead(who);
    const notedRequests = new Set(svc.db.all('deskNotes').filter((n) => n.kind === 'request' && n.text).map((n) => n.subjectId));
    const q = requestListQuery(query);
    if (!svc.db.isExternal('requests') || q.days) return requestList({ ...personSource(svc), notedRequests }, q);
    // ST10b: day requests are not listed (but with "days"): read the requests of the other offers only,
    // or of the one person or round asked for; the years come from the store in one query.
    const requests = q.employeeId
      ? svc.requestsOf(q.employeeId)
      : q.roundId
        ? svc.roundRequestsAll(q.roundId)
        : [
            ...svc.db.sliceMany('requests', 'offer', (r) => r.offerId, svc.db.all('offers').filter((o) => !DAY_OFFER_TYPES.has(o.type)).map((o) => o.id)),
            // JM task 2: a category list shows work days (day requests with `work`).
            ...(q.category ? svc.db.sliceMany('requests', 'work', workKey, ['w']).filter((r) => DAY_OFFER_TYPES.has(svc.db.get('offers', r.offerId)?.type ?? '')) : []),
          ];
    const rounds = svc.db.getMany('rounds', [...new Set(requests.map((r) => r.roundId).filter((x): x is string => !!x))]);
    const out = requestList({ ...personSource(svc, true), requests, rounds, notedRequests }, q);
    return { ...out, years: svc.db.aggregate('requestYears') };
  },

  'GET /api/desk/people/:id/history': ({ svc, who, params, query }) => {
    svc.deskRead(who);
    return personHistory(personSourceFor(svc, svc.employee(params.id).id), svc.employee(params.id), { kind: query.get('kind'), before: query.get('before'), limit: Number(query.get('limit')) || undefined });
  },

  'GET /api/desk/people/:id/app': async (c) => {
    c.svc.deskRead(c.who);
    const e = c.svc.employee(c.params.id);
    const deskIds = new Set(c.svc.db.meta.deskUsers.map((u) => u.id));
    const [home, offers, requests, grants] = await Promise.all([asEmployee('GET /api/me/home', c, e).catch((err) => (passMiss(err), null)), asEmployee('GET /api/me/offers', c, e), asEmployee('GET /api/me/requests', c, e), asEmployee('GET /api/me/grants', c, e)]);
    // Exactly what the person sees: the same filter as every /api/me answer (T14).
    return forEmployee({ employeeId: e.id, home, offers, requests, grants } as EmployeeAppView, deskIds);
  },
};
