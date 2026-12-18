import type { Context, Hono } from 'hono';
import type {
  Admission, AnonymousPassengerSpecification, Booking, BookingRequest, Fulfillment, Offer, Passenger, PassengerSpecification,
  RefundOffer, Trip, OnHoldOffer, Price,
} from '@pareto/osdm/smapi';
import { chf, priceValue } from '@pareto/osdm/smapi';
import { newId, type Partner } from './log.js';
import { note, problem, sleep, type Env, type Faults, type MockInfo } from './mock.js';
import { DOC, docLang, type DocLang } from './docText.js';
import { qrPng, ticketPdf } from './ticket.js';

/**
 * What the two OSDM mocks share: OAuth2 client credentials, the booking life cycle (prebook → confirm by
 * fulfillment → refund), on-hold offers, expiry of holds, and ticket documents. Each mock adds its own
 * offer search (SMAPI: train trips priced from NOVA; on-demand: trips from the dispatcher) and hooks.
 */

export interface StoredOffer {
  offer: Offer;
  /** Absent for an offer that is not for a trip (a pass sold through nonTripSearchCriteria). */
  trip?: Trip;
  passengers: AnonymousPassengerSpecification[];
  createdAt: number;
  basketId?: string;
  /** Mock-specific data (a dispatcher run, ...). */
  meta?: unknown;
  usedBy?: string;
}

export type BookingStatus = 'PREBOOKED' | 'CONFIRMED' | 'FULFILLED' | 'RELEASED' | 'REFUNDED' | 'CANCELLED';

export interface StoredBooking {
  booking: Booking;
  status: BookingStatus;
  basketId?: string;
  holdUntil: number;
  offers: StoredOffer[];
  docs: Map<string, { pdf: Buffer; png: Buffer }>;
  history: { at: string; status: string; note: string }[];
  idempotencyKey?: string;
  meta?: unknown;
}

export interface CoreHooks {
  /** Seats or vehicles held for a new booking; return a Problem title to refuse. */
  onPrebook?(b: StoredBooking, req: BookingRequest): string | void;
  /** Hold released (deleted, expired, refunded). */
  onRelease?(b: StoredBooking, why: 'deleted' | 'expired' | 'refunded'): void;
  /** Booking confirmed (fulfillment created). */
  onConfirm?(b: StoredBooking): void;
  /** The ticket's title and lines, in the fulfillment's issuingLanguage (docText.ts). */
  ticket(b: StoredBooking, p: Passenger, lang: DocLang): { title: string; lines: string[] };
  /** The ticket's control number (a pass: its number, which the holder shows when booking a ride). */
  controlNumber?(b: StoredBooking, p: Passenger): string | undefined;
  /** Fee kept on a refund of tickets worth `paid` CHF; null = not refundable any more. */
  refundFee(b: StoredBooking, paid: number): number | null;
  /** Some tickets of the booking refunded (not all): passenger ids whose tickets went. */
  onPartialRefund?(b: StoredBooking, passengerIds: string[]): void;
  /** On-hold offers allowed now (SMAPI: only with the fault switch). */
  onHoldAllowed(): boolean;
  /** Plain words for a booking in the timeline, e.g. "Zürich HB → Andermatt". */
  label(b: StoredBooking): string;
}

export interface CoreOptions {
  partner: Partner;
  info: MockInfo;
  issuer: { code: string; name: string };
  holdMinutes: number;
  docColor: [number, number, number];
  faults: Faults;
  /** Fault: the fulfillment call hangs, then 504. */
  confirmTimeout?: () => boolean;
  /** Called on a state change worth a webhook. */
  onChange?(b: StoredBooking, what: 'confirmed' | 'refunded' | 'released' | 'hold_extended'): void;
}

export interface OsdmClientCred { id: string; secret: string }

/** Why an operator cancelled one passenger's ticket (codes only: the notes stay in the operator's back office). */
export const OPERATOR_CANCEL_REASONS = ['passenger_hotline_cancel', 'service_disruption', 'vehicle_unavailable'] as const;
export type OperatorCancelReason = (typeof OPERATOR_CANCEL_REASONS)[number];
/** Extension on a fulfillment the operator cancelled: who, why, when. */
export interface Cancellation { by: 'operator'; reason?: OperatorCancelReason; at: string }
export const cancellationOf = (f: Fulfillment): Cancellation | undefined => (f as { 'x-cancellation'?: Cancellation })['x-cancellation'];

