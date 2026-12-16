/** Row types of the Plaza tables (see schema.ts). Timestamps come back as Date from both clients. */
export type BasketSource = 'paths_deeplink' | 'catalogue' | 'embed';
export type BasketStatus = 'open' | 'checkout' | 'paid' | 'abandoned' | 'expired';
export type ItemKind = 'train' | 'ondemand' | 'pass';
export type Gateway = 'smapi' | 'ondemand';
export type OrderStatus = 'paid' | 'partially_refunded' | 'refunded' | 'failed';
export type BookingStatus = 'provisional' | 'confirmed' | 'fulfilled' | 'cancelled';
export type EventSource = 'swisspass' | 'stripe' | 'osdm_ondemand' | 'osdm_smapi' | 'shop' | 'admin';
export type EventDirection = 'outbound' | 'inbound' | 'webhook' | 'internal';
export type StaffRole = 'admin' | 'support' | 'operator';

export type TravellerType = 'adult' | 'child' | 'infant';
/** A basket item's travellers (basket_item.travellers): which party members the offer covers, with the fare type and card used. */
export interface Traveller { traveller_id: string; type: TravellerType; reduction: string | null; price_chf?: number }

export interface CustomerRow { id: string; swisspass_uid: string | null; name: string | null; email: string | null; phone: string | null; travel_cards: string[]; anonymised_at: Date | null; created_at: Date }
export interface BasketRow { id: string; customer_id: string | null; source: BasketSource; partner_site: string | null; paths_payload: unknown; status: BasketStatus; checkout_at: Date | null; paid_at: Date | null; hold_expires_at: Date | null; extended_count: number; created_at: Date; updated_at: Date }
export interface BasketItemRow { id: string; basket_id: string; kind: ItemKind; operator: string; gateway: Gateway; offer_id: string | null; offer_expires_at: Date | null; zone: string | null; from_name: string | null; to_name: string | null; departure: Date | null; requested_time: Date | null; proposed_time: Date | null; travellers: Traveller[]; price_chf: number }
export interface OrderRow { id: string; number: string; basket_id: string; customer_id: string | null; stripe_checkout_session_id: string | null; stripe_payment_intent_id: string | null; total_chf: number; status: OrderStatus; created_at: Date }
export interface BookingRow { id: string; order_id: string; basket_id: string; operator: string; gateway: Gateway; gateway_booking_id: string | null; prebooking_expires_at: Date | null; status: BookingStatus; amount_chf: number; created_at: Date }
export interface TicketRow { id: string; booking_id: string; traveller_id: string | null; status: 'valid' | 'cancelled'; traveller: string; qr_payload: string; pdf_url: string | null; issued_at: Date; resent_count: number }
export interface RefundRow { id: string; order_id: string; booking_id: string | null; ticket_id: string | null; amount_chf: number; reason: string | null; osdm_refund_offer_id: string | null; stripe_refund_id: string | null; created_by: string | null; created_at: Date }
export interface EventRow { id: number; basket_id: string | null; order_id: string | null; source: EventSource; direction: EventDirection; type: string; status: string; duration_ms: number | null; payload: Record<string, unknown>; ts: Date }
export interface StaffUserRow { id: string; email: string; name: string; role: StaffRole; operator: string | null; password_hash: string; lang: string; created_at: Date }
/** A person a customer saved to book for again (spouse, child). */
export interface CompanionRow { id: string; customer_id: string; first_name: string | null; last_name: string | null; birth_date: Date | null; travel_card: string | null; relation: string | null; anonymised_at: Date | null; created_at: Date }
/** One member of a basket's travel party; position 0 is usually the booker. */
export interface TravellerRow { id: string; basket_id: string; position: number; is_booker: boolean; companion_id: string | null; first_name: string | null; last_name: string | null; birth_date: Date | null; type: TravellerType; travel_card: string | null; osdm_passenger_ref: string | null; anonymised_at: Date | null }
