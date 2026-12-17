import { track as count } from '@web/lib/track.js';

/**
 * What people do with the planner. Each event is announced on the page ("paths:track") and
 * pushed to a tag manager's `dataLayer` when the hosting page has one, for the site that hosts
 * it to count; and counted by the installation's own statistics when it has some
 * (@web/lib/track.ts: Umami on the same host, nothing sent elsewhere).
 *
 * Events carry how the planner is used, never where someone is or goes: no place name, no
 * position, no stop, no time of travel.
 */
export type TrackEvent =
  | { event: 'place_select'; kind: string; source: 'search' | 'map' | 'position' | 'recent' | 'link' }
  | { event: 'plan_start'; end: 'from' | 'to' }
  /** `set`: the options that differ from the usual ones, as in the address ("c1.slow.no-boat"). */
  | { event: 'plan_search'; time: 'now' | 'depart' | 'arrive'; options: number; set?: string; results: number }
  | { event: 'trip_open'; changes: number; minutes: number; direct: boolean }
  | { event: 'run_open'; mode: string }
  | { event: 'ticket_click' }
  | { event: 'ticket_click_list' }
  | { event: 'share'; how: 'native' | 'copy' }
  /** "My position": what it was asked for, and whether the browser gave it. */
  | { event: 'locate'; target: 'place' | 'from' | 'to'; ok: boolean }
  | { event: 'lang'; to: string }
  /** The link to Pareto's comparison for the same two places. */
  | { event: 'pareto_open' }
  /** The search box embedded in another site opens the planner. */
  | { event: 'widget_search'; from: boolean; to: boolean }
  /** An on-demand zone opened (from the map's list of zones, or from a place in it). */
  | { event: 'zone_open'; source: 'list' | 'place' | 'link' }
  /** "Book a ride in this zone" (`from`: from one of its pick-up points). */
  | { event: 'zone_book'; from?: 1 };

type Layer = { push: (e: unknown) => void };

export function track(e: TrackEvent): void {
  try {
    dispatchEvent(new CustomEvent('paths:track', { detail: e }));
    const layer = (window as unknown as { dataLayer?: Layer }).dataLayer;
    if (layer && typeof layer.push === 'function') layer.push({ ...e, event: `paths_${e.event}` });
    const { event, ...data } = e;
    count(event, data);
  } catch {
    // Counting must never break the planner.
  }
}
