import type { RoundSummary } from '@pareto/parking/contract';

/**
 * Y11 (run 4 D-11): the round an offer's tier policy is working on now. The next period to come
 * (in December, the 2027 round, published or not), else the one running today, else the latest.
 * Never a round two periods ahead (2028) just because it was made last.
 */
export function currentRound(rounds: RoundSummary[], policyId: string, today: string): RoundSummary | null {
  const mine = rounds.filter((r) => r.policyId === policyId);
  if (!mine.length) return null;
  const ahead = mine.filter((r) => r.covers.from > today).sort((a, b) => a.covers.from.localeCompare(b.covers.from));
  if (ahead[0]) return ahead[0];
  const now = mine.find((r) => r.covers.from <= today && today <= r.covers.to);
  if (now) return now;
  return [...mine].sort((a, b) => b.runsAt.localeCompare(a.runsAt))[0]!;
}
