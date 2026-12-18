/**
 * Demo data for Plaza: about 450 baskets over the 60 days before `now` (500 drawn, weekdays thinned),
 * with their travel parties, orders, operator bookings, one ticket per traveller, refunds and partner
 * events, so every admin screen has something to show before anyone buys. Many baskets are for a
 * family or a group: the booker plus saved companions (partner, children) or people entered once.
 * Event types follow the shop's (basket_created, offers_priced, hold_placed, hold_extended,
 * checkout_started, payment_succeeded, booking_confirmed, tickets_sent, refunded, ...).
 * Deterministic for a given seed and `now`. Prices are demo prices, not tariffs: real prices come
 * from the OSDM gateways.
 */
import type { SqlClient, Queryable } from './client.js';

export interface SeedOptions {
  now?: Date;
  days?: number;
  baskets?: number;
  seed?: number;
}

/** mulberry32: a small seeded random generator. */
function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
    chance: (p: number) => next() < p,
    weighted: <T>(xs: readonly (readonly [T, number])[]): T => {
      const total = xs.reduce((s, [, w]) => s + w, 0);
      let r = next() * total;
      for (const [x, w] of xs) if ((r -= w) <= 0) return x;
      return xs[xs.length - 1]![0];
    },
  };
}

/**
 * Names for the demo history. Not Anna Muster, Luca Bianchi or Mia Keller, nor their first or last names: those are
 * the SwissPass demo people visitors sign in as, and a seeded namesake would show as a second customer in the admin.
 */
const FIRST = ['Noah', 'Lea', 'Elias', 'Sofia', 'Jonas', 'Chiara', 'Matteo', 'Laura', 'David', 'Nina', 'Simon', 'Julia', 'Marco', 'Sara', 'Tim', 'Elena', 'Yann', 'Céline', 'Nicolas', 'Ursula', 'Beat'];
const LAST = ['Meier', 'Schmid', 'Weber', 'Huber', 'Rossi', 'Favre', 'Brunner', 'Gerber', 'Baumann', 'Frei', 'Moser', 'Zimmermann', 'Fischer', 'Rochat', 'Imhof', 'Gisler', 'Arnold'];
const CARDS = [[], [], ['GA'], ['half_fare'], ['half_fare'], ['GA'], ['junior']] as const;

const TRAINS = [
  { from: 'Zürich HB', to: 'Göschenen', price: 58 },
  { from: 'Luzern', to: 'Andermatt', price: 44 },
  { from: 'Bern', to: 'Andermatt', price: 72 },
  { from: 'Basel SBB', to: 'Göschenen', price: 69 },
  { from: 'Lugano', to: 'Airolo', price: 28 },
  { from: 'Zug', to: 'Erstfeld', price: 22 },
] as const;
/** Gotthard shuttle rides between the shop's own places; one zone, CHF 8 a person (mybuxi.ch/gotthardregion). */
const SHUTTLES = [
  { from: 'Andermatt', to: 'Hospental', price: 8 },
  { from: 'Andermatt', to: 'Realp', price: 8 },
  { from: 'Göschenen', to: 'Andermatt Reuss, Chedi', price: 8 },
  { from: 'Andermatt', to: 'Nätschen', price: 8 },
  { from: 'Göschenen', to: 'Hospental', price: 8 },
  { from: 'Hospental', to: 'Andermatt', price: 8 },
  { from: 'Andermatt', to: 'Andermatt, Gotthardstrasse', price: 8 },
] as const;
/** mybuxi Gotthard passes, one zone (mybuxi.ch/gotthardregion, read 16.12.2026). */
const PASSES = [
  { name: 'mybuxi Gotthard weekly pass', price: 60 },
  { name: 'mybuxi Gotthard monthly pass', price: 90 },
  { name: 'mybuxi Gotthard 10-ride card', price: 55 },
] as const;
const PARTNER_SITES = ['hotel-gletschblick.example', 'hoehenweg-guide.example', 'nordtal-bus.example'] as const;
/** The gateway zone id the shop writes (mybuxi Gotthard). */
const ZONE = 'odv_31';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const id = (p: string, n: number) => `${p}-${String(n).padStart(5, '0')}`;
const iso = (ms: number) => new Date(ms).toISOString();
const round2 = (x: number) => Math.round(x * 100) / 100;
const YEAR = 365.25 * DAY;
/** Fare type on the day of travel: under 6 infant (free), 6-15 child, else adult. */
const fareType = (birth: number, at: number) => { const age = (at - birth) / YEAR; return age < 6 ? 'infant' : age < 16 ? 'child' : 'adult'; };
const day = (ms: number) => iso(ms).slice(0, 10);
const zurichHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', hourCycle: 'h23' });
/** Moves a ride between 00:00 and 06:00 (Zurich) to the morning: the Gotthard shuttle runs 06:00-01:00. */
const inService = (ms: number) => { const h = Number(zurichHour.format(ms)); return h < 6 ? ms + (7 - h) * HOUR : ms; };

