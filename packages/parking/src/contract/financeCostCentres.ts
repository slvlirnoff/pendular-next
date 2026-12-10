/**
 * G7: Finance per cost centre, shared by the API and mock mode. Parking net from the ledger
 * (travel refunds left out), travel claims = the ledger's travel refunds (paid with the salary of
 * their payroll month), pool vehicles = returned bookings at their internal price, by start day.
 * Costs are negative, like ledger costs, so the three add up to what a cost centre was charged.
 */
import type { FinanceView } from './dto.js';
import type { IsoDate, IsoMonth, LedgerLine } from '../types.js';
import { lastOfMonth } from '../engine/dates.js';
import { fleetChargesByCostCentre, fleetReportInputOf, type FleetReportStore } from './fleetReport.js';

type MonthYtd = { month: number; yearToDate: number };
const r2 = (x: number) => Math.round(x * 100) / 100;

export function financeByCostCentre(
  ledger: ReadonlyMap<IsoMonth, readonly LedgerLine[]>,
  month: IsoMonth,
  fleet: FleetReportStore | null,
  siteId?: string,
): { byCostCentre: FinanceView['byCostCentre']; mobility?: FinanceView['mobility'] } {
  const year = month.slice(0, 4);
  const upTo = [...ledger.keys()].filter((m) => m.slice(0, 4) === year && m <= month);
  const at = new Map<string, { parking: MonthYtd; fleet: MonthYtd; claims: MonthYtd }>();
  const row = (cc: string) => at.get(cc) ?? at.set(cc, { parking: { month: 0, yearToDate: 0 }, fleet: { month: 0, yearToDate: 0 }, claims: { month: 0, yearToDate: 0 } }).get(cc)!;
  const add = (x: MonthYtd, chf: number, thisMonth: boolean) => {
    x.yearToDate = r2(x.yearToDate + chf);
    if (thisMonth) x.month = r2(x.month + chf);
  };
  for (const m of upTo) for (const l of ledger.get(m) ?? []) add(l.kind === 'travelRefund' ? row(l.costCentre).claims : row(l.costCentre).parking, l.chf, m === month);
  let fleetTotal: MonthYtd | null = null;
  if (fleet) {
    const today = fleet.today();
    const cap = (d: IsoDate) => (d < today ? d : today);
    const monthFrom = `${month}-01`;
    const end = cap(lastOfMonth(month));
    if (end >= `${year}-01-01`) {
      const input = fleetReportInputOf(fleet, `${year}-01-01`, end, siteId);
      const ytd = fleetChargesByCostCentre(input);
      const inMonth = end >= monthFrom ? fleetChargesByCostCentre({ ...input, from: monthFrom }) : new Map<string, number>();
      for (const [cc, chf] of ytd) add(row(cc).fleet, -chf, false);
      for (const [cc, chf] of inMonth) row(cc).fleet.month = r2(row(cc).fleet.month - chf);
    }
    fleetTotal = { month: 0, yearToDate: 0 };
  }
  const ccs = [...at.keys()].sort();
  const byCostCentre = ccs.map((cc) => {
    const x = at.get(cc)!;
    return { costCentre: cc, month: x.parking.month, yearToDate: x.parking.yearToDate, ...(fleet ? { fleet: x.fleet } : {}), claims: x.claims };
  });
  const total = (f: (x: { parking: MonthYtd; fleet: MonthYtd; claims: MonthYtd }) => MonthYtd): MonthYtd => ({
    month: r2([...at.values()].reduce((a, x) => a + f(x).month, 0)),
    yearToDate: r2([...at.values()].reduce((a, x) => a + f(x).yearToDate, 0)),
  });
  return fleetTotal ? { byCostCentre, mobility: { fleet: total((x) => x.fleet), claims: total((x) => x.claims) } } : { byCostCentre };
}
