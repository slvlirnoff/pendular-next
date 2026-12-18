import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LatLon } from '@pareto/engine/types';
import type { Departure, FlexStop, FlexZoneSummary, PathsPlace, Trip, TripOptions, TripStop } from '@pareto/paths/types';
import { encodeOptions } from '@pareto/paths/options';
import { PLACE_ZOOM } from './config.js';
import { asBase, I18n, LANGS, translator, type Lang } from './i18n/index.js';
import { placeAt, searchPlaces } from './lib/api.js';
import { coordOf, routeCoords, routeOfRun, routeOfTrip, type Coord, type MapRoute } from './lib/mapdata.js';
import { placeName, shopName } from './lib/places.js';
import { useZone, zonesAt } from './lib/flex.js';
import { remember } from './lib/recent.js';
import { keepLang, keptLang, langFromPath, pageFromPath, pageHref, pageQuery, paretoTripHref, showLangInAddress, startLang } from './lib/route.js';
import { toLocal } from './lib/time.js';
import { track } from './lib/track.js';
import { page as countPage } from '@web/lib/track.js';
import { EMPTY_VIEW, fromQuery, samePlace, searchKey, stopOnly, toQuery, type TimeChoice, type View } from './lib/url.js';
import { useTrips, type Loaded } from './lib/useTrips.js';
import { ShopBar } from './components/ShopBar.js';
import { CONFIG } from './config.js';
import { useBoard } from './components/Departures.js';
import { Close, FromDot, Locate, Search, ToPin } from './components/Icons.js';
import { MapView, type Camera, type MapPadding, type MapPick } from './components/MapView.js';
import { PlaceCard } from './components/PlaceCard.js';
import { PlaceField, type ChoiceSource } from './components/PlaceField.js';
import { PlanForm } from './components/PlanForm.js';
import { Results } from './components/Results.js';
import { RunView, useRun } from './components/RunView.js';
import { TripDetail } from './components/TripDetail.js';
import { ZoneCard } from './components/ZoneCard.js';
import { ZoneList } from './components/ZoneList.js';
import { Widget } from './Widget.js';

/** Below this width the panel is a sheet at the bottom of the map, the search a bar at its top. */
const NARROW = '(max-width: 720px)';
const TOUCH = '(pointer: coarse)';

function useMedia(query: string): boolean {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const change = () => setOn(mq.matches);
    mq.addEventListener('change', change);
    return () => mq.removeEventListener('change', change);
  }, [query]);
  return on;
}

export function App() {
  const [lang, setLang] = useState<Lang>(startLang);
  const t = useMemo(() => translator(lang), [lang]);
  const page = pageFromPath(location.pathname);
  useEffect(() => {
    keepLang(lang);
    document.documentElement.lang = lang;
    // The address has the new language by now: counted as a page of its own.
    countPage();
  }, [lang]);
  return <I18n.Provider value={{ lang, t: asBase(t) }}>{page === 'widget' ? <Widget /> : <Planner lang={lang} onLang={setLang} />}</I18n.Provider>;
}

type Screen = 'explore' | 'place' | 'run' | 'plan' | 'trip' | 'zone';
/** What a step of history leads back to, so that "back" on the page is "back" in the browser. */
type Step = { back?: 'results' | 'place' };

