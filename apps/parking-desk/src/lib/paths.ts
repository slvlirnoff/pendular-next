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

/** A Paths link for the trip home → site, arriving by a time on a date (the live Paths reads it). */
export function pathsLink(e: Employee, site: Site | undefined, date: string, time: string): string | null {
  if (!e.home.location || !site) return null;
  const q = new URLSearchParams();
  q.set('from', `${e.home.location.lat.toFixed(5)},${e.home.location.lon.toFixed(5)}~${e.home.town}~a`);
  q.set('to', `${site.location.lat.toFixed(5)},${site.location.lon.toFixed(5)}~${site.name}~p`);
  q.set('t', `${date}T${time}`);
  q.set('arr', '1');
  return `https://paths.pathworkstech.ch/?${q.toString()}`;
}
