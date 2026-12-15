/**
 * F8 / G1: Scope 3 category 6 (business travel) sheets and workbook, beside the category 7 ones
 * (`scope3Workbook`); the climate workbook (climateWorkbook.ts) puts both together. Pool vehicles
 * are the company's own: Scope 1 (fuel car, van) or 2 (electric car, e-bike), in their own sheet,
 * not in cat. 6. Factors: mobitool v3.1 like commuting. Pure: the API and the mock build the same file.
 */
import { REPORT_MODE_NAMES, REPORT_MODES, type CostCentreLine, type TripFootprint } from '../contract/fleetReport.js';
import { DIRECT_FACTORS_VERSION, FACTORS_VERSION, TRAVEL_FACTOR_KEYS, travelGPerKm } from '../climate/factors.js';
import type { TravelFactor } from '../contract/climateTypes.js';
import type { TravelPolicy } from '../types.js';
import { type CellValue, type Sheet, writeXlsx } from './xlsx.js';
import { roundTo } from '../format.js';

const BASIS: Record<TripFootprint['basis'], string> = { odometer: 'Fleet vehicle odometer', option: 'Trip search (Paths)', estimate: 'Distance estimate' };
const FACTOR_NAMES: Record<TravelFactor, string> = { pt: 'Public transport', ev: 'Electric car', car: 'Petrol car', van: 'Van', ebike: 'E-bike', none: 'None' };
const SCOPE_NAMES: Record<TripFootprint['scope'], string> = { cat6: 'Scope 3 cat. 6', scope1: 'Scope 1', scope2: 'Scope 2' };
const r2 = (x: number) => Math.round(x * 100) / 100;
const t = (kg: number) => Math.round(kg) / 1000;
const sumOf = (xs: TripFootprint[], f: (x: TripFootprint) => number) => xs.reduce((a, x) => a + f(x), 0);

