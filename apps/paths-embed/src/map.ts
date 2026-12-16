/**
 * The widget's map: MapLibre, fetched from `library` the first time a map is shown, so that a
 * widget without a map stays a few kilobytes. On a Paths server it draws Paths' own map style
 * (/map/pwt-light.json), turned to night colours for the dark theme; with the sample timetable,
 * a plain map of the sample's lines (no base map is fetched).
 */
import type { Settings } from './config.js';
import type { Place, Trip } from './types.js';

/* MapLibre is loaded at run time: its types are not bundled. */
type ML = any; // eslint-disable-line @typescript-eslint/no-explicit-any

let loading: Promise<{ ml: ML; url: string }> | null = null;
function loadOne(url: string): Promise<ML> {
  const w = window as unknown as { maplibregl?: ML };
  return new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = `${url}.js`;
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.onload = () => (w.maplibregl ? ok(w.maplibregl) : fail(new Error('maplibre')));
    s.onerror = () => {
      s.remove();
      fail(new Error('maplibre'));
    };
    document.head.appendChild(s);
  });
}
/** The first of `urls` that loads (without .js/.css): the Paths server's own copy, then a CDN. */
function loadLibrary(urls: string[]): Promise<{ ml: ML; url: string }> {
  loading ??= (async () => {
    for (const url of urls) {
      try {
        return { ml: await loadOne(url), url };
      } catch {
        /* the next one */
      }
    }
    loading = null;
    throw new Error('maplibre');
  })();
  return loading;
}

export interface MapHandle {
  setTrips(trips: Trip[], active: string | null): void;
  setEnds(from: Place | null, to: Place | null): void;
  setView(s: Settings, to: Place | null): void;
  setTheme(dark: boolean): void;
  resize(): void;
  destroy(): void;
}

interface Opts {
  /** Where MapLibre may come from, first choice first (without .js/.css). */
  libraries: string[];
  /** The sample timetable's lines and stops, when there is no server to draw a base map from. */
  sample: { lines: { coords: [number, number][] }[]; stops: { name: string; lat: number; lon: number }[] } | null;
  base: string;
  dark: boolean;
  attribution: string;
}

const EMPTY = { type: 'FeatureCollection', features: [] as unknown[] };

// --- Colours: the light style turned to night ------------------------------------------------------

function parseColor(s: string): [number, number, number, number] | null {
  let m = /^#([0-9a-f]{3,8})$/i.exec(s);
  if (m) {
    const h = m[1]!;
    const f = h.length <= 4 ? h.split('').map((c) => c + c).join('') : h;
    return [parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16), f.length === 8 ? parseInt(f.slice(6, 8), 16) / 255 : 1];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(s);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
  m = /^hsla?\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%(?:[\s,/]+([\d.]+))?\s*\)$/i.exec(s);
  if (m) {
    const [h, sat, l] = [Number(m[1]) / 360, Number(m[2]) / 100, Number(m[3]) / 100];
    const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
    const p = 2 * l - q;
    const ch = (t: number) => {
      const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
      return 255 * (u < 1 / 6 ? p + (q - p) * 6 * u : u < 1 / 2 ? q : u < 2 / 3 ? p + (q - p) * (2 / 3 - u) * 6 : p);
    };
    return [ch(h + 1 / 3), ch(h), ch(h - 1 / 3), m[4] === undefined ? 1 : Number(m[4])];
  }
  return null;
}

/** Light becomes dark and dark light, hues kept and quietened: land near black, labels near white. */
export function nightColor(s: string): string {
  const c = parseColor(s);
  if (!c) return s;
  const [r, g, b, a] = c;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const target = 0.08 + (1 - lum) * 0.78;
  const k = lum > 0.01 ? target / lum : 0;
  const mixed = [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v * k * 0.7 + target * 255 * 0.3))));
  return `rgba(${mixed[0]}, ${mixed[1]}, ${mixed[2]}, ${a})`;
}

function nightStyle(style: ML): ML {
  const walk = (v: unknown): unknown => (typeof v === 'string' ? nightColor(v) : Array.isArray(v) ? v.map(walk) : v);
  for (const l of style.layers ?? []) {
    if (!l.paint) continue;
    for (const k of Object.keys(l.paint)) if (/color$/.test(k)) l.paint[k] = walk(l.paint[k]);
    if (l.type === 'raster') l.paint['raster-opacity'] = 0.25;
  }
  return style;
}

function sampleStyle(dark: boolean, sample: NonNullable<Opts['sample']>) {
  const c = dark ? { bg: '#14181d', rail: '#59626d', stop: '#c8d0da', fill: '#1b2027' } : { bg: '#f1f2ee', rail: '#9aa1a6', stop: '#38434d', fill: '#ffffff' };
  return {
    version: 8,
    sources: {
      lines: { type: 'geojson', data: { type: 'FeatureCollection', features: sample.lines.map((l) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: l.coords } })) } },
      stops: { type: 'geojson', data: { type: 'FeatureCollection', features: sample.stops.map((s) => ({ type: 'Feature', properties: { name: s.name }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })) } },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': c.bg } },
      { id: 'lines', type: 'line', source: 'lines', paint: { 'line-color': c.rail, 'line-width': 2 } },
      { id: 'stops', type: 'circle', source: 'stops', paint: { 'circle-radius': 4, 'circle-color': c.fill, 'circle-stroke-color': c.stop, 'circle-stroke-width': 2 } },
    ],
  };
}

