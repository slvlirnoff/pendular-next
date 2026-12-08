import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { BIKE_MAX_MIN, FIELD_MAX_MIN, PARK_MIN_GAIN_MIN, WALK_MAX_MIN, type Field } from '@pareto/reach/types';
import { DATE_LOCALE, rich, useWords, type Key } from '../i18n/index.js';
import { byPeople, parkRows, reachSeries, settingLines, sliceLines, topParks, wayRows, zoneCharts } from '../lib/figures.js';
import { WAYS, WAY_COLOR, limitOf, sliced, waysOf, type Layer, type Slices, type Stats, type View, type Weight } from '../lib/stats.js';
import { Columns, ParkCard, RatioBar, ReachChart } from './Charts.js';
import { Legend } from './Legend.js';
import type { Shot } from './MapView.js';

/**
 * The analysis as a document to print or to save as a PDF: a cover, then a page per chart with
 * the map of what it counts, as the page shows them (what is counted, the limits, the selection).
 * In the house style of PathWorks Tech: the network of the cover, the wordmark, numbered headings
 * in the accent colour, a line of header and of footer.
 */
export interface ReportProps {
  field: Field;
  stats: Stats;
  view: View;
  weight: Weight;
  /** The name of what is counted, and its total where the headline says one (commuters, the reader's list). */
  counted: string;
  total: string;
  slices: Slices;
  site: string;
  /** "Arriving 07:00–09:00, weekday". */
  summary: string;
  /** The map of each layer the pages show; `selected`: some hectares of the selection are outside what the layer counts. */
  maps: Partial<Record<Layer, Shot & { selected: boolean }>>;
  /** The reader's places are on the maps. */
  own: boolean;
  /** The reader's list, when it is what is counted: its file, what it counts and how much of it was placed. */
  list: { name: string; total: number; placed: number } | null;
  url: string;
  onClose: () => void;
}

// The network of the cover: lines between stops, from the top-left corner of an A4 page
// (793 by 1123), each with its strength. One ink, never behind text.
const LINES = [[64.0, 63.1, 6.4, 159.3, 1.0], [64.0, 63.1, 232.7, 94.9, 0.87], [6.4, 159.3, 141.9, 236.5, 0.8], [232.7, 94.9, 327.7, 172.4, 0.55], [232.7, 94.9, 351.0, 30.3, 0.53], [141.9, 236.5, 327.7, 172.4, 0.65], [141.9, 236.5, 44.0, 390.5, 0.84], [327.7, 172.4, 405.7, 185.7, 0.44], [44.0, 390.5, 97.4, 493.6, 0.56], [351.0, 30.3, 578.7, 70.9, 0.34], [405.7, 185.7, 578.7, 70.9, 0.37], [405.7, 185.7, 458.3, 283.2, 0.38], [578.7, 70.9, 735.5, 28.5, 0.31], [97.4, 493.6, 198.8, 555.3, 0.47], [64.0, 63.1, -33.2, -44.5, 0.86], [351.0, 30.3, 333.3, -58.9, 0.29], [351.0, 30.3, 445.8, -33.5, 0.19], [44.0, 390.5, -57.7, 361.6, 0.53], [97.4, 493.6, -31.7, 700.9, 0.41], [735.5, 28.5, 850.6, 3.0, 0.31], [735.5, 28.5, 851.0, 50.0, 0.12]];
const NODES = [[64.0, 63.1, 0.94], [6.4, 159.3, 0.81], [232.7, 94.9, 0.62], [141.9, 236.5, 0.77], [327.7, 172.4, 0.49], [44.0, 390.5, 0.72], [351.0, 30.3, 0.49], [405.7, 185.7, 0.43], [578.7, 70.9, 0.43], [458.3, 283.2, 0.34], [735.5, 28.5, 0.37], [97.4, 493.6, 0.49], [198.8, 555.3, 0.43]];

function Lattice() {
  return (
    <svg className="lattice" viewBox="0 0 793 1123" aria-hidden="true">
      <g stroke="#3b87e8" strokeWidth={1.3} strokeLinecap="round">
        {LINES.map(([x1, y1, x2, y2, o], i) => (
          <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} opacity={o} />
        ))}
      </g>
      {NODES.map(([x, y, o], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r={5} fill="#ffffff" />
          <circle cx={x} cy={y} r={5} fill="#3b87e8" opacity={o} />
        </g>
      ))}
    </svg>
  );
}

const Wordmark = () => (
  <>
    Path<b>Works</b> Tech, Lausanne
  </>
);

const nothing = (): void => {};

