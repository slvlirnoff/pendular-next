import { birth, DOC, docDate, docDay, productName } from '../shared/docText.js';
import { Hono } from 'hono';
import type { AdmissionOfferPart, AnonymousPassengerSpecification, ContinuousLeg, Offer, OfferCollectionRequest, Place, Trip, TripSearchCriteria } from '@pareto/osdm/smapi';
import { chf, stopNumberOf, stopRef } from '@pareto/osdm/smapi';
import type { RideStatus, RideStatusCode, TripCollectionResponse, ZoneDefinition } from '@pareto/osdm/ondemand';
import { DEMAND_RESPONSIVE } from '@pareto/osdm/ondemand';
import type { BookingEvent, BookingEventType } from '@pareto/osdm/webhook';
import { newId } from '../shared/log.js';
import { Faults, mountConsole, note, problem, recorder, type Env, type Mock, type MockInfo } from '../shared/mock.js';
import { ageOf, fmt, hhmm, isoDuration, OPERATOR_CANCEL_REASONS, OsdmCore, type OperatorCancelReason, type StoredBooking } from '../shared/osdm-core.js';
import { sendWebhook, type Delivery } from '../shared/webhook.js';
import { GOTTHARD, mybuxiStop, zonesBetween } from '@pareto/osdm/mybuxi';
import { Dispatcher, driveMinutes, snap, STOPS, stopPoint, VEHICLES, WINDOW_MIN, ZONE, type Option, type Point, type Ride } from './dispatcher.js';
import { ONDEMAND_CONSOLE_JS } from './console.js';
import { DEFAULT_PASS_ZONES, isPassProduct, ISSUER, PASS_PRODUCTS, passNumber, passPrice, Passes, passZones, validity, zoneNames, type IssuedPass, type PassProduct, type RiderFare } from './tariff.js';

/**
 * mybuxi Gotthard reached through OSDM 3.12, its rides sold as trips: POST /trips-collection returns a
 * ContinuousLeg with continuousMode DEMAND_RESPONSIVE and a pickup window; offers by trip ids; bookings;
 * A ride goes from one of mybuxi's virtual stops to another (data/mybuxi/gotthard.json): a place that is
 * not a stop is taken to the nearest stop served that day, and the trip says the walk (x-walk); its fare
 * counts the fare zones the road goes through (x-zones).
 * fulfillments confirm. A full run is not returned, so the next run is proposed. After booking the mock
 * plays the ride and tells Plaza by OSDM webhooks (BOOKING_TRIP_CHANGED, BOOKING_TRIP_CONFIRMED,
 * BOOKING_REAL_TIME_EVENT_OCCURRED) with the x-ride-status extension for the live part OSDM lacks.
 *
 * Passes (tariff.ts): sold as non-trip offers (POST /offers with nonTripSearchCriteria and
 * offerSearchCriteria.productTags), booked and fulfilled like a ride; the ticket's control number is the pass
 * number. A rider shows a pass or a discount card as a CardReference (issuer 9039) in the passenger
 * specifications; the offer part says what it covers, or x-cardRefused why it does not count.
 */

const HOLD_MINUTES = 15;

interface TripMeta { from: Point; to: Point; option: Option; asked: string; seats: number }
interface RideState { status: RideStatusCode; rideId: string; vehicleId: string; position?: { lat: number; lon: number }; eta?: string; timer?: NodeJS.Timeout; steps: { at: string; status: RideStatusCode; note: string }[] }
interface BookingMeta { ride?: RideState; pass?: IssuedPass }
/** Offer meta of a pass offer. */
interface PassOfferMeta { pass: { product: PassProduct; validFrom: string; validUntil: string; zones?: string[] } }

const STEPS: RideStatusCode[] = ['BOOKED', 'WINDOW_NARROWED', 'TIME_CONFIRMED', 'VEHICLE_ON_ITS_WAY', 'PICKED_UP', 'DROPPED_OFF'];

