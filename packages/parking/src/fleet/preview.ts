/**
 * F9: a trip's options under a travel policy being edited, against the saved one. The trip keeps
 * the facts its search knew (`BusinessTrip.facts`); the PT rides are priced again under each policy
 * (class, half-fare basis, pass coverage), then `policyOptions` gives the verdicts.
 */
import type { BusinessTrip, PtPass, TravelPolicy, TripFacts, TripOption } from '../types.js';
import { policyOptions } from './policy.js';
import { refundReference } from './refund.js';

/** The trip's facts with the PT price for this policy; null when the trip kept none. */
export function factsUnder(trip: Pick<BusinessTrip, 'facts' | 'date' | 'createdAt'>, policy: TravelPolicy, pass: PtPass | null | undefined): TripFacts | null {
  const f = trip.facts;
  if (!f) return null;
  if (!f.pt?.ways?.length) return f;
  const reference = refundReference({ ways: f.pt.ways, at: f.pt.reference?.at ?? trip.createdAt, pass: pass ?? null, policy });
  return { ...f, pt: { ...f.pt, refundChf: reference.refundableChf, reference } };
}

/** The options under a policy, as the search shows them (before the person gives a car reason). */
export function optionsUnder(trip: Pick<BusinessTrip, 'facts' | 'date' | 'createdAt'>, policy: TravelPolicy, pass: PtPass | null | undefined): TripOption[] | null {
  const f = factsUnder(trip, policy, pass);
  return f ? policyOptions(f, policy) : null;
}

/** Ids of the options whose verdict or cost differs between two lists (new options count). */
export function changedOptions(before: readonly TripOption[], after: readonly TripOption[]): string[] {
  const old = new Map(before.map((o) => [o.id, o]));
  return after
    .filter((o) => {
      const b = old.get(o.id);
      return !b || b.verdict.level !== o.verdict.level || b.costChf !== o.costChf || b.verdict.text.key !== o.verdict.text.key;
    })
    .map((o) => o.id);
}
