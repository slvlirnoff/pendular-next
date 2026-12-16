/**
 * AG2: the home pin on a small map. Read-only (where we placed you), or draggable to correct it.
 * swisstopo light base map (building outlines, house numbers; Q7), else the PathWorks style.
 */
import { useEffect, useRef } from 'react';
import maplibregl, { type Map as MlMap, type Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LatLon } from '@pareto/parking';
import { fallBackTo, SWISS_CREDIT, SWISS_HOUSE_STYLE } from '@pareto/parking-ui';

const STYLE = `${import.meta.env.BASE_URL}map/pwt-light.json`;

export function HomePin({ at, onMove, height = 200, label }: { at: LatLon; onMove?: (p: LatLon) => void; height?: number; label: string }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const pin = useRef<Marker | null>(null);
  const move = useRef(onMove);
  move.current = onMove;
  useEffect(() => {
    if (!el.current) return;
    const m = (map.current = new maplibregl.Map({ container: el.current, style: SWISS_HOUSE_STYLE, center: [at.lon, at.lat], zoom: 17, attributionControl: false, dragRotate: false, pitchWithRotate: false, maxPitch: 0 }));
    m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: SWISS_CREDIT }), 'bottom-right');
    // Q7: swisstopo map with house numbers; the PathWorks style when geo.admin.ch cannot be reached.
    fallBackTo(m, STYLE);
    // R4 (E-20): the credits start folded (the "i" button opens them), not over half the map.
    const fold = () => el.current?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
    fold();
    m.once('load', fold);
    const marker = (pin.current = new maplibregl.Marker({ draggable: !!move.current, color: '#1D4ED8' }).setLngLat([at.lon, at.lat]).addTo(m));
    if (move.current) {
      marker.on('dragend', () => {
        const p = marker.getLngLat();
        move.current?.({ lat: Number(p.lat.toFixed(6)), lon: Number(p.lng.toFixed(6)) });
      });
      m.on('click', (e) => {
        marker.setLngLat(e.lngLat);
        move.current?.({ lat: Number(e.lngLat.lat.toFixed(6)), lon: Number(e.lngLat.lng.toFixed(6)) });
      });
    }
    return () => m.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // A picked address moves the pin and the map.
  useEffect(() => {
    pin.current?.setLngLat([at.lon, at.lat]);
    map.current?.easeTo({ center: [at.lon, at.lat] });
  }, [at.lat, at.lon]);
  return <div ref={el} style={{ height, width: '100%', borderRadius: 10, border: '1px solid var(--border)', overflow: 'hidden', background: 'var(--bg-alt)' }} role="region" aria-label={label} />;
}
