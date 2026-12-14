/**
 * The desk's XLSX exports (T10): access list (A7), payroll and finance (A8), Scope 3 category 7
 * (A10). Each table is its own sheet with typed cells, and a "Notes" sheet says where the figures
 * come from. Pure: the API and the mock (fixture API) build the same workbooks.
 */
import type { Scope3Row } from '../contract/dto.js';
import type { ReportData } from './data.js';
import { MODE_NAMES } from './data.js';
import { type CellValue, type Sheet, writeXlsx } from './xlsx.js';

export interface AccessRow {
  date: string;
  carParkId: string;
  carParkName: string;
  plate: string | null;
  arrival: string | null;
  leaves: string | null;
  part: string;
  space?: string | null;
  why: string;
  employeeId: string;
  name: string;
  visitor?: string | null;
}

const WHY: Record<string, string> = { permit: 'Permit', booking: 'Booking', visitor: 'Visitor', carpool: 'Carpool', reducedMobility: 'Reduced mobility' };
const PART: Record<string, string> = { full: 'Full day', am: 'Morning', pm: 'Afternoon', shift: 'Shift' };

/** Access-control list: one sheet per car park, sorted by arrival time then plate. */
export function accessWorkbook(rows: AccessRow[], meta: { date: string; generatedAt: string; company: string; /** One sheet each, in this order, even with nobody expected (R5). */ carParks?: { id: string; name: string }[] }): Uint8Array {
  const byPark = new Map<string, { name: string; rows: AccessRow[] }>();
  for (const cp of meta.carParks ?? []) byPark.set(cp.id, { name: cp.name, rows: [] });
  for (const r of rows) {
    const p = byPark.get(r.carParkId) ?? { name: r.carParkName, rows: [] };
    p.rows.push(r);
    byPark.set(r.carParkId, p);
  }
  const sheets: Sheet[] = [...byPark.values()].map(({ name, rows: rs }) => ({
    name,
    columns: [
      { header: 'Date', type: 'date' },
      { header: 'Expected arrival', type: 'time' },
      { header: 'Expected departure', type: 'time' },
      { header: 'Plate', type: 'text', width: 13 },
      { header: 'Name', type: 'text' },
      { header: 'Visitor', type: 'text' },
      { header: 'Why', type: 'text' },
      { header: 'Slot', type: 'text' },
      { header: 'Space', type: 'text' },
      { header: 'Employee ID', type: 'text' },
      { header: 'Car park', type: 'text' },
    ],
    rows: [...rs]
      .sort((a, b) => (a.arrival ?? '99').localeCompare(b.arrival ?? '99') || (a.plate ?? '').localeCompare(b.plate ?? ''))
      .map((r) => [r.date, r.arrival, r.leaves, r.plate, r.name, r.visitor, WHY[r.why] ?? r.why, PART[r.part] ?? r.part, r.space, r.employeeId, r.carParkName]),
  }));
  if (!sheets.length) sheets.push({ name: 'Access list', columns: [{ header: 'Date', type: 'date' }, { header: 'Plate', type: 'text' }], rows: [] });
  sheets.push({
    kind: 'notes',
    name: 'Notes',
    title: `Access list, ${meta.date}`,
    lines: [
      ['Company', meta.company],
      ['Day', meta.date],
      ['Generated', meta.generatedAt],
      ['Who is on it', 'Permit holders who did not release the day, carpool crews (one line a crew member), granted bookings and visitors.'],
      ['Expected arrival', "The person's usual start (their shift's start for shift workers); the slot's start for a half-day or slot booking. Visitors: not known."],
      ['One line a person', 'A person with two bookings for the same day and slot is listed once.'],
      ['Car parks', 'One sheet per car park, also when nobody is expected there.'],
      ['Source', 'Pendular, GET /api/occupancy/gate (A7 gate list).'],
    ],
  });
  return writeXlsx(sheets, { title: `Access list ${meta.date}`, created: meta.generatedAt });
}