export class OsdmCore {
  offers = new Map<string, StoredOffer>();
  trips = new Map<string, { trip: Trip; createdAt: number; meta?: unknown }>();
  bookings = new Map<string, StoredBooking>();
  fulfillments = new Map<string, { bookingId: string; fulfillment: Fulfillment }>();
  refundOffers = new Map<string, { bookingId: string; offer: RefundOffer }>();
  onHoldOffers = new Map<string, { bookingId: string; offer: OnHoldOffer }>();
  tokens = new Map<string, { clientId: string; expires: number }>();
  hooks!: CoreHooks;
  private sweeper: NodeJS.Timeout;

  constructor(readonly o: CoreOptions, readonly clients: OsdmClientCred[]) {
    this.sweeper = setInterval(() => this.sweep(), 10_000);
    this.sweeper.unref();
  }

  reset(): void {
    this.offers.clear(); this.trips.clear(); this.bookings.clear(); this.fulfillments.clear();
    this.refundOffers.clear(); this.onHoldOffers.clear(); this.tokens.clear();
  }

  /** Expire holds whose time limit passed. */
  sweep(): void {
    const now = Date.now();
    for (const b of this.bookings.values()) {
      if (b.status === 'PREBOOKED' && b.holdUntil <= now) {
        this.setStatus(b, 'RELEASED', 'Hold expired without confirmation');
        this.hooks.onRelease?.(b, 'expired');
        for (const so of b.offers) if (so.usedBy === b.booking.id) so.usedBy = undefined;
        note(this.o.partner, 'note', `Hold expired: ${this.hooks.label(b)} released`, { basketId: b.basketId });
        this.o.onChange?.(b, 'released');
      }
    }
    for (const [id, t] of this.trips) if (t.createdAt < now - 2 * 3600_000) this.trips.delete(id);
    // Offers nobody booked (Paths asks prices with every search): gone after two hours too.
    for (const [id, o] of this.offers) if (!o.usedBy && o.createdAt < now - 2 * 3600_000) this.offers.delete(id);
  }

  /** Passenger ids the booked offers cover: one seat and one ticket each. */
  ridersOf(b: StoredBooking): string[] {
    return [...new Set((b.booking.bookedOffers ?? []).flatMap((bo) => bo.admissions ?? []).flatMap((a) => a.passengerIds))];
  }

  setStatus(b: StoredBooking, s: BookingStatus, why: string): void {
    b.status = s;
    b.history.push({ at: new Date().toISOString(), status: s, note: why });
    const admStatus = s === 'CANCELLED' ? 'CANCELLED' : s;
    for (const bo of b.booking.bookedOffers ?? []) for (const a of bo.admissions ?? []) a.status = admStatus as Admission['status'];
    for (const f of b.booking.fulfillments ?? []) {
      if (s === 'REFUNDED' && f.status !== 'CANCELLED') f.status = 'REFUNDED';
    }
  }

  // ── Auth ──────────────────────────────────────────────────────────────────────────
  issueToken(c: Context<Env>, body: Record<string, string>, ttl = 3599) {
    let id = body.client_id;
    let secret = body.client_secret;
    const h = c.req.header('authorization');
    if (h?.startsWith('Basic ')) [id, secret] = Buffer.from(h.slice(6), 'base64').toString().split(':');
    if (body.grant_type !== 'client_credentials') {
      c.set('summary', 'Token refused: only client_credentials');
      return c.json({ error: 'unsupported_grant_type', error_description: 'AADSTS70003: only client_credentials is supported by the mock.' }, 400);
    }
    const client = this.clients.find((x) => x.id === id && x.secret === secret);
    if (!client) {
      c.set('summary', 'Token refused: wrong client id or secret');
      return c.json({ error: 'invalid_client', error_description: 'AADSTS7000215: Invalid client secret provided.' }, 401);
    }
    const token = newId('eyJmock.', 40);
    this.tokens.set(token, { clientId: client.id, expires: Date.now() + ttl * 1000 });
    c.set('summary', `Access token issued to ${client.id}`);
    return c.json({ token_type: 'Bearer', expires_in: ttl, ext_expires_in: ttl, access_token: token });
  }

  authMiddleware() {
    return async (c: Context<Env>, next: () => Promise<void>) => {
      const t = (c.req.header('authorization') ?? '').replace(/^Bearer\s+/i, '');
      const tok = this.tokens.get(t);
      if (!tok || tok.expires < Date.now()) {
        c.set('summary', 'Refused: no valid access token');
        return problem(c, 401, 'UNAUTHORIZED', 'Unauthorized', 'Get a token with client credentials first.');
      }
      await next();
    };
  }

