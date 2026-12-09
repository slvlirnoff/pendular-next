/**
 * The Book screen's slots (T6), one function for the API and mock mode so both show the same
 * slots, prices and spaces left: the slots a person can book with the occasional offer at a car
 * park (their own shift slot first), the slots a holder can release, and the spaces left per slot.
 */
import type { CarPark, CompanyConfig, Employee, IsoDate, Offer, Site, SlotType } from '../types.js';
import type { ProcessContext } from '../engine/context.js';
import { freeBySlot } from '../engine/occupancy.js';
import { bookableSlots, companySlots, fullSlot, priceOf, releaseRulesOf } from '../engine/slots.js';
import type { BookableSlot, CalendarView } from './dto.js';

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
