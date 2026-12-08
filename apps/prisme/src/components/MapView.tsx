import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import maplibregl, { type GeoJSONSource, type Map as MlMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { wgs84ToLv95 } from '@pareto/reach/geo';
import { HectareLayer, type GridFrame } from '../lib/hectareLayer.js';
import type { ZoneShapes } from '../lib/zoneMap.js';

/** Switzerland, shown before a site is chosen. */
const SWITZERLAND: [[number, number], [number, number]] = [[5.85, 45.75], [10.6, 47.9]];

export interface ParkDot {
  index: number;
  lat: number;
  lon: number;
  /** People counted through it: decides its size. */
  people: number;
}

export interface OwnDot {
  lat: number;
  lon: number;
  /** "#rrggbb": the colour of the class of its hectare. */
  color: string;
}

export type Hover = { kind: 'cell'; x: number; y: number; cx: number; cy: number } | { kind: 'park'; index: number; cx: number; cy: number } | null;

/** A picture of the map as it is drawn: the hectares, the car parks, the reader's places and the site. */
export interface Shot {
  /** A JPEG as a data address, and its size in pixels. */
  url: string;
  w: number;
  h: number;
}

/** The size the map takes for the pictures of the report, in CSS pixels: the shape of their frame on the page. */
const PRINT = { w: 1020, h: 600 };

export interface MapHandle {
  /** Shows a place and marks it. */
  showSite(at: { lat: number; lon: number } | null, zoom?: number): void;
  /** Centres the place once the page has taken its new layout (the map changes size when the result appears). */
  recenter(at: { lat: number; lon: number }): void;
  resetHectares(frame: GridFrame): void;
  clearHectares(): void;
  addHectares(x: Uint16Array, y: Uint16Array, cls: Uint8Array, fade: boolean): void;
  setClasses(cls: Uint8Array): void;
  setPalette(colors: [number, number, number, number][]): void;
  /** The car parks of the layer shown; those `picked` are drawn full. */
  setParks(parks: ParkDot[], color: string, picked?: number[]): void;
  setOwn(dots: OwnDot[]): void;
  /**
   * Takes the shape of the pictures of the report, at twice the pixels, with everything that was
   * in view still in view; `false` gives the map back as it was.
   */
  printFrame(on: boolean): void;
  /** A picture of the map once it has drawn what it was last given; null without a map. */
  capture(): Promise<Shot | null>;
  /** The borders and names of the fare zones (lib/zoneMap.ts); null to take them away. */
  setZones(shapes: ZoneShapes | null): void;
}

interface Props {
  /** The hectare or the car park under the pointer (or touched); null when it leaves. */
  onHover: (h: Hover, frame: GridFrame | null) => void;
  /** A car park was clicked or touched (its index), or the map beside them (null). */
  onPick: (index: number | null) => void;
  label: string;
  /** The language of the page: the names of the base map in it, else as written on the spot. */
  lang: string;
  /** No result shown: the credit of the map goes under the zoom buttons, out of the way. */
  home: boolean;
}

/** How long the credit of the map stays open: OpenStreetMap's guidelines allow it to fold after five seconds. */
const CREDIT_MS = 5000;

const EMPTY = { type: 'FeatureCollection' as const, features: [] };

/**
 * The names of the base map in the language of the page ("Lac Léman"), else the name used on the
 * spot ("Neuchâtel", "Zürich"): the shared style (pwt-light.json) gives English names first.
 */
function nameLabels(m: MlMap, lang: string): void {
  const field = lang === 'en' ? ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']] : ['coalesce', ['get', `name:${lang}`], ['get', 'name']];
  for (const l of m.getStyle().layers ?? []) {
    if (l.type !== 'symbol' || l.id.startsWith('prisme-')) continue;
    const now = m.getLayoutProperty(l.id, 'text-field');
    if (now && JSON.stringify(now).includes('name')) m.setLayoutProperty(l.id, 'text-field', field);
  }
}

export const MapView = forwardRef<MapHandle, Props>(function MapView(props, ref) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const layer = useRef(new HectareLayer());
  const marker = useRef<maplibregl.Marker | null>(null);
  const frame = useRef<GridFrame | null>(null);
  /** The view before the map took the shape of the report's pictures. */
  const before = useRef<{ center: maplibregl.LngLat; zoom: number; ratio: number } | null>(null);
  const onHover = useRef(props.onHover);
  onHover.current = props.onHover;
  const creditTimer = useRef<number | undefined>(undefined);
  /** Opens the credit of the map for five seconds; then only its ⓘ is left. */
  const showCredit = (): void => {
    const c = el.current?.querySelector('.maplibregl-ctrl-attrib.maplibregl-compact');
    if (!c) return;
    c.classList.add('maplibregl-compact-show');
    window.clearTimeout(creditTimer.current);
    creditTimer.current = window.setTimeout(() => c.classList.remove('maplibregl-compact-show'), CREDIT_MS);
  };
  const lang = useRef(props.lang);
  lang.current = props.lang;
  const onPick = useRef(props.onPick);
  onPick.current = props.onPick;
  /** What was asked of the map before its style was there. */
  const pending = useRef<((m: MlMap) => void)[]>([]);
  const whenReady = (f: (m: MlMap) => void): void => {
    const m = map.current;
    if (m && m.getLayer(layer.current.id)) f(m);
    else pending.current.push(f);
  };

  useEffect(() => {
    if (!el.current) return;
    const m = (map.current = new maplibregl.Map({
      container: el.current,
      style: '/map/pwt-light.json',
      bounds: SWITZERLAND,
      // Beside the form, where the window is wide enough for both.
      fitBoundsOptions: { padding: { top: 24, bottom: 24, right: 24, left: window.innerWidth > 900 ? 440 : 24 } },
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
      maxZoom: 16,
    }));
    m.touchZoomRotate.disableRotation();
    // For the checks run in a browser while developing.
    if (import.meta.env.DEV) (window as unknown as { prismeMap?: MlMap }).prismeMap = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'FSO STATPOP, STATENT, commuters 2020 · opentransportdata.swiss' }), 'bottom-right');
    // As soon as the style is read: the hectares do not wait for the tiles.
    m.once('style.load', () => {
      // Under the roads and the names: they stay readable over the hectares.
      nameLabels(m, lang.current);
      const under = m.getLayer('tunnel_motorway_casing') ? 'tunnel_motorway_casing' : undefined;
      m.addLayer(layer.current, under);
      // The borders of the fare zones, over the hectares and under the roads; their names over all.
      m.addSource('prisme-zone-lines', { type: 'geojson', data: EMPTY });
      m.addLayer(
        {
          id: 'prisme-zone-lines',
          type: 'line',
          source: 'prisme-zone-lines',
          layout: { 'line-join': 'round' },
          paint: { 'line-color': '#1c1d1f', 'line-opacity': 0.85, 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 1, 10, 1.6, 13, 2.5] },
        },
        under,
      );
      m.addSource('prisme-zone-names', { type: 'geojson', data: EMPTY });
      m.addLayer({
        id: 'prisme-zone-names',
        type: 'symbol',
        source: 'prisme-zone-names',
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 7, 10, 11, 14],
          // The bigger zones first, when names would overlap.
          'symbol-sort-key': ['-', ['get', 'size']],
          'text-padding': 4,
        },
        paint: { 'text-color': '#1c1d1f', 'text-halo-color': 'rgba(255,255,255,0.9)', 'text-halo-width': 1.6 },
      });
      m.addSource('prisme-own', { type: 'geojson', data: EMPTY });
      m.addLayer({
        id: 'prisme-own',
        type: 'circle',
        source: 'prisme-own',
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 3, 13, 6], 'circle-color': ['get', 'color'], 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1.5 },
      });
      m.addSource('prisme-parks', { type: 'geojson', data: EMPTY });
      m.addLayer({
        id: 'prisme-parks',
        type: 'circle',
        source: 'prisme-parks',
        paint: { 'circle-radius': ['get', 'r'], 'circle-color': ['get', 'color'], 'circle-opacity': ['case', ['get', 'picked'], 0.6, 0.25], 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': ['case', ['get', 'picked'], 3.5, 2] },
      });
      for (const f of pending.current.splice(0)) f(m);
      showCredit();
    });

    // The car park under the pointer before the hectare under it.
    const at = (e: maplibregl.MapMouseEvent): void => {
      const { clientX: cx, clientY: cy } = e.originalEvent;
      const park = m.getLayer('prisme-parks') ? m.queryRenderedFeatures(e.point, { layers: ['prisme-parks'] })[0] : undefined;
      if (park) {
        m.getCanvas().style.cursor = 'pointer';
        onHover.current({ kind: 'park', index: Number(park.properties.index), cx, cy }, frame.current);
        return;
      }
      m.getCanvas().style.cursor = '';
      const f = frame.current;
      if (!f) return onHover.current(null, null);
      const { e: east, n: north } = wgs84ToLv95(e.lngLat.lat, e.lngLat.lng);
      onHover.current({ kind: 'cell', x: Math.floor((east - f.e0) / f.cellM), y: Math.floor((north - f.n0) / f.cellM), cx, cy }, f);
    };
    m.on('mousemove', at);
    m.on('click', (e) => {
      at(e);
      const park = m.getLayer('prisme-parks') ? m.queryRenderedFeatures(e.point, { layers: ['prisme-parks'] })[0] : undefined;
      onPick.current(park ? Number(park.properties.index) : null);
    });
    m.on('mouseout', () => onHover.current(null, frame.current));
    m.on('movestart', () => onHover.current(null, frame.current));
    const resize = new ResizeObserver(() => m.resize());
    resize.observe(el.current);
    return () => {
      window.clearTimeout(creditTimer.current);
      resize.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  // A result shown: its credit open again for a moment, now over the legend.
  useEffect(() => {
    if (!props.home) showCredit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.home]);

  // A change of language: the names of the map too (before its style is there, style.load does it).
  useEffect(() => {
    const m = map.current;
    if (m && m.getLayer(layer.current.id)) nameLabels(m, props.lang);
  }, [props.lang]);

  useImperativeHandle(ref, () => ({
    showSite(at, zoom) {
      marker.current?.remove();
      marker.current = null;
      const m = map.current;
      if (!m || !at) return;
      const pin = document.createElement('div');
      pin.className = 'site-pin';
      marker.current = new maplibregl.Marker({ element: pin }).setLngLat([at.lon, at.lat]).addTo(m);
      if (zoom !== undefined) m.easeTo({ center: [at.lon, at.lat], zoom, duration: 900 });
    },
    recenter(at) {
      const m = map.current;
      if (!m) return;
      // A move under way was aimed at the old size.
      m.stop();
      requestAnimationFrame(() => {
        m.resize();
        m.easeTo({ center: [at.lon, at.lat], duration: 400 });
      });
    },
    resetHectares(f) {
      frame.current = f;
      layer.current.reset(f);
    },
    clearHectares() {
      frame.current = null;
      layer.current.clear();
      // The borders and names of the fare zones go with the hectares they were drawn around.
      whenReady((m) => {
        (m.getSource('prisme-zone-lines') as GeoJSONSource).setData(EMPTY);
        (m.getSource('prisme-zone-names') as GeoJSONSource).setData(EMPTY);
      });
    },
    addHectares: (x, y, cls, fade) => layer.current.add(x, y, cls, fade),
    setClasses: (cls) => layer.current.setClasses(cls),
    setPalette: (colors) => layer.current.setPalette(colors),
    setParks(parks, color, picked = []) {
      whenReady((m) => {
        const max = Math.max(1, ...parks.map((p) => p.people));
        (m.getSource('prisme-parks') as GeoJSONSource).setData({
          type: 'FeatureCollection',
          features: parks.map((p) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
            // Area by people: a car park with four times the people is twice as wide.
            properties: { index: p.index, color, picked: picked.includes(p.index), r: 5 + 17 * Math.sqrt(p.people / max) },
          })),
        });
      });
    },
    printFrame(on) {
      const m = map.current;
      const box = el.current;
      if (!m || !box) return;
      if (on && !before.current) {
        const bounds = m.getBounds();
        before.current = { center: m.getCenter(), zoom: m.getZoom(), ratio: m.getPixelRatio() };
        m.stop();
        Object.assign(box.style, { inset: 'auto', top: '0', left: '0', width: `${PRINT.w}px`, height: `${PRINT.h}px` });
        m.setPixelRatio(2);
        m.resize();
        m.fitBounds(bounds, { animate: false, padding: 0 });
      } else if (!on && before.current) {
        const was = before.current;
        before.current = null;
        Object.assign(box.style, { inset: '', top: '', left: '', width: '', height: '' });
        m.setPixelRatio(was.ratio);
        m.resize();
        m.jumpTo({ center: was.center, zoom: was.zoom });
      }
    },
    capture() {
      const m = map.current;
      if (!m) return Promise.resolve(null);
      return new Promise((resolve) => {
        let taken = false;
        // The canvas is read in the frame it is drawn in: after it, the browser has let go of it.
        const grab = (): void => {
          m.once('render', () => {
            if (taken) return;
            taken = true;
            const c = m.getCanvas();
            const out = document.createElement('canvas');
            out.width = c.width;
            out.height = c.height;
            const g = out.getContext('2d');
            if (!g) return resolve(null);
            g.fillStyle = '#ffffff';
            g.fillRect(0, 0, out.width, out.height);
            g.drawImage(c, 0, 0);
            // The site is an element over the map, not in its drawing: drawn here the same.
            const at = marker.current?.getLngLat();
            if (at) {
              const k = c.width / Math.max(1, c.clientWidth);
              const p = m.project(at);
              g.beginPath();
              g.arc(p.x * k, p.y * k, 9 * k, 0, 2 * Math.PI);
              g.fillStyle = '#ffffff';
              g.shadowColor = 'rgba(20, 23, 26, 0.45)';
              g.shadowBlur = 5 * k;
              g.fill();
              g.shadowBlur = 0;
              g.beginPath();
              g.arc(p.x * k, p.y * k, 6 * k, 0, 2 * Math.PI);
              g.fillStyle = '#14171a';
              g.fill();
            }
            resolve({ url: out.toDataURL('image/jpeg', 0.9), w: out.width, h: out.height });
          });
          m.triggerRepaint();
        };
        // Idle: the tiles are there, and the car parks and places set a moment ago are drawn.
        m.once('idle', grab);
        m.triggerRepaint();
        // A map that never comes to rest (a tile that does not load) is taken as it is.
        window.setTimeout(() => {
          if (!taken) grab();
        }, 6000);
      });
    },
    setZones(shapes) {
      whenReady((m) => {
        (m.getSource('prisme-zone-lines') as GeoJSONSource).setData(shapes?.lines ?? EMPTY);
        (m.getSource('prisme-zone-names') as GeoJSONSource).setData(shapes?.names ?? EMPTY);
      });
    },
    setOwn(dots) {
      whenReady((m) => {
        (m.getSource('prisme-own') as GeoJSONSource).setData({
          type: 'FeatureCollection',
          features: dots.map((d) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [d.lon, d.lat] }, properties: { color: d.color } })),
        });
      });
    },
  }));

  return <div ref={el} className={props.home ? 'map is-home' : 'map'} role="application" aria-label={props.label} />;
});
