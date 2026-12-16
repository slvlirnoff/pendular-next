/** Shapes of the admin API answers (apps/plaza-admin-api). */
export interface Me { id: string; name: string; email: string; role: 'admin' | 'support' | 'operator'; operator: string | null; lang: string }
export interface Ev { id: number; basket_id: string | null; order_id: string | null; order_number?: string | null; source: string; direction: string; type: string; status: string; duration_ms: number | null; payload: Record<string, unknown>; ts: string }
export interface List<R> { total: number; rows: R[] }
export interface Item { id: string; basket_id: string; kind: 'train' | 'ondemand' | 'pass'; operator: string; gateway: string; offer_id: string | null; zone: string | null; from_name: string | null; to_name: string | null; departure: string | null; requested_time: string | null; proposed_time: string | null; travellers: { traveller_id: string; type: string; reduction: string | null; price_chf?: number; pass?: { kind: string; number: string } }[]; price_chf: number }
export interface Booking { id: string; operator: string; gateway: string; gateway_booking_id: string | null; status: string; amount_chf: number; created_at: string }
export interface Ticket { id: string; booking_id: string; traveller_id: string | null; status: 'valid' | 'cancelled'; traveller: string; qr_payload: string; pdf_url: string | null; issued_at: string; resent_count: number }
export interface Refund { id: string; booking_id: string | null; ticket_id: string | null; amount_chf: number; reason: string | null; created_by: string | null; created_at: string; stripe_refund_id: string | null }
export interface Customer { id: string; name: string | null; email: string | null; phone?: string | null; swisspass_uid: string | null; travel_cards: string[]; anonymised_at: string | null; created_at: string }
/** One member of a basket's travel party (position 0 is usually the booker, who might not travel). */
export interface Traveller { id: string; position: number; is_booker: boolean; companion_id: string | null; first_name: string | null; last_name: string | null; birth_date: string | null; type: 'adult' | 'child' | 'infant'; travel_card: string | null; anonymised_at: string | null }
/** A person the customer saved to book for again. */
export interface Companion { id: string; first_name: string | null; last_name: string | null; birth_date: string | null; travel_card: string | null; relation: string | null; anonymised_at: string | null }
