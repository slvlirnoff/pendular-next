/**
 * Plaza's basket-to-ticket flow:
 *   basket (Paths link or catalogue) → travellers → offers → hold (provisional bookings at both gateways)
 *   → Stripe Checkout → webhook → confirm (fulfillments) → tickets + e-mail.
 * A gateway that refuses after payment: Plaza releases the other bookings and refunds in full.
 * A lapsed hold: bookings released, payment page closed, basket expired.
 */
import type { ErrorText } from './errorText.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { passValid, type Alert, type Pass as PassRecord } from '@pareto/schemas';
import type { Basket, Card, Customer, Lang, Money, OperatorRefund, PassKind, PassProduct, Place, SbbProduct, Segment, SegmentTicket, Traveller, TravellerRefund, TravellerRefundPart } from './domain/types.js';
import { PASS_KINDS } from './domain/types.js';
import { FARE_ZONES, PASSES, SBB_PRODUCT_NAMES, SBB_PRODUCTS } from './catalogue.js';
import { paymentLine } from './paymentLines.js';
import type { EventBus } from './events.js';
import type { Mailer } from './mail.js';
import { isPdf, NoOffer, problemText, type OnDemandGateway, type RideOption, type SmapiGateway } from './partners/osdm.js';
import type { PerronClient, TicketRecord } from './partners/perron.js';
import type { StripeGateway } from './partners/stripe.js';
import { DROPOFF_SLACK_MIN, decodePayload, segmentsOf } from './paths.js';
import { accountOf, ageOn, purchaser, RefundRefused, type RefundClaim, type Store } from './store.js';
import { orderMail, failedMail, operatorCancelMail } from './mails.js';
import { zurichParts } from './time.js';

const hm = (iso: string) => zurichParts(iso).time;

/** Minutes a van may come before the planned pick-up of a ride to a train (as Paths shows it). */
export const TO_TRANSIT_LEAD_MIN = 10;
/** A ride to a train arrives at least this long before the train leaves (the walk to the platform). */
export const CHANGE_MIN = 3;
/** When the van is full at the pick-up planned before a train: earlier pick-ups are asked from this long before. */
export const EARLIER_MIN = 24;

/**
 * The window of a ride to a train or a bus: it ends at the planned pick-up (a later van misses the
 * train Paths planned the margin for), and opens up to {@link TO_TRANSIT_LEAD_MIN} before it. The
 * operator's window around the pick-up (±15 min in the mock) would show a missed train.
 */
export function toTransitWindow(w: { start: string; end: string }, pickup: string): { start: string; end: string } {
  const p = Date.parse(pickup);
  const lead = p - TO_TRANSIT_LEAD_MIN * 60_000;
  const start = Date.parse(w.start) < p ? Math.max(Date.parse(w.start), lead) : lead;
  return { start: new Date(start).toISOString(), end: new Date(Math.min(Date.parse(w.end), p)).toISOString() };
}

/**
 * The window of a planned ride that is not on its way to a train: from the pick-up, no longer than the window Paths
 * showed (10 min), inside the operator's. Paths showed 09:52-10:02, so the basket must not say 09:52-10:07.
 */
export function plannedWindow(w: { start: string; end: string }, pickup: string, minutes: number): { start: string; end: string } {
  const p = Date.parse(pickup);
  const start = Math.max(Date.parse(w.start), Math.min(p, Date.parse(w.end)));
  return { start: new Date(start).toISOString(), end: new Date(Math.min(Date.parse(w.end), start + minutes * 60_000)).toISOString() };
}

/**
 * Whether a pick-up of a ride to a train still catches it (always true for other rides): the operator's drop-off
 * at most {@link DROPOFF_SLACK_MIN} after the one Paths planned (`latestDropoff`; the walk to the platform stays),
 * also at the planned pick-up: a slower operator estimate then leads to the earlier run, not a missed train.
 * Without Paths' plan: {@link CHANGE_MIN} before the train.
 */
export function catchesTransit(s: Pick<Segment, 'toTransit' | 'catchBy' | 'latestDropoff' | 'arrival' | 'requested' | 'departure'>, o: Pick<RideOption, 'arrival' | 'departure'>): boolean {
  if (!s.toTransit) return true;
  if (s.latestDropoff) return Date.parse(o.arrival) <= Date.parse(s.latestDropoff);
  const train = s.catchBy ? Date.parse(s.catchBy) : Date.parse(s.arrival) + TO_TRANSIT_LEAD_MIN * 60_000;
  return Date.parse(o.arrival) <= train - CHANGE_MIN * 60_000;
}

export class ShopError extends Error {
  /** `text`: the key and values of a message with names or amounts in it, for its translations (errorText.ts). */
  constructor(readonly code: string, message: string, readonly status = 400, readonly text?: ErrorText) {
    super(message);
  }
}

export interface ShopDeps {
  store: Store;
  bus: EventBus;
  smapi: SmapiGateway;
  ondemand: OnDemandGateway;
  stripe: StripeGateway;
  mail: Mailer;
  /** Plaza web, for links in e-mails and Stripe return addresses. */
  webUrl: string;
  now?: () => Date;
  /** Hold when a gateway gives no time limit (ms). */
  defaultHoldMs?: number;
  /** The providers' Perrons (their record interface): each traveller's ticket, its live status and link. */
  perrons?: { smapi?: PerronClient; ondemand?: PerronClient };
  /** SwissPass: the signed-in customer's travel cards, checked again before a hold. */
  swisspass?: { cards(c: Customer, basketId?: string): Promise<PassRecord[] | null> };
  /** Plaza's own traveller spaces: its notifications to signed-in customers (order paid, refund owed or paid). */
  alerts?: { write(account: string, a: Omit<Alert, '$type' | 'publisher' | 'createdAt'>): Promise<void> };
  /** Pocket: the people the signed-in customer may book for (companions who agreed, their children), cards read now. */
  pocket?: { people(c: Customer): Promise<{ account: string; via: 'companion' | 'guardian'; firstName: string; lastName: string; birthDate?: string; cards?: PassRecord[]; passes?: { kind: string; number?: string }[] }[]> };
}

const same = (a?: string, b?: string) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
/** The traveller is the signed-in customer (same name and birth date as on their SwissPass). */
export const isSelf = (c: Customer | undefined, t: Pick<Traveller, 'firstName' | 'lastName' | 'birthDate'>) =>
  !!c?.sub && same(c.firstName, t.firstName) && same(c.lastName, t.lastName) && (!c.birthDate || c.birthDate === t.birthDate);

/** The card SwissPass says a customer holds on a day: a valid GA first, else a valid Half Fare, else none. */
export function swissPassCard(cards: PassRecord[], on: Date): { card: Card; pass?: PassRecord } {
  const ok = cards.filter((p) => passValid(p, on));
  const ga = ok.find((p) => p.kind === 'ga');
  if (ga) return { card: 'ga', pass: ga };
  const hf = ok.find((p) => p.kind === 'half-fare');
  return hf ? { card: 'half-fare', pass: hf } : { card: 'none' };
}

/** Random ids: in the public demo the basket id is the only key to its events, e-mails and fault switches at the mocks. */
const id = (prefix: string) => `${prefix}-${randomBytes(10).toString('hex').toUpperCase()}`;
const chf = (c: number) => `CHF ${(c / 100).toFixed(2)}`;
export const total = (b: Basket) => b.segments.reduce((n, s) => n + (s.offer?.price.amount ?? 0), 0);

/** One adult without a card: the price shown before the travellers are known. */
const PREVIEW: Traveller = { id: 'P1', firstName: '', lastName: '', birthDate: '1990-01-01', card: 'none' };

/** Plain words for a segment in the timeline. */
const what = (s: Segment) => (s.kind === 'train' ? 'train' : s.product ? 'SBB pass' : s.kind === 'pass' ? 'pass' : 'ride');
/** A mybuxi pass: one holder, a pass number. An SBB product (s.product) is bought for the whole party. */
const holderPass = (s: Segment) => s.kind === 'pass' && !s.product;
/**
 * A line nothing is left of: its booking refunded, or every ticket given back or cancelled by the operator
 * (paid back or still pending). The order then reads Refunded, or Refund pending while support owes it.
 */
export const segmentEnded = (s: Segment) =>
  s.booking?.status === 'refunded' || (!!s.tickets?.length && s.tickets.every((k) => !!k.refunded || k.status === 'cancelled' || k.status === 'refunded'));
/** The order's status for the customer's list: confirmed orders whose lines all ended read refunded or refund_pending. */
export function customerStatus(b: Basket): string {
  if (b.status !== 'confirmed' || !b.segments.length || !b.segments.every(segmentEnded)) return b.status;
  return b.segments.some((x) => x.tickets?.some((k) => k.refundPending)) ? 'refund_pending' : 'refunded';
}
/** A line as a traveller's notification names it: the trip, or the pass with its number. */
const lineName = (s: Segment) => (s.kind === 'pass' ? `${s.from.name}${s.pass?.number ? ` ${s.pass.number}` : ''}` : `${s.from.name} → ${s.to.name}`);
export const PASS_NAMES: Record<PassProduct, string> = { MYBUXI_WEEK: 'mybuxi Gotthard weekly pass', MYBUXI_MONTH: 'mybuxi Gotthard monthly pass', MYBUXI_10: 'mybuxi Gotthard 10-ride card' };

/** A pass the signed-in customer bought, to show again when booking a ride. */
export interface OwnedPass {
  number: string;
  product: PassProduct;
  kind: PassKind;
  holder?: { firstName: string; lastName: string; birthDate: string };
  validFrom: string;
  validUntil?: string;
  left?: number;
  orderId: string;
}
const KIND_OF: Record<PassProduct, PassKind> = { MYBUXI_WEEK: 'mybuxi-week', MYBUXI_MONTH: 'mybuxi-month', MYBUXI_10: 'mybuxi-10' };

