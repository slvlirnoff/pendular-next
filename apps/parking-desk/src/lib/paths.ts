import type { Employee, Site } from '@pareto/parking';
import { toMin } from './format.js';

/**
 * When the person must be on site: shift start less 15 min to change, else their own start (as
 * the commute record's window and the employee app); the site's window end only when unknown.
 */
export function arriveBy(e: Employee, site: Site | undefined): string {
  if (e.workPattern.shiftId) {
    const m = toMin(e.workPattern.start) - 15;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  }
  return e.workPattern.start || site?.arrivalWindow.to || '08:00';
}

const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
const PATHS_URL = env.VITE_PATHS_URL ?? 'https://paths.pathworkstech.ch';
const PARETO_URL = env.VITE_PARETO_URL ?? 'https://pareto.pathworkstech.ch';
const DAY_NO: Record<string, number> = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };

/**
 * Paths with the trip home → site asked, arriving by a time on a date (the address Paths writes
 * itself, apps/paths/src/lib/url.ts: from, to, t, arr; the language is the first path segment).
 */
export function pathsLink(e: Employee, site: Site | undefined, date: string, time: string, lang = 'fr'): string | null {
  if (!e.home.location || !site) return null;
  const place = (lat: number, lon: number, name: string, tag: string) => `${lat.toFixed(5)},${lon.toFixed(5)}~${name.replace(/~/g, '-')}~${tag}`;
  const q = new URLSearchParams({
    from: place(e.home.location.lat, e.home.location.lon, e.home.town || e.home.address, 'a'),
    to: place(site.location.lat, site.location.lon, site.name, 'p'),
    t: `${date}T${time}`,
    arr: '1',
  });
  return `${PATHS_URL}/${lang}/#${q.toString().replace(/%2C/g, ',').replace(/%7E/g, '~').replace(/%3A/g, ':')}`;
}

/**
 * Pareto's yearly comparison for this commuter (apps/web/src/lib/state.ts: h home, w work,
 * a arrival window HHMM-HHMM, d working days 1-7). Traveller details (age, half fare) are not known
 * to the desk, so Pareto's defaults apply.
 */
export function paretoLink(e: Employee, site: Site | undefined, window: { from: string; to: string } | undefined, lang = 'fr'): string | null {
  if (!e.home.location || !site) return null;
  const place = (lat: number, lon: number, name: string) => `${lat.toFixed(5)},${lon.toFixed(5)},${name}`;
  const w = window ?? site.arrivalWindow;
  const q = new URLSearchParams({
    h: place(e.home.location.lat, e.home.location.lon, e.home.address || e.home.town),
    w: place(site.location.lat, site.location.lon, site.name),
    a: `${w.from.replace(':', '')}-${w.to.replace(':', '')}`,
  });
  const days = e.workPattern.weekdays.map((d) => DAY_NO[d]).filter(Boolean).sort().join('');
  if (days) q.set('d', days);
  return `${PARETO_URL}/${lang}/?${q}`;
}
