/** Small pieces the employee screens share: dates in the page's language, chips, and running an action. */
import { useState, type ReactNode } from 'react';
import type { Lang } from '@pareto/parking';
import { useApi } from '@pareto/parking-ui';

const LOCALE: Record<Lang, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-GB' };

/** "Wed 9 Dec" in the page's language. */
export const fmtDay = (date: string, lang: Lang, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Intl.DateTimeFormat(LOCALE[lang], { ...opts, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));

export const fmtMonth = (month: string, lang: Lang) => new Intl.DateTimeFormat(LOCALE[lang], { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-15T12:00:00Z`));

export const fmtNum = (n: number, lang: Lang) => new Intl.NumberFormat(LOCALE[lang]).format(n);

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
