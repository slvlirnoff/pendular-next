/**
 * Plaza's two OSDM gateways: SBB SMAPI 1.1.29 for trains, and the on-demand operator (myBuxi Gotthard,
 * OSDM 3.12 trips with a DEMAND_RESPONSIVE ContinuousLeg). Both share offers, bookings, fulfillments and
 * refund offers; the on-demand gateway adds the trip search, on-hold offers and zones.
 * Same code against the mocks and the real gateways: only base URLs and credentials change.
 */
import { createOsdmClient, OsdmError, priceValue, stopNumberOf, stopRef, SWISS_CARDS, type OsdmClient, type smapi, type ondemand } from '@pareto/osdm';
import type { Card, Money, Place, Ride, Segment, SegmentBooking, SegmentOffer, SegmentTicket, TimeWindow, Traveller } from '../domain/types.js';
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

/** Junior travelcard; not in SWISS_CARDS yet (agreed with the mocks thread, 16.12.2026). */
export const JUNIOR: smapi.CardReference = { type: 'REDUCTION_CARD', code: 'JUNIOR', issuer: '1185' };

export const toMoney = (p: smapi.Price | undefined | null): Money => ({ amount: Math.round(priceValue(p) * 100), currency: p?.currency ?? 'CHF' });

function cards(card: Card): smapi.CardReference[] {
  if (card === 'half-fare') return [{ ...SWISS_CARDS.halfFare }];
  if (card === 'ga') return [{ ...SWISS_CARDS.ga2 }];
  if (card === 'junior') return [{ ...JUNIOR }];
  return [];
}

/** OSDM passenger type from the age on the travel day (Swiss rule: children 6-15 pay, under 6 travel free). */
export function passengerType(t: Traveller, on: string): string {
  const age = ageOn(t.birthDate, on);
  if (age < 6) return 'FAMILY_CHILD';
  if (age < 16) return 'YOUTH';
  return 'PERSON';
}

export const anonymousPassengers = (ts: Traveller[], on: string): smapi.AnonymousPassengerSpecification[] =>
  ts.map((t) => ({ externalRef: t.id, type: passengerType(t, on), dateOfBirth: t.birthDate, cards: cards(t.card) }));