export interface PayrollRow {
  month: string;
  employeeId: string;
  name?: string;
  costCentre: string;
  permitFee: number;
  occasionalFee: number;
  releaseCredit: number;
  subsidies: number;
  net: number;
}

export interface VisitorChargeRow {
  date: string;
  part: string;
  visitor: string;
  hostId: string;
  hostName: string;
  costCentre: string;
  carPark: string;
  chf: number;
}

export interface FinanceSummary {
  lines: { kind: string; basis: string; month: number; yearToDate: number }[];
  /** The month's ledger by cost centre and line, for the cost-centre sheet. */
  costCentreLines?: { costCentre: string; kind: string; chf: number }[];
  /** Visitor bookings charged to the host's cost centre this month. */
  visitors?: VisitorChargeRow[];
  /** G7: `month`/`yearToDate` = parking net; `claims` = travel refunds paid with the salary (also ledger lines). */
  byCostCentre: { costCentre: string; month: number; yearToDate: number; subsidies?: { month: number; yearToDate: number }; claims?: { month: number; yearToDate: number } }[];
  byMonth: { month: string; revenue: number; cost: number }[];
}

const KIND_NAMES: Record<string, string> = {
  permitFee: 'Permit fees',
  occasionalFee: 'Occasional days',
  visitorCharge: 'Visitor charges',
  releaseCredit: 'Release credits',
  closureCredit: 'Closure credits',
  ptSubsidy: 'PT subsidies',
  bikeSubsidy: 'Bike subsidies',
  mobilityBudget: 'Mobility budgets',
  travelRefund: 'Business travel refunds',
  rentedSpaces: 'Rented spaces',
};

const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 100) / 100;

/** Cost centres: the month by line (visitor charges included) when known, and the year to date. */
function costCentreSheet(f: FinanceSummary): Sheet {
  const kinds = Object.keys(KIND_NAMES).filter((k) => f.costCentreLines?.some((l) => l.kind === k && l.chf !== 0));
  const of = (cc: string, kind: string) => sum((f.costCentreLines ?? []).filter((l) => l.costCentre === cc && l.kind === kind).map((l) => l.chf));
  // The ledger month: parking net plus the travel refunds paid with the salary (G7 keeps them apart).
  const rows = f.byCostCentre.map((c) => ({ costCentre: c.costCentre, month: sum([c.month, c.subsidies?.month ?? 0, c.claims?.month ?? 0]), yearToDate: sum([c.yearToDate, c.subsidies?.yearToDate ?? 0, c.claims?.yearToDate ?? 0]) }));
  return {
    name: 'By cost centre',
    columns: [
      { header: 'Cost centre', type: 'text' },
      ...kinds.map((k) => ({ header: KIND_NAMES[k]!, type: 'chf' as const })),
      { header: 'Month', type: 'chf' },
      { header: 'Year to date', type: 'chf' },
    ],
    rows: rows.map((c) => [c.costCentre, ...kinds.map((k) => of(c.costCentre, k)), c.month, c.yearToDate]),
    footer: [['Total', ...kinds.map((k) => sum(rows.map((c) => of(c.costCentre, k)))), sum(rows.map((c) => c.month)), sum(rows.map((c) => c.yearToDate))]],
  };
}

/**
 * Outside review F1: per cost centre, the payroll rows plus the visitor charges against the month of
 * the By cost centre sheet. The difference is 0 when every amount sits on one cost centre.
 */
