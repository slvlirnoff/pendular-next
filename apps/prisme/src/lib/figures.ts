import { low, type Key, type T } from '../i18n/index.js';
import type { Field } from '@pareto/reach/types';
import { DIMS, WAYS, ZONES_MORE, type Dim, type Slices, type View } from './stats.js';
import { parkName } from '@pareto/reach/figures';

/** The figures behind the charts moved to @pareto/reach (shared with the parking report); the selection words stay here. */
export * from '@pareto/reach/figures';

/** What the selection of a chart says: "30 to 40 minutes", "Direct, 1", "Yvonand, Moudon". */
export function sliceText(dim: Dim, values: number[], t: T, field: Field): string {
  const v = [...values].sort((a, b) => a - b);
  const list = (name: (x: number) => string): string => v.map(name).join(', ');
  if (dim === 'best') return list((x) => t(`best.${WAYS[x] ?? 'car'}`));
  // Outside the network (0) last.
  if (dim === 'zones' || dim === 'zones2') {
    const network = (dim === 'zones' ? field.meta.zones : field.meta.zones2)?.label ?? '';
    return [...v.filter((x) => x > 0), ...v.filter((x) => x === 0)].map((x) => (x === 0 ? t('zone.out', { network }) : x === ZONES_MORE ? t('zones.more', { n: x }) : String(x))).join(', ');
  }
  if (dim === 'dur') {
    // Steps of 5 minutes, those that touch as one range.
    const runs: [number, number][] = [];
    for (const x of v) {
      const last = runs.at(-1);
      if (last && last[1] === x) last[1] = x + 1;
      else runs.push([x, x + 1]);
    }
    return runs.map(([a, b]) => t('range', { a: a * 5, b: b * 5 })).join(', ');
  }
  if (dim === 'ratio') return list((x) => t(`ratio.${x}` as Key));
  if (dim === 'chg') return list((x) => t(`chg.${x}` as Key));
  if (dim === 'frq') return list((x) => t(`frq.${x}` as Key));
  if (dim === 'railCls' || dim === 'rideCls') return list((x) => t(x === 0 ? 'gain.car' : 'gain.pt'));
  return list((x) => parkName((dim === 'railPark' ? field.railParks : field.rideParks)[x]?.name ?? ''));
}

/** The selection as lines: the chart it was made in, and what is selected there. */
export function sliceLines(slices: Slices, t: T, field: Field): { name: string; text: string }[] {
  return DIMS.filter((d) => (slices[d]?.length ?? 0) > 0).map((d) => ({
    // With two fare networks, a line about zones says which.
    name: field.meta.zones2 && (d === 'zones' || d === 'zones2') ? `${t('slice.zones')} ${(d === 'zones' ? field.meta.zones : field.meta.zones2)?.label ?? ''}` : t(`slice.${d}`),
    text: sliceText(d, slices[d]!, t, field),
  }));
}

/** What the reader has set, as lines: for the workbook and for the report. */
export function settingLines(view: View, t: T): { name: string; text: string }[] {
  const min = (n: number): string => t('min', { n });
  return [
    { name: t('ctl.d'), text: min(view.D) },
    { name: t('ctl.walk'), text: min(view.walk) },
    { name: t('ctl.bike'), text: view.bikeOn ? min(view.bike) : t('x.off') },
    { name: t('ctl.ebike'), text: view.ebikeOn ? min(view.ebike) : t('x.off') },
    { name: `${t('good.pt')}, ${low(t, t('ctl.cap'))}`, text: view.cap === 3 ? t('any') : view.cap === 0 ? t('none') : t('x.atmost', { n: view.cap }) },
    { name: `${t('good.pt')}, ${low(t, t('ctl.freq'))}`, text: view.freq === 0 ? t('any') : String(view.freq) },
  ];
}
