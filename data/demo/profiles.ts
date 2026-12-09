/**
 * Declared vehicles and carpool profiles for the demo staff (fix plan 2, task K5).
 *
 * `employees.json` is a recorded file (staff.ts, record.ts), which `synth.ts` never overwrites,
 * so the K0 fields that are declared by employees, not recorded, are added here in a separate,
 * deterministic pass:
 *
 * - `vehicles`: one per declared plate (kind car, EV or plug-in hybrid), a few motorbikes (riders
 *   with no car, and a few car drivers who also ride), one 7-seat car. `declared.plates` stays.
 * - `carpool`: about 25 people opted in along two corridors toward Lausanne HQ, so the matching
 *   (insights `pickUp()`: on the driver's way, nearer the site, detour within the limit, arrival
 *   and departure within the window) finds matches: the Gros-de-Vaud (Echallens, Poliez) and
 *   La Côte (Morges, Rolle, Gland). Sofia (E-0005) drives Léo (E-0006) and one more passenger.
 *
 * `pnpm tsx data/demo/profiles.ts` rewrites `employees.json` in place (keeping its header);
 * `synth.ts` applies the same pass to synthetic staff. The pass recomputes from scratch, so running
 * it twice changes nothing (a test checks the file on disk is a fixed point).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CommuteRecord, CommutesFile, EmployeesFile } from '../../packages/parking/src/fixtures.js';
import { pickUp } from '../../packages/parking/src/insights/carpool.js';
import { bearing } from '../../packages/parking/src/insights/geo.js';
import type { CarpoolProfile, Employee, EmployeeId, LatLon, Vehicle, VehicleKind } from '../../packages/parking/src/types.js';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Lausanne HQ, where both corridors lead. */
const HQ: LatLon = { lat: 46.5186, lon: 6.6297 };
/** Same figures as the insights options and the company's carpool settings. */
const MATCH = { roadFactor: 1.3, kmh: 35, maxDetourMin: 10, maxDetourPct: 15, windowMin: 15, zoneKm: 3 };

export const SOFIA: EmployeeId = 'E-0005';
export const LEO: EmployeeId = 'E-0006';
/** The persona and mockup names (E-0001 to E-0020) keep their stories: only Sofia and Léo opt in. */
const STORY_IDS = new Set(Array.from({ length: 20 }, (_, i) => `E-${String(i + 1).padStart(4, '0')}`));

/** The two corridors, as bearings seen from HQ and a distance band. */
export const CORRIDORS = [
  { id: 'gros-de-vaud', name: 'North: Echallens, Poliez and the Gros-de-Vaud', from: 340, to: 40, minKm: 5, maxKm: 25, drivers: 4, people: 13 },
  { id: 'la-cote', name: 'West: Morges, Rolle and La Côte', from: 240, to: 285, minKm: 5, maxKm: 40, drivers: 4, people: 13 },
] as const;

/** A stable number in [0, 1) for a string (FNV-1a), same as synth.ts. */
function hash01(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0) / 4294967296;
}
const pad = (n: number, w = 2) => String(n).padStart(w, '0');
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;

// ---------------------------------------------------------------------------------------------
// Vehicles
// ---------------------------------------------------------------------------------------------

/** Car kinds of the personas, fixed so their stories read the same. */
const PERSONA_KIND: Record<EmployeeId, VehicleKind> = { 'E-0001': 'car', 'E-0002': 'car', 'E-0003': 'car', 'E-0004': 'car', [SOFIA]: 'car', [LEO]: 'car' };

function motorbikePlate(id: string): string {
  return `VD ${10_000 + Math.floor(hash01(`moto${id}`) * 89_999)}`;
}

function vehiclesOf(e: Employee): Vehicle[] | undefined {
  const out: Vehicle[] = [];
  for (const [i, plate] of (e.declared.plates ?? []).entries()) {
    const x = hash01(`veh${e.id}${i}`);
    const kind: VehicleKind = PERSONA_KIND[e.id] ?? (x < 0.09 ? 'ev' : x < 0.15 ? 'phev' : 'car');
    out.push({ plate, kind, ...(e.id === SOFIA ? { seats: 5 } : {}) });
  }
  if (STORY_IDS.has(e.id)) return out.length ? out : undefined;
  // Riders: a few people with no car ride a motorbike, a few drivers also have one.
  const m = hash01(`moto-${e.id}`);
  if ((!out.length && m < 0.03) || (out.length && m < 0.008)) out.push({ plate: motorbikePlate(e.id), kind: 'motorbike' });
  return out.length ? out : undefined;
}

// ---------------------------------------------------------------------------------------------
// Carpool
// ---------------------------------------------------------------------------------------------

interface Cand {
  e: Employee;
  r: CommuteRecord;
  home: LatLon;
  km: number;
}

const inCorridor = (c: (typeof CORRIDORS)[number], home: LatLon, km: number) => {
  const b = bearing(HQ, home);
  const inside = c.from > c.to ? b >= c.from || b <= c.to : b >= c.from && b <= c.to;
  return inside && km >= c.minKm && km <= c.maxKm;
};

