import { Hono } from 'hono';
import type { AdmissionOfferPart, AnonymousPassengerSpecification, ContinuousLeg, Offer, OfferCollectionRequest, Place, Trip, TripSearchCriteria } from '@pareto/osdm/smapi';
import { chf, stopNumberOf, stopRef } from '@pareto/osdm/smapi';
import type { RideStatus, RideStatusCode, TripCollectionResponse, ZoneDefinition } from '@pareto/osdm/ondemand';
import { DEMAND_RESPONSIVE } from '@pareto/osdm/ondemand';
import type { BookingEvent, BookingEventType } from '@pareto/osdm/webhook';
import { newId } from '../shared/log.js';
import { Faults, mountConsole, note, problem, recorder, type Env, type Mock, type MockInfo } from '../shared/mock.js';
import { ageOf, fmt, hhmm, isoDuration, OsdmCore, type StoredBooking } from '../shared/osdm-core.js';
import { sendWebhook, type Delivery } from '../shared/webhook.js';
import { Dispatcher, driveMinutes, inZone, STOPS, stopPoint, VEHICLES, WINDOW_MIN, ZONE, type Option, type Point, type Ride } from './dispatcher.js';
import { ONDEMAND_CONSOLE_JS } from './console.js';

/**
 * myBuxi Gotthard reached through OSDM 3.12, its rides sold as trips: POST /trips-collection returns a
 * ContinuousLeg with continuousMode DEMAND_RESPONSIVE and a pickup window; offers by trip ids; bookings;
 * fulfillments confirm. A full run is not returned, so the next run is proposed. After booking the mock
 * plays the ride and tells Plaza by OSDM webhooks (BOOKING_TRIP_CHANGED, BOOKING_TRIP_CONFIRMED,
 * BOOKING_REAL_TIME_EVENT_OCCURRED) with the x-ride-status extension for the live part OSDM lacks.
 */

const HOLD_MINUTES = 15;
const ADULT_FARE = Number(process.env.ONDEMAND_FARE_CHF ?? 8);

interface TripMeta { from: Point; to: Point; option: Option; asked: string; seats: number }
interface RideState { status: RideStatusCode; rideId: string; vehicleId: string; position?: { lat: number; lon: number }; eta?: string; timer?: NodeJS.Timeout; steps: { at: string; status: RideStatusCode; note: string }[] }
interface BookingMeta { ride: RideState }

const STEPS: RideStatusCode[] = ['BOOKED', 'WINDOW_NARROWED', 'TIME_CONFIRMED', 'VEHICLE_ON_ITS_WAY', 'PICKED_UP', 'DROPPED_OFF'];