function Planner({ lang, onLang }: { lang: Lang; onLang: (l: Lang) => void }) {
  const t = useMemo(() => translator(lang), [lang]);
  const opened = useRef(pageQuery());
  const [view, setView] = useState<View>(() => {
    const v = fromQuery(opened.current);
    // An end still to look up (a shop's link, below): no half-filled form meanwhile, its empty field would take the focus.
    const q = new URLSearchParams(opened.current);
    return stopOnly(q.get('from')) || stopOnly(q.get('to')) ? { ...EMPTY_VIEW, time: v.time, options: v.options } : v;
  });
  const [camera, setCamera] = useState<Camera | null>(null);
  const [me, setMe] = useState<LatLon | null>(null);
  const [locating, setLocating] = useState<'idle' | 'busy' | 'denied'>('idle');
  const [hovered, setHovered] = useState<string | null>(null);
  const [popup, setPopup] = useState<{ at: LatLon; place: PathsPlace | null } | null>(null);
  const [unfolded, setUnfolded] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [fieldFocused, setFieldFocused] = useState(false);
  const [gone, setGone] = useState(false);
  const [used, setUsed] = useState(false);
  const [zonesInView, setZonesInView] = useState<FlexZoneSummary[]>([]);
  const [zonesShown, setZonesShown] = useState(true);
  const onZones = useCallback((zs: FlexZoneSummary[]) => setZonesInView((cur) => (cur.map((z) => z.id).join() === zs.map((z) => z.id).join() ? cur : zs)), []);
  const narrow = useMedia(NARROW);
  const touch = useMedia(TOUCH);
  const bar = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const seq = useRef(0);
  const center = useRef<LatLon | null>(null);
  /** The service's clock against this device's, in milliseconds. */
  const clock = useRef(0);
  const viewRef = useRef(view);
  viewRef.current = view;

  const look = useCallback((c: { to: 'point'; at: LatLon; zoom: number } | { to: 'reveal'; at: LatLon } | { to: 'bounds'; coords: Coord[] }) => setCamera({ ...c, seq: ++seq.current } as Camera), []);

  const go = useCallback(
    (next: View, how: 'push' | 'replace', step: Step = {}) => {
      setView(next);
      history[how === 'push' ? 'pushState' : 'replaceState'](step, '', pageHref(langFromPath(location.pathname), toQuery(next)));
    },
    [],
  );

  // A link written by hand with a "?" is put right: the view belongs after the "#".
  useEffect(() => {
    if (!location.hash && location.search) history.replaceState(history.state, '', pageHref(langFromPath(location.pathname), toQuery(fromQuery(pageQuery()))));
  }, []);

  // A shop's link to a trip may give a stop by its number and name alone ("~Luzern~s8505000"): look it up, then plan.
  useEffect(() => {
    const q = new URLSearchParams(opened.current);
    const ask = (['from', 'to'] as const).flatMap((k) => {
      const s = stopOnly(q.get(k));
      return s ? [{ k, ...s }] : [];
    });
    if (!ask.length) return;
    const ac = new AbortController();
    const find = async ({ name, stopId }: { name: string; stopId: string }): Promise<PathsPlace | null> => {
      const found = await searchPlaces(name, lang, null, ac.signal).catch(() => [] as PathsPlace[]);
      const stops = found.filter((p) => p.kind === 'stop');
      const hit = stops.find((p) => p.stopId === stopId) ?? stops.find((p) => p.name === name) ?? stops[0];
      return hit ? { ...hit, name: name || hit.name } : null;
    };
    void Promise.all(ask.map(find)).then((places) => {
      if (ac.signal.aborted) return;
      const given = fromQuery(opened.current);
      const ends: Pick<View, 'from' | 'to'> = { from: given.from, to: given.to };
      ask.forEach((a, i) => {
        if (places[i]) ends[a.k] = places[i];
      });
      const v = viewRef.current;
      go({ ...v, plan: true, ...ends, trip: null }, 'replace');
    });
    return () => ac.abort();
  }, []);

  useEffect(() => {
    // An earlier page of this visit, written in the language of then: shown in the one chosen since.
    const onPop = () => {
      const l = keptLang() ?? langFromPath(location.pathname);
      showLangInAddress(l);
      onLang(l);
      const q = pageQuery();
      setView((v) => ({ ...fromQuery(q), ...(new URLSearchParams(q).has('o') ? {} : { options: v.options }) }));
      setPopup(null);
    };
    // Back to this page kept by the browser as it was: the language may have been changed in the shop since.
    const onShow = (e: PageTransitionEvent) => {
      const l = e.persisted ? keptLang() : null;
      if (!l) return;
      showLangInAddress(l);
      onLang(l);
    };
    addEventListener('popstate', onPop);
    addEventListener('pageshow', onShow);
    return () => {
      removeEventListener('popstate', onPop);
      removeEventListener('pageshow', onShow);
    };
  }, [onLang]);

  // ---- what the page shows --------------------------------------------------------------------
  const key = searchKey(view);
  const search = useMemo(() => (view.plan && view.from && view.to ? { from: view.from, to: view.to, time: view.time, options: view.options } : null), [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const onTrips = useCallback(
    (loaded: Loaded) => {
      clock.current = new Date(loaded.now).getTime() - Date.now();
      const v = viewRef.current;
      const all = [...loaded.trips, ...loaded.direct];
      const open = v.trip ? all.find((x) => x.id === v.trip) : undefined;
      if (v.trip && !open) {
        // A link to a connection the timetable no longer has: the current ones, and a word about it.
        setGone(true);
        go({ ...v, trip: null }, 'replace');
      }
      setUnfolded(false);
      const ends = [v.from, v.to].flatMap((p) => (p ? [coordOf(p)] : []));
      look({ to: 'bounds', coords: open ? routeCoords(routeOfTrip(open)) : [...ends, ...loaded.trips.flatMap((x) => routeCoords(routeOfTrip(x)))] });
      track({ event: 'plan_search', time: v.time.mode, options: toQuery({ ...EMPTY_VIEW, plan: true, options: v.options }).includes('o=') ? 1 : 0, set: encodeOptions(v.options) || undefined, results: loaded.trips.length });
    },
    [go, look],
  );
  const trips = useTrips(search, key, lang, onTrips);
  const loaded = trips.state.loaded && trips.state.loaded.key === key ? trips.state.loaded : null;
  const allTrips = useMemo(() => (loaded ? [...loaded.trips, ...loaded.direct] : []), [loaded]);
  const trip = view.trip ? allTrips.find((x) => x.id === view.trip) : undefined;

  const board = useBoard(!view.plan && view.place?.kind === 'stop' ? view.place.stopId : undefined, lang);
  useEffect(() => {
    if (board.state.status === 'ready') clock.current = new Date(board.state.board.now).getTime() - Date.now();
  }, [board.state]);
  const run = useRun(!view.plan ? view.run : null, lang);
  const runRoute = useMemo(() => (run.status === 'ready' && view.run ? routeOfRun(run.run) : null), [run, view.run]);
  useEffect(() => {
    if (runRoute) look({ to: 'bounds', coords: routeCoords(runRoute) });
  }, [runRoute, look]);

  const screen: Screen = view.plan ? (trip ? 'trip' : 'plan') : view.place ? (view.run ? 'run' : 'place') : view.zone ? 'zone' : 'explore';
  const zoneState = useZone(screen === 'zone' ? view.zone : null, lang);
  const openZoneData = screen === 'zone' && zoneState.status === 'ready' ? zoneState.zone : null;
  const placeZones = useMemo(() => (screen === 'place' && view.place ? zonesAt(view.place, zonesInView) : []), [screen, view.place, zonesInView]);
  // A zone opened from a link, once known: all of it in view.
  const zoneSeen = useRef<string | null>(null);
  useEffect(() => {
    if (!openZoneData || zoneSeen.current === openZoneData.id) return;
    zoneSeen.current = openZoneData.id;
    const [w, so, e, n] = openZoneData.bbox;
    look({ to: 'bounds', coords: [[w, so], [e, n]] });
  }, [openZoneData, look]);

  // A link opens where it points: the place, or the end of a trip already chosen.
  useEffect(() => {
    const v = viewRef.current;
    const at = v.plan ? (v.from && v.to ? null : (v.from ?? v.to)) : v.place;
    if (at) look({ to: 'point', at, zoom: PLACE_ZOOM });
    if (at && !v.plan) track({ event: 'place_select', kind: at.kind, source: 'link' });
  }, []);

  useEffect(() => {
    const names = view.plan ? [view.from, view.to].map((p) => (p ? placeName(p, t) : '…')).join(' → ') : view.place ? placeName(view.place, t) : '';
    document.title = names ? `${names} · Paths` : 'Paths';
  }, [view.plan, view.from, view.to, view.place, t]);

  // What the page now shows takes the focus: read out, and the keyboard goes on from there.
  const first = useRef(true);
  const placeKey = view.place ? `${view.place.lat},${view.place.lon},${view.place.name}` : '';
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = screen === 'place' ? 'place-h' : screen === 'run' ? 'run-h' : screen === 'trip' ? 'trip-h' : screen === 'zone' ? 'zone-h' : null;
    if (id) requestAnimationFrame(() => document.getElementById(id)?.focus({ preventScroll: true }));
    sheet.current?.scrollTo({ top: 0 });
    setSheetOpen(true);
  }, [screen, placeKey, view.trip, view.zone]);

  // ---- what the traveller does ----------------------------------------------------------------
  const selectPlace = (place: PathsPlace, source: 'search' | 'map' | 'position' | 'recent', how: 'point' | 'reveal') => {
    setUsed(true);
    setPopup(null);
    go({ ...view, place, run: null, plan: false, from: null, to: null, trip: null, zone: null }, samePlace(view.place, place) ? 'replace' : 'push');
    look(how === 'point' ? { to: 'point', at: place, zoom: PLACE_ZOOM } : { to: 'reveal', at: place });
    if (source === 'search') remember(place);
    track({ event: 'place_select', kind: place.kind, source });
  };

  const setEnd = (end: 'from' | 'to', place: PathsPlace | null, source?: ChoiceSource) => {
    setPopup(null);
    setGone(false);
    const next: View = { ...view, plan: true, place: null, run: null, [end]: place, trip: null, zone: null };
    // The same place at both ends is a swap that was meant.
    const other = end === 'from' ? 'to' : 'from';
    if (place && samePlace(place, view[other])) next[other] = view[end];
    go(next, next.from && next.to ? 'push' : 'replace');
    if (place && source === 'search') remember(place);
    if (place && !(next.from && next.to)) look({ to: 'reveal', at: place });
  };

  const startPlan = (end: 'from' | 'to') => {
    if (!view.place) return;
    setUsed(true);
    go({ ...view, plan: true, place: null, run: null, from: end === 'from' ? view.place : null, to: end === 'to' ? view.place : null, trip: null }, 'push');
    track({ event: 'plan_start', end });
  };

  const locate = (target: 'place' | 'from' | 'to') => {
    if (!navigator.geolocation) return setLocating('denied');
    setLocating('busy');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const at = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        const place: PathsPlace = { name: t('p.place.me'), kind: 'point', ...at };
        setLocating('idle');
        setMe(at);
        track({ event: 'locate', target, ok: true });
        if (target === 'place') selectPlace(place, 'position', 'point');
        else setEnd(target, place);
      },
      () => {
        setLocating('denied');
        track({ event: 'locate', target, ok: false });
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 60_000 },
    );
  };

  /** A touch on the map: a stop of the timetable as it is, anything else by what is there. */
  const resolve = (p: MapPick): Promise<PathsPlace> =>
    p.stop ? Promise.resolve({ name: p.stop.name, kind: 'stop', lat: p.stop.lat, lon: p.stop.lon, stopId: p.stop.stopId, modes: p.stop.modes }) : placeAt(p.at, lang).catch(() => ({ name: '', kind: 'point' as const, ...p.at }));

  const pick = (p: MapPick) => {
    if (!view.plan) {
      // The pin drops at once; its name follows.
      if (!p.stop) selectPlace({ name: '', kind: 'point', ...p.at }, 'map', 'reveal');
      void resolve(p).then((place) => {
        if (p.stop) return selectPlace(place, 'map', 'reveal');
        const v = viewRef.current;
        if (!v.plan && v.place && v.place.lat === p.at.lat && v.place.lon === p.at.lon) go({ ...v, place }, 'replace');
      });
      return;
    }
    const missing = !view.from ? 'from' : !view.to ? 'to' : null;
    if (missing) {
      void resolve(p).then((place) => setEnd(missing, place));
      return;
    }
    // Both ends are chosen: the map asks which one this should be.
    setPopup({ at: p.at, place: null });
    void resolve(p).then((place) => setPopup((cur) => (cur && cur.at === p.at ? { at: p.at, place } : cur)));
  };

  const dragEnd = (end: 'from' | 'to', at: LatLon) => void resolve({ at }).then((place) => setEnd(end, place));

  const openTrip = (x: Trip, how: 'push' | 'replace') => {
    setGone(false);
    go({ ...view, trip: x.id }, how, how === 'push' ? { back: 'results' } : (history.state as Step) ?? {});
    look({ to: 'bounds', coords: routeCoords(routeOfTrip(x)) });
    track({ event: 'trip_open', changes: x.changes, minutes: x.durationMin, direct: !x.legs.some((l) => l.line) });
  };
  const backToResults = () => {
    if ((history.state as Step | null)?.back === 'results') history.back();
    else go({ ...view, trip: null }, 'replace');
    const ends = [view.from, view.to].flatMap((p) => (p ? [coordOf(p)] : []));
    if (loaded) look({ to: 'bounds', coords: [...ends, ...loaded.trips.flatMap((x) => routeCoords(routeOfTrip(x)))] });
  };
  const openRun = (d: Departure) => {
    go({ ...view, run: d.tripId }, 'push', { back: 'place' });
    track({ event: 'run_open', mode: d.line.mode });
  };
  const backToPlace = () => {
    if ((history.state as Step | null)?.back === 'place') history.back();
    else go({ ...view, run: null }, 'replace');
    if (view.place) look({ to: 'point', at: view.place, zoom: PLACE_ZOOM });
  };
  const openStop = (s: TripStop | PathsPlace) => {
    const stopId = 'ref' in s ? s.ref : (s as PathsPlace).stopId;
    selectPlace({ name: s.name, kind: 'stop', lat: s.lat, lon: s.lon, ...(stopId ? { stopId } : {}) }, 'map', 'point');
  };
  const closeAll = () => {
    setPopup(null);
    setGone(false);
    go({ ...view, place: null, run: null, plan: false, from: null, to: null, trip: null, zone: null }, 'push');
  };
  const openZone = (z: FlexZoneSummary, source: 'list' | 'place') => {
    setUsed(true);
    setPopup(null);
    zoneSeen.current = z.id;
    go({ ...view, zone: z.id, place: null, run: null, plan: false, from: null, to: null, trip: null }, view.zone === z.id ? 'replace' : 'push');
    look({ to: 'bounds', coords: [[z.bbox[0], z.bbox[1]], [z.bbox[2], z.bbox[3]]] });
    track({ event: 'zone_open', source });
  };
  /** A pick-up point of a zone as an end of a trip: a stop of the timetable in an area, else its position. */
  const pickupPlace = (p: FlexStop): PathsPlace =>
    openZoneData?.kind === 'area' ? { name: p.name, kind: 'stop', lat: p.lat, lon: p.lon, stopId: p.id } : { name: p.name, kind: 'place', lat: p.lat, lon: p.lon };
  const change = (part: { time?: TimeChoice; options?: TripOptions }) => {
    setGone(false);
    go({ ...view, ...part, trip: null }, 'replace');
  };
  const switchLang = (l: Lang) => {
    track({ event: 'lang', to: l });
    onLang(l);
    history.replaceState(history.state, '', pageHref(l, toQuery(view)));
  };
  /** A link to the connection that still opens it tomorrow: with its own time, not "now". */
  const shareUrl = () => {
    const x = trip;
    const time: TimeChoice = view.time.mode === 'now' && x ? { mode: 'depart', at: toLocal(x.departure) } : view.time;
    return new URL(pageHref(lang, toQuery({ ...view, time })), location.href).href;
  };

  // ---- the map --------------------------------------------------------------------------------
  const routes: MapRoute[] = useMemo(() => {
    if (runRoute) return [runRoute];
    if (!view.plan) return [];
    return trip ? [routeOfTrip(trip)] : allTrips.map(routeOfTrip);
  }, [runRoute, view.plan, trip, allTrips]);
  const active = runRoute ? runRoute.id : trip ? trip.id : hovered;

  const getPadding = useCallback((): MapPadding => {
    const b = bar.current?.getBoundingClientRect();
    const s = sheet.current?.getBoundingClientRect();
    if (matchMedia(NARROW).matches) return { top: (b?.bottom ?? 0) + 48, left: 28, right: 28, bottom: (s ? innerHeight - s.top : 0) + 28 };
    // Bottom: clear of the credits of the map and of the zoom buttons.
    return { top: 64, left: Math.max(b?.right ?? 0, s?.right ?? 0) + 40, right: 72, bottom: 96 };
  }, []);

  const tripIndex = trip && loaded ? loaded.trips.findIndex((x) => x.id === trip.id) : -1;
  const folded = narrow && !unfolded && !!view.from && !!view.to;
  const isMe = !!me && !!view.place && view.place.lat === me.lat && view.place.lon === me.lon;
  const missing = view.plan ? (!view.from ? 'from' : !view.to ? 'to' : null) : null;
  const hasSheet = screen !== 'explore';

  // Inside a shop, the shop's bar names the site: no wordmark of Paths beside it.
  const wordmark = CONFIG.shopUrl ? undefined : (
    <a className="wordmark" href={pageHref(lang)} onClick={(e) => (e.preventDefault(), closeAll())}>
      Paths
    </a>
  );

  return (
    <>
    <ShopBar onLang={switchLang} />
    <div className={`app is-${screen}${fieldFocused ? ' is-searching' : ''}${CONFIG.shopUrl ? ' has-shop' : ''}`}>
      {/* Not a jump to "#panel": what follows the "#" of the address is the view. */}
      <a
        className="skip-link"
        href="#panel"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('panel')?.focus();
        }}
      >
        {t('a11y.skip')}
      </a>
      <MapView
        getPadding={getPadding}
        camera={camera}
        place={view.plan ? null : view.place}
        from={view.plan ? view.from : null}
        to={view.plan ? view.to : null}
        me={me}
        routes={routes}
        active={active}
        popup={
          popup
            ? {
                at: popup.at,
                node: (
                  <div className="popup" role="dialog" aria-label={popup.place ? placeName(popup.place, t) : t('p.kind.point')}>
                    <div className="popup-head">
                      <strong>{popup.place ? placeName(popup.place, t) : '…'}</strong>
                      <button type="button" className="icon-button is-plain is-small" aria-label={t('p.place.close')} onClick={() => setPopup(null)}>
                        <Close />
                      </button>
                    </div>
                    <div className="actions">
                      <button type="button" className="button" disabled={!popup.place} onClick={() => popup.place && setEnd('from', popup.place)}>
                        <FromDot />
                        {t('p.place.from')}
                      </button>
                      <button type="button" className="button is-primary" disabled={!popup.place} onClick={() => popup.place && setEnd('to', popup.place)}>
                        <ToPin />
                        {t('p.place.to')}
                      </button>
                    </div>
                  </div>
                ),
              }
            : null
        }
        onPick={pick}
        onRoute={(id) => {
          const x = allTrips.find((y) => y.id === id);
          if (x) openTrip(x, trip ? 'replace' : 'push');
        }}
        onHoverRoute={setHovered}
        onMoveEnd={dragEnd}
        onView={(c) => (center.current = c)}
        zonesShown={zonesShown}
        zone={openZoneData}
        onZones={onZones}
      />
      {(screen === 'explore' || screen === 'place' || screen === 'zone') && zonesInView.length > 0 && (
        <ZoneList zones={zonesInView} shown={zonesShown} open={view.zone} onShown={setZonesShown} onOpen={(z) => openZone(z, 'list')} />
      )}

      <div className="panel" id="panel" tabIndex={-1}>
        <div className="bar" ref={bar}>
          {view.plan ? (
            <PlanForm
              brand={wordmark}
              from={view.from}
              to={view.to}
              time={view.time}
              options={view.options}
              nowLocal={() => toLocal(new Date(Date.now() + clock.current))}
              near={() => center.current}
              folded={folded}
              autoFocus={!touch}
              onUnfold={() => setUnfolded(true)}
              onEnd={setEnd}
              onLocate={locate}
              onSwap={() => go({ ...view, from: view.to, to: view.from, trip: null }, 'replace')}
              onTime={(time) => change({ time })}
              onOptions={(options) => change({ options })}
              onClose={closeAll}
              onFieldFocus={setFieldFocused}
            />
          ) : (
            <div className="searchbar" role="search">
              {wordmark}
              <PlaceField
                label={t('p.search.label')}
                placeholder={t('p.search.placeholder')}
                value={view.place && !isMe && view.place.name ? view.place : null}
                onChange={(p, source) => (p ? selectPlace(p, source, 'point') : closeAll())}
                near={() => center.current}
                lead={<Search />}
                onFocusChange={setFieldFocused}
              />
              <button type="button" className={`icon-button is-plain${locating === 'busy' ? ' is-busy' : ''}`} aria-label={t(locating === 'busy' ? 'p.search.locating' : 'p.search.locate')} title={t('p.search.locate')} onClick={() => locate('place')}>
                <Locate />
              </button>
            </div>
          )}
          <label className="lang">
            <span className="sr-only">{t('nav.lang')}</span>
            <select value={lang} onChange={(e) => switchLang(e.target.value as Lang)}>
              {LANGS.map((l) => (
                <option key={l} value={l}>
                  {l.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
        </div>

        {locating === 'denied' && (
          <p className="hint is-error floating" role="alert">
            {t('p.search.denied')}{' '}
            <button type="button" className="icon-button is-plain is-small" aria-label={t('p.place.close')} onClick={() => setLocating('idle')}>
              <Close />
            </button>
          </p>
        )}
        {screen === 'explore' && !used && locating !== 'denied' && <p className="hint floating is-quiet">{t('p.hint.map')}</p>}

        {hasSheet && (
          <section className={sheetOpen ? 'sheet' : 'sheet is-closed'} ref={sheet}>
            <button type="button" className="sheet-grip" aria-expanded={sheetOpen} aria-label={t(sheetOpen ? 'p.sheet.close' : 'p.sheet.open')} onClick={() => setSheetOpen(!sheetOpen)} />
            {screen === 'place' && view.place && (
              <PlaceCard place={view.place} isMe={isMe} zones={placeZones} group={view.options} onZone={(z) => openZone(z, 'place')} board={board.state} onMore={board.more} onRetry={board.retry} onFrom={() => startPlan('from')} onTo={() => startPlan('to')} onClose={closeAll} onRun={openRun} onStop={openStop} />
            )}
            {screen === 'zone' && (
              <ZoneCard
                state={zoneState}
                onClose={closeAll}
                onTo={(p) => {
                  setUsed(true);
                  go({ ...view, zone: null, plan: true, place: null, run: null, from: null, to: pickupPlace(p), trip: null }, 'push');
                  track({ event: 'plan_start', end: 'to' });
                }}
                onPickup={(p) => look({ to: 'point', at: p, zoom: PLACE_ZOOM })}
                group={view.options}
              />
            )}
            {screen === 'run' && view.place && <RunView state={run} place={view.place} onBack={backToPlace} onStop={openStop} />}
            {screen === 'plan' && missing && <p className="card hint is-prompt">{t(missing === 'from' ? 'p.plan.pickFrom' : 'p.plan.pickTo')}</p>}
            {screen === 'plan' && !missing && (
              <>
                {gone && (
                  <p className="card hint is-error" role="status">
                    {t('p.trip.gone')}
                  </p>
                )}
                <Results group={view.options} ends={{ from: view.from ? placeName(view.from, t) : '', to: view.to ? placeName(view.to, t) : '', near: (place) => t('p.od.near', { place }) }} state={trips.state} live={view.time.mode === 'now'} hovered={hovered} onOpen={(x) => openTrip(x, 'push')} onHover={setHovered} onEarlier={trips.earlier} onLater={trips.later} onRetry={trips.retry} />
              </>
            )}
            {screen === 'trip' && trip && view.from && view.to && (
              <TripDetail
                group={view.options}
                trip={trip}
                fromName={placeName(view.from, t)}
                toName={placeName(view.to, t)}
                ends={{ from: shopName(view.from), to: shopName(view.to), near: (place) => t('p.od.near', { place }) }}
                shareUrl={shareUrl}
                onBack={backToResults}
                onPrev={tripIndex > 0 ? () => openTrip(loaded!.trips[tripIndex - 1]!, 'replace') : null}
                onNext={tripIndex >= 0 && tripIndex < loaded!.trips.length - 1 ? () => openTrip(loaded!.trips[tripIndex + 1]!, 'replace') : null}
                onShow={(coords) => look({ to: 'bounds', coords })}
                onStop={openStop}
              />
            )}
            <p className="credits">
              {view.from && view.to && (
                <a className="credits-pareto" href={paretoTripHref(lang, { ...view.from, name: placeName(view.from, t) }, { ...view.to, name: placeName(view.to, t) }, (trip ?? loaded?.trips[0])?.arrival)} onClick={() => track({ event: 'pareto_open' })}>
                  {t('p.pareto')}
                </a>
              )}
              <span>{t('p.credits')}</span>
            </p>
          </section>
        )}
      </div>
    </div>
    </>
  );
}