export function createOndemand(info: MockInfo): Mock {
  const webhookUrl = () => process.env.ONDEMAND_WEBHOOK_URL ?? 'http://localhost:8812/x-perron/webhooks/osdm';
  const faults = new Faults([
    { name: 'shuttle_full', label: 'Shuttle full at the asked time', kind: 'bool', default: false },
    { name: 'auto_play', label: 'Play rides by themselves after booking', kind: 'bool', default: false },
    { name: 'webhook_drop', label: 'Webhooks lost', kind: 'bool', default: false },
    { name: 'webhook_delay_s', label: 'Webhooks late by', kind: 'number', unit: 's', default: 0 },
  ]);
  const clients = [
    { id: process.env.ONDEMAND_CLIENT_ID ?? 'plaza-demo', secret: process.env.ONDEMAND_CLIENT_SECRET ?? 'plaza-demo-secret' },
    // Paths asks the seats at the pick-ups it plans (packages/paths/src/seats.ts), with a client of its own.
    { id: process.env.ONDEMAND_PATHS_CLIENT_ID ?? 'paths', secret: process.env.ONDEMAND_PATHS_CLIENT_SECRET ?? 'paths-demo-secret' },
    // mybuxi's Perron (apps/perron): reads tickets again after a change and sends the portal's cancellations.
    { id: process.env.ONDEMAND_PERRON_CLIENT_ID ?? 'perron', secret: process.env.ONDEMAND_PERRON_CLIENT_SECRET ?? 'perron-demo-secret' },
  ];
  const dispatcher = new Dispatcher();
  const passes = new Passes();
  let searches: { at: string; basketId?: string; from: string; to: string; asked: string; proposed: string[]; note: string }[] = [];
  let deliveries: Delivery[] = [];

  const core = new OsdmCore({
    partner: 'ondemand', info, issuer: { code: '9039', name: 'mybuxi Gotthard' }, holdMinutes: HOLD_MINUTES, docColor: [0.059, 0.463, 0.431], faults,
    onChange: (b, what) => {
      if (what === 'confirmed') {
        webhook(b, 'FULFILLMENT_AVAILABLE', 'Tickets available');
        if (faults.on('auto_play', b.basketId)) play(b.booking.id, 8000);
      }
    },
  }, clients);

  /** A ride booking's live state (none for a pass). */
  const metaOf = (b: StoredBooking): { ride: RideState } | undefined => {
    const m = b.meta as BookingMeta | undefined;
    return m?.ride ? { ride: m.ride } : undefined;
  };
  const tripMeta = (b: StoredBooking) => (b.offers[0]?.trip ? (core.trips.get(b.offers[0].trip.id)?.meta as TripMeta | undefined) : undefined);
  const passOffer = (b: StoredBooking) => (b.offers[0]?.meta as PassOfferMeta | undefined)?.pass;
  const passOf = (b: StoredBooking) => (b.meta as BookingMeta | undefined)?.pass;
  /** The pick-up window of a ride booking: the booked ride's (agreed with the shop, narrowed later), else the trip's. */
  const windowOf = (b: StoredBooking): { start: string; end: string } | undefined => {
    const ride = dispatcher.rides.find((r) => r.id === metaOf(b)?.ride.rideId);
    if (ride) return { start: ride.windowStart, end: ride.windowEnd };
    const m = tripMeta(b);
    return m ? { start: m.option.windowStart.toISOString(), end: m.option.windowEnd.toISOString() } : undefined;
  };

  /** The passes the riders of a ride booking use (from the offer parts' x-use): 10-ride fields, or 0 for a personal pass. */
  function usesOf(b: StoredBooking): { number: string; externalRef: string; passengerRef: string; n: number }[] {
    const byRef = new Map(b.booking.passengers.map((p) => [p.externalRef, p.id]));
    return b.offers.flatMap((so) => (so.offer.admissionOfferParts ?? []).flatMap((part) => {
      const u = (part as { 'x-use'?: { number: string; fields: number } })['x-use'];
      const ref = part.passengerRefs[0];
      return u && ref && byRef.has(ref) ? [{ number: u.number, externalRef: ref, passengerRef: byRef.get(ref)!, n: u.fields }] : [];
    }));
  }
  function giveBack(b: StoredBooking, passengerIds?: string[]) {
    for (const p of passes.issued.values()) for (const u of p.uses) {
      if (u.bookingId !== b.booking.id || u.back || (passengerIds && !passengerIds.includes(u.passengerRef))) continue;
      u.back = true;
      if (!u.fields) continue;
      p.left = (p.left ?? 0) + u.fields;
      note('ondemand', 'note', `${u.fields} field${u.fields > 1 ? 's' : ''} back on the 10-ride card ${p.number} (${p.left} left)`, { basketId: b.basketId });
    }
  }

  core.hooks = {
    label: (b) => {
      const po = passOffer(b);
      if (po) return `${PASS_PRODUCTS[po.product].name}${passOf(b) ? ` ${passOf(b)!.number}` : ''}`;
      const m = tripMeta(b);
      const win = windowOf(b);
      return m && win ? `${m.from.name} → ${m.to.name}, pickup ${hhmm(win.start)}–${hhmm(win.end)}` : 'a ride';
    },
    onPrebook: (b, req) => {
      const po = passOffer(b);
      if (po) {
        const def = PASS_PRODUCTS[po.product];
        const holder = b.booking.passengers.find((p) => core.ridersOf(b).includes(p.id));
        if (def.personal && (!holder?.detail?.firstName || !holder.detail.lastName || !holder.dateOfBirth)) return `A ${def.name} is personal: give the holder's name and date of birth`;
        const pass: IssuedPass = {
          number: passNumber(po.product), product: po.product, validFrom: po.validFrom, validUntil: po.validUntil, status: 'pending', bookingId: b.booking.id, basketId: b.basketId, uses: [],
          ...(def.rides ? {} : { zones: po.zones ?? [...DEFAULT_PASS_ZONES] }),
          ...(def.personal && holder ? { holder: { firstName: holder.detail!.firstName!, lastName: holder.detail!.lastName!, dateOfBirth: holder.dateOfBirth! } } : {}),
          ...(def.rides ? { left: def.rides } : {}),
        };
        b.meta = { pass } satisfies BookingMeta;
        return;
      }
      const m = tripMeta(b);
      if (!m) return 'The trip is unknown or too old; search again';
      // A personal pass travels with its holder only (riders the offer let ride on it); 10-ride card fields are
      // taken now, given back on release. Every use is recorded: a pass a live ride uses is not refunded.
      const need = usesOf(b);
      const wrong = passes.holderMismatch(b.booking.passengers, new Map(need.map((u) => [u.externalRef, u.number])));
      if (wrong) return wrong;
      for (const [num, n] of Object.entries(need.reduce<Record<string, number>>((acc, f) => ({ ...acc, [f.number]: (acc[f.number] ?? 0) + f.n }), {}))) {
        const card = passes.issued.get(num);
        if (!card || card.status !== 'valid') return `The pass ${num} is no longer valid`;
        if (n > 0 && (card.left ?? 0) < n) return `The 10-ride card ${num} has ${card.left ?? 0} field${card.left === 1 ? '' : 's'} left, ${n} needed`;
      }
      // Re-check: someone may have taken the seat since the search. One seat per traveller the booked
      // offers cover (not everyone in passengerSpecifications: part of a family may not ride).
      const riders = core.ridersOf(b).length;
      const again = dispatcher.options(m.from, m.to, m.option.pickup, riders, { max: 1, allowSoon: true })[0];
      if (!again || again.pickup.getTime() !== m.option.pickup.getTime()) return `That run has no room for ${riders} rider${riders > 1 ? 's' : ''} now; search again for the next one`;
      const ride = dispatcher.place(again, m.from, m.to, riders, 'held', { bookingId: b.booking.id, basketId: b.basketId });
      for (const f of need) {
        const card = passes.issued.get(f.number)!;
        if (f.n > 0) card.left = (card.left ?? 0) - f.n;
        card.uses.push({ bookingId: b.booking.id, passengerRef: f.passengerRef, fields: f.n, at: new Date().toISOString() });
      }
      b.meta = { ride: { status: 'BOOKED', rideId: ride.id, vehicleId: ride.vehicleId, steps: [] } } satisfies BookingMeta;
      // The window the shop showed (extension x-pickupWindow on the offer picked): the ride keeps it when it lies
      // within WINDOW_MIN of the pick-up and holds the pick-up. Pocket, the portal and the
      // ticket then say what the basket said.
      const asked = pickupWindowAsked(req, b.offers[0]?.offer.offerId, ride.pickup);
      if (asked) setWindow(b, new Date(asked.start), new Date(asked.end));
    },
    onRelease: (b, why) => {
      const pass = passOf(b);
      if (pass) {
        if (why === 'refunded') pass.status = 'refunded';
        else passes.issued.delete(pass.number);
        return;
      }
      giveBack(b);
      const m = metaOf(b)?.ride;
      if (m) { clearInterval(m.timer); dispatcher.remove(m.rideId); m.status = 'CANCELLED'; }
    },
    controlNumber: (b) => passOf(b)?.number,
    onConfirm: (b) => {
      const pass = passOf(b);
      if (pass) {
        pass.status = 'valid';
        passes.issued.set(pass.number, pass);
        note('ondemand', 'note', `Pass issued: ${PASS_PRODUCTS[pass.product].name} ${pass.number}${pass.holder ? ` for ${pass.holder.firstName} ${pass.holder.lastName}` : ''}, valid ${pass.validFrom.slice(0, 10)} to ${pass.validUntil.slice(0, 10)}`, { basketId: b.basketId });
        return;
      }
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
    ticket: (b, p, lang) => {
      const w = DOC[lang];
      const pass = passOf(b);
      if (pass) {
        const def = PASS_PRODUCTS[pass.product];
        const last = docDate(new Date(Date.parse(pass.validUntil) - 1), lang);
        return {
          title: productName(pass.product, def.name, lang),
          lines: [
            pass.holder ? w.born(`${pass.holder.firstName} ${pass.holder.lastName}`, lang === 'en' ? pass.holder.dateOfBirth : birth(pass.holder.dateOfBirth)) : w.transferable,
            w.passNo(pass.number),
            def.rides ? w.rides(def.rides, last) : w.validFromTo(docDate(pass.validFrom, lang), last),
            w.passZone,
          ],
        };
      }
      const m = tripMeta(b);
      return {
        title: m ? `${m.from.name} → ${m.to.name}` : w.ride,
        lines: [
          `${p.detail ? `${p.detail.firstName} ${p.detail.lastName}` : w.rider}`,
          m ? w.pickup(docDay(m.option.pickup, lang, false), hhmm(windowOf(b)?.start ?? m.option.windowStart.toISOString()), hhmm(windowOf(b)?.end ?? m.option.windowEnd.toISOString())) : '',
          w.shuttle,
          w.exactTime,
        ],
      };
    },
    refundFee: (b, paid) => {
      const pass = passOf(b);
      if (pass) {
        // Demo rule: refunded in full while no ride booking uses it, a weekly or monthly pass also only before its first day.
        if (pass.uses.some((u) => !u.back)) return null;
        if (pass.product === 'MYBUXI_10') return pass.left === PASS_PRODUCTS.MYBUXI_10.rides ? 0 : null;
        return Date.now() < Date.parse(pass.validFrom) ? 0 : null;
      }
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
      giveBack(b, passengerIds);
    },
    onHoldAllowed: () => true,
  };

  function reset() {
    for (const b of core.bookings.values()) clearInterval(metaOf(b)?.ride.timer);
    core.reset();
    dispatcher.reset();
    passes.reset();
    searches = [];
    deliveries = [];
    faults.reset();
  }
  reset();

  const app = new Hono<Env>();
  const mock: Mock = { info, app, faults, reset, state: (basket) => state(basket) };
  app.use('*', recorder('ondemand', (p) => p.startsWith('/console') || p === '/favicon.ico'));
  mountConsole(app, () => mock, ONDEMAND_CONSOLE_JS);
  // Relative: behind Caddy the mock lives under /partners/<name>/, so /console would leave it.
  app.get('/', (c) => c.redirect('console'));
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

  /**
   * The operator cancels one rider's ticket (hotline, breakdown): their seat is freed, the others still ride, and the
   * distributor hears it by FULFILLMENT_CHANGED for that one fulfillment.
   */
  function cancelRider(c: import('hono').Context<Env>, reason: string) {
    const r = core.operatorCancel(c.req.param('bookingId')!, c.req.param('fid')!, reason as OperatorCancelReason);
    if (!r.ok) return problem(c, r.status, r.code, r.detail);
    if (r.b.basketId) c.set('basket', r.b.basketId);
    const who = r.b.booking.passengers.find((p) => r.passengerIds.includes(p.id));
    const name = who?.detail ? `${who.detail.firstName} ${who.detail.lastName}` : 'a rider';
    c.set('summary', `Ticket of ${name} cancelled by mybuxi (${reason.replace(/_/g, ' ')})`);
    note('ondemand', 'note', `mybuxi cancelled ${name}'s ride (${reason.replace(/_/g, ' ')}); the seat is free again`, { basketId: r.b.basketId });
    webhook(r.b, 'FULFILLMENT_CHANGED', `${name}'s ticket cancelled by mybuxi`, { fulfillmentIds: [r.f.id], passengerIds: r.passengerIds });
    return c.json({ fulfillment: r.f });
  }
  app.post('/console/bookings/:bookingId/fulfillments/:fid/cancel', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    return cancelRider(c, body.reason ?? 'passenger_hotline_cancel');
  });

  const api = new Hono<Env>();
  api.use('*', core.authMiddleware());
  /**
   * mybuxi's back office (dispatch, cancellations, pass withdrawals) answers only its own Perron's client: a
   * marketplace or Paths token gets 403. The ids it lists would open any visitor's booking.
   */
  const perronClient = process.env.ONDEMAND_PERRON_CLIENT_ID ?? 'perron';
  const backOffice = async (c: import('hono').Context<Env>, next: () => Promise<void>) => {
    const t = (c.req.header('authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (core.tokens.get(t)?.clientId !== perronClient) {
      c.set('summary', 'Refused: back office is for the Perron only');
      return problem(c, 403, 'FORBIDDEN', 'Only mybuxi\'s own back office may do this');
    }
    await next();
  };
  api.use('/x-operations', backOffice);
  api.use('/x-operator-cancel', backOffice);
  api.use('/bookings/:bookingId/fulfillments/:fid/x-operator-cancel', backOffice);
  api.use('/x-passes/:number/x-cancel', backOffice);
  /** Not OSDM: the operator's back office (its Perron portal) cancels one passenger's ticket. */
  api.post('/bookings/:bookingId/fulfillments/:fid/x-operator-cancel', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    if (!body.reason || !OPERATOR_CANCEL_REASONS.includes(body.reason as OperatorCancelReason)) return problem(c, 400, 'BAD_REQUEST', `reason must be one of ${OPERATOR_CANCEL_REASONS.join(', ')}`);
    return cancelRider(c, body.reason);
  });

  const tripSearch = async (c: import('hono').Context<Env>) => {
    // OSDM's trip search has no rider count; a van must seat the whole party, so the mock reads it from the
    // fields parameters.numberOfPassengers (what Plaza sends) or the extensions anonymousPassengerSpecifications
    // (as in POST /offers) or passengers (a number). One seat per traveller, small children included.
    const q = (await c.req.json().catch(() => null)) as (TripSearchCriteria & { passengers?: number; anonymousPassengerSpecifications?: AnonymousPassengerSpecification[]; parameters?: { numberOfPassengers?: number } }) | null;
    if (!q?.origin || !q.destination) return problem(c, 400, 'BAD_REQUEST', 'origin and destination are required');
    const fromAsked = pointOf(q.origin);
    const toAsked = pointOf(q.destination);
    if (!fromAsked || !toAsked) return problem(c, 400, 'UNKNOWN_PLACE', 'Places must be a stop of the zone (StopPlaceRef) or a GeoPositionRef');
    const t = q.departureTime ?? q.arrivalTime;
    if (!t) return problem(c, 400, 'BAD_REQUEST', 'departureTime or arrivalTime is required');
    // The stops the van comes to: the places asked, or the nearest stops served that day (the traveller walks).
    const day = new Date(t);
    const fromSnap = snap(fromAsked, day);
    const toSnap = snap(toAsked, day);
    const refused = 'refused' in fromSnap ? fromSnap.refused : 'refused' in toSnap ? toSnap.refused : null;
    const from = 'refused' in fromSnap ? fromAsked : fromSnap;
    const to = 'refused' in toSnap ? toAsked : toSnap;
    // A walk to the stop first: the van comes once the traveller is there; by arrival, the walk after the ride counts too.
    const walkIn = (from.asked?.minutes ?? 0) * 60_000;
    const walkOut = (to.asked?.minutes ?? 0) * 60_000;
    const asked = q.arrivalTime ? new Date(Date.parse(q.arrivalTime) - walkOut - driveMinutes(from, to) * 60_000) : new Date(Date.parse(t) + walkIn);
    const seats = Math.max(1, Number(q.parameters?.numberOfPassengers ?? q.anonymousPassengerSpecifications?.length ?? q.passengers ?? 1) || 1);
    if (seats > VEHICLES[0]!.seats) return problem(c, 422, 'PARTY_TOO_LARGE', `A van seats ${VEHICLES[0]!.seats}; book a party of ${seats} as two rides`);
    const out: TripCollectionResponse = { id: newId('tc_', 12), trips: [] };
    const warn = (title: string) => { out.problems = [{ code: 'NO_TRIP', title, status: 200 }]; };
    if (refused) {
      warn(refused);
    } else if (from.stopId === to.stopId || haversineKm2(from, to) < 0.3) {
      warn(from.stopId === to.stopId ? `${from.name} is the nearest stop to both places: walk` : 'Pickup and drop-off are the same place');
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
    const who = c.req.header('requestor') === 'paths' ? `Paths seat check, ${seats} seat${seats === 1 ? '' : 's'}: ` : '';
    c.set('summary', `${who}${out.trips.length} ride${out.trips.length === 1 ? '' : 's'} ${from.name} → ${to.name}: ${why}`);
    return c.json(out);
  };
  api.post('/trips-collection', tripSearch);
  api.post('/trips-collections', tripSearch);

  api.post('/offers', async (c) => {
    const req = (await c.req.json().catch(() => null)) as OfferCollectionRequest | null;
    if (req && !req.tripIds?.length && req.nonTripSearchCriteria) return passOffers(c, req);
    if (!req?.tripIds?.length) return problem(c, 400, 'BAD_REQUEST', 'Offers need tripIds from POST /trips-collection, or nonTripSearchCriteria for a pass');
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
      const o = offerOf(t.trip, req.anonymousPassengerSpecifications, passes, rideZones(meta.from, meta.to));
      offers.push(o);
      trips.push(t.trip);
      core.offers.set(o.offerId, { offer: o, trip: t.trip, passengers: req.anonymousPassengerSpecifications, createdAt: Date.now(), basketId: c.get('basket') });
    }
    const total = offers[0] ? (offers[0].offerSummary?.minimalPrice.amount ?? 0) / 100 : 0;
    const shown = (offers[0]?.admissionOfferParts ?? []).map((p) => (p as { 'x-cardRefused'?: string })['x-cardRefused'] ?? (p.summary?.includes('pass') || p.summary?.includes('card') || p.summary?.includes('% off') ? p.summary.replace('mybuxi ride, ', '') : '')).filter(Boolean);
    c.set('summary', `${offers.length} offer${offers.length === 1 ? '' : 's'}: ${fmt(total)} for ${req.anonymousPassengerSpecifications.length} rider${req.anonymousPassengerSpecifications.length === 1 ? '' : 's'}${shown.length ? ` (${shown.join('; ')})` : ''}`);
    return c.json({ offers, trips, anonymousPassengerSpecifications: req.anonymousPassengerSpecifications });
  });

  /** Passes: one offer per product asked (offerSearchCriteria.productTags, else all), for the first passenger, from validFrom. */
  function passOffers(c: import('hono').Context<Env>, req: OfferCollectionRequest) {
    const pax = req.anonymousPassengerSpecifications ?? [];
    if (pax.length !== 1) return problem(c, 400, 'BAD_REQUEST', 'A pass is for one person: give one anonymousPassengerSpecification');
    const tags = (req.offerSearchCriteria?.productTags ?? []).filter(isPassProduct);
    const products = tags.length ? tags : (Object.keys(PASS_PRODUCTS) as PassProduct[]);
    const from = req.nonTripSearchCriteria?.validFrom ?? new Date().toISOString();
    // Extension: the fare zones of a weekly or monthly pass (offerSearchCriteria x-zones, zone ids); none = Andermatt / Hospental.
    const zones = passZones((req.offerSearchCriteria as { 'x-zones'?: unknown } | undefined)?.['x-zones']);
    if (!zones) return problem(c, 400, 'BAD_REQUEST', `x-zones must be zone ids: ${GOTTHARD.zones.map((z) => z.id).join(', ')}`);
    if (Date.parse(from) < Date.now() - 86400_000) return problem(c, 400, 'BAD_REQUEST', 'A pass cannot start in the past');
    if (Date.parse(from) > Date.now() + 60 * 86400_000) return problem(c, 400, 'BAD_REQUEST', 'A pass can be bought at most 60 days ahead');
    const now = new Date();
    const offers: Offer[] = products.map((product) => {
      const def = PASS_PRODUCTS[product];
      const v = validity(product, from);
      const pz = def.rides ? undefined : zones;
      const price = passPrice(product, zones);
      const name = pz ? `${def.name}, ${pz.length === 1 ? 'zone' : `${pz.length} zones`} ${zoneNames(pz)}` : def.name;
      const part = {
        id: newId('aop_', 10), summary: name, createdOn: now.toISOString(), validFrom: v.validFrom, validUntil: v.validUntil, price: chf(price),
        offerMode: 'INDIVIDUAL', passengerRefs: [pax[0]!.externalRef], refundable: 'WITH_CONDITION', exchangeable: 'NO',
        products: [{ productId: product, legIds: [] }], availableFulfillmentOptions: [{ type: 'ETICKET', media: 'MOBILE_DEVICE' }],
      } as unknown as AdmissionOfferPart;
      const o: Offer = {
        offerId: newId('of_', 16), summary: def.name, createdOn: now.toISOString(), preBookableUntil: new Date(now.getTime() + 30 * 60_000).toISOString(),
        passengerRefs: [pax[0]!.externalRef],
        products: [{ id: product, code: product, owner: ISSUER, summary: def.name, flexibility: 'SEMI_FLEX', isTrainBound: false }],
        admissionOfferParts: [part],
        offerSummary: { minimalPrice: chf(price), overallServiceClass: { type: 'STANDARD', name: def.name }, overallFlexibility: 'SEMI_FLEX' },
        ...(pz ? { 'x-zones': pz.map((id) => ({ id, name: zoneNames([id]) })) } : {}),
      } as Offer;
      core.offers.set(o.offerId, { offer: o, passengers: pax, createdAt: Date.now(), basketId: c.get('basket'), meta: { pass: { product, ...v, ...(pz ? { zones: pz } : {}) } } satisfies PassOfferMeta });
      return o;
    });
    c.set('summary', `${offers.length} pass offer${offers.length === 1 ? '' : 's'} from ${from.slice(0, 10)}: ${offers.map((o) => `${o.summary} ${fmt(o.offerSummary!.minimalPrice.amount / 100)}`).join(', ')}`);
    return c.json({ offers, anonymousPassengerSpecifications: pax });
  }

  core.mountBookings(api);

  const passView = (p: IssuedPass) => ({
    number: p.number, product: p.product, name: PASS_PRODUCTS[p.product].name, status: p.status, validFrom: p.validFrom, validUntil: p.validUntil,
    ...(p.left !== undefined ? { left: p.left } : {}),
    ...(p.zones ? { zones: p.zones.map((id) => ({ id, name: zoneNames([id]) })) } : {}),
    ...(p.holder ? { holder: `${p.holder.firstName} ${p.holder.lastName}`, holderFirstName: p.holder.firstName, holderLastName: p.holder.lastName, holderDateOfBirth: p.holder.dateOfBirth } : {}),
  });

  /** Not OSDM: a pass by its number (what a controller's app reads), for the shop to show what is left. */
  api.get('/x-passes/:number', (c) => {
    const p = passes.issued.get(c.req.param('number').trim().toUpperCase());
    if (!p) return problem(c, 404, 'PASS_NOT_FOUND', 'No pass with this number');
    if (p.basketId) c.set('basket', p.basketId);
    c.set('summary', `Pass read: ${PASS_PRODUCTS[p.product].name} ${p.number}${p.left !== undefined ? `, ${p.left} fields left` : ''}`);
    return c.json(passView(p));
  });
  /** Not OSDM: mybuxi withdraws a pass (its back office, or the Perron portal). The pass stays, cancelled. */
  api.post('/x-passes/:number/x-cancel', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string };
    // A withdrawal needs no reason (the pass's ticket then carries none); a known one may be given.
    const reason = OPERATOR_CANCEL_REASONS.includes(body.reason as OperatorCancelReason) ? (body.reason as OperatorCancelReason) : null;
    const p = passes.issued.get(c.req.param('number').trim().toUpperCase());
    if (!p) return problem(c, 404, 'PASS_NOT_FOUND', 'No pass with this number');
    if (p.status !== 'valid') return problem(c, 409, 'PASS_NOT_VALID', `The pass is ${p.status}`);
    // A pass sold through a booking: its ticket is cancelled too, as for a ride, and the seller hears of it
    // (FULFILLMENT_CHANGED), so the shop puts the price in refund pending and the holder's wallet shows it.
    const b = core.bookings.get(p.bookingId);
    const f = b?.booking.fulfillments?.find((x) => x.status === 'FULFILLED');
    if (b && f) {
      const r = core.operatorCancel(b.booking.id, f.id, reason);
      if (r.ok) webhook(r.b, 'FULFILLMENT_CHANGED', `Pass ${p.number} cancelled by mybuxi`, { fulfillmentIds: [r.f.id], passengerIds: r.passengerIds });
    }
    p.status = 'cancelled';
    if (p.basketId) c.set('basket', p.basketId);
    c.set('summary', `Pass cancelled by mybuxi: ${PASS_PRODUCTS[p.product].name} ${p.number}`);
    note('ondemand', 'note', `Pass cancelled by mybuxi: ${p.number}`, { ...(p.basketId ? { basketId: p.basketId } : {}) });
    return c.json(passView(p));
  });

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
    c.set('summary', 'Zone sent: mybuxi Gotthardregion');
    // Extensions: the virtual stops and the fare zones (with the summer season of the summer zones).
    return c.json({ zones: [z], 'x-stops': STOPS, 'x-fareZones': GOTTHARD.zones, 'x-summerSeason': GOTTHARD.summerSeason, 'x-tariff': GOTTHARD.tariff });
  });

  /**
   * Not OSDM: mybuxi's dispatch as its back office (and its Perron portal) sees it: the vans, and the runs between
   * from and to (default: from now on for 36 hours). A run is a van trip that pools rides going the same way; each
   * ride is one booking (or a seeded ride of someone else, kind background, no booking). Riders, by the provider's
   * passenger id, with their ticket and the mybuxi pass or card they showed.
   */
  api.get('/x-operations', (c) => {
    const from = Date.parse(c.req.query('from') ?? '') || Date.now() - 3 * 3600_000;
    const to = Date.parse(c.req.query('to') ?? '') || from + 36 * 3600_000;
    const runs = new Map<string, { id: string; vehicleId: string; start: string; end: string; seats: number; rides: unknown[] }>();
    for (const r of [...dispatcher.rides].sort((a, b) => Date.parse(a.pickup) - Date.parse(b.pickup))) {
      if (Date.parse(r.dropoff) < from || Date.parse(r.pickup) >= to) continue;
      const b = r.bookingId ? core.bookings.get(r.bookingId) : undefined;
      const run = runs.get(r.poolId) ?? { id: r.poolId, vehicleId: r.vehicleId, start: r.pickup, end: r.dropoff, seats: 0, rides: [] };
      if (r.pickup < run.start) run.start = r.pickup;
      if (r.dropoff > run.end) run.end = r.dropoff;
      run.seats += r.seats;
      const uses = b ? usesOf(b) : [];
      run.rides.push({
        id: r.id, kind: r.kind, seats: r.seats, from: r.from.name, to: r.to.name, pickup: r.pickup, dropoff: r.dropoff, windowStart: r.windowStart, windowEnd: r.windowEnd,
        ...(b ? {
          bookingId: b.booking.id, bookingCode: b.booking.bookingCode, bookingStatus: b.status, status: rideStatus(b).status,
          riders: core.ridersOf(b).map((pid) => {
            const f = (b.booking.fulfillments ?? []).find((x) => x.fulfillmentParts?.some((p) => p.passengerRef === pid));
            const p = b.booking.passengers.find((x) => x.id === pid);
            const card = p ? Passes.operatorCard(p) : undefined;
            const use = uses.find((u) => u.passengerRef === pid);
            return {
              passengerId: pid, ...(f ? { fulfillmentId: f.id, ticketStatus: f.status } : {}),
              ...(use ? { pass: use.number } : card?.code ? { card: card.code, ...(card.number ? { cardNumber: card.number } : {}) } : {}),
            };
          }),
        } : {}),
      });
      runs.set(r.poolId, run);
    }
    c.set('skipLog', true);
    return c.json({
      vehicles: VEHICLES.map((v) => ({ id: v.id, name: v.name, plate: v.plate, seats: v.seats, depot: v.depot.name })),
      runs: [...runs.values()],
    });
  });

  /**
   * Not OSDM: the operator cancels many tickets at once (a whole booking, a van run, a van's runs). Every ticket
   * named (bookingId + fulfillmentId) and every confirmed ticket on the runs named (poolIds) is cancelled, one
   * FULFILLMENT_CHANGED per booking; seeded rides of others on those runs are taken off. basketId limits it to the
   * bookings of one basket (the public demo), other bookings on a run stay.
   */
  api.post('/x-operator-cancel', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { reason?: string; fulfillments?: { bookingId: string; fulfillmentId: string }[]; runs?: string[]; basketId?: string };
    const reason = body.reason as OperatorCancelReason;
    if (!reason || !OPERATOR_CANCEL_REASONS.includes(reason)) return problem(c, 400, 'BAD_REQUEST', `reason must be one of ${OPERATOR_CANCEL_REASONS.join(', ')}`);
    const want = new Map<string, Set<string>>();
    const add = (bid: string, fid: string) => (want.get(bid) ?? want.set(bid, new Set()).get(bid)!).add(fid);
    for (const x of body.fulfillments ?? []) if (x?.bookingId && x.fulfillmentId) add(x.bookingId, x.fulfillmentId);
    const pools = new Set(body.runs ?? []);
    let dropped = 0;
    let skipped = 0;
    for (const r of [...dispatcher.rides]) {
      if (!pools.has(r.poolId)) continue;
      if (r.kind === 'background') {
        if (!body.basketId) { dispatcher.remove(r.id); dropped += 1; }
        continue;
      }
      const b = r.bookingId ? core.bookings.get(r.bookingId) : undefined;
      if (!b || b.status !== 'FULFILLED') continue;
      if (body.basketId && b.basketId !== body.basketId) { skipped += 1; continue; }
      for (const f of b.booking.fulfillments ?? []) if (f.status === 'FULFILLED') add(b.booking.id, f.id);
    }
    const cancelled: { bookingId: string; bookingCode?: string; fulfillmentIds: string[] }[] = [];
    const refused: { bookingId: string; fulfillmentId: string; detail: string }[] = [];
    for (const [bid, fids] of want) {
      const b = core.bookings.get(bid);
      if (body.basketId && b && b.basketId !== body.basketId) { skipped += fids.size; continue; }
      const done: string[] = [];
      const pax: string[] = [];
      for (const fid of fids) {
        const r = core.operatorCancel(bid, fid, reason);
        if (!r.ok) { refused.push({ bookingId: bid, fulfillmentId: fid, detail: r.detail }); continue; }
        done.push(fid);
        pax.push(...r.passengerIds);
      }
      if (!done.length || !b) continue;
      cancelled.push({ bookingId: bid, ...(b.booking.bookingCode ? { bookingCode: b.booking.bookingCode } : {}), fulfillmentIds: done });
      note('ondemand', 'note', `mybuxi cancelled ${done.length} ticket${done.length > 1 ? 's' : ''} of ${b.booking.bookingCode} (${reason.replace(/_/g, ' ')})`, { basketId: b.basketId });
      webhook(b, 'FULFILLMENT_CHANGED', `${done.length} ticket${done.length > 1 ? 's' : ''} cancelled by mybuxi`, { fulfillmentIds: done, passengerIds: pax });
    }
    const n = cancelled.reduce((s, x) => s + x.fulfillmentIds.length, 0);
    if (body.basketId) c.set('basket', body.basketId);
    c.set('summary', `mybuxi cancelled ${n} ticket${n === 1 ? '' : 's'}${dropped ? ` and ${dropped} other ride${dropped > 1 ? 's' : ''}` : ''} (${reason.replace(/_/g, ' ')})`);
    return c.json({ cancelled, dropped, skipped, refused });
  });

  app.route('/', api);

  // ── Ride playback and webhooks ────────────────────────────────────────────────────
  function webhook(b: StoredBooking, type: BookingEventType, summary: string, about?: { fulfillmentIds: string[]; passengerIds: string[] }) {
    const ev: BookingEvent = {
      id: newId('evt_', 14), eventType: type, createdOn: new Date().toISOString(), bookingId: b.booking.id, summary, ...(about ?? {}),
      _links: [
        { rel: 'booking', href: `${info.publicUrl}/bookings/${b.booking.id}` },
        { rel: 'x-ride-status', href: `${info.publicUrl}/bookings/${b.booking.id}/x-ride-status` },
        ...(about?.fulfillmentIds ?? []).map((f) => ({ rel: 'fulfillment', href: `${info.publicUrl}/fulfillments/${f}` })),
      ],
    };
    const headers: Record<string, string> = { 'User-Agent': 'mybuxi-OSDM-mock/1.0' };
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
    // Narrower, never wider: a window that ends at the pick-up (a ride to a train) still ends there.
    const start = Math.max(Date.parse(ride.windowStart), p - half * 60_000);
    const end = Math.min(Date.parse(ride.windowEnd), p + half * 60_000);
    setWindow(b, new Date(start), new Date(end));
    step(b, 'WINDOW_NARROWED', `${why}: pickup now ${hhmm(start)}–${hhmm(end)}`);
    webhook(b, 'BOOKING_TRIP_CHANGED', `pickup window narrowed to ${hhmm(start)}–${hhmm(end)}`);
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
      status: b.status === 'RELEASED' || b.status === 'REFUNDED' || b.status === 'CANCELLED' ? 'CANCELLED' : m?.ride.status ?? 'BOOKED',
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
      fareZones: GOTTHARD.zones.map((z) => ({ id: z.id, name: z.name, summer: z.summer, polygon: z.polygon.coordinates[0] })),
      vehicles: dispatcher.vehiclePositions(positions).map((p) => ({ ...p.vehicle, depot: p.vehicle.depot.name, lat: p.lat, lon: p.lon })),
      rides: dispatcher.rides.filter((r: Ride) => Date.parse(r.dropoff) > Date.now() - 3 * 3600_000).sort((a, b) => Date.parse(a.pickup) - Date.parse(b.pickup)).slice(0, 80)
        .map((r) => ({ id: r.id, from: r.from.name, to: r.to.name, fromPt: [r.from.lat, r.from.lon], toPt: [r.to.lat, r.to.lon], seats: r.seats, pickup: r.pickup, dropoff: r.dropoff, windowStart: r.windowStart, windowEnd: r.windowEnd, vehicleId: r.vehicleId, kind: r.kind, bookingId: r.bookingId, basketId: r.basketId, poolId: r.poolId })),
      searches: searches.filter((s) => !basket || s.basketId === basket),
      passes: [...passes.issued.values()].filter((p) => !basket || p.basketId === basket || p.uses.some((u) => core.bookings.get(u.bookingId)?.basketId === basket))
        .map((p) => ({ number: p.number, product: p.product, name: PASS_PRODUCTS[p.product].name, status: p.status, validFrom: p.validFrom, validUntil: p.validUntil, left: p.left, uses: p.uses.filter((u) => !u.back).length })),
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

/**
 * A stop by stop number (a station), mybuxi stop id or "urn:x_mybuxi:stop:<id>", or a geo position (taken to
 * the nearest stop by `snap`). A station's number not among the stops: its position, if Plaza sent one.
 */
function pointOf(ref: unknown): Point | null {
  const r = ref as { stopPlaceRef?: string; latitude?: number; longitude?: number; objectType?: string; name?: string; geoPosition?: { latitude: number; longitude: number } };
  if (r.stopPlaceRef) {
    const n = stopNumberOf(r.stopPlaceRef);
    const s = STOPS.find((x) => (n && x.uic === n) || x.id === r.stopPlaceRef || r.stopPlaceRef === `urn:x_mybuxi:stop:${x.id}`);
    if (s) return stopPoint(s);
    return r.geoPosition ? { name: r.name ?? r.stopPlaceRef, lat: r.geoPosition.latitude, lon: r.geoPosition.longitude } : null;
  }
  if (typeof r.latitude === 'number' && typeof r.longitude === 'number') {
    return { name: r.name ?? `Point ${r.latitude.toFixed(4)}, ${r.longitude.toFixed(4)}`, lat: r.latitude, lon: r.longitude };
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

/** The fare zones of a ride between two stops (ids), by road; one zone when the ends are not stops. */
function rideZones(from: Point, to: Point): string[] {
  const a = from.stopId ? mybuxiStop(from.stopId) : undefined;
  const b = to.stopId ? mybuxiStop(to.stopId) : undefined;
  const zones = a && b ? zonesBetween(a.zone, b.zone).map((z) => z.id) : [];
  return zones.length ? zones : [...DEFAULT_PASS_ZONES];
}

/**
 * The pick-up window a shop asks for a booked ride (extension `x-pickupWindow` {start, end} on the offer it books):
 * kept when it holds the pick-up and lies within WINDOW_MIN of it on both sides, else none (the operator's stays).
 */
export function pickupWindowAsked(req: { offers?: unknown[] }, offerId: string | undefined, pickup: string): { start: string; end: string } | undefined {
  const sel = (req.offers ?? []).find((o) => (o as { offerId?: string }).offerId === offerId) as { 'x-pickupWindow'?: { start?: unknown; end?: unknown } } | undefined;
  const w = sel?.['x-pickupWindow'];
  if (!w || typeof w.start !== 'string' || typeof w.end !== 'string') return undefined;
  const s = Date.parse(w.start), e = Date.parse(w.end), p = Date.parse(pickup), slack = WINDOW_MIN * 60_000;
  if (!Number.isFinite(s) || !Number.isFinite(e) || s > p || e < p || s >= e || s < p - slack || e > p + slack) return undefined;
  return { start: new Date(s).toISOString(), end: new Date(e).toISOString() };
}

function tripOf(from: Point, to: Point, o: Option, seats: number): Trip & { 'x-seatsAvailable': number; 'x-zones': { id: string; name: string }[]; 'x-walk'?: unknown } {
  const id = newId('odt_', 14);
  const leg: ContinuousLeg = {
    start: placeOf(from), end: placeOf(to),
    service: { continuousMode: DEMAND_RESPONSIVE, mode: 'bus', publishedServiceName: 'mybuxi', originText: from.name, destinationText: to.name, operatingDayRef: o.pickup.toISOString().slice(0, 10), journeyRef: `mybuxi:${o.poolId}` },
    timeWindowStart: o.windowStart.toISOString(), timeWindowEnd: o.windowEnd.toISOString(),
    duration: isoDuration((o.dropoff.getTime() - o.pickup.getTime()) / 60_000),
  };
  return {
    id, direction: 'OUT_BOUND', startTime: o.pickup.toISOString(), endTime: o.dropoff.toISOString(), duration: leg.duration!, transfers: 0,
    origin: leg.start.ref, destination: leg.end.ref, legs: [{ id: `${id}_1`, continuousLeg: leg }],
    // Extension: seats left in the van for this run once the party is on board (pooled riders counted).
    'x-seatsAvailable': Math.max(0, o.vehicle.seats - o.pooledWith.reduce((s, r) => s + r.seats, 0) - seats),
    // Extensions: the walk from the place asked to the stop and from the stop to the place asked; the fare zones.
    ...(from.asked || to.asked ? { 'x-walk': { ...(from.asked ? { toPickup: from.asked } : {}), ...(to.asked ? { fromDropOff: to.asked } : {}) } } : {}),
    'x-zones': rideZones(from, to).map((id) => ({ id, name: GOTTHARD.zones.find((z) => z.id === id)?.name ?? id })),
    summary: `mybuxi ${from.name} → ${to.name}, pickup ${hhmm(o.windowStart.toISOString())}–${hhmm(o.windowEnd.toISOString())}${o.pooledWith.length ? ', shared ride' : ''}${o.shiftMin ? `, ${o.shiftMin} min later than asked` : ''}`,
  };
}

/** mybuxi fare (tariff.ts): CHF 8 a rider for one zone, CHF 5 each further zone, children under 12 free with an adult, 12-15 half; passes and 10 % cards per rider. GA and Half Fare give nothing. */
function offerOf(trip: Trip, pax: AnonymousPassengerSpecification[], passes: Passes, zones: string[]): Offer {
  const now = new Date();
  const dep = new Date(trip.startTime);
  const ws = new Date(trip.legs[0]!.continuousLeg!.timeWindowStart!);
  const fares: RiderFare[] = passes.fares(pax, (p) => ageOf(p, dep), dep, undefined, zones);
  const parts: AdmissionOfferPart[] = pax.map((p, i) => {
    const f = fares[i]!;
    return {
      id: newId('aop_', 10), summary: f.summary, createdOn: now.toISOString(),
      validFrom: ws.toISOString(), validUntil: trip.endTime, price: chf(f.centimes / 100), tripCoverage: { coveredTripId: trip.id }, offerMode: 'INDIVIDUAL',
      passengerRefs: [p.externalRef], refundable: 'WITH_CONDITION', exchangeable: 'NO', products: [{ productId: 'MYBUXI-RIDE', legIds: [trip.legs[0]!.id] }],
      availableFulfillmentOptions: [{ type: 'ETICKET', media: 'MOBILE_DEVICE' }],
      ...(f.applied.length ? { appliedReductions: f.applied } : {}),
      // Extensions: why a card the rider showed does not count; the 10-ride card fields this ride takes.
      ...(f.refused ? { 'x-cardRefused': f.refused } : {}),
      ...(f.use ? { 'x-use': f.use } : {}),
    } as AdmissionOfferPart;
  });
  const total = parts.reduce((s, p) => s + p.price.amount, 0) / 100;
  return {
    offerId: newId('of_', 16), summary: trip.summary, createdOn: now.toISOString(),
    preBookableUntil: new Date(Math.min(dep.getTime(), now.getTime() + 30 * 60_000)).toISOString(),
    passengerRefs: pax.map((p) => p.externalRef),
    products: [{ id: 'MYBUXI-RIDE', code: 'MYBUXI-RIDE', owner: '9039', summary: 'mybuxi ride in the Gotthard zone', flexibility: 'SEMI_FLEX', isTrainBound: false }],
    tripCoverage: { coveredTripId: trip.id },
    admissionOfferParts: parts,
    offerSummary: { minimalPrice: chf(total), overallServiceClass: { type: 'STANDARD', name: 'Shared ride' }, overallFlexibility: 'SEMI_FLEX' },
  };
}
