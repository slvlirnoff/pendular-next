import { appendFile, mkdir, readdir, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { FareTrip } from './fares.js';

/**
 * The OJP Fare requests that did not give a price, kept to be looked into: what was sent, what
 * came back. Three kinds:
 *   error     the service refused or failed (HTTP 4xx/5xx, timeout, network, unreadable answer)
 *   unpriced  it answered, without a price for the trip (often with an OJP ErrorCondition)
 *   partial   it priced some rides only (abroad, on demand, a ride NOVA does not know)
 *
 * One JSON line per request in `<dir>/<YYYY-MM-DD>.jsonl` (UTC day), the last `keepDays` days
 * kept, at most `maxBytesPerDay` a day (the rest counted, not written). The latest ones are also
 * kept in memory for GET /fares/failures. Without a directory only the memory copy is kept.
 */
export type FareFailureKind = 'error' | 'unpriced' | 'partial';

export type FareFailure = {
  at: string;
  kind: FareFailureKind;
  tripId: string;
  halfFare: boolean;
  ms: number;
  /** HTTP status, when the service answered. */
  status?: number;
  /** Ours (timeout, HTTP …) or the service's (OJP ErrorCondition text). */
  reason: string;
  /** The rides as the planner sent them (stops, times, operator, category, number). */
  trip: FareTrip;
  request: string;
  /** The answer, cut at `maxResponseChars`. */
  response?: string;
};

export type FareLogOptions = {
  dir?: string;
  keepDays?: number;
  maxBytesPerDay?: number;
  maxResponseChars?: number;
  /** How many are kept in memory. */
  recent?: number;
  kinds?: readonly FareFailureKind[];
  now?: () => number;
  log?: (line: string) => void;
};

export class FareLog {
  private readonly recentList: FareFailure[] = [];
  private day = '';
  private bytesToday = 0;
  private ready?: Promise<void>;
  private writing: Promise<void> = Promise.resolve();
  readonly state = { logged: 0, dropped: 0, writeErrors: 0, byKind: { error: 0, unpriced: 0, partial: 0 } as Record<FareFailureKind, number> };
  private readonly o: Required<Omit<FareLogOptions, 'dir'>> & { dir?: string };

  constructor(opts: FareLogOptions = {}) {
    this.o = {
      keepDays: 14,
      maxBytesPerDay: 50_000_000,
      maxResponseChars: 8000,
      recent: 100,
      kinds: ['error', 'unpriced', 'partial'],
      now: Date.now,
      log: console.log,
      ...opts,
    };
  }

  /** Notes one failed request; the file is written in the background (see flush()). */
  note(f: Omit<FareFailure, 'at'>): void {
    if (!this.o.kinds.includes(f.kind)) return;
    const entry: FareFailure = { at: new Date(this.o.now()).toISOString(), ...f };
    if (entry.response !== undefined && entry.response.length > this.o.maxResponseChars) entry.response = entry.response.slice(0, this.o.maxResponseChars) + '…';
    this.state.logged++;
    this.state.byKind[entry.kind]++;
    this.recentList.push(entry);
    if (this.recentList.length > this.o.recent) this.recentList.shift();
    if (this.o.dir) this.writing = this.writing.then(() => this.write(entry));
  }

  /** The latest first, with how many of each reason among them. */
  recent(limit = 20, kind?: FareFailureKind) {
    const list = this.recentList.filter((f) => !kind || f.kind === kind).reverse();
    const reasons: Record<string, number> = {};
    for (const f of list) {
      const k = `${f.kind}: ${short(f.reason)}`;
      reasons[k] = (reasons[k] ?? 0) + 1;
    }
    return { ...this.status(), reasons, failures: list.slice(0, Math.max(0, limit)) };
  }

  status() {
    return { ...this.state, byKind: { ...this.state.byKind }, ...(this.o.dir ? { dir: this.o.dir } : {}) };
  }

  /** Resolves once what was noted is written. */
  flush(): Promise<void> {
    return this.writing;
  }

  private async write(entry: FareFailure): Promise<void> {
    const dir = this.o.dir!;
    try {
      this.ready ??= mkdir(dir, { recursive: true }).then(() => undefined);
      await this.ready;
      const day = entry.at.slice(0, 10);
      if (day !== this.day) {
        this.day = day;
        // What an earlier start of the gateway wrote today counts too.
        this.bytesToday = await stat(join(dir, `${day}.jsonl`)).then(
          (st) => st.size,
          (e: NodeJS.ErrnoException) => {
            if (e.code === 'ENOENT') return 0;
            throw e;
          },
        );
        await this.prune(day);
      }
      const line = JSON.stringify(entry) + '\n';
      const n = Buffer.byteLength(line);
      if (this.bytesToday + n > this.o.maxBytesPerDay) {
        this.state.dropped++;
        return;
      }
      await appendFile(join(dir, `${day}.jsonl`), line);
      this.bytesToday += n;
    } catch (e) {
      this.ready = undefined;
      this.day = '';
      this.state.writeErrors++;
      this.o.log(`fares: failure log not written (${(e as Error).message})`);
    }
  }

  /** Days older than keepDays go. */
  private async prune(today: string): Promise<void> {
    const oldest = new Date(Date.parse(today) - (this.o.keepDays - 1) * 86_400_000).toISOString().slice(0, 10);
    for (const name of await readdir(this.o.dir!)) {
      const m = /^(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(name);
      if (m && m[1]! < oldest) await unlink(join(this.o.dir!, name)).catch(() => {});
    }
  }
}

/** A reason without what changes from one request to the next (ids, numbers, times). */
const short = (reason: string) => reason.replace(/\s+/g, ' ').replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, '…').slice(0, 120);
