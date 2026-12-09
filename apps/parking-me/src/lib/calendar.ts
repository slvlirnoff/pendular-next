/**
 * E4 book and release, without React: the month as weeks of working days, what each day shows in
 * either mode, and what a selection would do.
 */
import type { CalendarDay, CalendarView } from '@pareto/parking/contract';

export type BookMode = 'release' | 'book';

/** Day of the week, Monday 0 to Sunday 6, of an ISO date (read as UTC, no time zone shift). */
export const weekday = (d: string): number => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;

/** Working days in rows of five, Monday first; a blank where the month starts mid-week. */
export function weeks(days: CalendarDay[]): (CalendarDay | null)[][] {
  const out: (CalendarDay | null)[][] = [];
  let row: (CalendarDay | null)[] = [];
  for (const d of days) {
    const w = weekday(d.date);
    if (w > 4) continue;
    if (row.length === 0) for (let i = 0; i < w; i++) row.push(null);
    row.push(d);
    if (w === 4) {
      out.push(row);
      row = [];
    }
  }
  if (row.length) out.push([...row, ...Array<null>(5 - row.length).fill(null)]);
  return out;
}

export type DayLook = 'past' | 'closed' | 'mine' | 'released' | 'booked' | 'free' | 'waitlist' | 'none' | 'selected';

export interface DayCell {
  look: DayLook;
  /** Can be tapped in this mode. */
  pickable: boolean;
  /** Translator key and values of the small tag under the date. */
  tag: { key: string; params?: Record<string, string | number> };
}

/**
 * What a day shows. Release mode: my space, released (tap to take back until the round runs),
 * or past. Book mode: spaces left, waitlist, booked by me. `today` is the demo's date: today's
 * space can still be released, today cannot be booked any more (the round ran yesterday).
 */
export function dayCell(d: CalendarDay, mode: BookMode, today: string, selected: boolean): DayCell {
  if (d.book.state === 'closed') return { look: 'closed', pickable: false, tag: { key: 'm.cal.closed' } };
  if (d.date < today || d.book.state === 'past') return { look: 'past', pickable: false, tag: { key: 'm.cal.past' } };
  if (mode === 'release') {
    if (d.mine.state === 'released') return { look: 'released', pickable: true, tag: { key: 'm.cal.released' } };
    if (d.mine.state === 'mySpace') return { look: selected ? 'selected' : 'mine', pickable: true, tag: { key: selected ? 'm.cal.toRelease' : 'm.cal.mySpace' } };
    return { look: 'none', pickable: false, tag: { key: 'm.cal.noSpace' } };
  }
  if (d.mine.state === 'booked') return { look: 'booked', pickable: true, tag: { key: 'm.cal.booked' } };
  if (d.mine.state === 'mySpace') return { look: 'mine', pickable: false, tag: { key: 'm.cal.mySpace' } };
  if (d.date === today) return { look: 'past', pickable: false, tag: { key: 'm.cal.roundRan' } };
  if (selected) return { look: 'selected', pickable: true, tag: { key: 'm.cal.toBook' } };
  if (d.book.state === 'waitlist') return { look: 'waitlist', pickable: true, tag: { key: 'm.cal.waitlist' } };
  return { look: 'free', pickable: true, tag: { key: 'm.cal.left', params: { n: d.book.left } } };
}

/**
 * What saving a selection does, by mode. Release mode: release my space, take a release back.
 * Book mode: book a day (also one I released, which is then like anyone's free day), cancel a booking.
 */
export function groupSelection(sel: string[], byDate: Map<string, CalendarDay>, mode: BookMode) {
  const st = (d: string) => byDate.get(d)?.mine.state;
  return mode === 'release'
    ? { release: sel.filter((d) => st(d) === 'mySpace'), undo: sel.filter((d) => st(d) === 'released'), book: [] as string[], cancel: [] as string[] }
    : { release: [] as string[], undo: [] as string[], book: sel.filter((d) => st(d) === 'none' || st(d) === 'released'), cancel: sel.filter((d) => st(d) === 'booked') };
}

/** Toggle a date in a selection, keeping it sorted. */
export function toggle(sel: string[], date: string): string[] {
  return sel.includes(date) ? sel.filter((d) => d !== date) : [...sel, date].sort();
}

/** Booking days left this month after the selection; null when the offer has no quota. */
export function quotaLeft(c: Pick<CalendarView, 'quota'>, selected: number): number | null {
  return c.quota.perMonth == null ? null : c.quota.perMonth - c.quota.used - selected;
}

/** The month before or after "YYYY-MM". */
export function shiftMonth(m: string, by: number): string {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const t = y * 12 + (mo - 1) + by;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/** Price of a booking selection: per day, or half for a half day. */
export const bookingChf = (days: number, perDay: number, part: 'full' | 'am' | 'pm'): number => days * (part === 'full' ? perDay : perDay / 2);
