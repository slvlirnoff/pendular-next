import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import maplibregl, { type GeoJSONSource, type MapGeoJSONFeature } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LatLon } from '@pareto/engine/types';
import type { FlexZone, FlexZoneSummary, MapStop, PathsPlace } from '@pareto/paths/types';
import { CONFIG, STOPS_MIN_ZOOM } from '../config.js';
import { stopsIn, zonesIn } from '../lib/api.js';
import { pickupFeatures, zoneFeatures } from '../lib/flex.js';
import { boundsOf, routeFeatures, routeStopFeatures, stopFeatures, type Coord, type MapRoute } from '../lib/mapdata.js';
import { useI18n } from '../i18n/index.js';

export interface MapPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * Where the map should look. A new `seq` is a new order: the map moves once for it, then
 * stays where the traveller takes it.
 *   point   a place chosen in the search: shown close
 *   reveal  a place touched on the map: the map moves only when the panel hides it
 *   bounds  a trip, a leg, the run of a vehicle: all of it in view
 */
export type Camera = { seq: number } & ({ to: 'point'; at: LatLon; zoom: number } | { to: 'reveal'; at: LatLon } | { to: 'bounds'; coords: Coord[] });

export interface MapPick {
  at: LatLon;
  /** The stop of the timetable that was touched, if one was. */
  stop?: MapStop;
}

interface Props {
  /** The space the panel takes over the map, measured when the map is about to move. */
  getPadding: () => MapPadding;
  camera: Camera | null;
  /** The place looked at. */
  place: PathsPlace | null;
  from: PathsPlace | null;
  to: PathsPlace | null;
  /** The traveller's own position, once they asked for it. */
  me: LatLon | null;
  routes: MapRoute[];
  active: string | null;
  popup: { at: LatLon; node: ReactNode } | null;
  onPick: (p: MapPick) => void;
  onRoute: (id: string) => void;
  onHoverRoute: (id: string | null) => void;
  /** An end of the trip was dragged somewhere else. */
  onMoveEnd: (end: 'from' | 'to', at: LatLon) => void;
  onView: (center: LatLon) => void;
  /** The on-demand zones are drawn. */
  zonesShown: boolean;
  /** The zone open on the page: drawn stronger, with its pick-up points. */
  zone: FlexZone | null;
  /** The on-demand zones in view changed. */
  onZones: (zones: FlexZoneSummary[]) => void;
}

/** On-demand zones are drawn from this zoom: below it, the whole country, they are specks. */
export const ZONES_MIN_ZOOM = 7;

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const HIT_PX = 9;

function marker(cls: string): HTMLDivElement {
  const d = document.createElement('div');
  d.className = `marker ${cls}`;
  return d;
}

