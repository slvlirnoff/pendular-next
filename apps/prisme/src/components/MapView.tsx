import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import maplibregl, { type GeoJSONSource, type Map as MlMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { wgs84ToLv95 } from '@pareto/reach/geo';
import { HectareLayer, type GridFrame } from '../lib/hectareLayer.js';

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
}

interface Props {
  /** The hectare or the car park under the pointer (or touched); null when it leaves. */
  onHover: (h: Hover, frame: GridFrame | null) => void;
  /** A car park was clicked or touched (its index), or the map beside them (null). */
  onPick: (index: number | null) => void;
  label: string;
}

const EMPTY = { type: 'FeatureCollection' as const, features: [] };

export const MapView = forwardRef<MapHandle, Props>(function MapView(props, ref) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const layer = useRef(new HectareLayer());
  const marker = useRef<maplibregl.Marker | null>(null);
  const frame = useRef<GridFrame | null>(null);
  const onHover = useRef(props.onHover);
  onHover.current = props.onHover;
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
      m.addLayer(layer.current, m.getLayer('tunnel_motorway_casing') ? 'tunnel_motorway_casing' : undefined);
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
      resize.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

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
    setOwn(dots) {
      whenReady((m) => {
        (m.getSource('prisme-own') as GeoJSONSource).setData({
          type: 'FeatureCollection',
          features: dots.map((d) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [d.lon, d.lat] }, properties: { color: d.color } })),
        });
      });
    },
  }));

  return <div ref={el} className="map" role="application" aria-label={props.label} />;
});
