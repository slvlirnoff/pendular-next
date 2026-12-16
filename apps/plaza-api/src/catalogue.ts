/**
 * The catalogue: on-demand zones of the national GTFS-Flex feed (opentransportdata.swiss, j27,
 * 14.12.2026). Zones whose operator sells through an OSDM gateway Plaza is connected to can be
 * booked here; the others are shown with how to book them. Places are the stops and virtual stops
 * the ride form offers (Gotthard).
 */
import type { Place } from './domain/types.js';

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
}

export const ZONES: CatalogueZone[] = [
  { id: 'gotthard', name: 'Gotthard', operator: 'mybuxi', runs: 'daily 06:00–01:00, Fri/Sat to 02:00', booking: 'plaza', gatewayZone: 'odv_31' },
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
  { id: 'andermatt-station', zone: 'gotthard', name: 'Andermatt, station', stop: '8505165', coord: [8.5947, 46.6366] },
  { id: 'goeschenen-station', zone: 'gotthard', name: 'Göschenen, station', stop: '8505119', coord: [8.5878, 46.6668] },
  { id: 'airolo-station', zone: 'gotthard', name: 'Airolo, station', stop: '8505201', coord: [8.6094, 46.5285] },
  { id: 'hospental', zone: 'gotthard', name: 'Hospental, village', stop: '8505164', coord: [8.5694, 46.6191] },
  { id: 'realp', zone: 'gotthard', name: 'Realp, village', stop: '8505163', coord: [8.5031, 46.5985] },
  { id: 'andermatt-gotthardstrasse', zone: 'gotthard', name: 'Andermatt, Gotthardstrasse', coord: [8.5937, 46.6339] },
  { id: 'andermatt-reuss', zone: 'gotthard', name: 'Andermatt Reuss, Chedi', coord: [8.5995, 46.6372] },
  { id: 'naetschen', zone: 'gotthard', name: 'Nätschen', stop: '8505170', coord: [8.6098, 46.6427] },
];
