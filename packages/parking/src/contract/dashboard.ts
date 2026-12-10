/**
 * Dashboard (A1, Cyprien 10 Dec): the strip on top of the desk's landing, one row per site:
 * occupancy today, the next daily round and the site's latest yearly round. The parking API and the
 * fixture API (mock mode) both build it here, so the two agree.
 */
import type { CarPark, Employee, IsoDate, IsoDateTime, Localized, OccupancyCell, Round, RoundStatus, Site, SiteId } from '../types.js';
import { roundSite } from '../sites.js';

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
  yearly: { roundId: string; name: Localized; status: RoundStatus; requests: number; spaces: number; granted: number; waitlisted: number; appealsOpen: number } | null;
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
    const yearly = x.rounds.filter((r) => r.kind === 'yearly' && roundSite(r, x.carParks) === s.id).sort((a, b) => b.covers.from.localeCompare(a.covers.from))[0];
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
