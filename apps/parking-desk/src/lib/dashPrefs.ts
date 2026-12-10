/**
 * Dashboard prefs (Cyprien 10 Dec, Q2): per desk user, only the site and the last chip, kept in the
 * browser. The menu badges read the same site, so a badge and the dashboard's count agree.
 */
import { useEffect, useState } from 'react';
import type { InboxSiteLine } from '@pareto/parking/contract';
import type { TodoChip } from './todo.js';

export type DashPrefs = { site: string; chip: TodoChip | 'all' };
const PREFS_KEY = 'pd.desk.dashboard';
const CHANGED = 'pd-dash-prefs';

function read(key: string): DashPrefs {
  try {
    return { site: '', chip: 'all', ...(JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<DashPrefs>) };
  } catch {
    return { site: '', chip: 'all' };
  }
}

export function useDashPrefs(user: string | null): [DashPrefs, (p: Partial<DashPrefs>) => void] {
  const key = `${PREFS_KEY}.${user ?? ''}`;
  const [p, setP] = useState<DashPrefs>(() => read(key));
  useEffect(() => {
    setP(read(key));
    // Another part of the page (the dashboard, the menu) changed them.
    const on = () => setP(read(key));
    window.addEventListener(CHANGED, on);
    return () => window.removeEventListener(CHANGED, on);
  }, [key]);
  const set = (x: Partial<DashPrefs>) => {
    const next = { ...read(key), ...x };
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* private mode: not kept */
    }
    setP(next);
    window.dispatchEvent(new Event(CHANGED));
  };
  return [p, set];
}

/** The site the dashboard shows: the saved one if the user still works for it, else all (null). */
export function dashSite(prefs: DashPrefs, lines: readonly InboxSiteLine[]): string | null {
  return prefs.site && lines.some((s) => s.siteId === prefs.site) ? prefs.site : null;
}
