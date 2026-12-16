/**
 * The catalogue: on-demand zones of the national GTFS-Flex feed (opentransportdata.swiss, j27,
 * 14.12.2026). Zones whose operator sells through an OSDM gateway Plaza is connected to can be
 * booked here; the others are shown with how to book them. Places are the stops and virtual stops
 * the ride form offers (Gotthard).
 */
import type { PassProduct, Place } from './domain/types.js';

export interface CatalogueZone {
  id: string;
  name: string;
  operator: string;
  runs: string;
  /** 'plaza' = book here; else how the operator takes bookings. */
  booking: 'plaza' | 'phone' | 'app' | 'web';
  bookingNote?: string;
  /** Gateway zone id, when bookable. */
  gatewayZone?: string;
  /** Service hours, Europe/Zurich: the ride form offers pick-ups only then. `close` past midnight belongs to the day before. */
  hours?: { open: string; close: string; lateClose?: string; lateDays?: number[] };
}

export const ZONES: CatalogueZone[] = [
  { id: 'gotthard', name: 'Gotthard', operator: 'mybuxi', runs: 'daily 06:00–01:00, Fri/Sat to 02:00', booking: 'plaza', gatewayZone: 'odv_31', hours: { open: '06:00', close: '01:00', lateClose: '02:00', lateDays: [5, 6] } },
  { id: 'belp', name: 'Belp', operator: 'mybuxi', runs: 'Mon–Fri 06:00–00:40, weekend from 07:00', booking: 'app', bookingNote: 'mybuxi app' },
  { id: 'emmental', name: 'Emmental', operator: 'mybuxi', runs: 'daily 05:25–00:00', booking: 'app', bookingNote: 'mybuxi app' },
  { id: 'herzogenbuchsee', name: 'Herzogenbuchsee', operator: 'mybuxi', runs: 'daily 06:05–00:40', booking: 'web', bookingNote: 'ebuxi.ch' },
  { id: 'toggenburg', name: 'Toggenburg', operator: 'mybuxi', runs: 'daily 06:30–00:30', booking: 'app', bookingNote: 'mybuxi app' },
  { id: 'publicar-vaud', name: 'Publicar Vaud', operator: 'PostAuto', runs: 'weekends', booking: 'phone', bookingNote: '0800 60 30 60' },
  { id: 'publicar-appenzell', name: 'Publicar Appenzell', operator: 'PostAuto', runs: 'daily 06:00–19:00', booking: 'phone' },
  { id: 'oberegg', name: 'Oberegg-Reute', operator: 'PostAuto', runs: 'evenings 20:30–23:30', booking: 'phone' },
  { id: 'salu', name: 'SALÜ', operator: 'Bus Ostschweiz', runs: 'evenings and nights', booking: 'phone' },
  { id: 'mobicite', name: 'MobiCité', operator: 'TransN', runs: 'evenings and Sundays', booking: 'web' },
  { id: 'tpg-flex', name: 'tpg flex', operator: 'TPG', runs: 'Mon–Fri 06:00–21:00', booking: 'app', bookingNote: 'Padam app' },
];

/** Places in the Gotthard zone (stations by stop number; villages as points). */
export const PLACES: (Place & { id: string; zone: string })[] = [
  { id: 'andermatt-station', zone: 'gotthard', name: 'Andermatt', stop: '8505165', coord: [8.5947, 46.6366] },
  { id: 'goeschenen-station', zone: 'gotthard', name: 'Göschenen', stop: '8505119', coord: [8.5878, 46.6668] },
  { id: 'airolo-station', zone: 'gotthard', name: 'Airolo', stop: '8505201', coord: [8.6094, 46.5285] },
  { id: 'hospental', zone: 'gotthard', name: 'Hospental', stop: '8505164', coord: [8.5694, 46.6191] },
  { id: 'realp', zone: 'gotthard', name: 'Realp', stop: '8505163', coord: [8.5031, 46.5985] },
  { id: 'andermatt-gotthardstrasse', zone: 'gotthard', name: 'Andermatt, Gotthardstrasse', coord: [8.5937, 46.6339] },
  { id: 'andermatt-reuss', zone: 'gotthard', name: 'Andermatt Reuss, Chedi', coord: [8.5995, 46.6372] },
  { id: 'naetschen', zone: 'gotthard', name: 'Nätschen', stop: '8505170', coord: [8.6098, 46.6427] },
];

/**
 * Passes and cards of myBuxi Gotthard (mybuxi.ch/gotthardregion, tariff of 16.12.2023, read 16.12.2026; guest
 * card: andermatt-sedrun-disentis.ch). Prices for one zone: the demo zone odv_31 is one fare zone. The price
 * charged comes from the operator's offer; these are for the catalogue.
 */
export interface CataloguePass {
  product: PassProduct;
  operator: string;
  zone: string;
  /** Centimes. */
  price: number;
  days?: number;
  rides?: number;
  personal: boolean;
}
export const PASSES: CataloguePass[] = [
  { product: 'MYBUXI_WEEK', operator: 'mybuxi', zone: 'gotthard', price: 6000, days: 7, personal: true },
  { product: 'MYBUXI_MONTH', operator: 'mybuxi', zone: 'gotthard', price: 9000, days: 30, personal: true },
  { product: 'MYBUXI_10', operator: 'mybuxi', zone: 'gotthard', price: 5500, rides: 10, personal: false },
];
/** Cards a traveller shows for a discount on single rides (not sold here). */
export const DISCOUNT_CARDS = [
  { kind: 'gotthard-member', percent: 10, note: 'Ski pass Andermatt-Sedrun-Disentis' },
  { kind: 'andermatt-guest', percent: 10, note: 'Guest card of the Andermatt hotels' },
] as const;
/** Single ride fare and the child rule, as published. */
export const RIDE_FARE = { price: 800, extraZone: 500, freeUnder: 12, halfUnder: 16 };
