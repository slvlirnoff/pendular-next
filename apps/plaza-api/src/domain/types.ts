/**
 * Plaza's own records. A basket holds segments (a train ticket from SMAPI, an on-demand ride from
 * the on-demand gateway), the travellers, and once paid becomes an order with tickets.
 * Amounts are in centimes (CHF × 100).
 */
import type { FareRide } from '@pareto/osdm/smapi';
import type { CancelReason, Pass as PassRecord } from '@pareto/schemas';

/** A card as its issuer says (SwissPass for Half Fare and GA): the shared pass schema. */
export type { PassRecord };

export type Lang = 'en' | 'de' | 'fr' | 'it';

/**
 * The customer's choice per traveller: SwissPass shares no travel cards (decided 16.12.2026).
 * junior = Junior travelcard (a child 6-15 travelling with a parent who holds a ticket).
 */
export type Card = 'none' | 'half-fare' | 'ga' | 'junior';

/**
 * A pass or card of the on-demand operator the traveller shows when booking a ride (mybuxi Gotthard tariff):
 * weekly or monthly pass (rides free, personal), 10-ride card (one field a ride, transferable),
 * Gotthard Member Club or Andermatt guest card (10 % off single rides). Sent to the operator only.
 */
export type PassKind = 'mybuxi-week' | 'mybuxi-month' | 'mybuxi-10' | 'gotthard-member' | 'andermatt-guest';
export const PASS_KINDS: PassKind[] = ['mybuxi-week', 'mybuxi-month', 'mybuxi-10', 'gotthard-member', 'andermatt-guest'];
export interface TravellerPass {
  kind: PassKind;
  /** The pass number (MBX-W-…) or the card number. */
  number: string;
  /** Set by the server only: the pass is one of this Pocket person's own passes; dropped when they no longer share it. */
  fromPocket?: boolean;
}

/** A pass Plaza sells (OSDM non-trip offer of the on-demand operator). */
export type PassProduct = 'MYBUXI_WEEK' | 'MYBUXI_MONTH' | 'MYBUXI_10';

/**
 * An SBB product without a trip (SMAPI non-trip offer): Day Pass for Half Fare holders, Saver Day Pass,
 * Swiss Travel Pass. Bought for the whole party, one ticket per traveller, each priced by age and card.
 */
export type SbbProduct = 'SBB_DAY_PASS' | 'SBB_SAVER_DAY_PASS' | 'SWISS_TRAVEL_PASS_3' | 'SWISS_TRAVEL_PASS_4' | 'SWISS_TRAVEL_PASS_8';
export const SBB_PRODUCT_CODES: SbbProduct[] = ['SBB_DAY_PASS', 'SBB_SAVER_DAY_PASS', 'SWISS_TRAVEL_PASS_3', 'SWISS_TRAVEL_PASS_4', 'SWISS_TRAVEL_PASS_8'];

export interface Traveller {
  id: string;
  /** A saved companion of the signed-in customer this traveller came from. */
  companionId?: string;
  firstName: string;
  lastName: string;
  /** yyyy-mm-dd */
  birthDate: string;
  card: Card;
  /** A pass or card of the on-demand operator, for rides. */
  pass?: TravellerPass;
  /** The card was read from its issuer (the signed-in customer's own SwissPass), not typed: number and last day. */
  cardFrom?: { issuer: 'swisspass'; number?: string; validUntil?: string };
  /**
   * From the booker's Pocket: a person who lets them book (companion) or a child they are guardian of. Their own
   * traveller account goes on the booking (x-account), so the ticket reaches their own Pocket too.
   */
  pocket?: { account: string; via: 'companion' | 'guardian' };
}

export interface Customer {
  /** SwissPass subject, absent for a guest. */
  sub?: string;
  firstName: string;
  lastName: string;
  birthDate?: string;
  email: string;
  phone?: string;
  /** Travel cards on the customer's SwissPass (Half Fare, GA), read at sign-in and checked again before a hold. */
  cards?: PassRecord[];
}

export interface Money {
  amount: number;
  currency: string;
}

export type SegmentKind = 'train' | 'ondemand' | 'pass';
export type Gateway = 'smapi' | 'ondemand';

/** One vehicle of a segment, for display (from the Paths payload or the gateway's trip). */
export interface Ride {
  line: string;
  operator?: string;
  from: string;
  to: string;
  departure: string;
  arrival: string;
  fromStop?: string;
  toStop?: string;
  tripId?: string;
  /** A train ride as the national fares need it (from Paths): the seller prices the ticket from it. */
  fare?: FareRide;
}