  // ── Booking routes ────────────────────────────────────────────────────────────────
  mountBookings(app: Hono<Env>): void {
    app.post('/bookings', async (c) => {
      const req = (await c.req.json().catch(() => null)) as BookingRequest | null;
      if (!req?.offers?.length || !req.passengerSpecifications?.length) return problem(c, 400, 'BAD_REQUEST', 'offers and passengerSpecifications are required');
      const idem = c.req.header('idempotency-key');
      if (idem) {
        const same = [...this.bookings.values()].find((b) => b.idempotencyKey === idem);
        if (same) { c.set('summary', 'Same booking again (Idempotency-Key)'); if (same.basketId) c.set('basket', same.basketId); return c.json({ booking: same.booking }); }
      }
      // A family books in one go: each traveller is a passenger specification, each offer names its riders.
      const refs = new Set(req.passengerSpecifications.map((p) => p.externalRef));
      if (refs.size !== req.passengerSpecifications.length) return problem(c, 400, 'BAD_REQUEST', 'Each passenger needs its own externalRef');
      for (const sel of req.offers) {
        const unknown = sel.passengerRefs.filter((r) => !refs.has(r));
        if (unknown.length) return problem(c, 400, 'BAD_REQUEST', `Offer ${sel.offerId} names passengers that are not in passengerSpecifications: ${unknown.join(', ')}`);
      }
      const picked: StoredOffer[] = [];
      for (const sel of req.offers) {
        const so = this.offers.get(sel.offerId);
        if (!so) return problem(c, 404, 'OFFER_NOT_FOUND', `Offer ${sel.offerId} is unknown`);
        if (so.basketId && !c.get('basket')) c.set('basket', so.basketId);
        if (so.usedBy) return problem(c, 409, 'OFFER_ALREADY_BOOKED', `Offer ${sel.offerId} is already booked (${so.usedBy})`);
        if (new Date(so.offer.preBookableUntil).getTime() < Date.now()) return problem(c, 409, 'OFFER_EXPIRED', 'The offer can no longer be prebooked; ask for offers again');
        const priced = new Set(so.offer.passengerRefs);
        const missing = sel.passengerRefs.filter((r) => !priced.has(r));
        if (missing.length) return problem(c, 400, 'PASSENGER_NOT_IN_OFFER', `Offer ${sel.offerId} was not priced for ${missing.join(', ')}; ask for offers with every traveller`);
        picked.push(so);
      }
      const now = new Date();
      const holdUntil = Date.now() + this.o.holdMinutes * 60_000;
      const passengers: Passenger[] = req.passengerSpecifications.map((p: PassengerSpecification, i) => ({
        id: `pax_${i + 1}`, externalRef: p.externalRef, type: p.type, ...(p.dateOfBirth ? { dateOfBirth: p.dateOfBirth } : {}),
        ...(p.cards ? { cards: p.cards } : {}), ...(p.detail ? { detail: p.detail } : {}),
      }));
      const byRef = new Map(passengers.map((p) => [p.externalRef, p.id]));
      const bookingId = newId('bk_', 16);
      const bookedOffers = picked.map((so, oi) => {
        const sel = req.offers[oi]!;
        return {
          offerId: so.offer.offerId,
          summary: so.offer.summary,
          products: so.offer.products,
          tripCoverage: so.offer.tripCoverage,
          admissions: (so.offer.admissionOfferParts ?? []).filter((part) => part.passengerRefs.some((r) => sel.passengerRefs.includes(r))).map((part) => ({
            id: newId('adm_', 12), summary: part.summary, createdOn: now.toISOString(), confirmableUntil: new Date(holdUntil).toISOString(),
            validFrom: part.validFrom, validUntil: part.validUntil, price: part.price, tripCoverage: part.tripCoverage, products: part.products,
            status: 'PREBOOKED' as const, passengerIds: part.passengerRefs.map((r) => byRef.get(r) ?? r),
            refundable: part.refundable, exchangeable: part.exchangeable, offerMode: part.offerMode,
            appliedReductions: so.passengers.filter((p) => part.passengerRefs.includes(p.externalRef)).flatMap((p) => p.cards ?? []),
          })),
        };
      });
      const total = bookedOffers.flatMap((b) => b.admissions).reduce((s, a) => s + priceValue(a.price), 0);
      const booking: Booking = {
        id: bookingId, bookingCode: newId('', 6).toUpperCase(), createdOn: now.toISOString(), passengers,
        ...(req.purchaser ? { purchaser: { detail: req.purchaser.detail, externalRef: req.purchaser.externalRef } } : {}),
        provisionalPrice: chf(total), bookedOffers, trips: picked.flatMap((p) => (p.trip ? [structuredClone(p.trip)] : [])), confirmationTimeLimit: new Date(holdUntil).toISOString(),
        fulfillmentType: 'INDIVIDUAL', externalRef: req.externalRef,
        _links: [{ rel: 'self', href: `${this.o.info.publicUrl}/bookings/${bookingId}` }],
      } as Booking;
      const sb: StoredBooking = { booking, status: 'PREBOOKED', basketId: c.get('basket') ?? picked[0]?.basketId, holdUntil, offers: picked, docs: new Map(), history: [{ at: now.toISOString(), status: 'PREBOOKED', note: 'Prebooked' }], idempotencyKey: idem };
      const refused = this.hooks.onPrebook?.(sb, req);
      if (refused) return problem(c, 409, 'NO_AVAILABILITY', refused);
      for (const p of picked) p.usedBy = bookingId;
      this.bookings.set(bookingId, sb);
      const who = passengers.length > 1 ? ` for ${passengers.length} travellers` : '';
      const buyer = req.purchaser?.detail ? `, booked by ${req.purchaser.detail.firstName} ${req.purchaser.detail.lastName}` : '';
      c.set('summary', `Prebooked ${this.hooks.label(sb)}${who}${buyer}, ${fmt(total)}, held until ${hhmm(holdUntil)}`);
      return c.json({ booking }, 200);
    });

    app.get('/bookings/:id', (c) => {
      const b = this.bookings.get(c.req.param('id'));
      if (!b) return problem(c, 404, 'BOOKING_NOT_FOUND', 'Booking not found');
      if (b.basketId) c.set('basket', b.basketId);
      c.set('summary', `Booking read: ${b.status.toLowerCase()}`);
      return c.json({ booking: b.booking });
    });

    app.delete('/bookings/:id', (c) => {
      const b = this.bookings.get(c.req.param('id'));
      if (!b) return problem(c, 404, 'BOOKING_NOT_FOUND', 'Booking not found');
      if (b.basketId) c.set('basket', b.basketId);
      if (b.status !== 'PREBOOKED') return problem(c, 409, 'BOOKING_CONFIRMED', `Only a prebooked booking can be deleted; this one is ${b.status}. Use refund offers.`);
      this.setStatus(b, 'RELEASED', 'Deleted by the distributor');
      this.hooks.onRelease?.(b, 'deleted');
      for (const so of b.offers) so.usedBy = undefined;
      c.set('summary', `Prebooking released: ${this.hooks.label(b)}`);
      return c.body(null, 204);
    });

    app.post('/bookings/:id/fulfillments', async (c) => {
      const b = this.bookings.get(c.req.param('id'));
      if (!b) return problem(c, 404, 'BOOKING_NOT_FOUND', 'Booking not found');
      if (b.basketId) c.set('basket', b.basketId);
      if (this.o.confirmTimeout?.()) {
        await sleep(20_000);
        c.set('summary', 'Confirm timed out (fault switch): no ticket issued');
        return problem(c, 504, 'GATEWAY_TIMEOUT', 'Upstream ticketing system did not answer in time');
      }
      if (b.status === 'FULFILLED') {
        c.set('summary', 'Already confirmed: same tickets again');
        return c.json({ fulfillments: b.booking.fulfillments ?? [] });
      }
      if (b.status !== 'PREBOOKED') return problem(c, 409, 'BOOKING_NOT_CONFIRMABLE', `The booking is ${b.status}${b.status === 'RELEASED' ? ': its hold ran out' : ''}`);
      const lang = ((await c.req.json().catch(() => ({}))) as { issuingLanguage?: string }).issuingLanguage ?? 'en';
      const now = new Date().toISOString();
      const fulfillments: Fulfillment[] = [];
      // One ticket per traveller the booked offers cover; others in passengerSpecifications get none.
      for (const p of b.booking.passengers) {
        const parts = (b.booking.bookedOffers ?? []).flatMap((bo) => bo.admissions ?? []).filter((a) => a.passengerIds.includes(p.id));
        if (!parts.length) continue;
        const id = newId('ff_', 12);
        const control = this.hooks.controlNumber?.(b, p) ?? newId('', 8).toUpperCase();
        const qr = ['DEMO', this.o.issuer.code, b.booking.bookingCode, id, `${p.detail?.firstName ?? ''} ${p.detail?.lastName ?? ''}`.trim() || p.externalRef, b.offers[0]?.trip?.startTime?.slice(0, 16) ?? ''].join('|');
        const t = this.hooks.ticket(b, p, docLang(lang));
        const pdf = ticketPdf({ operator: this.o.issuer.name, title: t.title, lines: [...t.lines, DOC[docLang(lang)].booking(b.booking.bookingCode ?? '', control)], qr, color: this.o.docColor, lang: docLang(lang) });
        const png = await qrPng(qr);
        b.docs.set(id, { pdf, png });
        fulfillments.push({
          id, status: 'FULFILLED', bookingRef: b.booking.id, createdOn: now, controlNumber: control, issuer: this.o.issuer.code, issuingLanguage: lang,
          summary: t.title, bookingParts: parts.map((a) => ({ id: a.id, summary: a.summary })),
          fulfillmentDocuments: [
            { medium: 'PRINT', type: 'TICKET', format: 'application/pdf', downloadLink: `${this.o.info.publicUrl}/documents/${id}.pdf` },
            { medium: 'MOBILE_DEVICE', type: 'TICKET', format: 'image/png', downloadLink: `${this.o.info.publicUrl}/documents/${id}.png` },
          ],
          fulfillmentParts: [{ passengerRef: p.id, controlId: control, securityFeatures: [{ type: 'QR_CODE' as never, data: qr }] }],
          contentComplete: true,
          tripCoverage: b.booking.bookedOffers?.[0]?.tripCoverage,
        } as Fulfillment);
      }
      b.booking.fulfillments = fulfillments;
      b.booking.confirmedPrice = b.booking.provisionalPrice;
      this.setStatus(b, 'FULFILLED', 'Confirmed and tickets issued');
      for (const f of fulfillments) this.fulfillments.set(f.id, { bookingId: b.booking.id, fulfillment: f });
      this.hooks.onConfirm?.(b);
      this.o.onChange?.(b, 'confirmed');
      c.set('summary', `Confirmed ${this.hooks.label(b)}: ${fulfillments.length} ticket${fulfillments.length > 1 ? 's' : ''} issued with QR code`);
      return c.json({ fulfillments });
    });

    app.get('/fulfillments/:id', (c) => {
      const f = this.fulfillments.get(c.req.param('id'));
      if (!f) return problem(c, 404, 'FULFILLMENT_NOT_FOUND', 'Fulfillment not found');
      const b = this.bookings.get(f.bookingId);
      if (b?.basketId) c.set('basket', b.basketId);
      c.set('summary', `Ticket read: ${f.fulfillment.status.toLowerCase()}`);
      return c.json({ fulfillment: f.fulfillment });
    });

    app.post('/bookings/:id/refund-offers', async (c) => {
      const b = this.bookings.get(c.req.param('id'));
      if (!b) return problem(c, 404, 'BOOKING_NOT_FOUND', 'Booking not found');
      if (b.basketId) c.set('basket', b.basketId);
      const body = (await c.req.json().catch(() => ({}))) as { fulfillmentIds?: string[] };
      if (b.status !== 'FULFILLED') return problem(c, 409, 'NOT_REFUNDABLE', `Only a confirmed booking can be refunded; this one is ${b.status}`);
      const asked = (b.booking.fulfillments ?? []).filter((f) => !body.fulfillmentIds?.length || body.fulfillmentIds.includes(f.id));
      if (!asked.length) return problem(c, 400, 'BAD_REQUEST', 'fulfillmentIds match no ticket of this booking');
      const done = asked.filter((f) => f.status === 'REFUNDED');
      if (body.fulfillmentIds?.length && done.length) return problem(c, 409, 'ALREADY_REFUNDED', `Already refunded: ${done.map((f) => f.id).join(', ')}`);
      // A ticket the operator cancelled is owed back in full by the operator: no refund offer over it.
      const off = asked.filter((f) => f.status === 'CANCELLED');
      if (body.fulfillmentIds?.length && off.length) return problem(c, 409, 'CANCELLED_BY_OPERATOR', `Cancelled by the operator: ${off.map((f) => f.id).join(', ')}`);
      const ffs = asked.filter((f) => f.status !== 'REFUNDED' && f.status !== 'CANCELLED');
      if (!ffs.length) return problem(c, 409, 'ALREADY_REFUNDED', 'Every ticket of this booking is already refunded');
      const paid = ffs.flatMap((f) => (f.bookingParts ?? []).map((bp) => (b.booking.bookedOffers ?? []).flatMap((bo) => bo.admissions ?? []).find((a) => a.id === bp.id))).reduce((s, a) => s + priceValue(a?.price), 0);
      const fee = this.hooks.refundFee(b, paid);
      if (fee === null) return problem(c, 409, 'NOT_REFUNDABLE', 'This ticket can no longer be refunded');
      const amount = Math.max(0, paid - fee);
      const ro: RefundOffer = {
        id: newId('ro_', 12), createdOn: new Date().toISOString(), validFrom: new Date().toISOString(), validUntil: new Date(Date.now() + 15 * 60_000).toISOString(),
        status: 'PROPOSED', fulfillments: ffs, refundFee: chf(fee), refundableAmount: chf(amount), reimbursementStatus: 'IMMEDIATE',
        summary: fee ? `Refund ${fmt(amount)} (fee ${fmt(fee)})` : `Full refund ${fmt(amount)}`,
      } as RefundOffer;
      this.refundOffers.set(ro.id, { bookingId: b.booking.id, offer: ro });
      b.booking.refundOffers = [...(b.booking.refundOffers ?? []), ro];
      c.set('summary', `Refund offer: ${ro.summary}, valid 15 minutes`);
      return c.json({ refundOffers: [ro] });
    });

    app.patch('/bookings/:id/refund-offers/:roId', async (c) => {
      const b = this.bookings.get(c.req.param('id'));
      const r = this.refundOffers.get(c.req.param('roId'));
      if (!b || !r || r.bookingId !== b.booking.id) return problem(c, 404, 'NOT_FOUND', 'Refund offer not found');
      if (b.basketId) c.set('basket', b.basketId);
      const body = (await c.req.json().catch(() => ({}))) as { status?: string };
      if (body.status !== 'CONFIRMED') return problem(c, 400, 'BAD_REQUEST', 'status must be CONFIRMED');
      if (r.offer.status === 'CONFIRMED') return c.json({ refundOffer: r.offer });
      if (new Date(r.offer.validUntil).getTime() < Date.now()) return problem(c, 409, 'REFUND_OFFER_EXPIRED', 'The refund offer expired; ask for a new one');
      const ids = new Set(r.offer.fulfillments.map((f) => f.id));
      const mine = (b.booking.fulfillments ?? []).filter((f) => ids.has(f.id));
      // Two refund offers over the same ticket: only the first one confirmed pays out.
      if (mine.some((f) => f.status === 'REFUNDED' || f.status === 'CANCELLED')) return problem(c, 409, 'ALREADY_REFUNDED', 'A ticket of this refund offer was refunded or cancelled meanwhile; ask for a new offer');
      r.offer.status = 'CONFIRMED';
      r.offer.confirmedOn = new Date().toISOString();
      for (const f of mine) f.status = 'REFUNDED';
      const all = (b.booking.fulfillments ?? []).every((f) => f.status === 'REFUNDED' || f.status === 'CANCELLED');
      if (all) {
        this.setStatus(b, 'REFUNDED', 'Refunded');
        this.hooks.onRelease?.(b, 'refunded');
      } else {
        this.hooks.onPartialRefund?.(b, [...new Set(mine.flatMap((f) => (f.fulfillmentParts ?? []).map((p) => p.passengerRef)).filter((x): x is string => !!x))]);
      }
      b.booking.provisionalRefundAmount = chf(priceValue(b.booking.provisionalRefundAmount) + priceValue(r.offer.refundableAmount));
      this.o.onChange?.(b, 'refunded');
      c.set('summary', `Refund confirmed: ${fmt(priceValue(r.offer.refundableAmount))} back${all ? '' : ' (part of the booking)'}`);
      return c.json({ refundOffer: r.offer });
    });

    // OSDM 3.12 on-hold offer: a longer time limit for a prebooking.
    app.post('/bookings/:id/on-hold-offer', async (c) => {
      const b = this.bookings.get(c.req.param('id'));
      if (!b) return problem(c, 404, 'BOOKING_NOT_FOUND', 'Booking not found');
      if (b.basketId) c.set('basket', b.basketId);
      if (!this.hooks.onHoldAllowed()) return problem(c, 501, 'NOT_IMPLEMENTED', 'On-hold offers are not offered by this API');
      if (b.status !== 'PREBOOKED') return problem(c, 409, 'NOT_PREBOOKED', `The booking is ${b.status}`);
      const body = (await c.req.json().catch(() => ({}))) as { requestedTTL?: string };
      const minutes = Math.min(15, isoMinutes(body.requestedTTL) ?? 15);
      const oh: OnHoldOffer = {
        id: newId('oh_', 12), summary: `Hold ${minutes} minutes longer, no fee`, createdOn: new Date().toISOString(), validFrom: new Date().toISOString(),
        validUntil: new Date(Math.min(b.holdUntil, Date.now() + 5 * 60_000)).toISOString(), onHoldFee: { id: newId('fee_', 8), price: chf(0) }, deposit: chf(0), increasedTTL: `PT${minutes}M`,
      };
      this.onHoldOffers.set(oh.id, { bookingId: b.booking.id, offer: oh });
      b.booking.onHoldOffer = oh;
      c.set('summary', `On-hold offer: ${minutes} more minutes, no fee`);
      return c.json({ onHoldOffer: oh });
    });
    app.patch('/bookings/:id/on-hold-offer/:ohId', async (c) => {
      const b = this.bookings.get(c.req.param('id'));
      const oh = this.onHoldOffers.get(c.req.param('ohId'));
      if (!b || !oh || oh.bookingId !== b.booking.id) return problem(c, 404, 'NOT_FOUND', 'On-hold offer not found');
      if (b.basketId) c.set('basket', b.basketId);
      const body = (await c.req.json().catch(() => ({}))) as { status?: string };
      if (body.status && body.status !== 'CONFIRMED') return problem(c, 400, 'BAD_REQUEST', 'status must be CONFIRMED');
      if (b.status !== 'PREBOOKED') return problem(c, 409, 'NOT_PREBOOKED', `The booking is ${b.status}`);
      if (oh.offer.confirmedOn) return c.json({ booking: b.booking });
      const add = (isoMinutes(oh.offer.increasedTTL) ?? 15) * 60_000;
      b.holdUntil += add;
      oh.offer.confirmedOn = new Date().toISOString();
      const until = new Date(b.holdUntil).toISOString();
      b.booking.confirmationTimeLimit = until;
      for (const bo of b.booking.bookedOffers ?? []) for (const a of bo.admissions ?? []) a.confirmableUntil = until;
      b.history.push({ at: new Date().toISOString(), status: 'PREBOOKED', note: `Hold extended to ${hhmm(b.holdUntil)}` });
      this.o.onChange?.(b, 'hold_extended');
      c.set('summary', `Hold extended: now until ${hhmm(b.holdUntil)}`);
      return c.json({ booking: b.booking });
    });
  }

