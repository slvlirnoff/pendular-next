/** Dates dd.mm.yyyy and 24 h in Europe/Zurich; money in CHF with Swiss grouping. */
import type { Lang } from './i18n.js';

const TZ = 'Europe/Zurich';
const parts = (v: string | Date) => Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(v)).map((x) => [x.type, x.value]));
export function date(v: string | Date | null | undefined): string {
  if (!v) return '';
  const p = parts(v);
  return `${p.day}.${p.month}.${p.year}`;
}
export function dateTime(v: string | Date | null | undefined): string {
  if (!v) return '';
  const p = parts(v);
  return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}`;
}
export function time(v: string | Date | null | undefined): string {
  if (!v) return '';
  const p = parts(v);
  return `${p.hour}:${p.minute}`;
}
/** "2026-12-16" → "16.12.2026" without time zone shifts. */
export const day = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
export const shortDay = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;
export function chf(v: number | string | null | undefined, decimals = 2): string {
  const n = Number(v ?? 0);
  return `CHF ${n.toLocaleString('de-CH', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}
export const int = (v: number | string | null | undefined) => Number(v ?? 0).toLocaleString('de-CH');
export const pct = (v: number) => `${(v * 100).toLocaleString('de-CH', { maximumFractionDigits: 1 })} %`;
export const todayZurich = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
export const langOf = (l: string | null | undefined): Lang => (l === 'de' || l === 'fr' ? l : 'en');

/** A zone's name for the screen: the shop stores the gateway's id (odv_31). */
const ZONES: Record<string, string> = { odv_31: 'myBuxi Gotthard', 'myBuxi-Gotthard': 'myBuxi Gotthard' };
export const zoneName = (z: string | null | undefined) => (z ? ZONES[z] ?? z : '');

/**
 * What an event says, for lists: a partner call shows the shop's own summary ("offers priced", "booking confirmed (409)")
 * rather than the bare type "call"; other types read as words (booking_confirmed → booking confirmed).
 */
export function eventName(e: { type: string; payload?: Record<string, unknown> | null }): string {
  const s = e.payload?.summary;
  if (e.type === 'call' && typeof s === 'string' && s) return s;
  return e.type.replace(/_/g, ' ');
}
