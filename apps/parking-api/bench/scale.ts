/**
 * Scales the demo data for the performance profile: more staff (clones of the demo staff with
 * their seeded requests, grants and bookings, and car parks grown in proportion) and more years
 * of history (the seeded past copied into earlier years, closed). Plain data rewriting, no logic:
 * enough to see how routes grow, not a believable company.
 */
import type { Fixtures } from '@pareto/parking/fixtures';
import { docId, type CollectionName, type Snapshot } from '../src/state.js';

const clone = <T>(x: T): T => structuredClone(x);

/** Deep copy of `x` with every string `map` changes replaced. */
function rewrite<T>(x: T, map: (s: string) => string): T {
  if (typeof x === 'string') return map(x) as T;
  if (Array.isArray(x)) return x.map((v) => rewrite(v, map)) as T;
  if (x && typeof x === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(x)) o[k] = rewrite(v, map);
    return o as T;
  }
  return x;
}

const SEED_PER_PERSON = ['requests', 'grants', 'bookings', 'releases', 'survey', 'crews'] as const;

/** `k` times the staff: clone n gets ids E-<n><nnnn>, homes nudged, the same seeded holdings. */
export function scaleFixtures(fx: Fixtures, k: number): Fixtures {
  const base = fx.employees.employees;
  const employees = [...base];
  const records = [...fx.commutes.records];
  const seed = clone(fx.seed) as unknown as Record<string, unknown[]>;
  const seedIds = new Set<string>();
  for (const c of SEED_PER_PERSON) for (const d of seed[c] ?? []) if ((d as { id?: string }).id) seedIds.add((d as { id: string }).id);
  const empIds = new Set(base.map((e) => e.id));
  for (let n = 1; n < k; n++) {
    const idOf = (id: string) => `E-${n}${id.slice(2)}`;
    const map = (s: string) => (empIds.has(s) ? idOf(s) : seedIds.has(s) ? `${s}-c${n}` : s);
    for (const e of base) {
      const c = rewrite(e, map);
      delete (c as { persona?: unknown }).persona;
      c.email = c.email.replace('@', `+${n}@`);
      const loc = c.home?.location;
      if (loc) c.home!.location = { lat: loc.lat + ((n * 37) % 11 - 5) * 0.001, lon: loc.lon + ((n * 53) % 11 - 5) * 0.001 };
      employees.push(c);
    }
    for (const r of fx.commutes.records) records.push(rewrite(r, map));
    for (const c of SEED_PER_PERSON) {
      const docs = (fx.seed as unknown as Record<string, unknown[]>)[c] ?? [];
      // Crews only when every member is a clone of a staff member (always true here).
      for (const d of docs) seed[c]!.push(rewrite(d, map));
    }
  }
  const company = clone(fx.company);
  for (const p of company.pools) {
    p.spaces *= k;
    for (const f of p.features ?? []) f.spaces *= k;
  }
  for (const cp of company.carParks) if (typeof cp.totalSpaces === 'number') cp.totalSpaces *= k;
  return { ...fx, company, employees: { ...fx.employees, employees }, commutes: { ...fx.commutes, records }, seed: seed as unknown as Fixtures['seed'] };
}

/** Collections with a date history that a past year repeats. */
const DATED: CollectionName[] = ['requests', 'grants', 'rounds', 'bookings', 'releases', 'survey', 'payrollMonths', 'notifications', 'outbox', 'contacts', 'incidents', 'closures', 'messages', 'fleetBookings', 'businessTrips', 'expenseClaims', 'damageReports'];
const OPEN_REQUEST = new Set(['draft', 'submitted', 'needsCheck', 'waitlisted']);

const shiftYear = (s: string, y: number) => {
  const m = /^(\d{4})(-\d{2}(?:-\d{2})?)(.*)$/.exec(s);
  if (!m) return s;
  let rest = m[2]!;
  if (rest === '-02-29') rest = '-02-28';
  return `${Number(m[1]) - y}${rest}${m[3]}`;
};

/** `years` years of history: the dated collections copied 1..years-1 years back, every open item closed. */
export function scaleHistory(snap: Snapshot, years: number): Snapshot {
  const out = { meta: snap.meta, collections: { ...snap.collections } } as Snapshot;
  const ids = new Set<string>();
  for (const c of DATED) for (const d of snap.collections[c] as unknown[]) ids.add(docId(c, d as never));
  for (const c of DATED) {
    const add: unknown[] = [];
    for (let y = 1; y < years; y++) {
      const map = (s: string) => (ids.has(s) && !/^\d{4}-/.test(s) ? `${s}~${y}` : shiftYear(s, y));
      for (const d of snap.collections[c] as unknown[]) {
        const x = d as Record<string, unknown>;
        if (c === 'rounds' && x.status !== 'published') continue;
        if (c === 'grants' && typeof x.from === 'string' && x.from > (snap.meta.demoToday ?? '2026-12-09')) continue;
        const copy = rewrite(x, map);
        if (c === 'requests' && OPEN_REQUEST.has(copy.status as string)) copy.status = 'expired';
        if (c === 'bookings' && (copy.status === 'requested' || copy.status === 'waitlisted')) copy.status = 'cancelled';
        if (c === 'notifications') copy.readAt = copy.readAt ?? copy.at ?? copy.createdAt;
        add.push(copy);
      }
    }
    (out.collections as Record<string, unknown[]>)[c] = [...(snap.collections[c] as unknown[]), ...add];
  }
  return out;
}

/**
 * The API on scaled data: seeded as the server seeds (so closed payroll months get their frozen
 * lines), then the history copied into earlier years and swapped in.
 */
export async function openScaled(fx0: Fixtures, staff: number, years: number) {
  const { openApp } = await import('../src/app.js');
  const { Db } = await import('../src/state.js');
  const fx = staff > 1 ? scaleFixtures(fx0, staff) : fx0;
  const t0 = performance.now();
  const api = await openApp(fx);
  const seedMs = performance.now() - t0;
  if (years > 1) {
    const before = api.service.db.version;
    const db = new Db(scaleHistory(api.service.db.snapshot(), years));
    db.version = before + 1;
    api.service.db = db;
    db.commit();
  }
  return { ...api, fx, seedMs };
}
