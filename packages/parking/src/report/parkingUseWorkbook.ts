/**
 * U2 (reports review, 14 Dec): the Parking use page as a workbook. Browser-safe (mock mode makes
 * it too). English headers, as the other workbooks.
 */
import type { ParkingUseView } from '../contract/parkingUse.js';
import { writeXlsx, type Sheet } from './xlsx.js';

const WD: Record<string, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
const GROUP: Record<string, string> = { department: 'Department', contract: 'Contract', distance: 'Home to site', grade: 'Grade' };
const BAND: Record<string, string> = {
  under60: 'Under 60 %',
  '60to79': '60 to 79 %',
  '80to99': '80 to 99 %',
  full: '100 %',
  under5: 'Under 5 km',
  '5to10': '5 to 10 km',
  '10to20': '10 to 20 km',
  '20to40': '20 to 40 km',
  '40plus': '40 km or more',
  unknown: 'Not known',
};
const share = (a: number, b: number) => (b > 0 ? a / b : null);

export function parkingUseWorkbook(v: ParkingUseView, meta: { company: string; generatedAt: string; siteName?: string }): Uint8Array {
  const sheets: Sheet[] = [
    {
      name: 'Summary',
      columns: [
        { header: 'Car park', type: 'text', width: 26 },
        { header: 'Car spaces', type: 'int' },
        { header: 'Permits', type: 'int' },
        { header: 'Median booked', type: 'int' },
        { header: 'P85', type: 'int' },
        { header: 'P95', type: 'int' },
        { header: 'Max', type: 'int' },
        { header: 'Max on', type: 'date' },
        { header: 'Mean', type: 'num1' },
        { header: 'Days at 85 %+', type: 'int' },
        { header: 'Days at 95 %+', type: 'int' },
        { header: 'Day requests still waiting', type: 'int' },
        { header: 'Days with requests waiting', type: 'int' },
        { header: 'Refused day requests', type: 'int' },
        { header: 'Released days', type: 'num1' },
        { header: 'Rebooked', type: 'num1' },
        { header: 'Rebooked share', type: 'pct' },
        { header: 'Day bookings', type: 'int' },
        { header: 'Visitor days', type: 'int' },
      ],
      rows: v.carParks.map((c) => [c.name, c.spaces, c.permits, c.stats.median, c.stats.p85, c.stats.p95, c.stats.max, c.stats.maxDate, c.stats.mean, c.stats.days85, c.stats.days95, c.unmet.requests, c.unmet.days, c.refused.requests, c.releases.released, c.releases.rebooked, share(c.releases.rebooked, c.releases.released), c.dayBookings, c.visitors]),
      footer: [['All', v.total.spaces, v.carParks.reduce((a, c) => a + c.permits, 0), v.total.stats.median, v.total.stats.p85, v.total.stats.p95, v.total.stats.max, v.total.stats.maxDate, v.total.stats.mean, v.total.stats.days85, v.total.stats.days95, v.total.unmet, v.total.unmetDays, v.total.refused, v.total.released, v.total.rebooked, share(v.total.rebooked, v.total.released), v.carParks.reduce((a, c) => a + c.dayBookings, 0), v.carParks.reduce((a, c) => a + c.visitors, 0)]],
    },
    {
      name: 'Days',
      columns: [
        { header: 'Date', type: 'date' },
        { header: 'Car park', type: 'text', width: 26 },
        { header: 'Booked', type: 'int' },
        { header: 'Car spaces', type: 'int' },
        { header: 'Share', type: 'pct' },
        { header: 'Day requests still waiting', type: 'int' },
        { header: 'Refused day requests', type: 'int' },
      ],
      rows: v.carParks.flatMap((c) => c.days.map((d) => [d.date, c.name, d.used, d.spaces, share(d.used, d.spaces), d.unmet, d.refused])),
    },
    {
      name: 'Months',
      columns: [
        { header: 'Month', type: 'text' },
        { header: 'Car park', type: 'text', width: 26 },
        { header: 'Working days', type: 'int' },
        { header: 'Mean booked', type: 'num1' },
        { header: 'Max booked', type: 'int' },
        { header: 'Day requests still waiting', type: 'int' },
        { header: 'Days with requests waiting', type: 'int' },
        { header: 'Refused day requests', type: 'int' },
        { header: 'Released days', type: 'num1' },
        { header: 'Rebooked', type: 'num1' },
        { header: 'Day bookings', type: 'int' },
        { header: 'Visitor days', type: 'int' },
      ],
      rows: v.carParks.flatMap((c) => c.byMonth.map((m) => [m.month, c.name, m.days, m.mean, m.max, m.unmet, m.daysUnmet, m.refused, m.released, m.rebooked, m.dayBookings, m.visitors])),
    },
    {
      name: 'Weekdays',
      columns: [
        { header: 'Car park', type: 'text', width: 26 },
        { header: 'Weekday', type: 'text' },
        { header: 'Days', type: 'int' },
        { header: 'Mean booked', type: 'num1' },
        { header: 'P90 booked', type: 'int' },
        { header: 'Released days', type: 'num1' },
        { header: 'Rebooked', type: 'num1' },
        { header: 'Rebooked share', type: 'pct' },
      ],
      rows: v.carParks.flatMap((c) =>
        c.byWeekday.map((w) => {
          const r = c.releases.byWeekday.find((x) => x.weekday === w.weekday);
          return [c.name, WD[w.weekday] ?? w.weekday, w.days, w.mean, w.p90, r?.released ?? 0, r?.rebooked ?? 0, r ? share(r.rebooked, r.released) : null];
        }),
      ),
    },
    {
      name: 'Permit share',
      columns: [
        { header: 'Grouped by', type: 'text' },
        { header: 'Group', type: 'text', width: 20 },
        { header: 'Staff', type: 'int' },
        { header: 'Permit holders', type: 'int' },
        { header: 'Share', type: 'pct' },
      ],
      rows: v.permitShare.flatMap((g) => g.rows.map((r) => [GROUP[g.by] ?? g.by, g.by === 'contract' || g.by === 'distance' ? (BAND[r.key] ?? r.key) : r.key, r.staff, r.holders, share(r.holders, r.staff)])),
    },
    {
      kind: 'notes',
      name: 'Notes',
      title: `Parking use, ${v.from} to ${v.to}`,
      lines: [
        ['Company', meta.company],
        ['Site', meta.siteName ?? 'All sites'],
        ['Period', `${v.from} to ${v.to} (${v.days} working days)`],
        ['Generated', meta.generatedAt],
        ['Booked', 'Car spaces held by a permit (not released) or booked for the day, at the busiest time of the day. Pool vehicle, motorbike and bike spaces are left out.'],
        ['P85, P95', 'Booked spaces on the day busier than 85 % (95 %) of the working days.'],
        ['Day requests still waiting', 'Day requests still waiting for a space when the day came.'],
        ['Refused day requests', 'Day requests refused for that day (monthly quota, by the desk).'],
        ['Permit share', 'Permit holders of these car parks on the last day, against the staff of their sites.'],
        ['Source', 'Pendular, GET /api/reports/parking-use.'],
      ],
    },
  ];
  return writeXlsx(sheets, { title: `Parking use ${v.from} to ${v.to}`, created: meta.generatedAt });
}
