import type { CarAssumptions, CommuteOption, Leg } from '@pendular/engine/types';
import { num } from '@web/lib/format.js';
import { groupDepartures, isEarlyReturn, lastReturn, type TicketGroup } from '@web/lib/groups.js';
import { changeStops } from '@web/lib/names.js';
import { medianGap } from '@web/lib/schedule.js';
import type { Lang, T } from '../i18n/index.js';

/** From this many departures on, a line gives their rhythm instead of their number. */
const RHYTHM_FROM = 4;

/** Lines that alternate (:03, :17, :33, :47) run "every 15 min": from ten minutes on, the gap is said to the nearest five. */
export const roundGap = (min: number) => (min >= 10 ? Math.round(min / 5) * 5 : min);

const km = (o: CommuteOption) => Object.values(o.kmByMode).reduce((s, x) => s + (x ?? 0), 0);

export interface RowText {
  /** Words before the lines: "E-bike to Lucens", "All the way by car". */
  lead?: string;
  /** The vehicles of the trip, in order. */
  legs: Leg[];
  /** Words after the lines: "via Epalinges", "direct". */
  tail?: string;
  /** How the trip goes, in one short line: "1 change, every 30 min". */
  sub: string;
  /** What to watch out for: an early last trip home, or none at all. */
  warn?: string;
}

/** What a line of the table says about its way: the trip itself, never the ticket. */
export function rowText(group: TicketGroup, shown: CommuteOption, t: T, lang: Lang, car?: CarAssumptions): RowText {
  const o = shown;
  const legs = o.itinerary.legs.filter((l) => l.line);
  if (!group.ticketed) {
    const dist = num(km(o), lang, km(o) < 10 ? 1 : 0);
    const assumes = o.kind === 'car' && car && (car.peakFactor > 1 || car.parkingMin > 0);
    return { lead: t(`row.${o.kind as 'car' | 'bike' | 'ebike' | 'walk'}`), legs: [], sub: assumes ? t('row.carSub', { km: dist }) : t('overview.km', { km: dist }) };
  }
  const changes =
    group.minChanges === group.maxChanges
      ? group.maxChanges === 0
        ? t('opt.direct')
        : t('opt.changes', { n: group.maxChanges })
      : group.minChanges === 0
        ? t('group.changesUpTo', { n: group.maxChanges })
        : t('group.changesRange', { min: group.minChanges, n: group.maxChanges });
  const departures = groupDepartures(group).map((c) => c.departure);
  const rhythm = departures.length >= RHYTHM_FROM ? t('row.every', { n: roundGap(medianGap(departures)) }) : departures.length > 0 ? t('group.departures', { n: departures.length }) : '';
  const back = lastReturn(group);
  const warn = back && isEarlyReturn(back) ? t('row.lastHome', { time: back.last }) : !back && group.routes.some((r) => r.returnTrips === null) ? t('opt.noReturn') : undefined;
  const via = changeStops(o);
  const text: RowText = { legs, sub: [changes, rhythm].filter(Boolean).join(', '), warn };
  if (o.kind === 'transit') text.tail = via.length ? t('overview.via', { via: via.join(', ') }) : undefined;
  else if (o.access) text.lead = t(o.kind === 'bikeRide' ? 'row.bikeTo' : o.kind === 'cityParkRide' ? 'row.parkAtPR' : 'row.parkAt', { site: o.access.name });
  return text;
}
