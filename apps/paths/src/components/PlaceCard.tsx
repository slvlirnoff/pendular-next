import { useEffect, useState } from 'react';
import type { Departure, FlexZoneSummary, MapStop, PathsPlace } from '@pareto/paths/types';
import { stopsIn } from '../lib/api.js';
import { crowM } from '../lib/mapdata.js';
import { rideUrl } from '@pareto/paths/ticket';
import { CONFIG } from '../config.js';
import { shopRides } from '../lib/book.js';
import { travellersOf } from '@pareto/paths/options';
import { ONE, type Group } from '../lib/flex.js';
import { track } from '../lib/track.js';
import { placeDetail, placeIcon, placeName, shopName } from '../lib/places.js';
import { distance } from '../lib/time.js';
import { useI18n } from '../i18n/index.js';
import { Departures, type BoardState } from './Departures.js';
import { Close, Forward, FromDot, ToPin } from './Icons.js';

/** Stops are looked for this far around a place that is not one. Metres. */
const NEARBY_M = 600;
const NEARBY_MAX = 5;

type Nearby = { status: 'loading' | 'error' } | { status: 'ready'; stops: (MapStop & { metres: number })[] };

function useNearby(place: PathsPlace, lang: string): Nearby {
  const [state, setState] = useState<Nearby>({ status: 'loading' });
  const wanted = place.kind !== 'stop';
  useEffect(() => {
    if (!wanted) return;
    const ctl = new AbortController();
    setState({ status: 'loading' });
    const dLat = NEARBY_M / 111_320;
    const dLon = dLat / Math.cos((place.lat * Math.PI) / 180);
    stopsIn({ lat: place.lat - dLat, lon: place.lon - dLon }, { lat: place.lat + dLat, lon: place.lon + dLon }, lang, ctl.signal)
      .then((stops) =>
        setState({
          status: 'ready',
          stops: stops
            .map((s) => ({ ...s, metres: crowM(place, s) }))
            .filter((s) => s.metres <= NEARBY_M)
            .sort((a, b) => a.metres - b.metres)
            .slice(0, NEARBY_MAX),
        }),
      )
      .catch((e: unknown) => (e as Error).name !== 'AbortError' && setState({ status: 'error' }));
    return () => ctl.abort();
  }, [wanted, place.lat, place.lon, lang]);
  return state;
}

interface Props {
  place: PathsPlace;
  /** The place is where the traveller stands. */
  isMe: boolean;
  board: BoardState;
  onMore: () => void;
  onRetry: () => void;
  onFrom: () => void;
  onTo: () => void;
  onClose: () => void;
  onRun: (d: Departure) => void;
  onStop: (s: PathsPlace) => void;
  /** The on-demand zones the place is in. */
  zones?: FlexZoneSummary[];
  onZone?: (z: FlexZoneSummary) => void;
  /** Who travels (the options of the planner): the shop is told. */
  group?: Group;
}

/** A place: what it is, the two ways on from it, and for a stop what leaves from there. */
export function PlaceCard(props: Props) {
  const { t, lang } = useI18n();
  const { place } = props;
  const nearby = useNearby(place, lang);
  return (
    <article className="card place-card" aria-labelledby="place-h">
      <header className="card-head">
        <img className="card-icon" src={`/icons/sbb/${placeIcon(place)}.svg`} alt="" width={24} height={24} />
        <div className="card-title">
          <h2 id="place-h" tabIndex={-1}>
            {props.isMe ? t('p.place.me') : placeName(place, t)}
          </h2>
          <p>{placeDetail(place, t)}</p>
        </div>
        <button type="button" className="icon-button is-plain" aria-label={t('p.place.close')} title={t('p.place.close')} onClick={props.onClose}>
          <Close />
        </button>
      </header>
      <div className="actions">
        <button type="button" className="button" onClick={props.onFrom}>
          <FromDot />
          {t('p.place.from')}
        </button>
        <button type="button" className="button is-primary" onClick={props.onTo}>
          <ToPin />
          {t('p.place.to')}
        </button>
      </div>
      {props.isMe && <p className="footnote">{t('p.place.privacy')}</p>}
      {props.zones?.map((z) => {
        // A zone that picks up anywhere: the shop gets the place with the name the map gave it.
        const name = shopName(place);
        const book = z.kind === 'area' && name && shopRides(z.id) ? rideUrl(CONFIG.rideUrl, z.id, lang, { name, lat: place.lat, lon: place.lon }, travellersOf(props.group ?? ONE)) : null;
        return (
          <div key={z.id} className="zone-strip-wrap">
            <button type="button" className="zone-strip" onClick={() => props.onZone?.(z)}>
              <span className="zone-strip-icon" aria-hidden="true" />
              <span className="zone-strip-name">{t('p.zone.here', { name: z.name })}</span>
              <span className="zone-strip-go" aria-hidden="true">
                <Forward />
              </span>
            </button>
            {book && (
              <a className="button zone-strip-book" href={book} target="_blank" rel="noreferrer" onClick={() => track({ event: 'zone_book', from: 1 })}>
                {t('p.zone.bookFrom')}
              </a>
            )}
          </div>
        );
      })}
      {place.kind === 'stop' ? (
        <Departures state={props.board} onMore={props.onMore} onRetry={props.onRetry} onRun={props.onRun} />
      ) : (
        <>
          <h3 className="section-title">{t('p.place.nearby')}</h3>
          {nearby.status === 'loading' && <p className="hint is-busy">{t('p.dep.loading')}</p>}
          {nearby.status === 'ready' && nearby.stops.length === 0 && <p className="hint">{t('p.place.noNearby')}</p>}
          {nearby.status === 'ready' && nearby.stops.length > 0 && (
            <ul className="nearby">
              {nearby.stops.map((s) => {
                const stop: PathsPlace = { name: s.name, kind: 'stop', lat: s.lat, lon: s.lon, stopId: s.stopId, modes: s.modes };
                return (
                  <li key={s.stopId}>
                    <button type="button" className="nearby-row" onClick={() => props.onStop(stop)}>
                      <img src={`/icons/sbb/${placeIcon(stop)}.svg`} alt="" width={20} height={20} />
                      <span>{s.name}</span>
                      <small>{distance(s.metres)}</small>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </article>
  );
}
