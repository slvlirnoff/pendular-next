import type { TripLeg } from '@pareto/paths/types';
import { href, ScreenHead, Show, useI18n, useRoute } from '@pareto/parking-ui';

const time = (iso: string) => iso.slice(11, 16);

function Legs({ legs }: { legs: TripLeg[] }) {
  return (
    <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 4 }}>
      {legs.map((l, i) => (
        <li key={i}>
          <b>{time(l.departure)}</b> {l.line?.name ? `${l.line.name} ` : `${l.mode} `}
          <span className="pd-k">
            {l.from.name} → {l.to.name}, {l.durationMin} min{l.from.platform ? `, platform ${l.from.platform}` : ''}
            {l.departure !== l.scheduledDeparture ? ' · delayed' : ''}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** E1: today's and tomorrow's trip, matching what the person holds that day. W6 builds chips, live data, quick actions. */
export function Home() {
  const { t } = useI18n();
  const res = useRoute('GET /api/me/home', {});
  return (
    <Show res={res}>
      {(h) => (
        <>
          <ScreenHead id="E1" title={t('m.hello', { name: h.employee.firstName })} sub={t('m.arriveBy', { time: h.arriveBy })} owner="W6" />
          {h.days.map((d, i) => {
            const trip = d.trip?.trips[d.trip.trips.length - 1] ?? d.trip?.direct[0];
            return (
              <section key={d.date} className="pd-card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <h2>
                  {i === 0 ? t('m.today') : t('m.tomorrow')} · <span style={{ color: 'var(--accent)' }}>{t(`m.holding.${d.holding.kind}`)}</span>
                  {'space' in d.holding && d.holding.space ? ` ${d.holding.space}` : ''}
                </h2>
                {trip ? (
                  <>
                    <span className="pd-k">
                      {time(trip.departure)} → {time(trip.arrival)} · {trip.durationMin} min
                    </span>
                    <Legs legs={trip.legs} />
                  </>
                ) : null}
                <span className="pd-k">{d.chips.filter((c) => c.available).map((c) => `${c.mode} ${c.minutes ?? '–'} min`).join(' · ')}</span>
              </section>
            );
          })}
          <a href={href('survey')}>{t('m.survey')}</a>
        </>
      )}
    </Show>
  );
}
