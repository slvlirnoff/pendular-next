/**
 * Plaza's two OSDM gateways: SBB SMAPI 1.1.29 for trains, and the on-demand operator (mybuxi Gotthard,
 * OSDM 3.12 trips with a DEMAND_RESPONSIVE ContinuousLeg). Both share offers, bookings, fulfillments and
 * refund offers; the on-demand gateway adds the trip search, on-hold offers and zones.
 * Same code against the mocks and the real gateways: only base URLs and credentials change.
 */
import { createOsdmClient, OsdmError, priceValue, rideSpec, stopNumberOf, stopRef, SWISS_CARDS, type OsdmClient, type smapi, type ondemand } from '@pareto/osdm';
import type { Card, Money, PassKind, Place, Ride, Segment, SegmentBooking, SegmentOffer, SegmentTicket, TimeWindow, Traveller } from '../domain/types.js';
import { ageOn } from '../store.js';
import { zurichOffset } from '../time.js';

export interface GatewayConfig {
  base: string;
  tokenUrl?: string;
  clientId?: string;
  clientSecret?: string;
  scope?: string;
  requestor?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export const toMoney = (p: smapi.Price | undefined | null): Money => ({ amount: Math.round(priceValue(p) * 100), currency: p?.currency ?? 'CHF' });

function cards(card: Card): smapi.CardReference[] {
  if (card === 'half-fare') return [{ ...SWISS_CARDS.halfFare }];
  if (card === 'ga') return [{ ...SWISS_CARDS.ga2 }];
  if (card === 'junior') return [{ ...SWISS_CARDS.junior }];
  return [];
}

/** mybuxi's cards (issuer 9039, the operator's code): passes as TRAVEL_PASS / MULTI_RIDE, discount cards as LOYALTY_CARD. */
const OPERATOR_CARDS: Record<PassKind, Pick<smapi.CardReference, 'type' | 'code'>> = {
  'mybuxi-week': { type: 'TRAVEL_PASS', code: 'MYBUXI_WEEK' },
  'mybuxi-month': { type: 'TRAVEL_PASS', code: 'MYBUXI_MONTH' },
  'mybuxi-10': { type: 'MULTI_RIDE', code: 'MYBUXI_10' },
  'gotthard-member': { type: 'LOYALTY_CARD', code: 'GOTTHARD_MEMBER' },
  'andermatt-guest': { type: 'LOYALTY_CARD', code: 'ANDERMATT_GUEST' },
};
export const MYBUXI_ISSUER = '9039';

/** The cards a gateway gets: SBB's for trains; for the on-demand operator, its own pass or card only (it takes no Half Fare or GA). */
function cardsFor(t: Traveller, operator: boolean): smapi.CardReference[] {
  if (!operator) return cards(t.card);
  return t.pass ? [{ ...OPERATOR_CARDS[t.pass.kind], issuer: MYBUXI_ISSUER, number: t.pass.number }] : [];
}

/** OSDM passenger type from the age on the travel day (Swiss rule: children 6-15 pay, under 6 travel free). */
export function passengerType(t: Traveller, on: string): string {
  const age = ageOn(t.birthDate, on);
  if (age < 6) return 'FAMILY_CHILD';
  if (age < 16) return 'YOUTH';
  return 'PERSON';
}

export const anonymousPassengers = (ts: Traveller[], on: string, operator = false): smapi.AnonymousPassengerSpecification[] =>
  ts.map((t) => ({ externalRef: t.id, type: passengerType(t, on), dateOfBirth: t.birthDate, cards: cardsFor(t, operator) }));

/** Every traveller by name (a family: the booker enters partner and children); contact details go on the purchaser. The operator also gets x-swisspass. */
export const passengerSpecs = (ts: Traveller[], on: string, operator = false): smapi.PassengerSpecification[] =>
  ts.map((t) => ({
    externalRef: t.id,
    type: passengerType(t, on),
    dateOfBirth: t.birthDate,
    cards: cardsFor(t, operator),
    detail: { firstName: t.firstName, lastName: t.lastName },
    // The on-demand operator finds a rider by their SwissPass card number (hotline, portal); only a number read from SwissPass.
    ...(operator && t.cardFrom?.number ? { 'x-swisspass': t.cardFrom.number } : {}),
  }));

/** The person who books and pays, who may not travel. */
export const purchaserSpec = (p: { firstName?: string; lastName?: string; email?: string; phone?: string }): smapi.BookingRequest['purchaser'] | undefined =>
  p.email && p.firstName && p.lastName
    ? { externalRef: 'purchaser', detail: { firstName: p.firstName, lastName: p.lastName, email: p.email, ...(p.phone ? { phoneNumber: p.phone } : {}) } }
    : undefined;

/** The cheapest admission offer covering all passengers. */
function pickOffer(r: smapi.OfferCollectionResponse): smapi.Offer | null {
  const offers = (r.offers ?? []).filter((o) => (o.admissionOfferParts?.length ?? 0) > 0 || o.offerSummary);
  const total = (o: smapi.Offer) =>
    o.admissionOfferParts?.length ? o.admissionOfferParts.reduce((n, p) => n + priceValue(p.price), 0) : priceValue(o.offerSummary?.minimalPrice);
  offers.sort((a, b) => total(a) - total(b));
  return offers[0] ?? null;
}

function segmentOffer(o: smapi.Offer): SegmentOffer {
  const parts = o.admissionOfferParts ?? [];
  const amount = parts.length ? parts.reduce((n, p) => n + Math.round(priceValue(p.price) * 100), 0) : Math.round(priceValue(o.offerSummary?.minimalPrice) * 100);
  const currency = parts[0]?.price.currency ?? o.offerSummary?.minimalPrice.currency ?? 'CHF';
  // A part priced for several passengers is split evenly between them.
  const perTraveller: Record<string, number> = {};
  const applied: Record<string, string> = {};
  const refused: Record<string, string> = {};
  for (const p of parts) {
    const ref = p.passengerRefs?.[0];
    const no = (p as { 'x-cardRefused'?: string })['x-cardRefused'];
    if (ref && no) refused[ref] = no;
    if (ref && (p as { appliedReductions?: unknown[] }).appliedReductions?.length && p.summary) applied[ref] = p.summary;
    const refs = p.passengerRefs ?? [];
    const c = Math.round(priceValue(p.price) * 100);
    refs.forEach((r, i) => (perTraveller[r] = (perTraveller[r] ?? 0) + Math.floor(c / refs.length) + (i < c % refs.length ? 1 : 0)));
  }
  return {
    offerId: o.offerId,
    price: { amount, currency },
    ...(Object.keys(perTraveller).length ? { perTraveller } : {}),
    ...(Object.keys(applied).length ? { applied } : {}),
    ...(Object.keys(refused).length ? { refused } : {}),
    // A product without a trip (a pass, a day pass for the family): every part has the same validity.
    ...(parts.length && parts.every((p) => !p.tripCoverage && p.validFrom && p.validUntil) ? { valid: { from: parts[0]!.validFrom!, until: parts[0]!.validUntil! } } : {}),
    summary: o.summary ?? parts[0]?.summary ?? '',
    until: o.preBookableUntil,
    ...(o.products?.some((p) => p.isTrainBound) ? { trainBound: true } : {}),
  };
}

export class NoOffer extends Error {
  constructor(readonly reason: string, readonly detail?: string) {
    super(reason);
  }
}

function problemText(e: unknown): string {
  if (e instanceof OsdmError) return e.problems[0]?.detail ?? e.problems[0]?.title ?? e.message;
  return e instanceof Error ? e.message : String(e);
}
export { problemText };

function shared(client: OsdmClient, cfg: GatewayConfig, operator = false) {
  return {
    /** attempt: a new booking for the same segment (after "More time") needs its own idempotency key. */
    /**
     * accounts: the traveller accounts the provider's Perron files the tickets under (extension x-account on the
     * purchaser and passenger specifications; the provider ignores it).
     */
    async book(basketId: string, s: Segment, ts: Traveller[], purchaser: { firstName?: string; lastName?: string; email?: string; phone?: string }, attempt = 0, accounts: { purchaser?: string; travellers?: Record<string, string> } = {}): Promise<SegmentBooking> {
      if (!s.offer) throw new Error('no offer');
      const pur = purchaserSpec(purchaser);
      const req: smapi.BookingRequest = {
        // A ride: the pick-up window the basket showed (extension; the operator keeps it if it fits its own).
        offers: [{ offerId: s.offer.offerId, passengerRefs: ts.map((t) => t.id), afterSaleByRetailerOnly: null, ...(operator && s.kind === 'ondemand' && s.window ? { 'x-pickupWindow': { start: s.window.start, end: s.window.end } } : {}) } as smapi.BookingRequest['offers'][number]],
        passengerSpecifications: passengerSpecs(ts, s.departure, operator).map((p) => (accounts.travellers?.[p.externalRef] ? ({ ...p, 'x-account': accounts.travellers[p.externalRef] } as typeof p) : p)),
        ...(pur ? { purchaser: accounts.purchaser ? ({ ...pur, 'x-account': accounts.purchaser } as typeof pur) : pur } : {}),
        externalRef: `${basketId}-${s.id}`,
      };
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<smapi.BookingResponse>('/bookings', req, { idempotencyKey: `${basketId}-${s.id}-${s.offer.offerId}-${attempt}` });
      const b = r.booking;
      if (!b) throw new NoOffer('booking refused', r.problems?.[0]?.detail ?? undefined);
      return {
        id: b.id,
        ...(b.bookingCode ? { code: b.bookingCode } : {}),
        ...(b.confirmationTimeLimit ? { holdUntil: b.confirmationTimeLimit } : {}),
        passengers: passengerMap(b),
        status: 'held',
      };
    },
    async confirm(basketId: string, booking: SegmentBooking, lang: string): Promise<SegmentTicket[]> {
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<smapi.FulfillmentCollectionResponse>(`/bookings/${booking.id}/fulfillments`, { issuingLanguage: lang }, { idempotencyKey: `${booking.id}-confirm` });
      return ticketsOf(r.fulfillments ?? [], booking.passengers);
    },
    /** Reads the booking again (after a timeout: did the confirmation go through?). */
    async ticketsOf(basketId: string, booking: SegmentBooking): Promise<SegmentTicket[]> {
      const r = await client.with({ 'X-Plaza-Basket': basketId }).get<smapi.BookingResponse>(`/bookings/${booking.id}`);
      return ticketsOf(r.booking?.fulfillments ?? [], { ...(r.booking ? passengerMap(r.booking) : {}), ...booking.passengers });
    },
    /** The PDF behind a document's downloadLink (fetched with Plaza's credentials, served under Plaza's own link). */
    async document(basketId: string, url: string): Promise<{ body: ArrayBuffer; type: string }> {
      const r = await (cfg.fetch ?? fetch)(url, { headers: { 'X-Plaza-Basket': basketId } });
      if (!r.ok) throw new Error(`ticket document ${r.status}`);
      return { body: await r.arrayBuffer(), type: r.headers.get('content-type') ?? 'application/pdf' };
    },
    async release(basketId: string, bookingId: string): Promise<void> {
      await client.with({ 'X-Plaza-Basket': basketId }).delete(`/bookings/${bookingId}`);
    },
    async refundOffer(basketId: string, bookingId: string, fulfillmentIds: string[]): Promise<{ offerId: string; amount: Money; fee: Money; until?: string }> {
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<smapi.RefundOfferCollectionResponse>(`/bookings/${bookingId}/refund-offers`, { fulfillmentIds });
      const o = r.refundOffers?.[0];
      if (!o) throw new NoOffer('no refund', r.problems?.[0]?.detail ?? undefined);
      return { offerId: o.id, amount: toMoney(o.refundableAmount), fee: toMoney(o.refundFee), ...(o.validUntil ? { until: o.validUntil } : {}) };
    },
    async acceptRefund(basketId: string, bookingId: string, refundOfferId: string): Promise<Money> {
      const r = await client.with({ 'X-Plaza-Basket': basketId }).patch<smapi.RefundOfferResponse>(`/bookings/${bookingId}/refund-offers/${refundOfferId}`, { status: 'CONFIRMED' });
      return toMoney(r.refundOffer?.refundableAmount);
    },
  };
}

/** The booking's passenger ids (pax_1…) to the externalRef Plaza sent (its traveller ids T1…). */
function passengerMap(b: smapi.Booking): Record<string, string> {
  return Object.fromEntries((b.passengers ?? []).filter((p) => p.externalRef).map((p) => [p.id, p.externalRef!]));
}

export { isPdf } from './pdf.js';

/** Issued tickets, one per traveller (or one for all). passengerRef is the booking's passenger id: mapped to Plaza's traveller id. */
function ticketsOf(fs: smapi.Fulfillment[], passengers: Record<string, string> = {}): SegmentTicket[] {
  return fs
    .filter((f) => f.status === 'FULFILLED' || f.status === 'CONFIRMED' || (f.fulfillmentDocuments?.length ?? 0) > 0)
    .map((f) => {
      const pax = f.fulfillmentParts?.find((p) => p.passengerRef)?.passengerRef;
      const ref = pax ? (passengers[pax] ?? pax) : undefined;
      // The barcode a controller scans: the fulfillment part's security feature (QR / Aztec), else none.
      const qr = (f.fulfillmentParts ?? []).flatMap((p) => (p as { securityFeatures?: { type?: string; data?: string }[] }).securityFeatures ?? []).find((x) => x.data)?.data;
      return {
        fulfillmentId: f.id,
        ...(ref ? { passengerRef: ref } : {}),
        ...(f.controlNumber ? { controlNumber: f.controlNumber } : {}),
        ...(qr ? { barcode: qr } : {}),
        documents: (f.fulfillmentDocuments ?? []).map((d) => ({
          format: d.format,
          medium: d.medium,
          type: d.type,
          ...(d.content ? { content: d.content } : {}),
          ...(d.downloadLink ? { downloadLink: d.downloadLink } : {}),
        })),
      };
    });
}

const stopPlace = (n: string): smapi.StopPlaceRef => ({ objectType: 'StopPlaceRef', stopPlaceRef: stopRef(n) });

/** SBB SMAPI 1.1.29. */
export function smapiGateway(cfg: GatewayConfig) {
  const client = createOsdmClient({ ...cfg, requestor: cfg.requestor ?? 'plaza-demo' });
  const base = shared(client, cfg);
  return {
    ...base,
    /** Price the train rides of a segment: tripSpecifications when every ride has its stops, else a search by origin and destination. */
    async offer(basketId: string, s: Segment, ts: Traveller[]): Promise<SegmentOffer> {
      if (s.product) return this.productOffer(basketId, s, ts);
      const withStops = s.rides.length > 0 && s.rides.every((r) => r.fromStop && r.toStop);
      const req: smapi.OfferCollectionRequest = { anonymousPassengerSpecifications: anonymousPassengers(ts, s.departure) };
      if (withStops) {
        req.tripSpecifications = [
          {
            externalRef: s.id,
            isPartOfInternationalTrip: false,
            legs: s.rides.map((r, i) => ({
              externalRef: `${s.id}-${i}`,
              // With every stop in between, the operator and the train: SBB prices it from the national fares.
              timedLeg: r.fare ? rideSpec(r.fare) : {
                start: { stopPlaceRef: stopPlace(r.fromStop!), serviceDeparture: { timetabledTime: zurichOffset(r.departure) } },
                end: { stopPlaceRef: stopPlace(r.toStop!), serviceArrival: { timetabledTime: zurichOffset(r.arrival) } },
                service: {
                  operatingDayRef: zurichOffset(r.departure).slice(0, 10),
                  publishedServiceName: r.line,
                  vehicleNumbers: r.tripId ? [r.tripId] : [],
                  carriers: [{ ref: 'urn:uic:rics:1185', ...(r.operator ? { name: r.operator } : {}) }],
                },
              },
            })),
          },
        ];
      } else {
        if (!s.from.stop || !s.to.stop) throw new NoOffer('no stop numbers');
        req.tripSearchCriteria = {
          origin: stopPlace(s.from.stop),
          destination: stopPlace(s.to.stop),
          departureTime: zurichOffset(s.departure),
        } as smapi.TripSearchCriteria;
      }
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<smapi.OfferCollectionResponse>('/offers', req);
      const o = pickOffer(r);
      if (!o) throw new NoOffer('no train offer', r.problems?.[0]?.detail ?? undefined);
      return segmentOffer(o);
    },
    /**
     * An SBB product without a trip (Day Pass, Swiss Travel Pass) for every traveller: OSDM non-trip offer from the
     * first day, the product asked as a product tag, the offer of the class picked. SBB's cards go along (Half Fare,
     * GA, Junior), they set each traveller's price. The reason SBB gives when it makes no offer is shown as it is.
     */
    async productOffer(basketId: string, s: Segment, ts: Traveller[]): Promise<SegmentOffer> {
      const p = s.product!;
      const req: smapi.OfferCollectionRequest = {
        nonTripSearchCriteria: { validFrom: zurichOffset(p.validFrom) },
        offerSearchCriteria: { productTags: [p.code] },
        anonymousPassengerSpecifications: anonymousPassengers(ts, p.validFrom),
      };
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<smapi.OfferCollectionResponse>('/offers', req);
      const cls = p.travelClass === 1 ? 'FIRST' : 'SECOND';
      const o = (r.offers ?? []).find((x) => x.products?.some((y) => (y.code === p.code || y.id === p.code || y.id?.startsWith(`${p.code}_`)) && (!y.travelClass || y.travelClass === cls)));
      if (!o) {
        const why = r.problems?.[0]?.detail ?? undefined;
        throw new NoOffer(why ? why.replace(/traveller (T\d+)/, (_, id: string) => ts.find((t) => t.id === id)?.firstName || id) : 'no offer for this product', why);
      }
      return segmentOffer(o);
    },
  };
}
export type SmapiGateway = ReturnType<typeof smapiGateway>;

/** A pick-up the on-demand gateway proposes. */
export interface RideOption {
  tripId: string;
  window: TimeWindow;
  departure: string;
  arrival: string;
  from: Place;
  to: Place;
  service?: string;
  /** Seats left in the vehicle after this party (x-seatsAvailable), when the gateway says. */
  seats?: number;
  /** The whole party fits (seats left ≥ 0). */
  fits: boolean;
  /** The operator's fare zones the ride goes through (x-zones), when it has zones. */
  zones?: { id: string; name: string }[];
  /** The walk to the operator's stop and from it, when the place asked is not a stop (x-walk). */
  walk?: { toPickup?: RideWalk; fromDropOff?: RideWalk };
}
export interface RideWalk {
  /** The place asked. */
  name: string;
  metres: number;
  minutes: number;
}

const placeOf = (p: smapi.Place | undefined, fallback: Place): Place => {
  if (!p) return fallback;
  const n = stopNumberOf(p.id);
  return {
    name: (p as { name?: string }).name ?? fallback.name,
    ...(n ? { stop: n } : fallback.stop ? { stop: fallback.stop } : {}),
    ...(p.geoPosition ? { coord: [p.geoPosition.longitude, p.geoPosition.latitude] as [number, number] } : fallback.coord ? { coord: fallback.coord } : {}),
  };
};

/** A position goes with its name (an extension the mocks read), so the operator's ride says it too. */
const placeRef = (p: Place): smapi.PlaceRef =>
  (p.coord ? { objectType: 'GeoPositionRef', longitude: p.coord[0], latitude: p.coord[1], ...(p.name ? { name: p.name } : {}) } : stopPlace(p.stop!)) as smapi.PlaceRef;

/** The on-demand operator (OSDM 3.12). */
export function onDemandGateway(cfg: GatewayConfig) {
  const client = createOsdmClient({ ...cfg, requestor: cfg.requestor ?? 'plaza-demo' });
  const base = shared(client, cfg, true);
  return {
    ...base,
    async zones(): Promise<ondemand.ZoneDefinition[]> {
      const r = await client.get<ondemand.ZoneCollectionResponse>('/zones');
      return r.zones ?? [];
    },
    /** Pick-ups around a time (the operator answers a window of ±15 min by default). */
    /**
     * Pick-ups for the whole party. OSDM's trip search has no rider count: the party goes as
     * anonymousPassengerSpecifications (extension agreed with the mocks), plus numberOfPassengers.
     */
    async rides(basketId: string, from: Place, to: Place, at: string, party: Traveller[] | number): Promise<RideOption[]> {
      const people = typeof party === 'number' ? Array.from({ length: party }, (_, i): Traveller => ({ id: `P${i + 1}`, firstName: '', lastName: '', birthDate: '1990-01-01', card: 'none' })) : party;
      const req = {
        origin: placeRef(from),
        destination: placeRef(to),
        departureTime: zurichOffset(at),
        parameters: { numberOfPassengers: people.length },
        anonymousPassengerSpecifications: anonymousPassengers(people, at, true),
      } as unknown as ondemand.TripsCollectionRequest;
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<ondemand.TripCollectionResponse>('/trips-collection', req);
      return (r.trips ?? []).flatMap((t) => {
        const leg = t.legs.find((l) => l.continuousLeg)?.continuousLeg;
        if (!leg) return [];
        const start = leg.timeWindowStart ?? t.startTime;
        const end = leg.timeWindowEnd ?? t.startTime;
        const left = (t as { 'x-seatsAvailable'?: number })['x-seatsAvailable'];
        const x = t as { 'x-zones'?: { id: string; name: string }[]; 'x-walk'?: { toPickup?: RideWalk; fromDropOff?: RideWalk } };
        const walk = (w?: RideWalk) => (w && typeof w.minutes === 'number' ? { name: String(w.name), metres: Number(w.metres), minutes: w.minutes } : undefined);
        const toPickup = walk(x['x-walk']?.toPickup);
        const fromDropOff = walk(x['x-walk']?.fromDropOff);
        return [
          {
            tripId: t.id,
            window: { start, end },
            departure: t.startTime,
            arrival: t.endTime,
            from: placeOf(leg.start, from),
            to: placeOf(leg.end, to),
            service: leg.service.publishedServiceName,
            ...(typeof left === 'number' ? { seats: left } : {}),
            fits: typeof left !== 'number' || left >= 0,
            ...(Array.isArray(x['x-zones']) ? { zones: x['x-zones'].map((z) => ({ id: String(z.id), name: String(z.name) })) } : {}),
            ...(toPickup || fromDropOff ? { walk: { ...(toPickup ? { toPickup } : {}), ...(fromDropOff ? { fromDropOff } : {}) } } : {}),
          },
        ];
      });
    },
    async offer(basketId: string, s: Segment, ts: Traveller[]): Promise<SegmentOffer> {
      if (s.kind === 'pass') return this.passOffer(basketId, s, ts);
      if (!s.tripId) throw new NoOffer('no ride picked');
      const req: ondemand.OnDemandOfferRequest = { tripIds: [s.tripId], anonymousPassengerSpecifications: anonymousPassengers(ts, s.departure, true) };
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<smapi.OfferCollectionResponse>('/offers', req);
      const o = pickOffer(r);
      if (!o) throw new NoOffer('ride full', r.problems?.[0]?.detail ?? undefined);
      return segmentOffer(o);
    },
    /** A pass for its holder (the one traveller): OSDM non-trip offer, from the day it starts, for the product asked. */
    async passOffer(basketId: string, s: Segment, ts: Traveller[]): Promise<SegmentOffer> {
      if (!s.pass) throw new NoOffer('no pass picked');
      if (ts.length !== 1) throw new NoOffer('a pass is for one person');
      const req: smapi.OfferCollectionRequest = {
        nonTripSearchCriteria: { validFrom: zurichOffset(s.pass.validFrom) },
        // Extension: the fare zones of a weekly or monthly pass.
        offerSearchCriteria: { productTags: [s.pass.product], ...(s.pass.zones?.length ? { 'x-zones': s.pass.zones } : {}) } as smapi.OfferCollectionRequest['offerSearchCriteria'],
        anonymousPassengerSpecifications: anonymousPassengers(ts, s.pass.validFrom, true).map((p) => ({ ...p, cards: [] })),
      };
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<smapi.OfferCollectionResponse>('/offers', req);
      const o = (r.offers ?? []).find((x) => x.products?.some((p) => p.code === s.pass!.product || p.id === s.pass!.product));
      if (!o) throw new NoOffer('no pass offer', r.problems?.[0]?.detail ?? undefined);
      return segmentOffer(o);
    },
    /** What the operator knows of a pass (vendor extension): validity, fields left on a 10-ride card. */
    async passInfo(basketId: string, number: string): Promise<{ number: string; product: string; status: string; validFrom: string; validUntil: string; left?: number } | null> {
      try {
        return await client.with({ 'X-Plaza-Basket': basketId }).get(`/x-passes/${encodeURIComponent(number)}`);
      } catch (e) {
        if (e instanceof OsdmError && e.status === 404) return null;
        throw e;
      }
    },
    /**
     * Longer hold: OSDM on-hold offer, then confirm it. Returns the booking's new time limit
     * (onHoldOffer.validUntil is only how long the on-hold offer itself can be accepted).
     */
    async extendHold(basketId: string, bookingId: string): Promise<string | undefined> {
      const c = client.with({ 'X-Plaza-Basket': basketId });
      const r = await c.post<ondemand.OnHoldOfferResponse>(`/bookings/${bookingId}/on-hold-offer`, { requestedTTL: 'PT15M' });
      const o = r.onHoldOffer;
      const p = await c.patch<smapi.BookingResponse>(`/bookings/${bookingId}/on-hold-offer/${o.id}`, { status: 'CONFIRMED' });
      const limit = p?.booking?.confirmationTimeLimit ?? (await c.get<smapi.BookingResponse>(`/bookings/${bookingId}`)).booking?.confirmationTimeLimit;
      return limit ?? undefined;
    },
    async rideStatus(basketId: string, bookingId: string): Promise<ondemand.RideStatus | null> {
      try {
        return await client.with({ 'X-Plaza-Basket': basketId }).get<ondemand.RideStatus>(`/bookings/${bookingId}/x-ride-status`);
      } catch (e) {
        if (e instanceof OsdmError && e.status === 404) return null;
        throw e;
      }
    },
    async booking(basketId: string, bookingId: string): Promise<smapi.Booking | null> {
      const r = await client.with({ 'X-Plaza-Basket': basketId }).get<smapi.BookingResponse>(`/bookings/${bookingId}`);
      return r.booking ?? null;
    },
  };
}
export type OnDemandGateway = ReturnType<typeof onDemandGateway>;

export type { Ride };
