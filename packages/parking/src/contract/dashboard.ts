/**
 * Dashboard (A1, Cyprien 10 Dec): the strip on top of the desk's landing, one row per site:
 * occupancy today, the next daily round and the site's latest yearly round. The parking API and the
 * fixture API (mock mode) both build it here, so the two agree.
 */
import type { CarPark, Employee, IsoDate, IsoDateTime, Localized, OccupancyCell, Round, RoundStatus, Site, SiteId } from '../types.js';
import { roundSite } from '../sites.js';
import { addDays } from '../engine/dates.js';
import { roundDatesOf } from './campaign.js';

export interface InboxSiteLine {
  siteId: SiteId;
  name: string;
  /** Today, full-day cells of the site's own car parks (half days repeat the same spaces). */
  occupancy: { used: number; capacity: number };
  /** The car park the gate list opens on: the site's first own car park. */
  gateCarParkId: string | null;
  /** The next open daily rounds of the site's car parks (one per car park), added up. */
  daily: { roundId: string; date: IsoDate; runsAt: IsoDateTime; requests: number; spaces: number } | null;
  /** The site's latest yearly round. */
  yearly: {
    roundId: string;
    name: Localized;
    status: RoundStatus;
    requests: number;
    spaces: number;
    granted: number;
    waitlisted: number;
    appealsOpen: number;
    /** R6 (N-15): requests open on this day; set while that day is still ahead (the round is not open yet). */
    opensOn?: IsoDate;
    /**
     * R6 (N-14, N-15): a round not published in time. `results`: past the results day the employees
     * were promised; `startsSoon`: its period starts within 7 days (`days` left); `started`: the
     * period has started. Absent when published or on time.
     */
    late?: { kind: 'results' | 'startsSoon' | 'started'; resultsOn: IsoDate; periodFrom: IsoDate; days?: number };
  } | null;
}

export interface InboxSitesInput {
  sites: Pick<Site, 'id' | 'name'>[];
  carParks: Pick<CarPark, 'id' | 'siteId' | 'kind'>[];
  rounds: Round[];
  /** Full-day occupancy cells of a car park today. */
  cellsToday(carParkId: string): OccupancyCell[];
  /** Requests a round counts. */
  requestsOf(round: Round): number;
  /** Open appeals on a round's requests. */
  appealsOf(round: Round): number;
  /** The desk user's sites (`DeskUser.siteIds`); absent or empty = all. */
  siteIds?: SiteId[] | undefined;
  /** R6: the demo day (a round whose requests have not opened is not the site's round yet). */
  today?: IsoDate;
}

/**
 * R6 (N-15): the site's yearly round to show: the latest one whose requests have opened (a round
 * drafted on publish for next year stays out until its request dates), else the first coming one.
 */
export function shownYearlyRound<R extends Pick<Round, 'opensAt' | 'covers'>>(rounds: R[], today?: IsoDate): R | undefined {
  const byStart = [...rounds].sort((a, b) => b.covers.from.localeCompare(a.covers.from));
  if (!today) return byStart[0];
  return byStart.find((r) => r.opensAt.slice(0, 10) <= today) ?? byStart[byStart.length - 1];
}

/** R6 (N-14, N-15): how late a yearly round is, for the dashboard (see `InboxSiteLine.yearly.late`). */
export function yearlyLateness(round: Round, today: IsoDate): NonNullable<NonNullable<InboxSiteLine['yearly']>['late']> | undefined {
  if (round.status === 'published' || round.kind !== 'yearly' || today > round.covers.to) return undefined;
  const resultsOn = roundDatesOf(round).resultsOn;
  const periodFrom = round.covers.from;
  if (today >= periodFrom) return { kind: 'started', resultsOn, periodFrom };
  if (today >= addDays(periodFrom, -7)) {
    const days = Math.round((Date.parse(`${periodFrom}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
    return { kind: 'startsSoon', resultsOn, periodFrom, days };
  }
  if (today > resultsOn) return { kind: 'results', resultsOn, periodFrom };
  return undefined;
}

/** One line per site the desk user works for, in the company's site order. */
export function inboxSites(x: InboxSitesInput): InboxSiteLine[] {
  const mine = x.siteIds?.length ? x.sites.filter((s) => x.siteIds!.includes(s.id)) : x.sites;
  return mine.map((s) => {
    const parks = x.carParks.filter((c) => c.siteId === s.id && c.kind === 'owned').map((c) => c.id);
    const cells = parks.flatMap((cp) => x.cellsToday(cp)).filter((c) => c.part === 'full');
    const open = x.rounds.filter((r) => r.kind === 'daily' && r.status === 'open' && r.carParkIds.some((cp) => parks.includes(cp))).sort((a, b) => a.runsAt.localeCompare(b.runsAt) || a.id.localeCompare(b.id));
    const first = open[0];
    const same = first ? open.filter((r) => r.runsAt === first.runsAt && r.covers.from === first.covers.from) : [];
    const yearly = shownYearlyRound(x.rounds.filter((r) => r.kind === 'yearly' && roundSite(r, x.carParks) === s.id), x.today);
    const late = yearly && x.today ? yearlyLateness(yearly, x.today) : undefined;
    const opensOn = yearly && x.today && yearly.opensAt.slice(0, 10) > x.today ? yearly.opensAt.slice(0, 10) : undefined;
    return {
      siteId: s.id,
      name: s.name,
      occupancy: { used: cells.reduce((a, c) => a + c.granted + c.booked, 0), capacity: cells.reduce((a, c) => a + c.capacity, 0) },
      gateCarParkId: parks[0] ?? null,
      daily: first ? { roundId: first.id, date: first.covers.from, runsAt: first.runsAt, requests: same.reduce((a, r) => a + x.requestsOf(r), 0), spaces: same.reduce((a, r) => a + r.capacity, 0) } : null,
      yearly: yearly
        ? {
            roundId: yearly.id,
            name: yearly.name,
            status: yearly.status,
            requests: x.requestsOf(yearly),
            spaces: yearly.capacity,
            granted: yearly.result?.tiers.reduce((a, t) => a + t.granted, 0) ?? 0,
            waitlisted: yearly.result?.waitlist.length ?? 0,
            appealsOpen: x.appealsOf(yearly),
            ...(opensOn ? { opensOn } : {}),
            ...(late ? { late } : {}),
          }
        : null,
    };
  });
}

/** How the desk reaches a person (dashboard call and e-mail links): work e-mail, internal extension, work mobile. */
export interface ContactDetails {
  email?: string;
  internalPhone?: string;
  mobilePhone?: string;
}

export function contactOf(e: Pick<Employee, 'email' | 'internalPhone' | 'mobilePhone'>): ContactDetails {
  return { ...(e.email ? { email: e.email } : {}), ...(e.internalPhone ? { internalPhone: e.internalPhone } : {}), ...(e.mobilePhone ? { mobilePhone: e.mobilePhone } : {}) };
}
