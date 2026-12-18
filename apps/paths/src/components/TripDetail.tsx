import { Clock } from './Clock.js';
import { chf, useFares } from '../lib/fares.js';
import { FormationView } from './FormationView.js';
import { Optional } from './Optional.js';
import { OccupancyGauge } from './OccupancyGauge.js';
import { Fragment, useState } from 'react';
import { doorNames, type TripEnds } from '@pareto/paths/ticket';
import { bookLink, shopSells, tripTotal } from '../lib/book.js';
import type { Trip, TripLeg, TripStop } from '@pareto/paths/types';
import { duration, hhmm } from '@web/lib/format.js';
import { shuttleFare, shuttleMargin, shuttleWait, type Group } from '../lib/flex.js';
import { trainPayers } from '@pareto/paths/options';
import { ShuttleRide } from './Shuttle.js';
import { isRide, legCoords, type Coord } from '../lib/mapdata.js';
import { dayLabel, distance, liveEnds, scheduledEnds } from '../lib/time.js';
import { track } from '../lib/track.js';
import { useI18n, type K } from '../i18n/index.js';
import { platformLabel } from './Departures.js';
import { Back, Forward, Share } from './Icons.js';
import { LegChain, LineBadge, ModeIcon } from './LineBadge.js';
import { Notices } from './Notices.js';
import { changesLabel } from './Results.js';

interface Props {
  trip: Trip;
  /** The names of the two ends as the traveller chose them: the timetable does not know a door. */
  fromName: string;
  toName: string;
  /** The names a shop is given for the two ends, when the traveller picked a door (see shopName). */
  ends?: TripEnds;
  /** The address that opens this very connection again. */
  shareUrl: () => string;
  onBack: () => void;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  /** Shows a part of the trip on the map. */
  onShow: (coords: Coord[]) => void;
  onStop: (s: TripStop) => void;
  /** Who travels: the prices are the group's, and the shop is told. */
  group: Group;
}

/** One connection in full: where to be and when, stop by stop. */
export function TripDetail(props: Props) {
  const { t, lang } = useI18n();
  const { trip } = props;
  const [copied, setCopied] = useState(false);
  const book = bookLink(trip, lang, props.group, props.ends);
  const total = tripTotal(trip, props.group, useFares([trip])[trip.id]);

  const share = async () => {
    const url = props.shareUrl();
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) {
        await navigator.share({ url });
        track({ event: 'share', how: 'native' });
        return;
      }
      await navigator.clipboard.writeText(url);
      track({ event: 'share', how: 'copy' });
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      // The traveller closed the share sheet, or the browser refused: nothing to say.
    }
  };

  return (
    <article className="card trip-detail" aria-labelledby="trip-h">
      <header className="card-head">
        <button type="button" className="icon-button is-plain" aria-label={t('p.trip.back')} title={t('p.trip.back')} onClick={props.onBack}>
          <Back />
        </button>
        <div className="card-title">
          <h2 id="trip-h" tabIndex={-1}>
            <Clock at={trip.departure} scheduled={scheduledEnds(trip).departure} live={liveEnds(trip).departure} /> <span aria-hidden="true">→</span>{' '}
            <Clock at={trip.arrival} scheduled={scheduledEnds(trip).arrival} live={liveEnds(trip).arrival} />
          </h2>
          <p>
            {dayLabel(trip.departure, lang)} · {duration(trip.durationMin)} · {trip.legs.some(isRide) ? changesLabel(trip.changes, t) : distance(trip.legs.reduce((m, l) => m + l.distanceM, 0))}
          </p>
        </div>
        <div className="stepper">
          <button type="button" className="icon-button is-plain" aria-label={t('p.trip.share')} title={t('p.trip.share')} onClick={share}>
            <Share />
          </button>
          <button type="button" className="icon-button is-plain" aria-label={t('p.trip.prev')} title={t('p.trip.prev')} disabled={!props.onPrev} onClick={props.onPrev ?? undefined}>
            <Back />
          </button>
          <button type="button" className="icon-button is-plain" aria-label={t('p.trip.next')} title={t('p.trip.next')} disabled={!props.onNext} onClick={props.onNext ?? undefined}>
            <Forward />
          </button>
        </div>
      </header>
      <div className="trip-summary">
        <LegChain legs={trip.legs} />
      </div>
      <Optional>
        <Price trip={trip} group={props.group} />
      </Optional>
      <Timeline {...props} />
      {book && (
        // Always in view at the foot of the panel, with what the whole trip costs: the shop
        // shows every part again (times, pick-up, travellers) before anything is paid.
        <div className="trip-book-bar">
          {total !== undefined && <span className="trip-book-price">{t('p.fare.from', { price: chf(total) })}</span>}
          <a className="button is-primary" href={book.href} target={book.target} rel={book.target === '_blank' ? 'noreferrer' : undefined} onClick={() => track({ event: 'ticket_click' })}>
            {t(book.label)}
          </a>
        </div>
      )}
      <p className="sr-only" role="status">
        {copied ? t('p.trip.copied') : ''}
      </p>
      {copied && (
        <p className="toast" aria-hidden="true">
          {t('p.trip.copied')}
        </p>
      )}
    </article>
  );
}

