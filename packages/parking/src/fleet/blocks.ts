/**
 * F2: taking a vehicle off service. The bookings that clash get a free vehicle of the same category
 * (same car park, then same site, then elsewhere) or are cancelled; the desk can change each fix
 * before applying. Applying moves or cancels the bookings; the caller tells the people (notify()).
 */
import type { BlockFix, DeskUserId, FleetBooking, FleetVehicle, FleetVehicleId, IsoDateTime, VehicleBlock, VehicleBlockId } from '../types.js';
import { freeVehicles, ms, type FleetState, type Window } from './availability.js';

/** The part of a block the rules need. */
export interface BlockShape {
  vehicleId: FleetVehicleId;
  from: IsoDateTime;
  to: IsoDateTime | null;
}

export interface Clash {
  booking: FleetBooking;
  /** Free vehicles of the same category for the booking's window, best first. */
  moveTo: FleetVehicle[];
  proposed: BlockFix;
}

/**
 * Confirmed bookings of the vehicle that overlap the block. A booking already out (on the road) is
 * left to the desk in person: the block starts when the car comes back.
 */
export function clashingBookings(b: BlockShape, s: FleetState): FleetBooking[] {
  const from = ms(b.from);
  const to = b.to ? ms(b.to) : Number.POSITIVE_INFINITY;
  return s.bookings
    .filter((x) => x.vehicleId === b.vehicleId && x.status === 'confirmed' && ms(x.from) < to && ms(x.to) > from)
    .sort((a, c) => a.from.localeCompare(c.from) || a.id.localeCompare(c.id));
}

/**
 * What a block does. Vehicles are handed out in booking order, so two clashing bookings never get
 * the same car for overlapping windows. `blockId`: the block being changed, left out of the busy spans.
 */
export function blockImpact(b: BlockShape, s: FleetState, blockId?: VehicleBlockId): Clash[] {
  const v = s.vehicles.find((x) => x.id === b.vehicleId);
  if (!v) return [];
  // The block itself makes the vehicle busy for the others' search.
  const draft: VehicleBlock = { id: blockId ?? '__new__', vehicleId: b.vehicleId, from: b.from, to: b.to, reason: 'other', status: 'applied', createdAt: b.from, by: '' };
  let state: FleetState = { ...s, blocks: [...s.blocks.filter((x) => x.id !== blockId), draft] };
  const out: Clash[] = [];
  for (const bk of clashingBookings(b, s)) {
    const w: Window = { from: bk.from, to: bk.to };
    const moveTo = freeVehicles(bk.categoryId, w, state, { carParkId: bk.carParkId, siteId: v.siteId }, { bookingId: bk.id });
    const first = moveTo[0];
    const proposed: BlockFix = first ? { bookingId: bk.id, action: 'move', toVehicleId: first.id } : { bookingId: bk.id, action: 'cancel' };
    out.push({ booking: bk, moveTo, proposed });
    // The proposed vehicle is taken for that window before the next clash is looked at.
    if (first) state = { ...state, bookings: [...state.bookings.filter((x) => x.id !== bk.id), { ...bk, vehicleId: first.id }] };
  }
  return out;
}

/** A fix the desk sent is valid: a move goes to a free vehicle of the booking's category. */
export function fixProblem(fix: BlockFix, clash: Clash | undefined): string | null {
  if (!clash) return `booking ${fix.bookingId} does not clash with this block`;
  if (fix.action === 'cancel') return null;
  if (!fix.toVehicleId) return 'A move names the vehicle';
  if (!clash.moveTo.some((v) => v.id === fix.toVehicleId)) return `${fix.toVehicleId} is not free for booking ${fix.bookingId}`;
  return null;
}

export interface AppliedBlock {
  block: VehicleBlock;
  /** Bookings changed: moved (new `vehicleId`, a `moved` entry) or cancelled. */
  bookings: FleetBooking[];
}

/**
 * Applies a block with its fixes (the desk's, else the proposed ones). Bookings without a fix are
 * cancelled. `now` and `by` are written on the block and on each changed booking.
 */
export function applyBlock(block: VehicleBlock, fixes: BlockFix[] | undefined, s: FleetState, opts: { now: IsoDateTime; by: DeskUserId }): AppliedBlock {
  const clashes = blockImpact(block, s, block.id);
  const byId = new Map(clashes.map((c) => [c.booking.id, c]));
  const chosen = new Map((fixes ?? clashes.map((c) => c.proposed)).filter((f) => byId.has(f.bookingId)).map((f) => [f.bookingId, f]));
  const used: { vehicleId: string; from: number; to: number }[] = [];
  const out: FleetBooking[] = [];
  const done: BlockFix[] = [];
  for (const c of clashes) {
    let fix = chosen.get(c.booking.id) ?? { bookingId: c.booking.id, action: 'cancel' as const };
    if (fixProblem(fix, c)) fix = c.proposed;
    // Two fixes may not put two bookings on one vehicle at the same time.
    if (fix.action === 'move' && used.some((u) => u.vehicleId === fix.toVehicleId && u.from < ms(c.booking.to) && u.to > ms(c.booking.from))) fix = { bookingId: c.booking.id, action: 'cancel' };
    const bk = c.booking;
    if (fix.action === 'move' && fix.toVehicleId) {
      used.push({ vehicleId: fix.toVehicleId, from: ms(bk.from), to: ms(bk.to) });
      const to = s.vehicles.find((v) => v.id === fix.toVehicleId)!;
      out.push({ ...bk, vehicleId: to.id, carParkId: to.carParkId, moved: [...(bk.moved ?? []), { fromVehicleId: bk.vehicleId, at: opts.now, by: opts.by, blockId: block.id }] });
    } else {
      out.push({ ...bk, status: 'cancelled', cancelledAt: opts.now, cancelledBy: opts.by });
    }
    done.push({ ...fix, notifiedAt: opts.now });
  }
  return { block: { ...block, status: 'applied', appliedAt: opts.now, fixes: done }, bookings: out };
}
