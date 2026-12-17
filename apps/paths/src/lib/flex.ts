import { useEffect, useState } from 'react';
import type { LatLon } from '@pareto/engine/types';
import type { FlexBooking, FlexHours, FlexZone, FlexZoneSummary, Trip, TripLeg, TripOptions } from '@pareto/paths/types';
import { groupFare } from '@pareto/paths/fares';
import type { T } from '../i18n/index.js';
import { zone as askZone } from './api.js';

/** The shuttles of a trip. */
export const shuttlesOf = (trip: Pick<Trip, 'legs'>): TripLeg[] => trip.legs.filter((l) => l.mode === 'onDemand');

/**
 * The wait for a shuttle that follows a train or a bus: from the arrival of the ride before it
 * (the walk to the pick-up included) to the shuttle's departure. Null without one, or under 2 min.
 */
export function shuttleWait(trip: Pick<Trip, 'legs'>): { min: number; place: string } | null {
  const k = trip.legs.findIndex((l) => l.mode === 'onDemand');
  if (k <= 0) return null;
  const before = trip.legs.slice(0, k).reverse();
  const ride = before.find((l) => l.mode !== 'walk');
  if (!ride) return null;
  const walk = before.filter((l, i) => i < before.indexOf(ride) && l.mode === 'walk').reduce((s, l) => s + l.durationMin, 0);
  const min = Math.round((new Date(trip.legs[k]!.departure).getTime() - new Date(ride.arrival).getTime()) / 60_000) - walk;
  return min >= 2 ? { min, place: trip.legs[k]!.from.name || ride.to.name } : null;
}

/**
 * The margin of a shuttle to a train or a bus: from its planned arrival to the departure of the
 * ride after it (the walk included), and that ride's line. Null when no ride follows.
 */
export function shuttleMargin(trip: Pick<Trip, 'legs'>): { min: number; line?: string } | null {
  const k = trip.legs.findIndex((l) => l.mode === 'onDemand');
  if (k < 0 || trip.legs.slice(0, k).some((l) => l.mode !== 'walk')) return null;
  const next = trip.legs.slice(k + 1).find((l) => l.mode !== 'walk');
  if (!next) return null;
  const min = Math.round((new Date(next.departure).getTime() - new Date(trip.legs[k]!.arrival).getTime()) / 60_000);
  return { min, ...(next.line?.name ? { line: next.line.name } : {}) };
}

/** More people than a shuttle van is sure to seat, where its size is not known. */
export const LARGE_GROUP = 6;

/** A shuttle of the trip has no seat for the group at its planned pick-up (the operator said so). */
export const fullShuttle = (trip: Pick<Trip, 'legs'>): TripLeg | undefined => trip.legs.find((l) => l.mode === 'onDemand' && l.onDemand?.seats?.status === 'full');
export const groupSize = (g: Group) => g.adults + g.children.length;

/** "2 adults, 2 children", or '' for one person. */
export function groupLabel(g: Group, t: T): string {
  if (groupSize(g) <= 1) return '';
  return [t('p.fare.adults', { n: g.adults }), g.children.length ? t('p.fare.children', { n: g.children.length }) : ''].filter(Boolean).join(', ');
}

/** Who travels, for the prices: one adult unless the options say otherwise. */
export type Group = Pick<TripOptions, 'adults' | 'children'>;
export const ONE: Group = { adults: 1, children: [] };

/** What the shuttles of a trip cost the group, when every one has a price; null when one has none. */
export function shuttleFare(trip: Pick<Trip, 'legs'>, group: Group = ONE): number | null {
  const s = shuttlesOf(trip);
  if (!s.length || s.some((l) => !l.onDemand?.fare)) return null;
  return s.reduce((sum, l) => sum + groupFare(l.onDemand!.fare!, group.adults, group.children), 0);
}

/** 30 → "30 min", 180 → "3 h", 20160 → "14 days". */
export function noticeLabel(min: number, t: T): string {
  if (min < 120) return `${min} min`;
  if (min < 2 * 1440 && min % 1440 !== 0) return `${Math.round(min / 60)} h`;
  return t('p.od.days', { n: Math.round(min / 1440) });
}

