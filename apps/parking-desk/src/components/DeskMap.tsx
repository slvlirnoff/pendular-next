/**
 * Small MapLibre maps for the desk, in the PathWorks Tech map style the other apps use
 * (apps/web/public/map/pwt-light.json): car parks and sites (A4), and a pin to move (A6 fix queue).
 */
import { useEffect, useRef } from 'react';
import maplibregl, { type Map as MlMap, type Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LatLon } from '@pareto/parking';

const STYLE = `${import.meta.env.BASE_URL}map/pwt-light.json`;

function newMap(el: HTMLElement, center: LatLon, zoom: number): MlMap {
  const m = new maplibregl.Map({
    container: el,
    style: STYLE,
    center: [center.lon, center.lat],
    zoom,
    attributionControl: false,
    dragRotate: false,
    pitchWithRotate: false,
    maxPitch: 0,
  });
  m.touchZoomRotate.disableRotation();
  m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
  m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '© OpenStreetMap · OpenFreeMap' }), 'bottom-right');
  return m;
}

export interface MapPoint {
  id: string;
  location: LatLon;
  label: string;
  kind: 'site' | 'carPark';
}

/** Sites and car parks; a click on a car park picks it. */
export function CarParkMap({ points, selected, onPick, height = 320 }: { points: MapPoint[]; selected?: string | null; onPick?(id: string): void; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const pick = useRef(onPick);
  pick.current = onPick;

  useEffect(() => {
    if (!el.current || points.length === 0) return;
    const m = (map.current = newMap(el.current, points[0]!.location, 12));
    return () => {
      m.remove();
      map.current = null;
    };
    // The map is made once; markers follow the points below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [points.length > 0]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    for (const x of markers.current) x.remove();
    markers.current = points.map((p) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.className = `dk-marker dk-marker-${p.kind}${p.id === selected ? ' on' : ''}`;
      d.textContent = p.kind === 'carPark' ? 'P' : '';
      d.title = p.label;
      d.setAttribute('aria-label', p.label);
      if (p.kind === 'carPark') d.addEventListener('click', () => pick.current?.(p.id));
      return new maplibregl.Marker({ element: d }).setLngLat([p.location.lon, p.location.lat]).addTo(m);
    });
    if (points.length > 1) {
      const b = new maplibregl.LngLatBounds();
      for (const p of points) b.extend([p.location.lon, p.location.lat]);
      m.fitBounds(b, { padding: 48, maxZoom: 15, duration: 0 });
    }
  }, [points, selected]);

  return <div ref={el} className="dk-map" style={{ height }} role="region" aria-label="Map" />;
}

/** One draggable pin: where the desk says the home is. */
export function PinMap({ at, value, onMove, height = 260, was }: { at: LatLon; value?: LatLon | null; onMove(p: LatLon): void; height?: number; was?: LatLon | null }) {
  const el = useRef<HTMLDivElement>(null);
  const pin = useRef<Marker | null>(null);
  const move = useRef(onMove);
  move.current = onMove;
  // A picked address (keyboard) moves the pin too.
  useEffect(() => {
    if (value && pin.current) pin.current.setLngLat([value.lon, value.lat]);
  }, [value]);
  useEffect(() => {
    if (!el.current) return;
    const m = newMap(el.current, at, 14);
    // Run 5 C-01: the pin on record stays as a grey marker next to the new one; both in view.
    if (was) {
      new maplibregl.Marker({ color: '#9CA3AF' }).setLngLat([was.lon, was.lat]).addTo(m);
      if (was.lat !== at.lat || was.lon !== at.lon) m.fitBounds([[Math.min(was.lon, at.lon), Math.min(was.lat, at.lat)], [Math.max(was.lon, at.lon), Math.max(was.lat, at.lat)]], { padding: 50, maxZoom: 15, duration: 0 });
    }
    const marker = (pin.current = new maplibregl.Marker({ draggable: true, color: '#1D4ED8' }).setLngLat([at.lon, at.lat]).addTo(m));
    marker.on('dragend', () => {
      const p = marker.getLngLat();
      move.current({ lat: Number(p.lat.toFixed(6)), lon: Number(p.lng.toFixed(6)) });
    });
    m.on('click', (e) => {
      marker.setLngLat(e.lngLat);
      move.current({ lat: Number(e.lngLat.lat.toFixed(6)), lon: Number(e.lngLat.lng.toFixed(6)) });
    });
    return () => m.remove();
    // Made once per pin to fix; the parent keys it by employee.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <div ref={el} className="dk-map" style={{ height }} role="region" aria-label="Map" />;
}

/** F8 (A18): where business trips go, a circle per destination sized by trips, and the sites. */
export function DestinationMap({ sites, points, height = 260 }: { sites: { id: string; name: string; location: LatLon }[]; points: { label: string; location: LatLon; trips: number }[]; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const markers = useRef<Marker[]>([]);
  useEffect(() => {
    if (!el.current) return;
    const m = (map.current = newMap(el.current, sites[0]?.location ?? points[0]?.location ?? { lat: 46.52, lon: 6.63 }, 8));
    return () => {
      m.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    for (const x of markers.current) x.remove();
    const max = Math.max(1, ...points.map((p) => p.trips));
    markers.current = [
      ...points.map((p) => {
        const d = document.createElement('div');
        const size = Math.round(10 + 30 * Math.sqrt(p.trips / max));
        d.className = 'dk-dest';
        d.style.width = d.style.height = `${size}px`;
        d.title = `${p.label}: ${p.trips}`;
        d.setAttribute('aria-label', d.title);
        return new maplibregl.Marker({ element: d }).setLngLat([p.location.lon, p.location.lat]).addTo(m);
      }),
      ...sites.map((s) => {
        const d = document.createElement('div');
        d.className = 'dk-marker dk-marker-site';
        d.title = s.name;
        return new maplibregl.Marker({ element: d }).setLngLat([s.location.lon, s.location.lat]).addTo(m);
      }),
    ];
    const all = [...points.map((p) => p.location), ...sites.map((s) => s.location)];
    if (all.length > 1) {
      const b = new maplibregl.LngLatBounds();
      for (const p of all) b.extend([p.lon, p.lat]);
      m.fitBounds(b, { padding: 36, maxZoom: 12, duration: 0 });
    }
  }, [points, sites]);
  return <div ref={el} className="dk-map" style={{ height }} role="img" aria-label="Map" />;
}
