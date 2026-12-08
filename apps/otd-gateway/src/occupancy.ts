import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { ZipFile } from './zip.js';

/** How full a train is expected to be: the levels of the forecast, from 1 (seats) to 3 (standing). */
export type Level = 'low' | 'medium' | 'high';
export type ClassLevels = { first?: Level; second?: Level };

/** One ride to look up: a train of an operator on its operating day, from a station to another. */
export type OccupancyAsk = {
  /** Operating day, YYYY-MM-DD. */
  date: string;
  /** The operator's number (the GTFS agency_id: 11 SBB, 33 BLS, 65 THURBO, 82 SOB, 86 zb). */
  operator: string;
  /** The train number (GTFS trip_short_name). */
  train: string;
  /** National stop numbers (UIC, 85xxxxx) of where the ride starts and ends. */
  from: string;
  to?: string;
};

const LEVEL: Record<string, number> = { manySeatsAvailable: 1, fewSeatsAvailable: 2, standingRoomOnly: 3 };
const NAME: (Level | undefined)[] = [undefined, 'low', 'medium', 'high'];

type Train = { stations: string[]; first: Uint8Array; second: Uint8Array };
type Day = Map<string, Train>;

type Forecast = {
  trains: {
    trainNumber: string;
    sections: { departureStationId: string; expectedDepartureOccupancies: { fareClass: string; occupancyLevel: string }[] }[];
  }[];
};

export type OccupancyState = {
  file?: string;
  downloadedAt?: string;
  days?: string[];
  operators?: string[];
  errors: number;
  lastError?: string;
  lastErrorAt?: string;
  indexed: string[];
  /** Rides asked about and those the forecast knew, since the service started; when one was last asked. */
  asked: number;
  known: number;
  lastAskedAt?: string;
};

/**
 * The occupancy forecast of opentransportdata.swiss ("occupancy-forecast-json-dataset"): for the
 * next 93 days, each train of SBB, BLS, THURBO, SOB and zb, section by section (station to next
 * station), how full its first and second class are expected to be. One ZIP, refreshed once a day,
 * no key. MOTIS has no place for it: the planner asks here for the rides of its answers.
 *
 * A ride's level is the highest of the sections it travels (from its first station to the one
 * before its last). The archive is downloaded to `path`; a day is read out of it when first asked
 * (some 60 MB of JSON, about a second) and the last few days asked are kept.
 */
export class Occupancy {
  private zip?: ZipFile;
  private days = new Map<string, Promise<Day>>();
  private downloading?: Promise<void>;
  readonly state: OccupancyState = { errors: 0, indexed: [], asked: 0, known: 0 };

  constructor(
    private readonly path: string,
    private readonly opts: { url: string; maxAgeH: number; keepDays: number; fetch?: typeof fetch; log?: (line: string) => void },
  ) {
    this.state.file = path;
  }

  private log(line: string) {
    (this.opts.log ?? console.log)(`occupancy: ${line}`);
  }

  /** Downloads the archive when it is missing or older than maxAgeH; the old one serves meanwhile. */
  async refresh(force = false): Promise<void> {
    const st = await stat(this.path).catch(() => null);
    if (st && !this.zip) await this.load(st.mtime);
    if (!force && st && Date.now() - st.mtimeMs < this.opts.maxAgeH * 3_600_000) return;
    this.downloading ??= this.download().finally(() => (this.downloading = undefined));
    return this.downloading;
  }