export function createOndemand(info: MockInfo): Mock {
  const webhookUrl = () => process.env.ONDEMAND_WEBHOOK_URL ?? 'http://localhost:8791/api/webhooks/osdm';
  const faults = new Faults([
    { name: 'shuttle_full', label: 'Shuttle full at the asked time', kind: 'bool', default: false },
    { name: 'auto_play', label: 'Play rides by themselves after booking', kind: 'bool', default: false },
    { name: 'webhook_drop', label: 'Webhooks lost', kind: 'bool', default: false },
    { name: 'webhook_delay_s', label: 'Webhooks late by', kind: 'number', unit: 's', default: 0 },
  ]);
  const clients = [{ id: process.env.ONDEMAND_CLIENT_ID ?? 'plaza-demo', secret: process.env.ONDEMAND_CLIENT_SECRET ?? 'plaza-demo-secret' }];
  const dispatcher = new Dispatcher();
  let searches: { at: string; basketId?: string; from: string; to: string; asked: string; proposed: string[]; note: string }[] = [];
  let deliveries: Delivery[] = [];

  const core = new OsdmCore({
    partner: 'ondemand', info, issuer: { code: '9039', name: 'myBuxi Gotthard' }, holdMinutes: HOLD_MINUTES, docColor: [0.059, 0.463, 0.431], faults,
    onChange: (b, what) => {
      if (what === 'confirmed') {
        webhook(b, 'FULFILLMENT_AVAILABLE', 'Tickets available');
        if (faults.on('auto_play', b.basketId)) play(b.booking.id, 8000);
      }
    },
  }, clients);

  const metaOf = (b: StoredBooking) => b.meta as BookingMeta | undefined;
  const tripMeta = (b: StoredBooking) => core.trips.get(b.offers[0]!.trip.id)?.meta as TripMeta | undefined;

  core.hooks = {
    label: (b) => {
      const m = tripMeta(b);
      return m ? `${m.from.name} → ${m.to.name}, pickup ${hhmm(m.option.windowStart.toISOString())}–${hhmm(m.option.windowEnd.toISOString())}` : 'a ride';
    },
    onPrebook: (b) => {
      const m = tripMeta(b);
      if (!m) return 'The trip is unknown or too old; search again';
      // Re-check: someone may have taken the seat since the search. One seat per traveller the booked
      // offers cover (not everyone in passengerSpecifications: part of a family may not ride).
      const riders = core.ridersOf(b).length;
      const again = dispatcher.options(m.from, m.to, m.option.pickup, riders, { max: 1, allowSoon: true })[0];
      if (!again || again.pickup.getTime() !== m.option.pickup.getTime()) return `That run has no room for ${riders} rider${riders > 1 ? 's' : ''} now; search again for the next one`;
      const ride = dispatcher.place(again, m.from, m.to, riders, 'held', { bookingId: b.booking.id, basketId: b.basketId });
      b.meta = { ride: { status: 'BOOKED', rideId: ride.id, vehicleId: ride.vehicleId, steps: [] } } satisfies BookingMeta;
    },
    onRelease: (b) => {
      const m = metaOf(b);
      if (m) { clearInterval(m.ride.timer); dispatcher.remove(m.ride.rideId); m.ride.status = 'CANCELLED'; }
    },
    onConfirm: (b) => {
      const m = metaOf(b);
      if (!m) return;
      const ride = dispatcher.rides.find((r) => r.id === m.ride.rideId);
      if (ride) ride.kind = 'booked';
      step(b, 'BOOKED', `Booked, pickup between ${hhmm(ride!.windowStart)} and ${hhmm(ride!.windowEnd)}`);
      // Pooling: another booked ride in the same van gets a narrower window.
      for (const other of dispatcher.rides.filter((r) => r.poolId === ride?.poolId && r.id !== ride.id && r.bookingId)) {
        const ob = core.bookings.get(other.bookingId!);
        if (ob && ob.status === 'FULFILLED') narrow(ob, `A second rider joined the van (${b.booking.bookingCode})`);
      }
    },
    ticket: (b, p) => {
      const m = tripMeta(b);
      return {
        title: m ? `${m.from.name} → ${m.to.name}` : 'myBuxi ride',
        lines: [
          `${p.detail ? `${p.detail.firstName} ${p.detail.lastName}` : 'Rider'}`,
          m ? `${new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', weekday: 'short', day: 'numeric', month: 'short' }).format(m.option.pickup)} · pickup ${hhmm(m.option.windowStart.toISOString())}-${hhmm(m.option.windowEnd.toISOString())}` : '',
          'myBuxi Gotthard on-demand shuttle, zone odv_31',
          'The exact pickup time comes by message before the ride.',
        ],
      };
    },
    refundFee: (b, paid) => {
      const m = tripMeta(b);
      if (!m) return 0;
      const st = metaOf(b)?.ride.status;
      if (st === 'PICKED_UP' || st === 'DROPPED_OFF') return null;
      // Free until 30 minutes before the window opens, then the fare of the refunded tickets.
      return Date.now() < m.option.windowStart.getTime() - 30 * 60_000 ? 0 : paid;
    },
    onPartialRefund: (b, passengerIds) => {
      // A rider who cancels frees their seat; the rest of the party still rides.
      const ride = dispatcher.rides.find((r) => r.id === metaOf(b)?.ride.rideId);
      if (ride) ride.seats = Math.max(1, ride.seats - passengerIds.length);
    },
    onHoldAllowed: () => true,
  };

  function reset() {
    for (const b of core.bookings.values()) clearInterval(metaOf(b)?.ride.timer);
    core.reset();
    dispatcher.reset();
    searches = [];
    deliveries = [];
    faults.reset();
  }
  reset();

  const app = new Hono<Env>();
  const mock: Mock = { info, app, faults, reset, state: (basket) => state(basket) };
  app.use('*', recorder('ondemand', (p) => p.startsWith('/console') || p === '/favicon.ico'));
  mountConsole(app, () => mock, ONDEMAND_CONSOLE_JS);
  app.get('/', (c) => c.redirect('/console'));
  app.post('/oauth/token', async (c) => core.issueToken(c, Object.fromEntries(Object.entries(await c.req.parseBody()).map(([k, v]) => [k, String(v)]))));
  core.mountDocuments(app);

  // Console actions (the panel reaches them through the hub).
  app.post('/console/rides/:bookingId/advance', (c) => {
    c.set('skipLog', true);
    const b = core.bookings.get(c.req.param('bookingId'));
    if (!b || b.status !== 'FULFILLED') return c.json({ error: 'No confirmed ride with this booking id' }, 404);
    advance(b);
    return c.json(rideStatus(b));
  });
  app.post('/console/rides/:bookingId/play', (c) => {
    c.set('skipLog', true);
    const b = core.bookings.get(c.req.param('bookingId'));
    if (!b || b.status !== 'FULFILLED') return c.json({ error: 'No confirmed ride with this booking id' }, 404);
    play(b.booking.id, Number(c.req.query('every') ?? 4000));
    return c.json(rideStatus(b));
  });

  const api = new Hono<Env>();
  api.use('*', core.authMiddleware());

  const tripSearch = async (c: import('hono').Context<Env>) => {
    // OSDM's trip search has no rider count; a van must seat the whole party, so the mock reads it from the
    // fields parameters.numberOfPassengers (what Plaza sends) or the extensions anonymousPassengerSpecifications
    // (as in POST /offers) or passengers (a number). One seat per traveller, small children included.
    const q = (await c.req.json().catch(() => null)) as (TripSearchCriteria & { passengers?: number; anonymousPassengerSpecifications?: AnonymousPassengerSpecification[]; parameters?: { numberOfPassengers?: number } }) | null;
    if (!q?.origin || !q.destination) return problem(c, 400, 'BAD_REQUEST', 'origin and destination are required');
    const from = pointOf(q.origin);
    const to = pointOf(q.destination);
    if (!from || !to) return problem(c, 400, 'UNKNOWN_PLACE', 'Places must be a stop of the zone (StopPlaceRef) or a GeoPositionRef');
    const t = q.departureTime ?? q.arrivalTime;
    if (!t) return problem(c, 400, 'BAD_REQUEST', 'departureTime or arrivalTime is required');
    const asked = q.arrivalTime ? new Date(Date.parse(q.arrivalTime) - driveMinutes(from, to) * 60_000) : new Date(t);
    const seats = Math.max(1, Number(q.parameters?.numberOfPassengers ?? q.anonymousPassengerSpecifications?.length ?? q.passengers ?? 1) || 1);
    if (seats > VEHICLES[0]!.seats) return problem(c, 422, 'PARTY_TOO_LARGE', `A van seats ${VEHICLES[0]!.seats}; book a party of ${seats} as two rides`);
    const out: TripCollectionResponse = { id: newId('tc_', 12), trips: [] };
    const warn = (title: string) => { out.problems = [{ code: 'NO_TRIP', title, status: 200 }]; };
    if (!inZone(from) || !inZone(to)) {
      warn(`${!inZone(from) ? from.name : to.name} is outside the myBuxi Gotthard zone`);
    } else if (haversineKm2(from, to) < 0.3) {
      warn('Pickup and drop-off are the same place');
    } else {
      const opts = dispatcher.options(from, to, asked, seats, { full: faults.on('shuttle_full') });
      for (const o of opts) {
        const trip = tripOf(from, to, o, seats);
        core.trips.set(trip.id, { trip, createdAt: Date.now(), meta: { from, to, option: o, asked: asked.toISOString(), seats } satisfies TripMeta });
        out.trips.push(trip);
      }
      if (!opts.length) warn(Date.now() + ZONE.minNoticeMinutes * 60_000 > asked.getTime() ? `Book at least ${ZONE.minNoticeMinutes} minutes ahead` : 'No run in service hours (06:00 to 01:00, Fri and Sat to 02:00) or within 14 days');
    }
    const first = out.trips[0];
    const shift = first ? Math.round((Date.parse(first.startTime) - asked.getTime()) / 60_000) : 0;
    const why = !first ? out.problems?.[0]?.title ?? 'no trip' : shift === 0 ? `${hhmm(first.startTime)} run free` : `${hhmm(asked.toISOString())} run ${faults.on('shuttle_full') ? 'full (fault switch)' : 'full'}, ${hhmm(first.startTime)} run free: ${shift} min later`;
    searches.unshift({ at: new Date().toISOString(), basketId: c.get('basket'), from: from.name, to: to.name, asked: asked.toISOString(), proposed: out.trips.map((x) => x.startTime), note: why });
    searches = searches.slice(0, 40);
    c.set('summary', `${out.trips.length} ride${out.trips.length === 1 ? '' : 's'} ${from.name} → ${to.name}: ${why}`);
    return c.json(out);
  };
  api.post('/trips-collection', tripSearch);
  api.post('/trips-collections', tripSearch);

  api.post('/offers', async (c) => {
    const req = (await c.req.json().catch(() => null)) as OfferCollectionRequest | null;
    if (!req?.tripIds?.length) return problem(c, 400, 'BAD_REQUEST', 'Offers need tripIds from POST /trips-collection');
    if (!req.anonymousPassengerSpecifications?.length) return problem(c, 400, 'BAD_REQUEST', 'anonymousPassengerSpecifications is required');
    const offers: Offer[] = [];
    const trips: Trip[] = [];
    for (const id of req.tripIds) {
      const t = id ? core.trips.get(id) : undefined;
      if (!t) return problem(c, 404, 'TRIP_NOT_FOUND', `Trip ${id} is unknown or too old; search again`);
      const meta = t.meta as TripMeta;
      const riders = req.anonymousPassengerSpecifications.length;
      if (riders > meta.seats) {
        // The search was for fewer riders: check the run still has room for the whole party.
        const again = dispatcher.options(meta.from, meta.to, meta.option.pickup, riders, { max: 1, allowSoon: true })[0];
        if (!again || again.pickup.getTime() !== meta.option.pickup.getTime()) return problem(c, 409, 'NO_AVAILABILITY', `This run has no room for ${riders} riders; search again with all riders`);
        meta.option = again;
        meta.seats = riders;
      }
      const o = offerOf(t.trip, req.anonymousPassengerSpecifications);
      offers.push(o);
      trips.push(t.trip);
      core.offers.set(o.offerId, { offer: o, trip: t.trip, passengers: req.anonymousPassengerSpecifications, createdAt: Date.now(), basketId: c.get('basket') });
    }
    const total = offers[0] ? (offers[0].offerSummary?.minimalPrice.amount ?? 0) / 100 : 0;
    c.set('summary', `${offers.length} offer${offers.length === 1 ? '' : 's'}: ${fmt(total)} for ${req.anonymousPassengerSpecifications.length} rider${req.anonymousPassengerSpecifications.length === 1 ? '' : 's'}`);
    return c.json({ offers, trips, anonymousPassengerSpecifications: req.anonymousPassengerSpecifications });
  });

  core.mountBookings(api);

  api.get('/bookings/:id/x-ride-status', (c) => {
    const b = core.bookings.get(c.req.param('id'));
    if (!b) return problem(c, 404, 'BOOKING_NOT_FOUND', 'Booking not found');
    if (b.basketId) c.set('basket', b.basketId);
    const s = rideStatus(b);
    c.set('summary', `Ride status read: ${s.status.toLowerCase().replace(/_/g, ' ')}`);
    return c.json(s);
  });

  api.post('/bookings/:id/exchange-offers', (c) => problem(c, 501, 'NOT_IMPLEMENTED', 'Exchange is not in the demo; refund and book again'));

  api.get('/zones', (c) => {
    const z: ZoneDefinition = {
      id: ZONE.id, name: ZONE.name, carrier: ZONE.carrier, polygon: ZONE.polygon,
      'x-service': { hours: ZONE.hours, minNoticeMinutes: ZONE.minNoticeMinutes, maxNoticeDays: ZONE.maxNoticeDays, bookingUrl: ZONE.bookingUrl, phone: ZONE.phone },
    };
    c.set('summary', 'Zone sent: myBuxi Gotthardregion');
    return c.json({ zones: [z], 'x-stops': STOPS });
  });

  app.route('/', api);

  // ── Ride playback and webhooks ────────────────────────────────────────────────────
  function webhook(b: StoredBooking, type: BookingEventType, summary: string) {
    const ev: BookingEvent = {
      id: newId('evt_', 14), eventType: type, createdOn: new Date().toISOString(), bookingId: b.booking.id, summary,
      _links: [
        { rel: 'booking', href: `${info.publicUrl}/bookings/${b.booking.id}` },
        { rel: 'x-ride-status', href: `${info.publicUrl}/bookings/${b.booking.id}/x-ride-status` },
      ],
    };
    const headers: Record<string, string> = { 'User-Agent': 'myBuxi-OSDM-mock/1.0' };
    if (process.env.ONDEMAND_WEBHOOK_TOKEN) headers.Authorization = `Bearer ${process.env.ONDEMAND_WEBHOOK_TOKEN}`;
    sendWebhook({ partner: 'ondemand', url: webhookUrl(), type, eventId: ev.id, body: JSON.stringify(ev), headers, basketId: b.basketId, summary: `${type}: ${summary}`, drop: faults.on('webhook_drop', b.basketId), delayMs: faults.num('webhook_delay_s', b.basketId) * 1000 }, deliveries);
  }

  function step(b: StoredBooking, s: RideStatusCode, why: string) {
    const m = metaOf(b);
    if (!m) return;
    m.ride.status = s;
    m.ride.steps.push({ at: new Date().toISOString(), status: s, note: why });
  }

  function setWindow(b: StoredBooking, start: Date, end: Date) {
    const ride = dispatcher.rides.find((r) => r.id === metaOf(b)?.ride.rideId);
    if (ride) { ride.windowStart = start.toISOString(); ride.windowEnd = end.toISOString(); }
    for (const t of b.booking.trips ?? []) for (const l of t.legs) {
      if (l.continuousLeg) { l.continuousLeg.timeWindowStart = start.toISOString(); l.continuousLeg.timeWindowEnd = end.toISOString(); }
    }
  }

  function narrow(b: StoredBooking, why: string) {
    const ride = dispatcher.rides.find((r) => r.id === metaOf(b)?.ride.rideId);
    if (!ride || !['BOOKED', 'WINDOW_NARROWED'].includes(metaOf(b)!.ride.status)) return;
    const p = Date.parse(ride.pickup);
    const half = Math.max(3, Math.min(8, (Date.parse(ride.windowEnd) - Date.parse(ride.windowStart)) / 4 / 60_000));
    setWindow(b, new Date(p - half * 60_000), new Date(p + half * 60_000));
    step(b, 'WINDOW_NARROWED', `${why}: pickup now ${hhmm(p - half * 60_000)}–${hhmm(p + half * 60_000)}`);
    webhook(b, 'BOOKING_TRIP_CHANGED', `pickup window narrowed to ${hhmm(p - half * 60_000)}–${hhmm(p + half * 60_000)}`);
  }

  function advance(b: StoredBooking) {
    const m = metaOf(b);
    const ride = dispatcher.rides.find((r) => r.id === m?.ride.rideId);
    if (!m || !ride) return;
    const v = VEHICLES.find((x) => x.id === ride.vehicleId)!;
    const i = STEPS.indexOf(m.ride.status);
    const next = STEPS[i + 1];
    if (!next) { clearInterval(m.ride.timer); return; }
    const p = Date.parse(ride.pickup);
    if (next === 'WINDOW_NARROWED') return narrow(b, 'Dispatcher planned the van');
    if (next === 'TIME_CONFIRMED') {
      setWindow(b, new Date(p), new Date(p));
      step(b, 'TIME_CONFIRMED', `Pickup confirmed at ${hhmm(p)}, ${v.name}`);
      webhook(b, 'BOOKING_TRIP_CONFIRMED', `pickup confirmed at ${hhmm(p)}`);
      return;
    }
    if (next === 'VEHICLE_ON_ITS_WAY') {
      m.ride.position = { lat: (v.depot.lat * 2 + ride.from.lat) / 3, lon: (v.depot.lon * 2 + ride.from.lon) / 3 };
      m.ride.eta = new Date(Math.max(Date.now() + 4 * 60_000, p)).toISOString();
      step(b, 'VEHICLE_ON_ITS_WAY', `${v.name} (${v.plate}) on its way, at the stop ${hhmm(m.ride.eta)}`);
      webhook(b, 'BOOKING_REAL_TIME_EVENT_OCCURRED', `${v.name} on its way`);
      return;
    }
    if (next === 'PICKED_UP') {
      m.ride.position = { lat: ride.from.lat, lon: ride.from.lon };
      m.ride.eta = new Date(Date.now() + driveMinutes(ride.from, ride.to) * 60_000).toISOString();
      step(b, 'PICKED_UP', `Picked up at ${ride.from.name}`);
      webhook(b, 'BOOKING_REAL_TIME_EVENT_OCCURRED', `picked up at ${ride.from.name}`);
      return;
    }
    if (next === 'DROPPED_OFF') {
      m.ride.position = { lat: ride.to.lat, lon: ride.to.lon };
      m.ride.eta = undefined;
      step(b, 'DROPPED_OFF', `Dropped off at ${ride.to.name}`);
      webhook(b, 'BOOKING_REAL_TIME_EVENT_OCCURRED', `dropped off at ${ride.to.name}`);
      clearInterval(m.ride.timer);
    }
  }

  function play(bookingId: string, every: number) {
    const b = core.bookings.get(bookingId);
    const m = b && metaOf(b);
    if (!b || !m) return;
    clearInterval(m.ride.timer);
    note('ondemand', 'note', `Playing the ride ${b.booking.bookingCode}, one step every ${Math.round(every / 1000)} s`, { basketId: b.basketId });
    advance(b);
    m.ride.timer = setInterval(() => advance(b), Math.max(1000, every));
    m.ride.timer.unref();
  }

  function rideStatus(b: StoredBooking): RideStatus {
    const m = metaOf(b);
    const ride = dispatcher.rides.find((r) => r.id === m?.ride.rideId);
    const v = VEHICLES.find((x) => x.id === (ride?.vehicleId ?? m?.ride.vehicleId));
    const shown = m && ['VEHICLE_ON_ITS_WAY', 'PICKED_UP', 'DROPPED_OFF', 'TIME_CONFIRMED'].includes(m.ride.status);
    const tm = tripMeta(b);
    return {
      bookingId: b.booking.id,
      status: b.status === 'RELEASED' || b.status === 'REFUNDED' ? 'CANCELLED' : m?.ride.status ?? 'BOOKED',
      window: { start: ride?.windowStart ?? tm?.option.windowStart.toISOString() ?? '', end: ride?.windowEnd ?? tm?.option.windowEnd.toISOString() ?? '' },
      ...(ride && m && m.ride.status !== 'BOOKED' && m.ride.status !== 'WINDOW_NARROWED' ? { pickupTime: ride.pickup, dropOffTime: ride.dropoff } : {}),
      ...(shown && v ? { vehicle: { id: v.id, name: v.name, plate: v.plate, seats: v.seats } } : {}),
      ...(m?.ride.position ? { position: { latitude: m.ride.position.lat, longitude: m.ride.position.lon } } : {}),
      ...(m?.ride.eta ? { eta: m.ride.eta } : {}),
      coRiders: ride ? dispatcher.rides.filter((r) => r.poolId === ride.poolId && r.id !== ride.id).reduce((s, r) => s + r.seats, 0) : 0,
      updatedAt: m?.ride.steps.at(-1)?.at ?? b.booking.createdOn,
    };
  }

  function state(basket?: string) {
    const positions = new Map<string, { lat: number; lon: number }>();
    for (const b of core.bookings.values()) {
      const m = metaOf(b);
      if (m?.ride.position && m.ride.status !== 'DROPPED_OFF') positions.set(m.ride.vehicleId, m.ride.position);
    }
    const bookings = core.summary(basket).map((s) => {
      const b = core.bookings.get(s.id)!;
      return { ...s, meta: undefined, ride: rideStatus(b), steps: metaOf(b)?.ride.steps ?? [] };
    });
    return {
      zone: { id: ZONE.id, name: ZONE.name, polygon: ZONE.polygon.coordinates[0], hours: ZONE.hours },
      stops: STOPS,
      vehicles: dispatcher.vehiclePositions(positions).map((p) => ({ ...p.vehicle, depot: p.vehicle.depot.name, lat: p.lat, lon: p.lon })),
      rides: dispatcher.rides.filter((r: Ride) => Date.parse(r.dropoff) > Date.now() - 3 * 3600_000).sort((a, b) => Date.parse(a.pickup) - Date.parse(b.pickup)).slice(0, 80)
        .map((r) => ({ id: r.id, from: r.from.name, to: r.to.name, fromPt: [r.from.lat, r.from.lon], toPt: [r.to.lat, r.to.lon], seats: r.seats, pickup: r.pickup, dropoff: r.dropoff, windowStart: r.windowStart, windowEnd: r.windowEnd, vehicleId: r.vehicleId, kind: r.kind, bookingId: r.bookingId, basketId: r.basketId, poolId: r.poolId })),
      searches: searches.filter((s) => !basket || s.basketId === basket),
      bookings,
      deliveries: deliveries.filter((d) => !basket || d.basketId === basket).slice(-40).reverse().map((d) => ({ type: d.type, status: d.status, attempts: d.attempts.length, at: d.attempts[0]?.at })),
      windowMinutes: WINDOW_MIN,
      webhookUrl: webhookUrl(),
    };
  }

  return mock;
}

