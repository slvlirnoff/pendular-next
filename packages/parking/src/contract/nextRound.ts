/**
 * The next yearly round of a site (Cyprien, 10 Dec): no year is fixed in the code. Its period
 * follows the site's last yearly round (the day after it ends, for a year), or, for a site with
 * none yet, the next period after today (1 January for a calendar-year offer, else the first day
 * of the company's fiscal year). Its request window comes from the offer's calendar moved to that
 * year (1-31 October, run on 15 November by default for a 1 January start). When that window is
 * already past (a company set up in December), the round opens today for three weeks, runs three
 * days later, and its permits start a week after the run.
 *
 * Used by Company setup ("Create the round for <period>"), POST /api/rounds without dates, and
 * publishing a yearly round, which drafts the following one for the same site and offer. The API
 * and the fixture API share it.
 */
import type { CarPark, IsoDate, IsoDateTime, Localized, Offer, Round, RoundCampaign, SiteId } from '../types.js';
import { addDays, addYears } from '../engine/dates.js';
import { roundSite } from '../sites.js';

type Parks = Pick<CarPark, 'id' | 'siteId'>[];
type YearlyRound = Pick<Round, 'id' | 'kind' | 'offerId' | 'siteId' | 'carParkIds' | 'covers' | 'opensAt' | 'closesAt' | 'runsAt' | 'status'>;

export interface NextYearlyPeriod {
  covers: { from: IsoDate; to: IsoDate };
  opensOn: IsoDate;
  closesOn: IsoDate;
  runsOn: IsoDate;
  /** "2028", or "2027/28" for a period across two years. */
  label: string;
  /** The window of the usual calendar was past: opens today for three weeks. */
  late: boolean;
  /** The round it follows, if any. */
  after?: string;
}

export interface NextYearlyInput {
  offer: Pick<Offer, 'id' | 'calendar'>;
  siteId: SiteId;
  rounds: YearlyRound[];
  carParks: Parks;
  today: IsoDate;
  /** Company.fiscalYearStartMonth (1-12): where a period starts when the offer is not a calendar year. */
  fiscalYearStartMonth?: number;
}

const ymd = (y: number, m: number, d: number): IsoDate => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const addMonths = (d: IsoDate, n: number): IsoDate => {
  const y = Number(d.slice(0, 4));
  const m = Number(d.slice(5, 7)) - 1 + n;
  return ymd(y + Math.floor(m / 12), (((m % 12) + 12) % 12) + 1, Number(d.slice(8, 10)));
};

/** "2028", or "2027/28" when the period runs across two years. */
export function periodLabel(covers: { from: IsoDate; to: IsoDate }): string {
  const a = covers.from.slice(0, 4);
  const b = covers.to.slice(0, 4);
  return a === b ? a : `${a}/${b.slice(2)}`;
}

/** "Yearly permits 2028, Renens" in every language. */
export function yearlyRoundName(covers: { from: IsoDate; to: IsoDate }, siteName: string): Localized {
  const y = periodLabel(covers);
  return { fr: `Abonnements annuels ${y}, ${siteName}`, en: `Yearly permits ${y}, ${siteName}`, de: `Jahresbewilligungen ${y}, ${siteName}`, it: `Permessi annuali ${y}, ${siteName}` };
}

/** Yearly rounds of a site, oldest period first. */
export function siteYearlyRounds<R extends YearlyRound>(rounds: R[], siteId: SiteId, carParks: Parks, offerId?: string): R[] {
  return rounds.filter((r) => r.kind === 'yearly' && roundSite(r, carParks) === siteId && (!offerId || r.offerId === offerId)).sort((a, b) => a.covers.from.localeCompare(b.covers.from));
}

/**
 * The request window dates for a period starting on `start`: the offer's calendar moved by whole
 * years when it has one for that day of the year, else 3 months before (opens), 2 months before
 * less a day (closes), and 6 weeks before (runs): 1 Oct, 31 Oct, 15 Nov for 1 January.
 */
