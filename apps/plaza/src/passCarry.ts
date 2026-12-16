/** "Book a ride with it": the pass (and its holder) carried from the pass's order page to the next ride basket. */
import type { PassKind, PassProduct, Traveller } from '../../plaza-api/src/domain/types';

const KEY = 'plaza.rideWithPass';

export const PASS_KIND: Record<PassProduct, PassKind> = { MYBUXI_WEEK: 'mybuxi-week', MYBUXI_MONTH: 'mybuxi-month', MYBUXI_10: 'mybuxi-10' };

export type CarriedPass = Pick<Traveller, 'firstName' | 'lastName' | 'birthDate'> & { pass: NonNullable<Traveller['pass']> };

export function keepPassForRide(p: CarriedPass): void {
  try {
    // A 10-ride card is transferable: carry the card, not its buyer.
    sessionStorage.setItem(KEY, JSON.stringify(p.pass.kind === 'mybuxi-10' ? { firstName: '', lastName: '', birthDate: '', pass: p.pass } : p));
  } catch {
    /* private mode: the customer types the number */
  }
}

/** Once: the next basket takes it. */
export function takePassForRide(): CarriedPass | null {
  try {
    const v = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return v ? (JSON.parse(v) as CarriedPass) : null;
  } catch {
    return null;
  }
}
