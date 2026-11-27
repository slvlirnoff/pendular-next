import type { CommuteOption, CompareResult } from '@pendular/engine/types';
import { isEarlyReturn, lastReturn, ticketGroups, type TicketGroup } from '@web/lib/groups.js';

/** A faster way is worth a sentence when each hour it saves over a year costs at most this. CHF. */
export const UPGRADE_MAX_CHF_PER_HOUR = 30;
/** …and when it saves at least this much on each trip. Minutes. */
export const MIN_SAVING_MIN = 5;
/** Two door-to-door times this close are "about the same". Minutes. */
export const SAME_TIME_MIN = 5;

export interface Answer {
  /** The cheapest ticket, and the route that stands for it (fewest changes, then fastest). */
  group: TicketGroup;
  option: CommuteOption;
  /** What it wins: the cost only, the cost and the time, or all three. */
  wins: 'cheapest' | 'cheapFast' | 'all';
  /** Against driving, when the car is in the list and is not the answer itself. */
  car?: { saving: number; time: 'same' | 'slower' | 'faster'; minutes: number };
  /** A last trip home worth a warning: its time, or null when no trip home was found. */
  lastHome?: string | null;
  /** The faster way that costs least per hour saved, when that is little. */
  upgrade?: { group: TicketGroup; option: CommuteOption; minutes: number; chfPerMonth: number; chfPerHour: number; until?: string };
  /** Without such a way: the fastest one, unless the sentence on driving has said it. */
  fastest?: { group: TicketGroup; option: CommuteOption; minutes: number; chfPerYear: number };
}

/**
 * What the page says first: the cheapest way, what it saves against driving, what to watch out
 * for, and the one faster way worth paying for. Null without options.
 */
export function answer(result: CompareResult): Answer | null {
  const groups = ticketGroups(result.options);
  const has = (g: TicketGroup, id: string | undefined) => g.routes.some((o) => o.id === id);
  const group = groups.find((g) => has(g, result.verdict.cheapest)) ?? [...groups].sort((a, b) => a.yearly - b.yearly)[0];
  if (!group) return null;
  const out: Answer = {
    group,
    option: group.routes[0]!,
    wins: has(group, result.verdict.fastest) ? (has(group, result.verdict.greenest) ? 'all' : 'cheapFast') : 'cheapest',
  };

  const car = result.options.find((o) => o.kind === 'car');
  if (car && !has(group, car.id) && car.cost.yearly > group.yearly) {
    const d = group.minDuration - car.durationMin;
    out.car = { saving: car.cost.yearly - group.yearly, time: Math.abs(d) <= SAME_TIME_MIN ? 'same' : d > 0 ? 'slower' : 'faster', minutes: Math.abs(Math.round(d)) };
  }

  const back = lastReturn(group);
  if (back && isEarlyReturn(back)) out.lastHome = back.last;
  else if (!back && group.routes.some((o) => o.returnTrips === null)) out.lastHome = null;

  const trips = result.stamp.tripsPerYear;
  const faster = groups
    .filter((g) => g !== group && group.minDuration - g.minDuration >= MIN_SAVING_MIN && g.yearly > group.yearly)
    .map((g) => {
      const minutes = Math.round(group.minDuration - g.minDuration);
      const extra = g.yearly - group.yearly;
      return { group: g, option: g.routes[0]!, minutes, extra, chfPerHour: extra / ((minutes * trips) / 60) };
    });
  const worth = faster.filter((f) => f.chfPerHour <= UPGRADE_MAX_CHF_PER_HOUR).sort((a, b) => a.chfPerHour - b.chfPerHour)[0];
  if (worth) {
    const theirs = lastReturn(worth.group);
    out.upgrade = {
      group: worth.group,
      option: worth.option,
      minutes: worth.minutes,
      chfPerMonth: worth.extra / 12,
      chfPerHour: worth.chfPerHour,
      // Said only when it mends a last trip home that is early or missing.
      until: out.lastHome !== undefined && theirs && !isEarlyReturn(theirs) ? theirs.last : undefined,
    };
  } else {
    const fastest = faster.find((f) => has(f.group, result.verdict.fastest));
    const saidByCar = fastest && has(fastest.group, car?.id) && out.car?.time === 'slower';
    if (fastest && !saidByCar) out.fastest = { group: fastest.group, option: fastest.option, minutes: fastest.minutes, chfPerYear: fastest.extra };
  }
  return out;
}