/** Whether `p` is a match for driver `d`: on the way, nearer the site, both time windows, detour. */
export function isMatch(d: { e: Employee; r: CommuteRecord }, p: { e: Employee; r: CommuteRecord }): { detourMin: number } | null {
  const route = d.r.carRoute;
  const home = p.e.home.location;
  if (!route || route.coordinates.length < 2 || !home || p.e.id === d.e.id || p.e.siteId !== d.e.siteId) return null;
  if (p.r.homeKm > d.r.homeKm + 0.5 || p.r.homeKm <= MATCH.zoneKm) return null;
  if (Math.abs(toMin(p.e.workPattern.start) - toMin(d.e.workPattern.start)) > MATCH.windowMin) return null;
  if (Math.abs(toMin(p.e.workPattern.end) - toMin(d.e.workPattern.end)) > MATCH.windowMin) return null;
  const at = pickUp({ route: route.coordinates, km: route.km, minutes: route.minutes }, home, MATCH.roadFactor, MATCH.kmh);
  const limit = Math.max(MATCH.maxDetourMin, (route.minutes * MATCH.maxDetourPct) / 100);
  return at && at.min <= limit ? { detourMin: Math.round(at.min) } : null;
}

export interface CarpoolPlan {
  drivers: EmployeeId[];
  passengers: EmployeeId[];
  /** "either": has a car but rides too. */
  either: EmployeeId[];
  /** The 7-seat car's owner. */
  sevenSeater: EmployeeId;
  /** Sofia's crew: Léo, then one more passenger who matches her (not in the 2027 permit round). */
  sofiaCrew: EmployeeId[];
  corridorOf: Map<EmployeeId, string>;
}

/** Who opts in, deterministically from homes, work patterns and car routes. */
export function carpoolPlan(employees: Employee[], records: CommuteRecord[]): CarpoolPlan {
  const rec = new Map(records.filter((r) => r.siteId === 'lausanne-hq').map((r) => [r.employeeId, r]));
  const byId = new Map(employees.map((e) => [e.id, e]));
  const cand = (e: Employee): Cand | null => {
    const r = rec.get(e.id);
    if (!r || !e.home.location || e.siteId !== 'lausanne-hq' || e.hr.companyCar || e.declared.reducedMobility) return null;
    return { e, r, home: e.home.location, km: r.homeKm };
  };
  // Nobody who shares a first name with a persona or mockup name ("Marco B." would read as Marco).
  const storyNames = new Set(employees.filter((e) => STORY_IDS.has(e.id)).map((e) => e.firstName));
  // Small test staffs may lack Sofia, Léo or their commutes: the plan is then just smaller.
  const sofia = byId.get(SOFIA) && cand(byId.get(SOFIA)!);
  const leo = byId.get(LEO) && cand(byId.get(LEO)!);
  const drivers: EmployeeId[] = sofia ? [SOFIA] : [];
  const passengers: EmployeeId[] = sofia && leo ? [LEO] : [];
  const corridorOf = new Map<EmployeeId, string>([...drivers, ...passengers].map((id) => [id, CORRIDORS[0].id]));
  const taken = new Set<EmployeeId>([SOFIA, LEO]);
  let sevenSeater = '';
  let sofiaThird = '';

  for (const c of CORRIDORS) {
    const pool = employees
      .filter((e) => !STORY_IDS.has(e.id) && !storyNames.has(e.firstName))
      .map(cand)
      .filter((x): x is Cand => !!x && inCorridor(c, x.home, x.km));
    const matchesOf = (d: Cand) => pool.filter((p) => !taken.has(p.e.id) && isMatch(d, p));
    const members = () => [...corridorOf.values()].filter((x) => x === c.id).length;

    // Sofia first on her corridor: Léo, then the match with the smallest detour among those living
    // at least 8 km out (someone in Le Mont, next to HQ, frees little); no car of their own first.
    if (c.id === 'gros-de-vaud' && sofia && leo) {
      const third = matchesOf(sofia)
        .filter((p) => p.km >= 8 && !p.e.workPattern.shiftId)
        .sort((a, b) => Number(!!a.e.declared.plates) - Number(!!b.e.declared.plates) || isMatch(sofia, a)!.detourMin - isMatch(sofia, b)!.detourMin || a.e.id.localeCompare(b.e.id))[0];
      if (third) {
        sofiaThird = third.e.id;
        passengers.push(sofiaThird);
        taken.add(sofiaThird);
        corridorOf.set(sofiaThird, c.id);
      }
    }

    // Drivers: people with a car whose way passes the most opted-in candidates, one per town.
    const towns = new Set<string>();
    const ranked = pool
      .filter((d) => d.e.declared.plates && !taken.has(d.e.id))
      .map((d) => ({ d, n: matchesOf(d).length }))
      .sort((a, b) => b.n - a.n || b.d.km - a.d.km || a.d.e.id.localeCompare(b.d.e.id));
    const picked: Cand[] = [];
    for (const { d, n } of ranked) {
      if (picked.length >= c.drivers - (c.id === 'gros-de-vaud' && sofia ? 1 : 0)) break;
      if (n < 2 || towns.has(d.e.home.town)) continue;
      towns.add(d.e.home.town);
      picked.push(d);
      drivers.push(d.e.id);
      taken.add(d.e.id);
      corridorOf.set(d.e.id, c.id);
    }
    if (c.id === 'la-cote' && picked[0]) sevenSeater = picked[0].e.id;

    // Passengers: round-robin over the drivers, nearest match first, until the corridor is full.
    const wanted = new Map(picked.map((d) => [d.e.id, d.e.id === sevenSeater ? 4 : 2]));
    for (let round = 0; members() < c.people && round < 6; round++) {
      for (const d of picked) {
        if (members() >= c.people || (wanted.get(d.e.id) ?? 0) <= 0) continue;
        const next = matchesOf(d).sort((a, b) => isMatch(d, a)!.detourMin - isMatch(d, b)!.detourMin || a.e.id.localeCompare(b.e.id))[0];
        if (!next) continue;
        wanted.set(d.e.id, wanted.get(d.e.id)! - 1);
        passengers.push(next.e.id);
        taken.add(next.e.id);
        corridorOf.set(next.e.id, c.id);
      }
    }
  }
  // Drivers' colleagues who have a car of their own say "either".
  const either = passengers.filter((id) => id !== LEO && id !== sofiaThird && byId.get(id)!.declared.plates && hash01(`either${id}`) < 0.6);
  return { drivers, passengers, either, sevenSeater, sofiaCrew: [...(passengers.includes(LEO) ? [LEO] : []), ...(sofiaThird ? [sofiaThird] : [])], corridorOf };
}

