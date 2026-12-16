/**
 * F9 travel policy preview, shared by the API (routes/travel.ts) and the fixture API (mock mode).
 * Read only: prices a sample trip under the edited policy and under the saved one.
 */
import { travelPolicyOf, travelPolicyProblems } from '../config.js';
import { changedOptions, optionsUnder } from '../fleet/preview.js';
import type { BusinessTrip, CompanyConfig, Employee, TravelPolicy } from '../types.js';
import type { PolicyPreview, PolicyPreviewBody } from './fleet.js';

export interface TravelPolicyStore {
  trips(): BusinessTrip[];
  employee(id: string): Pick<Employee, 'id' | 'firstName' | 'lastName' | 'ptPass'> | undefined;
  config(): CompanyConfig;
}

export class TravelPolicyError extends Error {
  constructor(
    readonly status: 400 | 404,
    message: string,
  ) {
    super(message);
  }
}

/** Up to `n` trips with facts, one per destination, longest PT first so class rules show; Ines first. */
export function sampleTrips(trips: readonly BusinessTrip[], n = 6): BusinessTrip[] {
  const withFacts = trips.filter((t) => t.facts && t.status !== 'cancelled');
  const seen = new Set<string>();
  const out: BusinessTrip[] = [];
  const first = withFacts.find((t) => t.employeeId === 'E-0001' && t.chosen?.mode === 'fleetCar') ?? withFacts.find((t) => t.employeeId === 'E-0001');
  if (first) {
    out.push(first);
    seen.add(first.to.label);
  }
  const byLength = [...withFacts].sort((a, b) => (b.facts!.pt?.durationMin ?? 0) - (a.facts!.pt?.durationMin ?? 0) || a.id.localeCompare(b.id));
  for (const t of byLength) {
    if (out.length >= n) break;
    if (seen.has(t.to.label)) continue;
    seen.add(t.to.label);
    out.push(t);
  }
  return out;
}

export function policyPreview(body: PolicyPreviewBody, store: TravelPolicyStore): PolicyPreview {
  if (!body || typeof body !== 'object' || !body.policy || typeof body.policy !== 'object') throw new TravelPolicyError(400, 'A policy is required');
  const edited: TravelPolicy = travelPolicyOf({ travel: body.policy });
  const saved = travelPolicyOf(store.config());
  const samples = sampleTrips(store.trips());
  const trip = body.tripId ? store.trips().find((t) => t.id === body.tripId) : samples[0];
  // B2 (R10): a new company has no trip yet: an empty preview, not a 404 on every edit.
  if (!trip && !body.tripId) return { tripId: '', options: [], changed: [], samples: [], problems: travelPolicyProblems(edited) };
  if (!trip) throw new TravelPolicyError(404, body.tripId ? `No trip ${body.tripId}` : 'No trip to preview yet');
  const e = store.employee(trip.employeeId);
  const options = optionsUnder(trip, edited, e?.ptPass);
  if (!options) throw new TravelPolicyError(404, `Trip ${trip.id} kept no search facts to preview`);
  const before = optionsUnder(trip, saved, e?.ptPass) ?? [];
  const problems = travelPolicyProblems(edited);
  return {
    tripId: trip.id,
    trip: { employeeId: trip.employeeId, employeeName: e ? `${e.firstName} ${e.lastName}` : trip.employeeId, date: trip.date, from: trip.from.label, to: trip.to.label, returnAt: trip.returnAt, ...(trip.purpose ? { purpose: trip.purpose } : {}) },
    options,
    before,
    changed: changedOptions(before, options),
    samples: samples.map((t) => ({ tripId: t.id, label: `${t.to.label} · ${t.date}` })),
    ...(problems.length ? { problems } : {}),
  };
}