export function Report(p: ReportProps) {
  const { t, num, about, lang } = useWords();
  const { field: f, stats: r, view, slices } = p;
  const D = view.D;
  const unit = t(`unit.${p.weight}`, { name: f.meta.commuters?.name ?? '' });
  const cut = sliced(slices);
  const sel = (d: keyof Slices): number[] => slices[d] ?? [];
  const series = reachSeries(f, r, t);
  const ways = waysOf(view);
  const parks = parkRows(f, r);
  const long = new Intl.DateTimeFormat(DATE_LOCALE[lang], { dateStyle: 'long' });
  const today = long.format(new Date());
  /** The day of the timetable, in words. */
  const date = long.format(new Date(`${f.meta.date}T12:00:00`));

  // While the report is open, printing prints it and nothing of the page under it.
  useEffect(() => {
    const title = document.title;
    document.documentElement.classList.add('has-report');
    document.title = `Prisme · ${p.site}`;
    const esc = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') p.onClose();
    };
    window.addEventListener('keydown', esc);
    return () => {
      document.documentElement.classList.remove('has-report');
      document.title = title;
      window.removeEventListener('keydown', esc);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** The map of a layer in its frame, with what its colours mean. */
  const map = (layer: Layer): ReactNode => {
    const shot = p.maps[layer];
    const name = layerName(layer);
    return (
      <figure className="rep-map">
        {shot && <img src={shot.url} alt={t('rep.map.alt', { layer: name })} />}
        <Legend
          layer={layer}
          limit={layer === 'walk' || layer === 'bike' || layer === 'ebike' ? limitOf(view, layer) : D}
          ways={ways}
          network={(layer === 'zones2' ? f.meta.zones2 : f.meta.zones)?.label}
          own={p.own}
          selected={shot?.selected}
          still
        />
        <figcaption>{t('rep.map.note')}</figcaption>
      </figure>
    );
  };
  /** A layer's name: with two fare networks, each zone layer by its network. */
  const layerName = (l: Layer): string => (f.meta.zones2 && (l === 'zones' || l === 'zones2') ? t('layer.zonesOf', { network: (l === 'zones' ? f.meta.zones : f.meta.zones2)?.label ?? '' }) : t(`layer.${l}`));

  const facts: { name: string; text: string }[] = [
    { name: t('site'), text: p.site },
    { name: t('dir'), text: t(`dir.${f.meta.dir}`) },
    { name: t('day'), text: `${t(`day.${f.meta.day}`)} (${date})` },
    { name: t(`window.${f.meta.dir}`), text: `${f.meta.from}–${f.meta.to}` },
    { name: t('dataset'), text: p.counted },
    ...settingLines(view, t),
  ];
  const picked = sliceLines(slices, t, f);
  // The minutes of the table and of the chart: to the maximum duration, and beyond it only
  // where a figure still changes (with a selection made within that duration, none does).
  const shown = (s: (typeof series)[number], m: number): string => about(s.cum[Math.min(m, s.until ?? FIELD_MAX_MIN)]!);
  const steps: number[] = [];
  for (const m of [...new Set([15, 30, 45, 60, 90, 120, D])].sort((a, b) => a - b)) if (m <= D || series.some((s) => shown(s, m) !== shown(s, steps.at(-1)!))) steps.push(m);
  const end = steps.at(-1)!;

  const pages: { title: string; body: ReactNode }[] = [];
  pages.push({
    title: t('rep.overview'),
    body: (
      <>
        {cut ? (
          <>
            <p className="rep-lead">{rich(t(about(r.any) === about(r.total) ? 'rep.lead.sel.all' : 'rep.lead.sel', { n: p.total ? t('rep.of', { n: about(r.total), total: p.total }) : about(r.total), m: about(r.any), unit, d: D }))}</p>
            <div className="rep-callout">
              <dl>
                {picked.map((x) => (
                  <div key={x.name}>
                    <dt>{x.name}</dt>
                    <dd>{x.text}</dd>
                  </div>
                ))}
              </dl>
              <p>{t('rep.sel.note')}</p>
            </div>
          </>
        ) : (
          <p className="rep-lead">{rich(t(`answer.${p.weight}`, { n: about(r.any), total: p.total, name: f.meta.commuters?.name ?? '', d: D }))}</p>
        )}
        <h3>{t('x.asked')}</h3>
        <dl className="rep-facts two">
          {facts.map((x) => (
            <div key={x.name}>
              <dt>{x.name}</dt>
              <dd>{x.text}</dd>
            </div>
          ))}
        </dl>
        <div className="rep-cols wide-left">
          <div className="chart">
            <h3>{t('chart.reach')}</h3>
            <ReachChart series={series} D={D} label={t('chart.reach')} onD={nothing} end={end} />
          </div>
          <div>
            <h3>{t('rep.ways', { d: D })}</h3>
            <div className="ways">
              {wayRows(view, r, t).map((x) => (
                <div className="r" key={x.color}>
                  <span className="sw" style={{ background: `var(--${x.color})` }} />
                  <span>{x.label}</span>
                  <span className="v">{about(x.value)}</span>
                </div>
              ))}
            </div>
            <p className="rep-note">
              {t(`car.note.${f.meta.dir}`, { n: f.meta.parkMin })} {t('active.note')}
            </p>
          </div>
        </div>
        <table className="rep-table">
          <thead>
            <tr>
              <th>{t('table.within')}</th>
              {steps.map((m) => (
                <th key={m} className="num">
                  {t('min', { n: m })}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {series.map((s) => (
              <tr key={s.end}>
                <td>
                  <span className="sw" style={{ background: `var(--${s.color})` }} /> {s.name}
                </td>
                {steps.map((m) => (
                  <td key={m} className="num">
                    {m <= (s.until ?? FIELD_MAX_MIN) ? about(s.cum[m]!) : ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </>
    ),
  });

  pages.push({
    title: t('chart.best'),
    body: (
      <>
        {map('best')}
        <div className="rep-cols wide-left">
          <div className="chart">
            <RatioBar values={ways.map((x) => r.best[WAYS.indexOf(x)]!)} names={ways.map((x) => t(`best.${x}`))} colors={ways.map((x) => WAY_COLOR[x])} unit={unit} picked={ways.flatMap((x, i) => (sel('best').includes(WAYS.indexOf(x)) ? [i] : []))} onPick={nothing} />
          </div>
          <p className="rep-note">{t('x.note.best')}</p>
        </div>
      </>
    ),
  });

  pages.push({
    title: t('tip.pt'),
    body: (
      <>
        {map('time')}
        <div className="rep-cols">
          <div className="chart">
            <h3>{t('chart.dur')}</h3>
            <p>{t('chart.dur.sub')}</p>
            <Columns values={Array.from(r.dur)} labels={Array.from({ length: r.dur.length + 1 }, (_, i) => (i % 3 === 0 ? String(i * 5) : ''))} edges label={t('chart.dur')} unit={unit} on={(i) => i * 5 < D} tipOf={() => ''} height={190} picked={sel('dur')} onPick={nothing} />
          </div>
          <div>
            <div className="chart">
              <h3>{t('chart.chg')}</h3>
              <p>{t('chart.chg.sub')}</p>
              <Columns values={r.chg} labels={[0, 1, 2, 3].map((i) => t(`chg.${i}` as Key))} label={t('chart.chg')} unit={unit} on={(i) => i <= view.cap} tipOf={() => ''} values3 height={112} picked={sel('chg')} onPick={nothing} />
            </div>
            <div className="chart">
              <h3>{t('chart.frq')}</h3>
              <p>{t('chart.frq.sub')}</p>
              <Columns values={r.frq} labels={[0, 1, 2, 3, 4].map((i) => t(`frq.${i}` as Key))} label={t('chart.frq')} unit={unit} on={(i) => [0, 1, 2, 4, 6][i]! >= view.freq} tipOf={() => ''} values3 height={112} picked={sel('frq')} onPick={nothing} />
            </div>
          </div>
        </div>
      </>
    ),
  });

  pages.push({
    title: t('chart.ratio'),
    body: (
      <>
        {map('ratio')}
        <div className="rep-cols wide-left">
          <div className="chart">
            <RatioBar values={r.ratio} names={[0, 1, 2, 3, 4].map((i) => t(`ratio.${i}` as Key))} colors={['r1', 'r2', 'r3', 'r4', 'r5']} unit={unit} picked={sel('ratio')} onPick={nothing} />
          </div>
          <p className="rep-note">{t('chart.ratio.sub', { n: about(r.catch) })}</p>
        </div>
      </>
    ),
  });

  for (const z of zoneCharts(f, r, t)) {
    const title = t('chart.zones', { network: z.net.label });
    pages.push({
      title,
      body: (
        <>
          {map(z.dim)}
          <div className="rep-cols">
            <div className="chart">
              <p>{t('chart.zones.sub')}</p>
              <Columns values={z.bins.map((x) => x.value)} labels={z.bins.map((x) => (x.key === 0 ? t('zones.out.short') : x.label))} label={title} unit={unit} tipOf={() => ''} values3 picked={z.bins.flatMap((x, i) => (sel(z.dim).includes(x.key) ? [i] : []))} onPick={nothing} />
            </div>
            <table className="rep-table">
              <thead>
                <tr>
                  <th>{t('zones.col.z')}</th>
                  <th className="num">{t('zones.col.n')}</th>
                  <th className="num">{t('zones.col.cum')}</th>
                  <th className="num">{t('rep.pass')}</th>
                </tr>
              </thead>
              <tbody>
                {z.bins.map((x) => (
                  <tr key={x.label}>
                    <td>{x.label}</td>
                    <td className="num">{about(x.value)}</td>
                    <td className="num">{x.cum === null ? '' : about(x.cum)}</td>
                    <td className="num">{x.pass ? num(x.pass) : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ),
    });
  }

  pages.push({
    title: t('layer.rail'),
    body: (
      <>
        {map('rail')}
        <div className="chart">
          <p>{t('parks.sub', { g: PARK_MIN_GAIN_MIN })}</p>
          <ParkCard hue="a" car={r.railBeatsCar} pt={r.rail - r.railBeatsCar} pool={r.railPool} D={D} rowsTitle={t('parks.three')} rows={topParks(parks.rail, sel('railPark'), 8)} picked={sel('railPark')} onPick={nothing} classes={sel('railCls')} onClass={nothing} />
        </div>
      </>
    ),
  });
  if (f.rideParks.length > 0)
    pages.push({
      title: t('layer.ride'),
      body: (
        <>
          {map('ride')}
          <div className="chart">
            <p>{t('parks.sub', { g: PARK_MIN_GAIN_MIN })}</p>
            <ParkCard hue="k" car={r.rideBeatsCar} pt={r.ride - r.rideBeatsCar} pool={r.ridePool} D={D} rowsTitle={t('parks.each')} rows={[...parks.ride].sort(byPeople).slice(0, 8)} picked={sel('ridePark')} onPick={nothing} classes={sel('rideCls')} onClass={nothing} />
          </div>
        </>
      ),
    });

  // The hectare first: everything else is counted by it.
  const notes: [string, string][] = [
    [t('rep.note.count'), t('rep.note.count.what')],
    [t('x.note.times'), t('rep.note.times', { from: f.meta.from, to: f.meta.to, step: f.meta.stepMin, max: FIELD_MAX_MIN, walk: WALK_MAX_MIN, bike: BIKE_MAX_MIN })],
    [t('tip.car'), t(`car.note.${f.meta.dir}`, { n: f.meta.parkMin })],
    [t('group.active'), t('x.note.active')],
    [t('good.pt'), t('rep.note.good')],
    [t('group.park'), t('rep.note.parks', { g: PARK_MIN_GAIN_MIN })],
    [t('x.best'), t('x.note.best')],
    ...(f.meta.zones ? [[t('layer.zones'), t('x.note.zones')] as [string, string]] : []),
  ];
  const sources: [string, string][] = [
    // What is counted: the reader's file, or the statistics.
    ...(p.list
      ? [[t('x.sheet.own'), t('rep.src.own', { name: p.list.name, placed: num(p.list.placed), total: num(p.list.total) })] as [string, string]]
      : [
          [t('x.src.people'), t('x.src.people.what')] as [string, string],
          ...(p.weight === 'commuters' && f.meta.commuters ? [[t('x.src.commuters'), t('x.src.commuters.what', { year: f.meta.commuters.year })] as [string, string]] : []),
        ]),
    [t('x.src.pt'), t('x.src.pt.what', { date })],
    [t('x.src.roads'), t('x.src.roads.what')],
  ];
  pages.push({
    title: t('rep.method'),
    body: (
      <>
        <h3>{t('rep.method.h')}</h3>
        <dl className="rep-facts">
          {notes.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <h3>{t('x.sources')}</h3>
        <dl className="rep-facts">
          {sources.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <h3>{t('x.link')}</h3>
        <p className="rep-link">{p.url}</p>
      </>
    ),
  });

  const count = pages.length + 1;
  return createPortal(
    <div className="report-view" role="dialog" aria-modal="true" aria-label={t('export.pdf')}>
      <div className="report-bar">
        <button type="button" className="primary" onClick={() => window.print()}>
          {t('rep.print')}
        </button>
        <span className="note">{t('rep.hint')}</span>
        <button type="button" className="link" onClick={p.onClose}>
          {t('close')}
        </button>
      </div>
      <div className="sheets">
        <section className="sheet cover">
          <Lattice />
          <div className="cover-title">
            <h1>{p.site}</h1>
            <p className="cover-sub">{p.summary}</p>
            <p className="cover-sub">{p.counted}</p>
            <p className="wordmark">
              <Wordmark />
            </p>
          </div>
          <p className="cover-date">
            Prisme · {today}
          </p>
          <p className="cover-url">www.pathworkstech.ch</p>
        </section>
        {pages.map((pg, i) => (
          <section className="sheet" key={i}>
            <header className="rep-head">
              <span className="wordmark">
                <Wordmark />
              </span>
              <span>
                Prisme · {p.site}
              </span>
            </header>
            <div className="rep-body">
              <h2>
                {i + 1}. {pg.title}
              </h2>
              {pg.body}
            </div>
            <footer className="rep-foot">
              <span>PathWorks Tech Sàrl · pathworkstech.ch</span>
              <span>
                {i + 2} / {count}
              </span>
            </footer>
          </section>
        ))}
      </div>
    </div>,
    document.body,
  );
}
