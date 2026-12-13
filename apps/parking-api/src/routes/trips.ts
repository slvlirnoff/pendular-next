/**
 * Trips for work (F6, E8) and my vehicle booking (E9), places, and the desk's view of one booking.
 * Rules in `@pareto/parking/contract` (trips.ts), shared with mock mode.
 */
import { TripError, canWrite, tripOps, type EstimateInput, type TripStore } from '@pareto/parking/contract';
import type { BusinessTripFile } from '@pareto/parking/fixtures';
import { HttpError, type Service, type Who } from '../service.js';
import type { Handlers } from './router.js';

/**
 * Live Paths answers, kept per query: reopening a trip shows the connections it was planned on
 * (the trip's `ptTripIds`), and Paths is not asked again on every view. Memory only, like `saved.ts`
 * keeps commute answers; a restart asks again.
 */
const liveAnswers = new WeakMap<Service, Map<string, Promise<BusinessTripFile | null>>>();
function liveOf(svc: Service): TripStore['live'] | undefined {
  const ask = svc.opts.businessTrips;
  if (!ask) return undefined;
  return (q: EstimateInput) => {
    let m = liveAnswers.get(svc);
    if (!m) liveAnswers.set(svc, (m = new Map()));
    const key = JSON.stringify(q);
    let got = m.get(key);
    if (!got) {
      got = ask(q).then((a) => {
        if (!a) m!.delete(key); // Nothing came: ask again next time.
        return a;
      }, (err) => {
        m!.delete(key);
        throw err;
      });
      if (m.size > 500) m.delete(m.keys().next().value!);
      m.set(key, got);
    }
    return got;
  };
}

function store(svc: Service): TripStore {
  return {
    now: () => svc.now,
    today: () => svc.today(),
    config: () => svc.config,
    employee: (id) => svc.db.get('employees', id),
    site: (id) => svc.db.meta.sites.find((s) => s.id === id),
    carParkName: (id) => svc.db.get('carParks', id)?.name ?? id,
    places: () => svc.db.all('places'),
    putPlace: (p) => void svc.db.put('places', p),
    vehicles: () => svc.db.all('fleetVehicles'),
    putVehicle: (v) => void svc.db.put('fleetVehicles', v),
    bookings: () => svc.db.all('fleetBookings'),
    putBooking: (b) => void svc.db.put('fleetBookings', b),
    blocks: () => svc.db.all('vehicleBlocks'),
    trips: () => svc.db.all('businessTrips'),
    putTrip: (t) => void svc.db.put('businessTrips', t),
    putDamage: (d) => void svc.db.put('damageReports', d),
    damage: () => svc.db.all('damageReports'),
    claim: (id) => svc.db.get('expenseClaims', id),
    // API ids end in W and a counter, the mock's in M: never the seeded ones (BT-00442).
    newId: (p) => svc.db.nextId(`${p}W`),
    recorded: async (fromId, placeId) => (svc.fx.businessTrip ? svc.fx.businessTrip(fromId, placeId) : null),
    ...(svc.opts.businessTrips ? { live: liveOf(svc)! } : {}),
    ...(svc.opts.placeSuggest ? { suggest: svc.opts.placeSuggest } : {}),
    geocode: async (q) => {
      const parts = q.split(',').map((x) => x.trim());
      const town = parts.length > 1 ? parts[parts.length - 1]!.replace(/^\d{4}\s*/, '') : '';
      const pc = /\b(\d{4})\b/.exec(q)?.[1] ?? '';
      const r = await svc.opts.geocoder.geocode({ address: parts.length > 1 ? parts.slice(0, -1).join(', ') : q, postcode: pc, town });
      return r.location ? [{ label: r.matched ?? q, town: town || (r.matched ?? q).split(' ').slice(1).join(' '), location: r.location }] : [];
    },
  };
}

async function run<T>(f: () => T | Promise<T>): Promise<T> {
  try {
    return await f();
  } catch (e) {
    if (e instanceof TripError) throw new HttpError(e.status, e.code, e.message);
    throw e;
  }
}

/** Who may add or change a company place: a desk role that writes config, fleet or travel. */
function placeWriter(svc: Service, who: Who): void {
  if (who.kind === 'desk' && !(['config', 'fleet', 'travel'] as const).some((a) => canWrite(who.user, a))) throw new HttpError(403, 'readOnly', `${who.user.name} has read-only access`);
  svc.deskWrite(who, (['config', 'fleet', 'travel'] as const).find((a) => who.kind === 'desk' && canWrite(who.user, a)));
}

