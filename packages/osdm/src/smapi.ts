/**
 * SBB Swiss Mobility API, Ticketing OSDM (OpenAPI 1.1.29, OSDM 3). Types are generated from SBB's own
 * file (spec/smapi-ticketing-osdm-1.1.29.yaml, `pnpm --filter @pareto/osdm gen`), so the mock and Plaza's
 * client match the real interface field for field. The aliases below are the schemas Plaza and the mocks use.
 */
import type { components, paths, operations } from './smapi.gen.js';

export type { components, paths, operations };
type S = components['schemas'];

export type Problem = S['Problem'];
export type Price = S['Price'];
export type PlaceRef = S['PlaceRef'];
export type StopPlaceRef = S['StopPlaceRef'];
export type GeoPositionRef = S['GeoPositionRef'];
export type Place = S['Place'];
export type Trip = S['Trip'];
export type TripLeg = S['TripLeg'];
export type TimedLeg = S['TimedLeg'];
export type ContinuousLeg = S['ContinuousLeg'];
export type ContinuousService = S['ContinuousService'];
export type DatedJourney = S['DatedJourney'];
export type TripSpecification = S['TripSpecification'];
export type TripLegSpecification = S['TripLegSpecification'];
export type TimedLegSpecification = S['TimedLegSpecification'];
export type TripSearchCriteria = S['TripSearchCriteria'];
export type AnonymousPassengerSpecification = S['AnonymousPassengerSpecification'];
export type PassengerSpecification = S['PassengerSpecification'];
export type PersonDetail = S['PersonDetail'];
export type CardReference = S['CardReference'];
export type Passenger = S['Passenger'];
export type Offer = S['Offer'];
export type AdmissionOfferPart = S['AdmissionOfferPart'];
export type Product = S['Product'];
export type OfferCollectionRequest = S['OfferCollectionRequest'];
export type OfferCollectionResponse = S['OfferCollectionResponse'];
export type OfferSelection = S['OfferSelection'];
export type BookingRequest = S['BookingRequest'];
export type BookingResponse = S['BookingResponse'];
export type Booking = S['Booking'];
export type BookedOffer = S['BookedOffer'];
export type Admission = S['Admission'];
export type BookingPartStatus = Admission['status'];
export type Fulfillment = S['Fulfillment'];
export type FulfillmentStatus = Fulfillment['status'];
export type FulfillmentDocument = S['FulfillmentDocument'];
export type FulfillmentPostRequest = S['FulfillmentPostRequest'];
export type FulfillmentResponse = S['FulfillmentResponse'];
export type FulfillmentCollectionResponse = S['FulfillmentCollectionResponse'];
export type RefundOffer = S['RefundOffer'];
export type RefundOfferRequest = S['RefundOfferRequest'];
export type RefundOfferPatchRequest = S['RefundOfferPatchRequest'];
export type RefundOfferResponse = S['RefundOfferResponse'];
export type RefundOfferCollectionResponse = S['RefundOfferCollectionResponse'];
export type ReductionCardType = S['ReductionCardType'];
export type ReductionCardCollectionResponse = S['ReductionCardCollectionResponse'];
export type OnHoldOffer = S['OnHoldOffer'];
export type Link = S['Link'];

/** The nine operations of the 1.1.29 file. */
export const SMAPI_OPERATIONS = [
  'POST /offers',
  'POST /bookings',
  'GET /bookings/{bookingId}',
  'DELETE /bookings/{bookingId}',
  'POST /bookings/{bookingId}/fulfillments',
  'GET /fulfillments/{fulfillmentId}',
  'POST /bookings/{bookingId}/refund-offers',
  'PATCH /bookings/{bookingId}/refund-offers/{refundOfferId}',
  'GET /reduction-cards',
] as const;

/** OSDM card codes the mocks and Plaza use for the Swiss national cards (issuer SBB, 1185). */
export const SWISS_CARDS = {
  halfFare: { type: 'REDUCTION_CARD', code: 'HALBTAX', issuer: '1185' },
  ga2: { type: 'TRAVEL_PASS', code: 'GA_2', issuer: '1185' },
  ga1: { type: 'TRAVEL_PASS', code: 'GA_1', issuer: '1185' },
  /** Junior travelcard: a child 6-15 travels free with a parent who holds a ticket. */
  junior: { type: 'REDUCTION_CARD', code: 'JUNIOR', issuer: '1185' },
} as const satisfies Record<string, CardReference>;

/** `urn:uic:stn:8503000` → `8503000`; a plain number passes through. */
export function stopNumberOf(ref: string | undefined | null): string | null {
  if (!ref) return null;
  const m = /(\d{7})$/.exec(ref.trim());
  return m ? m[1]! : null;
}

