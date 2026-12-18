import type { Trip } from '@pareto/paths/types';
import { doorNames, type TripEnds } from '@pareto/paths/ticket';
import { duration, hhmm } from '@web/lib/format.js';
import { isRide } from '../lib/mapdata.js';
import { dayLabel, distance, minutesUntil, liveEnds, scheduledEnds } from '../lib/time.js';
import type { TripsState } from '../lib/useTrips.js';
import { useI18n, type K, type T } from '../i18n/index.js';
import { platformLabel } from './Departures.js';
import { Warning } from './Icons.js';
import { Clock } from './Clock.js';
import { chf, useFares } from '../lib/fares.js';
import { fullShuttle, groupSize, shuttleFare, shuttleWait, type Group } from '../lib/flex.js';
import { trainPayers } from '@pareto/paths/options';
import { OccupancyGauge, fullest } from './OccupancyGauge.js';
import { LegChain, ModeIcon } from './LineBadge.js';
import { bookLink, tripTotal } from '../lib/book.js';
import { track } from '../lib/track.js';

export const changesLabel = (n: number, t: T) => (n === 0 ? t('p.res.direct') : t('p.res.changes', { n }));

interface Props {
  state: TripsState;
  /** Who travels: the prices are the group's. */
  group: Group;
  /** The search was "now": the next departures say in how many minutes. */
  live: boolean;
  hovered: string | null;
  onOpen: (trip: Trip) => void;
  onHover: (id: string | null) => void;
  onEarlier: () => void;
  onLater: () => void;
  onRetry: () => void;
  /** The names of the two ends as the traveller chose them: a shuttle from a door has no other. */
  ends?: TripEnds;
}

