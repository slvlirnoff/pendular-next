/**
 * What people do with the planner, for the site that hosts it to count. Paths itself sends
 * nothing anywhere: each event is announced on the page ("paths:track"), and pushed to a tag
 * manager's `dataLayer` when the hosting page has one.
 *
 * Events carry how the planner is used, never where someone is or goes: no place name, no
 * position, no stop, no time of travel.
 */
export type TrackEvent =
  | { event: 'place_select'; kind: string; source: 'search' | 'map' | 'position' | 'recent' | 'link' }
  | { event: 'plan_start'; end: 'from' | 'to' }
  | { event: 'plan_search'; time: 'now' | 'depart' | 'arrive'; options: number; results: number }
  | { event: 'trip_open'; changes: number; minutes: number; direct: boolean }
  | { event: 'run_open'; mode: string }
  | { event: 'ticket_click' }
  | { event: 'share'; how: 'native' | 'copy' };

type Layer = { push: (e: unknown) => void };

export function track(e: TrackEvent): void {
  try {
    dispatchEvent(new CustomEvent('paths:track', { detail: e }));
    const layer = (window as unknown as { dataLayer?: Layer }).dataLayer;
    if (layer && typeof layer.push === 'function') layer.push({ ...e, event: `paths_${e.event}` });
  } catch {
    // Counting must never break the planner.
  }
}