export const tripRoutes: Handlers = {
  'GET /api/places': ({ svc, who, query }) => run(() => tripOps(store(svc)).listPlaces(query.get('q'), query.get('near'), who.kind === 'employee' ? { employeeId: who.employee.id } : (svc.deskRead(who), { desk: true as const }), query.get('lang'))),
  'POST /api/places': ({ svc, who, body }) => {
    // Company places (customers, suppliers): the mobility desk, the fleet manager and HR (Business trips › Places).
    placeWriter(svc, who);
    return run(() => tripOps(store(svc)).createPlace(body as never, 'company'));
  },
  'PUT /api/places/:id': ({ svc, who, params, body }) => {
    placeWriter(svc, who);
    return run(() => tripOps(store(svc)).updatePlace(params.id!, body as never));
  },
  'GET /api/desk/places': ({ svc, who, query }) => {
    svc.deskRead(who);
    return run(async () => tripOps(store(svc)).deskPlaces(query.get('q'), query.get('kind'), query.get('archived') === '1'));
  },
  'POST /api/me/places': ({ svc, who, body }) => {
    const e = svc.employeeOf(who);
    return run(() => tripOps(store(svc)).createPlace(body as never, e.id));
  },
  'POST /api/me/trips/search': ({ svc, who, body }) => run(() => tripOps(store(svc)).search(svc.employeeOf(who).id, body as never)),
  'GET /api/me/trips': ({ svc, who }) => run(() => tripOps(store(svc)).myTrips(svc.employeeOf(who).id)),
  'GET /api/me/trips/:id': ({ svc, who, params }) => run(() => tripOps(store(svc)).trip(svc.employeeOf(who).id, params.id!)),
  'GET /api/me/trips/:id/fleet': ({ svc, who, params, query }) => run(() => tripOps(store(svc)).fleetChoice(svc.employeeOf(who).id, params.id!, query.get('categoryId'))),
  'POST /api/me/trips/:id/choose': ({ svc, who, params, body }) => run(() => tripOps(store(svc)).choose(svc.employeeOf(who).id, params.id!, body as never)),
  'DELETE /api/me/trips/:id': ({ svc, who, params }) => run(() => tripOps(store(svc)).cancelTrip(svc.employeeOf(who).id, params.id!)),
  'GET /api/me/fleet-bookings': ({ svc, who }) => run(() => tripOps(store(svc)).myBookings(svc.employeeOf(who).id)),
  'GET /api/me/fleet-bookings/:id': ({ svc, who, params }) => run(() => tripOps(store(svc)).booking(svc.employeeOf(who).id, params.id!)),
  'POST /api/me/fleet-bookings/:id/checkout': ({ svc, who, params, body }) => run(() => tripOps(store(svc)).checkOut(svc.employeeOf(who).id, params.id!, body as never)),
  'POST /api/me/fleet-bookings/:id/return': ({ svc, who, params, body }) => run(() => tripOps(store(svc)).giveBack(svc.employeeOf(who).id, params.id!, body as never)),
  'POST /api/me/fleet-bookings/:id/damage': ({ svc, who, params, body }) => run(() => tripOps(store(svc)).reportDamage(svc.employeeOf(who).id, params.id!, body as never)),
  'PUT /api/me/fleet-bookings/:id': ({ svc, who, params, body }) => run(() => tripOps(store(svc)).change(svc.employeeOf(who).id, params.id!, body as never)),
  'DELETE /api/me/fleet-bookings/:id': ({ svc, who, params }) => run(() => tripOps(store(svc)).cancelMine(svc.employeeOf(who).id, params.id!)),
  // The desk's view of one booking: the same builder, with the key code at any time.
  'GET /api/fleet/bookings/:id': ({ svc, who, params }) => {
    svc.deskRead(who);
    return run(() => tripOps(store(svc)).deskBooking(params.id!));
  },
};

/** HomeView.fleetToday: the person's pool vehicle bookings of the days Home shows. */
export function fleetTodayOf(svc: Service, employeeId: string, days: string[]) {
  return tripOps(store(svc)).fleetToday(employeeId, days);
}
