import type { Field } from '@pareto/reach/types';
import { rich, useWords, type Key } from '../i18n/index.js';
import type { Stats, View, Weight } from '../lib/stats.js';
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
  /** The car park picked on the map or in a list (of the layer shown), and picking one. */
  picked: number | null;
  onPick: (layer: 'rail' | 'ride', index: number | null) => void;
}

/** The rows of the two car-park cards, also read by the map for its circles. */
export function parkRows(f: Field, s: Stats): { rail: ParkRow[]; ride: ParkRow[] } {
  return {
    rail: f.railParks.map((park, i) => ({ index: i, park, car: s.railParksCar[i]!, pt: s.railParks[i]! - s.railParksCar[i]! })),
    // Every city car park is counted as if it were the only one: the fastest may be full.
    ride: f.rideParks.map((park, i) => ({ index: i, park, car: s.rideAloneCar[i]!, pt: s.rideAlone[i]! - s.rideAloneCar[i]!, best: s.rideParks[i]! })),
  };
}

/** The result beside the map: what is counted, the answer, the limits, the charts. */
export function Panel({ field, stats: r, view, onView, weight, onWeight, own, onUpload, picked, onPick }: Props) {
  const { t, num, about } = useWords();
  const D = view.D;
  const unit = t(`unit.${weight}`);
  const limits = [view.cap < 3 ? t(`limit.cap${view.cap}` as Key) : '', view.freq ? t('limit.freq', { n: view.freq }) : ''].filter(Boolean).join(t('limit.and'));
  const hasRide = field.rideParks.length > 0;
  const series: Series[] = [
    { color: 'm-pt', name: t('s.pt'), end: t('e.pt'), cum: r.cumPt },
    { color: 'm-car', name: t('s.car'), end: t('e.car'), cum: r.cumCar },
    { color: 'm-pr', name: t('s.rail'), end: t('e.rail'), cum: r.cumRail },
    { color: 'm-bike', name: t('s.bike'), end: t('e.bike'), cum: r.cumBike },
    // Dashed: its colour alone is too close to P+Rail's for some readers.
    ...(hasRide ? [{ color: 'm-pk' as const, name: t('s.ride'), end: t('e.ride'), cum: r.cumRide, dashed: true }] : []),
  ];
  const rows = parkRows(field, r);
  const byPeople = (a: ParkRow, b: ParkRow): number => b.car + b.pt - a.car - a.pt;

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

      <p className="answer">
        {rich(t(`answer.${weight}`, { n: about(r.pt), total: own ? num(own.total) : '', d: D, limits }))} {rich(t('answer.car', { n: about(r.car) }))}
        {r.car > 0 && r.pt < r.car && <> {rich(t('answer.share', { p: Math.round((r.pt / r.car) * 100) }))}</>}
        <span className="sub">
          {t('answer.bike', { n: about(r.bike) })} {t('answer.rail', { n: about(r.withRail) })}
          {hasRide && ` ${t('answer.ride', { n: about(r.withRide) })}`}
        </span>
      </p>

      <div className="ctl">
        <label className="lab" htmlFor="dur">
          {t('ctl.d')} <output>{t('min', { n: D })}</output>
        </label>
        <input id="dur" type="range" min={15} max={90} step={5} value={D} onChange={(e) => onView({ ...view, D: Number(e.target.value) })} />
        <div className="ticks" aria-hidden="true">
          {[15, 30, 45, 60, 75, 90].map((m) => (
            <span key={m}>{m}</span>
          ))}
        </div>
      </div>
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
      <p className="note">{t(`car.note.${field.meta.dir}`, { n: field.meta.parkMin })}</p>

      <Chart title={t('chart.reach')}>
        <ReachChart series={series} D={D} label={t('chart.reach')} />
        <FigureTable series={series} title={t('table.within')} />
      </Chart>
      <Chart title={t('chart.dur')} sub={t('chart.dur.sub')}>
        <Columns
          values={Array.from(r.dur)}
          labels={Array.from({ length: 19 }, (_, i) => (i % 3 === 0 ? String(i * 5) : ''))}
          edges
          label={t('chart.dur')}
          unit={unit}
          on={(i) => i * 5 < D}
          tipOf={(i) => t('range', { a: i * 5, b: i * 5 + 5 })}
          height={190}
        />
      </Chart>
      <Chart title={t('chart.ratio')} sub={t('chart.ratio.sub', { n: about(r.catch) })}>
        <RatioBar values={r.ratio} names={[0, 1, 2, 3, 4].map((i) => t(`ratio.${i}` as Key))} colors={['r1', 'r2', 'r3', 'r4', 'r5']} unit={unit} />
      </Chart>
      <Chart title={t('chart.chg')} sub={t('chart.chg.sub', { d: D })}>
        <Columns values={r.chg} labels={[0, 1, 2, 3].map((i) => t(`chg.${i}` as Key))} label={t('chart.chg')} unit={unit} on={(i) => i <= view.cap} tipOf={(i) => `${t('ctl.cap')}: ${t(`chg.${i}` as Key)}`} values3 />
      </Chart>
      <Chart title={t('chart.frq')} sub={t('chart.frq.sub', { d: D })}>
        <Columns values={r.frq} labels={[0, 1, 2, 3, 4].map((i) => t(`frq.${i}` as Key))} label={t('chart.frq')} unit={unit} on={(i) => [0, 1, 2, 4, 6][i]! >= view.freq} tipOf={(i) => `${t('ctl.freq')}: ${t(`frq.${i}` as Key)}`} values3 />
      </Chart>
      <Chart title={t('legend.rail')}>
        <ParkCard hue="a" car={r.railBeatsCar} pt={r.rail - r.railBeatsCar} pool={r.car} D={D} rowsTitle={t('parks.by')} rows={rows.rail.filter((x) => x.car + x.pt > 0).sort(byPeople).slice(0, 6)} picked={view.layer === 'rail' ? picked : null} onPick={(i) => onPick('rail', i)} />
      </Chart>
      <Chart title={t('legend.ride')}>
        {hasRide ? <ParkCard hue="k" car={r.rideBeatsCar} pt={r.ride - r.rideBeatsCar} pool={r.car} D={D} rowsTitle={t('parks.each')} rows={rows.ride.sort(byPeople)} picked={view.layer === 'ride' ? picked : null} onPick={(i) => onPick('ride', i)} /> : <p>{t('ride.none')}</p>}
      </Chart>
    </div>
  );
}