export const stopRef = (n: string | number) => `urn:uic:stn:${n}`;

/** CHF amount in OSDM's integer form (scale 2). */
export const chf = (amount: number): Price => ({ currency: 'CHF', amount: Math.round(amount * 100), scale: 2 });
export const priceValue = (p: Price | undefined | null): number => (p ? p.amount / 10 ** (p.scale ?? 2) : 0);

/**
 * A train ride as the national fare service (NOVA, through OJP Fare) needs it: the stops by national
 * number with every stop in between (the route decides the price; NOVA answers no price without them),
 * the timetable times, the operator's number, the category ("IR"), the train number and the mode.
 * Same shape as Paths' FareLeg (packages/paths/src/fares.ts) and the otd gateway's.
 */
export interface FareRide {
  from: string;
  to: string;
  via?: string[];
  departure: string;
  arrival: string;
  /** Operating day YYYY-MM-DD. */
  date: string;
  /** Operator number (GTFS agency_id: 11 SBB, 33 BLS). */
  operator: string;
  category: string;
  /** "0" when the timetable has none. */
  number: string;
  /** OJP mode: rail, bus, tram, metro, water, telecabin, funicular. */
  mode: string;
  line?: string;
}

/** The carrier ref of an operator number, as SBB writes it. */
export const carrierRef = (operator: string) => `urn:x_swiss:carrier:${operator}`;

/**
 * A ride as an OSDM timed leg specification, with what the seller needs to price it from the national fares:
 * the stops in between (`intermediates`, times spread evenly), the operator (`carriers`), the category
 * (`productCategory.shortName`), the train number (`vehicleNumbers`) and the mode. `fareRideOf` reads it back.
 */
export function rideSpec(r: FareRide): TimedLegSpecification {
  const dep = Date.parse(r.departure);
  const arr = Date.parse(r.arrival);
  const via = r.via ?? [];
  const at = (k: number) => new Date(dep + ((arr - dep) * (k + 1)) / (via.length + 1)).toISOString();
  return {
    start: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(r.from) } as never, serviceDeparture: { timetabledTime: r.departure } },
    ...(via.length ? { intermediates: via.map((n, k) => ({ stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(n) } as never, serviceArrival: { timetabledTime: at(k) }, serviceDeparture: { timetabledTime: at(k) } })) } : {}),
    end: { stopPlaceRef: { objectType: 'StopPlaceRef', stopPlaceRef: stopRef(r.to) } as never, serviceArrival: { timetabledTime: r.arrival } },
    service: {
      operatingDayRef: r.date,
      publishedServiceName: r.line ?? r.category,
      productCategory: { name: r.category, shortName: r.category, productCategoryRef: null },
      mode: { ptMode: r.mode.toUpperCase() },
      vehicleNumbers: r.number && r.number !== '0' ? [r.number] : [],
      carriers: [{ ref: carrierRef(r.operator) }],
    },
  };
}

/** The ride of a timed leg (specification) for the national fares; null when it lacks the operator or the category. */
export function fareRideOf(tl: Pick<TimedLegSpecification, 'start' | 'end' | 'service'> & { intermediates?: { stopPlaceRef: unknown }[] | null }): FareRide | null {
  const num = (p: unknown) => stopNumberOf((p as { stopPlaceRef?: string } | undefined)?.stopPlaceRef);
  const from = num(tl.start.stopPlaceRef);
  const to = num(tl.end.stopPlaceRef);
  const s = tl.service;
  const operator = s?.carriers?.map((c) => /^urn:x_swiss:carrier:(\w+)$/.exec(c.ref)?.[1]).find(Boolean);
  const category = s?.productCategory?.shortName;
  const departure = tl.start.serviceDeparture?.timetabledTime;
  const arrival = tl.end.serviceArrival?.timetabledTime;
  if (!from || !to || !operator || !category || !departure || !arrival) return null;
  const via = (tl.intermediates ?? []).map((i) => num(i.stopPlaceRef));
  if (via.some((v) => !v)) return null;
  return {
    from,
    to,
    ...(via.length ? { via: via as string[] } : {}),
    departure,
    arrival,
    date: s.operatingDayRef ?? departure.slice(0, 10),
    operator,
    category,
    number: s.vehicleNumbers?.[0] ?? '0',
    mode: (s.mode?.ptMode ?? 'RAIL').toLowerCase(),
    ...(s.publishedServiceName && s.publishedServiceName !== category ? { line: s.publishedServiceName } : {}),
  };
}
