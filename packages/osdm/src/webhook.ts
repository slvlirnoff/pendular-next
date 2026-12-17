/**
 * OSDM webhook API 3.8: the provider POSTs a BookingEvent to the address agreed with the distributor
 * (there is no subscribe call). The event names what changed; the distributor reads the resources again.
 */
export type BookingEventType =
  | 'BOOKING_TRIP_CHANGED'
  | 'BOOKING_TRIP_CONFIRMED'
  | 'BOOKING_REAL_TIME_EVENT_OCCURRED'
  | 'BOOKING_CANCELLED'
  | 'FULFILLMENT_AVAILABLE'
  | 'FULFILLMENT_CHANGED';

export interface BookingEvent {
  id: string;
  eventType: BookingEventType;
  createdOn: string;
  bookingId: string;
  /** Resources to read again. */
  _links: { rel: string; href: string }[];
  summary?: string;
  /**
   * FULFILLMENT_CHANGED for one passenger (an operator cancels one rider): the fulfillment(s) and passenger(s)
   * it is about, so the distributor reads only those again. Extension: OSDM's event names the booking only.
   */
  fulfillmentIds?: string[];
  passengerIds?: string[];
}