/** How far ahead a ride is booked: "30 min to 14 days ahead". */
export function aheadLabel(b: FlexBooking, t: T): string {
  if (b.maxNoticeMin) return t('p.od.ahead', { min: noticeLabel(b.minNoticeMin, t), max: noticeLabel(b.maxNoticeMin, t) });
  if (b.minNoticeMin > 0) return t('p.od.aheadMin', { min: noticeLabel(b.minNoticeMin, t) });
  return t('p.od.anytime');
}

/** "06:00" of a feed time, "25:00" read as "01:00". */
const clock = (hm: string) => {
  const [h, m] = hm.split(':').map(Number) as [number, number];
  return `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

/** "Mon–Thu, Sun", "Every day", "Sat": the days of a week mask "1111001". */
export function daysLabel(days: string, t: T): string {
  if (days === '1111111') return t('p.days.all');
  const on = [...days].map((c) => c === '1');
  const runs: [number, number][] = [];
  for (let i = 0; i < 7; i++) {
    if (!on[i]) continue;
    const last = runs[runs.length - 1];
    if (last && last[1] === i - 1) last[1] = i;
    else runs.push([i, i]);
  }
  const name = (i: number) => t(`p.days.${i}` as Parameters<T>[0]);
  return runs.map(([a, b]) => (a === b ? name(a) : b === a + 1 ? `${name(a)}, ${name(b)}` : `${name(a)}–${name(b)}`)).join(', ');
}

/** The hours of a zone, one line per set of days: "Mon–Thu, Sun 06:00–01:00". */
export const hoursLines = (hours: FlexHours[], t: T): string[] => hours.map((h) => `${daysLabel(h.days, t)} ${clock(h.start)}–${clock(h.end)}`);

export type ZoneState = { status: 'loading' | 'error' } | { status: 'ready'; zone: FlexZone };

export function useZone(id: string | null, lang: string): ZoneState {
  const [state, setState] = useState<ZoneState>({ status: 'loading' });
  useEffect(() => {
    if (!id) return;
    const ctl = new AbortController();
    setState({ status: 'loading' });
    askZone(id, lang, ctl.signal)
      .then((zone) => setState({ status: 'ready', zone }))
      .catch((e: unknown) => (e as Error).name !== 'AbortError' && setState({ status: 'error' }));
    return () => ctl.abort();
  }, [id, lang]);
  return state;
}

function inRing(p: LatLon, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > p.lat !== yj > p.lat && p.lon < ((xj - xi) * (p.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The zones of an outline that a point is in (zones of stops: within 150 m of one of them). */
export function zonesAt(p: LatLon, zones: FlexZoneSummary[]): FlexZoneSummary[] {
  return zones.filter((z) => {
    if (z.area) {
      const polys = (z.area.type === 'Polygon' ? [z.area.coordinates] : z.area.coordinates) as number[][][][];
      return polys.some(([outer, ...holes]) => !!outer && inRing(p, outer) && !holes.some((h) => inRing(p, h)));
    }
    const m = 150 / 111_320;
    return (z.stops ?? []).some((s) => Math.abs(s.lat - p.lat) < m && Math.abs(s.lon - p.lon) < m / Math.cos((p.lat * Math.PI) / 180));
  });
}

/** The zones as the map draws them: outlines, and the stops of zones of stops. */
type Feature = { type: 'Feature'; properties: Record<string, string | boolean>; geometry: { type: string; coordinates: unknown } };
export function zoneFeatures(zones: FlexZoneSummary[], shown: (id: string) => boolean, selected: string | null): { type: 'FeatureCollection'; features: Feature[] } {
  const features: Feature[] = [];
  for (const z of zones) {
    if (!shown(z.id)) continue;
    const properties = { id: z.id, name: z.name, selected: z.id === selected };
    if (z.area) features.push({ type: 'Feature', properties, geometry: z.area });
    for (const s of z.stops ?? []) features.push({ type: 'Feature', properties: { ...properties, stop: s.name }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } });
  }
  return { type: 'FeatureCollection' as const, features };
}

/** The pick-up points of the zone open on the page. */
export function pickupFeatures(z: FlexZone | null) {
  return {
    type: 'FeatureCollection' as const,
    features: (z?.kind === 'area' ? z.pickups : []).map((p) => ({ type: 'Feature' as const, properties: { name: p.name, id: p.id }, geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] } })),
  };
}
