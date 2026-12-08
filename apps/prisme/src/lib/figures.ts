import { BIKE_MAX_MIN, WALK_MAX_MIN, type CarPark, type Field } from '@pareto/reach/types';
import type { Key, T } from '../i18n/index.js';
import type { Swatch } from './palette.js';
import { DIMS, WAYS, ZONES_MORE, limitOf, type Dim, type Slices, type Stats, type View } from './stats.js';

/**
 * The figures behind the charts, as the panel, the workbook and the report all show them: the
 * lines of the reach, the bars of the fare zones, the rows of the car parks.
 */
export interface Series {
  color: Swatch;
  name: string;
  /** The short name at the end of the line. */
  end: string;
  cum: Float64Array;
  dashed?: boolean;
  /** The last minute the figures know: beyond, the line is only carried on, dotted. */
  until?: number;
}

export interface ParkRow {
  /** Its place in the field's list of car parks. */
  index: number;
  park: CarPark;
  /** Faster than the car too, and faster than public transport only. */
  car: number;
  pt: number;
  /** Where it is the fastest of the car parks (city car parks, counted each on its own). */
  best?: number;
}

/** A bar of a fare-zone chart: `key` is what a selection holds (0 outside the network). */
export interface ZoneBin {
  key: number;
  label: string;
  value: number;
  pass: number | null;
  cum: number | null;
}

/** The name of a car park without what every one of them is called. */
export const parkName = (name: string): string => name.replace(/^P\+(Rail|R) /, '').replace(/ \(.*\)$/, '');

/** People within reach by minutes allowed: one line per way of travelling. */
export function reachSeries(f: Field, r: Stats, t: T): Series[] {
  return [
    // On foot and by bike the field stops before two hours.
    { color: 'm-walk', name: t('s.walk'), end: t('e.walk'), cum: r.cumWalk, until: WALK_MAX_MIN },
    { color: 'm-bike', name: t('s.bike'), end: t('e.bike'), cum: r.cumBike, until: BIKE_MAX_MIN },
    { color: 'm-ebike', name: t('s.ebike'), end: t('e.ebike'), cum: r.cumEbike, until: BIKE_MAX_MIN },
    { color: 'm-pt', name: t('s.pt'), end: t('e.pt'), cum: r.cumPt },
    { color: 'm-pr', name: t('s.rail'), end: t('e.rail'), cum: r.cumRail },
    // Dashed: told from P+Rail by more than its colour.
    ...(f.rideParks.length > 0 ? [{ color: 'm-pk' as const, name: t('s.ride'), end: t('e.ride'), cum: r.cumRide, dashed: true }] : []),
    { color: 'm-car', name: t('s.car'), end: t('e.car'), cum: r.cumCar },
  ];
}

/**
 * The bars of the fare zones of one network: from the fewest a pass here has to nine, then the
 * rest, then outside the network.
 */
export function zoneBins(net: { yearly: (number | null)[] }, counts: number[], t: T): ZoneBin[] {
  const bins: ZoneBin[] = [];
  const first = Math.max(1, counts.findIndex((v, i) => i > 0 && v > 0));
  let cum = 0;
  for (let z = first; z < ZONES_MORE; z++) {
    cum += counts[z]!;
    bins.push({ key: z, label: String(z), value: counts[z]!, pass: net.yearly[z] ?? null, cum });
  }
  const more = counts.slice(ZONES_MORE).reduce((x, y) => x + y, 0);
  bins.push({ key: ZONES_MORE, label: t('zones.more', { n: ZONES_MORE }), value: more, pass: null, cum: cum + more });
  bins.push({ key: 0, label: t('zones.out'), value: counts[0]!, pass: null, cum: null });
  return bins;
}

/** The fare-zone charts of a site: one per network it is in (two on the edge of two). */
export function zoneCharts(f: Field, r: Stats, t: T) {
  return [
    { dim: 'zones' as const, net: f.meta.zones, counts: r.zone },
    { dim: 'zones2' as const, net: f.meta.zones2, counts: r.zone2 },
  ].flatMap((x) => (x.net ? [{ dim: x.dim, net: x.net, bins: zoneBins(x.net, x.counts, t) }] : []));
}

/** Who is within the minutes allowed, by each way that counts. */
export function wayRows(view: View, r: Stats, t: T): { color: Swatch; label: string; value: number }[] {
  return [
    { color: 'm-walk', label: t('way.walk', { n: limitOf(view, 'walk') }), value: r.walk },
    ...(view.bikeOn ? [{ color: 'm-bike' as const, label: t('way.bike', { n: limitOf(view, 'bike') }), value: r.bike }] : []),
    ...(view.ebikeOn ? [{ color: 'm-ebike' as const, label: t('way.ebike', { n: limitOf(view, 'ebike') }), value: r.ebike }] : []),
    { color: 'm-pt', label: t('way.pt'), value: r.pt },
    { color: 'm-pr', label: t('way.park'), value: r.parkRide },
    { color: 'm-car', label: t('way.car'), value: r.car },
  ];
}

/** The rows of the two car-park cards, also read by the map for its circles. */
export function parkRows(f: Field, s: Stats): { rail: ParkRow[]; ride: ParkRow[] } {
  return {
    // Every car park is counted for everyone it serves, not only where it is the fastest, which
    // may be full: a station car park where it is one of the hectare's three, a city car park as if
    // it were the only one.
    rail: f.railParks.map((park, i) => ({ index: i, park, car: s.railAloneCar[i]!, pt: s.railAlone[i]! - s.railAloneCar[i]!, best: s.railParks[i]! })),
    ride: f.rideParks.map((park, i) => ({ index: i, park, car: s.rideAloneCar[i]!, pt: s.rideAlone[i]! - s.rideAloneCar[i]!, best: s.rideParks[i]! })),
  };
}

/** Most people first. */
export const byPeople = (a: ParkRow, b: ParkRow): number => b.car + b.pt - a.car - a.pt;

/** The car parks with people, most first: the first `most` of them, and those selected whatever their place. */
export function topParks(rows: ParkRow[], picked: number[], most = Infinity): ParkRow[] {
  return rows
    .filter((x) => x.car + x.pt > 0 || picked.includes(x.index))
    .sort(byPeople)
    .filter((x, i) => i < most || picked.includes(x.index));
}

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
    { name: `${t('good.pt')}, ${t('ctl.cap').toLowerCase()}`, text: view.cap === 3 ? t('any') : view.cap === 0 ? t('none') : t('x.atmost', { n: view.cap }) },
    { name: `${t('good.pt')}, ${t('ctl.freq').toLowerCase()}`, text: view.freq === 0 ? t('any') : String(view.freq) },
  ];
}
