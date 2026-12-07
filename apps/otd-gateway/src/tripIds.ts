import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import type { Translate } from './gtfsrt.js';

type Trip = { tripId: string; service: string };
type Days = { first: number; bits: Uint8Array };

const dayNumber = (yyyymmdd: string) =>
  Date.UTC(Number(yyyymmdd.slice(0, 4)), Number(yyyymmdd.slice(4, 6)) - 1, Number(yyyymmdd.slice(6, 8))) / 86_400_000;

/**
 * The trips of the timetable behind an SBB journey id, read from data/build/trip-ids.tsv
 * (data/scripts/build-trip-ids.py: the days of each service, then journey id, trip_id and service
 * of each trip; 1.7 million trips with two timetable years). The whole table would take some
 * 300 MB in memory; the alerts of a moment name about ten thousand journeys. So the services are
 * read whole (36 000 lines), and the trips only for those journeys, in one pass over the file
 * (a few seconds), when a feed names journeys not seen before; the answers for the latest feed are
 * kept. The file is read again when it changes (a new data release).
 */
export class TripIds {
  private known = new Map<string, readonly Trip[]>();
  private services = new Map<string, Days>();
  private version = '';
  private warned = false;

  constructor(
    private readonly path: string,
    private readonly log: (line: string) => void = (l) => console.log(l),
  ) {}

  private lines() {
    return createInterface({ input: createReadStream(this.path), crlfDelay: Infinity });
  }

  private async readServices(): Promise<void> {
    this.services.clear();
    const rl = this.lines();
    for await (const line of rl) {
      if (!line.startsWith('S\t')) break; // the services come first
      const [, service, first, hex] = line.split('\t') as [string, string, string, string];
      this.services.set(service, { first: dayNumber(first), bits: Uint8Array.from(Buffer.from(hex, 'hex')) });
    }
    rl.close();
  }

  private runsOn(service: string, yyyymmdd: string): boolean {
    const s = this.services.get(service);
    if (!s || !/^\d{8}$/.test(yyyymmdd)) return false;
    const i = dayNumber(yyyymmdd) - s.first;
    return i >= 0 && i < s.bits.length * 8 && ((s.bits[i >> 3]! >> (i & 7)) & 1) === 1;
  }

  async lookup(ids: Iterable<string>): Promise<Translate> {
    const wanted = new Set(ids);
    const st = await stat(this.path).catch(() => null);
    if (!st) {
      if (!this.warned) this.log(`${this.path} not found: journey ids are passed on as they came (data/scripts/build-trip-ids.py writes it)`);
      this.warned = true;
      return () => undefined;
    }
    const version = `${st.mtimeMs}:${st.size}`;
    if (version !== this.version) {
      this.known.clear();
      await this.readServices();
      this.version = version;
    }
    const missing = new Set([...wanted].filter((id) => !this.known.has(id)));
    if (missing.size) {
      const found = new Map<string, Trip[]>();
      for await (const line of this.lines()) {
        if (!line.startsWith('T\t')) continue;
        const a = line.indexOf('\t', 2);
        const key = line.slice(2, a);
        if (!missing.has(key)) continue;
        const b = line.indexOf('\t', a + 1);
        const trip = { tripId: line.slice(a + 1, b), service: line.slice(b + 1) };
        const list = found.get(key);
        if (list) list.push(trip);
        else found.set(key, [trip]);
      }
      for (const id of missing) this.known.set(id, found.get(id) ?? []);
    }
    const next = new Map<string, readonly Trip[]>();
    for (const id of wanted) next.set(id, this.known.get(id)!);
    this.known = next;
    return (id, startDate) => {
      const trips = this.known.get(id);
      if (!trips?.length) return undefined;
      // Without a date, every trip of the journey; with one, those that run that day (none: the
      // reference cannot be resolved, and is passed on as it came).
      return startDate ? trips.filter((t) => this.runsOn(t.service, startDate)).map((t) => t.tripId) : trips.map((t) => t.tripId);
    };
  }
}
