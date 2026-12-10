/**
 * Dates and times as typed on a Swiss screen (N0, U4): dd.mm.yyyy and 24 h, whatever the browser's
 * locale. Values stay ISO ("2026-12-11", "09:30") for the API.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** "11.12.2026" from "2026-12-11"; '' for '' or anything else. */
export function isoToCh(iso: string | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

const real = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
};

/**
 * "2026-12-11" from what a person types: 11.12.2026, 11.12.26, 11/12/2026, 11-12-2026, 11.12.
 * (year of `today`), or an ISO date. null when it is not a real date; '' when empty.
 */
export function chToIso(text: string, today?: string): string | null {
  const s = text.trim();
  if (!s) return '';
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    return real(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null;
  }
  m = /^(\d{1,2})[./\-\s](\d{1,2})(?:[./\-\s](\d{2}|\d{4}))?\.?$/.exec(s);
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  const thisYear = Number((today ?? new Date().toISOString()).slice(0, 4));
  let y = m[3] ? Number(m[3]) : thisYear;
  if (m[3]?.length === 2) y += 2000;
  return real(y, mo, d) ? `${y}-${pad(mo)}-${pad(d)}` : null;
}

/** "09:30" from 9, 930, 0930, 9:30, 9h30, 9.30; null when not a time; '' when empty. */
export function toTime(text: string): string | null {
  const s = text.trim().toLowerCase();
  if (!s) return '';
  const m = /^(\d{1,2})(?:[:h.\s]?(\d{2}))?h?$/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  return h < 24 && min < 60 ? `${pad(h)}:${pad(min)}` : null;
}

/** Whether an ISO date or "HH:MM" lies within optional bounds (same format, so a string compare). */
export const within = (v: string, min?: string, max?: string) => (!min || v >= min) && (!max || v <= max);
