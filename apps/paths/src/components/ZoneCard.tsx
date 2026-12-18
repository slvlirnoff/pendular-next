import { groupFare } from '@pareto/paths/fares';
import { travellersOf } from '@pareto/paths/options';
import { rideUrl } from '@pareto/paths/ticket';
import type { FlexStop, FlexZone } from '@pareto/paths/types';
import { hhmm } from '@web/lib/format.js';
import { CONFIG } from '../config.js';
import { shopRides, shopSellsZone } from '../lib/book.js';
import { chf } from '../lib/fares.js';
import { aheadLabel, groupLabel, hoursLines, ONE, type Group, type ZoneState } from '../lib/flex.js';
import { dayLabel } from '../lib/time.js';
import { track } from '../lib/track.js';
import { useI18n } from '../i18n/index.js';
import { Close, ToPin } from './Icons.js';

interface Props {
  state: ZoneState;
  onClose: () => void;
  /** Plans a trip to a point of the zone. */
  onTo: (p: FlexStop) => void;
  /** Shows a pick-up point on the map. */
  onPickup: (p: FlexStop) => void;
  /** Who travels (the options of the planner): the price is the group's, and the shop is told. */
  group?: Group;
}

/** An on-demand zone: who runs it, when, how it is booked, what it costs, and where it picks up. */
export function ZoneCard({ state, onClose, onTo, onPickup, group = ONE }: Props) {
  const { t, lang } = useI18n();
  if (state.status !== 'ready')
    return (
      <article className="card zone-card" aria-labelledby="zone-h">
        <header className="card-head">
          <div className="card-title">
            <h2 id="zone-h" tabIndex={-1}>
              {t('p.zone.kind')}
            </h2>
          </div>
          <button type="button" className="icon-button is-plain" aria-label={t('p.place.close')} title={t('p.place.close')} onClick={onClose}>
            <Close />
          </button>
        </header>
        <p className={state.status === 'loading' ? 'hint is-busy' : 'hint is-error'}>{state.status === 'loading' ? t('p.dep.loading') : t('p.zone.error')}</p>
      </article>
    );
  const z: FlexZone = state.zone;
  const travellers = travellersOf(group);
  const who = groupLabel(group, t);
  // Only a zone the shop serves gets its ride buttons; others keep the operator's own way to book.
  const sold = shopRides(z.id);
  const book = sold ? rideUrl(CONFIG.rideUrl, z.id, lang, undefined, travellers) : null;
  const main = z.pickups[0];
  return (
    <article className="card zone-card" aria-labelledby="zone-h">
      <header className="card-head">
        <img className="card-icon is-shuttle" src="/icons/sbb/taxi-profile-small.svg" alt="" width={24} height={24} />
        <div className="card-title">
          <h2 id="zone-h" tabIndex={-1}>
            {z.name}
          </h2>
          <p>
            {t('p.zone.kind')} · {t('p.od.by', { operator: z.operator })}
          </p>
        </div>
        <button type="button" className="icon-button is-plain" aria-label={t('p.place.close')} title={t('p.place.close')} onClick={onClose}>
          <Close />
        </button>
      </header>
      <p className={z.open ? 'zone-status is-open' : 'zone-status'}>
        {z.open ? t('p.zone.open') : z.opensAt ? `${t('p.zone.closed')} · ${t('p.zone.opens', { day: dayLabel(z.opensAt, lang), time: hhmm(z.opensAt) })}` : t('p.zone.closed')}
      </p>
      <dl className="zone-facts">
        <dt>{t('p.zone.runs')}</dt>
        <dd>
          {hoursLines(z.hours, t).map((line) => (
            <span key={line}>{line}</span>
          ))}
        </dd>
        <dt>{t('p.zone.book')}</dt>
        <dd>
          <span>{aheadLabel(z.booking, t)}</span>
          {[z.booking.message, ...(z.booking.notes ?? [])].filter(Boolean).map((m) => (
            <span key={m} className="shuttle-message">
              {m}
            </span>
          ))}
          {((!shopSellsZone(z.id) && z.booking.url) || z.booking.phone) && (
            <span className="shuttle-book">
              {!shopSellsZone(z.id) && z.booking.url && (
                <a href={z.booking.url} target="_blank" rel="noreferrer">
                  {t('p.od.online')}
                </a>
              )}
              {z.booking.phone && <a href={`tel:${z.booking.phone.replace(/\s+/g, '')}`}>{t('p.od.phone', { phone: z.booking.phone })}</a>}
            </span>
          )}
        </dd>
        <dt>{t('p.zone.pickup')}</dt>
        <dd>{z.kind === 'area' ? t('p.zone.area') : t('p.zone.atStops', { n: z.pickups.length })}</dd>
        <dt>{t('p.zone.price')}</dt>
        <dd>
          {z.fare ? (
            <>
              <span>
                {t('p.od.price', { price: chf(groupFare(z.fare, group.adults, group.children)) })}
                {who && ` · ${who}`}
              </span>
              {z.fare.furtherZone !== undefined && <small>{t('p.od.furtherZone', { price: chf(z.fare.furtherZone) })}</small>}
              <small>{t(who ? 'p.od.priceNoteGroup' : 'p.od.priceNote', { operator: z.operator })}</small>
            </>
          ) : (
            t('p.od.noPrice')
          )}
        </dd>
      </dl>
      <div className="actions">
        {book && (
          <a className="button is-primary" href={book} target="_blank" rel="noreferrer" onClick={() => track({ event: 'zone_book' })}>
            {t('p.zone.bookRide')}
          </a>
        )}
        {main && (
          <button type="button" className={book ? 'button' : 'button is-primary'} onClick={() => onTo(main)}>
            <ToPin />
            {t('p.zone.planTo')}
          </button>
        )}
      </div>
      {z.pickups.length > 0 && (
        <>
          <h3 className="section-title">{t('p.zone.pickups')}</h3>
          <ul className="nearby zone-pickups">
            {z.pickups.slice(0, 12).map((p) => {
              const from = sold ? rideUrl(CONFIG.rideUrl, z.id, lang, p, travellers) : null;
              return (
                <li key={p.id}>
                  <button type="button" className="nearby-row" onClick={() => onPickup(p)}>
                    <span className="pickup-dot" aria-hidden="true" />
                    <span>{p.name}</span>
                  </button>
                  {from && (
                    <a className="pickup-book" href={from} target="_blank" rel="noreferrer" onClick={() => track({ event: 'zone_book', from: 1 })}>
                      {t('p.zone.bookFrom')}
                    </a>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <p className="footnote">{t('p.zone.credits')}</p>
    </article>
  );
}
