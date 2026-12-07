import { UNREACHED, type Field } from '@pareto/reach/types';
import { useWords } from '../i18n/index.js';
import { changesOf, perHour, type Weight } from '../lib/stats.js';
import { parkName } from './Charts.js';
import { TipRow } from './Tip.js';

/** A hectare under the pointer: who is counted there, then one line per way of travelling. */
export function CellTip({ field: f, i, weight, own }: { field: Field; i: number; weight: Weight; own: number | null }) {
  const { t, num, dec } = useWords();
  const min = (v: number): string => t('min', { n: v });
  const chg = changesOf(f, i);
  const hour = perHour(f, i);
  const counted = weight === 'own' && own !== null ? `${num(own)} ${t('unit.own')}` : weight === 'jobs' ? `${num(f.jobs[i]!)} ${t('unit.jobs')}` : weight === 'res' ? `${num(f.res[i]!)} ${t('unit.res')}` : `${num(f.wa[i]!)} ${t('unit.wa')}`;
  const others = [weight !== 'res' ? `${num(f.res[i]!)} ${t('unit.res')}` : `${num(f.wa[i]!)} ${t('unit.wa')}`, weight !== 'jobs' ? `${num(f.jobs[i]!)} ${t('unit.jobs')}` : null].filter(Boolean).join(' · ');
  const pt =
    f.pt[i]! === UNREACHED
      ? t('tip.nopt')
      : [
          min(f.pt[i]!),
          hour === null ? t('tip.foot') : chg === 0 ? t('tip.direct') : chg === 3 ? t('tip.chg3') : t('tip.chg', { n: chg ?? 0 }),
          hour === null ? null : t('tip.hour', { n: hour >= 12 ? '12+' : dec(hour) }),
        ]
          .filter(Boolean)
          .join(' · ');
  return (
    <>
      <b>{counted}</b>
      <div className="k">{others}</div>
      <TipRow icon="train-small" label={t('tip.pt')}>
        {pt}
      </TipRow>
      {f.car[i]! !== UNREACHED && (
        <TipRow icon="car-small" label={t('tip.car')}>
          {min(f.car[i]!)}
        </TipRow>
      )}
      {f.bike[i]! !== UNREACHED && (
        <TipRow icon="bicycle-small" label={t('tip.bike')}>
          {min(f.bike[i]!)}
        </TipRow>
      )}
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
    </>
  );
}