export interface Place {
  name: string;
  /** National stop number (DiDok), when the place is a stop. */
  stop?: string;
  /** [lon, lat] */
  coord?: [number, number];
}

export interface TimeWindow {
  start: string;
  end: string;
}

export type RideStatus = 'BOOKED' | 'WINDOW_NARROWED' | 'TIME_CONFIRMED' | 'VEHICLE_ON_ITS_WAY' | 'PICKED_UP' | 'DROPPED_OFF' | 'CANCELLED';

export interface SegmentOffer {
  offerId: string;
  price: Money;
  summary: string;
  /** Last moment the offer can be booked (ISO). */
  until?: string;
  /** Each traveller's share in centimes (traveller id → amount), from the admission offer parts' passengerRefs. */
  perTraveller?: Record<string, number>;
  /** What the operator applied per traveller (e.g. "covered by the weekly pass MBX-W-…"). */
  applied?: Record<string, string>;
  /** A pass or card a traveller showed that does not count, and why (the full fare is charged). */
  refused?: Record<string, string>;
  /** Pass offers: when the pass is valid. */
  valid?: { from: string; until: string };
  /** A saver ticket (SBB's best price from NOVA): valid only on the trains of the trip. */
  trainBound?: boolean;
}

export interface SegmentBooking {
  id: string;
  code?: string;
  /** Hold expiry at the gateway (ISO). */
  holdUntil?: string;
  /** The gateway's passenger ids (pax_1…) to Plaza's traveller ids (T1…), from the booking's passengers[].externalRef. */
  passengers?: Record<string, string>;
  status: 'held' | 'confirmed' | 'released' | 'refunded';
}

export interface TicketDocument {
  format: string;
  medium?: string;
  type?: string;
  /** base64 content (PDF) or text (barcode) */
  content?: string;
  downloadLink?: string;
}

/** One ticket: the gateways issue one per traveller (fulfillmentParts[].passengerRef). */
export interface SegmentTicket {
  fulfillmentId: string;
  /** Traveller id (T1…), absent when one ticket covers everyone. */
  passengerRef?: string;
  controlNumber?: string;
  /** What the QR code holds: fulfillmentParts[].securityFeatures[].data. */
  barcode?: string;
  documents: TicketDocument[];
  /** Refunded for this traveller alone ("my son can't come"), or cancelled by Plaza support. */
  refunded?: { amount: Money; fee?: Money; at: string; by: 'customer' | 'support' };
  /** Live status from the provider's Perron (shared ticket schema): active, or cancelled by the operator. */
  status?: 'active' | 'cancelled' | 'refunded' | 'used';
  cancelledBy?: 'operator' | 'purchaser';
  cancelReason?: CancelReason;
  statusAt?: string;
  /** The traveller's own link to this ticket (from the Perron): the purchaser passes it on. */
  link?: string;
  /** Cancelled by the operator: what Plaza owes the purchaser until support pays it back. */
  refundPending?: Money;
}

/** Money back for a ticket the operator cancelled: paid by Plaza support, in full. */
export interface OperatorRefund {
  segId: string;
  fulfillmentId: string;
  travellerId?: string;
  amount: Money;
  status: 'offered' | 'confirmed';
  stripeRefundId?: string;
  by: string;
  reason?: CancelReason;
  at: string;
}

/** One gateway's part of a traveller refund: an OSDM refund offer over that traveller's ticket. */
export interface TravellerRefundPart {
  segId: string;
  fulfillmentId: string;
  offerId: string;
  amount: Money;
  fee: Money;
  until?: string;
  /** Set once the gateway confirmed it. */
  accepted?: Money;
}

/** A refund for one traveller of the order, across the operators: offered, then confirmed by the customer. */
export interface TravellerRefund {
  travellerId: string;
  parts: TravellerRefundPart[];
  amount: Money;
  fee: Money;
  status: 'offered' | 'confirmed';
  stripeRefundId?: string;
}

