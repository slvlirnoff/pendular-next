/** Small pieces the employee screens share: dates in the page's language, chips, and running an action. */
import { useState, type ReactNode } from 'react';
import { fmtDecimal, formatToday, type Lang } from '@pareto/parking';
import { useApi, useI18n } from '@pareto/parking-ui';
import { plainDates, type Said } from './status.js';

const LOCALE: Record<Lang, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-GB' };

/** "Wed 9 Dec" in the page's language; the year is added when it is not the demo clock's (R4). */
export const fmtDay = (date: string, lang: Lang, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Intl.DateTimeFormat(LOCALE[lang], { ...opts, ...(opts.year === undefined && opts.day && date.slice(0, 4) !== formatToday().slice(0, 4) ? { year: 'numeric' } : {}), timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));

/** W2: a date that opens a heading starts upper case in every language ("Mercredi 9 décembre"). */
export const fmtDayHead = (date: string, lang: Lang, opts?: Intl.DateTimeFormatOptions) => upFirst(fmtDay(date, lang, opts));
/** "09:12": a time of day in Zurich, 24 h (visitor arrival, Cyprien 14 Dec). */
export const fmtClock = (iso: string) => new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Europe/Zurich' }).format(new Date(iso));
export const upFirst = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

export const fmtMonth = (month: string, lang: Lang) => new Intl.DateTimeFormat(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-15T12:00:00Z`));

/** "1’944", "2.5": Swiss style in every language (R4). */
export const fmtNum = (n: number, _lang: Lang) => fmtDecimal(n, 3);

/** A toggle button in a row of choices. */
export function Chip({ on, onClick, children, label }: { on: boolean; onClick(): void; children: ReactNode; label?: string }) {
  return (
    <button type="button" className="me-chip" aria-pressed={on} onClick={onClick} aria-label={label}>
      {children}
    </button>
  );
}

/** Runs a change against the API, then reloads the views; keeps the error to show. */
export function useAct() {
  const { client, refresh } = useApi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: (c: typeof client) => Promise<unknown>, after?: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await fn(client);
      after?.();
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

/** A day in a sentence: "Thu 10 December". Takes a date or a time stamp (its date at the site). */
export const sayDay = (d: string, lang: Lang) => (d ? fmtDay(d.slice(0, 10), lang, { weekday: 'short', day: 'numeric', month: 'long' }) : '');

/** Writes a status line: ours by key (dates as {d0}, {d1}…, all of them as {days}), or the API's sentence with its dates in words. */
export function useSay() {
  const { t, l, lang } = useI18n();
  return (s: Said): string => {
    if ('text' in s) return plainDates(l(s.text), (d) => sayDay(d, lang));
    const dates = s.dates ?? [];
    return t(s.key, {
      ...s.params,
      ...Object.fromEntries(dates.map((d, i) => [`d${i}`, sayDay(d, lang)])),
      days: dates.map((d) => sayDay(d, lang)).join(', '),
      ...Object.fromEntries(Object.entries(s.names ?? {}).map(([k, v]) => [k, l(v)])),
    });
  };
}
