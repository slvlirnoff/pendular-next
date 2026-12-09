import type { PathsPlace } from '@pareto/paths/types';
import type { T } from '../i18n/index.js';

/** What a place is called on the page: its name, or what it is when it has none. */
export const placeName = (p: PathsPlace, t: T): string => p.name || t('p.kind.point');

/** The line under the name: the town of an address, or the kind of place. */
export function placeDetail(p: PathsPlace, t: T): string {
  if (p.kind === 'point') return p.name ? t('p.kind.point') : `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;
  return [t(`p.kind.${p.kind}`), p.detail].filter(Boolean).join(' · ');
}

const ICON: Record<PathsPlace['kind'], string> = { stop: 'train-station-small', address: 'house-small', place: 'location-pin-small', point: 'location-pin-small' };

/** The pictogram of a place: for a stop, what calls there. */
export function placeIcon(p: PathsPlace): string {
  if (p.kind !== 'stop' || !p.modes?.length || p.modes.includes('rail')) return ICON[p.kind];
  if (p.modes.includes('bus')) return 'bus-small';
  if (p.modes.includes('tram')) return 'tram-small';
  if (p.modes.includes('boat')) return 'boat-profile-small';
  return ICON.stop;
}