export function payrollReconciliation(rows: PayrollRow[], f: FinanceSummary): { costCentre: string; payroll: number; visitors: number; total: number; finance: number; difference: number }[] {
  const finance = new Map(f.byCostCentre.map((c) => [c.costCentre, sum([c.month, c.subsidies?.month ?? 0, c.claims?.month ?? 0])]));
  const ccs = [...new Set([...finance.keys(), ...rows.map((r) => r.costCentre)])].sort();
  return ccs.map((cc) => {
    const payroll = sum(rows.filter((r) => r.costCentre === cc).map((r) => r.net));
    const visitors = sum((f.costCentreLines ?? []).filter((l) => l.costCentre === cc && l.kind === 'visitorCharge').map((l) => l.chf));
    const total = sum([payroll, visitors]);
    const fin = finance.get(cc) ?? 0;
    return { costCentre: cc, payroll, visitors, total, finance: fin, difference: sum([total, -fin]) };
  });
}

/** P7: one wage line for the payroll system (employee side: + paid to the person, − deducted). */
export interface WageLine {
  employeeId: string;
  name: string;
  costCentre: string;
  wageCode: string | null;
  wageLabel: string | null;
  chf: number;
  /** "3 days", "15/31 days", "month"… */
  basis: string | null;
  /** The closed month a correction is for. */
  correctionOf: string | null;
}

export type PayrollLayout = 'generic' | 'abacus' | 'sap' | 'swissSalary';

