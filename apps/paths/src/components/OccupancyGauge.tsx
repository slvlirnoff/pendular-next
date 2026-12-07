import type { Occupancy } from '@pareto/paths/types';
import { useI18n, type K } from '../i18n/index.js';

const N: Record<Occupancy, number> = { low: 1, medium: 2, high: 3 };

/** How full a train is expected to be: one, two or three figures, as on the station displays. */
export function OccupancyGauge({ level, cls }: { level: Occupancy; cls?: '1' | '2' }) {
  const { t } = useI18n();
  const text = `${cls ? `${t(cls === '1' ? 'p.occ.class1' : 'p.occ.class2')} · ` : ''}${t(`p.occ.${level}` as K)}`;
  return (
    <span className={`occ is-${level}`} role="img" aria-label={text} title={text}>
      {cls && <span className="occ-class" aria-hidden="true">{cls}</span>}
      {[1, 2, 3].map((i) => (
        <svg key={i} width={8} height={12} viewBox="0 0 8 12" aria-hidden="true" className={i <= N[level] ? 'on' : ''}>
          <circle cx="4" cy="2.4" r="2.1" />
          <path d="M0.6 12V7.6C0.6 6 1.8 5.2 4 5.2S7.4 6 7.4 7.6V12Z" />
        </svg>
      ))}
    </span>
  );
}

/** The fullest of several rides. */
export function fullest(levels: (Occupancy | undefined)[]): Occupancy | undefined {
  let best: Occupancy | undefined;
  for (const l of levels) if (l && (!best || N[l] > N[best])) best = l;
  return best;
}
