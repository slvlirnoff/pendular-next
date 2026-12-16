/**
 * Background jobs on employee data (Cyprien 10 Dec 2026): an upload saves the people at once and
 * queues the slow work. Three jobs, each on its own, so none waits on another:
 *
 *   addresses  find the homes (Prism /locate in lists of 100, or the recorded geocoder 8 at a time)
 *   commutes   the commute figures and yearly comparison (Pareto), 4 people at a time
 *   trips      Paths trips on the demo dates, 4 at a time (live API only; recorded data has none to fetch)
 *
 * The queue lives in `meta.dataQueue`, so it survives a restart (the jobs start again on open).
 * A found address queues its commute and trips. While addresses or commutes are left, rounds wait.
 */
import type { DataJob, EmployeeDataStatus } from '@pareto/parking/contract';
import { recheckAfterMove } from '@pareto/parking/contract';
import type { Employee } from '@pareto/parking/types';
import type { RoutingFile } from '@pareto/parking/fixtures';
import type { Service } from './service.js';
import type { Saver } from './routes/router.js';
import type { GeocodeResult } from './sources.js';
import { inBatches, refresh } from './saved.js';

export type DataStage = 'addresses' | 'commutes' | 'trips';
export type DataQueue = Record<DataStage, string[]>;

const STAGES: DataStage[] = ['addresses', 'commutes', 'trips'];
const BATCH: Record<DataStage, number> = { addresses: 100, commutes: 20, trips: 8 };
const PARALLEL = { geocode: 8, commutes: 4, trips: 4 };
const NOT_FOUND: GeocodeResult = { quality: 'failed', matched: null, geocoder: undefined };

type AddressQuery = { address: string; postcode: string; town: string };
const textOf = (h: AddressQuery) => `${h.address}|${h.postcode}|${h.town}`;

export class DataJobs {
  private counts: Record<DataStage, { done: number; failed: number }> = { addresses: { done: 0, failed: 0 }, commutes: { done: 0, failed: 0 }, trips: { done: 0, failed: 0 } };
  private running = new Map<DataStage, Promise<void>>();

  constructor(
    private svc: Service,
    private save: Saver,
  ) {}

  private queue(): DataQueue {
    const m = this.svc.db.meta;
    return (m.dataQueue ??= { addresses: [], commutes: [], trips: [] });
  }

  /** Queues people for a job. Call inside a write; `kick()` once it is saved. */
  add(stage: DataStage, ids: string[]): void {
    if (!ids.length) return;
    const q = this.queue();
    if (!q[stage].length && !this.running.has(stage)) this.counts[stage] = { done: 0, failed: 0 };
    const have = new Set(q[stage]);
    for (const id of ids) if (!have.has(id)) q[stage].push(id);
    this.svc.db.touchMeta();
  }

  /** Starts every job that has work and is not running. */
  kick(): void {
    for (const stage of STAGES) if (!this.running.has(stage) && this.queue()[stage].length) this.running.set(stage, this.loop(stage));
  }

  /** Resolves when no job has work left (tests, scripts). */
  async idle(): Promise<void> {
    for (;;) {
      this.kick();
      const runs = [...this.running.values()];
      if (!runs.length) return;
      await Promise.all(runs);
    }
  }

  status(): EmployeeDataStatus {
    const q = this.queue();
    const job = (s: DataStage): DataJob => ({ left: q[s].length, ...this.counts[s] });
    const offline = this.svc.opts.commutes.kind !== 'live';
    return { addresses: job('addresses'), commutes: job('commutes'), trips: { ...job('trips'), ...(offline ? { offline } : {}) }, busy: q.addresses.length + q.commutes.length > 0 };
  }

  /** People left before rounds can run, or null. */
  holdsRounds(): { addresses: number; commutes: number } | null {
    const q = this.queue();
    return q.addresses.length + q.commutes.length ? { addresses: q.addresses.length, commutes: q.commutes.length } : null;
  }

  private async loop(stage: DataStage): Promise<void> {
    try {
      for (;;) {
        const ids = this.queue()[stage].slice(0, BATCH[stage]);
        if (!ids.length) return;
        await this.step(stage, ids);
      }
    } catch (err) {
      // Left in the queue; the next upload or restart starts the job again.
      console.error(`data job ${stage}:`, err);
    } finally {
      this.running.delete(stage);
    }
  }

  /** Takes ids off a queue (inside a save). */
  private drop(stage: DataStage, ids: string[]): void {
    const gone = new Set(ids);
    const q = this.queue();
    q[stage] = q[stage].filter((id) => !gone.has(id));
    this.svc.db.touchMeta();
  }

  /** ST10b (review of PR 231): a job runs outside a request; withData loads the staff it reads. */
  private people(ids: string[]): Promise<Employee[]> {
    return this.svc.withData(() => this.svc.db.getMany('employees', ids));
  }

