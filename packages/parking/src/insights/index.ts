/**
 * Insights and reports (W7): pure functions over employees, commute records, grants and survey
 * answers. Spec: "Commute insights", "Modal split, mode survey and CO2 report". No I/O, no clock:
 * pass `today` to count only the grants active that day.
 *
 * Thresholds that are guesses are settings: the company's (privacy, carpool, shuttle) in
 * CompanyConfig, the rest in InsightsOptions (DEFAULT_INSIGHTS_OPTIONS), passed as `options`.
 *
 * Privacy: by default the result is for the mobility desk and hides nothing (every hectare, every
 * id). Pass `audience: 'shared'` for anything shown outside the desk: groups under the company's
 * privacyThreshold are then merged or hidden, and ids are left out.
 */
import type { CarpoolCorridor, FinderResult, InsightsView, ModalSplitView, Scope3Row, SplitPart } from '../contract/dto.js';
import type { EmployeeId, FinderId, SiteId } from '../types.js';
import { homeCells, ratioBy, sitePeople, withinShares } from './aggregates.js';
import { carpoolCrews, corridorsOf, type Crew } from './carpool.js';
import { FINDER_IDS, finderPicks, finderResult } from './finders.js';
import { findingsOf } from './findings.js';
import { modalSplitView } from './modalSplit.js';
import { buildContext, type Context, type InsightsInput } from './people.js';
import { type FactorSet, scope3Csv as toCsv, scope3Rows } from './scope3.js';
import { shuttleCandidates as shuttles } from './shuttle.js';

export type { InsightsInput, Allocated, Person } from './people.js';
export { endOf, parkRailUsefulOf, shiftGapOf, startOf } from './people.js';
export { DEFAULT_INSIGHTS_OPTIONS, optionsForConfig, type InsightsOptions } from './options.js';
export { FINDER_IDS, FINDER_NAMES, finderCondition } from './finders.js';
export { findingsOf, usageOf, type Usage } from './findings.js';
export { DIRECT_FACTORS_VERSION, FACTORS_VERSION, factorFor, factorValue, type FactorSet } from './scope3.js';
export { buildContext } from './people.js';
export type { Crew } from './carpool.js';

function bySite(input: InsightsInput, siteId?: SiteId): InsightsInput {
  return siteId ? { ...input, employees: input.employees.filter((e) => e.siteId === siteId) } : input;
}

/** Members of potential carpool crews. */
function crewSet(crews: Crew[]): Set<EmployeeId> {
  return new Set(crews.flatMap((c) => c.members));
}

/** Runs one finder. `siteId` narrows it to one site; `withIds: false` leaves the ids out. */
export function runFinder(id: FinderId, input: InsightsInput, opts: { siteId?: SiteId; withIds?: boolean } = {}): FinderResult {
  const ctx = buildContext(bySite(input, opts.siteId));
  const crews = id === 'carpoolPotential' ? crewSet(carpoolCrews(ctx)) : undefined;
  return finderResult(id, ctx, { withIds: opts.withIds, ...(crews ? { crewMembers: crews } : {}) });
}

/** Potential carpool crews (each a list of employee ids, driver first). */
export function carpoolCrewList(input: InsightsInput, siteId?: SiteId): Crew[] {
  return carpoolCrews(buildContext(bySite(input, siteId)));
}

/** Carpool crews grouped by corridor ("Echallens to Lausanne HQ, 11 people, 3 crews"). */
export function carpoolCorridors(input: InsightsInput, siteId?: SiteId, opts: { withIds?: boolean } = {}): CarpoolCorridor[] {
  const ctx = buildContext(bySite(input, siteId));
  return corridorsOf(ctx, carpoolCrews(ctx), opts.withIds ?? true);
}

/** Shuttle candidates: last mile from a station, feeder from a home area. */
export function shuttleCandidates(input: InsightsInput, siteId?: SiteId): ShuttleCandidateList {
  return shuttles(buildContext(bySite(input, siteId)));
}
type ShuttleCandidateList = InsightsView['shuttles'];

/** Everything the insights screen (A9) shows for one site, computed once. */
export function insightsView(siteId: SiteId, input: InsightsInput, opts: { withIds?: boolean } = {}): InsightsView {
  const ctx: Context = buildContext(bySite(input, siteId));
  const people = sitePeople(ctx, siteId);
  const th = ctx.minGroup;
  const crews = carpoolCrews(ctx);
  const members = crewSet(crews);
  const picks = new Map(FINDER_IDS.map((id) => [id, new Set(finderPicks(id, ctx, members))]));
  const findings = findingsOf(ctx, siteId);
  const found = new Map(findings.map((f) => [f.id, new Set(f.rows.map((r) => r.employeeId))]));
  return {
    siteId,
    findings: opts.withIds === false ? findings.map((f) => ({ ...f, rows: [] })) : findings,
    within: withinShares(people),
    ptCarRatioByDepartment: ratioBy(people, (p) => p.employee.department, th).map((x) => ({ department: x.key, ratio: x.ratio, people: x.people })),
    cells: homeCells(people, th, picks, found),
    finders: FINDER_IDS.map((id) => finderResult(id, ctx, { withIds: opts.withIds, crewMembers: members })),
    carpool: corridorsOf(ctx, crews, opts.withIds ?? true),
    shuttles: shuttles(ctx),
    provisional: false,
  };
}

/** Allocated, modelled, declared (and observed) split; the gap; realistic potential; extrapolation. */
export function modalSplit(
  input: InsightsInput,
  filter: { siteId?: string; department?: string } = {},
): ModalSplitView & { declaredExtrapolated: SplitPart[]; coverage: { surveyedPct: number; benefitPct: number; extrapolatedPct: number; modelledPct: number } } {
  const ctx = buildContext(input);
  return modalSplitView(ctx, filter, crewSet(carpoolCrews(ctx)));
}

/** GHG Protocol Scope 3 category 7 rows for a year, from survey answers up to that year. */
export function scope3(input: InsightsInput, year: number, set: FactorSet = 'lifecycle'): Scope3Row[] {
  return scope3Rows(buildContext({ ...input, survey: input.survey.filter((a) => a.year <= year) }), year, set);
}

/** The Scope 3 rows as CSV, with the method and factor version in header lines. */
export function scope3Csv(input: InsightsInput, year: number): string {
  return toCsv(scope3(input, year), year);
}