function haversineKm2(a: Point, b: Point) {
  return Math.hypot((a.lat - b.lat) * 111, (a.lon - b.lon) * 76);
}

/** A stop of the zone by stop number or name id, or a geo position. */
function pointOf(ref: unknown): Point | null {
  const r = ref as { stopPlaceRef?: string; latitude?: number; longitude?: number; objectType?: string; name?: string };
  if (r.stopPlaceRef) {
    const n = stopNumberOf(r.stopPlaceRef);
    const s = STOPS.find((x) => (n && x.uic === n) || x.id === r.stopPlaceRef || r.stopPlaceRef === `urn:x_mybuxi:stop:${x.id}`);
    return s ? stopPoint(s) : null;
  }
  if (typeof r.latitude === 'number' && typeof r.longitude === 'number') {
    const near = STOPS.find((s) => Math.hypot((s.lat - r.latitude!) * 111, (s.lon - r.longitude!) * 76) < 0.15);
    return near ? stopPoint(near) : { name: r.name ?? `Point ${r.latitude.toFixed(4)}, ${r.longitude.toFixed(4)}`, lat: r.latitude, lon: r.longitude };
  }
  return null;
}

function placeOf(p: Point): Place {
  return {
    id: p.uic ? stopRef(p.uic) : p.stopId ? `urn:x_mybuxi:stop:${p.stopId}` : `geo:${p.lat},${p.lon}`, objectType: p.uic ? 'StopPlace' : 'GeoPosition',
    geoPosition: { latitude: p.lat, longitude: p.lon },
    ref: p.uic ? ({ objectType: 'StopPlaceRef', stopPlaceRef: stopRef(p.uic) } as never) : ({ objectType: 'GeoPositionRef', latitude: p.lat, longitude: p.lon } as never),
    ...({ name: p.name } as object),
  } as Place;
}