  private async step(stage: DataStage, ids: string[]): Promise<void> {
    const svc = this.svc;
    const c = this.counts[stage];
    if (stage === 'addresses') {
      const people = await this.people(ids);
      const found = await geocodeAll(svc, people.map((e) => e.home));
      await this.save(() => {
        const located: string[] = [];
        people.forEach((was, i) => {
          const e = svc.db.get('employees', was.id);
          // Moved again meanwhile: the newer upload queued it again.
          if (!e || textOf(e.home) !== textOf(was.home)) return;
          const g = found[i] ?? NOT_FOUND;
          const { location: _l, doubts: _d, confirmed: _c, farFromTownKm: _f, ...rest } = e.home;
          svc.db.put('employees', { ...e, home: { ...rest, ...(g.location ? { location: g.location } : {}), quality: g.quality, ...(g.geocoder ? { geocoder: g.geocoder } : {}), ...(g.doubts?.length ? { doubts: g.doubts } : {}), ...(g.farFromTownKm ? { farFromTownKm: g.farFromTownKm } : {}) } });
          if (g.location) located.push(e.id);
          else c.failed++;
        });
        this.drop('addresses', ids);
        this.add('commutes', located);
        this.add('trips', located);
        c.done += ids.length;
      });
      this.kick();
      return;
    }
    if (stage === 'commutes') {
      const people = (await this.people(ids)).filter((e) => e.home.location);
      const recs = await inBatches(people, PARALLEL.commutes, async (e) => {
        const site = svc.db.meta.sites.find((s) => s.id === e.siteId);
        return site ? svc.opts.commutes.forEmployee(e, site).catch(() => null) : null;
      });
      await this.save(() => {
        people.forEach((e, i) => {
          const rec = recs[i];
          if (!rec) {
            c.failed++;
            return;
          }
          for (const r of svc.db.all('commutes').filter((x) => x.employeeId === e.id)) svc.db.remove('commutes', `${r.employeeId}@${r.siteId}`);
          svc.db.put('commutes', rec);
          // AG6: a move from the HR file: its requests are checked again now the new commute is in.
          const fromFile = svc.db.all('addressChanges').find((a) => a.employeeId === e.id && a.origin === 'upload' && a.appliedOn && !a.affects);
          if (fromFile) {
            const flagged = recheckAfterMove({ employee: e, commute: rec, requests: svc.requestsOf(e.id), grants: svc.activeGrants(e.id), offers: svc.db.all('offers'), now: svc.now, by: 'system', config: svc.config, offerOf: (r) => svc.offerOf(r) });
            for (const r of flagged) svc.db.put('requests', r);
            const ids = new Set(flagged.map((r) => r.id));
            svc.db.put('addressChanges', { ...fromFile, affects: { requestIds: [...ids], grantIds: svc.activeGrants(e.id).filter((g) => ids.has(g.requestId)).map((g) => g.id) } });
          }
        });
        c.failed += ids.length - people.length;
        this.drop('commutes', ids);
        c.done += ids.length;
      });
      return;
    }
    // trips: only a live API fetches them; on recorded data there is nothing to fetch.
    let ptAt: [string, RoutingFile['ptAt'][string]][] = [];
    if (svc.opts.commutes.kind === 'live') {
      const people = (await this.people(ids)).filter((e) => e.home.location);
      const got = await inBatches(people, PARALLEL.trips, (e) => svc.withData(() => refresh(svc, e.id, { what: ['trips'] }, this.save)).catch(() => null));
      c.failed += got.filter((r) => !r || r.unavailable.length > 0).length + (ids.length - people.length);
      // R7: PT at the person's start - 30, + 30 and 08:00, for the flexible-start and long-commute insights.
      const src = svc.opts.commutes;
      if (src.ptAt) {
        const date = referenceDay(svc);
        const at = await inBatches(people, PARALLEL.trips, async (e) => {
          const site = svc.db.meta.sites.find((x) => x.id === e.siteId);
          return site ? src.ptAt!(e, site, date).catch(() => null) : null;
        });
        ptAt = people.flatMap((e, i): [string, RoutingFile['ptAt'][string]][] => (at[i] ? [[e.id, at[i]!]] : []));
      }
    }
    await this.save(() => {
      if (ptAt.length) {
        const m = (svc.db.meta.ptAt ??= {});
        for (const [id, x] of ptAt) m[id] = x;
        svc.db.touchMeta();
      }
      this.drop('trips', ids);
      c.done += ids.length;
    });
  }
}

/** The day PT is searched on: the next Tuesday a week or more ahead (a normal working day, timetable known). */
function referenceDay(svc: Service): string {
  const d = new Date(`${svc.today()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Addresses found for an upload's check are kept for its upload (and the job), so a file is searched once. */
const FOUND = new WeakMap<Service, Map<string, GeocodeResult>>();

/** Every address, in lists when the geocoder takes one (Prism /locate), else 8 at a time. Never throws. */
export async function geocodeAll(svc: Service, qs: AddressQuery[]): Promise<GeocodeResult[]> {
  const memo = FOUND.get(svc) ?? new Map<string, GeocodeResult>();
  FOUND.set(svc, memo);
  if (memo.size > 50_000) memo.clear();
  const out = new Array<GeocodeResult>(qs.length);
  const todo: number[] = [];
  qs.forEach((q, i) => {
    const hit = memo.get(textOf(q));
    if (hit) out[i] = hit;
    else todo.push(i);
  });
  const geo = svc.opts.geocoder;
  const asked = todo.map((i) => ({ address: qs[i]!.address, postcode: qs[i]!.postcode, town: qs[i]!.town }));
  const got = geo.geocodeMany ? await geo.geocodeMany(asked).catch(() => []) : await inBatches(asked, PARALLEL.geocode, (q) => geo.geocode(q).catch(() => NOT_FOUND));
  todo.forEach((i, k) => {
    const g = got[k] ?? NOT_FOUND;
    out[i] = g;
    if (g.quality !== 'failed') memo.set(textOf(qs[i]!), g);
  });
  return out;
}