/** The category 6 tables and the pool vehicle (Scope 1/2) table, then one line a trip. */
export function cat6Sheets(foot: TripFootprint[], siteName: (id: string) => string, names = { cat6: 'Scope 3 cat 6', fleet: 'Scope 1-2 fleet vehicles', trips: 'Trips' }): Sheet[] {
  const sites = [...new Set(foot.map((f) => f.siteId ?? ''))].sort();
  const cat6 = foot.filter((f) => f.scope === 'cat6');
  const fleet = foot.filter((f) => f.scope !== 'cat6');
  const bySiteMode: CellValue[][] = [];
  for (const s of sites) {
    for (const m of REPORT_MODES) {
      const xs = cat6.filter((f) => (f.siteId ?? '') === s && f.mode === m);
      if (!xs.length) continue;
      const km = sumOf(xs, (f) => f.km);
      const kg = sumOf(xs, (f) => f.co2Kg);
      bySiteMode.push([s ? siteName(s) : 'No site', REPORT_MODE_NAMES[m], xs.length, km, t(kg), t(sumOf(xs, (f) => f.co2KgDirect)), km ? r2((kg * 1000) / km) : null, km ? sumOf(xs.filter((f) => f.basis === 'estimate'), (f) => f.km) / km : 0]);
    }
  }
  const byKind: CellValue[][] = [];
  const kinds: TravelFactor[] = ['car', 'van', 'ev', 'ebike'];
  for (const s of sites) {
    for (const k of kinds) {
      const xs = fleet.filter((f) => (f.siteId ?? '') === s && f.factor === k);
      if (!xs.length) continue;
      byKind.push([s ? siteName(s) : 'No site', FACTOR_NAMES[k], SCOPE_NAMES[xs[0]!.scope], xs.length, sumOf(xs, (f) => f.km), t(sumOf(xs, (f) => f.scopeKg)), t(sumOf(xs, (f) => f.co2Kg)), t(sumOf(xs, (f) => f.co2KgDirect))]);
    }
  }
  const total = (xs: TripFootprint[]) => [xs.length, sumOf(xs, (f) => f.km)];
  return [
    {
      name: names.cat6,
      columns: [
        { header: 'Site', type: 'text' },
        { header: 'Mode', type: 'text', width: 18 },
        { header: 'Trips', type: 'int' },
        { header: 'Person-km', type: 'int' },
        { header: 't CO2e life cycle', type: 'num2' },
        { header: 't CO2e direct', type: 'num2' },
        { header: 'g CO2e per km', type: 'num2' },
        { header: 'Share of km estimated', type: 'pct' },
      ],
      rows: bySiteMode,
      footer: [['Total', null, ...total(cat6), t(sumOf(cat6, (f) => f.co2Kg)), t(sumOf(cat6, (f) => f.co2KgDirect)), null, null]],
    },
    {
      name: names.fleet,
      columns: [
        { header: 'Site', type: 'text' },
        { header: 'Vehicle', type: 'text', width: 16 },
        { header: 'Scope', type: 'text', width: 14 },
        { header: 'Trips', type: 'int' },
        { header: 'Vehicle-km', type: 'int' },
        { header: 't CO2e Scope 1 or 2', type: 'num2' },
        { header: 't CO2e life cycle', type: 'num2' },
        { header: 't CO2e direct', type: 'num2' },
      ],
      rows: byKind,
      footer: [['Total', null, null, ...total(fleet), t(sumOf(fleet, (f) => f.scopeKg)), t(sumOf(fleet, (f) => f.co2Kg)), t(sumOf(fleet, (f) => f.co2KgDirect))]],
    },
    {
      name: names.trips,
      columns: [
        { header: 'Date', type: 'date' },
        { header: 'Trip', type: 'text' },
        { header: 'Employee ID', type: 'text' },
        { header: 'Site', type: 'text' },
        { header: 'To', type: 'text', width: 34 },
        { header: 'Mode', type: 'text', width: 18 },
        { header: 'Scope', type: 'text', width: 14 },
        { header: 'Factor', type: 'text' },
        { header: 'Km', type: 'int' },
        { header: 'kg CO2e life cycle', type: 'num1' },
        { header: 'kg CO2e direct', type: 'num1' },
        { header: 'Km from', type: 'text', width: 22 },
        { header: 'Cost centre', type: 'text' },
      ],
      rows: [...foot]
        .sort((a, b) => a.date.localeCompare(b.date) || a.tripId.localeCompare(b.tripId))
        .map((f) => [f.date, f.tripId, f.employeeId, f.siteId ? siteName(f.siteId) : null, f.to.label, REPORT_MODE_NAMES[f.mode], SCOPE_NAMES[f.scope], FACTOR_NAMES[f.factor], f.km, f.co2Kg, f.co2KgDirect, BASIS[f.basis], f.costCentre]),
    },
  ];
}

/** Rows of the business travel factor table: key, what it is, g CO2e per km life cycle and direct. */
export function travelFactorRows(): CellValue[][] {
  return (['pt', 'car', 'ev', 'van', 'ebike'] as TravelFactor[]).map((f) => [TRAVEL_FACTOR_KEYS[f], FACTOR_NAMES[f], 'person-km', r2(travelGPerKm(f)), r2(travelGPerKm(f, 'direct'))]);
}