function tripOf(from: Point, to: Point, o: Option, seats: number): Trip & { 'x-seatsAvailable': number } {
  const id = newId('odt_', 14);
  const leg: ContinuousLeg = {
    start: placeOf(from), end: placeOf(to),
    service: { continuousMode: DEMAND_RESPONSIVE, mode: 'bus', publishedServiceName: 'myBuxi', originText: from.name, destinationText: to.name, operatingDayRef: o.pickup.toISOString().slice(0, 10), journeyRef: `myBuxi:${o.poolId}` },
    timeWindowStart: o.windowStart.toISOString(), timeWindowEnd: o.windowEnd.toISOString(),
    duration: isoDuration((o.dropoff.getTime() - o.pickup.getTime()) / 60_000),
  };
  return {
    id, direction: 'OUT_BOUND', startTime: o.pickup.toISOString(), endTime: o.dropoff.toISOString(), duration: leg.duration!, transfers: 0,
    origin: leg.start.ref, destination: leg.end.ref, legs: [{ id: `${id}_1`, continuousLeg: leg }],
    // Extension: seats left in the van for this run once the party is on board (pooled riders counted).
    'x-seatsAvailable': Math.max(0, o.vehicle.seats - o.pooledWith.reduce((s, r) => s + r.seats, 0) - seats),
    summary: `myBuxi ${from.name} → ${to.name}, pickup ${hhmm(o.windowStart.toISOString())}–${hhmm(o.windowEnd.toISOString())}${o.pooledWith.length ? ', shared ride' : ''}${o.shiftMin ? `, ${o.shiftMin} min later than asked` : ''}`,
  };
}

