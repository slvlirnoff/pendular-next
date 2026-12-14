/**
 * The A9 map: MapLibre with the PathWorks base map, Prism's hectares for the site drawn by the
 * hectare layer (copied from Prism into @pareto/parking-ui/map), and the homes of the staff grouped
 * in cells (groups under the privacy threshold never reach the browser), coloured by segment and
 * faded when outside the selected finder. Groups are drawn as dots sized by their people.
 */
import { useEffect, useRef, useState } from 'react';
import maplibregl, { type GeoJSONSource, type Map as MlMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { FinderId, LatLon, Segment } from '@pareto/parking';
import type { HectaresFile } from '@pareto/parking/fixtures';
import type { FindingId, InsightsView } from '@pareto/parking/contract';
import { HectareLayer } from '@pareto/parking-ui/map';
import { useRt } from './i18n.js';
import { BLUE_RAMP, hectareClasses, SEGMENT_COLOR, type PrismLayer } from './model.js';

const hex = (h: string, a: number): [number, number, number, number] => {
  const n = parseInt(h.slice(1), 16);
  return [(((n >> 16) & 255) / 255) * a, (((n >> 8) & 255) / 255) * a, ((n & 255) / 255) * a, a];
};
/** Light to dark blue, see-through so the homes and names stay readable. */
const PALETTE: [number, number, number, number][] = [[0, 0, 0, 0], ...[1, 2, 3, 4, 5].map((s) => hex(BLUE_RAMP[s]!, 0.5))];

const dominant = (c: InsightsView['cells'][number]): Segment => (Object.entries(c.bySegment) as [Segment, number][]).reduce((a, b) => (b[1] > a[1] ? b : a))[0];

interface Props {
  site: { name: string; location: LatLon };
  cells: InsightsView['cells'];
  finder: FinderId | null;
  /** Insights review (14 Dec): a finding picked instead of a finder; its people lead the dots. */
  finding?: FindingId | null;
  /** The selected finder's name, for the dot's tooltip. */
  finderName?: string;
  hectares: HectaresFile | null;
  layer: PrismLayer;
}

export function InsightsMap({ site, cells, finder: finderId, finding = null, finderName = '', hectares, layer }: Props) {
  // A finding's counts sit in byFinding, a finder's in byFinder: one key and one lookup for the dots.
  const finder: string | null = finding ?? finderId;
  const countsOf = (c: InsightsView['cells'][number]): Record<string, number> | undefined => (finding ? c.byFinding : c.byFinder) as Record<string, number> | undefined;
  const { t } = useRt();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const hl = useRef(new HectareLayer());
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const tr = useRef(t);
  tr.current = t;

  useEffect(() => {
    if (!el.current) return;
    let m: MlMap;
    try {
      m = new maplibregl.Map({
        container: el.current,
        style: `${import.meta.env.BASE_URL}map/pwt-light.json`,
        center: [site.location.lon, site.location.lat],
        zoom: 9.6,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        maxPitch: 0,
        maxZoom: 14,
      });
    } catch {
      setFailed(true);
      return;
    }
    map.current = m;
    if (import.meta.env.DEV) (window as unknown as { insightsMap?: MlMap }).insightsMap = m;
    m.touchZoomRotate.disableRotation();
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'bottom-right');
    m.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'Prism · FSO STATPOP · opentransportdata.swiss' }), 'bottom-right');
    m.on('error', (e) => console.warn('[insights map]', e.error?.message));
    m.once('style.load', () => {
      const under = m.getLayer('tunnel_motorway_casing') ? 'tunnel_motorway_casing' : undefined;
      m.addLayer(hl.current, under);
      hl.current.setPalette(PALETTE);
      m.addSource('homes', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      // One dot per group of homes, its area in proportion to the people in it (the group stays a group: no exact home is shown).
      m.addLayer({
        id: 'homes',
        type: 'circle',
        source: 'homes',
        paint: {
          'circle-color': ['get', 'color'],
          'circle-opacity': ['get', 'op'],
          // A floor keeps a group of one readable when zoomed out (Cyprien, 10 Dec: Park and Rail dots far out were specks).
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            8, ['max', 4, ['*', 1.6, ['sqrt', ['get', 'n']]]],
            11, ['max', 5, ['*', 2.4, ['sqrt', ['get', 'n']]]],
            14, ['max', 6, ['*', 4, ['sqrt', ['get', 'n']]]],
          ],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 8, 1, 11, 1.5],
          'circle-stroke-opacity': ['get', 'op'],
        },
      });
      m.addSource('parks', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      m.addLayer({ id: 'parks', type: 'circle', source: 'parks', paint: { 'circle-radius': 5, 'circle-color': '#ffffff', 'circle-stroke-color': '#14171a', 'circle-stroke-width': 2 } });
      const sitePoint = { type: 'Feature' as const, properties: { name: site.name }, geometry: { type: 'Point' as const, coordinates: [site.location.lon, site.location.lat] } };
      // Two sources: the dot does not wait for the name's font.
      m.addSource('site-dot', { type: 'geojson', data: sitePoint });
      m.addSource('site', { type: 'geojson', data: sitePoint });
      m.addLayer({ id: 'site', type: 'circle', source: 'site-dot', paint: { 'circle-radius': 8, 'circle-color': '#14171a', 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
      m.addLayer({
        id: 'site-name',
        type: 'symbol',
        source: 'site',
        layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-offset': [0, -1.4] },
        paint: { 'text-color': '#14171a', 'text-halo-color': '#fff', 'text-halo-width': 1.6 },
      });
      const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: 'rp-popup', offset: 8 });
      m.on('mousemove', 'homes', (e) => {
        const p = e.features?.[0]?.properties as { tip?: string } | undefined;
        if (!p?.tip) return;
        m.getCanvas().style.cursor = 'default';
        popup.setLngLat(e.lngLat).setHTML(p.tip).addTo(m);
      });
      m.on('mouseleave', 'homes', () => popup.remove());
      m.on('mousemove', 'parks', (e) => {
        const p = e.features?.[0]?.properties as { name?: string } | undefined;
        if (p?.name) popup.setLngLat(e.lngLat).setText(p.name).addTo(m);
      });
      m.on('mouseleave', 'parks', () => popup.remove());
      setReady(true);
    });
    return () => {
      m.remove();
      map.current = null;
      setReady(false);
    };
    // The map is made once per site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [site.location.lat, site.location.lon]);

  // Homes: one dot per group of the API (about 1 km, or sizeM from the insights compute), sized by its people.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    const features = [...cells]
      .sort((a, b) => b.people - a.people)
      .map((c) => {
        const seg = dominant(c);
        const inF = finder ? (countsOf(c)?.[finder] ?? 0) : c.people;
        const shown = !finder || !countsOf(c) || inF > 0;
        const segments = `<div>${(Object.keys(SEGMENT_COLOR) as Segment[]).map((s) => `${esc(tr.current(`r.seg.${s}`))} ${c.bySegment[s]}`).join(' · ')}</div>`;
        // Inside a finder the finder's verdict leads: the group's main segment ("Good PT") is about
        // everyone in the square and read as the verdict on the dot (Cyprien, 10 Dec).
        const tip =
          finder && countsOf(c)
            ? `<b>${esc(tr.current('r.ins.cellFinder', { n: inF, people: c.people, finder: finderName }))}</b>` +
              `<div>${esc(tr.current('r.ins.cellAll', { permits: c.permits }))}</div>` +
              segments
            : `<b>${esc(tr.current('r.ins.cell', { people: c.people, seg: tr.current(`r.seg.${seg}`), permits: c.permits }))}</b>` + segments;
        return {
          type: 'Feature' as const,
          // Inside a finder the dot counts the finder's people; outside, it stays the group's size, faded.
          properties: { color: SEGMENT_COLOR[seg], op: shown ? 0.9 : 0.15, n: shown && finder && countsOf(c) ? inF : c.people, tip },
          geometry: { type: 'Point' as const, coordinates: [c.lon, c.lat] },
        };
      });
    (m.getSource('homes') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
  }, [ready, cells, finder, finding, finderName]);

  // Prism's hectares for the chosen layer, and the P+Rail car parks with it.
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const layerH = hl.current;
    if (!hectares || layer === 'none') {
      layerH.clear();
    } else {
      const e0 = Math.min(...hectares.e) - hectares.cellM / 2;
      const n0 = Math.min(...hectares.n) - hectares.cellM / 2;
      const x = Uint16Array.from(hectares.e, (e) => Math.round((e - e0 - hectares.cellM / 2) / hectares.cellM));
      const y = Uint16Array.from(hectares.n, (n) => Math.round((n - n0 - hectares.cellM / 2) / hectares.cellM));
      layerH.reset({ e0, n0, cellM: hectares.cellM, lat: site.location.lat, lon: site.location.lon });
      layerH.add(x, y, hectareClasses(hectares, layer), true);
    }
    const parks = hectares && (layer === 'parkRail' || layer === 'none') ? hectares.parks : [];
    (m.getSource('parks') as GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: parks.map((p) => ({ type: 'Feature', properties: { name: `${p.name}${p.savesMin ? ` · −${p.savesMin} min` : ''}` }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })),
    });
  }, [ready, hectares, layer, site.location.lat, site.location.lon]);

  if (failed) return <p className="pd-banner">{t('r.ins.mapUnavailable')}</p>;
  return <div ref={el} className="rp-map" role="img" aria-label={t('r.ins.mapAll')} />;
}
