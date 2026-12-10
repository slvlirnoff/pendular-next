/**
 * GHG Protocol Scope 3 category 7 (employee commuting), distance-based method (technical
 * guidance, chapter 7): for each person and mode, one-way distance x 2 x commuting days x
 * emission factor, summed per site and mode.
 *
 * - Distances: the commute record's km for that mode (routed), not declared km; straight line x
 *   `roadFactor` when the record has no figure for the mode.
 * - Days: the survey's typical week x working weeks a year; people who did not answer take the
 *   shares of similar people who did (extrapolated), else their modelled mode on their work
 *   pattern (modelled). Contract % counts only when the work pattern has no weekdays.
 * - Factors: mobitool v3.1 from packages/engine (life cycle, GWP100a). Car factors are per
 *   vehicle-km: alone = 1 occupant, carpool = the survey's occupants (else `carpoolOccupants`),
 *   electric when the survey says so. PT is a rail and bus mix (`ptMix`) since legs are not known
 *   per person. Park and Rail splits the km into the drive to the station and the train.
 * - Telework is listed with its days and no emissions (optional in the guidance).
 *
 * The report module (packages/parking/src/report) turns the rows into XLSX and the PDF report.
 */
import type { Scope3Row } from '../contract/dto.js';
import type { CommuteMode } from '../fixtures.js';
import type { EmployeeId, MainMode, SiteId } from '../types.js';
import { co2Factor } from '../../../engine/src/environment/co2.js';
import factorsFile from '../../../engine/data/factors/co2.json' with { type: 'json' };
import directFile from '../../../engine/data/factors/co2-direct.json' with { type: 'json' };
import { round } from './geo.js';
import { daysByMode } from './modalSplit.js';
import type { Context, Person } from './people.js';

export const FACTORS_VERSION: string = factorsFile.version;
export const DIRECT_FACTORS_VERSION: string = directFile.version;

/**
 * Which mobitool figures to use: the full life cycle (column "sum": vehicle, energy chain, road,
 * maintenance, end of life; the headline figure) or direct only (tank-to-wheel, columns "direct"
 * and "direct (non-exhaust)"), as the federal Exemplary Energy and Climate group reports.
 */
export type FactorSet = 'lifecycle' | 'direct';

type RowMode = Scope3Row['mode'];

const LIFE = factorsFile.factors as Record<string, { value: number | null; fallback?: string }>;
const DIRECT = directFile.factors as Record<string, { value: number }>;

/** g CO2e per pkm (vkm for cars) for a factor key, following the life-cycle file's fallbacks. */
export function factorValue(key: string, set: FactorSet = 'lifecycle'): number {
  const f = LIFE[key];
  if (!f) throw new Error(`No CO2 factor ${key}`);
  if (f.value === null) return f.fallback ? factorValue(f.fallback, set) : 0;
  if (set === 'direct') {
    const d = DIRECT[key];
    if (!d) throw new Error(`No direct CO2 factor ${key}`);
    return d.value;
  }
  return f.value;
}

/** The factor for one mode and person, in g CO2e per person-km. */
export function factorFor(mode: RowMode, p: Person | null, ctx: Context, set: FactorSet = 'lifecycle'): { key: string; gPerPkm: number } {
  const o = ctx.opts;
  const g = (key: string) => factorValue(key, set);
  const electric = p?.answer?.car?.fuel === 'electric';
  const carKey = electric ? 'car_electric' : 'car';
  switch (mode) {
    case 'car':
      return { key: carKey, gPerPkm: g(carKey) };
    case 'carpool': {
      const occ = Math.max(2, p?.answer?.car?.occupants ?? o.carpoolOccupants);
      return { key: `${carKey}/${occ}`, gPerPkm: g(carKey) / occ };
    }
    case 'pt': {
      const mix = Object.entries(o.ptMix);
      return { key: mix.map(([k, s]) => `${k} ${Math.round(s * 100)}%`).join(' + '), gPerPkm: mix.reduce((a, [k, s]) => a + g(k) * s, 0) };
    }
    case 'parkRail': {
      // Weighted by km of the drive and the train for this person.
      const r = p?.commute;
      const total = r?.modes.parkRail?.km ?? 0;
      const drive = r?.parkRail ? Math.min(total, (r.parkRail.driveMin / 60) * o.parkRailDriveKmh) : total / 3;
      const share = total > 0 ? drive / total : 1 / 3;
      return { key: `${carKey} + rail_regional`, gPerPkm: g(carKey) * share + g('rail_regional') * (1 - share) };
    }
    case 'bike':
      return { key: 'bike', gPerPkm: set === 'direct' ? 0 : (co2Factor('bike')?.gPerKm ?? 0) };
    case 'ebike':
      return { key: 'ebike', gPerPkm: set === 'direct' ? 0 : (co2Factor('ebike')?.gPerKm ?? 0) };
    case 'walk':
      return { key: 'walk', gPerPkm: 0 };
    case 'telework':
      return { key: 'none', gPerPkm: 0 };
  }
}

/** Survey mode to the row's mode. A motorbike has no mobitool row in the engine: counted as a car (guess). */
const ROW_MODE: Record<Exclude<MainMode, 'off'>, RowMode> = {
  carAlone: 'car',
  carpool: 'carpool',
  motorbike: 'car',
  pt: 'pt',
  parkRail: 'parkRail',
  bike: 'bike',
  ebike: 'ebike',
  walk: 'walk',
  telework: 'telework',
};

const RECORD_MODE: Record<RowMode, CommuteMode | null> = { car: 'car', carpool: 'car', pt: 'pt', parkRail: 'parkRail', bike: 'bike', ebike: 'ebike', walk: 'walk', telework: null };

