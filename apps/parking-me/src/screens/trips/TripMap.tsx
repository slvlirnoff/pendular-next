/**
 * F6: the map under the trip panel, as in Paths: the place and the start, and the connection picked
 * (rides in their colour, walks dashed). MapLibre in the PathWorks map style the other apps use.
 */
import { useEffect, useRef } from 'react';
import maplibregl, { type Map as MlMap, type GeoJSONSource } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LatLon } from '@pareto/parking';
import type { Trip } from '@pareto/paths/types';

const STYLE = `${import.meta.env.BASE_URL}map/pwt-light.json`;
const COLOR: Record<string, string> = { rail: '#eb0000', bus: '#2d327d', tram: '#2d327d', metro: '#2d327d', car: '#1d4ed8', ebike: '#43705d', bike: '#43705d', walk: '#636b78' };

type End = LatLon & { label: string };

function features(trip: Trip | null, from: End, to: End) {
  const lines = (trip?.legs ?? []).map((l) => ({
    type: 'Feature' as const,
    properties: { color: COLOR[l.mode] ?? '#2d327d', walk: l.mode === 'walk' ? 1 : 0 },
    geometry: { type: 'LineString' as const, coordinates: l.geometry?.length ? l.geometry : [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]] },
  }));
  const stops = (trip?.legs ?? []).filter((l) => l.line).flatMap((l) => [l.from, l.to]).map((s) => ({ type: 'Feature' as const, properties: { name: s.name }, geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] } }));
  const ends = [from, to].map((p, i) => ({ type: 'Feature' as const, properties: { end: i }, geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] } }));
  return { lines: { type: 'FeatureCollection' as const, features: lines }, points: { type: 'FeatureCollection' as const, features: [...stops, ...ends] } };
}

export function TripMap({ from, to, trip, height = 210 }: { from: End; to: End; trip: Trip | null; height?: number }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const ready = useRef(false);
  const data = useRef(features(trip, from, to));
  data.current = features(trip, from, to);

  const fit = (m: MlMap) => {
    const pts = [from, to, ...(trip?.legs ?? []).flatMap((l) => [l.from, l.to])];
    const b = new maplibregl.LngLatBounds();
    for (const p of pts) b.extend([p.lon, p.lat]);
    m.fitBounds(b, { padding: { top: 24, bottom: 40, left: 24, right: 24 }, duration: 0, maxZoom: 14 });
  };

  useEffect(() => {
    if (!el.current) return;
    let m: MlMap;
    try {
      m = map.current = new maplibregl.Map({ container: el.current, style: STYLE, center: [from.lon, from.lat], zoom: 9, attributionControl: false, dragRotate: false, pitchWithRotate: false, maxPitch: 0 });
    } catch {
      return; // No WebGL (an old phone, a headless browser): the panel works without the map.
    }
    m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: '© OpenStreetMap · OpenFreeMap' }), 'bottom-right');
    // style.load, not load: 'load' waits for the tiles, which may never come (offline, a blocked host).
    m.once('style.load', () => {
      m.resize();
      m.addSource('trip', { type: 'geojson', data: data.current.lines });
      m.addSource('pts', { type: 'geojson', data: data.current.points });
      m.addLayer({ id: 'trip-casing', type: 'line', source: 'trip', filter: ['==', ['get', 'walk'], 0], paint: { 'line-color': '#fff', 'line-width': 7 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
      m.addLayer({ id: 'trip-ride', type: 'line', source: 'trip', filter: ['==', ['get', 'walk'], 0], paint: { 'line-color': ['get', 'color'], 'line-width': 4 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
      m.addLayer({ id: 'trip-walk', type: 'line', source: 'trip', filter: ['==', ['get', 'walk'], 1], paint: { 'line-color': '#636b78', 'line-width': 3, 'line-dasharray': [1, 1.5] } });
      m.addLayer({ id: 'pts-stop', type: 'circle', source: 'pts', filter: ['has', 'name'], paint: { 'circle-radius': 4, 'circle-color': '#fff', 'circle-stroke-color': '#14171a', 'circle-stroke-width': 2 } });
      m.addLayer({ id: 'pts-end', type: 'circle', source: 'pts', filter: ['has', 'end'], paint: { 'circle-radius': 7, 'circle-color': ['case', ['==', ['get', 'end'], 0], '#14171a', '#1d4ed8'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } });
      ready.current = true;
      fit(m);
    });
    // The panel over the map can change the map's size after it is made: fit again then.
    const watch = new ResizeObserver(() => {
      if (!ready.current) return;
      m.resize();
      fit(m);
    });
    watch.observe(el.current);
    return () => {
      watch.disconnect();
      ready.current = false;
      m.remove();
      map.current = null;
    };
    // The map is made once; the connection shown follows below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready.current) return;
    (m.getSource('trip') as GeoJSONSource | undefined)?.setData(data.current.lines);
    (m.getSource('pts') as GeoJSONSource | undefined)?.setData(data.current.points);
    fit(m);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?.id, from.lat, to.lat]);

  return <div ref={el} className="tr-map" style={{ height }} aria-hidden="true" />;
}
