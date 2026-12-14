/**
 * The next yearly round of a site (Cyprien, 10 Dec): no year is fixed in the code. Its period
 * follows the site's last yearly round (the day after it ends, for a year), or, for a site with
 * none yet, the next period after today (1 January for a calendar-year offer, else the first day
 * of the company's fiscal year). Its request window comes from the offer's calendar moved to that
 * year (B1, Y13: the offer's dates set the round; 1-31 October, run on 15 November for dates it
 * leaves empty). When that window is already past (a company set up in December), the empty
 * dates follow the late-setup rule: open today for three weeks, run three days later. The period
 * start never moves (the round covers 1 January and runs late).
 *
 * Used by Company setup ("Create the round for <period>"), POST /api/rounds without dates, and
 * publishing a yearly round, which drafts the following one for the same site and offer. The API
 * and the fixture API share it.
 */
import type { CarPark, IsoDate, IsoDateTime, Localized, Offer, Round, RoundCampaign, SiteId } from '../types.js';
import { addDays, addYears, nextWorkingDay } from '../engine/dates.js';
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
  /** The round runs on or after its period's first day, or the late-setup rule filled its dates. */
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

/** The calendar dates an offer gives for its yearly round (any of them may be left empty). */
export type OfferRoundDates = Pick<Offer['calendar'], 'opensOn' | 'closesOn' | 'runsOn'>;

/** The offer's own round dates, as stored on a round made from them (to follow later edits of the offer). */
export function offerRoundDates(offer: Pick<Offer, 'calendar'>): OfferRoundDates {
  const c = offer.calendar;
  return { ...(c.opensOn ? { opensOn: c.opensOn } : {}), ...(c.closesOn ? { closesOn: c.closesOn } : {}), ...(c.runsOn ? { runsOn: c.runsOn } : {}) };
}

/** Whether two sets of offer round dates are the same. */
export const sameRoundDates = (a: OfferRoundDates | undefined, b: OfferRoundDates | undefined): boolean => (a?.opensOn ?? '') === (b?.opensOn ?? '') && (a?.closesOn ?? '') === (b?.closesOn ?? '') && (a?.runsOn ?? '') === (b?.runsOn ?? '');

/**
 * The offer's dates moved to the period starting on `start`: they were written for the first
 * period start (same month and day) after the earliest of them, and move by whole years.
 */
function offerDatesFor(offer: Pick<Offer, 'calendar'>, start: IsoDate): OfferRoundDates {
  const given = offerRoundDates(offer);
  const all = [given.opensOn, given.closesOn, given.runsOn].filter((x): x is IsoDate => !!x).sort();
  if (!all.length) return {};
  let t0 = `${all[0]!.slice(0, 4)}${start.slice(4)}`;
  if (t0 <= all[0]!) t0 = addYears(t0, 1);
  const k = Number(start.slice(0, 4)) - Number(t0.slice(0, 4));
  const move = (d?: IsoDate) => (d ? addYears(d, k) : undefined);
  const o = move(given.opensOn);
  const c = move(given.closesOn);
  const r = move(given.runsOn);
  return { ...(o ? { opensOn: o } : {}), ...(c ? { closesOn: c } : {}), ...(r ? { runsOn: r } : {}) };
}

/** The usual window for a period starting on `start`: 3 months before (opens), 2 months before less a day (closes), 6 weeks before (runs). */
function usualWindow(start: IsoDate): { opensOn: IsoDate; closesOn: IsoDate; runsOn: IsoDate } {
  return { opensOn: addMonths(start, -3), closesOn: addDays(addMonths(start, -2), -1), runsOn: addDays(addMonths(start, -2), 14) };
}

/**
 * The request window of a period (B1, Y13): the offer's own dates set it. Dates the offer leaves
 * empty come from the usual window (1 Oct, 31 Oct, 15 Nov for 1 January), or, when that is
 * already past (a company set up in December), from the late-setup rule: open today for three
 * weeks, run three days after closing. Offer dates whose window has already closed are an old
 * template and are not used. The period start never moves: a late round still covers 1 January
 * and simply runs after it.
 */