export interface Segment {
  id: string;
  kind: SegmentKind;
  gateway: Gateway;
  from: Place;
  to: Place;
  departure: string;
  arrival: string;
  rides: Ride[];
  /** A pass: the product, its validity and, once issued, its number. */
  /** zones: the fare zones of a weekly or monthly pass (mybuxi zone ids, data/mybuxi/gotthard.json). */
  pass?: { product: PassProduct; validFrom: string; validUntil?: string; number?: string; zones?: string[] };
  /** An SBB product (kind 'pass', gateway smapi): the product, its class and validity, for every traveller of the basket. */
  product?: { code: SbbProduct; travelClass: 1 | 2; validFrom: string; validUntil?: string };
  /** On-demand: pick-up window, the zone and the gateway's trip. */
  window?: TimeWindow;
  zone?: string;
  service?: string;
  tripId?: string;
  /** On-demand: the time the customer asked for. */
  requested?: string;
  /**
   * On-demand: the ride takes the traveller to a train or a bus (Paths planned it to arrive with a
   * margin). Its pick-up window then ends at the planned pick-up: a later van misses the train.
   */
  toTransit?: boolean;
  /** On-demand to a train or a bus: when that train or bus leaves (the ride must arrive a few minutes before). */
  catchBy?: string;
  /** On-demand to a train or a bus: the latest drop-off that still catches it (Paths' planned drop-off + 2 min; the walk stays). */
  latestDropoff?: string;
  /**
   * On-demand: what the operator said of the seats at the time asked, when the ride booked is not
   * that one. later: full then, the next free pick-up is later (no train after it); earlier: full
   * then, an earlier pick-up still catches the train; full: no pick-up catches it.
   */
  /** later/earlier: the van was full at the time asked; slower: the operator drives longer than Paths planned. */
  seatNote?: { kind: 'later' | 'earlier' | 'slower' | 'full'; asked: string; next?: string };
  /** Minutes of the pick-up window Paths showed (planned rides): the shop's window is no longer than that. */
  plannedWindowMin?: number;
  seats?: number;
  extras?: string[];
  offer?: SegmentOffer;
  booking?: SegmentBooking;
  tickets?: SegmentTicket[];
  rideStatus?: { status: RideStatus; window?: TimeWindow; vehicle?: string; eta?: string; at: string };
  refund?: { offerId: string; amount: Money; fee?: Money; status: 'offered' | 'confirmed'; stripeRefundId?: string; fulfillmentIds?: string[] };
  /** View only (present()): everything given back on this segment, by the shop and Plaza Admin, in centimes. */
  refundedAmount?: number;
  problem?: string;
}

export type BasketStatus =
  | 'open' // segments being priced and travellers filled in
  | 'held' // provisional bookings at the gateways
  | 'paying' // sent to payment
  | 'confirmed' // paid and tickets issued
  | 'failed' // paid but a gateway refused: refunded
  | 'expired'
  | 'cancelled'
  | 'refunded';

export interface Payment {
  sessionId: string;
  url?: string;
  paymentIntent?: string;
  status: 'open' | 'paid' | 'failed' | 'expired' | 'refunded' | 'partly-refunded' | 'refund-failed';
  amount: Money;
  refunded?: number;
}

export interface Basket {
  id: string;
  /** Order number once paid, e.g. P-2026-000123. */
  orderNo?: string;
  /** Secret of the link in the e-mail (manage without signing in). */
  token: string;
  status: BasketStatus;
  source: 'paths' | 'catalogue';
  lang: Lang;
  createdAt: string;
  updatedAt: string;
  segments: Segment[];
  travellers: Traveller[];
  customer?: Customer;
  holdUntil?: string;
  payment?: Payment;
  /** Paths payload the basket came from, to show "Open in Paths". */
  pathsPayload?: string;
  /** The party Paths announced (kind and card per traveller), until the names are filled in. */
  party?: { kind: 'adult' | 'child' | 'infant'; age?: number; card: Card }[];
  /** View only (present()): everything refunded on the order so far, shop and Plaza Admin, in centimes. Never stored. */
  refundedTotal?: number;
  /** Times the hold was extended. */
  extended?: number;
  /** The refund being offered for one traveller (one at a time), then the ones done. */
  travellerRefunds?: TravellerRefund[];
  /** Tickets the operator cancelled, paid back by Plaza support. */
  operatorRefunds?: OperatorRefund[];
}

/** One line of the basket's timeline; the admin reads them too. */
export interface PlazaEvent {
  id: string;
  ts: string;
  basketId?: string;
  /** plaza (own steps) or the partner Plaza called / that called Plaza. */
  source: 'plaza' | 'swisspass' | 'stripe' | 'smapi' | 'ondemand' | 'mail';
  type: string;
  direction: 'internal' | 'outbound' | 'webhook';
  summary: string;
  method?: string;
  path?: string;
  status?: number;
  ms?: number;
  /** Outcome of an internal step for the admin (event.status), e.g. no_offer. Default: ok, or error for a failed call. */
  outcome?: string;
  payload?: unknown;
}
