/** Calls to the Plaza API (same origin; /api is proxied in dev). Errors arrive as plain sentences. */
import type { Basket, Customer, PassKind, PassProduct, Place, SbbProduct, TimeWindow, Traveller } from '../../plaza-api/src/domain/types';
import type { CatalogueProduct } from '../../plaza-api/src/catalogue';
import type { Ticket as TicketRecord } from '../../../packages/schemas/src/index';

export type { TicketRecord };
export type { Basket, Customer, CatalogueProduct, PassKind, PassProduct, Place, SbbProduct, Traveller };

/** A pass in the catalogue (price in centimes, for one zone). */
/** Someone in the signed-in customer's Pocket they may book for. */
export interface PocketPerson {
  account: string;
  via: 'companion' | 'guardian';
  firstName: string;
  lastName: string;
  birthDate?: string;
  /** Their mybuxi passes linked in Pocket, active now (a child's, or a companion who shares passes). */
  passes?: { kind: string; number?: string; validFrom?: string; validUntil?: string; ridesLeft?: number; holder: { firstName: string; lastName: string; birthDate?: string } }[];
  scopes: string[];
}

export interface CataloguePass {
  product: PassProduct;
  operator: string;
  zone: string;
  price: number;
  /** Each further zone (weekly, monthly pass), centimes. */
  furtherZone?: number;
  days?: number;
  rides?: number;
  personal: boolean;
}
/** One of mybuxi's fare zones. */
export interface FareZone { id: string; name: string; summer: boolean; next: string[] }
/** A pass the signed-in customer bought, still valid. */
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
export interface Catalogue {
  zones: Zone[];
  places: CataloguePlace[];
  /** The ride form's first places. */
  defaults: { from: string; to: string };
  fareZones: FareZone[];
  /** Summer zones run from..to ("MM-DD"). */
  summerSeason: { from: string; to: string };
  passes: CataloguePass[];
  /** SBB products without a trip (Day Pass, Saver Day Pass, Swiss Travel Pass). */
  sbbProducts: CatalogueProduct[];
  cards: { kind: PassKind; percent: number }[];
  fare: { price: number; extraZone: number; freeUnder: number; halfUnder: number };
}
export type BasketView = Basket & { total: number };

export interface RideOption {
  tripId: string;
  window: TimeWindow;
  departure: string;
  arrival: string;
  from: Place;
  to: Place;
  service?: string;
  seats?: number;
  fits: boolean;
  /** The operator's fare zones the ride goes through. */
  zones?: { id: string; name: string }[];
  /** The walk to and from the operator's stops, when the place asked is not a stop. */
  walk?: { toPickup?: { name: string; metres: number; minutes: number }; fromDropOff?: { name: string; metres: number; minutes: number } };
}

export interface Zone {
  id: string;
  name: string;
  operator: string;
  runs: string;
  booking: 'plaza' | 'phone' | 'app' | 'web';
  bookingNote?: string;
  live: boolean;
  hours?: { open: string; close: string; lateClose?: string; lateDays?: number[] };
}
/** A place of the ride form: a virtual stop of the operator, by fare zone (`summer`: served in the summer season only). */
export type CataloguePlace = Place & { id: string; zone: string; fareZone?: string; summer?: boolean };

export interface OrderLine {
  id: string;
  orderNo?: string;
  status: Basket['status'];
  total: number;
  paid: number;
  refunded: number;
  travellers: number;
  departure?: string;
  from?: string;
  to?: string;
  segments: ('train' | 'ondemand' | 'pass')[];
}