/** The connections found, in the order they leave; and the whole way on foot or by bike when that is an option. */
export function Results(props: Props) {
  const { t, lang } = useI18n();
  const { state } = props;
  const loaded = state.loaded;
  const now = loaded ? new Date(loaded.now).getTime() : 0;
  // Asked once the connections are shown: the prices follow a second or two later.
  const prices = useFares(loaded?.trips ?? []);
  return (
    <section className="card results" aria-labelledby="results-h">
      <h2 id="results-h" tabIndex={-1} className="sr-only">
        {t('p.plan.title')}
      </h2>
      <div role="status" aria-live="polite" aria-atomic="true">
        {state.status === 'loading' && !loaded && <p className="hint is-busy">{t('p.res.loading')}</p>}
        {state.status === 'loading' && loaded && <p className="sr-only">{t('p.res.loading')}</p>}
        {state.status === 'error' && (
          <p className="hint is-error" role="alert">
            {t('p.res.error')}{' '}
            <button type="button" className="link-button" onClick={props.onRetry}>
              {t('p.retry')}
            </button>
          </p>
        )}
        {state.status === 'ready' && loaded && loaded.trips.length + loaded.direct.length === 0 && <p className="hint">{t('p.res.none')}</p>}
        {state.status === 'ready' && loaded && loaded.trips.length + loaded.direct.length === 0 && loaded.notes.includes('shuttleTooEarly') && loaded.bookableFrom && <p className="footnote">{t('p.res.tooEarly', { date: dayLabel(loaded.bookableFrom, lang) })}</p>}
        {state.status === 'ready' && loaded && loaded.trips.length + loaded.direct.length === 0 && loaded.notes.includes('shuttleGroupTooLarge') && (
          <p className="footnote">{t('p.res.groupTooLarge', { n: groupSize(props.group), seats: loaded.vanSeats ?? 0 })}</p>
        )}
        {state.status === 'partial' && loaded && loaded.trips.length + loaded.direct.length === 0 && <p className="hint is-busy">{t('p.res.shuttles')}</p>}
        {state.status === 'ready' && loaded && loaded.trips.length > 0 && <p className="sr-only">{t('p.res.found', { n: loaded.trips.length })}</p>}
      </div>
      {loaded && loaded.trips.length + loaded.direct.length > 0 && (
        <div className={state.status === 'loading' ? 'results-body is-stale' : 'results-body'} aria-busy={state.status === 'loading' || state.status === 'partial'}>
          {loaded.notes.includes('bikeCarriageUnknown') && <p className="footnote">{t('p.res.bikeUnknown')}</p>}
          {loaded.notes.includes('parkRailNone') && <p className="footnote">{t('p.res.parkRailNone')}</p>}
          {state.status === 'partial' && <p className="hint is-busy results-more">{t('p.res.shuttles')}</p>}
          {loaded.notes.includes('shuttleTooEarly') && loaded.bookableFrom && <p className="footnote">{t('p.res.tooEarly', { date: dayLabel(loaded.bookableFrom, lang) })}</p>}
          {loaded.notes.includes('shuttlesFailed') && <p className="footnote">{t('p.res.shuttlesFailed')}</p>}
          {loaded.notes.includes('shuttleGroupTooLarge') && <p className="footnote">{t('p.res.groupTooLarge', { n: groupSize(props.group), seats: loaded.vanSeats ?? 0 })}</p>}
          {loaded.earlier && loaded.trips.length > 0 && (
            <button type="button" className="more-button" onClick={props.onEarlier} disabled={state.paging !== null || state.status !== 'ready'}>
              {t('p.res.earlier')}
            </button>
          )}
          <ol className="trips">
            {loaded.trips.map((trip) => {
              const first = trip.legs.find(isRide);
              // A shuttle from a door: named after the start the traveller gave, as in the trip view.
              const firstName = first ? first.from.name || doorNames(trip, props.ends)[trip.legs.indexOf(first)]!.from : '';
              const parking = trip.legs[0]?.parking;
              const inMin = minutesUntil(trip.departure, now);
              const notices = trip.legs.some((l) => l.notices?.length);
              const cancelled = trip.legs.some((l) => l.cancelled);
              // The price of the whole, for the whole group: the train's and the shuttles'.
              const total = tripTotal(trip, props.group, prices[trip.id]);
              const price = total !== undefined ? { chf: total, saver: !!prices[trip.id]?.second?.saver } : undefined;
              // Booked from the list: the shop shows the whole trip before anything is paid.
              const book = bookLink(trip, lang, props.group, props.ends);
              const wait = shuttleWait(trip);
              const full = fullShuttle(trip);
              const crowd = fullest(trip.legs.filter((l) => l.mode === 'rail').map((l) => l.occupancy));
              return (
                <li key={trip.id} className={book ? `has-book${book.label === 'p.trip.bookTrain' ? ' is-train' : ''}` : undefined}>
                  <button
                    type="button"
                    className={`trip${props.hovered === trip.id ? ' is-hover' : ''}${cancelled ? ' is-cancelled' : ''}`}
                    onClick={() => props.onOpen(trip)}
                    onMouseEnter={() => props.onHover(trip.id)}
                    onMouseLeave={() => props.onHover(null)}
                    onFocus={() => props.onHover(trip.id)}
                    onBlur={() => props.onHover(null)}
                    aria-label={t('p.res.row', { dep: hhmm(trip.departure), arr: hhmm(trip.arrival), duration: duration(trip.durationMin), changes: changesLabel(trip.changes, t) })}
                  >
                    <span className="trip-times">
                      <Clock at={trip.departure} scheduled={scheduledEnds(trip).departure} live={liveEnds(trip).departure} />
                      <span aria-hidden="true">→</span>
                      <Clock at={trip.arrival} scheduled={scheduledEnds(trip).arrival} live={liveEnds(trip).arrival} />
                    </span>
                    <span className="trip-meta">
                      {duration(trip.durationMin)} · {changesLabel(trip.changes, t)}
                      {price && <span className="trip-price">{t('p.fare.from', { price: chf(price.chf) })}</span>}
                      {price?.saver && <span className="trip-saver">{t('p.fare.saver')}</span>}
                    </span>
                    <span className="trip-chain">
                      <LegChain legs={trip.legs} />
                      {crowd && <OccupancyGauge level={crowd} />}
                      {notices && (
                        <span className="trip-warn" title={t('p.res.notice')}>
                          <Warning />
                        </span>
                      )}
                    </span>
                    <span className="trip-foot">
                      {cancelled ? (
                        <span className="tag is-warn">{t('p.dep.cancelled')}</span>
                      ) : (
                        <>
                          {props.live && inMin >= 0 && inMin < 60 && <span className="trip-in">{inMin === 0 ? t('p.dep.now') : t('p.res.in', { n: inMin })}</span>}
                          {parking ? (
                            <span>{t('p.res.parkAt', { name: parking.name })}</span>
                          ) : first && firstName && (
                            <span>
                              {t('p.res.from', { stop: firstName })}
                              {first.from.platform ? `, ${platformLabel(first.from.platform, first.mode === 'rail', t)}` : ''}
                            </span>
                          )}
                          {wait && <span className="tag is-ondemand">{t('p.od.wait', { n: wait.min, place: wait.place })}</span>}
                          {full && <span className="tag is-warn">{t('p.od.fullTag')}</span>}
                        </>
                      )}
                    </span>
                  </button>
                  {book && (
                    <a className="trip-book" href={book.href} target={book.target} rel={book.target === '_blank' ? 'noreferrer' : undefined} aria-label={`${t(book.label)}, ${hhmm(trip.departure)} → ${hhmm(trip.arrival)}`} onClick={() => track({ event: 'ticket_click_list' })} onMouseEnter={() => props.onHover(trip.id)} onMouseLeave={() => props.onHover(null)}>
                      {t(book.label === 'p.trip.bookTrain' ? 'p.res.bookTrain' : 'p.res.book')}
                    </a>
                  )}
                </li>
              );
            })}
          </ol>
          {loaded.later && loaded.trips.length > 0 && (
            <button type="button" className="more-button" onClick={props.onLater} disabled={state.paging !== null || state.status !== 'ready'}>
              {t('p.res.later')}
            </button>
          )}
          {state.pagingFailed && (
            <p className="hint is-error" role="alert">
              {t('p.res.error')}
            </p>
          )}
          {loaded.direct.map((trip) => {
            const mode = trip.legs[0]?.mode ?? 'walk';
            return (
              <button key={trip.id} type="button" className={`trip is-direct${props.hovered === trip.id ? ' is-hover' : ''}`} onClick={() => props.onOpen(trip)} onMouseEnter={() => props.onHover(trip.id)} onMouseLeave={() => props.onHover(null)}>
                <ModeIcon mode={mode} />
                <span className="trip-direct-name">{t(`p.res.whole.${mode === 'bike' ? 'bike' : 'walk'}` as K)}</span>
                <span className="trip-meta">
                  {duration(trip.durationMin)} · {distance(trip.legs.reduce((m, l) => m + l.distanceM, 0))}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
