import { lv95ToWgs84 } from '@pareto/reach/geo';
import { BIKE_MAX_MIN, FIELD_MAX_MIN, NO_COMMUNE, PARK_MIN_GAIN_MIN, UNREACHED as UN, WALK_MAX_MIN, type Field } from '@pareto/reach/types';
import { low, type Key, type T } from '../i18n/index.js';
import { NOWHERE, OUTSIDE, type OwnOnField, type OwnRow } from './dataset.js';
import { byPeople, parkName, parkRows, reachSeries, settingLines, sliceLines, wayRows, zoneCharts, type ParkRow } from './figures.js';
import { PALETTE } from './palette.js';
import { FAINT, WAYS, WAY_COLOR, bestWay, changesOf, count, perHour, sliced, waysOf, type Slices, type Stats, type View, type Weight } from './stats.js';
import type { Cell, ChartSpec, Sheet, Style, Value } from './xlsx.js';

/**
 * The analysis as a workbook: what was asked, one sheet per chart with its figures and a chart
 * drawn from them, the reader's own list with the times of each row, and the hectares within the
 * minutes allowed. The sheets of the charts count what the page counts, selection included.
 */
export interface WorkbookInput {
  field: Field;
  stats: Stats;
  view: View;
  /** What is counted, and its name ("Working age (20–64)", the name of the reader's file). */
  weight: Weight;
  counted: string;
  slices: Slices;
  /** The reader's list, and where its rows fall on the field. */
  own: { head: string[]; rows: OwnRow[]; total: number } | null;
  ownOn: OwnOnField | null;
  site: string;
  /** The address of the page with this analysis, and when the workbook is made. */
  url: string;
  made: string;
  t: T;
}

/** A column of the sheets of hectares: its name, its width and what it holds for a hectare. */
interface Col {
  head: string;
  width: number;
  of: (i: number) => Value;
}

const min = (v: number): Value => (v === UN ? null : v);
const hex = (name: keyof typeof PALETTE): string => PALETTE[name];

/** The hectares within the minutes allowed: those with a way that counts under what is set. */
export function withinReach(f: Field, v: View): Int32Array {
  const out = new Int32Array(f.n);
  let n = 0;
  for (let i = 0; i < f.n; i++) if (bestWay(f, i, v) >= 0) out[n++] = i;
  return out.subarray(0, n);
}