  /** Ticket files behind fulfillment downloadLinks (public, unguessable ids). */
  mountDocuments(app: Hono<Env>): void {
    app.get('/documents/:file', (c) => {
      const m = /^(ff_[a-z0-9]+)\.(pdf|png)$/.exec(c.req.param('file'));
      const f = m ? this.fulfillments.get(m[1]!) : undefined;
      const doc = f ? this.bookings.get(f.bookingId)?.docs.get(m![1]!) : undefined;
      if (!doc) return c.text('Not found', 404);
      const b = this.bookings.get(f!.bookingId);
      if (b?.basketId) c.set('basket', b.basketId);
      c.set('summary', `Ticket ${m![2] === 'pdf' ? 'PDF' : 'QR code'} downloaded`);
      const body = m![2] === 'pdf' ? doc.pdf : doc.png;
      return new Response(new Uint8Array(body), { headers: { 'content-type': m![2] === 'pdf' ? 'application/pdf' : 'image/png', 'cache-control': 'private, max-age=600' } });
    });
  }

  /**
   * The operator cancels one passenger's ticket (a rider rang the hotline, a van broke down): the fulfillment
   * becomes CANCELLED with an x-cancellation (by, reason, at); the rest of the booking stays. Returns the
   * fulfillment, or a reason it cannot be cancelled.
   */
  operatorCancel(bookingId: string, fulfillmentId: string, reason: OperatorCancelReason | null): { ok: true; b: StoredBooking; f: Fulfillment; passengerIds: string[] } | { ok: false; status: 404 | 409 | 400; code: string; detail: string } {
    const b = this.bookings.get(bookingId);
    const f = b?.booking.fulfillments?.find((x) => x.id === fulfillmentId);
    if (!b || !f) return { ok: false, status: 404, code: 'NOT_FOUND', detail: 'No such ticket on this booking' };
    if (reason !== null && !OPERATOR_CANCEL_REASONS.includes(reason)) return { ok: false, status: 400, code: 'BAD_REQUEST', detail: `reason must be one of ${OPERATOR_CANCEL_REASONS.join(', ')}` };
    if (f.status === 'CANCELLED') return { ok: true, b, f, passengerIds: (f.fulfillmentParts ?? []).map((p) => p.passengerRef).filter((x): x is string => !!x) };
    if (f.status !== 'FULFILLED') return { ok: false, status: 409, code: 'NOT_CANCELLABLE', detail: `The ticket is ${f.status}` };
    const at = new Date().toISOString();
    f.status = 'CANCELLED';
    (f as { 'x-cancellation'?: Cancellation })['x-cancellation'] = { by: 'operator', ...(reason ? { reason } : {}), at };
    const passengerIds = (f.fulfillmentParts ?? []).map((p) => p.passengerRef).filter((x): x is string => !!x);
    const who = b.booking.passengers.find((p) => passengerIds.includes(p.id));
    b.history.push({ at, status: b.status, note: `Ticket of ${who?.detail ? `${who.detail.firstName} ${who.detail.lastName}` : passengerIds.join(', ')} cancelled by the operator${reason ? ` (${reason.replace(/_/g, ' ')})` : ''}` });
    if ((b.booking.fulfillments ?? []).every((x) => x.status === 'REFUNDED' || x.status === 'CANCELLED')) {
      this.setStatus(b, 'CANCELLED', 'Every ticket cancelled');
      this.hooks.onRelease?.(b, 'refunded');
    } else this.hooks.onPartialRefund?.(b, passengerIds);
    return { ok: true, b, f, passengerIds };
  }