export function shop(d: ShopDeps) {
  const now = () => (d.now ? d.now() : new Date());
  const iso = () => now().toISOString();
  const log = d.bus.log;
  const gw = (s: Segment) => (s.gateway === 'smapi' ? d.smapi : d.ondemand);

  // One change at a time per basket (customer clicks, Stripe webhooks, the hold timer).
  const locks = new Map<string, Promise<unknown>>();
  function locked<T>(basketId: string, fn: () => Promise<T>): Promise<T> {
    const prev = locks.get(basketId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => undefined);
    locks.set(basketId, tail);
    void tail.then(() => {
      if (locks.get(basketId) === tail) locks.delete(basketId);
    });
    return run;
  }

  async function load(basketId: string): Promise<Basket> {
    const b = await d.store.getBasket(basketId);
    if (!b) throw new ShopError('not_found', 'basket not found', 404);
    return b;
  }
  async function save(b: Basket): Promise<Basket> {
    b.updatedAt = iso();
    await d.store.saveBasket(b);
    return b;
  }
  const step = (b: Basket, type: string, summary: string, payload?: unknown, outcome?: string) =>
    log({ source: 'plaza', direction: 'internal', type, summary, basketId: b.id, ...(payload !== undefined ? { payload } : {}), ...(outcome ? { outcome } : {}) });

  /**
   * Plaza's news for the customer, in their own traveller space at Plaza (read by their wallet): signed-in
   * customers only, a guest has no space. The tickets' own news comes from the providers' Perrons.
   */
  async function tell(b: Basket, a: Omit<Alert, '$type' | 'publisher' | 'createdAt'>) {
    const account = b.customer?.sub ? accountOf(b.customer) : undefined;
    if (!account || !d.alerts) return;
    try {
      await d.alerts.write(account, { ...a, subject: { ...(a.subject ?? {}), ...(b.orderNo ? { order: b.orderNo } : {}) }, url: `${d.webUrl}/api/auth/login?${new URLSearchParams({ returnTo: `/order/${b.id}` })}` });
    } catch (e) {
      step(b, 'alert_failed', `notification not kept: ${(e as Error).message}`);
    }
  }
  /** The order in a few words: the trip, or the pass. */
  const orderSummary = (b: Basket) => {
    const first = b.segments[0];
    const last = b.segments.at(-1);
    if (!first || !last) return 'Plaza order';
    if (first.kind === 'pass' && b.segments.length === 1) return first.pass?.product ? PASS_NAMES[first.pass.product] : first.from.name;
    return `${first.from.name} → ${last.to.name}`;
  };
  const personOf = (b: Basket, travellerId?: string) => {
    const t = travellerId ? b.travellers.find((x) => x.id === travellerId) : undefined;
    return t ? { person: { firstName: t.firstName, lastName: t.lastName } } : {};
  };

  /** The admin's rides screen counts searches without an offer by reason. */
  const reasonOf = (problem: string) =>
    /full|seat|no pick-up/i.test(problem) ? 'no_seat' : /hour|service|closed/i.test(problem) ? 'outside_service_hours' : /notice|too (late|soon)|advance/i.test(problem) ? 'min_notice' : 'other';

  const editable = (b: Basket) => {
    if (b.status !== 'open' && b.status !== 'held') throw new ShopError('locked', 'basket can no longer be changed', 409);
  };

  /**
   * Finds the gateway's pick-up nearest to the asked time and puts it on the segment. The operator
   * proposes the asked time when a van has room, else its next free runs. A ride to a train must
   * still catch it: when the van is full then, an earlier pick-up is asked for, and without one the
   * ride is refused (seatNote says why, the customer picks another connection in Paths).
   */
  async function matchRide(b: Basket, s: Segment): Promise<void> {
    const at = s.requested ?? s.departure;
    const party = b.travellers.length ? b.travellers : s.seats ?? 1;
    const asked = Date.parse(at);
    const options = (await d.ondemand.rides(b.id, s.from, s.to, at, party)).filter((o) => o.fits);
    // The pick-up nearest to the one planned, not the window that starts nearest: a window opens
    // before its pick-up, so that would pick a later ride (Göschenen 09:52 → the 10:04 run).
    const nearest = (list: RideOption[]) => [...list].sort((x, y) => Math.abs(Date.parse(x.departure) - asked) - Math.abs(Date.parse(y.departure) - asked))[0];
    const shifted = (o: RideOption) => Date.parse(o.departure) - asked >= 60_000;
    delete s.seatNote;
    if (s.toTransit) {
      const inTime = (o: RideOption) => catchesTransit(s, o);
      let best = nearest(options.filter(inTime));
      if (!best) {
        const before = (await d.ondemand.rides(b.id, s.from, s.to, new Date(asked - EARLIER_MIN * 60_000).toISOString(), party)).filter((o) => o.fits && inTime(o) && Date.parse(o.departure) < asked);
        best = before.sort((x, y) => Date.parse(y.departure) - Date.parse(x.departure))[0];
        // At the time asked a van was free but drives longer than Paths planned: not a full van.
        const slower = options.some((o) => !shifted(o) && Date.parse(o.departure) >= asked - 60_000);
        if (best) s.seatNote = { kind: slower ? 'slower' : 'earlier', asked: at };
      }
      if (!best) {
        // Nothing proposed at all (too late to book, outside hours or the zone): not a question of seats.
        const next = options[0]?.departure;
        if (!next) throw new NoOffer('no pick-up', 'no pick-up near that time');
        s.seatNote = { kind: 'full', asked: at, next };
        throw new NoOffer(`van full at ${hm(at)}`, `the next free pick-up (${hm(next)}) misses the connection`);
      }
      applyRide(s, best);
      return;
    }
    const best = nearest(options);
    if (!best) throw new NoOffer('no pick-up', 'no pick-up near that time');
    if (shifted(best) && s.requested) s.seatNote = { kind: 'later', asked: at };
    applyRide(s, best);
  }
  function applyRide(s: Segment, r: RideOption) {
    s.tripId = r.tripId;
    s.window = s.toTransit ? toTransitWindow(r.window, r.departure) : s.plannedWindowMin ? plannedWindow(r.window, r.departure, s.plannedWindowMin) : r.window;
    s.departure = r.departure;
    s.arrival = r.arrival;
    s.from = { ...s.from, ...r.from, name: s.from.name || r.from.name };
    s.to = { ...s.to, ...r.to, name: s.to.name || r.to.name };
    if (r.service) s.service = r.service;
    s.rides = [{ line: r.service ?? s.rides[0]?.line ?? 'on demand', operator: 'mybuxi', from: s.from.name, to: s.to.name, departure: r.departure, arrival: r.arrival }];
  }

  /** The party Paths announced, as placeholder travellers for a price preview (age stands for the kind). */
  const previewParty = (b: Basket): Traveller[] =>
    b.party?.length
      ? b.party.map((p, i) => ({ ...PREVIEW, id: `P${i + 1}`, card: p.card, birthDate: `${new Date(b.segments[0]?.departure ?? iso()).getUTCFullYear() - 1 - (p.age ?? (p.kind === 'adult' ? 35 : p.kind === 'child' ? 10 : 3))}-01-01` }))
      : [PREVIEW];

  /** Offers for every segment with the basket's travellers (or the announced party, or one adult, for a preview). */
  async function price(b: Basket): Promise<void> {
    const ts = b.travellers.length ? b.travellers : previewParty(b);
    for (const s of b.segments) {
      delete s.problem;
      try {
        if (s.kind === 'ondemand' && !s.tripId) await matchRide(b, s);
        try {
          s.offer = await gw(s).offer(b.id, s, ts);
        } catch (e) {
          // The run picked for fewer people (the preview, or before travellers were added) has no room for them all:
          // ask the operator again for the whole party.
          if (s.kind !== 'ondemand' || !(e instanceof NoOffer) || e.reason !== 'ride full' || !s.requested) throw e;
          delete s.tripId;
          await matchRide(b, s);
          s.offer = await gw(s).offer(b.id, s, ts);
        }
      } catch (e) {
        delete s.offer;
        s.problem = e instanceof NoOffer ? e.reason : problemText(e);
      }
    }
    const missing = b.segments.filter((s) => !s.offer);
    for (const s of b.segments) {
      const validity = s.kind === 'pass' ? (s.pass ?? s.product) : undefined;
      if (validity && s.offer?.valid) {
        validity.validFrom = s.offer.valid.from;
        validity.validUntil = s.offer.valid.until;
        s.departure = s.offer.valid.from;
        s.arrival = s.offer.valid.until;
      }
      // What each traveller's pass or card did, in the timeline (the shop shows it beside the price).
      const shown = Object.entries(s.offer?.refused ?? {}).map(([tid, why]) => `${tid}: ${why}`).concat(Object.entries(s.offer?.applied ?? {}).map(([tid, x]) => `${tid}: ${x.replace(/^mybuxi ride, /, '')}`));
      if (shown.length) step(b, 'pass_checked', `mybuxi read the passes and cards: ${shown.join('; ')}`, { applied: s.offer?.applied ?? {}, refused: s.offer?.refused ?? {} });
    }
    if (!missing.length) step(b, 'offers_priced', `priced ${chf(total(b))} for ${ts === b.travellers ? `${ts.length} traveller(s)` : `${ts.length} traveller(s) (preview)`}`, { total: total(b), travellers: ts.length });
    else step(b, 'offers_priced', `no offer for ${missing.map((s) => `the ${what(s)} (${s.problem})`).join(', ')}`, { reason: reasonOf(missing[0]!.problem ?? ''), gateway: missing[0]!.gateway, detail: missing[0]!.problem }, 'no_offer');
  }

  async function releaseAll(b: Basket, why: string): Promise<void> {
    for (const s of b.segments) {
      if (s.booking?.status !== 'held') continue;
      try {
        await gw(s).release(b.id, s.booking.id);
      } catch (e) {
        log({ source: 'plaza', direction: 'internal', type: 'release_failed', summary: `could not release ${s.gateway} booking: ${problemText(e)}`, basketId: b.id });
      }
      s.booking.status = 'released';
    }
    delete b.holdUntil;
    step(b, 'hold_released', `hold released (${why})`);
  }

  function holdEnd(b: Basket): string {
    const limits = b.segments.map((s) => s.booking?.holdUntil).filter((x): x is string => !!x).sort();
    return limits[0] ?? new Date(now().getTime() + (d.defaultHoldMs ?? 15 * 60_000)).toISOString();
  }

  /** Traveller accounts the provider's Perron files the tickets under: the signed-in purchaser, and the traveller who is them. */
  function accountsOf(b: Basket): { purchaser?: string; travellers?: Record<string, string> } {
    const a = b.customer?.sub ? accountOf(b.customer) : undefined;
    if (!a) return {};
    const named: [string, string][] = [
      ...b.travellers.filter((t) => isSelf(b.customer, t)).map((t): [string, string] => [t.id, a]),
      // People from the booker's Pocket travel under their own account.
      ...b.travellers.filter((t) => t.pocket && !isSelf(b.customer, t)).map((t): [string, string] => [t.id, t.pocket!.account]),
    ];
    return { purchaser: a, ...(named.length ? { travellers: Object.fromEntries(named) } : {}) };
  }

  /**
   * Travellers taken from the booker's Pocket: checked against who still lets them book, named as their profile
   * says, with the card SwissPass holds now when they share their cards, and their own mybuxi pass marked as theirs.
   * Returns the travellers whose card changed, and those whose pass from Pocket is no longer shared (dropped).
   */
  async function pocketPeople(b: Basket): Promise<{ cards: Traveller[]; passes: Traveller[] }> {
    const ts = b.travellers.filter((t) => t.pocket);
    const dropped: Traveller[] = [];
    if (!ts.length) return { cards: [], passes: dropped };
    const c = b.customer;
    const people = c?.sub && d.pocket ? await d.pocket.people(c).catch(() => null) : [];
    if (people === null) {
      step(b, 'pocket_unchecked', 'Pocket did not answer; the travellers stay as typed');
      return { cards: [], passes: dropped };
    }
    const on = new Date(b.segments[0]?.departure ?? iso());
    const changed: Traveller[] = [];
    for (const t of ts) {
      const p = people.find((x) => x.account === t.pocket!.account);
      if (!p) {
        // No longer shared: a typed traveller again; a card read from their SwissPass no longer counts as read.
        if (t.cardFrom) changed.push(t);
        if (t.pass?.fromPocket) {
          delete t.pass;
          dropped.push(t);
        }
        delete t.pocket;
        delete t.cardFrom;
        continue;
      }
      // Their pass as Pocket lists it now (active, valid): marked theirs; one no longer listed is dropped.
      if (t.pass && p.passes?.some((x) => x.number === t.pass!.number && x.kind === t.pass!.kind)) t.pass.fromPocket = true;
      else if (t.pass?.fromPocket) {
        delete t.pass;
        dropped.push(t);
      }
      t.pocket = { account: p.account, via: p.via };
      t.firstName = p.firstName;
      t.lastName = p.lastName;
      if (p.birthDate) t.birthDate = p.birthDate;
      if (p.cards) {
        const { card, pass } = swissPassCard(p.cards, on);
        if (t.card !== card) changed.push(t);
        t.card = card;
        if (pass) t.cardFrom = { issuer: 'swisspass', ...(pass.number ? { number: pass.number } : {}), ...(pass.validUntil ? { validUntil: pass.validUntil } : {}) };
        else delete t.cardFrom;
      } else delete t.cardFrom;
    }
    return { cards: changed, passes: dropped };
  }

  async function book(b: Basket, s: Segment): Promise<void> {
    s.booking = await gw(s).book(b.id, s, b.travellers, purchaser(b), b.extended ?? 0, accountsOf(b));
  }

  async function confirmOne(b: Basket, s: Segment): Promise<void> {
    if (!s.booking) throw new Error('not booked');
    let tickets;
    try {
      tickets = await gw(s).confirm(b.id, s.booking, b.lang);
    } catch (e) {
      // A timeout may still have confirmed: read the booking before giving up.
      step(b, 'confirm_retry', `${s.gateway} confirmation did not answer (${problemText(e)}), reading the booking again`);
      tickets = await gw(s).ticketsOf(b.id, s.booking);
      if (!tickets.length) throw e;
    }
    if (!tickets.length) throw new Error('no fulfillment');
    s.tickets = tickets;
    s.booking.status = 'confirmed';
    // A pass: the ticket's control number is the pass number the holder gives when booking a ride.
    if (s.kind === 'pass' && s.pass && tickets[0]?.controlNumber) s.pass.number = tickets[0].controlNumber;
    step(b, 'booking_confirmed', `${what(s)} confirmed, ${tickets.length} ticket(s)${holderPass(s) ? `, pass number ${s.pass?.number ?? '?'}` : ', one per traveller'}`, { tickets: tickets.map((x) => ({ fulfillmentId: x.fulfillmentId, passengerRef: x.passengerRef, controlNumber: x.controlNumber })) });
    await syncTickets(b, s);
  }

  async function paid(b: Basket, paymentIntent: string | undefined): Promise<void> {
    if (b.status === 'confirmed' || b.status === 'failed' || b.status === 'refunded') return;
    if (!b.payment) throw new ShopError('no_payment', 'no payment');
    // A payment that completes after its page was closed (hold lapsed or extended): the bookings may be gone.
    // Try to confirm anyway; whatever fails is undone and refunded below.
    const late = b.payment.status === 'expired' || (b.status !== 'paying' && b.status !== 'held');
    if (late) step(b, 'payment_late', `payment arrived after the payment page was closed (basket ${b.status})`);
    b.payment.status = 'paid';
    if (paymentIntent) b.payment.paymentIntent = paymentIntent;
    b.orderNo ??= await d.store.nextOrderNo(now().getUTCFullYear());
    step(b, 'payment_succeeded', `payment received ${chf(b.payment.amount.amount)}, order ${b.orderNo}`);
    const failed: string[] = [];
    for (const s of b.segments) {
      if (s.booking?.status !== 'held' && s.booking?.status !== 'confirmed') {
        failed.push(`${s.gateway}: hold no longer there`);
        step(b, 'confirm_failed', `${what(s)} not confirmed: the hold was released`);
        break;
      }
      if (s.booking.status === 'confirmed' && s.tickets?.length) continue;
      try {
        await confirmOne(b, s);
      } catch (e) {
        failed.push(`${s.gateway}: ${problemText(e)}`);
        step(b, 'confirm_failed', `${what(s)} not confirmed: ${problemText(e)}`);
        break;
      }
    }
    if (!failed.length) {
      b.status = 'confirmed';
      delete b.holdUntil;
      await save(b);
      await d.store.saveCompanions(b);
      await save(b);
      await sendTickets(b);
      await tell(b, { kind: 'order_paid', summary: orderSummary(b), amount: b.payment.amount, ...(b.segments[0]?.departure ? { departure: b.segments[0].departure } : {}), text: `Order ${b.orderNo} paid: ${b.segments.reduce((n, x) => n + (x.tickets?.length ?? 0), 0)} ticket(s)` });
      return;
    }
    // Undo: cancel what was confirmed, release the rest, refund everything.
    for (const s of b.segments) {
      if (s.booking?.status === 'confirmed' && s.tickets?.length) {
        try {
          const o = await gw(s).refundOffer(b.id, s.booking.id, s.tickets.map((x) => x.fulfillmentId));
          await gw(s).acceptRefund(b.id, s.booking.id, o.offerId);
          s.booking.status = 'refunded';
        } catch (e) {
          step(b, 'undo_failed', `could not cancel the ${s.gateway} ticket: ${problemText(e)}`);
        }
      }
    }
    await releaseAll(b, 'booking failed after payment');
    // Saved before the refund: a failing refund must not leave the basket "paying" (a webhook retry would confirm again).
    b.status = 'failed';
    await save(b);
    if (b.payment.paymentIntent) {
      try {
        const r = await d.stripe.refund(b.id, b.payment.paymentIntent, b.payment.amount.amount, `${b.id}-${b.payment.sessionId}-undo`);
        b.payment.refunded = b.payment.amount.amount;
        b.payment.status = 'refunded';
        step(b, 'refunded', `refunded ${chf(b.payment.amount.amount)} in full (${r.id})`);
        await tell(b, { kind: 'order_failed', summary: orderSummary(b), amount: b.payment.amount, reason: 'booking_failed', text: `Booking failed, ${chf(b.payment.amount.amount)} paid back in full` });
      } catch (e) {
        b.payment.status = 'refund-failed';
        step(b, 'refund_failed', `refund of ${chf(b.payment.amount.amount)} failed: ${problemText(e)}; support must refund by hand`, { amount: b.payment.amount.amount, paymentIntent: b.payment.paymentIntent }, 'error');
      }
    }
    await save(b);
    if (b.customer?.email) {
      await d.mail({ ...failedMail(b, d.webUrl), to: b.customer.email, basketId: b.id });
      log({ source: 'mail', direction: 'outbound', type: 'mail_sent', summary: `e-mail "booking failed, refunded" to the customer`, basketId: b.id });
    }
  }

  async function sendTickets(b: Basket): Promise<void> {
    if (!b.customer?.email) return;
    // Tickets given as a download link (the mocks, most gateways): fetched now and attached, one PDF per traveller.
    const attachments: { filename: string; content: Buffer; contentType: string }[] = [];
    for (const [i, s] of b.segments.entries()) {
      for (const [j, k] of (s.tickets ?? []).entries()) {
        const doc = k.documents.find((x) => isPdf(x.format));
        if (!doc) continue;
        try {
          const content = doc.content ? Buffer.from(doc.content, 'base64') : doc.downloadLink ? Buffer.from((await gw(s).document(b.id, doc.downloadLink)).body) : null;
          if (content) attachments.push({ filename: `plaza-${b.orderNo}-${i + 1}-${j + 1}.pdf`, content, contentType: 'application/pdf' });
        } catch (e) {
          step(b, 'ticket_fetch_failed', `ticket PDF not attached: ${problemText(e)}`);
        }
      }
    }
    try {
      await d.mail({ ...orderMail(b, d.webUrl), ...(attachments.length ? { attachments } : {}), to: b.customer.email, basketId: b.id });
      step(b, 'tickets_sent', `tickets e-mailed to the customer`);
    } catch (e) {
      step(b, 'mail_failed', `tickets e-mail not sent: ${problemText(e)}`);
    }
  }

  /** One traveller's share of a segment: the offer's per-passenger prices, else an equal split of the price. */
  function shareOf(s: Segment, travellerId: string): number {
    const per = s.offer?.perTraveller?.[travellerId];
    if (typeof per === 'number') return per;
    // Rounded like Plaza Admin's equal split.
    return Math.round((s.offer?.price.amount ?? 0) / Math.max(1, s.tickets?.length ?? 1));
  }

  async function claimOrRefuse(b: Basket, claims: RefundClaim[], offer?: TravellerRefund): Promise<void> {
    try {
      await d.store.claimRefunds(b.id, claims);
    } catch (e) {
      if (!(e instanceof RefundRefused)) throw e;
      step(b, 'refund_refused', `refund refused: ${e.message}`, { claims: claims.map((c) => ({ segment: c.segId, amount: c.amount, max: c.max })) }, 'refused');
      if (offer) b.travellerRefunds = (b.travellerRefunds ?? []).filter((r) => r !== offer);
      await save(b);
      throw new ShopError(e.code, e.message, 409);
    }
  }

  type Payout = { amount: Money; status: 'offered' | 'confirmed'; stripeRefundId?: string };
  /** A confirmed refund whose money has not reached the card (Stripe failed): support or a retry must pay it. */
  const owes = (r: Payout) => r.status === 'confirmed' && r.amount.amount > 0 && !r.stripeRefundId;
  const payKey = (b: Basket, s: Segment) => `${b.id}-${s.id}-${s.refund!.offerId}-refund`;
  const travellerKey = (b: Basket, r: TravellerRefund) => `${b.id}-${r.travellerId}-${r.parts.map((p) => p.offerId).join('-')}`;

  /** Money back through Stripe, with a key that a retry reuses. Returns false when Stripe failed. */
  /** Money can go back to the card (a Stripe payment), or nothing is owed (a basket booked for CHF 0 with passes). */
  const canPayBack = (b: Basket, amount: number) => !!b.payment && (amount <= 0 || !!b.payment.paymentIntent);

  async function payBack(b: Basket, r: Payout, key: string, what: string): Promise<boolean> {
    const p = b.payment!;
    if (r.amount.amount <= 0) {
      step(b, 'refunded', `${what} cancelled, nothing to pay back`);
      return true;
    }
    try {
      const x = await d.stripe.refund(b.id, p.paymentIntent!, r.amount.amount, key);
      r.stripeRefundId = x.id;
      p.refunded = (p.refunded ?? 0) + r.amount.amount;
      step(b, 'refunded', `refunded ${chf(r.amount.amount)} for ${what} (${x.id})`);
      return true;
    } catch (e) {
      step(b, 'refund_failed', `refund of ${chf(r.amount.amount)} for ${what} failed: ${problemText(e)}; the customer can try again, else support pays it back by hand`, { amount: r.amount.amount, paymentIntent: p.paymentIntent }, 'error');
      return false;
    }
  }

  /** After the gateways confirmed: pay, settle, save, e-mail. A failed payment is an error the customer sees. */
  async function finishPayBack(b: Basket, r: Payout, key: string, what: string, mailWhat: string, problems: string[] = []): Promise<Basket> {
    const ok = await payBack(b, r, key, what);
    settle(b);
    await save(b);
    if (!ok) throw new ShopError('refund_pending', `The tickets are cancelled, but the refund of ${chf(r.amount.amount)} to your card did not go through. Try again in a moment; otherwise Plaza support pays it back.`, 502, { key: 'refund_pending', values: { amount: chf(r.amount.amount) } });
    if (r.amount.amount > 0) {
      // The three kinds of refund: a whole segment (s.refund), one traveller's tickets, an operator-cancelled ticket.
      const x = r as Payout & { travellerId?: string; fulfillmentId?: string };
      const seg = b.segments.find((g) => g.refund === r) ?? (x.fulfillmentId ? b.segments.find((g) => g.tickets?.some((k) => k.fulfillmentId === x.fulfillmentId)) : undefined);
      await tell(b, { kind: 'refund_paid', summary: seg ? lineName(seg) : orderSummary(b), amount: r.amount, ...personOf(b, x.travellerId), ...(x.fulfillmentId ? { subject: { ticket: x.fulfillmentId } } : {}), text: `${chf(r.amount.amount)} paid back to your card` });
    }
    await refundMail(b, r.amount.amount, mailWhat, problems);
    return b;
  }

  async function retryPayBack(b: Basket, r: Payout, key: string, what: string, mailWhat: string): Promise<Basket> {
    step(b, 'refund_retry', `refund of ${chf(r.amount.amount)} for ${what} tried again`);
    return finishPayBack(b, r, key, what, mailWhat);
  }

  /** Payment and basket status after a refund: refund-failed while any refund still owes money. */
  function settle(b: Basket) {
    const all = b.segments.every(segmentEnded) && !b.segments.some((x) => x.tickets?.some((k) => k.refundPending));
    const owed = b.segments.some((x) => x.refund && owes(x.refund)) || (b.travellerRefunds ?? []).some(owes) || (b.operatorRefunds ?? []).some(owes);
    if (b.payment) b.payment.status = owed ? 'refund-failed' : all ? 'refunded' : 'partly-refunded';
    if (all) b.status = 'refunded';
  }

  async function refundMail(b: Basket, amount: number, what: string, problems: string[] = []) {
    if (!b.customer?.email) return;
    const rest = b.status === 'refunded' ? '' : ' The other tickets stay valid.';
    const not = problems.length ? ` Not refunded: ${problems.join('; ')}.` : '';
    const lead = amount > 0 ? `We refunded ${chf(amount)} to your card for ${what}.` : `We cancelled the tickets for ${what}. They were free, so there is nothing to pay back.`;
    const leadHtml = amount > 0 ? `We refunded <b>${chf(amount)}</b> to your card for ${what}.` : lead;
    await d.mail({
      to: b.customer.email,
      subject: amount > 0 ? `Plaza ${b.orderNo}: refund ${chf(amount)}` : `Plaza ${b.orderNo}: tickets cancelled`,
      text: `${lead}${rest}${not}`,
      html: `<p>${leadHtml}${rest}${not}</p>`,
      basketId: b.id,
    });
    log({ source: 'mail', direction: 'outbound', type: 'mail_sent', summary: 'refund e-mail to the customer', basketId: b.id });
  }

  function newBasket(source: Basket['source'], lang: Lang, customer?: Customer): Basket {
    const t = iso();
    return {
      id: id('B'),
      token: randomBytes(18).toString('base64url'),
      status: 'open',
      source,
      lang,
      createdAt: t,
      updatedAt: t,
      segments: [],
      travellers: [],
      ...(customer ? { customer } : {}),
    };
  }

  function travellerFromCustomer(c: Customer): Traveller[] {
    if (!c.birthDate) return [];
    const t: Traveller = { id: 'T1', firstName: c.firstName, lastName: c.lastName, birthDate: c.birthDate, card: 'none' };
    ownCards({ customer: c, travellers: [t], segments: [] } as unknown as Basket);
    return [t];
  }

  /**
   * The signed-in customer's own traveller line takes the card SwissPass says they hold (it is not typed).
   * Without cards shared by SwissPass (cards undefined) the typed card stays. Returns the travellers whose card changed.
   */
  function ownCards(b: Basket): Traveller[] {
    const c = b.customer;
    if (!c?.sub || !c.cards) return [];
    const on = new Date(b.segments[0]?.departure ?? iso());
    const changed: Traveller[] = [];
    for (const t of b.travellers) {
      if (!isSelf(c, t)) continue;
      const { card, pass } = swissPassCard(c.cards, on);
      if (t.card !== card) changed.push(t);
      t.card = card;
      if (pass) t.cardFrom = { issuer: 'swisspass', ...(pass.number ? { number: pass.number } : {}), ...(pass.validUntil ? { validUntil: pass.validUntil } : {}) };
      else delete t.cardFrom;
    }
    return changed;
  }

  /** Live check before a hold: the cards SwissPass holds now. A card cancelled meanwhile changes the price. */
  async function checkCards(b: Basket): Promise<Traveller[]> {
    const c = b.customer;
    if (!c?.sub || !c.cards || !d.swisspass || !b.travellers.some((t) => isSelf(c, t))) return [];
    let fresh: PassRecord[] | null;
    try {
      fresh = await d.swisspass.cards(c, b.id);
    } catch (e) {
      step(b, 'cards_unchecked', `SwissPass did not answer the card check (${problemText(e)}); the cards read at sign-in count`);
      return [];
    }
    if (!fresh) return [];
    c.cards = fresh;
    const changed = ownCards(b);
    if (changed.length) step(b, 'card_changed', `SwissPass: ${changed.map((t) => `${t.firstName}'s card is now ${t.card === 'none' ? 'none' : t.card}`).join(', ')}`, { cards: fresh.map((p) => ({ kind: p.kind, status: p.status })) });
    return changed;
  }

  const perronOf = (s: Segment) => (s.gateway === 'smapi' ? d.perrons?.smapi : d.perrons?.ondemand);
  const providerName = (s: Segment) => (s.gateway === 'smapi' ? 'SBB' : 'mybuxi');

  /**
   * A ticket as the provider's Perron keeps it now: live status, who cancelled and why, the traveller's link.
   * An operator cancel puts what the traveller paid in refund pending (no fee). Returns true when it is new.
   */
  function applyRecord(s: Segment, k: SegmentTicket, r: TicketRecord): boolean {
    if (r.link) k.link = r.link;
    const v = r.value;
    const was = k.status;
    k.status = v.status;
    k.statusAt = v.statusChangedAt;
    if (v.cancelReason) k.cancelReason = v.cancelReason;
    if (v.cancelledBy) k.cancelledBy = v.cancelledBy;
    const fresh = v.status === 'cancelled' && v.cancelledBy === 'operator' && was !== 'cancelled' && !k.refunded;
    if (fresh) {
      const owed = k.passengerRef ? shareOf(s, k.passengerRef) : s.offer?.price.amount ?? 0;
      k.refundPending = { amount: owed, currency: 'CHF' };
    }
    return fresh;
  }

  /** After the tickets are issued: each one's record at the Perron (link and status). A missing Perron changes nothing. */
  async function syncTickets(b: Basket, s: Segment): Promise<void> {
    const p = perronOf(s);
    if (!p || !s.booking || !s.tickets?.length) return;
    try {
      const recs = await p.tickets(s.booking.id);
      for (const k of s.tickets) {
        const r = recs.find((x) => x.value.fulfillmentId === k.fulfillmentId);
        if (r) applyRecord(s, k, r);
      }
      step(b, 'tickets_synced', `${providerName(s)} Perron keeps ${recs.length} ticket(s), one per traveller, each with its own link`);
    } catch (e) {
      step(b, 'tickets_not_synced', `${providerName(s)} Perron not reached (${problemText(e)}); the tickets show without their own links`);
    }
  }

  return {
    load,
    total,
    events: (basketId: string) => d.store.events(basketId),
    companions: (c: Customer) => d.store.companions(c),

    async fromPaths(payload: string, lang: Lang, customer?: Customer): Promise<Basket> {
      const p = decodePayload(payload);
      const b = newBasket('paths', lang, customer);
      b.pathsPayload = payload;
      b.segments = segmentsOf(p);
      const cardOf = (c?: string) => (c === 'half' ? 'half-fare' : c === 'ga' ? 'ga' : c === 'junior' ? 'junior' : 'none') as Traveller['card'];
      const party = (p.travellers ?? []).filter((x) => ['adult', 'child', 'infant'].includes(x.kind)).slice(0, 9);
      // Paths sends {kind:'child', age}; the Paths widget sends kind adult|child|infant and a card.
      if (party.length) b.party = party.map((x) => ({ kind: x.kind === 'child' && typeof x.age === 'number' && x.age < 6 ? 'infant' : x.kind, ...(typeof x.age === 'number' ? { age: Math.max(0, Math.min(17, Math.floor(x.age))) } : {}), card: cardOf(x.card) }));
      // Paths prices trains for one adult with a Half Fare travelcard: the basket opens at that price, with that card on
      // the first traveller line (the customer changes it). A party from the widget carries its own cards.
      else if (!customer && b.segments.some((s) => s.kind === 'train')) b.party = [{ kind: 'adult', card: 'half-fare' }];
      for (const s of b.segments) if (s.kind === 'ondemand') s.seats = Math.max(1, party.length);
      if (customer && !party.length) b.travellers = travellerFromCustomer(customer);
      step(b, 'basket_created', `basket from a Paths link: ${p.from.name} → ${p.to.name}, ${b.segments.map((s) => (s.kind === 'train' ? 'train' : 'ride')).join(' + ')}`);
      await save(b);
      return locked(b.id, async () => {
        await price(b);
        return save(b);
      });
    },

    /** Catalogue: pick-ups around a time, before any basket. */
    /** The pick-ups near a time; the places keep the names the customer picked (the gateway names its own stops). */
    async rides(basketId: string | undefined, from: Place, to: Place, at: string, seats: number | Traveller[]) {
      const options = await d.ondemand.rides(basketId ?? 'catalogue', from, to, at, seats);
      return options.map((o) => ({ ...o, from: { ...o.from, name: from.name }, to: { ...o.to, name: to.name } }));
    },

    /** Catalogue: a basket with one ride (or the ride added to an open basket). */
    async addRide(input: { basketId?: string; option: RideOption; seats: number; extras?: string[]; zone?: string; lang: Lang; customer?: Customer }): Promise<Basket> {
      let b: Basket;
      if (input.basketId) {
        b = await load(input.basketId);
        editable(b);
        if (b.segments.some((s) => s.kind === 'pass')) throw new ShopError('pass_basket', 'a pass is paid on its own; book the ride after it', 409);
      } else {
        b = newBasket('catalogue', input.lang, input.customer);
        // One seat: the signed-in customer is the traveller. More seats: a preview party (below), the customer first.
        if (input.customer && input.seats <= 1) b.travellers = travellerFromCustomer(input.customer);
        step(b, 'basket_created', 'basket from the catalogue');
      }
      return locked(b.id, async () => {
        const s: Segment = {
          id: `S${b.segments.length + 1}`,
          kind: 'ondemand',
          gateway: 'ondemand',
          from: input.option.from,
          to: input.option.to,
          departure: input.option.departure,
          arrival: input.option.arrival,
          requested: input.option.window.start,
          rides: [],
          seats: input.seats,
          ...(input.zone ? { zone: input.zone } : {}),
          ...(input.extras?.length ? { extras: input.extras } : {}),
        };
        applyRide(s, input.option);
        b.segments.push(s);
        // Seats picked before anyone is named: price (and show) one adult per seat until the travellers are set.
        if (!b.travellers.length && !b.party?.length && input.seats > 1) {
          const own = input.customer ? travellerFromCustomer(input.customer)[0]?.card : undefined;
          b.party = Array.from({ length: Math.min(9, input.seats) }, (_, i) => ({ kind: 'adult' as const, card: i === 0 && own ? own : ('none' as const) }));
        }
        if (b.status === 'held') await releaseAll(b, 'basket changed');
        b.status = 'open';
        await price(b);
        return save(b);
      });
    },

    removeSegment: (basketId: string, segId: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        editable(b);
        if (b.status === 'held') await releaseAll(b, 'basket changed');
        b.status = 'open';
        b.segments = b.segments.filter((s) => s.id !== segId);
        step(b, 'segment_removed', `segment ${segId} removed`);
        return save(b);
      }),

    /** A new pick-up for a ride segment (the gateway's proposals, ±15 min). */
    changeRide: (basketId: string, segId: string, option: RideOption) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        editable(b);
        const s = b.segments.find((x) => x.id === segId && x.kind === 'ondemand');
        if (!s) throw new ShopError('not_found', 'no such ride', 404);
        if (b.status === 'held') await releaseAll(b, 'pick-up changed');
        b.status = 'open';
        if (!catchesTransit(s, option)) throw new ShopError('misses_connection', 'this pick-up arrives too late for the train', 409);
        applyRide(s, option);
        delete s.seatNote;
        step(b, 'ride_changed', `pick-up changed to ${hm(option.window.start)}–${hm(option.window.end)}`);
        await price(b);
        return save(b);
      }),

    setTravellers: (basketId: string, travellers: Traveller[], contact?: Partial<Customer>) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        editable(b);
        if (!travellers.length) throw new ShopError('no_travellers', 'add at least one traveller');
        const day = b.segments[0]?.departure ?? iso();
        for (const t of travellers) {
          if (!t.firstName.trim() || !t.lastName.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(t.birthDate)) throw new ShopError('traveller', 'every traveller needs a name and a date of birth');
          if (!['none', 'half-fare', 'ga', 'junior'].includes(t.card)) throw new ShopError('card', 'unknown travel card');
          if (t.pass) {
            if (!PASS_KINDS.includes(t.pass.kind)) throw new ShopError('pass', 'unknown pass or card');
            if (!/^[A-Za-z0-9-]{4,24}$/.test(String(t.pass.number ?? '').trim())) throw new ShopError('pass_number', `enter the number of ${t.firstName || 'the traveller'}'s pass or card`, 400, t.firstName ? { key: 'pass_number', values: { name: t.firstName } } : { key: 'pass_number_anon' });
          }
          // Junior travelcard: children 6-15, travelling with a parent (someone 16 or older with a ticket).
          if (t.card === 'junior' && ageOn(t.birthDate, day) >= 16) throw new ShopError('junior_age', 'the Junior travelcard is for children aged 6 to 15');
        }
        if (travellers.some((t) => t.card === 'junior') && !travellers.some((t) => ageOn(t.birthDate, day) >= 16)) throw new ShopError('junior_alone', 'a child with a Junior travelcard travels with someone aged 16 or older');
        if (contact && contact.email !== undefined) {
          const email = contact.email.trim();
          if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ShopError('email', 'enter a valid e-mail');
        }
        const forPass = b.segments.some(holderPass);
        // A basket that buys a pass (mybuxi or SBB) has no ride: passes shown for rides are dropped.
        const noRide = b.segments.some((s) => s.kind === 'pass');
        if (forPass && travellers.length !== 1) throw new ShopError('pass_holder', 'a pass is for one person: give only the holder');
        const next = travellers.map((t, i): Traveller => {
          const { pass, ...rest } = t;
          // A pass is shown on rides only; a basket that buys a pass has none.
          const shown = pass && !noRide ? { pass: { kind: pass.kind, number: String(pass.number).trim().toUpperCase() } } : {};
          // Read from an issuer only by the server (own SwissPass, a Pocket person): never as the browser sends it.
          const { cardFrom: _cf, pocket, ...plain } = rest;
          const fromPocket = pocket && typeof pocket.account === 'string' ? { pocket: { account: pocket.account, via: pocket.via === 'guardian' ? 'guardian' as const : 'companion' as const } } : {};
          return { ...plain, id: `T${i + 1}`, firstName: t.firstName.trim(), lastName: t.lastName.trim(), ...shown, ...fromPocket };
        });
        const key = (ts: Traveller[]) => JSON.stringify(ts.map((t) => [t.firstName, t.lastName, t.birthDate, t.card, t.pass?.kind ?? '', t.pass?.number ?? '', t.pocket?.account ?? '']));
        // Same party, offers in hand (only the contact came with it): no new prices, the hold stays.
        const same = key(next) === key(b.travellers) && b.segments.every((s) => s.offer);
        if (same && !contact?.email) return b;
        if (b.status === 'held' && !same) await releaseAll(b, 'travellers changed');
        if (!same) b.status = 'open';
        const before = new Map(b.travellers.map((t) => [t.id, t.cardFrom]));
        // A pass marked as a Pocket person's own stays marked while the line keeps the same person and number.
        const wasPocket = new Map(b.travellers.filter((t) => t.pass?.fromPocket && t.pocket).map((t) => [t.id, `${t.pocket!.account} ${t.pass!.number}`]));
        for (const t of next) if (t.pass && t.pocket && wasPocket.get(t.id) === `${t.pocket.account} ${t.pass.number}`) t.pass.fromPocket = true;
        b.travellers = next;
        // Keep what the server read before for unchanged lines (own card, a Pocket person's card).
        for (const t of b.travellers) if (!t.cardFrom && before.get(t.id) && isSelf(b.customer, t)) t.cardFrom = before.get(t.id);
        // The signed-in customer's own line: the card SwissPass holds, whatever was typed. Pocket people: theirs.
        const own = ownCards(b);
        const theirs = await pocketPeople(b);
        const fixed = own.length > 0 || theirs.cards.length > 0 || theirs.passes.length > 0;
        if (fixed && same && b.status === 'held') await releaseAll(b, 'travel card from SwissPass');
        for (const s of b.segments) if (s.kind === 'ondemand') s.seats = b.travellers.length;
        // The booker (OSDM purchaser, who may not travel): SwissPass profile, or the guest's contact from this step.
        if (contact?.email) {
          const keep = b.customer?.sub ? b.customer : undefined;
          b.customer = {
            ...(keep ?? {}),
            // A guest gives only e-mail and phone; the name is optional.
            firstName: keep?.firstName ?? contact.firstName?.trim() ?? '',
            lastName: keep?.lastName ?? contact.lastName?.trim() ?? '',
            email: contact.email.trim(),
            ...(contact.phone?.trim() ? { phone: contact.phone.trim() } : keep?.phone ? { phone: keep.phone } : {}),
          } as Customer;
        }
        if (!same || fixed) {
          b.status = 'open';
          await price(b);
        }
        return save(b);
      }),

    signedIn: (basketId: string, c: Customer) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        b.customer = c;
        if (!b.travellers.length && c.birthDate && b.status === 'open') {
          b.travellers = travellerFromCustomer(c);
          await price(b);
        } else if (b.status === 'open' && ownCards(b).length) await price(b);
        step(b, 'signed_in', 'customer signed in with SwissPass');
        return save(b);
      }),

    /** Provisional bookings at both gateways; the hold is the earliest time limit. */
    hold: (basketId: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        if (b.status === 'held' && b.holdUntil && Date.parse(b.holdUntil) > now().getTime()) return b;
        editable(b);
        if (!b.travellers.length) throw new ShopError('no_travellers', 'add the travellers first');
        if (!b.segments.length) throw new ShopError('empty', 'the basket is empty');
        // The gateways record the purchaser on the booking: the contact comes before the hold.
        if (!b.customer?.email) throw new ShopError('contact', 'enter the e-mail of the person booking', 409);
        // The signed-in customer's travel card, checked at SwissPass now: one cancelled since sign-in changes the price.
        const theirs = await pocketPeople(b);
        if (theirs.passes.length) {
          await price(b);
          await save(b);
          const t = theirs.passes[0]!;
          throw new ShopError('pass_unshared', `${t.firstName}'s pass is no longer shared from Pocket. The prices are updated: check them and book again.`, 409, { key: 'pass_unshared', values: { name: t.firstName } });
        }
        const changed = [...(await checkCards(b)), ...theirs.cards];
        if (changed.length) {
          await price(b);
          await save(b);
          const t = changed[0]!;
          throw new ShopError('card_changed', `SwissPass no longer shows a valid ${t.card === 'none' ? 'travel card' : t.card === 'ga' ? 'GA' : t.card === 'junior' ? 'Junior travelcard' : 'Half Fare travelcard'} for ${t.firstName}. The prices are updated: check them and book again.`, 409, { key: `card_changed_${t.card}`, values: { name: t.firstName } });
        }
        // Offers from the travellers step stay valid for a while; ask again only when one is missing or about to lapse.
        const soon = now().getTime() + 2 * 60_000;
        if (b.segments.some((s) => !s.offer || (s.offer.until && Date.parse(s.offer.until) < soon))) await price(b);
        const missing = b.segments.find((s) => !s.offer);
        if (missing) {
          await save(b);
          throw new ShopError('no_offer', missing.problem ?? 'no offer', 409);
        }
        for (const s of b.segments) {
          try {
            await book(b, s);
          } catch (e) {
            s.problem = problemText(e);
            await releaseAll(b, 'a gateway refused');
            b.status = 'open';
            await save(b);
            throw new ShopError('hold_failed', s.problem, 409);
          }
        }
        b.status = 'held';
        b.holdUntil = holdEnd(b);
        step(b, 'hold_placed', `seats held until ${hm(b.holdUntil)}`, { holdUntil: b.holdUntil });
        return save(b);
      }),

    /**
     * More time to pay. SMAPI 1.1.29 has no on-hold offer: release and book again (new offer if needed).
     * The on-demand gateway sells an OSDM on-hold offer.
     */
    extendHold: (basketId: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        if (b.status !== 'held' && b.status !== 'paying') throw new ShopError('not_held', 'nothing is held', 409);
        const before = b.holdUntil;
        const n = (b.extended ?? 0) + 1;
        for (const s of b.segments) {
          if (!s.booking || s.booking.status !== 'held') continue;
          if (s.gateway === 'ondemand') {
            const until = await d.ondemand.extendHold(b.id, s.booking.id);
            // Never earlier than it was.
            if (until && (!s.booking.holdUntil || Date.parse(until) > Date.parse(s.booking.holdUntil))) s.booking.holdUntil = until;
          } else {
            // SMAPI 1.1.29 has no on-hold offer: a fresh offer (an offer books once), the new booking, then the old one goes.
            const old = s.booking;
            const offer = await d.smapi.offer(b.id, s, b.travellers);
            const prev = s.offer;
            s.offer = offer;
            try {
              s.booking = await d.smapi.book(b.id, s, b.travellers, purchaser(b), n, accountsOf(b));
            } catch (e) {
              if (prev) s.offer = prev;
              s.booking = old;
              throw new ShopError('extend_failed', `could not hold the train longer: ${problemText(e)}`, 409, { key: 'extend_failed', values: { problem: problemText(e) } });
            }
            try {
              await d.smapi.release(b.id, old.id);
            } catch (e) {
              step(b, 'release_failed', `could not release the old train booking: ${problemText(e)}`);
            }
          }
        }
        b.extended = n;
        const end = holdEnd(b);
        b.holdUntil = before && Date.parse(before) > Date.parse(end) ? before : end;
        if (b.payment?.status === 'open') {
          // The old payment page may outlive the hold: close it; the customer opens a new one.
          try {
            await d.stripe.expire(b.id, b.payment.sessionId);
          } catch {
            /* already closed */
          }
          b.payment.status = 'expired';
          b.status = 'held';
        }
        step(b, 'hold_extended', `hold extended until ${hm(b.holdUntil)}`, { holdUntil: b.holdUntil, count: b.extended });
        return save(b);
      }),

    /** Stripe Checkout for the held basket. */
    checkout: (basketId: string, contact: { email: string; phone?: string; accept: boolean; lang?: Lang }) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        if (b.status !== 'held' && b.status !== 'paying') throw new ShopError('not_held', 'hold the seats first', 409);
        if (!contact.accept) throw new ShopError('terms', 'accept the terms to pay');
        // The language the customer pays in: the payment page, the e-mails and the tickets follow it.
        if (contact.lang && b.status === 'held') b.lang = contact.lang;
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(contact.email)) throw new ShopError('email', 'enter a valid e-mail');
        const first = b.travellers[0]!;
        // The bookings already carry the purchaser; the e-mail here is where the tickets go (Stripe's receipt too).
        b.customer = { ...(b.customer ?? { firstName: first.firstName, lastName: first.lastName }), email: contact.email, ...(contact.phone ? { phone: contact.phone } : b.customer?.phone ? { phone: b.customer.phone } : {}) };
        if (b.payment?.status === 'open' && b.payment.url) return b;
        // Nothing to pay (every ride covered by a pass): no payment page, confirm the bookings straight away.
        if (total(b) === 0) {
          b.payment = { sessionId: `free_${b.id}`, status: 'open', amount: { amount: 0, currency: 'CHF' } };
          b.status = 'paying';
          step(b, 'checkout_started', 'nothing to pay, booking without a payment page');
          await paid(b, undefined);
          return save(b);
        }
        const n = b.travellers.length;
        const lines = b.segments.map((s) => ({
          name: paymentLine(b.lang, s, n, `${first.firstName} ${first.lastName}`),
          amount: s.offer!.price.amount,
        }));
        const session = await d.stripe.checkout(b, lines, { success: `${d.webUrl}/order/${b.id}?paid={CHECKOUT_SESSION_ID}`, cancel: `${d.webUrl}/basket/${b.id}?step=pay` }, contact.email);
        b.payment = { sessionId: session.id, ...(session.url ? { url: session.url } : {}), status: 'open', amount: { amount: total(b), currency: 'CHF' } };
        b.status = 'paying';
        step(b, 'checkout_started', `sent to payment, ${chf(total(b))}`);
        return save(b);
      }),

    /** Stripe webhook (signature already checked). */
    async stripeEvent(ev: { type: string; data: { object: Record<string, unknown> } }): Promise<void> {
      const o = ev.data.object;
      const basketId = (o.client_reference_id as string | undefined) ?? ((o.metadata as Record<string, string> | undefined)?.basket_id ?? undefined);
      if (!basketId) return;
      await locked(basketId, async () => {
        const b = await d.store.getBasket(basketId);
        if (!b) return;
        log({ source: 'stripe', direction: 'webhook', type: ev.type, summary: `Stripe: ${ev.type}`, basketId });
        if (ev.type === 'checkout.session.completed' && o.payment_status === 'paid') {
          const pi = (o.payment_intent as string | undefined) ?? undefined;
          if (!b.payment || b.payment.sessionId !== o.id) {
            // An older payment page of this basket (closed by "More time") was paid after all: give it back.
            const amount = typeof o.amount_total === 'number' ? o.amount_total : 0;
            step(b, 'payment_stray', `payment on a closed payment page (${String(o.id)}), refunding it`, undefined, 'error');
            if (pi && amount > 0) {
              try {
                const r = await d.stripe.refund(b.id, pi, amount, `${b.id}-${String(o.id)}-stray`);
                step(b, 'refunded', `refunded ${chf(amount)} paid on a closed payment page (${r.id})`);
              } catch (e) {
                step(b, 'refund_failed', `refund of ${chf(amount)} failed: ${problemText(e)}; support must refund by hand`, { amount, paymentIntent: pi }, 'error');
              }
            }
            await save(b);
            return;
          }
          await paid(b, pi);
        } else if (ev.type === 'checkout.session.expired') {
          const pay = b.payment;
          if (pay && pay.sessionId === o.id && pay.status === 'open') {
            pay.status = 'expired';
            if (b.status === 'paying') b.status = 'held';
            await save(b);
          }
        } else if (ev.type === 'payment_intent.payment_failed') {
          step(b, 'payment_failed', 'card refused; the customer can try again');
          await save(b);
        }
      });
    },

    /** Return from Stripe before the webhook: read the session (the webhook may be delayed). */
    returned: (basketId: string, sessionId: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        if (b.payment?.sessionId !== sessionId || !['paying', 'held', 'expired'].includes(b.status) || b.payment.status === 'paid') return b;
        const s = await d.stripe.session(b.id, sessionId);
        if (s.payment_status === 'paid') await paid(b, typeof s.payment_intent === 'string' ? s.payment_intent : s.payment_intent?.id);
        return load(basketId);
      }),

    cancel: (basketId: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        if (!['open', 'held', 'paying'].includes(b.status)) throw new ShopError('locked', 'already paid', 409);
        if (b.payment?.status === 'open') {
          try {
            await d.stripe.expire(b.id, b.payment.sessionId);
          } catch {
            /* closed */
          }
        }
        await releaseAll(b, 'customer cancelled');
        b.status = 'cancelled';
        step(b, 'basket_abandoned', 'customer cancelled the basket');
        return save(b);
      }),

    /** Lapsed holds: release and close the payment page. */
    async expireHolds(): Promise<number> {
      const due = await d.store.heldUntilBefore(iso());
      for (const x of due) {
        await locked(x.id, async () => {
          const b = await load(x.id);
          if ((b.status !== 'held' && b.status !== 'paying') || !b.holdUntil || Date.parse(b.holdUntil) > now().getTime()) return;
          if (b.payment?.status === 'open') {
            try {
              await d.stripe.expire(b.id, b.payment.sessionId);
            } catch {
              /* closed */
            }
            b.payment.status = 'expired';
          }
          await releaseAll(b, 'hold ran out');
          b.status = 'expired';
          step(b, 'hold_expired', 'hold ran out before payment');
          await save(b);
        });
      }
      return due.length;
    },

    refundOffer: (basketId: string, segId: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        const s = b.segments.find((x) => x.id === segId);
        if (b.status !== 'confirmed' || !s?.booking || !s.tickets?.length || s.booking.status !== 'confirmed') throw new ShopError('not_refundable', 'nothing to refund', 409);
        // Every ticket of the segment that is still valid (a traveller refunded alone, or by support, is left out).
        const l = await d.store.ledger(b.id);
        const left = s.tickets.filter((k) => !k.refunded && !l?.cancelled[k.fulfillmentId]);
        if (!left.length) throw new ShopError('not_refundable', 'every ticket of this part is already refunded', 409);
        const o = await gw(s).refundOffer(b.id, s.booking.id, left.map((x) => x.fulfillmentId));
        // Never more than is left on the booking (support may have refunded part of it already).
        const rest = Math.max(0, (s.offer?.price.amount ?? 0) - (l?.bySegment[s.id] ?? 0));
        const amount = o.amount.amount > rest ? { ...o.amount, amount: rest } : o.amount;
        s.refund = { offerId: o.offerId, amount, fee: o.fee, status: 'offered', fulfillmentIds: left.map((x) => x.fulfillmentId) };
        step(b, 'refund_offered', `${s.gateway} offers a refund of ${chf(o.amount.amount)} (fee ${chf(o.fee.amount)})${amount !== o.amount ? `, Plaza pays back ${chf(amount.amount)}, what is left on the booking` : ''}`);
        return save(b);
      }),

    acceptRefund: (basketId: string, segId: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        const s = b.segments.find((x) => x.id === segId);
        const what = `the ${s?.kind === 'train' ? 'train ticket' : s?.kind === 'pass' ? 'pass' : 'ride'}`;
        // Confirmed, but Stripe failed: try the payment again with the same key.
        if (s?.refund && owes(s.refund) && b.payment?.paymentIntent) return retryPayBack(b, s.refund, payKey(b, s), what, lineName(s));
        if (!s?.refund || s.refund.status !== 'offered' || !s.booking || !canPayBack(b, s.refund.amount.amount)) throw new ShopError('no_refund', 'ask for a refund first', 409);
        const ids = s.refund.fulfillmentIds ?? (s.tickets ?? []).map((k) => k.fulfillmentId);
        const claim: RefundClaim = { id: `RF-${s.refund.offerId}`, segId: s.id, fulfillmentIds: ids, amount: s.refund.amount.amount, max: s.offer?.price.amount ?? 0, reason: 'customer' };
        await claimOrRefuse(b, [claim]);
        let amount: Money;
        try {
          amount = await gw(s).acceptRefund(b.id, s.booking.id, s.refund.offerId);
        } catch (e) {
          await d.store.dropClaims(b.id, [claim]);
          delete s.refund;
          await save(b);
          throw new ShopError('refund_failed', `${s.gateway === 'smapi' ? 'SBB' : 'mybuxi'} did not confirm the refund: ${problemText(e)}`, 409, { key: 'refund_not_confirmed_by', values: { operator: s.gateway === 'smapi' ? 'SBB' : 'mybuxi', problem: problemText(e) } });
        }
        // Never more than was reserved, whatever the gateway answers.
        if (amount.amount > claim.amount) amount = { ...amount, amount: claim.amount };
        s.refund = { ...s.refund, amount, status: 'confirmed' };
        s.booking.status = 'refunded';
        return finishPayBack(b, s.refund, payKey(b, s), what, lineName(s));
      }),

    /**
     * "My son can't come": a refund offer at each operator for that traveller's own tickets; the others keep theirs.
     * One offer at a time per basket; a new ask replaces it.
     */
    travellerRefundOffer: (basketId: string, travellerId: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        if (b.status !== 'confirmed' || !b.payment || (!b.payment.paymentIntent && b.payment.amount.amount > 0)) throw new ShopError('not_refundable', 'nothing to refund', 409);
        const who = b.travellers.find((t) => t.id === travellerId);
        if (!who) throw new ShopError('not_found', 'no such traveller', 404);
        const l = await d.store.ledger(b.id);
        const valid = (k: SegmentTicket) => !k.refunded && !l?.cancelled[k.fulfillmentId];
        const segs = b.segments.filter((s) => s.booking?.status === 'confirmed' && s.tickets?.some((k) => k.passengerRef === travellerId && valid(k)));
        if (!segs.length) throw new ShopError('not_refundable', `${who.firstName} has no ticket left to refund`, 409, { key: 'nothing_left', values: { name: who.firstName } });
        // Children do not travel alone (and a Junior travelcard needs someone 16 or older along).
        for (const s of segs) {
          const rest = (s.tickets ?? []).filter((k) => valid(k) && k.passengerRef && k.passengerRef !== travellerId).map((k) => b.travellers.find((t) => t.id === k.passengerRef)).filter((t): t is Traveller => !!t);
          if (rest.length && !rest.some((t) => ageOn(t.birthDate, s.departure) >= 16)) {
            const on = s.product ? `with the ${SBB_PRODUCT_NAMES[s.product.code]}` : `on the ${s.kind === 'train' ? 'train' : 'ride'}`;
            const whole = s.product ? SBB_PRODUCT_NAMES[s.product.code] : s.kind === 'train' ? 'train ticket' : 'ride';
            throw new ShopError('child_alone', `Without ${who.firstName}, only children would be left ${on}. Refund the whole ${whole} instead.`, 409, { key: 'child_alone', values: { name: who.firstName } });
          }
        }
        const parts: TravellerRefundPart[] = [];
        for (const s of segs) {
          const k = s.tickets!.find((x) => x.passengerRef === travellerId && valid(x))!;
          const o = await gw(s).refundOffer(b.id, s.booking!.id, [k.fulfillmentId]);
          // The gateway refunds what this ticket cost less its fee; Plaza never pays back more than the traveller's share.
          const cap = Math.min(shareOf(s, travellerId), Math.max(0, (s.offer?.price.amount ?? 0) - (l?.bySegment[s.id] ?? 0)));
          const amount = o.amount.amount > cap ? { ...o.amount, amount: cap } : o.amount;
          parts.push({ segId: s.id, fulfillmentId: k.fulfillmentId, offerId: o.offerId, amount, fee: o.fee, ...(o.until ? { until: o.until } : {}) });
        }
        const sum = (xs: Money[]) => ({ amount: xs.reduce((t, x) => t + x.amount, 0), currency: 'CHF' });
        b.travellerRefunds = [...(b.travellerRefunds ?? []).filter((r) => r.status !== 'offered'), { travellerId, parts, amount: sum(parts.map((p) => p.amount)), fee: sum(parts.map((p) => p.fee)), status: 'offered' }];
        step(b, 'refund_offered', `refund offered for ${who.firstName} ${who.lastName}: ${chf(sum(parts.map((p) => p.amount)).amount)} (fee ${chf(sum(parts.map((p) => p.fee)).amount)}), ${parts.length} ticket(s)`, { traveller: travellerId, parts: parts.map((p) => ({ segment: p.segId, offer: p.offerId, amount: p.amount.amount, fee: p.fee.amount })) });
        return save(b);
      }),

    /** The customer keeps the tickets after all. */
    dropTravellerRefund: (basketId: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        if (!b.travellerRefunds?.some((r) => r.status === 'offered')) return b;
        b.travellerRefunds = b.travellerRefunds.filter((r) => r.status !== 'offered');
        return save(b);
      }),

    acceptTravellerRefund: (basketId: string, travellerId: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        const who = b.travellers.find((t) => t.id === travellerId);
        const pending = b.travellerRefunds?.find((r) => r.travellerId === travellerId && owes(r));
        if (pending && who && b.payment?.paymentIntent) return retryPayBack(b, pending, travellerKey(b, pending), `${who.firstName} ${who.lastName}'s tickets`, `${who.firstName} ${who.lastName}`);
        const q = b.travellerRefunds?.find((r) => r.status === 'offered' && r.travellerId === travellerId);
        if (!q || !who || !canPayBack(b, q.amount.amount) || b.status !== 'confirmed') throw new ShopError('no_refund', 'ask for a refund first', 409);
        if (q.parts.some((p) => p.until && Date.parse(p.until) < now().getTime())) {
          b.travellerRefunds = b.travellerRefunds!.filter((r) => r !== q);
          await save(b);
          throw new ShopError('refund_expired', 'the refund offer ran out, ask again', 409);
        }
        const claims: RefundClaim[] = q.parts.map((p) => ({ id: `RF-${p.offerId}`, segId: p.segId, fulfillmentIds: [p.fulfillmentId], amount: p.amount.amount, max: shareOf(b.segments.find((s) => s.id === p.segId)!, travellerId), reason: `customer: ${who.firstName} not travelling` }));
        // Claims come first so no other refund (another instance, the admin) can take the same money. A crash between
        // here and the gateway's confirm leaves a claim row and a cancelled ticket with nothing at the gateway: support
        // sees it as a customer refund without a Stripe id (flagged in Plaza Admin) and settles it by hand.
        await claimOrRefuse(b, claims, q);
        const problems: string[] = [];
        for (const [i, p] of q.parts.entries()) {
          const s = b.segments.find((x) => x.id === p.segId)!;
          try {
            const got = await gw(s).acceptRefund(b.id, s.booking!.id, p.offerId);
            p.accepted = got.amount > p.amount.amount ? p.amount : got;
          } catch (e) {
            problems.push(`${s.gateway === 'smapi' ? 'SBB' : 'mybuxi'}: ${problemText(e)}`);
            await d.store.dropClaims(b.id, [claims[i]!]);
            step(b, 'refund_failed', `${s.gateway} did not confirm the refund for ${who.firstName}: ${problemText(e)}`, undefined, 'error');
          }
        }
        const done = q.parts.filter((p) => p.accepted);
        if (!done.length) {
          b.travellerRefunds = b.travellerRefunds!.filter((r) => r !== q);
          await save(b);
          throw new ShopError('refund_failed', `the refund was not confirmed (${problems.join('; ')}), the tickets stay valid`, 409, { key: 'refund_not_confirmed', values: { problem: problems.join('; ') } });
        }
        q.parts = done;
        const amount = done.reduce((t, p) => t + p.accepted!.amount, 0);
        q.amount = { amount, currency: 'CHF' };
        q.fee = { amount: done.reduce((t, p) => t + p.fee.amount, 0), currency: 'CHF' };
        q.status = 'confirmed';
        for (const p of done) {
          const s = b.segments.find((x) => x.id === p.segId)!;
          const k = s.tickets!.find((x) => x.fulfillmentId === p.fulfillmentId)!;
          k.refunded = { amount: p.accepted!, fee: p.fee, at: iso(), by: 'customer' };
          const l = (s.tickets ?? []).filter((x) => !x.refunded);
          if (!l.length) s.booking!.status = 'refunded';
          if (s.kind === 'ondemand' && s.seats) s.seats = Math.max(0, s.seats - 1);
        }
        await finishPayBack(b, q, travellerKey(b, q), `${who.firstName} ${who.lastName}'s tickets`, `${who.firstName} ${who.lastName}`, problems);
        if (problems.length) throw new ShopError('refund_partial', `refunded ${chf(amount)}; not refunded: ${problems.join('; ')}`, 409, { key: 'refund_partial', values: { amount: chf(amount), problem: problems.join('; ') } });
        return b;
      }),

    /**
     * The basket for the customer: tickets cancelled by Plaza support (in the tables only) show as refunded, and a
     * refunded ticket carries no QR content, control number nor documents any more.
     */
    async present(b: Basket): Promise<Basket> {
      const l = b.orderNo ? await d.store.ledger(b.id) : null;
      const gone = (s: Segment, k: SegmentTicket) => !!k.refunded || s.booking?.status === 'refunded' || !!l?.cancelled[k.fulfillmentId] || k.status === 'cancelled';
      // Everything given back on the order, by the shop and by Plaza Admin (a whole booking refunded there has no
      // ticket amounts, a goodwill refund cancels no ticket at all).
      if (!b.segments.some((s) => s.tickets?.some((k) => gone(s, k)) || l?.bySegment[s.id])) return l?.refunded ? { ...b, refundedTotal: l.refunded } : b;
      const copy = structuredClone(b);
      if (l) copy.refundedTotal = l.refunded;
      // Per segment too: a whole booking refunded in Plaza Admin names no ticket, its line still shows less.
      for (const s of copy.segments) if (l?.bySegment[s.id]) s.refundedAmount = l.bySegment[s.id];
      for (const s of copy.segments)
        for (const k of s.tickets ?? []) {
          if (!gone(s, k)) continue;
          const c = l?.cancelled[k.fulfillmentId];
          // Cancelled by the operator: refund pending until support pays it back (then it shows as refunded by support).
          if (c?.by === 'operator') {
            k.status = 'cancelled';
            k.cancelledBy = 'operator';
            if (c.amount && !k.refunded) k.refunded = { amount: { amount: c.amount, currency: 'CHF' }, at: b.updatedAt, by: 'support' };
            if (c.amount) delete k.refundPending;
          } else if (c && !k.refunded) k.refunded = { amount: { amount: c.amount ?? 0, currency: 'CHF' }, at: b.updatedAt, by: c.by };
          delete k.barcode;
          delete k.controlNumber;
          k.documents = [];
        }
      return copy;
    },

    /** Ride status from the operator (vendor extension), on a webhook or when the ticket page polls. */
    refreshRide: (basketId: string, segId?: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        let changed = false;
        for (const s of b.segments) {
          if (s.kind !== 'ondemand' || !s.booking || s.booking.status !== 'confirmed' || (segId && s.id !== segId)) continue;
          const r = await d.ondemand.rideStatus(b.id, s.booking.id);
          if (!r) continue;
          const before = `${s.rideStatus?.status}|${s.rideStatus?.window?.start}|${s.rideStatus?.window?.end}`;
          s.rideStatus = {
            status: r.status,
            window: r.window,
            ...(r.vehicle ? { vehicle: `${r.vehicle.name} · ${r.vehicle.plate}` } : {}),
            ...(r.eta ? { eta: r.eta } : {}),
            at: r.updatedAt,
          };
          if (r.window) s.window = s.toTransit ? toTransitWindow(r.window, s.departure) : s.plannedWindowMin ? plannedWindow(r.window, s.departure, s.plannedWindowMin) : r.window;
          if (`${s.rideStatus.status}|${r.window?.start}|${r.window?.end}` !== before) {
            changed = true;
            step(b, 'ride_status', `ride: ${r.status.toLowerCase().replace(/_/g, ' ')}${r.window ? `, pick-up ${hm(r.window.start)}–${hm(r.window.end)}` : ''}`);
          }
        }
        return changed ? save(b) : b;
      }),

    /**
     * OSDM webhook (passed on by the provider's Perron): find the basket by the gateway's booking id. A ticket that
     * changed (FULFILLMENT_CHANGED for one traveller: the operator cancelled their ride) is read again at the Perron;
     * an operator cancel puts what that traveller paid in refund pending and tells the purchaser. Ride news: the ride
     * is read again.
     */
    async osdmEvent(ev: { eventType: string; bookingId: string; fulfillmentIds?: string[] }, findBasket: (bookingId: string) => Promise<string | null>): Promise<void> {
      const basketId = await findBasket(ev.bookingId);
      if (!basketId) return;
      log({ source: 'ondemand', direction: 'webhook', type: ev.eventType, summary: `mybuxi: ${ev.eventType.toLowerCase().replace(/_/g, ' ')}`, basketId });
      if (ev.eventType === 'FULFILLMENT_AVAILABLE') return;
      if (ev.eventType === 'FULFILLMENT_CHANGED' || ev.eventType === 'BOOKING_CANCELLED') {
        await this.ticketsChanged(basketId, ev.bookingId, ev.fulfillmentIds);
        if (ev.eventType === 'FULFILLMENT_CHANGED') return;
      }
      await this.refreshRide(basketId);
    },

    /** Reads changed tickets again at the Perron (all of the booking's when the event names none). */
    ticketsChanged: (basketId: string, bookingId: string, fulfillmentIds?: string[]) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        const s = b.segments.find((x) => x.booking?.id === bookingId);
        const p = s && perronOf(s);
        if (!s?.tickets?.length || !p) return b;
        const ids = fulfillmentIds?.length ? fulfillmentIds : s.tickets.map((k) => k.fulfillmentId);
        const cancelled: SegmentTicket[] = [];
        for (const fid of ids) {
          const k = s.tickets.find((x) => x.fulfillmentId === fid);
          if (!k) continue;
          const r = await p.ticket(fid).catch(() => null);
          if (r && applyRecord(s, k, r)) cancelled.push(k);
        }
        if (!cancelled.length) return save(b);
        for (const k of cancelled) {
          const who = b.travellers.find((t) => t.id === k.passengerRef);
          const name = who ? `${who.firstName} ${who.lastName}` : 'a traveller';
          step(b, 'ticket_cancelled_by_operator', `${providerName(s)} cancelled ${name}'s ${what(s)} (${(k.cancelReason ?? 'no reason given').replace(/_/g, ' ')}): refund pending ${chf(k.refundPending?.amount ?? 0)}`, { fulfillmentId: k.fulfillmentId, traveller: k.passengerRef, reason: k.cancelReason, pending: k.refundPending?.amount ?? 0 }, 'refund_pending');
          if (s.kind === 'ondemand' && s.seats) s.seats = Math.max(0, s.seats - 1);
          if (k.refundPending?.amount) await tell(b, { kind: 'refund_due', summary: lineName(s), amount: k.refundPending, ...personOf(b, k.passengerRef), ...(k.cancelReason ? { reason: k.cancelReason } : s.kind === 'pass' ? { reason: 'cancelled_by_issuer' } : {}), subject: { ticket: k.fulfillmentId }, text: `${providerName(s)} cancelled; Plaza pays back ${chf(k.refundPending.amount)}` });
          if (b.customer?.email) {
            try {
              await d.mail({ ...operatorCancelMail(b, s, name, k, d.webUrl), to: b.customer.email, basketId: b.id });
              log({ source: 'mail', direction: 'outbound', type: 'mail_sent', summary: `e-mail "${name}'s ${what(s)} cancelled by ${providerName(s)}" to the customer`, basketId: b.id });
            } catch (e) {
              step(b, 'mail_failed', `cancellation e-mail not sent: ${problemText(e)}`);
            }
          }
        }
        return save(b);
      }),

    /**
     * Plaza support pays back a ticket the operator cancelled (the admin's "Pay back"): in full, to the card.
     * Reserved in the tables first (like every refund), then Stripe; a Stripe failure can be tried again.
     */
    settleOperatorCancel: (basketId: string, fulfillmentId: string, staff: string) =>
      locked(basketId, async () => {
        const b = await load(basketId);
        const s = b.segments.find((x) => x.tickets?.some((k) => k.fulfillmentId === fulfillmentId));
        const k = s?.tickets?.find((x) => x.fulfillmentId === fulfillmentId);
        if (!s || !k) throw new ShopError('not_found', 'no such ticket on this order', 404);
        const who = b.travellers.find((t) => t.id === k.passengerRef);
        const label = `${who ? `${who.firstName} ${who.lastName}'s` : 'the'} ${what(s)} cancelled by ${providerName(s)}`;
        const mailWhat = `${who ? `${who.firstName} ${who.lastName}'s` : 'the'} ${what(s)}, cancelled by ${providerName(s)}`;
        const key = `${b.id}-${fulfillmentId}-operator`;
        const prior = b.operatorRefunds?.find((r) => r.fulfillmentId === fulfillmentId);
        if (prior && owes(prior) && b.payment?.paymentIntent) return retryPayBack(b, prior, key, label, mailWhat);
        if (prior) throw new ShopError('already_refunded', 'this ticket was already paid back', 409);
        if (k.cancelledBy !== 'operator' || !k.refundPending) throw new ShopError('not_pending', 'nothing is pending on this ticket', 409);
        if (!canPayBack(b, k.refundPending.amount)) throw new ShopError('no_payment', 'there is no card payment to refund', 409);
        const r: OperatorRefund = { segId: s.id, fulfillmentId, ...(k.passengerRef ? { travellerId: k.passengerRef } : {}), amount: k.refundPending, status: 'confirmed', by: staff, ...(k.cancelReason ? { reason: k.cancelReason } : {}), at: iso() };
        try {
          await d.store.claimOperatorRefund(b.id, { id: `RF-OP-${fulfillmentId}`, segId: s.id, fulfillmentId, amount: r.amount.amount, staff, reason: `operator cancel: ${(k.cancelReason ?? 'no reason').replace(/_/g, ' ')}` });
        } catch (e) {
          if (!(e instanceof RefundRefused)) throw e;
          step(b, 'refund_refused', `refund refused: ${e.message}`, undefined, 'refused');
          throw new ShopError(e.code, e.message, 409);
        }
        b.operatorRefunds = [...(b.operatorRefunds ?? []), r];
        k.refunded = { amount: r.amount, at: r.at, by: 'support' };
        delete k.refundPending;
        step(b, 'refund_settled', `${staff} pays back ${chf(r.amount.amount)} for ${label}`);
        return finishPayBack(b, r, key, label, mailWhat);
      }),

    /** A traveller's ticket by the link the purchaser passed on: what the provider's Perron keeps now. */
    async ticketByLink(link: string): Promise<TicketRecord | null> {
      const p = link.startsWith('sbb.') ? d.perrons?.smapi : link.startsWith('mybuxi.') ? d.perrons?.ondemand : undefined;
      if (!p) return null;
      return p.link(link);
    },

    /** One traveller's ticket PDF: inline content, or fetched from the gateway's download link. */
    async ticketPdf(b: Basket, segId: string, n: number): Promise<Buffer | null> {
      const s = b.segments.find((x) => x.id === segId);
      const k = s?.tickets?.[n];
      if (!s || !k || k.refunded || s.booking?.status === 'refunded') return null;
      if ((await d.store.ledger(b.id))?.cancelled[k.fulfillmentId]) return null;
      const doc = k.documents.find((x) => isPdf(x.format));
      if (!doc) return null;
      if (doc.content) return Buffer.from(doc.content, 'base64');
      if (doc.downloadLink) return Buffer.from((await gw(s).document(b.id, doc.downloadLink)).body);
      return null;
    },

    ordersOf: (c: Customer) => d.store.ordersOf(c),

    /** Catalogue: a basket that buys one pass, from a day (week, month) or now (10-ride card). The holder is the one traveller. */
    async buyPass(input: { product: PassProduct; validFrom?: string; zones?: string[]; lang: Lang; customer?: Customer }): Promise<Basket> {
      const def = PASSES.find((p) => p.product === input.product);
      if (!def) throw new ShopError('pass', 'unknown pass');
      const from = input.validFrom && def.days ? input.validFrom : iso();
      if (!Number.isFinite(Date.parse(from))) throw new ShopError('date', 'pick the first day of the pass');
      const b = newBasket('catalogue', input.lang, input.customer);
      if (input.customer) b.travellers = travellerFromCustomer(input.customer);
      b.segments = [{
        id: 'S1', kind: 'pass', gateway: 'ondemand', from: { name: PASS_NAMES[input.product] }, to: { name: input.zones?.length ? `mybuxi ${input.zones.map((z) => FARE_ZONES.find((f) => f.id === z)?.name ?? z).join(' + ')}` : 'mybuxi Gotthard' },
        departure: from, arrival: from, rides: [], zone: 'odv_31', pass: { product: input.product, validFrom: from, ...(input.zones?.length ? { zones: input.zones } : {}) },
      }];
      step(b, 'basket_created', `basket from the catalogue: ${PASS_NAMES[input.product]}`);
      await save(b);
      return locked(b.id, async () => {
        await price(b);
        return save(b);
      });
    },

    /**
     * Catalogue: a basket that buys an SBB product (Day Pass, Saver Day Pass, Swiss Travel Pass) for a party, from a day,
     * in a class. Priced for one adult (or the signed-in customer) until the travellers are filled in.
     */
    async buyProduct(input: { product: SbbProduct; validFrom: string; travelClass: 1 | 2; lang: Lang; customer?: Customer }): Promise<Basket> {
      if (!SBB_PRODUCTS.some((p) => p.product === input.product)) throw new ShopError('product', 'unknown product');
      if (!Number.isFinite(Date.parse(input.validFrom))) throw new ShopError('date', 'pick the first day');
      const b = newBasket('catalogue', input.lang, input.customer);
      if (input.customer) b.travellers = travellerFromCustomer(input.customer);
      // The Day Pass is sold with a Half Fare travelcard only: the first traveller line starts with one (the customer changes it).
      if (!b.travellers.length && SBB_PRODUCTS.find((p) => p.product === input.product)?.needsHalfFare) b.party = [{ kind: 'adult', card: 'half-fare' }];
      const name = SBB_PRODUCT_NAMES[input.product];
      b.segments = [{
        id: 'S1', kind: 'pass', gateway: 'smapi', from: { name }, to: { name: 'SBB' },
        departure: input.validFrom, arrival: input.validFrom, rides: [],
        product: { code: input.product, travelClass: input.travelClass, validFrom: input.validFrom },
      }];
      step(b, 'basket_created', `basket from the catalogue: ${name}, ${input.travelClass === 1 ? '1st' : '2nd'} class`);
      await save(b);
      return locked(b.id, async () => {
        await price(b);
        return save(b);
      });
    },

    /** The passes a signed-in customer bought and that are still valid, with what the operator says is left. */
    async passesOf(c: Customer): Promise<OwnedPass[]> {
      const out: OwnedPass[] = [];
      for (const b of await d.store.ordersOf(c)) {
        if (b.status !== 'confirmed') continue;
        for (const s of b.segments) {
          if (s.kind !== 'pass' || !s.pass?.number || s.booking?.status !== 'confirmed') continue;
          if (s.pass.validUntil && Date.parse(s.pass.validUntil) < now().getTime()) continue;
          // null: the operator does not know the pass (e.g. the demo's mocks restarted and forgot it): not offered.
          // Not answering now (undefined): kept, the operator checks it again when the ride is priced.
          const info = await d.ondemand.passInfo(b.id, s.pass.number).catch(() => undefined);
          if (info === null || (info && info.status !== 'valid')) continue;
          const h = b.travellers[0];
          out.push({
            number: s.pass.number, product: s.pass.product, kind: KIND_OF[s.pass.product], validFrom: s.pass.validFrom, orderId: b.id,
            ...(s.pass.validUntil ? { validUntil: s.pass.validUntil } : {}),
            ...(h && s.pass.product !== 'MYBUXI_10' ? { holder: { firstName: h.firstName, lastName: h.lastName, birthDate: h.birthDate } } : {}),
            ...(typeof info?.left === 'number' ? { left: info.left } : {}),
          });
        }
      }
      return out;
    },

    /** What the operator says of a pass now (order page: fields left on a 10-ride card). */
    passInfo: (basketId: string, number: string) => d.ondemand.passInfo(basketId, number),

    newId: () => randomUUID(),
  };
}
export type Shop = ReturnType<typeof shop>;