/** P7: column sets per payroll system (headers as their import files name them; a guess to confirm with each customer). */
function wageSheet(month: string, lines: WageLine[], layout: PayrollLayout, changesOnly: boolean): Sheet {
  const name = changesOnly ? `Changes ${month}` : `Wage types ${month}`;
  const last = `${month}-${String(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;
  const text = (l: WageLine) => [l.wageLabel ?? '', l.basis && l.basis !== 'correction' ? l.basis : '', l.correctionOf ? `correction for ${l.correctionOf}` : ''].filter(Boolean).join(', ');
  const total = sum(lines.map((l) => l.chf));
  switch (layout) {
    case 'abacus':
      return {
        name,
        columns: [
          { header: 'MA-Nr', type: 'text' },
          { header: 'Name', type: 'text' },
          { header: 'Lohnart', type: 'text', width: 9 },
          { header: 'Betrag', type: 'chf' },
          { header: 'Periode', type: 'text', width: 9 },
          { header: 'Kostenstelle', type: 'text' },
          { header: 'Text', type: 'text', width: 34 },
        ],
        rows: lines.map((l) => [l.employeeId, l.name, l.wageCode, l.chf, month, l.costCentre, text(l)]),
        footer: [['Total', null, null, total, null, null, null]],
      };
    case 'sap':
      return {
        name,
        columns: [
          { header: 'PERNR', type: 'text' },
          { header: 'LGART', type: 'text', width: 9 },
          { header: 'BETRG', type: 'chf' },
          { header: 'WAERS', type: 'text', width: 7 },
          { header: 'BEGDA', type: 'date' },
          { header: 'ENDDA', type: 'date' },
          { header: 'KOSTL', type: 'text' },
          { header: 'Text', type: 'text', width: 34 },
        ],
        rows: lines.map((l) => [l.employeeId, l.wageCode, l.chf, 'CHF', `${month}-01`, last, l.costCentre, text(l)]),
        footer: [['Total', null, total, null, null, null, null, null]],
      };
    case 'swissSalary':
      return {
        name,
        columns: [
          { header: 'Personalnummer', type: 'text' },
          { header: 'Name', type: 'text' },
          { header: 'Lohnart', type: 'text', width: 9 },
          { header: 'Text', type: 'text', width: 34 },
          { header: 'Betrag', type: 'chf' },
          { header: 'Periode', type: 'text', width: 9 },
        ],
        rows: lines.map((l) => [l.employeeId, l.name, l.wageCode, text(l), l.chf, month]),
        footer: [['Total', null, null, null, total, null]],
      };
    default:
      return {
        name,
        columns: [
          { header: 'Employee ID', type: 'text' },
          { header: 'Name', type: 'text' },
          { header: 'Cost centre', type: 'text' },
          { header: 'Wage type', type: 'text', width: 9 },
          { header: 'Wage type name', type: 'text', width: 22 },
          { header: 'Amount (+ paid, − deducted)', type: 'chf', width: 24 },
          { header: 'Basis', type: 'text' },
          { header: 'Correction of', type: 'text', width: 12 },
        ],
        rows: lines.map((l) => [l.employeeId, l.name, l.costCentre, l.wageCode, l.wageLabel, l.chf, l.basis === 'correction' ? null : l.basis, l.correctionOf]),
        footer: [['Total', null, null, null, null, total, null, null]],
      };
  }
}

/**
 * Payroll for a month (deductions and credits per person), with the finance summary when given.
 * P7: with `wage`, a first sheet of wage lines in the payroll system's layout; `changesOnly` keeps
 * the people with a change or a correction (the caller filters `rows` the same way).
 */
export function payrollWorkbook(
  rows: PayrollRow[],
  meta: { month: string; generatedAt: string; company: string; finance?: FinanceSummary; mock?: boolean; wage?: { lines: WageLine[]; layout: PayrollLayout; changesOnly: boolean; status: 'open' | 'closed' } },
): Uint8Array {
  const w = meta.wage;
  const sheets: Sheet[] = [
    ...(w ? [wageSheet(meta.month, w.lines, w.layout, w.changesOnly)] : []),
    {
      name: `Payroll ${meta.month}`,
      columns: [
        { header: 'Month', type: 'text', width: 9 },
        { header: 'Employee ID', type: 'text' },
        ...(rows.some((r) => r.name) ? [{ header: 'Name', type: 'text' as const }] : []),
        { header: 'Cost centre', type: 'text' },
        { header: 'Permit fee', type: 'chf' },
        { header: 'Occasional days', type: 'chf' },
        { header: 'Release credit', type: 'chf' },
        { header: 'Subsidies', type: 'chf' },
        { header: 'Net (deducted from pay)', type: 'chf', width: 22 },
      ],
      rows: rows.map((r) => [r.month, r.employeeId, ...(rows.some((x) => x.name) ? [r.name ?? null] : []), r.costCentre, r.permitFee, r.occasionalFee, r.releaseCredit, r.subsidies, r.net]),
      footer: [['Total', null, ...(rows.some((x) => x.name) ? [null] : []), null, sum(rows.map((r) => r.permitFee)), sum(rows.map((r) => r.occasionalFee)), sum(rows.map((r) => r.releaseCredit)), sum(rows.map((r) => r.subsidies)), sum(rows.map((r) => r.net))]],
    },
  ];
  const f = meta.finance;
  const upTo = (f?.byMonth ?? []).filter((m) => m.month <= meta.month);
  if (f) {
    sheets.push(
      {
        name: 'Finance summary',
        columns: [
          { header: 'Line', type: 'text', width: 20 },
          { header: 'Basis', type: 'text' },
          { header: 'Month', type: 'chf' },
          { header: 'Year to date', type: 'chf' },
        ],
        rows: f.lines.map((l) => [KIND_NAMES[l.kind] ?? l.kind, l.basis, l.month, l.yearToDate]),
        footer: [['Net', null, sum(f.lines.map((l) => l.month)), sum(f.lines.map((l) => l.yearToDate))]],
      },
      costCentreSheet(f),
      ...(w?.changesOnly
        ? []
        : [
            ((rec) => ({
              name: 'Reconciliation',
              columns: [
                { header: 'Cost centre', type: 'text' as const },
                { header: 'Payroll rows (net)', type: 'chf' as const },
                { header: 'Visitor charges', type: 'chf' as const },
                { header: 'Total', type: 'chf' as const },
                { header: 'By cost centre, month', type: 'chf' as const, width: 20 },
                { header: 'Difference', type: 'chf' as const },
              ],
              rows: rec.map((r) => [r.costCentre, r.payroll, r.visitors, r.total, r.finance, r.difference]),
              footer: [['Total', sum(rec.map((r) => r.payroll)), sum(rec.map((r) => r.visitors)), sum(rec.map((r) => r.total)), sum(rec.map((r) => r.finance)), sum(rec.map((r) => r.difference))]],
            }))(payrollReconciliation(rows, f)) as Sheet,
          ]),
      {
        name: 'By month',
        columns: [
          { header: 'Month', type: 'text', width: 9 },
          { header: 'Revenue', type: 'chf' },
          { header: 'Cost', type: 'chf' },
          { header: 'Net', type: 'chf' },
        ],
        // Outside review F5: up to the export's month, so a month's file shows no later month.
        rows: upTo.map((m) => [m.month, m.revenue, m.cost, Math.round((m.revenue + m.cost) * 100) / 100]),
        footer: [['Year to date', sum(upTo.map((m) => m.revenue)), sum(upTo.map((m) => m.cost)), sum(upTo.map((m) => m.revenue + m.cost))]],
      },
    );
    if (f.visitors) {
      sheets.push({
        name: 'Visitors',
        columns: [
          { header: 'Date', type: 'date' },
          { header: 'Slot', type: 'text' },
          { header: 'Visitor', type: 'text' },
          { header: 'Host', type: 'text' },
          { header: 'Host ID', type: 'text' },
          { header: 'Cost centre charged', type: 'text' },
          { header: 'Car park', type: 'text' },
          { header: 'Charge', type: 'chf' },
        ],
        rows: f.visitors.map((v) => [v.date, PART[v.part] ?? v.part, v.visitor, v.hostName, v.hostId, v.costCentre, v.carPark, v.chf]),
        footer: [['Total', null, null, null, null, null, null, sum(f.visitors.map((v) => v.chf))]],
      });
    }
  }
  sheets.push({
    kind: 'notes',
    name: 'Notes',
    title: `Payroll export, ${meta.month}${meta.mock ? ' (mock data)' : ''}`,
    lines: [
      ...(meta.mock ? [['Mock data', 'Made in mock mode (?mock=1) with fixed prices (CHF 8 a day, 4 a half day) and a simplified PT subsidy: the figures differ from the parking API, which reads the ledger.'] as [string, string]] : []),
      ['Company', meta.company],
      ['Month', meta.month],
      ['Generated', meta.generatedAt],
      ['Signs', 'Positive amounts are deducted from pay (permit, occasional days); credits and subsidies are negative.'],
      ...(w
        ? ([
            ['Wage types', `First sheet: one line a person and wage type, in the ${w.layout} layout. Amounts as on the payslip: + paid to the person, − deducted. Wage type codes come from the company configuration.`],
            ['Month status', w.status === 'closed' ? 'Closed: these lines are frozen. Decisions taken after closing are paid as corrections in the next month.' : 'Open: lines can still change until HR closes the month.'],
            ['Corrections', 'A line with "Correction of" pays the difference for a closed month, decided after it closed.'],
            ...(w.changesOnly ? [['Changes only', 'Only people whose amounts changed since last month, or with a correction.'] as [string, string]] : []),
          ] as [string, string][])
        : []),
      ['Net', 'Permit fee + occasional days + release credit + subsidies, per person, in CHF.'],
      ['Cost centres', "Each row carries the person's cost centre. Travel refunds go to the cost centre of the claim: a refund charged elsewhere is a second row for that person, so the rows summed by cost centre match By cost centre (see Reconciliation)."],
      ['Cut-off', `Amounts as on ${meta.generatedAt.slice(0, 10)}. Days booked after that date are counted in their month but not used yet. By month stops at ${meta.month}.`],
      ['Visitors', "Visitor parking is not deducted from anyone's pay: it is charged to the host's cost centre. See the Visitors sheet (one line a visit) and the Visitor charges column of By cost centre."],
      ['Source', 'Pendular ledger for the month (A8 Finance). The finance sheets match the Finance screen.'],
    ],
  });
  return writeXlsx(sheets, { title: `Payroll ${meta.month}`, created: meta.generatedAt });
}

const FACTOR_SHORT: Record<string, string> = {
  car: 'Car', car_electric: 'Electric car', rail_regional: 'Regional train', rail_long: 'Long-distance train', bus_city: 'City bus',
  tram: 'Tram', ebike: 'E-bike', bike: 'Bike', walk: 'Walk',
};

/** W2 (run 5): a factor key in words: "rail_regional 80% + bus_city 20%" → "Regional train 80 % + city bus 20 %", "car/2" → "Car, 2 people". */
export function factorName(key: string): string {
  const parts = key.split(' + ').map((part, i) => {
    const m = part.trim().match(/^([a-z_]+)(?:\/(\d+))?(?:\s+(\d+)%)?$/);
    if (!m) return part;
    const base = FACTOR_SHORT[m[1]!] ?? m[1]!;
    const word = i === 0 ? base : base.charAt(0).toLowerCase() + base.slice(1);
    return `${word}${m[2] ? `, ${m[2]} people` : ''}${m[3] ? ` ${m[3]} %` : ''}`;
  });
  return parts.join(' + ');
}

const share = (pct: number) => Math.round(pct * 10) / 1000;
const pctOf = (r: Scope3Row) => [share(r.coverage.surveyedPct), share(r.coverage.benefitPct ?? 0), share(r.coverage.extrapolatedPct), share(r.coverage.modelledPct)];

function scope3Sheet(name: string, rows: Scope3Row[], siteName: (id: string) => string): Sheet {
  return {
    name,
    columns: [
      { header: 'Site', type: 'text' },
      { header: 'Mode', type: 'text', width: 20 },
      { header: 'Person-km', type: 'int' },
      { header: 'Person-days', type: 'int' },
      { header: 't CO2e', type: 'num2' },
      { header: 'g CO2e per pkm', type: 'num2' },
      { header: 'Surveyed', type: 'pct' },
      { header: 'Benefit held', type: 'pct' },
      { header: 'Extrapolated', type: 'pct' },
      { header: 'Modelled', type: 'pct' },
      { header: 'Factor', type: 'text', width: 34 },
      { header: 'Factor version', type: 'text' },
    ],
    // W2: the factor in words; the method is said once, on the Notes sheet.
    rows: rows.map((r) => [siteName(r.siteId), MODE_NAMES[r.mode] ?? r.mode, r.personKm, r.days, r.tCo2e, r.factor.gPerPkm, ...pctOf(r), factorName(r.factor.key), r.factor.version]),
    footer: [['Total', null, rows.reduce((a, r) => a + r.personKm, 0), rows.reduce((a, r) => a + r.days, 0), sum(rows.map((r) => r.tCo2e))]],
  };
}

/** G5: the category 7 tables (life cycle, direct only, by mode, by site), named for one workbook or the climate one. */
export function scope3Sheets(d: ReportData, names = { lifecycle: 'Scope 3 cat 7 (life cycle)', direct: 'Direct only', byMode: 'By mode', bySite: 'By site' }): Sheet[] {
  const siteName = (id: string) => d.sites.find((s) => s.siteId === id)?.name ?? id;
  const byMode: CellValue[][] = d.co2.byMode.map((m) => [MODE_NAMES[m.mode] ?? m.mode, m.personKm, m.t, m.tDirect, d.co2.total ? Math.round((m.t / d.co2.total) * 10000) / 10000 : 0]);
  return [
    scope3Sheet(names.lifecycle, d.co2.rows, siteName),
    scope3Sheet(names.direct, d.co2.directRows, siteName),
    {
      name: 'By mode',
      columns: [
        { header: 'Mode', type: 'text', width: 20 },
        { header: 'Person-km', type: 'int' },
        { header: 't CO2e life cycle', type: 'num2' },
        { header: 't CO2e direct', type: 'num2' },
        { header: 'Share (life cycle)', type: 'pct' },
      ],
      rows: byMode,
      footer: [['Total', d.co2.byMode.reduce((a, m) => a + m.personKm, 0), d.co2.total, d.co2.totalDirect, 1]],
    },
    {
      name: 'By site',
      columns: [
        { header: 'Site', type: 'text' },
        { header: 'Headcount', type: 'int' },
        { header: 'FTE', type: 'num1' },
        { header: 'Staff with address', type: 'int' },
        { header: 'Survey answers', type: 'int' },
        { header: 't CO2e life cycle', type: 'num2' },
        { header: 't CO2e direct', type: 'num2' },
        { header: 't CO2e per FTE', type: 'num2' },
      ],
      rows: d.sites.map((s) => [s.name, s.headcount, s.fte, s.withAddress, s.surveyed, s.tCo2e, s.tCo2eDirect, s.fte ? Math.round((s.tCo2e / s.fte) * 100) / 100 : null]),
      footer: [['Total', d.totals.headcount, d.totals.fte, d.totals.withAddress, d.totals.surveyed, d.co2.total, d.co2.totalDirect, d.co2.perFte]],
    },
  ];
}

/** G5: the category 7 factor rows (key, row, per, life cycle, direct). */
export function scope3FactorRows(d: ReportData): CellValue[][] {
  return d.factors.map((f) => [f.key, f.label, f.basis === 'vkm' ? 'vehicle-km' : 'person-km', f.lifecycle, f.direct]);
}

/** Scope 3 category 7: life cycle (headline) and direct-only rows, totals by mode, factors and the method. */
export function scope3Workbook(d: ReportData, meta: { generatedAt: string }): Uint8Array {
  const sheets: Sheet[] = [
    ...scope3Sheets(d),
    {
      name: 'Factors',
      columns: [
        { header: 'Key', type: 'text' },
        { header: 'Row', type: 'text', width: 40 },
        { header: 'Per', type: 'text', width: 13 },
        { header: 'g CO2e life cycle', type: 'num2' },
        { header: 'g CO2e direct', type: 'num2' },
      ],
      rows: scope3FactorRows(d),
    },
    {
      kind: 'notes',
      name: 'Notes',
      title: `GHG Protocol Scope 3 category 7 (employee commuting), ${d.year}`,
      lines: [
        ...scope3NoteLines(d, meta.generatedAt),
      ],
    },
  ];
  return writeXlsx(sheets, { title: `Scope 3 category 7 ${d.year}`, created: meta.generatedAt });
}

/** G5: the method lines of category 7, for a Notes sheet. */
export function scope3NoteLines(d: ReportData, generatedAt: string): [string, string][] {
  const meta = { generatedAt };
  return [
    ['Company', `${d.company.name} (${d.company.legalEntities.join(', ')})`],
    ['Scope', d.scopeName],
    ['Period', `Calendar year ${d.year}`],
    ['Generated', meta.generatedAt],
    ['Headline figure', `${d.co2.total.toFixed(1)} t CO2e, full life cycle (mobitool "sum": direct, energy chain, vehicle, maintenance, end of life, road).`],
    ['Direct only', `${d.co2.totalDirect.toFixed(1)} t CO2e, tank-to-wheel (mobitool "direct" and "direct, non-exhaust"), as the federal Exemplary Energy and Climate group reports.`],
    ['Method', 'Distance-based (GHG Protocol Scope 3 technical guidance, ch. 7): one-way routed km x 2 x days a year by mode x factor per person-km, summed per site and mode.'],
    ['Days', `Survey's typical week x ${d.options.workingWeeksPerYear} working weeks a year; contract % only when no weekdays are known.`],
    ['Who answered', `${d.totals.answered} of ${d.totals.headcount} staff answered the survey. ${d.totals.benefit} take the mode of a benefit they hold (${d.totals.benefitAfterSurvey} of them got it after answering), on every day they are on site. The others take the survey shares of similar people (same site, PT segment, permit or not): extrapolated.`],
    ['Distances', `Routed km of the person's commute record for that mode; straight line x ${d.options.roadFactor} when the record has none; staff without an address take their site's median.`],
    ['Car', 'Factor per vehicle-km: alone = 1 occupant; carpool = the survey\'s occupants, else ' + d.options.carpoolOccupants + '; electric when the survey says so.'],
    ['Public transport', `A mix of ${Object.entries(d.options.ptMix).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(' and ')}, as legs are not known per person.`],
    ['Telework', 'Listed with its days, no emissions (home energy is optional in the guidance and left out).'],
    ['Excluded', 'Business travel (category 6), visitors, contractors not in the HR file, telework home energy.'],
    ['Life cycle factors', d.factorVersion],
    ['Direct factors', d.directFactorVersion],
    ['GWP', 'IPCC GWP100a, all Kyoto gases as CO2e.'],
    ['Data quality', `Share of tonnes from surveyed people ${d.co2.bySource.surveyed}%, benefits held ${d.co2.bySource.benefit}%, extrapolated ${d.co2.bySource.extrapolated}%, modelled ${d.co2.bySource.modelled}%.`],
  ];
}