export function roundWindow(offer: Pick<Offer, 'calendar'>, start: IsoDate, today: IsoDate): { opensOn: IsoDate; closesOn: IsoDate; runsOn: IsoDate; late: boolean } {
  let given = offerDatesFor(offer, start);
  // Closed already (or, with no close date, run already): a template from an earlier year.
  if ((given.closesOn && given.closesOn < today) || (!given.closesOn && given.runsOn && given.runsOn < today)) given = {};
  const usual = usualWindow(start);
  const lateRule = usual.opensOn < today;
  const fill = lateRule ? { opensOn: today, closesOn: addDays(today, 21), runsOn: addDays(today, 24) } : usual;
  let opensOn = given.opensOn ?? fill.opensOn;
  let closesOn = given.closesOn ?? fill.closesOn;
  let runsOn = given.runsOn ?? fill.runsOn;
  // Dates the offer gave stay; the filled ones make way so that opens < closes < runs.
  if (!given.closesOn && given.runsOn && closesOn >= runsOn) closesOn = addDays(runsOn, -1);
  if (!given.opensOn && opensOn >= closesOn) opensOn = today < closesOn ? today : addDays(closesOn, -1);
  if (!given.closesOn && closesOn <= opensOn) closesOn = addDays(opensOn, 21);
  if (!given.runsOn && runsOn <= closesOn) runsOn = addDays(closesOn, 3);
  // Dates out of order on the offer itself (the offer form refuses them): the close date leads.
  if (opensOn >= closesOn) opensOn = addDays(closesOn, -1);
  if (runsOn <= closesOn) runsOn = addDays(closesOn, 1);
  const late = runsOn >= start || (lateRule && !(given.opensOn && given.closesOn && given.runsOn));
  return { opensOn, closesOn, runsOn, late };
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
  const covers = { from: start, to: addDays(addYears(start, 1), -1) };
  const w = roundWindow(x.offer, start, x.today);
  return { covers, opensOn: w.opensOn, closesOn: w.closesOn, runsOn: w.runsOn, label: periodLabel(covers), late: w.late, ...(prev ? { after: prev.id } : {}) };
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

/** A yearly round's own dates (B1): when requests open and close, when it runs, and the period it hands out. */
export interface RoundDates {
  opensAt: IsoDateTime;
  closesAt: IsoDateTime;
  runsAt: IsoDateTime;
  covers: { from: IsoDate; to: IsoDate };
}

/** What is wrong with a round's dates, or null: opens before closes, runs after closing, a period from its first to its last day. */
export function roundDatesProblem(d: Partial<RoundDates>): string | null {
  for (const k of ['opensAt', 'closesAt', 'runsAt'] as const) if (typeof d[k] !== 'string' || Number.isNaN(Date.parse(d[k]!))) return `${k} is a date and time`;
  if (!(Date.parse(d.opensAt!) < Date.parse(d.closesAt!) && Date.parse(d.closesAt!) <= Date.parse(d.runsAt!))) return 'Requests open before they close, and the round runs after they close';
  const c = d.covers;
  if (!c || !/^\d{4}-\d{2}-\d{2}$/.test(c.from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(c.to ?? '') || c.from > c.to) return 'The period needs a first and a last day, first one first';
  return null;
}

/**
 * The round with new dates (B1, Y13): the desk's edit on the round page, or the offer's dates
 * edited while the round is not published. Its campaign follows: the announcement on the opening
 * day, the close on the closing day, reminders kept inside the window, results not before the run,
 * appeals closing after the results.
 */
export function withRoundDates<R extends Pick<Round, 'id' | 'campaign'> & RoundDates>(round: R, d: RoundDates): R {
  const out: R = { ...round, opensAt: d.opensAt, closesAt: d.closesAt, runsAt: d.runsAt, covers: { ...d.covers } };
  const c = round.campaign;
  if (!c) return out;
  const opens = d.opensAt.slice(0, 10);
  const closes = d.closesAt.slice(0, 10);
  const runs = d.runsAt.slice(0, 10);
  const oldResults = c.dates.find((x) => x.step === 'results')?.on;
  // sim-world-1: a results day before the run moves to two working days after it (the default promise).
  const results = oldResults && oldResults >= runs ? oldResults : nextWorkingDay(nextWorkingDay(runs));
  const appealDays = c.appealWithinDays ?? 14;
  const dates = c.dates
    .filter((x) => x.step !== 'reminder' || (x.on >= opens && x.on <= closes) || !!x.sentAt)
    .map((x) => {
      if (x.sentAt) return x;
      if (x.step === 'announce') return { ...x, on: opens };
      if (x.step === 'close') return { ...x, on: closes };
      if (x.step === 'results') return { ...x, on: results };
      if (x.step === 'appealsClose') return { ...x, on: x.on > results ? x.on : addDays(results, appealDays) };
      return x;
    });
  return { ...out, campaign: { ...c, dates } };
}
