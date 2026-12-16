/**
 * How often PT reaches the site around the arrival (C2, Cyprien 9 Dec): a commute can have a fine
 * PT/car ratio and still be bad PT when only one train an hour gets there. Pure TS, no I/O.
 *
 * Counted: PT connections arriving at the site in the person's arrival window (half-open: after
 * its start, up to and including its end), widened to at
 * least `PT_WINDOW_MIN` minutes ending at the window's end ("2 connections between 07:00 and
 * 08:00"). From the recorded Paths arrivals (`CommuteRecord.ptArrivals`) when the record has them;
 * else estimated from how often the last vehicle runs (`ptLastLeg.headwayMin`), an upper bound
 * since the trip cannot run more often than its last leg; else unknown (null).
 */
import type { CommuteRecord } from './fixtures.js';
import type { ClockTime } from './types.js';

/** The shortest window connections are counted in, minutes (a guess: Cyprien's example is 07:00 to 08:00). */
export const PT_WINDOW_MIN = 60;

export interface PtConnections {
  /** Connections arriving at the site in the window. */
  count: number;
  from: ClockTime;
  to: ClockTime;
  /** true: from the last leg's headway, not from recorded arrivals. */
  estimated: boolean;
}

const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const clock = (m: number): ClockTime => {
  const x = ((m % 1440) + 1440) % 1440;
  return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
};

/** The window connections are counted in: the arrival window, at least `windowMin` long, same end. */
export function ptWindowOf(r: Pick<CommuteRecord, 'arrivalWindow'>, windowMin = PT_WINDOW_MIN): { from: ClockTime; to: ClockTime; minutes: number } {
  const to = min(r.arrivalWindow.to);
  let from = min(r.arrivalWindow.from);
  if (from > to) from -= 1440; // a window across midnight
  const start = Math.min(from, to - windowMin);
  return { from: clock(start), to: r.arrivalWindow.to, minutes: to - start };
}

/**
 * The distinct arrival times in the counting window, sorted. Half-open (from, to]: "between 07:00
 * and 08:00" counts 08:00, not 07:00, so an hourly line counts once. The one rule for the recorded
 * count and for a live Paths answer, so the two can be compared.
 */
export function arrivalsIn(times: ClockTime[], w: { to: ClockTime; minutes: number }): ClockTime[] {
  const to = min(w.to);
  const from = to - w.minutes;
  const at = (t: ClockTime) => {
    let m = min(t);
    if (m > to) m -= 1440;
    return m;
  };
  return [...new Set(times.filter((t) => at(t) > from && at(t) <= to))].sort((a, b) => at(a) - at(b));
}

/** PT connections reaching the site in the window; null without a PT trip or without data to count them. */
export function ptConnectionsOf(r: Pick<CommuteRecord, 'arrivalWindow' | 'modes' | 'ptLastLeg' | 'ptArrivals'> | null | undefined, windowMin = PT_WINDOW_MIN): PtConnections | null {
  if (!r || !r.modes.pt) return null;
  const w = ptWindowOf(r, windowMin);
  if (r.ptArrivals) return { count: arrivalsIn(r.ptArrivals, w).length, from: w.from, to: w.to, estimated: false };
  const leg = r.ptLastLeg;
  if (leg && leg.mode !== 'walk' && leg.headwayMin && leg.headwayMin > 0) {
    // At most ceil(window / headway) runs of the last vehicle reach the site in a half-open window,
    // and the trip cannot run more often than its last leg: an upper bound. The Pareto trip itself
    // arrives in the window: at least one.
    return { count: Math.max(1, Math.ceil(w.minutes / leg.headwayMin)), from: w.from, to: w.to, estimated: true };
  }
  return null;
}
