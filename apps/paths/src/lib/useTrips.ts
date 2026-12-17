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
  /** With the note `shuttleTooEarly`: when the shuttles of that day can be booked. */
  bookableFrom?: string;
}

export interface TripsState {
  /** `partial`: the trains are shown, the search with shuttles still runs. */
  status: 'idle' | 'loading' | 'partial' | 'error' | 'ready';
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
    const quickCtl = new AbortController();
    setState((prev) => ({ status: 'loading', loaded: prev.loaded, paging: null, pagingFailed: false }));
    const toLoaded = (a: TripsAnswer): Loaded => ({ key, now: a.now, trips: a.trips, direct: a.direct, earlier: a.earlier, later: a.later, notes: a.notes ?? [], ...(a.vanSeats ? { vanSeats: a.vanSeats } : {}), ...(a.shuttlesBookableFrom ? { bookableFrom: a.shuttlesBookableFrom } : {}) });
    let done = false;
    const finish = (a: TripsAnswer) => {
      if (mine !== current.current || done) return;
      done = true;
      quickCtl.abort();
      const loaded = toLoaded(a);
      setState({ status: 'ready', loaded, paging: null, pagingFailed: false });
      latest.current.onDone(loaded);
    };
    // Two searches at once: public transport alone answers in a fraction of a second and is
    // shown; the search with shuttles (seconds) then replaces it. Without a zone near either
    // end, the quick answer is the whole answer and the other search is called off.
    let quick: TripsAnswer | null = null;
    fetchTrips(s, lang, undefined, quickCtl.signal, true)
      .then((a) => {
        if (mine !== current.current || done) return;
        quick = a;
        if (!a.shuttlesLater) {
          ctl.abort();
          finish(a);
          return;
        }
        setState({ status: 'partial', loaded: toLoaded(a), paging: null, pagingFailed: false });
      })
      .catch(() => {
        // The full search still answers.
      });
    fetchTrips(s, lang, undefined, ctl.signal)
      .then(finish)
      .catch((e: unknown) => {
        if ((e as Error).name === 'AbortError' || mine !== current.current || done) return;
        // Without the shuttles, the trains found stay.
        if (quick) finish({ ...quick, notes: [...(quick.notes ?? []), 'shuttlesFailed'] });
        else setState({ status: 'error', loaded: null, paging: null, pagingFailed: false });
      });
    return () => {
      ctl.abort();
      quickCtl.abort();
    };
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