interface Person { first: string; last: string; birth: number; card: string | null; companion_id: string | null }
/**
 * Demo price factor for one traveller. Trains: GA covers, Half Fare and children pay half, infants travel free.
 * mybuxi rides and passes: under 12 free with an adult, 12-15 half, cards give nothing (as in the shop).
 */
function factor(kind: string, type: string, card: string | null, age = 30): number {
  if (kind !== 'train') return age < 12 ? 0 : age < 16 ? 0.5 : 1;
  if (type === 'infant') return 0;
  if (type === 'child') return kind === 'train' && card === 'junior' ? 0 : 0.5;
  if (kind !== 'train') return 1;
  return card === 'GA' ? 0 : card === 'half_fare' ? 0.5 : 1;
}

interface Row {
  [k: string]: unknown;
}

async function insert(q: Queryable, table: string, rows: Row[]): Promise<void> {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]!);
  const chunk = Math.max(1, Math.floor(3000 / cols.length));
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const params: unknown[] = [];
    const values = part.map((r) => `(${cols.map((c) => { const v = r[c]; params.push(v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v); return `$${params.length}`; }).join(',')})`);
    await q.query(`insert into ${table} (${cols.join(',')}) values ${values.join(',')}`, params);
  }
}

/** Empties the shop tables (not staff users or settings) and fills them with demo data. */
export async function seedShop(db: SqlClient, opts: SeedOptions = {}): Promise<{ baskets: number; orders: number }> {
  const now = (opts.now ?? new Date()).getTime();
  const days = opts.days ?? 60;
  const nBaskets = opts.baskets ?? 500;
  const r = rng(opts.seed ?? 20261216);

  const customers: Row[] = [];
  const nCustomers = Math.round(nBaskets * 0.24);
  for (let i = 1; i <= nCustomers; i++) {
    const first = r.pick(FIRST);
    const last = r.pick(LAST);
    const guest = r.chance(0.3);
    const mail = `${first}.${last}${i}`.toLowerCase().normalize('NFD').replace(/[^a-z0-9.]/g, '');
    customers.push({
      id: id('C', i),
      swisspass_uid: guest ? null : `sp-${(100000 + i * 7919).toString(36)}`,
      name: `${first} ${last}`,
      email: `${mail}@example.ch`,
      phone: `+41 79 ${String(r.int(100, 999))} ${String(r.int(10, 99))} ${String(r.int(10, 99))}`,
      travel_cards: guest ? [] : [...r.pick(CARDS)],
      created_at: iso(now - days * DAY - r.int(0, 200) * DAY),
    });
  }

  // Saved companions: a partner and children for some customers, so they can book for the family.
  const companions: Row[] = [];
  const family = new Map<string, Person[]>();
  const self = new Map<string, Person>();
  let nCompanion = 0;
  for (const c of customers) {
    const [first, last] = String(c.name).split(' ') as [string, string];
    self.set(c.id as string, { first, last, birth: now - r.int(24, 68) * YEAR - r.int(0, 364) * DAY, card: (c.travel_cards as string[])[0] ?? null, companion_id: null });
    if (!c.swisspass_uid || !r.chance(0.45)) continue;
    const people: Person[] = [];
    const add = (p: Omit<Person, 'companion_id'>, relation: string) => {
      const cid = id('CP', ++nCompanion);
      companions.push({ id: cid, customer_id: c.id, first_name: p.first, last_name: p.last, birth_date: day(p.birth), travel_card: p.card, relation, created_at: c.created_at });
      people.push({ ...p, companion_id: cid });
    };
    if (r.chance(0.85)) add({ first: r.pick(FIRST), last, birth: now - r.int(26, 60) * YEAR - r.int(0, 364) * DAY, card: r.pick([null, 'half_fare', 'half_fare', 'GA']) }, 'partner');
    for (let k = r.int(0, 3); k > 0; k--) add({ first: r.pick(FIRST), last, birth: now - r.int(1, 15) * YEAR - r.int(0, 364) * DAY, card: r.chance(0.5) ? 'junior' : null }, 'child');
    if (people.length) family.set(c.id as string, people);
  }

  const baskets: Row[] = [];
  const items: Row[] = [];
  const orders: Row[] = [];
  const bookings: Row[] = [];
  const tickets: Row[] = [];
  const travellerRows: Row[] = [];
  const refunds: Row[] = [];
  const events: Row[] = [];
  let nItem = 0, nOrder = 0, nBooking = 0, nTicket = 0, nRefund = 0;
  const ev = (e: Row) => events.push({ basket_id: null, order_id: null, status: 'ok', duration_ms: null, payload: {}, ...e });

  for (let b = 1; b <= nBaskets; b++) {
    // More baskets recently and at weekends: the demo grows.
    const dayBack = Math.floor(Math.pow(r.next(), 1.35) * days);
    const dayStart = now - dayBack * DAY;
    const wd = new Date(dayStart).getUTCDay();
    if ((wd === 0 || wd === 6) === false && r.chance(0.12)) continue;
    const created = dayStart - (dayStart % DAY) + r.int(6, 21) * HOUR + r.int(0, 59) * MIN;
    if (created > now) continue;
    const basketId = id('B', b);
    const source = r.weighted([['paths_deeplink', 5], ['catalogue', 3], ['embed', 2]] as const);
    const customer = r.chance(0.82) ? r.pick(customers) : null;
    // Travel party: the booker, then saved companions in order, or people entered for this trip.
    const fam = customer ? family.get(customer.id as string) ?? [] : [];
    const size = fam.length && r.chance(0.6) ? 1 + r.int(1, fam.length) : r.weighted([[1, 6], [2, 3], [3, 1], [4, 1]] as const);
    const booker: Person = customer ? self.get(customer.id as string)! : { first: r.pick(FIRST), last: r.pick(LAST), birth: now - r.int(20, 70) * YEAR, card: null, companion_id: null };
    // Sometimes the booker stays home (a parent booking for the children): then the party has no booker row.
    const bookerTravels = !(fam.length >= 2 && size > 1 && r.chance(0.08));
    const party: Person[] = bookerTravels ? [booker] : [];
    for (let k = 0; party.length < size; k++) {
      party.push(fam[k] ?? { first: r.pick(FIRST), last: r.chance(0.5) ? booker.last : r.pick(LAST), birth: now - (r.chance(0.7) ? r.int(18, 70) : r.int(2, 15)) * YEAR - r.int(0, 364) * DAY, card: r.pick([null, null, 'half_fare', 'GA']), companion_id: null });
    }
    const mix = r.weighted([['combined', source === 'catalogue' ? 2 : 6], ['train', 2], ['ondemand', source === 'catalogue' ? 5 : 2], ['pass', 1]] as const);
    const dep = created + r.int(1, 14) * DAY + r.int(-3, 3) * HOUR;
    // A pass is personal: its basket has one traveller, the holder (as in the shop).
    if (mix === 'pass') { const holder = party.find((x) => (dep - x.birth) / YEAR >= 16) ?? party[0]!; party.length = 0; party.push(holder); }
    const party0 = travellerRows.length;
    party.forEach((p, k) => travellerRows.push({ id: `${basketId}-P${k + 1}`, basket_id: basketId, position: k, is_booker: bookerTravels && k === 0, companion_id: p.companion_id, first_name: p.first, last_name: p.last, birth_date: day(p.birth), type: fareType(p.birth, dep), travel_card: p.card, osdm_passenger_ref: `pax-${k + 1}` }));
    const tvl = travellerRows.slice(party0).map((t, k) => ({ traveller_id: t.id as string, type: t.type as string, reduction: t.travel_card as string | null, age: (dep - party[k]!.birth) / YEAR }));
    // Each item lists every traveller with their share (OSDM prices per passenger).
    const shares = new Map<Row, number[]>();
    const priced = (row: Row, kind: string, base: number) => {
      const per = tvl.map((t) => round2(base * factor(kind, t.type, t.reduction, t.age)));
      shares.set(row, per);
      row.price_chf = round2(per.reduce((a, b) => a + b, 0));
      return row;
    };
    const paying = Math.max(1, tvl.filter((t) => t.type !== 'infant').length);
    const bItems: Row[] = [];
    if (mix === 'combined' || mix === 'train') {
      // A combined trip ends where the shuttle zone starts (Göschenen or Andermatt).
      const t = r.pick(mix === 'combined' ? TRAINS.filter((x) => x.to === 'Göschenen' || x.to === 'Andermatt') : TRAINS);
      bItems.push(priced({ kind: 'train', operator: 'SBB', gateway: 'smapi', zone: null, from_name: t.from, to_name: t.to, departure: iso(dep), requested_time: null, proposed_time: null }, 'train', t.price));
    }
    if (mix === 'combined' || mix === 'ondemand') {
      const trainTo = bItems[0]?.to_name;
      const s = trainTo ? r.pick(SHUTTLES.filter((x) => x.from.startsWith(trainTo as string))) : r.pick(SHUTTLES);
      const req = inService(dep + (mix === 'combined' ? r.int(80, 150) * MIN : 0));
      const shift = r.chance(0.35) ? r.pick([10, 15, 20, 30, -10]) * MIN : 0;
      bItems.push(priced({ kind: 'ondemand', operator: 'mybuxi', gateway: 'ondemand', zone: ZONE, from_name: s.from, to_name: s.to, departure: iso(req + shift), requested_time: iso(req), proposed_time: shift ? iso(req + shift) : null }, 'ondemand', s.price));
    }
    if (mix === 'pass') {
      const p = r.pick(PASSES);
      bItems.push(priced({ kind: 'pass', operator: 'mybuxi', gateway: 'ondemand', zone: ZONE, from_name: p.name, to_name: null, departure: iso(dep), requested_time: null, proposed_time: null }, 'pass', p.price));
    }
    // A party that all travels free on the train (GA, Junior card, infants) still buys seat reservations.
    for (const it of bItems) {
      if (it.kind !== 'train' || it.price_chf !== 0) continue;
      shares.set(it, tvl.map((t, k) => (t.type !== 'infant' || (paying === 1 && k === 0 && tvl.every((x) => x.type === 'infant')) ? 5 : 0)));
      it.price_chf = 5 * paying;
    }

    const age = now - created;
    const status = age < 40 * MIN
      ? r.weighted([['open', 3], ['checkout', 2], ['paid', 4]] as const)
      : r.weighted([['paid', 46], ['abandoned', 30], ['expired', 10]] as const);
    const extended = status !== 'open' && r.chance(0.08) ? 1 : 0;
    // An extended hold: the customer stayed on the basket longer before checking out.
    const checkoutAt = status === 'open' ? null : status === 'abandoned' && r.chance(0.55) ? null : created + r.int(2, 9) * MIN + extended * r.int(12, 18) * MIN;
    const holdExp = created + r.int(14, 25) * MIN;
    const paidAt = status === 'paid' ? (checkoutAt ?? created + 5 * MIN) + r.int(1, 4) * MIN : null;
    const partner = source === 'embed' ? r.pick(PARTNER_SITES) : null;
    const firstItem = bItems[0]!;
    baskets.push({
      id: basketId,
      customer_id: customer?.id ?? null,
      source,
      partner_site: partner,
      paths_payload: source === 'catalogue' ? null : { from: firstItem.from_name, to: bItems[bItems.length - 1]!.to_name, departure: firstItem.departure, legs: bItems.length },
      status,
      checkout_at: checkoutAt ? iso(checkoutAt) : null,
      paid_at: paidAt ? iso(paidAt) : null,
      hold_expires_at: iso(holdExp + extended * 20 * MIN),
      extended_count: extended,
      created_at: iso(created),
      updated_at: iso(paidAt ?? checkoutAt ?? created + MIN),
    });
    ev({ basket_id: basketId, source: 'shop', direction: 'internal', type: 'basket_created', payload: { source, partner_site: partner }, ts: iso(created) });
    if (customer?.swisspass_uid) {
      ev({ basket_id: basketId, source: 'swisspass', direction: 'inbound', type: 'signed_in', duration_ms: r.int(120, 460), payload: { sub: customer.swisspass_uid }, ts: iso(created + 60_000) });
    }
    for (const it of bItems) {
      const itemId = id('I', ++nItem);
      const offerId = `${it.gateway === 'smapi' ? 'smapi' : 'odm'}-of-${(nItem * 104729).toString(36)}`;
      items.push({ id: itemId, basket_id: basketId, offer_id: offerId, offer_expires_at: iso(holdExp), ...it, travellers: tvl.map(({ age: _age, ...t }, k) => ({ ...t, price_chf: shares.get(it)![k] })) });
      ev({ basket_id: basketId, source: it.gateway === 'smapi' ? 'osdm_smapi' : 'osdm_ondemand', direction: 'outbound', type: 'offers_priced', duration_ms: r.int(120, 900), payload: { offer_id: offerId, price_chf: it.price_chf }, ts: iso(created + 90_000) });
    }
    if (extended) ev({ basket_id: basketId, source: 'shop', direction: 'internal', type: 'hold_extended', payload: { gateway: bItems[0]!.gateway, new_expiry: iso(holdExp + 20 * MIN) }, ts: iso(Math.min(holdExp - 2 * MIN, (checkoutAt ?? holdExp) - MIN)) });
    if (checkoutAt) ev({ basket_id: basketId, source: 'stripe', direction: 'outbound', type: 'checkout_started', duration_ms: r.int(90, 400), payload: { id: `cs_test_${basketId}` }, ts: iso(checkoutAt) });
    if (status === 'abandoned' || status === 'expired') {
      ev({ basket_id: basketId, source: 'shop', direction: 'internal', type: status === 'expired' ? 'hold_released' : 'basket_abandoned', ts: iso(holdExp + extended * 20 * MIN) });
      if (checkoutAt) ev({ basket_id: basketId, source: 'stripe', direction: 'webhook', type: 'payment_failed', ts: iso(holdExp + extended * 20 * MIN + MIN) });
    }
    if (status !== 'paid' || !paidAt) continue;

    const total = round2(bItems.reduce((s, it) => s + (it.price_chf as number), 0));
    const orderId = id('O', ++nOrder);
    const pi = `pi_test_${(nOrder * 7919).toString(36)}`;
    ev({ basket_id: basketId, order_id: orderId, source: 'stripe', direction: 'webhook', type: 'payment_succeeded', payload: { payment_intent: pi, amount_chf: total }, ts: iso(paidAt) });
    let orderStatus: 'paid' | 'partially_refunded' | 'refunded' = 'paid';
    const byOp = new Map<string, Row[]>();
    for (const it of bItems) byOp.set(it.operator as string, [...(byOp.get(it.operator as string) ?? []), it]);
    const orderBookings: Row[] = [];
    let orderTickets = 0;
    for (const [op, its] of byOp) {
      const bkId = id('BK', ++nBooking);
      const gw = its[0]!.gateway as string;
      const src = gw === 'smapi' ? 'osdm_smapi' : 'osdm_ondemand';
      const amount = round2(its.reduce((s, it) => s + (it.price_chf as number), 0));
      const bk: Row = { id: bkId, order_id: orderId, basket_id: basketId, operator: op, gateway: gw, gateway_booking_id: `${gw}-bk-${(nBooking * 15485863).toString(36)}`, prebooking_expires_at: iso(holdExp), status: 'fulfilled', amount_chf: amount, created_at: iso(paidAt - 30_000) };
      orderBookings.push(bk);
      ev({ basket_id: basketId, order_id: orderId, source: src, direction: 'outbound', type: 'hold_placed', duration_ms: r.int(200, 1200), payload: { booking: bk.gateway_booking_id, status: 'provisional' }, ts: iso(paidAt - 30_000) });
      ev({ basket_id: basketId, order_id: orderId, source: src, direction: 'outbound', type: 'booking_confirmed', duration_ms: r.int(200, 1500), payload: { booking: bk.gateway_booking_id, status: 'confirmed' }, ts: iso(paidAt + 20_000) });
      travellerRows.slice(party0).forEach((t, k) => {
        orderTickets++;
        tickets.push({ id: id('T', ++nTicket), booking_id: bkId, traveller_id: t.id, traveller: `${t.first_name} ${t.last_name}`, qr_payload: `${op}:${bkId}:${k}`, pdf_url: `/tickets/${bkId}-${k}.pdf`, issued_at: iso(paidAt + 25_000), resent_count: 0, status: 'valid' });
      });
      if (op === 'mybuxi' && its[0]!.proposed_time) ev({ basket_id: basketId, order_id: orderId, source: 'osdm_ondemand', direction: 'webhook', type: 'ride_status', payload: { status: 'TIME_CONFIRMED', proposed_time: its[0]!.proposed_time }, ts: iso(paidAt + 40_000) });
    }
    ev({ basket_id: basketId, order_id: orderId, source: 'shop', direction: 'internal', type: 'tickets_sent', payload: { count: orderTickets }, ts: iso(paidAt + 30_000) });
    if (r.chance(0.06) && paidAt + HOUR < now) {
      const bk = r.pick(orderBookings);
      const full = orderBookings.length === 1;
      const amount = bk.amount_chf as number;
      const refundAt = Math.min(now, paidAt + r.int(1, 48) * HOUR);
      refunds.push({ id: id('R', ++nRefund), order_id: orderId, booking_id: bk.id, amount_chf: amount, reason: r.pick(['Customer request', 'Trip cancelled', 'Shuttle could not serve the trip', 'Duplicate purchase']), osdm_refund_offer_id: `rfo-${nRefund}`, stripe_refund_id: `re_test_${nRefund}`, created_by: 'customer', created_at: iso(refundAt) });
      bk.status = 'cancelled';
      for (const tk of tickets) if (tk.booking_id === bk.id) tk.status = 'cancelled';
      orderStatus = full ? 'refunded' : 'partially_refunded';
      ev({ basket_id: basketId, order_id: orderId, source: 'stripe', direction: 'webhook', type: 'refunded', payload: { amount_chf: amount }, ts: iso(refundAt) });
    }
    orders.push({ id: orderId, number: '', basket_id: basketId, customer_id: customer?.id ?? null, stripe_checkout_session_id: `cs_test_${basketId}`, stripe_payment_intent_id: pi, total_chf: total, status: orderStatus, created_at: iso(paidAt) });
    bookings.push(...orderBookings);
  }

  // Order numbers as the shop writes them (P-<year>-<6 digits>), in the order they were paid; the shop goes on from the highest.
  const perYear = new Map<string, number>();
  for (const o of [...orders].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))) {
    const y = String(o.created_at).slice(0, 4);
    const n = (perYear.get(y) ?? 0) + 1;
    perYear.set(y, n);
    o.number = `P-${y}-${String(n).padStart(6, '0')}`;
  }

  // Shuttle searches that never got an offer (outside service hours, no seat, too short notice).
  const nNoOffer = Math.round(nBaskets * 0.12);
  for (let i = 0; i < nNoOffer; i++) {
    const t = now - Math.floor(Math.pow(r.next(), 1.3) * days * DAY);
    const s = r.pick(SHUTTLES);
    ev({ source: 'osdm_ondemand', direction: 'outbound', type: 'offers_priced', status: 'no_offer', duration_ms: r.int(150, 700), payload: { zone: ZONE, from: s.from, to: s.to, requested_time: iso(t + r.int(1, 48) * HOUR), reason: r.weighted([['outside_service_hours', 4], ['no_seat', 3], ['min_notice', 2]] as const) }, ts: iso(t) });
  }
  events.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));

  await db.tx(async (q) => {
    for (const t of ['event', 'refund', 'ticket', 'booking', 'orders', 'basket_item', 'traveller', 'basket', 'companion', 'customer']) await q.query(`delete from ${t}`);
    await insert(q, 'customer', customers);
    await insert(q, 'companion', companions);
    await insert(q, 'basket', baskets);
    await insert(q, 'traveller', travellerRows);
    await insert(q, 'basket_item', items);
    await insert(q, 'orders', orders);
    await insert(q, 'booking', bookings);
    await insert(q, 'ticket', tickets);
    await insert(q, 'refund', refunds);
    await insert(q, 'event', events);
  });
  return { baskets: baskets.length, orders: orders.length };
}
