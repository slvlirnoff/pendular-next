/**
 * The widget's map: MapLibre, fetched from `library` the first time a map is shown, so that a
 * widget without a map stays a few kilobytes. On a Paths server it draws Paths' own map style;
 * with the sample timetable, a plain map of the sample's lines (no base map is fetched).
 */
import type { Settings } from './config.js';
import { DEMO_LINES, DEMO_STOPS } from './demo.js';
import type { Place, Trip, Zone } from './types.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type ML = any;

let loading: Promise<ML> | null = null;
function loadLibrary(url: string): Promise<ML> {
  const w = window as unknown as { maplibregl?: ML };
  if (w.maplibregl) return Promise.resolve(w.maplibregl);
  loading ??= new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = `${url}.js`;
    s.async = true;
    s.onload = () => (w.maplibregl ? ok(w.maplibregl) : fail(new Error('maplibre')));
    s.onerror = () => fail(new Error('maplibre'));
    document.head.appendChild(s);
  });
  return loading;
}

export interface MapHandle {
  setTrips(trips: Trip[], active: string | null): void;
  setEnds(from: Place | null, to: Place | null): void;
  setView(s: Settings, to: Place | null): void;
  setZonesVisible(on: boolean): void;
  setTheme(dark: boolean): void;
  resize(): void;
  destroy(): void;
}

interface Opts {
  library: string;
  demo: boolean;
  base: string;
  dark: boolean;
  zones: Zone[];
  showZones: boolean;
  zoneLabel: string;
}

const EMPTY = { type: 'FeatureCollection', features: [] as unknown[] };

function demoStyle(dark: boolean) {
  const c = dark ? { bg: '#14181d', water: '#1f3a4a', rail: '#59626d', stop: '#c8d0da' } : { bg: '#f1f2ee', water: '#c3d8e3', rail: '#9aa1a6', stop: '#38434d' };
  const reuss = [[8.48, 46.585], [8.503, 46.597], [8.569, 46.618], [8.594, 46.632], [8.597, 46.648], [8.587, 46.667], [8.62, 46.73], [8.65, 46.82]];
  return {
    version: 8,
    sources: {
      reuss: { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: reuss } } },
      lines: { type: 'geojson', data: { type: 'FeatureCollection', features: DEMO_LINES.map((l) => ({ type: 'Feature', properties: { name: l.name }, geometry: { type: 'LineString', coordinates: l.coords } })) } },
      stops: { type: 'geojson', data: { type: 'FeatureCollection', features: Object.values(DEMO_STOPS).map((s) => ({ type: 'Feature', properties: { name: s.name }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })) } },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': c.bg } },
      { id: 'reuss', type: 'line', source: 'reuss', paint: { 'line-color': c.water, 'line-width': 2.5 } },
      { id: 'lines', type: 'line', source: 'lines', paint: { 'line-color': c.rail, 'line-width': 2 } },
      { id: 'stops', type: 'circle', source: 'stops', paint: { 'circle-radius': 4, 'circle-color': dark ? '#1b2027' : '#ffffff', 'circle-stroke-color': c.stop, 'circle-stroke-width': 2 } },
    ],
  };
}

