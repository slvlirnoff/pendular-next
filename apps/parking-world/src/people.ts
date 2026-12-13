/**
 * W4: what the year did to a person, from a world state (state.json): the facts a persona card is
 * written from. `npx tsx src/people.ts <state.json> [E-0001 ...]`, or `--find` for candidates per story.
 */
import { readFileSync } from 'node:fs';

type Any = Record<string, any>;
const [, , file, ...rest] = process.argv;
const c = (JSON.parse(readFileSync(file!, 'utf8')) as { collections: Record<string, Any[]>; meta: Any }).collections;
const byEmp = <T extends Any>(arr: T[] | undefined, key = 'employeeId') => {
  const m = new Map<string, T[]>();
  for (const x of arr ?? []) (m.get(x[key]) ?? m.set(x[key], []).get(x[key])!).push(x);
  return m;
};
const req = byEmp(c.requests), gr = byEmp(c.grants), rel = byEmp(c.releases), bk = byEmp(c.bookings), trips = byEmp(c.businessTrips), claims = byEmp(c.expenseClaims), fleet = byEmp(c.fleetBookings);
const emp = new Map(c.employees!.map((e) => [e.id, e]));
const com = new Map(c.commutes!.map((x) => [x.employeeId, x]));

export function card(id: string): Any {
  const e = emp.get(id)!;
  const rs = req.get(id) ?? [];
  const yearly = rs.filter((r) => r.offerId.startsWith('yearly-permit')).map((r) => ({ id: r.id, round: r.roundId, status: r.status, late: !!r.late, rank: r.placement?.rank, tier: r.placement?.tierId, appeal: r.appeal ? `${r.appeal.status ?? r.appeal.outcome}` : undefined, why: r.decision?.sentence?.en, at: r.createdAt.slice(0, 10) }));
  const days = rs.filter((r) => r.offerId === 'occasional');
  const cm = com.get(id);
  return {
    id,
    name: `${e.firstName} ${e.lastName}`,
    dept: e.department,
    site: e.siteId,
    town: e.home?.town ?? e.home?.address?.town ?? e.homeTown,
    contractPct: e.contractPct,
    shift: e.workPattern?.kind ?? e.shift,
    commute: cm ? { car: cm.modes?.car?.minutes ?? cm.car?.min, pt: cm.modes?.pt?.minutes ?? cm.pt?.min, ratio: cm.ptCarRatio } : undefined,
    yearly,
    grants: (gr.get(id) ?? []).filter((g) => g.kind !== 'days').map((g) => `${g.kind}:${g.offerId} ${g.from}..${g.endedOn ?? g.to}`),
    days: { asked: days.length, granted: days.filter((r) => r.status === 'granted').length, waitlisted: days.filter((r) => r.status === 'waitlisted').length, refused: days.filter((r) => r.status === 'refused').length },
    released: (rel.get(id) ?? []).length,
    rebooked: (rel.get(id) ?? []).filter((r) => r.rebookedBy).length,
    bookings: (bk.get(id) ?? []).length,
    subsidies: rs.filter((r) => /subsidy/.test(r.offerId)).map((r) => `${r.offerId} ${r.status}`),
    trips: (trips.get(id) ?? []).length,
    claims: (claims.get(id) ?? []).length,
    poolCar: (fleet.get(id) ?? []).length,
  };
}

if (rest[0] === '--find') {
  const people = [...emp.keys()].map(card);
  const pick = (name: string, f: (p: Any) => boolean, n = 5) => console.log(`\n## ${name}\n` + people.filter(f).slice(0, n).map((p) => JSON.stringify(p)).join('\n'));
  pick('holder, bad PT, releases often', (p) => p.grants.some((g: string) => g.startsWith('permit')) && (p.commute?.ratio ?? 0) >= 2 && p.released >= 20);
  pick('holder, could switch (ratio < 1.3)', (p) => p.grants.some((g: string) => g.startsWith('permit')) && (p.commute?.ratio ?? 9) < 1.3);
  pick('waitlisted on time, then late in 2027 too', (p) => p.yearly.some((y: Any) => y.status === 'waitlisted' && !y.late));
  pick('appeal upheld', (p) => p.yearly.some((y: Any) => y.appeal === 'upheld'));
  pick('late request (joiner?)', (p) => p.yearly.some((y: Any) => y.late));
  pick('PT subsidy + many day requests', (p) => p.subsidies.some((s: string) => s.startsWith('pt-subsidy granted')) && p.days.asked >= 20);
  pick('cyclist with bike subsidy', (p) => p.subsidies.some((s: string) => s.startsWith('bike-subsidy granted')));
  pick('day requester waitlisted often', (p) => p.days.waitlisted >= 15);
  pick('many trips and claims', (p) => p.trips >= 30 && p.claims >= 15);
} else for (const id of rest) console.log(JSON.stringify(card(id), null, 1));
