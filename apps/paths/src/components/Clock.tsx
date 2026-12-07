import { hhmm } from '@web/lib/format.js';
import { useI18n } from '../i18n/index.js';
import { delayMin } from '../lib/time.js';
import { LiveSignal } from './Icons.js';

/**
 * A time as the whole page shows it: the timetable's, then how many minutes late ("16:55 +3").
 * `live`: the time comes with real-time data. On time (or early), a small green live signal says so,
 * so that "no delay" is told apart from "no news".
 */
export function Clock({ at, scheduled, live, strong = true }: { at: string; scheduled?: string; live?: boolean; strong?: boolean }) {
  const { t } = useI18n();
  const late = scheduled ? delayMin(at, scheduled) : 0;
  const time = hhmm(scheduled ?? at);
  return (
    <>
      {strong ? <b>{time}</b> : time}
      {late > 0 && <span className="late">+{late}</span>}
      {live && late <= 0 && (
        <span className="on-time" title={t('p.rt.onTime')} role="img" aria-label={t('p.rt.onTime')}>
          <LiveSignal />
        </span>
      )}
    </>
  );
}
