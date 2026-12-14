/**
 * The Book screen's slots (T6), one function for the API and mock mode so both show the same
 * slots, prices and spaces left: the slots a person can book with the occasional offer at a car
 * park (their own shift slot first), the slots a holder can release, and the spaces left per slot.
 */
import type { Booking, CarPark, CompanyConfig, Employee, IsoDate, Offer, ParkingRequest, Site, SlotType } from '../types.js';
import type { ProcessContext } from '../engine/context.js';
import { freeBySlot, freeIn, occupancy } from '../engine/occupancy.js';
import { featuredFree } from '../engine/spaces.js';
import { gridFor, segsOf, slotFor } from '../engine/slots.js';
import { bookableSlots, companySlots, fullSlot, priceOf, releaseRulesOf } from '../engine/slots.js';
import type { BookableSlot, CalendarView, HeldDay } from './dto.js';

function asBookable(x: SlotType, offer: Offer | undefined, carParkId: string): BookableSlot {
  const chf = priceOf(offer, carParkId, x);
  return { id: x.id, label: x.label, from: x.from, to: x.to, weight: x.weight, ...(chf ? { chf } : {}), ...(x.shiftId ? { shiftId: x.shiftId } : {}) };
}

/** What `GET /api/me/calendar` says about slots and releases for a person at a car park. */
export function calendarSlots(
  config: CompanyConfig,
  occasional: Offer | undefined,
  carPark: CarPark | undefined,
  site: Site | undefined,
  employee: Employee,
): { slots: SlotType[]; view: Pick<CalendarView, 'slots' | 'release'> } {
  const cpId = carPark?.id ?? '';
  const full = fullSlot(config);
  const slots = occasional ? bookableSlots(config, occasional, carPark, site, employee) : [full];
  const rules = releaseRulesOf(config);
  const releaseSlots = rules.partial ? companySlots(config).filter((x) => !x.shiftId) : [full];
  return {
    slots,
    view: { slots: slots.map((x) => asBookable(x, occasional, cpId)), release: { ...rules, releaseSlots: releaseSlots.map((x) => asBookable(x, occasional, cpId)) } },
  };
}

/** Spaces left on a day: for the full day, and per slot the person can book. */
export function leftOnDay(carParkId: string, date: IsoDate, slots: SlotType[], ctx: ProcessContext): { left: number; leftBySlot: Record<string, number> } {
  const full = fullSlot(ctx.config);
  const n = freeBySlot(carParkId, date, [{ slotId: full.id }, ...slots.map((x) => ({ slotId: x.id }))], ctx);
  return { left: n[0]!, leftBySlot: Object.fromEntries(slots.map((x, i) => [x.id, n[i + 1]!])) };
}

/**
 * B3 (QW11, QW2): spaces with a charger, and accessible spaces, a day booking could still get at a
 * car park for the whole day (the ones nobody holds; a holder's release is not counted, it goes last).
 */
export function featuredLeftOnDay(carParkId: string, date: IsoDate, ctx: ProcessContext): { ev?: number; accessible?: number } {
  const segs = segsOf(gridFor(ctx, [carParkId]), slotFor(ctx.config, { slotId: fullSlot(ctx.config).id }));
  const out: { ev?: number; accessible?: number } = {};
  for (const f of featuredFree({ ...ctx, releases: [] }, [carParkId], date, ['ev', 'accessible'])) {
    const n = Math.min(...segs.map((h) => f.free[h] ?? 0));
    if (n > 0) out[f.feature as 'ev' | 'accessible'] = (out[f.feature as 'ev' | 'accessible'] ?? 0) + n;
  }
  return out;
}

/** B3 (Y1): motorbike spaces left on a day at a car park (its motorbike pools, the whole day). */
export function motorbikeLeftOnDay(carParkId: string, date: IsoDate, ctx: ProcessContext): number {
  const pools = ctx.pools.filter((p) => p.carParkId === carParkId && p.category === 'motorbike');
  if (!pools.length) return 0;
  const cells = occupancy(carParkId, date, date, ctx);
  const segs = segsOf(gridFor(ctx, [carParkId]), slotFor(ctx.config, { slotId: fullSlot(ctx.config).id }));
  return pools.reduce((a, p) => a + freeIn(cells, p.id, date, segs), 0);
}

/** B3 (Y1): a day offer's days already granted from today, by offer id, in date order (visitor days with the visitor's name). */
export function heldDaysOf(bookings: readonly Booking[], requests: readonly Pick<ParkingRequest, 'id' | 'offerId'>[], today: IsoDate): Map<string, HeldDay[]> {
  const offerOf = new Map(requests.map((r) => [r.id, r.offerId]));
  const out = new Map<string, HeldDay[]>();
  for (const b of [...bookings].sort((a, c) => a.date.localeCompare(c.date))) {
    const offerId = b.requestId ? offerOf.get(b.requestId) : undefined;
    if (!offerId || b.status !== 'granted' || b.date < today) continue;
    const visitor = b.visitor && b.visitor !== 'visitor' ? { visitor: b.visitor, bookingId: b.id, ...(b.plate ? { plate: b.plate } : {}), ...(b.arrival ? { arrival: b.arrival } : {}), ...(b.arrivedAt ? { arrivedAt: b.arrivedAt } : {}) } : {};
    out.set(offerId, [...(out.get(offerId) ?? []), { date: b.date, ...visitor }]);
  }
  return out;
}
