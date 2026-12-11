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

export type DayLook = 'past' | 'closed' | 'mine' | 'released' | 'booked' | 'asked' | 'free' | 'waitlist' | 'none' | 'selected';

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
export function dayCell(d: CalendarDay, mode: BookMode, today: string, selected: boolean, otherSite = false): DayCell {
  if (d.book.state === 'closed') return { look: 'closed', pickable: false, tag: { key: 'm.cal.closed' } };
  if (d.date < today) return { look: 'past', pickable: false, tag: { key: 'm.cal.past' } };
  // R1 (T-21): before a joiner's first day (or after a leaver's last), nothing to book or release.
  if (d.book.state === 'outside' && d.mine.state === 'none') return { look: 'closed', pickable: false, tag: { key: 'm.cal.outside' } };
  // U2: a suspended permit day (a leave): no space to release, and nothing to book.
  if (d.mine.state === 'suspended') return { look: 'none', pickable: false, tag: { key: 'm.cal.suspended' } };
  if (mode === 'release') {
    if (d.mine.state === 'released') return { look: 'released', pickable: true, tag: { key: 'm.cal.released' } };
    if (d.mine.state === 'mySpace') return { look: selected ? 'selected' : 'mine', pickable: true, tag: { key: selected ? 'm.cal.toRelease' : 'm.cal.mySpace' } };
    return { look: 'none', pickable: false, tag: { key: 'm.cal.noSpace' } };
  }
  if (d.mine.state === 'booked') return { look: 'booked', pickable: true, tag: { key: 'm.cal.booked' } };
  // Asked and not decided yet, or on the day's waitlist (T4): never shown as booked; tap to cancel.
  if (d.mine.state === 'requested') return { look: 'asked', pickable: true, tag: { key: 'm.cal.asked' } };
  if (d.mine.state === 'waitlisted') return { look: 'waitlist', pickable: true, tag: d.mine.position ? { key: 'm.cal.waitlistPos', params: { n: d.mine.position } } : { key: 'm.cal.onWaitlist' } };
  // B3 (QW2): at another site's car park, a day I hold my space can be asked here (it releases mine once granted).
  if (d.mine.state === 'mySpace' && !(otherSite && d.book.state !== 'past')) return { look: 'mine', pickable: false, tag: { key: 'm.cal.mySpace' } };
  if (d.book.state === 'past' && d.date !== today) return { look: 'past', pickable: false, tag: { key: 'm.cal.past' } };
  // B1 (Y14): today is bookable while the API says so (first come, or a round's leftovers); "round ran" only when one did.
  if (d.date === today && d.book.state === 'past') return { look: 'past', pickable: false, tag: { key: d.book.roundRan ? 'm.cal.roundRan' : 'm.cal.past' } };
  if (selected) return { look: 'selected', pickable: true, tag: { key: 'm.cal.toBook' } };
  if (d.book.state === 'waitlist') return { look: 'waitlist', pickable: true, tag: { key: 'm.cal.waitlist' } };
  return { look: 'free', pickable: true, tag: { key: 'm.cal.left', params: { n: d.book.left } } };
}

/**
 * What saving a selection does, by mode. Release mode: release my space, take a release back.
 * Book mode: book a day (also one I released, which is then like anyone's free day), cancel a booking.
 */
export function groupSelection(sel: string[], byDate: Map<string, CalendarDay>, mode: BookMode, otherSite = false) {
  const st = (d: string) => byDate.get(d)?.mine.state;
  return mode === 'release'
    ? { release: sel.filter((d) => st(d) === 'mySpace'), undo: sel.filter((d) => st(d) === 'released'), book: [] as string[], cancel: [] as string[] }
    : { release: [] as string[], undo: [] as string[], book: sel.filter((d) => st(d) === 'none' || st(d) === 'released' || (otherSite && st(d) === 'mySpace')), cancel: sel.filter((d) => CANCELLABLE.has(st(d) ?? '')) };
}

/**
 * B3 (Y6): days as counted by their slot weight (Company configuration: a half day 0.5): whole
 * days and half days apart, so "4 days and 1 half day" is said as it is. B8 (B3 review): only a
 * weight of 0.5 is a half day; a slot of another weight (an early shift at 0.75) is counted under
 * its own slot, so the screen says its name.
 */
export function dayParts(items: (number | { weight: number; slotId?: string })[]): { days: number; halves: number; slots: { slotId: string; n: number }[] } {
  let days = 0;
  let halves = 0;
  const slots = new Map<string, number>();
  for (const x of items) {
    const w = typeof x === 'number' ? x : x.weight;
    const id = typeof x === 'number' ? undefined : x.slotId;
    if (w >= 1 || w <= 0) days += 1;
    else if (w === 0.5 || !id) halves += 1;
    else slots.set(id, (slots.get(id) ?? 0) + 1);
  }
  return { days, halves, slots: [...slots].map(([slotId, n]) => ({ slotId, n })) };
}

/** The weight of a day of mine in the calendar: its slot's (half day 0.5), else a whole day. */
export const weightOfDay = (d: Pick<CalendarDay, 'mine'>): number => d.mine.weight ?? 1;

/** Days of mine that a tap in book mode cancels: booked, asked, or waiting on the waitlist. */
export const CANCELLABLE = new Set(['booked', 'requested', 'waitlisted']);

/** What the save button says: what the selection does when it does one thing, else "Save". */
export function saveLabel(sets: ReturnType<typeof groupSelection>): { key: string; n: number } {
  const n = sets.release.length + sets.undo.length + sets.book.length + sets.cancel.length;
  const kinds = [sets.release, sets.undo, sets.book, sets.cancel].filter((x) => x.length).length;
  if (kinds !== 1) return { key: 'm.book.save', n };
  if (sets.cancel.length) return { key: n === 1 ? 'm.book.saveCancel1' : 'm.book.saveCancel', n };
  if (sets.book.length) return { key: n === 1 ? 'm.book.saveBook1' : 'm.book.saveBook', n };
  if (sets.release.length) return { key: n === 1 ? 'm.book.saveRelease1' : 'm.book.saveRelease', n };
  return { key: n === 1 ? 'm.book.saveUndo1' : 'm.book.saveUndo', n };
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
/** What booking some days of a slot costs (T6: the slot's own price a day). */
export const bookingChf = (days: number, slotChf: number): number => days * slotChf;
