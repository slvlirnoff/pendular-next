/**
 * Insights and reports the API calls: the insights compute's (W7, packages/parking/src/insights)
 * with rough stand-ins while W7's still throws. Views built on a stand-in say `provisional`.
 */
import * as W7 from '@pareto/parking/insights';
import type { InsightsInput } from '@pareto/parking/insights';
import { NotImplementedError } from '@pareto/parking';
import type { FinderResult, ModalSplitView, Scope3Row, SplitPart } from '@pareto/parking/contract';
import type { Condition, FinderId, MainMode } from '@pareto/parking/types';
import { L, pct, round2 } from '../util.js';
import { localEvaluate } from './rules.js';

export const FINDERS: { id: FinderId; name: ReturnType<typeof L>; condition: Condition }[] = [
  { id: 'badPt', name: L('Bad PT', 'TP insuffisants'), condition: { any: [{ field: 'ptCarRatio', op: 'gte', value: 2 }, { field: 'ptMin', op: 'gt', value: 60 }, { field: 'shiftGapMin', op: 'gt', value: 0 }] } },
  { id: 'couldSwitch', name: L('Could switch to PT', 'Pourrait passer aux TP'), condition: { all: [{ field: 'holdsPermit', op: 'isTrue' }, { field: 'ptCarRatio', op: 'lte', value: 1.3 }] } },
  { id: 'bikePotential', name: L('Bike potential', 'Potentiel vélo'), condition: { all: [{ field: 'bikeKm', op: 'lte', value: 15 }, { field: 'bikeClimbM', op: 'lt', value: 300 }] } },
  { id: 'parkRail', name: L('Park and Rail', 'P+Rail'), condition: { field: 'parkRailExists', op: 'isTrue' } },
  { id: 'shiftGap', name: L('Shift gap', 'Horaire avant le premier TP'), condition: { field: 'shiftGapMin', op: 'gt', value: 0 } },
];

function localFinder(id: FinderId, input: InsightsInput): FinderResult {
  const f = FINDERS.find((x) => x.id === id);
  if (!f) throw new Error(`finder ${id} is not known`);
  const commute = new Map(input.commutes.map((r) => [r.employeeId, r]));
  const grants = new Map<string, typeof input.grants>();
  for (const g of input.grants) grants.set(g.employeeId, [...(grants.get(g.employeeId) ?? []), g]);
  const ids = input.employees
    .filter((e) => commute.has(e.id) && e.home.location)
    .filter((e) => localEvaluate(f.condition, { employee: e, commute: commute.get(e.id)!, grants: grants.get(e.id) ?? [], checked: {} }).pass)
    .map((e) => e.id);
  return { id, name: f.name, condition: f.condition, count: ids.length, employeeIds: ids.length >= input.settings.privacyThreshold ? ids : [] };
}

const MODE_LABEL: Record<MainMode, string> = { carAlone: 'Car alone', carpool: 'Carpool', pt: 'PT', parkRail: 'P+Rail', bike: 'Bike', ebike: 'E-bike', walk: 'Walk', motorbike: 'Motorbike', telework: 'Telework', off: 'Off' };