function windowFor(offer: Pick<Offer, 'calendar'>, start: IsoDate): { opensOn: IsoDate; closesOn: IsoDate; runsOn: IsoDate } {
  const c = offer.calendar;
  if (c.opensOn && c.closesOn && c.runsOn) {
    // The period the offer's dates were written for: the first day with `start`'s month and day after the run.
    let t0 = `${c.runsOn.slice(0, 4)}${start.slice(4)}`;
    if (t0 <= c.runsOn) t0 = addYears(t0, 1);
    const k = Number(start.slice(0, 4)) - Number(t0.slice(0, 4));
    if (t0.slice(4) === start.slice(4) && c.opensOn < c.closesOn && c.closesOn <= c.runsOn) return { opensOn: addYears(c.opensOn, k), closesOn: addYears(c.closesOn, k), runsOn: addYears(c.runsOn, k) };
  }
  return { opensOn: addMonths(start, -3), closesOn: addDays(addMonths(start, -2), -1), runsOn: addDays(addMonths(start, -2), 14) };
}

/** The next yearly round's period and dates at a site (see the file comment). */
export function nextYearlyPeriod(x: NextYearlyInput): NextYearlyPeriod {
  const mine = siteYearlyRounds(x.rounds, x.siteId, x.carParks);
  const prev = mine.length ? mine.reduce((a, b) => (b.covers.to > a.covers.to ? b : a)) : undefined;
  let start: IsoDate;
  if (prev) start = addDays(prev.covers.to, 1);
  else {
    const month = x.offer.calendar.period === 'calendarYear' ? 1 : Math.min(12, Math.max(1, x.fiscalYearStartMonth ?? 1));
    start = ymd(Number(x.today.slice(0, 4)), month, 1);
    if (start <= x.today) start = addYears(start, 1);
  }
  // A full year from the period's usual first day (a shortened first round still ends on its last day).
  const to = addDays(addYears(start, 1), -1);
  let { opensOn, closesOn, runsOn } = windowFor(x.offer, start);
  let from = start;
  let late = false;
  if (opensOn < x.today) {
    late = true;
    opensOn = x.today;
    closesOn = addDays(x.today, 21);
    runsOn = addDays(closesOn, 3);
    if (addDays(runsOn, 7) > from) from = addDays(runsOn, 7);
  }
  const covers = { from, to };
  return { covers, opensOn, closesOn, runsOn, label: periodLabel(covers), late, ...(prev ? { after: prev.id } : {}) };
}

/**
 * The yearly round the request window reads at a site (A1-01 with rounds, 10 Dec): the one open
 * now; else the last one whose window has opened and whose period is not over (closed: late
 * requests go to the end of its waitlist); else the next one to open.
 */
export function yearlyRoundNow<R extends YearlyRound>(rounds: R[], offerId: string, siteId: SiteId, carParks: Parks, now: IsoDateTime): R | undefined {
  const mine = siteYearlyRounds(rounds, siteId, carParks, offerId);
  const t = Date.parse(now);
  const open = mine.find((r) => Date.parse(r.opensAt) <= t && t <= Date.parse(r.closesAt));
  if (open) return open;
  const today = now.slice(0, 10);
  const started = mine.filter((r) => Date.parse(r.opensAt) <= t && r.covers.to >= today);
  if (started.length) return started[started.length - 1];
  return mine.find((r) => Date.parse(r.opensAt) > t);
}

/**
 * The campaign of the round that follows: the desk's messages and appeal window carried over,
 * reminders kept at the same distance from the opening; the other dates come from the new
 * round's own (`defaultCampaign` fills them).
 */
export function followingCampaign(prev: Pick<Round, 'opensAt' | 'campaign'>, next: Pick<Round, 'id' | 'opensAt' | 'closesAt'>): RoundCampaign | undefined {
  const c = prev.campaign;
  if (!c) return undefined;
  const gap = Math.round((Date.parse(next.opensAt.slice(0, 10)) - Date.parse(prev.opensAt.slice(0, 10))) / 86_400_000);
  const reminders = c.dates
    .filter((d) => d.step === 'reminder')
    .map((d, i) => ({ ...d, id: `${next.id}-reminder-${i + 1}`, on: addDays(d.on, gap) }))
    .filter((d) => d.on >= next.opensAt.slice(0, 10) && d.on <= next.closesAt.slice(0, 10));
  const dates = [
    { id: `${next.id}-announce`, step: 'announce' as const, on: next.opensAt.slice(0, 10) },
    ...reminders,
    { id: `${next.id}-close`, step: 'close' as const, on: next.closesAt.slice(0, 10) },
  ];
  return { dates, ...(c.announce ? { announce: c.announce } : {}), ...(c.reminder ? { reminder: c.reminder } : {}), ...(c.results ? { results: c.results } : {}), ...(c.appealWithinDays !== undefined ? { appealWithinDays: c.appealWithinDays } : {}) };
}