/** AG6 (Q6): one address corrected in the tool, for HR to apply in its own system. */
export interface AddressCorrectionRow {
  on: string;
  employeeId: string;
  name: string;
  before: string;
  address: string;
  postcode: string;
  town: string;
  lat: number | null;
  lon: number | null;
  by: string;
  origin: string;
}

const ORIGIN: Record<string, string> = { employee: 'Employee', hr: 'HR', desk: 'Mobility desk', appeal: 'Appeal', ask: 'Answer to an ask', upload: 'HR file' };

/** AG6: addresses corrected in the tool since a date. No automatic write-back: HR applies them. */
export function addressCorrectionsWorkbook(rows: AddressCorrectionRow[], meta: { since: string; generatedAt: string; company: string }): Uint8Array {
  return writeXlsx(
    [
      {
        name: 'Corrections',
        columns: [
          { header: 'Corrected on', type: 'date' },
          { header: 'Employee ID', type: 'text' },
          { header: 'Name', type: 'text' },
          { header: 'Address before', type: 'text', width: 36 },
          { header: 'Address', type: 'text', width: 30 },
          { header: 'Postcode', type: 'text', width: 9 },
          { header: 'Town', type: 'text' },
          { header: 'Latitude', type: 'text' },
          { header: 'Longitude', type: 'text' },
          { header: 'Corrected by', type: 'text' },
          { header: 'Origin', type: 'text' },
        ],
        rows: [...rows].sort((a, b) => a.on.localeCompare(b.on) || a.employeeId.localeCompare(b.employeeId)).map((r) => [r.on, r.employeeId, r.name, r.before, r.address, r.postcode, r.town, r.lat?.toFixed(6), r.lon?.toFixed(6), r.by, ORIGIN[r.origin] ?? r.origin]),
      },
      // R2 (run 5 C-04): dates as dd.mm.yyyy, the time in Zurich time.
      { kind: 'notes', name: 'Notes', title: `Addresses corrected in the tool, ${meta.company}`, lines: [['Since', swissDay(meta.since)], ['Generated', swissDateTime(meta.generatedAt)], ['Rows', rows.length], ['A correction was always true (a wrong spelling or a wrong pin), unlike a move. Apply them in the HR system so the next file matches.']] },
    ],
    { title: 'Address corrections', created: meta.generatedAt },
  );
}

/** "2026-01-01" → "01.01.2026". */
export const swissDay = (d: string): string => (/^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10).split('-').reverse().join('.') : d);

/** An instant as "09.12.2026 10:00", Zurich time. */
export function swissDateTime(iso: string): string {
  const p = Object.fromEntries(new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}
