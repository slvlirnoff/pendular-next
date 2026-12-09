/**
 * The request window of an offer (T4), shared by the API, the fixture API and the employee app.
 * Yearly round: open between `opensOn` and `closesOn`; after it, asking goes to the end of the
 * waitlist (`whenClosed: waitlistEnd`). Monthly permit: requests for next month open on
 * `opensDayOfMonth`.
 */
import type { IsoDate, Offer } from '../types.js';
import type { MyOffer } from './dto.js';

export function offerWindow(o: Offer, today: IsoDate): NonNullable<MyOffer['window']> | undefined {
  const c = o.calendar;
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