export async function createMap(holder: HTMLElement, root: ShadowRoot, o: Opts): Promise<MapHandle> {
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = `${o.library}.css`;
  holder.appendChild(css);
  void root;
  const ml = await loadLibrary(o.library);
  let dark = o.dark;
  const map = new ml.Map({
    container: holder,
    style: o.demo ? demoStyle(dark) : `${o.base}/map/pwt-light.json`,
    center: [8.2275, 46.8182],
    zoom: 7,
    attributionControl: { compact: true, customAttribution: o.demo ? 'Sample timetable' : '© OpenStreetMap contributors · opentransportdata.swiss' },
    cooperativeGestures: true,
  });
  map.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
  const markers: ML[] = [];
  const labels: ML[] = [];
  let trips: Trip[] = [];
  let active: string | null = null;
  let ends: [Place | null, Place | null] = [null, null];
  let zonesOn = o.showZones;
  let fitted = '';

  const accent = () => getComputedStyle(root.host).getPropertyValue('--p-accent').trim() || '#1d4ed8';
  const demand = () => getComputedStyle(root.host).getPropertyValue('--p-demand').trim() || '#0f766e';

  const addOwnLayers = () => {
    if (!map.getSource('zones')) {
      map.addSource('zones', { type: 'geojson', data: { type: 'FeatureCollection', features: o.zones.map((z) => ({ type: 'Feature', properties: { name: z.name }, geometry: { type: 'Polygon', coordinates: [z.polygon] } })) } });
      map.addLayer({ id: 'zones-fill', type: 'fill', source: 'zones', paint: { 'fill-color': demand(), 'fill-opacity': 0.1 } });
      map.addLayer({ id: 'zones-line', type: 'line', source: 'zones', paint: { 'line-color': demand(), 'line-width': 2, 'line-dasharray': [3, 2] } });
      map.addSource('route', { type: 'geojson', data: EMPTY });
      map.addLayer({ id: 'route-other', type: 'line', source: 'route', filter: ['!', ['get', 'active']], paint: { 'line-color': '#8a94a3', 'line-width': 3, 'line-opacity': 0.5 } });
      map.addLayer({ id: 'route-walk', type: 'line', source: 'route', filter: ['all', ['get', 'active'], ['==', ['get', 'mode'], 'walk']], paint: { 'line-color': '#636b78', 'line-width': 3, 'line-dasharray': [0.5, 1.5] }, layout: { 'line-cap': 'round' } });
      map.addLayer({ id: 'route-demand', type: 'line', source: 'route', filter: ['all', ['get', 'active'], ['==', ['get', 'mode'], 'ondemand']], paint: { 'line-color': demand(), 'line-width': 5, 'line-dasharray': [2, 1] } });
      map.addLayer({ id: 'route-ride', type: 'line', source: 'route', filter: ['all', ['get', 'active'], ['!', ['in', ['get', 'mode'], ['literal', ['walk', 'ondemand']]]]], paint: { 'line-color': accent(), 'line-width': 5 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
    }
    applyZones();
    drawRoute();
  };

  const applyZones = () => {
    for (const id of ['zones-fill', 'zones-line']) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', zonesOn ? 'visible' : 'none');
    for (const l of labels) l.remove();
    labels.length = 0;
    if (zonesOn)
      for (const z of o.zones) {
        const el = document.createElement('div');
        el.className = 'zlabel';
        el.textContent = z.name;
        el.title = `${o.zoneLabel} · ${z.operator} · ${z.hours}`;
        // At the zone's northernmost corner, inside it.
        const top = z.polygon.reduce((a, p) => (p[1] > a[1] ? p : a), z.polygon[0]!);
        labels.push(new ml.Marker({ element: el, anchor: 'top' }).setLngLat(top).addTo(map));
      }
    if (o.demo)
      for (const s of Object.values(DEMO_STOPS)) {
        const el = document.createElement('div');
        el.className = 'slabel';
        el.textContent = s.name;
        labels.push(new ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([s.lon, s.lat]).addTo(map));
      }
  };

  const drawRoute = () => {
    const src = map.getSource('route');
    if (!src) return;
    const features = trips.flatMap((t) =>
      t.legs.map((l) => ({
        type: 'Feature',
        properties: { active: t.id === active, mode: l.mode },
        geometry: { type: 'LineString', coordinates: l.geometry && l.geometry.length > 1 ? l.geometry : [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]] },
      })),
    );
    features.sort((a, b) => Number(a.properties.active) - Number(b.properties.active));
    src.setData({ type: 'FeatureCollection', features });
    map.setPaintProperty('route-ride', 'line-color', accent());
    const t = trips.find((x) => x.id === active);
    if (t && fitted !== t.id) {
      fitted = t.id;
      const pts = t.legs.flatMap((l) => (l.geometry && l.geometry.length > 1 ? l.geometry : [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]]));
      const lons = pts.map((p) => p[0]!);
      const lats = pts.map((p) => p[1]!);
      map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 48, maxZoom: 14, duration: 600 });
    }
  };

  const drawEnds = () => {
    for (const m of markers) m.remove();
    markers.length = 0;
    ends.forEach((p, i) => {
      if (!p) return;
      const el = document.createElement('div');
      el.className = `pin ${i === 0 ? 'o' : 'd'}`;
      el.title = p.name;
      markers.push(new ml.Marker({ element: el }).setLngLat([p.lon, p.lat]).addTo(map));
    });
  };

  // Station names only once the map is close enough for them not to overlap.
  const labelZoom = () => holder.classList.toggle('far', map.getZoom() < 9.5);
  map.on('zoom', labelZoom);
  labelZoom();
  map.on('load', addOwnLayers);
  map.on('styledata', () => {
    if (map.isStyleLoaded() && !map.getSource('zones')) addOwnLayers();
  });

  return {
    setTrips(next, act) {
      trips = next;
      active = act;
      if (map.isStyleLoaded()) drawRoute();
    },
    setEnds(from, to) {
      ends = [from, to];
      drawEnds();
    },
    setView(s, to) {
      const c = s.center.split(',').map(Number);
      if (c.length === 2 && c.every(Number.isFinite)) map.jumpTo({ center: [c[1], c[0]], zoom: s.zoom });
      else if (to) map.jumpTo({ center: [to.lon, to.lat], zoom: s.zoom });
      else map.jumpTo({ center: [8.2275, 46.8182], zoom: Math.min(s.zoom, 7) });
      fitted = '';
    },
    setZonesVisible(on) {
      zonesOn = on;
      if (map.isStyleLoaded()) applyZones();
    },
    setTheme(d) {
      if (d === dark || !o.demo) return;
      dark = d;
      map.setStyle(demoStyle(dark));
    },
    resize: () => requestAnimationFrame(() => map.resize()),
    destroy: () => map.remove(),
  };
}