  /** Bookings as the console and the panel show them. */
  summary(basket?: string) {
    return [...this.bookings.values()].filter((b) => !basket || b.basketId === basket).reverse().slice(0, 50).map((b) => ({
      id: b.booking.id, code: b.booking.bookingCode, status: b.status, basketId: b.basketId, label: this.hooks.label(b),
      price: priceValue(b.booking.provisionalPrice), holdUntil: new Date(b.holdUntil).toISOString(), createdOn: b.booking.createdOn,
      purchaser: b.booking.purchaser?.detail ? `${b.booking.purchaser.detail.firstName} ${b.booking.purchaser.detail.lastName}` : undefined,
      passengers: b.booking.passengers.map((p) => {
        const adm = (b.booking.bookedOffers ?? []).flatMap((bo) => bo.admissions ?? []).filter((a) => a.passengerIds.includes(p.id));
        return {
          id: p.id, name: p.detail ? `${p.detail.firstName} ${p.detail.lastName}` : p.externalRef, dateOfBirth: p.dateOfBirth, cards: (p.cards ?? []).map((x) => x.code).filter(Boolean),
          price: adm.reduce((s2, a) => s2 + priceValue(a.price), 0), fare: adm[0]?.summary,
        };
      }),
      tickets: (b.booking.fulfillments ?? []).map((f) => {
        const pax = f.fulfillmentParts?.[0]?.passengerRef;
        const p = b.booking.passengers.find((x) => x.id === pax);
        return { id: f.id, status: f.status, pdf: f.fulfillmentDocuments?.[0]?.downloadLink, png: f.fulfillmentDocuments?.[1]?.downloadLink, control: f.controlNumber, passenger: p?.detail ? `${p.detail.firstName} ${p.detail.lastName}` : pax, ...(cancellationOf(f) ? { cancellation: cancellationOf(f) } : {}) };
      }),
      refunds: (b.booking.refundOffers ?? []).map((r) => ({ id: r.id, status: r.status, amount: priceValue(r.refundableAmount), fee: priceValue(r.refundFee) })),
      history: b.history,
      meta: b.meta,
    }));
  }
}

export function fmt(n: number): string { return `CHF ${n.toFixed(2)}`; }
export function hhmm(ms: number | string): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
}
export function isoMinutes(d: string | undefined): number | null {
  const m = d ? /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(d) : null;
  return m ? Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0) + Math.ceil(Number(m[3] ?? 0) / 60) : null;
}
export function isoDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `PT${h ? `${h}H` : ''}${m || !h ? `${m}M` : ''}`;
}

/** Age on a date from a birth date or an age; adult when unknown. */
export function ageOf(p: { dateOfBirth?: string | null; age?: number | null }, on: Date): number {
  if (typeof p.age === 'number') return p.age;
  if (!p.dateOfBirth) return 30;
  const b = new Date(p.dateOfBirth);
  let a = on.getUTCFullYear() - b.getUTCFullYear();
  if (on.getUTCMonth() < b.getUTCMonth() || (on.getUTCMonth() === b.getUTCMonth() && on.getUTCDate() < b.getUTCDate())) a--;
  return a;
}

export type { Price };
