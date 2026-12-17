/**
 * The Plaza tables shared by the webshop (apps/plaza-api) and the admin (apps/plaza-admin-api).
 * Names follow the webshop plan's data model (16 Dec 2026). `order` is a reserved word in SQL,
 * so the table is `orders`. Money is in Swiss francs, as numeric(10,2). Ordered migrations:
 * never edit one that shipped, add the next. A booking keeps its Plaza id when a SMAPI hold is
 * extended (release + rebook); gateway_booking_id then changes.
 */
export const MIGRATIONS: { id: string; sql: string }[] = [
  {
    id: '001_shop',
    sql: `
create table if not exists customer (
  id text primary key,
  swisspass_uid text,
  name text,
  email text,
  phone text,
  travel_cards jsonb not null default '[]',
  anonymised_at timestamptz,
  created_at timestamptz not null default now()
);
create table if not exists basket (
  id text primary key,
  customer_id text references customer(id),
  source text not null check (source in ('paths_deeplink','catalogue','embed')),
  partner_site text,
  paths_payload jsonb,
  status text not null check (status in ('open','checkout','paid','abandoned','expired')),
  checkout_at timestamptz,
  paid_at timestamptz,
  hold_expires_at timestamptz,
  extended_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists basket_created on basket (created_at);
create table if not exists basket_item (
  id text primary key,
  basket_id text not null references basket(id),
  kind text not null check (kind in ('train','ondemand','pass')),
  operator text not null,
  gateway text not null check (gateway in ('smapi','ondemand')),
  offer_id text,
  offer_expires_at timestamptz,
  zone text,
  from_name text,
  to_name text,
  departure timestamptz,
  requested_time timestamptz,
  proposed_time timestamptz,
  travellers jsonb not null default '[]',
  price_chf numeric(10,2) not null
);
create index if not exists basket_item_basket on basket_item (basket_id);
create table if not exists orders (
  id text primary key,
  number text not null unique,
  basket_id text not null references basket(id),
  customer_id text references customer(id),
  stripe_checkout_session_id text,
  stripe_payment_intent_id text,
  total_chf numeric(10,2) not null,
  status text not null check (status in ('paid','partially_refunded','refunded','failed')),
  created_at timestamptz not null default now()
);
create index if not exists orders_created on orders (created_at);
create table if not exists booking (
  id text primary key,
  order_id text not null references orders(id),
  basket_id text not null references basket(id),
  operator text not null,
  gateway text not null check (gateway in ('smapi','ondemand')),
  gateway_booking_id text,
  prebooking_expires_at timestamptz,
  status text not null check (status in ('provisional','confirmed','fulfilled','cancelled')),
  amount_chf numeric(10,2) not null,
  created_at timestamptz not null default now()
);
create index if not exists booking_order on booking (order_id);
create table if not exists ticket (
  id text primary key,
  booking_id text not null references booking(id),
  traveller text not null,
  qr_payload text not null,
  pdf_url text,
  issued_at timestamptz not null default now(),
  resent_count int not null default 0
);
create table if not exists refund (
  id text primary key,
  order_id text not null references orders(id),
  booking_id text references booking(id),
  amount_chf numeric(10,2) not null,
  reason text,
  osdm_refund_offer_id text,
  stripe_refund_id text,
  created_by text,
  created_at timestamptz not null default now()
);
create table if not exists event (
  id bigserial primary key,
  basket_id text,
  order_id text,
  source text not null check (source in ('swisspass','stripe','osdm_ondemand','osdm_smapi','shop','admin')),
  direction text not null check (direction in ('outbound','inbound','webhook','internal')),
  type text not null,
  status text not null default 'ok',
  duration_ms int,
  payload jsonb not null default '{}',
  ts timestamptz not null default now()
);
create index if not exists event_basket on event (basket_id);
create index if not exists event_ts on event (ts);
`,
  },
  {
    id: '002_admin',
    sql: `
create table if not exists staff_user (
  id text primary key,
  email text not null unique,
  name text not null,
  role text not null check (role in ('admin','support','operator')),
  operator text,
  password_hash text not null,
  lang text not null default 'en',
  created_at timestamptz not null default now()
);
create table if not exists audit_log (
  id bigserial primary key,
  staff_id text,
  action text not null,
  target text,
  detail jsonb not null default '{}',
  ts timestamptz not null default now()
);
create table if not exists setting (
  key text primary key,
  value jsonb not null
);
`,
  },
  {
    // Travel party: one person books for others (a spouse, children). OSDM sells per passenger, so every
    // offer, booking and ticket names the travellers it covers. A customer's saved companions prefill the
    // party next time. birth_date decides adult / child / infant fares at the gateway. The booker may not
    // travel (no is_booker row then). travel_card codes: GA, half_fare, junior, or null.
    id: '003_travel_party',
    sql: `
create table if not exists companion (
  id text primary key,
  customer_id text not null references customer(id),
  first_name text,
  last_name text,
  birth_date date,
  travel_card text,
  relation text,
  anonymised_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists companion_customer on companion (customer_id);
create table if not exists traveller (
  id text primary key,
  basket_id text not null references basket(id),
  position int not null,
  is_booker boolean not null default false,
  companion_id text references companion(id),
  first_name text,
  last_name text,
  birth_date date,
  type text not null check (type in ('adult','child','infant')),
  travel_card text,
  osdm_passenger_ref text,
  anonymised_at timestamptz,
  unique (basket_id, position)
);
create index if not exists traveller_basket on traveller (basket_id);
alter table ticket add column if not exists traveller_id text references traveller(id);
create index if not exists booking_basket on booking (basket_id);
create index if not exists ticket_booking on ticket (booking_id);
create index if not exists refund_order on refund (order_id);
create index if not exists event_order on event (order_id);
`,
  },
  {
    // Refund one traveller ("my son can't come"): a refund may name the ticket it covers, and a ticket
    // can be cancelled while the rest of the booking stays valid. basket_item.travellers entries may
    // carry price_chf, the traveller's share of the item (from the OSDM offer's per-passenger price).
    id: '005_ticket_refunds',
    sql: `
alter table ticket add column if not exists status text not null default 'valid' check (status in ('valid','cancelled'));
alter table refund add column if not exists ticket_id text references ticket(id);
create index if not exists refund_ticket on refund (ticket_id);
`,
  },
  {
    // A provider cancels one traveller's ticket (myBuxi: a rider rang the hotline): the ticket says who cancelled
    // and why (a code, the notes stay with the operator); an operator cancel is owed back in full, and stays
    // "refund pending" (refund_pending_chf) until Plaza support pays it back. customer.travel_cards holds the cards
    // SwissPass says the customer has (shared pass schema), read at sign-in.
    id: '006_operator_cancel',
    sql: `
alter table ticket add column if not exists cancelled_by text check (cancelled_by in ('operator','purchaser','support'));
alter table ticket add column if not exists cancel_reason text;
alter table ticket add column if not exists cancelled_at timestamptz;
alter table ticket add column if not exists refund_pending_chf numeric(10,2) not null default 0;
create index if not exists ticket_refund_pending on ticket (refund_pending_chf) where refund_pending_chf > 0;
`,
  },
];

export const OPERATORS = ['SBB', 'mybuxi'] as const;
export const BASKET_SOURCES = ['paths_deeplink', 'catalogue', 'embed'] as const;
export const BASKET_STATUSES = ['open', 'checkout', 'paid', 'abandoned', 'expired'] as const;
export const TRAVELLER_TYPES = ['adult', 'child', 'infant'] as const;
export const ITEM_KINDS = ['train', 'ondemand', 'pass'] as const;
export const EVENT_SOURCES = ['swisspass', 'stripe', 'osdm_ondemand', 'osdm_smapi', 'shop', 'admin'] as const;
export const MOCKS = ['swisspass', 'stripe', 'osdm_ondemand', 'osdm_smapi'] as const;
export type MockMode = 'normal' | 'slow' | 'failing';