/** The price of the trip: half fare, second class, "from" (a saver ticket when there is one). */
function Price({ trip, group }: { trip: Trip; group: Group }) {
  const { t } = useI18n();
  const p = useFares([trip])[trip.id];
  const shuttle = shuttleFare(trip, group);
  const payers = trainPayers(group);
  const train = p?.second ? p.second.chf * payers : undefined;
  const many = group.adults + group.children.length > 1;
  // A saver ticket (NOVA's best price is train-bound): said, as the shop's basket and ticket say it.
  const saver = train !== undefined && p?.second?.saver ? ` ${t('p.fare.saverNote')}` : '';
  // Priced by the shop that sells the trains (Plaza): its price, not an indicative one.
  const note = p?.shop ? (many ? 'p.fare.noteGroupShop' : 'p.fare.noteShop') : many ? 'p.fare.noteGroup' : 'p.fare.note';
  const who = many ? `${[t('p.fare.adults', { n: group.adults }), group.children.length ? t('p.fare.children', { n: group.children.length }) : ''].filter(Boolean).join(', ')}. ` : '';
  if (train === undefined && shuttle === null) return null;
  // A shuttle the shop does not sell: the price is the public transport's alone, and says so.
  const without = shopSells(trip) === 'transit' ? [...new Set(trip.legs.flatMap((l) => (l.mode === 'onDemand' && l.line ? [l.line.name] : [])))].join(', ') : '';
  // With a shuttle, each part has its own price (and its own seller): both, and what they make together.
  if (shuttle !== null) {
    const operators = [...new Set(trip.legs.flatMap((l) => (l.onDemand ? [l.onDemand.operator] : [])))].join(', ');
    return (
      <p className="trip-detail-price">
        <b>{train !== undefined ? t('p.fare.total', { price: chf(train + shuttle) }) : t('p.od.price', { price: chf(shuttle) })}</b>
        {train !== undefined && (
          <span className="price-parts">
            {t('p.fare.train', { price: chf(train) })} · {t('p.od.price', { price: chf(shuttle) })}
          </span>
        )}
        <small>
          {who}
          {train !== undefined ? `${t(note)}${p?.partial ? ` (${t('p.fare.partial')})` : ''}${saver} ` : ''}
          {t(many ? 'p.od.priceNoteGroup' : 'p.od.priceNote', { operator: operators })}
        </small>
      </p>
    );
  }
  return (
    <p className="trip-detail-price">
      <b>{t('p.fare.from', { price: chf(train!) })}</b>
      <small>
        {who}
        {t(note)}
        {p!.partial ? ` (${t('p.fare.partial')})` : ''}
        {without && ` ${t('p.fare.noShuttle', { line: without })}`}
        {saver}
      </small>
    </p>
  );
}