export interface Config {
  demo: boolean;
  /** Hosted demo: Reset puts back only this visitor's baskets. */
  publicDemo?: boolean;
  partners: { hub?: string; swisspass?: string; stripe?: string; smapi?: string; ondemand?: string; mail?: string; mybuxiPortal?: string };
  plazaEvents: string;
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/** The basket's token from the e-mail link, kept for this tab. */
const token = (id: string) => sessionStorage.getItem(`plaza.t.${id}`);
export const keepToken = (id: string, t: string) => sessionStorage.setItem(`plaza.t.${id}`, t);

/** The language on screen, sent as X-Plaza-Lang so that errors come back in it (App and Pocket set it). */
let apiLang = 'en';
export const setApiLang = (l: string) => {
  apiLang = l;
};
export const langHeader = () => ({ 'x-plaza-lang': apiLang });

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const m = /^\/api\/baskets\/(B-[A-Z0-9]+)/.exec(path);
  const t = m ? token(m[1]!) : null;
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { ...langHeader(), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(t ? { 'x-plaza-token': t } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const j = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
  if (!res.ok) throw new ApiError(res.status, j.error ?? 'error', j.message ?? `HTTP ${res.status}`);
  return j as T;
}

export const api = {
  config: () => call<Config>('GET', '/api/config'),
  me: () => call<{ customer: Customer | null }>('GET', '/api/me'),
  companions: () => call<{ companions: (Traveller & { id: string })[] }>('GET', '/api/companions'),
  logout: () => call<{ logoutUrl: string | null }>('POST', '/api/auth/logout'),
  loginUrl: (returnTo: string, basket?: string, lang?: string) =>
    `/api/auth/login?${new URLSearchParams({ returnTo, ...(basket ? { basket } : {}), ...(lang ? { lang } : {}) })}`,
  catalogue: () => call<Catalogue>('GET', '/api/catalogue'),
  buyPass: (q: { product: PassProduct; date?: string; zones?: string[]; lang: string }) => call<BasketView>('POST', '/api/baskets/passes', q),
  buyProduct: (q: { product: SbbProduct; date: string; travelClass: 1 | 2; lang: string }) => call<BasketView>('POST', '/api/baskets/products', q),
  myPasses: () => call<{ passes: OwnedPass[] }>('GET', '/api/me/passes'),
  /** `fromPlace` / `toPlace`: a place picked on the map in Paths (its id is "picked"). */
  searchRides: (q: { from: string; to: string; date: string; time: string; seats: number; fromPlace?: { name: string; coord: [number, number] }; toPlace?: { name: string; coord: [number, number] }; basketId?: string }) => call<{ at: string; options: RideOption[] }>('POST', '/api/rides/search', q),
  fromPaths: (payload: string, lang: string) => call<BasketView>('POST', '/api/baskets/from-paths', { payload, lang }),
  addRide: (q: { basketId?: string; option: RideOption; seats: number; extras?: string[]; lang: string }) => call<BasketView>('POST', '/api/baskets/rides', q),
  basket: (id: string) => call<BasketView>('GET', `/api/baskets/${id}`),
  rides: (id: string, seg: string) => call<{ at: string; options: RideOption[] }>('GET', `/api/baskets/${id}/segments/${seg}/rides`),
  changeRide: (id: string, seg: string, option: RideOption) => call<BasketView>('POST', `/api/baskets/${id}/segments/${seg}/ride`, { option }),
  removeSegment: (id: string, seg: string) => call<BasketView>('DELETE', `/api/baskets/${id}/segments/${seg}`),
  travellers: (id: string, travellers: Traveller[], contact?: { email: string; phone?: string }) =>
    call<BasketView>('PUT', `/api/baskets/${id}/travellers`, { travellers, ...(contact ? { contact } : {}) }),
  hold: (id: string) => call<BasketView>('POST', `/api/baskets/${id}/hold`),
  extend: (id: string) => call<BasketView>('POST', `/api/baskets/${id}/extend`),
  checkout: (id: string, q: { email: string; phone?: string; accept: boolean }) => call<BasketView>('POST', `/api/baskets/${id}/checkout`, q),
  returned: (id: string, sessionId: string) => call<BasketView>('POST', `/api/baskets/${id}/return`, { sessionId }),
  cancel: (id: string) => call<BasketView>('POST', `/api/baskets/${id}/cancel`),
  refundOffer: (id: string, seg: string) => call<BasketView>('POST', `/api/baskets/${id}/segments/${seg}/refund-offer`),
  refund: (id: string, seg: string) => call<BasketView>('POST', `/api/baskets/${id}/segments/${seg}/refund`),
  travellerRefundOffer: (id: string, traveller: string) => call<BasketView>('POST', `/api/baskets/${id}/travellers/${traveller}/refund-offer`),
  travellerRefund: (id: string, traveller: string) => call<BasketView>('POST', `/api/baskets/${id}/travellers/${traveller}/refund`),
  dropRefundOffer: (id: string) => call<BasketView>('DELETE', `/api/baskets/${id}/refund-offer`),
  rideStatus: (id: string) => call<BasketView>('POST', `/api/baskets/${id}/ride-status`),
  reset: () => call<{ ok: boolean; scope: 'mine' | 'all'; baskets?: number; partners: string }>('POST', '/api/demo/reset'),
  orders: () => call<{ orders: OrderLine[] }>('GET', '/api/me/orders'),
  /** People the signed-in customer may book for, from their Pocket (companions who agreed, their children). */
  pocketPeople: () => call<{ people: PocketPerson[] }>('GET', '/api/pocket/people'),
  /** A traveller's own ticket, by the link the purchaser passed on: what the provider keeps now. */
  ticket: (link: string) => call<{ ticket: TicketRecord; rev: number; linkUntil?: string }>('GET', `/api/tickets/${encodeURIComponent(link)}`),
  pdfUrl: (id: string, seg: string, n: number) => {
    const t = token(id);
    return `/api/baskets/${id}/segments/${seg}/tickets/${n}/ticket.pdf${t ? `?t=${encodeURIComponent(t)}` : ''}`;
  },
};