const styleCache = new Map<string, Promise<ML>>();
async function serverStyle(base: string, dark: boolean): Promise<ML> {
  const url = `${base}/map/pwt-light.json`;
  if (!styleCache.has(url)) styleCache.set(url, fetch(url, { credentials: 'omit' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error('style')))));
  const copy = structuredClone(await styleCache.get(url)!);
  return dark ? nightStyle(copy) : copy;
}

export async function createMap(holder: HTMLElement, root: ShadowRoot, o: Opts): Promise<MapHandle> {
  const { ml, url } = await loadLibrary(o.libraries);
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = `${url}.css`;
  holder.appendChild(css);
  let dark = o.dark;
  const style = async () => (o.sample ? sampleStyle(dark, o.sample) : serverStyle(o.base, dark).catch(() => sampleStyle(dark, { lines: [], stops: [] })));
  const map = new ml.Map({
    container: holder,
    style: await style(),
    center: [8.2275, 46.8182],
    zoom: 7,
    attributionControl: { compact: true, customAttribution: o.attribution },
    cooperativeGestures: true,
  });
  map.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right');
  const markers: ML[] = [];
  const labels: ML[] = [];
  let trips: Trip[] = [];
  let active: string | null = null;
  let ends: [Place | null, Place | null] = [null, null];
  let fitted = '';

  const accent = () => getComputedStyle(root.host).getPropertyValue('--p-accent').trim() || '#1d4ed8';
  const casing = () => (dark ? '#0b0d10' : '#ffffff');

  const addOwnLayers = () => {
    if (map.getSource('route')) return;
    map.addSource('route', { type: 'geojson', data: EMPTY });
    map.addLayer({ id: 'route-other', type: 'line', source: 'route', filter: ['!', ['get', 'active']], paint: { 'line-color': '#8a94a3', 'line-width': 3, 'line-opacity': 0.45 } });
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', filter: ['all', ['get', 'active'], ['!', ['get', 'street']]], paint: { 'line-color': casing(), 'line-width': 8 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
    map.addLayer({ id: 'route-walk', type: 'line', source: 'route', filter: ['all', ['get', 'active'], ['get', 'street']], paint: { 'line-color': dark ? '#a3acb9' : '#636b78', 'line-width': 3, 'line-dasharray': [0.5, 1.5] }, layout: { 'line-cap': 'round' } });
    map.addLayer({ id: 'route-ride', type: 'line', source: 'route', filter: ['all', ['get', 'active'], ['!', ['get', 'street']]], paint: { 'line-color': accent(), 'line-width': 5 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
    drawRoute();
  };

  const drawLabels = () => {
    for (const l of labels) l.remove();
    labels.length = 0;
    for (const s of o.sample?.stops ?? []) {
      const el = document.createElement('div');
      el.className = 'slabel';
      el.textContent = s.name;
      labels.push(new ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([s.lon, s.lat]).addTo(map));
    }
  };

  const coordsOf = (l: Trip['legs'][number]): [number, number][] => (l.geometry && l.geometry.length > 1 ? l.geometry : [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]]);
  const STREET = new Set(['walk', 'bike', 'ebike', 'sharedBike', 'car']);

  const drawRoute = () => {
    const src = map.getSource('route');
    if (!src) return;
    const features = trips.flatMap((t) => t.legs.map((l) => ({ type: 'Feature', properties: { active: t.id === active, street: STREET.has(l.mode) }, geometry: { type: 'LineString', coordinates: coordsOf(l) } })));
    features.sort((a, b) => Number(a.properties.active) - Number(b.properties.active));
    src.setData({ type: 'FeatureCollection', features });
    map.setPaintProperty('route-ride', 'line-color', accent());
    const t = trips.find((x) => x.id === active);
    if (t && fitted !== t.id) {
      fitted = t.id;
      const pts = t.legs.flatMap(coordsOf);
      const lons = pts.map((p) => p[0]);
      const lats = pts.map((p) => p[1]);
      map.fitBounds([[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]], { padding: 48, maxZoom: 15, duration: 600 });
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

  // The sample's station names only once the map is close enough for them not to overlap.
  const labelZoom = () => holder.classList.toggle('far', map.getZoom() < 9.5);
  map.on('zoom', labelZoom);
  labelZoom();
  map.on('load', () => {
    addOwnLayers();
    drawLabels();
  });
  // A new style (the theme changed) drops our layers: put them back.
  map.on('styledata', () => {
    if (map.isStyleLoaded()) addOwnLayers();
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
    async setTheme(d) {
      if (d === dark) return;
      dark = d;
      map.setStyle(await style());
    },
    resize: () => requestAnimationFrame(() => map.resize()),
    destroy: () => map.remove(),
  };
}