function Time({ at, scheduled, live }: { at: string; scheduled?: string; live?: boolean }) {
  return (
    <span className="tl-time">
      <Clock at={at} scheduled={scheduled} live={live} strong={false} />
    </span>
  );
}

function Timeline({ trip, fromName, toName, onShow, onStop, group }: Props) {
  const { t } = useI18n();
  const legs = trip.legs;
  const wait = shuttleWait(trip);
  const margin = shuttleMargin(trip);
  const firstShuttle = legs.findIndex((x) => x.mode === 'onDemand');
  const last = legs.length - 1;
  // A shuttle from or to a door: named as the shop is told (doorNames), "near …" past a longer walk.
  const doors = doorNames(trip, { from: fromName, to: toName, near: (place) => t('p.od.near', { place }) });
  return (
    <ol className="timeline">
      {legs.map((l, i) => {
        if (l.mode === 'onDemand') return <ShuttleRide key={i} leg={l} fromName={l.from.name || doors[i]!.from} toName={l.to.name || doors[i]!.to} final={i === last} onShow={onShow} group={group} {...(wait && i === firstShuttle ? { wait: wait.min } : {})} {...(margin && i === firstShuttle ? { margin } : {})} />;
        if (isRide(l)) return <Ride key={i} leg={l} final={i === last} onShow={onShow} onStop={onStop} />;
        const prev = legs[i - 1];
        const next = legs[i + 1];
        const between = prev && next && isRide(prev) && isRide(next);
        // Between two vehicles: how long there is to change, and the walk when there is one to speak of.
        const gap = between ? Math.round((new Date(next.departure).getTime() - new Date(prev.arrival).getTime()) / 60000) : 0;
        const walk = `${t(`p.leg.${l.mode === 'bike' || l.mode === 'car' ? l.mode : 'walk'}` as K, { min: duration(l.durationMin) })}${l.distanceM >= 50 ? ` · ${distance(l.distanceM)}` : ''}`;
        const worthSaying = l.durationMin >= 2 || l.from.name !== l.to.name;
        return (
          <Fragment key={i}>
            {i === 0 && (
              <li className="tl-stop">
                <Time at={l.departure} />
                <span className="tl-dot" aria-hidden="true" />
                <strong className="tl-name">{fromName}</strong>
              </li>
            )}
            <li className={`tl-leg tl-${l.mode === 'walk' ? 'walk' : 'street'}`}>
              <span className="tl-time" />
              <span className="tl-line" aria-hidden="true" />
              <button type="button" className="tl-body is-button" onClick={() => onShow(legCoords(l))} title={t('p.trip.showOnMap')}>
                {between ? (
                  <span>
                    {t('p.trip.change', { min: duration(gap) })}
                    {worthSaying ? ` · ${walk}` : ''}
                  </span>
                ) : (
                  <>
                    <ModeIcon mode={l.mode} size={20} />
                    <span>{walk}</span>
                  </>
                )}
              </button>
            </li>
            {l.parking && (
              // The car park the drive ends at; the time until the next departure is for parking.
              <li className="tl-stop">
                <Time at={l.arrival} />
                <span className="tl-dot" aria-hidden="true" />
                <span className="tl-name">
                  <strong>{t('p.res.parkAt', { name: l.parking.name })}</strong>
                  <small className="tl-note">
                    {[
                      // Parking and the walk to the platform share the time: said only when some is left for parking alone.
                      next && new Date(next.departure).getTime() - new Date(l.arrival).getTime() >= 60000 ? t('p.trip.park', { min: duration(Math.round((new Date(next.departure).getTime() - new Date(l.arrival).getTime()) / 60000)) }) : '',
                      l.parking.pricePerDay ? t('p.trip.parkPrice', { price: l.parking.pricePerDay }) : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                </span>
              </li>
            )}
            {i === last && (
              <li className="tl-stop is-end">
                <Time at={l.arrival} />
                <span className="tl-dot" aria-hidden="true" />
                <strong className="tl-name">{toName}</strong>
              </li>
            )}
          </Fragment>
        );
      })}
    </ol>
  );
}

function StopRow({ stop, at, scheduled, live, rail, end, onStop }: { stop: TripStop; at: string; scheduled?: string; live?: boolean; rail: boolean; end?: boolean; onStop: (s: TripStop) => void }) {
  const { t } = useI18n();
  return (
    <li className={end ? 'tl-stop is-end' : 'tl-stop'}>
      <Time at={at} scheduled={scheduled} live={live} />
      <span className="tl-dot" aria-hidden="true" />
      <button type="button" className="tl-name is-button" onClick={() => onStop(stop)}>
        <strong>{stop.name}</strong>
      </button>
      {stop.platform && <span className={stop.platformChanged ? 'tl-platform is-changed' : 'tl-platform'}>{platformLabel(stop.platform, rail, t)}</span>}
    </li>
  );
}

function Ride({ leg: l, final, onShow, onStop }: { leg: TripLeg; final: boolean; onShow: (c: Coord[]) => void; onStop: (s: TripStop) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const stops = l.intermediateStops ?? [];
  const rail = l.mode === 'rail';
  return (
    <>
      <StopRow stop={l.from} at={l.departure} scheduled={l.scheduledDeparture} live={l.realTime && !l.cancelled} rail={rail} onStop={onStop} />
      <li className={l.cancelled ? 'tl-leg tl-ride is-cancelled' : 'tl-leg tl-ride'}>
        <span className="tl-time" />
        <span className="tl-line" aria-hidden="true" />
        <div className="tl-body">
          <button type="button" className="tl-ride-head is-button" onClick={() => onShow(legCoords(l))} title={t('p.trip.showOnMap')}>
            {l.line && <LineBadge line={{ ...l.line, mode: l.mode }} />}
            <span>
              {l.line?.headsign ? `${t('p.towards', { headsign: l.line.headsign })} · ` : ''}
              {duration(l.durationMin)}
            </span>
          </button>
          {l.cancelled && <span className="tag is-warn">{t('p.dep.cancelled')}</span>}
          {(l.occupancy || l.occupancyFirst || l.wheelchair || l.bikes) && (
            <span className="tl-facts">
              {(l.occupancy || l.occupancyFirst) && (
                <span className="tl-occ">
                  {l.occupancyFirst && <OccupancyGauge level={l.occupancyFirst} cls="1" />}
                  {l.occupancy && <OccupancyGauge level={l.occupancy} cls="2" />}
                </span>
              )}
              {l.wheelchair && <span>{t('p.trip.wheelchair')}</span>}
              {l.bikes && <span>{t('p.trip.bikes')}</span>}
            </span>
          )}
          {!l.cancelled && (
            <Optional>
              <FormationView leg={l} />
            </Optional>
          )}
          {l.notices && <Notices notices={l.notices} />}
          {stops.length > 0 && (
            <>
              <button type="button" className="tl-more" aria-expanded={open} onClick={() => setOpen(!open)}>
                {t('p.trip.stops', { n: stops.length })}
                <span className={open ? 'chevron is-open' : 'chevron'} aria-hidden="true" />
              </button>
              {open && (
                <ol className="tl-stops">
                  {stops.map((s, i) => (
                    <li key={i}>
                      <span>{hhmm(s.departure ?? s.arrival ?? l.departure)}</span>
                      <button type="button" className="is-button" onClick={() => onStop(s)}>
                        {s.name}
                      </button>
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}
        </div>
      </li>
      <StopRow stop={l.to} at={l.arrival} scheduled={l.scheduledArrival} live={l.realTime && !l.cancelled} rail={rail} end={final} onStop={onStop} />
    </>
  );
}