/** One-way km for a person and mode. */
export function oneWayKm(p: Person, mode: RowMode, ctx: Context): number {
  if (mode === 'telework') return 0;
  const r = p.commute;
  const own = r?.modes[RECORD_MODE[mode]!]?.km;
  if (own) return own;
  if (mode === 'parkRail' || mode === 'walk') return r?.modes.car?.km ?? (r?.homeKm ?? 0) * ctx.opts.roadFactor;
  return (r?.homeKm ?? 0) * ctx.opts.roadFactor;
}

const ORDER: RowMode[] = ['car', 'carpool', 'parkRail', 'pt', 'ebike', 'bike', 'walk', 'telework'];

/**
 * The Scope 3 category 7 rows for a year, one per site and mode. People without a commute record
 * (address not found) take their site's median one-way km per mode. `perPerson`, when given, gets
 * each person's kg CO2e (for the report's "share of staff causing 80% of emissions").
 */
export function scope3Rows(ctx: Context, _year: number, set: FactorSet = 'lifecycle', perPerson?: Map<EmployeeId, number>): Scope3Row[] {
  // The latest survey up to the report's year.
  const surveyYear = Math.max(0, ...ctx.input.survey.map((a) => a.year));
  const ext = daysByMode(ctx, ctx.people, surveyYear || undefined);
  const weeks = ctx.opts.workingWeeksPerYear;
  interface Acc { pkm: number; days: number; kg: number; src: { surveyed: number; requestForm: number; extrapolated: number; modelled: number } }
  const rows = new Map<string, Acc>();
  // Median km per site and mode, for people without a record.
  const medians = new Map<string, number>();
  const median = (siteId: SiteId, mode: RowMode) => {
    const k = `${siteId}|${mode}`;
    if (!medians.has(k)) {
      const xs = ctx.people.filter((p) => p.employee.siteId === siteId && p.commute).map((p) => oneWayKm(p, mode, ctx)).sort((a, b) => a - b);
      medians.set(k, xs.length ? xs[Math.floor(xs.length / 2)]! : 0);
    }
    return medians.get(k)!;
  };
  for (const p of ctx.people) {
    const x = ext.get(p.employee.id)!;
    // Contract % only when the work pattern says nothing about the days.
    const scale = p.employee.workPattern.weekdays.length ? 1 : p.employee.contractPct / 100;
    for (const [m, perWeek] of x.days) {
      if (m === 'off' || perWeek <= 0) continue;
      const mode = ROW_MODE[m];
      const days = perWeek * weeks * scale;
      const km = p.commute ? oneWayKm(p, mode, ctx) : median(p.employee.siteId, mode);
      const pkm = km * 2 * days;
      const f = factorFor(mode, p, ctx, set);
      const key = `${p.employee.siteId}|${mode}`;
      const acc = rows.get(key) ?? { pkm: 0, days: 0, kg: 0, src: { surveyed: 0, requestForm: 0, extrapolated: 0, modelled: 0 } };
      acc.pkm += pkm;
      acc.days += days;
      acc.kg += (pkm * f.gPerPkm) / 1000;
      perPerson?.set(p.employee.id, (perPerson.get(p.employee.id) ?? 0) + (pkm * f.gPerPkm) / 1000);
      // Coverage by person-days (telework has no km).
      acc.src[x.source] += days;
      rows.set(key, acc);
    }
  }
  const out: Scope3Row[] = [];
  for (const [key, a] of rows) {
    const [siteId, mode] = key.split('|') as [SiteId, RowMode];
    const f = factorFor(mode, null, ctx, set);
    const share = (n: number) => (a.days > 0 ? round((n / a.days) * 100, 1) : 0);
    out.push({
      siteId,
      mode,
      personKm: Math.round(a.pkm),
      days: Math.round(a.days),
      tCo2e: round(a.kg / 1000, 2),
      method: 'distance-based',
      coverage: { surveyedPct: share(a.src.surveyed), requestFormPct: share(a.src.requestForm), modelledPct: share(a.src.modelled), extrapolatedPct: share(a.src.extrapolated) },
      // The row's effective factor (people's own car fuel and occupants averaged in), and the key of the base factor.
      factor: { key: f.key, gPerPkm: a.pkm > 0 ? round((a.kg * 1000) / a.pkm, 2) : f.gPerPkm, version: set === 'direct' ? DIRECT_FACTORS_VERSION : FACTORS_VERSION },
    });
  }
  return out.sort((a, b) => a.siteId.localeCompare(b.siteId) || ORDER.indexOf(a.mode) - ORDER.indexOf(b.mode));
}

/** Rows as CSV (semicolon, as Swiss Excel opens it), with the method and factor source in the header lines. */
export function scope3Csv(rows: Scope3Row[], year: number): string {
  const head = [
    `# GHG Protocol Scope 3 category 7 (employee commuting), ${year}, distance-based method`,
    `# Emission factors: ${FACTORS_VERSION}, life cycle GWP100a, g CO2e per person-km`,
    'siteId;mode;personKm;days;tCO2e;method;surveyedPct;modelledPct;extrapolatedPct;factorKey;gCO2ePerPkm;factorVersion',
  ];
  const lines = rows.map((r) =>
    [r.siteId, r.mode, r.personKm, r.days, r.tCo2e, r.method, r.coverage.surveyedPct, r.coverage.modelledPct, r.coverage.extrapolatedPct, r.factor.key, r.factor.gPerPkm, r.factor.version].join(';'),
  );
  return [...head, ...lines].join('\n') + '\n';
}
