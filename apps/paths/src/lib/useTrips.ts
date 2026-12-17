import { useEffect, useRef, useState } from 'react';
import type { Trip, TripsAnswer } from '@pareto/paths/types';
import { trips as fetchTrips, type TripSearch } from './api.js';

export interface Loaded {
  /** The search these connections answer (see `searchKey`). */
  key: string;
  now: string;
  trips: Trip[];
  direct: Trip[];
  earlier?: string;
  later?: string;
  notes: NonNullable<TripsAnswer['notes']>;
  /** With the note `shuttleGroupTooLarge`: the seats of a van. */
  vanSeats?: number;
}

export interface TripsState {
  status: 'idle' | 'loading' | 'error' | 'ready';
  /** What is on screen: while another search runs, the connections of the one before stay, dimmed. */
  loaded: Loaded | null;
  paging: 'earlier' | 'later' | null;
  pagingFailed: boolean;
}

const IDLE: TripsState = { status: 'idle', loaded: null, paging: null, pagingFailed: false };

function merge(a: Trip[], b: Trip[]): Trip[] {
  const seen = new Set(a.map((t) => t.id));
  return [...a, ...b.filter((t) => !seen.has(t.id))].sort((x, y) => x.departure.localeCompare(y.departure) || x.arrival.localeCompare(y.arrival));
}

/** The connections of a search, and those before and after as they are asked for. */
export function useTrips(search: TripSearch | null, key: string | null, lang: string, onDone: (loaded: Loaded) => void) {
  const [state, setState] = useState<TripsState>(IDLE);
  const [attempt, setAttempt] = useState(0);
  const current = useRef(0);
  const latest = useRef({ search, onDone });
  latest.current = { search, onDone };

  useEffect(() => {
    const s = latest.current.search;
    const mine = ++current.current;
    if (!s || !key) {
      setState(IDLE);
      return;
    }
    const ctl = new AbortController();
    setState((prev) => ({ status: 'loading', loaded: prev.loaded, paging: null, pagingFailed: false }));
    fetchTrips(s, lang, undefined, ctl.signal)
      .then((a) => {
        if (mine !== current.current) return;
        const loaded: Loaded = { key, now: a.now, trips: a.trips, direct: a.direct, earlier: a.earlier, later: a.later, notes: a.notes ?? [], ...(a.vanSeats ? { vanSeats: a.vanSeats } : {}) };
        setState({ status: 'ready', loaded, paging: null, pagingFailed: false });
        latest.current.onDone(loaded);
      })
      .catch((e: unknown) => {
        if ((e as Error).name !== 'AbortError' && mine === current.current) setState({ status: 'error', loaded: null, paging: null, pagingFailed: false });
      });
    return () => ctl.abort();
  }, [key, lang, attempt]);

  const page = (way: 'earlier' | 'later') => {
    const s = latest.current.search;
    const loaded = state.loaded;
    const cursor = loaded?.[way];
    if (state.status !== 'ready' || !s || !loaded || !cursor || state.paging) return;
    const mine = current.current;
    setState({ ...state, paging: way, pagingFailed: false });
    fetchTrips(s, lang, cursor)
      .then((a) => {
        if (mine !== current.current) return;
        setState({ status: 'ready', loaded: { ...loaded, trips: merge(loaded.trips, a.trips), [way]: a[way], notes: [...new Set([...loaded.notes, ...(a.notes ?? [])])], ...(a.vanSeats ?? loaded.vanSeats ? { vanSeats: a.vanSeats ?? loaded.vanSeats } : {}) }, paging: null, pagingFailed: false });
      })
      .catch(() => mine === current.current && setState({ status: 'ready', loaded, paging: null, pagingFailed: true }));
  };

  return { state, earlier: () => page('earlier'), later: () => page('later'), retry: () => setAttempt((a) => a + 1) };
}