/** myBuxi fare in the demo: CHF 8 per adult ride in the zone, children 6-15 half, under 6 free; GA and Half Fare give nothing. */
function offerOf(trip: Trip, pax: AnonymousPassengerSpecification[]): Offer {
  const now = new Date();
  const dep = new Date(trip.startTime);
  const ws = new Date(trip.legs[0]!.continuousLeg!.timeWindowStart!);
  const parts: AdmissionOfferPart[] = pax.map((p) => {
    const age = ageOf(p, dep);
    const amount = age < 6 ? 0 : age < 16 ? ADULT_FARE / 2 : ADULT_FARE;
    return {
      id: newId('aop_', 10), summary: `myBuxi ride, ${age < 6 ? 'child under 6, free, child seat on board' : age < 16 ? 'child 6-15, half price' : 'adult'}`, createdOn: now.toISOString(),
      validFrom: ws.toISOString(), validUntil: trip.endTime, price: chf(amount), tripCoverage: { coveredTripId: trip.id }, offerMode: 'INDIVIDUAL',
      passengerRefs: [p.externalRef], refundable: 'WITH_CONDITION', exchangeable: 'NO', products: [{ productId: 'MYBUXI-RIDE', legIds: [trip.legs[0]!.id] }],
      availableFulfillmentOptions: [{ type: 'ETICKET', media: 'MOBILE_DEVICE' }],
    } as AdmissionOfferPart;
  });
  const total = parts.reduce((s, p) => s + p.price.amount, 0) / 100;
  return {
    offerId: newId('of_', 16), summary: trip.summary, createdOn: now.toISOString(),
    preBookableUntil: new Date(Math.min(dep.getTime(), now.getTime() + 30 * 60_000)).toISOString(),
    passengerRefs: pax.map((p) => p.externalRef),
    products: [{ id: 'MYBUXI-RIDE', code: 'MYBUXI-RIDE', owner: '9039', summary: 'myBuxi ride in the Gotthard zone', flexibility: 'SEMI_FLEX', isTrainBound: false }],
    tripCoverage: { coveredTripId: trip.id },
    admissionOfferParts: parts,
    offerSummary: { minimalPrice: chf(total), overallServiceClass: { type: 'STANDARD', name: 'Shared ride' }, overallFlexibility: 'SEMI_FLEX' },
  };
}