/** Every traveller by name (a family: the booker enters partner and children); contact details go on the purchaser. */
export const passengerSpecs = (ts: Traveller[], on: string): smapi.PassengerSpecification[] =>
  ts.map((t) => ({
    externalRef: t.id,
    type: passengerType(t, on),
    dateOfBirth: t.birthDate,
    cards: cards(t.card),
    detail: { firstName: t.firstName, lastName: t.lastName },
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
  return {
    offerId: o.offerId,
    price: { amount, currency },
    summary: o.summary ?? parts[0]?.summary ?? '',
    until: o.preBookableUntil,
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

function shared(client: OsdmClient) {
  return {
    async book(basketId: string, s: Segment, ts: Traveller[], purchaser: { firstName?: string; lastName?: string; email?: string; phone?: string }): Promise<SegmentBooking> {
      if (!s.offer) throw new Error('no offer');
      const req: smapi.BookingRequest = {
        offers: [{ offerId: s.offer.offerId, passengerRefs: ts.map((t) => t.id), afterSaleByRetailerOnly: null }],
        passengerSpecifications: passengerSpecs(ts, s.departure),
        ...(purchaserSpec(purchaser) ? { purchaser: purchaserSpec(purchaser)! } : {}),
        externalRef: `${basketId}-${s.id}`,
      };
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<smapi.BookingResponse>('/bookings', req, { idempotencyKey: `${basketId}-${s.id}-${s.offer.offerId}` });
      const b = r.booking;
      if (!b) throw new NoOffer('booking refused', r.problems?.[0]?.detail ?? undefined);
      return { id: b.id, ...(b.bookingCode ? { code: b.bookingCode } : {}), ...(b.confirmationTimeLimit ? { holdUntil: b.confirmationTimeLimit } : {}), status: 'held' };
    },
    async confirm(basketId: string, bookingId: string, lang: string): Promise<SegmentTicket[]> {
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<smapi.FulfillmentCollectionResponse>(`/bookings/${bookingId}/fulfillments`, { issuingLanguage: lang }, { idempotencyKey: `${bookingId}-confirm` });
      return ticketsOf(r.fulfillments ?? []);
    },
    /** Reads the booking again (after a timeout: did the confirmation go through?). */
    async ticketsOf(basketId: string, bookingId: string): Promise<SegmentTicket[]> {
      const r = await client.with({ 'X-Plaza-Basket': basketId }).get<smapi.BookingResponse>(`/bookings/${bookingId}`);
      return ticketsOf(r.booking?.fulfillments ?? []);
    },
    async release(basketId: string, bookingId: string): Promise<void> {
      await client.with({ 'X-Plaza-Basket': basketId }).delete(`/bookings/${bookingId}`);
    },
    async refundOffer(basketId: string, bookingId: string, fulfillmentIds: string[]): Promise<{ offerId: string; amount: Money; fee: Money }> {
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<smapi.RefundOfferCollectionResponse>(`/bookings/${bookingId}/refund-offers`, { fulfillmentIds });
      const o = r.refundOffers?.[0];
      if (!o) throw new NoOffer('no refund', r.problems?.[0]?.detail ?? undefined);
      return { offerId: o.id, amount: toMoney(o.refundableAmount), fee: toMoney(o.refundFee) };
    },
    async acceptRefund(basketId: string, bookingId: string, refundOfferId: string): Promise<Money> {
      const r = await client.with({ 'X-Plaza-Basket': basketId }).patch<smapi.RefundOfferResponse>(`/bookings/${bookingId}/refund-offers/${refundOfferId}`, { status: 'CONFIRMED' });
      return toMoney(r.refundOffer?.refundableAmount);
    },
  };
}

/** Issued tickets, one per traveller (or one for all). */
function ticketsOf(fs: smapi.Fulfillment[]): SegmentTicket[] {
  return fs
    .filter((f) => f.status === 'FULFILLED' || f.status === 'CONFIRMED' || (f.fulfillmentDocuments?.length ?? 0) > 0)
    .map((f) => {
      const ref = f.fulfillmentParts?.find((p) => p.passengerRef)?.passengerRef;
      return {
        fulfillmentId: f.id,
        ...(ref ? { passengerRef: ref } : {}),
        ...(f.controlNumber ? { controlNumber: f.controlNumber } : {}),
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
  const base = shared(client);
  return {
    ...base,
    /** Price the train rides of a segment: tripSpecifications when every ride has its stops, else a search by origin and destination. */
    async offer(basketId: string, s: Segment, ts: Traveller[]): Promise<SegmentOffer> {
      const withStops = s.rides.length > 0 && s.rides.every((r) => r.fromStop && r.toStop);
      const req: smapi.OfferCollectionRequest = { anonymousPassengerSpecifications: anonymousPassengers(ts, s.departure) };
      if (withStops) {
        req.tripSpecifications = [
          {
            externalRef: s.id,
            isPartOfInternationalTrip: false,
            legs: s.rides.map((r, i) => ({
              externalRef: `${s.id}-${i}`,
              timedLeg: {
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

const placeRef = (p: Place): smapi.PlaceRef =>
  (p.coord ? { objectType: 'GeoPositionRef', longitude: p.coord[0], latitude: p.coord[1] } : stopPlace(p.stop!)) as smapi.PlaceRef;

/** The on-demand operator (OSDM 3.12). */
export function onDemandGateway(cfg: GatewayConfig) {
  const client = createOsdmClient({ ...cfg, requestor: cfg.requestor ?? 'plaza-demo' });
  const base = shared(client);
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
        anonymousPassengerSpecifications: anonymousPassengers(people, at),
      } as unknown as ondemand.TripsCollectionRequest;
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<ondemand.TripCollectionResponse>('/trips-collection', req);
      return (r.trips ?? []).flatMap((t) => {
        const leg = t.legs.find((l) => l.continuousLeg)?.continuousLeg;
        if (!leg) return [];
        const start = leg.timeWindowStart ?? t.startTime;
        const end = leg.timeWindowEnd ?? t.startTime;
        const left = (t as { 'x-seatsAvailable'?: number })['x-seatsAvailable'];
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
          },
        ];
      });
    },
    async offer(basketId: string, s: Segment, ts: Traveller[]): Promise<SegmentOffer> {
      if (!s.tripId) throw new NoOffer('no ride picked');
      const req: ondemand.OnDemandOfferRequest = { tripIds: [s.tripId], anonymousPassengerSpecifications: anonymousPassengers(ts, s.departure) };
      const r = await client.with({ 'X-Plaza-Basket': basketId }).post<smapi.OfferCollectionResponse>('/offers', req);
      const o = pickOffer(r);
      if (!o) throw new NoOffer('ride full', r.problems?.[0]?.detail ?? undefined);
      return segmentOffer(o);
    },
    /** Longer hold: OSDM on-hold offer, then confirm it. Returns the new hold expiry. */
    async extendHold(basketId: string, bookingId: string): Promise<string> {
      const c = client.with({ 'X-Plaza-Basket': basketId });
      const r = await c.post<ondemand.OnHoldOfferResponse>(`/bookings/${bookingId}/on-hold-offer`, { requestedTTL: 'PT15M' });
      const o = r.onHoldOffer;
      await c.patch(`/bookings/${bookingId}/on-hold-offer/${o.id}`, { status: 'CONFIRMED' });
      return o.validUntil;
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
