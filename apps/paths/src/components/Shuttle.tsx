import type { TripLeg } from '@pareto/paths/types';
import { duration, hhmm } from '@web/lib/format.js';
import { chf } from '../lib/fares.js';
import { groupFare } from '@pareto/paths/fares';
import { aheadLabel, groupLabel, groupSize, LARGE_GROUP, ONE, type Group } from '../lib/flex.js';
import { legCoords, type Coord } from '../lib/mapdata.js';
import { dayLabel, sameDay } from '../lib/time.js';
import { useI18n } from '../i18n/index.js';
import { LineBadge } from './LineBadge.js';
import { shopSellsZone } from '../lib/book.js';

function Time({ at }: { at: string }) {
  return (
    <span className="tl-time">
      <time dateTime={at}>{hhmm(at)}</time>
    </span>
  );
}

/**
 * An on-demand shuttle in the timeline of a trip: where and when it picks up, by when and how it
 * is booked, its price. The vehicle has no timetable: the times are the planned ones.
 */
export function ShuttleRide({ leg: l, fromName, toName, final, onShow, group = ONE, wait, margin }: { leg: TripLeg; fromName: string; toName: string; final: boolean; onShow: (c: Coord[]) => void; group?: Group; wait?: number; margin?: { min: number; line?: string } }) {
  const { t, lang } = useI18n();
  const d = l.onDemand;
  const who = groupLabel(group, t);
  // A shuttle the shop sells is booked with the trip: no link to the operator's own booking page.
  const url = d && !shopSellsZone(d.zone) ? d.booking.url : undefined;
  const bookBy = d ? (sameDay(d.bookBy, l.departure) ? t('p.od.bookBy', { time: hhmm(d.bookBy) }) : t('p.od.bookByDay', { day: dayLabel(d.bookBy, lang), time: hhmm(d.bookBy) })) : '';
  return (
    <>
      {wait !== undefined && (
        <li className="tl-leg tl-wait">
          <span className="tl-time" />
          <span className="tl-line" aria-hidden="true" />
          <span className="tl-body">
            <span className="tag is-ondemand">{t('p.od.wait', { n: wait, place: fromName || l.from.name })}</span>
          </span>
        </li>
      )}
      <li className="tl-stop is-shuttle">
        <Time at={l.departure} />
        <span className="tl-dot" aria-hidden="true" />
        <strong className="tl-name">{fromName ? t('p.od.pickupAt', { place: fromName }) : l.line?.name}</strong>
      </li>
      <li className="tl-leg tl-ride tl-shuttle">
        <span className="tl-time" />
        <span className="tl-line" aria-hidden="true" />
        <div className="tl-body">
          <button type="button" className="tl-ride-head is-button" onClick={() => onShow(legCoords(l))} title={t('p.trip.showOnMap')}>
            {l.line && <LineBadge line={{ ...l.line, mode: 'onDemand' }} />}
            <span>{duration(l.durationMin)}</span>
          </button>
          {d && (
            <ul className="shuttle-facts">
              <li>{t('p.od.window', { start: hhmm(d.pickup.start), end: hhmm(d.pickup.end) })}</li>
              <li>
                <b>{bookBy}</b> · {aheadLabel(d.booking, t)}
              </li>
              {(url || d.booking.phone) && (
                <li className="shuttle-book">
                  {url && (
                    <a href={url} target="_blank" rel="noreferrer">
                      {t('p.od.online')}
                    </a>
                  )}
                  {d.booking.phone && <a href={`tel:${d.booking.phone.replace(/\s+/g, '')}`}>{t('p.od.phone', { phone: d.booking.phone })}</a>}
                </li>
              )}
              {/* The operator's own words from the GTFS-Flex feed, in its language: quoted as such, not as Paths' text. */}
              {[d.booking.message, ...(d.booking.notes ?? [])].filter(Boolean).map((m) => (
                <li key={m} className="shuttle-message">
                  {t('p.od.operatorNote')}: «{m}»
                </li>
              ))}
              <li>
                {d.fare ? t('p.od.price', { price: chf(groupFare(d.fare, group.adults, group.children)) }) : t('p.od.noPrice')}
                {who && ` · ${who}`}
                {d.fare?.zones?.length ? ` · ${t('p.od.zones', { n: d.fare.zones.length, zones: d.fare.zones.join(', ') })}` : ''}
              </li>
              {!d.vanSeats && groupSize(group) > LARGE_GROUP && <li className="shuttle-message">{t('p.od.largeGroup', { n: groupSize(group) })}</li>}
              {d.seats?.status === 'full' && (
                <li className="shuttle-message is-warn" role="note">
                  {d.seats.next
                    ? t(margin ? 'p.od.fullNextTrain' : 'p.od.fullNext', { time: hhmm(l.departure), next: hhmm(d.seats.next) })
                    : t('p.od.full', { time: hhmm(l.departure) })}
                </li>
              )}
              {d.seats?.status === 'free' && d.seats.left >= 0 && d.seats.left <= 2 && <li>{t('p.od.seatsLeft', { n: d.seats.left })}</li>}
              {margin && <li className="shuttle-message">{margin.line ? t('p.od.margin', { n: margin.min, line: margin.line }) : t('p.od.marginNext', { n: margin.min })}</li>}
              <li className="shuttle-note">
                {t('p.od.by', { operator: d.operator })}. {t('p.od.note')}
              </li>
            </ul>
          )}
        </div>
      </li>
      <li className={final ? 'tl-stop is-end' : 'tl-stop'}>
        <Time at={l.arrival} />
        <span className="tl-dot" aria-hidden="true" />
        <strong className="tl-name">{toName}</strong>
      </li>
    </>
  );
}
