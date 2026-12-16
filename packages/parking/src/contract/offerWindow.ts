/**
 * The request window of an offer (T4), shared by the API, the fixture API and the employee app.
 * Yearly round: open between `opensOn` and `closesOn`; after it, asking goes to the end of the
 * waitlist (`whenClosed: waitlistEnd`). Monthly permit: requests for next month open on
 * `opensDayOfMonth`.
 */
import type { IsoDate, Offer, Round } from '../types.js';
import type { MyOffer } from './dto.js';

/**
 * 10 Dec: a yearly offer's window comes from the site's yearly round when there is one
 * (`yearlyRoundNow`), so it follows the year without editing the offer's calendar.
 */
export function offerWindow(o: Offer, today: IsoDate, round?: Pick<Round, 'opensAt' | 'closesAt' | 'runsAt' | 'covers' | 'status'>): NonNullable<MyOffer['window']> | undefined {
  const c = o.calendar;
  if (o.process === 'tieredRound' && round && c.period !== 'day') {
    const opensOn = round.opensAt.slice(0, 10);
    const closesOn = round.closesAt.slice(0, 10);
    const open = round.status !== 'published' && today >= opensOn && today <= closesOn;
    return { open, opensOn, closesOn, runsOn: round.runsAt.slice(0, 10), period: { ...round.covers }, ...(!open && (today > closesOn || round.status === 'published') ? { whenClosed: 'waitlistEnd' as const } : {}) };
  }
  if (o.process === 'tieredRound' && c.opensOn && c.closesOn) {
    const open = today >= c.opensOn && today <= c.closesOn;
    return { open, opensOn: c.opensOn, closesOn: c.closesOn, ...(!open && today > c.closesOn ? { whenClosed: 'waitlistEnd' as const } : {}) };
  }
  if (c.period === 'month' && c.opensDayOfMonth) {
    const opensOn = `${today.slice(0, 7)}-${String(c.opensDayOfMonth).padStart(2, '0')}`;
    return { open: today >= opensOn, opensOn };
  }
  return undefined;
}
