/**
 * OSDM 3.12 as an on-demand (pooled shuttle) operator uses it: rides are sold as trips whose leg is a
 * ContinuousLeg with continuousMode DEMAND_RESPONSIVE and a pickup window (timeWindowStart/End).
 *
 * The schemas OSDM 3.12 shares with SMAPI (Trip, Offer, Booking, Fulfillment, ...) come from the generated
 * SMAPI types; the parts SMAPI's file leaves out (trip search, on-hold offers, zones) are written here after
 * the OSDM 3.12.0 specification (github.com/UnionInternationalCheminsdeFer/OSDM, specification/).
 */
import type {
  Booking, Fulfillment, OfferCollectionRequest, Problem, Price, Trip, TripSearchCriteria, OnHoldOffer, Link,
} from './smapi.js';

export type * from './smapi.js';

/** OJP continuous mode for a pooled shuttle. */
export const DEMAND_RESPONSIVE = 'DEMAND_RESPONSIVE';

/** POST /trips-collection (deprecated name, still served) and POST /trips-collections. */
export type TripsCollectionRequest = TripSearchCriteria;

export interface TripCollectionResponse {
  problems?: Problem[];
  /** Server-side id of the search; OSDM 3.12 returns it on /trips-collections. */
  id?: string;
  trips: Trip[];
  _links?: Link[];
}

/** POST /offers with tripIds from a trip search. */
export type OnDemandOfferRequest = OfferCollectionRequest & { tripIds: string[] };

/** POST /bookings/{bookingId}/on-hold-offer: no body needed; OSDM 3.12 optionally takes the wanted time limit. */
export interface OnHoldOfferRequest {
  /** ISO 8601 duration the distributor wants, e.g. PT15M. The provider may grant less. */
  requestedTTL?: string;
}
export interface OnHoldOfferResponse {
  problems?: Problem[];
  onHoldOffer: OnHoldOffer;
}
/** PATCH /bookings/{bookingId}/on-hold-offer/{onHoldOfferId} */
export interface OnHoldOfferPatchRequest {
  status: 'CONFIRMED';
}

/** GET /zones: OSDM zone definition (offline fare model), served online as well. */
export interface ZoneDefinition {
  id: string;
  name: string;
  carrier: { ref: string; name?: string };
  /** GeoJSON Polygon, lon/lat. */
  polygon: { type: 'Polygon'; coordinates: [number, number][][] };
  /** Not OSDM: what the GTFS-Flex feed says about the service, for display. */
  'x-service'?: {
    hours: { days: string; from: string; to: string }[];
    minNoticeMinutes: number;
    maxNoticeDays: number;
    bookingUrl?: string;
    phone?: string;
  };
}
export interface ZoneCollectionResponse {
  problems?: Problem[];
  zones: ZoneDefinition[];
}

/**
 * Extension (not OSDM): live status of a booked ride. OSDM 3.12 has position and arrival time only on
 * continuous-service usage (the vehicle-blocking flow), so the mock serves this resource and links it
 * from BOOKING_REAL_TIME_EVENT_OCCURRED webhooks. GET /bookings/{bookingId}/x-ride-status
 */
export type RideStatusCode = 'BOOKED' | 'WINDOW_NARROWED' | 'TIME_CONFIRMED' | 'VEHICLE_ON_ITS_WAY' | 'PICKED_UP' | 'DROPPED_OFF' | 'CANCELLED';
export interface RideStatus {
  bookingId: string;
  status: RideStatusCode;
  window: { start: string; end: string };
  /** Set once the time is confirmed. */
  pickupTime?: string;
  dropOffTime?: string;
  vehicle?: { id: string; name: string; plate: string; seats: number };
  position?: { latitude: number; longitude: number };
  eta?: string;
  coRiders: number;
  updatedAt: string;
}

export type { Booking, Fulfillment, Price };
