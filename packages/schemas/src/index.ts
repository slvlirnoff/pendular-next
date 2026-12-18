/**
 * Shared schemas of the travel records (ticket, pass, profile, companion, alert) and the shapes they share.
 * The source of truth is the Lexicon files in ../lexicons (namespace ch.pathworkstech.travel); these types
 * follow them field for field, and test/lexicons.test.ts checks sample records against the files.
 * Money is an integer in Rappen, coordinates are integers (× 1e6): records hold no floats.
 * The namespace is the demo host's; it moves to the vocabulary owner's once one is agreed.
 */

export const NS = 'ch.pathworkstech.travel';
export const NSID = {
  defs: `${NS}.defs`,
  ticket: `${NS}.ticket`,
  pass: `${NS}.pass`,
  profile: `${NS}.profile`,
  companion: `${NS}.companion`,
  alert: `${NS}.alert`,
} as const;

export type ProviderId = 'sbb' | 'mybuxi' | 'swisspass' | (string & {});
export interface Provider {
  id: ProviderId;
  name: string;
  code?: string;
}

export interface Person {
  ref?: string;
  account?: string;
  firstName?: string;
  lastName?: string;
  birthDate?: string;
}

export interface Money {
  /** Minor unit (Rappen). */
  amount: number;
  currency: string;
}

export interface Leg {
  from: string;
  to: string;
  departure?: string;
  arrival?: string;
  /** On-demand leg: the booked pick-up window (departure is its start). */
  windowStart?: string;
  windowEnd?: string;
  line?: string;
  mode?: 'train' | 'bus' | 'ondemand' | (string & {});
}

export type TicketStatus = 'active' | 'cancelled' | 'refunded' | 'used';
export type CancelledBy = 'operator' | 'purchaser';
export type CancelReason = 'passenger_hotline_cancel' | 'service_disruption' | 'vehicle_unavailable' | 'purchaser_request';
export const CANCEL_REASONS: CancelReason[] = ['passenger_hotline_cancel', 'service_disruption', 'vehicle_unavailable', 'purchaser_request'];

export interface Barcode {
  format: 'qr' | 'aztec' | 'text' | (string & {});
  data: string;
}

export interface RideStatusExtra {
  $type: `${typeof NS}.ticket#rideStatus`;
  status: 'BOOKED' | 'WINDOW_NARROWED' | 'TIME_CONFIRMED' | 'VEHICLE_ON_ITS_WAY' | 'PICKED_UP' | 'DROPPED_OFF' | 'CANCELLED';
  windowStart?: string;
  windowEnd?: string;
  vehicle?: string;
}

/** ch.pathworkstech.travel.ticket: one traveller's ticket, the record key is the fulfillment id. */
export interface Ticket {
  $type: typeof NSID.ticket;
  fulfillmentId: string;
  provider: Provider;
  bookingId: string;
  bookingCode?: string;
  passenger: Person;
  purchaser?: Person;
  kind?: 'train' | 'ride' | 'pass' | 'product';
  summary: string;
  legs?: Leg[];
  validFrom?: string;
  validUntil?: string;
  price?: Money;
  barcode?: Barcode;
  controlNumber?: string;
  documentUrl?: string;
  status: TicketStatus;
  cancelledBy?: CancelledBy;
  cancelReason?: CancelReason;
  issuedAt: string;
  statusChangedAt: string;
  /** Open union: readers skip a $type they do not know. */
  extras?: (RideStatusExtra | { $type: string; [k: string]: unknown })[];
}

export type PassKind = 'half-fare' | 'ga' | 'junior' | 'mybuxi-week' | 'mybuxi-month' | 'mybuxi-10' | 'gotthard-member' | 'andermatt-guest';
export type PassStatus = 'active' | 'revoked' | 'expired';
export type RevokedReason = 'cancelled_by_holder' | 'cancelled_by_issuer' | 'lost_or_stolen' | 'replaced';

/** ch.pathworkstech.travel.pass: a travel card or pass, as its issuer says. */
export interface Pass {
  $type: typeof NSID.pass;
  issuer: Provider;
  kind: PassKind;
  name?: string;
  number?: string;
  holder: Person;
  travelClass?: 1 | 2;
  validFrom?: string;
  validUntil?: string;
  ridesLeft?: number;
  status: PassStatus;
  revokedReason?: RevokedReason;
  statusChangedAt: string;
}

export interface SavedPlace {
  name: string;
  stop?: string;
  latE6?: number;
  lonE6?: number;
}

/** ch.pathworkstech.travel.profile (record key "self"). */
export interface Profile {
  $type: typeof NSID.profile;
  firstName: string;
  lastName: string;
  birthDate?: string;
  walkSpeed?: 'slow' | 'normal' | 'fast';
  stepFree?: boolean;
  bike?: boolean;
  guardian?: string;
  savedPlaces?: SavedPlace[];
}

export type CompanionScope = 'booking_profile' | 'passes' | 'tickets_cobooked' | 'tickets_all';
export const COMPANION_SCOPES: CompanionScope[] = ['booking_profile', 'passes', 'tickets_cobooked', 'tickets_all'];

/** ch.pathworkstech.travel.companion: a person lets another account book for them. */
export interface Companion {
  $type: typeof NSID.companion;
  grantee: string;
  granteeName?: string;
  scopes: CompanionScope[];
  createdAt: string;
  revokedAt?: string;
}

export type AlertKind = 'ticket_issued' | 'ticket_cancelled' | 'ticket_refunded' | 'trip_changed' | 'pass_issued' | 'pass_revoked' | 'order_paid' | 'order_failed' | 'refund_due' | 'refund_paid';
export const ALERT_KINDS: AlertKind[] = ['ticket_issued', 'ticket_cancelled', 'ticket_refunded', 'trip_changed', 'pass_issued', 'pass_revoked', 'order_paid', 'order_failed', 'refund_due', 'refund_paid'];
export type AlertReason = CancelReason | 'cancelled_by_holder' | 'cancelled_by_issuer' | 'booking_failed';

/**
 * ch.pathworkstech.travel.alert: a notification for one traveller account, kept by its publisher in the
 * traveller space it hosts (a Perron, a marketplace). Wallets read it and word it themselves from `kind`.
 */
export interface Alert {
  $type: typeof NSID.alert;
  kind: AlertKind | (string & {});
  publisher: Provider;
  /** Who it is about, when not the account holder (a companion, a child). */
  person?: Person;
  /** Who did it, when someone else did (the purchaser of a ticket bought for you). */
  by?: Person;
  summary?: string;
  departure?: string;
  amount?: Money;
  reason?: AlertReason | (string & {});
  ride?: { status: RideStatusExtra['status']; windowStart?: string; windowEnd?: string; vehicle?: string };
  subject?: { ticket?: string; booking?: string; pass?: string; order?: string };
  url?: string;
  /** The publisher's own words (English): what a wallet shows for a kind it does not know. */
  text?: string;
  createdAt: string;
}

/** A record with where it lives: a Perron's record address and a revision that changes on every update. */
export interface StoredRecord<T> {
  uri: string;
  rev: number;
  value: T;
}

/** A pass counts today: active and within its dates. */
export function passValid(p: Pass, at: Date = new Date()): boolean {
  if (p.status !== 'active') return false;
  if (p.validFrom && Date.parse(p.validFrom) > at.getTime()) return false;
  if (p.validUntil && Date.parse(p.validUntil) < at.getTime()) return false;
  return true;
}

/** Centimes from a decimal amount (OSDM prices are decimals): rounded, never a float in a record. */
export const rappen = (chf: number) => Math.round(chf * 100);
