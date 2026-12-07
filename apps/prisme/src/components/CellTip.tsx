import { UNREACHED, ebikeMinutes, type Field } from '@pareto/reach/types';
import { useWords } from '../i18n/index.js';
import { WAYS, bestWay, changesOf, perHour, type View, type Weight } from '../lib/stats.js';
import { parkName } from './Charts.js';
import { TipRow } from './Tip.js';

/** A hectare under the pointer: who is counted there, its best way, then one line per way of travelling. */
export function CellTip({ field: f, i, weight, own, view }: { field: Field; i: number; weight: Weight; own: number | null; view: View }) {
  const { t, num, dec } = useWords();
  const min = (v: number): string => t('min', { n: v });
  const chg = changesOf(f, i);
  const hour = perHour(f, i);
  const counted = weight === 'own' ? `${num(own ?? 0)} ${t('unit.own')}` : `${num(f[weight][i]!)} ${t(`unit.${weight}`, { name: f.meta.commuters?.name ?? '' })}`;
  const others = [weight !== 'res' ? `${num(f.res[i]!)} ${t('unit.res')}` : `${num(f.wa[i]!)} ${t('unit.wa')}`, weight !== 'jobs' ? `${num(f.jobs[i]!)} ${t('unit.jobs')}` : null].filter(Boolean).join(' · ');
  const zones = f.zones[i]!;
  const pt =
    f.pt[i]! === UNREACHED
      ? t('tip.nopt')
      : [
          min(f.pt[i]!),
          hour === null ? t('tip.foot') : chg === 0 ? t('tip.direct') : chg === 3 ? t('tip.chg3') : t('tip.chg', { n: chg ?? 0 }),
          hour === null ? null : t('tip.hour', { n: hour >= 12 ? '12+' : dec(hour) }),
          f.meta.zones && zones !== UNREACHED ? (zones === 0 ? t('zone.out', { network: f.meta.zones.label }) : t('tip.zones', { n: zones })) : null,
        ]
          .filter(Boolean)
          .join(' · ');
  const way = bestWay(f, i, view);
  return (
    <>
      <b>{counted}</b>
      <div className="k">{others}</div>
      <div className="k">
        {t('tip.best')}: {way < 0 ? t('legend.none') : t(`best.${WAYS[way]!}`)}
      </div>
      {f.walk[i]! !== UNREACHED && (
        <TipRow icon="walk-small" label={t('tip.walk')}>
          {min(f.walk[i]!)}
        </TipRow>
      )}
      {f.bike[i]! !== UNREACHED && (
        <TipRow icon="bicycle-small" label={t('tip.bike')}>
          {min(f.bike[i]!)} · {t('tip.ebike')} {min(ebikeMinutes(f.bike[i]!))}
        </TipRow>
      )}
      <TipRow icon="train-small" label={t('tip.pt')}>
        {pt}
      </TipRow>
      {f.rail[i]! !== UNREACHED && f.railAt[i]! !== UNREACHED && (
        <TipRow icon="park-and-rail-small" label="P+Rail">
          {min(f.rail[i]!)} · {parkName(f.railParks[f.railAt[i]!]!.name)}
        </TipRow>
      )}
      {f.ride[i]! !== UNREACHED && f.rideAt[i]! !== UNREACHED && (
        <TipRow icon="park-and-rail-small" label={t('layer.ride')}>
          {min(f.ride[i]!)} · {parkName(f.rideParks[f.rideAt[i]!]!.name)}
        </TipRow>
      )}
      {f.car[i]! !== UNREACHED && (
        <TipRow icon="car-small" label={t('tip.car')}>
          {min(f.car[i]!)}
        </TipRow>
      )}
    </>
  );
}
