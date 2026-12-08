import type { CSSProperties } from 'react';
import { BIKE_MAX_MIN, FIELD_MAX_MIN, PARK_MIN_GAIN_MIN, WALK_MAX_MIN, type Field } from '@pareto/reach/types';
import { rich, useWords, type Key } from '../i18n/index.js';
import type { Swatch } from '../lib/palette.js';
import { WAYS, WAY_COLOR, ZONES_MORE, limitOf, sliced, waysOf, type Dim, type Slices, type Stats, type View, type Weight } from '../lib/stats.js';
import { Chart, Columns, FigureTable, ParkCard, RatioBar, ReachChart, type ParkRow, type Series } from './Charts.js';
import type { OwnData } from './OwnData.js';
import { Seg } from './Seg.js';

interface Props {
  field: Field;
  stats: Stats;
  view: View;
  onView: (v: View) => void;
  weight: Weight;
  onWeight: (w: Weight) => void;
  own: (OwnData & { placed: number; outside: number }) | null;
  onUpload: () => void;
  /** The selection made in the charts; a click on a bar or a row adds it or takes it out. */
  slices: Slices;
  onSlice: (dim: Dim, value: number) => void;
  onClear: () => void;
}

/** A bar of a fare-zone chart: `key` is what a selection holds (0 outside the network). */
type ZoneBin = { key: number; label: string; value: number; pass: number | null; cum: number | null };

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

