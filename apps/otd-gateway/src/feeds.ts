import { alertTripIds, emptyFeed, fixFeed, forYear, type FixReport } from './gtfsrt.js';
import type { TripIds } from './tripIds.js';

/** A real-time feed of opentransportdata.swiss, as it is passed on to MOTIS. */
export type FeedSpec = {
  name: string;
  /** The address at opentransportdata.swiss. It answers with a redirect to a signed copy. */
  upstream: string;
  /** Its key (an API token of the opentransportdata.swiss API manager); none = an empty feed is served. */
  token?: string;
};

export type FeedState = {
  name: string;
  hasToken: boolean;
  /** When the copy served now was fetched. */
  fetchedAt?: string;
  bytes?: number;
  entities?: number;
  fixedTrips?: number;
  translatedRefs?: number;
  notRunningRefs?: number;
  pastRefs?: number;
  stopPlaces?: number;
  fetches: number;
  errors: number;
  lastError?: string;
  lastErrorAt?: string;
  /** How long the last fetch took, repair included. */
  lastMs?: number;
  /**
   * When the feed was last asked for, whole ("all") or by timetable year ("j27"): MOTIS asks
   * for each of its datasets once a minute, so this says that MOTIS is taking the feed.
   */
  askedAt: Record<string, string>;
};

export type FeedOptions = {
  /** Upstream is asked at most once in this many seconds; others get the copy in hand. */
  minIntervalS: number;
  /** A copy older than this is not served any more when upstream fails. */
  maxStaleS: number;
  fetch?: typeof fetch;
  now?: () => Date;
  log?: (line: string) => void;
  /** Where journey ids named by alerts are turned into trip_ids; none = passed on as they came. */
  tripIds?: TripIds;
};

export type Served = { status: number; body: Uint8Array; fetchedAt?: Date };

/**
 * One feed: fetched on demand, at most once per minIntervalS (opentransportdata.swiss allows 5
 * requests a minute per key, and MOTIS asks once per dataset each minute), repaired and
 * translated (gtfsrt.ts),
 * and kept, so that the last good copy is served while upstream fails, for maxStaleS.
 */
export class Feed {
  private copy?: { body: Uint8Array; at: Date; report: FixReport; years: Map<string, Uint8Array> };
  private lastTry = 0;
  private inFlight?: Promise<void>;
  readonly state: FeedState;
  private readonly fetch: typeof fetch;
  private readonly now: () => Date;
  private readonly log: (line: string) => void;

  constructor(
    private readonly spec: FeedSpec,
    private readonly opts: FeedOptions,
  ) {
    this.state = { name: spec.name, hasToken: Boolean(spec.token), fetches: 0, errors: 0, askedAt: {} };
    this.fetch = opts.fetch ?? fetch;
    this.now = opts.now ?? (() => new Date());
    this.log = opts.log ?? ((l) => console.log(l));
  }

  /** The feed, or with `year` ("j26") its part for that timetable year (gtfsrt.ts, forYear). */
  async get(year?: string): Promise<Served> {
    const now = this.now();
    this.state.askedAt[year ?? 'all'] = now.toISOString();
    if (!this.spec.token) return { status: 200, body: emptyFeed(now) };
    if (now.getTime() - this.lastTry >= this.opts.minIntervalS * 1000) {
      this.lastTry = now.getTime();
      this.inFlight ??= this.refresh().finally(() => (this.inFlight = undefined));
    }
    if (this.inFlight) await this.inFlight;
    const c = this.copy;
    if (c && this.now().getTime() - c.at.getTime() <= this.opts.maxStaleS * 1000) {
      if (!year) return { status: 200, body: c.body, fetchedAt: c.at };
      let body = c.years.get(year);
      if (!body) c.years.set(year, (body = forYear(c.body, year)));
      return { status: 200, body, fetchedAt: c.at };
    }
    return { status: 503, body: new TextEncoder().encode(this.state.lastError ?? 'no copy yet') };
  }

  private async refresh(): Promise<void> {
    const t0 = Date.now();
    this.state.fetches++;
    try {
      const res = await this.fetch(this.spec.upstream, {
        headers: { Authorization: `Bearer ${this.spec.token}`, 'Accept-Encoding': 'gzip' },
        redirect: 'follow',
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
      const raw = new Uint8Array(await res.arrayBuffer());
      // Trips of yesterday are kept: a night's trips run past midnight on the day before's date.
      const dropBefore = new Date(this.now().getTime() - 86_400_000).toISOString().slice(0, 10).replaceAll('-', '');
      const translate = this.opts.tripIds ? await this.opts.tripIds.lookup(alertTripIds(raw, dropBefore)) : undefined;
      const { body, report } = fixFeed(raw, { translate, dropBefore });
      const at = this.now();
      this.copy = { body, at, report, years: new Map() };
      Object.assign(this.state, { fetchedAt: at.toISOString(), bytes: body.length, lastMs: Date.now() - t0, ...report });
      delete this.state.lastError;
      this.log(
        `${this.spec.name}: ${(raw.length / 1e6).toFixed(1)} MB, ${report.entities} entities` +
          (report.fixedTrips ? `, ${report.fixedTrips} trip descriptors repaired` : '') +
          (report.translatedRefs ? `, ${report.translatedRefs} journey ids translated` : '') +
          (report.notRunningRefs ? ` (${report.notRunningRefs} not running on their date)` : '') +
          (report.pastRefs ? `, ${report.pastRefs} references to past days taken out` : '') +
          (report.stopPlaces ? `, ${report.stopPlaces} stop places made stations` : '') +
          `, ${Date.now() - t0} ms`,
      );
    } catch (e) {
      this.state.errors++;
      this.state.lastError = (e as Error).message;
      this.state.lastErrorAt = this.now().toISOString();
      this.state.lastMs = Date.now() - t0;
      this.log(`${this.spec.name}: failed (${this.state.lastError})` + (this.copy ? `, serving the copy of ${this.copy.at.toISOString()}` : ''));
    }
  }
}

/** The feeds, from the environment (.env at the root of the repository, or deploy/.env). */
export function feedsFromEnv(env = process.env): FeedSpec[] {
  return [
    // Trip updates: delays, cancelled trips and stops, added trips. Same trip_id and stop_id as the GTFS timetable.
    { name: 'gtfs-rt', upstream: env.GTFS_RT_URL || 'https://api.opentransportdata.swiss/la/gtfs-rt', token: env.GTFS_RT_TOKEN || undefined },
    // Service alerts (the SIRI-SX situations, as GTFS-RT alerts), in four languages.
    { name: 'gtfs-sa', upstream: env.GTFS_SA_URL || 'https://api.opentransportdata.swiss/la/gtfs-sa', token: env.GTFS_SA_TOKEN || undefined },
  ];
}
