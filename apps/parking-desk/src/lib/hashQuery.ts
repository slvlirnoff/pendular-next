/**
 * R5 (N-01): a list's filters kept in the address ("#/requests?state=granted&year=2027"), so
 * opening a row and going back finds the list as it was. Filter changes replace the address
 * (no history entry each keystroke); opening a row adds one, so back returns here.
 */
import { useCallback, useState } from 'react';

type Values = Record<string, string>;

const readQuery = (): URLSearchParams => new URLSearchParams(location.hash.split('?')[1] ?? '');

export function useHashQuery<T extends Values>(defaults: T): [T, (patch: Partial<T>) => void] {
  const [values, setValues] = useState<T>(() => {
    const q = readQuery();
    const out = { ...defaults };
    for (const k of Object.keys(defaults)) {
      const v = q.get(k);
      if (v !== null) (out as Values)[k] = v;
    }
    return out;
  });
  const set = useCallback(
    (patch: Partial<T>) => {
      setValues((was) => {
        const next = { ...was, ...patch } as T;
        const q = new URLSearchParams();
        for (const [k, v] of Object.entries(next)) if (v !== '' && v !== defaults[k]) q.set(k, v);
        const base = location.hash.split('?')[0] || '#/';
        const s = q.toString();
        history.replaceState(history.state, '', `${location.pathname}${location.search}${base}${s ? `?${s}` : ''}`);
        return next;
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  return [values, set];
}
