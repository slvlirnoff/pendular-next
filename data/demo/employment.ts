/**
 * Leavers and mid-year joiners for the demo (fix plan 2, task T13).
 *
 * HR dates are not in the recorded staff list (`employees.json`), so `synth.ts` writes them to
 * `employment.json` (synthetic) and the loaders merge them into `Employee.employment` with
 * `withEmployment`. Picked on the seed as made, deterministically (hashes of ids):
 *
 * - three leavers, none of the story people (E-0001 to E-0020):
 *   L1 holds a 2026 permit at Lausanne HQ and asked for 2027, last day Fri 18 Dec 2026: the permit
 *      ends then, the 2027 request is closed, the space goes to the daily rounds (no 2026 waitlist);
 *   L2 is on the 2027 round's waitlist (simulation), last day Fri 29 Jan 2027: the request is cut
 *      to 29 Jan and the pre-publish check lists them;
 *   L3 holds the 2026 PT subsidy, last day Thu 17 Dec 2026: the subsidy stops, December is paid
 *      for 17 of 31 days.
 * - three joiners at Lausanne HQ with nothing in the seed (no grant, request, booking, survey,
 *   carpool profile), first days Mon 4, 11 and 18 Jan 2027: J1 drives from beyond the exclusion
 *   zone with poor PT (a late permit request goes to the end of the waitlist), J2 has good PT (PT subsidy from
 *   the first day), J3 anyone else.
 *
 * `applyLeavers` then applies each leaver's last day to the seed with the engine's
 * `leaverEffects`, the same function the API and the mock run.
 */
import type { CommuteRecord, EmploymentFile, FixtureHeader, SeedFile } from '../../packages/parking/src/fixtures.js';
import { leaverEffects } from '../../packages/parking/src/engine/employment.js';
import type { Employee, EmployeeId } from '../../packages/parking/src/types.js';

export const LEAVER_DAYS = { permit: '2026-12-18', waitlisted: '2027-01-29', ptSubsidy: '2026-12-17' } as const;
export const JOINER_DAYS = ['2027-01-04', '2027-01-11', '2027-01-18'] as const;

/** Story people keep their stories. */
const STORY = (id: string) => Number(id.slice(2)) <= 20;

function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 4294967296;
}
const byHash = (salt: string) => (a: { id: string }, b: { id: string }) => hash01(`${salt}${a.id}`) - hash01(`${salt}${b.id}`);

/** Who leaves and who joins, on the seed as made (before any leaver is applied). */
export function employmentPlan(employees: Employee[], records: CommuteRecord[], seed: SeedFile, header: FixtureHeader): EmploymentFile {
  const rec = new Map(records.map((r) => [r.employeeId, r]));
  const round = seed.rounds.find((r) => r.kind === 'yearly');
  const waitlisted = new Set((round?.result?.waitlist ?? []).map((p) => p.employeeId));
  const granted = new Set((round?.result?.tiers ?? []).flatMap((t) => t.placements.filter((p) => p.granted).map((p) => p.employeeId)));
  const holds = (id: EmployeeId, offerId: string) => seed.grants.some((g) => g.employeeId === id && g.offerId === offerId && g.to >= '2026-12-31');
  const live = (id: EmployeeId) => seed.requests.filter((r) => r.employeeId === id);
  const inCrew = new Set((seed.crews ?? []).flatMap((c) => [c.driverId, ...c.passengers.map((p) => p.employeeId)]));
  const plain = employees.filter((e) => !STORY(e.id) && !inCrew.has(e.id) && !e.carpool).sort(byHash('t13'));

  // L1: a 2026 permit at HQ, granted in the 2027 simulation, nothing else open.
  const l1 = plain.find((e) => holds(e.id, 'yearly-permit-lhq') && granted.has(e.id) && seed.grants.some((g) => g.employeeId === e.id && g.carParkId === 'lhq-garage') && live(e.id).every((r) => r.inbox.length === 0));
  // L2: waitlisted in the 2027 simulation, holds nothing.
  const l2 = plain.find((e) => e.id !== l1?.id && waitlisted.has(e.id) && !seed.grants.some((g) => g.employeeId === e.id) && live(e.id).every((r) => r.inbox.length === 0));
  // L3: the 2026 PT subsidy and nothing for 2027.
  const l3 = plain.find((e) => holds(e.id, 'pt-subsidy') && live(e.id).length === 1 && !seed.grants.some((g) => g.employeeId === e.id && g.from >= '2027-01-01'));

  // Joiners: nothing in the seed at all.
  const busy = new Set<EmployeeId>([
    ...seed.grants.map((g) => g.employeeId),
    ...seed.requests.map((r) => r.employeeId),
    ...seed.bookings.map((b) => b.employeeId),
    ...seed.releases.map((r) => r.employeeId),
    ...seed.survey.map((a) => a.employeeId),
    ...inCrew,
  ]);
  const idle = plain.filter((e) => e.siteId === 'lausanne-hq' && !busy.has(e.id) && rec.has(e.id) && !e.hr.companyCar).sort(byHash('join'));
  // J1: the furthest beyond the exclusion zone with poor PT (a car declared or not: a joiner declares it on asking).
  const j1 = idle.filter((e) => rec.get(e.id)!.homeKm > 12 && rec.get(e.id)!.ptCarRatio < 5).sort((a, b) => rec.get(b.id)!.ptCarRatio - rec.get(a.id)!.ptCarRatio)[0];
  const j2 = idle.find((e) => e.id !== j1?.id && rec.get(e.id)!.segment === 'goodPt');
  const j3 = idle.find((e) => e.id !== j1?.id && e.id !== j2?.id);

  const out: EmploymentFile['employment'] = [];
  const leave = (e: Employee | undefined, to: string, story: string) => e && out.push({ employeeId: e.id, to, story });
  leave(l1, LEAVER_DAYS.permit, 'leaver: 2026 permit holder, asked for 2027');
  leave(l2, LEAVER_DAYS.waitlisted, 'leaver: on the 2027 waitlist');
  leave(l3, LEAVER_DAYS.ptSubsidy, 'leaver: 2026 PT subsidy');
  [j1, j2, j3].forEach((e, i) => e && out.push({ employeeId: e.id, from: JOINER_DAYS[i]!, story: ['joiner: drives from far, will ask for a permit', 'joiner: good PT', 'joiner'][i]! }));
  return { ...header, employment: out.sort((a, b) => a.employeeId.localeCompare(b.employeeId)) };
}

/** The seed with each leaver's last day applied (grants end, requests close or shorten, bookings cancelled). */
export function applyLeavers(seed: SeedFile, employment: EmploymentFile, now: string): SeedFile {
  let out = seed;
  const today = now.slice(0, 10);
  for (const x of employment.employment) {
    if (!x.to) continue;
    // The seed's leavers are in no crew (employmentPlan): no carpool config needed.
    const fx = leaverEffects({ id: x.employeeId, employment: { to: x.to } }, out, now, today);
    const swap = <T extends { id: string }>(list: T[], items: T[]) => {
      const by = new Map(items.map((i) => [i.id, i]));
      return list.map((i) => by.get(i.id) ?? i);
    };
    out = { ...out, grants: swap(out.grants, fx.grants), requests: swap(out.requests, fx.requests), bookings: swap(out.bookings, fx.bookings) };
  }
  return out;
}