export function buildSheets(inp: WorkbookInput): Sheet[] {
  const { field: f, stats: r, view, t, slices } = inp;
  const D = view.D;
  const cut = sliced(slices);
  const share = (a: number, b: number): Cell => (b > 0 ? { v: a / b, s: 'pct' } : null);
  const sum = (a: ArrayLike<number>): number => Array.from(a).reduce((x, y) => x + y, 0);
  const sheets: Sheet[] = [];
  /** A sheet of rows held whole: the small ones. */
  const table = (name: string, widths: number[], rows: Cell[][], more: Partial<Sheet> = {}): Sheet => ({ name, widths, head: 1, n: rows.length, row: (i) => rows[i]!, ...more });
  const chartAt = (col: number): Pick<ChartSpec, 'at' | 'size'> => ({ at: [col, 1], size: [9, 18] });

  // --- One sheet per chart ----------------------------------------------------------------------
  const ways = waysOf(view);
  const best: Cell[][] = [[t('chart.best'), inp.counted, t('x.share')], ...ways.map((w): Cell[] => [t(`best.${w}`), { v: r.best[WAYS.indexOf(w)]!, s: 'int' }, share(r.best[WAYS.indexOf(w)]!, sum(r.best))])];
  sheets.push(
    table(t('chart.best'), [30, 22, 10], best, {
      charts: [{ kind: 'column', title: `${t('chart.best')} – ${inp.counted}`, ...chartAt(4), cats: { c: 0, r0: 1, r1: ways.length }, series: [{ name: inp.counted, values: { c: 1, r0: 1, r1: ways.length } }], colors: ways.map((w) => hex(WAY_COLOR[w])) }],
    }),
  );

  const series = reachSeries(f, r, t);
  const reach: Cell[][] = [[t('x.minutes'), ...series.map((s) => s.name)]];
  // Beyond what the figures know on foot and by bike, nothing is written.
  for (let m = 0; m <= FIELD_MAX_MIN; m++) reach.push([m, ...series.map((s): Cell => (m <= (s.until ?? FIELD_MAX_MIN) ? { v: s.cum[m]!, s: 'int' } : null))]);
  sheets.push(
    table(t('x.sheet.reach'), [12, ...series.map(() => 20)], reach, {
      charts: [{ kind: 'line', title: `${t('chart.reach')} – ${inp.counted}`, at: [series.length + 2, 1], size: [11, 22], cats: { c: 0, r0: 1, r1: FIELD_MAX_MIN + 1 }, numeric: true, series: series.map((s, k) => ({ name: s.name, values: { c: k + 1, r0: 1, r1: FIELD_MAX_MIN + 1 }, color: hex(s.color), dashed: s.dashed })), xTitle: t('x.minutes') }],
    }),
  );

  const durTotal = sum(r.dur);
  const dur: Cell[][] = [[t('x.minutes'), t('x.from'), t('x.to'), inp.counted, t('x.share')], ...Array.from(r.dur, (v, i): Cell[] => [`${i * 5}–${i * 5 + 5}`, i * 5, i * 5 + 5, { v, s: 'int' }, share(v, durTotal)])];
  sheets.push(
    table(t('x.sheet.dur'), [12, 10, 10, 22, 10], dur, {
      charts: [{ kind: 'column', title: `${t('tip.pt')}, ${low(t, t('chart.dur'))} – ${inp.counted}`, ...chartAt(6), size: [11, 18], cats: { c: 0, r0: 1, r1: r.dur.length }, series: [{ name: inp.counted, values: { c: 3, r0: 1, r1: r.dur.length }, color: hex('m-pt') }], xTitle: t('x.minutes') }],
    }),
  );

  /** A chart of classes: their names, what is counted in each, their share. */
  const classes = (name: string, title: string, first: string, labels: string[], values: number[], colors: string[] | string): void => {
    const total = sum(values);
    sheets.push(
      table(name, [30, 22, 10], [[first, inp.counted, t('x.share')], ...labels.map((l, i): Cell[] => [l, { v: values[i]!, s: 'int' }, share(values[i]!, total)])], {
        charts: [{ kind: 'column', title: `${title} – ${inp.counted}`, ...chartAt(4), cats: { c: 0, r0: 1, r1: labels.length }, series: [{ name: inp.counted, values: { c: 1, r0: 1, r1: labels.length }, ...(typeof colors === 'string' ? { color: colors } : {}) }], ...(typeof colors === 'string' ? {} : { colors }) }],
      }),
    );
  };
  classes(t('x.sheet.ratio'), t('chart.ratio'), t('chart.ratio'), [0, 1, 2, 3, 4].map((i) => t(`ratio.${i}` as Key)), r.ratio, (['r1', 'r2', 'r3', 'r4', 'r5'] as const).map(hex));
  classes(t('x.sheet.chg'), `${t('tip.pt')}, ${low(t, t('chart.chg'))}`, t('ctl.cap'), [0, 1, 2, 3].map((i) => t(`chg.${i}` as Key)), r.chg, hex('m-pt'));
  classes(t('x.sheet.frq'), `${t('tip.pt')}, ${low(t, t('chart.frq'))}`, t('slice.frq'), [0, 1, 2, 3, 4].map((i) => t(`frq.${i}` as Key)), r.frq, hex('m-pt'));

  for (const z of zoneCharts(f, r, t)) {
    const title = t('chart.zones', { network: z.net.label });
    const rows: Cell[][] = [[t('zones.col.z'), inp.counted, t('zones.col.cum'), t('zones.col.p')], ...z.bins.map((b): Cell[] => [b.key === 0 ? t('zone.out', { network: z.net.label }) : b.label, { v: b.value, s: 'int' }, b.cum === null ? null : { v: b.cum, s: 'int' }, b.pass])];
    sheets.push(table(title, [24, 22, 14, 24], rows, { charts: [{ kind: 'column', title: `${title} – ${inp.counted}`, ...chartAt(5), cats: { c: 0, r0: 1, r1: z.bins.length }, series: [{ name: inp.counted, values: { c: 1, r0: 1, r1: z.bins.length }, color: hex('v2') }], xTitle: t('zones.col.z') }] }));
  }

  const parks = parkRows(f, r);
  /** A kind of car park: who gains through it in all, then the car parks one by one. */
  const parkSheet = (name: string, list: ParkRow[], car: number, pt: number, pool: number, hue: 'a' | 'k'): void => {
    const rows: Cell[][] = [
      [name, inp.counted, t('x.share.pool')],
      [t('gain.car'), { v: car, s: 'int' }, share(car, pool)],
      [t('gain.pt'), { v: pt, s: 'int' }, share(pt, pool)],
      [t('x.pool', { d: D }), { v: pool, s: 'int' }, null],
      [],
      [t('x.park'), t('x.spaces'), t('x.onward'), t('gain.car'), t('gain.pt'), t('x.total'), t('x.fastest')].map((v): Cell => ({ v, s: 'head' })),
    ];
    const shown = list.filter((x) => x.car + x.pt > 0).sort(byPeople);
    for (const x of shown) rows.push([parkName(x.park.name), x.park.capacity, x.park.onward, { v: x.car, s: 'int' }, { v: x.pt, s: 'int' }, { v: x.car + x.pt, s: 'int' }, { v: x.best ?? 0, s: 'int' }]);
    // The chart: the fifteen car parks with most people.
    const top = Math.min(15, shown.length);
    const charts: ChartSpec[] =
      top > 0
        ? [{ kind: 'bar', stacked: true, title: `${name} – ${inp.counted}`, at: [8, 1], size: [10, 24], cats: { c: 0, r0: 6, r1: 5 + top }, series: [{ name: t('gain.car'), values: { c: 3, r0: 6, r1: 5 + top }, color: hex(`${hue}1`) }, { name: t('gain.pt'), values: { c: 4, r0: 6, r1: 5 + top }, color: hex(`${hue}2`) }] }]
        : [];
    sheets.push(table(name, [34, 22, 16, 18, 18, 12, 20], rows, { charts }));
  };
  parkSheet(t('layer.rail'), parks.rail, r.railBeatsCar, r.rail - r.railBeatsCar, r.railPool, 'a');
  if (f.rideParks.length > 0) parkSheet(t('layer.ride'), parks.ride, r.rideBeatsCar, r.ride - r.rideBeatsCar, r.ridePool, 'k');

  // --- The hectares, and the reader's rows on them ---------------------------------------------------
  const m = f.meta;
  let inSel: Uint8Array | null = null;
  if (cut) {
    // Whatever is counted: a hectare is in the selection or not.
    inSel = new Uint8Array(f.n);
    count(f, new Uint8Array(f.n).fill(1), view, inSel, slices);
  }
  const col = [f.pt0, f.pt1, f.pt2, f.pt][view.cap]!;
  /** The minutes by the best way of a hectare (its place in WAYS). */
  const bestMin = (i: number, way: number): Value => (way < 0 ? null : [f.walk, f.bike, f.ebike, col, f.rail, f.ride, f.car][way]![i]!);
  const place: Col[] = [
    { head: t('x.e'), width: 11, of: (i) => m.e0 + f.x[i]! * m.cellM },
    { head: t('x.n'), width: 11, of: (i) => m.n0 + f.y[i]! * m.cellM },
  ];
  const commune: Col[] = [
    { head: t('x.commune.id'), width: 10, of: (i) => f.communes[f.commune[i]!]?.id ?? null },
    { head: t('x.commune'), width: 24, of: (i) => (f.commune[i] === NO_COMMUNE ? null : (f.communes[f.commune[i]!]?.name ?? null)) },
  ];
  const zonesOf = (z: Uint8Array) => (i: number): Value => min(z[i]!);
  const times: Col[] = [
    { head: t('x.pt'), width: 12, of: (i) => min(f.pt[i]!) },
    { head: t('x.chg'), width: 10, of: (i) => (perHour(f, i) === null ? null : changesOf(f, i)) },
    { head: t('x.frq'), width: 12, of: (i) => perHour(f, i) },
    { head: t('x.pt0'), width: 12, of: (i) => min(f.pt0[i]!) },
    { head: t('x.pt1'), width: 12, of: (i) => min(f.pt1[i]!) },
    { head: t('x.pt2'), width: 12, of: (i) => min(f.pt2[i]!) },
    ...(m.zones ? [{ head: t('x.zones', { network: m.zones.label }), width: 12, of: zonesOf(f.zones) }] : []),
    ...(m.zones2 ? [{ head: t('x.zones', { network: m.zones2.label }), width: 12, of: zonesOf(f.zones2) }] : []),
    { head: t('x.car'), width: 9, of: (i) => min(f.car[i]!) },
    { head: t('x.rail'), width: 10, of: (i) => (f.railAt[i] === UN ? null : min(f.rail[i]!)) },
    { head: t('x.rail.park'), width: 22, of: (i) => (f.rail[i] === UN || f.railAt[i] === UN ? null : parkName(f.railParks[f.railAt[i]!]?.name ?? '')) },
    ...(f.rideParks.length > 0
      ? [
          { head: t('x.ride'), width: 10, of: (i: number): Value => (f.rideAt[i] === UN ? null : min(f.ride[i]!)) },
          { head: t('x.ride.park'), width: 22, of: (i: number): Value => (f.ride[i] === UN || f.rideAt[i] === UN ? null : parkName(f.rideParks[f.rideAt[i]!]?.name ?? '')) },
        ]
      : []),
    { head: t('x.bike'), width: 9, of: (i) => min(f.bike[i]!) },
    { head: t('x.ebike'), width: 9, of: (i) => min(f.ebike[i]!) },
    { head: t('x.walk'), width: 9, of: (i) => min(f.walk[i]!) },
    { head: t('x.best'), width: 18, of: (i) => { const w = bestWay(f, i, view); return w < 0 ? t('legend.none') : t(`best.${WAYS[w]!}`); } },
    { head: t('x.best.min'), width: 11, of: (i) => bestMin(i, bestWay(f, i, view)) },
    ...(inSel ? [{ head: t('x.insel'), width: 11, of: (i: number): Value => (inSel![i] === FAINT ? 0 : 1) }] : []),
  ];

  if (inp.own && inp.ownOn) {
    const { own, ownOn } = inp;
    const width = own.rows.reduce((n, x) => Math.max(n, x.cells.length), own.head.length);
    const names = Array.from({ length: width }, (_, c) => own.head[c] || (width === 1 ? t('x.own.line') : t('x.own.col', { n: c + 1 })));
    const cols = [...place, ...commune, ...times];
    const head: Cell[] = [...names, t('x.own.n'), t('x.own.status'), t('x.lat'), t('x.lon'), ...cols.map((c) => c.head)];
    const styles: (Style | undefined)[] = [];
    sheets.push({
      name: t('x.sheet.own'),
      widths: [...names.map(() => 18), 9, 22, 11, 11, ...cols.map((c) => c.width)],
      head: 1,
      filter: true,
      styles,
      n: own.rows.length + 1,
      row: (k) => {
        if (k === 0) return head;
        const x = own.rows[k - 1]!;
        const cell = ownOn.cell[k - 1]!;
        const status = cell === NOWHERE ? t('x.own.nowhere') : cell === OUTSIDE ? t('x.own.outside') : t('x.own.placed');
        const out: Cell[] = Array.from({ length: width }, (_, c) => x.cells[c] ?? null);
        out.push(x.n, status, x.at ? x.at.lat : null, x.at ? x.at.lon : null);
        if (cell >= 0) for (const c of cols) out.push(c.of(cell));
        return out;
      },
    });
  }

  const reached = withinReach(f, view);
  const people: Col[] = [
    { head: t('dataset.res'), width: 10, of: (i) => f.res[i]! },
    { head: t('dataset.wa'), width: 12, of: (i) => f.wa[i]! },
    { head: t('dataset.young'), width: 10, of: (i) => f.young[i]! },
    { head: t('dataset.senior'), width: 10, of: (i) => f.senior[i]! },
    { head: t('dataset.jobs'), width: 9, of: (i) => f.jobs[i]! },
    ...(m.commuters ? [{ head: t('dataset.commuters', { name: m.commuters.name }), width: 14, of: (i: number): Value => f.commuters[i]! }] : []),
    ...(inp.own && inp.ownOn ? [{ head: t('x.sheet.own'), width: 12, of: (i: number): Value => inp.ownOn!.w[i]! }] : []),
  ];
  const centre = (i: number) => lv95ToWgs84(m.e0 + (f.x[i]! + 0.5) * m.cellM, m.n0 + (f.y[i]! + 0.5) * m.cellM);
  const round5 = (v: number): number => Math.round(v * 1e5) / 1e5;
  const hcols: Col[] = [...place, { head: t('x.lat'), width: 10, of: (i) => round5(centre(i).lat) }, { head: t('x.lon'), width: 10, of: (i) => round5(centre(i).lon) }, ...commune, ...people, ...times];
  const hhead = hcols.map((c) => c.head);
  sheets.push({
    name: t('x.sheet.hectares'),
    widths: hcols.map((c) => c.width),
    head: 1,
    filter: true,
    n: reached.length + 1,
    row: (k) => (k === 0 ? hhead : hcols.map((c) => c.of(reached[k - 1]!))),
  });

  // --- What was asked, first ----------------------------------------------------------------------
  const b = (v: string): Cell => ({ v, s: 'bold' });
  const about: Cell[][] = [
    [{ v: `Prisme · ${inp.site}`, s: 'title' }],
    [{ v: t('lede'), s: 'note' }],
    [],
    [b(t('x.asked'))],
    [t('site'), inp.site],
    [t('x.coords'), `${m.site.lat.toFixed(5)}, ${m.site.lon.toFixed(5)}`],
    [t('dir'), t(`dir.${m.dir}`)],
    [t('day'), `${t(`day.${m.day}`)} (${m.date})`],
    [t(`window.${m.dir}`), `${m.from}–${m.to}`],
    [t('dataset'), inp.counted],
    [],
    [b(t('x.settings'))],
    ...settingLines(view, t).map((x): Cell[] => [x.name, x.text]),
    [t('sel.label'), cut ? null : t('none')],
    ...sliceLines(slices, t, f).map((x): Cell[] => [`    ${x.name}`, x.text]),
    [],
    [b(t('x.result'))],
    [t('x.all'), { v: r.all, s: 'int' }],
    ...(cut ? [[t('x.insel.count'), { v: r.total, s: 'int' }] as Cell[]] : []),
    [t('x.any', { d: D }), { v: r.any, s: 'int' }],
    ...wayRows(view, r, t).map((x): Cell[] => [`    ${x.label}`, { v: x.value, s: 'int' }]),
    [],
    [b(t('x.sheets'))],
    [t('x.sheets.charts'), t(cut ? 'x.sheets.charts.sel' : 'x.sheets.charts.what')],
    ...(inp.own && inp.ownOn ? [[t('x.sheet.own'), t('x.sheet.own.what')] as Cell[]] : []),
    [t('x.sheet.hectares'), t('x.sheet.hectares.what', { n: reached.length, d: D })],
    [],
    [b(t('x.notes'))],
    // The hectare first: everything else is counted by it.
    [t('x.sheet.hectares'), `${t('rep.note.count.what')} ${t('x.note.hectares')}`],
    [t('x.note.times'), t('x.note.times.what', { max: FIELD_MAX_MIN, walk: WALK_MAX_MIN, bike: BIKE_MAX_MIN })],
    [t('tip.car'), t(`car.note.${m.dir}`, { n: m.parkMin })],
    [t('group.active'), t('x.note.active')],
    [t('group.park'), t('rep.note.parks', { g: PARK_MIN_GAIN_MIN })],
    [t('x.best'), t('x.note.best')],
    ...(m.zones ? [[t('layer.zones'), t('x.note.zones')] as Cell[]] : []),
    [],
    [b(t('x.sources'))],
    [t('x.src.people'), t('x.src.people.what')],
    ...(m.commuters ? [[t('x.src.commuters'), t('x.src.commuters.what', { year: m.commuters.year })] as Cell[]] : []),
    [t('x.src.pt'), t('x.src.pt.what', { date: m.date })],
    [t('x.src.roads'), t('x.src.roads.what')],
    [],
    [t('x.made'), inp.made],
    [t('x.link'), inp.url],
  ];
  sheets.unshift(table(t('x.sheet.about'), [44, 90], about, { head: 0 }));
  return sheets;
}