/** The method lines of business travel (cat. 6 and pool vehicles), for a Notes sheet. */
export function cat6NoteLines(foot: TripFootprint[]): [string, string][] {
  const cat6 = foot.filter((f) => f.scope === 'cat6');
  const fleet = foot.filter((f) => f.scope !== 'cat6');
  const video = foot.filter((f) => f.mode === 'video');
  return [
    ['Category 6', `${roundTo(t(sumOf(cat6, (f) => f.co2Kg)), 2).toFixed(2)} t CO2e life cycle (${roundTo(t(sumOf(cat6, (f) => f.co2KgDirect)), 2).toFixed(2)} t direct) over ${cat6.length - video.length} trips and ${video.length} meeting${video.length === 1 ? '' : 's'} held by video: train and bus, own car, car sharing, held by video.`],
    ['Fleet vehicles', `${roundTo(t(sumOf(fleet, (f) => f.scopeKg)), 2).toFixed(2)} t CO2e Scope 1 and 2 over ${fleet.length} trips (${roundTo(t(sumOf(fleet, (f) => f.co2Kg)), 2).toFixed(2)} t over the life cycle). The company's own vehicles: Scope 1 is the fuel burnt (petrol car, van: mobitool direct), Scope 2 the electricity (electric car, e-bike: mobitool energy chain, Swiss consumer mix, location-based), not category 6 (GHG Protocol, ch. 6). Shown beside it so business travel reads whole.`],
    ['Method', 'Distance-based (GHG Protocol Scope 3 technical guidance, ch. 6): km of each trip (both ways when there is a return) x a factor per km for its mode, summed by site and mode.'],
    ['Km', "In this order: the fleet vehicle's odometer (returned bookings), the trip search as it was shown to the employee (Paths), else road km estimated from the straight line x 1.3."],
    ['Factors', `mobitool v3.1, as for commuting: public transport = Swiss rail (${TRAVEL_FACTOR_KEYS.pt}); car and car sharing per vehicle-km with one person; electric car; e-bike. No van row in the factor file: vans counted as cars (estimate).`],
    ['Trips counted', 'Done and planned trips for work with a chosen way to go, up to today; cancelled, refused and unplanned searches are left out.'],
    ['Held by video', `${video.length} trips held by video call: no emissions, listed so the avoided trips show.`],
    ['Out of the boundary', 'Flights, hotels and trains booked outside Pendular (no import yet), visitors. Commuting is category 7.'],
  ];
}

export function scope3Cat6Workbook(
  foot: TripFootprint[],
  lines: CostCentreLine[],
  meta: { year: number; generatedAt: string; company: string; policy?: TravelPolicy; siteName(id: string): string },
): Uint8Array {
  const sheets: Sheet[] = [
    ...cat6Sheets(foot, meta.siteName),
    {
      name: 'By cost centre',
      columns: [
        { header: 'Cost centre', type: 'text' },
        { header: 'Trips', type: 'int' },
        { header: 'Pool bookings', type: 'int' },
        { header: 'Pool km', type: 'int' },
        { header: 'Fleet vehicles CHF', type: 'chf' },
        { header: 'Claims', type: 'int' },
        { header: 'Claims CHF', type: 'chf' },
        { header: 't CO2e', type: 'num2' },
      ],
      rows: lines.map((l) => [l.costCentre, l.trips, l.fleetBookings, l.fleetKm, l.fleetChf, l.claims, l.claimsChf, t(l.co2Kg)]),
      footer: [['Total', lines.reduce((a, l) => a + l.trips, 0), lines.reduce((a, l) => a + l.fleetBookings, 0), lines.reduce((a, l) => a + l.fleetKm, 0), r2(lines.reduce((a, l) => a + l.fleetChf, 0)), lines.reduce((a, l) => a + l.claims, 0), r2(lines.reduce((a, l) => a + l.claimsChf, 0)), t(lines.reduce((a, l) => a + l.co2Kg, 0))]],
    },
    {
      name: 'Factors',
      columns: [
        { header: 'Key', type: 'text', width: 30 },
        { header: 'Factor', type: 'text', width: 20 },
        { header: 'Per', type: 'text', width: 13 },
        { header: 'g CO2e life cycle', type: 'num2' },
        { header: 'g CO2e direct', type: 'num2' },
      ],
      rows: travelFactorRows(),
    },
    {
      kind: 'notes',
      name: 'Notes',
      title: `GHG Protocol Scope 3 category 6 (business travel), ${meta.year}`,
      lines: [
        ['Company', meta.company],
        ['Period', `Calendar year ${meta.year}`],
        ['Generated', meta.generatedAt],
        ...cat6NoteLines(foot),
        ['Cost centres', 'Fleet vehicles at their internal price (per km and per hour), claims as approved (PT tickets, km allowance, parking).'],
        ['Life cycle factors', FACTORS_VERSION],
        ['Direct factors', DIRECT_FACTORS_VERSION],
        ['GWP', 'IPCC GWP100a, all Kyoto gases as CO2e.'],
      ],
    },
  ];
  return writeXlsx(sheets, { title: `Scope 3 category 6 ${meta.year}`, created: meta.generatedAt });
}
