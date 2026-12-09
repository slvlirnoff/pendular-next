import { FIELD_MAX_MIN, type DayKind, type Direction } from '@pareto/reach/types';
import type { SetupValue } from '../components/Setup.js';
import { DEFAULT_WINDOW } from '../components/Setup.js';
import { isLang, type Lang } from '../i18n/index.js';
import { DIMS, type Dim, type Layer, type Slices, type View, type Weight } from './stats.js';

/** The address holds the language (/en/), the analysis (site, direction, day, window) and the view. */
const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const LAYERS: Layer[] = ['best', 'time', 'zones', 'zones2', 'ratio', 'rail', 'ride', 'car', 'bike', 'ebike', 'walk'];
const WEIGHTS: Weight[] = ['wa', 'res', 'young', 'senior', 'commuters', 'jobs'];

/** What the page starts with: a good connection has at most one change and runs twice an hour. */
export const DEFAULT_VIEW: View = { D: 45, cap: 1, freq: 2, walk: 15, bike: 20, ebike: 30, bikeOn: false, ebikeOn: false, layer: 'best' };

export function readLang(): Lang {
  const seg = location.pathname.slice(BASE.length).split('/')[1];
  if (isLang(seg)) return seg;
  const own = navigator.language.toLowerCase().slice(0, 2);
  return isLang(own) ? own : 'en';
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
  const V = DEFAULT_VIEW;
  const cap = Number(q.get('cap') ?? V.cap);
  const freq = Number(q.get('freq') ?? V.freq);
  const layer = LAYERS.find((l) => l === q.get('layer')) ?? V.layer;
  // The ways counted on top of the usual ones: "bike,ebike".
  const ways = (q.get('ways') ?? '').split(',');
  /** Minutes of a slider: a multiple of 5 within its range. */
  const minutes = (name: string, max: number, fallback: number): number => {
    const v = Number(q.get(name));
    return v >= 5 && v <= max && v % 5 === 0 ? v : fallback;
  };
  return {
    view: {
      D: d >= 15 && d <= FIELD_MAX_MIN && d % 5 === 0 ? d : V.D,
      cap: ([0, 1, 2, 3].includes(cap) ? cap : V.cap) as View['cap'],
      freq: ([0, 2, 4].includes(freq) ? freq : V.freq) as View['freq'],
      walk: minutes('walk', 45, V.walk),
      bike: minutes('bike', 60, V.bike),
      ebike: minutes('ebike', 60, V.ebike),
      bikeOn: ways.includes('bike'),
      ebikeOn: ways.includes('ebike'),
      layer,
    },
    weight: WEIGHTS.find((x) => x === q.get('w')) ?? 'wa',
  };
}

/** The selection kept in the address: all but the car parks, whose numbers are those of one computation. */
const inUrl = (d: Dim): boolean => d !== 'railPark' && d !== 'ridePark';

/** "best.6.4_chg.0": per chart, the bars selected. */
export function readSlices(): Slices {
  const out: Slices = {};
  for (const part of (new URLSearchParams(location.search).get('sel') ?? '').split('_')) {
    const [name, ...values] = part.split('.');
    const dim = DIMS.find((d) => d === name);
    const list = [...new Set(values.map(Number))].filter((x) => Number.isInteger(x) && x >= 0 && x < 20);
    if (dim && inUrl(dim) && list.length > 0) out[dim] = list;
  }
  return out;
}

/** Writes the address without adding to the history: a link to what is shown. */
export function writeUrl(lang: Lang, setup: SetupValue | null, view?: View, weight?: Weight, slices: Slices = {}): void {
  const q = new URLSearchParams();
  if (setup?.site) {
    q.set('site', `${setup.site.lat.toFixed(5)},${setup.site.lon.toFixed(5)}`);
    q.set('name', setup.site.name);
    q.set('dir', setup.dir);
    q.set('day', setup.day);
    q.set('from', setup.from);
    q.set('to', setup.to);
    if (view) {
      const V = DEFAULT_VIEW;
      if (view.D !== V.D) q.set('d', String(view.D));
      if (view.cap !== V.cap) q.set('cap', String(view.cap));
      if (view.freq !== V.freq) q.set('freq', String(view.freq));
      if (view.walk !== V.walk) q.set('walk', String(view.walk));
      if (view.bike !== V.bike) q.set('bike', String(view.bike));
      if (view.ebike !== V.ebike) q.set('ebike', String(view.ebike));
      if (view.bikeOn || view.ebikeOn) q.set('ways', [view.bikeOn ? 'bike' : '', view.ebikeOn ? 'ebike' : ''].filter(Boolean).join(','));
      if (view.layer !== V.layer) q.set('layer', view.layer);
      const sel = (Object.keys(slices) as Dim[]).filter((d) => inUrl(d) && (slices[d]?.length ?? 0) > 0).map((d) => `${d}.${slices[d]!.join('.')}`);
      if (sel.length > 0) q.set('sel', sel.join('_'));
    }
    if (weight && weight !== 'wa' && weight !== 'own') q.set('w', weight);
  }
  const s = q.toString();
  history.replaceState(null, '', `${BASE}/${lang}/${s ? `?${s}` : ''}`);
}
