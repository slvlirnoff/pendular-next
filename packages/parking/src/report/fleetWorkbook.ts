/**
 * F8: Scope 3 category 6 (business travel) workbook, beside the category 7 one (`scope3Workbook`):
 * totals by site and mode, one line a trip, what each cost centre was charged, the factors and
 * the method. Pure: the API and the mock build the same file.
 */
import { REPORT_MODE_NAMES, REPORT_MODES, type CostCentreLine, type TripFootprint } from '../contract/fleetReport.js';
import type { TravelPolicy } from '../types.js';
import { type CellValue, type Sheet, writeXlsx } from './xlsx.js';

const BASIS: Record<TripFootprint['basis'], string> = { odometer: 'Pool vehicle odometer', option: 'Trip search (Paths)', estimate: 'Distance estimate' };
const FACTOR_NAMES: Record<string, string> = { pt: 'Public transport', ev: 'Electric car', car: 'Petrol car', van: 'Van', ebike: 'E-bike', none: 'None' };
const r2 = (x: number) => Math.round(x * 100) / 100;
const t = (kg: number) => Math.round(kg) / 1000;

export function scope3Cat6Workbook(
  foot: TripFootprint[],
  lines: CostCentreLine[],
  meta: { year: number; generatedAt: string; company: string; policy: TravelPolicy; siteName(id: string): string },
): Uint8Array {
  const sites = [...new Set(foot.map((f) => f.siteId ?? ''))].sort();
  const bySiteMode: CellValue[][] = [];
  for (const s of sites) {
    for (const m of REPORT_MODES) {
      const xs = foot.filter((f) => (f.siteId ?? '') === s && f.mode === m);
      if (!xs.length) continue;
      const km = xs.reduce((a, f) => a + f.km, 0);
      const kg = xs.reduce((a, f) => a + f.co2Kg, 0);
      bySiteMode.push([s ? meta.siteName(s) : 'No site', REPORT_MODE_NAMES[m], xs.length, km, t(kg), km ? r2((kg * 1000) / km) : null, km ? xs.filter((f) => f.basis === 'estimate').reduce((a, f) => a + f.km, 0) / km : 0]);
    }
  }
  const totalKm = foot.reduce((a, f) => a + f.km, 0);
  const totalKg = foot.reduce((a, f) => a + f.co2Kg, 0);
  const estimatedKm = foot.filter((f) => f.basis === 'estimate').reduce((a, f) => a + f.km, 0);
  const video = foot.filter((f) => f.mode === 'video');
  const sheets: Sheet[] = [
    {
      name: 'Scope 3 cat 6',
      columns: [
        { header: 'Site', type: 'text' },
        { header: 'Mode', type: 'text', width: 18 },
        { header: 'Trips', type: 'int' },
        { header: 'Km', type: 'int' },
        { header: 't CO2e', type: 'num2' },
        { header: 'g CO2e per km', type: 'num2' },
        { header: 'Share of km estimated', type: 'pct' },
      ],
      rows: bySiteMode,
      footer: [['Total', null, foot.length, totalKm, t(totalKg), totalKm ? r2((totalKg * 1000) / totalKm) : null, totalKm ? estimatedKm / totalKm : 0]],
    },
    {
      name: 'Trips',
      columns: [
        { header: 'Date', type: 'date' },
        { header: 'Trip', type: 'text' },
        { header: 'Employee ID', type: 'text' },
        { header: 'Site', type: 'text' },
        { header: 'To', type: 'text', width: 34 },
        { header: 'Mode', type: 'text', width: 18 },
        { header: 'Factor', type: 'text' },
        { header: 'Km', type: 'int' },
        { header: 'kg CO2e', type: 'num1' },
        { header: 'Km from', type: 'text', width: 22 },
        { header: 'Cost centre', type: 'text' },
      ],
      rows: [...foot]
        .sort((a, b) => a.date.localeCompare(b.date) || a.tripId.localeCompare(b.tripId))
        .map((f) => [f.date, f.tripId, f.employeeId, f.siteId ? meta.siteName(f.siteId) : null, f.to.label, REPORT_MODE_NAMES[f.mode], FACTOR_NAMES[f.factor] ?? f.factor, f.km, f.co2Kg, BASIS[f.basis], f.costCentre]),
    },
    {
      name: 'By cost centre',
      columns: [
        { header: 'Cost centre', type: 'text' },
        { header: 'Trips', type: 'int' },
        { header: 'Pool bookings', type: 'int' },
        { header: 'Pool km', type: 'int' },
        { header: 'Pool vehicles CHF', type: 'chf' },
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
        { header: 'Factor', type: 'text', width: 20 },
        { header: 'kg CO2e per km', type: 'num2' },
      ],
      rows: Object.entries(meta.policy.co2KgPerKm ?? {}).map(([k, v]) => [FACTOR_NAMES[k] ?? k, v ?? null]),
    },
    {
      kind: 'notes',
      name: 'Notes',
      title: `GHG Protocol Scope 3 category 6 (business travel), ${meta.year}`,
      lines: [
        ['Company', meta.company],
        ['Period', `Calendar year ${meta.year}`],
        ['Generated', meta.generatedAt],
        ['Headline figure', `${t(totalKg).toFixed(2)} t CO2e over ${foot.length} trips and ${totalKm} km.`],
        ['Method', 'Distance-based (GHG Protocol Scope 3 technical guidance, ch. 6): km of each trip (both ways when there is a return) x a factor per km for its mode, summed by site and mode.'],
        ['Km', 'In this order: the pool vehicle\'s odometer (returned bookings), the trip search as it was shown to the employee (Paths), else road km estimated from the straight line x 1.3.'],
        ['Factors', "The company's travel policy (A19); defaults are Pareto's per-km factors. Pool cars use the vehicle's kind (electric, petrol, van)."],
        ['Trips counted', 'Done and planned trips for work with a chosen way to go; cancelled, refused and unplanned searches are left out.'],
        ['Held by video', `${video.length} trips held by video call: no emissions, listed so the avoided trips show.`],
        ['Excluded', 'Commuting (category 7, its own workbook), flights and hotels booked outside Pendular, visitors.'],
        ['Cost centres', 'Pool vehicles at their internal price (per km and per hour), claims as approved (PT tickets, km allowance, parking).'],
        ['GWP', 'IPCC GWP100a, all Kyoto gases as CO2e.'],
      ],
    },
  ];
  return writeXlsx(sheets, { title: `Scope 3 category 6 ${meta.year}`, created: meta.generatedAt });
}