/** Home-to-work windows prefilled from the HR work pattern. */
function profileOf(e: Employee, plan: CarpoolPlan, vehicles: Vehicle[] | undefined): CarpoolProfile | undefined {
  const isDriver = plan.drivers.includes(e.id);
  if (!isDriver && !plan.passengers.includes(e.id)) return undefined;
  const role = isDriver ? 'driver' : plan.either.includes(e.id) ? 'either' : 'passenger';
  const car = vehicles?.find((v) => v.kind !== 'motorbike');
  const seats = car ? (car.seats ?? 5) : 0;
  const start = toMin(e.workPattern.start);
  const end = toMin(e.workPattern.end);
  const day = 1 + Math.floor(hash01(`opt${e.id}`) * 28);
  return {
    optedIn: true,
    role,
    ...(role !== 'passenger' && car ? { seatsOffered: e.id === SOFIA ? 3 : e.id === plan.sevenSeater ? 4 : Math.min(seats - 1, 2), plate: car.plate } : {}),
    days: e.workPattern.weekdays,
    arrive: { from: hhmm(start - 20), to: hhmm(start) },
    depart: { from: hhmm(end), to: hhmm(end + 20) },
    pickUp: { kind: 'home' },
    updatedAt: e.id === SOFIA || e.id === LEO ? '2026-11-24T18:05:00+01:00' : `2026-11-${pad(day)}T12:30:00+01:00`,
  };
}

/** Vehicles for everyone, carpool profiles for the opted-in. Pure; ignores what is already there. */
export function declareProfiles(file: EmployeesFile, records: CommuteRecord[]): EmployeesFile {
  const base = file.employees.map(({ vehicles: _v, carpool: _c, ...e }) => e as Employee);
  const plan = carpoolPlan(base, records);
  const employees = base.map((e) => {
    let vehicles = vehiclesOf(e);
    if (e.id === plan.sevenSeater && vehicles) vehicles = vehicles.map((v, i) => (i === 0 ? { ...v, kind: 'car' as const, seats: 7 } : v));
    const carpool = profileOf(e, plan, vehicles);
    return { ...e, ...(vehicles ? { vehicles } : {}), ...(carpool ? { carpool } : {}) };
  });
  return { ...file, employees };
}

function main(): void {
  const path = join(HERE, 'employees.json');
  const file = JSON.parse(readFileSync(path, 'utf8')) as EmployeesFile;
  const commutes = JSON.parse(readFileSync(join(HERE, 'commutes.json'), 'utf8')) as CommutesFile;
  const out = declareProfiles(file, commutes.records);
  const note = 'Vehicles and carpool profiles declared by data/demo/profiles.ts (K5).';
  if (!out.notes?.includes(note)) out.notes = `${out.notes ?? ''} ${note}`.trim();
  // serialize() lives in synth.ts; imported lazily so synth.ts can import this file.
  void import('./synth.js').then(({ serialize }) => {
    writeFileSync(path, serialize('employees.json', out));
    const plan = carpoolPlan(file.employees, commutes.records);
    const n = out.employees.filter((e) => e.carpool?.optedIn).length;
    const kinds = out.employees.flatMap((e) => e.vehicles ?? []).reduce<Record<string, number>>((m, v) => ((m[v.kind] = (m[v.kind] ?? 0) + 1), m), {});
    console.log(`employees.json: ${n} opted in (${plan.drivers.length} drivers), Sofia's crew ${plan.sofiaCrew.join(', ')}, 7 seats ${plan.sevenSeater}; vehicles ${JSON.stringify(kinds)}`);
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