/** The result beside the map: what is counted, the answer, the limits, the charts. */
export function Panel({ field, stats: r, view, onView, weight, onWeight, own, onUpload, slices, onSlice, onClear }: Props) {
  const { t, num, about } = useWords();
  const D = view.D;
  const commuters = field.meta.commuters;
  const unit = t(`unit.${weight}`, { name: commuters?.name ?? '' });
  const hasRide = field.rideParks.length > 0;
  const series: Series[] = [
    // On foot and by bike the field stops before two hours.
    { color: 'm-walk', name: t('s.walk'), end: t('e.walk'), cum: r.cumWalk, until: WALK_MAX_MIN },
    { color: 'm-bike', name: t('s.bike'), end: t('e.bike'), cum: r.cumBike, until: BIKE_MAX_MIN },
    { color: 'm-ebike', name: t('s.ebike'), end: t('e.ebike'), cum: r.cumEbike, until: BIKE_MAX_MIN },
    { color: 'm-pt', name: t('s.pt'), end: t('e.pt'), cum: r.cumPt },
    { color: 'm-pr', name: t('s.rail'), end: t('e.rail'), cum: r.cumRail },
    // Dashed: told from P+Rail by more than its colour.
    ...(hasRide ? [{ color: 'm-pk' as const, name: t('s.ride'), end: t('e.ride'), cum: r.cumRide, dashed: true }] : []),
    { color: 'm-car', name: t('s.car'), end: t('e.car'), cum: r.cumCar },
  ];
  // Fare zones, per network of the site (two on the edge of two): from the fewest a pass here has
  // to nine, then the rest, then outside the network.
  const zoneBinsOf = (net: { yearly: (number | null)[] }, counts: number[]): ZoneBin[] => {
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
  };
  const zoneCharts = [
    { dim: 'zones' as const, net: field.meta.zones, counts: r.zone },
    { dim: 'zones2' as const, net: field.meta.zones2, counts: r.zone2 },
  ].flatMap((x) => (x.net ? [{ ...x, net: x.net, bins: zoneBinsOf(x.net, x.counts) }] : []));
  const ways: { color: Swatch; label: string; value: number }[] = [
    { color: 'm-walk', label: t('way.walk', { n: limitOf(view, 'walk') }), value: r.walk },
    ...(view.bikeOn ? [{ color: 'm-bike' as const, label: t('way.bike', { n: limitOf(view, 'bike') }), value: r.bike }] : []),
    ...(view.ebikeOn ? [{ color: 'm-ebike' as const, label: t('way.ebike', { n: limitOf(view, 'ebike') }), value: r.ebike }] : []),
    { color: 'm-pt', label: t('way.pt'), value: r.pt },
    { color: 'm-pr', label: t('way.park'), value: r.parkRide },
    { color: 'm-car', label: t('way.car'), value: r.car },
  ];
  // On foot always counts; the bike and the e-bike only when ticked.
  const slider = (id: 'walk' | 'bike' | 'ebike', max: number) => {
    const on = id === 'walk' || view[`${id}On`];
    return (
      <div className={`ctl${on ? '' : ' is-off'}`}>
        {id === 'walk' ? (
          <label className="lab" htmlFor={`own-${id}`}>
            {t(`ctl.${id}`)} <output>{t('min', { n: view[id] })}</output>
          </label>
        ) : (
          <div className="lab">
            <label className="check">
              <input type="checkbox" checked={on} onChange={(e) => onView({ ...view, [`${id}On`]: e.target.checked })} />
              {t(`ctl.${id}`)}
            </label>
            <output>{t('min', { n: view[id] })}</output>
          </div>
        )}
        <input id={`own-${id}`} type="range" aria-label={t(`ctl.${id}`)} min={5} max={max} step={5} value={view[id]} disabled={!on} onChange={(e) => onView({ ...view, [id]: Number(e.target.value) })} />
      </div>
    );
  };
  const counted = waysOf(view);
  const rows = parkRows(field, r);
  const byPeople = (a: ParkRow, b: ParkRow): number => b.car + b.pt - a.car - a.pt;
  const sel = (d: Dim): number[] => slices[d] ?? [];
  // The six station car parks with most people, and those selected (on the map, maybe).
  const railRows = rows.rail
    .filter((x) => x.car + x.pt > 0 || sel('railPark').includes(x.index))
    .sort(byPeople)
    .filter((x, i) => i < 6 || sel('railPark').includes(x.index));

  return (
    <div className="result">
      <label className="ctl">
        <span className="lab">{t('dataset')}</span>
        <select
          value={weight}
          onChange={(e) => {
            const v = e.target.value;
            if (v === 'upload') onUpload();
            else onWeight(v as Weight);
          }}
        >
          <option value="wa">{t('dataset.wa')}</option>
          <option value="res">{t('dataset.res')}</option>
          <option value="young">{t('dataset.young')}</option>
          <option value="senior">{t('dataset.senior')}</option>
          {commuters && <option value="commuters">{t('dataset.commuters', { name: commuters.name })}</option>}
          <option value="jobs">{t('dataset.jobs')}</option>
          {own && <option value="own">{`${own.name} (${num(own.total)})`}</option>}
          <option value="upload">{t('dataset.own')}</option>
        </select>
      </label>
      {weight === 'own' && own && (
        <p className="note">
          {t('own.result', { placed: num(own.placed), total: num(own.total) })}
          {own.missing > 0 && ` ${t('own.missing', { n: num(own.missing) })}`}
          {own.outside > 0 && ` ${t('own.outside', { n: num(own.outside) })}`}
        </p>
      )}

      {weight === 'commuters' && commuters && (
        <p className="note">{t('commuters.note', { year: commuters.year })}</p>
      )}
      {sliced(slices) && (
        <p className="sel-line">
          <span>{rich(t('sel.count', { n: about(r.total), unit }))}</span>
          <button type="button" className="link" onClick={onClear}>
            {t('sel.clear')}
          </button>
        </p>
      )}

      <p className="answer">
        {rich(t(`answer.${weight}`, { n: about(r.any), total: weight === 'commuters' && commuters ? about(commuters.total) : own ? num(own.total) : '', name: commuters?.name ?? '', d: D }))}
      </p>
      <div className="ways">
        {ways.map((x) => (
          <div className="r" key={x.color}>
            <span className="sw" style={{ background: `var(--${x.color})` }} />
            <span>{x.label}</span>
            <span className="v">{about(x.value)}</span>
          </div>
        ))}
      </div>

      <div className="ctl">
        <label className="lab" htmlFor="dur">
          {t('ctl.d')} <output>{t('min', { n: D })}</output>
        </label>
        <input id="dur" type="range" min={15} max={FIELD_MAX_MIN} step={5} value={D} onChange={(e) => onView({ ...view, D: Number(e.target.value) })} />
        <div className="ticks" aria-hidden="true">
          {[15, 30, 45, 60, 75, 90, 105, 120].map((m) => (
            <span key={m} style={{ '--at': (m - 15) / (FIELD_MAX_MIN - 15) } as CSSProperties}>
              {m}
            </span>
          ))}
        </div>
      </div>
      <fieldset className="group">
        <legend>{t('ctl.own')}</legend>
        <div className="row three">
          {slider('walk', 45)}
          {slider('bike', 60)}
          {slider('ebike', 60)}
        </div>
        <p className="note">{t('ctl.own.note')}</p>
      </fieldset>
      <fieldset className="group">
        <legend>{t('good.pt')}</legend>
        <div className="row">
          <div className="ctl">
            <span className="lab">{t('ctl.cap')}</span>
            <Seg
              label={t('ctl.cap')}
              value={view.cap}
              options={[
                { v: 0, text: t('none') },
                { v: 1, text: '1' },
                { v: 2, text: '2' },
                { v: 3, text: t('any') },
              ]}
              onChange={(cap) => onView({ ...view, cap })}
            />
          </div>
          <div className="ctl">
            <span className="lab">{t('ctl.freq')}</span>
            <Seg
              label={t('ctl.freq')}
              value={view.freq}
              options={[
                { v: 0, text: t('any') },
                { v: 2, text: '2' },
                { v: 4, text: '4' },
              ]}
              onChange={(freq) => onView({ ...view, freq })}
            />
          </div>
        </div>
      </fieldset>
      <p className="note">
        {t(`car.note.${field.meta.dir}`, { n: field.meta.parkMin })} {t('active.note')}
      </p>

      <p className="note">{t('charts.note')}</p>
      <Chart title={t('chart.best')} sub={t('chart.best.sub')}>
        <RatioBar
          values={counted.map((x) => r.best[WAYS.indexOf(x)]!)}
          names={counted.map((x) => t(`best.${x}`))}
          colors={counted.map((x) => WAY_COLOR[x])}
          unit={unit}
          picked={counted.flatMap((x, i) => (sel('best').includes(WAYS.indexOf(x)) ? [i] : []))}
          onPick={(i) => onSlice('best', WAYS.indexOf(counted[i]!))}
        />
      </Chart>
      {zoneCharts.map(({ dim, net, bins }) => (
        <Chart key={dim} title={t('chart.zones', { network: net.label })} sub={t('chart.zones.sub')}>
          <Columns
            values={bins.map((x) => x.value)}
            labels={bins.map((x) => x.label)}
            label={t('chart.zones', { network: net.label })}
            unit={unit}
            tipOf={(i) => `${bins[i]!.key === 0 ? t('zone.out', { network: net.label }) : `${t('zones.col.z')}: ${bins[i]!.label}`}${bins[i]!.pass ? ` · ${t('zones.pass', { p: num(bins[i]!.pass!) })}` : ''}`}
            values3
            picked={bins.flatMap((x, i) => (sel(dim).includes(x.key) ? [i] : []))}
            onPick={(i) => onSlice(dim, bins[i]!.key)}
          />
          <details className="table">
            <summary>{t('table')}</summary>
            <div className="tbl-scroll">
              <table>
                <thead>
                  <tr>
                    <th>{t('zones.col.z')}</th>
                    <th className="num">{t('zones.col.n')}</th>
                    <th className="num">{t('zones.col.cum')}</th>
                    <th className="num">{t('zones.col.p')}</th>
                  </tr>
                </thead>
                <tbody>
                  {bins.map((x) => (
                    <tr key={x.label}>
                      <td>{x.label}</td>
                      <td className="num">{num(x.value)}</td>
                      <td className="num">{x.cum === null ? '' : num(x.cum)}</td>
                      <td className="num">{x.pass ? num(x.pass) : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </Chart>
      ))}
      <Chart title={t('chart.reach')}>
        <ReachChart series={series} D={D} label={t('chart.reach')} onD={(m) => onView({ ...view, D: Math.max(15, Math.min(FIELD_MAX_MIN, Math.round(m / 5) * 5)) })} />
        <FigureTable series={series} title={t('table.within')} />
      </Chart>
      <Chart title={t('chart.dur')} sub={t('chart.dur.sub')}>
        <Columns
          values={Array.from(r.dur)}
          labels={Array.from({ length: r.dur.length + 1 }, (_, i) => (i % 3 === 0 ? String(i * 5) : ''))}
          edges
          label={t('chart.dur')}
          unit={unit}
          on={(i) => i * 5 < D}
          tipOf={(i) => t('range', { a: i * 5, b: i * 5 + 5 })}
          height={190}
          picked={sel('dur')}
          onPick={(i) => onSlice('dur', i)}
        />
      </Chart>
      <Chart title={t('chart.ratio')} sub={t('chart.ratio.sub', { n: about(r.catch) })}>
        <RatioBar values={r.ratio} names={[0, 1, 2, 3, 4].map((i) => t(`ratio.${i}` as Key))} colors={['r1', 'r2', 'r3', 'r4', 'r5']} unit={unit} picked={sel('ratio')} onPick={(i) => onSlice('ratio', i)} />
      </Chart>
      <Chart title={t('chart.chg')} sub={t('chart.chg.sub')}>
        <Columns values={r.chg} labels={[0, 1, 2, 3].map((i) => t(`chg.${i}` as Key))} label={t('chart.chg')} unit={unit} on={(i) => i <= view.cap} tipOf={(i) => `${t('ctl.cap')}: ${t(`chg.${i}` as Key)}`} values3 picked={sel('chg')} onPick={(i) => onSlice('chg', i)} />
      </Chart>
      <Chart title={t('chart.frq')} sub={t('chart.frq.sub')}>
        <Columns values={r.frq} labels={[0, 1, 2, 3, 4].map((i) => t(`frq.${i}` as Key))} label={t('chart.frq')} unit={unit} on={(i) => [0, 1, 2, 4, 6][i]! >= view.freq} tipOf={(i) => `${t('slice.frq')}: ${t(`frq.${i}` as Key)}`} values3 picked={sel('frq')} onPick={(i) => onSlice('frq', i)} />
      </Chart>
      <Chart title={t('chart.rail')} sub={t('parks.sub', { g: PARK_MIN_GAIN_MIN })}>
        <ParkCard hue="a" car={r.railBeatsCar} pt={r.rail - r.railBeatsCar} pool={r.railPool} D={D} rowsTitle={t('parks.three')} rows={railRows} picked={sel('railPark')} onPick={(i) => onSlice('railPark', i)} classes={sel('railCls')} onClass={(i) => onSlice('railCls', i)} />
      </Chart>
      <Chart title={t('chart.ride')} sub={hasRide ? t('parks.sub', { g: PARK_MIN_GAIN_MIN }) : undefined}>
        {hasRide ? <ParkCard hue="k" car={r.rideBeatsCar} pt={r.ride - r.rideBeatsCar} pool={r.ridePool} D={D} rowsTitle={t('parks.each')} rows={rows.ride.sort(byPeople)} picked={sel('ridePark')} onPick={(i) => onSlice('ridePark', i)} classes={sel('rideCls')} onClass={(i) => onSlice('rideCls', i)} /> : <p>{t('ride.none')}</p>}
      </Chart>
    </div>
  );
}
