import type { DayKind, Direction } from '@pareto/reach/types';
import type { SetupValue } from '../components/Setup.js';
import { DEFAULT_WINDOW } from '../components/Setup.js';
import { isLang, type Lang } from '../i18n/index.js';
import type { Layer, View, Weight } from './stats.js';

/** The address holds the language (/en/), the analysis (site, direction, day, window) and the view. */
const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const LAYERS: Layer[] = ['time', 'ratio', 'rail', 'ride', 'car', 'bike'];

export function readLang(): Lang {
  const seg = location.pathname.slice(BASE.length).split('/')[1];
  if (isLang(seg)) return seg;
  return navigator.language.toLowerCase().startsWith('fr') ? 'fr' : 'en';
}

export function readSetup(): SetupValue {
  const q = new URLSearchParams(location.search);
  const dir: Direction = q.get('dir') === 'from' ? 'from' : 'to';
  const day = (['weekday', 'saturday', 'sunday'] as DayKind[]).find((d) => d === q.get('day')) ?? 'weekday';
  const [lat, lon] = (q.get('site') ?? '').split(',').map(Number);
  const site = Number.isFinite(lat) && Number.isFinite(lon) && q.get('site') ? { name: q.get('name') || `${lat!.toFixed(4)}, ${lon!.toFixed(4)}`, kind: 'point' as const, lat: lat!, lon: lon! } : null;
  const from = q.get('from') ?? '';
  const to = q.get('to') ?? '';
  return { site, dir, day, ...(HHMM.test(from) && HHMM.test(to) ? { from, to } : DEFAULT_WINDOW[dir]) };
}

export function readView(): { view: View; weight: Weight } {
  const q = new URLSearchParams(location.search);
  const d = Number(q.get('d'));
  const cap = Number(q.get('cap') ?? 3);
  const freq = Number(q.get('freq') ?? 0);
  const layer = LAYERS.find((l) => l === q.get('layer')) ?? 'time';
  const w = q.get('w');
  return {
    view: { D: d >= 15 && d <= 90 && d % 5 === 0 ? d : 45, cap: ([0, 1, 2, 3].includes(cap) ? cap : 3) as View['cap'], freq: ([0, 2, 4].includes(freq) ? freq : 0) as View['freq'], layer },
    weight: w === 'res' || w === 'jobs' ? w : 'wa',
  };
}

/** Writes the address without adding to the history: a link to what is shown. */
export function writeUrl(lang: Lang, setup: SetupValue | null, view?: View, weight?: Weight): void {
  const q = new URLSearchParams();
  if (setup?.site) {
    q.set('site', `${setup.site.lat.toFixed(5)},${setup.site.lon.toFixed(5)}`);
    q.set('name', setup.site.name);
    q.set('dir', setup.dir);
    q.set('day', setup.day);
    q.set('from', setup.from);
    q.set('to', setup.to);
    if (view) {
      if (view.D !== 45) q.set('d', String(view.D));
      if (view.cap !== 3) q.set('cap', String(view.cap));
      if (view.freq !== 0) q.set('freq', String(view.freq));
      if (view.layer !== 'time') q.set('layer', view.layer);
    }
    if (weight && weight !== 'wa' && weight !== 'own') q.set('w', weight);
  }
  const s = q.toString();
  history.replaceState(null, '', `${BASE}/${lang}/${s ? `?${s}` : ''}`);
}
