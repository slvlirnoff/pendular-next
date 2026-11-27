import type { CommuteOption, Leg, SharedBikeSuggestion } from '@pendular/engine/types';
import { chf, chf2, duration, num } from '@web/lib/format.js';
import { useI18n } from '../i18n/index.js';
import { LineChain } from './LineChain.js';

const PUBLIC_TRANSPORT = new Set(['rail', 'bus', 'tram', 'metro', 'boat', 'funicular', 'cableway']);
const VEHICLES = new Set(['rail', 'bus', 'tram', 'metro', 'boat']);

/**
 * The one shared-bike idea worth a look, as a line under the table: what it saves and what it
 * costs; opened, how it goes and what cannot be promised.
 */
export function SharedBikeTip({ bike: b, against }: { bike: SharedBikeSuggestion; against?: CommuteOption }) {
  const { t, lang } = useI18n();
  const saved = b.against?.minutesSaved ?? 0;
  const title =
    saved > 0
      ? t(`sbike.title.${b.kind}`, { min: duration(saved) })
      : b.kind !== 'whole' && (b.against?.changesSaved ?? 0) > 0
        ? t('sbike.title.change')
        : t('sbike.title.plain', { min: duration(b.durationMin) });

  // How it goes, in one sentence.
  const transit = b.itinerary.legs.filter((l: Leg) => PUBLIC_TRANSPORT.has(l.mode));
  const vehicle = t(`sbike.vehicle.${transit.length === 1 && VEHICLES.has(transit[0]!.mode) ? (transit[0]!.mode as 'rail' | 'bus' | 'tram' | 'metro' | 'boat') : 'other'}`);
  const walk = (min: number, key: 'sbike.walk' | 'sbike.walkWork' | 'sbike.walkHome') => (min > 0 ? t(key, { min: duration(min) }) : '');
  const ride = duration(b.rideMin);
  const { from, to } = b.stations;
  const how =
    b.kind === 'lastLeg'
      ? t('sbike.how.lastLeg', { vehicle, stop: transit[transit.length - 1]?.to.name ?? '', operator: b.operator, station: from.name, walk: walk(from.walkMin, 'sbike.walk'), ride })
      : b.kind === 'firstLeg'
        ? t('sbike.how.firstLeg', { operator: b.operator, station: from.name, walk: walk(from.walkMin, 'sbike.walkHome'), ride, stop: transit[0]?.from.name ?? '' })
        : t('sbike.how.whole', { operator: b.operator, from: from.name, walk: walk(from.walkMin, 'sbike.walkHome'), to: to.name, walkTo: walk(to.walkMin, 'sbike.walkWork'), ride, km: num(b.rideKm, lang, 1) });
  const total = against && saved > 0 ? t('sbike.totalVs', { min: duration(b.durationMin), other: duration(against.durationMin) }) : saved > 0 || b.kind !== 'whole' ? t('sbike.total', { min: duration(b.durationMin) }) : '';

  // What it costs: against the public transport option where there is one.
  const m = b.cost.membership;
  const delta = b.against?.chfPerYear;
  const price = m.unknown
    ? t('sbike.cost.unknown')
    : delta === undefined || delta === null
      ? t('sbike.cost.total', { chf: chf(b.cost.yearly ?? 0, lang) })
      : delta > 0
        ? t('sbike.cost.more', { chf: chf(delta, lang) })
        : delta < 0
          ? t('sbike.cost.less', { chf: chf(-delta, lang) })
          : t('sbike.cost.same');
  const perRide = chf2(m.perRide ?? 0, lang);
  const detail = m.unknown
    ? b.cost.ticket
      ? t('sbike.cost.ticket', { chf: chf(b.cost.ticket.yearly, lang) })
      : ''
    : m.key === 'bikeShare.annual'
      ? t('sbike.cost.annual', { operator: b.operator, chf: chf(m.yearly, lang) })
      : b.caveats.includes('membershipPriceUnknown')
        ? t('sbike.cost.perRideUnknown', { price: perRide, operator: b.operator })
        : t('sbike.cost.perRide', { price: perRide });
  return (
    <details className="tip card">
      <summary>
        <img src="/icons/sbb/bicycle-small.svg" alt="" width={20} height={20} />
        <span className="tip-title">
          <span className="tip-eyebrow">{t('sbike.eyebrow')}</span>
          {title}
        </span>
        <span className="tip-price">{price}</span>
      </summary>
      <div className="tip-body">
        <p>
          {how} {total}
        </p>
        <LineChain legs={b.itinerary.legs.filter((l) => l.mode !== 'walk')} />
        {detail && (
          <p>
            {detail}
            {m.priceYear && !m.unknown ? ` · ${t('network.priceYear', { year: m.priceYear })}` : ''}
          </p>
        )}
        <p className="note">
          {t('sbike.caveat.availability')}
          {m.ebikeExtraPerRide ? ` ${t('sbike.caveat.electric', { price: chf2(m.ebikeExtraPerRide, lang) })}` : ''}
        </p>
      </div>
    </details>
  );
}