/** The map of Paths: always there, behind the search and what it found. */
export function MapView(props: Props) {
  const { t, lang } = useI18n();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const ready = useRef(false);
  // The handlers and the padding of the latest render, for listeners bound once.
  const latest = useRef(props);
  latest.current = props;
  const redrawZones = useRef<() => void>(() => undefined);
  const langRef = useRef(lang);
  langRef.current = lang;
  const popupEl = useRef<HTMLDivElement | null>(null);
  if (!popupEl.current && typeof document !== 'undefined') popupEl.current = document.createElement('div');

  /** Runs once the style is in: at once when it already is. */
  const whenReady = (f: (m: maplibregl.Map) => void) => {
    const m = map.current;
    if (!m) return;
    if (ready.current) f(m);
    else m.once('paths:ready', () => f(m));
  };

  useEffect(() => {
    if (!el.current) return;
    const m = (map.current = new maplibregl.Map({
      container: el.current,
      style: '/map/pwt-light.json',
      bounds: CONFIG.bounds,
      fitBoundsOptions: { padding: 24 },
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
    }));
    m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'opentransportdata.swiss' }), 'bottom-right');

    let stopsAbort: AbortController | null = null;
    let stopsFor = '';
    const loadStops = () => {
      const src = m.getSource('stops') as GeoJSONSource | undefined;
      if (!src || m.getZoom() < STOPS_MIN_ZOOM) return;
      const b = m.getBounds();
      // A little more than the view, rounded: a small move of the map asks nothing new.
      const pad = 0.01;
      const r = (v: number, up: boolean) => (up ? Math.ceil((v + pad) * 50) : Math.floor((v - pad) * 50)) / 50;
      const min = { lat: r(b.getSouth(), false), lon: r(b.getWest(), false) };
      const max = { lat: r(b.getNorth(), true), lon: r(b.getEast(), true) };
      const key = `${min.lat},${min.lon},${max.lat},${max.lon},${langRef.current}`;
      if (key === stopsFor) return;
      stopsAbort?.abort();
      const ctl = (stopsAbort = new AbortController());
      stopsIn(min, max, langRef.current, ctl.signal)
        .then((stops) => {
          stopsFor = key;
          src.setData(stopFeatures(stops));
        })
        .catch(() => undefined);
    };

    let zonesAbort: AbortController | null = null;
    let zonesFor = '';
    let zonesAll: FlexZoneSummary[] = [];
    const drawZones = () => {
      const p = latest.current;
      (m.getSource('zones') as GeoJSONSource | undefined)?.setData(zoneFeatures(zonesAll, () => p.zonesShown, p.zone?.id ?? null) as GeoJSON.FeatureCollection);
    };
    redrawZones.current = drawZones;
    const loadZones = () => {
      if (!m.getSource('zones')) return;
      const b = m.getBounds();
      const inView = (z: FlexZoneSummary) => z.bbox[0] <= b.getEast() && z.bbox[2] >= b.getWest() && z.bbox[1] <= b.getNorth() && z.bbox[3] >= b.getSouth();
      if (m.getZoom() < ZONES_MIN_ZOOM) return latest.current.onZones([]);
      // One question for a wide section: zones are few and the answer is kept.
      const r = (v: number, up: boolean) => (up ? Math.ceil(v) : Math.floor(v));
      const min = { lat: r(b.getSouth(), false), lon: r(b.getWest(), false) };
      const max = { lat: r(b.getNorth(), true), lon: r(b.getEast(), true) };
      const key = `${min.lat},${min.lon},${max.lat},${max.lon}`;
      if (key === zonesFor) return latest.current.onZones(zonesAll.filter(inView));
      zonesAbort?.abort();
      const ctl = (zonesAbort = new AbortController());
      zonesIn(min, max, ctl.signal)
        .then((zones) => {
          zonesFor = key;
          zonesAll = zones;
          drawZones();
          latest.current.onZones(zones.filter(inView));
        })
        .catch(() => undefined);
    };

    m.on('load', () => {
      // The base map draws the stops OpenStreetMap knows; Paths draws those of the timetable instead.
      for (const id of ['pwt-stops', 'pwt-stop-labels']) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', 'none');
      m.addSource('routes', { type: 'geojson', data: routeFeatures([], null) });
      m.addSource('route-stops', { type: 'geojson', data: routeStopFeatures(undefined) });
      m.addSource('stops', { type: 'geojson', data: stopFeatures([]), promoteId: 'id' });
      m.addSource('zones', { type: 'geojson', data: zoneFeatures([], () => true, null) as GeoJSON.FeatureCollection });
      m.addSource('pickups', { type: 'geojson', data: pickupFeatures(null) });
      // On-demand zones under everything else: an outline, lightly filled; the open one stronger.
      const zoneInk = css('--ondemand') || '#0f766e';
      const sel: maplibregl.ExpressionSpecification = ['==', ['get', 'selected'], true];
      const area: maplibregl.ExpressionSpecification = ['==', ['geometry-type'], 'Polygon'];
      m.addLayer({ id: 'zones-fill', type: 'fill', source: 'zones', filter: area, paint: { 'fill-color': zoneInk, 'fill-opacity': ['case', sel, 0.16, 0.07] } });
      m.addLayer({ id: 'zones-line', type: 'line', source: 'zones', filter: area, paint: { 'line-color': zoneInk, 'line-width': ['case', sel, 3, 1.6], 'line-dasharray': [3, 2] } });
      m.addLayer({ id: 'zones-stop', type: 'circle', source: 'zones', filter: ['==', ['geometry-type'], 'Point'], minzoom: 9, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 1.8, 14, 4.5], 'circle-color': zoneInk, 'circle-opacity': ['case', sel, 0.9, 0.55] } });
      const active: maplibregl.ExpressionSpecification = ['==', ['get', 'active'], true];
      const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
      m.addLayer({ id: 'routes-other', type: 'line', source: 'routes', filter: ['!', active], layout: round, paint: { 'line-color': css('--map-stop'), 'line-width': 3, 'line-opacity': 0.5 } });
      // Wide and unseen: a thin line is hard to touch.
      m.addLayer({ id: 'routes-hit', type: 'line', source: 'routes', filter: ['!', active], layout: round, paint: { 'line-color': '#000', 'line-width': 18, 'line-opacity': 0 } });
      m.addLayer({ id: 'routes-casing', type: 'line', source: 'routes', filter: active, layout: round, paint: { 'line-color': '#ffffff', 'line-width': 8 } });
      m.addLayer({ id: 'routes-active', type: 'line', source: 'routes', filter: ['all', active, ['!', ['get', 'walk']], ['!', ['get', 'shuttle']]], layout: round, paint: { 'line-color': css('--accent'), 'line-width': 4.5 } });
      m.addLayer({ id: 'routes-active-walk', type: 'line', source: 'routes', filter: ['all', active, ['get', 'walk']], paint: { 'line-color': css('--accent'), 'line-width': 3.5, 'line-dasharray': [0.4, 1.5] } });
      m.addLayer({
        id: 'stops-dot',
        type: 'circle',
        source: 'stops',
        minzoom: STOPS_MIN_ZOOM,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 13, ['case', ['get', 'rail'], 4, 2.6], 16, ['case', ['get', 'rail'], 7, 5]],
          'circle-color': ['case', ['boolean', ['feature-state', 'hover'], false], css('--accent-tint-strong'), '#ffffff'],
          'circle-stroke-color': ['case', ['boolean', ['feature-state', 'hover'], false], css('--accent'), css('--map-stop-ink')],
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 13, 1.2, 16, 2],
        },
      });
      m.addLayer({
        id: 'stops-label',
        type: 'symbol',
        source: 'stops',
        minzoom: 14.5,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': 12.5,
          'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
          'text-radial-offset': 0.9,
          'text-justify': 'auto',
          'text-max-width': 10,
          'text-padding': 4,
          'symbol-sort-key': ['-', 1, ['get', 'importance']],
        },
        paint: { 'text-color': css('--map-stop-ink'), 'text-halo-color': '#fafaf8', 'text-halo-width': 2 },
      });
      m.addLayer({ id: 'routes-active-shuttle', type: 'line', source: 'routes', filter: ['all', active, ['get', 'shuttle']], layout: round, paint: { 'line-color': zoneInk, 'line-width': 5, 'line-dasharray': [0.2, 1.8] } });
      m.addLayer({
        id: 'pickups',
        type: 'circle',
        source: 'pickups',
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 4, 15, 7], 'circle-color': zoneInk, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 },
      });
      m.addLayer({
        id: 'pickups-label',
        type: 'symbol',
        source: 'pickups',
        minzoom: 11.5,
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-variable-anchor': ['left', 'right', 'top'], 'text-radial-offset': 0.9, 'text-max-width': 10 },
        paint: { 'text-color': zoneInk, 'text-halo-color': '#fafaf8', 'text-halo-width': 2 },
      });
      m.addLayer({
        id: 'route-stops',
        type: 'circle',
        source: 'route-stops',
        paint: {
          'circle-radius': ['case', ['get', 'end'], 5.5, 3],
          'circle-color': '#ffffff',
          'circle-stroke-color': css('--accent'),
          'circle-stroke-width': ['case', ['get', 'end'], 2.5, 1.5],
        },
      });
      ready.current = true;
      m.fire('paths:ready');
      loadStops();
      loadZones();
    });

    m.on('moveend', () => {
      loadStops();
      loadZones();
      const c = m.getCenter();
      latest.current.onView({ lat: c.lat, lon: c.lng });
    });

    const hits = (p: maplibregl.Point, layer: string): MapGeoJSONFeature[] =>
      m.getLayer(layer) ? m.queryRenderedFeatures([[p.x - HIT_PX, p.y - HIT_PX], [p.x + HIT_PX, p.y + HIT_PX]], { layers: [layer] }) : [];
    const nearest = (p: maplibregl.Point, fs: MapGeoJSONFeature[]) =>
      fs
        .map((f) => ({ f, d: m.project((f.geometry as GeoJSON.Point).coordinates as Coord).dist(p) }))
        .sort((a, b) => a.d - b.d)[0]?.f;

    m.on('click', (e) => {
      // A click on what lies over the map (the popup and its buttons, a pin) bubbles up to the map
      // too: it is not a touch on the map, or closing the popup would open it again where it was.
      if (e.originalEvent.target !== m.getCanvas()) return;
      const stop = nearest(e.point, hits(e.point, 'stops-dot'));
      if (stop) {
        const [lon, lat] = (stop.geometry as GeoJSON.Point).coordinates as Coord;
        const p = stop.properties as { id: string; name: string; modes: string; importance: number };
        latest.current.onPick({ at: { lat, lon }, stop: { stopId: p.id, name: p.name, lat, lon, modes: p.modes ? (p.modes.split(',') as MapStop['modes']) : [], importance: p.importance } });
        return;
      }
      const route = hits(e.point, 'routes-hit')[0];
      if (route) {
        latest.current.onRoute(String(route.properties.route));
        return;
      }
      latest.current.onPick({ at: { lat: e.lngLat.lat, lon: e.lngLat.lng } });
    });

    // What is under the pointer answers to it: a stop lights up, another connection comes forward.
    let hoverStop: string | null = null;
    let hoverRoute: string | null = null;
    m.on('mousemove', (e) => {
      const stop = nearest(e.point, hits(e.point, 'stops-dot'));
      const id = stop ? String(stop.id) : null;
      if (id !== hoverStop) {
        if (hoverStop) m.setFeatureState({ source: 'stops', id: hoverStop }, { hover: false });
        if (id) m.setFeatureState({ source: 'stops', id }, { hover: true });
        hoverStop = id;
      }
      const route = id ? null : (hits(e.point, 'routes-hit')[0]?.properties.route as string | undefined) ?? null;
      if (route !== hoverRoute) {
        hoverRoute = route;
        latest.current.onHoverRoute(route);
      }
      m.getCanvas().style.cursor = id || route ? 'pointer' : '';
    });

    const resize = new ResizeObserver(() => m.resize());
    resize.observe(el.current);
    return () => {
      resize.disconnect();
      stopsAbort?.abort();
      zonesAbort?.abort();
      ready.current = false;
      m.remove();
      map.current = null;
    };
  }, []);

  // The camera: one move per order, once the panel has taken its new size.
  const seq = props.camera?.seq;
  useEffect(() => {
    const cam = latest.current.camera;
    if (!cam) return;
    let cancelled = false;
    const move = (m: maplibregl.Map) => {
      if (cancelled) return;
      const box = m.getContainer().getBoundingClientRect();
      const pad = { ...latest.current.getPadding() };
      // A panel that leaves no room (a very small window) must not stop the map from moving.
      if (pad.left + pad.right > box.width - 120) pad.left = pad.right = 16;
      if (pad.top + pad.bottom > box.height - 120) pad.bottom = Math.max(16, box.height - 120 - pad.top);
      if (pad.top + pad.bottom > box.height - 120) pad.top = pad.bottom = 16;
      if (cam.to === 'bounds') {
        const b = boundsOf(cam.coords);
        if (b) m.fitBounds(b, { padding: pad, maxZoom: 16 });
        return;
      }
      const at: Coord = [cam.at.lon, cam.at.lat];
      if (cam.to === 'reveal') {
        const p = m.project(at);
        const inView = p.x > pad.left + 24 && p.x < box.width - pad.right - 24 && p.y > pad.top + 24 && p.y < box.height - pad.bottom - 24;
        if (inView) return;
      }
      m.fitBounds([at, at], { padding: pad, maxZoom: cam.to === 'point' ? cam.zoom : m.getZoom(), linear: cam.to === 'reveal' });
    };
    // Two frames on: the panel has been laid out for what the page now shows.
    const id = requestAnimationFrame(() => requestAnimationFrame(() => whenReady(move)));
    return () => {
      cancelled = true;
      cancelAnimationFrame(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq]);

  useEffect(() => {
    whenReady((m) => {
      (m.getSource('routes') as GeoJSONSource | undefined)?.setData(routeFeatures(props.routes, props.active));
      (m.getSource('route-stops') as GeoJSONSource | undefined)?.setData(routeStopFeatures(props.routes.find((r) => r.id === props.active)));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.routes, props.active]);

  // The zones: shown or not, the open one stronger with its pick-up points.
  useEffect(() => {
    whenReady((m) => {
      redrawZones.current();
      (m.getSource('pickups') as GeoJSONSource | undefined)?.setData(pickupFeatures(props.zone));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.zonesShown, props.zone]);

  // The pins: the place looked at, the two ends of a trip (which can be dragged), the traveller.
  const moved = (end: 'from' | 'to', at: LatLon) => latest.current.onMoveEnd(end, at);
  usePin(map, props.place, `marker-pin${props.place?.kind === 'stop' ? ' marker-stop' : ''}`);
  usePin(map, props.from, 'marker-from', (at) => moved('from', at));
  usePin(map, props.to, 'marker-pin marker-to', (at) => moved('to', at));
  usePin(map, props.me, 'marker-me');

  const popupAt = props.popup ? `${props.popup.at.lat},${props.popup.at.lon}` : '';
  useEffect(() => {
    const m = map.current;
    const at = latest.current.popup?.at;
    if (!m || !at || !popupEl.current) return;
    popupEl.current.className = 'map-popup';
    const mk = new maplibregl.Marker({ element: popupEl.current, anchor: 'bottom', offset: [0, -10] }).setLngLat([at.lon, at.lat]).addTo(m);
    return () => void mk.remove();
  }, [popupAt]);

  return (
    <>
      <div ref={el} className="map" role="region" aria-label={t('p.map.title')} />
      {props.popup && popupEl.current && createPortal(props.popup.node, popupEl.current)}
    </>
  );
}

/** One pin on the map, for as long as its place stands; `onDrag` makes it one that can be moved. */
function usePin(map: { current: maplibregl.Map | null }, p: LatLon | null, cls: string, onDrag?: (at: LatLon) => void): void {
  const drag = useRef(onDrag);
  drag.current = onDrag;
  const key = p ? `${p.lat},${p.lon}` : '';
  const draggable = !!onDrag;
  useEffect(() => {
    const m = map.current;
    if (!m || !p) return;
    const mk = new maplibregl.Marker({ element: marker(cls), anchor: cls.includes('marker-pin') ? 'bottom' : 'center', draggable }).setLngLat([p.lon, p.lat]).addTo(m);
    if (draggable)
      mk.on('dragend', () => {
        const at = mk.getLngLat();
        drag.current?.({ lat: at.lat, lon: at.lng });
      });
    return () => void mk.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, cls, draggable]);
}
