/** F6: what the trip screens share: clocks in Zurich time, durations, TextRefs, line badges like Paths. */
import { Fragment } from 'react';
import type { Lang, TextRef } from '@pareto/parking';
import { fmtMonth } from '@pareto/parking/format';
import type { Trip, TripLeg } from '@pareto/paths/types';
import { formatChf, useI18n } from '@pareto/parking-ui';
import { linePictogram, modeIcon } from '../../../web/src/lib/pictograms.js';

const TZ = 'Europe/Zurich';

/** "Mon 15 Dec, 17:00" (a licence deadline). */
export const whenText = (iso: string, lang: Lang) => `${new Intl.DateTimeFormat(lang === 'en' ? 'en-GB' : `${lang}-CH`, { weekday: 'short', day: 'numeric', month: 'short', timeZone: TZ }).format(new Date(iso))}, ${clock(iso)}`;

/** "08:49" in Zurich time (Paths times are instants, often UTC). */
export const clock = (iso: string) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: TZ }).format(new Date(iso));

/** "51 min", "1 h 02". */
export const dur = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`);

/** A TextRef the shared rules sent: its key when the app has words for it, else its English fallback. */
export function useTr() {
  const { t, lang } = useI18n();
  return (r: TextRef | undefined | null): string => {
    if (!r) return '';
    // A payroll month ("2026-12") reads as "December 2026" in the page's language.
    let params = r.params && typeof r.params.month === 'string' && /^\d{4}-\d{2}$/.test(r.params.month) ? { ...r.params, month: fmtMonth(r.params.month, lang as Lang) } : r.params;
    // Licence check at pick-up: a deadline ("when") reads "Mon 15 Dec, 17:00".
    if (params && typeof params.when === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(params.when)) params = { ...params, when: whenText(params.when, lang as Lang) };
    const s = t(r.key, params);
    return s === r.key ? (r.fallback ?? r.key) : s;
  };
}

export const chf = (n: number | null | undefined, lang: string) => (n === null || n === undefined ? '' : formatChf(n, lang as never, { decimals: 2 }));

/** A line as Paths draws it: the SBB pictogram where there is one, else a badge of the same shape. */
export function LineBadge({ name, category, mode }: { name: string; category?: string; mode: string }) {
  const pic = mode === 'rail' ? linePictogram({ name, ...(category ? { category } : {}) }) : null;
  if (pic) return <img className="tr-pic" src={`${import.meta.env.BASE_URL}icons/sbb/${pic}.svg`} alt={name} height={18} />;
  return (
    <span className={`tr-badge ${mode}`}>
      <img src={`${import.meta.env.BASE_URL}icons/sbb/${modeIcon(mode)}.svg`} alt="" width={14} height={14} />
      {name}
    </span>
  );
}

export function ModeIcon({ mode, size = 18 }: { mode: string; size?: number }) {
  return <img className="tr-mode" src={`${import.meta.env.BASE_URL}icons/sbb/${modeIcon(mode)}.svg`} alt={mode} width={size} height={size} />;
}

const isRide = (l: TripLeg) => !!l.line;

/** The vehicles of a trip in order, short walks between two vehicles left out (as Paths). */
export function LegChain({ trip }: { trip: Trip }) {
  const legs = trip.legs;
  const shown = legs.filter((l, i) => isRide(l) || legs.length === 1 || ((i === 0 || i === legs.length - 1) && l.durationMin >= 4));
  return (
    <span className="tr-chain">
      {shown.map((l, i) => (
        <Fragment key={i}>
          {i > 0 ? <span aria-hidden="true">›</span> : null}
          {l.line ? <LineBadge name={l.line.name} {...(l.line.category ? { category: l.line.category } : {})} mode={l.mode} /> : <ModeIcon mode={l.mode} />}
        </Fragment>
      ))}
    </span>
  );
}

/** Occupancy in three bars, as Paths. */
export function Crowd({ trip }: { trip: Trip }) {
  const o = trip.legs.find((l) => l.occupancy)?.occupancy;
  if (!o) return null;
  const n = o === 'low' ? 1 : o === 'medium' ? 2 : 3;
  return (
    <span className="tr-crowd" title={o} aria-label={o}>
      {[1, 2, 3].map((i) => (
        <i key={i} className={i <= n ? 'on' : ''} />
      ))}
    </span>
  );
}
