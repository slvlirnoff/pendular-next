/**
 * Insights and reports: signatures only, written by W7. Pure functions over employees, commute
 * records, grants and survey answers. Spec: "Commute insights", "Modal split, mode survey and
 * CO2 report".
 */
import type { CarpoolCorridor, FinderResult, ModalSplitView, Scope3Row, ShuttleCandidate } from '../contract/dto.js';
import type { CommuteRecord } from '../fixtures.js';
import type { CompanySettings, Employee, FinderId, Grant, SurveyAnswer } from '../types.js';
import { NotImplementedError } from '../process.js';

export interface InsightsInput {
  settings: CompanySettings;
  employees: Employee[];
  commutes: CommuteRecord[];
  grants: Grant[];
  survey: SurveyAnswer[];
}

/** TODO(W7) finders: bad PT, could switch, bike potential, Park and Rail, shift gap. */
export function runFinder(_id: FinderId, _input: InsightsInput): FinderResult {
  throw new NotImplementedError('runFinder (W7)');
}

/** TODO(W7) carpool crews from simplified car routes, grouped by corridor. */
export function carpoolCorridors(_input: InsightsInput): CarpoolCorridor[] {
  throw new NotImplementedError('carpoolCorridors (W7)');
}

/** TODO(W7) shuttle candidates: last mile from a station, feeder from a home area. */
export function shuttleCandidates(_input: InsightsInput): ShuttleCandidate[] {
  throw new NotImplementedError('shuttleCandidates (W7)');
}

/** TODO(W7) allocated, modelled, declared (and observed) split; the gap; realistic potential. */
export function modalSplit(_input: InsightsInput, _filter: { siteId?: string; department?: string }): ModalSplitView {
  throw new NotImplementedError('modalSplit (W7)');
}

/** TODO(W7) GHG Protocol Scope 3 category 7, distance-based, mobitool factors. */
export function scope3(_input: InsightsInput, _year: number): Scope3Row[] {
  throw new NotImplementedError('scope3 (W7)');
}
