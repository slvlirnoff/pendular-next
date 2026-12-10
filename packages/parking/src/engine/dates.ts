/**
 * Date helpers on plain strings. Dates are local to the site ("YYYY-MM-DD"); date-times carry
 * their offset, and their first ten characters are the local date. No Date objects leak out.
 */
import type { ClockTime, IsoDate, IsoDateTime, IsoMonth } from '../types.js';

/** The local date of a date-time ("2026-12-09T15:00:00+01:00" → "2026-12-09"). */
export function dateOf(t: IsoDateTime): IsoDate {
  return t.slice(0, 10);
}

/** The local wall-clock time of a date-time, "HH:MM". */
export function clockOf(t: IsoDateTime): ClockTime {
  return t.slice(11, 16);
}

export function monthOf(d: IsoDate): IsoMonth {
  return d.slice(0, 7);
}

/** Minutes since midnight of "HH:MM". */
export function toMin(c: ClockTime): number {
  const [h, m] = c.split(':');
  return Number(h) * 60 + Number(m);
}

/** "HH:MM" of minutes since midnight (the inverse of `toMin`). */
export function fromMin(m: number): ClockTime {
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

function utc(d: IsoDate): number {
  return Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
}

function fromUtc(ms: number): IsoDate {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(d: IsoDate, n: number): IsoDate {
  return fromUtc(utc(d) + n * 86_400_000);
}

/** The same day n calendar years later (29 February falls on 1 March when the year has none). */
export function addYears(d: IsoDate, n: number): IsoDate {
  return fromUtc(Date.UTC(Number(d.slice(0, 4)) + n, Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))));
}

/** Whole days from a to b (b − a). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((utc(b) - utc(a)) / 86_400_000);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayIndex(d: IsoDate): number {
  return new Date(utc(d)).getUTCDay();
}

export function isWeekend(d: IsoDate): boolean {
  const w = weekdayIndex(d);
  return w === 0 || w === 6;
}

/** The next working day (Monday to Friday) after d. */
export function nextWorkingDay(d: IsoDate): IsoDate {
  let x = addDays(d, 1);
  while (isWeekend(x)) x = addDays(x, 1);
  return x;
}

export function firstOfMonth(m: IsoMonth): IsoDate {
  return `${m}-01`;
}

export function lastOfMonth(m: IsoMonth): IsoDate {
  const y = Number(m.slice(0, 4));
  const mo = Number(m.slice(5, 7));
  return fromUtc(Date.UTC(y, mo, 0));
}

export function daysInMonth(m: IsoMonth): number {
  return Number(lastOfMonth(m).slice(8, 10));
}

/** Every date from a to b, both included. */
export function eachDate(from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** Days of [from, to] that fall inside [a, b], both included; 0 when they do not overlap. */
export function overlapDays(from: IsoDate, to: IsoDate, a: IsoDate, b: IsoDate): number {
  const s = from > a ? from : a;
  const e = to < b ? to : b;
  return s > e ? 0 : daysBetween(s, e) + 1;
}

export function covers(from: IsoDate, to: IsoDate, d: IsoDate): boolean {
  return from <= d && d <= to;
}

/** "2026-12-09T15:00" style with the given offset. */
export function at(d: IsoDate, c: ClockTime, offset = '+01:00'): IsoDateTime {
  return `${d}T${c}:00${offset}`;
}
