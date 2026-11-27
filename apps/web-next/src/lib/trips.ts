import { useEffect, useMemo, useState } from 'react';
import type { CommuteOption, Itinerary, Leg, Place } from '@pendular/engine/types';
import { fetchConnections } from '@web/lib/api.js';
import { hhmm } from '@web/lib/format.js';
import { groupDepartures, type TicketGroup } from '@web/lib/groups.js';
import { clock, period, restriction, withAccess, type Direction } from './connections.js';

/** One trip of the day: when it leaves and arrives, and how it goes. */
export interface Trip {
  key: string;
  departure: string;
  arrival: string;
  durationMin: number;
  changes: number;
  legs: Leg[];
  /** The trip as the map draws it: its own path where it has one, else that of its route. */
  drawn: Itinerary;
}

const hasPath = (legs: Leg[]) => legs.some((l) => (l.geometry?.length ?? 0) > 1);

function fromItinerary(it: Itinerary, i: number): Trip {
  return { key: `${it.departure}-${it.arrival}-${i}`, departure: hhmm(it.departure), arrival: hhmm(it.arrival), durationMin: it.durationMin, changes: it.changes, legs: it.legs, drawn: it };
}

/** The trips the comparison already holds: every departure of the ticket inside the arrival window. */
export function knownTrips(group: TicketGroup): Trip[] {
  if (!group.ticketed) return group.routes.slice(0, 1).map((o) => fromItinerary(o.itinerary, 0));
  return groupDepartures(group).map((c, i) => {
    const legs = c.legs ?? c.route.itinerary.legs;
    return {
      key: `${c.route.id}-${c.departure}-${c.arrival}-${i}`,
      departure: c.departure,
      arrival: c.arrival,
      durationMin: c.durationMin,
      changes: c.changes,
      legs,
      // A departure is given its own path only when it goes another way than its route's typical trip.
      drawn: hasPath(legs) ? { ...c.route.itinerary, legs } : c.route.itinerary,
    };
  });
}

export interface Trips {
  direction: Direction;
  setDirection: (d: Direction) => void;
  /** Moves the period shown: -1 earlier, +1 later. Null when the day ends there. */
  earlier: (() => void) | null;
  later: (() => void) | null;
  status: 'ready' | 'loading' | 'error';
  list: Trip[];
  chosen: Trip | undefined;
  choose: (t: Trip) => void;
  /** True for a way with a timetable (a ticket): it has other departures and a way back. */
  timetable: boolean;
}

/**
 * The trips of one way of commuting, a period of the day at a time. The morning the search
 * asked for is known already; earlier, later and the way home are fetched from the timetable,
 * held to what the ticket allows.
 */
export function useTrips(group: TicketGroup, shown: CommuteOption, home: Place, work: Place, arrival: { from: string; to: string }): Trips {
  // What was chosen belongs to one ticket: another ticket starts again from the morning asked for.
  const fresh = { of: group.key, direction: 'out' as Direction, step: { out: 0, back: 0 }, chosenKey: null as string | null };
  const [held, setHeld] = useState(fresh);
  const view = held.of === group.key ? held : fresh;
  const { direction, step, chosenKey } = view;
  const change = (part: Partial<typeof fresh>) => setHeld({ ...view, ...part });
  const [fetched, setFetched] = useState<{ of: string; group: string; status: Trips['status']; list: Trip[] }>({ of: '', group: '', status: 'ready', list: [] });
  const known = useMemo(() => knownTrips(group), [group]);
  const local = direction === 'out' && step.out === 0;
  const at = step[direction];
  const span = period(direction, at, arrival);
  const request = `${group.key}|${direction}|${at}`;

  useEffect(() => {
    if (local || !group.ticketed || !span) return;
    const ctl = new AbortController();
    const route = group.routes[0]!;
    const access = route.access;
    // The list on screen stays, dimmed, while another period of the same ticket is looked for.
    setFetched((f) => ({ of: request, group: group.key, status: 'loading', list: f.of.startsWith(`${group.key}|${direction}|`) ? f.list : [] }));
    fetchConnections({ from: access ? { label: access.name, lat: access.lat, lon: access.lon } : home, to: work, direction, window: { from: clock(span.from), to: clock(span.to) }, ...restriction(group) }, ctl.signal)
      .then((r) => setFetched({ of: request, group: group.key, status: 'ready', list: (access ? r.itineraries.map((it) => withAccess(it, route.itinerary, direction)) : r.itineraries).map(fromItinerary) }))
      .catch((e: unknown) => {
        if ((e as Error).name !== 'AbortError') setFetched({ of: request, group: group.key, status: 'error', list: [] });
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, local]);

  // Until the answer for this period is in, the list is being looked for.
  const status: Trips['status'] = local ? 'ready' : fetched.of === request ? fetched.status : 'loading';
  const list = local ? known : fetched.group === group.key ? fetched.list : [];
  // Without a choice: the typical trip of the route on screen in the morning, the first one otherwise.
  const typical = hhmm(shown.itinerary.departure);
  const chosen = list.find((x) => x.key === chosenKey) ?? (local ? (list.find((x) => x.departure === typical) ?? list[0]) : list[0]);
  const move = (by: number) => (period(direction, at + by, arrival) ? () => change({ step: { ...step, [direction]: at + by }, chosenKey: null }) : null);
  return {
    direction,
    setDirection: (d) => change({ direction: d, chosenKey: null }),
    earlier: move(-1),
    later: move(1),
    status,
    list,
    chosen,
    choose: (x) => change({ chosenKey: x.key }),
    timetable: group.ticketed,
  };
}