  private async download(): Promise<void> {
    const t0 = Date.now();
    try {
      const res = await (this.opts.fetch ?? fetch)(this.opts.url, { redirect: 'follow', headers: { 'user-agent': 'pareto-otd-gateway' }, signal: AbortSignal.timeout(600_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = Buffer.from(await res.arrayBuffer());
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(this.path + '.part', body);
      await rename(this.path + '.part', this.path);
      await this.load(new Date());
      this.log(`${(body.length / 1e6).toFixed(0)} MB downloaded in ${((Date.now() - t0) / 1000).toFixed(0)} s, ${this.state.days?.[0]} to ${this.state.days?.at(-1)}`);
    } catch (e) {
      this.state.errors++;
      this.state.lastError = (e as Error).message;
      this.state.lastErrorAt = new Date().toISOString();
      this.log(`download failed (${this.state.lastError})${this.zip ? ', the previous copy serves' : ''}`);
    }
  }

  private async load(at: Date): Promise<void> {
    const zip = await ZipFile.open(this.path);
    const old = this.zip;
    this.zip = zip;
    this.days.clear();
    this.state.indexed = [];
    await old?.close();
    const names = [...zip.entries.keys()];
    this.state.downloadedAt = at.toISOString();
    this.state.days = [...new Set(names.map((n) => n.split('/')[0]!))].sort();
    this.state.operators = [...new Set(names.map((n) => /operator-(\w+)\.json$/.exec(n)?.[1]).filter((x): x is string => !!x))].sort();
  }

  private day(date: string): Promise<Day> | undefined {
    const zip = this.zip;
    if (!zip || !this.state.days?.includes(date)) return undefined;
    let d = this.days.get(date);
    if (!d) {
      d = this.index(zip, date);
      this.days.set(date, d);
      d.catch(() => this.days.delete(date));
      while (this.days.size > this.opts.keepDays) this.days.delete(this.days.keys().next().value!);
      this.state.indexed = [...this.days.keys()];
    }
    return d;
  }

  private async index(zip: ZipFile, date: string): Promise<Day> {
    const t0 = Date.now();
    const day: Day = new Map();
    let sections = 0;
    for (const name of zip.entries.keys()) {
      const m = new RegExp(`^${date}/operator-(\\w+)\\.json$`).exec(name);
      if (!m) continue;
      const f = JSON.parse((await zip.read(name)).toString('utf8')) as Forecast;
      for (const t of f.trains ?? []) {
        const n = t.sections.length;
        const train: Train = { stations: new Array<string>(n), first: new Uint8Array(n), second: new Uint8Array(n) };
        t.sections.forEach((s, i) => {
          train.stations[i] = s.departureStationId;
          for (const o of s.expectedDepartureOccupancies ?? []) {
            const v = LEVEL[o.occupancyLevel] ?? 0;
            if (o.fareClass === 'firstClass') train.first[i] = v;
            else if (o.fareClass === 'secondClass') train.second[i] = v;
          }
        });
        sections += n;
        const key = `${m[1]}:${t.trainNumber}`;
        const had = day.get(key);
        // A number used twice the same day (rare): its sections are kept one after the other.
        day.set(
          key,
          had
            ? { stations: [...had.stations, ...train.stations], first: Uint8Array.from([...had.first, ...train.first]), second: Uint8Array.from([...had.second, ...train.second]) }
            : train,
        );
      }
    }
    this.log(`${date}: ${day.size} trains, ${sections} sections indexed in ${Date.now() - t0} ms`);
    return day;
  }

  /** The level of each ride asked, or null where the forecast does not know the train or the station. */
  async lookup(asks: readonly OccupancyAsk[]): Promise<(ClassLevels | null)[]> {
    const byDay = new Map<string, Day | undefined>();
    for (const a of asks) if (!byDay.has(a.date)) byDay.set(a.date, await this.day(a.date)?.catch(() => undefined));
    const levels = asks.map((a) => {
      const t = byDay.get(a.date)?.get(`${a.operator}:${a.train}`);
      if (!t) return null;
      const i = t.stations.indexOf(a.from);
      if (i < 0) return null;
      let end = a.to ? t.stations.indexOf(a.to, i + 1) : -1;
      if (end < 0) end = t.stations.length; // to the end of the train (its last station has no section)
      let first = 0;
      let second = 0;
      for (let k = i; k < end; k++) {
        first = Math.max(first, t.first[k]!);
        second = Math.max(second, t.second[k]!);
      }
      const out: ClassLevels = {};
      if (NAME[first]) out.first = NAME[first];
      if (NAME[second]) out.second = NAME[second];
      return out.first || out.second ? out : null;
    });
    if (asks.length) {
      this.state.asked += asks.length;
      this.state.known += levels.filter(Boolean).length;
      this.state.lastAskedAt = new Date().toISOString();
    }
    return levels;
  }
}