function localModalSplit(input: InsightsInput, filter: { siteId?: string; department?: string }): ModalSplitView {
  const people = input.employees.filter((e) => (!filter.siteId || filter.siteId === 'all' || e.siteId === filter.siteId) && (!filter.department || filter.department === 'all' || e.department === filter.department));
  const ids = new Set(people.map((e) => e.id));
  const commute = new Map(input.commutes.map((r) => [r.employeeId, r]));
  const active = input.grants.filter((g) => ids.has(g.employeeId) && !g.endedOn);
  const count = (xs: string[]): SplitPart[] => {
    const m = new Map<string, number>();
    for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([label, n]) => ({ label, count: n, pct: pct(n, xs.length) }));
  };
  const holds = (emp: string) => active.filter((g) => g.employeeId === emp);
  const allocated = people.map((e) => {
    const g = holds(e.id);
    return g.some((x) => x.kind === 'permit') ? 'Parking permit' : g.some((x) => x.kind === 'carpoolPermit') ? 'Carpool permit' : g.some((x) => x.kind === 'subsidy' && x.offerId.startsWith('pt')) ? 'PT subsidy' : g.some((x) => x.kind === 'subsidy') ? 'Bike subsidy' : g.some((x) => x.kind === 'budget') ? 'Mobility budget' : 'None';
  });
  const modelled = people.filter((e) => commute.has(e.id)).map((e) => ({ goodPt: 'PT', cycling: 'Bike or e-bike', noAlternative: 'Car' })[commute.get(e.id)!.segment]);
  const answers = input.survey.filter((a) => ids.has(a.employeeId));
  const declared = answers.flatMap((a) => Object.values(a.week).filter((d) => d && d.main !== 'off').map((d) => MODE_LABEL[d!.main]));
  const gap = people.filter((e) => {
    const r = commute.get(e.id);
    const a = answers.find((x) => x.employeeId === e.id);
    return r && a && r.ptCarRatio <= 1.3 && Object.values(a.week).filter((d) => d?.main === 'carAlone').length >= 3;
  });
  const sites = [...new Set(input.employees.map((e) => e.siteId))];
  const levers = ['ptSubsidy75', 'carpoolPartner', 'guaranteedRideHome', 'bikeParking', 'shuttle', 'flexibleStart'];
  const carShare = pct(declared.filter((m) => m === 'Car alone').length, declared.length);
  return {
    siteId: filter.siteId ?? 'all',
    department: filter.department ?? 'all',
    allocated: count(allocated),
    modelled: count(modelled),
    declared: count(declared),
    gap: { count: gap.length, employeeIds: gap.map((e) => e.id), sentence: L(`${gap.length} people could take PT in under 1.3x their car time but declare driving`, `${gap.length} personnes pourraient prendre les TP en moins de 1,3 fois leur temps en voiture mais déclarent rouler`) },
    survey: { responded: answers.length, staff: people.length, bySite: sites.map((s) => ({ siteId: s, staff: input.employees.filter((e) => e.siteId === s).length, responded: input.survey.filter((a) => input.employees.find((e) => e.id === a.employeeId)?.siteId === s).length })) },
    willingness: levers.map((lever) => ({ lever, yes: answers.filter((a) => a.willingness.some((w) => w.lever === lever && w.answer === 'yes')).length, maybe: answers.filter((a) => a.willingness.some((w) => w.lever === lever && w.answer === 'maybe')).length, realistic: answers.filter((a) => a.willingness.some((w) => w.lever === lever)).length })),
    // Earlier years are not in the demo data: a made-up trend ending on this year's declared share.
    trend: [{ year: 2024, carSharePct: round2(carShare + 7) }, { year: 2025, carSharePct: round2(carShare + 4) }, { year: 2026, carSharePct: carShare }],
    provisional: true,
  };
}

/** Rough distance-based factors, g CO2e per person-km (guess until W7 brings the mobitool ones). */
const FACTORS: Record<string, number> = { car: 186, carpool: 93, pt: 22, parkRail: 70, bike: 0, ebike: 7, walk: 0, telework: 0 };

function localScope3(input: InsightsInput, year: number): Scope3Row[] {
  const commute = new Map(input.commutes.map((r) => [r.employeeId, r]));
  const rows = new Map<string, Scope3Row>();
  for (const e of input.employees) {
    const r = commute.get(e.id);
    if (!r) continue;
    const mode = r.segment === 'goodPt' ? 'pt' : r.segment === 'cycling' ? 'ebike' : 'car';
    const km = r.modes[mode]?.km ?? r.homeKm * 1.3;
    const workDays = Math.round((220 * e.contractPct) / 100);
    const k = `${e.siteId}|${mode}`;
    const row = rows.get(k) ?? { siteId: e.siteId, mode, personKm: 0, days: 0, tCo2e: 0, method: 'distance-based', coverage: { surveyedPct: 0, modelledPct: 100, extrapolatedPct: 0 }, factor: { key: mode, gPerPkm: FACTORS[mode] ?? 0, version: `stand-in ${year}` } };
    row.personKm += km * 2 * workDays;
    row.days += workDays;
    rows.set(k, row);
  }
  return [...rows.values()].map((r) => ({ ...r, personKm: Math.round(r.personKm), tCo2e: round2((r.personKm * r.factor.gPerPkm) / 1e6) }));
}

function pick<A extends unknown[], R>(real: (...a: A) => R, local: (...a: A) => R): (...a: A) => { value: R; provisional: boolean } {
  return (...a: A) => {
    try {
      return { value: real(...a), provisional: false };
    } catch (err) {
      if (!(err instanceof NotImplementedError)) throw err;
      return { value: local(...a), provisional: true };
    }
  };
}

export const insights = {
  runFinder: pick(W7.runFinder, localFinder),
  carpoolCorridors: pick(W7.carpoolCorridors, () => []),
  shuttleCandidates: pick(W7.shuttleCandidates, () => []),
  modalSplit: pick(W7.modalSplit, localModalSplit),
  scope3: pick(W7.scope3, localScope3),
};
