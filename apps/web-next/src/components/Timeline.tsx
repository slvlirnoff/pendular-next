import type { Leg } from '@pendular/engine/types';
import { LegBadge } from '@web/components/ModeChain.js';
import { duration, hhmm } from '@web/lib/format.js';
import { useI18n } from '../i18n/index.js';

const STREET = new Set(['walk', 'bike', 'ebike', 'sharedBike', 'car']);

/** One trip, stop by stop: when one is where, and what takes one further. */
export function Timeline({ legs: all }: { legs: Leg[] }) {
  const { t } = useI18n();
  // A one- or two-minute walk within one stop is not a step worth a line. A walk to another
  // stop is, however short: without it the vehicle seems to arrive where the next one leaves.
  const legs = all.filter((l) => !(l.mode === 'walk' && l.durationMin <= 2 && all.length > 1 && l.from.name === l.to.name));
  const last = legs[legs.length - 1];
  if (!last) return null;
  return (
    <ol className="timeline">
      {legs.map((l, i) => (
        <li key={i} className={`tl-${l.mode === 'walk' ? 'walk' : STREET.has(l.mode) ? 'street' : 'ride'}`}>
          <span className="tl-time">{hhmm(l.departure)}</span>
          <span className="tl-rail" aria-hidden="true" />
          <span className="tl-body">
            <strong>{l.from.name}</strong>
            <span className="tl-leg">
              {STREET.has(l.mode) ? (
                <span>
                  {t(`leg.${l.mode as 'walk' | 'bike' | 'ebike' | 'car' | 'sharedBike'}`, { min: duration(l.durationMin) })}
                  {l.mode !== 'walk' && l.distanceM > 0 ? ` · ${(l.distanceM / 1000).toFixed(1)} km` : ''}
                </span>
              ) : (
                <>
                  <LegBadge leg={l} />
                  <span>
                    {duration(l.durationMin)}
                    {l.line?.headsign ? `, ${t('det.towards', { headsign: l.line.headsign })}` : ''}
                  </span>
                </>
              )}
            </span>
          </span>
        </li>
      ))}
      <li className="tl-end">
        <span className="tl-time">{hhmm(last.arrival)}</span>
        <span className="tl-rail" aria-hidden="true" />
        <span className="tl-body">
          <strong>{last.to.name}</strong>
        </span>
      </li>
    </ol>
  );
}
